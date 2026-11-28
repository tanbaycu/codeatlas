import { describe, expect, it } from 'vitest';
import {
  CodeGraph,
  findCircularDependencies,
  findStronglyConnectedComponents,
} from '../../src/graph/index.js';
import type { EdgeKind, GraphNode } from '../../src/types/graph.js';

function addFile(graph: CodeGraph, path: string): string {
  const id = `file:${path}`;
  graph.addNode({
    id,
    kind: 'file',
    name: path,
    qualifiedName: path,
    filePath: path,
    language: 'typescript',
  });
  return id;
}

function addSym(graph: CodeGraph, path: string, name: string): string {
  const id = `sym:${path}#${name}`;
  const node: GraphNode = {
    id,
    kind: 'function',
    name,
    qualifiedName: name,
    filePath: path,
    language: 'typescript',
  };
  graph.addNode(node);
  return id;
}

function connect(
  graph: CodeGraph,
  source: string,
  target: string,
  kind: EdgeKind = 'CALLS',
): void {
  graph.addEdge({
    id: `${kind}:${source}->${target}`,
    source,
    target,
    kind,
    weight: 1.0,
  });
}

describe('Tarjan Iterative SCC', () => {
  it('trả về mảng rỗng cho đồ thị 0 đỉnh và 0 chu trình cho DAG', () => {
    const empty = new CodeGraph();
    expect(findStronglyConnectedComponents(empty)).toEqual([]);
    expect(findCircularDependencies(empty)).toEqual([]);

    const dag = new CodeGraph();
    const a = addFile(dag, 'a.ts');
    const b = addFile(dag, 'b.ts');
    const c = addFile(dag, 'c.ts');
    connect(dag, a, b, 'IMPORTS');
    connect(dag, b, c, 'IMPORTS');
    connect(dag, a, c, 'IMPORTS');

    const sccs = findStronglyConnectedComponents(dag);
    expect(sccs).toHaveLength(3);
    expect(sccs.every((s) => s.size === 1 && !s.isCycle)).toBe(true);
    expect(findCircularDependencies(dag)).toEqual([]);
  });

  it('phát hiện nhiều chu trình rời rạc với ID tất định và bộ đếm internalEdgeCount chính xác', () => {
    const graph = new CodeGraph();
    const fA = addFile(graph, 'cycleA.ts');
    const fB = addFile(graph, 'cycleB.ts');
    const fLonely = addFile(graph, 'lonely.ts');

    const s1 = addSym(graph, 's1.ts', 'fn1');
    const s2 = addSym(graph, 's2.ts', 'fn2');
    const s3 = addSym(graph, 's3.ts', 'fn3');

    // File cycle (2 nodes, 2 edges)
    connect(graph, fA, fB, 'IMPORTS');
    connect(graph, fB, fA, 'IMPORTS');
    connect(graph, fA, fLonely, 'IMPORTS');

    // Symbol cycle (3 nodes, 4 edges nội bộ)
    connect(graph, s1, s2, 'CALLS');
    connect(graph, s2, s3, 'CALLS');
    connect(graph, s3, s1, 'CALLS');
    connect(graph, s1, s3, 'EXTENDS');

    const cycles = findCircularDependencies(graph);
    expect(cycles).toHaveLength(2);

    // Cụm 3 đỉnh phải đứng đầu là scc-1
    expect(cycles[0]).toEqual({
      id: 'scc-1',
      nodeIds: [s1, s2, s3],
      size: 3,
      isCycle: true,
      filePaths: ['s1.ts', 's2.ts', 's3.ts'],
      internalEdgeCount: 4,
    });

    // Cụm 2 đỉnh đứng thứ hai là scc-2
    expect(cycles[1]).toEqual({
      id: 'scc-2',
      nodeIds: [fA, fB],
      size: 2,
      isCycle: true,
      filePaths: ['cycleA.ts', 'cycleB.ts'],
      internalEdgeCount: 2,
    });

    // Lọc riêng level file vs symbol
    const fileCycles = findCircularDependencies(graph, {
      level: 'file',
      edgeKinds: ['IMPORTS'],
    });
    expect(fileCycles).toHaveLength(1);
    expect(fileCycles[0]?.nodeIds).toEqual([fA, fB]);

    const symbolCycles = findCircularDependencies(graph, {
      level: 'symbol',
      edgeKinds: ['CALLS', 'EXTENDS'],
    });
    expect(symbolCycles).toHaveLength(1);
    expect(symbolCycles[0]?.nodeIds).toEqual([s1, s2, s3]);
  });

  it('xử lý chính xác self-loop theo cờ includeSelfLoops', () => {
    const graph = new CodeGraph();
    const rec = addSym(graph, 'rec.ts', 'recurse');
    const other = addSym(graph, 'other.ts', 'other');
    connect(graph, rec, rec, 'CALLS');
    connect(graph, rec, other, 'CALLS');

    const withSelfLoop = findCircularDependencies(graph);
    expect(withSelfLoop).toHaveLength(1);
    expect(withSelfLoop[0]).toMatchObject({
      id: 'scc-1',
      nodeIds: [rec],
      size: 1,
      isCycle: true,
      internalEdgeCount: 1,
    });

    const withoutSelfLoop = findCircularDependencies(graph, {
      includeSelfLoops: false,
    });
    expect(withoutSelfLoop).toEqual([]);
  });

  it('chạy chuỗi tuyến tính 15.000 đỉnh mà không bị tràn stack JS', () => {
    const graph = new CodeGraph();
    const count = 15_000;
    for (let i = 0; i < count; i++) {
      addSym(graph, 'chain.ts', `n${String(i).padStart(5, '0')}`);
    }
    for (let i = 0; i < count - 1; i++) {
      connect(
        graph,
        `sym:chain.ts#n${String(i).padStart(5, '0')}`,
        `sym:chain.ts#n${String(i + 1).padStart(5, '0')}`,
        'CALLS',
      );
    }

    const sccs = findStronglyConnectedComponents(graph);
    expect(sccs).toHaveLength(count);
    expect(findCircularDependencies(graph)).toEqual([]);

    // Đóng vòng từ đỉnh cuối về đỉnh đầu tạo thành 1 SCC khổng lồ 15.000 đỉnh
    connect(
      graph,
      `sym:chain.ts#n${String(count - 1).padStart(5, '0')}`,
      `sym:chain.ts#n00000`,
      'CALLS',
    );
    const bigCycles = findCircularDependencies(graph);
    expect(bigCycles).toHaveLength(1);
    expect(bigCycles[0]?.size).toBe(count);
    expect(bigCycles[0]?.internalEdgeCount).toBe(count);
  });
});
