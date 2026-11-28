import { mkdirSync, realpathSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CodeGraph } from '../graph/index.js';
import type {
  BenchmarkRunListItem,
  BenchmarkScalePreset,
  BenchmarkSuiteResult,
  BenchmarkSuiteType,
  CodeChunk,
  EdgeKind,
  EmbeddingProviderId,
  GraphEdge,
  GraphEdgeMetadata,
  GraphNode,
  HnswParams,
  NodeKind,
  NodeMetrics,
  NodeNeighbor,
  NodeDetailResponse,
  ParsedFileResult,
  RepoListItem,
  RepoMetricsSummary,
  RetrievalIndexMeta,
  RetrievalTimingsMs,
  SccCluster,
  SerializedGraph,
  SourceRange,
  SourceSnippet,
  SupportedLanguage,
} from '../types/index.js';

/** Mức phân tích của một cụm phụ thuộc vòng được lưu trong SQLite. */
export type StoredCycleLevel = 'file' | 'symbol' | 'all';

/** Cụm SCC mở rộng thêm metadata mức đồ thị để lọc nhanh ở API/CLI. */
export interface StoredSccCluster extends SccCluster {
  level?: StoredCycleLevel;
}

/** Siêu dữ liệu nội bộ của repository lưu kèm đường dẫn gốc và chữ ký nội dung. */
export interface StoredRepoMeta {
  repo: RepoListItem;
  rootDir: string;
  contentSignature?: string;
  includeTests: boolean;
}

/** Dữ liệu đầu vào cho thao tác lưu trọn vẹn một snapshot chỉ mục vào SQLite. */
export interface SaveIndexResultInput {
  repo: RepoListItem;
  rootDir: string;
  graph: CodeGraph | SerializedGraph;
  summary: RepoMetricsSummary;
  nodeMetrics: NodeMetrics[] | Map<string, NodeMetrics>;
  cycles: StoredSccCluster[];
  contentSignature?: string;
  includeTests?: boolean;
}

/** Bản ghi cache kết quả parse AST cho từng tệp theo `contentHash`. */
export interface FileParseCacheEntry {
  filePath: string;
  contentHash: string;
  parsed: ParsedFileResult;
}

/** Dữ liệu đầu vào khi lưu toàn bộ chỉ mục retrieval (BM25 + HNSW + chunks) vào SQLite. */
export interface SaveRetrievalIndexInput {
  meta: RetrievalIndexMeta;
  chunks: CodeChunk[];
  bm25Json: string;
  hnswBlob: Uint8Array;
}

/** Dữ liệu chỉ mục retrieval đầy đủ đọc lại từ SQLite để khôi phục `RetrievalEngine`. */
export interface LoadedRetrievalIndexData {
  meta: RetrievalIndexMeta;
  chunks: CodeChunk[];
  bm25Json: string;
  hnswBlob: Uint8Array;
}

/** Mục vector embedding lưu vào `embedding_cache` theo khóa `(chunkHash, providerId, modelId)`. */
export interface EmbeddingCacheEntry {
  chunkHash: string;
  vector: Float32Array;
}

/** Dữ liệu đầu vào cho cập nhật chênh lệch nguyên tử (Incremental Graph Delta). */
export interface ApplyIncrementalGraphDeltaInput {
  repo: RepoListItem;
  summary: RepoMetricsSummary;
  contentSignature: string;
  includeTests: boolean;
  removedNodeIds: string[];
  upsertedNodes: GraphNode[];
  removedEdgeIds: string[];
  upsertedEdges: GraphEdge[];
  nodeMetrics: NodeMetrics[] | Map<string, NodeMetrics>;
  cycles: StoredSccCluster[];
  deletedFilePaths: string[];
  upsertedCacheEntries: FileParseCacheEntry[];
}

interface BenchmarkRunRow {
  run_id: string;
  repo_id: string | null;
  repo_name: string;
  suites_json: string;
  provider_id: string;
  scale_preset: string;
  total_duration_ms: number;
  avg_incremental_speedup: number | null;
  graph_aug_mrr: number | null;
  bm25_mrr: number | null;
  created_at: string;
}

const DEFAULT_DB_RELATIVE_PATH = join('.codeatlas', 'codeatlas.db');
const MAX_SNIPPET_LINES = 120;
const DEFAULT_FILE_SNIPPET_LINES = 100;
const SQLITE_IN_BATCH_SIZE = 400;

function toAlignedFloat32Array(
  blob: Uint8Array,
  expectedDimensions: number,
): Float32Array | null {
  if (blob.byteLength !== expectedDimensions * Float32Array.BYTES_PER_ELEMENT) {
    return null;
  }
  // Sao chép sang buffer căn chỉnh 4-byte độc lập vì SQLite có thể trả về slice byteOffset lẻ.
  const aligned = new Uint8Array(blob.byteLength);
  aligned.set(blob);
  return new Float32Array(aligned.buffer);
}

interface RetrievalIndexRow {
  repo_id: string;
  provider_id: string;
  model_id: string;
  dimensions: number;
  chunk_count: number;
  hnsw_params_json: string;
  bm25_json: string;
  hnsw_blob: Uint8Array;
  cache_hits: number;
  cache_misses: number;
  timings_json: string;
  indexed_at: string;
}

interface RetrievalChunkRow {
  node_id: string;
  chunk_hash: string;
  kind: string;
  name: string;
  qualified_name: string;
  file_path: string;
  language: string;
  range_json: string | null;
  signature: string | null;
  doc_comment: string | null;
  body: string;
  token_count: number;
}

interface RepoRow {
  repo_id: string;
  name: string;
  source_type: string;
  source_path_or_url: string;
  root_dir: string;
  branch: string | null;
  commit_sha: string | null;
  content_signature: string | null;
  include_tests: number;
  total_files: number;
  total_symbols: number;
  total_nodes: number;
  total_edges: number;
  cycle_count: number;
  summary_json: string;
  indexed_at: string;
}

interface NodeRow {
  id: string;
  kind: string;
  name: string;
  qualified_name: string;
  file_path: string;
  language: string;
  start_line: number | null;
  start_col: number | null;
  end_line: number | null;
  end_col: number | null;
  exported: number | null;
  signature: string | null;
  doc_comment: string | null;
  complexity: number | null;
  loc: number | null;
  content_hash: string | null;
}

interface EdgeRow {
  id: string;
  source: string;
  target: string;
  kind: string;
  weight: number;
  metadata_json: string | null;
}

interface NodeMetricsRow {
  node_id: string;
  in_degree: number;
  out_degree: number;
  weighted_in_degree: number;
  weighted_out_degree: number;
  page_rank: number;
  scc_id: string | null;
  in_cycle: number;
  instability: number | null;
  complexity: number | null;
  loc: number | null;
}

interface CycleRow {
  id: string;
  level: string;
  size: number;
  is_cycle: number;
  internal_edge_count: number;
  node_ids_json: string;
  file_paths_json: string;
}

/**
 * Kho lưu trữ đồ thị và độ đo mã nguồn dùng `node:sqlite` tích hợp sẵn của Node.js 24.
 * Lưu cả dữ liệu quan hệ có đánh chỉ mục (phục vụ truy vấn nhanh node/edge/metrics)
 * và `summary_json` chuẩn `RepoMetricsSummary` trong cùng một transaction nguyên tử.
 */
export class SqliteGraphStore {
  public readonly dbPath: string;
  private readonly db: DatabaseSync;

  constructor(dbPath?: string) {
    this.dbPath =
      dbPath === ':memory:'
        ? ':memory:'
        : resolve(dbPath ?? resolve(process.cwd(), DEFAULT_DB_RELATIVE_PATH));

    if (this.dbPath !== ':memory:') {
      mkdirSync(dirname(this.dbPath), { recursive: true });
    }

    // timeout=5000 tránh lỗi SQLITE_BUSY khi CLI và server truy cập đồng thời ngắn hạn.
    this.db = new DatabaseSync(this.dbPath, { timeout: 5000 });
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.initSchema();
  }

  /**
   * Khởi tạo schema SQLite và các chỉ mục cần thiết cho truy vấn đồ thị.
   */
  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS repos (
        repo_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        source_type TEXT NOT NULL,
        source_path_or_url TEXT NOT NULL,
        root_dir TEXT NOT NULL,
        branch TEXT,
        commit_sha TEXT,
        content_signature TEXT,
        include_tests INTEGER NOT NULL DEFAULT 1,
        total_files INTEGER NOT NULL,
        total_symbols INTEGER NOT NULL,
        total_nodes INTEGER NOT NULL,
        total_edges INTEGER NOT NULL,
        cycle_count INTEGER NOT NULL,
        summary_json TEXT NOT NULL,
        indexed_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS nodes (
        repo_id TEXT NOT NULL,
        id TEXT NOT NULL,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        qualified_name TEXT NOT NULL,
        file_path TEXT NOT NULL,
        language TEXT NOT NULL,
        start_line INTEGER,
        start_col INTEGER,
        end_line INTEGER,
        end_col INTEGER,
        exported INTEGER,
        signature TEXT,
        doc_comment TEXT,
        complexity INTEGER,
        loc INTEGER,
        content_hash TEXT,
        PRIMARY KEY (repo_id, id),
        FOREIGN KEY (repo_id) REFERENCES repos(repo_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_nodes_repo_kind ON nodes(repo_id, kind);
      CREATE INDEX IF NOT EXISTS idx_nodes_repo_file ON nodes(repo_id, file_path);
      CREATE INDEX IF NOT EXISTS idx_nodes_repo_lang ON nodes(repo_id, language);

      CREATE TABLE IF NOT EXISTS edges (
        repo_id TEXT NOT NULL,
        id TEXT NOT NULL,
        source TEXT NOT NULL,
        target TEXT NOT NULL,
        kind TEXT NOT NULL,
        weight REAL NOT NULL,
        metadata_json TEXT,
        PRIMARY KEY (repo_id, id),
        FOREIGN KEY (repo_id) REFERENCES repos(repo_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_edges_repo_kind ON edges(repo_id, kind);
      CREATE INDEX IF NOT EXISTS idx_edges_repo_source ON edges(repo_id, source);
      CREATE INDEX IF NOT EXISTS idx_edges_repo_target ON edges(repo_id, target);

      CREATE TABLE IF NOT EXISTS node_metrics (
        repo_id TEXT NOT NULL,
        node_id TEXT NOT NULL,
        in_degree INTEGER NOT NULL,
        out_degree INTEGER NOT NULL,
        weighted_in_degree REAL NOT NULL,
        weighted_out_degree REAL NOT NULL,
        page_rank REAL NOT NULL,
        scc_id TEXT,
        in_cycle INTEGER NOT NULL,
        instability REAL,
        complexity INTEGER,
        loc INTEGER,
        PRIMARY KEY (repo_id, node_id),
        FOREIGN KEY (repo_id) REFERENCES repos(repo_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_node_metrics_repo_pr ON node_metrics(repo_id, page_rank DESC);

      CREATE TABLE IF NOT EXISTS cycles (
        repo_id TEXT NOT NULL,
        id TEXT NOT NULL,
        level TEXT NOT NULL DEFAULT 'all',
        size INTEGER NOT NULL,
        is_cycle INTEGER NOT NULL,
        internal_edge_count INTEGER NOT NULL,
        node_ids_json TEXT NOT NULL,
        file_paths_json TEXT NOT NULL,
        PRIMARY KEY (repo_id, id),
        FOREIGN KEY (repo_id) REFERENCES repos(repo_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_cycles_repo_size ON cycles(repo_id, size DESC);

      CREATE TABLE IF NOT EXISTS file_parse_cache (
        repo_id TEXT NOT NULL,
        file_path TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        parsed_json TEXT NOT NULL,
        PRIMARY KEY (repo_id, file_path),
        FOREIGN KEY (repo_id) REFERENCES repos(repo_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS retrieval_indexes (
        repo_id TEXT PRIMARY KEY,
        provider_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        dimensions INTEGER NOT NULL,
        chunk_count INTEGER NOT NULL,
        hnsw_params_json TEXT NOT NULL,
        bm25_json TEXT NOT NULL,
        hnsw_blob BLOB NOT NULL,
        cache_hits INTEGER NOT NULL,
        cache_misses INTEGER NOT NULL,
        timings_json TEXT NOT NULL,
        indexed_at TEXT NOT NULL,
        FOREIGN KEY (repo_id) REFERENCES repos(repo_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS retrieval_chunks (
        repo_id TEXT NOT NULL,
        node_id TEXT NOT NULL,
        chunk_hash TEXT NOT NULL,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        qualified_name TEXT NOT NULL,
        file_path TEXT NOT NULL,
        language TEXT NOT NULL,
        range_json TEXT,
        signature TEXT,
        doc_comment TEXT,
        body TEXT NOT NULL,
        token_count INTEGER NOT NULL,
        PRIMARY KEY (repo_id, node_id),
        FOREIGN KEY (repo_id) REFERENCES repos(repo_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_retrieval_chunks_repo ON retrieval_chunks(repo_id);

      CREATE TABLE IF NOT EXISTS embedding_cache (
        chunk_hash TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        dimensions INTEGER NOT NULL,
        vector_blob BLOB NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (chunk_hash, provider_id, model_id)
      );

      CREATE TABLE IF NOT EXISTS benchmark_runs (
        run_id TEXT PRIMARY KEY,
        repo_id TEXT,
        repo_name TEXT NOT NULL,
        suites_json TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        scale_preset TEXT NOT NULL,
        total_duration_ms REAL NOT NULL,
        avg_incremental_speedup REAL,
        graph_aug_mrr REAL,
        bm25_mrr REAL,
        result_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_benchmark_runs_repo ON benchmark_runs(repo_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_benchmark_runs_created ON benchmark_runs(created_at DESC);
    `);
  }

  /** Kiểm tra kết nối SQLite hiện tại còn mở hay đã đóng. */
  public isOpen(): boolean {
    return this.db.isOpen;
  }

  /** Đóng kết nối SQLite một cách an toàn (idempotent). */
  public close(): void {
    if (this.db.isOpen) {
      this.db.close();
    }
  }

  /**
   * Lưu toàn bộ kết quả lập chỉ mục của một repository trong transaction nguyên tử.
   * Sử dụng UPSERT trên `repos` và xóa sạch snapshot cũ của `nodes`/`edges`/`node_metrics`/`cycles`
   * để đảm bảo tính nhất quán mà không làm mất `file_parse_cache` của các tệp không đổi.
   */
  public saveIndexResult(input: SaveIndexResultInput): void {
    const serialized =
      input.graph instanceof CodeGraph ? input.graph.toSerialized(input.repo.repoId) : input.graph;
    const metricsList =
      input.nodeMetrics instanceof Map
        ? Array.from(input.nodeMetrics.values())
        : input.nodeMetrics;

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(
          `INSERT INTO repos (
            repo_id, name, source_type, source_path_or_url, root_dir,
            branch, commit_sha, content_signature, include_tests,
            total_files, total_symbols, total_nodes, total_edges, cycle_count,
            summary_json, indexed_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(repo_id) DO UPDATE SET
            name = excluded.name,
            source_type = excluded.source_type,
            source_path_or_url = excluded.source_path_or_url,
            root_dir = excluded.root_dir,
            branch = excluded.branch,
            commit_sha = excluded.commit_sha,
            content_signature = excluded.content_signature,
            include_tests = excluded.include_tests,
            total_files = excluded.total_files,
            total_symbols = excluded.total_symbols,
            total_nodes = excluded.total_nodes,
            total_edges = excluded.total_edges,
            cycle_count = excluded.cycle_count,
            summary_json = excluded.summary_json,
            indexed_at = excluded.indexed_at`,
        )
        .run(
          input.repo.repoId,
          input.repo.name,
          input.repo.sourceType,
          input.repo.sourcePathOrUrl,
          input.rootDir,
          input.repo.branch ?? null,
          input.repo.commitSha ?? null,
          input.contentSignature ?? null,
          input.includeTests === false ? 0 : 1,
          input.repo.totalFiles,
          input.summary.totalSymbols,
          input.repo.totalNodes,
          input.repo.totalEdges,
          input.repo.cycleCount,
          JSON.stringify(input.summary),
          input.repo.indexedAt,
        );

      const repoId = input.repo.repoId;
      this.db.prepare('DELETE FROM nodes WHERE repo_id = ?').run(repoId);
      this.db.prepare('DELETE FROM edges WHERE repo_id = ?').run(repoId);
      this.db.prepare('DELETE FROM node_metrics WHERE repo_id = ?').run(repoId);
      this.db.prepare('DELETE FROM cycles WHERE repo_id = ?').run(repoId);

      const insertNode = this.db.prepare(
        `INSERT INTO nodes (
          repo_id, id, kind, name, qualified_name, file_path, language,
          start_line, start_col, end_line, end_col,
          exported, signature, doc_comment, complexity, loc, content_hash
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const node of serialized.nodes) {
        insertNode.run(
          repoId,
          node.id,
          node.kind,
          node.name,
          node.qualifiedName,
          node.filePath,
          node.language,
          node.range?.start.line ?? null,
          node.range?.start.column ?? null,
          node.range?.end.line ?? null,
          node.range?.end.column ?? null,
          node.exported === undefined ? null : node.exported ? 1 : 0,
          node.signature ?? null,
          node.docComment ?? null,
          node.complexity ?? null,
          node.loc ?? null,
          node.contentHash ?? null,
        );
      }

      const insertEdge = this.db.prepare(
        `INSERT INTO edges (repo_id, id, source, target, kind, weight, metadata_json)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const edge of serialized.edges) {
        insertEdge.run(
          repoId,
          edge.id,
          edge.source,
          edge.target,
          edge.kind,
          edge.weight,
          edge.metadata ? JSON.stringify(edge.metadata) : null,
        );
      }

      const insertMetric = this.db.prepare(
        `INSERT INTO node_metrics (
          repo_id, node_id, in_degree, out_degree,
          weighted_in_degree, weighted_out_degree, page_rank,
          scc_id, in_cycle, instability, complexity, loc
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const metric of metricsList) {
        insertMetric.run(
          repoId,
          metric.nodeId,
          metric.inDegree,
          metric.outDegree,
          metric.weightedInDegree,
          metric.weightedOutDegree,
          metric.pageRank,
          metric.sccId ?? null,
          metric.inCycle ? 1 : 0,
          metric.instability ?? null,
          metric.complexity ?? null,
          metric.loc ?? null,
        );
      }

      const insertCycle = this.db.prepare(
        `INSERT INTO cycles (
          repo_id, id, level, size, is_cycle, internal_edge_count, node_ids_json, file_paths_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const cycle of input.cycles) {
        insertCycle.run(
          repoId,
          cycle.id,
          cycle.level ?? 'all',
          cycle.size,
          cycle.isCycle ? 1 : 0,
          cycle.internalEdgeCount,
          JSON.stringify(cycle.nodeIds),
          JSON.stringify(cycle.filePaths),
        );
      }

      this.db.exec('COMMIT');
    } catch (error) {
      if (this.db.isTransaction) {
        this.db.exec('ROLLBACK');
      }
      throw error;
    }
  }

  /** Cập nhật lại JSON thống kê `summary_json` sau khi đo xong thời gian persist. */
  public updateSummary(repoId: string, summary: RepoMetricsSummary): void {
    this.db
      .prepare('UPDATE repos SET summary_json = ? WHERE repo_id = ?')
      .run(JSON.stringify(summary), repoId);
  }

  /**
   * Trích xuất bản đồ `filePath -> contentHash` hiện hành của repository từ `file_parse_cache`
   * (kèm fallback sang `nodes` loại `file` để tương thích snapshot cũ).
   */
  public getPreviousFileHashes(repoId: string): Map<string, string> {
    const hashes = new Map<string, string>();
    const cacheRows = this.db
      .prepare('SELECT file_path, content_hash FROM file_parse_cache WHERE repo_id = ?')
      .all(repoId) as Array<{ file_path: string; content_hash: string }>;

    for (const row of cacheRows) {
      hashes.set(row.file_path, row.content_hash);
    }

    if (hashes.size === 0) {
      const nodeRows = this.db
        .prepare(
          `SELECT file_path, content_hash FROM nodes
           WHERE repo_id = ? AND kind = 'file' AND content_hash IS NOT NULL`,
        )
        .all(repoId) as Array<{ file_path: string; content_hash: string }>;
      for (const row of nodeRows) {
        hashes.set(row.file_path, row.content_hash);
      }
    }

    return hashes;
  }

  /**
   * Áp dụng phần chênh lệch (delta) đồ thị, độ đo, chu trình SCC và `file_parse_cache`
   * trong MỘT transaction SQLite nguyên tử duy nhất, không ghi lại các đỉnh/cạnh không đổi.
   */
  public applyIncrementalGraphDelta(input: ApplyIncrementalGraphDeltaInput): void {
    const repoId = input.repo.repoId;
    const metricsList =
      input.nodeMetrics instanceof Map
        ? Array.from(input.nodeMetrics.values())
        : input.nodeMetrics;

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(
          `UPDATE repos SET
            name = ?,
            branch = ?,
            commit_sha = ?,
            content_signature = ?,
            include_tests = ?,
            total_files = ?,
            total_symbols = ?,
            total_nodes = ?,
            total_edges = ?,
            cycle_count = ?,
            summary_json = ?,
            indexed_at = ?
          WHERE repo_id = ?`,
        )
        .run(
          input.repo.name,
          input.repo.branch ?? null,
          input.repo.commitSha ?? null,
          input.contentSignature,
          input.includeTests ? 1 : 0,
          input.repo.totalFiles,
          input.summary.totalSymbols,
          input.repo.totalNodes,
          input.repo.totalEdges,
          input.repo.cycleCount,
          JSON.stringify(input.summary),
          input.repo.indexedAt,
          repoId,
        );

      const deleteEdgeStmt = this.db.prepare(
        'DELETE FROM edges WHERE repo_id = ? AND id = ?',
      );
      for (const edgeId of input.removedEdgeIds) {
        deleteEdgeStmt.run(repoId, edgeId);
      }

      const deleteNodeStmt = this.db.prepare(
        'DELETE FROM nodes WHERE repo_id = ? AND id = ?',
      );
      const deleteMetricStmt = this.db.prepare(
        'DELETE FROM node_metrics WHERE repo_id = ? AND node_id = ?',
      );
      for (const nodeId of input.removedNodeIds) {
        deleteNodeStmt.run(repoId, nodeId);
        deleteMetricStmt.run(repoId, nodeId);
      }

      const upsertNode = this.db.prepare(
        `INSERT INTO nodes (
          repo_id, id, kind, name, qualified_name, file_path, language,
          start_line, start_col, end_line, end_col,
          exported, signature, doc_comment, complexity, loc, content_hash
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(repo_id, id) DO UPDATE SET
          kind = excluded.kind,
          name = excluded.name,
          qualified_name = excluded.qualified_name,
          file_path = excluded.file_path,
          language = excluded.language,
          start_line = excluded.start_line,
          start_col = excluded.start_col,
          end_line = excluded.end_line,
          end_col = excluded.end_col,
          exported = excluded.exported,
          signature = excluded.signature,
          doc_comment = excluded.doc_comment,
          complexity = excluded.complexity,
          loc = excluded.loc,
          content_hash = excluded.content_hash`,
      );
      for (const node of input.upsertedNodes) {
        upsertNode.run(
          repoId,
          node.id,
          node.kind,
          node.name,
          node.qualifiedName,
          node.filePath,
          node.language,
          node.range?.start.line ?? null,
          node.range?.start.column ?? null,
          node.range?.end.line ?? null,
          node.range?.end.column ?? null,
          node.exported === undefined ? null : node.exported ? 1 : 0,
          node.signature ?? null,
          node.docComment ?? null,
          node.complexity ?? null,
          node.loc ?? null,
          node.contentHash ?? null,
        );
      }

      const upsertEdge = this.db.prepare(
        `INSERT INTO edges (repo_id, id, source, target, kind, weight, metadata_json)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(repo_id, id) DO UPDATE SET
           source = excluded.source,
           target = excluded.target,
           kind = excluded.kind,
           weight = excluded.weight,
           metadata_json = excluded.metadata_json`,
      );
      for (const edge of input.upsertedEdges) {
        upsertEdge.run(
          repoId,
          edge.id,
          edge.source,
          edge.target,
          edge.kind,
          edge.weight,
          edge.metadata ? JSON.stringify(edge.metadata) : null,
        );
      }

      const upsertMetric = this.db.prepare(
        `INSERT INTO node_metrics (
          repo_id, node_id, in_degree, out_degree,
          weighted_in_degree, weighted_out_degree, page_rank,
          scc_id, in_cycle, instability, complexity, loc
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(repo_id, node_id) DO UPDATE SET
          in_degree = excluded.in_degree,
          out_degree = excluded.out_degree,
          weighted_in_degree = excluded.weighted_in_degree,
          weighted_out_degree = excluded.weighted_out_degree,
          page_rank = excluded.page_rank,
          scc_id = excluded.scc_id,
          in_cycle = excluded.in_cycle,
          instability = excluded.instability,
          complexity = excluded.complexity,
          loc = excluded.loc`,
      );
      for (const metric of metricsList) {
        upsertMetric.run(
          repoId,
          metric.nodeId,
          metric.inDegree,
          metric.outDegree,
          metric.weightedInDegree,
          metric.weightedOutDegree,
          metric.pageRank,
          metric.sccId ?? null,
          metric.inCycle ? 1 : 0,
          metric.instability ?? null,
          metric.complexity ?? null,
          metric.loc ?? null,
        );
      }

      this.db.prepare('DELETE FROM cycles WHERE repo_id = ?').run(repoId);
      const insertCycle = this.db.prepare(
        `INSERT INTO cycles (
          repo_id, id, level, size, is_cycle, internal_edge_count, node_ids_json, file_paths_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const cycle of input.cycles) {
        insertCycle.run(
          repoId,
          cycle.id,
          cycle.level ?? 'all',
          cycle.size,
          cycle.isCycle ? 1 : 0,
          cycle.internalEdgeCount,
          JSON.stringify(cycle.nodeIds),
          JSON.stringify(cycle.filePaths),
        );
      }

      const deleteCacheStmt = this.db.prepare(
        'DELETE FROM file_parse_cache WHERE repo_id = ? AND file_path = ?',
      );
      for (const filePath of input.deletedFilePaths) {
        deleteCacheStmt.run(repoId, filePath);
      }

      const upsertCacheStmt = this.db.prepare(
        `INSERT INTO file_parse_cache (repo_id, file_path, content_hash, parsed_json)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(repo_id, file_path) DO UPDATE SET
           content_hash = excluded.content_hash,
           parsed_json = excluded.parsed_json`,
      );
      for (const entry of input.upsertedCacheEntries) {
        upsertCacheStmt.run(
          repoId,
          entry.filePath,
          entry.contentHash,
          JSON.stringify(entry.parsed),
        );
      }

      this.db.exec('COMMIT');
    } catch (error) {
      if (this.db.isTransaction) {
        this.db.exec('ROLLBACK');
      }
      throw error;
    }
  }

  /** Lưu kết quả một phiên chạy Benchmark Suite Phase 3 vào bảng `benchmark_runs`. */
  public saveBenchmarkRun(result: BenchmarkSuiteResult): void {
    const avgIncrementalSpeedup = result.incremental?.avgSpeedup ?? null;
    const graphAugMrr =
      result.sweBench?.ablationByMode['graph-augmented']?.mrr ??
      result.gitCochange?.retrievalAblation['graph-augmented']?.mrr ??
      null;
    const bm25Mrr =
      result.sweBench?.ablationByMode.bm25?.mrr ??
      result.gitCochange?.retrievalAblation.bm25?.mrr ??
      null;

    this.db
      .prepare(
        `INSERT INTO benchmark_runs (
          run_id, repo_id, repo_name, suites_json, provider_id, scale_preset,
          total_duration_ms, avg_incremental_speedup, graph_aug_mrr, bm25_mrr,
          result_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(run_id) DO UPDATE SET
          repo_id = excluded.repo_id,
          repo_name = excluded.repo_name,
          suites_json = excluded.suites_json,
          provider_id = excluded.provider_id,
          scale_preset = excluded.scale_preset,
          total_duration_ms = excluded.total_duration_ms,
          avg_incremental_speedup = excluded.avg_incremental_speedup,
          graph_aug_mrr = excluded.graph_aug_mrr,
          bm25_mrr = excluded.bm25_mrr,
          result_json = excluded.result_json,
          created_at = excluded.created_at`,
      )
      .run(
        result.runId,
        result.repoId ?? null,
        result.repoName,
        JSON.stringify(result.suites),
        result.providerId,
        result.scalePreset,
        result.totalDurationMs,
        avgIncrementalSpeedup,
        graphAugMrr,
        bm25Mrr,
        JSON.stringify(result),
        result.createdAt,
      );
  }

  /** Liệt kê lịch sử các phiên benchmark đã lưu (có thể lọc theo `repoId`). */
  public listBenchmarkRuns(repoId?: string): BenchmarkRunListItem[] {
    const rows = (
      repoId
        ? this.db
            .prepare(
              `SELECT run_id, repo_id, repo_name, suites_json, provider_id, scale_preset,
                      total_duration_ms, avg_incremental_speedup, graph_aug_mrr, bm25_mrr, created_at
               FROM benchmark_runs
               WHERE repo_id = ?
               ORDER BY created_at DESC, run_id DESC`,
            )
            .all(repoId)
        : this.db
            .prepare(
              `SELECT run_id, repo_id, repo_name, suites_json, provider_id, scale_preset,
                      total_duration_ms, avg_incremental_speedup, graph_aug_mrr, bm25_mrr, created_at
               FROM benchmark_runs
               ORDER BY created_at DESC, run_id DESC`,
            )
            .all()
    ) as unknown as BenchmarkRunRow[];

    return rows.map((row) => ({
      runId: row.run_id,
      ...(row.repo_id ? { repoId: row.repo_id } : {}),
      repoName: row.repo_name,
      suites: JSON.parse(row.suites_json) as BenchmarkSuiteType[],
      providerId: row.provider_id as EmbeddingProviderId,
      scalePreset: row.scale_preset as BenchmarkScalePreset,
      createdAt: row.created_at,
      totalDurationMs: row.total_duration_ms,
      ...(row.avg_incremental_speedup !== null
        ? { avgIncrementalSpeedup: row.avg_incremental_speedup }
        : {}),
      ...(row.graph_aug_mrr !== null ? { graphAugMrr: row.graph_aug_mrr } : {}),
      ...(row.bm25_mrr !== null ? { bm25Mrr: row.bm25_mrr } : {}),
    }));
  }

  /** Nạp chi tiết `BenchmarkSuiteResult` đầy đủ của một `runId`. */
  public loadBenchmarkRun(runId: string): BenchmarkSuiteResult | null {
    const row = this.db
      .prepare('SELECT result_json FROM benchmark_runs WHERE run_id = ?')
      .get(runId) as { result_json: string } | undefined;
    if (!row) {
      return null;
    }
    return JSON.parse(row.result_json) as BenchmarkSuiteResult;
  }

  /**
   * Lưu trọn vẹn chỉ mục retrieval (`retrieval_indexes` + `retrieval_chunks`) trong một transaction nguyên tử.
   * Giữ nguyên `embedding_cache` độc lập để tái sử dụng vector qua các lần rebuild hoặc re-index.
   */
  public saveRetrievalIndex(input: SaveRetrievalIndexInput): void {
    const { meta, chunks, bm25Json, hnswBlob } = input;
    const hnswBuffer = Buffer.from(
      hnswBlob.buffer,
      hnswBlob.byteOffset,
      hnswBlob.byteLength,
    );

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(
          `INSERT INTO retrieval_indexes (
            repo_id, provider_id, model_id, dimensions, chunk_count,
            hnsw_params_json, bm25_json, hnsw_blob, cache_hits, cache_misses,
            timings_json, indexed_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(repo_id) DO UPDATE SET
            provider_id = excluded.provider_id,
            model_id = excluded.model_id,
            dimensions = excluded.dimensions,
            chunk_count = excluded.chunk_count,
            hnsw_params_json = excluded.hnsw_params_json,
            bm25_json = excluded.bm25_json,
            hnsw_blob = excluded.hnsw_blob,
            cache_hits = excluded.cache_hits,
            cache_misses = excluded.cache_misses,
            timings_json = excluded.timings_json,
            indexed_at = excluded.indexed_at`,
        )
        .run(
          meta.repoId,
          meta.providerId,
          meta.modelId,
          meta.dimensions,
          meta.chunkCount,
          JSON.stringify(meta.hnswParams),
          bm25Json,
          hnswBuffer,
          meta.cacheHits,
          meta.cacheMisses,
          JSON.stringify(meta.timingsMs),
          meta.indexedAt,
        );

      this.db.prepare('DELETE FROM retrieval_chunks WHERE repo_id = ?').run(meta.repoId);

      const insertChunk = this.db.prepare(
        `INSERT INTO retrieval_chunks (
          repo_id, node_id, chunk_hash, kind, name, qualified_name,
          file_path, language, range_json, signature, doc_comment, body, token_count
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const chunk of chunks) {
        insertChunk.run(
          meta.repoId,
          chunk.nodeId,
          chunk.chunkHash,
          chunk.kind,
          chunk.name,
          chunk.qualifiedName,
          chunk.filePath,
          chunk.language,
          chunk.range ? JSON.stringify(chunk.range) : null,
          chunk.signature ?? null,
          chunk.docComment ?? null,
          chunk.body,
          chunk.tokenCount,
        );
      }

      this.db.exec('COMMIT');
    } catch (error) {
      if (this.db.isTransaction) {
        this.db.exec('ROLLBACK');
      }
      throw error;
    }
  }

  /** Cập nhật lại `timings_json` sau khi hoàn tất ghi transaction chỉ mục retrieval. */
  public updateRetrievalIndexTimings(repoId: string, timingsMs: RetrievalTimingsMs): void {
    this.db
      .prepare('UPDATE retrieval_indexes SET timings_json = ? WHERE repo_id = ?')
      .run(JSON.stringify(timingsMs), repoId);
  }

  /** Đọc nhanh siêu dữ liệu chỉ mục retrieval mà không nạp payload BM25/HNSW lớn. */
  public loadRetrievalIndexMeta(repoId: string): RetrievalIndexMeta | null {
    const row = this.db
      .prepare(
        `SELECT repo_id, provider_id, model_id, dimensions, chunk_count,
                hnsw_params_json, cache_hits, cache_misses, timings_json, indexed_at
         FROM retrieval_indexes WHERE repo_id = ?`,
      )
      .get(repoId) as unknown as Omit<RetrievalIndexRow, 'bm25_json' | 'hnsw_blob'> | undefined;

    return row ? this.mapRetrievalMetaRow(row) : null;
  }

  /** Nạp đầy đủ chunks, BM25 serialized JSON và HNSW binary blob từ SQLite. */
  public loadRetrievalIndexData(repoId: string): LoadedRetrievalIndexData | null {
    const row = this.db
      .prepare(
        `SELECT repo_id, provider_id, model_id, dimensions, chunk_count,
                hnsw_params_json, bm25_json, hnsw_blob, cache_hits, cache_misses,
                timings_json, indexed_at
         FROM retrieval_indexes WHERE repo_id = ?`,
      )
      .get(repoId) as unknown as RetrievalIndexRow | undefined;

    if (!row) {
      return null;
    }

    const chunkRows = this.db
      .prepare(
        `SELECT node_id, chunk_hash, kind, name, qualified_name,
                file_path, language, range_json, signature, doc_comment, body, token_count
         FROM retrieval_chunks
         WHERE repo_id = ?
         ORDER BY file_path ASC, node_id ASC`,
      )
      .all(repoId) as unknown as RetrievalChunkRow[];

    // Tạo bản sao Uint8Array độc lập để tránh giữ tham chiếu bộ nhớ tạm của driver SQLite.
    const hnswBlob = new Uint8Array(row.hnsw_blob.byteLength);
    hnswBlob.set(row.hnsw_blob);

    return {
      meta: this.mapRetrievalMetaRow(row),
      chunks: chunkRows.map((chunkRow) => this.mapRetrievalChunkRow(chunkRow)),
      bm25Json: row.bm25_json,
      hnswBlob,
    };
  }

  /** Xóa chỉ mục retrieval khi đồ thị mã nguồn thay đổi (vẫn giữ `embedding_cache`). */
  public deleteRetrievalIndex(repoId: string): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('DELETE FROM retrieval_chunks WHERE repo_id = ?').run(repoId);
      this.db.prepare('DELETE FROM retrieval_indexes WHERE repo_id = ?').run(repoId);
      this.db.exec('COMMIT');
    } catch (error) {
      if (this.db.isTransaction) {
        this.db.exec('ROLLBACK');
      }
      throw error;
    }
  }

  /**
   * Tra cứu hàng loạt vector embedding đã lưu cache theo `(chunkHash, providerId, modelId)`.
   * Chia batch tham số để không vượt giới hạn `SQLITE_MAX_VARIABLE_NUMBER`.
   */
  public getCachedEmbeddings(
    providerId: EmbeddingProviderId,
    modelId: string,
    chunkHashes: string[],
  ): Map<string, Float32Array> {
    const result = new Map<string, Float32Array>();
    const uniqueHashes = Array.from(new Set(chunkHashes));
    if (uniqueHashes.length === 0) {
      return result;
    }

    for (let offset = 0; offset < uniqueHashes.length; offset += SQLITE_IN_BATCH_SIZE) {
      const batch = uniqueHashes.slice(offset, offset + SQLITE_IN_BATCH_SIZE);
      const placeholders = batch.map(() => '?').join(', ');
      const rows = this.db
        .prepare(
          `SELECT chunk_hash, dimensions, vector_blob
           FROM embedding_cache
           WHERE provider_id = ? AND model_id = ? AND chunk_hash IN (${placeholders})`,
        )
        .all(providerId, modelId, ...batch) as Array<{
        chunk_hash: string;
        dimensions: number;
        vector_blob: Uint8Array;
      }>;

      for (const row of rows) {
        const vector = toAlignedFloat32Array(row.vector_blob, row.dimensions);
        if (vector) {
          result.set(row.chunk_hash, vector);
        }
      }
    }

    return result;
  }

  /** Lưu hàng loạt vector embedding mới vào `embedding_cache` trong một transaction nguyên tử. */
  public saveCachedEmbeddings(
    providerId: EmbeddingProviderId,
    modelId: string,
    dimensions: number,
    entries: EmbeddingCacheEntry[],
  ): void {
    if (entries.length === 0) {
      return;
    }

    const createdAt = new Date().toISOString();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const upsert = this.db.prepare(
        `INSERT INTO embedding_cache (
          chunk_hash, provider_id, model_id, dimensions, vector_blob, created_at
        ) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(chunk_hash, provider_id, model_id) DO UPDATE SET
          dimensions = excluded.dimensions,
          vector_blob = excluded.vector_blob,
          created_at = excluded.created_at`,
      );

      for (const entry of entries) {
        const vectorBuffer = Buffer.from(
          entry.vector.buffer,
          entry.vector.byteOffset,
          entry.vector.byteLength,
        );
        upsert.run(
          entry.chunkHash,
          providerId,
          modelId,
          dimensions,
          vectorBuffer,
          createdAt,
        );
      }

      this.db.exec('COMMIT');
    } catch (error) {
      if (this.db.isTransaction) {
        this.db.exec('ROLLBACK');
      }
      throw error;
    }
  }

  /** Lưu cache kết quả parse AST theo `contentHash` để tăng tốc các lần re-index sau. */
  public saveFileParseCache(repoId: string, entries: FileParseCacheEntry[]): void {
    if (!this.getRepo(repoId)) {
      return;
    }

    const activePaths = new Set(entries.map((entry) => entry.filePath));
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const existingRows = this.db
        .prepare('SELECT file_path FROM file_parse_cache WHERE repo_id = ?')
        .all(repoId) as Array<{ file_path: string }>;

      const deleteStmt = this.db.prepare(
        'DELETE FROM file_parse_cache WHERE repo_id = ? AND file_path = ?',
      );
      for (const row of existingRows) {
        if (!activePaths.has(row.file_path)) {
          deleteStmt.run(repoId, row.file_path);
        }
      }

      const upsertStmt = this.db.prepare(
        `INSERT INTO file_parse_cache (repo_id, file_path, content_hash, parsed_json)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(repo_id, file_path) DO UPDATE SET
           content_hash = excluded.content_hash,
           parsed_json = excluded.parsed_json`,
      );
      for (const entry of entries) {
        upsertStmt.run(
          repoId,
          entry.filePath,
          entry.contentHash,
          JSON.stringify(entry.parsed),
        );
      }

      this.db.exec('COMMIT');
    } catch (error) {
      if (this.db.isTransaction) {
        this.db.exec('ROLLBACK');
      }
      throw error;
    }
  }

  /** Đọc cache parse AST theo `filePath -> { contentHash, parsed }` của repository. */
  public loadFileParseCache(repoId: string): Map<string, FileParseCacheEntry> {
    const rows = this.db
      .prepare('SELECT file_path, content_hash, parsed_json FROM file_parse_cache WHERE repo_id = ?')
      .all(repoId) as Array<{ file_path: string; content_hash: string; parsed_json: string }>;

    const cache = new Map<string, FileParseCacheEntry>();
    for (const row of rows) {
      try {
        const parsed = JSON.parse(row.parsed_json) as ParsedFileResult;
        cache.set(row.file_path, {
          filePath: row.file_path,
          contentHash: row.content_hash,
          parsed,
        });
      } catch {
        // Bỏ qua bản ghi cache hỏng định dạng để pipeline parse lại từ nguồn.
      }
    }
    return cache;
  }

  /** Liệt kê tất cả repository đã lập chỉ mục, sắp xếp mới nhất trước. */
  public listRepos(): RepoListItem[] {
    const rows = this.db
      .prepare(
        `SELECT repo_id, name, source_type, source_path_or_url, root_dir,
                branch, commit_sha, content_signature, include_tests,
                total_files, total_symbols, total_nodes, total_edges, cycle_count,
                summary_json, indexed_at
         FROM repos
         ORDER BY indexed_at DESC, repo_id ASC`,
      )
      .all() as unknown as RepoRow[];

    return rows.map((row) => this.mapRepoRow(row));
  }

  /** Lấy thông tin tóm tắt công khai của một repository theo `repoId`. */
  public getRepo(repoId: string): RepoListItem | null {
    const row = this.db
      .prepare(
        `SELECT repo_id, name, source_type, source_path_or_url, root_dir,
                branch, commit_sha, content_signature, include_tests,
                total_files, total_symbols, total_nodes, total_edges, cycle_count,
                summary_json, indexed_at
         FROM repos WHERE repo_id = ?`,
      )
      .get(repoId) as unknown as RepoRow | undefined;

    return row ? this.mapRepoRow(row) : null;
  }

  /** Lấy đầy đủ siêu dữ liệu lưu trữ (bao gồm `rootDir` và `contentSignature`) cho pipeline/detail. */
  public getRepoMeta(repoId: string): StoredRepoMeta | null {
    const row = this.db
      .prepare(
        `SELECT repo_id, name, source_type, source_path_or_url, root_dir,
                branch, commit_sha, content_signature, include_tests,
                total_files, total_symbols, total_nodes, total_edges, cycle_count,
                summary_json, indexed_at
         FROM repos WHERE repo_id = ?`,
      )
      .get(repoId) as unknown as RepoRow | undefined;

    if (!row) {
      return null;
    }

    return {
      repo: this.mapRepoRow(row),
      rootDir: row.root_dir,
      contentSignature: row.content_signature ?? undefined,
      includeTests: row.include_tests !== 0,
    };
  }

  /** Nạp lại toàn bộ `CodeGraph` từ SQLite để chạy subgraph, Tarjan hoặc Impact BFS. */
  public loadGraph(repoId: string): CodeGraph | null {
    const repo = this.getRepo(repoId);
    if (!repo) {
      return null;
    }

    const nodeRows = this.db
      .prepare(
        `SELECT id, kind, name, qualified_name, file_path, language,
                start_line, start_col, end_line, end_col,
                exported, signature, doc_comment, complexity, loc, content_hash
         FROM nodes WHERE repo_id = ?`,
      )
      .all(repoId) as unknown as NodeRow[];

    const edgeRows = this.db
      .prepare(
        `SELECT id, source, target, kind, weight, metadata_json
         FROM edges WHERE repo_id = ?`,
      )
      .all(repoId) as unknown as EdgeRow[];

    const nodes = nodeRows.map((row) => this.mapNodeRow(row));
    const edges = edgeRows.map((row) => this.mapEdgeRow(row));

    return CodeGraph.fromSerialized({
      repoId,
      nodes,
      edges,
      generatedAt: repo.indexedAt,
    });
  }

  /** Đọc bảng tổng hợp độ đo `RepoMetricsSummary` từ SQLite. */
  public loadSummary(repoId: string): RepoMetricsSummary | null {
    const row = this.db
      .prepare('SELECT summary_json FROM repos WHERE repo_id = ?')
      .get(repoId) as { summary_json: string } | undefined;

    if (!row) {
      return null;
    }

    return JSON.parse(row.summary_json) as RepoMetricsSummary;
  }

  /** Đọc danh sách độ đo từng đỉnh (`NodeMetrics[]`) đã sắp theo PageRank giảm dần. */
  public loadNodeMetrics(repoId: string): NodeMetrics[] {
    const rows = this.db
      .prepare(
        `SELECT node_id, in_degree, out_degree, weighted_in_degree, weighted_out_degree,
                page_rank, scc_id, in_cycle, instability, complexity, loc
         FROM node_metrics
         WHERE repo_id = ?
         ORDER BY page_rank DESC, node_id ASC`,
      )
      .all(repoId) as unknown as NodeMetricsRow[];

    return rows.map((row) => this.mapNodeMetricsRow(row));
  }

  /** Đọc toàn bộ cụm phụ thuộc vòng (Tarjan SCC) của một repository. */
  public loadCycles(repoId: string, level?: StoredCycleLevel): StoredSccCluster[] {
    const rows = (
      level && level !== 'all'
        ? this.db
            .prepare(
              `SELECT id, level, size, is_cycle, internal_edge_count, node_ids_json, file_paths_json
               FROM cycles
               WHERE repo_id = ? AND level = ?
               ORDER BY size DESC, id ASC`,
            )
            .all(repoId, level)
        : this.db
            .prepare(
              `SELECT id, level, size, is_cycle, internal_edge_count, node_ids_json, file_paths_json
               FROM cycles
               WHERE repo_id = ?
               ORDER BY size DESC, id ASC`,
            )
            .all(repoId)
    ) as unknown as CycleRow[];

    return rows.map((row) => ({
      id: row.id,
      level: (row.level as StoredCycleLevel) || 'all',
      nodeIds: JSON.parse(row.node_ids_json) as string[],
      size: row.size,
      isCycle: row.is_cycle === 1,
      filePaths: JSON.parse(row.file_paths_json) as string[],
      internalEdgeCount: row.internal_edge_count,
    }));
  }

  /**
   * Truy vấn thông tin chi tiết cho một node (Node Inspector), bao gồm:
   * - Độ đo cấu trúc (`NodeMetrics`)
   * - Danh sách láng giềng `incoming`, `outgoing`
   * - Các symbol được định nghĩa bên trong (`definedSymbols`) và node cha (`parentNode`)
   * - Đoạn mã nguồn thực tế đọc an toàn từ đĩa (chặn tuyệt đối path traversal / symlink escape).
   */
  public getNodeDetail(repoId: string, nodeId: string): NodeDetailResponse | null {
    const repoMeta = this.getRepoMeta(repoId);
    if (!repoMeta) {
      return null;
    }

    const nodeRow = this.db
      .prepare(
        `SELECT id, kind, name, qualified_name, file_path, language,
                start_line, start_col, end_line, end_col,
                exported, signature, doc_comment, complexity, loc, content_hash
         FROM nodes WHERE repo_id = ? AND id = ?`,
      )
      .get(repoId, nodeId) as unknown as NodeRow | undefined;

    if (!nodeRow) {
      return null;
    }

    const node = this.mapNodeRow(nodeRow);
    const metricRow = this.db
      .prepare(
        `SELECT node_id, in_degree, out_degree, weighted_in_degree, weighted_out_degree,
                page_rank, scc_id, in_cycle, instability, complexity, loc
         FROM node_metrics WHERE repo_id = ? AND node_id = ?`,
      )
      .get(repoId, nodeId) as unknown as NodeMetricsRow | undefined;

    const incomingRows = this.db
      .prepare(
        `SELECT e.id AS edge_id, e.source, e.target, e.kind AS edge_kind, e.weight, e.metadata_json,
                n.id, n.kind, n.name, n.qualified_name, n.file_path, n.language,
                n.start_line, n.start_col, n.end_line, n.end_col,
                n.exported, n.signature, n.doc_comment, n.complexity, n.loc, n.content_hash
         FROM edges e
         INNER JOIN nodes n ON n.repo_id = e.repo_id AND n.id = e.source
         WHERE e.repo_id = ? AND e.target = ?
         ORDER BY e.kind ASC, n.qualified_name ASC`,
      )
      .all(repoId, nodeId) as unknown as Array<NodeRow & {
      edge_id: string;
      source: string;
      target: string;
      edge_kind: string;
      weight: number;
      metadata_json: string | null;
    }>;

    const outgoingRows = this.db
      .prepare(
        `SELECT e.id AS edge_id, e.source, e.target, e.kind AS edge_kind, e.weight, e.metadata_json,
                n.id, n.kind, n.name, n.qualified_name, n.file_path, n.language,
                n.start_line, n.start_col, n.end_line, n.end_col,
                n.exported, n.signature, n.doc_comment, n.complexity, n.loc, n.content_hash
         FROM edges e
         INNER JOIN nodes n ON n.repo_id = e.repo_id AND n.id = e.target
         WHERE e.repo_id = ? AND e.source = ?
         ORDER BY e.kind ASC, n.qualified_name ASC`,
      )
      .all(repoId, nodeId) as unknown as Array<NodeRow & {
      edge_id: string;
      source: string;
      target: string;
      edge_kind: string;
      weight: number;
      metadata_json: string | null;
    }>;

    const incoming: NodeNeighbor[] = incomingRows.map((row) => ({
      node: this.mapNodeRow(row),
      edge: this.mapEdgeRow({
        id: row.edge_id,
        source: row.source,
        target: row.target,
        kind: row.edge_kind,
        weight: row.weight,
        metadata_json: row.metadata_json,
      }),
    }));

    const outgoing: NodeNeighbor[] = outgoingRows.map((row) => ({
      node: this.mapNodeRow(row),
      edge: this.mapEdgeRow({
        id: row.edge_id,
        source: row.source,
        target: row.target,
        kind: row.edge_kind,
        weight: row.weight,
        metadata_json: row.metadata_json,
      }),
    }));

    let definedSymbols: GraphNode[] = [];
    if (node.kind === 'file') {
      const symbolRows = this.db
        .prepare(
          `SELECT id, kind, name, qualified_name, file_path, language,
                  start_line, start_col, end_line, end_col,
                  exported, signature, doc_comment, complexity, loc, content_hash
           FROM nodes
           WHERE repo_id = ? AND file_path = ? AND kind != 'file'
           ORDER BY COALESCE(start_line, 0) ASC, qualified_name ASC`,
        )
        .all(repoId, node.filePath) as unknown as NodeRow[];
      definedSymbols = symbolRows.map((row) => this.mapNodeRow(row));
    } else {
      definedSymbols = outgoing
        .filter((neighbor) => neighbor.edge.kind === 'DEFINES')
        .map((neighbor) => neighbor.node);
    }

    let parentNode: GraphNode | undefined = incoming.find(
      (neighbor) => neighbor.edge.kind === 'DEFINES',
    )?.node;

    if (!parentNode && node.kind !== 'file') {
      const fileNodeRow = this.db
        .prepare(
          `SELECT id, kind, name, qualified_name, file_path, language,
                  start_line, start_col, end_line, end_col,
                  exported, signature, doc_comment, complexity, loc, content_hash
           FROM nodes
           WHERE repo_id = ? AND file_path = ? AND kind = 'file'
           LIMIT 1`,
        )
        .get(repoId, node.filePath) as unknown as NodeRow | undefined;
      if (fileNodeRow) {
        parentNode = this.mapNodeRow(fileNodeRow);
      }
    }

    const metrics: NodeMetrics = metricRow
      ? this.mapNodeMetricsRow(metricRow)
      : {
          nodeId: node.id,
          inDegree: incoming.length,
          outDegree: outgoing.length,
          weightedInDegree: incoming.reduce((sum, item) => sum + item.edge.weight, 0),
          weightedOutDegree: outgoing.reduce((sum, item) => sum + item.edge.weight, 0),
          pageRank: 0,
          inCycle: false,
          complexity: node.complexity,
          loc: node.loc,
        };

    const sourceSnippet = this.readSafeSourceSnippet(repoMeta.rootDir, node);

    return {
      repoId,
      node,
      metrics,
      incoming,
      outgoing,
      definedSymbols,
      parentNode,
      sourceSnippet,
    };
  }

  /**
   * Đọc trích đoạn mã nguồn từ đĩa chỉ khi đường dẫn `node.filePath` sau khi chuẩn hóa
   * và giải symlink nằm hoàn toàn bên trong `repoRoot`.
   */
  private readSafeSourceSnippet(repoRoot: string, node: GraphNode): SourceSnippet | undefined {
    if (!repoRoot || !node.filePath) {
      return undefined;
    }

    // Chặn sớm các đường dẫn tuyệt đối, ký tự null hoặc ổ đĩa Windows trước khi resolve.
    if (
      node.filePath.includes('\0') ||
      isAbsolute(node.filePath) ||
      /^[A-Za-z]:/.test(node.filePath) ||
      node.filePath.startsWith('/') ||
      node.filePath.startsWith('\\')
    ) {
      return undefined;
    }

    try {
      const realRoot = realpathSync(resolve(repoRoot));
      const candidate = resolve(realRoot, node.filePath);
      const lexicalRel = relative(realRoot, candidate);
      if (!lexicalRel || lexicalRel.startsWith('..') || isAbsolute(lexicalRel)) {
        return undefined;
      }

      const realTarget = realpathSync(candidate);
      const realRel = relative(realRoot, realTarget);
      if (!realRel || realRel.startsWith('..') || isAbsolute(realRel)) {
        return undefined;
      }

      const stats = statSync(realTarget);
      if (!stats.isFile()) {
        return undefined;
      }

      const rawContent = readFileSync(realTarget, 'utf8');
      const lines = rawContent.split(/\r?\n/);
      if (lines.length === 0) {
        return {
          filePath: node.filePath,
          startLine: 1,
          endLine: 1,
          content: '',
        };
      }

      const startLine = node.range
        ? Math.max(1, Math.min(node.range.start.line, lines.length))
        : 1;
      const rawEndLine = node.range
        ? Math.max(startLine, Math.min(node.range.end.line, lines.length))
        : Math.min(lines.length, DEFAULT_FILE_SNIPPET_LINES);
      const endLine = Math.min(rawEndLine, startLine + MAX_SNIPPET_LINES - 1);

      return {
        filePath: node.filePath,
        startLine,
        endLine,
        content: lines.slice(startLine - 1, endLine).join('\n'),
      };
    } catch {
      return undefined;
    }
  }

  private mapRepoRow(row: RepoRow): RepoListItem {
    return {
      repoId: row.repo_id,
      name: row.name,
      sourceType: row.source_type === 'github' ? 'github' : 'local',
      sourcePathOrUrl: row.source_path_or_url,
      branch: row.branch ?? undefined,
      commitSha: row.commit_sha ?? undefined,
      totalFiles: row.total_files,
      totalNodes: row.total_nodes,
      totalEdges: row.total_edges,
      cycleCount: row.cycle_count,
      indexedAt: row.indexed_at,
    };
  }

  private mapNodeRow(row: NodeRow): GraphNode {
    const hasRange =
      row.start_line !== null &&
      row.start_col !== null &&
      row.end_line !== null &&
      row.end_col !== null;

    return {
      id: row.id,
      kind: row.kind as NodeKind,
      name: row.name,
      qualifiedName: row.qualified_name,
      filePath: row.file_path,
      language: row.language as SupportedLanguage,
      range: hasRange
        ? {
            start: { line: row.start_line!, column: row.start_col! },
            end: { line: row.end_line!, column: row.end_col! },
          }
        : undefined,
      exported: row.exported === null ? undefined : row.exported === 1,
      signature: row.signature ?? undefined,
      docComment: row.doc_comment ?? undefined,
      complexity: row.complexity ?? undefined,
      loc: row.loc ?? undefined,
      contentHash: row.content_hash ?? undefined,
    };
  }

  private mapEdgeRow(row: EdgeRow): GraphEdge {
    return {
      id: row.id,
      source: row.source,
      target: row.target,
      kind: row.kind as EdgeKind,
      weight: row.weight,
      metadata: row.metadata_json
        ? (JSON.parse(row.metadata_json) as GraphEdgeMetadata)
        : undefined,
    };
  }

  private mapNodeMetricsRow(row: NodeMetricsRow): NodeMetrics {
    return {
      nodeId: row.node_id,
      inDegree: row.in_degree,
      outDegree: row.out_degree,
      weightedInDegree: row.weighted_in_degree,
      weightedOutDegree: row.weighted_out_degree,
      pageRank: row.page_rank,
      sccId: row.scc_id ?? undefined,
      inCycle: row.in_cycle === 1,
      instability: row.instability ?? undefined,
      complexity: row.complexity ?? undefined,
      loc: row.loc ?? undefined,
    };
  }

  private mapRetrievalMetaRow(
    row: Omit<RetrievalIndexRow, 'bm25_json' | 'hnsw_blob'>,
  ): RetrievalIndexMeta {
    return {
      repoId: row.repo_id,
      providerId: row.provider_id as EmbeddingProviderId,
      modelId: row.model_id,
      dimensions: row.dimensions,
      chunkCount: row.chunk_count,
      hnswParams: JSON.parse(row.hnsw_params_json) as HnswParams,
      cacheHits: row.cache_hits,
      cacheMisses: row.cache_misses,
      timingsMs: JSON.parse(row.timings_json) as RetrievalTimingsMs,
      indexedAt: row.indexed_at,
    };
  }

  private mapRetrievalChunkRow(row: RetrievalChunkRow): CodeChunk {
    return {
      nodeId: row.node_id,
      chunkHash: row.chunk_hash,
      kind: row.kind as NodeKind,
      name: row.name,
      qualifiedName: row.qualified_name,
      filePath: row.file_path,
      language: row.language as SupportedLanguage,
      range: row.range_json ? (JSON.parse(row.range_json) as SourceRange) : undefined,
      signature: row.signature ?? undefined,
      docComment: row.doc_comment ?? undefined,
      body: row.body,
      tokenCount: row.token_count,
    };
  }
}
