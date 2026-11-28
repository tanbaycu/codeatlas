import { MultiDirectedGraph } from 'graphology';
import { circular } from 'graphology-layout';
import forceAtlas2 from 'graphology-layout-forceatlas2';
import { computeLayerColor, getMartinZoneMeta } from '../components/charts/chartMath.js';
import type {
  AbstractionGraphResult,
  EdgeKind,
  GraphEdge,
  GraphOverlayMode,
  GraphViewNode,
  ImpactResult,
  LanguageFilter,
  MartinZone,
  NodeKind,
  RetrievalHighlightState,
  SupportedLanguage,
} from '../types/codeatlas.js';

/**
 * Bảng màu ngữ nghĩa cố định theo chuẩn Engineering Dark Workbench.
 * Tuyệt đối tránh tím/indigo để giữ nhận diện kỹ thuật rõ ràng theo ngôn ngữ và trạng thái thuật toán.
 */
export const WORKBENCH_COLORS = {
  bgCanvas: '#0B0F14',
  bgPanel: '#11161D',
  bgElevated: '#161D27',
  border: '#1F2937',
  textPrimary: '#E6EDF3',
  textSecondary: '#8B949E',

  // Ngôn ngữ & trạng thái
  tsNode: '#22D3EE',
  jsNode: '#FBBF24',
  pyNode: '#10B981',
  hubAmber: '#F59E0B',
  cycleCrimson: '#F43F5E',
  skyAccent: '#38BDF8',
  mutedNode: '#334155',
  dimmedNode: '#1E293B',
  retrievalDimmedNode: '#1F2937',
  dimmedEdge: '#1A2230',
} as const;

export const EDGE_KIND_COLORS: Readonly<Record<EdgeKind, string>> = {
  IMPORTS: '#22D3EE',
  CALLS: '#10B981',
  DEFINES: '#475569',
  EXTENDS: '#F59E0B',
  IMPLEMENTS: '#38BDF8',
};

export interface SigmaNodeAttributes {
  x: number;
  y: number;
  size: number;
  color: string;
  label: string;
  shape: 'circle' | 'diamond' | 'square';
  nodeKind: NodeKind;
  language: SupportedLanguage;
  filePath: string;
  qualifiedName: string;
  pageRank: number;
  inDegree: number;
  outDegree: number;
  inCycle: boolean;
  sccId?: string;
  layer?: number;
  martinZone?: MartinZone;
  isSupernode?: boolean;
  fileCount?: number;
  symbolCount?: number;
  impactHop?: number;
  impactScore?: number;
  isImpactTarget?: boolean;
  retrievalRole?: 'selected' | 'seed' | 'expanded' | 'none';
  zIndex: number;
}

export interface SigmaEdgeAttributes {
  size: number;
  color: string;
  label: string;
  edgeKind: EdgeKind;
  weight: number;
  head: 'arrow';
  inCycleEdge: boolean;
  edgeCount?: number;
  isLayerViolation?: boolean;
  impactHighlighted: boolean;
  retrievalHighlighted: boolean;
}

export type CodeAtlasSigmaGraph = MultiDirectedGraph<SigmaNodeAttributes, SigmaEdgeAttributes>;

export type SigmaOverlayMode = GraphOverlayMode | 'impact' | 'retrieval';

export interface BuildSigmaGraphInput {
  nodes: GraphViewNode[];
  edges: GraphEdge[];
  overlayMode?: SigmaOverlayMode;
  cycleNodeIds?: Set<string>;
  cycleEdgeIds?: Set<string>;
  impactResult?: ImpactResult | null;
  retrievalHighlight?: RetrievalHighlightState | null;
  layoutIterations?: number;
}

export interface BuildSigmaGraphOutput {
  graph: CodeAtlasSigmaGraph;
  stats: {
    nodeCount: number;
    edgeCount: number;
    maxPageRank: number;
    minPageRank: number;
  };
}

/**
 * Ánh xạ NodeKind sang hình dạng SDF có sẵn trong Sigma v4 (`circle`, `diamond`, `square`).
 */
export function resolveNodeShape(kind: NodeKind): 'circle' | 'diamond' | 'square' {
  switch (kind) {
    case 'file':
      return 'square';
    case 'class':
    case 'interface':
      return 'diamond';
    default:
      return 'circle';
  }
}

/**
 * Màu đại diện ngôn ngữ: TypeScript = Cyan, JavaScript = Amber-Gold, Python = Emerald.
 */
export function getLanguageColor(language: SupportedLanguage, kind: NodeKind): string {
  if (language === 'python') {
    return kind === 'file' ? '#10B981' : '#34D399';
  }
  if (language === 'javascript') {
    return kind === 'file' ? '#FBBF24' : '#FCD34D';
  }
  return kind === 'file' ? '#22D3EE' : '#67E8F9';
}

/**
 * Nội suy màu heatmap PageRank từ xanh thép (#334155) -> Cyan (#22D3EE) -> Amber (#F59E0B).
 */
export function getPageRankHeatmapColor(normalizedScore: number): string {
  const t = Math.max(0, Math.min(1, normalizedScore));
  if (t >= 0.72) {
    return WORKBENCH_COLORS.hubAmber;
  }
  if (t >= 0.35) {
    return WORKBENCH_COLORS.tsNode;
  }
  if (t >= 0.14) {
    return WORKBENCH_COLORS.skyAccent;
  }
  return '#475569';
}

export function getImpactHopColor(hop: number | undefined, isTarget: boolean): string {
  if (isTarget) return WORKBENCH_COLORS.tsNode;
  if (hop === 1) return WORKBENCH_COLORS.cycleCrimson;
  if (hop === 2) return WORKBENCH_COLORS.hubAmber;
  if (typeof hop === 'number' && hop >= 3) return WORKBENCH_COLORS.skyAccent;
  return WORKBENCH_COLORS.dimmedNode;
}

export function getRetrievalNodeRole(
  nodeId: string,
  highlight: RetrievalHighlightState | null | undefined,
): 'selected' | 'seed' | 'expanded' | 'none' {
  if (!highlight) return 'none';
  if (highlight.selectedNodeId === nodeId) return 'selected';
  if (highlight.seedNodeIds.has(nodeId)) return 'seed';
  if (highlight.expandedNodeIds.has(nodeId)) return 'expanded';
  return 'none';
}

export function getRetrievalRoleColor(
  role: 'selected' | 'seed' | 'expanded' | 'none',
): string {
  if (role === 'selected') return WORKBENCH_COLORS.tsNode;
  if (role === 'seed') return WORKBENCH_COLORS.hubAmber;
  if (role === 'expanded') return WORKBENCH_COLORS.pyNode;
  return WORKBENCH_COLORS.retrievalDimmedNode;
}

function computeNodeSize(
  node: GraphViewNode,
  normalizedPageRank: number,
  overlayMode: SigmaOverlayMode,
  isImpactTarget: boolean,
  impactHop: number | undefined,
  retrievalRole: 'selected' | 'seed' | 'expanded' | 'none',
): number {
  const degree = (node.metrics?.inDegree ?? 0) + (node.metrics?.outDegree ?? 0);
  const base = node.kind === 'file' ? 8.5 : node.kind === 'class' || node.kind === 'interface' ? 7.2 : 5.2;
  const degreeBoost = Math.min(5.5, Math.sqrt(degree) * 1.45);
  const rankBoost = normalizedPageRank * 5.5;

  if (overlayMode === 'impact') {
    if (isImpactTarget) return 15;
    if (impactHop === 1) return 11.5;
    if (impactHop === 2) return 9.2;
    if (typeof impactHop === 'number' && impactHop >= 3) return 7.6;
    return 4.5;
  }

  if (overlayMode === 'retrieval') {
    if (retrievalRole === 'selected') return 15;
    if (retrievalRole === 'seed') return 11.5;
    if (retrievalRole === 'expanded') return 10.5;
    return 4.5;
  }

  if (overlayMode === 'pagerank') {
    return Number((5 + normalizedPageRank * 11).toFixed(2));
  }

  if (overlayMode === 'cycles' && node.metrics?.inCycle) {
    return Number((base + degreeBoost + 2.5).toFixed(2));
  }

  return Number((base + degreeBoost * 0.65 + rankBoost * 0.45).toFixed(2));
}

function hashDeterministic(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) / 4294967295;
}

/**
 * Chuyển đổi DTO từ API sang thực thể MultiDirectedGraph thuần của Graphology.
 * Không import `sigma` ở đây để giữ hàm chạy được trực tiếp trên Node Vitest.
 */
export function buildSigmaGraph(input: BuildSigmaGraphInput): BuildSigmaGraphOutput {
  const {
    nodes,
    edges,
    overlayMode = 'language',
    cycleNodeIds,
    cycleEdgeIds,
    impactResult,
    retrievalHighlight,
    layoutIterations = 90,
  } = input;

  const graph: CodeAtlasSigmaGraph = new MultiDirectedGraph<
    SigmaNodeAttributes,
    SigmaEdgeAttributes
  >();

  let minPR = Infinity;
  let maxPR = -Infinity;
  for (const node of nodes) {
    const pr = node.metrics?.pageRank ?? 0;
    if (pr < minPR) minPR = pr;
    if (pr > maxPR) maxPR = pr;
  }
  if (!Number.isFinite(minPR)) minPR = 0;
  if (!Number.isFinite(maxPR)) maxPR = 0;
  const prSpan = maxPR - minPR;

  const impactByNodeId = new Map<string, { depth: number; score: number }>();
  const impactEdgeNodes = new Set<string>();
  if (impactResult) {
    impactEdgeNodes.add(impactResult.targetNodeId);
    for (const item of impactResult.impacted) {
      impactByNodeId.set(item.nodeId, { depth: item.depth, score: item.score });
      for (const pathNodeId of item.path) {
        impactEdgeNodes.add(pathNodeId);
      }
    }
  }

  for (const node of nodes) {
    if (graph.hasNode(node.id)) continue;
    const pageRank = node.metrics?.pageRank ?? 0;
    const normalizedPR = prSpan > 1e-12 ? (pageRank - minPR) / prSpan : pageRank > 0 ? 1 : 0;
    const inCycle = Boolean(node.metrics?.inCycle || cycleNodeIds?.has(node.id));
    const isImpactTarget = impactResult?.targetNodeId === node.id;
    const impactMeta = impactByNodeId.get(node.id);
    const retrievalRole = getRetrievalNodeRole(node.id, retrievalHighlight);

    let color: string;
    let zIndex = 1;
    if (overlayMode === 'impact') {
      color = getImpactHopColor(impactMeta?.depth, isImpactTarget);
      zIndex = isImpactTarget ? 10 : impactMeta ? Math.max(2, 8 - impactMeta.depth) : 0;
    } else if (overlayMode === 'retrieval') {
      color = getRetrievalRoleColor(retrievalRole);
      zIndex =
        retrievalRole === 'selected'
          ? 12
          : retrievalRole === 'seed'
            ? 9
            : retrievalRole === 'expanded'
              ? 8
              : 0;
    } else if (overlayMode === 'pagerank') {
      color = getPageRankHeatmapColor(normalizedPR);
      zIndex = normalizedPR >= 0.72 ? 5 : 1;
    } else if (overlayMode === 'cycles') {
      color = inCycle ? WORKBENCH_COLORS.cycleCrimson : WORKBENCH_COLORS.mutedNode;
      zIndex = inCycle ? 8 : 0;
    } else {
      color = getLanguageColor(node.language, node.kind);
      zIndex = node.kind === 'file' ? 3 : 1;
    }

    const size = computeNodeSize(
      node,
      normalizedPR,
      overlayMode,
      isImpactTarget,
      impactMeta?.depth,
      retrievalRole,
    );

    const shortLabel =
      node.kind === 'file'
        ? node.name
        : node.qualifiedName && node.qualifiedName.length <= 36
          ? node.qualifiedName
          : node.name;

    graph.addNode(node.id, {
      x: (hashDeterministic(node.id) - 0.5) * 100,
      y: (hashDeterministic(`${node.filePath}#${node.id}`) - 0.5) * 100,
      size,
      color,
      label: shortLabel,
      shape: resolveNodeShape(node.kind),
      nodeKind: node.kind,
      language: node.language,
      filePath: node.filePath,
      qualifiedName: node.qualifiedName,
      pageRank,
      inDegree: node.metrics?.inDegree ?? 0,
      outDegree: node.metrics?.outDegree ?? 0,
      inCycle,
      sccId: node.metrics?.sccId,
      impactHop: impactMeta?.depth,
      impactScore: impactMeta?.score,
      isImpactTarget,
      retrievalRole,
      zIndex,
    });
  }

  for (const edge of edges) {
    if (!graph.hasNode(edge.source) || !graph.hasNode(edge.target)) continue;
    if (graph.hasEdge(edge.id)) continue;

    const inCycleEdge = Boolean(
      cycleEdgeIds?.has(edge.id) ||
        (graph.getNodeAttribute(edge.source, 'inCycle') &&
          graph.getNodeAttribute(edge.target, 'inCycle')),
    );
    const impactHighlighted =
      overlayMode === 'impact' &&
      impactEdgeNodes.has(edge.source) &&
      impactEdgeNodes.has(edge.target);

    const sourceRetrievalRole = graph.getNodeAttribute(edge.source, 'retrievalRole');
    const targetRetrievalRole = graph.getNodeAttribute(edge.target, 'retrievalRole');
    const bothInRetrieval =
      sourceRetrievalRole !== 'none' && targetRetrievalRole !== 'none';
    const retrievalHighlighted =
      overlayMode === 'retrieval' &&
      Boolean(
        retrievalHighlight &&
          (retrievalHighlight.connectingEdgeIds.has(edge.id) ||
            (retrievalHighlight.connectingEdgeIds.size === 0 && bothInRetrieval)),
      );

    let color = EDGE_KIND_COLORS[edge.kind] ?? '#475569';
    let size = Math.max(1, Math.min(3.2, 0.8 + edge.weight * 1.3));
    if (overlayMode === 'cycles') {
      color = inCycleEdge ? WORKBENCH_COLORS.cycleCrimson : WORKBENCH_COLORS.dimmedEdge;
      size = inCycleEdge ? 2.4 : 0.8;
    } else if (overlayMode === 'impact') {
      color = impactHighlighted ? EDGE_KIND_COLORS[edge.kind] : WORKBENCH_COLORS.dimmedEdge;
      size = impactHighlighted ? 2.2 : 0.8;
    } else if (overlayMode === 'retrieval') {
      color = retrievalHighlighted
        ? sourceRetrievalRole === 'expanded' || targetRetrievalRole === 'expanded'
          ? WORKBENCH_COLORS.pyNode
          : WORKBENCH_COLORS.hubAmber
        : WORKBENCH_COLORS.dimmedEdge;
      size = retrievalHighlighted ? 2.3 : 0.8;
    }

    graph.addEdgeWithKey(edge.id, edge.source, edge.target, {
      size,
      color,
      label: edge.kind,
      edgeKind: edge.kind,
      weight: edge.weight,
      head: 'arrow',
      inCycleEdge,
      impactHighlighted,
      retrievalHighlighted,
    });
  }

  applyInitialAndForceLayout(graph, layoutIterations);

  return {
    graph,
    stats: {
      nodeCount: graph.order,
      edgeCount: graph.size,
      maxPageRank: maxPR,
      minPageRank: minPR,
    },
  };
}

/**
 * Chuyển đổi Supergraph trừu tượng kiến trúc (Directory Modules / Louvain Communities)
 * thành đối tượng Graphology để render trên Sigma WebGL2 mà không kéo phụ thuộc DOM.
 */
export function buildAbstractionSigmaGraph(
  abstraction: AbstractionGraphResult,
  overlayMode: GraphOverlayMode = 'layer',
  layoutIterations = 90,
): BuildSigmaGraphOutput {
  const graph: CodeAtlasSigmaGraph = new MultiDirectedGraph<
    SigmaNodeAttributes,
    SigmaEdgeAttributes
  >();

  if (abstraction.modules.length === 0) {
    return {
      graph,
      stats: {
        nodeCount: 0,
        edgeCount: 0,
        maxPageRank: 0,
        minPageRank: 0,
      },
    };
  }

  let maxPR = 0;
  let minPR = Number.POSITIVE_INFINITY;
  let maxLayer = 0;
  let maxFileCount = 1;

  for (const mod of abstraction.modules) {
    if (mod.pageRankSum > maxPR) maxPR = mod.pageRankSum;
    if (mod.pageRankSum < minPR) minPR = mod.pageRankSum;
    if (mod.layer > maxLayer) maxLayer = mod.layer;
    if (mod.fileCount > maxFileCount) maxFileCount = mod.fileCount;
  }
  if (!Number.isFinite(minPR)) minPR = 0;
  const prRange = maxPR - minPR;

  for (const mod of abstraction.modules) {
    const normalizedPR =
      prRange > 1e-9 ? (mod.pageRankSum - minPR) / prRange : maxPR > 0 ? 0.5 : 0;

    let color: string;
    let zIndex = 2;
    if (overlayMode === 'layer') {
      color = computeLayerColor(mod.layer, maxLayer);
      zIndex = 2 + Math.min(6, mod.layer);
    } else if (overlayMode === 'zone') {
      color = getMartinZoneMeta(mod.zone).color;
      zIndex = mod.zone === 'main-sequence' ? 2 : 6;
    } else if (overlayMode === 'pagerank') {
      color = getPageRankHeatmapColor(normalizedPR);
      zIndex = normalizedPR >= 0.72 ? 6 : 2;
    } else if (overlayMode === 'cycles') {
      color = mod.inCycle ? WORKBENCH_COLORS.cycleCrimson : WORKBENCH_COLORS.mutedNode;
      zIndex = mod.inCycle ? 8 : 0;
    } else {
      color = getLanguageColor(mod.dominantLanguage, 'file');
      zIndex = 3;
    }

    const sizeRatio = Math.sqrt(Math.max(1, mod.fileCount) / maxFileCount);
    // Khi Sigma render ở chế độ screen-pixel (itemSizesReference: 'screen'), giữ bán kính 10..18px
    // để Supernode vuông/kim cương rõ nét mà không đè chéo nhau ở đồ thị ít module.
    const size = Math.max(10, Math.min(18, 10 + sizeRatio * 5.5 + normalizedPR * 2.5));
    const displayName =
      mod.label.length > 34 ? `${mod.label.slice(0, 32)}…` : mod.label;

    graph.addNode(mod.id, {
      x: (hashDeterministic(mod.id) - 0.5) * 100,
      y: (hashDeterministic(`${mod.mode}#${mod.id}`) - 0.5) * 100,
      size,
      color,
      label: `${displayName} (${mod.fileCount})`,
      shape: mod.mode === 'community' ? 'diamond' : 'square',
      nodeKind: 'file',
      language: mod.dominantLanguage,
      filePath: mod.filePaths[0] ?? mod.label,
      qualifiedName: `${mod.label} · L${mod.layer} · ${mod.fileCount} files`,
      pageRank: mod.pageRankSum,
      inDegree: mod.afferentCoupling,
      outDegree: mod.efferentCoupling,
      inCycle: mod.inCycle,
      sccId: mod.sccId,
      layer: mod.layer,
      martinZone: mod.zone,
      isSupernode: true,
      fileCount: mod.fileCount,
      symbolCount: mod.symbolCount,
      zIndex,
    });
  }

  for (const edge of abstraction.edges) {
    if (!graph.hasNode(edge.source) || !graph.hasNode(edge.target)) continue;
    if (graph.hasEdge(edge.id)) continue;

    let color: string;
    if (edge.isCyclic) {
      color = WORKBENCH_COLORS.cycleCrimson;
    } else if (edge.isLayerViolation) {
      color = WORKBENCH_COLORS.hubAmber;
    } else if (overlayMode === 'cycles') {
      color = WORKBENCH_COLORS.dimmedEdge;
    } else {
      color = EDGE_KIND_COLORS[edge.dominantKind] ?? WORKBENCH_COLORS.skyAccent;
    }

    const size = Math.max(1.4, Math.min(5.0, 1.1 + Math.log2(edge.edgeCount + 1) * 1.15));

    graph.addEdgeWithKey(edge.id, edge.source, edge.target, {
      size,
      color,
      label: `${edge.dominantKind} (${edge.edgeCount})`,
      edgeKind: edge.dominantKind,
      weight: edge.weight,
      head: 'arrow',
      inCycleEdge: edge.isCyclic,
      edgeCount: edge.edgeCount,
      isLayerViolation: edge.isLayerViolation,
      impactHighlighted: false,
      retrievalHighlighted: false,
    });
  }

  applyInitialAndForceLayout(graph, layoutIterations);

  return {
    graph,
    stats: {
      nodeCount: graph.order,
      edgeCount: graph.size,
      maxPageRank: maxPR,
      minPageRank: minPR,
    },
  };
}

/**
 * Đặt bố cục vòng tròn tất định rồi chạy ForceAtlas2 với kiểm tra an toàn tọa độ NaN.
 */
export function applyInitialAndForceLayout(
  graph: CodeAtlasSigmaGraph,
  iterations = 90,
): void {
  if (graph.order === 0) return;
  if (graph.order === 1) {
    const [onlyNode] = graph.nodes();
    if (onlyNode) {
      graph.setNodeAttribute(onlyNode, 'x', 0);
      graph.setNodeAttribute(onlyNode, 'y', 0);
    }
    return;
  }

  const scale = Math.max(120, Math.sqrt(graph.order) * 38);
  circular.assign(graph, { scale });

  // Nhiễu nhỏ tất định giúp ForceAtlas2 phá vỡ đối xứng hoàn hảo ở các thành phần rời rạc
  graph.forEachNode((nodeId, attrs) => {
    const jx = (hashDeterministic(`${nodeId}:x`) - 0.5) * 4;
    const jy = (hashDeterministic(`${nodeId}:y`) - 0.5) * 4;
    graph.setNodeAttribute(nodeId, 'x', attrs.x + jx);
    graph.setNodeAttribute(nodeId, 'y', attrs.y + jy);
  });

  if (iterations > 0) {
    recomputeForceLayout(graph, iterations);
  }
}

/**
 * Chạy lại ForceAtlas2 trên đồ thị đang hiển thị mà không làm mất trạng thái màu/kích thước.
 */
export function recomputeForceLayout(
  graph: CodeAtlasSigmaGraph,
  iterations = 100,
): void {
  if (graph.order <= 1) return;

  const fallbackCoords = new Map<string, { x: number; y: number }>();
  graph.forEachNode((id, attrs) => {
    fallbackCoords.set(id, { x: attrs.x, y: attrs.y });
  });

  const isSmallGraph = graph.order <= 25;
  const inferred = forceAtlas2.inferSettings(graph);
  forceAtlas2.assign(graph, {
    iterations,
    settings: {
      ...inferred,
      barnesHutOptimize: graph.order > 120,
      gravity: isSmallGraph
        ? Math.max(0.12, Math.min(0.25, inferred.gravity ?? 0.15))
        : Math.max(0.8, inferred.gravity ?? 1),
      scalingRatio: isSmallGraph
        ? Math.max(45, inferred.scalingRatio ?? 45)
        : Math.max(2.5, inferred.scalingRatio ?? 2.5),
      adjustSizes: true,
      edgeWeightInfluence: 0.7,
    },
  });

  // Phòng thủ trước trường hợp cạnh tự vòng hoặc đồ thị thưa sinh NaN
  graph.forEachNode((id, attrs) => {
    if (!Number.isFinite(attrs.x) || !Number.isFinite(attrs.y)) {
      const fb = fallbackCoords.get(id) ?? { x: 0, y: 0 };
      graph.setNodeAttribute(id, 'x', fb.x);
      graph.setNodeAttribute(id, 'y', fb.y);
    }
  });
}

export function matchesLanguageFilter(
  language: SupportedLanguage,
  filter: LanguageFilter,
): boolean {
  if (filter === 'all') return true;
  if (filter === 'python') return language === 'python';
  return language === 'typescript' || language === 'javascript';
}

/**
 * Tính tập node & edge cần giữ sáng khi hover, chọn node hoặc lọc tìm kiếm.
 * Tách thành hàm thuần để unit test độc lập với WebGL.
 */
export function computeGraphFocusSets(params: {
  graph: CodeAtlasSigmaGraph;
  languageFilter: LanguageFilter;
  enabledEdgeKinds: Set<EdgeKind>;
  searchQuery: string;
  hoveredNodeId: string | null;
  selectedNodeId: string | null;
  highlightedCycleNodeIds?: Set<string> | null;
  retrievalHighlight?: RetrievalHighlightState | null;
}): {
  visibleNodes: Set<string>;
  visibleEdges: Set<string>;
  focusedNodes: Set<string> | null;
  focusedEdges: Set<string> | null;
} {
  const {
    graph,
    languageFilter,
    enabledEdgeKinds,
    searchQuery,
    hoveredNodeId,
    selectedNodeId,
    highlightedCycleNodeIds,
    retrievalHighlight,
  } = params;

  const query = searchQuery.trim().toLowerCase();
  const visibleNodes = new Set<string>();
  const visibleEdges = new Set<string>();

  graph.forEachNode((nodeId, attrs) => {
    if (!matchesLanguageFilter(attrs.language, languageFilter)) return;
    if (query) {
      const hay = `${attrs.label} ${attrs.qualifiedName} ${attrs.filePath}`.toLowerCase();
      if (!hay.includes(query)) return;
    }
    visibleNodes.add(nodeId);
  });

  graph.forEachEdge((edgeId, attrs, source, target) => {
    if (!enabledEdgeKinds.has(attrs.edgeKind)) return;
    if (!visibleNodes.has(source) || !visibleNodes.has(target)) return;
    visibleEdges.add(edgeId);
  });

  const anchorNodeId =
    hoveredNodeId && visibleNodes.has(hoveredNodeId)
      ? hoveredNodeId
      : selectedNodeId && visibleNodes.has(selectedNodeId)
        ? selectedNodeId
        : null;

  if (anchorNodeId) {
    const focusedNodes = new Set<string>([anchorNodeId]);
    const focusedEdges = new Set<string>();
    graph.forEachEdge(anchorNodeId, (edgeId, _attrs, source, target) => {
      if (!visibleEdges.has(edgeId)) return;
      focusedEdges.add(edgeId);
      focusedNodes.add(source);
      focusedNodes.add(target);
    });
    return { visibleNodes, visibleEdges, focusedNodes, focusedEdges };
  }

  if (highlightedCycleNodeIds && highlightedCycleNodeIds.size > 0) {
    const focusedNodes = new Set<string>();
    for (const id of highlightedCycleNodeIds) {
      if (visibleNodes.has(id)) focusedNodes.add(id);
    }
    const focusedEdges = new Set<string>();
    graph.forEachEdge((edgeId, _attrs, source, target) => {
      if (!visibleEdges.has(edgeId)) return;
      if (focusedNodes.has(source) && focusedNodes.has(target)) {
        focusedEdges.add(edgeId);
      }
    });
    return { visibleNodes, visibleEdges, focusedNodes, focusedEdges };
  }

  if (retrievalHighlight) {
    const focusedNodes = new Set<string>();
    for (const id of retrievalHighlight.seedNodeIds) {
      if (visibleNodes.has(id)) focusedNodes.add(id);
    }
    for (const id of retrievalHighlight.expandedNodeIds) {
      if (visibleNodes.has(id)) focusedNodes.add(id);
    }
    if (retrievalHighlight.selectedNodeId && visibleNodes.has(retrievalHighlight.selectedNodeId)) {
      focusedNodes.add(retrievalHighlight.selectedNodeId);
    }

    if (focusedNodes.size > 0) {
      const focusedEdges = new Set<string>();
      graph.forEachEdge((edgeId, _attrs, source, target) => {
        if (!visibleEdges.has(edgeId)) return;
        if (
          retrievalHighlight.connectingEdgeIds.has(edgeId) ||
          (retrievalHighlight.connectingEdgeIds.size === 0 &&
            focusedNodes.has(source) &&
            focusedNodes.has(target))
        ) {
          focusedEdges.add(edgeId);
        }
      });
      return { visibleNodes, visibleEdges, focusedNodes, focusedEdges };
    }
  }

  return { visibleNodes, visibleEdges, focusedNodes: null, focusedEdges: null };
}
