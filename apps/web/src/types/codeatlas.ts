export type {
  AblationQueryRequest,
  AblationQueryResponse,
  AbstractionGraphResponse,
  AbstractionQuery,
  ApiErrorResponse,
  BenchmarkRunsListResponse,
  CyclesResponse,
  GraphViewLevel,
  GraphViewNode,
  GraphViewQuery,
  GraphViewResponse,
  HealthResponse,
  ImpactRequest,
  ImpactResponse,
  IncrementalReindexRequest,
  IncrementalReindexResponse,
  IndexGitHubRequest,
  IndexLocalRequest,
  IndexResponse,
  MetricsExportFormat,
  MetricsExportQuery,
  MetricsExportResponse,
  MetricsResponse,
  NodeDetailResponse,
  NodeNeighbor,
  RepoListItem,
  ReposListResponse,
  RetrievalIndexRequest,
  RetrievalIndexResponse,
  RetrievalProvidersResponse,
  RetrievalQueryRequest,
  RetrievalQueryResponse,
  RetrievalStatusResponse,
  RunBenchmarkResponse,
  SourceSnippet,
} from '../../../../packages/core/src/types/api.js';

export type {
  EdgeKind,
  GraphEdge,
  GraphEdgeMetadata,
  GraphNode,
  NodeKind,
  SerializedGraph,
  SourcePosition,
  SourceRange,
  SupportedLanguage,
} from '../../../../packages/core/src/types/graph.js';

export type {
  ImpactDirection,
  ImpactOptions,
  ImpactResult,
  ImpactedNode,
  NodeMetrics,
  PageRankOptions,
  PageRankResult,
  RepoMetricsSummary,
  SccCluster,
  StageTimingsMs,
} from '../../../../packages/core/src/types/analysis.js';

export type {
  AblationOverlapSummary,
  CodeChunk,
  EmbeddingProviderConfig,
  EmbeddingProviderId,
  EmbeddingProviderInfo,
  GraphExpansionInfo,
  GraphRagSynthesisConfig,
  GraphRagSynthesisResult,
  HnswParams,
  RetrievalGraphOverlay,
  RetrievalHit,
  RetrievalIndexMeta,
  RetrievalMode,
  RetrievalModeResult,
  RetrievalScoreBreakdown,
  RetrievalTimingsMs,
} from '../../../../packages/core/src/types/retrieval.js';

export type {
  AbstractionBenchmarkSection,
  AbstractionScaleTierResult,
  BenchmarkExportFormat,
  BenchmarkRunListItem,
  BenchmarkRunnerAdapter,
  BenchmarkScalePreset,
  BenchmarkSuiteResult,
  BenchmarkSuiteType,
  CochangeCommitSample,
  GeneratedChartArtifact,
  GitCochangeBenchmarkSection,
  IncrementalBenchmarkSection,
  IncrementalChangeSet,
  IncrementalDiffMode,
  IncrementalScaleTrial,
  IncrementalTimingsMs,
  IncrementalUpdateReport,
  LatencyPercentiles,
  PerformanceBenchmarkSection,
  RetrievalEvalMetrics,
  RunBenchmarkRequest,
  SweBenchBenchmarkSection,
  SweBenchCaseResult,
} from '../../../../packages/core/src/types/benchmark.js';

export type {
  AbstractionGraphResult,
  AbstractionMode,
  AbstractionModuleNode,
  AbstractionOptions,
  AbstractionSummary,
  AbstractionSuperEdge,
  DsmCell,
  DsmMatrix,
  HistogramBin,
  LouvainCommunity,
  LouvainResult,
  MartinZone,
} from '../../../../packages/core/src/types/abstraction.js';

import type { GraphViewLevel } from '../../../../packages/core/src/types/api.js';
import type {
  BenchmarkSuiteType,
} from '../../../../packages/core/src/types/benchmark.js';
import type { EdgeKind, NodeKind, SupportedLanguage } from '../../../../packages/core/src/types/graph.js';
import type { RetrievalMode } from '../../../../packages/core/src/types/retrieval.js';

export type WorkbenchView = 'explorer' | 'impact' | 'retrieval' | 'metrics';

export type GraphExplorerLevel = GraphViewLevel | 'module' | 'community';

export type GraphOverlayMode = 'language' | 'pagerank' | 'cycles' | 'layer' | 'zone';

export type LanguageFilter = 'all' | 'ts_js' | 'python';

export interface RetrievalHighlightState {
  seedNodeIds: Set<string>;
  expandedNodeIds: Set<string>;
  selectedNodeId?: string | null;
  connectingEdgeIds: Set<string>;
}

export const RETRIEVAL_MODE_ORDER: readonly RetrievalMode[] = [
  'bm25',
  'vector',
  'hybrid',
  'graph-augmented',
] as const;

export const RETRIEVAL_MODE_META: Readonly<
  Record<
    RetrievalMode,
    {
      title: string;
      shortTitle: string;
      subtitle: string;
      accent: string;
    }
  >
> = {
  bm25: {
    title: 'BM25 Lexical',
    shortTitle: 'BM25',
    subtitle: 'Custom Okapi BM25 Inverted Index',
    accent: '#8B949E',
  },
  vector: {
    title: 'Vector HNSW',
    shortTitle: 'Vector',
    subtitle: 'Custom Float32Array HNSW',
    accent: '#38BDF8',
  },
  hybrid: {
    title: 'Hybrid RRF',
    shortTitle: 'Hybrid',
    subtitle: 'Reciprocal Rank Fusion',
    accent: '#F59E0B',
  },
  'graph-augmented': {
    title: 'CodeAtlas Graph-Augmented',
    shortTitle: 'Graph',
    subtitle: 'Bidirectional PPR + K-Hop Expansion',
    accent: '#22D3EE',
  },
};

export const ALL_EDGE_KINDS: readonly EdgeKind[] = [
  'IMPORTS',
  'CALLS',
  'DEFINES',
  'EXTENDS',
  'IMPLEMENTS',
] as const;

export const DEFAULT_EDGE_WEIGHTS_UI: Readonly<Record<EdgeKind, number>> = {
  CALLS: 1.0,
  EXTENDS: 0.95,
  IMPLEMENTS: 0.9,
  IMPORTS: 0.75,
  DEFINES: 0.5,
};

export const NODE_KIND_LABELS: Readonly<Record<NodeKind, string>> = {
  file: 'File',
  function: 'Function',
  class: 'Class',
  method: 'Method',
  interface: 'Interface',
  type: 'Type',
  variable: 'Variable',
};

export const LANGUAGE_LABELS: Readonly<Record<SupportedLanguage, string>> = {
  typescript: 'TypeScript',
  javascript: 'JavaScript',
  python: 'Python',
};

export const ALL_BENCHMARK_SUITES: readonly BenchmarkSuiteType[] = [
  'performance',
  'incremental',
  'git-cochange',
  'swebench-sample',
  'abstraction',
] as const;

export const BENCHMARK_SUITE_META: Readonly<
  Record<
    BenchmarkSuiteType,
    {
      label: string;
      description: string;
    }
  >
> = {
  performance: {
    label: 'Performance & Latency',
    description: 'Đo tốc độ index, heap, kích thước SQLite & phân vị p50/p95/p99',
  },
  incremental: {
    label: 'Incremental Speedup',
    description: 'Đối chiếu Full Re-index vs Delta Incremental & kiểm định Graph Parity',
  },
  'git-cochange': {
    label: 'Git Co-change Impact',
    description: 'Kiểm chứng dự đoán đồng thay đổi trên lịch sử commit Git thực tế',
  },
  'swebench-sample': {
    label: 'SWE-bench Lite Sample',
    description: 'Đánh giá Ablation 4 chế độ trên tập tác vụ sửa lỗi có Ground Truth',
  },
  abstraction: {
    label: 'Architectural Abstraction',
    description: 'Đo Louvain Modularity Q, nén Supergraph, Robert C. Martin D & phân tầng DAG',
  },
};
