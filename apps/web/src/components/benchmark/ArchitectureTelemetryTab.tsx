import {
  Activity,
  Clock,
  Cpu,
  Download,
  FileCode2,
  GitCommitHorizontal,
  Loader2,
  Network,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { useState } from 'react';
import { EDGE_KIND_COLORS } from '../../graph/buildSigmaGraph.js';
import {
  ALL_EDGE_KINDS,
  type CyclesResponse,
  type IncrementalDiffMode,
  type IncrementalUpdateReport,
  type MetricsResponse,
  type RepoListItem,
  type SupportedLanguage,
} from '../../types/codeatlas.js';
import { MetricCard } from '../MetricCard.js';
import { AbstractionTelemetrySection } from './AbstractionTelemetrySection.js';

interface ArchitectureTelemetryTabProps {
  activeRepo: RepoListItem;
  metrics: MetricsResponse;
  cycles: CyclesResponse | null;
  exporting: 'json' | 'csv' | 'md' | null;
  syncingIncremental: boolean;
  latestIncrementalReport: IncrementalUpdateReport | null;
  onExport: (format: 'json' | 'csv' | 'md') => void;
  onTriggerIncremental: (options: {
    mode: 'auto' | 'git-diff' | 'hash-diff';
    updateRetrieval: boolean;
  }) => void;
  onInspectNode: (nodeId: string) => void;
  onInspectCycle: (clusterId: string) => void;
}

const LANGUAGE_META: Record<SupportedLanguage, { label: string; color: string }> = {
  typescript: { label: 'TypeScript', color: '#22D3EE' },
  javascript: { label: 'JavaScript', color: '#FBBF24' },
  python: { label: 'Python', color: '#10B981' },
};

const DIFF_MODE_BADGE: Record<IncrementalDiffMode, string> = {
  'git-diff': 'border-[#10B981]/40 bg-[#10B981]/15 text-[#6EE7B7]',
  'hash-diff': 'border-[#22D3EE]/40 bg-[#22D3EE]/15 text-[#22D3EE]',
  full: 'border-[#F59E0B]/40 bg-[#F59E0B]/15 text-[#FCD34D]',
};

export function ArchitectureTelemetryTab({
  activeRepo,
  metrics,
  cycles,
  exporting,
  syncingIncremental,
  latestIncrementalReport,
  onExport,
  onTriggerIncremental,
  onInspectNode,
  onInspectCycle,
}: ArchitectureTelemetryTabProps) {
  const [diffMode, setDiffMode] = useState<'auto' | 'git-diff' | 'hash-diff'>('auto');
  const [updateRetrieval, setUpdateRetrieval] = useState(true);

  const { summary } = metrics;
  const totalTime = Math.max(summary.timingsMs.total, 0.01);
  const timingRows = [
    { key: 'scan', label: '1. File Scan & Hash', ms: summary.timingsMs.scan, color: '#38BDF8' },
    {
      key: 'parse',
      label: '2. AST Parse (Tree-sitter WASM)',
      ms: summary.timingsMs.parse,
      color: '#22D3EE',
    },
    {
      key: 'graphBuild',
      label: '3. Graph & Resolver Build',
      ms: summary.timingsMs.graphBuild,
      color: '#10B981',
    },
    {
      key: 'algorithms',
      label: '4. Tarjan SCC & PageRank',
      ms: summary.timingsMs.algorithms,
      color: '#F59E0B',
    },
    {
      key: 'persist',
      label: '5. SQLite Persist',
      ms: summary.timingsMs.persist,
      color: '#8B949E',
    },
  ];

  const langEntries = (['typescript', 'javascript', 'python'] as SupportedLanguage[]).map(
    (lang) => ({
      lang,
      count: summary.languageBreakdown[lang] ?? 0,
      ...LANGUAGE_META[lang],
    }),
  );
  const totalLangNodes = Math.max(
    1,
    langEntries.reduce((acc, item) => acc + item.count, 0),
  );

  const edgeEntries = ALL_EDGE_KINDS.map((kind) => ({
    kind,
    count: summary.edgeKindBreakdown[kind] ?? 0,
    color: EDGE_KIND_COLORS[kind],
  }));
  const totalEdgeCount = Math.max(
    1,
    edgeEntries.reduce((acc, item) => acc + item.count, 0),
  );

  const cycleClusters = (cycles?.clusters ?? []).filter((c) => c.isCycle);
  const topHubs = summary.topRankedNodes.slice(0, 10);

  const incTimings = latestIncrementalReport?.timingsMs;
  const incTotal = Math.max(incTimings?.total ?? 0, 0.01);
  const incTimingRows = incTimings
    ? [
        { key: 'diffDetect', label: 'Diff Detect', ms: incTimings.diffDetect, color: '#38BDF8' },
        { key: 'parseDelta', label: 'Parse Delta', ms: incTimings.parseDelta, color: '#22D3EE' },
        { key: 'graphPatch', label: 'Graph Patch', ms: incTimings.graphPatch, color: '#10B981' },
        { key: 'algorithms', label: 'Algorithms', ms: incTimings.algorithms, color: '#F59E0B' },
        { key: 'persistDelta', label: 'SQLite Delta', ms: incTimings.persistDelta, color: '#8B949E' },
        {
          key: 'retrievalPatch',
          label: 'Retrieval Patch',
          ms: incTimings.retrievalPatch,
          color: '#FBBF24',
        },
      ]
    : [];

  return (
    <div className="space-y-5">
      {/* Thanh hành động Telemetry & Export */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#1F2937] bg-[#11161D] px-4 py-3.5 sm:px-5">
        <div className="font-mono text-xs text-[#8B949E] tabular-nums">
          Repo ID: <span className="text-[#E6EDF3]">{summary.repoId}</span> · Indexed:{' '}
          {new Date(summary.indexedAt).toLocaleString('vi-VN')}
          {activeRepo.commitSha ? (
            <span> · HEAD {activeRepo.commitSha.slice(0, 8)}</span>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={exporting !== null}
            onClick={() => onExport('json')}
            className="wb-interactive inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-[#1F2937] bg-[#161D27] px-3 text-xs font-medium text-[#E6EDF3] hover:border-[#22D3EE]/50 focus-visible:outline-2 focus-visible:outline-[#22D3EE] disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5 text-[#22D3EE]" aria-hidden="true" />
            <span>{exporting === 'json' ? 'Đang xuất...' : 'Export JSON'}</span>
          </button>
          <button
            type="button"
            disabled={exporting !== null}
            onClick={() => onExport('csv')}
            className="wb-interactive inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-[#1F2937] bg-[#161D27] px-3 text-xs font-medium text-[#E6EDF3] hover:border-[#10B981]/50 focus-visible:outline-2 focus-visible:outline-[#22D3EE] disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5 text-[#10B981]" aria-hidden="true" />
            <span>{exporting === 'csv' ? 'Đang xuất...' : 'Export CSV'}</span>
          </button>
          <button
            type="button"
            disabled={exporting !== null || !cycles}
            onClick={() => onExport('md')}
            className="wb-interactive inline-flex min-h-[38px] items-center gap-1.5 rounded-md bg-[#22D3EE] px-3 text-xs font-semibold text-[#0B0F14] hover:bg-[#67E8F9] focus-visible:outline-2 focus-visible:outline-[#22D3EE] disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Export Markdown Report</span>
          </button>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <section
        aria-label="Chỉ số tổng quan đồ thị"
        className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7"
      >
        <MetricCard
          label="Files"
          value={summary.totalFiles}
          accent="cyan"
          icon={<FileCode2 className="h-3.5 w-3.5" />}
        />
        <MetricCard
          label="Symbols"
          value={summary.totalSymbols}
          accent="cyan"
          icon={<Cpu className="h-3.5 w-3.5" />}
        />
        <MetricCard
          label="Edges"
          value={summary.totalEdges}
          accent="emerald"
          icon={<Network className="h-3.5 w-3.5" />}
        />
        <MetricCard
          label="SCC Cycles"
          value={summary.cycleCount}
          hint={
            summary.cycleCount > 0 ? `Max size: ${summary.largestCycleSize}` : 'Không có vòng'
          }
          accent={summary.cycleCount > 0 ? 'crimson' : 'emerald'}
          icon={<RefreshCw className="h-3.5 w-3.5" />}
        />
        <MetricCard
          label="Graph Density"
          value={summary.density.toFixed(4)}
          accent="neutral"
          icon={<Activity className="h-3.5 w-3.5" />}
        />
        <MetricCard
          label="Avg Degree"
          value={summary.avgDegree.toFixed(2)}
          accent="amber"
          icon={<Network className="h-3.5 w-3.5" />}
        />
        <MetricCard
          label="Index Time"
          value={`${summary.timingsMs.total.toFixed(1)} ms`}
          accent="emerald"
          icon={<Clock className="h-3.5 w-3.5" />}
        />
      </section>

      {/* Incremental Re-index Engine & Latest Delta Card */}
      <section
        aria-label="Cập nhật đồ thị gia tăng (Incremental Re-index)"
        className="rounded-xl border border-[#1F2937] bg-[#11161D] p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-[#E6EDF3]">
              <GitCommitHorizontal className="h-4 w-4 text-[#10B981]" aria-hidden="true" />
              <span>Incremental Graph Re-index (Git Diff &amp; SHA-256 Hash Delta)</span>
            </h2>
            <p className="mt-0.5 text-xs text-[#8B949E]">
              Chỉ phân tích lại các tệp thay đổi cùng Importer liên quan và cập nhật chênh lệch trên
              SQLite &amp; Retrieval Index.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <label htmlFor="incremental-mode-select" className="sr-only">
              Chế độ phát hiện thay đổi
            </label>
            <select
              id="incremental-mode-select"
              value={diffMode}
              disabled={syncingIncremental}
              onChange={(e) =>
                setDiffMode(e.target.value as 'auto' | 'git-diff' | 'hash-diff')
              }
              className="min-h-[38px] rounded-md border border-[#1F2937] bg-[#0B0F14] px-2.5 font-mono text-xs text-[#E6EDF3] focus-visible:border-[#22D3EE] focus-visible:outline-none"
            >
              <option value="auto">Mode: auto</option>
              <option value="git-diff">Mode: git-diff</option>
              <option value="hash-diff">Mode: hash-diff</option>
            </select>

            <label className="flex min-h-[38px] cursor-pointer items-center gap-2 text-xs text-[#8B949E]">
              <input
                type="checkbox"
                checked={updateRetrieval}
                onChange={(e) => setUpdateRetrieval(e.target.checked)}
                disabled={syncingIncremental}
                className="h-4 w-4 rounded border-[#1F2937] bg-[#0B0F14] accent-[#10B981]"
              />
              <span>Cập nhật Retrieval Index</span>
            </label>

            <button
              type="button"
              disabled={syncingIncremental}
              onClick={() =>
                onTriggerIncremental({
                  mode: diffMode,
                  updateRetrieval,
                })
              }
              className="wb-interactive inline-flex min-h-[38px] items-center gap-1.5 rounded-md bg-[#10B981] px-3.5 text-xs font-semibold text-[#0B0F14] hover:bg-[#34D399] focus-visible:outline-2 focus-visible:outline-[#10B981] disabled:opacity-60"
            >
              {syncingIncremental ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Đang đồng bộ delta...</span>
                </>
              ) : (
                <>
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Chạy Incremental Re-index</span>
                </>
              )}
            </button>
          </div>
        </div>

        {latestIncrementalReport ? (
          <div className="mt-4 space-y-4 rounded-lg border border-[#1F2937] bg-[#161D27] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded border px-2 py-0.5 font-mono text-[11px] font-semibold ${DIFF_MODE_BADGE[latestIncrementalReport.mode]}`}
                >
                  {latestIncrementalReport.mode}
                </span>
                {latestIncrementalReport.baseCommitSha || latestIncrementalReport.headCommitSha ? (
                  <span className="font-mono text-xs text-[#8B949E] tabular-nums">
                    {latestIncrementalReport.baseCommitSha?.slice(0, 7) ?? 'init'} →{' '}
                    {latestIncrementalReport.headCommitSha?.slice(0, 7) ?? 'worktree'}
                  </span>
                ) : null}
                {latestIncrementalReport.retrievalUpdated ? (
                  <span className="rounded border border-[#22D3EE]/35 bg-[#22D3EE]/10 px-2 py-0.5 font-mono text-[10px] text-[#22D3EE]">
                    Retrieval Index Synced
                  </span>
                ) : null}
              </div>
              <span className="font-mono text-xs font-semibold text-[#10B981] tabular-nums">
                Total: {latestIncrementalReport.timingsMs.total.toFixed(2)} ms
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
              <div className="rounded border border-[#1F2937] bg-[#0B0F14] p-2.5">
                <div className="text-[10px] uppercase text-[#8B949E]">Reparsed Files</div>
                <div className="mt-1 font-mono text-sm font-semibold text-[#22D3EE] tabular-nums">
                  {latestIncrementalReport.reparsedFiles}/{latestIncrementalReport.totalFiles}
                </div>
              </div>
              <div className="rounded border border-[#1F2937] bg-[#0B0F14] p-2.5">
                <div className="text-[10px] uppercase text-[#8B949E]">Unchanged / Deleted</div>
                <div className="mt-1 font-mono text-sm font-semibold text-[#E6EDF3] tabular-nums">
                  {latestIncrementalReport.unchangedFiles}{' '}
                  <span className="text-[#8B949E]">/</span>{' '}
                  <span className="text-[#F43F5E]">{latestIncrementalReport.deletedFiles}</span>
                </div>
              </div>
              <div className="rounded border border-[#1F2937] bg-[#0B0F14] p-2.5">
                <div className="text-[10px] uppercase text-[#8B949E]">Affected Importers</div>
                <div className="mt-1 font-mono text-sm font-semibold text-[#F59E0B] tabular-nums">
                  {latestIncrementalReport.affectedImporters}
                </div>
              </div>
              <div className="rounded border border-[#1F2937] bg-[#0B0F14] p-2.5">
                <div className="text-[10px] uppercase text-[#8B949E]">Cache Hit Rate</div>
                <div className="mt-1 font-mono text-sm font-semibold text-[#10B981] tabular-nums">
                  {(latestIncrementalReport.cacheHitRate * 100).toFixed(1)}%
                </div>
              </div>
              <div className="rounded border border-[#1F2937] bg-[#0B0F14] p-2.5">
                <div className="text-[10px] uppercase text-[#8B949E]">Nodes + / ~ / -</div>
                <div className="mt-1 font-mono text-xs font-semibold text-[#E6EDF3] tabular-nums">
                  +{latestIncrementalReport.nodesAdded} / ~{latestIncrementalReport.nodesUpdated} / -
                  {latestIncrementalReport.nodesRemoved}
                </div>
              </div>
              <div className="rounded border border-[#1F2937] bg-[#0B0F14] p-2.5">
                <div className="text-[10px] uppercase text-[#8B949E]">Edges + / -</div>
                <div className="mt-1 font-mono text-xs font-semibold text-[#E6EDF3] tabular-nums">
                  +{latestIncrementalReport.edgesAdded} / -{latestIncrementalReport.edgesRemoved}
                </div>
              </div>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {incTimingRows.map((row) => {
                const pct = Math.min(100, Math.max(0, (row.ms / incTotal) * 100));
                return (
                  <div key={row.key} className="rounded border border-[#1F2937] bg-[#0B0F14] p-2.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[#8B949E]">{row.label}</span>
                      <span className="font-mono text-[#E6EDF3] tabular-nums">
                        {row.ms.toFixed(2)} ms
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#161D27]">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${Math.max(pct, row.ms > 0 ? 4 : 0)}%`,
                          backgroundColor: row.color,
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="mt-3 rounded-lg border border-dashed border-[#1F2937] bg-[#0B0F14]/60 px-3.5 py-2.5 text-xs text-[#8B949E]">
            Chưa chạy lượt Incremental Re-index nào trong phiên này. Nhấn nút phía trên hoặc
            Incremental Sync trên thanh tiêu đề để kiểm tra báo cáo delta.
          </div>
        )}
      </section>

      {/* Pipeline Timings + Language & Edge Distributions */}
      <div className="grid gap-4 lg:grid-cols-12">
        <section className="rounded-xl border border-[#1F2937] bg-[#11161D] p-5 lg:col-span-6">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#E6EDF3]">
              Phân rã Thời gian Pipeline (ms)
            </h2>
            <span className="font-mono text-xs text-[#10B981] tabular-nums">
              Total: {summary.timingsMs.total.toFixed(2)} ms
            </span>
          </div>
          <div className="mt-4 space-y-3">
            {timingRows.map((row) => {
              const pct = Math.min(100, Math.max(0, (row.ms / totalTime) * 100));
              return (
                <div key={row.key}>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[#E6EDF3]">{row.label}</span>
                    <span className="font-mono text-[#8B949E] tabular-nums">
                      {row.ms.toFixed(2)} ms ({pct.toFixed(1)}%)
                    </span>
                  </div>
                  <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-[#0B0F14]">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${Math.max(pct, row.ms > 0 ? 2 : 0)}%`,
                        backgroundColor: row.color,
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="space-y-4 rounded-xl border border-[#1F2937] bg-[#11161D] p-5 lg:col-span-6">
          <div>
            <h2 className="text-sm font-semibold text-[#E6EDF3]">
              Phân bố Ngôn ngữ (Language Breakdown)
            </h2>
            <div className="mt-3 space-y-2.5">
              {langEntries.map((item) => {
                const pct = (item.count / totalLangNodes) * 100;
                return (
                  <div key={item.lang}>
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-[#E6EDF3]">{item.label}</span>
                      <span className="font-mono text-[#8B949E] tabular-nums">
                        {item.count} nodes ({pct.toFixed(1)}%)
                      </span>
                    </div>
                    <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-[#0B0F14]">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${Math.max(pct, item.count > 0 ? 2 : 0)}%`,
                          backgroundColor: item.color,
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="border-t border-[#1F2937] pt-4">
            <h2 className="text-sm font-semibold text-[#E6EDF3]">
              Phân bố Loại Cạnh (Edge Kind Breakdown)
            </h2>
            <div className="mt-3 space-y-2">
              {edgeEntries.map((item) => {
                const pct = (item.count / totalEdgeCount) * 100;
                return (
                  <div key={item.kind}>
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-mono text-[#E6EDF3]">{item.kind}</span>
                      <span className="font-mono text-[#8B949E] tabular-nums">
                        {item.count} ({pct.toFixed(1)}%)
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[#0B0F14]">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${Math.max(pct, item.count > 0 ? 2 : 0)}%`,
                          backgroundColor: item.color,
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      </div>

      {/* Top 10 PageRank Hubs & Detected Circular Dependencies */}
      <div className="grid gap-4 xl:grid-cols-12">
        <section className="overflow-hidden rounded-xl border border-[#1F2937] bg-[#11161D] xl:col-span-7">
          <div className="flex items-center justify-between border-b border-[#1F2937] px-5 py-3.5">
            <h2 className="text-sm font-semibold text-[#E6EDF3]">
              Top 10 PageRank Architectural Hubs
            </h2>
            <span className="text-xs text-[#8B949E]">
              Click dòng để mở trong Graph Explorer
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#1F2937] bg-[#161D27] text-[11px] uppercase tracking-wider text-[#8B949E]">
                <tr>
                  <th className="px-4 py-2.5">#</th>
                  <th className="px-4 py-2.5">Node</th>
                  <th className="px-4 py-2.5">Kind</th>
                  <th className="px-4 py-2.5">File Path</th>
                  <th className="px-4 py-2.5 text-right">PageRank</th>
                  <th className="px-4 py-2.5 text-right">In / Out</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1F2937]">
                {topHubs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-6 text-center text-[#8B949E]">
                      Không có dữ liệu PageRank.
                    </td>
                  </tr>
                ) : (
                  topHubs.map((hub, index) => (
                    <tr
                      key={hub.nodeId}
                      onClick={() => onInspectNode(hub.nodeId)}
                      className="cursor-pointer transition-colors hover:bg-[#161D27]"
                    >
                      <td className="px-4 py-2.5 font-mono text-[#8B949E] tabular-nums">
                        {index + 1}
                      </td>
                      <td className="px-4 py-2.5 font-mono font-medium text-[#22D3EE]">
                        {hub.name}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[#8B949E]">{hub.kind}</td>
                      <td className="max-w-[240px] truncate px-4 py-2.5 font-mono text-[#E6EDF3]">
                        {hub.filePath}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold text-[#F59E0B] tabular-nums">
                        {hub.pageRank.toFixed(5)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-[#E6EDF3] tabular-nums">
                        {hub.inDegree} / {hub.outDegree}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="overflow-hidden rounded-xl border border-[#1F2937] bg-[#11161D] xl:col-span-5">
          <div className="flex items-center justify-between border-b border-[#1F2937] px-5 py-3.5">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-[#E6EDF3]">
              <ShieldAlert className="h-4 w-4 text-[#F43F5E]" aria-hidden="true" />
              <span>Detected Circular Dependencies (Tarjan SCC)</span>
            </h2>
            <span className="font-mono text-xs text-[#F43F5E] tabular-nums">
              {cycleClusters.length} clusters
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#1F2937] bg-[#161D27] text-[11px] uppercase tracking-wider text-[#8B949E]">
                <tr>
                  <th className="px-4 py-2.5">Cluster</th>
                  <th className="px-4 py-2.5 text-right">Size</th>
                  <th className="px-4 py-2.5 text-right">Edges</th>
                  <th className="px-4 py-2.5">Files tham gia</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1F2937]">
                {cycleClusters.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-6 text-center text-[#6EE7B7]">
                      Không phát hiện phụ thuộc vòng nào.
                    </td>
                  </tr>
                ) : (
                  cycleClusters.map((cluster) => (
                    <tr
                      key={cluster.id}
                      onClick={() => onInspectCycle(cluster.id)}
                      className="cursor-pointer transition-colors hover:bg-[#F43F5E]/10"
                    >
                      <td className="px-4 py-2.5 font-mono font-semibold text-[#FDA4AF]">
                        {cluster.id}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-[#E6EDF3] tabular-nums">
                        {cluster.size}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-[#E6EDF3] tabular-nums">
                        {cluster.internalEdgeCount}
                      </td>
                      <td className="max-w-[260px] truncate px-4 py-2.5 font-mono text-[#8B949E]">
                        {cluster.filePaths.join(', ')}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* Trừu tượng hóa Kiến trúc (v0.4.0): Main Sequence, DSM, Histograms & Module Table */}
      <AbstractionTelemetrySection
        repoId={activeRepo.repoId}
        onInspectNode={onInspectNode}
      />
    </div>
  );
}
