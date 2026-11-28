import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import {
  analyzeImpact,
  IndexPipeline,
  RetrievalService,
  SqliteGraphStore,
  type CochangeCommitSample,
  type EmbeddingProviderId,
  type GitCochangeBenchmarkSection,
  type RetrievalEvalMetrics,
  type RetrievalMode,
} from '@codeatlas/core';
import {
  buildGitRepoViaFastImport,
  isOwnGitRepository,
  runGitOrThrow,
  safeRemoveTempDir,
  type FastImportCommitSpec,
} from './gitUtils.js';
import {
  aggregateRetrievalEvalMetrics,
  computeMRR,
  computeNDCGAtK,
  computePrecisionAtK,
  computeRecallAtK,
  deduplicateRankedFiles,
  roundMetric,
  type CaseRetrievalMetricsInput,
} from './metrics.js';

const ALL_MODES: readonly RetrievalMode[] = [
  'bm25',
  'vector',
  'hybrid',
  'graph-augmented',
];

const SOURCE_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.py',
]);

interface ParsedCommitRecord {
  commitSha: string;
  message: string;
  changedFiles: string[];
}

function isSupportedSourceFile(filePath: string): boolean {
  return SOURCE_EXTENSIONS.has(extname(filePath).toLowerCase());
}

/**
 * Đọc lịch sử commit đa tệp từ chính Git repository mục tiêu.
 * Dùng `--min-parents=1` để bỏ qua root commit khởi tạo ban đầu (chạm toàn bộ tệp cùng lúc, không phản ánh co-change tiến hóa),
 * và chỉ giữ các commit chạm tối thiểu 2 tệp mã nguồn hiện còn tồn tại trong snapshot đồ thị.
 */
function extractTargetGitCochanges(
  repoRoot: string,
  existingFiles: ReadonlySet<string>,
  maxCommits: number,
): ParsedCommitRecord[] {
  const raw = runGitOrThrow(
    [
      'log',
      '--min-parents=1',
      '--name-only',
      '--pretty=format:__CA_COMMIT__%H\t%s',
      '-n',
      String(maxCommits * 8),
    ],
    repoRoot,
  );

  const commits: ParsedCommitRecord[] = [];
  let current: ParsedCommitRecord | null = null;

  const flushCurrent = (): void => {
    if (!current) {
      return;
    }
    const deduped = deduplicateRankedFiles(current.changedFiles).filter(
      (file) => isSupportedSourceFile(file) && existingFiles.has(file),
    );
    if (deduped.length >= 2) {
      commits.push({
        commitSha: current.commitSha,
        message: current.message,
        changedFiles: deduped,
      });
    }
  };

  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }
    if (line.startsWith('__CA_COMMIT__')) {
      flushCurrent();
      const payload = line.slice('__CA_COMMIT__'.length);
      const tabIdx = payload.indexOf('\t');
      const sha = tabIdx >= 0 ? payload.slice(0, tabIdx) : payload;
      const message = tabIdx >= 0 ? payload.slice(tabIdx + 1) : 'commit';
      current = { commitSha: sha, message, changedFiles: [] };
      continue;
    }
    if (current) {
      current.changedFiles.push(line);
    }
  }
  flushCurrent();

  return commits.slice(0, maxCommits);
}

/**
 * Sinh một Git repository tổng hợp 11 commit (1 baseline + 10 commit co-change đa tệp)
 * hoàn toàn cô lập trong `os.tmpdir()` qua `git fast-import` khi thư mục mục tiêu không phải Git root độc lập.
 * Mỗi commit sửa đồng thời các tệp có liên hệ phụ thuộc thực sự (`IMPORTS`/`CALLS`/`EXTENDS`).
 */
function buildSyntheticGitCochangeFixture(destDir: string): void {
  const commits: FastImportCommitSpec[] = [
    {
      message: 'chore: initialize polyglot service fixture',
      files: [
        {
          path: 'auth/tokenPolicy.ts',
          content: `export const SKEW_WINDOW_SEC = 30;\nexport function checkSkew(deltaSec: number): boolean {\n  return Math.abs(deltaSec) <= SKEW_WINDOW_SEC;\n}\n`,
        },
        {
          path: 'auth/sessionGate.ts',
          content: `import { checkSkew } from './tokenPolicy';\nexport function verifySession(deltaSec: number, role: string): boolean {\n  return role.length > 0 && checkSkew(deltaSec);\n}\n`,
        },
        {
          path: 'auth/auditHook.ts',
          content: `import { verifySession } from './sessionGate';\nexport function authorizeAudit(deltaSec: number): string {\n  return verifySession(deltaSec, 'auditor') ? 'allowed' : 'denied';\n}\n`,
        },
        {
          path: 'billing/rounding.ts',
          content: `export function clampCents(amount: number): number {\n  return Math.max(0, Math.round(amount));\n}\n`,
        },
        {
          path: 'billing/taxRules.ts',
          content: `import { clampCents } from './rounding';\nexport function computeRegionalTax(subtotal: number, bps: number): number {\n  return clampCents((subtotal * bps) / 10000);\n}\n`,
        },
        {
          path: 'billing/invoiceService.ts',
          content: `import { clampCents } from './rounding';\nimport { computeRegionalTax } from './taxRules';\nexport function finalizeInvoice(subtotal: number, discount: number, bps: number): number {\n  const net = clampCents(subtotal - discount);\n  return net + computeRegionalTax(net, bps);\n}\n`,
        },
        {
          path: 'scheduler/retry_curve.py',
          content: `def backoff_delay(attempt: int, base_ms: int = 100) -> int:\n    return min(30000, base_ms * (1 << min(attempt, 10)))\n`,
        },
        {
          path: 'scheduler/job_runner.py',
          content: `from .retry_curve import backoff_delay\n\nclass CronRunner:\n    def handle_failure(self, attempt: int) -> int:\n        return backoff_delay(attempt)\n`,
        },
        {
          path: 'cache/key_builder.py',
          content: `def build_cache_key(tenant: str, key: str) -> str:\n    return f"{len(tenant)}:{tenant}:{key}"\n`,
        },
        {
          path: 'cache/memory_store.py',
          content: `from .key_builder import build_cache_key\n\nclass TenantStore:\n    def __init__(self) -> None:\n        self.items: dict[str, str] = {}\n\n    def put(self, tenant: str, key: str, value: str) -> str:\n        composite = build_cache_key(tenant, key)\n        self.items[composite] = value\n        return composite\n`,
        },
      ],
    },
    {
      message: 'fix: widen clock skew tolerance across token policy and session gate',
      files: [
        {
          path: 'auth/tokenPolicy.ts',
          content: `export const SKEW_WINDOW_SEC = 90;\nexport function checkSkew(deltaSec: number): boolean {\n  return Math.abs(deltaSec) <= SKEW_WINDOW_SEC;\n}\n`,
        },
        {
          path: 'auth/sessionGate.ts',
          content: `import { checkSkew } from './tokenPolicy';\nexport function verifySession(deltaSec: number, role: string): boolean {\n  return Boolean(role.trim()) && checkSkew(deltaSec);\n}\n`,
        },
      ],
    },
    {
      message: 'feat: propagate auditor role verification into session gate and audit hook',
      files: [
        {
          path: 'auth/sessionGate.ts',
          content: `import { checkSkew } from './tokenPolicy';\nexport function verifySession(deltaSec: number, role: string): boolean {\n  return role.trim().length > 1 && checkSkew(deltaSec);\n}\n`,
        },
        {
          path: 'auth/auditHook.ts',
          content: `import { verifySession } from './sessionGate';\nexport function authorizeAudit(deltaSec: number, role = 'auditor'): string {\n  return verifySession(deltaSec, role) ? 'allowed' : 'denied';\n}\n`,
        },
      ],
    },
    {
      message: 'fix: clamp negative invoice rounding before regional tax calculation',
      files: [
        {
          path: 'billing/rounding.ts',
          content: `export function clampCents(amount: number): number {\n  return Number.isFinite(amount) ? Math.max(0, Math.round(amount)) : 0;\n}\n`,
        },
        {
          path: 'billing/taxRules.ts',
          content: `import { clampCents } from './rounding';\nexport function computeRegionalTax(subtotal: number, bps: number): number {\n  return clampCents((clampCents(subtotal) * bps) / 10000);\n}\n`,
        },
      ],
    },
    {
      message: 'fix: apply net discount before tax computation in invoice service and tax rules',
      files: [
        {
          path: 'billing/taxRules.ts',
          content: `import { clampCents } from './rounding';\nexport function computeRegionalTax(netSubtotal: number, bps: number): number {\n  return bps <= 0 ? 0 : clampCents((clampCents(netSubtotal) * bps) / 10000);\n}\n`,
        },
        {
          path: 'billing/invoiceService.ts',
          content: `import { clampCents } from './rounding';\nimport { computeRegionalTax } from './taxRules';\nexport function finalizeInvoice(subtotal: number, discount: number, bps: number): number {\n  const net = clampCents(subtotal - discount);\n  return clampCents(net + computeRegionalTax(net, bps));\n}\n`,
        },
      ],
    },
    {
      message: 'fix: guard negative retry attempt in backoff curve and cron job runner',
      files: [
        {
          path: 'scheduler/retry_curve.py',
          content: `def backoff_delay(attempt: int, base_ms: int = 100) -> int:\n    safe_attempt = max(0, attempt)\n    return min(30000, base_ms * (1 << min(safe_attempt, 10)))\n`,
        },
        {
          path: 'scheduler/job_runner.py',
          content: `from .retry_curve import backoff_delay\n\nclass CronRunner:\n    def handle_failure(self, attempt: int) -> int:\n        return backoff_delay(max(0, attempt))\n`,
        },
      ],
    },
    {
      message: 'fix: escape tenant key length prefix in key builder and memory store',
      files: [
        {
          path: 'cache/key_builder.py',
          content: `def build_cache_key(tenant: str, key: str) -> str:\n    return f"{len(tenant)}:{tenant}:{len(key)}:{key}"\n`,
        },
        {
          path: 'cache/memory_store.py',
          content: `from .key_builder import build_cache_key\n\nclass TenantStore:\n    def __init__(self) -> None:\n        self.items: dict[str, str] = {}\n\n    def put(self, tenant: str, key: str, value: str) -> str:\n        if not tenant or not key:\n            raise ValueError("empty identifier")\n        composite = build_cache_key(tenant, key)\n        self.items[composite] = value\n        return composite\n`,
        },
      ],
    },
    {
      message: 'refactor: tighten rounding guard across billing rounding and invoice service',
      files: [
        {
          path: 'billing/rounding.ts',
          content: `export function clampCents(amount: number): number {\n  return Number.isFinite(amount) ? Math.max(0, Math.trunc(amount)) : 0;\n}\n`,
        },
        {
          path: 'billing/invoiceService.ts',
          content: `import { clampCents } from './rounding';\nimport { computeRegionalTax } from './taxRules';\nexport function finalizeInvoice(subtotal: number, discount: number, bps: number): number {\n  const net = clampCents(subtotal - clampCents(discount));\n  return clampCents(net + computeRegionalTax(net, bps));\n}\n`,
        },
      ],
    },
    {
      message: 'feat: tune retry backoff cap and failure telemetry in scheduler',
      files: [
        {
          path: 'scheduler/retry_curve.py',
          content: `def backoff_delay(attempt: int, base_ms: int = 150) -> int:\n    safe_attempt = max(0, attempt)\n    return min(30000, base_ms * (1 << min(safe_attempt, 10)))\n`,
        },
        {
          path: 'scheduler/job_runner.py',
          content: `from .retry_curve import backoff_delay\n\nclass CronRunner:\n    def handle_failure(self, attempt: int) -> int:\n        return backoff_delay(max(0, attempt), base_ms=150)\n`,
        },
      ],
    },
    {
      message: 'feat: enforce strict token policy check in audit authorization flow',
      files: [
        {
          path: 'auth/tokenPolicy.ts',
          content: `export const SKEW_WINDOW_SEC = 120;\nexport function checkSkew(deltaSec: number): boolean {\n  return Number.isFinite(deltaSec) && Math.abs(deltaSec) <= SKEW_WINDOW_SEC;\n}\n`,
        },
        {
          path: 'auth/sessionGate.ts',
          content: `import { checkSkew } from './tokenPolicy';\nexport function verifySession(deltaSec: number, role: string): boolean {\n  return role.trim().length > 1 && checkSkew(deltaSec);\n}\n`,
        },
        {
          path: 'auth/auditHook.ts',
          content: `import { verifySession } from './sessionGate';\nexport function authorizeAudit(deltaSec: number, role = 'auditor'): string {\n  return verifySession(deltaSec, role) ? 'ok' : 'rejected';\n}\n`,
        },
      ],
    },
    {
      message: 'feat: support lookup count tracking in cache key builder and tenant store',
      files: [
        {
          path: 'cache/key_builder.py',
          content: `def build_cache_key(tenant: str, key: str) -> str:\n    return f"{len(tenant)}:{tenant}:{len(key)}:{key}"\n\ndef split_tenant(composite: str) -> str:\n    return composite.split(':', 2)[1]\n`,
        },
        {
          path: 'cache/memory_store.py',
          content: `from .key_builder import build_cache_key, split_tenant\n\nclass TenantStore:\n    def __init__(self) -> None:\n        self.items: dict[str, str] = {}\n\n    def put(self, tenant: str, key: str, value: str) -> str:\n        if not tenant or not key:\n            raise ValueError("empty identifier")\n        composite = build_cache_key(tenant, key)\n        self.items[composite] = value\n        return split_tenant(composite)\n`,
        },
      ],
    },
  ];

  buildGitRepoViaFastImport(destDir, commits);
}

/**
 * Chạy benchmark Trục 2A — Đánh giá độ chính xác dự đoán tệp thay đổi đồng thời trên lịch sử Git Co-change:
 * 1. Kiểm tra an toàn `isOwnGitRepository(repoRoot)`; chỉ đọc lịch sử git nếu `repoRoot` chính là git root
 *    và có >= 3 commit đa tệp. Ngược lại sinh fixture Git 11 commit trong `os.tmpdir()`.
 * 2. Với mỗi commit (`changedFiles.length >= 2`), chọn `anchorFile = changedFiles[0]` làm điểm neo
 *    và `groundTruth = changedFiles.slice(1)`, chạy `analyzeImpact` (`direction: 'both'`, `maxDepth: 3`)
 *    để đo `Recall@5`, `Recall@10`, `Precision@5`, `MRR` và `hitRate`.
 * 3. Dùng commit message làm truy vấn chạy ablation 4 chế độ (`bm25`, `vector`, `hybrid`, `graph-augmented`)
 *    để đối chiếu chất lượng truy hồi các tệp cùng commit.
 */
export async function runGitCochangeBenchmark(params: {
  repoRoot: string;
  repoName: string;
  providerId: EmbeddingProviderId;
  model?: string;
  apiKey?: string;
  apiBaseUrl?: string;
  maxCommits?: number;
  topK?: number;
}): Promise<GitCochangeBenchmarkSection> {
  const dbDir = mkdtempSync(join(tmpdir(), 'codeatlas-cochange-db-'));
  let syntheticRepoDir: string | undefined;
  let store: SqliteGraphStore | undefined;

  try {
    const maxCommits = Math.max(1, params.maxCommits ?? 12);
    const evalTopK = Math.max(10, params.topK ?? 10);
    const resolvedInputRoot = resolve(params.repoRoot);

    let targetRoot = resolvedInputRoot;
    let source: 'target-git' | 'synthetic-git-fixture' = 'target-git';

    if (!isOwnGitRepository(resolvedInputRoot)) {
      source = 'synthetic-git-fixture';
      syntheticRepoDir = mkdtempSync(join(tmpdir(), 'codeatlas-cochange-git-'));
      buildSyntheticGitCochangeFixture(syntheticRepoDir);
      targetRoot = syntheticRepoDir;
    }

    store = new SqliteGraphStore(join(dbDir, 'cochange.db'));
    const pipeline = new IndexPipeline({ store });
    let indexed = await pipeline.indexLocal({
      path: targetRoot,
      name: params.repoName,
      forceReindex: true,
    });
    let graph = store.loadGraph(indexed.repo.repoId);
    if (!graph) {
      throw new Error('Failed to load graph for Git co-change benchmark.');
    }

    let existingFiles = new Set(graph.getFileNodes().map((node) => node.filePath));
    let commits = extractTargetGitCochanges(targetRoot, existingFiles, maxCommits);

    // Nếu là target Git repo thật nhưng có ít hơn 3 commit đa tệp, tự động fallback sang synthetic fixture.
    if (source === 'target-git' && commits.length < 3) {
      source = 'synthetic-git-fixture';
      syntheticRepoDir = mkdtempSync(join(tmpdir(), 'codeatlas-cochange-git-'));
      buildSyntheticGitCochangeFixture(syntheticRepoDir);
      targetRoot = syntheticRepoDir;

      indexed = await pipeline.indexLocal({
        path: targetRoot,
        name: params.repoName,
        forceReindex: true,
      });
      graph = store.loadGraph(indexed.repo.repoId);
      if (!graph) {
        throw new Error('Failed to load synthetic git fixture graph.');
      }
      existingFiles = new Set(graph.getFileNodes().map((node) => node.filePath));
      commits = extractTargetGitCochanges(targetRoot, existingFiles, maxCommits);
    }

    const retrievalService = new RetrievalService({
      store,
      modelCacheDir: join(dbDir, 'models'),
    });
    await retrievalService.buildIndex(indexed.repo.repoId, {
      provider: params.providerId,
      ...(params.model ? { model: params.model } : {}),
      ...(params.apiKey ? { apiKey: params.apiKey } : {}),
      ...(params.apiBaseUrl ? { apiBaseUrl: params.apiBaseUrl } : {}),
      forceRebuild: true,
    });

    const samples: CochangeCommitSample[] = [];
    let sumImpactR5 = 0;
    let sumImpactR10 = 0;
    let sumImpactP5 = 0;
    let sumImpactMrr = 0;
    let impactHits = 0;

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

    for (const commit of commits) {
      const anchorFile = commit.changedFiles[0]!;
      const groundTruth = commit.changedFiles.slice(1);
      const gtSet = new Set(groundTruth);

      const impact = analyzeImpact(graph, {
        targetNodeId: `file:${anchorFile}`,
        direction: 'both',
        maxDepth: 3,
      });

      const rawImpactFiles: string[] = [];
      for (const impactedNode of impact.impacted) {
        const node = graph.getNode(impactedNode.nodeId);
        if (node && node.filePath !== anchorFile) {
          rawImpactFiles.push(node.filePath);
        }
      }
      const predictedFiles = deduplicateRankedFiles(rawImpactFiles);

      const r5 = computeRecallAtK(predictedFiles, groundTruth, 5);
      const r10 = computeRecallAtK(predictedFiles, groundTruth, 10);
      const p5 = computePrecisionAtK(predictedFiles, groundTruth, 5);
      const mrr = computeMRR(predictedFiles, groundTruth);
      const topWindow = predictedFiles.slice(0, params.topK ?? 10);
      const hit = topWindow.some((file) => gtSet.has(file));

      sumImpactR5 += r5;
      sumImpactR10 += r10;
      sumImpactP5 += p5;
      sumImpactMrr += mrr;
      if (hit) {
        impactHits += 1;
      }

      samples.push({
        commitSha: commit.commitSha.slice(0, 8),
        message: commit.message,
        changedFiles: commit.changedFiles,
        anchorFile,
        predictedFiles: topWindow,
        recallAt5: roundMetric(r5, 4),
        mrr: roundMetric(mrr, 4),
      });

      // Đánh giá Retrieval Ablation dùng thông điệp commit làm câu truy vấn trên toàn tập changedFiles của commit.
      const ablation = await retrievalService.runAblation(indexed.repo.repoId, {
        query: commit.message,
        topK: evalTopK,
        provider: params.providerId,
        ...(params.model ? { model: params.model } : {}),
        ...(params.apiKey ? { apiKey: params.apiKey } : {}),
        ...(params.apiBaseUrl ? { apiBaseUrl: params.apiBaseUrl } : {}),
      });

      const commitGtSet = new Set(commit.changedFiles);
      const bm25TopFiles = new Set(
        deduplicateRankedFiles(ablation.results.bm25.hits.map((h) => h.filePath)).slice(
          0,
          evalTopK,
        ),
      );
      const graphTopFiles = deduplicateRankedFiles(
        ablation.results['graph-augmented'].hits.map((h) => h.filePath),
      ).slice(0, evalTopK);
      graphOnlyFlags.push(
        graphTopFiles.some((file) => commitGtSet.has(file) && !bm25TopFiles.has(file)),
      );

      for (const mode of ALL_MODES) {
        const modeRes = ablation.results[mode];
        const retrievedFiles = deduplicateRankedFiles(modeRes.hits.map((h) => h.filePath));
        perModeCases[mode].push({
          recallAt5: computeRecallAtK(retrievedFiles, commit.changedFiles, 5),
          recallAt10: computeRecallAtK(retrievedFiles, commit.changedFiles, 10),
          precisionAt5: computePrecisionAtK(retrievedFiles, commit.changedFiles, 5),
          mrr: computeMRR(retrievedFiles, commit.changedFiles),
          ndcgAt10: computeNDCGAtK(retrievedFiles, commit.changedFiles, 10),
        });
        perModeLatencies[mode].push(modeRes.latencyMs);
      }
    }

    const n = commits.length;
    const retrievalAblation: Record<RetrievalMode, RetrievalEvalMetrics> = {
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

    return {
      repoName: params.repoName,
      source,
      commitsEvaluated: n,
      impactAccuracy: {
        recallAt5: n > 0 ? roundMetric(sumImpactR5 / n, 6) : 0,
        recallAt10: n > 0 ? roundMetric(sumImpactR10 / n, 6) : 0,
        precisionAt5: n > 0 ? roundMetric(sumImpactP5 / n, 6) : 0,
        mrr: n > 0 ? roundMetric(sumImpactMrr / n, 6) : 0,
        hitRate: n > 0 ? roundMetric(impactHits / n, 6) : 0,
      },
      retrievalAblation,
      samples,
    };
  } finally {
    store?.close();
    safeRemoveTempDir(dbDir);
    safeRemoveTempDir(syntheticRepoDir);
  }
}
