import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CodeGraph,
  computeNodeMetrics,
  computePageRank,
  computeRepoMetricsSummary,
  findCircularDependencies,
} from '../../src/graph/index.js';
import { SqliteGraphStore } from '../../src/storage/index.js';

describe('SqliteGraphStore persistence and security', () => {
  const tempDirs: string[] = [];
  const openStores: SqliteGraphStore[] = [];

  function makeTempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'codeatlas-sqlite-test-'));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    while (openStores.length > 0) {
      openStores.pop()?.close();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  function buildSampleGraph(repoRoot: string): {
    graph: CodeGraph;
  } {
    mkdirSync(join(repoRoot, 'src'), { recursive: true });
    writeFileSync(
      join(repoRoot, 'src', 'a.ts'),
      [
        "import { b } from './b';",
        'export class Alpha {',
        '  run(): number {',
        '    return b();',
        '  }',
        '}',
      ].join('\n'),
      'utf8',
    );
    writeFileSync(
      join(repoRoot, 'src', 'b.ts'),
      [
        "import { Alpha } from './a';",
        'export function b(): number {',
        '  return new Alpha() ? 1 : 0;',
        '}',
      ].join('\n'),
      'utf8',
    );

    const graph = new CodeGraph();
    graph.addNode({
      id: 'file:src/a.ts',
      kind: 'file',
      name: 'a.ts',
      qualifiedName: 'src/a.ts',
      filePath: 'src/a.ts',
      language: 'typescript',
      loc: 6,
    });
    graph.addNode({
      id: 'file:src/b.ts',
      kind: 'file',
      name: 'b.ts',
      qualifiedName: 'src/b.ts',
      filePath: 'src/b.ts',
      language: 'typescript',
      loc: 4,
    });
    graph.addNode({
      id: 'sym:src/a.ts#Alpha',
      kind: 'class',
      name: 'Alpha',
      qualifiedName: 'Alpha',
      filePath: 'src/a.ts',
      language: 'typescript',
      exported: true,
      range: { start: { line: 2, column: 7 }, end: { line: 6, column: 1 } },
      loc: 5,
    });
    graph.addNode({
      id: 'sym:src/a.ts#Alpha.run',
      kind: 'method',
      name: 'run',
      qualifiedName: 'Alpha.run',
      filePath: 'src/a.ts',
      language: 'typescript',
      complexity: 1,
      range: { start: { line: 3, column: 2 }, end: { line: 5, column: 3 } },
      loc: 3,
    });
    graph.addNode({
      id: 'sym:src/b.ts#b',
      kind: 'function',
      name: 'b',
      qualifiedName: 'b',
      filePath: 'src/b.ts',
      language: 'typescript',
      exported: true,
      complexity: 2,
      range: { start: { line: 2, column: 7 }, end: { line: 4, column: 1 } },
      loc: 3,
    });

    graph.addEdge({
      id: 'IMPORTS:file:src/a.ts->file:src/b.ts',
      source: 'file:src/a.ts',
      target: 'file:src/b.ts',
      kind: 'IMPORTS',
      weight: 0.75,
    });
    graph.addEdge({
      id: 'IMPORTS:file:src/b.ts->file:src/a.ts',
      source: 'file:src/b.ts',
      target: 'file:src/a.ts',
      kind: 'IMPORTS',
      weight: 0.75,
    });
    graph.addEdge({
      id: 'DEFINES:file:src/a.ts->sym:src/a.ts#Alpha',
      source: 'file:src/a.ts',
      target: 'sym:src/a.ts#Alpha',
      kind: 'DEFINES',
      weight: 0.5,
    });
    graph.addEdge({
      id: 'DEFINES:sym:src/a.ts#Alpha->sym:src/a.ts#Alpha.run',
      source: 'sym:src/a.ts#Alpha',
      target: 'sym:src/a.ts#Alpha.run',
      kind: 'DEFINES',
      weight: 0.5,
    });
    graph.addEdge({
      id: 'DEFINES:file:src/b.ts->sym:src/b.ts#b',
      source: 'file:src/b.ts',
      target: 'sym:src/b.ts#b',
      kind: 'DEFINES',
      weight: 0.5,
    });
    graph.addEdge({
      id: 'CALLS:sym:src/a.ts#Alpha.run->sym:src/b.ts#b',
      source: 'sym:src/a.ts#Alpha.run',
      target: 'sym:src/b.ts#b',
      kind: 'CALLS',
      weight: 1.0,
    });

    return { graph };
  }

  it('auto-creates parent directory, saves atomically, replaces old snapshots, and reloads accurately', () => {
    const baseDir = makeTempDir();
    const repoRoot = join(baseDir, 'repo');
    const dbPath = join(baseDir, 'nested', '.codeatlas', 'codeatlas.db');
    const { graph } = buildSampleGraph(repoRoot);

    const store = new SqliteGraphStore(dbPath);
    openStores.push(store);
    expect(existsSync(dbPath)).toBe(true);
    expect(store.isOpen()).toBe(true);

    const pr = computePageRank(graph);
    const cycles = findCircularDependencies(graph, { level: 'file' });
    const metrics = computeNodeMetrics(graph, pr, cycles);
    const indexedAt = '2026-11-26T10:00:00.000Z';
    const summary = computeRepoMetricsSummary({
      repoId: 'repo-1',
      graph,
      pageRank: pr,
      cycles,
      nodeMetrics: metrics,
      timingsMs: { scan: 1, parse: 2, graphBuild: 1, algorithms: 1, persist: 1, total: 6 },
      indexedAt,
    });

    store.saveIndexResult({
      repo: {
        repoId: 'repo-1',
        name: 'sample',
        sourceType: 'local',
        sourcePathOrUrl: repoRoot,
        totalFiles: summary.totalFiles,
        totalNodes: summary.totalNodes,
        totalEdges: summary.totalEdges,
        cycleCount: summary.cycleCount,
        indexedAt,
      },
      rootDir: repoRoot,
      graph,
      summary,
      nodeMetrics: metrics,
      cycles: cycles.map((c) => ({ ...c, level: 'file' as const })),
      contentSignature: 'sig-v1',
    });

    expect(store.listRepos()).toHaveLength(1);
    expect(store.getRepo('repo-1')?.name).toBe('sample');
    expect(store.loadSummary('repo-1')).toEqual(summary);
    expect(store.loadCycles('repo-1')).toHaveLength(1);
    expect(store.loadNodeMetrics('repo-1')).toHaveLength(5);

    const reloaded = store.loadGraph('repo-1')!;
    expect(reloaded.getAllNodes()).toHaveLength(5);
    expect(reloaded.getAllEdges()).toHaveLength(6);

    const detail = store.getNodeDetail('repo-1', 'sym:src/a.ts#Alpha.run')!;
    expect(detail.parentNode?.id).toBe('sym:src/a.ts#Alpha');
    expect(detail.outgoing.some((n) => n.node.id === 'sym:src/b.ts#b')).toBe(true);
    expect(detail.sourceSnippet?.startLine).toBe(3);
    expect(detail.sourceSnippet?.content).toContain('return b();');

    // Ghi đè snapshot mới cho cùng repoId không để lại node thừa của snapshot cũ.
    const smallerGraph = new CodeGraph();
    smallerGraph.addNode({
      id: 'file:src/a.ts',
      kind: 'file',
      name: 'a.ts',
      qualifiedName: 'src/a.ts',
      filePath: 'src/a.ts',
      language: 'typescript',
    });
    const pr2 = computePageRank(smallerGraph);
    const metrics2 = computeNodeMetrics(smallerGraph, pr2, []);
    const summary2 = computeRepoMetricsSummary({
      repoId: 'repo-1',
      graph: smallerGraph,
      pageRank: pr2,
      cycles: [],
      nodeMetrics: metrics2,
      timingsMs: { scan: 1, parse: 1, graphBuild: 1, algorithms: 1, persist: 1, total: 5 },
      indexedAt: '2026-11-26T10:05:00.000Z',
    });

    store.saveIndexResult({
      repo: {
        repoId: 'repo-1',
        name: 'sample-v2',
        sourceType: 'local',
        sourcePathOrUrl: repoRoot,
        totalFiles: 1,
        totalNodes: 1,
        totalEdges: 0,
        cycleCount: 0,
        indexedAt: '2026-11-26T10:05:00.000Z',
      },
      rootDir: repoRoot,
      graph: smallerGraph,
      summary: summary2,
      nodeMetrics: metrics2,
      cycles: [],
      contentSignature: 'sig-v2',
    });

    expect(store.listRepos()).toHaveLength(1);
    expect(store.loadGraph('repo-1')!.getAllNodes()).toHaveLength(1);
    expect(store.loadCycles('repo-1')).toHaveLength(0);
    expect(store.loadNodeMetrics('repo-1')).toHaveLength(1);
  });

  it('blocks absolute paths, dotdot traversal, and escaping symlinks in getNodeDetail', () => {
    const baseDir = makeTempDir();
    const repoRoot = join(baseDir, 'repo');
    mkdirSync(repoRoot, { recursive: true });
    writeFileSync(join(baseDir, 'outside.ts'), 'export const leak = "SECRET";\n', 'utf8');

    // Tạo symlink trỏ ra ngoài repo nếu OS cho phép; bỏ qua kiểm tra symlink nếu Windows chưa bật Developer Mode.
    let symlinkCreated = false;
    try {
      symlinkSync(join(baseDir, 'outside.ts'), join(repoRoot, 'escape.ts'));
      symlinkCreated = true;
    } catch {
      symlinkCreated = false;
    }

    const store = new SqliteGraphStore(':memory:');
    openStores.push(store);

    const graph = new CodeGraph();
    graph.addNode({
      id: 'file:../outside.ts',
      kind: 'file',
      name: 'outside.ts',
      qualifiedName: '../outside.ts',
      filePath: '../outside.ts',
      language: 'typescript',
    });
    graph.addNode({
      id: 'file:/etc/passwd',
      kind: 'file',
      name: 'passwd',
      qualifiedName: '/etc/passwd',
      filePath: '/etc/passwd',
      language: 'typescript',
    });
    if (symlinkCreated) {
      graph.addNode({
        id: 'file:escape.ts',
        kind: 'file',
        name: 'escape.ts',
        qualifiedName: 'escape.ts',
        filePath: 'escape.ts',
        language: 'typescript',
      });
    }

    const pr = computePageRank(graph);
    const metrics = computeNodeMetrics(graph, pr, []);
    const summary = computeRepoMetricsSummary({
      repoId: 'sec',
      graph,
      pageRank: pr,
      cycles: [],
      nodeMetrics: metrics,
      timingsMs: { scan: 0, parse: 0, graphBuild: 0, algorithms: 0, persist: 0, total: 0 },
    });

    store.saveIndexResult({
      repo: {
        repoId: 'sec',
        name: 'sec',
        sourceType: 'local',
        sourcePathOrUrl: repoRoot,
        totalFiles: graph.nodeCount,
        totalNodes: graph.nodeCount,
        totalEdges: 0,
        cycleCount: 0,
        indexedAt: summary.indexedAt,
      },
      rootDir: repoRoot,
      graph,
      summary,
      nodeMetrics: metrics,
      cycles: [],
    });

    expect(store.getNodeDetail('sec', 'file:../outside.ts')?.sourceSnippet).toBeUndefined();
    expect(store.getNodeDetail('sec', 'file:/etc/passwd')?.sourceSnippet).toBeUndefined();
    if (symlinkCreated) {
      expect(store.getNodeDetail('sec', 'file:escape.ts')?.sourceSnippet).toBeUndefined();
    }
  });
});
