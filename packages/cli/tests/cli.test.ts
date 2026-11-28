import { mkdtempSync, rmSync } from 'node:fs';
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
});
