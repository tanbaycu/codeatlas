import { AlertCircle, Crosshair, Loader2, RefreshCw, X } from 'lucide-react';
import type { CyclesResponse, SccCluster } from '../types/codeatlas.js';

interface CyclesDrawerProps {
  open: boolean;
  loading: boolean;
  cycles: CyclesResponse | null;
  activeClusterId: string | null;
  onClose: () => void;
  onSelectCluster: (cluster: SccCluster) => void;
  onSelectNode: (nodeId: string) => void;
}

export function CyclesDrawer({
  open,
  loading,
  cycles,
  activeClusterId,
  onClose,
  onSelectCluster,
  onSelectNode,
}: CyclesDrawerProps) {
  if (!open) return null;

  const cycleClusters = cycles?.clusters.filter((cluster) => cluster.isCycle) ?? [];

  return (
    <aside
      aria-label="Phụ thuộc vòng Tarjan SCC"
      className="fixed inset-y-0 right-0 z-40 flex w-full flex-col border-l border-[#1F2937] bg-[#11161D] shadow-2xl sm:w-[390px] lg:static lg:z-10 lg:h-full lg:w-[360px] lg:shrink-0 lg:shadow-none"
    >
      <div className="flex items-center justify-between border-b border-[#1F2937] px-4 py-3">
        <div className="flex items-center gap-2">
          <RefreshCw className="h-4 w-4 text-[#F43F5E]" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-[#E6EDF3]">
            Tarjan SCC Cycles ({cycleClusters.length})
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Đóng danh sách phụ thuộc vòng"
          className="wb-interactive inline-flex h-9 w-9 items-center justify-center rounded-md text-[#8B949E] hover:bg-[#161D27] hover:text-[#E6EDF3] focus-visible:outline-2 focus-visible:outline-[#22D3EE]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-[#8B949E]">
            <Loader2 className="h-4 w-4 animate-spin text-[#F43F5E]" />
            <span>Đang tải cụm Tarjan SCC...</span>
          </div>
        ) : cycleClusters.length === 0 ? (
          <div className="rounded-lg border border-[#10B981]/30 bg-[#10B981]/10 p-4 text-xs text-[#6EE7B7]">
            Không phát hiện phụ thuộc vòng (Circular Dependency) nào trong repository này.
          </div>
        ) : (
          cycleClusters.map((cluster) => {
            const selected = activeClusterId === cluster.id;
            return (
              <div
                key={cluster.id}
                className={`rounded-lg border p-3 transition-colors ${
                  selected
                    ? 'border-[#F43F5E] bg-[#F43F5E]/10'
                    : 'border-[#1F2937] bg-[#161D27] hover:border-[#334155]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <AlertCircle className="h-4 w-4 text-[#F43F5E]" aria-hidden="true" />
                    <span className="font-mono text-xs font-semibold text-[#E6EDF3]">
                      {cluster.id}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onSelectCluster(cluster)}
                    className="wb-interactive inline-flex min-h-[32px] items-center gap-1 rounded border border-[#F43F5E]/40 bg-[#F43F5E]/15 px-2.5 text-[11px] font-medium text-[#FDA4AF] hover:bg-[#F43F5E]/25"
                  >
                    <Crosshair className="h-3 w-3" aria-hidden="true" />
                    <span>Zoom vòng</span>
                  </button>
                </div>

                <div className="mt-2 flex flex-wrap gap-2 font-mono text-[11px] text-[#8B949E] tabular-nums">
                  <span>{cluster.size} nodes</span>
                  <span>·</span>
                  <span>{cluster.internalEdgeCount} internal edges</span>
                  <span>·</span>
                  <span>{cluster.filePaths.length} files</span>
                </div>

                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {cluster.nodeIds.map((id) => {
                    const node = cycles?.nodesById[id];
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => onSelectNode(id)}
                        className="wb-interactive rounded border border-[#1F2937] bg-[#0B0F14] px-2 py-1 font-mono text-[11px] text-[#E6EDF3] hover:border-[#22D3EE]"
                      >
                        {node ? node.name : id}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
