import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { serve, type ServerType } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { analyzeImpact, buildAbstractionGraph } from '../graph/index.js';
import {
  GitHubSourceError,
  GitHubSourceManager,
  IncrementalUpdater,
  IndexPipeline,
  IndexPipelineError,
  RetrievalService,
  RetrievalServiceError,
} from '../indexer/index.js';
import { EmbeddingProviderError } from '../retrieval/index.js';
import { SqliteGraphStore } from '../storage/index.js';
import type {
  AblationQueryRequest,
  AbstractionGraphResponse,
  AbstractionMode,
  ApiErrorResponse,
  BenchmarkExportFormat,
  BenchmarkRunnerAdapter,
  BenchmarkRunsListResponse,
  BenchmarkScalePreset,
  BenchmarkSuiteType,
  CyclesResponse,
  EdgeKind,
  EmbeddingProviderId,
  GraphEdge,
  GraphNode,
  GraphViewLevel,
  GraphViewNode,
  GraphViewResponse,
  HealthResponse,
  ImpactDirection,
  ImpactRequest,
  ImpactResponse,
  IncrementalReindexRequest,
  IndexGitHubRequest,
  IndexLocalRequest,
  MetricsExportResponse,
  MetricsResponse,
  NodeMetrics,
  ReposListResponse,
  RetrievalIndexRequest,
  RetrievalMode,
  RetrievalProvidersResponse,
  RetrievalQueryRequest,
  RunBenchmarkRequest,
  RunBenchmarkResponse,
  SupportedLanguage,
} from '../types/index.js';
import { formatMetricsCsv, formatMetricsMarkdownReport } from './exportFormatter.js';

const API_VERSION = '0.4.0';
const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 4173;
const DEFAULT_GRAPH_LIMIT = 1000;
const MAX_GRAPH_LIMIT = 5000;

const VALID_LEVELS = new Set<GraphViewLevel>(['file', 'symbol', 'all']);
const VALID_LANGUAGES = new Set<SupportedLanguage>(['typescript', 'javascript', 'python']);
const VALID_EDGE_KINDS = new Set<EdgeKind>([
  'IMPORTS',
  'DEFINES',
  'CALLS',
  'EXTENDS',
  'IMPLEMENTS',
]);
const VALID_DIRECTIONS = new Set<ImpactDirection>(['upstream', 'downstream', 'both']);
const VALID_RETRIEVAL_MODES = new Set<RetrievalMode>([
  'bm25',
  'vector',
  'hybrid',
  'graph-augmented',
]);
const VALID_EMBEDDING_PROVIDERS = new Set<EmbeddingProviderId>([
  'local-onnx',
  'hashed-ngram',
  'openai',
  'gemini',
]);
const VALID_SYNTHESIS_PROVIDERS = new Set<'gemini' | 'openai'>(['gemini', 'openai']);
const VALID_INCREMENTAL_MODES = new Set(['auto', 'git-diff', 'hash-diff']);
const VALID_BENCHMARK_SUITES = new Set<BenchmarkSuiteType>([
  'performance',
  'incremental',
  'git-cochange',
  'swebench-sample',
  'abstraction',
]);
const VALID_ABSTRACTION_MODES = new Set<AbstractionMode>(['directory', 'community']);
const VALID_BENCHMARK_PRESETS = new Set<BenchmarkScalePreset>(['quick', 'standard']);
const VALID_BENCHMARK_FORMATS = new Set<BenchmarkExportFormat>([
  'json',
  'csv',
  'markdown',
  'latex',
]);

const ALLOWED_CORS_ORIGINS = new Set([
  'http://127.0.0.1:5173',
  'http://localhost:5173',
  'http://127.0.0.1:4173',
  'http://localhost:4173',
]);

/** Tùy chọn khởi tạo Hono REST API app. */
export interface CreateApiAppOptions {
  store: SqliteGraphStore;
  pipeline?: IndexPipeline;
  githubManager?: GitHubSourceManager;
  retrievalService?: RetrievalService;
  incrementalUpdater?: IncrementalUpdater;
  benchmarkRunner?: BenchmarkRunnerAdapter;
  staticDir?: string;
}

/** Tùy chọn khởi chạy HTTP server hoàn chỉnh qua `@hono/node-server`. */
export interface StartServerOptions {
  port?: number;
  host?: string;
  dbPath?: string;
  staticDir?: string;
  benchmarkRunner?:
    | BenchmarkRunnerAdapter
    | ((store: SqliteGraphStore) => BenchmarkRunnerAdapter);
}

/** Handle điều khiển vòng đời HTTP server đang chạy. */
export interface RunningCodeAtlasServer {
  app: Hono;
  server: ServerType;
  store: SqliteGraphStore;
  pipeline: IndexPipeline;
  githubManager: GitHubSourceManager;
  retrievalService: RetrievalService;
  incrementalUpdater: IncrementalUpdater;
  host: string;
  port: number;
  url: string;
  close: () => Promise<void>;
}

function jsonError(
  c: Context,
  status: 400 | 404 | 500 | 501 | 502,
  code: string,
  message: string,
  details?: unknown,
) {
  const payload: ApiErrorResponse = {
    error: {
      code,
      message,
      ...(details !== undefined ? { details } : {}),
    },
  };
  return c.json(payload, status);
}

function safeDecodeParam(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function sanitizeDownloadFilename(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]+/g, '_') || 'codeatlas';
}

function parseEdgeKindsQuery(c: Context): { kinds?: EdgeKind[]; error?: string } {
  const rawValues = c.req.queries('edgeKinds') ?? [];
  const single = c.req.query('edgeKinds');
  const tokens: string[] = [];

  if (rawValues.length > 0) {
    for (const value of rawValues) {
      for (const part of value.split(',')) {
        const trimmed = part.trim();
        if (trimmed) {
          tokens.push(trimmed);
        }
      }
    }
  } else if (single) {
    for (const part of single.split(',')) {
      const trimmed = part.trim();
      if (trimmed) {
        tokens.push(trimmed);
      }
    }
  }

  if (tokens.length === 0) {
    return {};
  }

  const uniqueKinds: EdgeKind[] = [];
  const seen = new Set<EdgeKind>();
  for (const token of tokens) {
    if (!VALID_EDGE_KINDS.has(token as EdgeKind)) {
      return { error: `Invalid edgeKind: ${token}` };
    }
    const kind = token as EdgeKind;
    if (!seen.has(kind)) {
      seen.add(kind);
      uniqueKinds.push(kind);
    }
  }
  return { kinds: uniqueKinds };
}

/**
 * Dựng bảng tra cứu nhanh `nodeId -> NodeMetrics` từ SQLite để tái sử dụng giữa các endpoint phân tích.
 */
function loadNodeMetricsMap(
  store: SqliteGraphStore,
  repoId: string,
): Map<string, NodeMetrics> {
  const metricsById = new Map<string, NodeMetrics>();
  for (const metric of store.loadNodeMetrics(repoId)) {
    metricsById.set(metric.nodeId, metric);
  }
  return metricsById;
}

/**
 * Kiểm tra sớm tham số query cho endpoint trừu tượng hóa kiến trúc trước khi truy vấn SQLite,
 * tránh chạy Louvain/Martin trên ngưỡng vô nghĩa và chuẩn hóa mã lỗi `VALIDATION_ERROR`.
 */
function parseAbstractionQuery(c: Context): {
  query?: { mode: AbstractionMode; depth: number; resolution: number };
  error?: string;
} {
  const rawMode = c.req.query('mode');
  let mode: AbstractionMode = 'directory';
  if (rawMode !== undefined) {
    const normalizedMode = rawMode.trim();
    if (!VALID_ABSTRACTION_MODES.has(normalizedMode as AbstractionMode)) {
      return {
        error: `Invalid abstraction mode: "${rawMode}". Expected "directory" or "community".`,
      };
    }
    mode = normalizedMode as AbstractionMode;
  }

  const rawDepth = c.req.query('depth');
  let depth = 2;
  if (rawDepth !== undefined) {
    const trimmedDepth = rawDepth.trim();
    const parsedDepth = trimmedDepth.length > 0 ? Number(trimmedDepth) : Number.NaN;
    if (!Number.isInteger(parsedDepth) || parsedDepth < 1 || parsedDepth > 6) {
      return {
        error: `Invalid depth: "${rawDepth}". Expected an integer between 1 and 6.`,
      };
    }
    depth = parsedDepth;
  }

  const rawResolution = c.req.query('resolution');
  let resolution = 1.0;
  if (rawResolution !== undefined) {
    const trimmedResolution = rawResolution.trim();
    const parsedResolution =
      trimmedResolution.length > 0 ? Number(trimmedResolution) : Number.NaN;
    if (
      !Number.isFinite(parsedResolution) ||
      parsedResolution < 0.1 ||
      parsedResolution > 5.0
    ) {
      return {
        error: `Invalid resolution: "${rawResolution}". Expected a finite number between 0.1 and 5.0.`,
      };
    }
    resolution = parsedResolution;
  }

  return { query: { mode, depth, resolution } };
}

/**
 * Tạo Hono application cài đặt đầy đủ 21 REST API endpoints (Phase 1–4)
 * theo chuẩn `api.ts` và tùy chọn phục vụ SPA tĩnh từ `apps/web/dist`.
 */
export function createApiApp(options: CreateApiAppOptions): Hono {
  const store = options.store;
  const githubManager = options.githubManager ?? new GitHubSourceManager();
  const retrievalService =
    options.retrievalService ?? new RetrievalService({ store });
  const incrementalUpdater =
    options.incrementalUpdater ?? new IncrementalUpdater({ store, retrievalService });
  const benchmarkRunner = options.benchmarkRunner;
  const pipeline =
    options.pipeline ??
    new IndexPipeline({
      store,
      githubManager,
      onRepoReindexed: (repoId) => retrievalService.invalidate(repoId),
    });
  const startedAt = Date.now();

  const app = new Hono();

  // CORS cho phép Web Workbench (Vite 5173 hoặc serve cùng origin) gọi API trực tiếp.
  app.use(
    '/api/*',
    cors({
      origin: (origin) => {
        if (!origin) {
          return 'http://127.0.0.1:5173';
        }
        return ALLOWED_CORS_ORIGINS.has(origin) ? origin : '';
      },
      allowMethods: ['GET', 'POST', 'OPTIONS'],
      allowHeaders: ['Content-Type'],
    }),
  );

  app.onError((err, c) => {
    if (err instanceof GitHubSourceError) {
      const status =
        err.code === 'INVALID_GITHUB_URL' || err.code === 'INVALID_BRANCH'
          ? 400
          : 502;
      return jsonError(c, status, err.code, err.message, err.details);
    }
    if (err instanceof IndexPipelineError) {
      const status =
        err.code === 'REPO_NOT_FOUND'
          ? 404
          : err.code === 'INVALID_PATH'
            ? 400
            : 500;
      return jsonError(c, status, err.code, err.message, err.details);
    }
    if (err instanceof RetrievalServiceError) {
      const status =
        err.code === 'REPO_NOT_FOUND'
          ? 404
          : err.code === 'INVALID_QUERY' || err.code === 'INVALID_REQUEST'
            ? 400
            : 500;
      return jsonError(c, status, err.code, err.message, err.details);
    }
    if (err instanceof EmbeddingProviderError) {
      if (
        err.code === 'MISSING_API_KEY' ||
        err.code === 'INVALID_CONFIG' ||
        err.code === 'INVALID_SYNTHESIS_CONFIG'
      ) {
        return jsonError(c, 400, err.code, err.message);
      }
      return jsonError(c, 502, err.code, err.message, {
        fallbackProvider: 'hashed-ngram',
        suggestion:
          'You can switch embedding provider to "hashed-ngram" for 100% offline deterministic embeddings.',
      });
    }
    const message = err instanceof Error ? err.message : 'Internal server error';
    return jsonError(c, 500, 'INTERNAL_ERROR', message);
  });

  // 1. GET /api/health
  app.get('/api/health', (c) => {
    const payload: HealthResponse = {
      status: 'ok',
      version: API_VERSION,
      uptimeMs: Math.max(0, Date.now() - startedAt),
      runtime: `node-${process.version}`,
      sqlite: store.isOpen(),
      timestamp: new Date().toISOString(),
    };
    return c.json(payload);
  });

  // 2. GET /api/repos
  app.get('/api/repos', (c) => {
    const payload: ReposListResponse = {
      repos: store.listRepos(),
    };
    return c.json(payload);
  });

  // 3. POST /api/index/local
  app.post('/api/index/local', async (c) => {
    let body: Partial<IndexLocalRequest>;
    try {
      body = (await c.req.json()) as Partial<IndexLocalRequest>;
    } catch {
      return jsonError(c, 400, 'INVALID_JSON', 'Request body must be valid JSON.');
    }

    if (!body || typeof body.path !== 'string' || body.path.trim().length === 0) {
      return jsonError(
        c,
        400,
        'INVALID_PATH',
        'Field "path" must be a non-empty directory path.',
      );
    }

    const resolvedPath = resolve(body.path.trim());
    if (!existsSync(resolvedPath)) {
      return jsonError(
        c,
        400,
        'INVALID_PATH',
        `Directory does not exist: ${resolvedPath}`,
        { path: resolvedPath },
      );
    }
    try {
      if (!statSync(resolvedPath).isDirectory()) {
        return jsonError(
          c,
          400,
          'INVALID_PATH',
          `Path is not a directory: ${resolvedPath}`,
          { path: resolvedPath },
        );
      }
    } catch {
      return jsonError(
        c,
        400,
        'INVALID_PATH',
        `Cannot access directory: ${resolvedPath}`,
        { path: resolvedPath },
      );
    }

    const result = await pipeline.indexLocal({
      path: resolvedPath,
      name: typeof body.name === 'string' ? body.name : undefined,
      forceReindex: Boolean(body.forceReindex),
      includeTests: body.includeTests !== undefined ? Boolean(body.includeTests) : true,
    });
    return c.json(result);
  });

  // 4. POST /api/index/github
  app.post('/api/index/github', async (c) => {
    let body: Partial<IndexGitHubRequest>;
    try {
      body = (await c.req.json()) as Partial<IndexGitHubRequest>;
    } catch {
      return jsonError(c, 400, 'INVALID_JSON', 'Request body must be valid JSON.');
    }

    if (!body || typeof body.repoUrl !== 'string' || body.repoUrl.trim().length === 0) {
      return jsonError(
        c,
        400,
        'INVALID_GITHUB_URL',
        'Field "repoUrl" must be a valid public GitHub HTTPS URL.',
      );
    }

    try {
      GitHubSourceManager.validateRepoUrl(body.repoUrl);
      if (body.branch !== undefined) {
        if (typeof body.branch !== 'string') {
          return jsonError(c, 400, 'INVALID_BRANCH', 'Field "branch" must be a string.');
        }
        if (body.branch.trim().length > 0) {
          GitHubSourceManager.validateBranchName(body.branch);
        }
      }
    } catch (error) {
      if (error instanceof GitHubSourceError) {
        return jsonError(c, 400, error.code, error.message, error.details);
      }
      throw error;
    }

    const result = await pipeline.indexGitHub({
      repoUrl: body.repoUrl.trim(),
      branch:
        typeof body.branch === 'string' && body.branch.trim().length > 0
          ? body.branch.trim()
          : undefined,
      name: typeof body.name === 'string' ? body.name : undefined,
      forceReindex: Boolean(body.forceReindex),
    });
    return c.json(result);
  });

  // 5. GET /api/repos/:repoId/graph
  app.get('/api/repos/:repoId/graph', (c) => {
    const repoId = c.req.param('repoId');
    const graph = store.loadGraph(repoId);
    if (!graph) {
      return jsonError(c, 404, 'REPO_NOT_FOUND', `Repository not found: ${repoId}`);
    }

    const rawLevel = c.req.query('level') ?? 'all';
    if (!VALID_LEVELS.has(rawLevel as GraphViewLevel)) {
      return jsonError(c, 400, 'INVALID_QUERY', `Invalid level: ${rawLevel}`);
    }
    const level = rawLevel as GraphViewLevel;

    const rawLanguage = c.req.query('language');
    if (rawLanguage && !VALID_LANGUAGES.has(rawLanguage as SupportedLanguage)) {
      return jsonError(c, 400, 'INVALID_QUERY', `Invalid language: ${rawLanguage}`);
    }
    const language = rawLanguage as SupportedLanguage | undefined;

    const parsedEdgeKinds = parseEdgeKindsQuery(c);
    if (parsedEdgeKinds.error) {
      return jsonError(c, 400, 'INVALID_QUERY', parsedEdgeKinds.error);
    }

    const focusNodeId = c.req.query('focusNodeId')?.trim() || undefined;
    const rawDepth = c.req.query('depth');
    let depth: number | undefined;
    if (rawDepth !== undefined && rawDepth !== '') {
      const parsedDepth = Number(rawDepth);
      if (!Number.isInteger(parsedDepth) || parsedDepth < 0) {
        return jsonError(c, 400, 'INVALID_QUERY', `Invalid depth: ${rawDepth}`);
      }
      depth = parsedDepth;
    } else if (focusNodeId) {
      depth = 2;
    }

    const rawLimit = c.req.query('limit');
    let limit = DEFAULT_GRAPH_LIMIT;
    if (rawLimit !== undefined && rawLimit !== '') {
      const parsedLimit = Number(rawLimit);
      if (!Number.isInteger(parsedLimit) || parsedLimit <= 0) {
        return jsonError(c, 400, 'INVALID_QUERY', `Invalid limit: ${rawLimit}`);
      }
      limit = Math.min(parsedLimit, MAX_GRAPH_LIMIT);
    }

    const search = c.req.query('search')?.trim().toLowerCase() || undefined;

    const totalNodesInRepo = graph.getAllNodes().length;
    const totalEdgesInRepo = graph.getAllEdges().length;

    const sub = graph.subgraph({
      level,
      language,
      edgeKinds: parsedEdgeKinds.kinds,
      focusNodeId,
      depth,
    });

    const metricsById = loadNodeMetricsMap(store, repoId);

    let nodes = sub.getAllNodes();
    if (search) {
      nodes = nodes.filter(
        (node) =>
          node.name.toLowerCase().includes(search) ||
          node.qualifiedName.toLowerCase().includes(search) ||
          node.filePath.toLowerCase().includes(search) ||
          node.id.toLowerCase().includes(search),
      );
    }

    let truncated = false;
    if (nodes.length > limit) {
      truncated = true;
      // Khi vượt ngưỡng hiển thị WebGL, ưu tiên giữ node focus và các node có PageRank cao nhất.
      nodes = [...nodes]
        .sort((a, b) => {
          if (focusNodeId && a.id === focusNodeId) return -1;
          if (focusNodeId && b.id === focusNodeId) return 1;
          const prDiff =
            (metricsById.get(b.id)?.pageRank ?? 0) -
            (metricsById.get(a.id)?.pageRank ?? 0);
          return prDiff !== 0 ? prDiff : a.id.localeCompare(b.id);
        })
        .slice(0, limit);
    }

    const keptNodeIds = new Set(nodes.map((node) => node.id));
    const edges = sub
      .getAllEdges()
      .filter((edge) => keptNodeIds.has(edge.source) && keptNodeIds.has(edge.target));

    const viewNodes: GraphViewNode[] = nodes.map((node) => ({
      ...node,
      metrics: metricsById.get(node.id),
    }));

    const payload: GraphViewResponse = {
      repoId,
      level,
      nodes: viewNodes,
      edges,
      totalNodesInRepo,
      totalEdgesInRepo,
      truncated,
    };
    return c.json(payload);
  });

  // 6. GET /api/repos/:repoId/node/:encodedNodeId
  app.get('/api/repos/:repoId/node/:encodedNodeId', (c) => {
    const repoId = c.req.param('repoId');
    if (!store.getRepo(repoId)) {
      return jsonError(c, 404, 'REPO_NOT_FOUND', `Repository not found: ${repoId}`);
    }

    const nodeId = safeDecodeParam(c.req.param('encodedNodeId'));
    const detail = store.getNodeDetail(repoId, nodeId);
    if (!detail) {
      return jsonError(c, 404, 'NODE_NOT_FOUND', `Node not found: ${nodeId}`);
    }
    return c.json(detail);
  });

  // 7. POST /api/repos/:repoId/impact
  app.post('/api/repos/:repoId/impact', async (c) => {
    const repoId = c.req.param('repoId');
    const graph = store.loadGraph(repoId);
    if (!graph) {
      return jsonError(c, 404, 'REPO_NOT_FOUND', `Repository not found: ${repoId}`);
    }

    let body: Partial<ImpactRequest>;
    try {
      body = (await c.req.json()) as Partial<ImpactRequest>;
    } catch {
      return jsonError(c, 400, 'INVALID_JSON', 'Request body must be valid JSON.');
    }

    if (
      !body ||
      typeof body.targetNodeId !== 'string' ||
      body.targetNodeId.trim().length === 0
    ) {
      return jsonError(
        c,
        400,
        'INVALID_REQUEST',
        'Field "targetNodeId" is required.',
      );
    }

    const direction = body.direction ?? 'upstream';
    if (!VALID_DIRECTIONS.has(direction)) {
      return jsonError(
        c,
        400,
        'INVALID_REQUEST',
        `Invalid impact direction: ${direction}`,
      );
    }

    if (
      body.maxDepth !== undefined &&
      (typeof body.maxDepth !== 'number' ||
        !Number.isInteger(body.maxDepth) ||
        body.maxDepth < 1 ||
        body.maxDepth > 20)
    ) {
      return jsonError(
        c,
        400,
        'INVALID_REQUEST',
        'Field "maxDepth" must be an integer between 1 and 20.',
      );
    }

    if (
      body.minWeight !== undefined &&
      (typeof body.minWeight !== 'number' ||
        Number.isNaN(body.minWeight) ||
        body.minWeight < 0)
    ) {
      return jsonError(
        c,
        400,
        'INVALID_REQUEST',
        'Field "minWeight" must be a non-negative number.',
      );
    }

    if (body.edgeKinds !== undefined) {
      if (
        !Array.isArray(body.edgeKinds) ||
        body.edgeKinds.some((kind) => !VALID_EDGE_KINDS.has(kind))
      ) {
        return jsonError(
          c,
          400,
          'INVALID_REQUEST',
          'Field "edgeKinds" contains an invalid EdgeKind.',
        );
      }
    }

    const targetNodeId = body.targetNodeId.trim();
    if (!graph.hasNode(targetNodeId)) {
      return jsonError(
        c,
        404,
        'NODE_NOT_FOUND',
        `Target node not found in repository: ${targetNodeId}`,
      );
    }

    const result = analyzeImpact(graph, {
      targetNodeId,
      direction,
      maxDepth: body.maxDepth ?? 3,
      edgeKinds: body.edgeKinds,
      minWeight: body.minWeight ?? 0,
    });

    const nodesById: Record<string, GraphNode> = {};
    const targetNode = graph.getNode(targetNodeId);
    if (targetNode) {
      nodesById[targetNode.id] = targetNode;
    }
    for (const impacted of result.impacted) {
      const impactedNode = graph.getNode(impacted.nodeId);
      if (impactedNode) {
        nodesById[impactedNode.id] = impactedNode;
      }
      for (const pathNodeId of impacted.path) {
        const pathNode = graph.getNode(pathNodeId);
        if (pathNode) {
          nodesById[pathNode.id] = pathNode;
        }
      }
    }

    const payload: ImpactResponse = {
      repoId,
      result,
      nodesById,
    };
    return c.json(payload);
  });

  // 8. GET /api/repos/:repoId/cycles
  app.get('/api/repos/:repoId/cycles', (c) => {
    const repoId = c.req.param('repoId');
    const graph = store.loadGraph(repoId);
    if (!graph) {
      return jsonError(c, 404, 'REPO_NOT_FOUND', `Repository not found: ${repoId}`);
    }

    const rawLevel = c.req.query('level') ?? 'all';
    if (!VALID_LEVELS.has(rawLevel as GraphViewLevel)) {
      return jsonError(c, 400, 'INVALID_QUERY', `Invalid level: ${rawLevel}`);
    }
    const level = rawLevel as GraphViewLevel;

    const storedClusters = store.loadCycles(repoId, level);
    const clusters = storedClusters.map(({ level: _level, ...cluster }) => cluster);

    const nodesById: Record<string, GraphNode> = {};
    const clusterSets: Array<Set<string>> = [];
    for (const cluster of clusters) {
      const memberSet = new Set(cluster.nodeIds);
      clusterSets.push(memberSet);
      for (const nodeId of cluster.nodeIds) {
        const node = graph.getNode(nodeId);
        if (node) {
          nodesById[node.id] = node;
        }
      }
    }

    const internalEdges: GraphEdge[] = [];
    for (const edge of graph.getAllEdges()) {
      const belongsToSameCycle = clusterSets.some(
        (members) => members.has(edge.source) && members.has(edge.target),
      );
      if (belongsToSameCycle) {
        internalEdges.push(edge);
      }
    }

    const payload: CyclesResponse = {
      repoId,
      totalCycles: clusters.length,
      clusters,
      nodesById,
      internalEdges,
    };
    return c.json(payload);
  });

  // 9. GET /api/repos/:repoId/metrics
  app.get('/api/repos/:repoId/metrics', (c) => {
    const repoId = c.req.param('repoId');
    const summary = store.loadSummary(repoId);
    if (!summary) {
      return jsonError(c, 404, 'REPO_NOT_FOUND', `Repository not found: ${repoId}`);
    }

    const nodeMetrics = store.loadNodeMetrics(repoId);
    const payload: MetricsResponse = {
      repoId,
      summary,
      nodeMetrics,
    };
    return c.json(payload);
  });

  // 10. GET /api/repos/:repoId/metrics/export
  app.get('/api/repos/:repoId/metrics/export', (c) => {
    const repoId = c.req.param('repoId');
    const repo = store.getRepo(repoId);
    const summary = store.loadSummary(repoId);
    const graph = store.loadGraph(repoId);
    if (!repo || !summary || !graph) {
      return jsonError(c, 404, 'REPO_NOT_FOUND', `Repository not found: ${repoId}`);
    }

    const format = (c.req.query('format') ?? 'json').toLowerCase();
    if (format !== 'json' && format !== 'csv' && format !== 'markdown') {
      return jsonError(
        c,
        400,
        'INVALID_FORMAT',
        `Unsupported export format: ${format}. Expected json, csv, or markdown.`,
      );
    }

    const nodeMetrics = store.loadNodeMetrics(repoId);
    const cycles = store
      .loadCycles(repoId)
      .map(({ level: _level, ...cluster }) => cluster);

    if (format === 'json') {
      const payload: MetricsExportResponse = {
        repoId,
        exportedAt: new Date().toISOString(),
        summary,
        nodeMetrics,
        cycles,
      };
      return c.json(payload);
    }

    const nodesById = new Map<string, GraphNode>();
    for (const node of graph.getAllNodes()) {
      nodesById.set(node.id, node);
    }
    const safeName = sanitizeDownloadFilename(repoId);

    if (format === 'csv') {
      const csv = formatMetricsCsv(nodeMetrics, nodesById);
      return c.text(csv, 200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${safeName}-metrics.csv"`,
      });
    }

    const markdown = formatMetricsMarkdownReport({
      repo,
      summary,
      cycles,
      nodesById,
    });
    return c.text(markdown, 200, {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Content-Disposition': `attachment; filename="${safeName}-report.md"`,
    });
  });

  // 11. GET /api/retrieval/providers
  app.get('/api/retrieval/providers', async (c) => {
    const providers = await retrievalService.listProviders();
    const payload: RetrievalProvidersResponse = { providers };
    return c.json(payload);
  });

  // 12. GET /api/repos/:repoId/retrieval/status
  app.get('/api/repos/:repoId/retrieval/status', async (c) => {
    const repoId = c.req.param('repoId');
    const status = await retrievalService.getStatus(repoId);
    return c.json(status);
  });

  // 13. POST /api/repos/:repoId/retrieval/index
  app.post('/api/repos/:repoId/retrieval/index', async (c) => {
    const repoId = c.req.param('repoId');
    let body: Partial<RetrievalIndexRequest> = {};
    const rawBody = await c.req.text();
    if (rawBody.trim().length > 0) {
      try {
        body = JSON.parse(rawBody) as Partial<RetrievalIndexRequest>;
      } catch {
        return jsonError(c, 400, 'INVALID_JSON', 'Request body must be valid JSON.');
      }
    }

    if (
      body.provider !== undefined &&
      !VALID_EMBEDDING_PROVIDERS.has(body.provider)
    ) {
      return jsonError(
        c,
        400,
        'INVALID_REQUEST',
        `Invalid embedding provider: ${String(body.provider)}`,
      );
    }

    if (
      body.hnswM !== undefined &&
      (typeof body.hnswM !== 'number' ||
        !Number.isInteger(body.hnswM) ||
        body.hnswM < 2 ||
        body.hnswM > 128)
    ) {
      return jsonError(
        c,
        400,
        'INVALID_REQUEST',
        'Field "hnswM" must be an integer between 2 and 128.',
      );
    }

    if (
      body.hnswEfConstruction !== undefined &&
      (typeof body.hnswEfConstruction !== 'number' ||
        !Number.isInteger(body.hnswEfConstruction) ||
        body.hnswEfConstruction < 8 ||
        body.hnswEfConstruction > 1024)
    ) {
      return jsonError(
        c,
        400,
        'INVALID_REQUEST',
        'Field "hnswEfConstruction" must be an integer between 8 and 1024.',
      );
    }

    const result = await retrievalService.buildIndex(repoId, {
      provider: body.provider,
      model: typeof body.model === 'string' ? body.model.trim() || undefined : undefined,
      apiKey: typeof body.apiKey === 'string' ? body.apiKey.trim() || undefined : undefined,
      apiBaseUrl:
        typeof body.apiBaseUrl === 'string'
          ? body.apiBaseUrl.trim() || undefined
          : undefined,
      forceRebuild: Boolean(body.forceRebuild),
      hnswM: body.hnswM,
      hnswEfConstruction: body.hnswEfConstruction,
    });
    return c.json(result);
  });

  // 14. POST /api/repos/:repoId/retrieval/ablation
  app.post('/api/repos/:repoId/retrieval/ablation', async (c) => {
    const repoId = c.req.param('repoId');
    let body: Partial<AblationQueryRequest>;
    try {
      body = (await c.req.json()) as Partial<AblationQueryRequest>;
    } catch {
      return jsonError(c, 400, 'INVALID_JSON', 'Request body must be valid JSON.');
    }

    if (!body || typeof body.query !== 'string' || body.query.trim().length === 0) {
      return jsonError(
        c,
        400,
        'INVALID_QUERY',
        'Field "query" must be a non-empty string.',
      );
    }

    if (
      body.provider !== undefined &&
      !VALID_EMBEDDING_PROVIDERS.has(body.provider)
    ) {
      return jsonError(
        c,
        400,
        'INVALID_REQUEST',
        `Invalid embedding provider: ${String(body.provider)}`,
      );
    }

    if (body.modes !== undefined) {
      if (
        !Array.isArray(body.modes) ||
        body.modes.length === 0 ||
        body.modes.some((m) => !VALID_RETRIEVAL_MODES.has(m))
      ) {
        return jsonError(
          c,
          400,
          'INVALID_REQUEST',
          'Field "modes" must be a non-empty array of valid retrieval modes.',
        );
      }
    }

    if (
      body.topK !== undefined &&
      (typeof body.topK !== 'number' ||
        !Number.isInteger(body.topK) ||
        body.topK < 1 ||
        body.topK > 100)
    ) {
      return jsonError(
        c,
        400,
        'INVALID_REQUEST',
        'Field "topK" must be an integer between 1 and 100.',
      );
    }

    if (
      body.maxHops !== undefined &&
      (typeof body.maxHops !== 'number' ||
        !Number.isInteger(body.maxHops) ||
        body.maxHops < 1 ||
        body.maxHops > 5)
    ) {
      return jsonError(
        c,
        400,
        'INVALID_REQUEST',
        'Field "maxHops" must be an integer between 1 and 5.',
      );
    }

    if (
      body.graphAlpha !== undefined &&
      (typeof body.graphAlpha !== 'number' ||
        Number.isNaN(body.graphAlpha) ||
        body.graphAlpha < 0 ||
        body.graphAlpha > 1)
    ) {
      return jsonError(
        c,
        400,
        'INVALID_REQUEST',
        'Field "graphAlpha" must be a number between 0 and 1.',
      );
    }

    const result = await retrievalService.runAblation(repoId, {
      ...body,
      query: body.query.trim(),
    });
    return c.json(result);
  });

  // 15. POST /api/repos/:repoId/retrieval/query
  app.post('/api/repos/:repoId/retrieval/query', async (c) => {
    const repoId = c.req.param('repoId');
    let body: Partial<RetrievalQueryRequest>;
    try {
      body = (await c.req.json()) as Partial<RetrievalQueryRequest>;
    } catch {
      return jsonError(c, 400, 'INVALID_JSON', 'Request body must be valid JSON.');
    }

    if (!body || typeof body.query !== 'string' || body.query.trim().length === 0) {
      return jsonError(
        c,
        400,
        'INVALID_QUERY',
        'Field "query" must be a non-empty string.',
      );
    }

    if (body.mode !== undefined && !VALID_RETRIEVAL_MODES.has(body.mode)) {
      return jsonError(
        c,
        400,
        'INVALID_REQUEST',
        `Invalid retrieval mode: ${String(body.mode)}`,
      );
    }

    if (
      body.provider !== undefined &&
      !VALID_EMBEDDING_PROVIDERS.has(body.provider)
    ) {
      return jsonError(
        c,
        400,
        'INVALID_REQUEST',
        `Invalid embedding provider: ${String(body.provider)}`,
      );
    }

    if (
      body.topK !== undefined &&
      (typeof body.topK !== 'number' ||
        !Number.isInteger(body.topK) ||
        body.topK < 1 ||
        body.topK > 100)
    ) {
      return jsonError(
        c,
        400,
        'INVALID_REQUEST',
        'Field "topK" must be an integer between 1 and 100.',
      );
    }

    if (body.synthesize !== undefined) {
      if (
        !body.synthesize ||
        typeof body.synthesize !== 'object' ||
        !VALID_SYNTHESIS_PROVIDERS.has(body.synthesize.provider)
      ) {
        return jsonError(
          c,
          400,
          'INVALID_SYNTHESIS_CONFIG',
          'Field "synthesize.provider" must be "gemini" or "openai".',
        );
      }
      if (
        typeof body.synthesize.apiKey !== 'string' ||
        body.synthesize.apiKey.trim().length === 0
      ) {
        return jsonError(
          c,
          400,
          'MISSING_API_KEY',
          'Field "synthesize.apiKey" is required when GraphRAG synthesis is enabled.',
        );
      }
    }

    const result = await retrievalService.query(repoId, {
      ...body,
      query: body.query.trim(),
    });
    return c.json(result);
  });

  // 16. POST /api/repos/:repoId/reindex/incremental
  app.post('/api/repos/:repoId/reindex/incremental', async (c) => {
    const repoId = c.req.param('repoId');
    let body: Partial<IncrementalReindexRequest> = {};
    const rawBody = await c.req.text();
    if (rawBody.trim().length > 0) {
      try {
        body = JSON.parse(rawBody) as Partial<IncrementalReindexRequest>;
      } catch {
        return jsonError(c, 400, 'INVALID_JSON', 'Request body must be valid JSON.');
      }
    }

    if (
      body.mode !== undefined &&
      !VALID_INCREMENTAL_MODES.has(body.mode)
    ) {
      return jsonError(
        c,
        400,
        'INVALID_REQUEST',
        `Invalid incremental diff mode: ${String(body.mode)}`,
      );
    }

    const result = await incrementalUpdater.runIncrementalUpdate(repoId, {
      mode: body.mode,
      includeTests: body.includeTests,
      updateRetrieval: body.updateRetrieval,
    });
    return c.json(result);
  });

  // 17. GET /api/benchmarks/runs
  app.get('/api/benchmarks/runs', (c) => {
    const repoId = c.req.query('repoId')?.trim() || undefined;
    const payload: BenchmarkRunsListResponse = {
      runs: store.listBenchmarkRuns(repoId),
    };
    return c.json(payload);
  });

  // 18. GET /api/benchmarks/runs/:runId
  app.get('/api/benchmarks/runs/:runId', (c) => {
    const runId = c.req.param('runId');
    const run = store.loadBenchmarkRun(runId);
    if (!run) {
      return jsonError(
        c,
        404,
        'BENCHMARK_RUN_NOT_FOUND',
        `Benchmark run not found: ${runId}`,
      );
    }
    const payload: RunBenchmarkResponse = { run };
    return c.json(payload);
  });

  // 19. POST /api/benchmarks/run
  app.post('/api/benchmarks/run', async (c) => {
    if (!benchmarkRunner) {
      return jsonError(
        c,
        501,
        'BENCHMARK_RUNNER_UNAVAILABLE',
        'BenchmarkRunnerAdapter is not configured on this server.',
      );
    }

    let body: Partial<RunBenchmarkRequest>;
    try {
      body = (await c.req.json()) as Partial<RunBenchmarkRequest>;
    } catch {
      return jsonError(c, 400, 'INVALID_JSON', 'Request body must be valid JSON.');
    }

    if (
      !body ||
      !Array.isArray(body.suites) ||
      body.suites.length === 0 ||
      body.suites.some((s) => !VALID_BENCHMARK_SUITES.has(s))
    ) {
      return jsonError(
        c,
        400,
        'INVALID_REQUEST',
        'Field "suites" must be a non-empty array of valid BenchmarkSuiteType values.',
      );
    }

    if (
      body.provider !== undefined &&
      !VALID_EMBEDDING_PROVIDERS.has(body.provider)
    ) {
      return jsonError(
        c,
        400,
        'INVALID_REQUEST',
        `Invalid embedding provider: ${String(body.provider)}`,
      );
    }

    if (
      body.scalePreset !== undefined &&
      !VALID_BENCHMARK_PRESETS.has(body.scalePreset)
    ) {
      return jsonError(
        c,
        400,
        'INVALID_REQUEST',
        `Invalid scalePreset: ${String(body.scalePreset)}`,
      );
    }

    if (
      body.topK !== undefined &&
      (typeof body.topK !== 'number' ||
        !Number.isInteger(body.topK) ||
        body.topK < 1 ||
        body.topK > 100)
    ) {
      return jsonError(
        c,
        400,
        'INVALID_REQUEST',
        'Field "topK" must be an integer between 1 and 100.',
      );
    }

    if (
      body.maxCommits !== undefined &&
      (typeof body.maxCommits !== 'number' ||
        !Number.isInteger(body.maxCommits) ||
        body.maxCommits < 1 ||
        body.maxCommits > 500)
    ) {
      return jsonError(
        c,
        400,
        'INVALID_REQUEST',
        'Field "maxCommits" must be an integer between 1 and 500.',
      );
    }

    if (body.repoId !== undefined && !store.getRepo(body.repoId)) {
      return jsonError(
        c,
        404,
        'REPO_NOT_FOUND',
        `Repository not found: ${body.repoId}`,
      );
    }

    const run = await benchmarkRunner.run({
      ...body,
      suites: body.suites,
    });
    store.saveBenchmarkRun(run);
    const payload: RunBenchmarkResponse = { run };
    return c.json(payload);
  });

  // 20. GET /api/benchmarks/runs/:runId/export
  app.get('/api/benchmarks/runs/:runId/export', (c) => {
    const runId = c.req.param('runId');
    const format = (c.req.query('format') ?? 'json').toLowerCase();
    if (!VALID_BENCHMARK_FORMATS.has(format as BenchmarkExportFormat)) {
      return jsonError(
        c,
        400,
        'INVALID_FORMAT',
        `Unsupported export format: ${format}. Expected json, csv, markdown, or latex.`,
      );
    }

    const run = store.loadBenchmarkRun(runId);
    if (!run) {
      return jsonError(
        c,
        404,
        'BENCHMARK_RUN_NOT_FOUND',
        `Benchmark run not found: ${runId}`,
      );
    }

    const safeName = sanitizeDownloadFilename(runId);
    if (benchmarkRunner) {
      const exported = benchmarkRunner.formatExport(
        run,
        format as BenchmarkExportFormat,
      );
      return c.body(exported.content, 200, {
        'Content-Type': exported.contentType,
        'Content-Disposition': `attachment; filename="${safeName}-benchmark.${exported.extension}"`,
      });
    }

    if (format === 'json') {
      return c.body(JSON.stringify(run, null, 2), 200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="${safeName}-benchmark.json"`,
      });
    }

    return jsonError(
      c,
      501,
      'BENCHMARK_RUNNER_UNAVAILABLE',
      `BenchmarkRunnerAdapter is required to export format "${format}".`,
    );
  });

  // 21. GET /api/repos/:repoId/abstraction
  app.get('/api/repos/:repoId/abstraction', (c) => {
    const parsedQuery = parseAbstractionQuery(c);
    if (parsedQuery.error || !parsedQuery.query) {
      return jsonError(
        c,
        400,
        'VALIDATION_ERROR',
        parsedQuery.error ?? 'Invalid abstraction query parameters.',
      );
    }

    const repoId = c.req.param('repoId');
    const graph = store.loadGraph(repoId);
    if (!graph) {
      return jsonError(c, 404, 'REPO_NOT_FOUND', `Repository not found: ${repoId}`);
    }

    const metricsMap = loadNodeMetricsMap(store, repoId);
    const abstraction = buildAbstractionGraph(graph, metricsMap, {
      repoId,
      mode: parsedQuery.query.mode,
      depth: parsedQuery.query.depth,
      resolution: parsedQuery.query.resolution,
    });

    const payload: AbstractionGraphResponse = {
      ...abstraction,
      repoId,
    };
    return c.json(payload);
  });

  // Đảm bảo mọi route `/api/*` không khớp đều trả JSON ApiErrorResponse thay vì SPA HTML.
  app.all('/api/*', (c) =>
    jsonError(
      c,
      404,
      'NOT_FOUND',
      `API endpoint not found: ${c.req.method} ${c.req.path}`,
    ),
  );

  // Phục vụ tài nguyên tĩnh Web Workbench và fallback `index.html` cho client-side routing.
  if (options.staticDir) {
    const resolvedStaticDir = resolve(options.staticDir);
    if (existsSync(resolvedStaticDir)) {
      app.use('/*', serveStatic({ root: resolvedStaticDir }));

      const indexHtmlPath = join(resolvedStaticDir, 'index.html');
      app.get('*', (c) => {
        if (c.req.path.startsWith('/api')) {
          return jsonError(c, 404, 'NOT_FOUND', `API endpoint not found: ${c.req.path}`);
        }
        // Không fallback `index.html` nếu request hỏi rõ một file asset không tồn tại (.js, .css, ...).
        if (extname(c.req.path) && c.req.path !== '/index.html') {
          return c.text('Not Found', 404);
        }
        if (!existsSync(indexHtmlPath)) {
          return c.text('Web Workbench build not found', 404);
        }
        const html = readFileSync(indexHtmlPath, 'utf8');
        return c.html(html);
      });
    }
  }

  return app;
}

/**
 * Khởi tạo SQLite store, Hono app và lắng nghe HTTP server trên cổng chỉ định.
 */
export async function startServer(
  options: StartServerOptions = {},
): Promise<RunningCodeAtlasServer> {
  const host = options.host ?? DEFAULT_HOST;
  const port = options.port ?? DEFAULT_PORT;
  const store = new SqliteGraphStore(options.dbPath);
  const githubManager = new GitHubSourceManager();
  const retrievalService = new RetrievalService({ store });
  const incrementalUpdater = new IncrementalUpdater({ store, retrievalService });
  const benchmarkRunner =
    typeof options.benchmarkRunner === 'function'
      ? options.benchmarkRunner(store)
      : options.benchmarkRunner;
  const pipeline = new IndexPipeline({
    store,
    githubManager,
    onRepoReindexed: (repoId) => retrievalService.invalidate(repoId),
  });
  const app = createApiApp({
    store,
    pipeline,
    githubManager,
    retrievalService,
    incrementalUpdater,
    benchmarkRunner,
    staticDir: options.staticDir,
  });

  let boundPort = port;
  const server = await new Promise<ServerType>((resolveServer, rejectServer) => {
    let settled = false;
    const srv = serve(
      {
        fetch: app.fetch,
        hostname: host,
        port,
      },
      (info) => {
        boundPort = info.port;
        if (!settled) {
          settled = true;
          resolveServer(srv);
        }
      },
    );

    srv.once('error', (error) => {
      if (!settled) {
        settled = true;
        store.close();
        rejectServer(error);
      }
    });
  });

  return {
    app,
    server,
    store,
    pipeline,
    githubManager,
    retrievalService,
    incrementalUpdater,
    host,
    port: boundPort,
    url: `http://${host}:${boundPort}`,
    close: async () => {
      await new Promise<void>((resolveClose, rejectClose) => {
        server.close((err) => {
          if (err) {
            rejectClose(err);
            return;
          }
          resolveClose();
        });
      });
      store.close();
    },
  };
}
