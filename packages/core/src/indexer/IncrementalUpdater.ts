import { extname } from 'node:path';
import { performance } from 'node:perf_hooks';
import {
  CodeGraph,
  computeNodeMetrics,
  computePageRank,
  computeRepoMetricsSummary,
} from '../graph/index.js';
import {
  AnalyzerRegistry,
  buildGraphElements,
  createDefaultRegistry,
} from '../parsers/index.js';
import {
  SqliteGraphStore,
  type FileParseCacheEntry,
} from '../storage/index.js';
import type {
  EmbeddingProviderId,
  GraphEdge,
  GraphNode,
  IncrementalReindexRequest,
  IncrementalReindexResponse,
  IncrementalTimingsMs,
  IncrementalUpdateReport,
  ParsedFileResult,
  RepoListItem,
} from '../types/index.js';
import { detectChanges } from './GitDiffDetector.js';
import {
  computeContentSignature,
  IndexPipelineError,
  tagAndSortCycles,
} from './IndexPipeline.js';
import type { RetrievalService } from './RetrievalService.js';

/** Cấu hình phụ thuộc tiêm vào `IncrementalUpdater`. */
export interface IncrementalUpdaterDeps {
  store: SqliteGraphStore;
  retrievalService?: RetrievalService;
  registry?: AnalyzerRegistry;
}

/** Tùy chọn gọi cập nhật gia tăng từ API, CLI hoặc Benchmark suite. */
export type RunIncrementalUpdateOptions = IncrementalReindexRequest & {
  provider?: EmbeddingProviderId;
};

function roundMs(value: number): number {
  return Math.round(value * 100) / 100;
}

function roundRate(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function areNodesEqual(a: GraphNode, b: GraphNode): boolean {
  return (
    a.kind === b.kind &&
    a.name === b.name &&
    a.qualifiedName === b.qualifiedName &&
    a.filePath === b.filePath &&
    a.language === b.language &&
    a.exported === b.exported &&
    a.signature === b.signature &&
    a.docComment === b.docComment &&
    a.complexity === b.complexity &&
    a.loc === b.loc &&
    a.contentHash === b.contentHash &&
    a.range?.start.line === b.range?.start.line &&
    a.range?.start.column === b.range?.start.column &&
    a.range?.end.line === b.range?.end.line &&
    a.range?.end.column === b.range?.end.column
  );
}

function areEdgesEqual(a: GraphEdge, b: GraphEdge): boolean {
  return (
    a.source === b.source &&
    a.target === b.target &&
    a.kind === b.kind &&
    a.weight === b.weight &&
    a.metadata?.line === b.metadata?.line &&
    a.metadata?.specifier === b.metadata?.specifier &&
    a.metadata?.resolved === b.metadata?.resolved
  );
}

/**
 * Bộ cập nhật đồ thị gia tăng (Incremental Indexing Engine):
 * - Chỉ phân tích AST bằng WASM cho các tệp `added ∪ modified`, tái sử dụng `ParsedFileResult` cho tệp không đổi.
 * - Tính toán chính xác tập chênh lệch đỉnh/cạnh và áp dụng delta nguyên tử xuống SQLite (`applyIncrementalGraphDelta`).
 * - Bảo đảm tương đương 100% về tập đỉnh và tập cạnh so với lần lập chỉ mục toàn bộ từ đầu (`graphParityOk`).
 */
export class IncrementalUpdater {
  private readonly store: SqliteGraphStore;
  private readonly retrievalService?: RetrievalService;
  private readonly registry: AnalyzerRegistry;
  private registryInitPromise: Promise<void> | null = null;

  constructor(deps: IncrementalUpdaterDeps) {
    this.store = deps.store;
    this.retrievalService = deps.retrievalService;
    this.registry = deps.registry ?? createDefaultRegistry();
  }

  private async ensureRegistryInitialized(): Promise<void> {
    if (!this.registryInitPromise) {
      this.registryInitPromise = this.registry.initAll().catch((error) => {
        this.registryInitPromise = null;
        throw error;
      });
    }
    await this.registryInitPromise;
  }

  /** Chạy cập nhật đồ thị gia tăng cho một repository đã lập chỉ mục trong SQLite. */
  public async runIncrementalUpdate(
    repoId: string,
    options: RunIncrementalUpdateOptions = {},
  ): Promise<IncrementalReindexResponse> {
    const totalStart = performance.now();

    const repoMeta = this.store.getRepoMeta(repoId);
    const previousGraph = this.store.loadGraph(repoId);
    const previousSummary = this.store.loadSummary(repoId);
    if (!repoMeta || !previousGraph || !previousSummary) {
      throw new IndexPipelineError(
        'REPO_NOT_FOUND',
        `Repository not found: ${repoId}`,
        { repoId },
      );
    }

    const includeTests = options.includeTests ?? repoMeta.includeTests;

    // 1. Phát hiện chênh lệch tệp (ưu tiên git-diff nếu là repo Git độc lập, ngược lại hash-diff).
    const diffStart = performance.now();
    const previousFileHashes = this.store.getPreviousFileHashes(repoId);
    const existingCache = this.store.loadFileParseCache(repoId);
    const detected = await detectChanges({
      rootDir: repoMeta.rootDir,
      previousFileHashes,
      previousCommitSha: repoMeta.repo.commitSha,
      mode: options.mode ?? 'auto',
      includeTests,
    });
    const { changeSet, scannedFiles, scannedByPath } = detected;

    const dirtyFiles = new Set<string>([
      ...changeSet.added,
      ...changeSet.modified,
      ...changeSet.deleted,
    ]);
    const affectedImporterFiles = new Set<string>();
    for (const edge of previousGraph.getAllEdges()) {
      if (edge.kind === 'DEFINES') {
        continue;
      }
      const sourceNode = previousGraph.getNode(edge.source);
      const targetNode = previousGraph.getNode(edge.target);
      if (
        sourceNode &&
        targetNode &&
        dirtyFiles.has(targetNode.filePath) &&
        !dirtyFiles.has(sourceNode.filePath)
      ) {
        affectedImporterFiles.add(sourceNode.filePath);
      }
    }
    const diffDetectMs = roundMs(performance.now() - diffStart);

    const totalFiles = scannedFiles.length;

    // Nhánh tối ưu khi không có bất kỳ tệp nào thêm, sửa hoặc xóa.
    if (
      changeSet.added.length === 0 &&
      changeSet.modified.length === 0 &&
      changeSet.deleted.length === 0
    ) {
      const updatedAt = new Date().toISOString();
      const timingsMs: IncrementalTimingsMs = {
        diffDetect: diffDetectMs,
        parseDelta: 0,
        graphPatch: 0,
        algorithms: 0,
        persistDelta: 0,
        retrievalPatch: 0,
        total: roundMs(performance.now() - totalStart),
      };
      const report: IncrementalUpdateReport = {
        repoId,
        mode: changeSet.mode,
        ...(changeSet.baseCommitSha ? { baseCommitSha: changeSet.baseCommitSha } : {}),
        ...(changeSet.headCommitSha ? { headCommitSha: changeSet.headCommitSha } : {}),
        totalFiles,
        addedFiles: 0,
        modifiedFiles: 0,
        deletedFiles: 0,
        unchangedFiles: changeSet.unchanged.length,
        reparsedFiles: 0,
        affectedImporters: 0,
        cacheHitRate: 1,
        nodesAdded: 0,
        nodesUpdated: 0,
        nodesRemoved: 0,
        edgesAdded: 0,
        edgesRemoved: 0,
        retrievalUpdated: false,
        timingsMs,
        updatedAt,
      };
      return {
        repo: repoMeta.repo,
        summary: previousSummary,
        report,
      };
    }

    // 2. Chỉ chạy AST parser (WASM) cho các tệp added + modified; tệp không đổi lấy từ file_parse_cache.
    const parseStart = performance.now();
    const filesToParse = new Set<string>([...changeSet.added, ...changeSet.modified]);
    for (const filePath of changeSet.unchanged) {
      if (!existingCache.has(filePath)) {
        filesToParse.add(filePath);
      }
    }

    if (filesToParse.size > 0) {
      await this.ensureRegistryInitialized();
    }

    const parsedFiles: ParsedFileResult[] = [];
    const upsertedCacheEntries: FileParseCacheEntry[] = [];
    let reusedCount = 0;

    for (const filePath of changeSet.unchanged) {
      const cachedEntry = existingCache.get(filePath);
      if (cachedEntry && !filesToParse.has(filePath)) {
        parsedFiles.push(cachedEntry.parsed);
        reusedCount++;
      }
    }

    let reparsedFiles = 0;
    for (const filePath of filesToParse) {
      const scanned = scannedByPath.get(filePath);
      if (!scanned) {
        continue;
      }
      const analyzer =
        this.registry.getForExtension(extname(scanned.filePath)) ??
        this.registry.getForLanguage(scanned.language);
      if (!analyzer) {
        continue;
      }
      const parsed = await analyzer.parseFile(
        scanned.filePath,
        scanned.sourceCode,
        scanned.contentHash,
      );
      parsedFiles.push(parsed);
      upsertedCacheEntries.push({
        filePath: scanned.filePath,
        contentHash: scanned.contentHash,
        parsed,
      });
      reparsedFiles++;
    }
    const parseDeltaMs = roundMs(performance.now() - parseStart);

    // 3. Xây đồ thị mới từ tập ParsedFileResult kết hợp và tính delta đỉnh/cạnh chính xác.
    const graphPatchStart = performance.now();
    const { nodes: nextNodes, edges: nextEdges } = buildGraphElements(parsedFiles);
    const nextGraph = new CodeGraph();
    for (const node of nextNodes) {
      nextGraph.addNode(node);
    }
    for (const edge of nextEdges) {
      nextGraph.addEdge(edge);
    }

    const removedNodeIds: string[] = [];
    for (const prevNode of previousGraph.getAllNodes()) {
      if (!nextGraph.hasNode(prevNode.id)) {
        removedNodeIds.push(prevNode.id);
      }
    }

    const upsertedNodes: GraphNode[] = [];
    let nodesAdded = 0;
    let nodesUpdated = 0;
    for (const nextNode of nextNodes) {
      const prevNode = previousGraph.getNode(nextNode.id);
      if (!prevNode) {
        nodesAdded++;
        upsertedNodes.push(nextNode);
      } else if (!areNodesEqual(prevNode, nextNode)) {
        nodesUpdated++;
        upsertedNodes.push(nextNode);
      }
    }

    const removedEdgeIds: string[] = [];
    for (const prevEdge of previousGraph.getAllEdges()) {
      if (!nextGraph.hasEdge(prevEdge.id)) {
        removedEdgeIds.push(prevEdge.id);
      }
    }

    const upsertedEdges: GraphEdge[] = [];
    let edgesAdded = 0;
    for (const nextEdge of nextEdges) {
      const prevEdge = previousGraph.getEdge(nextEdge.id);
      if (!prevEdge) {
        edgesAdded++;
        upsertedEdges.push(nextEdge);
      } else if (!areEdgesEqual(prevEdge, nextEdge)) {
        upsertedEdges.push(nextEdge);
      }
    }
    const graphPatchMs = roundMs(performance.now() - graphPatchStart);

    // 4. Tính lại Tarjan SCC, PageRank và NodeMetrics trên đồ thị đã cập nhật.
    const algoStart = performance.now();
    const taggedCycles = tagAndSortCycles(nextGraph);
    const pageRank = computePageRank(nextGraph);
    const nodeMetricsMap = computeNodeMetrics(nextGraph, pageRank, taggedCycles);
    const indexedAt = new Date().toISOString();
    const algorithmsMs = roundMs(performance.now() - algoStart);

    // 5. Ghi nguyên tử các bản ghi delta vào SQLite (`applyIncrementalGraphDelta`).
    const persistStart = performance.now();
    const nextBranch = detected.isOwnGitRepo
      ? detected.branch ?? repoMeta.repo.branch
      : repoMeta.repo.branch;
    const nextCommitSha = detected.isOwnGitRepo
      ? detected.headCommitSha ?? repoMeta.repo.commitSha
      : repoMeta.repo.commitSha;
    const contentSignature = computeContentSignature(
      scannedFiles,
      includeTests,
      nextBranch,
      nextCommitSha,
    );

    const summary = computeRepoMetricsSummary({
      repoId,
      graph: nextGraph,
      pageRank,
      cycles: taggedCycles,
      nodeMetrics: nodeMetricsMap,
      timingsMs: {
        scan: diffDetectMs,
        parse: parseDeltaMs,
        graphBuild: graphPatchMs,
        algorithms: algorithmsMs,
        persist: 0,
        total: 0,
      },
      indexedAt,
    });

    const updatedRepo: RepoListItem = {
      ...repoMeta.repo,
      branch: nextBranch,
      commitSha: nextCommitSha,
      totalFiles: summary.totalFiles,
      totalNodes: summary.totalNodes,
      totalEdges: summary.totalEdges,
      cycleCount: summary.cycleCount,
      indexedAt,
    };

    this.store.applyIncrementalGraphDelta({
      repo: updatedRepo,
      summary,
      contentSignature,
      includeTests,
      removedNodeIds,
      upsertedNodes,
      removedEdgeIds,
      upsertedEdges,
      nodeMetrics: nodeMetricsMap,
      cycles: taggedCycles,
      deletedFilePaths: changeSet.deleted,
      upsertedCacheEntries,
    });
    const persistDeltaMs = roundMs(performance.now() - persistStart);

    // 6. Cập nhật chỉ mục retrieval (nếu được yêu cầu) hoặc đánh dấu invalid nếu đã tồn tại bản cũ.
    const retrievalStart = performance.now();
    let retrievalUpdated = false;
    let retrievalCacheHitRate: number | undefined;
    if (options.updateRetrieval && this.retrievalService) {
      const retrievalRes = await this.retrievalService.updateIncremental(repoId, {
        graph: nextGraph,
        rootDir: repoMeta.rootDir,
        changedFilePaths: [...changeSet.added, ...changeSet.modified],
        deletedFilePaths: changeSet.deleted,
      });
      retrievalUpdated = retrievalRes.updated;
      if (retrievalRes.updated) {
        retrievalCacheHitRate = retrievalRes.cacheHitRate;
      } else {
        this.retrievalService.invalidate(repoId);
      }
    } else if (this.retrievalService) {
      this.retrievalService.invalidate(repoId);
    }
    const retrievalPatchMs = roundMs(performance.now() - retrievalStart);

    const totalMs = roundMs(performance.now() - totalStart);
    summary.timingsMs = {
      scan: diffDetectMs,
      parse: parseDeltaMs,
      graphBuild: graphPatchMs,
      algorithms: algorithmsMs,
      persist: persistDeltaMs,
      total: totalMs,
    };
    this.store.updateSummary(repoId, summary);

    const parseCacheHitRate =
      totalFiles > 0 ? roundRate(reusedCount / totalFiles) : 1;
    const cacheHitRate =
      retrievalCacheHitRate !== undefined ? retrievalCacheHitRate : parseCacheHitRate;

    const report: IncrementalUpdateReport = {
      repoId,
      mode: changeSet.mode,
      ...(changeSet.baseCommitSha ? { baseCommitSha: changeSet.baseCommitSha } : {}),
      ...(changeSet.headCommitSha ? { headCommitSha: changeSet.headCommitSha } : {}),
      totalFiles,
      addedFiles: changeSet.added.length,
      modifiedFiles: changeSet.modified.length,
      deletedFiles: changeSet.deleted.length,
      unchangedFiles: changeSet.unchanged.length,
      reparsedFiles,
      affectedImporters: affectedImporterFiles.size,
      cacheHitRate,
      nodesAdded,
      nodesUpdated,
      nodesRemoved: removedNodeIds.length,
      edgesAdded,
      edgesRemoved: removedEdgeIds.length,
      retrievalUpdated,
      timingsMs: {
        diffDetect: diffDetectMs,
        parseDelta: parseDeltaMs,
        graphPatch: graphPatchMs,
        algorithms: algorithmsMs,
        persistDelta: persistDeltaMs,
        retrievalPatch: retrievalPatchMs,
        total: totalMs,
      },
      updatedAt: indexedAt,
    };

    return {
      repo: updatedRepo,
      summary,
      report,
    };
  }
}
