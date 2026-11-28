import { describe, expect, it } from 'vitest';
import {
  CodeGraph,
  computePartitionModularity,
  detectLouvainCommunities,
} from '../../src/graph/index.js';
import type { EdgeKind, GraphNode } from '../../src/types/graph.js';

function addFile(graph: CodeGraph, filePath: string): string {
  const id = `file:${filePath}`;
  graph.addNode({
    id,
    kind: 'file',
    name: filePath.split('/').pop() ?? filePath,
    qualifiedName: filePath,
    filePath,
    language: 'typescript',
  });
  return id;
}

function addSymbol(
  graph: CodeGraph,
  filePath: string,
  name: string,
  kind: Exclude<GraphNode['kind'], 'file'> = 'function',
): string {
  const id = `sym:${filePath}#${name}`;
  graph.addNode({
    id,
    kind,
    name,
    qualifiedName: name,
    filePath,
    language: 'typescript',
  });
  return id;
}

function link(
  graph: CodeGraph,
  source: string,
  target: string,
  kind: EdgeKind = 'IMPORTS',
  weight = 1.0,
): void {
  graph.addEdge({
    id: `${kind}:${source}->${target}`,
    source,
    target,
    kind,
    weight,
  });
}

describe('Louvain Community Detection', () => {
  it('xử lý an toàn đồ thị rỗng, 1 đỉnh và đồ thị rời rạc không cạnh', () => {
    const empty = new CodeGraph();
    const emptyRes = detectLouvainCommunities(empty);
    expect(emptyRes).toEqual({
      communityByNodeId: {},
      communities: [],
      modularity: 0,
      passes: 0,
      resolution: 1.0,
    });
    expect(computePartitionModularity(empty, {})).toBe(0);

    const single = new CodeGraph();
    const only = addFile(single, 'solo.ts');
    const singleRes = detectLouvainCommunities(single);
    expect(singleRes.communities).toHaveLength(1);
    expect(singleRes.communities[0]?.nodeIds).toEqual([only]);
    expect(singleRes.modularity).toBe(0);
    expect(Number.isNaN(singleRes.modularity)).toBe(false);

    const disconnected = new CodeGraph();
    addFile(disconnected, 'a.ts');
    addFile(disconnected, 'b.ts');
    const discRes = detectLouvainCommunities(disconnected);
    expect(discRes.communities).toHaveLength(2);
    expect(discRes.modularity).toBe(0);
  });

  it('tách chuẩn xác đồ thị 2 clique + 1 cầu nối với Modularity Q > 0.35 và tất định', () => {
    const graph = new CodeGraph();
    const cliqueA = ['a1.ts', 'a2.ts', 'a3.ts', 'a4.ts'].map((p) =>
      addFile(graph, p),
    );
    const cliqueB = ['b1.ts', 'b2.ts', 'b3.ts', 'b4.ts'].map((p) =>
      addFile(graph, p),
    );

    // Liên kết đầy đủ nội bộ từng clique K4
    for (let i = 0; i < cliqueA.length; i++) {
      for (let j = i + 1; j < cliqueA.length; j++) {
        link(graph, cliqueA[i]!, cliqueA[j]!, 'IMPORTS', 1.0);
      }
    }
    for (let i = 0; i < cliqueB.length; i++) {
      for (let j = i + 1; j < cliqueB.length; j++) {
        link(graph, cliqueB[i]!, cliqueB[j]!, 'IMPORTS', 1.0);
      }
    }
    // 1 cầu nối duy nhất giữa 2 clique
    link(graph, cliqueA[3]!, cliqueB[0]!, 'IMPORTS', 1.0);

    const res1 = detectLouvainCommunities(graph);
    const res2 = detectLouvainCommunities(graph);

    expect(res1.communities).toHaveLength(2);
    expect(res1.modularity).toBeGreaterThan(0.35);
    expect(res1.modularity).toBeCloseTo(
      computePartitionModularity(graph, res1.communityByNodeId),
      10,
    );

    // Kết quả hoàn toàn tất định qua nhiều lần chạy
    expect(res1).toEqual(res2);

    const membersBySet = res1.communities.map((c) => c.nodeIds.sort());
    expect(membersBySet).toContainEqual([...cliqueA].sort());
    expect(membersBySet).toContainEqual([...cliqueB].sort());
  });

  it('giữ tệp và toàn bộ symbol bên trong chung cộng đồng khi fileLevelOnly=true và tách được symbol khi fileLevelOnly=false', () => {
    const graph = new CodeGraph();
    // 2 nhóm file chỉ nối với nhau qua CALLS cấp symbol (không có cạnh IMPORTS trực tiếp)
    const files = ['m1.ts', 'm2.ts', 'm3.ts', 'n1.ts', 'n2.ts', 'n3.ts'];
    const syms: Record<string, string> = {};
    for (const f of files) {
      const fId = addFile(graph, f);
      const sId = addSymbol(graph, f, 'fn');
      syms[f] = sId;
      link(graph, fId, sId, 'DEFINES', 0.5);
    }

    // Nhóm M nối đặc
    link(graph, syms['m1.ts']!, syms['m2.ts']!, 'CALLS', 1.0);
    link(graph, syms['m2.ts']!, syms['m3.ts']!, 'CALLS', 1.0);
    link(graph, syms['m3.ts']!, syms['m1.ts']!, 'CALLS', 1.0);

    // Nhóm N nối đặc
    link(graph, syms['n1.ts']!, syms['n2.ts']!, 'CALLS', 1.0);
    link(graph, syms['n2.ts']!, syms['n3.ts']!, 'CALLS', 1.0);
    link(graph, syms['n3.ts']!, syms['n1.ts']!, 'CALLS', 1.0);

    // Cầu nối yếu
    link(graph, syms['m1.ts']!, syms['n1.ts']!, 'CALLS', 0.2);

    const fileProj = detectLouvainCommunities(graph, { fileLevelOnly: true });
    expect(fileProj.communities).toHaveLength(2);
    expect(fileProj.modularity).toBeGreaterThan(0.35);

    // Từng file và symbol sở hữu của nó phải dùng chung community ID
    for (const f of files) {
      expect(fileProj.communityByNodeId[`file:${f}`]).toBe(
        fileProj.communityByNodeId[syms[f]!],
      );
    }

    // Thử phân cụm ở cấp symbol trong cùng 1 tệp với fileLevelOnly=false
    const singleFile = new CodeGraph();
    const sA1 = addSymbol(singleFile, 'mono.ts', 'a1');
    const sA2 = addSymbol(singleFile, 'mono.ts', 'a2');
    const sA3 = addSymbol(singleFile, 'mono.ts', 'a3');
    const sB1 = addSymbol(singleFile, 'mono.ts', 'b1');
    const sB2 = addSymbol(singleFile, 'mono.ts', 'b2');
    const sB3 = addSymbol(singleFile, 'mono.ts', 'b3');
    link(singleFile, sA1, sA2, 'CALLS', 1);
    link(singleFile, sA2, sA3, 'CALLS', 1);
    link(singleFile, sA3, sA1, 'CALLS', 1);
    link(singleFile, sB1, sB2, 'CALLS', 1);
    link(singleFile, sB2, sB3, 'CALLS', 1);
    link(singleFile, sB3, sB1, 'CALLS', 1);
    link(singleFile, sA1, sB1, 'CALLS', 0.1);

    const symRes = detectLouvainCommunities(singleFile, { fileLevelOnly: false });
    expect(symRes.communities).toHaveLength(2);
    expect(symRes.communityByNodeId[sA1]).toBe(symRes.communityByNodeId[sA2]);
    expect(symRes.communityByNodeId[sB1]).toBe(symRes.communityByNodeId[sB2]);
    expect(symRes.communityByNodeId[sA1]).not.toBe(symRes.communityByNodeId[sB1]);
  });

  it('phản hồi tham số resolution γ (resolution cao tạo cụm mịn hơn hoặc giữ cụm khi thấp)', () => {
    const graph = new CodeGraph();
    const g1 = ['g1_a.ts', 'g1_b.ts', 'g1_c.ts'].map((p) => addFile(graph, p));
    const g2 = ['g2_a.ts', 'g2_b.ts', 'g2_c.ts'].map((p) => addFile(graph, p));
    const g3 = ['g3_a.ts', 'g3_b.ts', 'g3_c.ts'].map((p) => addFile(graph, p));

    for (const grp of [g1, g2, g3]) {
      link(graph, grp[0]!, grp[1]!, 'IMPORTS', 1.0);
      link(graph, grp[1]!, grp[2]!, 'IMPORTS', 1.0);
      link(graph, grp[2]!, grp[0]!, 'IMPORTS', 1.0);
    }
    link(graph, g1[0]!, g2[0]!, 'IMPORTS', 0.5);
    link(graph, g2[1]!, g3[0]!, 'IMPORTS', 0.5);

    const coarse = detectLouvainCommunities(graph, { resolution: 0.25 });
    const fine = detectLouvainCommunities(graph, { resolution: 2.0 });

    expect(fine.communities.length).toBeGreaterThanOrEqual(coarse.communities.length);
    expect(fine.resolution).toBe(2.0);
  });
});
