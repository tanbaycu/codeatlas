/**
 * Các ngôn ngữ nguồn được CodeAtlas Core Engine hỗ trợ phân tích AST.
 */
export type SupportedLanguage = 'typescript' | 'javascript' | 'python';

/**
 * Phân loại đỉnh trong đồ thị tri thức mã nguồn:
 * - file: V_file (mô-đun / tệp mã nguồn)
 * - các loại còn lại: V_sym (ký hiệu cấp hàm, lớp, phương thức, kiểu...)
 */
export type NodeKind =
  | 'file'
  | 'function'
  | 'class'
  | 'method'
  | 'interface'
  | 'type'
  | 'variable';

/**
 * Phân loại cạnh có hướng trong đồ thị G = (V_file ∪ V_sym, E_imp ∪ E_def ∪ E_call ∪ E_inh).
 */
export type EdgeKind = 'IMPORTS' | 'DEFINES' | 'CALLS' | 'EXTENDS' | 'IMPLEMENTS';

/**
 * Vị trí tọa độ trong tệp mã nguồn (line bắt đầu từ 1, column bắt đầu từ 0).
 */
export interface SourcePosition {
  line: number;
  column: number;
}

/**
 * Khoảng vị trí từ đầu đến cuối của một symbol hoặc biểu thức trong mã nguồn.
 */
export interface SourceRange {
  start: SourcePosition;
  end: SourcePosition;
}

/**
 * Đỉnh chuẩn hóa trong đồ thị phụ thuộc đa ngôn ngữ CodeAtlas.
 * Mọi `filePath` phải được chuẩn hóa theo định dạng POSIX dùng dấu `/`.
 */
export interface GraphNode {
  id: string;
  kind: NodeKind;
  name: string;
  qualifiedName: string;
  /** Đường dẫn tương đối tính từ repo root, luôn chuẩn hóa POSIX `/`. */
  filePath: string;
  language: SupportedLanguage;
  range?: SourceRange;
  exported?: boolean;
  signature?: string;
  docComment?: string;
  complexity?: number;
  loc?: number;
  contentHash?: string;
}

/**
 * Siêu dữ liệu tùy chọn gắn trên mỗi cạnh phụ thuộc.
 */
export interface GraphEdgeMetadata {
  line?: number;
  specifier?: string;
  resolved?: boolean;
}

/**
 * Cạnh có hướng kèm trọng số ngữ nghĩa giữa hai đỉnh trong đồ thị CodeAtlas.
 */
export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  kind: EdgeKind;
  weight: number;
  metadata?: GraphEdgeMetadata;
}

/**
 * Bảng trọng số mặc định cho các loại cạnh nhằm phục vụ Weighted PageRank
 * và thuật toán lan truyền tác động (Impact Propagation).
 */
export const DEFAULT_EDGE_WEIGHTS: Readonly<Record<EdgeKind, number>> = {
  CALLS: 1.0,
  EXTENDS: 0.95,
  IMPLEMENTS: 0.9,
  IMPORTS: 0.75,
  DEFINES: 0.5,
};

/**
 * Biểu diễn tuần tự hóa (JSON-serializable) của toàn bộ đồ thị một repository.
 */
export interface SerializedGraph {
  repoId?: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  generatedAt?: string;
}
