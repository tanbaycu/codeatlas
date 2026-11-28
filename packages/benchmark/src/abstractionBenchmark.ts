import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import {
  buildAbstractionGraph,
  IndexPipeline,
  SqliteGraphStore,
  type AbstractionBenchmarkSection,
  type AbstractionGraphResult,
  type AbstractionScaleTierResult,
  type BenchmarkScalePreset,
  type NodeMetrics,
} from '@codeatlas/core';
import { safeRemoveTempDir } from './gitUtils.js';
import { roundMetric } from './metrics.js';
import { generateSyntheticPolyglotRepo } from './syntheticGenerator.js';

/** Tham số chạy benchmark đánh giá Trừu tượng hóa Kiến trúc (Phase 4). */
export interface RunAbstractionBenchmarkParams {
  repoRoot: string;
  repoName: string;
  scalePreset: BenchmarkScalePreset;
}

/**
 * Tiện ích nội bộ lập chỉ mục một thư mục vào SQLite `:memory:` và tính sẵn bản đồ `NodeMetrics`.
 * Dùng `:memory:` để tránh chi phí I/O đĩa phụ trợ khi đo thuần thuật toán dựng siêu đồ thị và Louvain.
 */
async function indexAndBuildAbstractions(
  repoRoot: string,
  repoName: string,
): Promise<{
  totalFiles: number;
  totalSymbols: number;
  directory: AbstractionGraphResult;
  community: AbstractionGraphResult;
  directoryBuildMs: number;
  communityLouvainMs: number;
}> {
  let store: SqliteGraphStore | undefined;
  try {
    store = new SqliteGraphStore(':memory:');
    const pipeline = new IndexPipeline({ store });
    const indexed = await pipeline.indexLocal({
      path: repoRoot,
      name: repoName,
      forceReindex: true,
    });

    const graph = store.loadGraph(indexed.repo.repoId);
    if (!graph) {
      throw new Error(`Failed to load graph for abstraction benchmark: ${indexed.repo.repoId}`);
    }

    const metricsList = store.loadNodeMetrics(indexed.repo.repoId);
    const nodeMetrics = new Map<string, NodeMetrics>();
    for (const item of metricsList) {
      nodeMetrics.set(item.nodeId, item);
    }

    const dirStart = performance.now();
    const directory = buildAbstractionGraph(graph, nodeMetrics, {
      repoId: indexed.repo.repoId,
      mode: 'directory',
      depth: 2,
      resolution: 1.0,
    });
    const directoryBuildMs = roundMetric(performance.now() - dirStart, 2);

    const commStart = performance.now();
    const community = buildAbstractionGraph(graph, nodeMetrics, {
      repoId: indexed.repo.repoId,
      mode: 'community',
      depth: 2,
      resolution: 1.0,
    });
    const communityLouvainMs = roundMetric(performance.now() - commStart, 2);

    return {
      totalFiles: indexed.summary.totalFiles,
      totalSymbols: indexed.summary.totalSymbols,
      directory,
      community,
      directoryBuildMs,
      communityLouvainMs,
    };
  } finally {
    store?.close();
  }
}

/**
 * Thực thi bộ benchmark Trừu tượng hóa Kiến trúc (`abstraction` suite — Phase 4):
 * 1. Đánh giá repository mục tiêu ở cả hai chiến lược `directory` (phân cấp thư mục) và `community` (Louvain Q).
 * 2. Chạy thêm 3 mốc quy mô tổng hợp (`[40, 80, 140]` với `quick`; `[80, 160, 320]` với `standard`)
 *    để đo tỷ lệ nén đồ thị, Modularity Q, số tầng tô-pô, vi phạm phân tầng và thời gian thực thi.
 *    Các chỉ số tổng hợp trên từng mốc (`compressionRatio`, `meanMainSequenceDistance`, `layerCount`, `layerViolationCount`)
 *    lấy theo phân cụm Louvain `community` vì phản ánh trực tiếp cấu trúc liên kết ngữ nghĩa khi quy mô tăng.
 */
export async function runAbstractionBenchmark(
  params: RunAbstractionBenchmarkParams,
): Promise<AbstractionBenchmarkSection> {
  const baseline = await indexAndBuildAbstractions(params.repoRoot, params.repoName);

  const tierFileCounts =
    params.scalePreset === 'standard' ? [80, 160, 320] : [40, 80, 140];
  const scaleTiers: AbstractionScaleTierResult[] = [];

  for (const fileCount of tierFileCounts) {
    const tierDir = mkdtempSync(join(tmpdir(), 'codeatlas-abs-tier-'));
    try {
      await generateSyntheticPolyglotRepo(tierDir, {
        fileCount,
        seed: 200 + fileCount,
      });

      const tierResult = await indexAndBuildAbstractions(
        tierDir,
        `synthetic-abs-${fileCount}`,
      );

      scaleTiers.push({
        tier: `${fileCount} files`,
        files: tierResult.totalFiles,
        symbols: tierResult.totalSymbols,
        directoryModuleCount: tierResult.directory.summary.moduleCount,
        communityCount: tierResult.community.summary.moduleCount,
        directoryModularityQ: roundMetric(tierResult.directory.summary.modularityQ, 4),
        communityModularityQ: roundMetric(tierResult.community.summary.modularityQ, 4),
        compressionRatio: roundMetric(tierResult.community.summary.compressionRatio, 4),
        meanMainSequenceDistance: roundMetric(
          tierResult.community.summary.meanMainSequenceDistance,
          4,
        ),
        layerCount: tierResult.community.summary.layerCount,
        layerViolationCount: tierResult.community.summary.layerViolationCount,
        buildMs: tierResult.directoryBuildMs,
        louvainMs: tierResult.communityLouvainMs,
      });
    } finally {
      safeRemoveTempDir(tierDir);
    }
  }

  return {
    repoName: params.repoName,
    directorySummary: baseline.directory.summary,
    communitySummary: baseline.community.summary,
    scaleTiers,
  };
}
