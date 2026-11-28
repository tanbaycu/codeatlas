import { Cpu, GitCommitHorizontal, HardDrive, Timer } from 'lucide-react';
import {
  RETRIEVAL_MODE_META,
  RETRIEVAL_MODE_ORDER,
  type GitCochangeBenchmarkSection,
  type PerformanceBenchmarkSection,
} from '../../types/codeatlas.js';
import { GroupedMetricsBarChart, ScalingCurvesChart } from '../charts/index.js';

interface CochangeAndPerfSectionProps {
  gitCochange?: GitCochangeBenchmarkSection;
  performance?: PerformanceBenchmarkSection;
}

export function CochangeAndPerfSection({
  gitCochange,
  performance,
}: CochangeAndPerfSectionProps) {
  return (
    <div className="space-y-5">
      {/* Git Co-change Impact Accuracy */}
      {gitCochange ? (
        <section className="space-y-4 rounded-xl border border-[#1F2937] bg-[#11161D] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-semibold text-[#E6EDF3]">
                <GitCommitHorizontal className="h-4 w-4 text-[#F59E0B]" aria-hidden="true" />
                <span>
                  Git Co-change Impact Accuracy — {gitCochange.repoName}
                </span>
              </h2>
              <p className="mt-0.5 font-mono text-xs text-[#8B949E] tabular-nums">
                Source: {gitCochange.source} · Commits evaluated: {gitCochange.commitsEvaluated}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <div className="rounded-lg border border-[#1F2937] bg-[#161D27] p-3">
              <div className="text-[10px] uppercase tracking-wider text-[#8B949E]">Recall@5</div>
              <div className="mt-1 font-mono text-base font-semibold text-[#22D3EE] tabular-nums">
                {gitCochange.impactAccuracy.recallAt5.toFixed(3)}
              </div>
            </div>
            <div className="rounded-lg border border-[#1F2937] bg-[#161D27] p-3">
              <div className="text-[10px] uppercase tracking-wider text-[#8B949E]">Recall@10</div>
              <div className="mt-1 font-mono text-base font-semibold text-[#38BDF8] tabular-nums">
                {gitCochange.impactAccuracy.recallAt10.toFixed(3)}
              </div>
            </div>
            <div className="rounded-lg border border-[#1F2937] bg-[#161D27] p-3">
              <div className="text-[10px] uppercase tracking-wider text-[#8B949E]">
                Precision@5
              </div>
              <div className="mt-1 font-mono text-base font-semibold text-[#E6EDF3] tabular-nums">
                {gitCochange.impactAccuracy.precisionAt5.toFixed(3)}
              </div>
            </div>
            <div className="rounded-lg border border-[#1F2937] bg-[#161D27] p-3">
              <div className="text-[10px] uppercase tracking-wider text-[#8B949E]">MRR</div>
              <div className="mt-1 font-mono text-base font-semibold text-[#F59E0B] tabular-nums">
                {gitCochange.impactAccuracy.mrr.toFixed(3)}
              </div>
            </div>
            <div className="rounded-lg border border-[#1F2937] bg-[#161D27] p-3">
              <div className="text-[10px] uppercase tracking-wider text-[#8B949E]">Hit Rate</div>
              <div className="mt-1 font-mono text-base font-semibold text-[#10B981] tabular-nums">
                {(gitCochange.impactAccuracy.hitRate * 100).toFixed(1)}%
              </div>
            </div>
          </div>

          {gitCochange.samples.length > 0 ? (
            <div className="overflow-hidden rounded-lg border border-[#1F2937] bg-[#161D27]">
              <div className="border-b border-[#1F2937] px-4 py-2.5 text-xs font-semibold text-[#E6EDF3]">
                Mẫu đối chiếu Commit Co-change ({gitCochange.samples.length} commits)
              </div>
              <div className="divide-y divide-[#1F2937]">
                {gitCochange.samples.map((sample) => {
                  const changedSet = new Set(sample.changedFiles);
                  return (
                    <div key={sample.commitSha} className="space-y-1.5 px-4 py-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="rounded bg-[#0B0F14] px-2 py-0.5 font-mono text-[11px] text-[#F59E0B]">
                            {sample.commitSha.slice(0, 7)}
                          </span>
                          <span className="truncate font-medium text-[#E6EDF3]">
                            {sample.message}
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-2 font-mono text-[11px] tabular-nums">
                          <span className="text-[#22D3EE]">
                            R@5: {sample.recallAt5.toFixed(2)}
                          </span>
                          <span className="text-[#10B981]">MRR: {sample.mrr.toFixed(2)}</span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                        <span className="text-[#8B949E]">Anchor:</span>
                        <span className="rounded bg-[#0B0F14] px-1.5 py-0.5 text-[#22D3EE]">
                          {sample.anchorFile}
                        </span>
                        <span className="text-[#8B949E]">→ Predicted:</span>
                        {sample.predictedFiles.slice(0, 6).map((file) => {
                          const hit = changedSet.has(file);
                          return (
                            <span
                              key={file}
                              className={`rounded border px-1.5 py-0.5 text-[10px] ${
                                hit
                                  ? 'border-[#10B981]/40 bg-[#10B981]/15 text-[#6EE7B7]'
                                  : 'border-[#1F2937] bg-[#0B0F14] text-[#8B949E]'
                              }`}
                            >
                              {file}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Performance & Latency Percentiles */}
      {performance ? (
        <section className="space-y-4 rounded-xl border border-[#1F2937] bg-[#11161D] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-[#E6EDF3]">
              <Timer className="h-4 w-4 text-[#38BDF8]" aria-hidden="true" />
              <span>Performance, Memory &amp; Latency Percentiles — {performance.repoName}</span>
            </h2>
            <span className="font-mono text-xs text-[#10B981] tabular-nums">
              {performance.filesPerSecond.toFixed(1)} files/sec
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-lg border border-[#1F2937] bg-[#161D27] p-3">
              <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-[#8B949E]">
                <Cpu className="h-3.5 w-3.5 text-[#22D3EE]" aria-hidden="true" />
                <span>Throughput</span>
              </div>
              <div className="mt-1 font-mono text-base font-semibold text-[#22D3EE] tabular-nums">
                {performance.filesPerSecond.toFixed(1)} files/s
              </div>
            </div>
            <div className="rounded-lg border border-[#1F2937] bg-[#161D27] p-3">
              <div className="text-[10px] uppercase tracking-wider text-[#8B949E]">
                Heap Used
              </div>
              <div className="mt-1 font-mono text-base font-semibold text-[#F59E0B] tabular-nums">
                {performance.heapUsedMb.toFixed(1)} MB
              </div>
            </div>
            <div className="rounded-lg border border-[#1F2937] bg-[#161D27] p-3">
              <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-[#8B949E]">
                <HardDrive className="h-3.5 w-3.5 text-[#10B981]" aria-hidden="true" />
                <span>SQLite DB Size</span>
              </div>
              <div className="mt-1 font-mono text-base font-semibold text-[#10B981] tabular-nums">
                {performance.dbSizeKb.toFixed(1)} KB
              </div>
            </div>
            <div className="rounded-lg border border-[#1F2937] bg-[#161D27] p-3">
              <div className="text-[10px] uppercase tracking-wider text-[#8B949E]">
                Graph Scale
              </div>
              <div className="mt-1 font-mono text-sm font-semibold text-[#E6EDF3] tabular-nums">
                {performance.totalNodes} nodes · {performance.totalEdges} edges
              </div>
            </div>
          </div>

          {/* Biểu đồ SVG phân vị độ trễ theo chế độ truy vấn */}
          <div className="rounded-lg border border-[#1F2937] bg-[#161D27] p-4">
            <GroupedMetricsBarChart
              title="Phân vị Độ trễ Truy vấn theo Chế độ (p50 / p95 / p99)"
              categories={RETRIEVAL_MODE_ORDER.map((m) => RETRIEVAL_MODE_META[m].shortTitle)}
              unit=" ms"
              height={220}
              series={[
                {
                  key: 'p50',
                  label: 'p50 (ms)',
                  color: '#10B981',
                  values: RETRIEVAL_MODE_ORDER.map(
                    (m) => performance.queryLatencyByMode[m]?.p50Ms ?? 0,
                  ),
                },
                {
                  key: 'p95',
                  label: 'p95 (ms)',
                  color: '#F59E0B',
                  values: RETRIEVAL_MODE_ORDER.map(
                    (m) => performance.queryLatencyByMode[m]?.p95Ms ?? 0,
                  ),
                },
                {
                  key: 'p99',
                  label: 'p99 (ms)',
                  color: '#F43F5E',
                  values: RETRIEVAL_MODE_ORDER.map(
                    (m) => performance.queryLatencyByMode[m]?.p99Ms ?? 0,
                  ),
                },
              ]}
            />
          </div>

          <div className="overflow-hidden rounded-lg border border-[#1F2937] bg-[#161D27]">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#1F2937] bg-[#0B0F14] text-[11px] uppercase tracking-wider text-[#8B949E]">
                  <tr>
                    <th className="px-3.5 py-2.5">Query Mode</th>
                    <th className="px-3 py-2.5 text-right">Runs</th>
                    <th className="px-3 py-2.5 text-right">Mean (ms)</th>
                    <th className="px-3 py-2.5 text-right">p50 (ms)</th>
                    <th className="px-3 py-2.5 text-right">p95 (ms)</th>
                    <th className="px-3 py-2.5 text-right">p99 (ms)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1F2937]">
                  {RETRIEVAL_MODE_ORDER.map((mode) => {
                    const lat = performance.queryLatencyByMode[mode];
                    const meta = RETRIEVAL_MODE_META[mode];
                    if (!lat) return null;
                    return (
                      <tr key={mode} className="hover:bg-[#1C2533]/50">
                        <td className="px-3.5 py-2.5 font-medium text-[#E6EDF3]">
                          <span className="inline-flex items-center gap-2">
                            <span
                              className="h-2 w-2 rounded-full"
                              style={{ backgroundColor: meta.accent }}
                            />
                            {meta.title}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-[#8B949E] tabular-nums">
                          {lat.count}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-[#E6EDF3] tabular-nums">
                          {lat.meanMs.toFixed(2)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold text-[#10B981] tabular-nums">
                          {lat.p50Ms.toFixed(2)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold text-[#F59E0B] tabular-nums">
                          {lat.p95Ms.toFixed(2)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-[#F43F5E] tabular-nums">
                          {lat.p99Ms.toFixed(2)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {performance.scalabilityTiers && performance.scalabilityTiers.length > 0 ? (
            <div className="space-y-4">
              <div className="rounded-lg border border-[#1F2937] bg-[#161D27] p-4">
                <ScalingCurvesChart
                  title="Đường cong Scalability: Full Index vs Incremental 1-File (ms)"
                  xLabels={performance.scalabilityTiers.map((t) => `${t.tier} (${t.files}f)`)}
                  unit=" ms"
                  height={230}
                  series={[
                    {
                      key: 'fullIndexMs',
                      label: 'Full Index (ms)',
                      color: '#F59E0B',
                      values: performance.scalabilityTiers.map((t) => t.fullIndexMs),
                    },
                    {
                      key: 'incremental1FileMs',
                      label: 'Incremental 1-File (ms)',
                      color: '#10B981',
                      values: performance.scalabilityTiers.map((t) => t.incremental1FileMs),
                    },
                  ]}
                />
              </div>

              <div className="overflow-hidden rounded-lg border border-[#1F2937] bg-[#161D27]">
                <div className="border-b border-[#1F2937] px-4 py-2.5 text-xs font-semibold text-[#E6EDF3]">
                Scalability Tiers (Full Index vs Incremental 1-File Update)
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#1F2937] bg-[#0B0F14] text-[11px] uppercase tracking-wider text-[#8B949E]">
                    <tr>
                      <th className="px-3.5 py-2.5">Tier</th>
                      <th className="px-3 py-2.5 text-right">Files / Symbols</th>
                      <th className="px-3 py-2.5 text-right">Full (ms)</th>
                      <th className="px-3 py-2.5 text-right">1-File Inc (ms)</th>
                      <th className="px-3 py-2.5 text-right">Speedup</th>
                      <th className="px-3 py-2.5 text-right">DB (KB)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1F2937]">
                    {performance.scalabilityTiers.map((tier) => (
                      <tr key={tier.tier} className="hover:bg-[#1C2533]/50">
                        <td className="px-3.5 py-2.5 font-mono font-medium text-[#E6EDF3]">
                          {tier.tier}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-[#8B949E] tabular-nums">
                          {tier.files} / {tier.symbols}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-[#F59E0B] tabular-nums">
                          {tier.fullIndexMs.toFixed(1)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-[#10B981] tabular-nums">
                          {tier.incremental1FileMs.toFixed(1)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold text-[#22D3EE] tabular-nums">
                          {tier.speedup.toFixed(2)}x
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-[#E6EDF3] tabular-nums">
                          {tier.dbSizeKb.toFixed(1)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
