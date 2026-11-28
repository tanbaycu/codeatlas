import {
  DEFAULT_EDGE_WEIGHTS,
  type EdgeKind,
  type GraphEdge,
  type GraphNode,
  type NodeKind,
  type SerializedGraph,
  type SupportedLanguage,
} from '../types/graph.js';
import { compareLex, normalizePosixPath, toEdgeKindSet } from './utils.js';

/**
 * Mức trích xuất lớp đồ thị (file-level, symbol-level hoặc đa tầng).
 */
export type GraphLevel = 'file' | 'symbol' | 'all';

/**
 * Bộ lọc đỉnh khi truy vấn danh sách node từ `CodeGraph`.
 */
export interface NodeFilter {
  kind?: NodeKind;
  language?: SupportedLanguage;
  filePath?: string;
}

/**
 * Bộ lọc cạnh khi truy vấn danh sách edge từ `CodeGraph`.
 */
export interface EdgeFilter {
  kind?: EdgeKind;
  kinds?: EdgeKind[];
}

/**
 * Tùy chọn trích xuất đồ thị con (subgraph) theo tầng, ngôn ngữ, loại cạnh hoặc lân cận BFS.
 */
export interface SubgraphOptions {
  level?: GraphLevel;
  language?: SupportedLanguage;
  edgeKinds?: EdgeKind[];
  focusNodeId?: string;
  depth?: number;
}

/**
 * Cấu trúc đồ thị có hướng có trọng số tự cài đặt từ đầu cho CodeAtlas Core Engine.
 *
 * Duy trì song song:
 * - Bảng băm đỉnh (`nodes`) và cạnh (`edges`) để truy xuất O(1) theo ID.
 * - Danh sách kề hai chiều (`outEdges`, `inEdges`) để duyệt thuận/nghịch O(deg(v)) trong Tarjan, PageRank và Impact BFS.
 * - Chỉ mục `fileSymbols` (`filePath -> GraphNode[]`) để lấy nhanh toàn bộ symbol thuộc một tệp mà không cần quét O(|V|).
 */
export class CodeGraph {
  private readonly nodes = new Map<string, GraphNode>();
  private readonly edges = new Map<string, GraphEdge>();
  private readonly outEdges = new Map<string, GraphEdge[]>();
  private readonly inEdges = new Map<string, GraphEdge[]>();
  private readonly fileSymbols = new Map<string, GraphNode[]>();

  /** Số lượng đỉnh hiện có trong đồ thị. */
  get nodeCount(): number {
    return this.nodes.size;
  }

  /** Số lượng cạnh hiện có trong đồ thị. */
  get edgeCount(): number {
    return this.edges.size;
  }

  /**
   * Thêm mới hoặc cập nhật (upsert) một đỉnh vào đồ thị.
   * Chuẩn hóa `filePath` sang POSIX `/` và bảo toàn các danh sách kề hiện có nếu đỉnh đã tồn tại.
   * Độ phức tạp: O(1) trung bình (O(k) nếu cập nhật symbol trong tệp có k symbol).
   */
  addNode(node: GraphNode): this {
    const normalizedNode: GraphNode = {
      ...node,
      filePath: normalizePosixPath(node.filePath),
    };

    const existing = this.nodes.get(normalizedNode.id);
    if (existing !== undefined) {
      // Nếu là symbol cũ, gỡ bản ghi cũ khỏi chỉ mục fileSymbols trước khi ghi lại để tránh trùng lặp.
      if (existing.kind !== 'file') {
        this.removeSymbolFromFileIndex(existing.filePath, existing.id);
      }
    } else {
      this.outEdges.set(normalizedNode.id, []);
      this.inEdges.set(normalizedNode.id, []);
    }

    this.nodes.set(normalizedNode.id, normalizedNode);
    if (normalizedNode.kind !== 'file') {
      this.addSymbolToFileIndex(normalizedNode);
    }

    return this;
  }

  /**
   * Thêm mới hoặc cập nhật (upsert) một cạnh có hướng vào đồ thị.
   * Bỏ qua an toàn (trả về `false`) nếu đỉnh nguồn hoặc đỉnh đích chưa tồn tại để tránh treo/crash đồ thị khi dữ liệu phân tích bị khuyết.
   * Độ phức tạp: O(1) khi thêm mới; O(deg(source) + deg(target)) khi ghi đè cạnh trùng ID.
   */
  addEdge(edge: GraphEdge): boolean {
    if (!this.nodes.has(edge.source) || !this.nodes.has(edge.target)) {
      return false;
    }

    const weight =
      Number.isFinite(edge.weight) && edge.weight >= 0
        ? edge.weight
        : DEFAULT_EDGE_WEIGHTS[edge.kind];

    const storedEdge: GraphEdge = {
      ...edge,
      weight,
      ...(edge.metadata !== undefined ? { metadata: { ...edge.metadata } } : {}),
    };

    const existing = this.edges.get(storedEdge.id);
    if (existing !== undefined) {
      this.removeEdgeFromAdjacency(existing);
    }

    this.edges.set(storedEdge.id, storedEdge);
    this.outEdges.get(storedEdge.source)!.push(storedEdge);
    this.inEdges.get(storedEdge.target)!.push(storedEdge);
    return true;
  }

  hasNode(id: string): boolean {
    return this.nodes.has(id);
  }

  hasEdge(id: string): boolean {
    return this.edges.has(id);
  }

  getNode(id: string): GraphNode | undefined {
    return this.nodes.get(id);
  }

  getEdge(id: string): GraphEdge | undefined {
    return this.edges.get(id);
  }

  getAllNodes(): GraphNode[] {
    return Array.from(this.nodes.values());
  }

  getAllEdges(): GraphEdge[] {
    return Array.from(this.edges.values());
  }

  /**
   * Lọc đỉnh theo loại, ngôn ngữ hoặc đường dẫn tệp (chuẩn hóa POSIX `/`).
   * Độ phức tạp: O(|V|).
   */
  getNodes(filter?: NodeFilter): GraphNode[] {
    if (filter === undefined) {
      return this.getAllNodes();
    }

    const targetFile =
      filter.filePath !== undefined ? normalizePosixPath(filter.filePath) : undefined;
    const result: GraphNode[] = [];

    for (const node of this.nodes.values()) {
      if (filter.kind !== undefined && node.kind !== filter.kind) continue;
      if (filter.language !== undefined && node.language !== filter.language) continue;
      if (targetFile !== undefined && node.filePath !== targetFile) continue;
      result.push(node);
    }

    return result;
  }

  /**
   * Lọc cạnh theo `kind` đơn lẻ hoặc tập `kinds`.
   * Độ phức tạp: O(|E|).
   */
  getEdges(filter?: EdgeFilter): GraphEdge[] {
    if (filter === undefined) {
      return this.getAllEdges();
    }

    let kindSet: Set<EdgeKind> | null = null;
    if (filter.kinds !== undefined) {
      kindSet = new Set(filter.kinds);
      if (filter.kind !== undefined) {
        kindSet.add(filter.kind);
      }
    } else if (filter.kind !== undefined) {
      kindSet = new Set([filter.kind]);
    }

    if (kindSet === null) {
      return this.getAllEdges();
    }

    const result: GraphEdge[] = [];
    for (const edge of this.edges.values()) {
      if (kindSet.has(edge.kind)) {
        result.push(edge);
      }
    }
    return result;
  }

  /**
   * Trả về bản sao danh sách cạnh đi ra từ `nodeId`, tùy chọn lọc theo `EdgeKind[]`.
   * Trả về mảng mới để caller không thể vô tình làm hỏng danh sách kề nội bộ.
   */
  getOutEdges(nodeId: string, kinds?: EdgeKind[]): GraphEdge[] {
    const edges = this.outEdges.get(nodeId);
    if (edges === undefined) return [];
    const kindSet = toEdgeKindSet(kinds);
    if (kindSet === null) return [...edges];
    return edges.filter((edge) => kindSet.has(edge.kind));
  }

  /**
   * Trả về bản sao danh sách cạnh đi vào `nodeId`, tùy chọn lọc theo `EdgeKind[]`.
   */
  getInEdges(nodeId: string, kinds?: EdgeKind[]): GraphEdge[] {
    const edges = this.inEdges.get(nodeId);
    if (edges === undefined) return [];
    const kindSet = toEdgeKindSet(kinds);
    if (kindSet === null) return [...edges];
    return edges.filter((edge) => kindSet.has(edge.kind));
  }

  getFileNodes(): GraphNode[] {
    const files: GraphNode[] = [];
    for (const node of this.nodes.values()) {
      if (node.kind === 'file') {
        files.push(node);
      }
    }
    return files;
  }

  getSymbolNodes(): GraphNode[] {
    const symbols: GraphNode[] = [];
    for (const node of this.nodes.values()) {
      if (node.kind !== 'file') {
        symbols.push(node);
      }
    }
    return symbols;
  }

  /**
   * Truy xuất danh sách các symbol thuộc `filePath` trong O(1) tra cứu bảng băm.
   */
  getSymbolsInFile(filePath: string): GraphNode[] {
    const list = this.fileSymbols.get(normalizePosixPath(filePath));
    return list === undefined ? [] : [...list];
  }

  /**
   * Trích xuất đồ thị con theo tầng (`file` / `symbol` / `all`), ngôn ngữ, tập cạnh
   * và tùy chọn vùng lân cận BFS vô hướng quanh `focusNodeId` trong bán kính `depth`.
   *
   * - Khi `level === 'file'`: chỉ giữ đỉnh `file` và các cạnh có cả hai đầu nằm trong tầng file (như `IMPORTS`).
   * - Khi `level === 'symbol'`: chỉ giữ đỉnh symbol và các cạnh symbol-to-symbol (`CALLS`, `EXTENDS`, `IMPLEMENTS`, `DEFINES` nội bộ lớp).
   * - Khi có `focusNodeId`: thực hiện BFS hai chiều (dùng con trỏ chỉ mục O(1) thay vì `Array.shift()` O(n)) chỉ đi qua các cạnh thỏa `edgeKinds`.
   * Độ phức tạp: O(|V| + |E|).
   */
  subgraph(options?: SubgraphOptions): CodeGraph {
    const level: GraphLevel = options?.level ?? 'all';
    const language = options?.language;
    const kindSet = toEdgeKindSet(options?.edgeKinds);

    const candidateNodeIds = new Set<string>();
    for (const node of this.nodes.values()) {
      if (level === 'file' && node.kind !== 'file') continue;
      if (level === 'symbol' && node.kind === 'file') continue;
      if (language !== undefined && node.language !== language) continue;
      candidateNodeIds.add(node.id);
    }

    let keptNodeIds = candidateNodeIds;
    if (options?.focusNodeId !== undefined) {
      if (!candidateNodeIds.has(options.focusNodeId)) {
        return new CodeGraph();
      }

      const maxDepth = Math.max(0, Math.floor(options.depth ?? 2));
      const visited = new Set<string>([options.focusNodeId]);
      const queue: Array<{ id: string; depth: number }> = [
        { id: options.focusNodeId, depth: 0 },
      ];
      let head = 0;

      while (head < queue.length) {
        const current = queue[head++]!;
        if (current.depth >= maxDepth) continue;

        const outs = this.outEdges.get(current.id) ?? [];
        for (const edge of outs) {
          if (kindSet !== null && !kindSet.has(edge.kind)) continue;
          if (!candidateNodeIds.has(edge.target)) continue;
          if (!visited.has(edge.target)) {
            visited.add(edge.target);
            queue.push({ id: edge.target, depth: current.depth + 1 });
          }
        }

        const ins = this.inEdges.get(current.id) ?? [];
        for (const edge of ins) {
          if (kindSet !== null && !kindSet.has(edge.kind)) continue;
          if (!candidateNodeIds.has(edge.source)) continue;
          if (!visited.has(edge.source)) {
            visited.add(edge.source);
            queue.push({ id: edge.source, depth: current.depth + 1 });
          }
        }
      }

      keptNodeIds = visited;
    }

    const sub = new CodeGraph();
    for (const nodeId of keptNodeIds) {
      const node = this.nodes.get(nodeId);
      if (node !== undefined) {
        sub.addNode(node);
      }
    }

    for (const edge of this.edges.values()) {
      if (kindSet !== null && !kindSet.has(edge.kind)) continue;
      if (keptNodeIds.has(edge.source) && keptNodeIds.has(edge.target)) {
        sub.addEdge(edge);
      }
    }

    return sub;
  }

  /**
   * Tuần tự hóa đồ thị thành cấu trúc JSON bất biến theo thứ tự ID tất định.
   */
  toSerialized(repoId?: string): SerializedGraph {
    const nodes = this.getAllNodes()
      .sort((a, b) => compareLex(a.id, b.id))
      .map((node) => ({ ...node }));
    const edges = this.getAllEdges()
      .sort((a, b) => compareLex(a.id, b.id))
      .map((edge) => ({
        ...edge,
        ...(edge.metadata !== undefined ? { metadata: { ...edge.metadata } } : {}),
      }));

    return {
      ...(repoId !== undefined ? { repoId } : {}),
      nodes,
      edges,
      generatedAt: new Date().toISOString(),
    };
  }

  /**
   * Khôi phục `CodeGraph` từ dữ liệu JSON `SerializedGraph`.
   */
  static fromSerialized(data: SerializedGraph): CodeGraph {
    const graph = new CodeGraph();
    for (const node of data.nodes) {
      graph.addNode(node);
    }
    for (const edge of data.edges) {
      graph.addEdge(edge);
    }
    return graph;
  }

  private addSymbolToFileIndex(node: GraphNode): void {
    const existing = this.fileSymbols.get(node.filePath);
    if (existing !== undefined) {
      existing.push(node);
    } else {
      this.fileSymbols.set(node.filePath, [node]);
    }
  }

  private removeSymbolFromFileIndex(filePath: string, nodeId: string): void {
    const existing = this.fileSymbols.get(filePath);
    if (existing === undefined) return;
    const filtered = existing.filter((item) => item.id !== nodeId);
    if (filtered.length === 0) {
      this.fileSymbols.delete(filePath);
    } else {
      this.fileSymbols.set(filePath, filtered);
    }
  }

  private removeEdgeFromAdjacency(edge: GraphEdge): void {
    const outs = this.outEdges.get(edge.source);
    if (outs !== undefined) {
      const idx = outs.findIndex((item) => item.id === edge.id);
      if (idx !== -1) outs.splice(idx, 1);
    }

    const ins = this.inEdges.get(edge.target);
    if (ins !== undefined) {
      const idx = ins.findIndex((item) => item.id === edge.id);
      if (idx !== -1) ins.splice(idx, 1);
    }
  }
}
