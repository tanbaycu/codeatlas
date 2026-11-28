import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IndexPipeline, SqliteGraphStore } from '@codeatlas/core';
import { createCliProgram, resolveNodeByQuery } from '../src/index.js';

const THIS_DIR = fileURLToPath(new URL('.', import.meta.url));
const FIXTURE_POLYGLOT_DIR = resolve(THIS_DIR, '../../../fixtures/sample-polyglot');

describe('@codeatlas/cli', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  it('resolves fuzzy node queries across id, filePath, and symbol name', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'codeatlas-cli-test-'));
    tempDirs.push(dir);
    const dbPath = join(dir, 'cli.db');

    const store = new SqliteGraphStore(dbPath);
    try {
      const pipeline = new IndexPipeline({ store });
      const indexed = await pipeline.indexLocal({ path: FIXTURE_POLYGLOT_DIR });
      const graph = store.loadGraph(indexed.repo.repoId)!;
      const metricsMap = new Map(
        store.loadNodeMetrics(indexed.repo.repoId).map((m) => [m.nodeId, m]),
      );

      const byFile = resolveNodeByQuery(graph, 'ts/models.ts', metricsMap);
      expect(byFile.kind).toBe('file');
      expect(byFile.filePath).toBe('ts/models.ts');

      const bySymbol = resolveNodeByQuery(graph, 'UserRecord', metricsMap);
      expect(bySymbol.name).toBe('UserRecord');
    } finally {
      store.close();
    }
  }, 25_000);

  it('runs index, analyze, impact, and cycles commands with --json output', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'codeatlas-cli-cmd-'));
    tempDirs.push(dir);
    const dbPath = join(dir, 'cli-cmd.db');

    const logs: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    });

    const program = createCliProgram();
    program.exitOverride();

    await program.parseAsync([
      'node',
      'codeatlas',
      'index',
      FIXTURE_POLYGLOT_DIR,
      '--db',
      dbPath,
      '--json',
    ]);
    const indexJson = JSON.parse(logs.pop()!) as { repo: { repoId: string }; summary: { totalFiles: number } };
    expect(indexJson.summary.totalFiles).toBeGreaterThanOrEqual(10);

    await program.parseAsync([
      'node',
      'codeatlas',
      'cycles',
      FIXTURE_POLYGLOT_DIR,
      '--db',
      dbPath,
      '--level',
      'file',
      '--json',
    ]);
    const cyclesJson = JSON.parse(logs.pop()!) as { totalCycles: number };
    expect(cyclesJson.totalCycles).toBeGreaterThanOrEqual(2);

    await program.parseAsync([
      'node',
      'codeatlas',
      'impact',
      FIXTURE_POLYGLOT_DIR,
      '--db',
      dbPath,
      '--node',
      'ts/models.ts',
      '--direction',
      'upstream',
      '--depth',
      '2',
      '--json',
    ]);
    const impactJson = JSON.parse(logs.pop()!) as { result: { totalAffected: number } };
    expect(impactJson.result.totalAffected).toBeGreaterThan(0);

    await program.parseAsync([
      'node',
      'codeatlas',
      'analyze',
      FIXTURE_POLYGLOT_DIR,
      '--db',
      dbPath,
    ]);
    const analyzeText = logs.pop()!;
    expect(analyzeText).toContain('Top 10 PageRank Architectural Hubs');
    expect(analyzeText).toContain('Tarjan SCC Circular Dependencies');

    await program.parseAsync([
      'node',
      'codeatlas',
      'index',
      FIXTURE_POLYGLOT_DIR,
      '--db',
      dbPath,
      '--with-retrieval',
      '--provider',
      'hashed-ngram',
      '--json',
    ]);
    const indexWithRetrieval = JSON.parse(logs.pop()!) as {
      retrieval?: { indexMeta: { providerId: string; chunkCount: number } };
    };
    expect(indexWithRetrieval.retrieval?.indexMeta.providerId).toBe('hashed-ngram');
    expect(indexWithRetrieval.retrieval?.indexMeta.chunkCount).toBeGreaterThan(0);

    await program.parseAsync([
      'node',
      'codeatlas',
      'search',
      FIXTURE_POLYGLOT_DIR,
      'worker format',
      '--ablation',
      '--provider',
      'hashed-ngram',
      '--db',
      dbPath,
      '--json',
    ]);
    const ablationOut = JSON.parse(logs.pop()!) as {
      results: Record<'bm25' | 'vector' | 'hybrid' | 'graph-augmented', { hits: unknown[] }>;
    };
    expect(ablationOut.results.bm25.hits.length).toBeGreaterThan(0);
    expect(ablationOut.results['graph-augmented'].hits.length).toBeGreaterThan(0);

    await program.parseAsync([
      'node',
      'codeatlas',
      'search',
      FIXTURE_POLYGLOT_DIR,
      'BaseWorker',
      '--mode',
      'bm25',
      '--db',
      dbPath,
      '--json',
    ]);
    const singleSearchOut = JSON.parse(logs.pop()!) as {
      result: { mode: string; hits: unknown[] };
    };
    expect(singleSearchOut.result.mode).toBe('bm25');
    expect(singleSearchOut.result.hits.length).toBeGreaterThan(0);
  }, 45_000);

  it('runs incremental index and benchmark suite commands cleanly', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'codeatlas-cli-p3-'));
    tempDirs.push(dir);
    const dbPath = join(dir, 'cli-p3.db');

    const logs: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    });

    const program = createCliProgram();
    program.exitOverride();

    await program.parseAsync([
      'node',
      'codeatlas',
      'index',
      FIXTURE_POLYGLOT_DIR,
      '--db',
      dbPath,
      '--json',
    ]);
    logs.pop();

    await program.parseAsync([
      'node',
      'codeatlas',
      'index',
      FIXTURE_POLYGLOT_DIR,
      '--incremental',
      '--db',
      dbPath,
      '--json',
    ]);
    const incIndexOut = JSON.parse(logs.pop()!) as {
      report: { mode: string; reparsedFiles: number };
    };
    expect(incIndexOut.report.mode).toBe('hash-diff');
    expect(incIndexOut.report.reparsedFiles).toBe(0);

    await program.parseAsync([
      'node',
      'codeatlas',
      'benchmark',
      FIXTURE_POLYGLOT_DIR,
      '--suite',
      'swebench-sample',
      '--provider',
      'hashed-ngram',
      '--scale',
      'quick',
      '--db',
      dbPath,
      '--json',
    ]);
    const benchOut = JSON.parse(logs.pop()!) as {
      runId: string;
      sweBench?: { casesEvaluated: number };
    };
    expect(benchOut.runId).toBeTruthy();
    expect(benchOut.sweBench?.casesEvaluated).toBeGreaterThanOrEqual(8);
  }, 60_000);

  it('runs abstract (--json, --mermaid, --svg) and benchmark --suite abstraction --charts-dir --report-out cleanly', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'codeatlas-cli-p4-'));
    tempDirs.push(dir);
    const dbPath = join(dir, 'cli-p4.db');
    const svgOut = join(dir, 'nested', 'main-seq.svg');
    const chartsDir = join(dir, 'artifacts', 'charts');
    const reportOut = join(dir, 'artifacts', 'empirical-report.md');

    const logs: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    });

    const program = createCliProgram();
    program.exitOverride();

    // 1. abstract --mode directory --json
    await program.parseAsync([
      'node',
      'codeatlas',
      'abstract',
      FIXTURE_POLYGLOT_DIR,
      '--mode',
      'directory',
      '--depth',
      '2',
      '--db',
      dbPath,
      '--json',
    ]);
    const dirAbstract = JSON.parse(logs.pop()!) as {
      mode: string;
      modules: unknown[];
      summary: { moduleCount: number; modularityQ: number };
    };
    expect(dirAbstract.mode).toBe('directory');
    expect(dirAbstract.modules.length).toBeGreaterThan(0);
    expect(Number.isFinite(dirAbstract.summary.modularityQ)).toBe(true);

    // 2. abstract --mode community --mermaid --svg <tmp-file>
    await program.parseAsync([
      'node',
      'codeatlas',
      'abstract',
      FIXTURE_POLYGLOT_DIR,
      '--mode',
      'community',
      '--resolution',
      '1.1',
      '--svg',
      svgOut,
      '--mermaid',
      '--db',
      dbPath,
    ]);
    const mermaidOut = logs.pop()!;
    expect(mermaidOut).toContain('flowchart TB');
    expect(existsSync(svgOut)).toBe(true);
    const svgContent = readFileSync(svgOut, 'utf8');
    expect(svgContent).toContain('<svg');
    expect(svgContent).toContain('</svg>');

    // 3. abstract default human-readable Vietnamese output
    await program.parseAsync([
      'node',
      'codeatlas',
      'abstract',
      FIXTURE_POLYGLOT_DIR,
      '--db',
      dbPath,
    ]);
    const humanAbstract = logs.pop()!;
    expect(humanAbstract).toContain('CodeAtlas Architectural Abstraction');
    expect(humanAbstract).toContain('Modularity Q=');

    // 4. benchmark --suite abstraction,swebench-sample --charts-dir --report-out --json
    await program.parseAsync([
      'node',
      'codeatlas',
      'benchmark',
      FIXTURE_POLYGLOT_DIR,
      '--suite',
      'abstraction,swebench-sample',
      '--provider',
      'hashed-ngram',
      '--scale',
      'quick',
      '--charts-dir',
      chartsDir,
      '--report-out',
      reportOut,
      '--db',
      dbPath,
      '--json',
    ]);
    const benchP4 = JSON.parse(logs.pop()!) as {
      suites: string[];
      abstraction?: { scaleTiers: unknown[] };
    };
    expect(benchP4.suites).toEqual(['abstraction', 'swebench-sample']);
    expect(benchP4.abstraction?.scaleTiers.length).toBeGreaterThan(0);

    const expectedCharts = [
      'main-sequence-directory.svg',
      'dsm-matrix.svg',
      'main-sequence-community.svg',
      'ablation-comparison.svg',
      'scaling-throughput.svg',
    ];
    for (const filename of expectedCharts) {
      const p = join(chartsDir, filename);
      expect(existsSync(p)).toBe(true);
      const xml = readFileSync(p, 'utf8');
      expect(xml).toContain('<svg');
      expect(xml).toContain('</svg>');
    }

    expect(existsSync(reportOut)).toBe(true);
    const reportMd = readFileSync(reportOut, 'utf8');
    expect(reportMd).toContain('flowchart TB');
    expect(reportMd).toContain('charts/main-sequence-directory.svg');
    expect(reportMd).toContain('charts/ablation-comparison.svg');
  }, 60_000);
});
