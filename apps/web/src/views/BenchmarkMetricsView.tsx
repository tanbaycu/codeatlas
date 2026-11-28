import { Activity, AlertTriangle, FlaskConical, Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  ApiRequestError,
  buildMarkdownMetricsReport,
  exportMetricsCsv,
  exportMetricsJson,
  getRepoCycles,
  getRepoMetrics,
  triggerBrowserDownload,
  triggerIncrementalReindex,
} from '../api/client.js';
import { ArchitectureTelemetryTab } from '../components/benchmark/ArchitectureTelemetryTab.js';
import { ResearchBenchmarkTab } from '../components/benchmark/ResearchBenchmarkTab.js';
import type {
  CyclesResponse,
  IncrementalUpdateReport,
  MetricsResponse,
  RepoListItem,
} from '../types/codeatlas.js';

interface BenchmarkMetricsViewProps {
  activeRepo: RepoListItem;
  latestIncrementalReport?: IncrementalUpdateReport | null;
  onIncrementalReport?: (report: IncrementalUpdateReport, updatedRepo: RepoListItem) => void;
  onInspectNode: (nodeId: string) => void;
  onInspectCycle: (clusterId: string) => void;
}

type MetricsSubTab = 'telemetry' | 'benchmark';

export function BenchmarkMetricsView({
  activeRepo,
  latestIncrementalReport: externalReport = null,
  onIncrementalReport,
  onInspectNode,
  onInspectCycle,
}: BenchmarkMetricsViewProps) {
  const [subTab, setSubTab] = useState<MetricsSubTab>('telemetry');
  const [metrics, setMetrics] = useState<MetricsResponse | null>(null);
  const [cycles, setCycles] = useState<CyclesResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState<'json' | 'csv' | 'md' | null>(null);
  const [syncingIncremental, setSyncingIncremental] = useState(false);
  const [localReport, setLocalReport] = useState<IncrementalUpdateReport | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadTelemetry = async (repoId: string, isCancelled: () => boolean) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [metricsRes, cyclesRes] = await Promise.all([
        getRepoMetrics(repoId),
        getRepoCycles(repoId),
      ]);
      if (isCancelled()) return;
      setMetrics(metricsRes);
      setCycles(cyclesRes);
    } catch (err) {
      if (isCancelled()) return;
      if (err instanceof ApiRequestError) {
        setErrorMsg(`[${err.code}] ${err.message}`);
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Không tải được dữ liệu metrics.');
      }
    } finally {
      if (!isCancelled()) setLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    setLocalReport(null);
    void loadTelemetry(activeRepo.repoId, () => cancelled);
    return () => {
      cancelled = true;
    };
  }, [activeRepo.repoId]);

  const handleExport = async (format: 'json' | 'csv' | 'md') => {
    setExporting(format);
    setErrorMsg(null);
    try {
      if (format === 'json') {
        const data = await exportMetricsJson(activeRepo.repoId);
        triggerBrowserDownload(
          `${activeRepo.repoId}-metrics.json`,
          JSON.stringify(data, null, 2),
          'application/json;charset=utf-8',
        );
      } else if (format === 'csv') {
        const csv = await exportMetricsCsv(activeRepo.repoId);
        triggerBrowserDownload(
          `${activeRepo.repoId}-metrics.csv`,
          csv,
          'text/csv;charset=utf-8',
        );
      } else if (metrics && cycles) {
        const md = buildMarkdownMetricsReport(activeRepo.name, metrics, cycles);
        triggerBrowserDownload(
          `${activeRepo.repoId}-report.md`,
          md,
          'text/markdown;charset=utf-8',
        );
      }
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setErrorMsg(`[${err.code}] ${err.message}`);
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Không thể xuất file báo cáo.');
      }
    } finally {
      setExporting(null);
    }
  };

  const handleTriggerIncremental = async (options: {
    mode: 'auto' | 'git-diff' | 'hash-diff';
    updateRetrieval: boolean;
  }) => {
    setSyncingIncremental(true);
    setErrorMsg(null);
    try {
      const res = await triggerIncrementalReindex(activeRepo.repoId, options);
      setLocalReport(res.report);
      onIncrementalReport?.(res.report, res.repo);
      const [metricsRes, cyclesRes] = await Promise.all([
        getRepoMetrics(activeRepo.repoId),
        getRepoCycles(activeRepo.repoId),
      ]);
      setMetrics(metricsRes);
      setCycles(cyclesRes);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setErrorMsg(`[${err.code}] ${err.message}`);
      } else {
        setErrorMsg(
          err instanceof Error ? err.message : 'Lỗi khi chạy Incremental Re-index.',
        );
      }
    } finally {
      setSyncingIncremental(false);
    }
  };

  const effectiveReport = localReport ?? externalReport;

  return (
    <main className="mx-auto max-w-[1600px] space-y-5 px-3 py-4 sm:px-6 sm:py-6">
      {/* Header với 2 subtabs: Architecture Telemetry | Research Benchmark Suite */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#1F2937] bg-[#11161D] px-4 py-3.5 sm:px-5">
        <div>
          <h1 className="text-base font-semibold text-[#E6EDF3] sm:text-lg">
            Benchmark &amp; Architectural Telemetry —{' '}
            <span className="font-mono text-[#22D3EE]">{activeRepo.name}</span>
          </h1>
          <p className="mt-0.5 text-xs text-[#8B949E]">
            Theo dõi độ đo cấu trúc đồ thị, cập nhật gia tăng và bộ thí nghiệm đánh giá 2 trục.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Phân hệ Benchmark và Metrics"
          className="grid w-full grid-cols-2 gap-1 rounded-lg border border-[#1F2937] bg-[#0B0F14] p-1 sm:w-auto"
        >
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'telemetry'}
            onClick={() => setSubTab('telemetry')}
            className={`wb-interactive inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-md px-3 text-xs font-medium focus-visible:outline-2 focus-visible:outline-[#22D3EE] ${
              subTab === 'telemetry'
                ? 'bg-[#22D3EE] font-semibold text-[#0B0F14]'
                : 'text-[#8B949E] hover:text-[#E6EDF3]'
            }`}
          >
            <Activity className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Architecture Telemetry</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'benchmark'}
            onClick={() => setSubTab('benchmark')}
            className={`wb-interactive inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-md px-3 text-xs font-medium focus-visible:outline-2 focus-visible:outline-[#22D3EE] ${
              subTab === 'benchmark'
                ? 'bg-[#22D3EE] font-semibold text-[#0B0F14]'
                : 'text-[#8B949E] hover:text-[#E6EDF3]'
            }`}
          >
            <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Research Benchmark Suite</span>
          </button>
        </div>
      </div>

      {errorMsg ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-[#F43F5E]/40 bg-[#F43F5E]/10 px-4 py-3 text-xs text-[#FDA4AF]"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#F43F5E]" />
          <span>{errorMsg}</span>
        </div>
      ) : null}

      {subTab === 'telemetry' ? (
        loading && !metrics ? (
          <div className="flex min-h-[360px] items-center justify-center gap-2.5 text-sm text-[#8B949E]">
            <Loader2 className="h-5 w-5 animate-spin text-[#22D3EE]" />
            <span>Đang tổng hợp độ đo kiến trúc từ SQLite...</span>
          </div>
        ) : metrics ? (
          <ArchitectureTelemetryTab
            activeRepo={activeRepo}
            metrics={metrics}
            cycles={cycles}
            exporting={exporting}
            syncingIncremental={syncingIncremental}
            latestIncrementalReport={effectiveReport}
            onExport={(fmt) => void handleExport(fmt)}
            onTriggerIncremental={(opts) => void handleTriggerIncremental(opts)}
            onInspectNode={onInspectNode}
            onInspectCycle={onInspectCycle}
          />
        ) : null
      ) : (
        <ResearchBenchmarkTab repoId={activeRepo.repoId} repoName={activeRepo.name} />
      )}
    </main>
  );
}
