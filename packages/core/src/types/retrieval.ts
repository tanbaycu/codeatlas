import type {
  EdgeKind,
  NodeKind,
  SourceRange,
  SupportedLanguage,
} from './graph.js';

/**
 * Các chiến lược truy hồi hỗ trợ đánh giá ablation trong Phase 2.
 */
export type RetrievalMode = 'bm25' | 'vector' | 'hybrid' | 'graph-augmented';

/**
 * Định danh các embedding provider được hỗ trợ (local offline & API từ xa).
 */
export type EmbeddingProviderId =
  | 'local-onnx'
  | 'hashed-ngram'
  | 'openai'
  | 'gemini';

/**
 * Cấu hình khởi tạo cho một embedding provider.
 */
export interface EmbeddingProviderConfig {
  provider: EmbeddingProviderId;
  model?: string;
  apiKey?: string;
  apiBaseUrl?: string;
  dimensions?: number;
  cacheDir?: string;
}

/**
 * Thông tin mô tả năng lực và trạng thái sẵn sàng của từng embedding provider.
 */
export interface EmbeddingProviderInfo {
  id: EmbeddingProviderId;
  label: string;
  defaultModel: string;
  dimensions: number;
  requiresApiKey: boolean;
  offlineCapable: boolean;
  available: boolean;
  note: string;
}

/**
 * Đơn vị ngữ nghĩa cấp symbol hoặc file được trích xuất để lập chỉ mục BM25 và vector.
 */
export interface CodeChunk {
  nodeId: string;
  chunkHash: string;
  kind: NodeKind;
  name: string;
  qualifiedName: string;
  filePath: string;
  language: SupportedLanguage;
  range?: SourceRange;
  signature?: string;
  docComment?: string;
  body: string;
  tokenCount: number;
}

/**
 * Siêu tham số cấu hình cho chỉ mục vector HNSW tự cài đặt.
 */
export interface HnswParams {
  M: number;
  efConstruction: number;
  efSearch: number;
  seed?: number;
}

/**
 * Thời gian thực thi từng giai đoạn của pipeline lập chỉ mục truy hồi (tính bằng ms).
 */
export interface RetrievalTimingsMs {
  chunkExtract: number;
  bm25Build: number;
  embed: number;
  hnswBuild: number;
  persist: number;
  total: number;
}

/**
 * Siêu dữ liệu tổng hợp của chỉ mục retrieval đã xây dựng cho một repository.
 */
export interface RetrievalIndexMeta {
  repoId: string;
  providerId: EmbeddingProviderId;
  modelId: string;
  dimensions: number;
  chunkCount: number;
  hnswParams: HnswParams;
  cacheHits: number;
  cacheMisses: number;
  timingsMs: RetrievalTimingsMs;
  indexedAt: string;
}

/**
 * Thông tin truy vết mở rộng cấu trúc đồ thị cho mỗi kết quả tìm kiếm.
 */
export interface GraphExpansionInfo {
  isExpanded: boolean;
  fromSeedId?: string;
  hop: number;
  path: string[];
  viaEdgeKind?: EdgeKind;
}

/**
 * Phân rã điểm số chi tiết phục vụ giải thích kết quả và ablation study.
 */
export interface RetrievalScoreBreakdown {
  bm25Score?: number;
  bm25Rank?: number;
  vectorScore?: number;
  vectorRank?: number;
  rrfScore?: number;
  pprScore?: number;
  globalPageRank?: number;
  finalScore: number;
}

/**
 * Một kết quả truy hồi mã nguồn kèm điểm số thành phần và ngữ cảnh đoạn mã.
 */
export interface RetrievalHit {
  nodeId: string;
  name: string;
  qualifiedName: string;
  kind: NodeKind;
  filePath: string;
  language: SupportedLanguage;
  range?: SourceRange;
  rank: number;
  score: number;
  scoreBreakdown: RetrievalScoreBreakdown;
  matchedTerms: string[];
  snippet: string;
  tokenCount: number;
  expansion?: GraphExpansionInfo;
}

/**
 * Kết quả truy vấn của một chế độ retrieval đơn lẻ.
 */
export interface RetrievalModeResult {
  mode: RetrievalMode;
  latencyMs: number;
  hits: RetrievalHit[];
  totalTokensEstimate: number;
  uniqueFilesCovered: number;
}

/**
 * Thống kê giao thoa giữa các chế độ trong bài thí nghiệm ablation.
 */
export interface AblationOverlapSummary {
  pairwiseOverlap: Record<string, number>;
  graphOnlyDiscoveries: RetrievalHit[];
  avgLatencyMs: number;
}

/**
 * Lớp phủ trực quan hóa tập seed, node mở rộng và cạnh nối trên Sigma Graph Canvas.
 */
export interface RetrievalGraphOverlay {
  seedNodeIds: string[];
  expandedNodeIds: string[];
  resultNodeIdsByMode: Record<RetrievalMode, string[]>;
  connectingEdgeIds: string[];
}

/**
 * Cấu hình gọi LLM tổng hợp câu trả lời GraphRAG từ ngữ cảnh đã truy hồi.
 */
export interface GraphRagSynthesisConfig {
  provider: 'gemini' | 'openai';
  apiKey: string;
  model?: string;
  apiBaseUrl?: string;
}

/**
 * Câu trả lời tổng hợp kèm danh sách trích dẫn vị trí mã nguồn chính xác.
 */
export interface GraphRagSynthesisResult {
  provider: 'gemini' | 'openai';
  model: string;
  answer: string;
  citations: Array<{
    nodeId: string;
    filePath: string;
    startLine?: number;
    endLine?: number;
  }>;
  latencyMs: number;
}
