import { describe, expect, it } from 'vitest';
import { CodeGraph, analyzeImpact } from '../../src/graph/index.js';
import type { EdgeKind } from '../../src/types/graph.js';

function addSym(graph: CodeGraph, filePath: string, name: string): string {
  const id = `sym:${filePath}#${name}`;
  graph.addNode({
    id,
    kind: 'function',
    name,
    qualifiedName: name,
    filePath,
    language: 'typescript',
  });
  return id;
}

function addFile(graph: CodeGraph, filePath: string): string {
  const id = `file:${filePath}`;
  graph.addNode({
    id,
    kind: 'file',
    name: filePath,
    qualifiedName: filePath,
    filePath,
    language: 'typescript',
  });
  return id;
}

function link(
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

describe('Impact Propagation Analysis', () => {
  it('trả về rỗng an toàn khi targetNodeId không tồn tại hoặc maxDepth = 0', () => {
    const graph = new CodeGraph();
    const a = addSym(graph, 'a.ts', 'a');

    expect(analyzeImpact(graph, { targetNodeId: 'missing' })).toEqual({
      targetNodeId: 'missing',
      direction: 'upstream',
      maxDepth: 3,
      impacted: [],
      totalAffected: 0,
      affectedFiles: [],
    });

    expect(analyzeImpact(graph, { targetNodeId: a, maxDepth: 0 })).toEqual({
      targetNodeId: a,
      direction: 'upstream',
      maxDepth: 0,
      impacted: [],
      totalAffected: 0,
      affectedFiles: [],
    });
  });

  it('phân biệt đúng upstream, downstream và both cùng suy giảm đa hop', () => {
    const graph = new CodeGraph();
    const caller2 = addSym(graph, 'ui.ts', 'render');
    const caller1 = addSym(graph, 'ctrl.ts', 'handle');
    const core = addSym(graph, 'core.ts', 'compute');
    const util = addSym(graph, 'util.ts', 'helper');

    // caller2 -> caller1 -> core -> util
    link(graph, caller2, caller1, 'CALLS', 1.0);
    link(graph, caller1, core, 'CALLS', 1.0);
    link(graph, core, util, 'CALLS', 1.0);

    const upstream = analyzeImpact(graph, {
      targetNodeId: core,
      direction: 'upstream',
      maxDepth: 3,
    });
    expect(upstream.totalAffected).toBe(2);
    expect(upstream.impacted.map((i) => i.nodeId)).toEqual([caller1, caller2]);
    expect(upstream.impacted[0]?.depth).toBe(1);
    expect(upstream.impacted[1]?.depth).toBe(2);
    expect(upstream.impacted[0]!.score).toBeGreaterThan(upstream.impacted[1]!.score);
    expect(upstream.impacted[1]?.path).toEqual([core, caller1, caller2]);
    expect(upstream.affectedFiles).toEqual(['ctrl.ts', 'ui.ts']);

    const downstream = analyzeImpact(graph, {
      targetNodeId: core,
      direction: 'downstream',
      maxDepth: 3,
    });
    expect(downstream.impacted.map((i) => i.nodeId)).toEqual([util]);
    expect(downstream.impacted[0]?.path).toEqual([core, util]);

    const both = analyzeImpact(graph, {
      targetNodeId: core,
      direction: 'both',
      maxDepth: 3,
    });
    expect(both.totalAffected).toBe(3);
  });

  it('chọn đường đi có điểm cao nhất trên đồ thị hình thoi (diamond graph)', () => {
    const graph = new CodeGraph();
    const target = addSym(graph, 'target.ts', 'target');
    const weakMid = addSym(graph, 'weak.ts', 'weakMid');
    const strongMid = addSym(graph, 'strong.ts', 'strongMid');
    const topConsumer = addSym(graph, 'top.ts', 'topConsumer');

    // Nhánh yếu: topConsumer -> weakMid -> target
    link(graph, weakMid, target, 'IMPORTS', 0.3);
    link(graph, topConsumer, weakMid, 'CALLS', 1.0);

    // Nhánh mạnh: topConsumer -> strongMid -> target
    link(graph, strongMid, target, 'CALLS', 1.0);
    link(graph, topConsumer, strongMid, 'EXTENDS', 0.95);

    const res = analyzeImpact(graph, {
      targetNodeId: target,
      direction: 'upstream',
      maxDepth: 3,
    });

    const topItem = res.impacted.find((item) => item.nodeId === topConsumer);
    expect(topItem).toBeDefined();
    expect(topItem?.path).toEqual([target, strongMid, topConsumer]);
    expect(topItem?.viaEdgeKind).toBe('EXTENDS');
    expect(topItem?.depth).toBe(2);
  });

  it('ưu tiên đường 2-hop trọng số cao hơn đường 1-hop yếu trong đồ thị hình thoi lệch tầng', () => {
    const graph = new CodeGraph();
    const target = addSym(graph, 't.ts', 'target');
    const relay = addSym(graph, 'r.ts', 'relay');
    const consumer = addSym(graph, 'c.ts', 'consumer');
    const downstreamConsumer = addSym(graph, 'd.ts', 'downstreamConsumer');

    // Đường trực tiếp yếu (1-hop): score = 0.1 * 0.7 = 0.07
    link(graph, consumer, target, 'IMPORTS', 0.1);
    // Đường gián tiếp mạnh (2-hop): score = 1.0 * 0.7 * 0.9 * 0.7 = 0.441
    link(graph, relay, target, 'CALLS', 1.0);
    link(graph, consumer, relay, 'CALLS', 0.9);
    // Hop tiếp theo từ consumer
    link(graph, downstreamConsumer, consumer, 'CALLS', 1.0);

    const res = analyzeImpact(graph, {
      targetNodeId: target,
      direction: 'upstream',
      maxDepth: 3,
    });

    const consumerImpact = res.impacted.find((item) => item.nodeId === consumer);
    expect(consumerImpact?.depth).toBe(2);
    expect(consumerImpact?.path).toEqual([target, relay, consumer]);
    expect(consumerImpact?.score).toBeCloseTo(0.441, 6);

    const dsImpact = res.impacted.find(
      (item) => item.nodeId === downstreamConsumer,
    );
    expect(dsImpact?.depth).toBe(3);
    expect(dsImpact?.path).toEqual([target, relay, consumer, downstreamConsumer]);
    expect(dsImpact?.score).toBeCloseTo(0.441 * 0.7, 6);
  });

  it('dừng đúng trên đồ thị có chu trình và không đưa targetNodeId vào kết quả', () => {
    const graph = new CodeGraph();
    const a = addSym(graph, 'a.ts', 'a');
    const b = addSym(graph, 'b.ts', 'b');
    const c = addSym(graph, 'c.ts', 'c');

    link(graph, a, b, 'CALLS', 1.0);
    link(graph, b, c, 'CALLS', 1.0);
    link(graph, c, a, 'CALLS', 1.0);
    link(graph, a, a, 'CALLS', 1.0);

    const res = analyzeImpact(graph, {
      targetNodeId: a,
      direction: 'upstream',
      maxDepth: 5,
    });
    expect(res.impacted.map((i) => i.nodeId)).toEqual([c, b]);
    expect(res.impacted.some((i) => i.nodeId === a)).toBe(false);
  });

  it('tôn trọng giới hạn maxDepth, minWeight và lọc DEFINES mặc định', () => {
    const graph = new CodeGraph();
    const f = addFile(graph, 'mod.ts');
    const t = addSym(graph, 'mod.ts', 'target');
    const h1 = addSym(graph, 'h1.ts', 'h1');
    const h2 = addSym(graph, 'h2.ts', 'h2');
    const weak = addSym(graph, 'weak.ts', 'weak');

    link(graph, f, t, 'DEFINES', 0.5);
    link(graph, h1, t, 'CALLS', 1.0);
    link(graph, h2, h1, 'CALLS', 1.0);
    link(graph, weak, t, 'IMPORTS', 0.4);

    // Mặc định loại DEFINES, chỉ giữ minWeight >= 0.8 và maxDepth = 1
    const filtered = analyzeImpact(graph, {
      targetNodeId: t,
      direction: 'upstream',
      maxDepth: 1,
      minWeight: 0.8,
    });
    expect(filtered.impacted.map((i) => i.nodeId)).toEqual([h1]);

    // Khi truyền rõ edgeKinds có DEFINES thì đỉnh file được tính
    const withDefines = analyzeImpact(graph, {
      targetNodeId: t,
      direction: 'upstream',
      maxDepth: 1,
      edgeKinds: ['DEFINES', 'CALLS'],
    });
    expect(withDefines.impacted.map((i) => i.nodeId).sort()).toEqual([f, h1]);
  });
});
