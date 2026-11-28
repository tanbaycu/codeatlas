import { ChevronDown, ChevronUp, Sparkles, TrendingUp } from 'lucide-react';
import { useState } from 'react';
import {
  RETRIEVAL_MODE_META,
  RETRIEVAL_MODE_ORDER,
  type RetrievalEvalMetrics,
  type RetrievalMode,
  type SweBenchBenchmarkSection,
} from '../../types/codeatlas.js';
import { GroupedMetricsBarChart } from '../charts/index.js';

interface AblationEvalSectionProps {
  title: string;
  subtitle: string;
  ablationByMode: Record<RetrievalMode, RetrievalEvalMetrics>;
  deltaVsBm25?: SweBenchBenchmarkSection['deltaVsBm25'];
  sweBenchCases?: SweBenchBenchmarkSection['cases'];
}

function DeltaBadge({ label, pct }: { label: string; pct: number }) {
  const positive = pct > 0;
  const zero = Math.abs(pct) < 0.05;
  return (
    <div
      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono text-xs tabular-nums ${
        positive
          ? 'border-[#10B981]/40 bg-[#10B981]/10 text-[#6EE7B7]'
          : zero
            ? 'border-[#1F2937] bg-[#161D27] text-[#8B949E]'
            : 'border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#FCD34D]'
      }`}
    >
      <span className="text-[11px] text-[#8B949E]">{label}</span>
      <span className="font-semibold">
        {positive ? '+' : ''}
        {pct.toFixed(1)}% vs BM25
      </span>
    </div>
  );
}

export function AblationEvalSection({
  title,
  subtitle,
  ablationByMode,
  deltaVsBm25,
  sweBenchCases,
}: AblationEvalSectionProps) {
  const [casesExpanded, setCasesExpanded] = useState(false);

  const chartMetrics: Array<{
    key: 'recallAt5' | 'recallAt10' | 'mrr' | 'ndcgAt10';
    label: string;
  }> = [
    { key: 'recallAt5', label: 'Recall@5' },
    { key: 'recallAt10', label: 'Recall@10' },
    { key: 'mrr', label: 'MRR' },
    { key: 'ndcgAt10', label: 'NDCG@10' },
  ];

  const ablationSeries = RETRIEVAL_MODE_ORDER.map((mode) => {
    const meta = RETRIEVAL_MODE_META[mode];
    const row = ablationByMode[mode];
    return {
      key: mode,
      label: meta.shortTitle,
      color: meta.accent,
      values: chartMetrics.map((metric) => row?.[metric.key] ?? 0),
      formatter: (value: number) => value.toFixed(3),
    };
  });

  return (
    <section className="space-y-4 rounded-xl border border-[#1F2937] bg-[#11161D] p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-[#E6EDF3]">
            <TrendingUp className="h-4 w-4 text-[#22D3EE]" aria-hidden="true" />
            <span>{title}</span>
          </h2>
          <p className="mt-0.5 text-xs text-[#8B949E]">{subtitle}</p>
        </div>

        {deltaVsBm25 ? (
          <div className="flex flex-wrap items-center gap-2">
            <DeltaBadge label="Recall@5" pct={deltaVsBm25.recallAt5Pct} />
            <DeltaBadge label="Recall@10" pct={deltaVsBm25.recallAt10Pct} />
            <DeltaBadge label="MRR" pct={deltaVsBm25.mrrPct} />
            <DeltaBadge label="NDCG@10" pct={deltaVsBm25.ndcgAt10Pct} />
          </div>
        ) : null}
      </div>

      {/* Grouped Bar Chart SVG so sánh 4 chế độ + bảng số liệu */}
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="rounded-lg border border-[#1F2937] bg-[#161D27] p-4 lg:col-span-5">
          <GroupedMetricsBarChart
            title="So sánh 4 Chế độ Retrieval (0.00 – 1.00)"
            categories={chartMetrics.map((m) => m.label)}
            series={ablationSeries}
            yMax={1}
            height={250}
          />
        </div>

        {/* Exact Metrics Table */}
        <div className="overflow-hidden rounded-lg border border-[#1F2937] bg-[#161D27] lg:col-span-7">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#1F2937] bg-[#0B0F14] text-[11px] uppercase tracking-wider text-[#8B949E]">
                <tr>
                  <th className="px-3.5 py-2.5">Chế độ Retrieval</th>
                  <th className="px-3 py-2.5 text-right">Recall@5</th>
                  <th className="px-3 py-2.5 text-right">Recall@10</th>
                  <th className="px-3 py-2.5 text-right">Precision@5</th>
                  <th className="px-3 py-2.5 text-right">MRR</th>
                  <th className="px-3 py-2.5 text-right">NDCG@10</th>
                  <th className="px-3 py-2.5 text-right">p50 / p95 (ms)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1F2937]">
                {RETRIEVAL_MODE_ORDER.map((mode) => {
                  const row = ablationByMode[mode];
                  const meta = RETRIEVAL_MODE_META[mode];
                  if (!row) return null;
                  const isGraph = mode === 'graph-augmented';
                  return (
                    <tr
                      key={mode}
                      className={isGraph ? 'bg-[#22D3EE]/5' : 'hover:bg-[#1C2533]/60'}
                    >
                      <td className="px-3.5 py-3">
                        <div className="flex items-center gap-2">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: meta.accent }}
                          />
                          <div>
                            <div className="font-semibold text-[#E6EDF3]">{meta.title}</div>
                            {typeof row.graphOnlyHitRate === 'number' && isGraph ? (
                              <div className="font-mono text-[10px] text-[#10B981] tabular-nums">
                                Graph-Only HitRate: {(row.graphOnlyHitRate * 100).toFixed(1)}%
                              </div>
                            ) : null}
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right font-mono font-semibold text-[#E6EDF3] tabular-nums">
                        {row.recallAt5.toFixed(3)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-[#E6EDF3] tabular-nums">
                        {row.recallAt10.toFixed(3)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-[#E6EDF3] tabular-nums">
                        {row.precisionAt5.toFixed(3)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono font-semibold text-[#22D3EE] tabular-nums">
                        {row.mrr.toFixed(3)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-[#F59E0B] tabular-nums">
                        {row.ndcgAt10.toFixed(3)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-[#8B949E] tabular-nums">
                        {row.latency.p50Ms.toFixed(2)} / {row.latency.p95Ms.toFixed(2)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Expandable per-case breakdown cho SWE-bench */}
      {sweBenchCases && sweBenchCases.length > 0 ? (
        <div className="overflow-hidden rounded-lg border border-[#1F2937] bg-[#161D27]">
          <button
            type="button"
            onClick={() => setCasesExpanded((prev) => !prev)}
            aria-expanded={casesExpanded}
            className="flex min-h-[42px] w-full items-center justify-between px-4 py-2.5 text-left text-xs font-semibold text-[#E6EDF3] hover:bg-[#1C2533]"
          >
            <span>
              Chi tiết từng tác vụ SWE-bench Lite ({sweBenchCases.length} cases)
            </span>
            {casesExpanded ? (
              <ChevronUp className="h-4 w-4 text-[#8B949E]" />
            ) : (
              <ChevronDown className="h-4 w-4 text-[#8B949E]" />
            )}
          </button>

          {casesExpanded ? (
            <div className="overflow-x-auto border-t border-[#1F2937]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#1F2937] bg-[#0B0F14] text-[11px] uppercase tracking-wider text-[#8B949E]">
                  <tr>
                    <th className="px-3.5 py-2.5">Instance ID</th>
                    <th className="px-3.5 py-2.5">Ground Truth Files</th>
                    <th className="px-3 py-2.5 text-right">BM25 R@5 / MRR</th>
                    <th className="px-3.5 py-2.5 text-right">Graph-Aug R@5 / MRR</th>
                    <th className="px-3.5 py-2.5">Graph-Only Recovered Files</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1F2937]">
                  {sweBenchCases.map((item) => (
                    <tr key={item.instanceId} className="hover:bg-[#1C2533]/50">
                      <td className="px-3.5 py-2.5 align-top">
                        <div className="font-mono font-semibold text-[#22D3EE]">
                          {item.instanceId}
                        </div>
                        <div className="mt-0.5 max-w-xs text-[11px] text-[#8B949E]">
                          {item.problemSummary}
                        </div>
                      </td>
                      <td className="px-3.5 py-2.5 align-top">
                        <div className="flex flex-wrap gap-1">
                          {item.groundTruthFiles.map((file) => (
                            <span
                              key={file}
                              className="rounded border border-[#1F2937] bg-[#0B0F14] px-1.5 py-0.5 font-mono text-[10px] text-[#E6EDF3]"
                            >
                              {file}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="px-3.5 py-2.5 text-right align-top font-mono text-[#8B949E] tabular-nums">
                        {(item.recallAt5ByMode.bm25 ?? 0).toFixed(2)} /{' '}
                        {(item.mrrByMode.bm25 ?? 0).toFixed(2)}
                      </td>
                      <td className="px-3.5 py-2.5 text-right align-top font-mono font-semibold text-[#22D3EE] tabular-nums">
                        {(item.recallAt5ByMode['graph-augmented'] ?? 0).toFixed(2)} /{' '}
                        {(item.mrrByMode['graph-augmented'] ?? 0).toFixed(2)}
                      </td>
                      <td className="px-3.5 py-2.5 align-top">
                        {item.graphOnlyRecoveredFiles.length === 0 ? (
                          <span className="text-[11px] text-[#6E7681]">—</span>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            {item.graphOnlyRecoveredFiles.map((file) => (
                              <span
                                key={file}
                                className="inline-flex items-center gap-1 rounded border border-[#10B981]/40 bg-[#10B981]/15 px-1.5 py-0.5 font-mono text-[10px] text-[#6EE7B7]"
                              >
                                <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                                <span>{file}</span>
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
