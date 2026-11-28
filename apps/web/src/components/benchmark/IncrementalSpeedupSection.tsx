import { CheckCircle2, Gauge, ShieldAlert } from 'lucide-react';
import type { IncrementalBenchmarkSection } from '../../types/codeatlas.js';

interface IncrementalSpeedupSectionProps {
  section: IncrementalBenchmarkSection;
}

export function IncrementalSpeedupSection({ section }: IncrementalSpeedupSectionProps) {
  const allParityOk = section.trials.every((t) => t.graphParityOk);
  const avgParseReduction =
    section.trials.length > 0
      ? section.trials.reduce((acc, t) => acc + t.parseReductionPct, 0) / section.trials.length
      : 0;
  const avgCacheHit =
    section.trials.length > 0
      ? section.trials.reduce((acc, t) => acc + t.cacheHitRate, 0) / section.trials.length
      : 0;

  const maxBarMs = Math.max(
    0.01,
    ...section.trials.flatMap((t) => [t.fullIndexMs, t.incrementalIndexMs]),
  );

  return (
    <section className="space-y-4 rounded-xl border border-[#1F2937] bg-[#11161D] p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-[#E6EDF3]">
            <Gauge className="h-4 w-4 text-[#10B981]" aria-hidden="true" />
            <span>
              Full Re-index vs Incremental Delta Speedup — {section.repoName}
            </span>
          </h2>
          <p className="mt-0.5 text-xs text-[#8B949E]">
            Đối chiếu thời gian xây lại toàn bộ đồ thị với cập nhật gia tăng và kiểm định tính toàn
            vẹn đồ thị (Graph Parity).
          </p>
        </div>

        {allParityOk ? (
          <span className="inline-flex items-center gap-1.5 rounded border border-[#10B981]/40 bg-[#10B981]/15 px-2.5 py-1 font-mono text-xs font-semibold text-[#6EE7B7]">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Graph Parity OK</span>
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded border border-[#F43F5E]/40 bg-[#F43F5E]/15 px-2.5 py-1 font-mono text-xs font-semibold text-[#FDA4AF]">
            <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Graph Parity Mismatch</span>
          </span>
        )}
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border border-[#1F2937] bg-[#161D27] p-3">
          <div className="text-[10px] uppercase tracking-wider text-[#8B949E]">Avg Speedup</div>
          <div className="mt-1 font-mono text-lg font-semibold text-[#10B981] tabular-nums">
            {section.avgSpeedup.toFixed(2)}x
          </div>
        </div>
        <div className="rounded-lg border border-[#1F2937] bg-[#161D27] p-3">
          <div className="text-[10px] uppercase tracking-wider text-[#8B949E]">Max Speedup</div>
          <div className="mt-1 font-mono text-lg font-semibold text-[#22D3EE] tabular-nums">
            {section.maxSpeedup.toFixed(2)}x
          </div>
        </div>
        <div className="rounded-lg border border-[#1F2937] bg-[#161D27] p-3">
          <div className="text-[10px] uppercase tracking-wider text-[#8B949E]">
            Avg Parse Reduction
          </div>
          <div className="mt-1 font-mono text-lg font-semibold text-[#F59E0B] tabular-nums">
            {avgParseReduction.toFixed(1)}%
          </div>
        </div>
        <div className="rounded-lg border border-[#1F2937] bg-[#161D27] p-3">
          <div className="text-[10px] uppercase tracking-wider text-[#8B949E]">
            Avg Cache Hit Rate
          </div>
          <div className="mt-1 font-mono text-lg font-semibold text-[#E6EDF3] tabular-nums">
            {(avgCacheHit * 100).toFixed(1)}%
          </div>
        </div>
      </div>

      {/* Grouped Bar Chart + Table */}
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="space-y-3 rounded-lg border border-[#1F2937] bg-[#161D27] p-4 lg:col-span-5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold uppercase tracking-wider text-[#8B949E]">
              Full ms vs Incremental ms
            </span>
            <div className="flex items-center gap-3 text-[10px] text-[#8B949E]">
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-[#F59E0B]" /> Full
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-[#10B981]" /> Incremental
              </span>
            </div>
          </div>

          <div className="space-y-3">
            {section.trials.map((trial) => {
              const fullPct = (trial.fullIndexMs / maxBarMs) * 100;
              const incPct = (trial.incrementalIndexMs / maxBarMs) * 100;
              return (
                <div key={trial.label} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-mono text-[#E6EDF3]">{trial.label}</span>
                    <span className="font-mono font-semibold text-[#22D3EE] tabular-nums">
                      {trial.speedup.toFixed(2)}x
                    </span>
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="w-14 font-mono text-[10px] text-[#8B949E]">Full</span>
                      <div className="h-2 flex-1 overflow-hidden rounded-full bg-[#0B0F14]">
                        <div
                          className="h-full rounded-full bg-[#F59E0B]"
                          style={{ width: `${Math.max(fullPct, 3)}%` }}
                        />
                      </div>
                      <span className="w-16 text-right font-mono text-[10px] text-[#E6EDF3] tabular-nums">
                        {trial.fullIndexMs.toFixed(1)} ms
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="w-14 font-mono text-[10px] text-[#8B949E]">Delta</span>
                      <div className="h-2 flex-1 overflow-hidden rounded-full bg-[#0B0F14]">
                        <div
                          className="h-full rounded-full bg-[#10B981]"
                          style={{ width: `${Math.max(incPct, 3)}%` }}
                        />
                      </div>
                      <span className="w-16 text-right font-mono text-[10px] text-[#6EE7B7] tabular-nums">
                        {trial.incrementalIndexMs.toFixed(1)} ms
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="overflow-hidden rounded-lg border border-[#1F2937] bg-[#161D27] lg:col-span-7">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#1F2937] bg-[#0B0F14] text-[11px] uppercase tracking-wider text-[#8B949E]">
                <tr>
                  <th className="px-3.5 py-2.5">Trial</th>
                  <th className="px-3 py-2.5 text-right">Files Changed</th>
                  <th className="px-3 py-2.5 text-right">Parse Cut</th>
                  <th className="px-3 py-2.5 text-right">Cache Hit</th>
                  <th className="px-3 py-2.5 text-right">Speedup</th>
                  <th className="px-3 py-2.5 text-center">Parity</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1F2937]">
                {section.trials.map((trial) => (
                  <tr key={trial.label} className="hover:bg-[#1C2533]/50">
                    <td className="px-3.5 py-2.5 font-mono font-medium text-[#E6EDF3]">
                      {trial.label}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-[#8B949E] tabular-nums">
                      {trial.changedFileCount} ({(trial.mutationRatio * 100).toFixed(0)}%)
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-[#F59E0B] tabular-nums">
                      {trial.parseReductionPct.toFixed(1)}%
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-[#E6EDF3] tabular-nums">
                      {(trial.cacheHitRate * 100).toFixed(1)}%
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-semibold text-[#10B981] tabular-nums">
                      {trial.speedup.toFixed(2)}x
                    </td>
                    <td className="px-3 py-2.5 text-center">
                      {trial.graphParityOk ? (
                        <span className="rounded bg-[#10B981]/15 px-2 py-0.5 font-mono text-[10px] text-[#6EE7B7]">
                          OK
                        </span>
                      ) : (
                        <span className="rounded bg-[#F43F5E]/15 px-2 py-0.5 font-mono text-[10px] text-[#FDA4AF]">
                          FAIL
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </section>
  );
}
