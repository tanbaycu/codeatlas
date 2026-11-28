import type {
  AblationQueryRequest,
  AblationQueryResponse,
  AbstractionGraphResponse,
  AbstractionQuery,
  ApiErrorResponse,
  BenchmarkExportFormat,
  BenchmarkRunsListResponse,
  CyclesResponse,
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
  MetricsExportResponse,
  MetricsResponse,
  NodeDetailResponse,
  ReposListResponse,
  RetrievalIndexRequest,
  RetrievalIndexResponse,
  RetrievalProvidersResponse,
  RetrievalQueryRequest,
  RetrievalQueryResponse,
  RetrievalStatusResponse,
  RunBenchmarkRequest,
  RunBenchmarkResponse,
  SccCluster,
} from '../types/codeatlas.js';

/**
 * Lỗi chuẩn hóa từ REST API của CodeAtlas để UI hiển thị trực tiếp mã lỗi và thông điệp.
 */
export class ApiRequestError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: string, message: string, status: number, details?: unknown) {
    super(message);
    this.name = 'ApiRequestError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

function isApiErrorBody(payload: unknown): payload is ApiErrorResponse {
  if (typeof payload !== 'object' || payload === null) {
    return false;
  }
  const candidate = payload as Partial<ApiErrorResponse>;
  return (
    typeof candidate.error === 'object' &&
    candidate.error !== null &&
    typeof candidate.error.message === 'string'
  );
}

async function requestJson<T>(input: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(input, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Không thể kết nối tới API server.';
    throw new ApiRequestError(
      'NETWORK_ERROR',
      `Không kết nối được tới backend CodeAtlas (${message}). Hãy kiểm tra server đang chạy ở cổng 4173.`,
      0,
    );
  }

  const contentType = response.headers.get('content-type') ?? '';
  let parsedBody: unknown = null;
  if (contentType.includes('application/json')) {
    try {
      parsedBody = await response.json();
    } catch {
      parsedBody = null;
    }
  } else {
    const text = await response.text();
    try {
      parsedBody = JSON.parse(text);
    } catch {
      parsedBody = text;
    }
  }

  if (!response.ok) {
    if (isApiErrorBody(parsedBody)) {
      throw new ApiRequestError(
        parsedBody.error.code || `HTTP_${response.status}`,
        parsedBody.error.message,
        response.status,
        parsedBody.error.details,
      );
    }
    throw new ApiRequestError(
      `HTTP_${response.status}`,
      typeof parsedBody === 'string' && parsedBody.trim()
        ? parsedBody.trim()
        : `Yêu cầu thất bại với mã HTTP ${response.status}.`,
      response.status,
    );
  }

  return parsedBody as T;
}

export function getHealth(): Promise<HealthResponse> {
  return requestJson<HealthResponse>('/api/health');
}

export function listRepos(): Promise<ReposListResponse> {
  return requestJson<ReposListResponse>('/api/repos');
}

export function indexLocalRepo(payload: IndexLocalRequest): Promise<IndexResponse> {
  return requestJson<IndexResponse>('/api/index/local', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function indexGitHubRepo(payload: IndexGitHubRequest): Promise<IndexResponse> {
  return requestJson<IndexResponse>('/api/index/github', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function getRepoGraph(
  repoId: string,
  query: GraphViewQuery = {},
): Promise<GraphViewResponse> {
  const params = new URLSearchParams();
  if (query.level) params.set('level', query.level);
  if (query.language) params.set('language', query.language);
  if (query.edgeKinds && query.edgeKinds.length > 0) {
    params.set('edgeKinds', query.edgeKinds.join(','));
  }
  if (query.focusNodeId) params.set('focusNodeId', query.focusNodeId);
  if (typeof query.depth === 'number') params.set('depth', String(query.depth));
  if (typeof query.limit === 'number') params.set('limit', String(query.limit));
  if (query.search) params.set('search', query.search);

  const qs = params.toString();
  const encodedRepo = encodeURIComponent(repoId);
  return requestJson<GraphViewResponse>(`/api/repos/${encodedRepo}/graph${qs ? `?${qs}` : ''}`);
}

/**
 * Lấy đồ thị trừu tượng kiến trúc (Supergraph, Martin Metrics, DSM & Histograms) cho repo.
 */
export function getRepoAbstraction(
  repoId: string,
  query: AbstractionQuery = {},
): Promise<AbstractionGraphResponse> {
  const params = new URLSearchParams();
  if (query.mode) params.set('mode', query.mode);
  if (typeof query.depth === 'number' && Number.isFinite(query.depth)) {
    params.set('depth', String(query.depth));
  }
  if (typeof query.resolution === 'number' && Number.isFinite(query.resolution)) {
    params.set('resolution', String(query.resolution));
  }

  const qs = params.toString();
  const encodedRepo = encodeURIComponent(repoId);
  return requestJson<AbstractionGraphResponse>(
    `/api/repos/${encodedRepo}/abstraction${qs ? `?${qs}` : ''}`,
  );
}

export function getNodeDetail(repoId: string, nodeId: string): Promise<NodeDetailResponse> {
  const encodedRepo = encodeURIComponent(repoId);
  const encodedNode = encodeURIComponent(nodeId);
  return requestJson<NodeDetailResponse>(`/api/repos/${encodedRepo}/node/${encodedNode}`);
}

export function simulateImpact(repoId: string, payload: ImpactRequest): Promise<ImpactResponse> {
  const encodedRepo = encodeURIComponent(repoId);
  return requestJson<ImpactResponse>(`/api/repos/${encodedRepo}/impact`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function getRepoCycles(repoId: string): Promise<CyclesResponse> {
  const encodedRepo = encodeURIComponent(repoId);
  return requestJson<CyclesResponse>(`/api/repos/${encodedRepo}/cycles`);
}

export function getRepoMetrics(repoId: string): Promise<MetricsResponse> {
  const encodedRepo = encodeURIComponent(repoId);
  return requestJson<MetricsResponse>(`/api/repos/${encodedRepo}/metrics`);
}

export function getMetricsExportUrl(repoId: string, format: MetricsExportFormat): string {
  const encodedRepo = encodeURIComponent(repoId);
  return `/api/repos/${encodedRepo}/metrics/export?format=${encodeURIComponent(format)}`;
}

export async function exportMetricsJson(repoId: string): Promise<MetricsExportResponse> {
  return requestJson<MetricsExportResponse>(getMetricsExportUrl(repoId, 'json'));
}

export async function exportMetricsCsv(repoId: string): Promise<string> {
  const response = await fetch(getMetricsExportUrl(repoId, 'csv'));
  if (!response.ok) {
    throw new ApiRequestError(
      `HTTP_${response.status}`,
      `Không thể xuất CSV (HTTP ${response.status}).`,
      response.status,
    );
  }
  return response.text();
}

/**
 * Tạo tệp tải xuống trực tiếp phía trình duyệt từ chuỗi JSON / CSV / Markdown.
 */
export function triggerBrowserDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

/**
 * Tổng hợp báo cáo Markdown thực nghiệm từ số liệu Metrics & Tarjan SCC thực tế của repo.
 */
export function buildMarkdownMetricsReport(
  repoName: string,
  metrics: MetricsResponse,
  cycles: CyclesResponse,
): string {
  const { summary } = metrics;
  const lines: string[] = [
    `# CodeAtlas Architectural Metrics Report — ${repoName}`,
    '',
    `- **Repository ID:** \`${summary.repoId}\``,
    `- **Indexed At:** ${summary.indexedAt}`,
    `- **Total Files:** ${summary.totalFiles}`,
    `- **Total Symbols:** ${summary.totalSymbols}`,
    `- **Total Nodes / Edges:** ${summary.totalNodes} / ${summary.totalEdges}`,
    `- **Graph Density:** ${summary.density.toFixed(6)}`,
    `- **Average Degree:** ${summary.avgDegree.toFixed(2)}`,
    `- **Tarjan SCC Cycles:** ${summary.cycleCount} (Largest size: ${summary.largestCycleSize})`,
    '',
    '## Pipeline Timings (ms)',
    '',
    '| Stage | Duration (ms) |',
    '| :--- | ---: |',
    `| Scan | ${summary.timingsMs.scan.toFixed(2)} |`,
    `| Parse (Tree-sitter WASM) | ${summary.timingsMs.parse.toFixed(2)} |`,
    `| Graph Build | ${summary.timingsMs.graphBuild.toFixed(2)} |`,
    `| Algorithms (Tarjan SCC + PageRank) | ${summary.timingsMs.algorithms.toFixed(2)} |`,
    `| Persist (SQLite) | ${summary.timingsMs.persist.toFixed(2)} |`,
    `| **Total** | **${summary.timingsMs.total.toFixed(2)}** |`,
    '',
    '## Top 10 PageRank Architectural Hubs',
    '',
    '| Rank | Name | Kind | File Path | PageRank | Fan-In | Fan-Out |',
    '| :---: | :--- | :--- | :--- | ---: | ---: | ---: |',
    ...summary.topRankedNodes.slice(0, 10).map(
      (node, index) =>
        `| ${index + 1} | \`${node.name}\` | ${node.kind} | \`${node.filePath}\` | ${node.pageRank.toFixed(6)} | ${node.inDegree} | ${node.outDegree} |`,
    ),
    '',
    '## Detected Circular Dependencies (Tarjan SCC)',
    '',
  ];

  const cycleClusters: SccCluster[] = cycles.clusters.filter((c) => c.isCycle);
  if (cycleClusters.length === 0) {
    lines.push('Không phát hiện phụ thuộc vòng nào (`cycleCount = 0`).');
  } else {
    lines.push('| Cluster ID | Nodes | Internal Edges | Files |');
    lines.push('| :--- | ---: | ---: | :--- |');
    for (const cluster of cycleClusters) {
      lines.push(
        `| \`${cluster.id}\` | ${cluster.size} | ${cluster.internalEdgeCount} | ${cluster.filePaths.map((f) => `\`${f}\``).join(', ')} |`,
      );
    }
  }

  lines.push('');
  return lines.join('\n');
}

export function getRetrievalProviders(): Promise<RetrievalProvidersResponse> {
  return requestJson<RetrievalProvidersResponse>('/api/retrieval/providers');
}

export function getRetrievalStatus(repoId: string): Promise<RetrievalStatusResponse> {
  const encodedRepo = encodeURIComponent(repoId);
  return requestJson<RetrievalStatusResponse>(`/api/repos/${encodedRepo}/retrieval/status`);
}

export function buildRetrievalIndex(
  repoId: string,
  payload: RetrievalIndexRequest = {},
): Promise<RetrievalIndexResponse> {
  const encodedRepo = encodeURIComponent(repoId);
  return requestJson<RetrievalIndexResponse>(`/api/repos/${encodedRepo}/retrieval/index`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function runRetrievalAblation(
  repoId: string,
  payload: AblationQueryRequest,
): Promise<AblationQueryResponse> {
  const encodedRepo = encodeURIComponent(repoId);
  return requestJson<AblationQueryResponse>(`/api/repos/${encodedRepo}/retrieval/ablation`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function runRetrievalQuery(
  repoId: string,
  payload: RetrievalQueryRequest,
): Promise<RetrievalQueryResponse> {
  const encodedRepo = encodeURIComponent(repoId);
  return requestJson<RetrievalQueryResponse>(`/api/repos/${encodedRepo}/retrieval/query`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function triggerIncrementalReindex(
  repoId: string,
  payload: IncrementalReindexRequest = {},
): Promise<IncrementalReindexResponse> {
  const encodedRepo = encodeURIComponent(repoId);
  return requestJson<IncrementalReindexResponse>(
    `/api/repos/${encodedRepo}/reindex/incremental`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
}

export function listBenchmarkRuns(repoId?: string): Promise<BenchmarkRunsListResponse> {
  const qs = repoId ? `?repoId=${encodeURIComponent(repoId)}` : '';
  return requestJson<BenchmarkRunsListResponse>(`/api/benchmarks/runs${qs}`);
}

export function getBenchmarkRun(runId: string): Promise<RunBenchmarkResponse> {
  const encodedRun = encodeURIComponent(runId);
  return requestJson<RunBenchmarkResponse>(`/api/benchmarks/runs/${encodedRun}`);
}

export function runBenchmarkSuite(payload: RunBenchmarkRequest): Promise<RunBenchmarkResponse> {
  return requestJson<RunBenchmarkResponse>('/api/benchmarks/run', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function exportBenchmarkRun(
  runId: string,
  format: BenchmarkExportFormat,
): Promise<{ content: string; contentType: string; extension: string }> {
  const encodedRun = encodeURIComponent(runId);
  const url = `/api/benchmarks/runs/${encodedRun}/export?format=${encodeURIComponent(format)}`;
  const response = await fetch(url);
  const contentType = response.headers.get('content-type') ?? 'text/plain;charset=utf-8';
  const text = await response.text();

  if (!response.ok) {
    try {
      const parsed = JSON.parse(text) as Partial<ApiErrorResponse>;
      if (parsed.error && typeof parsed.error.message === 'string') {
        throw new ApiRequestError(
          parsed.error.code || `HTTP_${response.status}`,
          parsed.error.message,
          response.status,
          parsed.error.details,
        );
      }
    } catch (err) {
      if (err instanceof ApiRequestError) throw err;
    }
    throw new ApiRequestError(
      `HTTP_${response.status}`,
      text.trim() || `Không thể xuất benchmark (${format.toUpperCase()}).`,
      response.status,
    );
  }

  const extMap: Record<BenchmarkExportFormat, string> = {
    json: 'json',
    csv: 'csv',
    markdown: 'md',
    latex: 'tex',
  };

  return {
    content: text,
    contentType,
    extension: extMap[format],
  };
}
