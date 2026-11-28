import type {
  ImpactDirection,
  ImpactedNode,
  ImpactOptions,
  ImpactResult,
} from '../types/analysis.js';
import type { EdgeKind, GraphEdge } from '../types/graph.js';
import type { CodeGraph } from './CodeGraph.js';
import { compareLex } from './utils.js';

const DEFAULT_MAX_DEPTH = 3;
const DEFAULT_HOP_DECAY = 0.7;
const DEFAULT_MIN_WEIGHT = 0;
const SCORE_EPSILON = 1e-12;

/**
 * Loại cạnh mặc định phục vụ phân tích ảnh hưởng: loại bỏ `DEFINES` để tránh nhiễu
 * cấu trúc tệp -> symbol khi lan truyền thay đổi, trừ khi caller yêu cầu rõ `edgeKinds`.
 */
const DEFAULT_IMPACT_EDGE_KINDS: readonly EdgeKind[] = [
  'CALLS',
  'EXTENDS',
  'IMPLEMENTS',
  'IMPORTS',
];

/**
 * Tùy chọn mở rộng nội bộ cho phép truyền thêm hệ số suy giảm theo hop khi kiểm thử.
 */
export interface AnalyzeImpactOptions extends ImpactOptions {
  hopDecay?: number;
}

interface FrontierState {
  nodeId: string;
  depth: number;
  score: number;
  path: string[];
  viaEdgeKind: EdgeKind;
}

/**
 * Phân tích lan truyền tác động thay đổi (Change Impact Analysis) bằng thuật toán
 * Bounded Weighted BFS kết hợp chọn đường có trọng số lớn nhất theo từng tầng độ sâu.
 *
 * Quy ước hướng lan truyền:
 * - `upstream` (mặc định): nếu `B -> A` (`B` phụ thuộc `A`), khi `A` thay đổi thì `B` bị ảnh hưởng -> đi ngược theo `inEdges`.
 * - `downstream`: các thành phần mà `targetNodeId` trực tiếp/gián tiếp phụ thuộc vào -> đi xuôi theo `outEdges`.
 * - `both`: hợp cả hai chiều.
 *
 * Giải quyết bài toán đồ thị hình thoi (diamond graph) & chu trình:
 * - Giữ trạng thái tốt nhất trên mỗi cặp `(nodeId, depth)` để vừa tìm được đường đi có `score` cao nhất
 *   (qua nhánh có trọng số lớn hơn), vừa không bỏ sót các đỉnh sâu hơn nếu một đường ngắn hơn cho phép đi tiếp tới `maxDepth`.
 * - Ngăn lặp vô tận trên chu trình bằng kiểm tra `!path.includes(nextId)` và giới hạn `maxDepth`.
 *
 * Độ phức tạp:
 * - Thời gian: O(maxDepth * (|V| + |E|)) — đa thức hoàn toàn, không bùng nổ tổ hợp trên DAG dày.
 * - Không gian: O(maxDepth * |V|).
 */
export function analyzeImpact(
  graph: CodeGraph,
  options: AnalyzeImpactOptions,
): ImpactResult {
  const direction: ImpactDirection = options.direction ?? 'upstream';
  const rawMaxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH;
  const maxDepth = Number.isFinite(rawMaxDepth) ? Math.max(0, Math.floor(rawMaxDepth)) : DEFAULT_MAX_DEPTH;
  const rawMinWeight = options.minWeight ?? DEFAULT_MIN_WEIGHT;
  const minWeight = Number.isFinite(rawMinWeight) ? Math.max(0, rawMinWeight) : DEFAULT_MIN_WEIGHT;
  const rawHopDecay = options.hopDecay ?? DEFAULT_HOP_DECAY;
  const hopDecay = Number.isFinite(rawHopDecay) && rawHopDecay > 0 ? rawHopDecay : DEFAULT_HOP_DECAY;

  const allowedKinds = new Set<EdgeKind>(
    options.edgeKinds !== undefined ? options.edgeKinds : DEFAULT_IMPACT_EDGE_KINDS,
  );

  if (!graph.hasNode(options.targetNodeId) || maxDepth === 0 || allowedKinds.size === 0) {
    return {
      targetNodeId: options.targetNodeId,
      direction,
      maxDepth,
      impacted: [],
      totalAffected: 0,
      affectedFiles: [],
    };
  }

  // Giữ kết quả tốt nhất trên toàn bộ quá trình duyệt cho mỗi node bị ảnh hưởng (ngoài targetNodeId).
  const bestOverall = new Map<string, ImpactedNode>();

  let currentLayer = new Map<string, FrontierState>([
    [
      options.targetNodeId,
      {
        nodeId: options.targetNodeId,
        depth: 0,
        score: 1.0,
        path: [options.targetNodeId],
        // Giá trị khởi tạo tại depth 0 không được xuất ra kết quả cuối.
        viaEdgeKind: 'CALLS',
      },
    ],
  ]);

  for (let depth = 1; depth <= maxDepth; depth++) {
    if (currentLayer.size === 0) break;

    // Duyệt frontier theo thứ tự nodeId tất định để kết quả hòa điểm luôn tái lập được.
    const sortedParents = Array.from(currentLayer.values()).sort((a, b) =>
      compareLex(a.nodeId, b.nodeId),
    );
    const nextLayer = new Map<string, FrontierState>();

    for (const parent of sortedParents) {
      const candidateSteps = collectDirectionalEdges(graph, parent.nodeId, direction);

      for (const { neighborId, edge } of candidateSteps) {
        if (!allowedKinds.has(edge.kind)) continue;
        if (edge.weight < minWeight) continue;
        // Chặn quay về gốc hoặc tự lặp lại đỉnh đã đi qua trên cùng nhánh để đảm bảo dừng trên mọi chu trình.
        if (neighborId === options.targetNodeId || parent.path.includes(neighborId)) {
          continue;
        }

        const nextScore = parent.score * edge.weight * hopDecay;
        const candidateState: FrontierState = {
          nodeId: neighborId,
          depth,
          score: nextScore,
          path: [...parent.path, neighborId],
          viaEdgeKind: edge.kind,
        };

        const existingAtDepth = nextLayer.get(neighborId);
        if (
          existingAtDepth === undefined ||
          isBetterLayerCandidate(candidateState, existingAtDepth)
        ) {
          nextLayer.set(neighborId, candidateState);
        }

        const existingOverall = bestOverall.get(neighborId);
        if (
          existingOverall === undefined ||
          isBetterOverallCandidate(candidateState, existingOverall)
        ) {
          bestOverall.set(neighborId, {
            nodeId: candidateState.nodeId,
            depth: candidateState.depth,
            score: candidateState.score,
            path: candidateState.path,
            viaEdgeKind: candidateState.viaEdgeKind,
          });
        }
      }
    }

    currentLayer = nextLayer;
  }

  const impacted = Array.from(bestOverall.values()).sort((a, b) => {
    if (a.depth !== b.depth) return a.depth - b.depth;
    if (Math.abs(b.score - a.score) > SCORE_EPSILON) return b.score - a.score;
    return compareLex(a.nodeId, b.nodeId);
  });

  const fileSet = new Set<string>();
  for (const item of impacted) {
    const node = graph.getNode(item.nodeId);
    if (node !== undefined) {
      fileSet.add(node.filePath);
    }
  }
  const affectedFiles = Array.from(fileSet).sort(compareLex);

  return {
    targetNodeId: options.targetNodeId,
    direction,
    maxDepth,
    impacted,
    totalAffected: impacted.length,
    affectedFiles,
  };
}

function collectDirectionalEdges(
  graph: CodeGraph,
  nodeId: string,
  direction: ImpactDirection,
): Array<{ neighborId: string; edge: GraphEdge }> {
  const steps: Array<{ neighborId: string; edge: GraphEdge }> = [];

  if (direction === 'upstream' || direction === 'both') {
    for (const edge of graph.getInEdges(nodeId)) {
      steps.push({ neighborId: edge.source, edge });
    }
  }

  if (direction === 'downstream' || direction === 'both') {
    for (const edge of graph.getOutEdges(nodeId)) {
      steps.push({ neighborId: edge.target, edge });
    }
  }

  // Sắp xếp ổn định theo neighborId rồi edge.id để thứ tự duyệt không phụ thuộc thứ tự chèn cạnh.
  steps.sort((a, b) => {
    const cmpNeighbor = compareLex(a.neighborId, b.neighborId);
    if (cmpNeighbor !== 0) return cmpNeighbor;
    return compareLex(a.edge.id, b.edge.id);
  });

  return steps;
}

function isBetterLayerCandidate(candidate: FrontierState, current: FrontierState): boolean {
  if (candidate.score > current.score + SCORE_EPSILON) return true;
  if (current.score > candidate.score + SCORE_EPSILON) return false;
  return compareLex(candidate.viaEdgeKind, current.viaEdgeKind) < 0;
}

function isBetterOverallCandidate(candidate: FrontierState, current: ImpactedNode): boolean {
  if (candidate.score > current.score + SCORE_EPSILON) return true;
  if (current.score > candidate.score + SCORE_EPSILON) return false;
  if (candidate.depth !== current.depth) return candidate.depth < current.depth;
  return compareLex(candidate.viaEdgeKind, current.viaEdgeKind) < 0;
}
