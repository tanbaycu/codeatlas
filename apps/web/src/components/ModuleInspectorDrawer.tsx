import {
  ArrowDownLeft,
  ArrowUpRight,
  Boxes,
  FileCode2,
  GitBranch,
  Layers,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  LANGUAGE_LABELS,
  type AbstractionModuleNode,
  type AbstractionSuperEdge,
} from '../types/codeatlas.js';
import { getMartinZoneMeta } from './charts/chartMath.js';

interface ModuleInspectorDrawerProps {
  module: AbstractionModuleNode | null;
  allModules: AbstractionModuleNode[];
  superEdges: AbstractionSuperEdge[];
  onClose: () => void;
  onSelectNeighborModule: (moduleId: string) => void;
  onDrillDownFile: (filePath: string) => void;
}

/**
 * Ngăn kéo bên phải hiển thị chi tiết Supernode (Directory Module / Louvain Community)
 * gồm chỉ số Robert C. Martin (Ca, Ce, I, A, D), phân tầng DAG và danh sách tệp thành viên để drill-down.
 */
export function ModuleInspectorDrawer({
  module,
  allModules,
  superEdges,
  onClose,
  onSelectNeighborModule,
  onDrillDownFile,
}: ModuleInspectorDrawerProps) {
  const [fileFilter, setFileFilter] = useState('');

  const moduleLookup = useMemo(() => {
    const map = new Map<string, AbstractionModuleNode>();
    for (const item of allModules) {
      map.set(item.id, item);
    }
    return map;
  }, [allModules]);

  const { incomingEdges, outgoingEdges } = useMemo(() => {
    if (!module) return { incomingEdges: [], outgoingEdges: [] };
    return {
      incomingEdges: superEdges.filter((e) => e.target === module.id),
      outgoingEdges: superEdges.filter((e) => e.source === module.id),
    };
  }, [module, superEdges]);

  const filteredFiles = useMemo(() => {
    if (!module) return [];
    const q = fileFilter.trim().toLowerCase();
    if (!q) return module.filePaths;
    return module.filePaths.filter((fp) => fp.toLowerCase().includes(q));
  }, [module, fileFilter]);

  if (!module) return null;

  const zoneMeta = getMartinZoneMeta(module.zone);

  return (
    <aside
      aria-label="Chi tiết Module Kiến trúc (Supernode Inspector)"
      className="fixed inset-y-0 right-0 z-40 flex w-full flex-col border-l border-[#1F2937] bg-[#11161D] shadow-2xl sm:w-[410px] lg:static lg:z-10 lg:h-full lg:w-[380px] lg:shrink-0 lg:shadow-none"
    >
      <div className="flex items-center justify-between border-b border-[#1F2937] px-4 py-3">
        <div className="flex items-center gap-2">
          <Boxes className="h-4 w-4 text-[#22D3EE]" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-[#E6EDF3]">Module Inspector</h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Đóng Module Inspector"
          className="wb-interactive inline-flex h-9 w-9 items-center justify-center rounded-md text-[#8B949E] hover:bg-[#161D27] hover:text-[#E6EDF3] focus-visible:outline-2 focus-visible:outline-[#22D3EE]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {/* Thông tin tổng quan Supernode */}
        <div className="rounded-lg border border-[#1F2937] bg-[#161D27] p-3.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded border border-[#22D3EE]/35 bg-[#22D3EE]/10 px-2 py-0.5 font-mono text-[11px] font-medium text-[#22D3EE]">
              {module.mode === 'community' ? 'Louvain Community' : 'Directory Module'}
            </span>
            <span className="inline-flex items-center gap-1 rounded border border-[#1F2937] bg-[#0B0F14] px-2 py-0.5 font-mono text-[11px] text-[#E6EDF3] tabular-nums">
              <Layers className="h-3 w-3 text-[#22D3EE]" aria-hidden="true" />
              L{module.layer}
            </span>
            <span
              className={`rounded border px-2 py-0.5 font-mono text-[11px] font-medium ${zoneMeta.badgeBorderClass} ${zoneMeta.badgeBgClass} ${zoneMeta.badgeTextClass}`}
            >
              {zoneMeta.shortLabel}
            </span>
            {module.inCycle ? (
              <span className="inline-flex items-center gap-1 rounded border border-[#F43F5E]/40 bg-[#F43F5E]/15 px-2 py-0.5 font-mono text-[11px] text-[#FDA4AF]">
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                SCC Cycle
              </span>
            ) : null}
          </div>

          <h3 className="mt-2.5 break-words font-mono text-sm font-semibold text-[#E6EDF3]">
            {module.label}
          </h3>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[#8B949E] tabular-nums">
            <span>{LANGUAGE_LABELS[module.dominantLanguage]}</span>
            <span>·</span>
            <span>{module.fileCount} tệp</span>
            <span>·</span>
            <span>{module.symbolCount} symbols</span>
            <span>·</span>
            <span>{module.locTotal.toLocaleString('en-US')} LOC</span>
          </div>
        </div>

        {/* Robert C. Martin Metrics Grid */}
        <section className="rounded-lg border border-[#1F2937] bg-[#161D27] p-3">
          <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[#8B949E]">
            Chỉ số Robert C. Martin &amp; Gắn kết
          </h4>
          <div className="mt-2.5 grid grid-cols-3 gap-2 font-mono tabular-nums">
            <div className="rounded border border-[#1F2937] bg-[#0B0F14] p-2">
              <div className="text-[10px] text-[#8B949E]">Afferent (Ca)</div>
              <div className="mt-0.5 text-sm font-semibold text-[#E6EDF3]">
                {module.afferentCoupling}
              </div>
            </div>
            <div className="rounded border border-[#1F2937] bg-[#0B0F14] p-2">
              <div className="text-[10px] text-[#8B949E]">Efferent (Ce)</div>
              <div className="mt-0.5 text-sm font-semibold text-[#E6EDF3]">
                {module.efferentCoupling}
              </div>
            </div>
            <div className="rounded border border-[#1F2937] bg-[#0B0F14] p-2">
              <div className="text-[10px] text-[#8B949E]">Instability I</div>
              <div className="mt-0.5 text-sm font-semibold text-[#22D3EE]">
                {module.instability.toFixed(2)}
              </div>
            </div>
            <div className="rounded border border-[#1F2937] bg-[#0B0F14] p-2">
              <div className="text-[10px] text-[#8B949E]">Abstractness A</div>
              <div className="mt-0.5 text-sm font-semibold text-[#38BDF8]">
                {module.abstractness.toFixed(2)}
              </div>
            </div>
            <div className="rounded border border-[#1F2937] bg-[#0B0F14] p-2">
              <div className="text-[10px] text-[#8B949E]">Distance D</div>
              <div
                className={`mt-0.5 text-sm font-semibold ${
                  module.distanceFromMainSequence > 0.45
                    ? 'text-[#F59E0B]'
                    : 'text-[#10B981]'
                }`}
              >
                {module.distanceFromMainSequence.toFixed(2)}
              </div>
            </div>
            <div className="rounded border border-[#1F2937] bg-[#0B0F14] p-2">
              <div className="text-[10px] text-[#8B949E]">Cohesion</div>
              <div className="mt-0.5 text-sm font-semibold text-[#E6EDF3]">
                {(module.cohesion * 100).toFixed(0)}%
              </div>
            </div>
          </div>
        </section>

        {/* Super-Edges Incoming & Outgoing */}
        <section className="space-y-2.5">
          <div>
            <h4 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#8B949E]">
              <ArrowDownLeft className="h-3.5 w-3.5 text-[#10B981]" aria-hidden="true" />
              <span>Module phụ thuộc vào đây ({incomingEdges.length})</span>
            </h4>
            {incomingEdges.length === 0 ? (
              <p className="mt-1 text-xs text-[#6E7681]">Không có module nào gọi vào.</p>
            ) : (
              <div className="mt-1.5 space-y-1">
                {incomingEdges.map((edge) => {
                  const sourceMod = moduleLookup.get(edge.source);
                  return (
                    <button
                      key={edge.id}
                      type="button"
                      onClick={() => onSelectNeighborModule(edge.source)}
                      className="wb-interactive flex w-full items-center justify-between gap-2 rounded-md border border-[#1F2937] bg-[#161D27] px-2.5 py-2 text-left text-xs hover:border-[#22D3EE]/50 focus-visible:outline-2 focus-visible:outline-[#22D3EE]"
                    >
                      <span className="truncate font-mono text-[#E6EDF3]">
                        {sourceMod?.label ?? edge.source}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-[#8B949E] tabular-nums">
                        {edge.edgeCount} · {edge.dominantKind}
                        {edge.isCyclic ? ' · SCC' : edge.isLayerViolation ? ' · Violation' : ''}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div>
            <h4 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#8B949E]">
              <ArrowUpRight className="h-3.5 w-3.5 text-[#22D3EE]" aria-hidden="true" />
              <span>Đang phụ thuộc ra ngoài ({outgoingEdges.length})</span>
            </h4>
            {outgoingEdges.length === 0 ? (
              <p className="mt-1 text-xs text-[#6E7681]">Đây là tầng nền (sink layer).</p>
            ) : (
              <div className="mt-1.5 space-y-1">
                {outgoingEdges.map((edge) => {
                  const targetMod = moduleLookup.get(edge.target);
                  return (
                    <button
                      key={edge.id}
                      type="button"
                      onClick={() => onSelectNeighborModule(edge.target)}
                      className="wb-interactive flex w-full items-center justify-between gap-2 rounded-md border border-[#1F2937] bg-[#161D27] px-2.5 py-2 text-left text-xs hover:border-[#22D3EE]/50 focus-visible:outline-2 focus-visible:outline-[#22D3EE]"
                    >
                      <span className="truncate font-mono text-[#E6EDF3]">
                        {targetMod?.label ?? edge.target}
                      </span>
                      <span
                        className={`shrink-0 font-mono text-[10px] tabular-nums ${
                          edge.isCyclic
                            ? 'text-[#F43F5E]'
                            : edge.isLayerViolation
                              ? 'text-[#F59E0B]'
                              : 'text-[#8B949E]'
                        }`}
                      >
                        {edge.edgeCount} · {edge.dominantKind}
                        {edge.isCyclic ? ' · SCC' : edge.isLayerViolation ? ' · Violation' : ''}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Drill-down vào tệp thành viên */}
        <section className="border-t border-[#1F2937] pt-3">
          <div className="flex items-center justify-between">
            <h4 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#8B949E]">
              <GitBranch className="h-3.5 w-3.5 text-[#22D3EE]" aria-hidden="true" />
              <span>Tệp thành viên ({module.filePaths.length})</span>
            </h4>
            <span className="text-[10px] text-[#6E7681]">Nhấn để mở File Graph</span>
          </div>

          {module.filePaths.length > 6 ? (
            <div className="relative mt-2">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6E7681]"
                aria-hidden="true"
              />
              <input
                type="text"
                value={fileFilter}
                onChange={(e) => setFileFilter(e.target.value)}
                placeholder="Lọc đường dẫn tệp..."
                className="min-h-[34px] w-full rounded border border-[#1F2937] bg-[#0B0F14] py-1 pl-8 pr-3 font-mono text-[11px] text-[#E6EDF3] placeholder:text-[#6E7681] focus-visible:border-[#22D3EE] focus-visible:outline-none"
              />
            </div>
          ) : null}

          <div className="mt-2 max-h-60 space-y-1 overflow-y-auto pr-0.5">
            {filteredFiles.map((filePath) => (
              <button
                key={filePath}
                type="button"
                onClick={() => onDrillDownFile(filePath)}
                className="wb-interactive flex w-full items-center gap-2 rounded-md border border-[#1F2937] bg-[#0B0F14] px-2.5 py-2 text-left font-mono text-[11px] text-[#E6EDF3] hover:border-[#22D3EE]/60 hover:text-[#22D3EE] focus-visible:outline-2 focus-visible:outline-[#22D3EE]"
              >
                <FileCode2 className="h-3.5 w-3.5 shrink-0 text-[#8B949E]" aria-hidden="true" />
                <span className="truncate">{filePath}</span>
              </button>
            ))}
            {filteredFiles.length === 0 ? (
              <p className="py-2 text-center text-xs text-[#6E7681]">
                Không tìm thấy tệp khớp bộ lọc.
              </p>
            ) : null}
          </div>
        </section>
      </div>
    </aside>
  );
}
