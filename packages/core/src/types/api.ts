import type {
  AbstractionGraphResult,
  AbstractionMode,
} from './abstraction.js';
import type {
  ImpactDirection,
  ImpactResult,
  NodeMetrics,
  RepoMetricsSummary,
  SccCluster,
} from './analysis.js';
import type {
  BenchmarkExportFormat,
  BenchmarkRunListItem,
  BenchmarkSuiteResult,
  IncrementalUpdateReport,
  RunBenchmarkRequest,
} from './benchmark.js';
import type {
  EdgeKind,
  GraphEdge,
  GraphNode,
  SupportedLanguage,
} from './graph.js';
import type {
  AblationOverlapSummary,
  EmbeddingProviderId,
  EmbeddingProviderInfo,
  GraphRagSynthesisConfig,
  GraphRagSynthesisResult,
  RetrievalGraphOverlay,
  RetrievalIndexMeta,
  RetrievalMode,
  RetrievalModeResult,
} from './retrieval.js';

/**
 * Cấu trúc lỗi JSON thống nhất trả về bởi REST API.
 */
export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

/**
 * GET /api/health
 */
export interface HealthResponse {
  status: 'ok';
  version: string;
  uptimeMs: number;
  runtime: string;
  sqlite: boolean;
  timestamp: string;
}

/**
 * Bản ghi tóm tắt một repository đã được đánh chỉ mục trong SQLite.
 */
export interface RepoListItem {
  repoId: string;
  name: string;
  sourceType: 'local' | 'github';
  sourcePathOrUrl: string;
  branch?: string;
  commitSha?: string;
  totalFiles: number;
  totalNodes: number;
  totalEdges: number;
  cycleCount: number;
  indexedAt: string;
}

/**
 * GET /api/repos
 */
export interface ReposListResponse {
  repos: RepoListItem[];
}

/**
 * POST /api/index/local
 */
export interface IndexLocalRequest {
  path: string;
  name?: string;
  forceReindex?: boolean;
  includeTests?: boolean;
}

/**
 * POST /api/index/github
 */
export interface IndexGitHubRequest {
  repoUrl: string;
  branch?: string;
  name?: string;
  forceReindex?: boolean;
}

/**
 * Kết quả trả về chung cho POST /api/index/local và POST /api/index/github.
 */
export interface IndexResponse {
  repo: RepoListItem;
  summary: RepoMetricsSummary;
  cached: boolean;
}

/**
 * Mức chi tiết hiển thị đồ thị cho Web Workbench.
 */
export type GraphViewLevel = 'file' | 'symbol' | 'all';

/**
 * Tham số query cho GET /api/repos/:repoId/graph
 */
export interface GraphViewQuery {
  level?: GraphViewLevel;
  language?: SupportedLanguage;
  edgeKinds?: EdgeKind[];
  focusNodeId?: string;
  depth?: number;
  limit?: number;
  search?: string;
}

/**
 * Đỉnh kèm độ đo dùng để render trực tiếp trên Sigma.js canvas.
 */
export interface GraphViewNode extends GraphNode {
  metrics?: NodeMetrics;
}

/**
 * GET /api/repos/:repoId/graph
 */
export interface GraphViewResponse {
  repoId: string;
  level: GraphViewLevel;
  nodes: GraphViewNode[];
  edges: GraphEdge[];
  totalNodesInRepo: number;
  totalEdgesInRepo: number;
  truncated: boolean;
}

/**
 * Mô tả một đỉnh lân cận cùng cạnh nối tương ứng.
 */
export interface NodeNeighbor {
  node: GraphNode;
  edge: GraphEdge;
}

/**
 * Đoạn mã nguồn trích xuất phục vụ Node Inspector panel.
 */
export interface SourceSnippet {
  filePath: string;
  startLine: number;
  endLine: number;
  content: string;
}

/**
 * GET /api/repos/:repoId/node/:encodedNodeId
 */
export interface NodeDetailResponse {
  repoId: string;
  node: GraphNode;
  metrics: NodeMetrics;
  incoming: NodeNeighbor[];
  outgoing: NodeNeighbor[];
  definedSymbols: GraphNode[];
  parentNode?: GraphNode;
  sourceSnippet?: SourceSnippet;
}

/**
 * POST /api/repos/:repoId/impact
 */
export interface ImpactRequest {
  targetNodeId: string;
  direction?: ImpactDirection;
  maxDepth?: number;
  edgeKinds?: EdgeKind[];
  minWeight?: number;
}

/**
 * Phản hồi của POST /api/repos/:repoId/impact
 */
export interface ImpactResponse {
  repoId: string;
  result: ImpactResult;
  nodesById: Record<string, GraphNode>;
}

/**
 * GET /api/repos/:repoId/cycles
 */
export interface CyclesResponse {
  repoId: string;
  totalCycles: number;
  clusters: SccCluster[];
  nodesById: Record<string, GraphNode>;
  internalEdges: GraphEdge[];
}

/**
 * GET /api/repos/:repoId/metrics
 */
export interface MetricsResponse {
  repoId: string;
  summary: RepoMetricsSummary;
  nodeMetrics: NodeMetrics[];
}

/**
 * Định dạng xuất dữ liệu độ đo từ GET /api/repos/:repoId/metrics/export
 */
export type MetricsExportFormat = 'json' | 'csv';

/**
 * Tham số query cho GET /api/repos/:repoId/metrics/export
 */
export interface MetricsExportQuery {
  format?: MetricsExportFormat;
}

/**
 * Payload JSON trả về khi format=json tại GET /api/repos/:repoId/metrics/export
 */
export interface MetricsExportResponse {
  repoId: string;
  exportedAt: string;
  summary: RepoMetricsSummary;
  nodeMetrics: NodeMetrics[];
  cycles: SccCluster[];
}

/**
 * GET /api/retrieval/providers
 */
export interface RetrievalProvidersResponse {
  providers: EmbeddingProviderInfo[];
}

/**
 * GET /api/repos/:repoId/retrieval/status
 */
export interface RetrievalStatusResponse {
  repoId: string;
  ready: boolean;
  indexMeta?: RetrievalIndexMeta;
  availableProviders: EmbeddingProviderInfo[];
}

/**
 * POST /api/repos/:repoId/retrieval/index
 */
export interface RetrievalIndexRequest {
  provider?: EmbeddingProviderId;
  model?: string;
  apiKey?: string;
  apiBaseUrl?: string;
  forceRebuild?: boolean;
  hnswM?: number;
  hnswEfConstruction?: number;
}

/**
 * Phản hồi của POST /api/repos/:repoId/retrieval/index
 */
export interface RetrievalIndexResponse {
  repoId: string;
  indexMeta: RetrievalIndexMeta;
  rebuilt: boolean;
}

/**
 * POST /api/repos/:repoId/retrieval/ablation
 */
export interface AblationQueryRequest {
  query: string;
  topK?: number;
  modes?: RetrievalMode[];
  provider?: EmbeddingProviderId;
  model?: string;
  apiKey?: string;
  apiBaseUrl?: string;
  rrfK?: number;
  graphAlpha?: number;
  graphBeta?: number;
  maxHops?: number;
  seedCount?: number;
  tokenBudget?: number;
  efSearch?: number;
}

/**
 * Phản hồi của POST /api/repos/:repoId/retrieval/ablation
 */
export interface AblationQueryResponse {
  repoId: string;
  query: string;
  indexMeta: RetrievalIndexMeta;
  results: Record<RetrievalMode, RetrievalModeResult>;
  overlap: AblationOverlapSummary;
  graphOverlay: RetrievalGraphOverlay;
  totalLatencyMs: number;
}

/**
 * POST /api/repos/:repoId/retrieval/query
 */
export interface RetrievalQueryRequest {
  query: string;
  mode?: RetrievalMode;
  topK?: number;
  provider?: EmbeddingProviderId;
  model?: string;
  apiKey?: string;
  apiBaseUrl?: string;
  rrfK?: number;
  graphAlpha?: number;
  maxHops?: number;
  tokenBudget?: number;
  synthesize?: GraphRagSynthesisConfig;
}

/**
 * Phản hồi của POST /api/repos/:repoId/retrieval/query
 */
export interface RetrievalQueryResponse {
  repoId: string;
  query: string;
  indexMeta: RetrievalIndexMeta;
  result: RetrievalModeResult;
  graphOverlay?: RetrievalGraphOverlay;
  synthesis?: GraphRagSynthesisResult;
}

export type {
  BenchmarkExportFormat,
  BenchmarkRunListItem,
  BenchmarkSuiteResult,
  IncrementalUpdateReport,
  RunBenchmarkRequest,
};

/**
 * POST /api/repos/:repoId/reindex/incremental
 */
export interface IncrementalReindexRequest {
  mode?: 'auto' | 'git-diff' | 'hash-diff';
  includeTests?: boolean;
  updateRetrieval?: boolean;
}

/**
 * Phản hồi của POST /api/repos/:repoId/reindex/incremental
 */
export interface IncrementalReindexResponse {
  repo: RepoListItem;
  summary: RepoMetricsSummary;
  report: IncrementalUpdateReport;
}

/**
 * GET /api/benchmarks/runs
 */
export interface BenchmarkRunsListResponse {
  runs: BenchmarkRunListItem[];
}

/**
 * Phản hồi của POST /api/benchmarks/run và GET /api/benchmarks/runs/:runId
 */
export interface RunBenchmarkResponse {
  run: BenchmarkSuiteResult;
}

/**
 * Tham số query cho GET /api/repos/:repoId/abstraction
 */
export interface AbstractionQuery {
  mode?: AbstractionMode;
  depth?: number;
  resolution?: number;
}

/**
 * Phản hồi của GET /api/repos/:repoId/abstraction
 */
export type AbstractionGraphResponse = AbstractionGraphResult & {
  repoId: string;
};
