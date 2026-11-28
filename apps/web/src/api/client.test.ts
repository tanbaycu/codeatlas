import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiRequestError,
  buildMarkdownMetricsReport,
  buildRetrievalIndex,
  exportBenchmarkRun,
  getBenchmarkRun,
  getMetricsExportUrl,
  getRepoAbstraction,
  getRetrievalProviders,
  getRetrievalStatus,
  listBenchmarkRuns,
  runBenchmarkSuite,
  runRetrievalAblation,
  runRetrievalQuery,
  triggerIncrementalReindex,
} from './client.js';
import type { CyclesResponse, MetricsResponse } from '../types/codeatlas.js';

describe('API client & report helpers', () => {
  it('tạo URL export metrics đã encode đúng tham số', () => {
    expect(getMetricsExportUrl('repo/main', 'json')).toBe(
      '/api/repos/repo%2Fmain/metrics/export?format=json',
    );
    expect(getMetricsExportUrl('sample-polyglot', 'csv')).toBe(
      '/api/repos/sample-polyglot/metrics/export?format=csv',
    );
  });

  it('tạo báo cáo Markdown đầy đủ từ dữ liệu Metrics và Tarjan SCC thực tế', () => {
    const metrics: MetricsResponse = {
      repoId: 'sample-polyglot',
      nodeMetrics: [],
      summary: {
        repoId: 'sample-polyglot',
        totalFiles: 10,
        totalSymbols: 24,
        totalNodes: 34,
        totalEdges: 48,
        languageBreakdown: { typescript: 18, python: 16 },
        edgeKindBreakdown: { IMPORTS: 12, CALLS: 16, DEFINES: 20 },
        nodeKindBreakdown: { file: 10, function: 12, class: 4, method: 8 },
        cycleCount: 2,
        largestCycleSize: 2,
        density: 0.0427,
        avgDegree: 2.82,
        topRankedNodes: [
          {
            nodeId: 'file:ts/models.ts',
            name: 'models.ts',
            kind: 'file',
            filePath: 'ts/models.ts',
            pageRank: 0.1452,
            inDegree: 5,
            outDegree: 1,
          },
        ],
        timingsMs: {
          scan: 4.2,
          parse: 18.5,
          graphBuild: 6.1,
          algorithms: 3.4,
          persist: 7.8,
          total: 40.0,
        },
        indexedAt: '2026-11-26T16:00:00.000Z',
      },
    };

    const cycles: CyclesResponse = {
      repoId: 'sample-polyglot',
      totalCycles: 1,
      clusters: [
        {
          id: 'scc-1',
          nodeIds: ['file:ts/cycleA.ts', 'file:ts/cycleB.ts'],
          size: 2,
          isCycle: true,
          filePaths: ['ts/cycleA.ts', 'ts/cycleB.ts'],
          internalEdgeCount: 2,
        },
      ],
      nodesById: {},
      internalEdges: [],
    };

    const report = buildMarkdownMetricsReport('sample-polyglot', metrics, cycles);
    expect(report).toContain('# CodeAtlas Architectural Metrics Report — sample-polyglot');
    expect(report).toContain('| Parse (Tree-sitter WASM) | 18.50 |');
    expect(report).toContain('`models.ts`');
    expect(report).toContain('`scc-1`');
  });

  it('ApiRequestError lưu đúng code, status và details', () => {
    const err = new ApiRequestError('INVALID_PATH', 'Thư mục không tồn tại', 400, {
      path: 'bad/dir',
    });
    expect(err.code).toBe('INVALID_PATH');
    expect(err.status).toBe(400);
    expect(err.message).toBe('Thư mục không tồn tại');
    expect(err.details).toEqual({ path: 'bad/dir' });
  });
});

describe('Phase 2 Retrieval REST API helpers', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('gọi đúng endpoint cho providers, status, index, ablation và query', async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      calls.push({
        url,
        method: init?.method ?? 'GET',
        body: typeof init?.body === 'string' ? init.body : undefined,
      });
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    await getRetrievalProviders();
    await getRetrievalStatus('repo/alpha');
    await buildRetrievalIndex('repo/alpha', { provider: 'hashed-ngram', forceRebuild: true });
    await runRetrievalAblation('repo/alpha', { query: 'UserRecord', topK: 8, graphAlpha: 0.4 });
    await runRetrievalQuery('repo/alpha', {
      query: 'UserRecord',
      mode: 'graph-augmented',
      synthesize: { provider: 'gemini', apiKey: 'test-key' },
    });

    expect(calls[0]).toEqual({ url: '/api/retrieval/providers', method: 'GET', body: undefined });
    expect(calls[1]).toEqual({
      url: '/api/repos/repo%2Falpha/retrieval/status',
      method: 'GET',
      body: undefined,
    });
    expect(calls[2]?.url).toBe('/api/repos/repo%2Falpha/retrieval/index');
    expect(calls[2]?.method).toBe('POST');
    expect(JSON.parse(calls[2]!.body!)).toEqual({
      provider: 'hashed-ngram',
      forceRebuild: true,
    });
    expect(calls[3]?.url).toBe('/api/repos/repo%2Falpha/retrieval/ablation');
    expect(JSON.parse(calls[3]!.body!)).toEqual({
      query: 'UserRecord',
      topK: 8,
      graphAlpha: 0.4,
    });
    expect(calls[4]?.url).toBe('/api/repos/repo%2Falpha/retrieval/query');
    expect(JSON.parse(calls[4]!.body!)).toEqual({
      query: 'UserRecord',
      mode: 'graph-augmented',
      synthesize: { provider: 'gemini', apiKey: 'test-key' },
    });
  });

  it('ném ApiRequestError chuẩn khi endpoint retrieval trả ApiErrorResponse', async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          error: {
            code: 'MISSING_API_KEY',
            message: 'Thiếu API key cho provider openai.',
          },
        }),
        { status: 400, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;

    await expect(
      buildRetrievalIndex('sample-polyglot', { provider: 'openai' }),
    ).rejects.toMatchObject({
      name: 'ApiRequestError',
      code: 'MISSING_API_KEY',
      status: 400,
    });
  });
});

describe('Phase 3 Incremental & Benchmark REST API helpers', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('gọi đúng endpoint cho triggerIncrementalReindex, listBenchmarkRuns, getBenchmarkRun, runBenchmarkSuite và exportBenchmarkRun', async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      calls.push({
        url,
        method: init?.method ?? 'GET',
        body: typeof init?.body === 'string' ? init.body : undefined,
      });

      if (url.includes('/export?format=latex')) {
        return new Response('\\begin{table}\\end{table}', {
          status: 200,
          headers: { 'content-type': 'application/x-tex; charset=utf-8' },
        });
      }

      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    await triggerIncrementalReindex('repo/alpha', { mode: 'git-diff', updateRetrieval: true });
    await listBenchmarkRuns('repo/alpha');
    await listBenchmarkRuns();
    await getBenchmarkRun('bench-123');
    await runBenchmarkSuite({
      repoId: 'repo/alpha',
      suites: ['performance', 'incremental', 'swebench-sample'],
      provider: 'hashed-ngram',
      scalePreset: 'quick',
    });
    const exported = await exportBenchmarkRun('bench-123', 'latex');

    expect(calls[0]?.url).toBe('/api/repos/repo%2Falpha/reindex/incremental');
    expect(calls[0]?.method).toBe('POST');
    expect(JSON.parse(calls[0]!.body!)).toEqual({ mode: 'git-diff', updateRetrieval: true });
    expect(calls[1]).toEqual({
      url: '/api/benchmarks/runs?repoId=repo%2Falpha',
      method: 'GET',
      body: undefined,
    });
    expect(calls[2]).toEqual({
      url: '/api/benchmarks/runs',
      method: 'GET',
      body: undefined,
    });
    expect(calls[3]).toEqual({
      url: '/api/benchmarks/runs/bench-123',
      method: 'GET',
      body: undefined,
    });
    expect(calls[4]?.url).toBe('/api/benchmarks/run');
    expect(calls[4]?.method).toBe('POST');
    expect(JSON.parse(calls[4]!.body!)).toEqual({
      repoId: 'repo/alpha',
      suites: ['performance', 'incremental', 'swebench-sample'],
      provider: 'hashed-ngram',
      scalePreset: 'quick',
    });
    expect(calls[5]).toEqual({
      url: '/api/benchmarks/runs/bench-123/export?format=latex',
      method: 'GET',
      body: undefined,
    });
    expect(exported.extension).toBe('tex');
    expect(exported.content).toContain('\\begin{table}');
  });

  it('ném ApiRequestError khi exportBenchmarkRun gặp lỗi API', async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          error: {
            code: 'BENCHMARK_NOT_FOUND',
            message: 'Không tìm thấy phiên benchmark.',
          },
        }),
        { status: 404, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;

    await expect(exportBenchmarkRun('missing-run', 'csv')).rejects.toMatchObject({
      name: 'ApiRequestError',
      code: 'BENCHMARK_NOT_FOUND',
      status: 404,
    });
  });

  it('gọi đúng endpoint GET /api/repos/:repoId/abstraction với bộ tham số mode/depth/resolution', async () => {
    const requestedUrls: string[] = [];
    globalThis.fetch = vi.fn(async (input) => {
      requestedUrls.push(String(input));
      return new Response(
        JSON.stringify({
          repoId: 'repo/alpha',
          mode: 'community',
          modules: [],
          edges: [],
          cycles: [],
          dsm: { moduleIds: [], labels: [], layers: [], cells: [], maxWeight: 0 },
          summary: {
            mode: 'community',
            depth: 2,
            resolution: 1.25,
            baseNodeCount: 0,
            baseEdgeCount: 0,
            moduleCount: 0,
            superEdgeCount: 0,
            compressionRatio: 1,
            modularityQ: 0,
            layerCount: 0,
            moduleCycleCount: 0,
            layerViolationCount: 0,
            meanInstability: 0,
            meanAbstractness: 0,
            meanMainSequenceDistance: 0,
            pageRankGini: 0,
            zoneCounts: { mainSequence: 0, zoneOfPain: 0, zoneOfUselessness: 0 },
            instabilityHistogram: [],
            degreeHistogram: [],
            computeTimeMs: 0,
          },
          generatedAt: '2026-11-28T00:00:00.000Z',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;

    await getRepoAbstraction('repo/alpha');
    const res = await getRepoAbstraction('repo/alpha', {
      mode: 'community',
      depth: 2,
      resolution: 1.25,
    });

    expect(requestedUrls).toEqual([
      '/api/repos/repo%2Falpha/abstraction',
      '/api/repos/repo%2Falpha/abstraction?mode=community&depth=2&resolution=1.25',
    ]);
    expect(res.repoId).toBe('repo/alpha');
    expect(res.summary.modularityQ).toBe(0);
  });
});
