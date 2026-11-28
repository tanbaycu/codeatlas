import { Boxes, Layers } from 'lucide-react';
import type { AbstractionBenchmarkSection as AbstractionBenchmarkData } from '../../types/codeatlas.js';
import { GroupedMetricsBarChart, ScalingCurvesChart } from '../charts/index.js';

interface AbstractionBenchmarkSectionProps {
  section: AbstractionBenchmarkData;
}

/**
 * Hiển thị kết quả benchmark trừu tượng hóa kiến trúc:
 * đối chiếu chế độ Directory vs Louvain Community và đường cong mở rộng theo Tier quy mô.
 */
export function AbstractionBenchmarkSection({ section }: AbstractionBenchmarkSectionProps) {
  const { directorySummary: dir, communitySummary: comm, scaleTiers } = section;

  const comparisonCategories = [
    'Modularity Q',
    'Mean Distance D',
    'Mean Instability I',
    'Mean Abstractness A',
    'PageRank Gini',
  ];

  const comparisonSeries = [
    {
      key: 'directory',
      label: 'Directory Mode',
      color: '#38BDF8',
      values: [
        dir.modularityQ,
        dir.meanMainSequenceDistance,
        dir.meanInstability,
        dir.meanAbstractness,
        dir.pageRankGini,
      ],
    },
    {
      key: 'community',
      label: 'Louvain Community',
      color: '#22D3EE',
      values: [
        comm.modularityQ,
        comm.meanMainSequenceDistance,
        comm.meanInstability,
        comm.meanAbstractness,
        comm.pageRankGini,
      ],
    },
  ];

  return (
    <section className="space-y-4 rounded-xl border border-[#1F2937] bg-[#11161D] p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-[#E6EDF3]">
            <Boxes className="h-4 w-4 text-[#22D3EE]" aria-hidden="true" />
            <span>
              Architectural Abstraction Benchmark — {section.repoName}
            </span>
          </h2>
          <p className="mt-0.5 text-xs text-[#8B949E]">
            Đánh giá chất lượng gom cụm Louvain Modularity Q, tỷ lệ nén Supergraph, độ lệch Main
            Sequence D và phân tầng DAG qua các bậc quy mô.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-xs tabular-nums">
          <span className="rounded border border-[#22D3EE]/35 bg-[#22D3EE]/10 px-2.5 py-1 text-[#22D3EE]">
            Louvain Q: {comm.modularityQ.toFixed(3)}
          </span>
          <span className="rounded border border-[#10B981]/35 bg-[#10B981]/10 px-2.5 py-1 text-[#6EE7B7]">
            Nén Community: {(comm.compressionRatio * 100).toFixed(1)}%
          </span>
        </div>
      </div>

      {/* Bảng tóm tắt Directory vs Community + biểu đồ cột đối chiếu */}
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:col-span-6">
          {(
            [
              { title: 'Directory Supergraph', summary: dir, accent: 'text-[#38BDF8]' },
              { title: 'Louvain Community Supergraph', summary: comm, accent: 'text-[#22D3EE]' },
            ] as const
          ).map((item) => (
            <div
              key={item.title}
              className="min-w-0 space-y-2.5 rounded-lg border border-[#1F2937] bg-[#161D27] p-4"
            >
              <div className="flex items-center justify-between">
                <h3 className={`text-xs font-semibold ${item.accent}`}>{item.title}</h3>
                <Layers className="h-3.5 w-3.5 text-[#8B949E]" aria-hidden="true" />
              </div>

              <dl className="grid grid-cols-2 gap-x-3 gap-y-2 font-mono text-xs tabular-nums">
                <div>
                  <dt className="text-[10px] uppercase text-[#8B949E]">Modules</dt>
                  <dd className="font-semibold text-[#E6EDF3]">
                    {item.summary.moduleCount} ({item.summary.superEdgeCount} edges)
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] uppercase text-[#8B949E]">Compression</dt>
                  <dd className="font-semibold text-[#10B981]">
                    {(item.summary.compressionRatio * 100).toFixed(1)}%
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] uppercase text-[#8B949E]">Modularity Q</dt>
                  <dd className="font-semibold text-[#22D3EE]">
                    {item.summary.modularityQ.toFixed(3)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] uppercase text-[#8B949E]">Mean Distance D</dt>
                  <dd className="font-semibold text-[#F59E0B]">
                    {item.summary.meanMainSequenceDistance.toFixed(3)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] uppercase text-[#8B949E]">DAG Layers / Violations</dt>
                  <dd className="text-[#E6EDF3]">
                    {item.summary.layerCount} /{' '}
                    <span
                      className={
                        item.summary.layerViolationCount > 0 ? 'text-[#F43F5E]' : 'text-[#10B981]'
                      }
                    >
                      {item.summary.layerViolationCount}
                    </span>
                  </dd>
                </div>
                <div>
                  <dt className="text-[10px] uppercase text-[#8B949E]">PageRank Gini</dt>
                  <dd className="text-[#E6EDF3]">{item.summary.pageRankGini.toFixed(3)}</dd>
                </div>
              </dl>
            </div>
          ))}
        </div>

        <div className="min-w-0 rounded-lg border border-[#1F2937] bg-[#161D27] p-4 lg:col-span-6">
          <GroupedMetricsBarChart
            title="So sánh chỉ số Kiến trúc: Directory vs Louvain Community"
            categories={comparisonCategories}
            series={comparisonSeries}
            yMax={1}
            height={235}
          />
        </div>
      </div>

      {/* Đường cong Scale Tiers (nếu có) */}
      {scaleTiers.length > 0 ? (
        <div className="min-w-0 space-y-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="min-w-0 rounded-lg border border-[#1F2937] bg-[#161D27] p-4">
              <ScalingCurvesChart
                title="Thời gian dựng Supergraph & Louvain theo quy mô (ms)"
                xLabels={scaleTiers.map((t) => `${t.tier} (${t.files}f)`)}
                unit=" ms"
                height={230}
                series={[
                  {
                    key: 'buildMs',
                    label: 'Build Abstraction (ms)',
                    color: '#22D3EE',
                    values: scaleTiers.map((t) => t.buildMs),
                  },
                  {
                    key: 'louvainMs',
                    label: 'Louvain Clustering (ms)',
                    color: '#10B981',
                    values: scaleTiers.map((t) => t.louvainMs),
                  },
                ]}
              />
            </div>

            <div className="min-w-0 rounded-lg border border-[#1F2937] bg-[#161D27] p-4">
              <ScalingCurvesChart
                title="Modularity Q theo quy mô đồ thị"
                xLabels={scaleTiers.map((t) => `${t.tier} (${t.files}f)`)}
                height={230}
                series={[
                  {
                    key: 'commQ',
                    label: 'Community Modularity Q',
                    color: '#22D3EE',
                    values: scaleTiers.map((t) => t.communityModularityQ),
                  },
                  {
                    key: 'dirQ',
                    label: 'Directory Modularity Q',
                    color: '#F59E0B',
                    values: scaleTiers.map((t) => t.directoryModularityQ),
                  },
                ]}
              />
            </div>
          </div>

          <div className="min-w-0 overflow-hidden rounded-lg border border-[#1F2937] bg-[#161D27]">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#1F2937] bg-[#0B0F14] text-[11px] uppercase tracking-wider text-[#8B949E]">
                  <tr>
                    <th className="px-3.5 py-2.5">Tier</th>
                    <th className="px-3 py-2.5 text-right">Files / Symbols</th>
                    <th className="px-3 py-2.5 text-right">Dir Mod / Comm</th>
                    <th className="px-3 py-2.5 text-right">Compression</th>
                    <th className="px-3 py-2.5 text-right">Dir Q / Comm Q</th>
                    <th className="px-3 py-2.5 text-right">Mean D</th>
                    <th className="px-3 py-2.5 text-right">Layers / Viol</th>
                    <th className="px-3 py-2.5 text-right">Build / Louvain (ms)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1F2937]">
                  {scaleTiers.map((tier) => (
                    <tr key={tier.tier} className="hover:bg-[#1C2533]/50">
                      <td className="px-3.5 py-2.5 font-mono font-medium text-[#E6EDF3]">
                        {tier.tier}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-[#8B949E] tabular-nums">
                        {tier.files} / {tier.symbols}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-[#E6EDF3] tabular-nums">
                        {tier.directoryModuleCount} / {tier.communityCount}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono font-semibold text-[#10B981] tabular-nums">
                        {(tier.compressionRatio * 100).toFixed(1)}%
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-[#22D3EE] tabular-nums">
                        {tier.directoryModularityQ.toFixed(3)} /{' '}
                        {tier.communityModularityQ.toFixed(3)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-[#F59E0B] tabular-nums">
                        {tier.meanMainSequenceDistance.toFixed(3)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-[#E6EDF3] tabular-nums">
                        {tier.layerCount} / {tier.layerViolationCount}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-[#8B949E] tabular-nums">
                        {tier.buildMs.toFixed(1)} / {tier.louvainMs.toFixed(1)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        <div className="rounded-lg border border-dashed border-[#1F2937] bg-[#0B0F14]/70 px-4 py-3 text-xs text-[#8B949E]">
          Phiên benchmark này không có chuỗi scale tiers cho trừu tượng hóa.
        </div>
      )}
    </section>
  );
}
