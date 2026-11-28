import type { EdgeKind, NodeKind, SupportedLanguage } from './graph.js';

/**
 * Một thành phần liên thông mạnh (Strongly Connected Component - Tarjan SCC).
 * Nếu `size > 1` (hoặc có self-loop), cụm này biểu diễn phụ thuộc vòng (circular dependency).
 */
export interface SccCluster {
  id: string;
  nodeIds: string[];
  size: number;
  isCycle: boolean;
  filePaths: string[];
  internalEdgeCount: number;
}

/**
 * Tham số cấu hình cho thuật toán Weighted PageRank tự cài đặt trong Core Engine.
 */
export interface PageRankOptions {
  dampingFactor?: number;
  maxIterations?: number;
  tolerance?: number;
  weighted?: boolean;
  edgeKinds?: EdgeKind[];
  /** Vector phân bố khởi đầu cho Personalized PageRank (key: nodeId, value: trọng số seed >= 0). */
  personalization?: Record<string, number>;
  /** Cho phép bước đi ngẫu nhiên lan truyền theo cả hai chiều cạnh đi vào và đi ra. */
  bidirectional?: boolean;
  /** Hệ số nhân cho trọng số cạnh ngược chiều khi `bidirectional` được bật. */
  reverseEdgeWeightFactor?: number;
}

/**
 * Kết quả tính Weighted PageRank kèm thông tin hội tụ.
 */
export interface PageRankResult {
  scores: Record<string, number>;
  iterations: number;
  converged: boolean;
  delta: number;
}

/**
 * Hướng lan truyền phân tích ảnh hưởng:
 * - upstream: các thành phần phụ thuộc vào node mục tiêu (bị ảnh hưởng khi node mục tiêu đổi)
 * - downstream: các thành phần mà node mục tiêu phụ thuộc vào
 * - both: hợp cả hai chiều
 */
export type ImpactDirection = 'upstream' | 'downstream' | 'both';

/**
 * Cấu hình truy vấn phân tích tác động thay đổi (Change Impact Analysis).
 */
export interface ImpactOptions {
  targetNodeId: string;
  direction?: ImpactDirection;
  maxDepth?: number;
  edgeKinds?: EdgeKind[];
  minWeight?: number;
}

/**
 * Một node nằm trong bán kính ảnh hưởng của thao tác thay đổi.
 */
export interface ImpactedNode {
  nodeId: string;
  depth: number;
  score: number;
  path: string[];
  viaEdgeKind: EdgeKind;
}

/**
 * Kết quả tổng hợp của bài toán Impact Analysis.
 */
export interface ImpactResult {
  targetNodeId: string;
  direction: ImpactDirection;
  maxDepth: number;
  impacted: ImpactedNode[];
  totalAffected: number;
  affectedFiles: string[];
}

/**
 * Tập độ đo cấu trúc cho từng đỉnh trong đồ thị.
 */
export interface NodeMetrics {
  nodeId: string;
  inDegree: number;
  outDegree: number;
  weightedInDegree: number;
  weightedOutDegree: number;
  pageRank: number;
  sccId?: string;
  inCycle: boolean;
  /** Chỉ số bất ổn định kiến trúc của Martin: I = Ce / (Ca + Ce). */
  instability?: number;
  complexity?: number;
  loc?: number;
}

/**
 * Thời gian thực thi chi tiết từng giai đoạn của pipeline phân tích (tính bằng ms).
 */
export interface StageTimingsMs {
  scan: number;
  parse: number;
  graphBuild: number;
  algorithms: number;
  persist: number;
  total: number;
}

/**
 * Bảng tổng hợp độ đo toàn cục ở mức repository dùng cho đánh giá và benchmark.
 */
export interface RepoMetricsSummary {
  repoId: string;
  totalFiles: number;
  totalSymbols: number;
  totalNodes: number;
  totalEdges: number;
  languageBreakdown: Partial<Record<SupportedLanguage, number>>;
  edgeKindBreakdown: Partial<Record<EdgeKind, number>>;
  nodeKindBreakdown: Partial<Record<NodeKind, number>>;
  cycleCount: number;
  largestCycleSize: number;
  density: number;
  avgDegree: number;
  topRankedNodes: Array<{
    nodeId: string;
    name: string;
    kind: NodeKind;
    filePath: string;
    pageRank: number;
    inDegree: number;
    outDegree: number;
  }>;
  timingsMs: StageTimingsMs;
  indexedAt: string;
}
