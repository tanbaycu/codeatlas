import { describe, expect, it } from 'vitest';
import {
  CodeGraph,
  computeNodeMetrics,
  computePageRank,
  computeRepoMetricsSummary,
  findCircularDependencies,
} from '../../src/graph/index.js';
import type { StageTimingsMs } from '../../src/types/analysis.js';

const SAMPLE_TIMINGS: StageTimingsMs = {
  scan: 12,
  parse: 45,
  graphBuild: 8,
  algorithms: 5,
  persist: 10,
  total: 80,
};

describe('Node & Repository Metrics', () => {
  it('tính đúng degree, weightedDegree, Martin Instability và thông tin SCC', () => {
    const graph = new CodeGraph();
    graph.addNode({
      id: 'file:a.ts',
      kind: 'file',
      name: 'a.ts',
      qualifiedName: 'a.ts',
      filePath: 'a.ts',
      language: 'typescript',
      loc: 20,
    });
    graph.addNode({
      id: 'file:b.ts',
      kind: 'file',
      name: 'b.ts',
      qualifiedName: 'b.ts',
      filePath: 'b.ts',
      language: 'typescript',
      loc: 30,
    });
    graph.addNode({
      id: 'sym:a.ts#fn',
      kind: 'function',
      name: 'fn',
      qualifiedName: 'fn',
      filePath: 'a.ts',
      language: 'typescript',
      complexity: 4,
      loc: 12,
    });
    graph.addNode({
      id: 'file:isolated.py',
      kind: 'file',
      name: 'isolated.py',
      qualifiedName: 'isolated.py',
      filePath: 'isolated.py',
      language: 'python',
      loc: 5,
    });

    graph.addEdge({
      id: 'e1',
      source: 'file:a.ts',
      target: 'file:b.ts',
      kind: 'IMPORTS',
      weight: 0.75,
    });
    graph.addEdge({
      id: 'e2',
      source: 'file:b.ts',
      target: 'file:a.ts',
      kind: 'IMPORTS',
      weight: 0.75,
    });
    graph.addEdge({
      id: 'e3',
      source: 'file:a.ts',
      target: 'sym:a.ts#fn',
      kind: 'DEFINES',
      weight: 0.5,
    });

    const pageRank = computePageRank(graph);
    const cycles = findCircularDependencies(graph);
    const metrics = computeNodeMetrics(graph, pageRank, cycles);

    const aMetrics = metrics.get('file:a.ts')!;
    expect(aMetrics.inDegree).toBe(1);
    expect(aMetrics.outDegree).toBe(2);
    expect(aMetrics.weightedInDegree).toBeCloseTo(0.75, 6);
    expect(aMetrics.weightedOutDegree).toBeCloseTo(1.25, 6);
    expect(aMetrics.instability).toBeCloseTo(2 / 3, 6);
    expect(aMetrics.inCycle).toBe(true);
    expect(aMetrics.sccId).toBe('scc-1');

    const symMetrics = metrics.get('sym:a.ts#fn')!;
    expect(symMetrics.instability).toBe(0);
    expect(symMetrics.inCycle).toBe(false);
    expect(symMetrics.sccId).toBeUndefined();
    expect(symMetrics.complexity).toBe(4);
    expect(symMetrics.loc).toBe(12);

    const isolatedMetrics = metrics.get('file:isolated.py')!;
    expect(isolatedMetrics.instability).toBe(0);
    expect(isolatedMetrics.inCycle).toBe(false);

    const summary = computeRepoMetricsSummary({
      repoId: 'repo-test',
      graph,
      pageRank,
      cycles,
      nodeMetrics: metrics,
      timingsMs: SAMPLE_TIMINGS,
      indexedAt: '2026-11-26T00:00:00.000Z',
    });

    expect(summary.totalFiles).toBe(3);
    expect(summary.totalSymbols).toBe(1);
    expect(summary.totalNodes).toBe(4);
    expect(summary.totalEdges).toBe(3);
    expect(summary.languageBreakdown).toEqual({ typescript: 3, python: 1 });
    expect(summary.edgeKindBreakdown).toEqual({ IMPORTS: 2, DEFINES: 1 });
    expect(summary.nodeKindBreakdown).toEqual({ file: 3, function: 1 });
    expect(summary.cycleCount).toBe(1);
    expect(summary.largestCycleSize).toBe(2);
    expect(summary.density).toBeCloseTo(3 / (4 * 3), 9);
    expect(summary.avgDegree).toBeCloseTo((2 * 3) / 4, 9);
    expect(summary.indexedAt).toBe('2026-11-26T00:00:00.000Z');
  });

  it('giới hạn topRankedNodes tối đa 15 phần tử sắp xếp giảm dần theo PageRank', () => {
    const graph = new CodeGraph();
    for (let i = 0; i < 20; i++) {
      graph.addNode({
        id: `sym:m.ts#f${i}`,
        kind: 'function',
        name: `f${i}`,
        qualifiedName: `f${i}`,
        filePath: 'm.ts',
        language: 'typescript',
      });
    }
    for (let i = 1; i < 20; i++) {
      graph.addEdge({
        id: `c:${i}`,
        source: `sym:m.ts#f${i}`,
        target: 'sym:m.ts#f0',
        kind: 'CALLS',
        weight: 1.0,
      });
    }

    const pageRank = computePageRank(graph);
    const cycles = findCircularDependencies(graph);
    const metrics = computeNodeMetrics(graph, pageRank, cycles);
    const summary = computeRepoMetricsSummary({
      repoId: 'repo-top',
      graph,
      pageRank,
      cycles,
      nodeMetrics: metrics,
      timingsMs: SAMPLE_TIMINGS,
    });

    expect(summary.topRankedNodes).toHaveLength(15);
    expect(summary.topRankedNodes[0]?.nodeId).toBe('sym:m.ts#f0');
    for (let i = 1; i < summary.topRankedNodes.length; i++) {
      expect(summary.topRankedNodes[i - 1]!.pageRank).toBeGreaterThanOrEqual(
        summary.topRankedNodes[i]!.pageRank,
      );
    }
  });
});
