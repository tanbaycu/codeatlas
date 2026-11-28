import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { CodeGraph } from '../graph/index.js';
import {
  BM25Index,
  createEmbeddingProvider,
  EmbeddingProviderError,
  extractCodeChunks,
  formatChunkForEmbedding,
  HnswIndex,
  listAvailableEmbeddingProviders,
  RetrievalEngine,
  synthesizeGraphRagAnswer,
} from '../retrieval/index.js';
import { SqliteGraphStore, type EmbeddingCacheEntry } from '../storage/index.js';
import type {
  AblationQueryRequest,
  AblationQueryResponse,
  CodeChunk,
  EmbeddingProviderConfig,
  EmbeddingProviderId,
  EmbeddingProviderInfo,
  HnswParams,
  PageRankResult,
  RetrievalIndexMeta,
  RetrievalIndexRequest,
  RetrievalIndexResponse,
  RetrievalQueryRequest,
  RetrievalQueryResponse,
  RetrievalStatusResponse,
  RetrievalTimingsMs,
} from '../types/index.js';

const DEFAULT_PROVIDER: EmbeddingProviderId = 'local-onnx';
const DEFAULT_HNSW_M = 16;
const DEFAULT_HNSW_EF_CONSTRUCTION = 100;
const DEFAULT_HNSW_EF_SEARCH = 64;
const DEFAULT_HNSW_SEED = 42;
const EMBED_BATCH_SIZE = 32;

/** Lỗi chuẩn hóa của tầng điều phối lập chỉ mục và truy hồi mã nguồn. */
export class RetrievalServiceError extends Error {
  public readonly code: string;
  public readonly details?: unknown;

  constructor(code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'RetrievalServiceError';
    this.code = code;
    this.details = details;
  }
}

/** Cấu hình phụ thuộc tiêm vào `RetrievalService`. */
export interface RetrievalServiceDeps {
  store: SqliteGraphStore;
  modelCacheDir?: string;
}

interface CachedEngineEntry {
  engine: RetrievalEngine;
  indexMeta: RetrievalIndexMeta;
}

function roundMs(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Điều phối vòng đời chỉ mục retrieval (trích xuất chunk, BM25, vector embedding cache, HNSW)
 * và thực thi truy vấn đơn chế độ / ablation 4 chế độ / tổng hợp GraphRAG.
 */
export class RetrievalService {
  private readonly store: SqliteGraphStore;
  private readonly modelCacheDir: string;
  private readonly engineCache = new Map<string, CachedEngineEntry>();

  constructor(deps: RetrievalServiceDeps) {
    this.store = deps.store;
    this.modelCacheDir = resolve(
      deps.modelCacheDir ?? join(process.cwd(), '.codeatlas', 'models'),
    );
  }

  /** Xóa cache `RetrievalEngine` trên RAM khi repository được re-index hoặc xóa. */
  public invalidate(repoId?: string): void {
    if (repoId) {
      this.engineCache.delete(repoId);
      return;
    }
    this.engineCache.clear();
  }

  /** Liệt kê danh sách các embedding provider và trạng thái khả dụng hiện tại. */
  public async listProviders(): Promise<EmbeddingProviderInfo[]> {
    return listAvailableEmbeddingProviders();
  }

  /** Kiểm tra trạng thái sẵn sàng của chỉ mục retrieval cho một repository. */
  public async getStatus(repoId: string): Promise<RetrievalStatusResponse> {
    if (!this.store.getRepo(repoId)) {
      throw new RetrievalServiceError(
        'REPO_NOT_FOUND',
        `Repository not found: ${repoId}`,
      );
    }

    const indexMeta = this.store.loadRetrievalIndexMeta(repoId) ?? undefined;
    const availableProviders = await this.listProviders();
    return {
      repoId,
      ready: Boolean(indexMeta),
      ...(indexMeta ? { indexMeta } : {}),
      availableProviders,
    };
  }

  /**
   * Xây dựng hoặc tái sử dụng chỉ mục BM25 + HNSW cho repository.
   * Tận dụng `embedding_cache` theo `(chunkHash, providerId, modelId)` để tránh embed lại các chunk không đổi.
   */
  public async buildIndex(
    repoId: string,
    request: RetrievalIndexRequest = {},
  ): Promise<RetrievalIndexResponse> {
    const repoMeta = this.store.getRepoMeta(repoId);
    const graph = this.store.loadGraph(repoId);
    if (!repoMeta || !graph) {
      throw new RetrievalServiceError(
        'REPO_NOT_FOUND',
        `Repository not found: ${repoId}`,
      );
    }

    const requestedProvider = request.provider ?? DEFAULT_PROVIDER;
    const requestedHnswM = request.hnswM ?? DEFAULT_HNSW_M;
    const requestedEfConstruction =
      request.hnswEfConstruction ?? DEFAULT_HNSW_EF_CONSTRUCTION;

    // Nếu không ép rebuild và cấu hình provider/model/HNSW trùng khớp với bản đã lưu, trả lại luôn.
    if (!request.forceRebuild) {
      const existingMeta = this.store.loadRetrievalIndexMeta(repoId);
      if (
        existingMeta &&
        existingMeta.providerId === requestedProvider &&
        (!request.model || existingMeta.modelId === request.model) &&
        existingMeta.hnswParams.M === requestedHnswM &&
        existingMeta.hnswParams.efConstruction === requestedEfConstruction
      ) {
        return {
          repoId,
          indexMeta: existingMeta,
          rebuilt: false,
        };
      }
    }

    const totalStart = performance.now();

    // 1. Trích xuất CodeChunk từ đồ thị và mã nguồn cục bộ.
    const chunkStart = performance.now();
    const chunks = extractCodeChunks(graph, repoMeta.rootDir);
    const chunkExtractMs = roundMs(performance.now() - chunkStart);

    // 2. Dựng chỉ mục lexical Multi-field Okapi BM25 tự cài đặt.
    const bm25Start = performance.now();
    const bm25Index = new BM25Index();
    bm25Index.build(chunks);
    const bm25Json = bm25Index.serialize();
    const bm25BuildMs = roundMs(performance.now() - bm25Start);

    // 3. Khởi tạo provider và tính embedding chỉ cho những chunkHash chưa có trong embedding_cache.
    const embedStart = performance.now();
    const providerConfig: EmbeddingProviderConfig = {
      provider: requestedProvider,
      ...(request.model ? { model: request.model } : {}),
      ...(request.apiKey ? { apiKey: request.apiKey } : {}),
      ...(request.apiBaseUrl ? { apiBaseUrl: request.apiBaseUrl } : {}),
      cacheDir: this.modelCacheDir,
    };
    const provider = createEmbeddingProvider(providerConfig);
    await provider.init();

    const uniqueHashToChunk = new Map<string, CodeChunk>();
    for (const chunk of chunks) {
      if (!uniqueHashToChunk.has(chunk.chunkHash)) {
        uniqueHashToChunk.set(chunk.chunkHash, chunk);
      }
    }

    const vectorByHash = this.store.getCachedEmbeddings(
      provider.id,
      provider.modelId,
      Array.from(uniqueHashToChunk.keys()),
    );

    let cacheHits = 0;
    let cacheMisses = 0;
    for (const chunk of chunks) {
      if (vectorByHash.has(chunk.chunkHash)) {
        cacheHits++;
      } else {
        cacheMisses++;
      }
    }

    const missingChunks: CodeChunk[] = [];
    for (const [hash, chunk] of uniqueHashToChunk.entries()) {
      if (!vectorByHash.has(hash)) {
        missingChunks.push(chunk);
      }
    }

    const newlyEmbedded: EmbeddingCacheEntry[] = [];
    for (let offset = 0; offset < missingChunks.length; offset += EMBED_BATCH_SIZE) {
      const batch = missingChunks.slice(offset, offset + EMBED_BATCH_SIZE);
      const texts = batch.map((chunk) => formatChunkForEmbedding(chunk));
      const vectors = await provider.embedBatch(texts);
      for (let i = 0; i < batch.length; i++) {
        const chunk = batch[i]!;
        const vector = vectors[i];
        if (!vector) {
          throw new RetrievalServiceError(
            'EMBEDDING_BATCH_MISMATCH',
            `Embedding provider ${provider.id} returned fewer vectors than inputs.`,
          );
        }
        vectorByHash.set(chunk.chunkHash, vector);
        newlyEmbedded.push({ chunkHash: chunk.chunkHash, vector });
      }
    }

    if (newlyEmbedded.length > 0) {
      this.store.saveCachedEmbeddings(
        provider.id,
        provider.modelId,
        provider.dimensions,
        newlyEmbedded,
      );
    }
    const embedMs = roundMs(performance.now() - embedStart);

    // 4. Dựng đồ thị ANN HNSW bằng Float32Array và tuần tự hóa nhị phân.
    const hnswStart = performance.now();
    const hnswParams: HnswParams = {
      M: requestedHnswM,
      efConstruction: requestedEfConstruction,
      efSearch: DEFAULT_HNSW_EF_SEARCH,
      seed: DEFAULT_HNSW_SEED,
    };
    const hnswIndex = new HnswIndex(provider.dimensions, hnswParams);
    for (const chunk of chunks) {
      const vector = vectorByHash.get(chunk.chunkHash);
      if (vector) {
        hnswIndex.add(chunk.nodeId, vector);
      }
    }
    const hnswBlob = hnswIndex.serialize();
    const hnswBuildMs = roundMs(performance.now() - hnswStart);

    // 5. Lưu chỉ mục xuống SQLite và cập nhật cache engine trên RAM.
    const persistStart = performance.now();
    const indexedAt = new Date().toISOString();
    const initialTimings: RetrievalTimingsMs = {
      chunkExtract: chunkExtractMs,
      bm25Build: bm25BuildMs,
      embed: embedMs,
      hnswBuild: hnswBuildMs,
      persist: 0,
      total: 0,
    };

    const indexMeta: RetrievalIndexMeta = {
      repoId,
      providerId: provider.id,
      modelId: provider.modelId,
      dimensions: provider.dimensions,
      chunkCount: chunks.length,
      hnswParams: hnswIndex.getParams(),
      cacheHits,
      cacheMisses,
      timingsMs: initialTimings,
      indexedAt,
    };

    this.store.saveRetrievalIndex({
      meta: indexMeta,
      chunks,
      bm25Json,
      hnswBlob,
    });

    const persistMs = roundMs(performance.now() - persistStart);
    const totalMs = roundMs(performance.now() - totalStart);
    indexMeta.timingsMs = {
      chunkExtract: chunkExtractMs,
      bm25Build: bm25BuildMs,
      embed: embedMs,
      hnswBuild: hnswBuildMs,
      persist: persistMs,
      total: totalMs,
    };
    this.store.updateRetrievalIndexTimings(repoId, indexMeta.timingsMs);

    const globalPageRank = this.loadGlobalPageRank(repoId);
    const engine = new RetrievalEngine({
      graph,
      chunks,
      bm25Index,
      hnswIndex,
      globalPageRank,
      indexMeta,
    });
    this.engineCache.set(repoId, { engine, indexMeta });

    return {
      repoId,
      indexMeta,
      rebuilt: true,
    };
  }

  /** Chạy so sánh ablation giữa các chế độ truy hồi trên cùng một câu truy vấn. */
  public async runAblation(
    repoId: string,
    request: AblationQueryRequest,
  ): Promise<AblationQueryResponse> {
    const queryText = request.query?.trim();
    if (!queryText) {
      throw new RetrievalServiceError(
        'INVALID_QUERY',
        'Field "query" must be a non-empty string.',
      );
    }

    const entry = await this.ensureEngineForRequest(repoId, {
      provider: request.provider,
      model: request.model,
      apiKey: request.apiKey,
      apiBaseUrl: request.apiBaseUrl,
    });

    const queryVector = await this.embedQueryWithProvider({
      provider: request.provider ?? entry.indexMeta.providerId,
      model: request.model ?? entry.indexMeta.modelId,
      apiKey: request.apiKey,
      apiBaseUrl: request.apiBaseUrl,
      queryText,
    });

    return entry.engine.runAblation(
      {
        ...request,
        query: queryText,
      },
      queryVector,
    );
  }

  /** Thực thi truy vấn đơn chế độ và tùy chọn tổng hợp câu trả lời GraphRAG kèm trích dẫn. */
  public async query(
    repoId: string,
    request: RetrievalQueryRequest,
  ): Promise<RetrievalQueryResponse> {
    const queryText = request.query?.trim();
    if (!queryText) {
      throw new RetrievalServiceError(
        'INVALID_QUERY',
        'Field "query" must be a non-empty string.',
      );
    }

    const mode = request.mode ?? 'graph-augmented';
    const entry = await this.ensureEngineForRequest(repoId, {
      provider: request.provider,
      model: request.model,
      apiKey: request.apiKey,
      apiBaseUrl: request.apiBaseUrl,
    });

    const queryVector =
      mode === 'bm25'
        ? null
        : await this.embedQueryWithProvider({
            provider: request.provider ?? entry.indexMeta.providerId,
            model: request.model ?? entry.indexMeta.modelId,
            apiKey: request.apiKey,
            apiBaseUrl: request.apiBaseUrl,
            queryText,
          });

    const { synthesize, ...queryParams } = request;
    const output = entry.engine.query(
      {
        ...queryParams,
        mode,
        query: queryText,
      },
      queryVector,
    );

    const synthesis = synthesize
      ? await synthesizeGraphRagAnswer({
          query: queryText,
          hits: output.result.hits,
          config: synthesize,
        })
      : undefined;

    return {
      repoId,
      query: queryText,
      indexMeta: entry.indexMeta,
      result: output.result,
      ...(output.graphOverlay ? { graphOverlay: output.graphOverlay } : {}),
      ...(synthesis ? { synthesis } : {}),
    };
  }

  /**
   * Cập nhật gia tăng chỉ mục retrieval (BM25 + HNSW + SQLite) sau khi đồ thị thay đổi:
   * - Gỡ chunk của các tệp bị xóa hoặc bị sửa qua `bm25Index.removeChunk`.
   * - Chỉ trích xuất & embed các chunk mới/thay đổi từ `changedFilePaths`, tái sử dụng `embedding_cache`.
   * - Nếu provider lưu trước đó cần API key không có trong env, bỏ qua an toàn (`updated: false`).
   */
  public async updateIncremental(
    repoId: string,
    params: {
      graph: CodeGraph;
      rootDir: string;
      changedFilePaths: string[];
      deletedFilePaths: string[];
    },
  ): Promise<{ updated: boolean; cacheHitRate: number }> {
    const loaded = this.store.loadRetrievalIndexData(repoId);
    if (!loaded) {
      return { updated: false, cacheHitRate: 0 };
    }

    const provider = createEmbeddingProvider({
      provider: loaded.meta.providerId,
      model: loaded.meta.modelId,
      cacheDir: this.modelCacheDir,
    });

    try {
      await provider.init();
    } catch (error) {
      if (error instanceof EmbeddingProviderError) {
        return { updated: false, cacheHitRate: 0 };
      }
      throw error;
    }

    const totalStart = performance.now();
    const touchedFiles = new Set<string>([
      ...params.changedFilePaths,
      ...params.deletedFilePaths,
    ]);

    const survivingChunks: CodeChunk[] = [];
    const removedNodeIds: string[] = [];
    for (const chunk of loaded.chunks) {
      if (touchedFiles.has(chunk.filePath)) {
        removedNodeIds.push(chunk.nodeId);
      } else {
        survivingChunks.push(chunk);
      }
    }

    const chunkStart = performance.now();
    const changedFileSet = new Set(params.changedFilePaths);
    const changedSubgraph = new CodeGraph();
    for (const node of params.graph.getAllNodes()) {
      if (changedFileSet.has(node.filePath)) {
        changedSubgraph.addNode(node);
      }
    }
    for (const edge of params.graph.getAllEdges()) {
      if (
        edge.kind === 'DEFINES' &&
        changedSubgraph.hasNode(edge.source) &&
        changedSubgraph.hasNode(edge.target)
      ) {
        changedSubgraph.addEdge(edge);
      }
    }
    const changedChunks =
      changedSubgraph.nodeCount > 0
        ? extractCodeChunks(changedSubgraph, params.rootDir)
        : [];
    const chunkExtractMs = roundMs(performance.now() - chunkStart);

    const bm25Start = performance.now();
    const bm25Index = BM25Index.deserialize(loaded.bm25Json);
    for (const nodeId of removedNodeIds) {
      bm25Index.removeChunk(nodeId);
    }
    for (const chunk of changedChunks) {
      bm25Index.addChunk(chunk);
    }
    const bm25Json = bm25Index.serialize();
    const bm25BuildMs = roundMs(performance.now() - bm25Start);

    const allChunks = [...survivingChunks, ...changedChunks].sort(
      (a, b) =>
        a.filePath.localeCompare(b.filePath) || a.nodeId.localeCompare(b.nodeId),
    );

    const embedStart = performance.now();
    const uniqueHashToChunk = new Map<string, CodeChunk>();
    for (const chunk of allChunks) {
      if (!uniqueHashToChunk.has(chunk.chunkHash)) {
        uniqueHashToChunk.set(chunk.chunkHash, chunk);
      }
    }

    const vectorByHash = this.store.getCachedEmbeddings(
      provider.id,
      provider.modelId,
      Array.from(uniqueHashToChunk.keys()),
    );

    let cacheHits = 0;
    let cacheMisses = 0;
    for (const chunk of allChunks) {
      if (vectorByHash.has(chunk.chunkHash)) {
        cacheHits++;
      } else {
        cacheMisses++;
      }
    }

    const missingChunks: CodeChunk[] = [];
    for (const [hash, chunk] of uniqueHashToChunk.entries()) {
      if (!vectorByHash.has(hash)) {
        missingChunks.push(chunk);
      }
    }

    const newlyEmbedded: EmbeddingCacheEntry[] = [];
    for (let offset = 0; offset < missingChunks.length; offset += EMBED_BATCH_SIZE) {
      const batch = missingChunks.slice(offset, offset + EMBED_BATCH_SIZE);
      const vectors = await provider.embedBatch(
        batch.map((chunk) => formatChunkForEmbedding(chunk)),
      );
      for (let i = 0; i < batch.length; i++) {
        const chunk = batch[i]!;
        const vector = vectors[i];
        if (!vector) {
          throw new RetrievalServiceError(
            'EMBEDDING_BATCH_MISMATCH',
            `Embedding provider ${provider.id} returned fewer vectors than inputs.`,
          );
        }
        vectorByHash.set(chunk.chunkHash, vector);
        newlyEmbedded.push({ chunkHash: chunk.chunkHash, vector });
      }
    }

    if (newlyEmbedded.length > 0) {
      this.store.saveCachedEmbeddings(
        provider.id,
        provider.modelId,
        provider.dimensions,
        newlyEmbedded,
      );
    }
    const embedMs = roundMs(performance.now() - embedStart);

    const hnswStart = performance.now();
    const hnswIndex = new HnswIndex(provider.dimensions, loaded.meta.hnswParams);
    for (const chunk of allChunks) {
      const vector = vectorByHash.get(chunk.chunkHash);
      if (vector) {
        hnswIndex.add(chunk.nodeId, vector);
      }
    }
    const hnswBlob = hnswIndex.serialize();
    const hnswBuildMs = roundMs(performance.now() - hnswStart);

    const persistStart = performance.now();
    const nextMeta: RetrievalIndexMeta = {
      repoId,
      providerId: provider.id,
      modelId: provider.modelId,
      dimensions: provider.dimensions,
      chunkCount: allChunks.length,
      hnswParams: hnswIndex.getParams(),
      cacheHits,
      cacheMisses,
      timingsMs: {
        chunkExtract: chunkExtractMs,
        bm25Build: bm25BuildMs,
        embed: embedMs,
        hnswBuild: hnswBuildMs,
        persist: 0,
        total: 0,
      },
      indexedAt: new Date().toISOString(),
    };

    this.store.saveRetrievalIndex({
      meta: nextMeta,
      chunks: allChunks,
      bm25Json,
      hnswBlob,
    });

    const persistMs = roundMs(performance.now() - persistStart);
    nextMeta.timingsMs = {
      chunkExtract: chunkExtractMs,
      bm25Build: bm25BuildMs,
      embed: embedMs,
      hnswBuild: hnswBuildMs,
      persist: persistMs,
      total: roundMs(performance.now() - totalStart),
    };
    this.store.updateRetrievalIndexTimings(repoId, nextMeta.timingsMs);

    const globalPageRank = this.loadGlobalPageRank(repoId);
    const engine = new RetrievalEngine({
      graph: params.graph,
      chunks: allChunks,
      bm25Index,
      hnswIndex,
      globalPageRank,
      indexMeta: nextMeta,
    });
    this.engineCache.set(repoId, { engine, indexMeta: nextMeta });

    const cacheHitRate =
      allChunks.length > 0 ? Math.round((cacheHits / allChunks.length) * 10000) / 10000 : 1;
    return { updated: true, cacheHitRate };
  }

  private async ensureEngineForRequest(
    repoId: string,
    config: {
      provider?: EmbeddingProviderId;
      model?: string;
      apiKey?: string;
      apiBaseUrl?: string;
    },
  ): Promise<CachedEngineEntry> {
    if (!this.store.getRepo(repoId)) {
      throw new RetrievalServiceError(
        'REPO_NOT_FOUND',
        `Repository not found: ${repoId}`,
      );
    }

    let cached = this.engineCache.get(repoId);
    if (!cached) {
      const loaded = this.store.loadRetrievalIndexData(repoId);
      if (loaded) {
        cached = this.hydrateEngine(repoId, loaded.meta, loaded.chunks, loaded.bm25Json, loaded.hnswBlob);
        this.engineCache.set(repoId, cached);
      }
    }

    if (
      !cached ||
      (config.provider !== undefined && cached.indexMeta.providerId !== config.provider) ||
      (config.model !== undefined && cached.indexMeta.modelId !== config.model)
    ) {
      await this.buildIndex(repoId, {
        provider: config.provider ?? cached?.indexMeta.providerId ?? DEFAULT_PROVIDER,
        model: config.model,
        apiKey: config.apiKey,
        apiBaseUrl: config.apiBaseUrl,
        forceRebuild: Boolean(cached),
      });
      const rebuilt = this.engineCache.get(repoId);
      if (!rebuilt) {
        throw new RetrievalServiceError(
          'RETRIEVAL_INDEX_FAILED',
          `Failed to initialize retrieval engine for repository: ${repoId}`,
        );
      }
      return rebuilt;
    }

    return cached;
  }

  private hydrateEngine(
    repoId: string,
    indexMeta: RetrievalIndexMeta,
    chunks: CodeChunk[],
    bm25Json: string,
    hnswBlob: Uint8Array,
  ): CachedEngineEntry {
    const graph = this.store.loadGraph(repoId);
    if (!graph) {
      throw new RetrievalServiceError(
        'REPO_NOT_FOUND',
        `Repository graph not found: ${repoId}`,
      );
    }

    const bm25Index = BM25Index.deserialize(bm25Json);
    const hnswIndex = HnswIndex.deserialize(hnswBlob);
    const globalPageRank = this.loadGlobalPageRank(repoId);
    const engine = new RetrievalEngine({
      graph,
      chunks,
      bm25Index,
      hnswIndex,
      globalPageRank,
      indexMeta,
    });
    return { engine, indexMeta };
  }

  private async embedQueryWithProvider(params: {
    provider: EmbeddingProviderId;
    model?: string;
    apiKey?: string;
    apiBaseUrl?: string;
    queryText: string;
  }): Promise<Float32Array> {
    const provider = createEmbeddingProvider({
      provider: params.provider,
      ...(params.model ? { model: params.model } : {}),
      ...(params.apiKey ? { apiKey: params.apiKey } : {}),
      ...(params.apiBaseUrl ? { apiBaseUrl: params.apiBaseUrl } : {}),
      cacheDir: this.modelCacheDir,
    });
    await provider.init();
    return provider.embedQuery(params.queryText);
  }

  private loadGlobalPageRank(repoId: string): PageRankResult {
    const metrics = this.store.loadNodeMetrics(repoId);
    const scores: Record<string, number> = {};
    for (const metric of metrics) {
      scores[metric.nodeId] = metric.pageRank;
    }
    return {
      scores,
      iterations: 0,
      converged: true,
      delta: 0,
    };
  }
}
