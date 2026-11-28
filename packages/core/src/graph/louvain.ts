import type {
  LouvainCommunity,
  LouvainResult,
} from '../types/abstraction.js';
import type { EdgeKind } from '../types/graph.js';
import type { CodeGraph } from './CodeGraph.js';
import { compareLex, normalizePosixPath, toEdgeKindSet } from './utils.js';

const DEFAULT_RESOLUTION = 1.0;
const DEFAULT_MAX_PASSES = 20;
const MODULARITY_EPSILON = 1e-7;
const TIE_EPSILON = 1e-12;
const MAX_PHASE1_SWEEPS = 100;

/**
 * Tùy chọn chạy giải thuật phân cụm cộng đồng Louvain theo Newman-Girvan Modularity Q.
 */
export interface LouvainOptions {
  /** Tham số phân giải γ (mặc định 1.0; >1 tách cụm nhỏ hơn, <1 gộp cụm lớn hơn). */
  resolution?: number;
  /** Số pha lặp gộp cấp (coarsening passes) tối đa (mặc định 20). */
  maxPasses?: number;
  /** Lọc theo tập loại cạnh tham gia tính tương tác cộng đồng. */
  edgeKinds?: EdgeKind[];
  /**
   * Khi bật (mặc định `true`), chiếu toàn bộ đỉnh và cạnh về đơn vị tệp (`filePath`)
   * để mỗi tệp cùng toàn bộ symbol bên trong thuộc cùng một mô-đun cộng đồng nhất quán.
   */
  fileLevelOnly?: boolean;
}

interface ProjectedGraph {
  /** Số lượng đơn vị cơ sở sau bước chiếu (tệp hoặc đỉnh gốc). */
  unitCount: number;
  /** Danh sách member `GraphNode.id` thuộc từng đơn vị cơ sở, đã sắp xếp tất định. */
  unitMemberNodeIds: string[][];
  /** Ánh xạ `GraphNode.id -> unitIndex`. */
  unitIndexByNodeId: Map<string, number>;
  /** Khóa chuỗi tất định của từng đơn vị (dùng cho tie-break và fallback phân hoạch). */
  unitKeys: string[];
  /** Đồ thị vô hướng đối xứng ở mức đơn vị: `neighbors[u]` và `weights[u]` (không chứa self-loop ở mức đầu). */
  neighbors: number[][];
  weights: number[][];
  /** Tổng trọng số bậc k_u của từng đơn vị. */
  degreeWeight: Float64Array;
  /** Tổng trọng số 2m = Σ k_u trên toàn đồ thị chiếu. */
  twoM: number;
}

/**
 * Chiếu `CodeGraph` thành đồ thị vô hướng có trọng số phục vụ tối ưu hóa Modularity Q.
 *
 * Lý do loại bỏ self-loop nội bộ ở bước chiếu:
 * Khi `fileLevelOnly = true`, các cạnh `DEFINES` (`file -> symbol`) và lời gọi nội tệp đều
 * rơi vào cùng một `filePath`. Nếu cộng các cạnh nội tệp đó thành self-loop lớn ở mức ban đầu,
 * mẫu số `2m` và tử số tự vòng sẽ bị thổi phồng, làm sai lệch Modularity Q dù phân hoạch ngẫu nhiên.
 * Ngược lại, trong Pha 2 (coarsening) của Louvain, cạnh giữa các nút cùng cộng đồng được gộp
 * chuẩn xác vào tự vòng siêu đỉnh để giữ bất biến `2m` qua mọi tầng lặp.
 */
function buildProjectedGraph(
  graph: CodeGraph,
  options?: LouvainOptions,
): ProjectedGraph {
  const fileLevelOnly = options?.fileLevelOnly ?? true;
  const kindSet = toEdgeKindSet(options?.edgeKinds);
  const allNodes = graph.getAllNodes().sort((a, b) => compareLex(a.id, b.id));

  if (allNodes.length === 0) {
    return {
      unitCount: 0,
      unitMemberNodeIds: [],
      unitIndexByNodeId: new Map(),
      unitKeys: [],
      neighbors: [],
      weights: [],
      degreeWeight: new Float64Array(0),
      twoM: 0,
    };
  }

  const unitMap = new Map<string, string[]>();
  for (const node of allNodes) {
    const unitKey = fileLevelOnly
      ? `file-unit:${normalizePosixPath(node.filePath)}`
      : node.id;
    const list = unitMap.get(unitKey);
    if (list !== undefined) {
      list.push(node.id);
    } else {
      unitMap.set(unitKey, [node.id]);
    }
  }

  const unitKeys = Array.from(unitMap.keys()).sort(compareLex);
  const unitCount = unitKeys.length;
  const unitMemberNodeIds: string[][] = new Array(unitCount);
  const unitIndexByNodeId = new Map<string, number>();

  for (let i = 0; i < unitCount; i++) {
    const key = unitKeys[i]!;
    const members = unitMap.get(key)!.sort(compareLex);
    unitMemberNodeIds[i] = members;
    for (const nodeId of members) {
      unitIndexByNodeId.set(nodeId, i);
    }
  }

  // Cộng dồn trọng số cặp vô hướng (u, v) theo chuẩn đối xứng A_{uv} = A_{vu}.
  const adjMaps: Array<Map<number, number>> = Array.from(
    { length: unitCount },
    () => new Map<number, number>(),
  );
  const degreeWeight = new Float64Array(unitCount);
  let twoM = 0;

  const sortedEdges = graph.getAllEdges().sort((a, b) => compareLex(a.id, b.id));
  for (const edge of sortedEdges) {
    if (kindSet !== null && !kindSet.has(edge.kind)) continue;
    const u = unitIndexByNodeId.get(edge.source);
    const v = unitIndexByNodeId.get(edge.target);
    if (u === undefined || v === undefined || u === v) continue;

    const w = edge.weight;
    if (!Number.isFinite(w) || w <= 0) continue;

    adjMaps[u]!.set(v, (adjMaps[u]!.get(v) ?? 0) + w);
    adjMaps[v]!.set(u, (adjMaps[v]!.get(u) ?? 0) + w);
    degreeWeight[u] = degreeWeight[u]! + w;
    degreeWeight[v] = degreeWeight[v]! + w;
    twoM += 2 * w;
  }

  const neighbors: number[][] = new Array(unitCount);
  const weights: number[][] = new Array(unitCount);

  for (let i = 0; i < unitCount; i++) {
    const entries = Array.from(adjMaps[i]!.entries()).sort((a, b) => a[0] - b[0]);
    const nbrList: number[] = new Array(entries.length);
    const wList: number[] = new Array(entries.length);
    for (let j = 0; j < entries.length; j++) {
      nbrList[j] = entries[j]![0];
      wList[j] = entries[j]![1];
    }
    neighbors[i] = nbrList;
    weights[i] = wList;
  }

  return {
    unitCount,
    unitMemberNodeIds,
    unitIndexByNodeId,
    unitKeys,
    neighbors,
    weights,
    degreeWeight,
    twoM,
  };
}

/**
 * Tính chính xác Newman-Girvan Modularity Q trên đồ thị vô hướng có trọng số:
 *   Q = (1 / 2m) * Σ_c [ Σ_in(c) - γ * (Σ_tot(c))^2 / 2m ]
 * trong đó Σ_in(c) là tổng trọng số hai chiều bên trong cộng đồng c (đã tính 2 * w cho mỗi cạnh nội bộ
 * và tự vòng cộng một lần), còn Σ_tot(c) = Σ_{i ∈ c} k_i.
 *
 * Độ phức tạp: O(|V| + |E|).
 */
function evaluateModularityOnGraph(
  n: number,
  neighbors: number[][],
  weights: number[][],
  selfLoop: Float64Array,
  degreeWeight: Float64Array,
  comm: Int32Array,
  twoM: number,
  resolution: number,
): number {
  if (n === 0 || twoM <= 0) {
    return 0;
  }

  const commIn = new Float64Array(n);
  const commTot = new Float64Array(n);

  for (let u = 0; u < n; u++) {
    const cu = comm[u]!;
    commTot[cu] = commTot[cu]! + degreeWeight[u]!;
    commIn[cu] = commIn[cu]! + selfLoop[u]!;

    const nbrs = neighbors[u]!;
    const ws = weights[u]!;
    for (let idx = 0; idx < nbrs.length; idx++) {
      const v = nbrs[idx]!;
      if (comm[v] === cu) {
        commIn[cu] = commIn[cu]! + ws[idx]!;
      }
    }
  }

  let q = 0;
  for (let c = 0; c < n; c++) {
    if (commTot[c]! === 0 && commIn[c]! === 0) continue;
    q +=
      commIn[c]! / twoM -
      resolution * Math.pow(commTot[c]! / twoM, 2);
  }

  return Number.isFinite(q) ? q : 0;
}

/**
 * Tính chỉ số Modularity Q của một phân hoạch tùy ý (`partitionByNodeId`) trên `CodeGraph`.
 * Hữu ích khi so sánh chất lượng mô-đun hóa theo cây thư mục (`directory`) với cộng đồng Louvain (`community`).
 *
 * Độ phức tạp: O(|V| + |E|).
 */
export function computePartitionModularity(
  graph: CodeGraph,
  partitionByNodeId: Record<string, string>,
  options?: LouvainOptions,
): number {
  const rawRes = options?.resolution ?? DEFAULT_RESOLUTION;
  const resolution =
    Number.isFinite(rawRes) && rawRes > 0 ? rawRes : DEFAULT_RESOLUTION;

  const projected = buildProjectedGraph(graph, options);
  if (projected.unitCount === 0 || projected.twoM <= 0) {
    return 0;
  }

  const labelToIndex = new Map<string, number>();
  const comm = new Int32Array(projected.unitCount);
  let nextLabelIdx = 0;

  for (let u = 0; u < projected.unitCount; u++) {
    let label: string | undefined;
    for (const nodeId of projected.unitMemberNodeIds[u]!) {
      const candidate = partitionByNodeId[nodeId];
      if (candidate !== undefined) {
        label = candidate;
        break;
      }
    }
    const resolvedLabel = label ?? `__isolated__:${projected.unitKeys[u]!}`;
    let idx = labelToIndex.get(resolvedLabel);
    if (idx === undefined) {
      idx = nextLabelIdx++;
      labelToIndex.set(resolvedLabel, idx);
    }
    comm[u] = idx;
  }

  // Mỗi đơn vị có thể có nhiều label nhỏ hơn unitCount nên cấp phát đủ size max(unitCount, nextLabelIdx).
  const n = projected.unitCount;
  const commIn = new Float64Array(nextLabelIdx);
  const commTot = new Float64Array(nextLabelIdx);

  for (let u = 0; u < n; u++) {
    const cu = comm[u]!;
    commTot[cu] = commTot[cu]! + projected.degreeWeight[u]!;
    const nbrs = projected.neighbors[u]!;
    const ws = projected.weights[u]!;
    for (let idx = 0; idx < nbrs.length; idx++) {
      const v = nbrs[idx]!;
      if (comm[v] === cu) {
        commIn[cu] = commIn[cu]! + ws[idx]!;
      }
    }
  }

  let q = 0;
  for (let c = 0; c < nextLabelIdx; c++) {
    if (commTot[c]! === 0 && commIn[c]! === 0) continue;
    q +=
      commIn[c]! / projected.twoM -
      resolution * Math.pow(commTot[c]! / projected.twoM, 2);
  }

  return Number.isFinite(q) ? q : 0;
}

/**
 * Giải thuật phát hiện cộng đồng cấu trúc Louvain (Blondel et al., 2008) 100% tự cài đặt:
 * - Pha 1 (Local Node Moves): Duyệt tuần tự từng đỉnh theo thứ tự tất định, di chuyển đỉnh sang cộng đồng
 *   láng giềng làm tăng Modularity Q nhiều nhất:
 *     ΔQ(i -> c) ∝ k_{i,in}(c) - γ * (k_i * Σ_tot(c)) / (2m)
 *   so sánh công bằng với việc giữ nguyên cộng đồng cũ.
 * - Pha 2 (Graph Coarsening): Co mỗi cộng đồng thành một siêu đỉnh mới, bảo toàn trọng số tự vòng nội bộ
 *   và trọng số liên kết liên cụm sao cho tổng 2m không đổi.
 * - Dừng khi hội tụ (ΔQ < 10^-7 hoặc không có sự gộp cụm mới) hoặc chạm `maxPasses`.
 *
 * Độ phức tạp: O(passes * (|V| + |E|)) trong thực tế trên đồ thị mã nguồn thưa.
 */
export function detectLouvainCommunities(
  graph: CodeGraph,
  options?: LouvainOptions,
): LouvainResult {
  const rawRes = options?.resolution ?? DEFAULT_RESOLUTION;
  const resolution =
    Number.isFinite(rawRes) && rawRes > 0 ? rawRes : DEFAULT_RESOLUTION;

  const rawMaxPasses = options?.maxPasses ?? DEFAULT_MAX_PASSES;
  const maxPasses =
    Number.isFinite(rawMaxPasses) && rawMaxPasses >= 1
      ? Math.floor(rawMaxPasses)
      : DEFAULT_MAX_PASSES;

  const projected = buildProjectedGraph(graph, options);
  const unitCount = projected.unitCount;

  if (unitCount === 0) {
    return {
      communityByNodeId: {},
      communities: [],
      modularity: 0,
      passes: 0,
      resolution,
    };
  }

  // Ánh xạ mỗi đơn vị cơ sở tới cộng đồng hiện tại trong quá trình co cụm đa tầng.
  const unitToComm = new Int32Array(unitCount);
  for (let i = 0; i < unitCount; i++) {
    unitToComm[i] = i;
  }

  let passes = 0;

  if (projected.twoM > 0) {
    let n = unitCount;
    let neighbors = projected.neighbors;
    let weights = projected.weights;
    let selfLoop = new Float64Array(n);
    let degreeWeight = new Float64Array(projected.degreeWeight);
    const twoM = projected.twoM;

    const initialComm = new Int32Array(n);
    for (let i = 0; i < n; i++) initialComm[i] = i;
    let currentQ = evaluateModularityOnGraph(
      n,
      neighbors,
      weights,
      selfLoop,
      degreeWeight,
      initialComm,
      twoM,
      resolution,
    );

    for (let pass = 1; pass <= maxPasses; pass++) {
      const comm = new Int32Array(n);
      const totWeight = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        comm[i] = i;
        totWeight[i] = degreeWeight[i]!;
      }

      // Pha 1: Tối ưu cục bộ bằng cách di chuyển từng đỉnh sang cộng đồng có ΔQ dương lớn nhất.
      let anyMovedInPass = false;
      for (let sweep = 0; sweep < MAX_PHASE1_SWEEPS; sweep++) {
        let movedInSweep = false;

        for (let i = 0; i < n; i++) {
          const oldComm = comm[i]!;
          const ki = degreeWeight[i]!;
          if (ki === 0) continue;

          // Tạm rút đỉnh i khỏi cộng đồng cũ để tính ΔQ chính xác khi đưa vào từng cộng đồng ứng viên.
          totWeight[oldComm] = totWeight[oldComm]! - ki;

          const weightToComm = new Map<number, number>();
          const nbrs = neighbors[i]!;
          const ws = weights[i]!;
          for (let j = 0; j < nbrs.length; j++) {
            const targetComm = comm[nbrs[j]!]!;
            weightToComm.set(
              targetComm,
              (weightToComm.get(targetComm) ?? 0) + ws[j]!,
            );
          }

          // Luôn xét thêm cộng đồng gốc `oldComm` để so sánh công bằng với trạng thái giữ nguyên.
          if (!weightToComm.has(oldComm)) {
            weightToComm.set(oldComm, 0);
          }

          let bestComm = oldComm;
          let bestGain =
            (weightToComm.get(oldComm) ?? 0) -
            (resolution * ki * totWeight[oldComm]!) / twoM;

          const candidateComms = Array.from(weightToComm.keys()).sort((a, b) => a - b);
          for (const candidate of candidateComms) {
            const kIn = weightToComm.get(candidate) ?? 0;
            const gain = kIn - (resolution * ki * totWeight[candidate]!) / twoM;
            if (gain > bestGain + TIE_EPSILON) {
              bestGain = gain;
              bestComm = candidate;
            } else if (
              Math.abs(gain - bestGain) <= TIE_EPSILON &&
              candidate !== oldComm &&
              bestComm !== oldComm &&
              candidate < bestComm
            ) {
              bestComm = candidate;
            }
          }

          comm[i] = bestComm;
          totWeight[bestComm] = totWeight[bestComm]! + ki;

          if (bestComm !== oldComm) {
            movedInSweep = true;
            anyMovedInPass = true;
          }
        }

        if (!movedInSweep) break;
      }

      const nextQ = evaluateModularityOnGraph(
        n,
        neighbors,
        weights,
        selfLoop,
        degreeWeight,
        comm,
        twoM,
        resolution,
      );

      // Nếu không cải thiện vượt ngưỡng ε hoặc không còn bước di chuyển mới, giữ nguyên phân hoạch tốt nhất.
      if (!anyMovedInPass || nextQ - currentQ < MODULARITY_EPSILON) {
        if (pass === 1 && anyMovedInPass && nextQ >= currentQ) {
          // Ghi nhận thay đổi nếu vòng đầu tiên có ích nhưng cải thiện nhỏ.
          passes = pass;
        } else {
          break;
        }
      }

      passes = pass;
      currentQ = nextQ;

      // Đánh số lại các cộng đồng khác rỗng theo thứ tự tất định để chuẩn bị Pha 2 (Coarsening).
      const remap = new Int32Array(n).fill(-1);
      let nextSuperCount = 0;
      for (let i = 0; i < n; i++) {
        const c = comm[i]!;
        if (remap[c] === -1) {
          remap[c] = nextSuperCount++;
        }
      }

      for (let u = 0; u < unitCount; u++) {
        unitToComm[u] = remap[comm[unitToComm[u]!]!]!;
      }

      if (nextSuperCount === n || nextSuperCount <= 1) {
        break;
      }

      // Pha 2: Co đồ thị thành `nextSuperCount` siêu đỉnh với cạnh gộp và tự vòng bảo toàn `2m`.
      const newSelfLoop = new Float64Array(nextSuperCount);
      const newDegree = new Float64Array(nextSuperCount);
      const newAdjMaps: Array<Map<number, number>> = Array.from(
        { length: nextSuperCount },
        () => new Map<number, number>(),
      );

      for (let u = 0; u < n; u++) {
        const cu = remap[comm[u]!]!;
        newSelfLoop[cu] = newSelfLoop[cu]! + selfLoop[u]!;
        newDegree[cu] = newDegree[cu]! + degreeWeight[u]!;

        const nbrs = neighbors[u]!;
        const ws = weights[u]!;
        for (let j = 0; j < nbrs.length; j++) {
          const v = nbrs[j]!;
          const cv = remap[comm[v]!]!;
          const w = ws[j]!;
          if (cu === cv) {
            newSelfLoop[cu] = newSelfLoop[cu]! + w;
          } else {
            newAdjMaps[cu]!.set(cv, (newAdjMaps[cu]!.get(cv) ?? 0) + w);
          }
        }
      }

      const newNeighbors: number[][] = new Array(nextSuperCount);
      const newWeights: number[][] = new Array(nextSuperCount);
      for (let c = 0; c < nextSuperCount; c++) {
        const entries = Array.from(newAdjMaps[c]!.entries()).sort(
          (a, b) => a[0] - b[0],
        );
        const nbrs: number[] = new Array(entries.length);
        const ws: number[] = new Array(entries.length);
        for (let j = 0; j < entries.length; j++) {
          nbrs[j] = entries[j]![0];
          ws[j] = entries[j]![1];
        }
        newNeighbors[c] = nbrs;
        newWeights[c] = ws;
      }

      n = nextSuperCount;
      neighbors = newNeighbors;
      weights = newWeights;
      selfLoop = newSelfLoop;
      degreeWeight = newDegree;
    }
  }

  // Gom toàn bộ nodeIds (file + symbol) theo cộng đồng cuối cùng và tính thống kê từng cụm.
  const unitsByComm = new Map<number, number[]>();
  for (let u = 0; u < unitCount; u++) {
    const c = unitToComm[u]!;
    const list = unitsByComm.get(c);
    if (list !== undefined) {
      list.push(u);
    } else {
      unitsByComm.set(c, [u]);
    }
  }

  interface RawCommunity {
    nodeIds: string[];
    size: number;
    internalWeight: number;
    totalDegreeWeight: number;
  }

  const rawCommunities: RawCommunity[] = [];
  for (const unitIndices of unitsByComm.values()) {
    const unitSet = new Set(unitIndices);
    const nodeIds: string[] = [];
    let doubleInternalWeight = 0;
    let totalDegreeWeight = 0;

    for (const u of unitIndices) {
      nodeIds.push(...projected.unitMemberNodeIds[u]!);
      totalDegreeWeight += projected.degreeWeight[u]!;
      const nbrs = projected.neighbors[u]!;
      const ws = projected.weights[u]!;
      for (let j = 0; j < nbrs.length; j++) {
        if (unitSet.has(nbrs[j]!)) {
          doubleInternalWeight += ws[j]!;
        }
      }
    }

    nodeIds.sort(compareLex);
    rawCommunities.push({
      nodeIds,
      size: nodeIds.length,
      internalWeight: doubleInternalWeight / 2,
      totalDegreeWeight,
    });
  }

  // Sắp xếp các cộng đồng theo kích thước giảm dần rồi nodeIds[0] để gán ID `comm-1`, `comm-2` tất định.
  rawCommunities.sort((a, b) => {
    if (b.size !== a.size) return b.size - a.size;
    return compareLex(a.nodeIds[0]!, b.nodeIds[0]!);
  });

  const communityByNodeId: Record<string, string> = {};
  const communities: LouvainCommunity[] = rawCommunities.map((raw, idx) => {
    const id = `comm-${idx + 1}`;
    for (const nodeId of raw.nodeIds) {
      communityByNodeId[nodeId] = id;
    }
    return {
      id,
      index: idx,
      nodeIds: raw.nodeIds,
      size: raw.size,
      internalWeight: raw.internalWeight,
      totalDegreeWeight: raw.totalDegreeWeight,
    };
  });

  const modularity = computePartitionModularity(graph, communityByNodeId, {
    ...options,
    resolution,
  });

  return {
    communityByNodeId,
    communities,
    modularity,
    passes,
    resolution,
  };
}
