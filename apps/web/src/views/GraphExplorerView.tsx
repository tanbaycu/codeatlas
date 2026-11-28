import {
  AlertTriangle,
  Boxes,
  Filter,
  Layers,
  Loader2,
  RefreshCw,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  ApiRequestError,
  getRepoAbstraction,
  getRepoCycles,
  getRepoGraph,
} from '../api/client.js';
import { CyclesDrawer } from '../components/CyclesDrawer.js';
import { ModuleInspectorDrawer } from '../components/ModuleInspectorDrawer.js';
import { NodeInspectorDrawer } from '../components/NodeInspectorDrawer.js';
import { SigmaGraphCanvas } from '../components/SigmaGraphCanvas.js';
import {
  buildAbstractionSigmaGraph,
  buildSigmaGraph,
  EDGE_KIND_COLORS,
  recomputeForceLayout,
} from '../graph/buildSigmaGraph.js';
import {
  ALL_EDGE_KINDS,
  type AbstractionGraphResponse,
  type CyclesResponse,
  type EdgeKind,
  type GraphExplorerLevel,
  type GraphOverlayMode,
  type GraphViewLevel,
  type GraphViewResponse,
  type LanguageFilter,
  type SccCluster,
} from '../types/codeatlas.js';

interface GraphExplorerViewProps {
  repoId: string;
  initialFocusNodeId?: string | null;
  initialFocusClusterId?: string | null;
  onSimulateImpact: (nodeId: string) => void;
}

const EMPTY_ABSTRACTION: AbstractionGraphResponse = {
  repoId: '',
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
  generatedAt: '',
};

export function GraphExplorerView({
  repoId,
  initialFocusNodeId,
  initialFocusClusterId,
  onSimulateImpact,
}: GraphExplorerViewProps) {
  const [level, setLevel] = useState<GraphExplorerLevel>('all');
  const [abstractionDepth, setAbstractionDepth] = useState<number>(2);
  const [louvainResolution, setLouvainResolution] = useState<number>(1.0);
  const [languageFilter, setLanguageFilter] = useState<LanguageFilter>('all');
  const [enabledEdgeKinds, setEnabledEdgeKinds] = useState<Set<EdgeKind>>(
    () => new Set(ALL_EDGE_KINDS),
  );
  const [overlayMode, setOverlayMode] = useState<GraphOverlayMode>('language');
  const [searchQuery, setSearchQuery] = useState('');

  const [graphResponse, setGraphResponse] = useState<GraphViewResponse | null>(null);
  const [abstractionResponse, setAbstractionResponse] =
    useState<AbstractionGraphResponse | null>(null);
  const [cyclesResponse, setCyclesResponse] = useState<CyclesResponse | null>(null);
  const [loadingGraph, setLoadingGraph] = useState(false);
  const [loadingCycles, setLoadingCycles] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(
    initialFocusNodeId ?? null,
  );
  const [selectedModuleId, setSelectedModuleId] = useState<string | null>(null);
  const [pendingDrillDownFile, setPendingDrillDownFile] = useState<string | null>(null);
  const [cameraFocusNodeId, setCameraFocusNodeId] = useState<string | null>(
    initialFocusNodeId ?? null,
  );
  const [activeCluster, setActiveCluster] = useState<SccCluster | null>(null);
  const [cyclesDrawerOpen, setCyclesDrawerOpen] = useState(false);
  const [mobileControlsOpen, setMobileControlsOpen] = useState(false);
  const [layoutVersion, setLayoutVersion] = useState(0);

  const isAbstractionLevel = level === 'module' || level === 'community';

  // Khi đổi repo, xóa trạng thái focus cũ nếu không có điều hướng chủ đích
  useEffect(() => {
    setSelectedModuleId(null);
    if (!initialFocusNodeId) {
      setSelectedNodeId(null);
      setCameraFocusNodeId(null);
    }
    if (!initialFocusClusterId) {
      setActiveCluster(null);
    }
  }, [repoId, initialFocusNodeId, initialFocusClusterId]);

  // Khi người dùng điều hướng từ Metrics table tới một node hoặc SCC cluster cụ thể
  useEffect(() => {
    if (initialFocusNodeId) {
      if (isAbstractionLevel) {
        setLevel('all');
        setOverlayMode('language');
      }
      setSelectedModuleId(null);
      setSelectedNodeId(initialFocusNodeId);
      setCameraFocusNodeId(initialFocusNodeId);
    }
  }, [initialFocusNodeId]);

  useEffect(() => {
    if (!repoId) return;
    let cancelled = false;
    setLoadingGraph(true);
    setErrorMsg(null);

    if (level === 'module' || level === 'community') {
      getRepoAbstraction(repoId, {
        mode: level === 'module' ? 'directory' : 'community',
        depth: level === 'module' ? abstractionDepth : undefined,
        resolution: level === 'community' ? louvainResolution : undefined,
      })
        .then((res) => {
          if (!cancelled) {
            setAbstractionResponse(res);
          }
        })
        .catch((err) => {
          if (cancelled) return;
          if (err instanceof ApiRequestError) {
            setErrorMsg(`[${err.code}] ${err.message}`);
          } else {
            setErrorMsg(
              err instanceof Error ? err.message : 'Không tải được Supergraph kiến trúc.',
            );
          }
        })
        .finally(() => {
          if (!cancelled) setLoadingGraph(false);
        });
    } else {
      getRepoGraph(repoId, { level: level as GraphViewLevel, limit: 1500 })
        .then((res) => {
          if (!cancelled) {
            setGraphResponse(res);
          }
        })
        .catch((err) => {
          if (cancelled) return;
          if (err instanceof ApiRequestError) {
            setErrorMsg(`[${err.code}] ${err.message}`);
          } else {
            setErrorMsg(err instanceof Error ? err.message : 'Không tải được đồ thị.');
          }
        })
        .finally(() => {
          if (!cancelled) setLoadingGraph(false);
        });
    }

    return () => {
      cancelled = true;
    };
  }, [repoId, level, abstractionDepth, louvainResolution]);

  // Khi người dùng drill-down từ một tệp trong ModuleInspectorDrawer về File Graph
  useEffect(() => {
    if (!pendingDrillDownFile || isAbstractionLevel || loadingGraph || !graphResponse) return;
    const matchedNode =
      graphResponse.nodes.find(
        (n) => n.kind === 'file' && n.filePath === pendingDrillDownFile,
      ) ?? graphResponse.nodes.find((n) => n.id === `file:${pendingDrillDownFile}`);

    if (matchedNode) {
      setSelectedNodeId(matchedNode.id);
      setCameraFocusNodeId(matchedNode.id);
    }
    setPendingDrillDownFile(null);
  }, [pendingDrillDownFile, isAbstractionLevel, loadingGraph, graphResponse]);

  useEffect(() => {
    if (!repoId) return;
    let cancelled = false;
    setLoadingCycles(true);

    getRepoCycles(repoId)
      .then((res) => {
        if (cancelled) return;
        setCyclesResponse(res);
        if (initialFocusClusterId) {
          const matched = res.clusters.find((c) => c.id === initialFocusClusterId);
          if (matched) {
            setOverlayMode('cycles');
            setActiveCluster(matched);
            setCyclesDrawerOpen(true);
            setSelectedNodeId(null);
          }
        }
      })
      .catch(() => {
        if (!cancelled) setCyclesResponse(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingCycles(false);
      });

    return () => {
      cancelled = true;
    };
  }, [repoId, initialFocusClusterId]);

  const cycleSets = useMemo(() => {
    const cycleNodeIds = new Set<string>();
    const cycleEdgeIds = new Set<string>();
    if (cyclesResponse) {
      for (const cluster of cyclesResponse.clusters) {
        if (!cluster.isCycle) continue;
        for (const id of cluster.nodeIds) {
          cycleNodeIds.add(id);
        }
      }
      for (const edge of cyclesResponse.internalEdges) {
        cycleEdgeIds.add(edge.id);
      }
    }
    return { cycleNodeIds, cycleEdgeIds };
  }, [cyclesResponse]);

  const built = useMemo(() => {
    if (isAbstractionLevel) {
      return buildAbstractionSigmaGraph(
        abstractionResponse ?? EMPTY_ABSTRACTION,
        overlayMode,
        95,
      );
    }
    return buildSigmaGraph({
      nodes: graphResponse?.nodes ?? [],
      edges: graphResponse?.edges ?? [],
      overlayMode,
      cycleNodeIds: cycleSets.cycleNodeIds,
      cycleEdgeIds: cycleSets.cycleEdgeIds,
      layoutIterations: 95,
    });
  }, [isAbstractionLevel, abstractionResponse, graphResponse, overlayMode, cycleSets, layoutVersion]);

  const selectedModule = useMemo(() => {
    if (!isAbstractionLevel || !selectedModuleId || !abstractionResponse) return null;
    return abstractionResponse.modules.find((m) => m.id === selectedModuleId) ?? null;
  }, [isAbstractionLevel, selectedModuleId, abstractionResponse]);

  const handleChangeLevel = (nextLevel: GraphExplorerLevel) => {
    setLevel(nextLevel);
    setActiveCluster(null);
    const nextIsAbstraction = nextLevel === 'module' || nextLevel === 'community';
    if (nextIsAbstraction) {
      setSelectedNodeId(null);
      setCyclesDrawerOpen(false);
      if (overlayMode === 'language') {
        setOverlayMode('layer');
      }
    } else {
      setSelectedModuleId(null);
      if (overlayMode === 'layer' || overlayMode === 'zone') {
        setOverlayMode('language');
      }
    }
  };

  const cycleCount = cyclesResponse?.totalCycles ?? 0;

  const highlightedCycleNodeIds = useMemo(() => {
    if (!activeCluster) return null;
    return new Set(activeCluster.nodeIds);
  }, [activeCluster]);

  const toggleEdgeKind = (kind: EdgeKind) => {
    setEnabledEdgeKinds((prev) => {
      const next = new Set(prev);
      if (next.has(kind)) {
        next.delete(kind);
      } else {
        next.add(kind);
      }
      return next;
    });
  };

  const handleSelectCycleCluster = (cluster: SccCluster) => {
    setOverlayMode('cycles');
    setSelectedNodeId(null);
    setSelectedModuleId(null);
    const missingInCurrentGraph = cluster.nodeIds.some((id) => !built.graph.hasNode(id));
    if (isAbstractionLevel || (missingInCurrentGraph && level !== 'all')) {
      setLevel('all');
    }
    setActiveCluster(cluster);
  };

  const handleSelectNodeFromGraphOrDrawer = (nodeId: string) => {
    setActiveCluster(null);
    if (isAbstractionLevel) {
      setSelectedNodeId(null);
      setSelectedModuleId(nodeId);
      setCameraFocusNodeId(nodeId);
      return;
    }
    setSelectedModuleId(null);
    setSelectedNodeId(nodeId);
    setCameraFocusNodeId(nodeId);
  };

  const handleDrillDownFileFromModule = (filePath: string) => {
    setSelectedModuleId(null);
    setPendingDrillDownFile(filePath);
    if (overlayMode === 'layer' || overlayMode === 'zone') {
      setOverlayMode('language');
    }
    setLevel('file');
  };

  const handleRecomputeLayout = () => {
    recomputeForceLayout(built.graph, 120);
    setLayoutVersion((v) => v + 1);
  };

  const controlsContent = (
    <div className="space-y-4 p-4">
      {/* Level */}
      <section>
        <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#8B949E]">
          <Layers className="h-3.5 w-3.5 text-[#22D3EE]" aria-hidden="true" />
          <span>Tầng Đồ thị (Graph Level)</span>
        </h3>
        <div className="mt-2 grid grid-cols-3 gap-1 rounded-lg border border-[#1F2937] bg-[#0B0F14] p-1">
          {(
            [
              { id: 'file', label: 'File' },
              { id: 'all', label: 'Multi-Layer' },
              { id: 'symbol', label: 'Symbol' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => handleChangeLevel(item.id)}
              aria-pressed={level === item.id}
              className={`wb-interactive min-h-[36px] rounded px-2 text-xs font-medium focus-visible:outline-2 focus-visible:outline-[#22D3EE] ${
                level === item.id
                  ? 'bg-[#22D3EE] text-[#0B0F14] font-semibold'
                  : 'text-[#8B949E] hover:text-[#E6EDF3]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Tầng Supergraph trừu tượng kiến trúc */}
        <div className="mt-1.5 grid grid-cols-2 gap-1 rounded-lg border border-[#1F2937] bg-[#0B0F14] p-1">
          {(
            [
              { id: 'module', label: 'Module' },
              { id: 'community', label: 'Community' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => handleChangeLevel(item.id)}
              aria-pressed={level === item.id}
              className={`wb-interactive inline-flex min-h-[36px] items-center justify-center gap-1 rounded px-2 text-xs font-medium focus-visible:outline-2 focus-visible:outline-[#22D3EE] ${
                level === item.id
                  ? 'bg-[#22D3EE] text-[#0B0F14] font-semibold'
                  : 'text-[#8B949E] hover:text-[#E6EDF3]'
              }`}
            >
              <Boxes className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{item.label}</span>
            </button>
          ))}
        </div>

        {level === 'module' ? (
          <div className="mt-2 rounded-md border border-[#1F2937] bg-[#161D27] p-2">
            <div className="flex items-center justify-between text-[11px] text-[#8B949E]">
              <span>Độ sâu thư mục (Depth)</span>
              <span className="font-mono text-[#22D3EE] tabular-nums">{abstractionDepth}</span>
            </div>
            <div className="mt-1.5 grid grid-cols-4 gap-1">
              {[1, 2, 3, 4].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setAbstractionDepth(d)}
                  aria-pressed={abstractionDepth === d}
                  className={`wb-interactive min-h-[30px] rounded border font-mono text-[11px] tabular-nums ${
                    abstractionDepth === d
                      ? 'border-[#22D3EE]/60 bg-[#22D3EE]/15 text-[#22D3EE]'
                      : 'border-[#1F2937] bg-[#0B0F14] text-[#8B949E] hover:text-[#E6EDF3]'
                  }`}
                >
                  D{d}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {level === 'community' ? (
          <div className="mt-2 rounded-md border border-[#1F2937] bg-[#161D27] p-2">
            <div className="flex items-center justify-between text-[11px] text-[#8B949E]">
              <span>Louvain Resolution (γ)</span>
              <span className="font-mono text-[#22D3EE] tabular-nums">
                {louvainResolution.toFixed(1)}
              </span>
            </div>
            <div className="mt-1.5 grid grid-cols-4 gap-1">
              {[0.7, 1.0, 1.3, 1.8].map((resVal) => (
                <button
                  key={resVal}
                  type="button"
                  onClick={() => setLouvainResolution(resVal)}
                  aria-pressed={louvainResolution === resVal}
                  className={`wb-interactive min-h-[30px] rounded border font-mono text-[11px] tabular-nums ${
                    louvainResolution === resVal
                      ? 'border-[#22D3EE]/60 bg-[#22D3EE]/15 text-[#22D3EE]'
                      : 'border-[#1F2937] bg-[#0B0F14] text-[#8B949E] hover:text-[#E6EDF3]'
                  }`}
                >
                  {resVal.toFixed(1)}
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </section>

      {/* Instant Search */}
      <section>
        <label
          htmlFor="explorer-node-search"
          className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#8B949E]"
        >
          <Search className="h-3.5 w-3.5 text-[#22D3EE]" aria-hidden="true" />
          <span>Tìm kiếm Node tức thì</span>
        </label>
        <div className="relative mt-2">
          <input
            id="explorer-node-search"
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Tên hàm, class hoặc filePath..."
            className="min-h-[40px] w-full rounded-md border border-[#1F2937] bg-[#0B0F14] py-1.5 pl-3 pr-8 font-mono text-xs text-[#E6EDF3] placeholder:text-[#6E7681] focus-visible:border-[#22D3EE] focus-visible:outline-none"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Xóa từ khóa tìm kiếm"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1 text-[#8B949E] hover:text-[#E6EDF3]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
      </section>

      {/* Language Filter */}
      <section>
        <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#8B949E]">
          <Filter className="h-3.5 w-3.5 text-[#10B981]" aria-hidden="true" />
          <span>Bộ lọc Ngôn ngữ</span>
        </h3>
        <div className="mt-2 grid grid-cols-3 gap-1 rounded-lg border border-[#1F2937] bg-[#0B0F14] p-1">
          {(
            [
              { id: 'all', label: 'Tất cả' },
              { id: 'ts_js', label: 'TS / JS' },
              { id: 'python', label: 'Python' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setLanguageFilter(item.id)}
              aria-pressed={languageFilter === item.id}
              className={`wb-interactive min-h-[36px] rounded px-2 text-xs font-medium focus-visible:outline-2 focus-visible:outline-[#22D3EE] ${
                languageFilter === item.id
                  ? 'bg-[#161D27] text-[#E6EDF3] border border-[#22D3EE]/50'
                  : 'text-[#8B949E] hover:text-[#E6EDF3]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </section>

      {/* Color Overlay Mode */}
      <section>
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#8B949E]">
          Chế độ Tô màu (Color Overlay)
        </h3>
        <div className="mt-2 space-y-1.5">
          {(
            [
              {
                id: 'layer',
                title: 'Phân tầng DAG (Layer)',
                desc: 'Cyan nền L0 → Amber vi phạm tầng → Crimson top/cycle',
                supergraphOnly: true,
              },
              {
                id: 'zone',
                title: 'Robert C. Martin Zone',
                desc: 'Main Sequence (Xanh) · Pain (Đỏ) · Uselessness (Vàng)',
                supergraphOnly: true,
              },
              {
                id: 'language',
                title: 'Ngôn ngữ / Loại node',
                desc: 'TS Cyan · JS Gold · Python Emerald',
                supergraphOnly: false,
              },
              {
                id: 'pagerank',
                title: 'PageRank Heatmap',
                desc: 'Kích thước & màu theo độ trung tâm Weighted PageRank',
                supergraphOnly: false,
              },
              {
                id: 'cycles',
                title: 'Tarjan SCC Cycles',
                desc: 'Đánh dấu Crimson các cụm phụ thuộc vòng',
                supergraphOnly: false,
              },
            ] as const
          )
            .filter((mode) => !mode.supergraphOnly || isAbstractionLevel)
            .map((mode) => (
              <button
                key={mode.id}
                type="button"
                onClick={() => setOverlayMode(mode.id)}
                aria-pressed={overlayMode === mode.id}
                className={`wb-interactive w-full rounded-lg border px-3 py-2 text-left focus-visible:outline-2 focus-visible:outline-[#22D3EE] ${
                  overlayMode === mode.id
                    ? 'border-[#22D3EE]/60 bg-[#22D3EE]/10'
                    : 'border-[#1F2937] bg-[#161D27] hover:border-[#334155]'
                }`}
              >
                <div className="text-xs font-medium text-[#E6EDF3]">{mode.title}</div>
                <div className="mt-0.5 text-[11px] text-[#8B949E]">{mode.desc}</div>
              </button>
            ))}
        </div>
      </section>

      {/* Edge Kinds */}
      <section>
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#8B949E]">
          Loại Cạnh Phụ thuộc (Edge Kinds)
        </h3>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {ALL_EDGE_KINDS.map((kind) => {
            const enabled = enabledEdgeKinds.has(kind);
            return (
              <button
                key={kind}
                type="button"
                onClick={() => toggleEdgeKind(kind)}
                aria-pressed={enabled}
                className={`wb-interactive inline-flex min-h-[34px] items-center gap-1.5 rounded-md border px-2.5 font-mono text-[11px] font-medium focus-visible:outline-2 focus-visible:outline-[#22D3EE] ${
                  enabled
                    ? 'border-[#334155] bg-[#161D27] text-[#E6EDF3]'
                    : 'border-[#1F2937] bg-[#0B0F14] text-[#6E7681] opacity-60'
                }`}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: EDGE_KIND_COLORS[kind] }}
                />
                <span>{kind}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Nút mở Tarjan SCC Cycles Panel */}
      <section className="border-t border-[#1F2937] pt-3">
        <button
          type="button"
          onClick={() => {
            setSelectedNodeId(null);
            setCyclesDrawerOpen((prev) => !prev);
          }}
          className={`wb-interactive flex min-h-[42px] w-full items-center justify-between rounded-lg border px-3 py-2 text-xs font-medium focus-visible:outline-2 focus-visible:outline-[#22D3EE] ${
            cycleCount > 0
              ? 'border-[#F43F5E]/40 bg-[#F43F5E]/10 text-[#FDA4AF] hover:bg-[#F43F5E]/20'
              : 'border-[#1F2937] bg-[#161D27] text-[#8B949E] hover:text-[#E6EDF3]'
          }`}
        >
          <span className="inline-flex items-center gap-2">
            <RefreshCw className="h-4 w-4 text-[#F43F5E]" aria-hidden="true" />
            <span>Tarjan SCC Cycles</span>
          </span>
          <span className="rounded bg-[#0B0F14] px-2 py-0.5 font-mono text-[11px] tabular-nums">
            {cycleCount}
          </span>
        </button>
      </section>
    </div>
  );

  return (
    <div className="relative flex h-[calc(100dvh-152px)] min-h-[500px] w-full overflow-hidden bg-[#0B0F14] sm:h-[calc(100dvh-106px)]">
      {mobileControlsOpen ? (
        <div
          className="fixed inset-0 z-30 bg-[#0B0F14]/75 lg:hidden"
          onClick={() => setMobileControlsOpen(false)}
          aria-hidden="true"
        />
      ) : null}

      {/* Một Sidebar responsive duy nhất để tránh trùng DOM ID */}
      <aside
        aria-label="Bộ lọc và điều khiển Graph Explorer"
        className={`${
          mobileControlsOpen
            ? 'fixed inset-y-0 left-0 z-40 flex w-80 max-w-[85vw] shadow-2xl'
            : 'hidden'
        } h-full shrink-0 flex-col overflow-y-auto border-r border-[#1F2937] bg-[#11161D] lg:static lg:z-auto lg:flex lg:w-72 lg:shadow-none`}
      >
        <div className="flex items-center justify-between border-b border-[#1F2937] px-4 py-3 lg:hidden">
          <span className="text-sm font-semibold text-[#E6EDF3]">
            Bộ lọc &amp; Overlay
          </span>
          <button
            type="button"
            onClick={() => setMobileControlsOpen(false)}
            aria-label="Đóng bộ lọc"
            className="inline-flex h-9 w-9 items-center justify-center rounded text-[#8B949E] hover:text-[#E6EDF3]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {controlsContent}
      </aside>

      {/* Vùng Canvas chính */}
      <div className="relative flex-1 overflow-hidden">
        {/* Nút mở bộ lọc trên mobile/tablet */}
        <div className="absolute right-3 top-3 z-20 flex items-center gap-2 lg:hidden">
          <button
            type="button"
            onClick={() => setMobileControlsOpen(true)}
            className="wb-interactive inline-flex min-h-[40px] items-center gap-1.5 rounded-md border border-[#1F2937] bg-[#11161D]/95 px-3 text-xs font-medium text-[#E6EDF3] shadow-lg backdrop-blur-sm"
          >
            <SlidersHorizontal className="h-4 w-4 text-[#22D3EE]" aria-hidden="true" />
            <span>Bộ lọc</span>
          </button>
        </div>

        {!isAbstractionLevel && graphResponse?.truncated ? (
          <div className="absolute left-1/2 top-3 z-20 -translate-x-1/2 rounded-md border border-[#F59E0B]/40 bg-[#161D27]/95 px-3 py-1.5 text-[11px] text-[#FCD34D] shadow-lg backdrop-blur-sm tabular-nums">
            Đang hiển thị {graphResponse.nodes.length}/{graphResponse.totalNodesInRepo} nodes (giới
            hạn render để giữ WebGL mượt).
          </div>
        ) : null}

        {isAbstractionLevel && abstractionResponse && !errorMsg && !loadingGraph ? (
          <div className="pointer-events-none absolute left-1/2 top-3 z-20 hidden max-w-[calc(100%-24px)] -translate-x-1/2 flex-wrap items-center justify-center gap-x-2 gap-y-1 rounded-md border border-[#22D3EE]/35 bg-[#11161D]/90 px-3 py-1.5 font-mono text-[11px] text-[#E6EDF3] shadow-lg backdrop-blur-sm tabular-nums md:flex">
            <span className="whitespace-nowrap text-[#22D3EE]">
              {abstractionResponse.summary.moduleCount} modules
            </span>
            <span className="text-[#6E7681]">·</span>
            <span className="whitespace-nowrap">
              nén {(abstractionResponse.summary.compressionRatio * 100).toFixed(1)}%
            </span>
            <span className="text-[#6E7681]">·</span>
            <span className="whitespace-nowrap">
              Q = {abstractionResponse.summary.modularityQ.toFixed(3)}
            </span>
            <span className="text-[#6E7681]">·</span>
            <span className="whitespace-nowrap">
              {abstractionResponse.summary.layerCount} tầng DAG
            </span>
            {abstractionResponse.summary.layerViolationCount > 0 ? (
              <>
                <span className="text-[#6E7681]">·</span>
                <span className="whitespace-nowrap text-[#F59E0B]">
                  {abstractionResponse.summary.layerViolationCount} vi phạm tầng
                </span>
              </>
            ) : null}
          </div>
        ) : null}

        {loadingGraph ? (
          <div className="flex h-full items-center justify-center gap-2.5 text-sm text-[#8B949E]">
            <Loader2 className="h-5 w-5 animate-spin text-[#22D3EE]" />
            <span>
              {isAbstractionLevel
                ? 'Đang tổng hợp Supergraph kiến trúc & Louvain Modularity...'
                : 'Đang tải cấu trúc đồ thị từ SQLite...'}
            </span>
          </div>
        ) : errorMsg ? (
          <div className="flex h-full items-center justify-center p-6">
            <div className="max-w-md rounded-lg border border-[#F43F5E]/40 bg-[#161D27] p-4 text-xs text-[#FDA4AF]">
              <div className="flex items-center gap-2 font-semibold text-[#F43F5E]">
                <AlertTriangle className="h-4 w-4" />
                <span>Lỗi tải đồ thị</span>
              </div>
              <p className="mt-1.5">{errorMsg}</p>
              {isAbstractionLevel ? (
                <button
                  type="button"
                  onClick={() => handleChangeLevel('file')}
                  className="wb-interactive mt-3 rounded border border-[#1F2937] bg-[#0B0F14] px-3 py-1.5 text-xs font-medium text-[#E6EDF3] hover:border-[#22D3EE]"
                >
                  Quay lại File Graph
                </button>
              ) : null}
            </div>
          </div>
        ) : (
          <SigmaGraphCanvas
            graph={built.graph}
            languageFilter={languageFilter}
            enabledEdgeKinds={enabledEdgeKinds}
            searchQuery={searchQuery}
            selectedNodeId={isAbstractionLevel ? selectedModuleId : selectedNodeId}
            focusNodeId={cameraFocusNodeId}
            focusNodeIds={activeCluster?.nodeIds ?? null}
            highlightedCycleNodeIds={highlightedCycleNodeIds}
            overlayMode={overlayMode}
            onSelectNode={handleSelectNodeFromGraphOrDrawer}
            onClearSelection={() => {
              setSelectedNodeId(null);
              setSelectedModuleId(null);
              setActiveCluster(null);
            }}
            onRecomputeLayout={handleRecomputeLayout}
          />
        )}
      </div>

      {/* Supernode Module Inspector, Node Inspector hoặc Tarjan Cycles Drawer */}
      {isAbstractionLevel && selectedModule ? (
        <ModuleInspectorDrawer
          module={selectedModule}
          allModules={abstractionResponse?.modules ?? []}
          superEdges={abstractionResponse?.edges ?? []}
          onClose={() => setSelectedModuleId(null)}
          onSelectNeighborModule={(modId) => {
            setSelectedModuleId(modId);
            setCameraFocusNodeId(modId);
          }}
          onDrillDownFile={handleDrillDownFileFromModule}
        />
      ) : selectedNodeId ? (
        <NodeInspectorDrawer
          repoId={repoId}
          nodeId={selectedNodeId}
          onClose={() => setSelectedNodeId(null)}
          onSelectNeighbor={handleSelectNodeFromGraphOrDrawer}
          onSimulateImpact={onSimulateImpact}
          onInspectCycle={(sccId) => {
            const matched = cyclesResponse?.clusters.find((c) => c.id === sccId);
            setSelectedNodeId(null);
            setCyclesDrawerOpen(true);
            if (matched) handleSelectCycleCluster(matched);
          }}
        />
      ) : (
        <CyclesDrawer
          open={cyclesDrawerOpen}
          loading={loadingCycles}
          cycles={cyclesResponse}
          activeClusterId={activeCluster?.id ?? null}
          onClose={() => {
            setCyclesDrawerOpen(false);
            setActiveCluster(null);
          }}
          onSelectCluster={handleSelectCycleCluster}
          onSelectNode={handleSelectNodeFromGraphOrDrawer}
        />
      )}
    </div>
  );
}
