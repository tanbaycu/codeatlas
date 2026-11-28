import type { SccCluster } from '../types/analysis.js';
import type { EdgeKind } from '../types/graph.js';
import type { CodeGraph, GraphLevel } from './CodeGraph.js';
import { compareLex, toEdgeKindSet } from './utils.js';

/**
 * Tùy chọn chạy thuật toán Tarjan tìm thành phần liên thông mạnh (SCC).
 */
export interface TarjanOptions {
  level?: GraphLevel;
  edgeKinds?: EdgeKind[];
  /** Có coi self-loop (u -> u) ở cụm 1 đỉnh là chu trình phụ thuộc vòng hay không (mặc định `true`). */
  includeSelfLoops?: boolean;
}

interface RawCluster {
  nodeIds: string[];
  size: number;
  isCycle: boolean;
  filePaths: string[];
  internalEdgeCount: number;
}

/**
 * Thuật toán Tarjan tìm toàn bộ Thành phần Liên thông Mạnh (Strongly Connected Components)
 * theo phiên bản **khử đệ quy (iterative)** dùng ngăn xếp tường minh bằng `Int32Array`.
 *
 * Lý do bắt buộc khử đệ quy:
 * Stack mặc định của V8/Node.js chỉ chịu được khoảng ~10.000 frame đệ quy. Với chuỗi phụ thuộc
 * tuyến tính >10.000 đỉnh, cài đặt đệ quy sẽ gây `RangeError: Maximum call stack size exceeded`.
 *
 * Độ phức tạp:
 * - Thời gian: O(|V| + |E|) (mỗi đỉnh vào/ra stack đúng 1 lần, mỗi cạnh duyệt đúng 1 lần) + O(|V| log |V|) sắp xếp kết quả tất định.
 * - Không gian: O(|V| + |E|) cho danh sách kề đánh chỉ mục số nguyên và các mảng trạng thái kích thước cố định.
 */
export function findStronglyConnectedComponents(
  graph: CodeGraph,
  options?: TarjanOptions,
): SccCluster[] {
  const level: GraphLevel = options?.level ?? 'all';
  const includeSelfLoops = options?.includeSelfLoops ?? true;
  const kindSet = toEdgeKindSet(options?.edgeKinds);

  // Lọc và sắp xếp danh sách đỉnh theo ID để thứ tự gán chỉ mục và kết quả luôn tất định 100%.
  const activeNodes = graph
    .getNodes()
    .filter((node) => {
      if (level === 'file') return node.kind === 'file';
      if (level === 'symbol') return node.kind !== 'file';
      return true;
    })
    .sort((a, b) => compareLex(a.id, b.id));

  const n = activeNodes.length;
  if (n === 0) {
    return [];
  }

  const nodeIdByIndex: string[] = new Array<string>(n);
  const filePathByIndex: string[] = new Array<string>(n);
  const indexByNodeId = new Map<string, number>();

  for (let i = 0; i < n; i++) {
    const node = activeNodes[i]!;
    nodeIdByIndex[i] = node.id;
    filePathByIndex[i] = node.filePath;
    indexByNodeId.set(node.id, i);
  }

  // Xây dựng danh sách kề số nguyên (loại trùng đích khi duyệt DFS nhưng vẫn lưu danh sách cạnh thô để đếm internalEdgeCount chính xác).
  const adj: number[][] = Array.from({ length: n }, () => []);
  const seenNeighborSets: Array<Set<number>> = Array.from({ length: n }, () => new Set<number>());
  const filteredEdgeSources: number[] = [];
  const filteredEdgeTargets: number[] = [];

  for (const edge of graph.getAllEdges()) {
    if (kindSet !== null && !kindSet.has(edge.kind)) continue;
    const u = indexByNodeId.get(edge.source);
    const v = indexByNodeId.get(edge.target);
    if (u === undefined || v === undefined) continue;

    filteredEdgeSources.push(u);
    filteredEdgeTargets.push(v);

    if (!seenNeighborSets[u]!.has(v)) {
      seenNeighborSets[u]!.add(v);
      adj[u]!.push(v);
    }
  }

  // Sắp xếp láng giềng tăng dần để thứ tự duyệt DFS hoàn toàn tất định.
  for (let i = 0; i < n; i++) {
    adj[i]!.sort((a, b) => a - b);
  }

  // Các mảng trạng thái Tarjan trên bộ nhớ phẳng giúp tránh cấp phát object frame khi đồ thị lớn.
  const disc = new Int32Array(n).fill(-1);
  const low = new Int32Array(n).fill(-1);
  const onStack = new Uint8Array(n);
  const sccStack = new Int32Array(n);
  let sccTop = 0;

  const callNode = new Int32Array(n);
  const callEdgeIdx = new Int32Array(n);
  let callTop = 0;

  let timer = 0;
  const compIndexByNode = new Int32Array(n).fill(-1);
  const rawComponents: number[][] = [];

  for (let start = 0; start < n; start++) {
    if (disc[start] !== -1) continue;

    disc[start] = timer;
    low[start] = timer;
    timer++;
    sccStack[sccTop++] = start;
    onStack[start] = 1;

    callNode[callTop] = start;
    callEdgeIdx[callTop] = 0;
    callTop++;

    while (callTop > 0) {
      const frame = callTop - 1;
      const v = callNode[frame]!;
      const ei = callEdgeIdx[frame]!;
      const neighbors = adj[v]!;

      if (ei < neighbors.length) {
        const w = neighbors[ei]!;
        callEdgeIdx[frame] = ei + 1;

        if (disc[w] === -1) {
          disc[w] = timer;
          low[w] = timer;
          timer++;
          sccStack[sccTop++] = w;
          onStack[w] = 1;

          callNode[callTop] = w;
          callEdgeIdx[callTop] = 0;
          callTop++;
        } else if (onStack[w] === 1) {
          if (disc[w]! < low[v]!) {
            low[v] = disc[w]!;
          }
        }
      } else {
        callTop--;
        // Lan truyền giá trị lowlink từ đỉnh con vừa thoát lên đỉnh cha trên ngăn xếp DFS.
        if (callTop > 0) {
          const parent = callNode[callTop - 1]!;
          if (low[v]! < low[parent]!) {
            low[parent] = low[v]!;
          }
        }

        if (low[v] === disc[v]) {
          const compId = rawComponents.length;
          const members: number[] = [];
          while (sccTop > 0) {
            const member = sccStack[--sccTop]!;
            onStack[member] = 0;
            compIndexByNode[member] = compId;
            members.push(member);
            if (member === v) break;
          }
          rawComponents.push(members);
        }
      }
    }
  }

  const numComps = rawComponents.length;
  const internalEdgeCounts = new Int32Array(numComps);
  const hasSelfLoopFlags = new Uint8Array(numComps);

  for (let i = 0; i < filteredEdgeSources.length; i++) {
    const u = filteredEdgeSources[i]!;
    const v = filteredEdgeTargets[i]!;
    const cu = compIndexByNode[u]!;
    if (cu === compIndexByNode[v]) {
      internalEdgeCounts[cu] = internalEdgeCounts[cu]! + 1;
      if (u === v) {
        hasSelfLoopFlags[cu] = 1;
      }
    }
  }

  const clusters: RawCluster[] = rawComponents.map((members, compId) => {
    const nodeIds = members.map((idx) => nodeIdByIndex[idx]!).sort(compareLex);
    const filePathSet = new Set<string>();
    for (const idx of members) {
      filePathSet.add(filePathByIndex[idx]!);
    }
    const filePaths = Array.from(filePathSet).sort(compareLex);
    const size = nodeIds.length;
    const hasSelfLoop = hasSelfLoopFlags[compId] === 1;
    const isCycle = size > 1 || (includeSelfLoops && hasSelfLoop);

    return {
      nodeIds,
      size,
      isCycle,
      filePaths,
      internalEdgeCount: internalEdgeCounts[compId]!,
    };
  });

  // Sắp xếp cụm theo kích thước giảm dần, ưu tiên cụm có chu trình (self-loop) trước cụm cô lập, rồi theo nodeIds[0].
  clusters.sort((a, b) => {
    if (b.size !== a.size) return b.size - a.size;
    if (a.isCycle !== b.isCycle) return a.isCycle ? -1 : 1;
    return compareLex(a.nodeIds[0]!, b.nodeIds[0]!);
  });

  return clusters.map((cluster, idx) => ({
    id: `scc-${idx + 1}`,
    ...cluster,
  }));
}

/**
 * Trợ giúp trích xuất riêng các cụm phụ thuộc vòng (`isCycle === true`) từ thuật toán Tarjan SCC.
 * Hỗ trợ lọc theo tầng (`file` cho vòng `IMPORTS`, `symbol` cho vòng `CALLS`/`EXTENDS`, hoặc `all`).
 */
export function findCircularDependencies(
  graph: CodeGraph,
  options?: TarjanOptions,
): SccCluster[] {
  return findStronglyConnectedComponents(graph, options).filter(
    (cluster) => cluster.isCycle,
  );
}
