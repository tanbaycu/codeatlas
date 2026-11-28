import { describe, expect, it } from 'vitest';
import {
  CodeGraph,
  buildAbstractionGraph,
  computeNodeMetrics,
  computePageRank,
  findCircularDependencies,
} from '../../src/graph/index.js';
import type { EdgeKind, GraphNode, SupportedLanguage } from '../../src/types/graph.js';

function addFile(
  graph: CodeGraph,
  filePath: string,
  loc = 50,
  language: SupportedLanguage = 'typescript',
): string {
  const norm = filePath.replace(/\\/g, '/');
  const id = `file:${norm}`;
  graph.addNode({
    id,
    kind: 'file',
    name: norm.split('/').pop() ?? norm,
    qualifiedName: norm,
    filePath,
    language,
    loc,
  });
  return id;
}

function addSymbol(
  graph: CodeGraph,
  filePath: string,
  name: string,
  kind: Exclude<GraphNode['kind'], 'file'> = 'function',
  opts?: { complexity?: number; loc?: number; signature?: string },
): string {
  const norm = filePath.replace(/\\/g, '/');
  const id = `sym:${norm}#${name}`;
  graph.addNode({
    id,
    kind,
    name,
    qualifiedName: name,
    filePath,
    language: 'typescript',
    complexity: opts?.complexity ?? 2,
    loc: opts?.loc ?? 10,
    signature: opts?.signature,
  });
  return id;
}

function connect(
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

describe('Architectural Abstraction Graph & Martin Metrics', () => {
  it('xử lý an toàn đồ thị rỗng và đồ thị 1 đỉnh không sinh NaN', () => {
    const empty = new CodeGraph();
    const emptyMetrics = computeNodeMetrics(empty, computePageRank(empty), []);
    const emptyAbs = buildAbstractionGraph(empty, emptyMetrics, {
      repoId: 'r-empty',
      mode: 'directory',
    });

    expect(emptyAbs.repoId).toBe('r-empty');
    expect(emptyAbs.modules).toEqual([]);
    expect(emptyAbs.edges).toEqual([]);
    expect(emptyAbs.cycles).toEqual([]);
    expect(emptyAbs.summary.compressionRatio).toBe(0);
    expect(emptyAbs.summary.pageRankGini).toBe(0);
    expect(emptyAbs.summary.meanInstability).toBe(0);
    expect(Number.isNaN(emptyAbs.summary.modularityQ)).toBe(false);

    const solo = new CodeGraph();
    addFile(solo, 'main.ts', 25);
    const pr = computePageRank(solo);
    const soloMetrics = computeNodeMetrics(solo, pr, []);
    const soloAbs = buildAbstractionGraph(solo, soloMetrics, { mode: 'directory' });

    expect(soloAbs.modules).toHaveLength(1);
    expect(soloAbs.modules[0]?.label).toBe('(root)');
    expect(soloAbs.modules[0]?.layer).toBe(0);
    expect(soloAbs.modules[0]?.locTotal).toBe(25);
    expect(soloAbs.summary.compressionRatio).toBe(0);
    expect(soloAbs.summary.pageRankGini).toBe(0);
  });

  it('tính chuẩn xác C_a, C_e, I, A, D, các MartinZone và phân tầng tô-pô 0/1/2', () => {
    const graph = new CodeGraph();

    // Tầng 0 (core/contracts): 2 interface trừu tượng, chỉ bị gọi vào (Ca=2, Ce=0 -> I=0, A=1 -> D=0 -> main-sequence)
    const fCore = addFile(graph, 'src/core/contracts.ts', 40);
    const iRepo = addSymbol(graph, 'src/core/contracts.ts', 'IRepo', 'interface');
    const tUser = addSymbol(graph, 'src/core/contracts.ts', 'UserId', 'type');
    connect(graph, fCore, iRepo, 'DEFINES', 0.5);
    connect(graph, fCore, tUser, 'DEFINES', 0.5);

    // Tầng 0 nữa (infra/pain): concrete hoàn toàn (A=0), bị gọi vào (Ca=2, Ce=0 -> I=0, A=0 -> D=1 -> zone-of-pain)
    const fPain = addFile(graph, 'src/pain/db.ts', 80);
    const fnDb = addSymbol(graph, 'src/pain/db.ts', 'queryDb', 'function', {
      complexity: 6,
    });
    connect(graph, fPain, fnDb, 'DEFINES', 0.5);

    // Tầng 1 (service): nửa abstract (1 interface + 1 function -> A=0.5), vừa vào vừa ra (Ca=1, Ce=2 -> I=2/3)
    const fSvc = addFile(graph, 'src/service/userSvc.ts', 60);
    const iSvc = addSymbol(graph, 'src/service/userSvc.ts', 'IUserSvc', 'interface');
    const fnSvc = addSymbol(graph, 'src/service/userSvc.ts', 'getUser', 'function');
    connect(graph, fSvc, iSvc, 'DEFINES', 0.5);
    connect(graph, fSvc, fnSvc, 'DEFINES', 0.5);

    // Tầng 2 (app): phụ thuộc vào service & pain
    const fApp = addFile(graph, 'src/app/main.ts', 30);
    const fnMain = addSymbol(graph, 'src/app/main.ts', 'bootstrap', 'function');
    connect(graph, fApp, fnMain, 'DEFINES', 0.5);

    // Thêm một module zone-of-uselessness: toàn interface/abstract (A=1), không ai gọi vào nhưng đi gọi core (Ca=0, Ce=1 -> I=1, A=1 -> D=1)
    const fUseless = addFile(graph, 'src/unused/ports.ts', 20);
    const iUnused = addSymbol(graph, 'src/unused/ports.ts', 'IUnused', 'interface');
    const cUnused = addSymbol(graph, 'src/unused/ports.ts', 'BasePort', 'class', {
      signature: 'export abstract class BasePort',
    });
    connect(graph, fUseless, iUnused, 'DEFINES', 0.5);
    connect(graph, fUseless, cUnused, 'DEFINES', 0.5);

    // Cạnh phụ thuộc liên mô-đun
    connect(graph, fSvc, fCore, 'IMPORTS', 0.75);
    connect(graph, fSvc, fPain, 'IMPORTS', 0.75);
    connect(graph, fApp, fSvc, 'IMPORTS', 0.75);
    connect(graph, fnMain, fnDb, 'CALLS', 1.0);
    connect(graph, fUseless, fCore, 'IMPORTS', 0.75);

    const pr = computePageRank(graph);
    const cycles = findCircularDependencies(graph);
    const nodeMetrics = computeNodeMetrics(graph, pr, cycles);

    const abs = buildAbstractionGraph(graph, nodeMetrics, {
      mode: 'directory',
      depth: 2,
    });

    const byId = new Map(abs.modules.map((m) => [m.id, m]));
    const core = byId.get('dir:src/core')!;
    const pain = byId.get('dir:src/pain')!;
    const svc = byId.get('dir:src/service')!;
    const app = byId.get('dir:src/app')!;
    const useless = byId.get('dir:src/unused')!;

    // Kiểm tra layers 0 / 1 / 2
    expect(core.layer).toBe(0);
    expect(pain.layer).toBe(0);
    expect(useless.layer).toBe(1);
    expect(svc.layer).toBe(1);
    expect(app.layer).toBe(2);
    expect(abs.summary.layerCount).toBe(3);

    // Kiểm tra chính xác Ca, Ce, I, A, D, Zone
    expect(core.afferentCoupling).toBe(2);
    expect(core.efferentCoupling).toBe(0);
    expect(core.instability).toBe(0);
    expect(core.abstractness).toBe(1);
    expect(core.distanceFromMainSequence).toBe(0);
    expect(core.zone).toBe('main-sequence');

    expect(pain.afferentCoupling).toBe(2);
    expect(pain.efferentCoupling).toBe(0);
    expect(pain.instability).toBe(0);
    expect(pain.abstractness).toBe(0);
    expect(pain.distanceFromMainSequence).toBe(1);
    expect(pain.zone).toBe('zone-of-pain');
    expect(pain.avgComplexity).toBe(6);

    expect(svc.afferentCoupling).toBe(1);
    expect(svc.efferentCoupling).toBe(2);
    expect(svc.instability).toBeCloseTo(2 / 3, 6);
    expect(svc.abstractness).toBeCloseTo(0.5, 6);
    expect(svc.distanceFromMainSequence).toBeCloseTo(Math.abs(0.5 + 2 / 3 - 1), 6);
    expect(svc.zone).toBe('main-sequence');

    expect(useless.afferentCoupling).toBe(0);
    expect(useless.efferentCoupling).toBe(1);
    expect(useless.instability).toBe(1);
    expect(useless.abstractness).toBe(1);
    expect(useless.distanceFromMainSequence).toBe(1);
    expect(useless.zone).toBe('zone-of-uselessness');

    // Kiểm tra DAG sạch không có chu trình hay vi phạm phân tầng
    expect(abs.summary.moduleCycleCount).toBe(0);
    expect(abs.summary.layerViolationCount).toBe(0);
    expect(abs.edges.every((e) => !e.isCyclic && !e.isLayerViolation)).toBe(true);

    // Kiểm tra Gini bounds & histogram tổng khớp
    expect(abs.summary.pageRankGini).toBeGreaterThanOrEqual(0);
    expect(abs.summary.pageRankGini).toBeLessThanOrEqual(1);
    expect(
      abs.summary.instabilityHistogram.reduce((acc, b) => acc + b.count, 0),
    ).toBe(abs.modules.length);
    expect(
      abs.summary.degreeHistogram.reduce((acc, b) => acc + b.count, 0),
    ).toBe(graph.nodeCount);
  });

  it('gắn cờ isCyclic và isLayerViolation trong super-edges và ma trận DSM khi có vòng lặp mô-đun', () => {
    const graph = new CodeGraph();
    const a = addFile(graph, 'modA/index.ts');
    const b = addFile(graph, 'modB/index.ts');
    const base = addFile(graph, 'base/core.ts');

    // modA <-> modB tạo chu trình mô-đun, cả hai phụ thuộc xuống base
    connect(graph, a, b, 'IMPORTS', 0.75);
    connect(graph, b, a, 'IMPORTS', 0.75);
    connect(graph, a, base, 'IMPORTS', 0.75);
    connect(graph, b, base, 'IMPORTS', 0.75);

    const pr = computePageRank(graph);
    const nodeMetrics = computeNodeMetrics(graph, pr, []);
    const abs = buildAbstractionGraph(graph, nodeMetrics, {
      mode: 'directory',
      depth: 1,
    });

    expect(abs.cycles).toHaveLength(1);
    expect(abs.summary.moduleCycleCount).toBe(1);
    expect(abs.summary.layerViolationCount).toBe(1);

    const cyclicEdges = abs.edges.filter((e) => e.isCyclic);
    expect(cyclicEdges).toHaveLength(2);
    expect(abs.edges.filter((e) => e.isLayerViolation)).toHaveLength(1);

    // Kiểm tra ô DSM phản ánh chính xác row/col theo thứ tự tầng và cờ isCyclic/isLayerViolation
    expect(abs.dsm.moduleIds).toHaveLength(3);
    expect(abs.dsm.layers[0]).toBe(0); // base đứng đầu tiên ở tầng 0
    const violationCell = abs.dsm.cells.find((c) => c.isLayerViolation);
    expect(violationCell).toBeDefined();
    expect(violationCell!.row).toBeLessThan(violationCell!.col);
    expect(violationCell!.isCyclic).toBe(true);
  });

  it('hỗ trợ chế độ community (Louvain) với tỷ lệ nén và Modularity Q hợp lệ', () => {
    const graph = new CodeGraph();
    const g1 = ['p1/a.ts', 'p1/b.ts', 'p1/c.ts', 'p1/d.ts'].map((p) =>
      addFile(graph, p),
    );
    const g2 = ['p2/a.ts', 'p2/b.ts', 'p2/c.ts', 'p2/d.ts'].map((p) =>
      addFile(graph, p),
    );

    for (let i = 0; i < 4; i++) {
      for (let j = i + 1; j < 4; j++) {
        connect(graph, g1[i]!, g1[j]!, 'IMPORTS', 1.0);
        connect(graph, g2[i]!, g2[j]!, 'IMPORTS', 1.0);
      }
    }
    connect(graph, g1[0]!, g2[0]!, 'IMPORTS', 0.75);

    const pr = computePageRank(graph);
    const nodeMetrics = computeNodeMetrics(graph, pr, []);
    const abs = buildAbstractionGraph(graph, nodeMetrics, {
      mode: 'community',
      resolution: 1.0,
    });

    expect(abs.mode).toBe('community');
    expect(abs.modules).toHaveLength(2);
    expect(abs.summary.modularityQ).toBeGreaterThan(0.35);
    expect(abs.summary.compressionRatio).toBeCloseTo(1 - 2 / 8, 6);
    expect(abs.summary.pageRankGini).toBeGreaterThanOrEqual(0);
    expect(abs.summary.pageRankGini).toBeLessThanOrEqual(1);
  });
});
