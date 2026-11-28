import type { SccCluster } from './analysis.js';
import type { EdgeKind, SupportedLanguage } from './graph.js';

/**
 * Chế độ gom nhóm các tệp/ký hiệu thành các mô-đun kiến trúc bậc cao:
 * - directory: gom theo cây thư mục tại độ sâu `depth`
 * - community: phân cụm tự động theo cấu trúc liên kết bằng giải thuật Louvain Modularity Q
 */
export type AbstractionMode = 'directory' | 'community';

/**
 * Phân vùng trên mặt phẳng Instability–Abstractness (I–A) của Robert C. Martin:
 * - main-sequence: gần đường cân bằng A + I = 1 (D nhỏ)
 * - zone-of-pain: rất cụ thể và bị phụ thuộc nhiều (I thấp, A thấp) -> cứng nhắc, khó đổi
 * - zone-of-uselessness: quá trừu tượng nhưng ít thành phần sử dụng (I cao, A cao)
 */
export type MartinZone =
  | 'main-sequence'
  | 'zone-of-pain'
  | 'zone-of-uselessness';

/**
 * Một cụm cộng đồng cấu trúc được phát hiện bởi giải thuật Louvain.
 */
export interface LouvainCommunity {
  id: string;
  index: number;
  nodeIds: string[];
  size: number;
  /** Tổng trọng số các cạnh nội bộ bên trong cộng đồng (2 * Σ w_in hoặc Σ w_in theo quy ước cài đặt). */
  internalWeight: number;
  /** Tổng trọng số bậc (weighted degree) của mọi đỉnh thuộc cộng đồng. */
  totalDegreeWeight: number;
}

/**
 * Kết quả phân cụm cộng đồng Louvain kèm chỉ số Modularity Q.
 * Q = (1 / 2m) * Σ [ A_ij - γ * (k_i * k_j) / (2m) ] * δ(c_i, c_j).
 */
export interface LouvainResult {
  communityByNodeId: Record<string, string>;
  communities: LouvainCommunity[];
  modularity: number;
  passes: number;
  resolution: number;
}

/**
 * Siêu đỉnh (Super-node) đại diện cho một mô-đun kiến trúc sau bước trừu tượng hóa.
 */
export interface AbstractionModuleNode {
  id: string;
  label: string;
  mode: AbstractionMode;
  memberNodeIds: string[];
  filePaths: string[];
  fileCount: number;
  symbolCount: number;
  abstractSymbolCount: number;
  locTotal: number;
  avgComplexity: number;
  pageRankSum: number;
  /** C_a: số cạnh phụ thuộc từ các mô-đun bên ngoài đi vào mô-đun này. */
  afferentCoupling: number;
  /** C_e: số cạnh phụ thuộc từ mô-đun này đi ra các mô-đun bên ngoài. */
  efferentCoupling: number;
  /** I = C_e / (C_a + C_e) ∈ [0, 1]. */
  instability: number;
  /** A = số symbol trừu tượng (interface, type, abstract) / tổng symbol ∈ [0, 1]. */
  abstractness: number;
  /** D = |A + I - 1| ∈ [0, 1]: khoảng cách chuẩn hóa tới Main Sequence. */
  distanceFromMainSequence: number;
  zone: MartinZone;
  /** Độ gắn kết nội bộ mô-đun (tỷ lệ cạnh nội bộ so với tổng cạnh liên quan). */
  cohesion: number;
  /** Tầng tô-pô sau bước co cụm SCC condensation (0 = tầng nền / phụ thuộc gốc). */
  layer: number;
  inCycle: boolean;
  sccId?: string;
  dominantLanguage: SupportedLanguage;
  languageBreakdown: Partial<Record<SupportedLanguage, number>>;
}

/**
 * Siêu cạnh (Super-edge) tổng hợp các quan hệ phụ thuộc liên mô-đun.
 */
export interface AbstractionSuperEdge {
  id: string;
  source: string;
  target: string;
  weight: number;
  edgeCount: number;
  dominantKind: EdgeKind;
  kindBreakdown: Partial<Record<EdgeKind, number>>;
  /** Đánh dấu cạnh nằm trong cùng một SCC mô-đun (phụ thuộc vòng). */
  isCyclic: boolean;
  /** Đánh dấu vi phạm phân tầng kiến trúc (phụ thuộc ngược tầng hoặc vòng tầng). */
  isLayerViolation: boolean;
}

/**
 * Một ô khác 0 trong Ma trận Cấu trúc Phụ thuộc (Dependency Structure Matrix - DSM).
 */
export interface DsmCell {
  row: number;
  col: number;
  sourceId: string;
  targetId: string;
  weight: number;
  edgeCount: number;
  isCyclic: boolean;
  isLayerViolation: boolean;
}

/**
 * Biểu diễn Ma trận Cấu trúc Phụ thuộc (DSM) sắp xếp theo tầng tô-pô để lộ rõ các phụ thuộc ngược.
 */
export interface DsmMatrix {
  moduleIds: string[];
  labels: string[];
  layers: number[];
  cells: DsmCell[];
  maxWeight: number;
}

/**
 * Một khoảng phân bố (bin) dùng chung cho các biểu đồ histogram độ đo kiến trúc.
 */
export interface HistogramBin {
  label: string;
  min: number;
  max: number;
  count: number;
}

/**
 * Bảng tổng hợp các chỉ số chất lượng kiến trúc sau khi trừu tượng hóa đồ thị.
 */
export interface AbstractionSummary {
  mode: AbstractionMode;
  depth: number;
  resolution: number;
  baseNodeCount: number;
  baseEdgeCount: number;
  moduleCount: number;
  superEdgeCount: number;
  /** Tỷ lệ nén đồ thị = 1 - (moduleCount / baseNodeCount) hoặc tỷ số nén theo quy ước đồ thị. */
  compressionRatio: number;
  /** Chỉ số Modularity Q đánh giá chất lượng phân rã mô-đun. */
  modularityQ: number;
  layerCount: number;
  moduleCycleCount: number;
  layerViolationCount: number;
  meanInstability: number;
  meanAbstractness: number;
  meanMainSequenceDistance: number;
  /** Hệ số Gini ∈ [0, 1] đo mức độ tập trung trọng số PageRank giữa các đỉnh/mô-đun. */
  pageRankGini: number;
  zoneCounts: {
    mainSequence: number;
    zoneOfPain: number;
    zoneOfUselessness: number;
  };
  instabilityHistogram: HistogramBin[];
  degreeHistogram: HistogramBin[];
  computeTimeMs: number;
}

/**
 * Kết quả đầy đủ của bộ phân tích Trừu tượng hóa Kiến trúc CodeAtlas.
 */
export interface AbstractionGraphResult {
  repoId?: string;
  mode: AbstractionMode;
  modules: AbstractionModuleNode[];
  edges: AbstractionSuperEdge[];
  cycles: SccCluster[];
  dsm: DsmMatrix;
  summary: AbstractionSummary;
  generatedAt: string;
}

/**
 * Tham số đầu vào khi dựng đồ thị trừu tượng hóa cho một repository.
 */
export interface AbstractionOptions {
  mode?: AbstractionMode;
  depth?: number;
  resolution?: number;
  repoId?: string;
}
