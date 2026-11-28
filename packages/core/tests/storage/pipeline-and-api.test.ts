import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CodeGraph,
  GitHubSourceManager,
  IndexPipeline,
  SqliteGraphStore,
  createApiApp,
  startServer,
} from '../../src/index.js';
import type {
  ApiErrorResponse,
  CyclesResponse,
  GraphViewResponse,
  HealthResponse,
  ImpactResponse,
  IndexResponse,
  MetricsExportResponse,
  MetricsResponse,
  NodeDetailResponse,
  ReposListResponse,
} from '../../src/types/index.js';

const THIS_DIR = fileURLToPath(new URL('.', import.meta.url));
const FIXTURE_POLYGLOT_DIR = resolve(THIS_DIR, '../../../../fixtures/sample-polyglot');

describe('IndexPipeline, SqliteGraphStore, and Hono REST API integration', () => {
  const tempDirs: string[] = [];
  const openStores: SqliteGraphStore[] = [];

  function createTempWorkspace(): { dir: string; dbPath: string; cacheDir: string } {
    const dir = mkdtempSync(join(tmpdir(), 'codeatlas-storage-test-'));
    tempDirs.push(dir);
    return {
      dir,
      dbPath: join(dir, '.codeatlas', 'codeatlas.db'),
      cacheDir: join(dir, '.codeatlas', 'repos'),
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

  it('indexes fixtures/sample-polyglot end-to-end and round-trips via SQLite', async () => {
    const { dbPath, cacheDir } = createTempWorkspace();
    const store = new SqliteGraphStore(dbPath);
    openStores.push(store);
    const githubManager = new GitHubSourceManager({ cacheDir });
    const pipeline = new IndexPipeline({ store, githubManager });

    const first = await pipeline.indexLocal({
      path: FIXTURE_POLYGLOT_DIR,
      name: 'sample-polyglot',
    });

    expect(first.cached).toBe(false);
    expect(first.repo.name).toBe('sample-polyglot');
    expect(first.repo.sourceType).toBe('local');
    expect(first.summary.totalFiles).toBeGreaterThanOrEqual(10);
    expect(first.summary.totalSymbols).toBeGreaterThan(0);
    expect(first.summary.languageBreakdown.typescript).toBeGreaterThanOrEqual(5);
    expect(first.summary.languageBreakdown.python).toBeGreaterThanOrEqual(5);
    expect(first.summary.topRankedNodes.length).toBeGreaterThan(0);
    expect(first.summary.timingsMs.total).toBeGreaterThanOrEqual(0);

    // Kiểm tra phát hiện chu trình Tarjan SCC trên cả TypeScript (cycleA <-> cycleB) và Python (cycle_x <-> cycle_y).
    const cycles = store.loadCycles(first.repo.repoId);
    expect(cycles.length).toBeGreaterThanOrEqual(2);
    const allCycleFiles = cycles.flatMap((c) => c.filePaths);
    expect(allCycleFiles.some((f) => f.includes('cycleA.ts'))).toBe(true);
    expect(allCycleFiles.some((f) => f.includes('cycleB.ts'))).toBe(true);
    expect(allCycleFiles.some((f) => f.includes('cycle_x.py'))).toBe(true);
    expect(allCycleFiles.some((f) => f.includes('cycle_y.py'))).toBe(true);

    // Round-trip đồ thị và độ đo từ SQLite.
    const repos = store.listRepos();
    expect(repos).toHaveLength(1);
    expect(repos[0].repoId).toBe(first.repo.repoId);

    const loadedGraph = store.loadGraph(first.repo.repoId);
    expect(loadedGraph).not.toBeNull();
    expect(loadedGraph!.getAllNodes().length).toBe(first.summary.totalNodes);
    expect(loadedGraph!.getAllEdges().length).toBe(first.summary.totalEdges);

    const loadedSummary = store.loadSummary(first.repo.repoId);
    expect(loadedSummary).toEqual(first.summary);

    const loadedMetrics = store.loadNodeMetrics(first.repo.repoId);
    expect(loadedMetrics.length).toBe(first.summary.totalNodes);

    // Kiểm tra chi tiết node + trích đoạn mã nguồn an toàn.
    const cycleANode = loadedGraph!
      .getAllNodes()
      .find((n) => n.kind === 'file' && n.filePath.endsWith('ts/cycleA.ts'));
    expect(cycleANode).toBeDefined();

    const detail = store.getNodeDetail(first.repo.repoId, cycleANode!.id);
    expect(detail).not.toBeNull();
    expect(detail!.sourceSnippet?.content).toContain('stepA');
    expect(detail!.definedSymbols.length).toBeGreaterThan(0);

    // Lần chạy thứ hai không có forceReindex phải ăn cache toàn snapshot.
    const second = await pipeline.indexLocal({
      path: FIXTURE_POLYGLOT_DIR,
      name: 'sample-polyglot',
    });
    expect(second.cached).toBe(true);
    expect(second.repo.repoId).toBe(first.repo.repoId);

    // Lần chạy với forceReindex=true phải tính lại mới hoàn toàn.
    const third = await pipeline.indexLocal({
      path: FIXTURE_POLYGLOT_DIR,
      name: 'sample-polyglot',
      forceReindex: true,
    });
    expect(third.cached).toBe(false);
  }, 25_000);

  it('guards getNodeDetail against path traversal outside repo root', () => {
    const { dir, dbPath } = createTempWorkspace();
    const repoRoot = join(dir, 'safe-repo');
    mkdirSync(repoRoot, { recursive: true });
    writeFileSync(join(repoRoot, 'ok.ts'), 'export const safe = 1;\n', 'utf8');
    writeFileSync(join(dir, 'secret.txt'), 'TOP_SECRET_OUTSIDE_REPO', 'utf8');

    const store = new SqliteGraphStore(dbPath);
    openStores.push(store);

    const graph = new CodeGraph();
    graph.addNode({
      id: 'file:../secret.txt',
      kind: 'file',
      name: 'secret.txt',
      qualifiedName: '../secret.txt',
      filePath: '../secret.txt',
      language: 'typescript',
    });
    graph.addNode({
      id: 'file:ok.ts',
      kind: 'file',
      name: 'ok.ts',
      qualifiedName: 'ok.ts',
      filePath: 'ok.ts',
      language: 'typescript',
    });

    store.saveIndexResult({
      repo: {
        repoId: 'sec-test',
        name: 'sec-test',
        sourceType: 'local',
        sourcePathOrUrl: repoRoot,
        totalFiles: 2,
        totalNodes: 2,
        totalEdges: 0,
        cycleCount: 0,
        indexedAt: new Date().toISOString(),
      },
      rootDir: repoRoot,
      graph,
      summary: {
        repoId: 'sec-test',
        totalFiles: 2,
        totalSymbols: 0,
        totalNodes: 2,
        totalEdges: 0,
        languageBreakdown: { typescript: 2 },
        edgeKindBreakdown: {},
        nodeKindBreakdown: { file: 2 },
        cycleCount: 0,
        largestCycleSize: 0,
        density: 0,
        avgDegree: 0,
        topRankedNodes: [],
        timingsMs: {
          scan: 0,
          parse: 0,
          graphBuild: 0,
          algorithms: 0,
          persist: 0,
          total: 0,
        },
        indexedAt: new Date().toISOString(),
      },
      nodeMetrics: [],
      cycles: [],
    });

    const traversalDetail = store.getNodeDetail('sec-test', 'file:../secret.txt');
    expect(traversalDetail).not.toBeNull();
    expect(traversalDetail!.sourceSnippet).toBeUndefined();

    const safeDetail = store.getNodeDetail('sec-test', 'file:ok.ts');
    expect(safeDetail?.sourceSnippet?.content).toContain('export const safe = 1');
  });

  it('serves all 10 Hono REST API endpoints, validation errors, exports, CORS, and static SPA fallback', async () => {
    const { dir, dbPath, cacheDir } = createTempWorkspace();
    const staticDir = join(dir, 'web-dist');
    mkdirSync(join(staticDir, 'assets'), { recursive: true });
    writeFileSync(join(staticDir, 'index.html'), '<html><body>CodeAtlas UI</body></html>', 'utf8');
    writeFileSync(join(staticDir, 'assets', 'app.js'), 'console.log("ok");', 'utf8');

    const store = new SqliteGraphStore(dbPath);
    openStores.push(store);
    const githubManager = new GitHubSourceManager({ cacheDir });
    const pipeline = new IndexPipeline({ store, githubManager });
    const app = createApiApp({ store, pipeline, githubManager, staticDir });

    // 1. GET /api/health (+ kiểm tra CORS)
    const healthRes = await app.request('/api/health', {
      headers: { Origin: 'http://127.0.0.1:5173' },
    });
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get('access-control-allow-origin')).toBe('http://127.0.0.1:5173');
    const healthJson = (await healthRes.json()) as HealthResponse;
    expect(healthJson.status).toBe('ok');
    expect(healthJson.sqlite).toBe(true);

    // 3. POST /api/index/local (lỗi 400 + thành công 200)
    const badLocalRes = await app.request('/api/index/local', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: join(dir, 'does-not-exist') }),
    });
    expect(badLocalRes.status).toBe(400);
    const badLocalErr = (await badLocalRes.json()) as ApiErrorResponse;
    expect(badLocalErr.error.code).toBe('INVALID_PATH');

    const okLocalRes = await app.request('/api/index/local', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: FIXTURE_POLYGLOT_DIR, name: 'polyglot-api' }),
    });
    expect(okLocalRes.status).toBe(200);
    const indexed = (await okLocalRes.json()) as IndexResponse;
    const repoId = indexed.repo.repoId;

    // 4. POST /api/index/github (chặn URL độc hại / không hợp lệ)
    const badGithubRes = await app.request('/api/index/github', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repoUrl: 'http://github.com/evil/repo;whoami' }),
    });
    expect(badGithubRes.status).toBe(400);
    const badGithubErr = (await badGithubRes.json()) as ApiErrorResponse;
    expect(badGithubErr.error.code).toBe('INVALID_GITHUB_URL');

    // 2. GET /api/repos
    const reposRes = await app.request('/api/repos');
    expect(reposRes.status).toBe(200);
    const reposJson = (await reposRes.json()) as ReposListResponse;
    expect(reposJson.repos.some((r) => r.repoId === repoId)).toBe(true);

    // 5. GET /api/repos/:repoId/graph
    const fileGraphRes = await app.request(
      `/api/repos/${repoId}/graph?level=file&edgeKinds=IMPORTS&limit=50`,
    );
    expect(fileGraphRes.status).toBe(200);
    const fileGraph = (await fileGraphRes.json()) as GraphViewResponse;
    expect(fileGraph.level).toBe('file');
    expect(fileGraph.nodes.length).toBeGreaterThanOrEqual(10);
    expect(fileGraph.nodes.every((n) => n.kind === 'file')).toBe(true);
    expect(fileGraph.edges.every((e) => e.kind === 'IMPORTS')).toBe(true);

    const pySearchRes = await app.request(
      `/api/repos/${repoId}/graph?level=all&language=python&search=worker`,
    );
    expect(pySearchRes.status).toBe(200);
    const pySearch = (await pySearchRes.json()) as GraphViewResponse;
    expect(pySearch.nodes.length).toBeGreaterThan(0);
    expect(pySearch.nodes.every((n) => n.language === 'python')).toBe(true);

    // 6. GET /api/repos/:repoId/node/:encodedNodeId
    const targetNode =
      fileGraph.nodes.find((n) => n.filePath.endsWith('ts/models.ts')) ?? fileGraph.nodes[0];
    const encodedId = encodeURIComponent(targetNode.id);
    const nodeRes = await app.request(`/api/repos/${repoId}/node/${encodedId}`);
    expect(nodeRes.status).toBe(200);
    const nodeDetail = (await nodeRes.json()) as NodeDetailResponse;
    expect(nodeDetail.node.id).toBe(targetNode.id);
    expect(nodeDetail.sourceSnippet?.content).toBeDefined();

    const missingNodeRes = await app.request(
      `/api/repos/${repoId}/node/${encodeURIComponent('sym:missing#Foo')}`,
    );
    expect(missingNodeRes.status).toBe(404);

    // 7. POST /api/repos/:repoId/impact
    const impactRes = await app.request(`/api/repos/${repoId}/impact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetNodeId: targetNode.id,
        direction: 'upstream',
        maxDepth: 3,
      }),
    });
    expect(impactRes.status).toBe(200);
    const impactJson = (await impactRes.json()) as ImpactResponse;
    expect(impactJson.result.targetNodeId).toBe(targetNode.id);
    expect(impactJson.result.totalAffected).toBeGreaterThan(0);
    expect(impactJson.nodesById[targetNode.id]).toBeDefined();

    // 8. GET /api/repos/:repoId/cycles
    const cyclesRes = await app.request(`/api/repos/${repoId}/cycles`);
    expect(cyclesRes.status).toBe(200);
    const cyclesJson = (await cyclesRes.json()) as CyclesResponse;
    expect(cyclesJson.totalCycles).toBeGreaterThanOrEqual(2);
    expect(cyclesJson.internalEdges.length).toBeGreaterThan(0);

    // 9. GET /api/repos/:repoId/metrics
    const metricsRes = await app.request(`/api/repos/${repoId}/metrics`);
    expect(metricsRes.status).toBe(200);
    const metricsJson = (await metricsRes.json()) as MetricsResponse;
    expect(metricsJson.summary.repoId).toBe(repoId);
    expect(metricsJson.nodeMetrics.length).toBe(indexed.summary.totalNodes);

    // 10. GET /api/repos/:repoId/metrics/export (json, csv, markdown)
    const exportJsonRes = await app.request(`/api/repos/${repoId}/metrics/export?format=json`);
    expect(exportJsonRes.status).toBe(200);
    const exportJson = (await exportJsonRes.json()) as MetricsExportResponse;
    expect(exportJson.cycles.length).toBe(cyclesJson.totalCycles);

    const exportCsvRes = await app.request(`/api/repos/${repoId}/metrics/export?format=csv`);
    expect(exportCsvRes.status).toBe(200);
    expect(exportCsvRes.headers.get('content-type')).toContain('text/csv');
    const csvText = await exportCsvRes.text();
    expect(csvText.split('\n')[0]).toContain('nodeId,name,kind,filePath');

    const exportMdRes = await app.request(`/api/repos/${repoId}/metrics/export?format=markdown`);
    expect(exportMdRes.status).toBe(200);
    expect(exportMdRes.headers.get('content-type')).toContain('text/markdown');
    const mdText = await exportMdRes.text();
    expect(mdText).toContain('# Báo cáo Phân tích Kiến trúc CodeAtlas');

    // Kiểm tra static asset + SPA fallback và 404 JSON cho API route không tồn tại.
    const unknownApiRes = await app.request('/api/unknown-route');
    expect(unknownApiRes.status).toBe(404);
    const unknownApiErr = (await unknownApiRes.json()) as ApiErrorResponse;
    expect(unknownApiErr.error.code).toBe('NOT_FOUND');

    const spaRouteRes = await app.request('/explorer/graph');
    expect(spaRouteRes.status).toBe(200);
    expect(await spaRouteRes.text()).toContain('CodeAtlas UI');
  }, 25_000);

  it('starts and shuts down live HTTP server via startServer on ephemeral port', async () => {
    const { dbPath } = createTempWorkspace();
    const running = await startServer({
      port: 0,
      host: '127.0.0.1',
      dbPath,
    });

    try {
      expect(running.port).toBeGreaterThan(0);
      const res = await fetch(`${running.url}/api/health`);
      expect(res.status).toBe(200);
      const data = (await res.json()) as HealthResponse;
      expect(data.status).toBe('ok');
      expect(data.sqlite).toBe(true);
    } finally {
      await running.close();
    }
  }, 25_000);
});
