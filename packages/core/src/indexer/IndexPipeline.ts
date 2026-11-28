import { createHash } from 'node:crypto';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import {
  CodeGraph,
  computeNodeMetrics,
  computePageRank,
  computeRepoMetricsSummary,
  findCircularDependencies,
} from '../graph/index.js';
import {
  AnalyzerRegistry,
  buildGraphElements,
  createDefaultRegistry,
  scanRepository,
} from '../parsers/index.js';
import {
  SqliteGraphStore,
  type FileParseCacheEntry,
  type StoredSccCluster,
} from '../storage/index.js';
import type {
  IndexResponse,
  ParsedFileResult,
  RepoListItem,
  StageTimingsMs,
} from '../types/index.js';
import { inspectOwnGitRepository } from './GitDiffDetector.js';
import { GitHubSourceManager } from './GitHubSourceManager.js';

/** Tùy chọn lập chỉ mục một thư mục mã nguồn cục bộ. */
export interface IndexLocalOptions {
  path: string;
  name?: string;
  forceReindex?: boolean;
  includeTests?: boolean;
  maxFiles?: number;
}

/** Tùy chọn lập chỉ mục một repository GitHub công khai. */
export interface IndexGitHubOptions {
  repoUrl: string;
  branch?: string;
  name?: string;
  forceReindex?: boolean;
  includeTests?: boolean;
  maxFiles?: number;
}

/** Lỗi chuẩn hóa phát sinh trong quá trình chạy pipeline lập chỉ mục. */
export class IndexPipelineError extends Error {
  public readonly code: string;
  public readonly details?: unknown;

  constructor(code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'IndexPipelineError';
    this.code = code;
    this.details = details;
  }
}

/** Cấu hình phụ thuộc tiêm vào `IndexPipeline`. */
export interface IndexPipelineDeps {
  store: SqliteGraphStore;
  githubManager?: GitHubSourceManager;
  registry?: AnalyzerRegistry;
  onRepoReindexed?: (repoId: string) => void;
}

function roundMs(value: number): number {
  return Math.round(value * 100) / 100;
}

function slugifyName(raw: string): string {
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'repo';
}

function buildDeterministicRepoId(slugSource: string, canonicalIdentity: string): string {
  const hash = createHash('sha256').update(canonicalIdentity).digest('hex').slice(0, 8);
  return `${slugifyName(slugSource)}-${hash}`;
}

export function computeContentSignature(
  scannedFiles: Array<{ filePath: string; contentHash: string }>,
  includeTests: boolean,
  branch?: string,
  commitSha?: string,
): string {
  const hasher = createHash('sha256');
  hasher.update(`includeTests:${includeTests ? '1' : '0'}\n`);
  if (branch) {
    hasher.update(`branch:${branch}\n`);
  }
  if (commitSha) {
    hasher.update(`commit:${commitSha}\n`);
  }
  const sorted = [...scannedFiles].sort((a, b) => a.filePath.localeCompare(b.filePath));
  for (const file of sorted) {
    hasher.update(`${file.filePath}:${file.contentHash}\n`);
  }
  return hasher.digest('hex');
}

/**
 * Chuẩn hóa ID các cụm chu trình mức `file` và `symbol` để không trùng khóa chính trong SQLite.
 */
export function tagAndSortCycles(graph: CodeGraph): StoredSccCluster[] {
  const rawFileCycles = findCircularDependencies(graph, { level: 'file' });
  const rawSymbolCycles = findCircularDependencies(graph, { level: 'symbol' });

  return [
    ...rawFileCycles.map((cluster, idx) => ({
      ...cluster,
      id: `file-scc-${idx + 1}`,
      level: 'file' as const,
    })),
    ...rawSymbolCycles.map((cluster, idx) => ({
      ...cluster,
      id: `sym-scc-${idx + 1}`,
      level: 'symbol' as const,
    })),
  ].sort((a, b) => b.size - a.size || a.id.localeCompare(b.id));
}

/** Tính định danh tất định (`repoId`) cho một đường dẫn thư mục cục bộ. */
export function resolveLocalRepoIdentity(targetPath: string): {
  realRoot: string;
  repoId: string;
  defaultName: string;
} {
  const resolvedPath = resolve(targetPath);
  const realRoot = realpathSync(resolvedPath);
  const normalizedIdentity =
    process.platform === 'win32'
      ? `local:${realRoot.replace(/\\/g, '/').toLowerCase()}`
      : `local:${realRoot}`;
  const defaultName = basename(realRoot) || 'local-repo';
  return {
    realRoot,
    repoId: buildDeterministicRepoId(defaultName, normalizedIdentity),
    defaultName,
  };
}

/** Tính định danh tất định (`repoId`) cho một repository GitHub. */
export function resolveGitHubRepoId(owner: string, repo: string): string {
  const canonicalIdentity = `github:${owner.toLowerCase()}/${repo.toLowerCase()}`;
  return buildDeterministicRepoId(`${owner}-${repo}`, canonicalIdentity);
}

/**
 * Điều phối toàn bộ pipeline phân tích mã nguồn:
 * `scanRepository` -> `AnalyzerRegistry` (tái sử dụng cache theo `contentHash`) ->
 * `buildGraphElements` -> `CodeGraph` -> `Tarjan SCC` (`file` + `symbol`) ->
 * `Weighted PageRank` -> `NodeMetrics` -> `RepoMetricsSummary` -> `SqliteGraphStore`.
 */
export class IndexPipeline {
  private readonly store: SqliteGraphStore;
  private readonly githubManager: GitHubSourceManager;
  private readonly registry: AnalyzerRegistry;
  private readonly onRepoReindexed?: (repoId: string) => void;
  private registryInitPromise: Promise<void> | null = null;

  constructor(deps: IndexPipelineDeps) {
    this.store = deps.store;
    this.githubManager = deps.githubManager ?? new GitHubSourceManager();
    this.registry = deps.registry ?? createDefaultRegistry();
    this.onRepoReindexed = deps.onRepoReindexed;
  }

  /** Đảm bảo các grammar WASM chỉ khởi tạo một lần dù có nhiều request song song. */
  private async ensureRegistryInitialized(): Promise<void> {
    if (!this.registryInitPromise) {
      this.registryInitPromise = this.registry.initAll().catch((error) => {
        this.registryInitPromise = null;
        throw error;
      });
    }
    await this.registryInitPromise;
  }

  /** Lập chỉ mục thư mục mã nguồn cục bộ và lưu kết quả vào SQLite. */
  public async indexLocal(options: IndexLocalOptions): Promise<IndexResponse> {
    const rawPath = options.path?.trim();
    if (!rawPath) {
      throw new IndexPipelineError('INVALID_PATH', 'Repository path is required.');
    }

    const resolvedPath = resolve(rawPath);
    if (!existsSync(resolvedPath)) {
      throw new IndexPipelineError(
        'INVALID_PATH',
        `Directory does not exist: ${resolvedPath}`,
        { path: resolvedPath },
      );
    }

    const stats = statSync(resolvedPath);
    if (!stats.isDirectory()) {
      throw new IndexPipelineError(
        'INVALID_PATH',
        `Path is not a directory: ${resolvedPath}`,
        { path: resolvedPath },
      );
    }

    const { realRoot, repoId, defaultName } = resolveLocalRepoIdentity(resolvedPath);
    const gitInfo = inspectOwnGitRepository(realRoot);

    return this.runPipeline({
      repoId,
      name: options.name?.trim() || defaultName,
      sourceType: 'local',
      sourcePathOrUrl: realRoot,
      rootDir: realRoot,
      branch: gitInfo.isOwnGit ? gitInfo.branch : undefined,
      commitSha: gitInfo.isOwnGit ? gitInfo.headCommitSha : undefined,
      forceReindex: options.forceReindex ?? false,
      includeTests: options.includeTests ?? true,
      maxFiles: options.maxFiles,
    });
  }

  /** Clone nông repository GitHub vào cache cô lập và chạy pipeline lập chỉ mục. */
  public async indexGitHub(options: IndexGitHubOptions): Promise<IndexResponse> {
    const prepared = this.githubManager.prepareRepository({
      repoUrl: options.repoUrl,
      branch: options.branch,
      forceReindex: options.forceReindex,
    });

    const canonicalIdentity = `github:${prepared.owner.toLowerCase()}/${prepared.repo.toLowerCase()}`;
    const repoId = buildDeterministicRepoId(
      `${prepared.owner}-${prepared.repo}`,
      canonicalIdentity,
    );

    return this.runPipeline({
      repoId,
      name: options.name?.trim() || `${prepared.owner}/${prepared.repo}`,
      sourceType: 'github',
      sourcePathOrUrl: prepared.canonicalUrl,
      rootDir: prepared.localPath,
      branch: prepared.branch,
      commitSha: prepared.commitSha,
      forceReindex: options.forceReindex ?? false,
      includeTests: options.includeTests ?? true,
      maxFiles: options.maxFiles,
    });
  }

  private async runPipeline(params: {
    repoId: string;
    name: string;
    sourceType: 'local' | 'github';
    sourcePathOrUrl: string;
    rootDir: string;
    branch?: string;
    commitSha?: string;
    forceReindex: boolean;
    includeTests: boolean;
    maxFiles?: number;
  }): Promise<IndexResponse> {
    const totalStart = performance.now();

    // 1. Quét toàn bộ tệp nguồn và tính SHA-256 contentHash.
    const scanStart = performance.now();
    const scannedFiles = await scanRepository(params.rootDir, {
      includeTests: params.includeTests,
      maxFiles: params.maxFiles,
    });
    const scanMs = roundMs(performance.now() - scanStart);

    const contentSignature = computeContentSignature(
      scannedFiles,
      params.includeTests,
      params.branch,
      params.commitSha,
    );

    // Kiểm tra cache toàn repo khi không ép re-index và toàn bộ file/branch/commit trùng khớp.
    if (!params.forceReindex) {
      const existingMeta = this.store.getRepoMeta(params.repoId);
      if (
        existingMeta &&
        existingMeta.contentSignature === contentSignature &&
        existingMeta.includeTests === params.includeTests &&
        existingMeta.repo.name === params.name
      ) {
        const summary = this.store.loadSummary(params.repoId);
        if (summary) {
          return {
            repo: existingMeta.repo,
            summary,
            cached: true,
          };
        }
      }
    }

    // 2. Phân tích AST bằng web-tree-sitter (tận dụng cache theo file nếu contentHash không đổi).
    const parseStart = performance.now();
    await this.ensureRegistryInitialized();
    const fileCache = params.forceReindex
      ? new Map<string, FileParseCacheEntry>()
      : this.store.loadFileParseCache(params.repoId);

    const parsedFiles: ParsedFileResult[] = [];
    const nextCacheEntries: FileParseCacheEntry[] = [];

    for (const file of scannedFiles) {
      const cachedEntry = fileCache.get(file.filePath);
      if (cachedEntry && cachedEntry.contentHash === file.contentHash) {
        parsedFiles.push(cachedEntry.parsed);
        nextCacheEntries.push(cachedEntry);
        continue;
      }

      const analyzer =
        this.registry.getForExtension(extname(file.filePath)) ??
        this.registry.getForLanguage(file.language);
      if (!analyzer) {
        continue;
      }

      const parsed = await analyzer.parseFile(file.filePath, file.sourceCode, file.contentHash);
      parsedFiles.push(parsed);
      nextCacheEntries.push({
        filePath: file.filePath,
        contentHash: file.contentHash,
        parsed,
      });
    }
    const parseMs = roundMs(performance.now() - parseStart);

    // 3. Xây dựng tập đỉnh, tập cạnh và cấu trúc CodeGraph.
    const graphBuildStart = performance.now();
    const { nodes, edges } = buildGraphElements(parsedFiles);
    const graph = new CodeGraph();
    for (const node of nodes) {
      graph.addNode(node);
    }
    for (const edge of edges) {
      graph.addEdge(edge);
    }
    const graphBuildMs = roundMs(performance.now() - graphBuildStart);

    // 4. Chạy các thuật toán tự cài đặt: Tarjan SCC (cả mức file và mức symbol), Weighted PageRank, NodeMetrics.
    const algoStart = performance.now();
    const taggedCycles = tagAndSortCycles(graph);

    const pageRank = computePageRank(graph);
    const nodeMetricsMap = computeNodeMetrics(graph, pageRank, taggedCycles);
    const indexedAt = new Date().toISOString();
    const algorithmsMs = roundMs(performance.now() - algoStart);

    // 5. Lưu snapshot đồ thị và cập nhật thời gian persist thực tế.
    const persistStart = performance.now();
    const initialTimings: StageTimingsMs = {
      scan: scanMs,
      parse: parseMs,
      graphBuild: graphBuildMs,
      algorithms: algorithmsMs,
      persist: 0,
      total: 0,
    };

    const summary = computeRepoMetricsSummary({
      repoId: params.repoId,
      graph,
      pageRank,
      cycles: taggedCycles,
      nodeMetrics: nodeMetricsMap,
      timingsMs: initialTimings,
      indexedAt,
    });

    const repo: RepoListItem = {
      repoId: params.repoId,
      name: params.name,
      sourceType: params.sourceType,
      sourcePathOrUrl: params.sourcePathOrUrl,
      branch: params.branch,
      commitSha: params.commitSha,
      totalFiles: summary.totalFiles,
      totalNodes: summary.totalNodes,
      totalEdges: summary.totalEdges,
      cycleCount: summary.cycleCount,
      indexedAt,
    };

    this.store.saveIndexResult({
      repo,
      rootDir: params.rootDir,
      graph,
      summary,
      nodeMetrics: nodeMetricsMap,
      cycles: taggedCycles,
      contentSignature,
      includeTests: params.includeTests,
    });
    this.store.saveFileParseCache(params.repoId, nextCacheEntries);
    // Hủy chỉ mục retrieval cũ khi đồ thị mã nguồn thay đổi để tránh trả kết quả lỗi thời.
    this.store.deleteRetrievalIndex(params.repoId);
    this.onRepoReindexed?.(params.repoId);

    const persistMs = roundMs(performance.now() - persistStart);
    const totalMs = roundMs(performance.now() - totalStart);
    summary.timingsMs = {
      scan: scanMs,
      parse: parseMs,
      graphBuild: graphBuildMs,
      algorithms: algorithmsMs,
      persist: persistMs,
      total: totalMs,
    };
    this.store.updateSummary(params.repoId, summary);

    return {
      repo,
      summary,
      cached: false,
    };
  }
}
