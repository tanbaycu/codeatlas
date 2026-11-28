import { performance } from 'node:perf_hooks';
import type { CodeGraph } from '../graph/CodeGraph.js';
import { computePageRank } from '../graph/pagerank.js';
import type {
  AblationOverlapSummary,
  AblationQueryRequest,
  AblationQueryResponse,
  CodeChunk,
  PageRankResult,
  RetrievalGraphOverlay,
  RetrievalHit,
  RetrievalIndexMeta,
  RetrievalMode,
  RetrievalModeResult,
  RetrievalQueryRequest,
  RetrievalScoreBreakdown,
} from '../types/index.js';
import type { BM25Index } from './bm25.js';
import { runGraphAugmentedRetrieval } from './graphAugmented.js';
import type { HnswIndex } from './hnsw.js';
import { fuseReciprocalRank } from './rrf.js';
import { tokenizeCode } from './tokenizer.js';

const ALL_MODES: readonly RetrievalMode[] = [
  'bm25',
  'vector',
  'hybrid',
  'graph-augmented',
];
const DEFAULT_TOP_K = 10;

export class RetrievalEngineError extends Error {
  public readonly code: string;
  public readonly details?: unknown;

  constructor(code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'RetrievalEngineError';
    this.code = code;
    this.details = details;
  }
}

export interface RetrievalEngineDeps {
  graph: CodeGraph;
  chunks: CodeChunk[];
  bm25Index: BM25Index;
  hnswIndex: HnswIndex;
  globalPageRank?: PageRankResult;
  indexMeta: RetrievalIndexMeta;
}

export type RetrievalEngineQueryRequest = Omit<RetrievalQueryRequest, 'synthesize'> & {
  efSearch?: number;
  graphBeta?: number;
  seedCount?: number;
};

function roundMs(value: number): number {
  return Math.round(value * 100) / 100;
}

function emptyModeResult(mode: RetrievalMode): RetrievalModeResult {
  return {
    mode,
    latencyMs: 0,
    hits: [],
    totalTokensEstimate: 0,
    uniqueFilesCovered: 0,
  };
}

function computeJaccardOverlap(idsA: readonly string[], idsB: readonly string[]): number {
  if (idsA.length === 0 && idsB.length === 0) {
    return 0;
  }
  const setA = new Set(idsA);
  const setB = new Set(idsB);
  let intersection = 0;
  for (const id of setA) {
    if (setB.has(id)) {
      intersection++;
    }
  }
  const union = setA.size + setB.size - intersection;
  if (union === 0) {
    return 0;
  }
  return Math.round((intersection / union) * 10000) / 10000;
}

/**
 * Bộ máy truy hồi trung tâm của Phase 2, điều phối thống nhất cả 4 chiến lược:
 * `bm25`, `vector`, `hybrid` (RRF), và `graph-augmented` (Bidirectional PPR + K-Hop Expansion)
 * cũng như chạy đối chiếu thực nghiệm `runAblation` trên cùng corpus và ngân sách topK/tokenBudget.
 */
export class RetrievalEngine {
  private readonly graph: CodeGraph;
  private readonly chunksById: Map<string, CodeChunk>;
  private readonly bm25Index: BM25Index;
  private readonly hnswIndex: HnswIndex;
  private readonly globalPageRank: PageRankResult;
  private readonly indexMeta: RetrievalIndexMeta;

  constructor(deps: RetrievalEngineDeps) {
    this.graph = deps.graph;
    this.chunksById = new Map<string, CodeChunk>();
    for (const chunk of deps.chunks) {
      this.chunksById.set(chunk.nodeId, chunk);
    }
    this.bm25Index = deps.bm25Index;
    this.hnswIndex = deps.hnswIndex;
    this.globalPageRank = deps.globalPageRank ?? computePageRank(deps.graph);
    this.indexMeta = deps.indexMeta;
  }

  /**
   * Thực thi truy vấn đơn chế độ:
   * - `bm25`: chấp nhận `queryVector = null` (chạy hoàn toàn không cần embedding).
   * - `vector`, `hybrid`, `graph-augmented`: bắt buộc có `queryVector`.
   */
  query(
    request: RetrievalEngineQueryRequest,
    queryVector: Float32Array | null,
  ): { result: RetrievalModeResult; graphOverlay?: RetrievalGraphOverlay } {
    const mode: RetrievalMode = request.mode ?? 'graph-augmented';
    if (mode !== 'bm25' && queryVector === null) {
      throw new RetrievalEngineError(
        'MISSING_QUERY_VECTOR',
        `Retrieval mode "${mode}" requires a valid queryVector.`,
      );
    }

    const topK = Math.max(1, Math.floor(request.topK ?? DEFAULT_TOP_K));
    const tokenBudget =
      request.tokenBudget !== undefined &&
      Number.isFinite(request.tokenBudget) &&
      request.tokenBudget >= 0
        ? Math.floor(request.tokenBudget)
        : undefined;

    if (mode === 'bm25') {
      return {
        result: this.runBm25Mode(request.query, topK, tokenBudget),
      };
    }

    if (mode === 'vector') {
      return {
        result: this.runVectorMode(queryVector!, topK, request.efSearch, tokenBudget),
      };
    }

    if (mode === 'hybrid') {
      const poolK = Math.max(topK * 4, 40);
      const start = performance.now();
      const bm25Hits = this.bm25Index.search(request.query, poolK);
      const vectorHits = this.hnswIndex.search(queryVector!, poolK, request.efSearch);
      const fused = fuseReciprocalRank(bm25Hits, vectorHits, { rrfK: request.rrfK });
      const result = this.packCandidateHits(
        'hybrid',
        fused.map((hit) => ({
          nodeId: hit.nodeId,
          score: hit.score,
          scoreBreakdown: hit.scoreBreakdown,
          matchedTerms: hit.matchedTerms,
        })),
        topK,
        tokenBudget,
        performance.now() - start,
      );
      return { result };
    }

    if (mode === 'graph-augmented') {
      const seedCount = Math.max(1, Math.floor(request.seedCount ?? 8));
      const poolK = Math.max(topK * 5, 50, seedCount * 3);
      const start = performance.now();
      const bm25Hits = this.bm25Index.search(request.query, poolK);
      const vectorHits = this.hnswIndex.search(queryVector!, poolK, request.efSearch);
      const hybridHits = fuseReciprocalRank(bm25Hits, vectorHits, { rrfK: request.rrfK });

      const ga = runGraphAugmentedRetrieval({
        graph: this.graph,
        chunksById: this.chunksById,
        hybridHits,
        bm25Hits,
        vectorHits,
        globalPageRank: this.globalPageRank,
        queryTerms: tokenizeCode(request.query),
        options: {
          topK,
          seedCount,
          maxHops: request.maxHops,
          graphAlpha: request.graphAlpha,
          graphBeta: request.graphBeta,
          tokenBudget,
        },
      });

      const totalLatency = roundMs(performance.now() - start);
      const result: RetrievalModeResult = {
        ...ga.result,
        latencyMs: totalLatency,
      };

      const graphOverlay: RetrievalGraphOverlay = {
        seedNodeIds: ga.graphOverlay.seedNodeIds,
        expandedNodeIds: ga.graphOverlay.expandedNodeIds,
        resultNodeIdsByMode: {
          bm25: [],
          vector: [],
          hybrid: [],
          'graph-augmented': result.hits.map((h) => h.nodeId),
        },
        connectingEdgeIds: ga.graphOverlay.connectingEdgeIds,
      };

      return { result, graphOverlay };
    }

    throw new RetrievalEngineError(
      'INVALID_RETRIEVAL_MODE',
      `Unsupported retrieval mode: ${String(mode)}`,
    );
  }

  /**
   * Chạy đối chiếu Ablation Study trên cùng corpus và truy vấn cho các chế độ được yêu cầu
   * (mặc định đủ 4 chế độ `bm25`, `vector`, `hybrid`, `graph-augmented`).
   *
   * Lưu ý: `overlap.pairwiseOverlap` tính hệ số tương đồng Jaccard `|A ∩ B| / |A ∪ B|`
   * trong `[0, 1]` cho từng cặp chế độ; `overlap.graphOnlyDiscoveries` liệt kê các hit
   * mà `graph-augmented` tìm ra nhưng hoàn toàn vắng mặt trong cả `bm25` lẫn `vector`.
   */
  runAblation(
    request: AblationQueryRequest,
    queryVector: Float32Array,
  ): AblationQueryResponse {
    const totalStart = performance.now();

    const requestedModes =
      request.modes && request.modes.length > 0
        ? Array.from(new Set(request.modes))
        : [...ALL_MODES];
    const requestedSet = new Set<RetrievalMode>(requestedModes);

    const topK = Math.max(1, Math.floor(request.topK ?? DEFAULT_TOP_K));
    const tokenBudget =
      request.tokenBudget !== undefined &&
      Number.isFinite(request.tokenBudget) &&
      request.tokenBudget >= 0
        ? Math.floor(request.tokenBudget)
        : undefined;

    const results: Record<RetrievalMode, RetrievalModeResult> = {
      bm25: emptyModeResult('bm25'),
      vector: emptyModeResult('vector'),
      hybrid: emptyModeResult('hybrid'),
      'graph-augmented': emptyModeResult('graph-augmented'),
    };

    if (requestedSet.has('bm25')) {
      results.bm25 = this.runBm25Mode(request.query, topK, tokenBudget);
    }

    if (requestedSet.has('vector')) {
      results.vector = this.runVectorMode(queryVector, topK, request.efSearch, tokenBudget);
    }

    if (requestedSet.has('hybrid')) {
      results.hybrid = this.query(
        {
          query: request.query,
          mode: 'hybrid',
          topK,
          rrfK: request.rrfK,
          tokenBudget,
          efSearch: request.efSearch,
        },
        queryVector,
      ).result;
    }

    let overlaySeeds: string[] = [];
    let overlayExpanded: string[] = [];
    let overlayEdges: string[] = [];

    if (requestedSet.has('graph-augmented')) {
      const ga = this.query(
        {
          query: request.query,
          mode: 'graph-augmented',
          topK,
          rrfK: request.rrfK,
          graphAlpha: request.graphAlpha,
          graphBeta: request.graphBeta,
          maxHops: request.maxHops,
          seedCount: request.seedCount,
          tokenBudget,
          efSearch: request.efSearch,
        },
        queryVector,
      );
      results['graph-augmented'] = ga.result;
      if (ga.graphOverlay) {
        overlaySeeds = ga.graphOverlay.seedNodeIds;
        overlayExpanded = ga.graphOverlay.expandedNodeIds;
        overlayEdges = ga.graphOverlay.connectingEdgeIds;
      }
    }

    const resultNodeIdsByMode: Record<RetrievalMode, string[]> = {
      bm25: results.bm25.hits.map((h) => h.nodeId),
      vector: results.vector.hits.map((h) => h.nodeId),
      hybrid: results.hybrid.hits.map((h) => h.nodeId),
      'graph-augmented': results['graph-augmented'].hits.map((h) => h.nodeId),
    };

    const pairwiseOverlap: Record<string, number> = {};
    for (let i = 0; i < ALL_MODES.length; i++) {
      for (let j = i + 1; j < ALL_MODES.length; j++) {
        const modeA = ALL_MODES[i]!;
        const modeB = ALL_MODES[j]!;
        pairwiseOverlap[`${modeA}_vs_${modeB}`] = computeJaccardOverlap(
          resultNodeIdsByMode[modeA],
          resultNodeIdsByMode[modeB],
        );
      }
    }

    const bm25Ids = new Set(resultNodeIdsByMode.bm25);
    const vectorIds = new Set(resultNodeIdsByMode.vector);
    const graphOnlyDiscoveries = results['graph-augmented'].hits.filter(
      (hit) => !bm25Ids.has(hit.nodeId) && !vectorIds.has(hit.nodeId),
    );

    const latencySum = requestedModes.reduce(
      (acc, mode) => acc + results[mode].latencyMs,
      0,
    );
    const avgLatencyMs =
      requestedModes.length > 0 ? roundMs(latencySum / requestedModes.length) : 0;

    const overlap: AblationOverlapSummary = {
      pairwiseOverlap,
      graphOnlyDiscoveries,
      avgLatencyMs,
    };

    const graphOverlay: RetrievalGraphOverlay = {
      seedNodeIds: overlaySeeds,
      expandedNodeIds: overlayExpanded,
      resultNodeIdsByMode,
      connectingEdgeIds: overlayEdges,
    };

    return {
      repoId: this.indexMeta.repoId,
      query: request.query,
      indexMeta: this.indexMeta,
      results,
      overlap,
      graphOverlay,
      totalLatencyMs: roundMs(performance.now() - totalStart),
    };
  }

  private runBm25Mode(
    queryText: string,
    topK: number,
    tokenBudget?: number,
  ): RetrievalModeResult {
    const start = performance.now();
    const fetchK = tokenBudget !== undefined ? Math.max(topK * 4, 50) : topK;
    const rawHits = this.bm25Index.search(queryText, fetchK);

    const candidates = rawHits.map((hit, idx) => ({
      nodeId: hit.nodeId,
      score: hit.score,
      scoreBreakdown: {
        bm25Score: hit.score,
        bm25Rank: idx + 1,
        finalScore: hit.score,
      } satisfies RetrievalScoreBreakdown,
      matchedTerms: hit.matchedTerms,
    }));

    return this.packCandidateHits(
      'bm25',
      candidates,
      topK,
      tokenBudget,
      performance.now() - start,
    );
  }

  private runVectorMode(
    queryVector: Float32Array,
    topK: number,
    efSearch?: number,
    tokenBudget?: number,
  ): RetrievalModeResult {
    const start = performance.now();
    const fetchK = tokenBudget !== undefined ? Math.max(topK * 4, 50) : topK;
    const rawHits = this.hnswIndex.search(queryVector, fetchK, efSearch);

    const candidates = rawHits.map((hit, idx) => ({
      nodeId: hit.id,
      score: hit.score,
      scoreBreakdown: {
        vectorScore: hit.score,
        vectorRank: idx + 1,
        finalScore: hit.score,
      } satisfies RetrievalScoreBreakdown,
      matchedTerms: [],
    }));

    return this.packCandidateHits(
      'vector',
      candidates,
      topK,
      tokenBudget,
      performance.now() - start,
    );
  }

  private packCandidateHits(
    mode: RetrievalMode,
    candidates: Array<{
      nodeId: string;
      score: number;
      scoreBreakdown: RetrievalScoreBreakdown;
      matchedTerms: string[];
    }>,
    topK: number,
    tokenBudget: number | undefined,
    elapsedMs: number,
  ): RetrievalModeResult {
    const hits: RetrievalHit[] = [];
    let totalTokensEstimate = 0;
    const coveredFiles = new Set<string>();

    for (const candidate of candidates) {
      if (hits.length >= topK) {
        break;
      }
      const chunk = this.chunksById.get(candidate.nodeId);
      if (!chunk) {
        continue;
      }
      if (tokenBudget !== undefined && totalTokensEstimate + chunk.tokenCount > tokenBudget) {
        continue;
      }

      hits.push({
        nodeId: chunk.nodeId,
        name: chunk.name,
        qualifiedName: chunk.qualifiedName,
        kind: chunk.kind,
        filePath: chunk.filePath,
        language: chunk.language,
        ...(chunk.range !== undefined ? { range: chunk.range } : {}),
        rank: hits.length + 1,
        score: candidate.score,
        scoreBreakdown: candidate.scoreBreakdown,
        matchedTerms: [...candidate.matchedTerms],
        snippet: chunk.body,
        tokenCount: chunk.tokenCount,
      });

      totalTokensEstimate += chunk.tokenCount;
      coveredFiles.add(chunk.filePath);
    }

    return {
      mode,
      latencyMs: roundMs(elapsedMs),
      hits,
      totalTokensEstimate,
      uniqueFilesCovered: coveredFiles.size,
    };
  }
}
