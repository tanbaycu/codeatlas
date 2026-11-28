import { randomUUID } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import type {
  AbstractionGraphResult,
  BenchmarkExportFormat,
  BenchmarkRunnerAdapter,
  BenchmarkScalePreset,
  BenchmarkSuiteResult,
  BenchmarkSuiteType,
  EmbeddingProviderId,
  GeneratedChartArtifact,
  RunBenchmarkRequest,
  SqliteGraphStore,
} from '@codeatlas/core';
import { runAbstractionBenchmark } from './abstractionBenchmark.js';
import { generateBenchmarkCharts } from './chartRenderer.js';
import { runGitCochangeBenchmark } from './gitCochangeBenchmark.js';
import { roundMetric } from './metrics.js';
import {
  runIncrementalSpeedupBenchmark,
  runPerformanceBenchmark,
} from './perfBenchmark.js';
import { exportBenchmarkReport } from './reportExporter.js';
import { runSweBenchBenchmark } from './sweBenchBenchmark.js';

const ALL_SUITES: readonly BenchmarkSuiteType[] = [
  'performance',
  'incremental',
  'git-cochange',
  'swebench-sample',
  'abstraction',
];

const VALID_SUITE_SET = new Set<string>(ALL_SUITES);

/** Tùy chọn khởi tạo `CodeAtlasBenchmarkRunner`. */
export interface CodeAtlasBenchmarkRunnerOptions {
  store?: SqliteGraphStore;
  defaultRepoRoot?: string;
  fixturesDir?: string;
}

function findFixturesDirectory(explicitFixturesDir?: string): string | undefined {
  const candidates: string[] = [];
  if (explicitFixturesDir) {
    candidates.push(resolve(explicitFixturesDir));
  }

  const walkRoots = [
    process.cwd(),
    dirname(fileURLToPath(import.meta.url)),
  ];

  for (const startDir of walkRoots) {
    let cursor = resolve(startDir);
    for (let depth = 0; depth < 8; depth += 1) {
      candidates.push(join(cursor, 'fixtures'));
      const parent = dirname(cursor);
      if (parent === cursor) {
        break;
      }
      cursor = parent;
    }
  }

  for (const dir of candidates) {
    if (
      existsSync(join(dir, 'swebench-lite-sample', 'dataset.json')) ||
      existsSync(join(dir, 'sample-polyglot'))
    ) {
      return dir;
    }
  }
  return undefined;
}

/**
 * Bộ điều phối chuẩn chạy toàn bộ Benchmark Suite Phase 3 (`performance`, `incremental`,
 * `git-cochange`, `swebench-sample`) theo hợp đồng `BenchmarkRunnerAdapter` để tách biệt vòng lặp
 * phụ thuộc khỏi `@codeatlas/core` và tiêm trực tiếp vào Hono API / CLI.
 */
export class CodeAtlasBenchmarkRunner implements BenchmarkRunnerAdapter {
  private readonly store?: SqliteGraphStore;
  private readonly defaultRepoRoot?: string;
  private readonly fixturesDir?: string;

  constructor(options?: CodeAtlasBenchmarkRunnerOptions) {
    this.store = options?.store;
    this.defaultRepoRoot = options?.defaultRepoRoot;
    this.fixturesDir = findFixturesDirectory(options?.fixturesDir);
  }

  public async run(request: RunBenchmarkRequest): Promise<BenchmarkSuiteResult> {
    const startTime = performance.now();
    const suites = this.normalizeSuites(request.suites);
    const providerId: EmbeddingProviderId = request.provider ?? 'hashed-ngram';
    const scalePreset: BenchmarkScalePreset = request.scalePreset ?? 'quick';
    const topK = Math.max(1, Math.floor(request.topK ?? 10));

    const target = this.resolveTargetRepository(request);
    const result: BenchmarkSuiteResult = {
      runId: `bench-${Date.now()}-${randomUUID().slice(0, 8)}`,
      ...(target.repoId ? { repoId: target.repoId } : {}),
      repoName: target.repoName,
      suites,
      providerId,
      scalePreset,
      createdAt: new Date().toISOString(),
      totalDurationMs: 0,
    };

    // Chạy tuần tự từng suite để tránh tranh chấp CPU/RAM làm nhiễu phép đo thời gian.
    for (const suite of suites) {
      if (suite === 'performance') {
        result.performance = await runPerformanceBenchmark({
          repoRoot: target.repoRoot,
          repoName: target.repoName,
          providerId,
          model: request.model,
          apiKey: request.apiKey,
          apiBaseUrl: request.apiBaseUrl,
          scalePreset,
          topK,
        });
      } else if (suite === 'incremental') {
        result.incremental = await runIncrementalSpeedupBenchmark({
          repoRoot: target.repoRoot,
          repoName: target.repoName,
          scalePreset,
        });
      } else if (suite === 'git-cochange') {
        result.gitCochange = await runGitCochangeBenchmark({
          repoRoot: target.repoRoot,
          repoName: target.repoName,
          providerId,
          model: request.model,
          apiKey: request.apiKey,
          apiBaseUrl: request.apiBaseUrl,
          maxCommits: request.maxCommits,
          topK,
        });
      } else if (suite === 'swebench-sample') {
        const sweTarget = this.resolveSweBenchTargets(request, target.repoRoot);
        result.sweBench = await runSweBenchBenchmark({
          datasetPath: sweTarget.datasetPath,
          repoRoot: sweTarget.repoRoot,
          providerId,
          model: request.model,
          apiKey: request.apiKey,
          apiBaseUrl: request.apiBaseUrl,
          topK,
        });
      } else if (suite === 'abstraction') {
        result.abstraction = await runAbstractionBenchmark({
          repoRoot: target.repoRoot,
          repoName: target.repoName,
          scalePreset,
        });
      }
    }

    result.totalDurationMs = roundMetric(performance.now() - startTime, 2);
    return result;
  }

  public formatExport(
    result: BenchmarkSuiteResult,
    format: BenchmarkExportFormat,
  ): { content: string; contentType: string; extension: string } {
    return exportBenchmarkReport(result, format);
  }

  public generateCharts(
    result: BenchmarkSuiteResult,
    abstraction?: AbstractionGraphResult,
  ): GeneratedChartArtifact[] {
    return generateBenchmarkCharts(result, abstraction);
  }

  private normalizeSuites(rawSuites: BenchmarkSuiteType[] | undefined): BenchmarkSuiteType[] {
    if (!rawSuites || rawSuites.length === 0) {
      return [...ALL_SUITES];
    }
    const deduped: BenchmarkSuiteType[] = [];
    for (const suite of rawSuites) {
      if (!VALID_SUITE_SET.has(suite)) {
        throw new Error(`Unsupported benchmark suite: ${String(suite)}`);
      }
      if (!deduped.includes(suite)) {
        deduped.push(suite);
      }
    }
    return deduped;
  }

  private resolveTargetRepository(request: RunBenchmarkRequest): {
    repoId?: string;
    repoName: string;
    repoRoot: string;
  } {
    if (request.repoPath?.trim()) {
      const resolved = resolve(request.repoPath.trim());
      if (!existsSync(resolved) || !statSync(resolved).isDirectory()) {
        throw new Error(`Benchmark target directory does not exist: ${resolved}`);
      }
      return {
        repoName: basename(resolved) || 'local-repo',
        repoRoot: resolved,
      };
    }

    if (request.repoId?.trim() && this.store) {
      const meta = this.store.getRepoMeta(request.repoId.trim());
      if (!meta) {
        throw new Error(`Repository not found in store: ${request.repoId}`);
      }
      if (!existsSync(meta.rootDir) || !statSync(meta.rootDir).isDirectory()) {
        throw new Error(`Stored repository rootDir no longer exists: ${meta.rootDir}`);
      }
      return {
        repoId: meta.repo.repoId,
        repoName: meta.repo.name,
        repoRoot: meta.rootDir,
      };
    }

    if (this.defaultRepoRoot && existsSync(this.defaultRepoRoot)) {
      const resolved = resolve(this.defaultRepoRoot);
      return {
        repoName: basename(resolved) || 'default-repo',
        repoRoot: resolved,
      };
    }

    if (this.fixturesDir) {
      const samplePolyglot = join(this.fixturesDir, 'sample-polyglot');
      if (existsSync(samplePolyglot)) {
        return {
          repoName: 'sample-polyglot',
          repoRoot: samplePolyglot,
        };
      }
    }

    throw new Error(
      'Unable to resolve benchmark target repository. Provide repoPath, repoId, or fixtures/sample-polyglot.',
    );
  }

  private resolveSweBenchTargets(
    request: RunBenchmarkRequest,
    resolvedRepoRoot: string,
  ): { datasetPath: string; repoRoot: string } {
    if (request.datasetPath?.trim()) {
      const datasetPath = resolve(request.datasetPath.trim());
      if (!existsSync(datasetPath)) {
        throw new Error(`SWE-bench dataset file not found: ${datasetPath}`);
      }
      // Nếu caller tự truyền cả repoPath lẫn datasetPath thì dùng repoPath đó; ngược lại kiểm tra repo/ cạnh dataset.
      const siblingRepo = join(dirname(datasetPath), 'repo');
      const repoRoot =
        request.repoPath?.trim()
          ? resolvedRepoRoot
          : existsSync(siblingRepo)
            ? siblingRepo
            : resolvedRepoRoot;
      return { datasetPath, repoRoot };
    }

    if (this.fixturesDir) {
      const defaultDataset = join(this.fixturesDir, 'swebench-lite-sample', 'dataset.json');
      const defaultSweRepo = join(this.fixturesDir, 'swebench-lite-sample', 'repo');
      if (existsSync(defaultDataset) && existsSync(defaultSweRepo)) {
        return {
          datasetPath: defaultDataset,
          repoRoot: defaultSweRepo,
        };
      }
    }

    throw new Error(
      'Unable to locate fixtures/swebench-lite-sample/dataset.json. Pass datasetPath explicitly.',
    );
  }
}
