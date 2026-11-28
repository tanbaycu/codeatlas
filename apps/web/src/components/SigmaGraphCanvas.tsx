import {
  AlertTriangle,
  Crosshair,
  Eye,
  EyeOff,
  Maximize2,
  RefreshCw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import Sigma, { DEFAULT_STYLES } from 'sigma';
import {
  extremityArrow,
  layerFill,
  layerPlain,
  pathCurved,
  pathLine,
  pathLoop,
  sdfCircle,
  sdfDiamond,
  sdfSquare,
} from 'sigma/rendering';
import {
  computeGraphFocusSets,
  EDGE_KIND_COLORS,
  WORKBENCH_COLORS,
  type CodeAtlasSigmaGraph,
  type SigmaEdgeAttributes,
  type SigmaNodeAttributes,
  type SigmaOverlayMode,
} from '../graph/buildSigmaGraph.js';
import type {
  EdgeKind,
  LanguageFilter,
  RetrievalHighlightState,
} from '../types/codeatlas.js';

interface SigmaGraphCanvasProps {
  graph: CodeAtlasSigmaGraph;
  languageFilter: LanguageFilter;
  enabledEdgeKinds: Set<EdgeKind>;
  searchQuery: string;
  selectedNodeId: string | null;
  focusNodeId?: string | null;
  focusNodeIds?: string[] | null;
  highlightedCycleNodeIds?: Set<string> | null;
  retrievalHighlight?: RetrievalHighlightState | null;
  overlayMode: SigmaOverlayMode;
  onSelectNode?: (nodeId: string) => void;
  onClearSelection?: () => void;
  onRecomputeLayout?: () => void;
}

export function SigmaGraphCanvas({
  graph,
  languageFilter,
  enabledEdgeKinds,
  searchQuery,
  selectedNodeId,
  focusNodeId,
  focusNodeIds,
  highlightedCycleNodeIds,
  retrievalHighlight,
  overlayMode,
  onSelectNode,
  onClearSelection,
  onRecomputeLayout,
}: SigmaGraphCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sigmaRef = useRef<Sigma<SigmaNodeAttributes, SigmaEdgeAttributes> | null>(null);

  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [showEdgeLabels, setShowEdgeLabels] = useState(false);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [containerReady, setContainerReady] = useState(false);

  const hoveredRef = useRef<string | null>(null);
  const selectedRef = useRef<string | null>(selectedNodeId);
  const showEdgeLabelsRef = useRef(showEdgeLabels);
  const onSelectNodeRef = useRef(onSelectNode);
  const onClearSelectionRef = useRef(onClearSelection);

  hoveredRef.current = hoveredNodeId;
  selectedRef.current = selectedNodeId;
  showEdgeLabelsRef.current = showEdgeLabels;
  onSelectNodeRef.current = onSelectNode;
  onClearSelectionRef.current = onClearSelection;

  const focusSets = useMemo(
    () =>
      computeGraphFocusSets({
        graph,
        languageFilter,
        enabledEdgeKinds,
        searchQuery,
        hoveredNodeId,
        selectedNodeId,
        highlightedCycleNodeIds,
        retrievalHighlight,
      }),
    [
      graph,
      languageFilter,
      enabledEdgeKinds,
      searchQuery,
      hoveredNodeId,
      selectedNodeId,
      highlightedCycleNodeIds,
      retrievalHighlight,
    ],
  );

  const focusSetsRef = useRef(focusSets);
  focusSetsRef.current = focusSets;

  // Theo dõi kích thước container để tránh Sigma ném lỗi khi container 0x0 ở responsive layout
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateSize = () => {
      if (el.clientWidth > 0 && el.clientHeight > 0) {
        setContainerReady(true);
        sigmaRef.current?.resize();
      }
    };

    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Khởi tạo Sigma v4 WebGL renderer theo Graphology instance hiện tại
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !containerReady) return;
    if (container.clientWidth === 0 || container.clientHeight === 0) return;

    setWebglError(null);

    let instance: Sigma<SigmaNodeAttributes, SigmaEdgeAttributes>;
    try {
      instance = new Sigma<SigmaNodeAttributes, SigmaEdgeAttributes>(graph, container, {
        primitives: {
          nodes: {
            shapes: [sdfCircle(), sdfDiamond(), sdfSquare()],
            layers: [layerFill()],
          },
          edges: {
            paths: [pathLine(), pathCurved(), pathLoop()],
            extremities: [extremityArrow({ lengthRatio: 3.4, widthRatio: 2.6 })],
            layers: [layerPlain()],
            defaultHead: 'arrow',
          },
        },
        styles: {
          nodes: {
            ...DEFAULT_STYLES.nodes,
            shape: { attribute: 'shape', defaultValue: 'circle' },
            labelColor: '#E6EDF3',
            labelFont: '"Inter", system-ui, sans-serif',
            labelSize: 12,
            backdropColor: '#161D27',
            backdropBorderColor: '#22D3EE',
            backdropBorderWidth: 1,
            backdropCornerRadius: 6,
            backdropPadding: 6,
            backdropShadowColor: 'rgba(0, 0, 0, 0.75)',
          },
          edges: {
            ...DEFAULT_STYLES.edges,
            head: 'arrow',
            path: 'straight',
            parallelPath: 'curved',
            labelColor: '#8B949E',
            labelFont: '"JetBrains Mono", monospace',
            labelSize: 10,
          },
          stage: {
            background: '#0B0F14',
          },
        },
        settings: {
          renderLabels: true,
          renderEdgeLabels: false,
          labelDensity: 1.15,
          labelGridCellSize: 120,
          labelRenderedSizeThreshold: 5,
          enableEdgeEvents: false,
          itemSizesReference: 'screen',
          autoRescaleContent: 'nodes',
          stagePadding: 56,
          minCameraRatio: 0.08,
          maxCameraRatio: 6,
          zoomDuration: 220,
          allowInvalidContainer: true,
        },
        nodeReducer: (key, data, attrs) => {
          const currentFocus = focusSetsRef.current;
          if (!currentFocus.visibleNodes.has(key)) {
            return {
              visibility: 'hidden',
              labelVisibility: 'hidden',
            };
          }

          const isAnchor =
            key === hoveredRef.current ||
            key === selectedRef.current ||
            Boolean(attrs.isImpactTarget) ||
            attrs.retrievalRole === 'selected';
          const isFocused = !currentFocus.focusedNodes || currentFocus.focusedNodes.has(key);

          if (!isFocused) {
            return {
              visibility: 'visible',
              color:
                attrs.retrievalRole !== undefined
                  ? WORKBENCH_COLORS.retrievalDimmedNode
                  : WORKBENCH_COLORS.dimmedNode,
              opacity: 0.24,
              labelVisibility: 'hidden',
              zIndex: 0,
            };
          }

          if (attrs.retrievalRole !== undefined && key === selectedRef.current) {
            return {
              visibility: 'visible',
              color: WORKBENCH_COLORS.tsNode,
              size: 15,
              opacity: 1,
              highlighted: true,
              labelVisibility: 'visible',
              zIndex: 12,
            };
          }

          return {
            visibility: 'visible',
            opacity: 1,
            highlighted: isAnchor,
            labelVisibility: isAnchor ? 'visible' : 'auto',
            zIndex: isAnchor ? 10 : attrs.zIndex ?? data.zIndex,
          };
        },
        edgeReducer: (key, data, attrs) => {
          const currentFocus = focusSetsRef.current;
          if (!currentFocus.visibleEdges.has(key)) {
            return {
              visibility: 'hidden',
              labelVisibility: 'hidden',
            };
          }

          const isFocused = !currentFocus.focusedEdges || currentFocus.focusedEdges.has(key);
          if (!isFocused) {
            return {
              visibility: 'visible',
              color: WORKBENCH_COLORS.dimmedEdge,
              opacity: 0.14,
              size: 0.8,
              labelVisibility: 'hidden',
              zIndex: 0,
            };
          }

          return {
            visibility: 'visible',
            opacity: currentFocus.focusedEdges ? 0.94 : 0.72,
            labelVisibility: showEdgeLabelsRef.current ? 'auto' : 'hidden',
            zIndex: currentFocus.focusedEdges ? 5 : data.zIndex,
          };
        },
      });
    } catch (err) {
      setWebglError(
        err instanceof Error
          ? err.message
          : 'Trình duyệt không hỗ trợ WebGL2 cho Sigma.js.',
      );
      return;
    }

    sigmaRef.current = instance;

    instance.on('enterNode', ({ node }) => {
      setHoveredNodeId(node);
    });

    instance.on('leaveNode', () => {
      setHoveredNodeId(null);
    });

    instance.on('clickNode', ({ node }) => {
      onSelectNodeRef.current?.(node);
    });

    instance.on('clickStage', () => {
      onClearSelectionRef.current?.();
    });

    return () => {
      sigmaRef.current = null;
      instance.kill();
    };
  }, [graph, containerReady]);

  // Cập nhật render mà không reset camera khi hover / chọn / filter thay đổi
  useEffect(() => {
    const instance = sigmaRef.current;
    if (!instance) return;
    instance.setSetting('renderEdgeLabels', showEdgeLabels);
    instance.refresh({ skipIndexation: true });
  }, [focusSets, showEdgeLabels]);

  // Di chuyển camera mượt tới 1 node được chọn/yêu cầu
  useEffect(() => {
    const instance = sigmaRef.current;
    if (!instance || !focusNodeId || !graph.hasNode(focusNodeId)) return;
    const displayData = instance.getNodeDisplayData(focusNodeId);
    if (!displayData) return;
    void instance.getCamera().animate(
      {
        x: displayData.x,
        y: displayData.y,
        ratio: Math.min(instance.getCamera().ratio, 0.42),
      },
      { duration: 280 },
    );
  }, [focusNodeId, graph]);

  // Di chuyển camera tới trọng tâm cụm node (ví dụ Tarjan SCC Cluster)
  useEffect(() => {
    const instance = sigmaRef.current;
    if (!instance || !focusNodeIds || focusNodeIds.length === 0) return;

    const coords = focusNodeIds
      .filter((id) => graph.hasNode(id))
      .map((id) => instance.getNodeDisplayData(id))
      .filter((item): item is NonNullable<typeof item> => Boolean(item));

    if (coords.length === 0) return;

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let sumX = 0;
    let sumY = 0;

    for (const c of coords) {
      if (c.x < minX) minX = c.x;
      if (c.x > maxX) maxX = c.x;
      if (c.y < minY) minY = c.y;
      if (c.y > maxY) maxY = c.y;
      sumX += c.x;
      sumY += c.y;
    }

    const span = Math.max(maxX - minX, maxY - minY);
    const ratio = Math.max(0.25, Math.min(1.0, span * 1.45 + 0.18));

    void instance.getCamera().animate(
      {
        x: sumX / coords.length,
        y: sumY / coords.length,
        ratio,
      },
      { duration: 320 },
    );
  }, [focusNodeIds, graph]);

  const hoveredAttrs =
    hoveredNodeId && graph.hasNode(hoveredNodeId)
      ? graph.getNodeAttributes(hoveredNodeId)
      : null;

  const handleZoomIn = () => {
    void sigmaRef.current?.getCamera().zoomIn({ duration: 180 });
  };

  const handleZoomOut = () => {
    void sigmaRef.current?.getCamera().zoomOut({ duration: 180 });
  };

  const handleResetCamera = () => {
    void sigmaRef.current?.getCamera().reset({ duration: 240 });
  };

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#0B0F14]">
      <div
        ref={containerRef}
        className="h-full w-full"
        aria-label="Đồ thị phụ thuộc mã nguồn tương tác WebGL"
      />

      {webglError ? (
        <div className="absolute inset-0 flex items-center justify-center bg-[#0B0F14]/95 p-6">
          <div className="max-w-md rounded-lg border border-[#F59E0B]/40 bg-[#161D27] p-4 text-xs text-[#E6EDF3]">
            <div className="flex items-center gap-2 font-semibold text-[#F59E0B]">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>Không thể khởi tạo WebGL2 Canvas</span>
            </div>
            <p className="mt-1.5 text-[#8B949E]">{webglError}</p>
            <p className="mt-2 font-mono text-[11px] text-[#8B949E] tabular-nums">
              Đồ thị hiện có {graph.order} nodes và {graph.size} edges.
            </p>
          </div>
        </div>
      ) : null}

      {graph.order === 0 && !webglError ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
          <div className="rounded-lg border border-[#1F2937] bg-[#11161D]/90 px-4 py-3 text-xs text-[#8B949E]">
            Không có đỉnh nào trong tầng đồ thị này. Hãy thử chuyển sang Multi-Layer hoặc nới
            lỏng bộ lọc.
          </div>
        </div>
      ) : null}

      {/* Hover HUD gọn góc trên trái */}
      {hoveredAttrs ? (
        <div className="pointer-events-none absolute left-3 top-3 z-20 max-w-xs rounded-lg border border-[#22D3EE]/40 bg-[#11161D]/95 px-3 py-2 shadow-xl backdrop-blur-sm">
          <div className="flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: hoveredAttrs.color }}
            />
            <span className="truncate font-mono text-xs font-semibold text-[#E6EDF3]">
              {hoveredAttrs.qualifiedName || hoveredAttrs.label}
            </span>
          </div>
          <div className="mt-0.5 truncate font-mono text-[11px] text-[#8B949E]">
            {hoveredAttrs.filePath}
          </div>
          <div className="mt-1.5 flex flex-wrap gap-2.5 font-mono text-[10px] text-[#8B949E] tabular-nums">
            {hoveredAttrs.isSupernode ? (
              <>
                <span>Layer: L{hoveredAttrs.layer ?? 0}</span>
                <span>Files: {hoveredAttrs.fileCount ?? 0}</span>
                <span>Ca: {hoveredAttrs.inDegree}</span>
                <span>Ce: {hoveredAttrs.outDegree}</span>
              </>
            ) : (
              <>
                <span>Kind: {hoveredAttrs.nodeKind}</span>
                <span>In: {hoveredAttrs.inDegree}</span>
                <span>Out: {hoveredAttrs.outDegree}</span>
                <span>PR: {hoveredAttrs.pageRank.toFixed(4)}</span>
              </>
            )}
          </div>
        </div>
      ) : null}

      {/* Bộ điều khiển camera góc dưới phải */}
      <div className="absolute bottom-3 right-3 z-20 flex items-center gap-1 rounded-lg border border-[#1F2937] bg-[#11161D]/95 p-1 backdrop-blur-sm">
        <button
          type="button"
          onClick={handleZoomIn}
          title="Phóng to"
          aria-label="Phóng to đồ thị"
          className="wb-interactive inline-flex h-9 w-9 items-center justify-center rounded text-[#8B949E] hover:bg-[#161D27] hover:text-[#E6EDF3] focus-visible:outline-2 focus-visible:outline-[#22D3EE]"
        >
          <ZoomIn className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={handleZoomOut}
          title="Thu nhỏ"
          aria-label="Thu nhỏ đồ thị"
          className="wb-interactive inline-flex h-9 w-9 items-center justify-center rounded text-[#8B949E] hover:bg-[#161D27] hover:text-[#E6EDF3] focus-visible:outline-2 focus-visible:outline-[#22D3EE]"
        >
          <ZoomOut className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={handleResetCamera}
          title="Zoom Fit / Đặt lại Camera"
          aria-label="Đặt lại camera vừa khung hình"
          className="wb-interactive inline-flex h-9 w-9 items-center justify-center rounded text-[#8B949E] hover:bg-[#161D27] hover:text-[#E6EDF3] focus-visible:outline-2 focus-visible:outline-[#22D3EE]"
        >
          <Maximize2 className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => setShowEdgeLabels((prev) => !prev)}
          title={showEdgeLabels ? 'Ẩn nhãn cạnh' : 'Hiện nhãn cạnh'}
          aria-label={showEdgeLabels ? 'Ẩn nhãn cạnh' : 'Hiện nhãn cạnh'}
          aria-pressed={showEdgeLabels}
          className={`wb-interactive inline-flex h-9 w-9 items-center justify-center rounded focus-visible:outline-2 focus-visible:outline-[#22D3EE] ${
            showEdgeLabels
              ? 'bg-[#22D3EE]/15 text-[#22D3EE]'
              : 'text-[#8B949E] hover:bg-[#161D27] hover:text-[#E6EDF3]'
          }`}
        >
          {showEdgeLabels ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
        </button>
        {onRecomputeLayout ? (
          <button
            type="button"
            onClick={onRecomputeLayout}
            title="Chạy lại ForceAtlas2 Layout"
            aria-label="Chạy lại ForceAtlas2 Layout"
            className="wb-interactive inline-flex h-9 items-center gap-1.5 rounded px-2.5 text-xs font-medium text-[#8B949E] hover:bg-[#161D27] hover:text-[#E6EDF3] focus-visible:outline-2 focus-visible:outline-[#22D3EE]"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Layout</span>
          </button>
        ) : null}
      </div>

      {/* Chú giải góc dưới trái */}
      <div className="pointer-events-none absolute bottom-3 left-3 z-20 hidden max-w-md flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-[#1F2937] bg-[#11161D]/90 px-3 py-2 text-[11px] text-[#8B949E] backdrop-blur-sm sm:flex">
        <span className="inline-flex items-center gap-1 font-mono text-[#E6EDF3] tabular-nums">
          <Crosshair className="h-3.5 w-3.5 text-[#22D3EE]" aria-hidden="true" />
          {focusSets.visibleNodes.size}/{graph.order} nodes · {focusSets.visibleEdges.size}/
          {graph.size} edges
        </span>
        {overlayMode === 'language' ? (
          <>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-[#22D3EE]" /> TS
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-[#FBBF24]" /> JS
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-[#10B981]" /> Python
            </span>
          </>
        ) : overlayMode === 'pagerank' ? (
          <>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-[#F59E0B]" /> Top Hub
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-[#22D3EE]" /> Mid
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-[#475569]" /> Leaf
            </span>
          </>
        ) : overlayMode === 'cycles' ? (
          <>
            <span className="inline-flex items-center gap-1 text-[#FDA4AF]">
              <span className="h-2 w-2 rounded-full bg-[#F43F5E]" /> Tarjan SCC Cycle
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-[#334155]" /> Acyclic
            </span>
          </>
        ) : overlayMode === 'layer' ? (
          <>
            <span className="inline-flex items-center gap-1 text-[#22D3EE]">
              <span className="h-2 w-2 rounded-full bg-[#22D3EE]" /> L0 Foundation
            </span>
            <span className="inline-flex items-center gap-1 text-[#6EE7B7]">
              <span className="h-2 w-2 rounded-full bg-[#10B981]" /> Mid Layer
            </span>
            <span className="inline-flex items-center gap-1 text-[#FCD34D]">
              <span className="h-2 w-2 rounded-full bg-[#F59E0B]" /> Vi phạm tầng
            </span>
            <span className="inline-flex items-center gap-1 text-[#FDA4AF]">
              <span className="h-2 w-2 rounded-full bg-[#F43F5E]" /> Top / Cycle
            </span>
          </>
        ) : overlayMode === 'zone' ? (
          <>
            <span className="inline-flex items-center gap-1 text-[#6EE7B7]">
              <span className="h-2 w-2 rounded-full bg-[#10B981]" /> Main Sequence
            </span>
            <span className="inline-flex items-center gap-1 text-[#FDA4AF]">
              <span className="h-2 w-2 rounded-full bg-[#F43F5E]" /> Zone of Pain
            </span>
            <span className="inline-flex items-center gap-1 text-[#FCD34D]">
              <span className="h-2 w-2 rounded-full bg-[#F59E0B]" /> Uselessness
            </span>
          </>
        ) : overlayMode === 'retrieval' ? (
          <>
            <span className="inline-flex items-center gap-1 text-[#22D3EE]">
              <span className="h-2 w-2 rounded-full bg-[#22D3EE]" /> Selected Hit
            </span>
            <span className="inline-flex items-center gap-1 text-[#FCD34D]">
              <span className="h-2 w-2 rounded-full bg-[#F59E0B]" /> Seed (Hybrid)
            </span>
            <span className="inline-flex items-center gap-1 text-[#6EE7B7]">
              <span className="h-2 w-2 rounded-full bg-[#10B981]" /> Graph Discovery
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-[#1F2937]" /> Unrelated
            </span>
          </>
        ) : (
          <>
            <span className="inline-flex items-center gap-1 text-[#22D3EE]">
              <span className="h-2 w-2 rounded-full bg-[#22D3EE]" /> Target
            </span>
            <span className="inline-flex items-center gap-1 text-[#FDA4AF]">
              <span className="h-2 w-2 rounded-full bg-[#F43F5E]" /> Hop 1
            </span>
            <span className="inline-flex items-center gap-1 text-[#FCD34D]">
              <span className="h-2 w-2 rounded-full bg-[#F59E0B]" /> Hop 2
            </span>
            <span className="inline-flex items-center gap-1 text-[#7DD3FC]">
              <span className="h-2 w-2 rounded-full bg-[#38BDF8]" /> Hop 3+
            </span>
          </>
        )}
        <span className="hidden text-[#6E7681] xl:inline">
          | Cạnh:{' '}
          <span style={{ color: EDGE_KIND_COLORS.IMPORTS }}>IMPORTS</span> ·{' '}
          <span style={{ color: EDGE_KIND_COLORS.CALLS }}>CALLS</span> ·{' '}
          <span style={{ color: EDGE_KIND_COLORS.EXTENDS }}>EXTENDS</span>
        </span>
      </div>
    </div>
  );
}
