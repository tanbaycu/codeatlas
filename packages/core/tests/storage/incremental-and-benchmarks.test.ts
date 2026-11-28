import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  GitHubSourceManager,
  IncrementalUpdater,
  IndexPipeline,
  RetrievalService,
  SqliteGraphStore,
  createApiApp,
  detectChanges,
  inspectOwnGitRepository,
} from '../../src/index.js';
import type {
  ApiErrorResponse,
  BenchmarkExportFormat,
  BenchmarkRunnerAdapter,
  BenchmarkRunsListResponse,
  BenchmarkSuiteResult,
  IncrementalReindexResponse,
  RunBenchmarkRequest,
  RunBenchmarkResponse,
} from '../../src/types/index.js';

const THIS_DIR = fileURLToPath(new URL('.', import.meta.url));
const FIXTURE_POLYGLOT_DIR = resolve(THIS_DIR, '../../../../fixtures/sample-polyglot');

function runGitInTemp(cwd: string, args: string[]): void {
  const res = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    shell: false,
    windowsHide: true,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
    },
  });
  if (res.error || res.status !== 0) {
    throw new Error(
      `git ${args.join(' ')} failed: ${res.error?.message ?? res.stderr}`,
    );
  }
}

describe('Phase 3 Incremental Indexing, GitDiffDetector, and Benchmark REST API', () => {
  const tempDirs: string[] = [];
  const openStores: SqliteGraphStore[] = [];

  function makeTempDir(prefix: string): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    while (openStores.length > 0) {
      openStores.pop()?.close();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('enforces strict parent-git guard on non-git folders and falls back to hash-diff', async () => {
    const gitInfo = inspectOwnGitRepository(FIXTURE_POLYGLOT_DIR);
    expect(gitInfo.isOwnGit).toBe(false);

    const dbDir = makeTempDir('codeatlas-nongit-db-');
    const store = new SqliteGraphStore(join(dbDir, 'db.sqlite'));
    openStores.push(store);

    const pipeline = new IndexPipeline({ store });
    const indexed = await pipeline.indexLocal({ path: FIXTURE_POLYGLOT_DIR });
    expect(indexed.repo.commitSha).toBeUndefined();

    const previousHashes = store.getPreviousFileHashes(indexed.repo.repoId);
    const detected = await detectChanges({
      rootDir: FIXTURE_POLYGLOT_DIR,
      previousFileHashes: previousHashes,
      previousCommitSha: undefined,
      mode: 'auto',
    });
    expect(detected.isOwnGitRepo).toBe(false);
    expect(detected.changeSet.mode).toBe('hash-diff');
    expect(detected.changeSet.unchanged.length).toBeGreaterThanOrEqual(10);
  }, 25_000);

  it('performs git-diff incremental update (add/modify/delete) with 100% full-index graph parity and retrieval patch', async () => {
    const repoDir = makeTempDir('codeatlas-inc-git-');
    const dbDir = makeTempDir('codeatlas-inc-db-');

    mkdirSync(join(repoDir, 'ts'), { recursive: true });
    mkdirSync(join(repoDir, 'py'), { recursive: true });

    writeFileSync(
      join(repoDir, 'ts', 'math.ts'),
      'export function add(a: number, b: number): number {\n  return a + b;\n}\n',
      'utf8',
    );
    writeFileSync(
      join(repoDir, 'ts', 'app.ts'),
      "import { add } from './math';\nexport function runApp(): number {\n  return add(1, 2);\n}\n",
      'utf8',
    );
    writeFileSync(
      join(repoDir, 'ts', 'obsolete.ts'),
      'export function deadHelper(): string {\n  return "old";\n}\n',
      'utf8',
    );
    writeFileSync(
      join(repoDir, 'py', 'worker.py'),
      'def work(x: int) -> int:\n    return x * 2\n',
      'utf8',
    );

    runGitInTemp(repoDir, ['init']);
    runGitInTemp(repoDir, ['config', 'user.email', 'test@codeatlas.local']);
    runGitInTemp(repoDir, ['config', 'user.name', 'CodeAtlas Test']);
    runGitInTemp(repoDir, ['add', '.']);
    runGitInTemp(repoDir, ['commit', '-m', 'Initial commit']);

    const store = new SqliteGraphStore(join(dbDir, 'inc.db'));
    openStores.push(store);
    const retrievalService = new RetrievalService({ store });
    const pipeline = new IndexPipeline({
      store,
      onRepoReindexed: (id) => retrievalService.invalidate(id),
    });

    const initial = await pipeline.indexLocal({ path: repoDir, name: 'inc-repo' });
    const repoId = initial.repo.repoId;
    expect(initial.repo.commitSha).toMatch(/^[0-9a-f]{40}$/);

    // Xây chỉ mục retrieval ban đầu bằng hashed-ngram.
    await retrievalService.buildIndex(repoId, { provider: 'hashed-ngram' });

    // Đột biến: sửa 1 file TS, thêm 1 file Python, xóa 1 file TS, rồi commit trong repo tạm.
    writeFileSync(
      join(repoDir, 'ts', 'math.ts'),
      'export function add(a: number, b: number): number {\n  return a + b;\n}\nexport function mul(a: number, b: number): number {\n  return a * b;\n}\n',
      'utf8',
    );
    writeFileSync(
      join(repoDir, 'py', 'extra_util.py'),
      'from .worker import work\n\ndef double_plus(n: int) -> int:\n    return work(n) + 1\n',
      'utf8',
    );
    unlinkSync(join(repoDir, 'ts', 'obsolete.ts'));

    runGitInTemp(repoDir, ['add', '-A']);
    runGitInTemp(repoDir, ['commit', '-m', 'Edit math, add extra_util, delete obsolete']);

    const updater = new IncrementalUpdater({ store, retrievalService });
    const incRes = await updater.runIncrementalUpdate(repoId, {
      mode: 'auto',
      updateRetrieval: true,
    });

    expect(incRes.report.mode).toBe('git-diff');
    expect(incRes.report.addedFiles).toBe(1);
    expect(incRes.report.modifiedFiles).toBe(1);
    expect(incRes.report.deletedFiles).toBe(1);
    expect(incRes.report.reparsedFiles).toBe(2);
    expect(incRes.report.affectedImporters).toBeGreaterThanOrEqual(1); // ts/app.ts imports ts/math.ts
    expect(incRes.report.retrievalUpdated).toBe(true);
    expect(incRes.report.nodesAdded).toBeGreaterThan(0);
    expect(incRes.report.nodesRemoved).toBeGreaterThan(0);

    // Kiểm tra retrieval sau cập nhật gia tăng: tìm thấy symbol mới `double_plus`, không còn `deadHelper`.
    const searchNew = await retrievalService.query(repoId, {
      query: 'double_plus',
      mode: 'bm25',
      topK: 5,
    });
    expect(searchNew.result.hits.some((h) => h.name === 'double_plus')).toBe(true);

    const searchDeleted = await retrievalService.query(repoId, {
      query: 'deadHelper',
      mode: 'bm25',
      topK: 5,
    });
    expect(searchDeleted.result.hits.some((h) => h.name === 'deadHelper')).toBe(false);

    // So sánh đối xứng 100% đồ thị (nodes + edges) với lần index lại toàn bộ trên DB sạch!
    const freshStore = new SqliteGraphStore(join(dbDir, 'fresh.db'));
    openStores.push(freshStore);
    const freshPipeline = new IndexPipeline({ store: freshStore });
    const fresh = await freshPipeline.indexLocal({ path: repoDir, name: 'inc-repo' });

    const incGraph = store.loadGraph(repoId)!;
    const freshGraph = freshStore.loadGraph(fresh.repo.repoId)!;

    const incNodeIds = incGraph.getAllNodes().map((n) => n.id).sort();
    const freshNodeIds = freshGraph.getAllNodes().map((n) => n.id).sort();
    expect(incNodeIds).toEqual(freshNodeIds);

    const incEdgeSigs = incGraph
      .getAllEdges()
      .map((e) => `${e.id}|${e.source}|${e.target}|${e.kind}|${e.weight}`)
      .sort();
    const freshEdgeSigs = freshGraph
      .getAllEdges()
      .map((e) => `${e.id}|${e.source}|${e.target}|${e.kind}|${e.weight}`)
      .sort();
    expect(incEdgeSigs).toEqual(freshEdgeSigs);
  }, 60_000);

  it('persists benchmark_runs and serves all 5 Phase 3 REST endpoints', async () => {
    const dbDir = makeTempDir('codeatlas-bench-api-');
    const store = new SqliteGraphStore(join(dbDir, 'api.db'));
    openStores.push(store);

    const githubManager = new GitHubSourceManager({ cacheDir: join(dbDir, 'repos') });
    const retrievalService = new RetrievalService({ store });
    const pipeline = new IndexPipeline({
      store,
      githubManager,
      onRepoReindexed: (id) => retrievalService.invalidate(id),
    });

    const indexed = await pipeline.indexLocal({
      path: FIXTURE_POLYGLOT_DIR,
      name: 'polyglot-bench',
    });
    const repoId = indexed.repo.repoId;

    // 1. Khi không truyền benchmarkRunner, POST /api/benchmarks/run trả 501 BENCHMARK_RUNNER_UNAVAILABLE.
    const appWithoutRunner = createApiApp({ store, pipeline, githubManager, retrievalService });
    const unavailRes = await appWithoutRunner.request('/api/benchmarks/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ suites: ['performance'] }),
    });
    expect(unavailRes.status).toBe(501);
    const unavailErr = (await unavailRes.json()) as ApiErrorResponse;
    expect(unavailErr.error.code).toBe('BENCHMARK_RUNNER_UNAVAILABLE');

    // 2. Với BenchmarkRunnerAdapter tiêm vào, toàn bộ 5 route Phase 3 hoạt động đầy đủ.
    const mockRunner: BenchmarkRunnerAdapter = {
      async run(request: RunBenchmarkRequest): Promise<BenchmarkSuiteResult> {
        return {
          runId: 'run-phase3-test-001',
          repoId: request.repoId ?? repoId,
          repoName: 'polyglot-bench',
          suites: request.suites,
          providerId: request.provider ?? 'hashed-ngram',
          scalePreset: request.scalePreset ?? 'quick',
          createdAt: '2026-11-28T12:00:00.000Z',
          totalDurationMs: 42.5,
          incremental: {
            repoName: 'polyglot-bench',
            totalFiles: 10,
            trials: [
              {
                label: '1-file edit',
                mutationRatio: 0.1,
                changedFileCount: 1,
                fullIndexMs: 220,
                incrementalIndexMs: 40,
                speedup: 5.5,
                parseReductionPct: 90,
                cacheHitRate: 0.9,
                graphParityOk: true,
              },
            ],
            avgSpeedup: 5.5,
            maxSpeedup: 5.5,
          },
        };
      },
      formatExport(result: BenchmarkSuiteResult, format: BenchmarkExportFormat) {
        if (format === 'latex') {
          return {
            content: `\\begin{table}\n% ${result.runId}\n\\end{table}\n`,
            contentType: 'application/x-tex; charset=utf-8',
            extension: 'tex',
          };
        }
        if (format === 'csv') {
          return {
            content: `runId,repoName,avgSpeedup\n${result.runId},${result.repoName},5.5\n`,
            contentType: 'text/csv; charset=utf-8',
            extension: 'csv',
          };
        }
        if (format === 'markdown') {
          return {
            content: `# Benchmark ${result.runId}\n`,
            contentType: 'text/markdown; charset=utf-8',
            extension: 'md',
          };
        }
        return {
          content: JSON.stringify(result, null, 2),
          contentType: 'application/json; charset=utf-8',
          extension: 'json',
        };
      },
    };

    const app = createApiApp({
      store,
      pipeline,
      githubManager,
      retrievalService,
      benchmarkRunner: mockRunner,
    });

    // POST /api/repos/:repoId/reindex/incremental
    const incRes = await app.request(`/api/repos/${repoId}/reindex/incremental`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'auto', updateRetrieval: false }),
    });
    expect(incRes.status).toBe(200);
    const incJson = (await incRes.json()) as IncrementalReindexResponse;
    expect(incJson.report.mode).toBe('hash-diff');
    expect(incJson.report.reparsedFiles).toBe(0);

    // POST /api/benchmarks/run (validation + success)
    const badSuitesRes = await app.request('/api/benchmarks/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ suites: [] }),
    });
    expect(badSuitesRes.status).toBe(400);

    const runRes = await app.request('/api/benchmarks/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        repoId,
        suites: ['incremental'],
        provider: 'hashed-ngram',
        scalePreset: 'quick',
      }),
    });
    expect(runRes.status).toBe(200);
    const runJson = (await runRes.json()) as RunBenchmarkResponse;
    expect(runJson.run.runId).toBe('run-phase3-test-001');

    // GET /api/benchmarks/runs
    const listRes = await app.request(`/api/benchmarks/runs?repoId=${repoId}`);
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as BenchmarkRunsListResponse;
    expect(listJson.runs).toHaveLength(1);
    expect(listJson.runs[0]!.avgIncrementalSpeedup).toBe(5.5);

    // GET /api/benchmarks/runs/:runId
    const detailRes = await app.request('/api/benchmarks/runs/run-phase3-test-001');
    expect(detailRes.status).toBe(200);
    const detailJson = (await detailRes.json()) as RunBenchmarkResponse;
    expect(detailJson.run.repoName).toBe('polyglot-bench');

    const missingDetailRes = await app.request('/api/benchmarks/runs/nonexistent');
    expect(missingDetailRes.status).toBe(404);

    // GET /api/benchmarks/runs/:runId/export (json, csv, markdown, latex + 400)
    const latexRes = await app.request(
      '/api/benchmarks/runs/run-phase3-test-001/export?format=latex',
    );
    expect(latexRes.status).toBe(200);
    expect(await latexRes.text()).toContain('\\begin{table}');

    const csvRes = await app.request(
      '/api/benchmarks/runs/run-phase3-test-001/export?format=csv',
    );
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get('content-type')).toContain('text/csv');

    const badFmtRes = await app.request(
      '/api/benchmarks/runs/run-phase3-test-001/export?format=xml',
    );
    expect(badFmtRes.status).toBe(400);
  }, 25_000);
});
