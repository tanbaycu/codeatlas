import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Crosshair,
  Loader2,
  Play,
  Search,
  SlidersHorizontal,
  X,
  Zap,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiRequestError, getRepoGraph, simulateImpact } from '../api/client.js';
import { SigmaGraphCanvas } from '../components/SigmaGraphCanvas.js';
import { buildSigmaGraph, recomputeForceLayout } from '../graph/buildSigmaGraph.js';
import {
  ALL_EDGE_KINDS,
  type EdgeKind,
  type GraphViewNode,
  type GraphViewResponse,
  type ImpactDirection,
  type ImpactResponse,
  type ImpactedNode,
} from '../types/codeatlas.js';

interface ImpactSimulatorViewProps {
  repoId: string;
  initialTargetNodeId?: string | null;
}

const DIRECTION_OPTIONS: Array<{
  id: ImpactDirection;
  title: string;
  desc: string;
}> = [
  {
    id: 'upstream',
    title: 'Upstream — Ai bị ảnh hưởng',
    desc: 'Tìm các thành phần gọi/import/kế thừa node này',
  },
  {
    id: 'downstream',
    title: 'Downstream — Phụ thuộc vào ai',
    desc: 'Truy vết các module/symbol mà node này sử dụng',
  },
  {
    id: 'both',
    title: 'Both — Hai chiều',
    desc: 'Hợp vùng ảnh hưởng cả upstream và downstream',
  },
];

function getHopBadgeClass(hop: number): string {
  if (hop === 1) return 'border-[#F43F5E]/40 bg-[#F43F5E]/15 text-[#FDA4AF]';
  if (hop === 2) return 'border-[#F59E0B]/40 bg-[#F59E0B]/15 text-[#FCD34D]';
  return 'border-[#38BDF8]/40 bg-[#38BDF8]/15 text-[#7DD3FC]';
}

export function ImpactSimulatorView({
  repoId,
  initialTargetNodeId,
}: ImpactSimulatorViewProps) {
  const [graphResponse, setGraphResponse] = useState<GraphViewResponse | null>(null);
  const [loadingGraph, setLoadingGraph] = useState(false);

  const [targetNodeId, setTargetNodeId] = useState<string>(initialTargetNodeId ?? '');
  const [nodeFilterQuery, setNodeFilterQuery] = useState('');
  const [direction, setDirection] = useState<ImpactDirection>('upstream');
  const [maxDepth, setMaxDepth] = useState(3);
  const [minWeight, setMinWeight] = useState(0.2);

  const [impactResponse, setImpactResponse] = useState<ImpactResponse | null>(null);
  const [simulating, setSimulating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [expandedHops, setExpandedHops] = useState<Set<number>>(() => new Set([1, 2]));
  const [focusNodeId, setFocusNodeId] = useState<string | null>(
    initialTargetNodeId ?? null,
  );
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false);
  const [layoutVersion, setLayoutVersion] = useState(0);

  const runSimulation = useCallback(
    async (nodeIdToRun: string) => {
      if (!repoId || !nodeIdToRun) return;
      setSimulating(true);
      setErrorMsg(null);
      try {
        const res = await simulateImpact(repoId, {
          targetNodeId: nodeIdToRun,
          direction,
          maxDepth,
          minWeight,
        });
        setImpactResponse(res);
        setFocusNodeId(nodeIdToRun);
        setExpandedHops(new Set([1, 2, 3]));
      } catch (err) {
        if (err instanceof ApiRequestError) {
          setErrorMsg(`[${err.code}] ${err.message}`);
        } else {
          setErrorMsg(err instanceof Error ? err.message : 'Lỗi mô phỏng Impact.');
        }
      } finally {
        setSimulating(false);
      }
    },
    [repoId, direction, maxDepth, minWeight],
  );

  useEffect(() => {
    if (!repoId) return;
    let cancelled = false;
    setLoadingGraph(true);
    setErrorMsg(null);
    if (!initialTargetNodeId) {
      setImpactResponse(null);
      setTargetNodeId('');
      setFocusNodeId(null);
    }

    getRepoGraph(repoId, { level: 'all', limit: 1500 })
      .then((res) => {
        if (cancelled) return;
        setGraphResponse(res);
        if (initialTargetNodeId) {
          setTargetNodeId(initialTargetNodeId);
        } else if (res.nodes.length > 0) {
          const sorted = [...res.nodes].sort(
            (a, b) => (b.metrics?.pageRank ?? 0) - (a.metrics?.pageRank ?? 0),
          );
          if (sorted[0]) setTargetNodeId(sorted[0].id);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setErrorMsg(err instanceof Error ? err.message : 'Không tải được danh sách node.');
      })
      .finally(() => {
        if (!cancelled) setLoadingGraph(false);
      });

    return () => {
      cancelled = true;
    };
  }, [repoId, initialTargetNodeId]);

  useEffect(() => {
    if (initialTargetNodeId) {
      setTargetNodeId(initialTargetNodeId);
      void runSimulation(initialTargetNodeId);
    }
  }, [initialTargetNodeId, runSimulation]);

  const nodesById = useMemo(() => {
    const map = new Map<string, GraphViewNode>();
    for (const node of graphResponse?.nodes ?? []) {
      map.set(node.id, node);
    }
    if (impactResponse?.nodesById) {
      for (const [id, node] of Object.entries(impactResponse.nodesById)) {
        if (!map.has(id)) map.set(id, node);
      }
    }
    return map;
  }, [graphResponse, impactResponse]);

  const filteredCandidateNodes = useMemo(() => {
    const q = nodeFilterQuery.trim().toLowerCase();
    const list = graphResponse?.nodes ?? [];
    if (!q) {
      const head = list.slice(0, 60);
      if (targetNodeId && !head.some((n) => n.id === targetNodeId)) {
        const currentTarget = list.find((n) => n.id === targetNodeId);
        return currentTarget ? [currentTarget, ...head.slice(0, 59)] : head;
      }
      return head;
    }
    return list
      .filter((n) => `${n.name} ${n.qualifiedName} ${n.filePath}`.toLowerCase().includes(q))
      .slice(0, 60);
  }, [graphResponse, nodeFilterQuery, targetNodeId]);

  // Đồng bộ targetNodeId khi bộ lọc tìm kiếm thay đổi khiến node cũ không còn trong danh sách hiển thị
  useEffect(() => {
    if (filteredCandidateNodes.length === 0) return;
    if (!filteredCandidateNodes.some((n) => n.id === targetNodeId)) {
      const first = filteredCandidateNodes[0]!;
      setTargetNodeId(first.id);
      setFocusNodeId(first.id);
    }
  }, [filteredCandidateNodes, targetNodeId]);

  const built = useMemo(() => {
    return buildSigmaGraph({
      nodes: graphResponse?.nodes ?? [],
      edges: graphResponse?.edges ?? [],
      overlayMode: 'impact',
      impactResult: impactResponse?.result ?? null,
      layoutIterations: 90,
    });
  }, [graphResponse, impactResponse, layoutVersion]);

  const groupedByHop = useMemo(() => {
    const groups = new Map<number, ImpactedNode[]>();
    for (const item of impactResponse?.result.impacted ?? []) {
      const list = groups.get(item.depth) ?? [];
      list.push(item);
      groups.set(item.depth, list);
    }
    return Array.from(groups.entries()).sort((a, b) => a[0] - b[0]);
  }, [impactResponse]);

  const maxObservedHop = useMemo(() => {
    let maxHop = 0;
    for (const item of impactResponse?.result.impacted ?? []) {
      if (item.depth > maxHop) maxHop = item.depth;
    }
    return maxHop;
  }, [impactResponse]);

  const enabledEdgeKinds = useMemo(() => new Set<EdgeKind>(ALL_EDGE_KINDS), []);

  const toggleHop = (hop: number) => {
    setExpandedHops((prev) => {
      const next = new Set(prev);
      if (next.has(hop)) next.delete(hop);
      else next.add(hop);
      return next;
    });
  };

  const sidebarContent = (
    <div className="flex h-full flex-col overflow-y-auto p-4 space-y-4">
      <div>
        <h2 className="flex items-center gap-2 text-sm font-semibold text-[#E6EDF3]">
          <Zap className="h-4 w-4 text-[#22D3EE]" aria-hidden="true" />
          <span>Change Impact Simulator</span>
        </h2>
        <p className="mt-0.5 text-xs text-[#8B949E]">
          Mô phỏng bán kính ảnh hưởng theo trọng số cạnh và suy giảm qua từng hop.
        </p>
      </div>

      {/* Bộ chọn Target Node có tìm kiếm */}
      <div className="space-y-2 rounded-lg border border-[#1F2937] bg-[#161D27] p-3">
        <label
          htmlFor="impact-node-search"
          className="block text-[11px] font-semibold uppercase tracking-wider text-[#8B949E]"
        >
          1. Chọn Target Node (file / symbol)
        </label>
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8B949E]"
            aria-hidden="true"
          />
          <input
            id="impact-node-search"
            type="text"
            value={nodeFilterQuery}
            onChange={(e) => setNodeFilterQuery(e.target.value)}
            placeholder="Lọc node theo tên hoặc filePath..."
            className="min-h-[38px] w-full rounded-md border border-[#1F2937] bg-[#0B0F14] py-1.5 pl-8 pr-3 font-mono text-xs text-[#E6EDF3] placeholder:text-[#6E7681] focus-visible:border-[#22D3EE] focus-visible:outline-none"
          />
        </div>

        <label htmlFor="impact-target-select" className="sr-only">
          Danh sách node mục tiêu
        </label>
        <select
          id="impact-target-select"
          value={targetNodeId}
          onChange={(e) => {
            setTargetNodeId(e.target.value);
            setFocusNodeId(e.target.value);
          }}
          className="min-h-[40px] w-full rounded-md border border-[#1F2937] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#E6EDF3] focus-visible:border-[#22D3EE] focus-visible:outline-none"
        >
          {filteredCandidateNodes.length === 0 ? (
            <option value="">Không khớp node nào</option>
          ) : (
            filteredCandidateNodes.map((node) => (
              <option key={node.id} value={node.id}>
                [{node.kind}] {node.qualifiedName || node.name} — {node.filePath}
              </option>
            ))
          )}
        </select>
      </div>

      {/* Direction */}
      <div className="space-y-2 rounded-lg border border-[#1F2937] bg-[#161D27] p-3">
        <span className="block text-[11px] font-semibold uppercase tracking-wider text-[#8B949E]">
          2. Hướng Lan truyền (Direction)
        </span>
        <div className="space-y-1.5">
          {DIRECTION_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setDirection(opt.id)}
              aria-pressed={direction === opt.id}
              className={`wb-interactive w-full rounded-md border px-3 py-2 text-left focus-visible:outline-2 focus-visible:outline-[#22D3EE] ${
                direction === opt.id
                  ? 'border-[#22D3EE]/60 bg-[#22D3EE]/10'
                  : 'border-[#1F2937] bg-[#0B0F14] hover:border-[#334155]'
              }`}
            >
              <div className="text-xs font-medium text-[#E6EDF3]">{opt.title}</div>
              <div className="mt-0.5 text-[11px] text-[#8B949E]">{opt.desc}</div>
            </button>
          ))}
        </div>
      </div>

      {/* Sliders */}
      <div className="space-y-3 rounded-lg border border-[#1F2937] bg-[#161D27] p-3">
        <div>
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="impact-depth-slider" className="font-medium text-[#E6EDF3]">
              Độ sâu tối đa (maxDepth)
            </label>
            <span className="rounded bg-[#0B0F14] px-2 py-0.5 font-mono text-xs text-[#22D3EE] tabular-nums">
              {maxDepth} hops
            </span>
          </div>
          <input
            id="impact-depth-slider"
            type="range"
            min={1}
            max={6}
            step={1}
            value={maxDepth}
            onChange={(e) => setMaxDepth(Number(e.target.value))}
            className="mt-2 w-full accent-[#22D3EE]"
          />
        </div>

        <div>
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="impact-weight-slider" className="font-medium text-[#E6EDF3]">
              Ngưỡng trọng số (minWeight)
            </label>
            <span className="rounded bg-[#0B0F14] px-2 py-0.5 font-mono text-xs text-[#F59E0B] tabular-nums">
              {minWeight.toFixed(2)}
            </span>
          </div>
          <input
            id="impact-weight-slider"
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={minWeight}
            onChange={(e) => setMinWeight(Number(e.target.value))}
            className="mt-2 w-full accent-[#F59E0B]"
          />
        </div>

        <button
          type="button"
          disabled={!targetNodeId || simulating}
          onClick={() => void runSimulation(targetNodeId)}
          className="wb-interactive inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-md bg-[#22D3EE] px-4 text-xs font-semibold text-[#0B0F14] hover:bg-[#67E8F9] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#22D3EE] disabled:opacity-60 sm:text-sm"
        >
          {simulating ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Đang tính toán lan truyền...</span>
            </>
          ) : (
            <>
              <Play className="h-4 w-4" aria-hidden="true" />
              <span>Chạy Mô phỏng Tác động</span>
            </>
          )}
        </button>
      </div>

      {errorMsg ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-md border border-[#F43F5E]/40 bg-[#F43F5E]/10 p-3 text-xs text-[#FDA4AF]"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#F43F5E]" />
          <span>{errorMsg}</span>
        </div>
      ) : null}

      {/* Kết quả KPI & Danh sách theo Hop */}
      {impactResponse ? (
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-md border border-[#1F2937] bg-[#161D27] p-2.5">
              <div className="text-[10px] uppercase text-[#8B949E]">Node ảnh hưởng</div>
              <div className="mt-1 font-mono text-base font-semibold text-[#F43F5E] tabular-nums">
                {impactResponse.result.totalAffected}
              </div>
            </div>
            <div className="rounded-md border border-[#1F2937] bg-[#161D27] p-2.5">
              <div className="text-[10px] uppercase text-[#8B949E]">File tác động</div>
              <div className="mt-1 font-mono text-base font-semibold text-[#F59E0B] tabular-nums">
                {impactResponse.result.affectedFiles.length}
              </div>
            </div>
            <div className="rounded-md border border-[#1F2937] bg-[#161D27] p-2.5">
              <div className="text-[10px] uppercase text-[#8B949E]">Độ sâu tối đa</div>
              <div className="mt-1 font-mono text-base font-semibold text-[#38BDF8] tabular-nums">
                {maxObservedHop}/{impactResponse.result.maxDepth}
              </div>
            </div>
          </div>

          {groupedByHop.length === 0 ? (
            <div className="rounded-lg border border-[#10B981]/30 bg-[#10B981]/10 p-3 text-xs text-[#6EE7B7]">
              Không có node nào chịu ảnh hưởng trực tiếp hoặc gián tiếp dưới ngưỡng hiện tại.
            </div>
          ) : (
            <div className="space-y-2">
              {groupedByHop.map(([hop, items]) => {
                const expanded = expandedHops.has(hop);
                return (
                  <div
                    key={hop}
                    className="rounded-lg border border-[#1F2937] bg-[#161D27] overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => toggleHop(hop)}
                      aria-expanded={expanded}
                      className="flex min-h-[40px] w-full items-center justify-between px-3 py-2 text-left hover:bg-[#1C2533]"
                    >
                      <span className="flex items-center gap-2">
                        {expanded ? (
                          <ChevronDown className="h-4 w-4 text-[#8B949E]" />
                        ) : (
                          <ChevronRight className="h-4 w-4 text-[#8B949E]" />
                        )}
                        <span
                          className={`rounded border px-2 py-0.5 font-mono text-[11px] font-semibold ${getHopBadgeClass(hop)}`}
                        >
                          Hop {hop}
                        </span>
                      </span>
                      <span className="font-mono text-xs text-[#8B949E] tabular-nums">
                        {items.length} nodes
                      </span>
                    </button>

                    {expanded ? (
                      <div className="divide-y divide-[#1F2937] border-t border-[#1F2937]">
                        {items.map((item) => {
                          const node = nodesById.get(item.nodeId);
                          return (
                            <div key={item.nodeId} className="space-y-1.5 px-3 py-2.5">
                              <div className="flex items-center justify-between gap-2">
                                <button
                                  type="button"
                                  onClick={() => setFocusNodeId(item.nodeId)}
                                  className="inline-flex min-w-0 items-center gap-1.5 text-left font-mono text-xs font-medium text-[#E6EDF3] hover:text-[#22D3EE]"
                                >
                                  <Crosshair className="h-3.5 w-3.5 shrink-0 text-[#22D3EE]" />
                                  <span className="truncate">
                                    {node?.name ?? item.nodeId}
                                  </span>
                                </button>
                                <div className="flex shrink-0 items-center gap-1.5">
                                  <span className="rounded border border-[#1F2937] bg-[#0B0F14] px-1.5 py-0.5 font-mono text-[10px] text-[#8B949E]">
                                    {item.viaEdgeKind}
                                  </span>
                                  <span className="font-mono text-[11px] font-semibold text-[#F59E0B] tabular-nums">
                                    {item.score.toFixed(3)}
                                  </span>
                                </div>
                              </div>

                              {node?.filePath ? (
                                <div className="truncate font-mono text-[10px] text-[#8B949E]">
                                  {node.filePath}
                                </div>
                              ) : null}

                              {/* Chuỗi lan truyền A -> B -> C có thể click */}
                              <div className="flex flex-wrap items-center gap-1 font-mono text-[10px] text-[#8B949E]">
                                {item.path.map((stepId, idx) => {
                                  const stepNode = nodesById.get(stepId);
                                  return (
                                    <span key={`${stepId}-${idx}`} className="inline-flex items-center gap-1">
                                      <button
                                        type="button"
                                        onClick={() => setFocusNodeId(stepId)}
                                        className="rounded bg-[#0B0F14] px-1.5 py-0.5 text-[#E6EDF3] hover:text-[#22D3EE]"
                                      >
                                        {stepNode?.name ?? stepId}
                                      </button>
                                      {idx < item.path.length - 1 ? (
                                        <span aria-hidden="true">→</span>
                                      ) : null}
                                    </span>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );

  return (
    <div className="relative flex h-[calc(100dvh-152px)] min-h-[500px] w-full overflow-hidden bg-[#0B0F14] sm:h-[calc(100dvh-106px)]">
      {/* Backdrop cho Drawer trên Mobile / Tablet */}
      {mobilePanelOpen ? (
        <div
          className="fixed inset-0 z-30 bg-[#0B0F14]/75 lg:hidden"
          onClick={() => setMobilePanelOpen(false)}
          aria-hidden="true"
        />
      ) : null}

      {/* Một Sidebar responsive duy nhất để không trùng DOM ID giữa mobile và desktop */}
      <aside
        aria-label="Điều khiển và kết quả Impact Simulator"
        className={`${
          mobilePanelOpen
            ? 'fixed inset-y-0 left-0 z-40 flex w-[90vw] max-w-[400px] shadow-2xl'
            : 'hidden'
        } h-full shrink-0 flex-col border-r border-[#1F2937] bg-[#11161D] lg:static lg:z-auto lg:flex lg:w-[400px] lg:shadow-none`}
      >
        <div className="flex items-center justify-between border-b border-[#1F2937] px-4 py-2.5 lg:hidden">
          <span className="text-xs font-semibold text-[#E6EDF3]">
            Tham số &amp; Kết quả Impact
          </span>
          <button
            type="button"
            onClick={() => setMobilePanelOpen(false)}
            aria-label="Đóng bảng Impact"
            className="inline-flex h-9 w-9 items-center justify-center rounded text-[#8B949E] hover:text-[#E6EDF3]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1">{sidebarContent}</div>
      </aside>

      {/* WebGL Canvas */}
      <div className="relative flex-1 overflow-hidden">
        <div className="absolute right-3 top-3 z-20 lg:hidden">
          <button
            type="button"
            onClick={() => setMobilePanelOpen(true)}
            className="wb-interactive inline-flex min-h-[40px] items-center gap-1.5 rounded-md border border-[#1F2937] bg-[#11161D]/95 px-3 text-xs font-medium text-[#E6EDF3] shadow-lg"
          >
            <SlidersHorizontal className="h-4 w-4 text-[#22D3EE]" aria-hidden="true" />
            <span>Cấu hình Impact</span>
          </button>
        </div>

        {loadingGraph ? (
          <div className="flex h-full items-center justify-center gap-2 text-sm text-[#8B949E]">
            <Loader2 className="h-5 w-5 animate-spin text-[#22D3EE]" />
            <span>Đang chuẩn bị đồ thị mô phỏng...</span>
          </div>
        ) : (
          <SigmaGraphCanvas
            graph={built.graph}
            languageFilter="all"
            enabledEdgeKinds={enabledEdgeKinds}
            searchQuery=""
            selectedNodeId={focusNodeId}
            focusNodeId={focusNodeId}
            overlayMode="impact"
            onSelectNode={(nodeId) => {
              setTargetNodeId(nodeId);
              setFocusNodeId(nodeId);
            }}
            onRecomputeLayout={() => {
              recomputeForceLayout(built.graph, 100);
              setLayoutVersion((v) => v + 1);
            }}
          />
        )}
      </div>
    </div>
  );
}
