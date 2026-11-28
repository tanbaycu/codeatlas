import { describe, expect, it } from 'vitest';
import { CodeGraph, computePageRank } from '../../src/graph/index.js';
import type { EdgeKind } from '../../src/types/graph.js';

function addSym(graph: CodeGraph, name: string): string {
  const id = `sym:app.ts#${name}`;
  graph.addNode({
    id,
    kind: 'function',
    name,
    qualifiedName: name,
    filePath: 'app.ts',
    language: 'typescript',
  });
  return id;
}

function addEdge(
  graph: CodeGraph,
  source: string,
  target: string,
  kind: EdgeKind,
  weight: number,
): void {
  graph.addEdge({
    id: `${kind}:${source}->${target}`,
    source,
    target,
    kind,
    weight,
  });
}

describe('Weighted PageRank & Personalized PageRank', () => {
  it('bảo vệ đồ thị rỗng và trường hợp maxIterations = 0', () => {
    const empty = new CodeGraph();
    expect(computePageRank(empty)).toEqual({
      scores: {},
      iterations: 0,
      converged: true,
      delta: 0,
    });

    const single = new CodeGraph();
    const a = addSym(single, 'a');
    const zeroIter = computePageRank(single, { maxIterations: 0 });
    expect(zeroIter.scores[a]).toBe(1);
    expect(zeroIter.iterations).toBe(0);
    expect(zeroIter.converged).toBe(false);
  });

  it('bảo toàn tổng khối lượng xác suất ≈ 1.0 ngay cả khi có nhiều dangling node', () => {
    const graph = new CodeGraph();
    const hub = addSym(graph, 'hub');
    const leaf1 = addSym(graph, 'leaf1');
    const leaf2 = addSym(graph, 'leaf2');
    const leaf3 = addSym(graph, 'leaf3');
    const isolated = addSym(graph, 'isolated');

    addEdge(graph, leaf1, hub, 'CALLS', 1.0);
    addEdge(graph, leaf2, hub, 'CALLS', 1.0);
    addEdge(graph, leaf3, hub, 'CALLS', 1.0);

    const res = computePageRank(graph);
    const totalMass = Object.values(res.scores).reduce((acc, val) => acc + val, 0);

    expect(res.converged).toBe(true);
    expect(res.delta).toBeLessThan(1e-6);
    expect(totalMass).toBeCloseTo(1.0, 9);

    // Hub được 3 node gọi vào phải có thứ hạng cao hơn hẳn các leaf và đỉnh cô lập
    expect(res.scores[hub]!).toBeGreaterThan(res.scores[leaf1]!);
    expect(res.scores[hub]!).toBeGreaterThan(res.scores[isolated]!);
    expect(res.scores[leaf1]!).toBeCloseTo(res.scores[leaf2]!, 10);
  });

  it('nhạy với trọng số cạnh khi weighted=true và bỏ qua trọng số khi weighted=false', () => {
    const graph = new CodeGraph();
    const src = addSym(graph, 'src');
    const heavyTarget = addSym(graph, 'heavyTarget');
    const lightTarget = addSym(graph, 'lightTarget');

    addEdge(graph, src, heavyTarget, 'CALLS', 1.0);
    addEdge(graph, src, lightTarget, 'DEFINES', 0.2);

    const weightedRes = computePageRank(graph, { weighted: true });
    expect(weightedRes.scores[heavyTarget]!).toBeGreaterThan(
      weightedRes.scores[lightTarget]!,
    );

    const unweightedRes = computePageRank(graph, { weighted: false });
    expect(unweightedRes.scores[heavyTarget]!).toBeCloseTo(
      unweightedRes.scores[lightTarget]!,
      10,
    );
  });

  it('hỗ trợ lọc edgeKinds chính xác', () => {
    const graph = new CodeGraph();
    const a = addSym(graph, 'a');
    const b = addSym(graph, 'b');
    const c = addSym(graph, 'c');

    addEdge(graph, a, b, 'CALLS', 1.0);
    addEdge(graph, a, c, 'IMPORTS', 0.75);

    const callsOnly = computePageRank(graph, { edgeKinds: ['CALLS'] });
    expect(callsOnly.scores[b]!).toBeGreaterThan(callsOnly.scores[c]!);
    expect(callsOnly.scores[c]!).toBeCloseTo(callsOnly.scores[a]!, 9);
  });

  it('tập trung điểm PPR vào seed và láng giềng gần vượt qua hub ở xa', () => {
    const graph = new CodeGraph();
    // Cụm seed -> neighbor -> farChild
    const seed = addSym(graph, 'seed');
    const seedNeighbor = addSym(graph, 'seedNeighbor');
    // Cụm hub lớn tách rời có 6 node gọi vào
    const distantHub = addSym(graph, 'distantHub');
    for (let i = 0; i < 6; i++) {
      const caller = addSym(graph, `hubCaller${i}`);
      addEdge(graph, caller, distantHub, 'CALLS', 1.0);
    }
    addEdge(graph, seed, seedNeighbor, 'CALLS', 1.0);

    const globalRes = computePageRank(graph);
    expect(globalRes.scores[distantHub]!).toBeGreaterThan(globalRes.scores[seed]!);

    const pprRes = computePageRank(graph, {
      personalization: { [seed]: 5.0 },
    });
    const totalMass = Object.values(pprRes.scores).reduce((acc, v) => acc + v, 0);

    expect(pprRes.converged).toBe(true);
    expect(totalMass).toBeCloseTo(1.0, 5);
    expect(pprRes.scores[seed]!).toBeGreaterThan(pprRes.scores[seedNeighbor]!);
    expect(pprRes.scores[seedNeighbor]!).toBeGreaterThan(pprRes.scores[distantHub]!);
    expect(pprRes.scores[distantHub]!).toBeCloseTo(0, 6);
  });

  it('tái phân phối khối lượng dangling node về các seed trong PPR', () => {
    const graph = new CodeGraph();
    const seed = addSym(graph, 'seed');
    const danglingSink = addSym(graph, 'danglingSink');
    const unrelated = addSym(graph, 'unrelated');

    addEdge(graph, seed, danglingSink, 'CALLS', 1.0);

    const ppr = computePageRank(graph, {
      personalization: { [seed]: 1.0 },
    });
    const totalMass = Object.values(ppr.scores).reduce((acc, v) => acc + v, 0);

    expect(totalMass).toBeCloseTo(1.0, 5);
    // Dangling sink trả xác suất về seed, không rò rỉ sang unrelated
    expect(ppr.scores[unrelated]!).toBeCloseTo(0, 9);
    expect(ppr.scores[seed]!).toBeGreaterThan(ppr.scores[danglingSink]!);
    expect(ppr.scores[danglingSink]!).toBeGreaterThan(0.3);
  });

  it('lan truyền hai chiều (bidirectional) nâng hạng caller của seed trong PPR', () => {
    const graph = new CodeGraph();
    const caller = addSym(graph, 'caller');
    const seed = addSym(graph, 'seed');
    const callee = addSym(graph, 'callee');
    const unrelated = addSym(graph, 'unrelated');

    // caller -> seed -> callee
    addEdge(graph, caller, seed, 'CALLS', 1.0);
    addEdge(graph, seed, callee, 'CALLS', 1.0);

    const forwardOnly = computePageRank(graph, {
      personalization: { [seed]: 1.0 },
      bidirectional: false,
    });
    // Chỉ đi xuôi không bao giờ quay ngược lại caller
    expect(forwardOnly.scores[caller]!).toBeCloseTo(0, 9);
    expect(forwardOnly.scores[callee]!).toBeGreaterThan(0.3);

    const bidir = computePageRank(graph, {
      personalization: { [seed]: 1.0 },
      bidirectional: true,
      reverseEdgeWeightFactor: 0.6,
    });
    const totalMass = Object.values(bidir.scores).reduce((acc, v) => acc + v, 0);

    expect(totalMass).toBeCloseTo(1.0, 5);
    expect(bidir.scores[caller]!).toBeGreaterThan(0.1);
    expect(bidir.scores[callee]!).toBeGreaterThan(bidir.scores[caller]!);
    expect(bidir.scores[caller]!).toBeGreaterThan(bidir.scores[unrelated]!);
    expect(bidir.scores[unrelated]!).toBeCloseTo(0, 9);
  });

  it('fallback về phân bố đều 1/N khi personalization chứa toàn khóa không hợp lệ hoặc trọng số <= 0', () => {
    const graph = new CodeGraph();
    const a = addSym(graph, 'a');
    const b = addSym(graph, 'b');
    addEdge(graph, a, b, 'CALLS', 1.0);

    const baseline = computePageRank(graph);
    const invalidSeeds = computePageRank(graph, {
      personalization: {
        'missing:node': 10,
        [a]: 0,
        [b]: -5,
        'nan:node': Number.NaN,
      },
    });
    const emptySeeds = computePageRank(graph, { personalization: {} });

    expect(invalidSeeds.scores[a]).toBeCloseTo(baseline.scores[a]!, 10);
    expect(invalidSeeds.scores[b]).toBeCloseTo(baseline.scores[b]!, 10);
    expect(emptySeeds.scores[a]).toBeCloseTo(baseline.scores[a]!, 10);
    expect(emptySeeds.scores[b]).toBeCloseTo(baseline.scores[b]!, 10);
  });
});
