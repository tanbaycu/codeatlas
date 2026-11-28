import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { IndexPipeline, SqliteGraphStore } from '@codeatlas/core';
import {
  CodeAtlasBenchmarkRunner,
  exportBenchmarkReport,
  generateSyntheticPolyglotRepo,
  parseUnifiedDiffPatch,
  runGitCochangeBenchmark,
  runIncrementalSpeedupBenchmark,
  runSweBenchBenchmark,
} from '../src/index.js';
import {
  buildGitRepoViaFastImport,
  safeRemoveTempDir,
} from '../src/gitUtils.js';

vi.setConfig({ testTimeout: 240_000, hookTimeout: 60_000 });

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const WORKSPACE_ROOT = resolve(THIS_DIR, '..', '..', '..');
const FIXTURES_DIR = join(WORKSPACE_ROOT, 'fixtures');
const SAMPLE_POLYGLOT_DIR = join(FIXTURES_DIR, 'sample-polyglot');
const SWEBENCH_DIR = join(FIXTURES_DIR, 'swebench-lite-sample');
const SWEBENCH_DATASET_PATH = join(SWEBENCH_DIR, 'dataset.json');
const SWEBENCH_REPO_DIR = join(SWEBENCH_DIR, 'repo');

describe('benchmark runner, suites, and report exporters', () => {
  it('parses unified diff patches cleanly and ignores /dev/null', () => {
    const patch = [
      'diff --git a/auth/clockWindow.ts b/auth/clockWindow.ts',
      '--- a/auth/clockWindow.ts',
      '+++ b/auth/clockWindow.ts',
      '@@ -1,3 +1,3 @@',
      'diff --git a/deleted.py b/deleted.py',
      '--- a/deleted.py',
      '+++ /dev/null',
      'diff --git a/new_mod.ts b/new_mod.ts',
      '--- /dev/null',
      '+++ b/new_mod.ts',
      '--- a/scheduler/job_dispatcher.py\t2026-01-01 00:00:00',
      '+++ b/scheduler/job_dispatcher.py\t2026-01-01 00:00:01',
    ].join('\n');

    expect(parseUnifiedDiffPatch(patch)).toEqual([
      'auth/clockWindow.ts',
      'deleted.py',
      'new_mod.ts',
      'scheduler/job_dispatcher.py',
    ]);
  });

  it('deterministically generates a synthetic polyglot repo with real edges and cycles', async () => {
    const tempDirA = mkdtempSync(join(tmpdir(), 'codeatlas-synth-a-'));
    const tempDirB = mkdtempSync(join(tmpdir(), 'codeatlas-synth-b-'));
    let store: SqliteGraphStore | undefined;

    try {
      const resA = await generateSyntheticPolyglotRepo(tempDirA, { fileCount: 12, seed: 99 });
      const resB = await generateSyntheticPolyglotRepo(tempDirB, { fileCount: 12, seed: 99 });

      expect(resA.totalFiles).toBe(12);
      expect(resA.tsFiles).toBe(6);
      expect(resA.pyFiles).toBe(6);
      expect(resA.filePaths).toEqual(resB.filePaths);
      expect(readFileSync(join(tempDirA, resA.filePaths[0]!), 'utf8')).toBe(
        readFileSync(join(tempDirB, resB.filePaths[0]!), 'utf8'),
      );

      store = new SqliteGraphStore(':memory:');
      const indexed = await new IndexPipeline({ store }).indexLocal({
        path: tempDirA,
        forceReindex: true,
      });
      expect(indexed.summary.totalFiles).toBe(12);
      expect(indexed.summary.totalEdges).toBeGreaterThan(20);
      expect(indexed.summary.cycleCount).toBeGreaterThanOrEqual(2);
    } finally {
      store?.close();
      safeRemoveTempDir(tempDirA);
      safeRemoveTempDir(tempDirB);
    }
  });

  it('evaluates fixtures/swebench-lite-sample across all 4 retrieval modes', async () => {
    const result = await runSweBenchBenchmark({
      datasetPath: SWEBENCH_DATASET_PATH,
      repoRoot: SWEBENCH_REPO_DIR,
      providerId: 'hashed-ngram',
      topK: 10,
    });

    expect(result.datasetName).toBe('swebench-lite-sample');
    expect(result.casesEvaluated).toBe(8);
    expect(result.cases).toHaveLength(8);
    expect(result.ablationByMode.bm25.latency.count).toBe(8);
    expect(result.ablationByMode['graph-augmented'].recallAt10).toBeGreaterThanOrEqual(
      result.ablationByMode.bm25.recallAt10,
    );
    expect(result.ablationByMode['graph-augmented'].mrr).toBeGreaterThan(0);
    expect(typeof result.deltaVsBm25.mrrPct).toBe('number');
    for (const c of result.cases) {
      expect(c.groundTruthFiles).toHaveLength(2);
      expect(c.groundTruthSymbols.length).toBeGreaterThan(0);
    }
  });

  it('runs incremental speedup benchmark with exact node and edge set parity', async () => {
    const result = await runIncrementalSpeedupBenchmark({
      repoRoot: SAMPLE_POLYGLOT_DIR,
      repoName: 'sample-polyglot',
      scalePreset: 'quick',
    });

    expect(result.totalFiles).toBe(10);
    expect(result.trials.length).toBe(3);
    for (const trial of result.trials) {
      expect(trial.graphParityOk).toBe(true);
      expect(trial.fullIndexMs).toBeGreaterThan(0);
      expect(trial.incrementalIndexMs).toBeGreaterThan(0);
      expect(trial.parseReductionPct).toBeGreaterThan(0);
    }
    expect(result.avgSpeedup).toBeGreaterThan(0);
    expect(result.maxSpeedup).toBeGreaterThanOrEqual(result.avgSpeedup);
  });

  it('evaluates git-cochange safely via synthetic fixture on non-git dirs and target-git on real temp git repos', async () => {
    // 1. Non-git directory MUST isolate and fall back to synthetic-git-fixture (never parent .git).
    const nonGitResult = await runGitCochangeBenchmark({
      repoRoot: SAMPLE_POLYGLOT_DIR,
      repoName: 'sample-polyglot',
      providerId: 'hashed-ngram',
      maxCommits: 8,
      topK: 10,
    });
    expect(nonGitResult.source).toBe('synthetic-git-fixture');
    expect(nonGitResult.commitsEvaluated).toBe(8);
    expect(nonGitResult.impactAccuracy.hitRate).toBeGreaterThan(0);
    expect(nonGitResult.retrievalAblation['graph-augmented'].mrr).toBeGreaterThan(0);

    // 2. Real isolated temp git repo with 3+ multi-file commits MUST report source === 'target-git'.
    const tempGitDir = mkdtempSync(join(tmpdir(), 'codeatlas-target-git-'));
    try {
      buildGitRepoViaFastImport(tempGitDir, [
        {
          message: 'chore: init core',
          files: [
            { path: 'core/math.ts', content: `export function addOne(x: number): number { return x + 1; }\n` },
            {
              path: 'core/service.ts',
              content: `import { addOne } from './math';\nexport function runService(x: number): number { return addOne(x) * 2; }\n`,
            },
          ],
        },
        {
          message: 'fix: update math and service multiplier 1',
          files: [
            { path: 'core/math.ts', content: `export function addOne(x: number): number { return x + 10; }\n` },
            {
              path: 'core/service.ts',
              content: `import { addOne } from './math';\nexport function runService(x: number): number { return addOne(x) * 3; }\n`,
            },
          ],
        },
        {
          message: 'fix: update math and service multiplier 2',
          files: [
            { path: 'core/math.ts', content: `export function addOne(x: number): number { return x + 20; }\n` },
            {
              path: 'core/service.ts',
              content: `import { addOne } from './math';\nexport function runService(x: number): number { return addOne(x) * 4; }\n`,
            },
          ],
        },
        {
          message: 'fix: update math and service multiplier 3',
          files: [
            { path: 'core/math.ts', content: `export function addOne(x: number): number { return x + 30; }\n` },
            {
              path: 'core/service.ts',
              content: `import { addOne } from './math';\nexport function runService(x: number): number { return addOne(x) * 5; }\n`,
            },
          ],
        },
      ]);

      const targetGitResult = await runGitCochangeBenchmark({
        repoRoot: tempGitDir,
        repoName: 'temp-git-repo',
        providerId: 'hashed-ngram',
        maxCommits: 5,
        topK: 10,
      });
      expect(targetGitResult.source).toBe('target-git');
      expect(targetGitResult.commitsEvaluated).toBe(3);
      expect(targetGitResult.impactAccuracy.hitRate).toBe(1);
    } finally {
      safeRemoveTempDir(tempGitDir);
    }
  });

  it('executes full CodeAtlasBenchmarkRunner suite and exports json/csv/markdown/latex', async () => {
    const runner = new CodeAtlasBenchmarkRunner({ fixturesDir: FIXTURES_DIR });
    const suiteResult = await runner.run({
      suites: ['performance', 'incremental', 'git-cochange', 'swebench-sample', 'abstraction'],
      provider: 'hashed-ngram',
      scalePreset: 'quick',
      maxCommits: 5,
      topK: 10,
    });

    expect(suiteResult.runId).toMatch(/^bench-/);
    expect(suiteResult.performance).toBeDefined();
    expect(suiteResult.incremental).toBeDefined();
    expect(suiteResult.gitCochange).toBeDefined();
    expect(suiteResult.sweBench).toBeDefined();
    expect(suiteResult.abstraction).toBeDefined();
    expect(suiteResult.abstraction!.scaleTiers).toHaveLength(3);

    const charts = runner.generateCharts(suiteResult);
    expect(charts.map((c) => c.filename)).toEqual([
      'ablation-comparison.svg',
      'incremental-speedup.svg',
      'scaling-throughput.svg',
    ]);
    for (const chart of charts) {
      expect(chart.svg.startsWith('<svg ')).toBe(true);
      expect(chart.svg).not.toContain('NaN');
    }

    const jsonOut = exportBenchmarkReport(suiteResult, 'json');
    expect(jsonOut.extension).toBe('json');
    expect(JSON.parse(jsonOut.content).runId).toBe(suiteResult.runId);

    const csvOut = exportBenchmarkReport(suiteResult, 'csv');
    expect(csvOut.extension).toBe('csv');
    expect(csvOut.content).toContain('section,group,metric,value,unit,notes');
    expect(csvOut.content).toContain('swebench-sample');
    expect(csvOut.content).toContain('abstraction');

    const mdOut = exportBenchmarkReport(suiteResult, 'markdown');
    expect(mdOut.extension).toBe('md');
    expect(mdOut.content).toContain('| Mode | Recall@5 |');
    expect(mdOut.content).toContain('## 5. Architectural Abstraction');

    const texOut = runner.formatExport(suiteResult, 'latex');
    expect(texOut.extension).toBe('tex');
    expect(texOut.content).toContain('\\begin{table}');
    expect(texOut.content).toContain('\\toprule');
    expect(texOut.content).toContain('\\midrule');
    expect(texOut.content).toContain('\\bottomrule');
    expect(texOut.content).toContain('\\end{table}');
    expect(texOut.content).toContain('tab:codeatlas_abstraction_summary');
  }, 240_000);
});
