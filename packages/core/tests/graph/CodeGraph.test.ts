import { describe, expect, it } from 'vitest';
import { CodeGraph } from '../../src/graph/index.js';
import {
  DEFAULT_EDGE_WEIGHTS,
  type EdgeKind,
  type GraphEdge,
  type GraphNode,
  type SupportedLanguage,
} from '../../src/types/graph.js';

function makeFileNode(
  filePath: string,
  language: SupportedLanguage = 'typescript',
): GraphNode {
  const norm = filePath.replace(/\\/g, '/');
  return {
    id: `file:${norm}`,
    kind: 'file',
    name: norm.split('/').pop() ?? norm,
    qualifiedName: norm,
    filePath: filePath,
    language,
  };
}

function makeSymbolNode(
  filePath: string,
  qualifiedName: string,
  kind: Exclude<GraphNode['kind'], 'file'> = 'function',
  language: SupportedLanguage = 'typescript',
): GraphNode {
  const norm = filePath.replace(/\\/g, '/');
  return {
    id: `sym:${norm}#${qualifiedName}`,
    kind,
    name: qualifiedName.split('.').pop() ?? qualifiedName,
    qualifiedName,
    filePath,
    language,
    complexity: 2,
    loc: 10,
  };
}

function makeEdge(
  source: string,
  target: string,
  kind: EdgeKind,
  weight = DEFAULT_EDGE_WEIGHTS[kind],
  id = `${kind}:${source}->${target}`,
): GraphEdge {
  return { id, source, target, kind, weight };
}

describe('CodeGraph', () => {
  it('quản lý đỉnh, cạnh, chỉ mục fileSymbols và chuẩn hóa đường dẫn Windows', () => {
    const graph = new CodeGraph();
    const fileA = makeFileNode('src\\a.ts');
    const fnA = makeSymbolNode('src\\a.ts', 'alpha');
    const fileB = makeFileNode('src/b.py', 'python');
    const fnB = makeSymbolNode('src/b.py', 'beta', 'class', 'python');

    graph.addNode(fileA).addNode(fnA).addNode(fileB).addNode(fnB);

    expect(graph.nodeCount).toBe(4);
    expect(graph.hasNode('file:src/a.ts')).toBe(true);
    expect(graph.getNode('file:src/a.ts')?.filePath).toBe('src/a.ts');
    expect(graph.getFileNodes().map((n) => n.id)).toEqual([
      'file:src/a.ts',
      'file:src/b.py',
    ]);
    expect(graph.getSymbolNodes().map((n) => n.id)).toEqual([
      'sym:src/a.ts#alpha',
      'sym:src/b.py#beta',
    ]);

    expect(graph.getSymbolsInFile('src\\a.ts').map((n) => n.id)).toEqual([
      'sym:src/a.ts#alpha',
    ]);
    expect(graph.getSymbolsInFile('src/a.ts').map((n) => n.id)).toEqual([
      'sym:src/a.ts#alpha',
    ]);

    expect(
      graph.addEdge(makeEdge('file:src/a.ts', 'sym:src/a.ts#alpha', 'DEFINES')),
    ).toBe(true);
    expect(
      graph.addEdge(makeEdge('sym:src/a.ts#alpha', 'sym:src/b.py#beta', 'CALLS')),
    ).toBe(true);
    // Cạnh thiếu đỉnh nguồn hoặc đích phải bị từ chối an toàn
    expect(graph.addEdge(makeEdge('missing:1', 'file:src/a.ts', 'IMPORTS'))).toBe(
      false,
    );
    expect(graph.addEdge(makeEdge('file:src/a.ts', 'missing:2', 'IMPORTS'))).toBe(
      false,
    );

    expect(graph.edgeCount).toBe(2);
    expect(graph.getOutEdges('sym:src/a.ts#alpha')).toHaveLength(1);
    expect(graph.getOutEdges('sym:src/a.ts#alpha', ['IMPORTS'])).toHaveLength(0);
    expect(graph.getInEdges('sym:src/b.py#beta', ['CALLS'])).toHaveLength(1);
    expect(graph.getNodes({ language: 'python' })).toHaveLength(2);
    expect(graph.getNodes({ filePath: 'src\\a.ts' })).toHaveLength(2);
    expect(graph.getEdges({ kind: 'CALLS' })).toHaveLength(1);
  });

  it('hỗ trợ upsert đỉnh và cạnh mà không làm trùng lặp danh sách kề hay fileSymbols', () => {
    const graph = new CodeGraph();
    graph
      .addNode(makeFileNode('a.ts'))
      .addNode(makeFileNode('b.ts'))
      .addNode(makeSymbolNode('a.ts', 'foo'))
      .addNode(makeSymbolNode('a.ts', 'bar'));

    // Upsert cập nhật filePath của symbol 'foo' sang 'b.ts'
    graph.addNode({
      ...makeSymbolNode('a.ts', 'foo'),
      filePath: 'b.ts',
      name: 'fooUpdated',
    });

    expect(graph.getSymbolsInFile('a.ts').map((n) => n.id)).toEqual([
      'sym:a.ts#bar',
    ]);
    expect(graph.getSymbolsInFile('b.ts').map((n) => n.id)).toEqual([
      'sym:a.ts#foo',
    ]);
    expect(graph.getNode('sym:a.ts#foo')?.name).toBe('fooUpdated');

    // Upsert cạnh trùng ID đổi hướng đích
    graph.addEdge(makeEdge('sym:a.ts#foo', 'sym:a.ts#bar', 'CALLS', 1.0, 'e1'));
    graph.addEdge(makeEdge('sym:a.ts#foo', 'file:b.ts', 'CALLS', 0.8, 'e1'));

    expect(graph.edgeCount).toBe(1);
    expect(graph.getInEdges('sym:a.ts#bar')).toHaveLength(0);
    expect(graph.getInEdges('file:b.ts')).toHaveLength(1);
    expect(graph.getOutEdges('sym:a.ts#foo')[0]?.weight).toBe(0.8);
  });

  it('trích xuất subgraph theo level, language, edgeKinds và focusNodeId + depth', () => {
    const graph = new CodeGraph();
    const fA = makeFileNode('a.ts', 'typescript');
    const fB = makeFileNode('b.ts', 'typescript');
    const fC = makeFileNode('c.py', 'python');
    const sA = makeSymbolNode('a.ts', 'fnA', 'function', 'typescript');
    const sB = makeSymbolNode('b.ts', 'fnB', 'function', 'typescript');
    const sC = makeSymbolNode('c.py', 'fnC', 'function', 'python');

    graph.addNode(fA).addNode(fB).addNode(fC).addNode(sA).addNode(sB).addNode(sC);
    graph.addEdge(makeEdge(fA.id, fB.id, 'IMPORTS'));
    graph.addEdge(makeEdge(fB.id, fC.id, 'IMPORTS'));
    graph.addEdge(makeEdge(fA.id, sA.id, 'DEFINES'));
    graph.addEdge(makeEdge(fB.id, sB.id, 'DEFINES'));
    graph.addEdge(makeEdge(sA.id, sB.id, 'CALLS'));
    graph.addEdge(makeEdge(sB.id, sC.id, 'CALLS'));

    const fileSub = graph.subgraph({ level: 'file' });
    expect(fileSub.getAllNodes().every((n) => n.kind === 'file')).toBe(true);
    expect(fileSub.getAllEdges().every((e) => e.kind === 'IMPORTS')).toBe(true);
    expect(fileSub.edgeCount).toBe(2);

    const symbolSub = graph.subgraph({ level: 'symbol' });
    expect(symbolSub.getAllNodes().every((n) => n.kind !== 'file')).toBe(true);
    expect(symbolSub.getAllEdges().every((e) => e.kind === 'CALLS')).toBe(true);
    expect(symbolSub.edgeCount).toBe(2);

    const tsSub = graph.subgraph({ level: 'all', language: 'typescript' });
    expect(tsSub.nodeCount).toBe(4);
    expect(tsSub.edgeCount).toBe(4);

    // Focus BFS với depth = 1 quanh fnA chỉ qua CALLS: chỉ lấy fnA và fnB
    const focusCallSub = graph.subgraph({
      level: 'all',
      edgeKinds: ['CALLS'],
      focusNodeId: sA.id,
      depth: 1,
    });
    expect(focusCallSub.getAllNodes().map((n) => n.id).sort()).toEqual([
      sA.id,
      sB.id,
    ]);
    expect(focusCallSub.edgeCount).toBe(1);

    // focusNodeId không thuộc tập lọc trả về đồ thị rỗng
    const missingFocus = graph.subgraph({
      level: 'file',
      focusNodeId: sA.id,
      depth: 2,
    });
    expect(missingFocus.nodeCount).toBe(0);
    expect(missingFocus.edgeCount).toBe(0);
  });

  it('tuần tự hóa và khôi phục nguyên vẹn qua toSerialized / fromSerialized', () => {
    const graph = new CodeGraph();
    const fA = makeFileNode('a.ts');
    const fB = makeFileNode('b.ts');
    const sA = makeSymbolNode('a.ts', 'run');
    graph.addNode(fA).addNode(fB).addNode(sA);
    graph.addEdge(makeEdge(fA.id, fB.id, 'IMPORTS', 0.75));
    graph.addEdge(makeEdge(fA.id, sA.id, 'DEFINES', 0.5));

    const serialized = graph.toSerialized('repo-123');
    expect(serialized.repoId).toBe('repo-123');
    expect(serialized.generatedAt).toBeTypeOf('string');

    const restored = CodeGraph.fromSerialized(serialized);
    expect(restored.nodeCount).toBe(graph.nodeCount);
    expect(restored.edgeCount).toBe(graph.edgeCount);
    expect(restored.getSymbolsInFile('a.ts')).toHaveLength(1);
    expect(restored.getOutEdges(fA.id)).toHaveLength(2);
  });
});
