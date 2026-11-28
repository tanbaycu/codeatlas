import { describe, expect, it } from 'vitest';
import {
  buildAbstractionSigmaGraph,
  buildSigmaGraph,
  computeGraphFocusSets,
  EDGE_KIND_COLORS,
  recomputeForceLayout,
  WORKBENCH_COLORS,
} from './buildSigmaGraph.js';
import type {
  AbstractionGraphResult,
  GraphEdge,
  GraphViewNode,
  ImpactResult,
} from '../types/codeatlas.js';

function makeSampleNodes(): GraphViewNode[] {
  return [
    {
      id: 'file:ts/service.ts',
      kind: 'file',
      name: 'service.ts',
      qualifiedName: 'ts/service.ts',
      filePath: 'ts/service.ts',
      language: 'typescript',
      metrics: {
        nodeId: 'file:ts/service.ts',
        inDegree: 2,
        outDegree: 2,
        weightedInDegree: 2,
        weightedOutDegree: 1.5,
        pageRank: 0.42,
        inCycle: false,
      },
    },
    {
      id: 'file:ts/cycleA.ts',
      kind: 'file',
      name: 'cycleA.ts',
      qualifiedName: 'ts/cycleA.ts',
      filePath: 'ts/cycleA.ts',
      language: 'typescript',
      metrics: {
        nodeId: 'file:ts/cycleA.ts',
        inDegree: 2,
        outDegree: 1,
        weightedInDegree: 1.5,
        weightedOutDegree: 0.75,
        pageRank: 0.25,
        sccId: 'scc-1',
        inCycle: true,
      },
    },
    {
      id: 'file:ts/cycleB.ts',
      kind: 'file',
      name: 'cycleB.ts',
      qualifiedName: 'ts/cycleB.ts',
      filePath: 'ts/cycleB.ts',
      language: 'typescript',
      metrics: {
        nodeId: 'file:ts/cycleB.ts',
        inDegree: 1,
        outDegree: 1,
        weightedInDegree: 0.75,
        weightedOutDegree: 0.75,
        pageRank: 0.18,
        sccId: 'scc-1',
        inCycle: true,
      },
    },
    {
      id: 'sym:py/worker.py#PipelineWorker',
      kind: 'class',
      name: 'PipelineWorker',
      qualifiedName: 'PipelineWorker',
      filePath: 'py/services/worker.py',
      language: 'python',
      metrics: {
        nodeId: 'sym:py/worker.py#PipelineWorker',
        inDegree: 1,
        outDegree: 1,
        weightedInDegree: 1,
        weightedOutDegree: 0.95,
        pageRank: 0.1,
        inCycle: false,
      },
    },
    {
      id: 'sym:js/helper.js#formatTag',
      kind: 'function',
      name: 'formatTag',
      qualifiedName: 'formatTag',
      filePath: 'js/helper.js',
      language: 'javascript',
      metrics: {
        nodeId: 'sym:js/helper.js#formatTag',
        inDegree: 0,
        outDegree: 1,
        weightedInDegree: 0,
        weightedOutDegree: 1,
        pageRank: 0.05,
        inCycle: false,
      },
    },
  ];
}

function makeSampleEdges(): GraphEdge[] {
  return [
    {
      id: 'IMPORTS:file:ts/service.ts->file:ts/cycleA.ts',
      source: 'file:ts/service.ts',
      target: 'file:ts/cycleA.ts',
      kind: 'IMPORTS',
      weight: 0.75,
    },
    {
      id: 'CALLS:file:ts/service.ts->file:ts/cycleA.ts',
      source: 'file:ts/service.ts',
      target: 'file:ts/cycleA.ts',
      kind: 'CALLS',
      weight: 1.0,
    },
    {
      id: 'IMPORTS:file:ts/cycleA.ts->file:ts/cycleB.ts',
      source: 'file:ts/cycleA.ts',
      target: 'file:ts/cycleB.ts',
      kind: 'IMPORTS',
      weight: 0.75,
    },
    {
      id: 'IMPORTS:file:ts/cycleB.ts->file:ts/cycleA.ts',
      source: 'file:ts/cycleB.ts',
      target: 'file:ts/cycleA.ts',
      kind: 'IMPORTS',
      weight: 0.75,
    },
    {
      id: 'CALLS:sym:js/helper.js#formatTag->sym:py/worker.py#PipelineWorker',
      source: 'sym:js/helper.js#formatTag',
      target: 'sym:py/worker.py#PipelineWorker',
      kind: 'CALLS',
      weight: 1.0,
    },
    {
      id: 'IMPORTS:missing->orphan',
      source: 'file:missing.ts',
      target: 'file:orphan.ts',
      kind: 'IMPORTS',
      weight: 0.75,
    },
  ];
}

describe('buildSigmaGraph', () => {
  it('xây dựng MultiDirectedGraph thuần không lỗi khi có đa cạnh và cạnh mồ côi', () => {
    const { graph, stats } = buildSigmaGraph({
      nodes: makeSampleNodes(),
      edges: makeSampleEdges(),
      overlayMode: 'language',
      layoutIterations: 40,
    });

    expect(stats.nodeCount).toBe(5);
    // Cạnh cuối cùng tham chiếu node không tồn tại nên được lọc an toàn
    expect(stats.edgeCount).toBe(5);
    expect(graph.order).toBe(5);
    expect(graph.size).toBe(5);

    // Kiểm tra màu theo ngôn ngữ và hình dạng theo NodeKind
    expect(graph.getNodeAttribute('file:ts/service.ts', 'color')).toBe(WORKBENCH_COLORS.tsNode);
    expect(graph.getNodeAttribute('file:ts/service.ts', 'shape')).toBe('square');
    expect(graph.getNodeAttribute('sym:py/worker.py#PipelineWorker', 'shape')).toBe('diamond');
    expect(graph.getNodeAttribute('sym:py/worker.py#PipelineWorker', 'color')).toBe('#34D399');
    expect(graph.getNodeAttribute('sym:js/helper.js#formatTag', 'color')).toBe('#FCD34D');

    // Tọa độ sinh từ ForceAtlas2 phải hữu hạn (không NaN)
    graph.forEachNode((_id, attrs) => {
      expect(Number.isFinite(attrs.x)).toBe(true);
      expect(Number.isFinite(attrs.y)).toBe(true);
    });

    // Edge colors & head arrow cho Sigma v4
    expect(
      graph.getEdgeAttribute('IMPORTS:file:ts/service.ts->file:ts/cycleA.ts', 'color'),
    ).toBe(EDGE_KIND_COLORS.IMPORTS);
    expect(
      graph.getEdgeAttribute('CALLS:file:ts/service.ts->file:ts/cycleA.ts', 'head'),
    ).toBe('arrow');
  });

  it('tô màu chính xác cho PageRank Heatmap và Tarjan SCC Cycles', () => {
    const nodes = makeSampleNodes();
    const edges = makeSampleEdges();

    const prGraph = buildSigmaGraph({
      nodes,
      edges,
      overlayMode: 'pagerank',
      layoutIterations: 20,
    });
    expect(prGraph.graph.getNodeAttribute('file:ts/service.ts', 'color')).toBe(
      WORKBENCH_COLORS.hubAmber,
    );
    expect(prGraph.graph.getNodeAttribute('file:ts/service.ts', 'size')).toBeGreaterThan(
      prGraph.graph.getNodeAttribute('sym:js/helper.js#formatTag', 'size'),
    );

    const cycleGraph = buildSigmaGraph({
      nodes,
      edges,
      overlayMode: 'cycles',
      layoutIterations: 20,
    });
    expect(cycleGraph.graph.getNodeAttribute('file:ts/cycleA.ts', 'color')).toBe(
      WORKBENCH_COLORS.cycleCrimson,
    );
    expect(cycleGraph.graph.getNodeAttribute('file:ts/service.ts', 'color')).toBe(
      WORKBENCH_COLORS.mutedNode,
    );
    expect(
      cycleGraph.graph.getEdgeAttribute(
        'IMPORTS:file:ts/cycleA.ts->file:ts/cycleB.ts',
        'color',
      ),
    ).toBe(WORKBENCH_COLORS.cycleCrimson);
  });

  it('áp dụng bảng màu Impact Simulator theo từng hop (Target Cyan, Hop 1 Crimson, Hop 2 Amber, Hop 3 Sky)', () => {
    const nodes = makeSampleNodes();
    const edges = makeSampleEdges();
    const impactResult: ImpactResult = {
      targetNodeId: 'file:ts/cycleB.ts',
      direction: 'upstream',
      maxDepth: 3,
      impacted: [
        {
          nodeId: 'file:ts/cycleA.ts',
          depth: 1,
          score: 0.75,
          path: ['file:ts/cycleB.ts', 'file:ts/cycleA.ts'],
          viaEdgeKind: 'IMPORTS',
        },
        {
          nodeId: 'file:ts/service.ts',
          depth: 2,
          score: 0.52,
          path: ['file:ts/cycleB.ts', 'file:ts/cycleA.ts', 'file:ts/service.ts'],
          viaEdgeKind: 'CALLS',
        },
        {
          nodeId: 'sym:py/worker.py#PipelineWorker',
          depth: 3,
          score: 0.31,
          path: [
            'file:ts/cycleB.ts',
            'file:ts/cycleA.ts',
            'file:ts/service.ts',
            'sym:py/worker.py#PipelineWorker',
          ],
          viaEdgeKind: 'CALLS',
        },
      ],
      totalAffected: 3,
      affectedFiles: ['ts/cycleA.ts', 'ts/service.ts', 'py/services/worker.py'],
    };

    const { graph } = buildSigmaGraph({
      nodes,
      edges,
      overlayMode: 'impact',
      impactResult,
      layoutIterations: 20,
    });

    expect(graph.getNodeAttribute('file:ts/cycleB.ts', 'color')).toBe(WORKBENCH_COLORS.tsNode);
    expect(graph.getNodeAttribute('file:ts/cycleA.ts', 'color')).toBe(WORKBENCH_COLORS.cycleCrimson);
    expect(graph.getNodeAttribute('file:ts/service.ts', 'color')).toBe(WORKBENCH_COLORS.hubAmber);
    expect(graph.getNodeAttribute('sym:py/worker.py#PipelineWorker', 'color')).toBe(
      WORKBENCH_COLORS.skyAccent,
    );
    expect(graph.getNodeAttribute('sym:js/helper.js#formatTag', 'color')).toBe(
      WORKBENCH_COLORS.dimmedNode,
    );
  });

  it('xử lý an toàn đồ thị 0 node, 1 node và recomputeForceLayout', () => {
    const empty = buildSigmaGraph({ nodes: [], edges: [] });
    expect(empty.stats.nodeCount).toBe(0);

    const single = buildSigmaGraph({
      nodes: [makeSampleNodes()[0]!],
      edges: [],
    });
    expect(single.graph.getNodeAttribute('file:ts/service.ts', 'x')).toBe(0);
    expect(single.graph.getNodeAttribute('file:ts/service.ts', 'y')).toBe(0);
    recomputeForceLayout(single.graph, 10);
    expect(Number.isFinite(single.graph.getNodeAttribute('file:ts/service.ts', 'x'))).toBe(true);
  });

  it('computeGraphFocusSets lọc ngôn ngữ, search và làm nổi bật 1-hop neighbors', () => {
    const { graph } = buildSigmaGraph({
      nodes: makeSampleNodes(),
      edges: makeSampleEdges(),
      layoutIterations: 15,
    });

    const focus = computeGraphFocusSets({
      graph,
      languageFilter: 'ts_js',
      enabledEdgeKinds: new Set(['IMPORTS', 'CALLS']),
      searchQuery: '',
      hoveredNodeId: 'file:ts/service.ts',
      selectedNodeId: null,
    });

    expect(focus.visibleNodes.has('sym:py/worker.py#PipelineWorker')).toBe(false);
    expect(focus.focusedNodes?.has('file:ts/service.ts')).toBe(true);
    expect(focus.focusedNodes?.has('file:ts/cycleA.ts')).toBe(true);
    expect(focus.focusedNodes?.has('sym:js/helper.js#formatTag')).toBe(false);
  });

  it('tô màu và cô lập subgraph chính xác cho chế độ Retrieval Lab (Seed Amber, Expanded Emerald, Selected Cyan)', () => {
    const retrievalHighlight = {
      seedNodeIds: new Set(['file:ts/service.ts']),
      expandedNodeIds: new Set(['file:ts/cycleA.ts']),
      selectedNodeId: 'file:ts/cycleB.ts',
      connectingEdgeIds: new Set(['IMPORTS:file:ts/service.ts->file:ts/cycleA.ts']),
    };

    const { graph } = buildSigmaGraph({
      nodes: makeSampleNodes(),
      edges: makeSampleEdges(),
      overlayMode: 'retrieval',
      retrievalHighlight,
      layoutIterations: 20,
    });

    expect(graph.getNodeAttribute('file:ts/cycleB.ts', 'color')).toBe(WORKBENCH_COLORS.tsNode);
    expect(graph.getNodeAttribute('file:ts/cycleB.ts', 'retrievalRole')).toBe('selected');
    expect(graph.getNodeAttribute('file:ts/service.ts', 'color')).toBe(WORKBENCH_COLORS.hubAmber);
    expect(graph.getNodeAttribute('file:ts/service.ts', 'retrievalRole')).toBe('seed');
    expect(graph.getNodeAttribute('file:ts/cycleA.ts', 'color')).toBe(WORKBENCH_COLORS.pyNode);
    expect(graph.getNodeAttribute('file:ts/cycleA.ts', 'retrievalRole')).toBe('expanded');
    expect(graph.getNodeAttribute('sym:js/helper.js#formatTag', 'color')).toBe(
      WORKBENCH_COLORS.retrievalDimmedNode,
    );
    expect(
      graph.getEdgeAttribute('IMPORTS:file:ts/service.ts->file:ts/cycleA.ts', 'retrievalHighlighted'),
    ).toBe(true);
    expect(
      graph.getEdgeAttribute(
        'CALLS:sym:js/helper.js#formatTag->sym:py/worker.py#PipelineWorker',
        'retrievalHighlighted',
      ),
    ).toBe(false);

    const focus = computeGraphFocusSets({
      graph,
      languageFilter: 'all',
      enabledEdgeKinds: new Set(['IMPORTS', 'CALLS']),
      searchQuery: '',
      hoveredNodeId: null,
      selectedNodeId: null,
      retrievalHighlight,
    });

    expect(focus.focusedNodes?.has('file:ts/service.ts')).toBe(true);
    expect(focus.focusedNodes?.has('file:ts/cycleA.ts')).toBe(true);
    expect(focus.focusedNodes?.has('file:ts/cycleB.ts')).toBe(true);
    expect(focus.focusedNodes?.has('sym:js/helper.js#formatTag')).toBe(false);
    expect(focus.focusedEdges?.has('IMPORTS:file:ts/service.ts->file:ts/cycleA.ts')).toBe(true);
    expect(focus.focusedEdges?.has('CALLS:file:ts/service.ts->file:ts/cycleA.ts')).toBe(false);
  });

  it('xây dựng Supergraph trừu tượng (Module/Community) đúng màu Layer, Zone, Cycles và tọa độ hữu hạn', () => {
    const emptyAbstraction: AbstractionGraphResult = {
      mode: 'directory',
      modules: [],
      edges: [],
      cycles: [],
      dsm: { moduleIds: [], labels: [], layers: [], cells: [], maxWeight: 0 },
      summary: {
        mode: 'directory',
        depth: 2,
        resolution: 1,
        baseNodeCount: 0,
        baseEdgeCount: 0,
        moduleCount: 0,
        superEdgeCount: 0,
        compressionRatio: 1,
        modularityQ: 0,
        layerCount: 0,
        moduleCycleCount: 0,
        layerViolationCount: 0,
        meanInstability: 0,
        meanAbstractness: 0,
        meanMainSequenceDistance: 0,
        pageRankGini: 0,
        zoneCounts: { mainSequence: 0, zoneOfPain: 0, zoneOfUselessness: 0 },
        instabilityHistogram: [],
        degreeHistogram: [],
        computeTimeMs: 0,
      },
      generatedAt: '2026-11-28T00:00:00.000Z',
    };

    const emptyBuilt = buildAbstractionSigmaGraph(emptyAbstraction, 'layer', 0);
    expect(emptyBuilt.stats.nodeCount).toBe(0);
    expect(emptyBuilt.stats.edgeCount).toBe(0);

    const sampleAbstraction: AbstractionGraphResult = {
      ...emptyAbstraction,
      mode: 'community',
      modules: [
        {
          id: 'mod:core',
          label: 'packages/core',
          mode: 'community',
          memberNodeIds: ['file:packages/core/a.ts'],
          filePaths: ['packages/core/a.ts', 'packages/core/b.ts'],
          fileCount: 2,
          symbolCount: 14,
          abstractSymbolCount: 6,
          locTotal: 420,
          avgComplexity: 3.2,
          pageRankSum: 0.45,
          afferentCoupling: 5,
          efferentCoupling: 1,
          instability: 0.17,
          abstractness: 0.8,
          distanceFromMainSequence: 0.03,
          zone: 'main-sequence',
          cohesion: 0.82,
          layer: 0,
          inCycle: false,
          dominantLanguage: 'typescript',
          languageBreakdown: { typescript: 2 },
        },
        {
          id: 'mod:api',
          label: 'apps/api',
          mode: 'community',
          memberNodeIds: ['file:apps/api/server.ts'],
          filePaths: ['apps/api/server.ts'],
          fileCount: 1,
          symbolCount: 8,
          abstractSymbolCount: 0,
          locTotal: 200,
          avgComplexity: 4.1,
          pageRankSum: 0.22,
          afferentCoupling: 1,
          efferentCoupling: 3,
          instability: 0.75,
          abstractness: 0.9,
          distanceFromMainSequence: 0.65,
          zone: 'zone-of-uselessness',
          cohesion: 0.5,
          layer: 2,
          inCycle: true,
          sccId: 'scc-mod-1',
          dominantLanguage: 'python',
          languageBreakdown: { python: 1 },
        },
      ],
      edges: [
        {
          id: 'super:api->core',
          source: 'mod:api',
          target: 'mod:core',
          weight: 3.5,
          edgeCount: 4,
          dominantKind: 'IMPORTS',
          kindBreakdown: { IMPORTS: 4 },
          isCyclic: false,
          isLayerViolation: false,
        },
        {
          id: 'super:core->api',
          source: 'mod:core',
          target: 'mod:api',
          weight: 1.5,
          edgeCount: 2,
          dominantKind: 'CALLS',
          kindBreakdown: { CALLS: 2 },
          isCyclic: true,
          isLayerViolation: true,
        },
      ],
    };

    const byZone = buildAbstractionSigmaGraph(sampleAbstraction, 'zone', 25);
    expect(byZone.graph.order).toBe(2);
    expect(byZone.graph.size).toBe(2);
    expect(byZone.graph.getNodeAttribute('mod:core', 'shape')).toBe('diamond');
    expect(byZone.graph.getNodeAttribute('mod:core', 'isSupernode')).toBe(true);
    expect(byZone.graph.getNodeAttribute('mod:core', 'color')).toBe('#10B981');
    expect(byZone.graph.getNodeAttribute('mod:api', 'color')).toBe('#F59E0B');
    expect(byZone.graph.getEdgeAttribute('super:core->api', 'color')).toBe(
      WORKBENCH_COLORS.cycleCrimson,
    );
    expect(byZone.graph.getEdgeAttribute('super:core->api', 'isLayerViolation')).toBe(true);
    byZone.graph.forEachNode((_id, attrs) => {
      expect(Number.isFinite(attrs.x)).toBe(true);
      expect(Number.isFinite(attrs.y)).toBe(true);
    });

    const byCycles = buildAbstractionSigmaGraph(sampleAbstraction, 'cycles', 10);
    expect(byCycles.graph.getNodeAttribute('mod:api', 'color')).toBe(
      WORKBENCH_COLORS.cycleCrimson,
    );
    expect(byCycles.graph.getNodeAttribute('mod:core', 'color')).toBe(WORKBENCH_COLORS.mutedNode);

    // Đồ thị supergraph ít module (7 node, 1 cạnh) phải giữ kích thước screen-px gọn (10..18) và phân tách rộng
    const sparseModules = Array.from({ length: 7 }, (_, i) => ({
      ...sampleAbstraction.modules[0]!,
      id: `mod:m${i}`,
      label: `dir-${i}`,
      fileCount: i === 0 ? 40 : 4,
      layer: i % 3,
    }));
    const sparseBuilt = buildAbstractionSigmaGraph(
      {
        ...sampleAbstraction,
        mode: 'directory',
        modules: sparseModules,
        edges: [
          {
            id: 'super:m0->m1',
            source: 'mod:m0',
            target: 'mod:m1',
            weight: 1,
            edgeCount: 1,
            dominantKind: 'IMPORTS',
            kindBreakdown: { IMPORTS: 1 },
            isCyclic: false,
            isLayerViolation: false,
          },
        ],
      },
      'layer',
      95,
    );
    const xs: number[] = [];
    const ys: number[] = [];
    sparseBuilt.graph.forEachNode((_id, attrs) => {
      expect(attrs.size).toBeGreaterThanOrEqual(10);
      expect(attrs.size).toBeLessThanOrEqual(18);
      xs.push(attrs.x);
      ys.push(attrs.y);
    });
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(120);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(120);
  });
});
