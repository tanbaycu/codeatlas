import type {
  AbstractionGraphResult,
  AbstractionSummary,
} from './abstraction.js';
import type { StageTimingsMs } from './analysis.js';
import type { EmbeddingProviderId, RetrievalMode } from './retrieval.js';

/**
 * Chế độ phát hiện thay đổi khi chạy cập nhật đồ thị gia tăng (Incremental Indexing).
 */
export type IncrementalDiffMode = 'git-diff' | 'hash-diff' | 'full';

/**
 * Tập tệp thêm, sửa, xóa hoặc giữ nguyên giữa hai lần lập chỉ mục.
 */
export interface IncrementalChangeSet {
  mode: IncrementalDiffMode;
  added: string[];
  modified: string[];
  deleted: string[];
  unchanged: string[];
  baseCommitSha?: string;
  headCommitSha?: string;
}

/**
 * Thời gian thực thi chi tiết cho từng công đoạn trong pipeline cập nhật gia tăng (ms).
 */
export interface IncrementalTimingsMs {
  diffDetect: number;
  parseDelta: number;
  graphPatch: number;
  algorithms: number;
  persistDelta: number;
  retrievalPatch: number;
  total: number;
}

/**
 * Báo cáo kết quả sau một lượt cập nhật đồ thị gia tăng (Incremental Re-index).
 */
export interface IncrementalUpdateReport {
  repoId: string;
  mode: IncrementalDiffMode;
  baseCommitSha?: string;
  headCommitSha?: string;
  totalFiles: number;
  addedFiles: number;
  modifiedFiles: number;
  deletedFiles: number;
  unchangedFiles: number;
  reparsedFiles: number;
  affectedImporters: number;
  cacheHitRate: number;
  nodesAdded: number;
  nodesUpdated: number;
  nodesRemoved: number;
  edgesAdded: number;
  edgesRemoved: number;
  retrievalUpdated: boolean;
  timingsMs: IncrementalTimingsMs;
  updatedAt: string;
}

/**
 * Phân loại các bộ kịch bản đánh giá thực nghiệm Phase 3.
 */
export type BenchmarkSuiteType =
  | 'performance'
  | 'incremental'
  | 'git-cochange'
  | 'swebench-sample'
  | 'abstraction';

/**
 * Mức độ quy mô chạy benchmark ('quick' cho demo/CI, 'standard' cho đánh giá đầy đủ).
 */
export type BenchmarkScalePreset = 'quick' | 'standard';

/**
 * Định dạng xuất báo cáo thực nghiệm phục vụ luận văn.
 */
export type BenchmarkExportFormat = 'json' | 'csv' | 'markdown' | 'latex';

/**
 * Thống kê phân vị độ trễ truy vấn (ms).
 */
export interface LatencyPercentiles {
  count: number;
  minMs: number;
  meanMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
}

/**
 * Bộ độ đo chất lượng truy hồi theo từng chế độ trên tập chuẩn.
 */
export interface RetrievalEvalMetrics {
  mode: RetrievalMode;
  recallAt5: number;
  recallAt10: number;
  precisionAt5: number;
  mrr: number;
  ndcgAt10: number;
  latency: LatencyPercentiles;
  graphOnlyHitRate?: number;
}

/**
 * Một phép thử so sánh tốc độ lập chỉ mục toàn bộ vs gia tăng theo tỷ lệ thay đổi.
 */
export interface IncrementalScaleTrial {
  label: string;
  mutationRatio: number;
  changedFileCount: number;
  fullIndexMs: number;
  incrementalIndexMs: number;
  speedup: number;
  parseReductionPct: number;
  cacheHitRate: number;
  graphParityOk: boolean;
}

/**
 * Kết quả benchmark trục Hiệu năng & Khả năng mở rộng (Trục 1).
 */
export interface PerformanceBenchmarkSection {
  repoName: string;
  totalFiles: number;
  totalSymbols: number;
  totalNodes: number;
  totalEdges: number;
  heapUsedMb: number;
  dbSizeKb: number;
  filesPerSecond: number;
  indexTimingsMs: StageTimingsMs;
  queryLatencyByMode: Record<RetrievalMode, LatencyPercentiles>;
  scalabilityTiers?: Array<{
    tier: string;
    files: number;
    symbols: number;
    fullIndexMs: number;
    incremental1FileMs: number;
    speedup: number;
    dbSizeKb: number;
  }>;
}

/**
 * Kết quả benchmark tăng tốc độ lập chỉ mục gia tăng (Incremental Speedup).
 */
export interface IncrementalBenchmarkSection {
  repoName: string;
  totalFiles: number;
  trials: IncrementalScaleTrial[];
  avgSpeedup: number;
  maxSpeedup: number;
}

/**
 * Mẫu kiểm chứng dự đoán thay đổi đồng thời trên lịch sử commit Git.
 */
export interface CochangeCommitSample {
  commitSha: string;
  message: string;
  changedFiles: string[];
  anchorFile: string;
  predictedFiles: string[];
  recallAt5: number;
  mrr: number;
}

/**
 * Kết quả đánh giá trên lịch sử Git Co-change (Trục 2 - Độ chính xác Impact & Retrieval).
 */
export interface GitCochangeBenchmarkSection {
  repoName: string;
  source: 'target-git' | 'synthetic-git-fixture';
  commitsEvaluated: number;
  impactAccuracy: {
    recallAt5: number;
    recallAt10: number;
    precisionAt5: number;
    mrr: number;
    hitRate: number;
  };
  retrievalAblation: Record<RetrievalMode, RetrievalEvalMetrics>;
  samples: CochangeCommitSample[];
}

/**
 * Kết quả đánh giá cho một task đơn lẻ trong bộ SWE-bench Lite Sample.
 */
export interface SweBenchCaseResult {
  instanceId: string;
  repo: string;
  problemSummary: string;
  groundTruthFiles: string[];
  groundTruthSymbols: string[];
  recallAt5ByMode: Record<RetrievalMode, number>;
  mrrByMode: Record<RetrievalMode, number>;
  graphOnlyRecoveredFiles: string[];
}

/**
 * Kết quả đánh giá định lượng trên bộ SWE-bench Lite Sample (Trục 2).
 */
export interface SweBenchBenchmarkSection {
  datasetName: string;
  casesEvaluated: number;
  providerId: EmbeddingProviderId;
  ablationByMode: Record<RetrievalMode, RetrievalEvalMetrics>;
  deltaVsBm25: {
    recallAt5Pct: number;
    recallAt10Pct: number;
    mrrPct: number;
    ndcgAt10Pct: number;
  };
  cases: SweBenchCaseResult[];
}

/**
 * Kết quả đo đạc khả năng mở rộng của bộ phân tích Trừu tượng hóa Kiến trúc theo từng quy mô tệp.
 */
export interface AbstractionScaleTierResult {
  tier: string;
  files: number;
  symbols: number;
  directoryModuleCount: number;
  communityCount: number;
  directoryModularityQ: number;
  communityModularityQ: number;
  compressionRatio: number;
  meanMainSequenceDistance: number;
  layerCount: number;
  layerViolationCount: number;
  buildMs: number;
  louvainMs: number;
}

/**
 * Kết quả benchmark đánh giá trừu tượng hóa kiến trúc (directory vs community Louvain).
 */
export interface AbstractionBenchmarkSection {
  repoName: string;
  directorySummary: AbstractionSummary;
  communitySummary: AbstractionSummary;
  scaleTiers: AbstractionScaleTierResult[];
}

/**
 * Tệp biểu đồ vector SVG sinh không giao diện (headless) phục vụ chèn trực tiếp vào báo cáo luận văn.
 */
export interface GeneratedChartArtifact {
  id: string;
  filename: string;
  title: string;
  svg: string;
}

/**
 * Kết quả tổng hợp của một phiên chạy Benchmark Suite Phase 3–4.
 */
export interface BenchmarkSuiteResult {
  runId: string;
  repoId?: string;
  repoName: string;
  suites: BenchmarkSuiteType[];
  providerId: EmbeddingProviderId;
  scalePreset: BenchmarkScalePreset;
  createdAt: string;
  totalDurationMs: number;
  performance?: PerformanceBenchmarkSection;
  incremental?: IncrementalBenchmarkSection;
  gitCochange?: GitCochangeBenchmarkSection;
  sweBench?: SweBenchBenchmarkSection;
  abstraction?: AbstractionBenchmarkSection;
}

/**
 * Bản ghi tóm tắt một lần chạy benchmark lưu trong bảng `benchmark_runs`.
 */
export interface BenchmarkRunListItem {
  runId: string;
  repoId?: string;
  repoName: string;
  suites: BenchmarkSuiteType[];
  providerId: EmbeddingProviderId;
  scalePreset: BenchmarkScalePreset;
  createdAt: string;
  totalDurationMs: number;
  avgIncrementalSpeedup?: number;
  graphAugMrr?: number;
  bm25Mrr?: number;
  abstractionModularityQ?: number;
}

/**
 * Tham số khởi chạy một phiên đánh giá benchmark từ API hoặc CLI.
 */
export interface RunBenchmarkRequest {
  repoId?: string;
  repoPath?: string;
  suites: BenchmarkSuiteType[];
  provider?: EmbeddingProviderId;
  model?: string;
  apiKey?: string;
  apiBaseUrl?: string;
  maxCommits?: number;
  topK?: number;
  scalePreset?: BenchmarkScalePreset;
  datasetPath?: string;
}

/**
 * Hợp đồng chuẩn cho Benchmark Runner tích hợp vào REST API và CLI mà không tạo phụ thuộc vòng.
 */
export interface BenchmarkRunnerAdapter {
  run(request: RunBenchmarkRequest): Promise<BenchmarkSuiteResult>;
  formatExport(
    result: BenchmarkSuiteResult,
    format: BenchmarkExportFormat,
  ): {
    content: string;
    contentType: string;
    extension: string;
  };
  generateCharts?(
    result: BenchmarkSuiteResult,
    abstraction?: AbstractionGraphResult,
  ): GeneratedChartArtifact[];
}
