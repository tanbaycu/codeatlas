import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  buildAbstractionGraph,
  CodeGraph,
  computeNodeMetrics,
  computePageRank,
  findCircularDependencies,
  IndexPipeline,
  SqliteGraphStore,
  type AbstractionGraphResult,
  type BenchmarkSuiteResult,
} from '@codeatlas/core';
import {
  buildEmpiricalMarkdownReport,
  exportBenchmarkReport,
  formatMermaidAbstractionDiagram,
  generateBenchmarkCharts,
  renderAblationComparisonSvg,
  renderDsmMatrixSvg,
  renderIncrementalSpeedupSvg,
  renderMainSequenceSvg,
  renderScalingCurveSvg,
  runAbstractionBenchmark,
} from '../src/index.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 20_000 });

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const WORKSPACE_ROOT = resolve(THIS_DIR, '..', '..', '..');
const SAMPLE_POLYGLOT_DIR = join(WORKSPACE_ROOT, 'fixtures', 'sample-polyglot');

function assertValidSvgXml(svg: string): void {
  expect(svg.startsWith('<svg ')).toBe(true);
  expect(svg.trimEnd().endsWith('</svg>')).toBe(true);
  expect(svg).toMatch(/width="\d+"/);
  expect(svg).toMatch(/height="\d+"/);
  expect(svg).toMatch(/viewBox="0 0 \d+ \d+"/);
  expect(svg).not.toContain('NaN');
  expect(svg).not.toContain('undefined');
}

describe('abstraction benchmark, SVG chart renderer, and empirical report builder', () => {
  it('runs abstraction benchmark on sample-polyglot and quick synthetic scale tiers', async () => {
    const absBench = await runAbstractionBenchmark({
      repoRoot: SAMPLE_POLYGLOT_DIR,
      repoName: 'sample-polyglot',
      scalePreset: 'quick',
    });

    expect(absBench.repoName).toBe('sample-polyglot');
    expect(absBench.directorySummary.moduleCount).toBeGreaterThan(0);
    expect(absBench.communitySummary.moduleCount).toBeGreaterThan(0);
    expect(Number.isFinite(absBench.communitySummary.modularityQ)).toBe(true);
    expect(absBench.scaleTiers).toHaveLength(3);
    expect(absBench.scaleTiers.map((t) => t.files)).toEqual([40, 80, 140]);
    for (const tier of absBench.scaleTiers) {
      expect(tier.compressionRatio).toBeGreaterThan(0);
      expect(tier.buildMs).toBeGreaterThanOrEqual(0);
      expect(tier.louvainMs).toBeGreaterThanOrEqual(0);
    }
  });

  it('renders valid, XML-escaped, NaN-free headless SVG charts and Mermaid/Markdown reports', async () => {
    const store = new SqliteGraphStore(':memory:');
    try {
      const indexed = await new IndexPipeline({ store }).indexLocal({
        path: SAMPLE_POLYGLOT_DIR,
        name: 'sample-polyglot',
        forceReindex: true,
      });
      const graph = store.loadGraph(indexed.repo.repoId)!;
      const pr = computePageRank(graph);
      const cycles = findCircularDependencies(graph);
      const metricsMap = computeNodeMetrics(graph, pr, cycles);

      const dirAbs = buildAbstractionGraph(graph, metricsMap, {
        repoId: indexed.repo.repoId,
        mode: 'directory',
        depth: 2,
      });
      const commAbs = buildAbstractionGraph(graph, metricsMap, {
        repoId: indexed.repo.repoId,
        mode: 'community',
        resolution: 1.0,
      });

      // Tiêm ký tự đặc biệt XML để xác minh escaping < > & " trong SVG.
      const xssSafeAbs: AbstractionGraphResult = {
        ...dirAbs,
        modules: dirAbs.modules.map((m, idx) =>
          idx === 0 ? { ...m, label: 'pkg/<core>&"auth"' } : m,
        ),
        dsm: {
          ...dirAbs.dsm,
          labels: dirAbs.dsm.labels.map((l, idx) =>
            idx === 0 ? 'pkg/<core>&"auth"' : l,
          ),
        },
      };

      const mainSeqDirSvg = renderMainSequenceSvg(xssSafeAbs);
      assertValidSvgXml(mainSeqDirSvg);
      expect(mainSeqDirSvg).toContain('&lt;core&gt;&amp;&quot;auth&quot;');
      expect(mainSeqDirSvg).not.toContain('<core>');

      const dsmSvg = renderDsmMatrixSvg(xssSafeAbs);
      assertValidSvgXml(dsmSvg);
      expect(dsmSvg).toContain('&lt;core&gt;&amp;&quot;auth&quot;');

      const mockSuite: BenchmarkSuiteResult = {
        runId: 'bench-test-v4',
        repoName: 'sample-polyglot',
        suites: ['performance', 'incremental', 'swebench-sample', 'abstraction'],
        providerId: 'hashed-ngram',
        scalePreset: 'quick',
        createdAt: new Date().toISOString(),
        totalDurationMs: 1200,
        performance: {
          repoName: 'sample-polyglot',
          totalFiles: 10,
          totalSymbols: 23,
          totalNodes: 33,
          totalEdges: 54,
          heapUsedMb: 42.5,
          dbSizeKb: 128,
          filesPerSecond: 40,
          indexTimingsMs: indexed.summary.timingsMs,
          queryLatencyByMode: {
            bm25: { count: 8, minMs: 0.2, meanMs: 0.4, p50Ms: 0.35, p95Ms: 0.8, p99Ms: 0.9, maxMs: 0.95 },
            vector: { count: 8, minMs: 0.3, meanMs: 0.5, p50Ms: 0.45, p95Ms: 0.9, p99Ms: 1.0, maxMs: 1.1 },
            hybrid: { count: 8, minMs: 0.5, meanMs: 0.8, p50Ms: 0.75, p95Ms: 1.3, p99Ms: 1.4, maxMs: 1.5 },
            'graph-augmented': { count: 8, minMs: 0.9, meanMs: 1.4, p50Ms: 1.3, p95Ms: 2.1, p99Ms: 2.3, maxMs: 2.4 },
          },
        },
        incremental: {
          repoName: 'sample-polyglot',
          totalFiles: 10,
          trials: [
            {
              label: '1 file',
              mutationRatio: 0.1,
              changedFileCount: 1,
              fullIndexMs: 320,
              incrementalIndexMs: 95,
              speedup: 3.37,
              parseReductionPct: 90,
              cacheHitRate: 0.9,
              graphParityOk: true,
            },
            {
              label: '~15% files',
              mutationRatio: 0.15,
              changedFileCount: 2,
              fullIndexMs: 330,
              incrementalIndexMs: 120,
              speedup: 2.75,
              parseReductionPct: 80,
              cacheHitRate: 0.8,
              graphParityOk: true,
            },
          ],
          avgSpeedup: 3.06,
          maxSpeedup: 3.37,
        },
        sweBench: {
          datasetName: 'swebench-lite-sample',
          casesEvaluated: 8,
          providerId: 'hashed-ngram',
          ablationByMode: {
            bm25: { mode: 'bm25', recallAt5: 0.8125, recallAt10: 0.8125, precisionAt5: 0.5375, mrr: 1.0, ndcgAt10: 0.8295, latency: { count: 8, minMs: 0.2, meanMs: 0.4, p50Ms: 0.35, p95Ms: 0.7, p99Ms: 0.8, maxMs: 0.85 } },
            vector: { mode: 'vector', recallAt5: 0.75, recallAt10: 0.75, precisionAt5: 0.3, mrr: 0.9375, ndcgAt10: 0.7255, latency: { count: 8, minMs: 0.3, meanMs: 0.5, p50Ms: 0.45, p95Ms: 0.8, p99Ms: 0.9, maxMs: 0.95 } },
            hybrid: { mode: 'hybrid', recallAt5: 0.875, recallAt10: 0.875, precisionAt5: 0.3875, mrr: 0.9375, ndcgAt10: 0.8295, latency: { count: 8, minMs: 0.5, meanMs: 0.8, p50Ms: 0.7, p95Ms: 1.1, p99Ms: 1.2, maxMs: 1.3 } },
            'graph-augmented': { mode: 'graph-augmented', recallAt5: 0.9375, recallAt10: 0.9375, precisionAt5: 0.4125, mrr: 0.9375, ndcgAt10: 0.8779, latency: { count: 8, minMs: 0.9, meanMs: 1.3, p50Ms: 1.2, p95Ms: 1.9, p99Ms: 2.0, maxMs: 2.1 }, graphOnlyHitRate: 0.25 },
          },
          deltaVsBm25: { recallAt5Pct: 15.38, recallAt10Pct: 15.38, mrrPct: -6.25, ndcgAt10Pct: 5.83 },
          cases: [],
        },
        abstraction: {
          repoName: 'sample-polyglot',
          directorySummary: dirAbs.summary,
          communitySummary: commAbs.summary,
          scaleTiers: [
            {
              tier: '40 files',
              files: 40,
              symbols: 120,
              directoryModuleCount: 2,
              communityCount: 4,
              directoryModularityQ: 0.21,
              communityModularityQ: 0.46,
              compressionRatio: 0.97,
              meanMainSequenceDistance: 0.32,
              layerCount: 3,
              layerViolationCount: 1,
              buildMs: 2.5,
              louvainMs: 5.1,
            },
            {
              tier: '80 files',
              files: 80,
              symbols: 240,
              directoryModuleCount: 2,
              communityCount: 6,
              directoryModularityQ: 0.22,
              communityModularityQ: 0.52,
              compressionRatio: 0.98,
              meanMainSequenceDistance: 0.29,
              layerCount: 4,
              layerViolationCount: 1,
              buildMs: 4.8,
              louvainMs: 9.7,
            },
          ],
        },
      };

      assertValidSvgXml(renderAblationComparisonSvg(mockSuite.sweBench!));
      assertValidSvgXml(renderIncrementalSpeedupSvg(mockSuite.incremental!));
      assertValidSvgXml(renderScalingCurveSvg(mockSuite.performance, mockSuite.abstraction));

      const artifacts = generateBenchmarkCharts(mockSuite, dirAbs, commAbs);
      expect(artifacts.map((a) => a.filename)).toEqual([
        'main-sequence-directory.svg',
        'dsm-matrix.svg',
        'main-sequence-community.svg',
        'ablation-comparison.svg',
        'incremental-speedup.svg',
        'scaling-throughput.svg',
      ]);
      for (const art of artifacts) {
        assertValidSvgXml(art.svg);
      }

      const mermaid = formatMermaidAbstractionDiagram(commAbs);
      expect(mermaid.startsWith('flowchart TB')).toBe(true);
      expect(mermaid).toContain('subgraph L0');
      expect(mermaid).toContain('I=');

      const reportMd = buildEmpiricalMarkdownReport({
        result: mockSuite,
        abstractionDirectory: dirAbs,
        abstractionCommunity: commAbs,
        chartsRelDir: './charts',
        generatedChartFilenames: artifacts.map((a) => a.filename),
      });
      expect(reportMd).toContain('# Báo cáo Đánh giá Thực nghiệm CodeAtlas');
      expect(reportMd).toContain('```mermaid');
      expect(reportMd).toContain('![main-sequence-directory.svg](./charts/main-sequence-directory.svg)');

      // Kiểm chứng exporter bổ sung bảng abstraction trong CSV / Markdown / LaTeX booktabs
      const csvOut = exportBenchmarkReport(mockSuite, 'csv');
      expect(csvOut.content).toContain('abstraction,community,modularityQ');
      const mdOut = exportBenchmarkReport(mockSuite, 'markdown');
      expect(mdOut.content).toContain('## 5. Architectural Abstraction');
      const texOut = exportBenchmarkReport(mockSuite, 'latex');
      expect(texOut.content).toContain('tab:codeatlas_abstraction_summary');
      expect(texOut.content).toContain('tab:codeatlas_abstraction_tiers');
      expect(texOut.content).toContain('\\toprule');
      expect(texOut.content).toContain('\\bottomrule');
    } finally {
      store.close();
    }
  });

  it('guards empty inputs safely with valid placeholder SVGs and zero NaN', () => {
    const emptyAbs = buildAbstractionGraph(new CodeGraph(), new Map());

    assertValidSvgXml(renderMainSequenceSvg(emptyAbs));
    assertValidSvgXml(renderDsmMatrixSvg(emptyAbs));
    assertValidSvgXml(
      renderIncrementalSpeedupSvg({
        repoName: 'empty',
        totalFiles: 0,
        trials: [],
        avgSpeedup: 0,
        maxSpeedup: 0,
      }),
    );
    assertValidSvgXml(renderScalingCurveSvg(undefined, undefined));
    expect(formatMermaidAbstractionDiagram(emptyAbs)).toContain('flowchart TB');
  });
});
