import { Eye, EyeOff, Layers, Loader2, Network, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { getRepoGraph } from '../../api/client.js';
import { buildSigmaGraph, recomputeForceLayout } from '../../graph/buildSigmaGraph.js';
import type {
  AblationOverlapSummary,
  EdgeKind,
  GraphViewResponse,
  RetrievalGraphOverlay,
  RetrievalHighlightState,
} from '../../types/codeatlas.js';
import { ALL_EDGE_KINDS } from '../../types/codeatlas.js';
import { SigmaGraphCanvas } from '../SigmaGraphCanvas.js';

interface OverlapAndGraphPanelProps {
  repoId: string;
  overlap: AblationOverlapSummary;
  graphOverlay: RetrievalGraphOverlay;
  selectedHitNodeId: string | null;
  onSelectHitNode: (nodeId: string) => void;
}

export function OverlapAndGraphPanel({
  repoId,
  overlap,
  graphOverlay,
  selectedHitNodeId,
  onSelectHitNode,
}: OverlapAndGraphPanelProps) {
  const [canvasVisible, setCanvasVisible] = useState(true);
  const [graphResponse, setGraphResponse] = useState<GraphViewResponse | null>(null);
  const [loadingGraph, setLoadingGraph] = useState(false);
  const [layoutVersion, setLayoutVersion] = useState(0);

  useEffect(() => {
    if (!repoId || !canvasVisible) return;
    let cancelled = false;
    setLoadingGraph(true);

    getRepoGraph(repoId, { level: 'all', limit: 1500 })
      .then((res) => {
        if (!cancelled) setGraphResponse(res);
      })
      .catch(() => {
        if (!cancelled) setGraphResponse(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingGraph(false);
      });

    return () => {
      cancelled = true;
    };
  }, [repoId, canvasVisible]);

  const baseRetrievalHighlight: RetrievalHighlightState = useMemo(
    () => ({
      seedNodeIds: new Set(graphOverlay.seedNodeIds),
      expandedNodeIds: new Set(graphOverlay.expandedNodeIds),
      connectingEdgeIds: new Set(graphOverlay.connectingEdgeIds),
    }),
    [graphOverlay],
  );

  const retrievalHighlight: RetrievalHighlightState = useMemo(
    () => ({
      ...baseRetrievalHighlight,
      selectedNodeId: selectedHitNodeId,
    }),
    [baseRetrievalHighlight, selectedHitNodeId],
  );

  const built = useMemo(() => {
    return buildSigmaGraph({
      nodes: graphResponse?.nodes ?? [],
      edges: graphResponse?.edges ?? [],
      overlayMode: 'retrieval',
      retrievalHighlight: baseRetrievalHighlight,
      layoutIterations: 85,
    });
  }, [graphResponse, baseRetrievalHighlight, layoutVersion]);

  const enabledEdgeKinds = useMemo(() => new Set<EdgeKind>(ALL_EDGE_KINDS), []);

  const focusNodeIds = useMemo(() => {
    if (selectedHitNodeId) return null;
    const combined = [
      ...graphOverlay.seedNodeIds,
      ...graphOverlay.expandedNodeIds,
    ];
    return combined.length > 0 ? combined : null;
  }, [graphOverlay, selectedHitNodeId]);

  const overlapEntries = Object.entries(overlap.pairwiseOverlap);

  return (
    <section
      aria-label="Tổng hợp giao thoa và đồ thị Subgraph Retrieval"
      className="space-y-3 rounded-xl border border-[#1F2937] bg-[#11161D] p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-[#22D3EE]" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-[#E6EDF3]">
            Cross-Mode Overlap &amp; Graph-Only Discoveries
          </h2>
          <span className="rounded border border-[#1F2937] bg-[#161D27] px-2 py-0.5 font-mono text-[11px] text-[#8B949E] tabular-nums">
            Avg latency: {overlap.avgLatencyMs.toFixed(2)} ms
          </span>
        </div>

        <button
          type="button"
          onClick={() => setCanvasVisible((prev) => !prev)}
          aria-expanded={canvasVisible}
          className="wb-interactive inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-[#1F2937] bg-[#161D27] px-3 text-xs font-medium text-[#E6EDF3] hover:border-[#22D3EE]/50 focus-visible:outline-2 focus-visible:outline-[#22D3EE]"
        >
          {canvasVisible ? (
            <>
              <EyeOff className="h-3.5 w-3.5 text-[#8B949E]" aria-hidden="true" />
              <span>Ẩn WebGL Subgraph Canvas</span>
            </>
          ) : (
            <>
              <Eye className="h-3.5 w-3.5 text-[#22D3EE]" aria-hidden="true" />
              <span>Hiện WebGL Subgraph Canvas</span>
            </>
          )}
        </button>
      </div>

      {/* Pairwise Overlap & Graph-only Discoveries */}
      <div className="grid gap-3 lg:grid-cols-12">
        <div className="rounded-lg border border-[#1F2937] bg-[#161D27] p-3 lg:col-span-5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#8B949E]">
            Pairwise Mode Overlap (Jaccard / Shared Ratio)
          </div>
          {overlapEntries.length === 0 ? (
            <p className="mt-2 text-xs text-[#8B949E]">Chưa có dữ liệu giao thoa.</p>
          ) : (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {overlapEntries.map(([pair, value]) => (
                <span
                  key={pair}
                  className="inline-flex items-center gap-1.5 rounded border border-[#1F2937] bg-[#0B0F14] px-2.5 py-1 font-mono text-[11px] text-[#E6EDF3] tabular-nums"
                >
                  <span className="text-[#8B949E]">{pair}:</span>
                  <span className="font-semibold text-[#22D3EE]">
                    {(value <= 1 ? value * 100 : value).toFixed(1)}
                    {value <= 1 ? '%' : ''}
                  </span>
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-lg border border-[#10B981]/30 bg-[#10B981]/5 p-3 lg:col-span-7">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#6EE7B7]">
              <Sparkles className="h-3.5 w-3.5 text-[#10B981]" aria-hidden="true" />
              <span>
                Graph-Only Discoveries ({overlap.graphOnlyDiscoveries.length}) — Bỏ sót ở cả
                BM25 &amp; Vector
              </span>
            </span>
          </div>
          {overlap.graphOnlyDiscoveries.length === 0 ? (
            <p className="mt-2 text-xs text-[#8B949E]">
              Truy vấn này chưa phát hiện thêm node mới ngoài kết quả BM25/Vector. Hãy thử tăng
              maxHops hoặc graphAlpha.
            </p>
          ) : (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {overlap.graphOnlyDiscoveries.map((hit) => (
                <button
                  key={hit.nodeId}
                  type="button"
                  onClick={() => onSelectHitNode(hit.nodeId)}
                  className={`wb-interactive inline-flex items-center gap-1.5 rounded border px-2.5 py-1 font-mono text-[11px] focus-visible:outline-2 focus-visible:outline-[#22D3EE] ${
                    selectedHitNodeId === hit.nodeId
                      ? 'border-[#22D3EE] bg-[#22D3EE]/15 text-[#22D3EE]'
                      : 'border-[#10B981]/40 bg-[#0B0F14] text-[#E6EDF3] hover:border-[#22D3EE]'
                  }`}
                >
                  <span>{hit.name}</span>
                  {hit.expansion ? (
                    <span className="text-[10px] text-[#10B981] tabular-nums">
                      +{hit.expansion.hop}h
                    </span>
                  ) : null}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Live WebGL Subgraph Canvas */}
      {canvasVisible ? (
        <div className="overflow-hidden rounded-lg border border-[#1F2937] bg-[#0B0F14]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1F2937] bg-[#161D27] px-3 py-2 text-xs">
            <div className="flex items-center gap-2 font-medium text-[#E6EDF3]">
              <Network className="h-3.5 w-3.5 text-[#22D3EE]" aria-hidden="true" />
              <span>WebGL Retrieval Subgraph Overlay</span>
            </div>
            <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-[#8B949E] tabular-nums">
              <span className="text-[#F59E0B]">
                Seeds: {graphOverlay.seedNodeIds.length}
              </span>
              <span className="text-[#10B981]">
                Expanded: {graphOverlay.expandedNodeIds.length}
              </span>
              <span className="text-[#22D3EE]">
                Connecting edges: {graphOverlay.connectingEdgeIds.length}
              </span>
            </div>
          </div>

          <div className="h-[360px] w-full sm:h-[420px]">
            {loadingGraph ? (
              <div className="flex h-full items-center justify-center gap-2 text-xs text-[#8B949E]">
                <Loader2 className="h-4 w-4 animate-spin text-[#22D3EE]" />
                <span>Đang dựng WebGL Subgraph...</span>
              </div>
            ) : (
              <SigmaGraphCanvas
                graph={built.graph}
                languageFilter="all"
                enabledEdgeKinds={enabledEdgeKinds}
                searchQuery=""
                selectedNodeId={selectedHitNodeId}
                focusNodeId={selectedHitNodeId}
                focusNodeIds={focusNodeIds}
                retrievalHighlight={retrievalHighlight}
                overlayMode="retrieval"
                onSelectNode={onSelectHitNode}
                onRecomputeLayout={() => {
                  recomputeForceLayout(built.graph, 95);
                  setLayoutVersion((v) => v + 1);
                }}
              />
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}
