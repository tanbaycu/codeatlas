import type { RepoMetricsSummary } from '@codeatlas/core';

/** Cấu trúc tương thích ngược từ skeleton Wave 1 cho các test hiện có. */
export interface BenchmarkCaseResult {
  repoName: string;
  summary: RepoMetricsSummary;
}

export {
  aggregateRetrievalEvalMetrics,
  computeLatencyPercentiles,
  computeMRR,
  computeNDCGAtK,
  computePrecisionAtK,
  computeRecallAtK,
  deduplicateRankedFiles,
  type CaseRetrievalMetricsInput,
} from './metrics.js';

export {
  generateSyntheticPolyglotRepo,
  type SyntheticPolyglotResult,
} from './syntheticGenerator.js';

export {
  runIncrementalSpeedupBenchmark,
  runPerformanceBenchmark,
} from './perfBenchmark.js';

export { runGitCochangeBenchmark } from './gitCochangeBenchmark.js';

export {
  loadSweBenchDataset,
  parseUnifiedDiffPatch,
  runSweBenchBenchmark,
  type SweBenchRawTask,
} from './sweBenchBenchmark.js';

export { exportBenchmarkReport } from './reportExporter.js';

export {
  runAbstractionBenchmark,
  type RunAbstractionBenchmarkParams,
} from './abstractionBenchmark.js';

export {
  buildEmpiricalMarkdownReport,
  formatMermaidAbstractionDiagram,
  generateBenchmarkCharts,
  renderAblationComparisonSvg,
  renderDsmMatrixSvg,
  renderIncrementalSpeedupSvg,
  renderMainSequenceSvg,
  renderScalingCurveSvg,
  type EmpiricalMarkdownReportParams,
} from './chartRenderer.js';

export {
  CodeAtlasBenchmarkRunner,
  type CodeAtlasBenchmarkRunnerOptions,
} from './runner.js';
