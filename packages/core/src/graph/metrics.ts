import type {
  NodeMetrics,
  PageRankResult,
  RepoMetricsSummary,
  SccCluster,
  StageTimingsMs,
} from '../types/analysis.js';
import type { EdgeKind, NodeKind, SupportedLanguage } from '../types/graph.js';
import type { CodeGraph } from './CodeGraph.js';
import { compareLex } from './utils.js';

const TOP_RANKED_LIMIT = 15;

/**
 * Tham số đầu vào để tổng hợp báo cáo độ đo toàn cục cho một repository.
 */
export interface RepoMetricsSummaryParams {
  repoId: string;
  graph: CodeGraph;
  pageRank: PageRankResult;
  cycles: SccCluster[];
  nodeMetrics: Map<string, NodeMetrics>;
  timingsMs: StageTimingsMs;
  indexedAt?: string;
}

/**
 * Tính tập độ đo cấu trúc cho từng đỉnh trong đồ thị:
 * - Bậc vào/ra (`inDegree`, `outDegree`) và bậc có trọng số (`weightedInDegree`, `weightedOutDegree`).
 * - Điểm PageRank và trạng thái thuộc cụm phụ thuộc vòng (`sccId`, `inCycle`).
 * - Chỉ số bất ổn định Martin Instability: `I = Ce / (Ca + Ce)` (`outDegree / (inDegree + outDegree)`),
 *   quy ước bằng `0` đối với đỉnh cô lập để tránh phép chia cho 0 (`NaN`).
 *
 * Độ phức tạp: O(|V| + |E|).
 */
export function computeNodeMetrics(
  graph: CodeGraph,
  pageRank: PageRankResult,
  cycles: SccCluster[],
): Map<string, NodeMetrics> {
  // Chỉ ánh xạ các cụm thực sự tạo thành chu trình (`isCycle === true`) để tránh gán nhầm SCC đơn lẻ không có vòng.
  const cycleByNodeId = new Map<string, SccCluster>();
  for (const cluster of cycles) {
    if (!cluster.isCycle) continue;
    for (const nodeId of cluster.nodeIds) {
      const existing = cycleByNodeId.get(nodeId);
      if (existing === undefined || cluster.size > existing.size) {
        cycleByNodeId.set(nodeId, cluster);
      }
    }
  }

  const metricsMap = new Map<string, NodeMetrics>();

  for (const node of graph.getAllNodes()) {
    const inEdges = graph.getInEdges(node.id);
    const outEdges = graph.getOutEdges(node.id);

    const inDegree = inEdges.length;
    const outDegree = outEdges.length;

    let weightedInDegree = 0;
    for (const edge of inEdges) {
      weightedInDegree += edge.weight;
    }

    let weightedOutDegree = 0;
    for (const edge of outEdges) {
      weightedOutDegree += edge.weight;
    }

    const totalDegree = inDegree + outDegree;
    const instability = totalDegree === 0 ? 0 : outDegree / totalDegree;

    const cycle = cycleByNodeId.get(node.id);
    const score = pageRank.scores[node.id] ?? 0;

    const metric: NodeMetrics = {
      nodeId: node.id,
      inDegree,
      outDegree,
      weightedInDegree,
      weightedOutDegree,
      pageRank: score,
      inCycle: cycle !== undefined,
      instability,
      ...(cycle !== undefined ? { sccId: cycle.id } : {}),
      ...(node.complexity !== undefined ? { complexity: node.complexity } : {}),
      ...(node.loc !== undefined ? { loc: node.loc } : {}),
    };

    metricsMap.set(node.id, metric);
  }

  return metricsMap;
}

/**
 * Tổng hợp các độ đo kiến trúc cấp repository phục vụ UI dashboard, CLI và xuất báo cáo thực nghiệm.
 *
 * Quy ước tính toán:
 * - `languageBreakdown`: đếm số đỉnh theo `SupportedLanguage` trên toàn tập `V`.
 * - `density`: mật độ đồ thị có hướng `|E| / (|V| * (|V| - 1))` (bằng 0 khi `|V| <= 1`).
 * - `avgDegree`: bậc trung bình `2 * |E| / |V|` (tổng inDegree + outDegree trung bình mỗi đỉnh; bằng 0 khi đồ thị rỗng).
 * - `topRankedNodes`: tối đa 15 đỉnh có `pageRank` cao nhất, sắp xếp tất định.
 *
 * Độ phức tạp: O(|V| log |V| + |E|).
 */
export function computeRepoMetricsSummary(
  params: RepoMetricsSummaryParams,
): RepoMetricsSummary {
  const { repoId, graph, pageRank, cycles, nodeMetrics, timingsMs } = params;
  const nodes = graph.getAllNodes();
  const edges = graph.getAllEdges();

  let totalFiles = 0;
  let totalSymbols = 0;
  const languageBreakdown: Partial<Record<SupportedLanguage, number>> = {};
  const nodeKindBreakdown: Partial<Record<NodeKind, number>> = {};

  for (const node of nodes) {
    if (node.kind === 'file') {
      totalFiles++;
    } else {
      totalSymbols++;
    }

    languageBreakdown[node.language] = (languageBreakdown[node.language] ?? 0) + 1;
    nodeKindBreakdown[node.kind] = (nodeKindBreakdown[node.kind] ?? 0) + 1;
  }

  const edgeKindBreakdown: Partial<Record<EdgeKind, number>> = {};
  for (const edge of edges) {
    edgeKindBreakdown[edge.kind] = (edgeKindBreakdown[edge.kind] ?? 0) + 1;
  }

  const actualCycles = cycles.filter((cluster) => cluster.isCycle);
  const cycleCount = actualCycles.length;
  let largestCycleSize = 0;
  for (const cluster of actualCycles) {
    if (cluster.size > largestCycleSize) {
      largestCycleSize = cluster.size;
    }
  }

  const totalNodes = nodes.length;
  const totalEdges = edges.length;
  const density = totalNodes > 1 ? totalEdges / (totalNodes * (totalNodes - 1)) : 0;
  const avgDegree = totalNodes > 0 ? (2 * totalEdges) / totalNodes : 0;

  const rankedEntries = nodes.map((node) => {
    const metric = nodeMetrics.get(node.id);
    const prScore = metric?.pageRank ?? pageRank.scores[node.id] ?? 0;
    const inDegree = metric?.inDegree ?? graph.getInEdges(node.id).length;
    const outDegree = metric?.outDegree ?? graph.getOutEdges(node.id).length;

    return {
      nodeId: node.id,
      name: node.name,
      kind: node.kind,
      filePath: node.filePath,
      pageRank: prScore,
      inDegree,
      outDegree,
    };
  });

  rankedEntries.sort((a, b) => {
    if (b.pageRank !== a.pageRank) return b.pageRank - a.pageRank;
    const degA = a.inDegree + a.outDegree;
    const degB = b.inDegree + b.outDegree;
    if (degB !== degA) return degB - degA;
    return compareLex(a.nodeId, b.nodeId);
  });

  return {
    repoId,
    totalFiles,
    totalSymbols,
    totalNodes,
    totalEdges,
    languageBreakdown,
    edgeKindBreakdown,
    nodeKindBreakdown,
    cycleCount,
    largestCycleSize,
    density,
    avgDegree,
    topRankedNodes: rankedEntries.slice(0, TOP_RANKED_LIMIT),
    timingsMs: { ...timingsMs },
    indexedAt: params.indexedAt ?? new Date().toISOString(),
  };
}
