import { performance } from 'node:perf_hooks';
import type { CodeGraph } from '../graph/CodeGraph.js';
import { computePageRank } from '../graph/pagerank.js';
import { compareLex } from '../graph/utils.js';
import type {
  CodeChunk,
  EdgeKind,
  GraphEdge,
  GraphExpansionInfo,
  PageRankResult,
  RetrievalHit,
  RetrievalModeResult,
  RetrievalScoreBreakdown,
} from '../types/index.js';
import type { BM25SearchHit } from './bm25.js';
import type { HnswSearchHit } from './hnsw.js';
import type { FusedHit } from './rrf.js';

const DEFAULT_TOP_K = 10;
const DEFAULT_SEED_COUNT = 8;
const DEFAULT_MAX_HOPS = 2;
const DEFAULT_GRAPH_ALPHA = 0.35;
const DEFAULT_GRAPH_BETA = 0.05;
const DEFAULT_REVERSE_EDGE_FACTOR = 0.6;
const DEFAULT_DAMPING_FACTOR = 0.85;

const STRUCTURAL_EDGE_KINDS: EdgeKind[] = [
  'CALLS',
  'EXTENDS',
  'IMPLEMENTS',
  'IMPORTS',
  'DEFINES',
];

export interface GraphAugmentedOptions {
  topK?: number;
  seedCount?: number;
  maxHops?: number;
  graphAlpha?: number;
  graphBeta?: number;
  tokenBudget?: number;
}

export interface RunGraphAugmentedParams {
  graph: CodeGraph;
  chunksById: Map<string, CodeChunk>;
  hybridHits: FusedHit[];
  bm25Hits: BM25SearchHit[];
  vectorHits: HnswSearchHit[];
  globalPageRank?: PageRankResult;
  queryTerms: string[];
  options?: GraphAugmentedOptions;
}

export interface GraphAugmentedResult {
  result: RetrievalModeResult;
  graphOverlay: {
    seedNodeIds: string[];
    expandedNodeIds: string[];
    connectingEdgeIds: string[];
  };
}

function roundMs(value: number): number {
  return Math.round(value * 100) / 100;
}

function clampUnit(value: number, fallback: number): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(0, Math.min(1, value));
}

function collectOrderedNeighborEdges(
  graph: CodeGraph,
  nodeId: string,
): Array<{ neighborId: string; edge: GraphEdge }> {
  const steps: Array<{ neighborId: string; edge: GraphEdge }> = [];

  for (const edge of graph.getOutEdges(nodeId, STRUCTURAL_EDGE_KINDS)) {
    steps.push({ neighborId: edge.target, edge });
  }
  for (const edge of graph.getInEdges(nodeId, STRUCTURAL_EDGE_KINDS)) {
    steps.push({ neighborId: edge.source, edge });
  }

  // Ưu tiên cạnh ngữ nghĩa có trọng số cao (CALLS 1.0, EXTENDS 0.95, IMPLEMENTS 0.9) trước IMPORTS/DEFINES khi đồng độ sâu.
  steps.sort((a, b) => {
    if (b.edge.weight !== a.edge.weight) {
      return b.edge.weight - a.edge.weight;
    }
    const cmpNeighbor = compareLex(a.neighborId, b.neighborId);
    if (cmpNeighbor !== 0) {
      return cmpNeighbor;
    }
    return compareLex(a.edge.id, b.edge.id);
  });

  return steps;
}

/**
 * Truy hồi tăng cường đồ thị (Graph-Augmented Retrieval) kết hợp:
 * 1. **Seed Selection**: Chọn top `seedCount` (mặc định 8) đỉnh điểm cao nhất từ Hybrid RRF có mặt trong `CodeGraph`.
 * 2. **Bidirectional Personalized PageRank (PPR)**: Phân bố `personalization` chuẩn hóa từ RRF,
 *    chạy `computePageRank(graph, { personalization, bidirectional: true, reverseEdgeWeightFactor: 0.6, dampingFactor: 0.85 })`
 *    để lan truyền điểm liên quan tới cả caller lẫn callee / lớp cha-con quanh tập hạt giống.
 * 3. **Bounded K-Hop Structural Expansion**: Duyệt BFS hai chiều tối đa `maxHops` (mặc định 2) qua các cạnh
 *    `CALLS`, `EXTENDS`, `IMPLEMENTS`, `IMPORTS`, `DEFINES` để ghi vết đường đi `GraphExpansionInfo`
 *    và thu thập `connectingEdgeIds` phục vụ hiển thị trực quan.
 * 4. **Score Fusion & Token Budget Packing**:
 *      score(v) = (1 - alpha) * normRrf(v) + alpha * normPpr(v) + beta * normGlobalPr(v)
 *    với mặc định `alpha = 0.35`, `beta = 0.05`, đóng gói tối đa `topK` kết quả trong ngưỡng `tokenBudget`.
 *
 * Độ phức tạp: O(K_ppr * (|V| + |E|) + |V_bfs| + |C| log |C|).
 */
export function runGraphAugmentedRetrieval(
  params: RunGraphAugmentedParams,
): GraphAugmentedResult {
  const startTime = performance.now();

  const topK = Math.max(1, Math.floor(params.options?.topK ?? DEFAULT_TOP_K));
  const seedCount = Math.max(1, Math.floor(params.options?.seedCount ?? DEFAULT_SEED_COUNT));
  const maxHops = Math.max(0, Math.floor(params.options?.maxHops ?? DEFAULT_MAX_HOPS));
  const alpha = clampUnit(params.options?.graphAlpha ?? DEFAULT_GRAPH_ALPHA, DEFAULT_GRAPH_ALPHA);
  const beta = clampUnit(params.options?.graphBeta ?? DEFAULT_GRAPH_BETA, DEFAULT_GRAPH_BETA);
  const rawBudget = params.options?.tokenBudget;
  const tokenBudget =
    rawBudget !== undefined && Number.isFinite(rawBudget) && rawBudget >= 0
      ? Math.floor(rawBudget)
      : undefined;

  const { graph, chunksById } = params;

  const bm25ById = new Map<string, { score: number; rank: number; matchedTerms: string[] }>();
  for (let i = 0; i < params.bm25Hits.length; i++) {
    const hit = params.bm25Hits[i]!;
    if (!bm25ById.has(hit.nodeId)) {
      bm25ById.set(hit.nodeId, {
        score: hit.score,
        rank: i + 1,
        matchedTerms: hit.matchedTerms,
      });
    }
  }

  const vectorById = new Map<string, { score: number; rank: number }>();
  for (let i = 0; i < params.vectorHits.length; i++) {
    const hit = params.vectorHits[i]!;
    if (!vectorById.has(hit.id)) {
      vectorById.set(hit.id, {
        score: hit.score,
        rank: i + 1,
      });
    }
  }

  const hybridById = new Map<string, FusedHit>();
  for (const hit of params.hybridHits) {
    hybridById.set(hit.nodeId, hit);
  }

  const seedHits = params.hybridHits
    .filter((hit) => graph.hasNode(hit.nodeId))
    .slice(0, seedCount);

  if (seedHits.length === 0) {
    return {
      result: {
        mode: 'graph-augmented',
        latencyMs: roundMs(performance.now() - startTime),
        hits: [],
        totalTokensEstimate: 0,
        uniqueFilesCovered: 0,
      },
      graphOverlay: {
        seedNodeIds: [],
        expandedNodeIds: [],
        connectingEdgeIds: [],
      },
    };
  }

  const seedNodeIds = seedHits.map((hit) => hit.nodeId);
  const seedSet = new Set<string>(seedNodeIds);

  // Chuẩn hóa phân bố hạt giống personalization từ điểm Hybrid RRF (fallback đều nếu tổng = 0).
  const personalization: Record<string, number> = {};
  let seedWeightSum = 0;
  for (const seed of seedHits) {
    const w = seed.score > 0 ? seed.score : 1;
    personalization[seed.nodeId] = w;
    seedWeightSum += w;
  }
  if (seedWeightSum > 0) {
    for (const id of seedNodeIds) {
      personalization[id] = personalization[id]! / seedWeightSum;
    }
  }

  const pprResult = computePageRank(graph, {
    personalization,
    bidirectional: true,
    reverseEdgeWeightFactor: DEFAULT_REVERSE_EDGE_FACTOR,
    dampingFactor: DEFAULT_DAMPING_FACTOR,
  });

  // Duyệt BFS hai chiều giới hạn `maxHops` bước từ tập hạt giống để dựng vết mở rộng cấu trúc.
  const expansionById = new Map<string, GraphExpansionInfo>();
  const bfsQueue: Array<{ nodeId: string; hop: number }> = [];

  for (const seedId of seedNodeIds) {
    expansionById.set(seedId, {
      isExpanded: false,
      hop: 0,
      path: [seedId],
    });
    bfsQueue.push({ nodeId: seedId, hop: 0 });
  }

  let head = 0;
  while (head < bfsQueue.length) {
    const current = bfsQueue[head++]!;
    if (current.hop >= maxHops) {
      continue;
    }

    const neighbors = collectOrderedNeighborEdges(graph, current.nodeId);
    const parentInfo = expansionById.get(current.nodeId)!;
    const rootSeedId = parentInfo.isExpanded ? parentInfo.fromSeedId! : current.nodeId;

    for (const { neighborId, edge } of neighbors) {
      if (!expansionById.has(neighborId)) {
        expansionById.set(neighborId, {
          isExpanded: !seedSet.has(neighborId),
          fromSeedId: rootSeedId,
          hop: current.hop + 1,
          path: [...parentInfo.path, neighborId],
          viaEdgeKind: edge.kind,
        });
        bfsQueue.push({ nodeId: neighborId, hop: current.hop + 1 });
      }
    }
  }

  // Tập ứng viên gồm mọi node có thể lập chỉ mục từ Hybrid RRF hoặc vùng lân cận K-hop của seed.
  const candidateIds = new Set<string>();
  for (const hit of params.hybridHits) {
    if (chunksById.has(hit.nodeId)) {
      candidateIds.add(hit.nodeId);
    }
  }
  for (const nodeId of expansionById.keys()) {
    if (chunksById.has(nodeId)) {
      candidateIds.add(nodeId);
    }
  }

  let maxRrf = 0;
  for (const hit of params.hybridHits) {
    if (hit.score > maxRrf) {
      maxRrf = hit.score;
    }
  }

  let maxPpr = 0;
  let maxGlobalPr = 0;
  for (const nodeId of candidateIds) {
    const ppr = pprResult.scores[nodeId] ?? 0;
    if (ppr > maxPpr) {
      maxPpr = ppr;
    }
    const gpr = params.globalPageRank?.scores[nodeId] ?? 0;
    if (gpr > maxGlobalPr) {
      maxGlobalPr = gpr;
    }
  }

  interface ScoredCandidate {
    nodeId: string;
    chunk: CodeChunk;
    finalScore: number;
    scoreBreakdown: RetrievalScoreBreakdown;
    matchedTerms: string[];
    expansion?: GraphExpansionInfo;
  }

  const scoredCandidates: ScoredCandidate[] = [];
  for (const nodeId of candidateIds) {
    const chunk = chunksById.get(nodeId)!;
    const hybrid = hybridById.get(nodeId);
    const bm25 = bm25ById.get(nodeId);
    const vector = vectorById.get(nodeId);

    const rrfScore = hybrid?.scoreBreakdown.rrfScore ?? hybrid?.score ?? 0;
    const pprScore = pprResult.scores[nodeId] ?? 0;
    const globalPr = params.globalPageRank?.scores[nodeId];

    const normRrf = maxRrf > 0 ? rrfScore / maxRrf : 0;
    const normPpr = maxPpr > 0 ? pprScore / maxPpr : 0;
    const normGlobalPr = maxGlobalPr > 0 && globalPr !== undefined ? globalPr / maxGlobalPr : 0;

    const finalScore = (1 - alpha) * normRrf + alpha * normPpr + beta * normGlobalPr;

    const bm25Score = hybrid?.scoreBreakdown.bm25Score ?? bm25?.score;
    const bm25Rank = hybrid?.scoreBreakdown.bm25Rank ?? bm25?.rank;
    const vectorScore = hybrid?.scoreBreakdown.vectorScore ?? vector?.score;
    const vectorRank = hybrid?.scoreBreakdown.vectorRank ?? vector?.rank;

    const breakdown: RetrievalScoreBreakdown = {
      ...(bm25Score !== undefined ? { bm25Score } : {}),
      ...(bm25Rank !== undefined ? { bm25Rank } : {}),
      ...(vectorScore !== undefined ? { vectorScore } : {}),
      ...(vectorRank !== undefined ? { vectorRank } : {}),
      ...(rrfScore > 0 ? { rrfScore } : {}),
      pprScore,
      ...(globalPr !== undefined ? { globalPageRank: globalPr } : {}),
      finalScore,
    };

    const matchedTerms =
      hybrid?.matchedTerms && hybrid.matchedTerms.length > 0
        ? hybrid.matchedTerms
        : bm25?.matchedTerms ?? [];

    const expansion = expansionById.get(nodeId);

    scoredCandidates.push({
      nodeId,
      chunk,
      finalScore,
      scoreBreakdown: breakdown,
      matchedTerms: [...matchedTerms],
      ...(expansion !== undefined ? { expansion } : {}),
    });
  }

  scoredCandidates.sort((a, b) => {
    if (b.finalScore !== a.finalScore) {
      return b.finalScore - a.finalScore;
    }
    return compareLex(a.nodeId, b.nodeId);
  });

  // Đóng gói tối đa `topK` kết quả đồng thời tôn trọng ngưỡng `tokenBudget` (nếu có).
  const hits: RetrievalHit[] = [];
  let totalTokensEstimate = 0;
  const coveredFiles = new Set<string>();

  for (const item of scoredCandidates) {
    if (hits.length >= topK) {
      break;
    }
    if (tokenBudget !== undefined && totalTokensEstimate + item.chunk.tokenCount > tokenBudget) {
      continue;
    }

    hits.push({
      nodeId: item.nodeId,
      name: item.chunk.name,
      qualifiedName: item.chunk.qualifiedName,
      kind: item.chunk.kind,
      filePath: item.chunk.filePath,
      language: item.chunk.language,
      ...(item.chunk.range !== undefined ? { range: item.chunk.range } : {}),
      rank: hits.length + 1,
      score: item.finalScore,
      scoreBreakdown: item.scoreBreakdown,
      matchedTerms: item.matchedTerms,
      snippet: item.chunk.body,
      tokenCount: item.chunk.tokenCount,
      ...(item.expansion !== undefined ? { expansion: item.expansion } : {}),
    });

    totalTokensEstimate += item.chunk.tokenCount;
    coveredFiles.add(item.chunk.filePath);
  }

  const expandedNodeIds = hits
    .filter((hit) => hit.expansion?.isExpanded)
    .map((hit) => hit.nodeId);

  // Thu thập tất cả node trên tập seed, kết quả mở rộng và đường dẫn trung gian để vẽ đầy đủ cạnh nối.
  const overlayNodeSet = new Set<string>(seedNodeIds);
  for (const hit of hits) {
    overlayNodeSet.add(hit.nodeId);
    if (hit.expansion) {
      for (const pathNodeId of hit.expansion.path) {
        overlayNodeSet.add(pathNodeId);
      }
    }
  }

  const connectingEdgeIds: string[] = [];
  for (const edge of graph.getAllEdges()) {
    if (overlayNodeSet.has(edge.source) && overlayNodeSet.has(edge.target)) {
      connectingEdgeIds.push(edge.id);
    }
  }
  connectingEdgeIds.sort(compareLex);

  return {
    result: {
      mode: 'graph-augmented',
      latencyMs: roundMs(performance.now() - startTime),
      hits,
      totalTokensEstimate,
      uniqueFilesCovered: coveredFiles.size,
    },
    graphOverlay: {
      seedNodeIds,
      expandedNodeIds,
      connectingEdgeIds,
    },
  };
}
