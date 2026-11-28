import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  GitHubSourceManager,
  IndexPipeline,
  SqliteGraphStore,
  createApiApp,
} from '../../src/index.js';
import type {
  AbstractionGraphResponse,
  AbstractionSummary,
  ApiErrorResponse,
  BenchmarkExportFormat,
  BenchmarkRunnerAdapter,
  BenchmarkRunsListResponse,
  BenchmarkSuiteResult,
  HealthResponse,
  RunBenchmarkRequest,
  RunBenchmarkResponse,
} from '../../src/types/index.js';

const THIS_DIR = fileURLToPath(new URL('.', import.meta.url));
const FIXTURE_POLYGLOT_DIR = resolve(THIS_DIR, '../../../../fixtures/sample-polyglot');

function assertFiniteAbstractionPayload(payload: AbstractionGraphResponse): void {
  expect(payload.modules.length).toBeGreaterThan(0);
  expect(payload.dsm.moduleIds).toHaveLength(payload.modules.length);
  expect(payload.dsm.labels).toHaveLength(payload.modules.length);
  expect(payload.dsm.layers).toHaveLength(payload.modules.length);
  expect(Number.isFinite(payload.dsm.maxWeight)).toBe(true);

  const { summary } = payload;
  const scalarMetrics = [
    summary.baseNodeCount,
    summary.baseEdgeCount,
    summary.moduleCount,
    summary.superEdgeCount,
    summary.compressionRatio,
    summary.modularityQ,
    summary.layerCount,
    summary.moduleCycleCount,
    summary.layerViolationCount,
    summary.meanInstability,
    summary.meanAbstractness,
    summary.meanMainSequenceDistance,
    summary.pageRankGini,
    summary.computeTimeMs,
  ];
  for (const val of scalarMetrics) {
    expect(Number.isFinite(val)).toBe(true);
    expect(Number.isNaN(val)).toBe(false);
  }

  const zoneTotal =
    summary.zoneCounts.mainSequence +
    summary.zoneCounts.zoneOfPain +
    summary.zoneCounts.zoneOfUselessness;
  expect(zoneTotal).toBe(payload.modules.length);

  for (const mod of payload.modules) {
    expect(mod.fileCount).toBeGreaterThan(0);
    expect(Number.isFinite(mod.instability)).toBe(true);
    expect(Number.isFinite(mod.abstractness)).toBe(true);
    expect(Number.isFinite(mod.distanceFromMainSequence)).toBe(true);
    expect(Number.isFinite(mod.cohesion)).toBe(true);
    expect(Number.isFinite(mod.pageRankSum)).toBe(true);
    expect(Number.isFinite(mod.avgComplexity)).toBe(true);
    expect(mod.instability).toBeGreaterThanOrEqual(0);
    expect(mod.instability).toBeLessThanOrEqual(1);
    expect(mod.abstractness).toBeGreaterThanOrEqual(0);
    expect(mod.abstractness).toBeLessThanOrEqual(1);
  }

  for (const edge of payload.edges) {
    expect(Number.isFinite(edge.weight)).toBe(true);
    expect(edge.edgeCount).toBeGreaterThan(0);
  }
}

function makeMockSummary(
  mode: 'directory' | 'community',
  modularityQ: number,
): AbstractionSummary {
  return {
    mode,
    depth: 2,
    resolution: 1.0,
    baseNodeCount: 24,
    baseEdgeCount: 30,
    moduleCount: 4,
    superEdgeCount: 5,
    compressionRatio: 1 - 4 / 24,
    modularityQ,
    layerCount: 3,
    moduleCycleCount: 0,
    layerViolationCount: 0,
    meanInstability: 0.45,
    meanAbstractness: 0.25,
    meanMainSequenceDistance: 0.3,
    pageRankGini: 0.42,
    zoneCounts: {
      mainSequence: 3,
      zoneOfPain: 1,
      zoneOfUselessness: 0,
    },
    instabilityHistogram: [],
    degreeHistogram: [],
    computeTimeMs: 4.2,
  };
}

describe('Phase 4 Abstraction REST API & Benchmark suite routing', () => {
  const tempDirs: string[] = [];
  const openStores: SqliteGraphStore[] = [];

  function createWorkspace() {
    const dir = mkdtempSync(join(tmpdir(), 'codeatlas-abstraction-api-'));
    tempDirs.push(dir);
    return {
      dbPath: join(dir, 'codeatlas.db'),
      cacheDir: join(dir, 'repos'),
    };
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

  it('computes GET /api/repos/:repoId/abstraction in directory and community modes', async () => {
    const { dbPath, cacheDir } = createWorkspace();
    const store = new SqliteGraphStore(dbPath);
    openStores.push(store);

    const githubManager = new GitHubSourceManager({ cacheDir });
    const pipeline = new IndexPipeline({ store, githubManager });
    const app = createApiApp({ store, pipeline, githubManager });

    const healthRes = await app.request('/api/health');
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as HealthResponse;
    expect(healthJson.version).toBe('0.4.0');

    const indexed = await pipeline.indexLocal({
      path: FIXTURE_POLYGLOT_DIR,
      name: 'polyglot-abstraction',
    });
    const repoId = indexed.repo.repoId;

    // 1. Mặc định mode=directory, depth=2, resolution=1.0
    const dirDefaultRes = await app.request(`/api/repos/${repoId}/abstraction`);
    expect(dirDefaultRes.status).toBe(200);
    const dirDefaultJson = (await dirDefaultRes.json()) as AbstractionGraphResponse;
    expect(dirDefaultJson.repoId).toBe(repoId);
    expect(dirDefaultJson.mode).toBe('directory');
    expect(dirDefaultJson.summary.mode).toBe('directory');
    expect(dirDefaultJson.summary.depth).toBe(2);
    expect(dirDefaultJson.summary.resolution).toBe(1);
    assertFiniteAbstractionPayload(dirDefaultJson);

    // 2. Độ sâu depth=1 gom thô hơn ở cấp thư mục gốc `ts` / `py`.
    const dirDepth1Res = await app.request(
      `/api/repos/${repoId}/abstraction?mode=directory&depth=1`,
    );
    expect(dirDepth1Res.status).toBe(200);
    const dirDepth1Json = (await dirDepth1Res.json()) as AbstractionGraphResponse;
    expect(dirDepth1Json.summary.depth).toBe(1);
    assertFiniteAbstractionPayload(dirDepth1Json);

    // 3. Chế độ community Louvain với resolution tùy chỉnh trong [0.1, 5.0].
    const commRes = await app.request(
      `/api/repos/${repoId}/abstraction?mode=community&resolution=1.25`,
    );
    expect(commRes.status).toBe(200);
    const commJson = (await commRes.json()) as AbstractionGraphResponse;
    expect(commJson.repoId).toBe(repoId);
    expect(commJson.mode).toBe('community');
    expect(commJson.summary.mode).toBe('community');
    expect(commJson.summary.resolution).toBe(1.25);
    assertFiniteAbstractionPayload(commJson);
  }, 30_000);

  it('validates abstraction query params (400 VALIDATION_ERROR) and missing repo (404 REPO_NOT_FOUND)', async () => {
    const { dbPath, cacheDir } = createWorkspace();
    const store = new SqliteGraphStore(dbPath);
    openStores.push(store);

    const githubManager = new GitHubSourceManager({ cacheDir });
    const pipeline = new IndexPipeline({ store, githubManager });
    const app = createApiApp({ store, pipeline, githubManager });

    const indexed = await pipeline.indexLocal({
      path: FIXTURE_POLYGLOT_DIR,
      name: 'polyglot-validation',
    });
    const repoId = indexed.repo.repoId;

    // Thiếu repository hợp lệ -> 404 REPO_NOT_FOUND.
    const missingRepoRes = await app.request('/api/repos/unknown-repo-id/abstraction');
    expect(missingRepoRes.status).toBe(404);
    const missingErr = (await missingRepoRes.json()) as ApiErrorResponse;
    expect(missingErr.error.code).toBe('REPO_NOT_FOUND');

    // Tập tham số query vi phạm hợp đồng -> HTTP 400 VALIDATION_ERROR.
    const invalidQueries = [
      'mode=invalid',
      'mode=',
      'depth=0',
      'depth=7',
      'depth=2.5',
      'depth=abc',
      'resolution=0.05',
      'resolution=5.1',
      'resolution=NaN',
      'resolution=abc',
    ];

    for (const qs of invalidQueries) {
      const badRes = await app.request(`/api/repos/${repoId}/abstraction?${qs}`);
      expect(badRes.status).toBe(400);
      const errJson = (await badRes.json()) as ApiErrorResponse;
      expect(errJson.error.code).toBe('VALIDATION_ERROR');
    }
  }, 30_000);

  it('accepts suites: ["abstraction"] in POST /api/benchmarks/run and persists/exports results', async () => {
    const { dbPath, cacheDir } = createWorkspace();
    const store = new SqliteGraphStore(dbPath);
    openStores.push(store);

    const githubManager = new GitHubSourceManager({ cacheDir });
    const pipeline = new IndexPipeline({ store, githubManager });

    const indexed = await pipeline.indexLocal({
      path: FIXTURE_POLYGLOT_DIR,
      name: 'polyglot-bench-abstraction',
    });
    const repoId = indexed.repo.repoId;

    // Giữ ranh giới DAG bất chu trình: dùng BenchmarkRunnerAdapter giả lập hợp đồng v0.4.0 trong core tests.
    const mockRunner: BenchmarkRunnerAdapter = {
      async run(request: RunBenchmarkRequest): Promise<BenchmarkSuiteResult> {
        return {
          runId: 'run-phase4-abstraction-001',
          repoId: request.repoId ?? repoId,
          repoName: 'polyglot-bench-abstraction',
          suites: request.suites,
          providerId: request.provider ?? 'hashed-ngram',
          scalePreset: request.scalePreset ?? 'quick',
          createdAt: '2026-11-28T15:00:00.000Z',
          totalDurationMs: 18.4,
          abstraction: {
            repoName: 'polyglot-bench-abstraction',
            directorySummary: makeMockSummary('directory', 0.28),
            communitySummary: makeMockSummary('community', 0.56),
            scaleTiers: [
              {
                tier: '24f',
                files: 24,
                symbols: 96,
                directoryModuleCount: 4,
                communityCount: 4,
                directoryModularityQ: 0.28,
                communityModularityQ: 0.56,
                compressionRatio: 0.833,
                meanMainSequenceDistance: 0.24,
                layerCount: 3,
                layerViolationCount: 0,
                buildMs: 2.1,
                louvainMs: 3.4,
              },
            ],
          },
        };
      },
      formatExport(result: BenchmarkSuiteResult, format: BenchmarkExportFormat) {
        if (format === 'latex') {
          return {
            content: `\\begin{table}\n% abstraction Q=${result.abstraction?.communitySummary.modularityQ ?? 0}\n\\end{table}\n`,
            contentType: 'application/x-tex; charset=utf-8',
            extension: 'tex',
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
      benchmarkRunner: mockRunner,
    });

    const runRes = await app.request('/api/benchmarks/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        repoId,
        suites: ['abstraction'],
        provider: 'hashed-ngram',
        scalePreset: 'quick',
      }),
    });
    expect(runRes.status).toBe(200);
    const runJson = (await runRes.json()) as RunBenchmarkResponse;
    expect(runJson.run.runId).toBe('run-phase4-abstraction-001');
    expect(runJson.run.suites).toEqual(['abstraction']);
    expect(runJson.run.abstraction?.communitySummary.modularityQ).toBe(0.56);

    const listRes = await app.request(`/api/benchmarks/runs?repoId=${repoId}`);
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as BenchmarkRunsListResponse;
    expect(listJson.runs).toHaveLength(1);
    expect(listJson.runs[0]!.suites).toEqual(['abstraction']);

    const detailRes = await app.request('/api/benchmarks/runs/run-phase4-abstraction-001');
    expect(detailRes.status).toBe(200);
    const detailJson = (await detailRes.json()) as RunBenchmarkResponse;
    expect(detailJson.run.abstraction?.scaleTiers).toHaveLength(1);

    const exportLatexRes = await app.request(
      '/api/benchmarks/runs/run-phase4-abstraction-001/export?format=latex',
    );
    expect(exportLatexRes.status).toBe(200);
    expect(await exportLatexRes.text()).toContain('abstraction Q=0.56');
  }, 30_000);
});
