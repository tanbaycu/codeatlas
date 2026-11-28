import {
  AlertTriangle,
  ArrowUpDown,
  Boxes,
  ExternalLink,
  Layers,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { ApiRequestError, getRepoAbstraction } from '../../api/client.js';
import type {
  AbstractionGraphResponse,
  AbstractionMode,
} from '../../types/codeatlas.js';
import {
  DependencyMatrixChart,
  DistributionHistogramChart,
  getMartinZoneMeta,
  MainSequenceScatterChart,
} from '../charts/index.js';

interface AbstractionTelemetrySectionProps {
  repoId: string;
  onInspectNode: (nodeId: string) => void;
}

type SortKey =
  | 'layer'
  | 'fileCount'
  | 'afferentCoupling'
  | 'efferentCoupling'
  | 'instability'
  | 'abstractness'
  | 'distanceFromMainSequence'
  | 'cohesion';

/**
 * Khu vực phân tích Trừu tượng hóa Kiến trúc trực tiếp trong tab Architecture Telemetry:
 * Main Sequence Scatter (I vs A), Dependency Structure Matrix (DSM), Histograms và Bảng Module Metrics.
 */
export function AbstractionTelemetrySection({
  repoId,
  onInspectNode,
}: AbstractionTelemetrySectionProps) {
  const [mode, setMode] = useState<AbstractionMode>('directory');
  const [depth, setDepth] = useState<number>(2);
  const [resolution, setResolution] = useState<number>(1.0);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [data, setData] = useState<AbstractionGraphResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedModuleId, setSelectedModuleId] = useState<string | null>(null);

  const [sortKey, setSortKey] = useState<SortKey>('distanceFromMainSequence');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  useEffect(() => {
    if (!repoId) return;
    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);

    getRepoAbstraction(repoId, {
      mode,
      depth: mode === 'directory' ? depth : undefined,
      resolution: mode === 'community' ? resolution : undefined,
    })
      .then((res) => {
        if (!cancelled) {
          setData(res);
          setSelectedModuleId((prev) =>
            prev && res.modules.some((m) => m.id === prev) ? prev : null,
          );
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setData(null);
        if (err instanceof ApiRequestError) {
          setErrorMsg(`[${err.code}] ${err.message}`);
        } else {
          setErrorMsg(
            err instanceof Error
              ? err.message
              : 'Chưa thể tải dữ liệu Architectural Abstraction.',
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [repoId, mode, depth, resolution, reloadNonce]);

  const sortedModules = useMemo(() => {
    if (!data?.modules) return [];
    const copy = [...data.modules];
    copy.sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      const diff = av - bv;
      return sortDir === 'asc' ? diff : -diff;
    });
    return copy;
  }, [data?.modules, sortKey, sortDir]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'layer' ? 'asc' : 'desc');
    }
  };

  const summary = data?.summary;

  return (
    <section
      aria-label="Phân tích Trừu tượng hóa Kiến trúc (Supergraph, Martin Metrics và DSM)"
      className="space-y-4 rounded-xl border border-[#1F2937] bg-[#11161D] p-5"
    >
      {/* Header & Controls */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-[#E6EDF3]">
            <Boxes className="h-4 w-4 text-[#22D3EE]" aria-hidden="true" />
            <span>
              Architectural Abstraction — Main Sequence, DSM &amp; Louvain Modularity
            </span>
          </h2>
          <p className="mt-0.5 text-xs text-[#8B949E]">
            Gom cụm đồ thị thành các Supernode theo thư mục hoặc cộng đồng Louvain để đo cân bằng
            Robert C. Martin (Ca, Ce, I, A, D) và vi phạm phân tầng DAG.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Toggle Directory / Community */}
          <div className="flex rounded-md border border-[#1F2937] bg-[#0B0F14] p-0.5">
            {(
              [
                { id: 'directory', label: 'Directory' },
                { id: 'community', label: 'Community' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={mode === item.id}
                onClick={() => setMode(item.id)}
                className={`wb-interactive min-h-[34px] rounded px-3 text-xs font-medium focus-visible:outline-2 focus-visible:outline-[#22D3EE] ${
                  mode === item.id
                    ? 'bg-[#22D3EE] font-semibold text-[#0B0F14]'
                    : 'text-[#8B949E] hover:text-[#E6EDF3]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {mode === 'directory' ? (
            <div className="flex items-center gap-1 rounded-md border border-[#1F2937] bg-[#0B0F14] px-2 py-1">
              <span className="text-[11px] text-[#8B949E]">Depth</span>
              {[1, 2, 3, 4].map((d) => (
                <button
                  key={d}
                  type="button"
                  aria-pressed={depth === d}
                  onClick={() => setDepth(d)}
                  className={`min-h-[28px] min-w-[28px] rounded font-mono text-[11px] tabular-nums ${
                    depth === d
                      ? 'bg-[#22D3EE]/20 font-semibold text-[#22D3EE]'
                      : 'text-[#8B949E] hover:text-[#E6EDF3]'
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>
          ) : (
            <div className="flex items-center gap-1 rounded-md border border-[#1F2937] bg-[#0B0F14] px-2 py-1">
              <span className="text-[11px] text-[#8B949E]">γ</span>
              {[0.7, 1.0, 1.3, 1.8].map((r) => (
                <button
                  key={r}
                  type="button"
                  aria-pressed={resolution === r}
                  onClick={() => setResolution(r)}
                  className={`min-h-[28px] rounded px-1.5 font-mono text-[11px] tabular-nums ${
                    resolution === r
                      ? 'bg-[#22D3EE]/20 font-semibold text-[#22D3EE]'
                      : 'text-[#8B949E] hover:text-[#E6EDF3]'
                  }`}
                >
                  {r.toFixed(1)}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            disabled={loading}
            aria-label="Tải lại phân tích trừu tượng hóa"
            className="wb-interactive inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-[#1F2937] bg-[#161D27] px-2.5 text-xs text-[#8B949E] hover:text-[#E6EDF3] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {loading && !data ? (
        <div className="flex min-h-[180px] items-center justify-center gap-2 text-xs text-[#8B949E]">
          <Loader2 className="h-4 w-4 animate-spin text-[#22D3EE]" />
          <span>Đang tính toán Louvain Modularity, Martin Metrics &amp; Ma trận DSM...</span>
        </div>
      ) : errorMsg ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#F59E0B]/40 bg-[#161D27] p-4 text-xs text-[#FCD34D]">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#F59E0B]" />
            <div>
              <div className="font-semibold">Dịch vụ Trừu tượng hóa chưa sẵn sàng</div>
              <div className="mt-0.5 text-[#8B949E]">{errorMsg}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            className="wb-interactive rounded border border-[#1F2937] bg-[#0B0F14] px-3 py-1.5 font-medium text-[#E6EDF3] hover:border-[#22D3EE]"
          >
            Thử lại
          </button>
        </div>
      ) : !data || !summary || data.modules.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[#1F2937] bg-[#0B0F14]/70 p-6 text-center text-xs text-[#8B949E]">
          Repository hiện tại chưa có đủ module để phân tích trừu tượng hóa kiến trúc.
        </div>
      ) : (
        <div className="space-y-4">
          {/* KPI Summary Row */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
            <div className="rounded-lg border border-[#1F2937] bg-[#161D27] p-3">
              <div className="text-[10px] uppercase tracking-wider text-[#8B949E]">
                Modules / Nén
              </div>
              <div className="mt-1 font-mono text-base font-semibold text-[#22D3EE] tabular-nums">
                {summary.moduleCount}{' '}
                <span className="text-xs text-[#8B949E]">
                  ({(summary.compressionRatio * 100).toFixed(1)}%)
                </span>
              </div>
            </div>
            <div className="rounded-lg border border-[#1F2937] bg-[#161D27] p-3">
              <div className="text-[10px] uppercase tracking-wider text-[#8B949E]">
                Modularity Q
              </div>
              <div className="mt-1 font-mono text-base font-semibold text-[#10B981] tabular-nums">
                {summary.modularityQ.toFixed(3)}
              </div>
            </div>
            <div className="rounded-lg border border-[#1F2937] bg-[#161D27] p-3">
              <div className="text-[10px] uppercase tracking-wider text-[#8B949E]">
                DAG Layers / Viol
              </div>
              <div className="mt-1 font-mono text-base font-semibold text-[#E6EDF3] tabular-nums">
                {summary.layerCount} /{' '}
                <span
                  className={
                    summary.layerViolationCount > 0 ? 'text-[#F59E0B]' : 'text-[#10B981]'
                  }
                >
                  {summary.layerViolationCount}
                </span>
              </div>
            </div>
            <div className="rounded-lg border border-[#1F2937] bg-[#161D27] p-3">
              <div className="text-[10px] uppercase tracking-wider text-[#8B949E]">
                Mean Distance D
              </div>
              <div className="mt-1 font-mono text-base font-semibold text-[#F59E0B] tabular-nums">
                {summary.meanMainSequenceDistance.toFixed(3)}
              </div>
            </div>
            <div className="rounded-lg border border-[#1F2937] bg-[#161D27] p-3">
              <div className="text-[10px] uppercase tracking-wider text-[#8B949E]">
                PageRank Gini
              </div>
              <div className="mt-1 font-mono text-base font-semibold text-[#38BDF8] tabular-nums">
                {summary.pageRankGini.toFixed(3)}
              </div>
            </div>
            <div className="rounded-lg border border-[#1F2937] bg-[#161D27] p-3">
              <div className="text-[10px] uppercase tracking-wider text-[#8B949E]">
                Zones (M / P / U)
              </div>
              <div className="mt-1 font-mono text-sm font-semibold tabular-nums">
                <span className="text-[#10B981]">{summary.zoneCounts.mainSequence}</span>
                <span className="text-[#6E7681]"> / </span>
                <span className="text-[#F43F5E]">{summary.zoneCounts.zoneOfPain}</span>
                <span className="text-[#6E7681]"> / </span>
                <span className="text-[#F59E0B]">{summary.zoneCounts.zoneOfUselessness}</span>
              </div>
            </div>
          </div>

          {/* Scatter Plot (I vs A) & Dependency Matrix (DSM) */}
          <div className="grid gap-4 xl:grid-cols-12">
            <div className="min-w-0 rounded-lg border border-[#1F2937] bg-[#161D27] p-4 xl:col-span-6">
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-[#E6EDF3]">
                  Robert C. Martin Main Sequence (Instability I vs Abstractness A)
                </h3>
                <span className="shrink-0 font-mono text-[10px] text-[#8B949E] tabular-nums">
                  {data.modules.length} modules
                </span>
              </div>
              <MainSequenceScatterChart
                modules={data.modules}
                selectedModuleId={selectedModuleId}
                onSelectModule={setSelectedModuleId}
              />
            </div>

            <div className="min-w-0 rounded-lg border border-[#1F2937] bg-[#161D27] p-4 xl:col-span-6">
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold text-[#E6EDF3]">
                  <Layers className="h-3.5 w-3.5 shrink-0 text-[#22D3EE]" aria-hidden="true" />
                  <span>Dependency Structure Matrix (DSM) theo tầng DAG</span>
                </h3>
                <span className="shrink-0 font-mono text-[10px] text-[#8B949E] tabular-nums">
                  {summary.superEdgeCount} super-edges
                </span>
              </div>
              <DependencyMatrixChart
                dsm={data.dsm}
                selectedModuleId={selectedModuleId}
                onSelectModule={setSelectedModuleId}
              />
            </div>
          </div>

          {/* Histograms: Instability & Coupling Degree */}
          <div className="grid min-w-0 gap-4 lg:grid-cols-2">
            <DistributionHistogramChart
              title="Phân phối Instability (I)"
              subtitle="Phân bố module từ lõi ổn định (I → 0) ra lớp ngoài linh hoạt (I → 1)"
              bins={summary.instabilityHistogram}
              accentColor="#22D3EE"
              xAxisLabel="Instability I"
              summaryBadge={{
                label: 'Modularity Q',
                value: summary.modularityQ.toFixed(3),
                tone: summary.modularityQ >= 0.3 ? 'emerald' : 'amber',
              }}
            />
            <DistributionHistogramChart
              title="Phân phối Coupling Degree (Ca + Ce)"
              subtitle="Mức độ tập trung phụ thuộc vào các module trung tâm"
              bins={summary.degreeHistogram}
              accentColor="#10B981"
              xAxisLabel="Tổng bậc liên kết (Ca + Ce)"
              summaryBadge={{
                label: 'PageRank Gini',
                value: summary.pageRankGini.toFixed(3),
                tone: summary.pageRankGini > 0.6 ? 'amber' : 'cyan',
              }}
            />
          </div>

          {/* Bảng Module Metrics có thể sắp xếp */}
          <div className="min-w-0 overflow-hidden rounded-lg border border-[#1F2937] bg-[#161D27]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1F2937] px-4 py-3">
              <h3 className="text-xs font-semibold text-[#E6EDF3]">
                Bảng chỉ số Kiến trúc từng Module ({sortedModules.length})
              </h3>
              <span className="text-[11px] text-[#8B949E]">
                Click tiêu đề cột để sắp xếp · Click dòng để đồng bộ biểu đồ
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#1F2937] bg-[#0B0F14] text-[11px] uppercase tracking-wider text-[#8B949E]">
                  <tr>
                    <th className="px-3.5 py-2.5">Module</th>
                    {(
                      [
                        { key: 'layer', label: 'Layer' },
                        { key: 'fileCount', label: 'Files' },
                        { key: 'afferentCoupling', label: 'Ca' },
                        { key: 'efferentCoupling', label: 'Ce' },
                        { key: 'instability', label: 'I' },
                        { key: 'abstractness', label: 'A' },
                        { key: 'distanceFromMainSequence', label: 'D' },
                        { key: 'cohesion', label: 'Cohesion' },
                      ] as const
                    ).map((col) => (
                      <th key={col.key} className="px-2.5 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => toggleSort(col.key)}
                          className={`inline-flex items-center gap-1 hover:text-[#E6EDF3] ${
                            sortKey === col.key ? 'text-[#22D3EE]' : ''
                          }`}
                        >
                          <span>{col.label}</span>
                          <ArrowUpDown className="h-3 w-3" aria-hidden="true" />
                        </button>
                      </th>
                    ))}
                    <th className="px-3 py-2.5">Zone</th>
                    <th className="px-3 py-2.5 text-right">Explorer</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1F2937]">
                  {sortedModules.map((mod) => {
                    const zoneMeta = getMartinZoneMeta(mod.zone);
                    const isSelected = selectedModuleId === mod.id;
                    const inspectTarget =
                      mod.memberNodeIds[0] ??
                      (mod.filePaths[0] ? `file:${mod.filePaths[0]}` : null);

                    return (
                      <tr
                        key={mod.id}
                        onClick={() => setSelectedModuleId(mod.id)}
                        className={`cursor-pointer transition-colors ${
                          isSelected ? 'bg-[#22D3EE]/10' : 'hover:bg-[#1C2533]/60'
                        }`}
                      >
                        <td className="max-w-[220px] truncate px-3.5 py-2.5 font-mono font-medium text-[#E6EDF3]">
                          {mod.label}
                          {mod.inCycle ? (
                            <span className="ml-1.5 rounded bg-[#F43F5E]/15 px-1.5 py-0.5 text-[9px] text-[#FDA4AF]">
                              SCC
                            </span>
                          ) : null}
                        </td>
                        <td className="px-2.5 py-2.5 text-right font-mono text-[#22D3EE] tabular-nums">
                          L{mod.layer}
                        </td>
                        <td className="px-2.5 py-2.5 text-right font-mono text-[#8B949E] tabular-nums">
                          {mod.fileCount}
                        </td>
                        <td className="px-2.5 py-2.5 text-right font-mono text-[#E6EDF3] tabular-nums">
                          {mod.afferentCoupling}
                        </td>
                        <td className="px-2.5 py-2.5 text-right font-mono text-[#E6EDF3] tabular-nums">
                          {mod.efferentCoupling}
                        </td>
                        <td className="px-2.5 py-2.5 text-right font-mono text-[#E6EDF3] tabular-nums">
                          {mod.instability.toFixed(2)}
                        </td>
                        <td className="px-2.5 py-2.5 text-right font-mono text-[#38BDF8] tabular-nums">
                          {mod.abstractness.toFixed(2)}
                        </td>
                        <td
                          className={`px-2.5 py-2.5 text-right font-mono font-semibold tabular-nums ${
                            mod.distanceFromMainSequence > 0.45
                              ? 'text-[#F59E0B]'
                              : 'text-[#10B981]'
                          }`}
                        >
                          {mod.distanceFromMainSequence.toFixed(2)}
                        </td>
                        <td className="px-2.5 py-2.5 text-right font-mono text-[#E6EDF3] tabular-nums">
                          {(mod.cohesion * 100).toFixed(0)}%
                        </td>
                        <td className="px-3 py-2.5">
                          <span
                            className={`inline-block rounded border px-1.5 py-0.5 font-mono text-[10px] ${zoneMeta.badgeBorderClass} ${zoneMeta.badgeBgClass} ${zoneMeta.badgeTextClass}`}
                          >
                            {zoneMeta.shortLabel}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          {inspectTarget ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onInspectNode(inspectTarget);
                              }}
                              aria-label={`Mở ${mod.label} trong Graph Explorer`}
                              className="inline-flex items-center gap-1 rounded border border-[#1F2937] bg-[#0B0F14] px-2 py-1 font-mono text-[10px] text-[#22D3EE] hover:border-[#22D3EE]"
                            >
                              <ExternalLink className="h-3 w-3" aria-hidden="true" />
                              <span>Mở</span>
                            </button>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
