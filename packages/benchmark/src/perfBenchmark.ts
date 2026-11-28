import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import {
  CodeGraph,
  IncrementalUpdater,
  IndexPipeline,
  RetrievalService,
  SqliteGraphStore,
  type BenchmarkScalePreset,
  type EmbeddingProviderId,
  type IncrementalBenchmarkSection,
  type IncrementalScaleTrial,
  type PerformanceBenchmarkSection,
  type RetrievalMode,
} from '@codeatlas/core';
import {
  commitAllInTempGitRepo,
  copyRepoSources,
  initTempGitRepo,
  safeRemoveTempDir,
} from './gitUtils.js';
import { computeLatencyPercentiles, roundMetric } from './metrics.js';
import { generateSyntheticPolyglotRepo } from './syntheticGenerator.js';

const ALL_RETRIEVAL_MODES: readonly RetrievalMode[] = [
  'bm25',
  'vector',
  'hybrid',
  'graph-augmented',
];

/** Tính tổng kích thước tệp SQLite chính kèm tệp WAL/SHM (đơn vị KB). */
function measureSqliteSizeKb(dbPath: string): number {
  let totalBytes = 0;
  for (const suffix of ['', '-wal', '-shm']) {
    const candidate = `${dbPath}${suffix}`;
    if (existsSync(candidate)) {
      totalBytes += statSync(candidate).size;
    }
  }
  return roundMetric(totalBytes / 1024, 2);
}

/**
 * Tạo danh sách câu truy vấn đại diện từ chính các symbol hàng đầu của đồ thị
 * để đo phân vị độ trễ truy vấn thực tế trên cả 4 chế độ retrieval.
 */
function buildBenchmarkQueries(graph: CodeGraph, minCount: number): string[] {
  const candidates: string[] = [];
  const symbols = graph
    .getSymbolNodes()
    .filter((node) => node.name && node.name.length >= 3)
    .slice(0, 24);

  for (const sym of symbols) {
    const parts = [sym.name, sym.filePath.replace(/[/.]/g, ' ')];
    candidates.push(parts.join(' '));
  }

  const fallbacks = [
    'worker pipeline format task execution',
    'session authentication bearer token validation',
    'graph strongly connected cycle dependency',
    'cache eviction priority key lookup',
    'billing checkout discount calculation',
    'retry backoff scheduler lease lock',
  ];

  const queries = [...candidates];
  let idx = 0;
  while (queries.length < minCount) {
    queries.push(fallbacks[idx % fallbacks.length]!);
    idx += 1;
  }
  return queries.slice(0, minCount);
}

/**
 * Kiểm chứng tính toàn vẹn tuyệt đối (exact graph parity) giữa đồ thị cập nhật gia tăng
 * và đồ thị lập chỉ mục toàn bộ từ đầu:
 * - Tập đỉnh phải trùng khớp hoàn toàn về ID, kind, filePath và qualifiedName.
 * - Tập cạnh phải trùng khớp hoàn toàn về ID, source, target, kind và weight.
 */
function verifyGraphParity(incGraph: CodeGraph, fullGraph: CodeGraph): boolean {
  if (
    incGraph.nodeCount !== fullGraph.nodeCount ||
    incGraph.edgeCount !== fullGraph.edgeCount
  ) {
    return false;
  }

  for (const fullNode of fullGraph.getAllNodes()) {
    const incNode = incGraph.getNode(fullNode.id);
    if (!incNode) {
      return false;
    }
    if (
      incNode.kind !== fullNode.kind ||
      incNode.filePath !== fullNode.filePath ||
      incNode.qualifiedName !== fullNode.qualifiedName
    ) {
      return false;
    }
  }

  for (const fullEdge of fullGraph.getAllEdges()) {
    const incEdge = incGraph.getEdge(fullEdge.id);
    if (!incEdge) {
      return false;
    }
    if (
      incEdge.source !== fullEdge.source ||
      incEdge.target !== fullEdge.target ||
      incEdge.kind !== fullEdge.kind ||
      Math.abs(incEdge.weight - fullEdge.weight) > 1e-9
    ) {
      return false;
    }
  }

  return true;
}

/**
 * Chèn thêm một hàm xuất hợp lệ vào cuối tệp `.ts`/`.js`/`.py` trong repo tạm để tạo đột biến AST thực tế
 * mà không phá vỡ cú pháp hay làm đứt các import sẵn có của repository.
 */
function mutateSourceFileForTrial(
  absPath: string,
  trialIndex: number,
  fileIndex: number,
): void {
  const existing = readFileSync(absPath, 'utf8');
  const ext = extname(absPath).toLowerCase();
  const suffix =
    ext === '.py'
      ? `\n\ndef _bench_delta_${trialIndex}_${fileIndex}(x: int) -> int:\n    return x + ${trialIndex + fileIndex + 1}\n`
      : `\nexport function _benchDelta_${trialIndex}_${fileIndex}(x: number): number {\n  return x + ${trialIndex + fileIndex + 1};\n}\n`;
  writeFileSync(absPath, `${existing}${suffix}`, 'utf8');
}

/**
 * Chạy benchmark Trục 1A — Hiệu năng lập chỉ mục, dung lượng SQLite/RAM, thông lượng tệp/giây
 * và phân vị độ trễ truy vấn (`p50`, `p95`, `p99`) trên cả 4 chế độ retrieval.
 * Ở chế độ `standard`, đo thêm 3 mốc khả năng mở rộng tổng hợp (24, 60, 120 tệp) so sánh Full vs 1-file Incremental.
 */
export async function runPerformanceBenchmark(params: {
  repoRoot: string;
  repoName: string;
  providerId: EmbeddingProviderId;
  model?: string;
  apiKey?: string;
  apiBaseUrl?: string;
  scalePreset: BenchmarkScalePreset;
  topK?: number;
}): Promise<PerformanceBenchmarkSection> {
  const tempDir = mkdtempSync(join(tmpdir(), 'codeatlas-perf-'));
  let store: SqliteGraphStore | undefined;

  try {
    const dbPath = join(tempDir, 'perf.db');
    store = new SqliteGraphStore(dbPath);
    const pipeline = new IndexPipeline({ store });
    const indexed = await pipeline.indexLocal({
      path: params.repoRoot,
      name: params.repoName,
      forceReindex: true,
    });

    const retrievalService = new RetrievalService({
      store,
      modelCacheDir: join(tempDir, 'models'),
    });
    await retrievalService.buildIndex(indexed.repo.repoId, {
      provider: params.providerId,
      ...(params.model ? { model: params.model } : {}),
      ...(params.apiKey ? { apiKey: params.apiKey } : {}),
      ...(params.apiBaseUrl ? { apiBaseUrl: params.apiBaseUrl } : {}),
      forceRebuild: true,
    });

    const graph = store.loadGraph(indexed.repo.repoId);
    if (!graph) {
      throw new Error(`Failed to reload graph for performance benchmark: ${indexed.repo.repoId}`);
    }

    const topK = Math.max(1, params.topK ?? 10);
    const minQueryCount = params.scalePreset === 'standard' ? 16 : 8;
    const queries = buildBenchmarkQueries(graph, minQueryCount);

    const queryLatencyByMode: Record<
      RetrievalMode,
      ReturnType<typeof computeLatencyPercentiles>
    > = {
      bm25: computeLatencyPercentiles([]),
      vector: computeLatencyPercentiles([]),
      hybrid: computeLatencyPercentiles([]),
      'graph-augmented': computeLatencyPercentiles([]),
    };

    for (const mode of ALL_RETRIEVAL_MODES) {
      const latencies: number[] = [];
      for (const queryText of queries) {
        const start = performance.now();
        await retrievalService.query(indexed.repo.repoId, {
          query: queryText,
          mode,
          topK,
          provider: params.providerId,
          ...(params.model ? { model: params.model } : {}),
          ...(params.apiKey ? { apiKey: params.apiKey } : {}),
          ...(params.apiBaseUrl ? { apiBaseUrl: params.apiBaseUrl } : {}),
        });
        latencies.push(performance.now() - start);
      }
      queryLatencyByMode[mode] = computeLatencyPercentiles(latencies);
    }

    const totalMs = indexed.summary.timingsMs.total;
    const filesPerSecond =
      totalMs > 0
        ? roundMetric((indexed.summary.totalFiles / totalMs) * 1000, 2)
        : 0;
    const heapUsedMb = roundMetric(process.memoryUsage().heapUsed / (1024 * 1024), 2);
    const dbSizeKb = measureSqliteSizeKb(dbPath);

    let scalabilityTiers: PerformanceBenchmarkSection['scalabilityTiers'];
    if (params.scalePreset === 'standard') {
      scalabilityTiers = [];
      for (const tierFiles of [24, 60, 120]) {
        const tierDir = join(tempDir, `tier-${tierFiles}`);
        const tierDbPath = join(tempDir, `tier-${tierFiles}.db`);
        let tierStore: SqliteGraphStore | undefined;
        try {
          const generated = await generateSyntheticPolyglotRepo(tierDir, {
            fileCount: tierFiles,
            seed: 100 + tierFiles,
          });
          initTempGitRepo(tierDir, `chore: synthetic tier ${tierFiles}`);
          tierStore = new SqliteGraphStore(tierDbPath);
          const tierPipeline = new IndexPipeline({ store: tierStore });
          const fullStart = performance.now();
          const fullRes = await tierPipeline.indexLocal({
            path: tierDir,
            name: `synthetic-${tierFiles}`,
            forceReindex: true,
          });
          const fullIndexMs = roundMetric(performance.now() - fullStart, 2);

          const targetRel = generated.filePaths[Math.min(1, generated.filePaths.length - 1)]!;
          mutateSourceFileForTrial(join(tierDir, targetRel), tierFiles, 0);
          commitAllInTempGitRepo(tierDir, `feat: 1-file mutation tier ${tierFiles}`, {
            trackedOnly: true,
          });

          const updater = new IncrementalUpdater({ store: tierStore });
          const incStart = performance.now();
          await updater.runIncrementalUpdate(fullRes.repo.repoId, {
            mode: 'git-diff',
            updateRetrieval: false,
          });
          const incremental1FileMs = roundMetric(
            Math.max(performance.now() - incStart, 0.01),
            2,
          );
          const tierDbKb = measureSqliteSizeKb(tierDbPath);

          scalabilityTiers.push({
            tier: `${tierFiles} files`,
            files: fullRes.summary.totalFiles,
            symbols: fullRes.summary.totalSymbols,
            fullIndexMs,
            incremental1FileMs,
            speedup: roundMetric(fullIndexMs / Math.max(incremental1FileMs, 0.01), 2),
            dbSizeKb: tierDbKb,
          });
        } finally {
          tierStore?.close();
        }
      }
    }

    return {
      repoName: params.repoName,
      totalFiles: indexed.summary.totalFiles,
      totalSymbols: indexed.summary.totalSymbols,
      totalNodes: indexed.summary.totalNodes,
      totalEdges: indexed.summary.totalEdges,
      heapUsedMb,
      dbSizeKb,
      filesPerSecond,
      indexTimingsMs: indexed.summary.timingsMs,
      queryLatencyByMode,
      ...(scalabilityTiers ? { scalabilityTiers } : {}),
    };
  } finally {
    store?.close();
    safeRemoveTempDir(tempDir);
  }
}

/**
 * Chạy benchmark Trục 1B — So sánh tốc độ Lập chỉ mục Toàn bộ (Full Re-index) với
 * Cập nhật Gia tăng (`IncrementalUpdater`) trên các tỷ lệ đột biến tăng dần (1 tệp, ~5%, ~15%, ~25%)
 * trong một Git repository tạm cô lập hoàn toàn trong `os.tmpdir()`.
 *
 * Công thức đánh giá:
 *   speedup           = fullIndexMs / incrementalIndexMs
 *   parseReductionPct = ((totalFiles - reparsedFiles) / totalFiles) * 100
 *   graphParityOk     = khớp 100% tập đỉnh V và tập cạnh E với lần Full Re-index độc lập
 */
export async function runIncrementalSpeedupBenchmark(params: {
  repoRoot: string;
  repoName: string;
  scalePreset: BenchmarkScalePreset;
}): Promise<IncrementalBenchmarkSection> {
  const workRepoDir = mkdtempSync(join(tmpdir(), 'codeatlas-inc-repo-'));
  const dbDir = mkdtempSync(join(tmpdir(), 'codeatlas-inc-db-'));
  let incStore: SqliteGraphStore | undefined;

  try {
    copyRepoSources(resolve(params.repoRoot), workRepoDir);
    initTempGitRepo(workRepoDir, 'chore: baseline repository snapshot');

    incStore = new SqliteGraphStore(join(dbDir, 'incremental.db'));
    const baselinePipeline = new IndexPipeline({ store: incStore });
    const baseline = await baselinePipeline.indexLocal({
      path: workRepoDir,
      name: params.repoName,
      forceReindex: true,
    });

    const baselineGraph = incStore.loadGraph(baseline.repo.repoId);
    if (!baselineGraph) {
      throw new Error('Baseline graph failed to load for incremental speedup benchmark.');
    }

    const filePaths = baselineGraph
      .getFileNodes()
      .map((node) => node.filePath)
      .sort((a, b) => a.localeCompare(b));
    const totalFiles = filePaths.length;

    const trialSpecs: Array<{ label: string; ratio: number; minFiles: number }> = [
      { label: '1 file', ratio: 1 / Math.max(1, totalFiles), minFiles: 1 },
      { label: '~5% files', ratio: 0.05, minFiles: 1 },
      { label: '~15% files', ratio: 0.15, minFiles: Math.min(2, Math.max(1, totalFiles)) },
    ];
    if (params.scalePreset === 'standard') {
      trialSpecs.push({
        label: '~25% files',
        ratio: 0.25,
        minFiles: Math.min(3, Math.max(1, totalFiles)),
      });
    }

    const updater = new IncrementalUpdater({ store: incStore });
    const trials: IncrementalScaleTrial[] = [];

    for (let trialIdx = 0; trialIdx < trialSpecs.length; trialIdx += 1) {
      const spec = trialSpecs[trialIdx]!;
      const targetCount = Math.min(
        totalFiles,
        Math.max(spec.minFiles, Math.round(totalFiles * spec.ratio)),
      );

      // Chọn tệp xoay vòng tất định và ở trial >= 2 thêm 1 tệp mới để kiểm thử cả nhánh added + modified.
      let changedCount = 0;
      for (let k = 0; k < targetCount; k += 1) {
        const fileRel = filePaths[(trialIdx * 2 + k) % totalFiles]!;
        mutateSourceFileForTrial(join(workRepoDir, fileRel), trialIdx + 1, k);
        changedCount += 1;
      }

      let addedNewFile = false;
      if (trialIdx >= 2 && totalFiles >= 2) {
        const addedRel = join(workRepoDir, 'ts', `_bench_added_${trialIdx}.ts`);
        mkdirSync(join(workRepoDir, 'ts'), { recursive: true });
        writeFileSync(
          addedRel,
          `export function addedBenchHelper${trialIdx}(n: number): number {\n  return n * ${trialIdx + 2};\n}\n`,
          'utf8',
        );
        changedCount += 1;
        addedNewFile = true;
      }

      commitAllInTempGitRepo(workRepoDir, `bench: trial ${spec.label}`, {
        trackedOnly: !addedNewFile,
      });

      const incStart = performance.now();
      const incRes = await updater.runIncrementalUpdate(baseline.repo.repoId, {
        mode: 'git-diff',
        updateRetrieval: false,
      });
      const incrementalIndexMs = roundMetric(
        Math.max(performance.now() - incStart, 0.01),
        2,
      );

      let freshStore: SqliteGraphStore | undefined;
      let fullIndexMs = 0;
      let parityOk = false;

      try {
        freshStore = new SqliteGraphStore(join(dbDir, `full-trial-${trialIdx}.db`));
        const fullPipeline = new IndexPipeline({ store: freshStore });
        const fullStart = performance.now();
        const fullRes = await fullPipeline.indexLocal({
          path: workRepoDir,
          name: params.repoName,
          forceReindex: true,
        });
        fullIndexMs = roundMetric(Math.max(performance.now() - fullStart, 0.01), 2);

        const incGraphAfter = incStore.loadGraph(baseline.repo.repoId);
        const fullGraphAfter = freshStore.loadGraph(fullRes.repo.repoId);
        parityOk =
          Boolean(incGraphAfter) &&
          Boolean(fullGraphAfter) &&
          verifyGraphParity(incGraphAfter!, fullGraphAfter!);
      } finally {
        freshStore?.close();
      }

      const currentTotalFiles = Math.max(1, incRes.report.totalFiles);
      const parseReductionPct = roundMetric(
        ((currentTotalFiles - incRes.report.reparsedFiles) / currentTotalFiles) * 100,
        2,
      );
      const speedup = roundMetric(fullIndexMs / Math.max(incrementalIndexMs, 0.01), 2);

      trials.push({
        label: spec.label,
        mutationRatio: roundMetric(changedCount / currentTotalFiles, 4),
        changedFileCount: changedCount,
        fullIndexMs,
        incrementalIndexMs,
        speedup,
        parseReductionPct,
        cacheHitRate: roundMetric(incRes.report.cacheHitRate, 4),
        graphParityOk: parityOk,
      });
    }

    const avgSpeedup =
      trials.length > 0
        ? roundMetric(
            trials.reduce((sum, item) => sum + item.speedup, 0) / trials.length,
            2,
          )
        : 0;
    const maxSpeedup =
      trials.length > 0
        ? roundMetric(Math.max(...trials.map((item) => item.speedup)), 2)
        : 0;

    return {
      repoName: params.repoName,
      totalFiles,
      trials,
      avgSpeedup,
      maxSpeedup,
    };
  } finally {
    incStore?.close();
    safeRemoveTempDir(workRepoDir);
    safeRemoveTempDir(dbDir);
  }
}
