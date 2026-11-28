import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Command } from 'commander';
import {
  buildEmpiricalMarkdownReport,
  CodeAtlasBenchmarkRunner,
  formatMermaidAbstractionDiagram,
  generateBenchmarkCharts,
  renderMainSequenceSvg,
} from '@codeatlas/benchmark';
import {
  analyzeImpact,
  buildAbstractionGraph,
  CodeGraph,
  findCircularDependencies,
  GitHubSourceManager,
  IncrementalUpdater,
  IndexPipeline,
  resolveGitHubRepoId,
  resolveLocalRepoIdentity,
  RetrievalService,
  SqliteGraphStore,
  startServer,
  type AbstractionMode,
  type BenchmarkExportFormat,
  type BenchmarkScalePreset,
  type BenchmarkSuiteType,
  type EmbeddingProviderId,
  type GraphNode,
  type ImpactDirection,
  type IndexResponse,
  type NodeMetrics,
  type RetrievalMode,
} from '@codeatlas/core';
import {
  formatAblationOutput,
  formatAbstractionOutput,
  formatAnalyzeOutput,
  formatBenchmarkSummaryOutput,
  formatCyclesOutput,
  formatImpactOutput,
  formatIncrementalIndexOutput,
  formatIndexOutput,
  formatRetrievalQueryOutput,
} from './formatters.js';

const CLI_VERSION = '0.4.0';
const VALID_DIRECTIONS = new Set<ImpactDirection>(['upstream', 'downstream', 'both']);
const VALID_CYCLE_LEVELS = new Set(['file', 'symbol', 'all']);
const VALID_ABSTRACTION_MODES = new Set<AbstractionMode>(['directory', 'community']);
const VALID_RETRIEVAL_MODES = new Set<RetrievalMode>([
  'bm25',
  'vector',
  'hybrid',
  'graph-augmented',
]);
const VALID_PROVIDERS = new Set<EmbeddingProviderId>([
  'local-onnx',
  'hashed-ngram',
  'openai',
  'gemini',
]);
const VALID_BENCHMARK_SUITES: readonly BenchmarkSuiteType[] = [
  'performance',
  'incremental',
  'git-cochange',
  'swebench-sample',
  'abstraction',
];
const VALID_BENCHMARK_PRESETS = new Set<BenchmarkScalePreset>(['quick', 'standard']);
const VALID_BENCHMARK_FORMATS = new Set<BenchmarkExportFormat>([
  'json',
  'csv',
  'markdown',
  'latex',
]);

/** Nạp Map `nodeId -> NodeMetrics` từ SQLite để tái sử dụng giữa impact, abstract và benchmark. */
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

interface TargetIndexOptions {
  db?: string;
  name?: string;
  includeTests?: boolean;
  force?: boolean;
}

async function indexTarget(
  target: string,
  options: TargetIndexOptions,
): Promise<{ store: SqliteGraphStore; indexed: IndexResponse }> {
  const store = new SqliteGraphStore(options.db);
  try {
    const githubManager = new GitHubSourceManager();
    const pipeline = new IndexPipeline({ store, githubManager });

    const isRemote =
      GitHubSourceManager.isGitHubUrl(target) ||
      /^https?:\/\//i.test(target.trim());

    const indexed = isRemote
      ? await pipeline.indexGitHub({
          repoUrl: target,
          name: options.name,
          forceReindex: Boolean(options.force),
          includeTests: options.includeTests ?? true,
        })
      : await pipeline.indexLocal({
          path: resolve(target),
          name: options.name,
          forceReindex: Boolean(options.force),
          includeTests: options.includeTests ?? true,
        });

    return { store, indexed };
  } catch (error) {
    store.close();
    throw error;
  }
}

/**
 * Tìm node phù hợp nhất với chuỗi truy vấn `--node <query>` theo thứ tự ưu tiên:
 * 1) Khớp chính xác `id`
 * 2) Khớp chính xác `qualifiedName`, `filePath` hoặc `name`
 * 3) Khớp mờ (substring không phân biệt hoa thường), ưu tiên PageRank cao nhất.
 */
export function resolveNodeByQuery(
  graph: CodeGraph,
  query: string,
  metricsById: Map<string, NodeMetrics>,
): GraphNode {
  const trimmed = query.trim();
  if (!trimmed) {
    throw new Error('Tham số --node không được để trống.');
  }

  const exactById = graph.getNode(trimmed);
  if (exactById) {
    return exactById;
  }

  const allNodes = graph.getAllNodes();
  const normalized = trimmed.replace(/\\/g, '/');
  const lower = normalized.toLowerCase();

  const exactFields = allNodes.filter(
    (node) =>
      node.qualifiedName === normalized ||
      node.filePath === normalized ||
      node.name === normalized,
  );
  if (exactFields.length > 0) {
    return sortCandidatesByImportance(exactFields, metricsById)[0];
  }

  const caseInsensitiveExact = allNodes.filter(
    (node) =>
      node.id.toLowerCase() === lower ||
      node.qualifiedName.toLowerCase() === lower ||
      node.filePath.toLowerCase() === lower ||
      node.name.toLowerCase() === lower,
  );
  if (caseInsensitiveExact.length > 0) {
    return sortCandidatesByImportance(caseInsensitiveExact, metricsById)[0];
  }

  const fuzzyMatches = allNodes.filter(
    (node) =>
      node.id.toLowerCase().includes(lower) ||
      node.qualifiedName.toLowerCase().includes(lower) ||
      node.filePath.toLowerCase().includes(lower) ||
      node.name.toLowerCase().includes(lower),
  );

  if (fuzzyMatches.length === 0) {
    throw new Error(`Không tìm thấy node nào khớp với "${query}".`);
  }

  return sortCandidatesByImportance(fuzzyMatches, metricsById)[0];
}

function sortCandidatesByImportance(
  candidates: GraphNode[],
  metricsById: Map<string, NodeMetrics>,
): GraphNode[] {
  return [...candidates].sort((a, b) => {
    // Ưu tiên node file nếu khớp trùng file path, sau đó xếp theo PageRank giảm dần.
    if (a.kind === 'file' && b.kind !== 'file') return -1;
    if (b.kind === 'file' && a.kind !== 'file') return 1;
    const prDiff =
      (metricsById.get(b.id)?.pageRank ?? 0) -
      (metricsById.get(a.id)?.pageRank ?? 0);
    return prDiff !== 0 ? prDiff : a.id.localeCompare(b.id);
  });
}

/** Tự động dò tìm thư mục build tĩnh `apps/web/dist` trong monorepo. */
export function locateWebDistDir(): string | undefined {
  const currentFileDir = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(process.cwd(), 'apps', 'web', 'dist'),
    resolve(currentFileDir, '..', '..', '..', 'apps', 'web', 'dist'),
    resolve(currentFileDir, '..', '..', 'apps', 'web', 'dist'),
  ];
  for (const dir of candidates) {
    if (existsSync(resolve(dir, 'index.html'))) {
      return dir;
    }
  }
  return undefined;
}

function openBrowserUrl(url: string): void {
  try {
    if (process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '', url], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch {
    // Bỏ qua lỗi mở trình duyệt trên môi trường headless/CI.
  }
}

/** Tạo Commander CLI program hoàn chỉnh cho `@codeatlas/cli`. */
export function createCliProgram(): Command {
  const program = new Command();

  program
    .name('codeatlas')
    .description(
      'CodeAtlas — Multi-Language Code Intelligence & Dependency Graph Analyzer',
    )
    .version(CLI_VERSION);

  program
    .command('index')
    .description('Lập chỉ mục repository cục bộ hoặc URL GitHub vào SQLite')
    .argument('<target>', 'Đường dẫn thư mục cục bộ hoặc URL HTTPS GitHub')
    .option('--db <path>', 'Đường dẫn tệp SQLite (mặc định .codeatlas/codeatlas.db)')
    .option('--name <name>', 'Tên hiển thị tùy chỉnh cho repository')
    .option('--include-tests', 'Bao gồm tệp kiểm thử (mặc định bật)')
    .option('--no-include-tests', 'Loại trừ các tệp kiểm thử khi quét')
    .option('--force', 'Bỏ qua cache và phân tích lại toàn bộ')
    .option('--incremental', 'Cập nhật đồ thị gia tăng nếu repository đã có trong SQLite')
    .option('--with-retrieval', 'Dựng thêm chỉ mục retrieval (BM25 + HNSW)')
    .option(
      '--provider <id>',
      'Embedding provider khi --with-retrieval: local-onnx | hashed-ngram | openai | gemini',
    )
    .option('--json', 'Xuất kết quả dưới dạng JSON')
    .action(
      async (
        target: string,
        opts: {
          db?: string;
          name?: string;
          includeTests?: boolean;
          force?: boolean;
          incremental?: boolean;
          withRetrieval?: boolean;
          provider?: string;
          json?: boolean;
        },
      ) => {
        if (
          opts.provider !== undefined &&
          !VALID_PROVIDERS.has(opts.provider as EmbeddingProviderId)
        ) {
          throw new Error(
            `Embedding provider không hợp lệ: ${opts.provider}. Dùng local-onnx | hashed-ngram | openai | gemini.`,
          );
        }

        if (opts.incremental && !opts.force) {
          const store = new SqliteGraphStore(opts.db);
          try {
            const isRemote =
              GitHubSourceManager.isGitHubUrl(target) ||
              /^https?:\/\//i.test(target.trim());
            let targetRepoId: string | undefined;

            if (isRemote) {
              const githubManager = new GitHubSourceManager();
              const prepared = githubManager.prepareRepository({
                repoUrl: target,
                forceReindex: true,
              });
              targetRepoId = resolveGitHubRepoId(prepared.owner, prepared.repo);
            } else {
              const resolvedTarget = resolve(target);
              if (existsSync(resolvedTarget)) {
                targetRepoId = resolveLocalRepoIdentity(resolvedTarget).repoId;
              }
            }

            if (targetRepoId && store.getRepo(targetRepoId)) {
              const retrievalService = new RetrievalService({ store });
              const updater = new IncrementalUpdater({ store, retrievalService });
              const incRes = await updater.runIncrementalUpdate(targetRepoId, {
                mode: 'auto',
                includeTests: opts.includeTests ?? true,
                updateRetrieval: Boolean(opts.withRetrieval),
                provider: opts.provider as EmbeddingProviderId | undefined,
              });

              if (opts.withRetrieval && !incRes.report.retrievalUpdated) {
                const status = await retrievalService.getStatus(targetRepoId);
                if (!status.ready) {
                  await retrievalService.buildIndex(targetRepoId, {
                    provider: opts.provider as EmbeddingProviderId | undefined,
                  });
                }
              }

              if (opts.json) {
                console.log(JSON.stringify(incRes, null, 2));
              } else {
                console.log(formatIncrementalIndexOutput(incRes));
              }
              return;
            }
          } finally {
            store.close();
          }
        }

        const { store, indexed } = await indexTarget(target, opts);
        try {
          let retrievalRes:
            | Awaited<ReturnType<RetrievalService['buildIndex']>>
            | undefined;
          if (opts.withRetrieval) {
            const retrievalService = new RetrievalService({ store });
            retrievalRes = await retrievalService.buildIndex(indexed.repo.repoId, {
              provider: opts.provider as EmbeddingProviderId | undefined,
              forceRebuild: Boolean(opts.force),
            });
          }

          if (opts.json) {
            console.log(
              JSON.stringify(
                retrievalRes ? { ...indexed, retrieval: retrievalRes } : indexed,
                null,
                2,
              ),
            );
          } else {
            console.log(formatIndexOutput(indexed, retrievalRes?.indexMeta));
          }
        } finally {
          store.close();
        }
      },
    );

  program
    .command('analyze')
    .description(
      'Phân tích cấu trúc, PageRank hubs, Tarjan SCC cycles và pipeline timings',
    )
    .argument('<target>', 'Đường dẫn thư mục cục bộ hoặc URL HTTPS GitHub')
    .option('--db <path>', 'Đường dẫn tệp SQLite')
    .option('--name <name>', 'Tên hiển thị tùy chỉnh cho repository')
    .option('--include-tests', 'Bao gồm tệp kiểm thử (mặc định bật)')
    .option('--no-include-tests', 'Loại trừ các tệp kiểm thử khi quét')
    .option('--force', 'Bỏ qua cache và phân tích lại toàn bộ')
    .option('--json', 'Xuất báo cáo JSON đầy đủ')
    .action(
      async (
        target: string,
        opts: {
          db?: string;
          name?: string;
          includeTests?: boolean;
          force?: boolean;
          json?: boolean;
        },
      ) => {
        const { store, indexed } = await indexTarget(target, opts);
        try {
          const cycles = store
            .loadCycles(indexed.repo.repoId)
            .map(({ level: _level, ...cluster }) => cluster);
          if (opts.json) {
            console.log(
              JSON.stringify({ ...indexed, cycles }, null, 2),
            );
          } else {
            console.log(formatAnalyzeOutput(indexed, cycles));
          }
        } finally {
          store.close();
        }
      },
    );

  program
    .command('impact')
    .description('Phân tích bán kính ảnh hưởng thay đổi (Change Impact Analysis)')
    .argument('<target>', 'Đường dẫn thư mục cục bộ hoặc URL HTTPS GitHub')
    .requiredOption('--node <query>', 'Node ID hoặc tên/filePath để phân tích')
    .option(
      '--direction <direction>',
      'Hướng lan truyền: upstream | downstream | both',
      'upstream',
    )
    .option('--depth <number>', 'Độ sâu tối đa (1-20)', '3')
    .option('--min-weight <number>', 'Ngưỡng trọng số tối thiểu', '0')
    .option('--db <path>', 'Đường dẫn tệp SQLite')
    .option('--json', 'Xuất kết quả dưới dạng JSON')
    .action(
      async (
        target: string,
        opts: {
          node: string;
          direction: string;
          depth: string;
          minWeight: string;
          db?: string;
          json?: boolean;
        },
      ) => {
        if (!VALID_DIRECTIONS.has(opts.direction as ImpactDirection)) {
          throw new Error(
            `Hướng tác động không hợp lệ: ${opts.direction}. Dùng upstream | downstream | both.`,
          );
        }
        const maxDepth = Number(opts.depth);
        if (!Number.isInteger(maxDepth) || maxDepth < 1 || maxDepth > 20) {
          throw new Error(`--depth phải là số nguyên từ 1 đến 20 (nhận: ${opts.depth}).`);
        }
        const minWeight = Number(opts.minWeight);
        if (Number.isNaN(minWeight) || minWeight < 0) {
          throw new Error(`--min-weight phải là số không âm (nhận: ${opts.minWeight}).`);
        }

        const { store, indexed } = await indexTarget(target, { db: opts.db });
        try {
          const graph = store.loadGraph(indexed.repo.repoId);
          if (!graph) {
            throw new Error(`Không thể tải đồ thị cho ${indexed.repo.repoId}.`);
          }
          const metricsById = loadNodeMetricsMap(store, indexed.repo.repoId);

          const targetNode = resolveNodeByQuery(graph, opts.node, metricsById);
          const result = analyzeImpact(graph, {
            targetNodeId: targetNode.id,
            direction: opts.direction as ImpactDirection,
            maxDepth,
            minWeight,
          });

          const nodesById = new Map<string, GraphNode>();
          for (const node of graph.getAllNodes()) {
            nodesById.set(node.id, node);
          }

          if (opts.json) {
            console.log(
              JSON.stringify(
                {
                  repoId: indexed.repo.repoId,
                  targetNode,
                  result,
                },
                null,
                2,
              ),
            );
          } else {
            console.log(formatImpactOutput(targetNode, result, nodesById));
          }
        } finally {
          store.close();
        }
      },
    );

  program
    .command('cycles')
    .description('Phát hiện phụ thuộc vòng bằng thuật toán Tarjan SCC')
    .argument('<target>', 'Đường dẫn thư mục cục bộ hoặc URL HTTPS GitHub')
    .option('--level <level>', 'Mức đồ thị: file | symbol | all', 'all')
    .option('--db <path>', 'Đường dẫn tệp SQLite')
    .option('--json', 'Xuất kết quả dưới dạng JSON')
    .action(
      async (
        target: string,
        opts: { level: string; db?: string; json?: boolean },
      ) => {
        if (!VALID_CYCLE_LEVELS.has(opts.level)) {
          throw new Error(
            `Mức lọc không hợp lệ: ${opts.level}. Dùng file | symbol | all.`,
          );
        }
        const level = opts.level as 'file' | 'symbol' | 'all';

        const { store, indexed } = await indexTarget(target, { db: opts.db });
        try {
          const graph = store.loadGraph(indexed.repo.repoId);
          if (!graph) {
            throw new Error(`Không thể tải đồ thị cho ${indexed.repo.repoId}.`);
          }

          const clusters =
            level === 'all'
              ? store
                  .loadCycles(indexed.repo.repoId)
                  .map(({ level: _level, ...cluster }) => cluster)
              : findCircularDependencies(graph, { level });

          const nodesById = new Map<string, GraphNode>();
          for (const cluster of clusters) {
            for (const nodeId of cluster.nodeIds) {
              const node = graph.getNode(nodeId);
              if (node) {
                nodesById.set(node.id, node);
              }
            }
          }

          if (opts.json) {
            console.log(
              JSON.stringify(
                {
                  repoId: indexed.repo.repoId,
                  level,
                  totalCycles: clusters.length,
                  clusters,
                },
                null,
                2,
              ),
            );
          } else {
            console.log(
              formatCyclesOutput(
                indexed.repo.repoId,
                level,
                clusters,
                nodesById,
              ),
            );
          }
        } finally {
          store.close();
        }
      },
    );

  program
    .command('search')
    .description('Tìm kiếm mã nguồn bằng BM25, HNSW Vector, Hybrid RRF hoặc Graph-Augmented')
    .argument('<target>', 'Đường dẫn thư mục cục bộ hoặc URL HTTPS GitHub')
    .argument('<query>', 'Câu truy vấn tìm kiếm mã nguồn')
    .option(
      '--mode <mode>',
      'Chế độ: bm25 | vector | hybrid | graph-augmented',
      'graph-augmented',
    )
    .option('--ablation', 'Chạy so sánh ablation cả 4 chế độ retrieval')
    .option(
      '--provider <provider>',
      'Embedding provider: local-onnx | hashed-ngram | openai | gemini',
    )
    .option('--model <id>', 'Model embedding tùy chỉnh')
    .option('--top-k <number>', 'Số kết quả trả về tối đa (1-100)', '10')
    .option('--rebuild', 'Ép dựng lại chỉ mục retrieval')
    .option('--db <path>', 'Đường dẫn tệp SQLite')
    .option('--json', 'Xuất kết quả dưới dạng JSON')
    .action(
      async (
        target: string,
        query: string,
        opts: {
          mode: string;
          ablation?: boolean;
          provider?: string;
          model?: string;
          topK: string;
          rebuild?: boolean;
          db?: string;
          json?: boolean;
        },
      ) => {
        if (!VALID_RETRIEVAL_MODES.has(opts.mode as RetrievalMode)) {
          throw new Error(
            `Chế độ retrieval không hợp lệ: ${opts.mode}. Dùng bm25 | vector | hybrid | graph-augmented.`,
          );
        }
        if (
          opts.provider !== undefined &&
          !VALID_PROVIDERS.has(opts.provider as EmbeddingProviderId)
        ) {
          throw new Error(
            `Embedding provider không hợp lệ: ${opts.provider}. Dùng local-onnx | hashed-ngram | openai | gemini.`,
          );
        }
        const topK = Number(opts.topK);
        if (!Number.isInteger(topK) || topK < 1 || topK > 100) {
          throw new Error(`--top-k phải là số nguyên từ 1 đến 100 (nhận: ${opts.topK}).`);
        }

        const { store, indexed } = await indexTarget(target, { db: opts.db });
        try {
          const retrievalService = new RetrievalService({ store });
          const provider = opts.provider as EmbeddingProviderId | undefined;
          if (opts.rebuild) {
            await retrievalService.buildIndex(indexed.repo.repoId, {
              provider,
              model: opts.model,
              forceRebuild: true,
            });
          }

          if (opts.ablation) {
            const ablationRes = await retrievalService.runAblation(
              indexed.repo.repoId,
              {
                query,
                topK,
                provider,
                model: opts.model,
              },
            );
            if (opts.json) {
              console.log(JSON.stringify(ablationRes, null, 2));
            } else {
              console.log(formatAblationOutput(ablationRes));
            }
          } else {
            const queryRes = await retrievalService.query(indexed.repo.repoId, {
              query,
              mode: opts.mode as RetrievalMode,
              topK,
              provider,
              model: opts.model,
            });
            if (opts.json) {
              console.log(JSON.stringify(queryRes, null, 2));
            } else {
              console.log(formatRetrievalQueryOutput(queryRes));
            }
          }
        } finally {
          store.close();
        }
      },
    );

  program
    .command('abstract')
    .description(
      'Trừu tượng hóa kiến trúc cấp mô-đun (Directory / Louvain Community), chỉ số Martin I-A-D & sơ đồ SVG/Mermaid',
    )
    .argument('<target>', 'Đường dẫn thư mục cục bộ hoặc URL HTTPS GitHub')
    .option('--mode <mode>', 'Chiến lược gom nhóm: directory | community', 'directory')
    .option('--depth <n>', 'Độ sâu thư mục cho chế độ directory (1-6)', '2')
    .option(
      '--resolution <r>',
      'Tham số phân giải gamma cho Louvain (0.1-5.0)',
      '1.0',
    )
    .option('--json', 'Xuất AbstractionGraphResult dạng JSON')
    .option('--mermaid', 'Xuất sơ đồ phân tầng Mermaid flowchart TB')
    .option('--svg <file>', 'Xuất biểu đồ Robert C. Martin Main Sequence ra tệp SVG')
    .option('--db <path>', 'Đường dẫn tệp SQLite')
    .option('--name <name>', 'Tên hiển thị tùy chỉnh cho repository')
    .option('--include-tests', 'Bao gồm tệp kiểm thử (mặc định bật)')
    .option('--no-include-tests', 'Loại trừ các tệp kiểm thử khi quét')
    .action(
      async (
        target: string,
        opts: {
          mode: string;
          depth: string;
          resolution: string;
          json?: boolean;
          mermaid?: boolean;
          svg?: string;
          db?: string;
          name?: string;
          includeTests?: boolean;
        },
      ) => {
        const mode = opts.mode.trim() as AbstractionMode;
        if (!VALID_ABSTRACTION_MODES.has(mode)) {
          throw new Error(
            `--mode không hợp lệ: ${opts.mode}. Dùng directory | community.`,
          );
        }

        const depth = opts.depth.trim().length > 0 ? Number(opts.depth.trim()) : Number.NaN;
        if (!Number.isInteger(depth) || depth < 1 || depth > 6) {
          throw new Error(`--depth phải là số nguyên từ 1 đến 6 (nhận: ${opts.depth}).`);
        }

        const resolution =
          opts.resolution.trim().length > 0 ? Number(opts.resolution.trim()) : Number.NaN;
        if (!Number.isFinite(resolution) || resolution < 0.1 || resolution > 5.0) {
          throw new Error(
            `--resolution phải là số thực từ 0.1 đến 5.0 (nhận: ${opts.resolution}).`,
          );
        }

        const { store, indexed } = await indexTarget(target, {
          db: opts.db,
          name: opts.name,
          includeTests: opts.includeTests,
        });
        try {
          const graph = store.loadGraph(indexed.repo.repoId);
          if (!graph) {
            throw new Error(`Không thể tải đồ thị cho ${indexed.repo.repoId}.`);
          }
          const metricsById = loadNodeMetricsMap(store, indexed.repo.repoId);
          const abstraction = buildAbstractionGraph(graph, metricsById, {
            repoId: indexed.repo.repoId,
            mode,
            depth,
            resolution,
          });

          if (opts.svg) {
            const svgPath = resolve(opts.svg);
            mkdirSync(dirname(svgPath), { recursive: true });
            writeFileSync(svgPath, renderMainSequenceSvg(abstraction), 'utf8');
          }

          if (opts.json) {
            console.log(JSON.stringify(abstraction, null, 2));
          } else if (opts.mermaid) {
            console.log(formatMermaidAbstractionDiagram(abstraction));
          } else {
            console.log(formatAbstractionOutput(abstraction));
          }
        } finally {
          store.close();
        }
      },
    );

  program
    .command('benchmark')
    .description(
      'Chạy bộ kiểm thử thực nghiệm CodeAtlas (Performance, Incremental, Git Co-change, SWE-bench, Abstraction)',
    )
    .argument('[target]', 'Thư mục repository cần đánh giá')
    .option(
      '--suite <list>',
      'Danh sách suite (performance,incremental,git-cochange,swebench-sample,abstraction hoặc all)',
      'all',
    )
    .option(
      '--provider <id>',
      'Embedding provider: hashed-ngram | local-onnx | openai | gemini',
      'hashed-ngram',
    )
    .option('--model <id>', 'Model embedding tùy chỉnh')
    .option('--scale <preset>', 'Quy mô đánh giá: quick | standard', 'quick')
    .option('--dataset <path>', 'Đường dẫn tệp dataset.json SWE-bench Lite')
    .option('--max-commits <number>', 'Số commit tối đa cho git-cochange', '15')
    .option('--top-k <number>', 'Ngưỡng top-K cho Recall@k/MRR/NDCG', '10')
    .option(
      '--format <format>',
      'Định dạng xuất báo cáo: json | csv | markdown | latex',
      'markdown',
    )
    .option('--out <file>', 'Lưu báo cáo xuất ra tệp')
    .option('--charts-dir <dir>', 'Thư mục xuất bộ biểu đồ SVG thực nghiệm')
    .option('--report-out <file>', 'Xuất báo cáo thực nghiệm Markdown kèm Mermaid và ảnh SVG')
    .option('--db <path>', 'Đường dẫn tệp SQLite lưu lịch sử benchmark_runs')
    .option('--json', 'Xuất BenchmarkSuiteResult JSON ra stdout')
    .action(
      async (
        target: string | undefined,
        opts: {
          suite: string;
          provider: string;
          model?: string;
          scale: string;
          dataset?: string;
          maxCommits: string;
          topK: string;
          format: string;
          out?: string;
          chartsDir?: string;
          reportOut?: string;
          db?: string;
          json?: boolean;
        },
      ) => {
        if (!VALID_PROVIDERS.has(opts.provider as EmbeddingProviderId)) {
          throw new Error(
            `Embedding provider không hợp lệ: ${opts.provider}. Dùng local-onnx | hashed-ngram | openai | gemini.`,
          );
        }
        if (!VALID_BENCHMARK_PRESETS.has(opts.scale as BenchmarkScalePreset)) {
          throw new Error(`--scale không hợp lệ: ${opts.scale}. Dùng quick | standard.`);
        }
        if (!VALID_BENCHMARK_FORMATS.has(opts.format as BenchmarkExportFormat)) {
          throw new Error(
            `--format không hợp lệ: ${opts.format}. Dùng json | csv | markdown | latex.`,
          );
        }

        const rawSuite = opts.suite.trim().toLowerCase();
        const suites: BenchmarkSuiteType[] =
          rawSuite === 'all'
            ? [...VALID_BENCHMARK_SUITES]
            : rawSuite
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean)
                .map((s) => {
                  if (!VALID_BENCHMARK_SUITES.includes(s as BenchmarkSuiteType)) {
                    throw new Error(`Suite không hợp lệ: ${s}`);
                  }
                  return s as BenchmarkSuiteType;
                });
        if (suites.length === 0) {
          throw new Error('Cần chọn ít nhất một benchmark suite.');
        }

        const maxCommits = Number(opts.maxCommits);
        if (!Number.isInteger(maxCommits) || maxCommits < 1 || maxCommits > 500) {
          throw new Error(`--max-commits không hợp lệ: ${opts.maxCommits}`);
        }
        const topK = Number(opts.topK);
        if (!Number.isInteger(topK) || topK < 1 || topK > 100) {
          throw new Error(`--top-k không hợp lệ: ${opts.topK}`);
        }

        const store = new SqliteGraphStore(opts.db);
        try {
          const runner = new CodeAtlasBenchmarkRunner({
            store,
            defaultRepoRoot: target ? resolve(target) : undefined,
          });
          const result = await runner.run({
            ...(target ? { repoPath: resolve(target) } : {}),
            suites,
            provider: opts.provider as EmbeddingProviderId,
            model: opts.model,
            scalePreset: opts.scale as BenchmarkScalePreset,
            datasetPath: opts.dataset ? resolve(opts.dataset) : undefined,
            maxCommits,
            topK,
          });
          store.saveBenchmarkRun(result);

          if (opts.out) {
            const outPath = resolve(opts.out);
            mkdirSync(dirname(outPath), { recursive: true });
            const exported = runner.formatExport(
              result,
              opts.format as BenchmarkExportFormat,
            );
            writeFileSync(outPath, exported.content, 'utf8');
          }

          if (opts.chartsDir || opts.reportOut) {
            // Dựng đồ thị trừu tượng hóa trực tiếp trên repo đích để tạo đầy đủ cả hai góc nhìn Directory & Community SVG.
            const fallbackSamplePolyglot = resolve('fixtures', 'sample-polyglot');
            const repoRootForCharts = target
              ? resolve(target)
              : existsSync(fallbackSamplePolyglot)
                ? fallbackSamplePolyglot
                : process.cwd();

            const pipeline = new IndexPipeline({ store });
            const indexed = await pipeline.indexLocal({ path: repoRootForCharts });
            const graph = store.loadGraph(indexed.repo.repoId);
            if (!graph) {
              throw new Error(
                `Không thể nạp đồ thị từ SQLite để sinh biểu đồ cho ${indexed.repo.repoId}.`,
              );
            }
            const metricsById = loadNodeMetricsMap(store, indexed.repo.repoId);
            const abstractionDirectory = buildAbstractionGraph(graph, metricsById, {
              repoId: indexed.repo.repoId,
              mode: 'directory',
              depth: 2,
            });
            const abstractionCommunity = buildAbstractionGraph(graph, metricsById, {
              repoId: indexed.repo.repoId,
              mode: 'community',
              resolution: 1.0,
            });

            const charts = generateBenchmarkCharts(
              result,
              abstractionDirectory,
              abstractionCommunity,
            );

            if (opts.chartsDir) {
              const chartsDirPath = resolve(opts.chartsDir);
              mkdirSync(chartsDirPath, { recursive: true });
              for (const chart of charts) {
                writeFileSync(join(chartsDirPath, chart.filename), chart.svg, 'utf8');
              }
            }

            if (opts.reportOut) {
              const reportPath = resolve(opts.reportOut);
              mkdirSync(dirname(reportPath), { recursive: true });
              const chartsRelDir = opts.chartsDir
                ? relative(dirname(reportPath), resolve(opts.chartsDir)).replace(
                    /\\/g,
                    '/',
                  ) || '.'
                : './charts';
              const empiricalReport = buildEmpiricalMarkdownReport({
                result,
                abstractionDirectory,
                abstractionCommunity,
                chartsRelDir,
                generatedChartFilenames: charts.map((c) => c.filename),
              });
              writeFileSync(reportPath, empiricalReport, 'utf8');
            }
          }

          if (opts.json) {
            console.log(JSON.stringify(result, null, 2));
          } else {
            console.log(formatBenchmarkSummaryOutput(result));
            if (opts.format !== 'json' && !opts.out) {
              console.log('');
              console.log(
                runner.formatExport(result, opts.format as BenchmarkExportFormat)
                  .content,
              );
            }
          }
        } finally {
          store.close();
        }
      },
    );

  program
    .command('serve')
    .description('Khởi chạy HTTP API server và Web Workbench (nếu đã build)')
    .argument('[target]', 'Repository cục bộ hoặc URL GitHub cần lập chỉ mục khi khởi động')
    .option('--port <port>', 'Cổng lắng nghe HTTP', '4173')
    .option('--host <host>', 'Địa chỉ host lắng nghe', '127.0.0.1')
    .option('--db <path>', 'Đường dẫn tệp SQLite')
    .option('--no-open', 'Không tự động mở trình duyệt')
    .action(
      async (
        target: string | undefined,
        opts: { port: string; host: string; db?: string; open: boolean },
      ) => {
        const port = Number(opts.port);
        if (!Number.isInteger(port) || port < 0 || port > 65535) {
          throw new Error(`Cổng không hợp lệ: ${opts.port}`);
        }

        if (target) {
          const { store, indexed } = await indexTarget(target, { db: opts.db });
          console.log(formatIndexOutput(indexed));
          store.close();
        }

        const staticDir = locateWebDistDir();
        const defaultRepoRoot = target ? resolve(target) : process.cwd();
        const running = await startServer({
          port,
          host: opts.host,
          dbPath: opts.db,
          staticDir,
          benchmarkRunner: (store) =>
            new CodeAtlasBenchmarkRunner({
              store,
              defaultRepoRoot,
            }),
        });

        console.log(`[CodeAtlas] Server đang chạy tại ${running.url}`);
        if (staticDir) {
          console.log(`[CodeAtlas] Đang phục vụ Web Workbench từ ${staticDir}`);
        } else {
          console.log(
            '[CodeAtlas] Chưa tìm thấy apps/web/dist — chỉ phục vụ REST API tại /api/*',
          );
        }

        if (opts.open) {
          openBrowserUrl(running.url);
        }

        const shutdown = async () => {
          console.log('\n[CodeAtlas] Đang đóng HTTP server và SQLite...');
          await running.close();
          process.exit(0);
        };
        process.once('SIGINT', () => void shutdown());
        process.once('SIGTERM', () => void shutdown());
      },
    );

  return program;
}
