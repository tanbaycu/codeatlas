import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import {
  CodeGraph,
  IndexPipeline,
  RetrievalService,
  SqliteGraphStore,
  type EmbeddingProviderId,
  type RetrievalEvalMetrics,
  type RetrievalMode,
  type SweBenchBenchmarkSection,
  type SweBenchCaseResult,
} from '@codeatlas/core';
import { safeRemoveTempDir } from './gitUtils.js';
import {
  aggregateRetrievalEvalMetrics,
  computeMRR,
  computeNDCGAtK,
  computePrecisionAtK,
  computeRecallAtK,
  deduplicateRankedFiles,
  normalizeBenchmarkFilePath,
  roundMetric,
  type CaseRetrievalMetricsInput,
} from './metrics.js';

const ALL_MODES: readonly RetrievalMode[] = [
  'bm25',
  'vector',
  'hybrid',
  'graph-augmented',
];

/** Định dạng bản ghi thô của một tác vụ trong bộ dữ liệu SWE-bench Lite. */
export interface SweBenchRawTask {
  instance_id: string;
  repo: string;
  base_commit?: string;
  problem_statement: string;
  patch: string;
}

function cleanDiffHeaderPath(rawPath: string, stripPrefix?: 'a/' | 'b/'): string | null {
  const withoutTab = rawPath.split('\t')[0] ?? rawPath;
  const unquoted = withoutTab.trim().replace(/^"(.*)"$/, '$1');
  if (!unquoted || unquoted === '/dev/null' || unquoted === 'dev/null') {
    return null;
  }
  const posix = unquoted.replace(/\\/g, '/');
  const stripped =
    stripPrefix && posix.startsWith(stripPrefix)
      ? posix.slice(stripPrefix.length)
      : posix.replace(/^(?:a|b)\//, '');
  const normalized = normalizeBenchmarkFilePath(stripped);
  if (!normalized || normalized === 'dev/null') {
    return null;
  }
  return normalized;
}

/**
 * Trích xuất danh sách đường dẫn tệp tương đối POSIX từ chuỗi unified diff (`patch`).
 * Xử lý sạch các dòng `diff --git a/... b/...`, `--- a/...`, `+++ b/...`, bỏ qua `/dev/null`
 * (tệp mới tạo hoặc đã xóa) và khử trùng lặp theo thứ tự xuất hiện.
 */
export function parseUnifiedDiffPatch(patch: string): string[] {
  const files: string[] = [];
  const seen = new Set<string>();

  const pushFile = (candidate: string | null): void => {
    if (!candidate || seen.has(candidate)) {
      return;
    }
    seen.add(candidate);
    files.push(candidate);
  };

  for (const rawLine of patch.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (line.startsWith('diff --git ')) {
      const match = /^diff --git\s+("[^"]+"|\S+)\s+("[^"]+"|\S+)/.exec(line);
      if (match) {
        const left = cleanDiffHeaderPath(match[1]!, 'a/');
        const right = cleanDiffHeaderPath(match[2]!, 'b/');
        pushFile(right ?? left);
      }
      continue;
    }

    if (line.startsWith('--- ')) {
      pushFile(cleanDiffHeaderPath(line.slice(4), 'a/'));
      continue;
    }

    if (line.startsWith('+++ ')) {
      pushFile(cleanDiffHeaderPath(line.slice(4), 'b/'));
    }
  }

  return files;
}

/**
 * Trích xuất danh sách symbol ground-truth chạm bởi các hunk `@@ -old +new @@` trong patch.
 */
function extractGroundTruthSymbolsFromPatch(
  patch: string,
  graph: CodeGraph,
  groundTruthFiles: string[],
): string[] {
  const lineRangesByFile = new Map<string, Array<{ start: number; end: number }>>();
  let currentFile: string | null = null;

  for (const rawLine of patch.split(/\r?\n/)) {
    if (rawLine.startsWith('diff --git ')) {
      const match = /^diff --git\s+("[^"]+"|\S+)\s+("[^"]+"|\S+)/.exec(rawLine);
      currentFile = match ? cleanDiffHeaderPath(match[2]!, 'b/') ?? cleanDiffHeaderPath(match[1]!, 'a/') : null;
      continue;
    }
    if (rawLine.startsWith('--- ')) {
      const parsed = cleanDiffHeaderPath(rawLine.slice(4), 'a/');
      if (parsed) currentFile = parsed;
      continue;
    }
    if (rawLine.startsWith('+++ ')) {
      const parsed = cleanDiffHeaderPath(rawLine.slice(4), 'b/');
      if (parsed) currentFile = parsed;
      continue;
    }
    if (rawLine.startsWith('@@ ') && currentFile) {
      const hunkMatch = /^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@/.exec(rawLine);
      if (hunkMatch) {
        const start = Number(hunkMatch[1]);
        const count = Number(hunkMatch[2] ?? '1');
        const list = lineRangesByFile.get(currentFile) ?? [];
        list.push({ start, end: start + Math.max(1, count) - 1 });
        lineRangesByFile.set(currentFile, list);
      }
    }
  }

  const matchedSymbols: string[] = [];
  const seen = new Set<string>();
  for (const filePath of groundTruthFiles) {
    const symbols = graph.getSymbolsInFile(filePath);
    const hunks = lineRangesByFile.get(filePath) ?? [];
    for (const sym of symbols) {
      if (!sym.range) {
        continue;
      }
      const overlaps = hunks.some(
        (h) => sym.range!.start.line <= h.end && sym.range!.end.line >= h.start,
      );
      if (overlaps && !seen.has(sym.qualifiedName)) {
        seen.add(sym.qualifiedName);
        matchedSymbols.push(sym.qualifiedName);
      }
    }
  }

  // Fallback lấy symbol export đầu tiên trong tệp nếu patch chỉ sửa hằng số ngoài range hàm/class.
  if (matchedSymbols.length === 0) {
    for (const filePath of groundTruthFiles) {
      for (const sym of graph.getSymbolsInFile(filePath)) {
        if (!seen.has(sym.qualifiedName)) {
          seen.add(sym.qualifiedName);
          matchedSymbols.push(sym.qualifiedName);
          break;
        }
      }
    }
  }

  return matchedSymbols;
}

/** Nạp và kiểm tra tính hợp lệ của tệp JSON chứa bộ bài toán SWE-bench Lite. */
export function loadSweBenchDataset(datasetPath: string): SweBenchRawTask[] {
  const raw = readFileSync(datasetPath, 'utf8');
  const parsed = JSON.parse(raw) as unknown;
  if (!Array.isArray(parsed)) {
    throw new Error(`Invalid SWE-bench dataset format (expected JSON array): ${datasetPath}`);
  }
  return parsed.map((item, idx) => {
    const obj = item as Partial<SweBenchRawTask>;
    if (!obj || typeof obj.instance_id !== 'string' || typeof obj.problem_statement !== 'string' || typeof obj.patch !== 'string') {
      throw new Error(`Invalid SWE-bench task entry at index ${idx} in ${datasetPath}`);
    }
    return {
      instance_id: obj.instance_id,
      repo: typeof obj.repo === 'string' ? obj.repo : 'unknown',
      ...(typeof obj.base_commit === 'string' ? { base_commit: obj.base_commit } : {}),
      problem_statement: obj.problem_statement,
      patch: obj.patch,
    };
  });
}

/**
 * Tính mức cải thiện tương đối (%) của `graph-augmented` so với baseline `bm25`:
 *
 *   deltaPct = ((graphVal - bm25Val) / bm25Val) * 100   (khi bm25Val > 0)
 *            = 100                                      (khi bm25Val = 0 và graphVal > 0)
 *            = 0                                        (khi cả hai bằng 0)
 */
function computeRelativeDeltaPct(graphVal: number, bm25Val: number): number {
  if (bm25Val > 1e-9) {
    return roundMetric(((graphVal - bm25Val) / bm25Val) * 100, 2);
  }
  if (graphVal > 1e-9) {
    return 100;
  }
  return 0;
}

/**
 * Chạy benchmark Trục 2B — Đánh giá định lượng Ablation Study trên bộ SWE-bench Lite Sample:
 * - Lập chỉ mục mã nguồn mục tiêu (`IndexPipeline`) và chỉ mục retrieval (`RetrievalService`)
 *   trong SQLite tạm cô lập.
 * - Dùng mỗi `problem_statement` chạy đối chiếu cả 4 chế độ (`bm25`, `vector`, `hybrid`, `graph-augmented`).
 * - Khử trùng lặp `filePath` trước khi chấm `Recall@5`, `Recall@10`, `Precision@5`, `MRR`, `NDCG@10`
 *   và thống kê `graphOnlyRecoveredFiles` (các tệp đúng mà Graph-Augmented cứu được khi BM25 bỏ sót).
 */
export async function runSweBenchBenchmark(params: {
  datasetPath: string;
  repoRoot: string;
  providerId: EmbeddingProviderId;
  model?: string;
  apiKey?: string;
  apiBaseUrl?: string;
  topK?: number;
}): Promise<SweBenchBenchmarkSection> {
  const tasks = loadSweBenchDataset(params.datasetPath);
  const tempDir = mkdtempSync(join(tmpdir(), 'codeatlas-swebench-'));
  let store: SqliteGraphStore | undefined;

  try {
    store = new SqliteGraphStore(join(tempDir, 'swebench.db'));
    const pipeline = new IndexPipeline({ store });
    const indexed = await pipeline.indexLocal({
      path: params.repoRoot,
      name: basename(params.repoRoot) || 'swebench-repo',
      forceReindex: true,
    });
    const graph = store.loadGraph(indexed.repo.repoId);
    if (!graph) {
      throw new Error('Failed to load graph for SWE-bench evaluation.');
    }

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

    const evalTopK = Math.max(10, params.topK ?? 10);
    const perModeCases: Record<RetrievalMode, CaseRetrievalMetricsInput[]> = {
      bm25: [],
      vector: [],
      hybrid: [],
      'graph-augmented': [],
    };
    const perModeLatencies: Record<RetrievalMode, number[]> = {
      bm25: [],
      vector: [],
      hybrid: [],
      'graph-augmented': [],
    };
    const graphOnlyFlags: boolean[] = [];
    const cases: SweBenchCaseResult[] = [];

    for (const task of tasks) {
      const groundTruthFiles = parseUnifiedDiffPatch(task.patch);
      const groundTruthSymbols = extractGroundTruthSymbolsFromPatch(
        task.patch,
        graph,
        groundTruthFiles,
      );

      const ablation = await retrievalService.runAblation(indexed.repo.repoId, {
        query: task.problem_statement,
        topK: evalTopK,
        provider: params.providerId,
        ...(params.model ? { model: params.model } : {}),
        ...(params.apiKey ? { apiKey: params.apiKey } : {}),
        ...(params.apiBaseUrl ? { apiBaseUrl: params.apiBaseUrl } : {}),
      });

      const recallAt5ByMode: Record<RetrievalMode, number> = {
        bm25: 0,
        vector: 0,
        hybrid: 0,
        'graph-augmented': 0,
      };
      const mrrByMode: Record<RetrievalMode, number> = {
        bm25: 0,
        vector: 0,
        hybrid: 0,
        'graph-augmented': 0,
      };

      const rankedFilesByMode: Record<RetrievalMode, string[]> = {
        bm25: [],
        vector: [],
        hybrid: [],
        'graph-augmented': [],
      };

      for (const mode of ALL_MODES) {
        const modeRes = ablation.results[mode];
        const retrievedFiles = deduplicateRankedFiles(modeRes.hits.map((h) => h.filePath));
        rankedFilesByMode[mode] = retrievedFiles;

        const r5 = computeRecallAtK(retrievedFiles, groundTruthFiles, 5);
        const r10 = computeRecallAtK(retrievedFiles, groundTruthFiles, 10);
        const p5 = computePrecisionAtK(retrievedFiles, groundTruthFiles, 5);
        const mrr = computeMRR(retrievedFiles, groundTruthFiles);
        const ndcg10 = computeNDCGAtK(retrievedFiles, groundTruthFiles, 10);

        recallAt5ByMode[mode] = roundMetric(r5, 4);
        mrrByMode[mode] = roundMetric(mrr, 4);

        perModeCases[mode].push({
          recallAt5: r5,
          recallAt10: r10,
          precisionAt5: p5,
          mrr,
          ndcgAt10: ndcg10,
        });
        perModeLatencies[mode].push(modeRes.latencyMs);
      }

      const bm25TopFiles = new Set(rankedFilesByMode.bm25.slice(0, evalTopK));
      const gtSet = new Set(groundTruthFiles);
      const graphOnlyRecoveredFiles = rankedFilesByMode['graph-augmented']
        .slice(0, evalTopK)
        .filter((file) => gtSet.has(file) && !bm25TopFiles.has(file));

      graphOnlyFlags.push(graphOnlyRecoveredFiles.length > 0);

      const summaryText =
        task.problem_statement.length > 140
          ? `${task.problem_statement.slice(0, 137)}...`
          : task.problem_statement;

      cases.push({
        instanceId: task.instance_id,
        repo: task.repo,
        problemSummary: summaryText,
        groundTruthFiles,
        groundTruthSymbols,
        recallAt5ByMode,
        mrrByMode,
        graphOnlyRecoveredFiles,
      });
    }

    const ablationByMode: Record<RetrievalMode, RetrievalEvalMetrics> = {
      bm25: aggregateRetrievalEvalMetrics('bm25', perModeCases.bm25, perModeLatencies.bm25),
      vector: aggregateRetrievalEvalMetrics('vector', perModeCases.vector, perModeLatencies.vector),
      hybrid: aggregateRetrievalEvalMetrics('hybrid', perModeCases.hybrid, perModeLatencies.hybrid),
      'graph-augmented': aggregateRetrievalEvalMetrics(
        'graph-augmented',
        perModeCases['graph-augmented'],
        perModeLatencies['graph-augmented'],
        graphOnlyFlags,
      ),
    };

    const bm25 = ablationByMode.bm25;
    const graphAug = ablationByMode['graph-augmented'];

    const datasetBase = basename(params.datasetPath);
    const datasetName =
      datasetBase === 'dataset.json'
        ? basename(dirname(params.datasetPath)) || 'swebench-sample'
        : datasetBase;

    return {
      datasetName,
      casesEvaluated: cases.length,
      providerId: params.providerId,
      ablationByMode,
      deltaVsBm25: {
        recallAt5Pct: computeRelativeDeltaPct(graphAug.recallAt5, bm25.recallAt5),
        recallAt10Pct: computeRelativeDeltaPct(graphAug.recallAt10, bm25.recallAt10),
        mrrPct: computeRelativeDeltaPct(graphAug.mrr, bm25.mrr),
        ndcgAt10Pct: computeRelativeDeltaPct(graphAug.ndcgAt10, bm25.ndcgAt10),
      },
      cases,
    };
  } finally {
    store?.close();
    safeRemoveTempDir(tempDir);
  }
}
