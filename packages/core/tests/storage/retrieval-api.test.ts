import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GitHubSourceManager,
  IndexPipeline,
  RetrievalService,
  SqliteGraphStore,
  createApiApp,
} from '../../src/index.js';
import type {
  AblationQueryResponse,
  ApiErrorResponse,
  RetrievalIndexResponse,
  RetrievalProvidersResponse,
  RetrievalQueryResponse,
  RetrievalStatusResponse,
} from '../../src/types/index.js';

const THIS_DIR = fileURLToPath(new URL('.', import.meta.url));
const FIXTURE_POLYGLOT_DIR = resolve(THIS_DIR, '../../../../fixtures/sample-polyglot');

describe('Phase 2 RetrievalService, SQLite embedding cache, and REST API routes', () => {
  const tempDirs: string[] = [];
  const openStores: SqliteGraphStore[] = [];

  function createTempWorkspace(): { dir: string; dbPath: string; cacheDir: string } {
    const dir = mkdtempSync(join(tmpdir(), 'codeatlas-retrieval-api-'));
    tempDirs.push(dir);
    return {
      dir,
      dbPath: join(dir, '.codeatlas', 'codeatlas.db'),
      cacheDir: join(dir, '.codeatlas', 'repos'),
    };
  }

  afterEach(() => {
    vi.restoreAllMocks();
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

  it('builds retrieval index with hashed-ngram, reuses embedding_cache on forceRebuild, and invalidates on reindex', async () => {
    const { dbPath, cacheDir } = createTempWorkspace();
    const store = new SqliteGraphStore(dbPath);
    openStores.push(store);

    const githubManager = new GitHubSourceManager({ cacheDir });
    const retrievalService = new RetrievalService({ store });
    const pipeline = new IndexPipeline({
      store,
      githubManager,
      onRepoReindexed: (id) => retrievalService.invalidate(id),
    });

    const indexed = await pipeline.indexLocal({
      path: FIXTURE_POLYGLOT_DIR,
      name: 'sample-polyglot',
    });
    const repoId = indexed.repo.repoId;

    // Lần đầu build: toàn bộ chunkHash đều là cache misses.
    const builtFirst = await retrievalService.buildIndex(repoId, {
      provider: 'hashed-ngram',
    });
    expect(builtFirst.rebuilt).toBe(true);
    expect(builtFirst.indexMeta.providerId).toBe('hashed-ngram');
    expect(builtFirst.indexMeta.chunkCount).toBeGreaterThan(10);
    expect(builtFirst.indexMeta.cacheMisses).toBeGreaterThan(0);
    expect(builtFirst.indexMeta.cacheHits).toBe(0);

    // Gọi lại không forceRebuild -> rebuilt=false.
    const skipped = await retrievalService.buildIndex(repoId, {
      provider: 'hashed-ngram',
    });
    expect(skipped.rebuilt).toBe(false);

    // Kiểm tra round-trip SQLite + alignment Float32Array khi đọc embedding_cache.
    const loaded = store.loadRetrievalIndexData(repoId);
    expect(loaded).not.toBeNull();
    expect(loaded!.chunks.length).toBe(builtFirst.indexMeta.chunkCount);
    const cachedVectors = store.getCachedEmbeddings(
      'hashed-ngram',
      builtFirst.indexMeta.modelId,
      loaded!.chunks.map((c) => c.chunkHash),
    );
    expect(cachedVectors.size).toBeGreaterThan(0);
    for (const vec of cachedVectors.values()) {
      expect(vec).toBeInstanceOf(Float32Array);
      expect(vec.length).toBe(builtFirst.indexMeta.dimensions);
    }

    // forceRebuild=true -> dựng lại HNSW nhưng ăn 100% cacheHits từ embedding_cache.
    const rebuilt = await retrievalService.buildIndex(repoId, {
      provider: 'hashed-ngram',
      forceRebuild: true,
    });
    expect(rebuilt.rebuilt).toBe(true);
    expect(rebuilt.indexMeta.cacheHits).toBe(builtFirst.indexMeta.chunkCount);
    expect(rebuilt.indexMeta.cacheMisses).toBe(0);

    // Re-index repository gốc -> xóa retrieval_indexes cũ nhưng vẫn giữ embedding_cache.
    await pipeline.indexLocal({
      path: FIXTURE_POLYGLOT_DIR,
      name: 'sample-polyglot',
      forceReindex: true,
    });
    const statusAfterReindex = await retrievalService.getStatus(repoId);
    expect(statusAfterReindex.ready).toBe(false);

    const rebuiltAfterReindex = await retrievalService.buildIndex(repoId, {
      provider: 'hashed-ngram',
    });
    expect(rebuiltAfterReindex.rebuilt).toBe(true);
    expect(rebuiltAfterReindex.indexMeta.cacheHits).toBe(builtFirst.indexMeta.chunkCount);
  }, 60_000);

  it('serves all 5 Phase 2 Retrieval REST API routes with validation and GraphRAG synthesis', async () => {
    const { dbPath, cacheDir } = createTempWorkspace();
    const store = new SqliteGraphStore(dbPath);
    openStores.push(store);

    const githubManager = new GitHubSourceManager({ cacheDir });
    const retrievalService = new RetrievalService({ store });
    const pipeline = new IndexPipeline({
      store,
      githubManager,
      onRepoReindexed: (id) => retrievalService.invalidate(id),
    });
    const app = createApiApp({
      store,
      pipeline,
      githubManager,
      retrievalService,
    });

    const indexed = await pipeline.indexLocal({
      path: FIXTURE_POLYGLOT_DIR,
      name: 'polyglot-retrieval-api',
    });
    const repoId = indexed.repo.repoId;

    // 11. GET /api/retrieval/providers
    const providersRes = await app.request('/api/retrieval/providers');
    expect(providersRes.status).toBe(200);
    const providersJson = (await providersRes.json()) as RetrievalProvidersResponse;
    const providerIds = providersJson.providers.map((p) => p.id);
    expect(providerIds).toContain('local-onnx');
    expect(providerIds).toContain('hashed-ngram');
    expect(providerIds).toContain('openai');
    expect(providerIds).toContain('gemini');

    // 12. GET /api/repos/:repoId/retrieval/status (chưa build -> ready=false; repo lạ -> 404)
    const missingStatusRes = await app.request('/api/repos/unknown-repo/retrieval/status');
    expect(missingStatusRes.status).toBe(404);

    const initialStatusRes = await app.request(`/api/repos/${repoId}/retrieval/status`);
    expect(initialStatusRes.status).toBe(200);
    const initialStatus = (await initialStatusRes.json()) as RetrievalStatusResponse;
    expect(initialStatus.ready).toBe(false);

    // 13. POST /api/repos/:repoId/retrieval/index (validation + build hashed-ngram)
    const badProviderRes = await app.request(`/api/repos/${repoId}/retrieval/index`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'unknown-provider' }),
    });
    expect(badProviderRes.status).toBe(400);

    const missingKeyRes = await app.request(`/api/repos/${repoId}/retrieval/index`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'openai' }),
    });
    expect(missingKeyRes.status).toBe(400);
    const missingKeyErr = (await missingKeyRes.json()) as ApiErrorResponse;
    expect(missingKeyErr.error.code).toBe('MISSING_API_KEY');

    const indexRes = await app.request(`/api/repos/${repoId}/retrieval/index`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'hashed-ngram', hnswM: 12, hnswEfConstruction: 80 }),
    });
    expect(indexRes.status).toBe(200);
    const indexJson = (await indexRes.json()) as RetrievalIndexResponse;
    expect(indexJson.rebuilt).toBe(true);
    expect(indexJson.indexMeta.hnswParams.M).toBe(12);

    const readyStatusRes = await app.request(`/api/repos/${repoId}/retrieval/status`);
    expect(readyStatusRes.status).toBe(200);
    const readyStatus = (await readyStatusRes.json()) as RetrievalStatusResponse;
    expect(readyStatus.ready).toBe(true);
    expect(readyStatus.indexMeta?.providerId).toBe('hashed-ngram');

    // 14. POST /api/repos/:repoId/retrieval/ablation
    const emptyQueryRes = await app.request(`/api/repos/${repoId}/retrieval/ablation`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: '   ' }),
    });
    expect(emptyQueryRes.status).toBe(400);

    const ablationRes = await app.request(`/api/repos/${repoId}/retrieval/ablation`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: 'worker format task',
        topK: 6,
        graphAlpha: 0.35,
        maxHops: 2,
      }),
    });
    expect(ablationRes.status).toBe(200);
    const ablationJson = (await ablationRes.json()) as AblationQueryResponse;
    expect(ablationJson.results.bm25.hits.length).toBeGreaterThan(0);
    expect(ablationJson.results.vector.hits.length).toBeGreaterThan(0);
    expect(ablationJson.results.hybrid.hits.length).toBeGreaterThan(0);
    expect(ablationJson.results['graph-augmented'].hits.length).toBeGreaterThan(0);
    expect(ablationJson.graphOverlay.seedNodeIds.length).toBeGreaterThan(0);

    // 15. POST /api/repos/:repoId/retrieval/query (BM25 + Graph-Augmented + mocked BYOK synthesis)
    const bm25QueryRes = await app.request(`/api/repos/${repoId}/retrieval/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: 'PipelineWorker execute',
        mode: 'bm25',
        topK: 5,
      }),
    });
    expect(bm25QueryRes.status).toBe(200);
    const bm25Json = (await bm25QueryRes.json()) as RetrievalQueryResponse;
    expect(bm25Json.result.mode).toBe('bm25');
    expect(bm25Json.result.hits.length).toBeGreaterThan(0);

    const badSynthRes = await app.request(`/api/repos/${repoId}/retrieval/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: 'PipelineWorker',
        mode: 'graph-augmented',
        synthesize: { provider: 'gemini', apiKey: '' },
      }),
    });
    expect(badSynthRes.status).toBe(400);

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: 'PipelineWorker.execute runs boot, format_task and ping_x.',
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const synthRes = await app.request(`/api/repos/${repoId}/retrieval/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: 'How does PipelineWorker execute tasks?',
        mode: 'graph-augmented',
        topK: 4,
        synthesize: {
          provider: 'gemini',
          apiKey: 'fake-test-gemini-key',
          model: 'gemini-2.5-flash',
        },
      }),
    });
    expect(synthRes.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const synthJson = (await synthRes.json()) as RetrievalQueryResponse;
    expect(synthJson.synthesis?.provider).toBe('gemini');
    expect(synthJson.synthesis?.answer).toContain('PipelineWorker.execute');
    expect(synthJson.synthesis?.citations.length).toBeGreaterThan(0);
  }, 25_000);
});
