import type { PageRankOptions, PageRankResult } from '../types/analysis.js';
import type { CodeGraph } from './CodeGraph.js';
import { compareLex, toEdgeKindSet } from './utils.js';

const DEFAULT_DAMPING_FACTOR = 0.85;
const DEFAULT_MAX_ITERATIONS = 100;
const DEFAULT_TOLERANCE = 1e-6;
const DEFAULT_REVERSE_EDGE_WEIGHT_FACTOR = 0.6;

/**
 * Thuật toán Weighted PageRank tự cài đặt bằng phương pháp lặp lũy thừa (Power Iteration),
 * hỗ trợ đầy đủ **Personalized PageRank (PPR)** và **Bidirectional Diffusion** cho GraphRAG.
 *
 * Công thức Personalized PageRank:
 *   r_{t+1} = (1 - d + d * M_dangle) * p + d * T^T * r_t
 * trong đó:
 * - `p` là phân bố teleport chuẩn hóa (`sum(p) = 1.0`): mặc định phân bố đều `1/N` (Global PageRank),
 *   hoặc tập trung vào các đỉnh hạt giống hợp lệ từ `options.personalization` (PPR).
 * - `M_dangle` là tổng xác suất bị kẹt tại các dangling node (tổng trọng số ra = 0). Khi phân phối
 *   ngược `d * M_dangle * p[i]` về vector `p`, khối lượng xác suất luôn bảo toàn đúng bằng `1.0`,
 *   đồng thời giữ luồng ngẫu nhiên bám sát vùng lân cận quanh các hạt giống thay vì rò rỉ ra toàn đồ thị.
 * - Khi `bidirectional = true`: mỗi cạnh `u -> v` trọng số `w` sinh thêm cạnh ngược `v -> u` với trọng số
 *   `w * reverseEdgeWeightFactor` (mặc định `0.6`). Điều này đặc biệt quan trọng trong đồ thị phụ thuộc mã nguồn
 *   vì nếu chỉ đi xuôi `caller -> callee`, một hàm hạt giống ít gọi ra ngoài sẽ không lan truyền được tới các *caller*
 *   đang phụ thuộc vào nó; đi hai chiều giúp GraphRAG bắt trọn cả caller lẫn callee quanh seed.
 *
 * Độ phức tạp:
 * - Thời gian: O(K * (|V| + |E|)) với K <= maxIterations.
 * - Không gian: O(|V| + |E|) sử dụng `Float64Array` để tránh cấp phát lặp trong vòng lặp hội tụ.
 */
export function computePageRank(
  graph: CodeGraph,
  options?: PageRankOptions,
): PageRankResult {
  const nodes = graph.getAllNodes().sort((a, b) => compareLex(a.id, b.id));
  const n = nodes.length;

  if (n === 0) {
    return {
      scores: {},
      iterations: 0,
      converged: true,
      delta: 0,
    };
  }

  const rawDamping = options?.dampingFactor ?? DEFAULT_DAMPING_FACTOR;
  const dampingFactor =
    Number.isFinite(rawDamping) && rawDamping >= 0 && rawDamping <= 1
      ? rawDamping
      : DEFAULT_DAMPING_FACTOR;

  const rawMaxIter = options?.maxIterations ?? DEFAULT_MAX_ITERATIONS;
  const maxIterations =
    Number.isFinite(rawMaxIter) && rawMaxIter >= 0
      ? Math.floor(rawMaxIter)
      : DEFAULT_MAX_ITERATIONS;

  const rawTolerance = options?.tolerance ?? DEFAULT_TOLERANCE;
  const tolerance =
    Number.isFinite(rawTolerance) && rawTolerance > 0
      ? rawTolerance
      : DEFAULT_TOLERANCE;

  const weighted = options?.weighted ?? true;
  const bidirectional = options?.bidirectional ?? false;
  const rawReverseFactor =
    options?.reverseEdgeWeightFactor ?? DEFAULT_REVERSE_EDGE_WEIGHT_FACTOR;
  const reverseFactor =
    Number.isFinite(rawReverseFactor) && rawReverseFactor >= 0
      ? rawReverseFactor
      : DEFAULT_REVERSE_EDGE_WEIGHT_FACTOR;

  const kindSet = toEdgeKindSet(options?.edgeKinds);

  const indexByNodeId = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    indexByNodeId.set(nodes[i]!.id, i);
  }

  // Xây dựng vector phân bố personalization chuẩn hóa (tổng = 1.0); fallback đều 1/N nếu không có seed hợp lệ.
  const personalization = new Float64Array(n);
  let personalizationSum = 0;
  if (options?.personalization !== undefined) {
    for (let i = 0; i < n; i++) {
      const rawWeight = options.personalization[nodes[i]!.id];
      if (
        typeof rawWeight === 'number' &&
        Number.isFinite(rawWeight) &&
        rawWeight > 0
      ) {
        personalization[i] = rawWeight;
        personalizationSum += rawWeight;
      }
    }
  }

  if (personalizationSum > 0) {
    for (let i = 0; i < n; i++) {
      personalization[i] = personalization[i]! / personalizationSum;
    }
  } else {
    personalization.fill(1 / n);
  }

  // Xây dựng danh sách chuyển trạng thái có trọng số dương cho từng đỉnh (xuôi, và ngược nếu bidirectional=true).
  const outTargets: number[][] = Array.from({ length: n }, () => []);
  const outWeights: number[][] = Array.from({ length: n }, () => []);
  const outWeightSum = new Float64Array(n);

  for (let u = 0; u < n; u++) {
    const edges = graph.getOutEdges(nodes[u]!.id);
    for (const edge of edges) {
      if (kindSet !== null && !kindSet.has(edge.kind)) continue;
      const v = indexByNodeId.get(edge.target);
      if (v === undefined) continue;

      const effectiveWeight = weighted ? edge.weight : 1.0;
      if (!Number.isFinite(effectiveWeight) || effectiveWeight <= 0) continue;

      outTargets[u]!.push(v);
      outWeights[u]!.push(effectiveWeight);
      outWeightSum[u] = outWeightSum[u]! + effectiveWeight;

      if (bidirectional) {
        const reverseWeight = effectiveWeight * reverseFactor;
        if (reverseWeight > 0) {
          outTargets[v]!.push(u);
          outWeights[v]!.push(reverseWeight);
          outWeightSum[v] = outWeightSum[v]! + reverseWeight;
        }
      }
    }
  }

  const danglingNodes: number[] = [];
  const activeSources: number[] = [];
  for (let i = 0; i < n; i++) {
    if (outWeightSum[i]! === 0) {
      danglingNodes.push(i);
    } else {
      activeSources.push(i);
    }
  }

  let rank = new Float64Array(personalization);
  let nextRank = new Float64Array(n);

  if (maxIterations === 0) {
    const scores: Record<string, number> = {};
    for (let i = 0; i < n; i++) {
      scores[nodes[i]!.id] = rank[i]!;
    }
    return {
      scores,
      iterations: 0,
      converged: false,
      delta: 0,
    };
  }

  let iterations = 0;
  let converged = false;
  let delta = 0;

  for (let iter = 1; iter <= maxIterations; iter++) {
    // Gom xác suất tại dangling node và tái phân phối tỷ lệ thuận theo vector personalization `p` để bảo toàn tổng = 1.0.
    let danglingMass = 0;
    for (let i = 0; i < danglingNodes.length; i++) {
      danglingMass += rank[danglingNodes[i]!]!;
    }

    const teleportScale = 1 - dampingFactor + dampingFactor * danglingMass;
    for (let i = 0; i < n; i++) {
      nextRank[i] = teleportScale * personalization[i]!;
    }

    for (let i = 0; i < activeSources.length; i++) {
      const u = activeSources[i]!;
      const factor = dampingFactor * (rank[u]! / outWeightSum[u]!);
      const targets = outTargets[u]!;
      const weights = outWeights[u]!;
      for (let j = 0; j < targets.length; j++) {
        const v = targets[j]!;
        nextRank[v] = nextRank[v]! + factor * weights[j]!;
      }
    }

    // Dùng chuẩn L1 (tổng sai khác tuyệt đối) làm điều kiện dừng để bảo đảm hội tụ toàn cục.
    let diff = 0;
    for (let i = 0; i < n; i++) {
      diff += Math.abs(nextRank[i]! - rank[i]!);
    }

    const swap = rank;
    rank = nextRank;
    nextRank = swap;

    iterations = iter;
    delta = diff;

    if (diff < tolerance) {
      converged = true;
      break;
    }
  }

  // Chuẩn hóa nhẹ một lần cuối nhằm triệt tiêu sai số làm tròn dấu phẩy động sau nhiều vòng lặp.
  let totalSum = 0;
  for (let i = 0; i < n; i++) {
    totalSum += rank[i]!;
  }
  const scale = totalSum > 0 ? 1 / totalSum : 1;

  const scores: Record<string, number> = {};
  for (let i = 0; i < n; i++) {
    scores[nodes[i]!.id] = rank[i]! * scale;
  }

  return {
    scores,
    iterations,
    converged,
    delta,
  };
}
