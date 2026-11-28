import {
  AlertTriangle,
  BarChart3,
  Download,
  History,
  Loader2,
  Play,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  ApiRequestError,
  exportBenchmarkRun,
  getBenchmarkRun,
  listBenchmarkRuns,
  runBenchmarkSuite,
  triggerBrowserDownload,
} from '../../api/client.js';
import {
  ALL_BENCHMARK_SUITES,
  BENCHMARK_SUITE_META,
  type BenchmarkExportFormat,
  type BenchmarkRunListItem,
  type BenchmarkScalePreset,
  type BenchmarkSuiteResult,
  type BenchmarkSuiteType,
  type EmbeddingProviderId,
} from '../../types/codeatlas.js';
import { AblationEvalSection } from './AblationEvalSection.js';
import { AbstractionBenchmarkSection } from './AbstractionBenchmarkSection.js';
import { CochangeAndPerfSection } from './CochangeAndPerfSection.js';
import { IncrementalSpeedupSection } from './IncrementalSpeedupSection.js';

interface ResearchBenchmarkTabProps {
  repoId: string;
  repoName: string;
}

export function ResearchBenchmarkTab({ repoId, repoName }: ResearchBenchmarkTabProps) {
  const [selectedSuites, setSelectedSuites] = useState<Set<BenchmarkSuiteType>>(
    () => new Set(ALL_BENCHMARK_SUITES),
  );
  const [provider, setProvider] = useState<'hashed-ngram' | 'local-onnx'>('hashed-ngram');
  const [scalePreset, setScalePreset] = useState<BenchmarkScalePreset>('quick');

  const [runs, setRuns] = useState<BenchmarkRunListItem[]>([]);
  const [activeRun, setActiveRun] = useState<BenchmarkSuiteResult | null>(null);
  const [loadingRuns, setLoadingRuns] = useState(false);
  const [runningBenchmark, setRunningBenchmark] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<BenchmarkExportFormat | null>(null);
  const [errorBanner, setErrorBanner] = useState<{ code: string; message: string } | null>(
    null,
  );

  const loadRunsHistory = useCallback(async () => {
    setLoadingRuns(true);
    try {
      const res = await listBenchmarkRuns();
      setRuns(res.runs);
      const preferred =
        res.runs.find((r) => r.repoId === repoId) ?? res.runs[0];
      if (preferred) {
        const detail = await getBenchmarkRun(preferred.runId);
        setActiveRun(detail.run);
      } else {
        setActiveRun(null);
      }
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setErrorBanner({ code: err.code, message: err.message });
      }
    } finally {
      setLoadingRuns(false);
    }
  }, [repoId]);

  useEffect(() => {
    void loadRunsHistory();
  }, [loadRunsHistory]);

  const handleSelectRunId = async (runId: string) => {
    if (!runId) return;
    setErrorBanner(null);
    setLoadingRuns(true);
    try {
      const detail = await getBenchmarkRun(runId);
      setActiveRun(detail.run);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setErrorBanner({ code: err.code, message: err.message });
      }
    } finally {
      setLoadingRuns(false);
    }
  };

  const toggleSuite = (suite: BenchmarkSuiteType) => {
    setSelectedSuites((prev) => {
      const next = new Set(prev);
      if (next.has(suite)) {
        if (next.size > 1) next.delete(suite);
      } else {
        next.add(suite);
      }
      return next;
    });
  };

  const handleRunBenchmark = async (quickPreset = false) => {
    setErrorBanner(null);
    setRunningBenchmark(true);
    try {
      const suitesToRun = quickPreset
        ? [...ALL_BENCHMARK_SUITES]
        : Array.from(selectedSuites);
      const res = await runBenchmarkSuite({
        repoId,
        suites: suitesToRun,
        provider: provider as EmbeddingProviderId,
        scalePreset: quickPreset ? 'quick' : scalePreset,
      });
      setActiveRun(res.run);
      const history = await listBenchmarkRuns();
      setRuns(history.runs);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setErrorBanner({ code: err.code, message: err.message });
      } else {
        setErrorBanner({
          code: 'BENCHMARK_ERROR',
          message: err instanceof Error ? err.message : 'Không thể chạy benchmark suite.',
        });
      }
    } finally {
      setRunningBenchmark(false);
    }
  };

  const handleExport = async (format: BenchmarkExportFormat) => {
    if (!activeRun) return;
    setExportingFormat(format);
    setErrorBanner(null);
    try {
      const { content, contentType, extension } = await exportBenchmarkRun(
        activeRun.runId,
        format,
      );
      triggerBrowserDownload(
        `${activeRun.runId}.${extension}`,
        content,
        contentType,
      );
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setErrorBanner({ code: err.code, message: err.message });
      } else {
        setErrorBanner({
          code: 'EXPORT_ERROR',
          message: err instanceof Error ? err.message : 'Không thể xuất kết quả benchmark.',
        });
      }
    } finally {
      setExportingFormat(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Suite Runner & History Bar */}
      <section
        aria-label="Điều khiển chạy Benchmark Suite và lịch sử phiên chạy"
        className="space-y-4 rounded-xl border border-[#1F2937] bg-[#11161D] p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-[#E6EDF3]">
              <BarChart3 className="h-4 w-4 text-[#22D3EE]" aria-hidden="true" />
              <span>
                Research Benchmark Suite — Đánh giá Thực nghiệm 2 Trục ({repoName})
              </span>
            </h2>
            <p className="mt-0.5 text-xs text-[#8B949E]">
              Chạy đối chiếu hiệu năng, tăng tốc độ incremental, Git Co-change và SWE-bench Lite
              Sample, lưu lịch sử SQLite và xuất bảng báo cáo khoa học.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { format: 'json', label: 'Export JSON', color: 'text-[#22D3EE]' },
                { format: 'csv', label: 'Export CSV', color: 'text-[#10B981]' },
                { format: 'markdown', label: 'Export Markdown', color: 'text-[#38BDF8]' },
                { format: 'latex', label: 'Export LaTeX', color: 'text-[#F59E0B]' },
              ] as const
            ).map((btn) => (
              <button
                key={btn.format}
                type="button"
                disabled={!activeRun || exportingFormat !== null}
                onClick={() => void handleExport(btn.format)}
                className="wb-interactive inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-[#1F2937] bg-[#161D27] px-3 text-xs font-medium text-[#E6EDF3] hover:border-[#334155] focus-visible:outline-2 focus-visible:outline-[#22D3EE] disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Download className={`h-3.5 w-3.5 ${btn.color}`} aria-hidden="true" />
                <span>{exportingFormat === btn.format ? 'Đang xuất...' : btn.label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Suite Checkboxes */}
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          {ALL_BENCHMARK_SUITES.map((suite) => {
            const checked = selectedSuites.has(suite);
            const meta = BENCHMARK_SUITE_META[suite];
            return (
              <label
                key={suite}
                className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 transition-colors ${
                  checked
                    ? 'border-[#22D3EE]/50 bg-[#22D3EE]/10'
                    : 'border-[#1F2937] bg-[#161D27] hover:border-[#334155]'
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={runningBenchmark}
                  onChange={() => toggleSuite(suite)}
                  className="mt-0.5 h-4 w-4 rounded border-[#1F2937] bg-[#0B0F14] accent-[#22D3EE]"
                />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[#E6EDF3]">{meta.label}</div>
                  <div className="mt-0.5 text-[11px] text-[#8B949E]">{meta.description}</div>
                </div>
              </label>
            );
          })}
        </div>

        {/* Provider, Scale, History & Run CTA */}
        <div className="grid gap-3 border-t border-[#1F2937] pt-3.5 sm:grid-cols-2 lg:grid-cols-12 lg:items-end">
          <div className="lg:col-span-3">
            <label
              htmlFor="benchmark-provider-select"
              className="mb-1 block text-xs font-medium text-[#E6EDF3]"
            >
              Embedding Provider
            </label>
            <select
              id="benchmark-provider-select"
              value={provider}
              disabled={runningBenchmark}
              onChange={(e) =>
                setProvider(e.target.value as 'hashed-ngram' | 'local-onnx')
              }
              className="min-h-[40px] w-full rounded-md border border-[#1F2937] bg-[#0B0F14] px-2.5 text-xs text-[#E6EDF3] focus-visible:border-[#22D3EE] focus-visible:outline-none"
            >
              <option value="hashed-ngram">hashed-ngram (Offline tức thì)</option>
              <option value="local-onnx">local-onnx (Xenova/all-MiniLM-L6-v2)</option>
            </select>
          </div>

          <div className="lg:col-span-2">
            <span className="mb-1 block text-xs font-medium text-[#E6EDF3]">Quy mô (Scale)</span>
            <div className="grid grid-cols-2 gap-1 rounded-md border border-[#1F2937] bg-[#0B0F14] p-0.5">
              {(['quick', 'standard'] as const).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={runningBenchmark}
                  aria-pressed={scalePreset === preset}
                  onClick={() => setScalePreset(preset)}
                  className={`wb-interactive min-h-[34px] rounded font-mono text-xs capitalize focus-visible:outline-2 focus-visible:outline-[#22D3EE] ${
                    scalePreset === preset
                      ? 'bg-[#22D3EE] font-semibold text-[#0B0F14]'
                      : 'text-[#8B949E] hover:text-[#E6EDF3]'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          <div className="lg:col-span-4">
            <label
              htmlFor="benchmark-history-select"
              className="mb-1 flex items-center gap-1.5 text-xs font-medium text-[#E6EDF3]"
            >
              <History className="h-3.5 w-3.5 text-[#8B949E]" aria-hidden="true" />
              <span>Lịch sử Benchmark Runs ({runs.length})</span>
            </label>
            <select
              id="benchmark-history-select"
              value={activeRun?.runId ?? ''}
              disabled={loadingRuns || runs.length === 0}
              onChange={(e) => void handleSelectRunId(e.target.value)}
              className="min-h-[40px] w-full rounded-md border border-[#1F2937] bg-[#0B0F14] px-2.5 font-mono text-xs text-[#E6EDF3] focus-visible:border-[#22D3EE] focus-visible:outline-none disabled:opacity-50"
            >
              {runs.length === 0 ? (
                <option value="">Chưa có phiên benchmark nào trong SQLite</option>
              ) : (
                runs.map((item) => (
                  <option key={item.runId} value={item.runId}>
                    {item.repoName} · {item.providerId} · {item.scalePreset}
                    {typeof item.abstractionModularityQ === 'number'
                      ? ` · Q=${item.abstractionModularityQ.toFixed(2)}`
                      : ''}{' '}
                    · {item.totalDurationMs.toFixed(0)} ms
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="lg:col-span-3">
            <button
              type="button"
              disabled={runningBenchmark}
              onClick={() => void handleRunBenchmark(false)}
              className="wb-interactive inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-md bg-[#22D3EE] px-4 text-xs font-semibold text-[#0B0F14] hover:bg-[#67E8F9] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#22D3EE] disabled:cursor-wait disabled:opacity-70 sm:text-sm"
            >
              {runningBenchmark ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Đang chạy Benchmark...</span>
                </>
              ) : (
                <>
                  <Play className="h-4 w-4" aria-hidden="true" />
                  <span>Chạy Benchmark Suite</span>
                </>
              )}
            </button>
          </div>
        </div>

        {errorBanner ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-md border border-[#F43F5E]/40 bg-[#F43F5E]/10 px-3.5 py-2.5 text-xs text-[#FDA4AF]"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#F43F5E]" />
            <div>
              <div className="font-mono text-[11px] font-semibold text-[#F43F5E]">
                {errorBanner.code}
              </div>
              <div className="mt-0.5">{errorBanner.message}</div>
            </div>
          </div>
        ) : null}
      </section>

      {/* Trạng thái rỗng ban đầu hoặc kết quả Benchmark */}
      {loadingRuns && !activeRun ? (
        <div className="flex min-h-[240px] items-center justify-center gap-2 text-xs text-[#8B949E]">
          <Loader2 className="h-4 w-4 animate-spin text-[#22D3EE]" />
          <span>Đang tải lịch sử benchmark từ SQLite...</span>
        </div>
      ) : !activeRun ? (
        <section className="rounded-xl border border-dashed border-[#334155] bg-[#11161D] p-8 text-center">
          <BarChart3 className="mx-auto h-8 w-8 text-[#22D3EE]" aria-hidden="true" />
          <h3 className="mt-3 text-sm font-semibold text-[#E6EDF3] sm:text-base">
            Chưa có kết quả Research Benchmark nào được lưu
          </h3>
          <p className="mx-auto mt-1.5 max-w-xl text-xs text-[#8B949E]">
            Chạy bộ kiểm định nhanh để đo Recall@5, MRR, NDCG@10, tốc độ Incremental Re-index và
            độ chính xác Git Co-change ngay trên repository hiện tại.
          </p>
          <button
            type="button"
            disabled={runningBenchmark}
            onClick={() => void handleRunBenchmark(true)}
            className="wb-interactive mt-4 inline-flex min-h-[42px] items-center gap-2 rounded-md bg-[#22D3EE] px-4 text-xs font-semibold text-[#0B0F14] hover:bg-[#67E8F9] sm:text-sm"
          >
            {runningBenchmark ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Play className="h-4 w-4" aria-hidden="true" />
            )}
            <span>Chạy Quick Benchmark ngay</span>
          </button>
        </section>
      ) : (
        <div className="space-y-5">
          {/* Tóm tắt phiên chạy đang xem */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#1F2937] bg-[#161D27] px-4 py-2.5 font-mono text-xs text-[#8B949E] tabular-nums">
            <div>
              Run ID: <span className="text-[#22D3EE]">{activeRun.runId}</span> · Repo:{' '}
              <span className="text-[#E6EDF3]">{activeRun.repoName}</span> · Provider:{' '}
              <span className="text-[#10B981]">{activeRun.providerId}</span>
            </div>
            <div>
              Tổng thời gian: <span className="text-[#E6EDF3]">{activeRun.totalDurationMs.toFixed(1)} ms</span> ·{' '}
              {new Date(activeRun.createdAt).toLocaleString('vi-VN')}
            </div>
          </div>

          {activeRun.sweBench ? (
            <AblationEvalSection
              title={`SWE-bench Lite Sample Ablation — ${activeRun.sweBench.datasetName}`}
              subtitle={`${activeRun.sweBench.casesEvaluated} cases evaluated · Provider: ${activeRun.sweBench.providerId}`}
              ablationByMode={activeRun.sweBench.ablationByMode}
              deltaVsBm25={activeRun.sweBench.deltaVsBm25}
              sweBenchCases={activeRun.sweBench.cases}
            />
          ) : null}

          {activeRun.gitCochange ? (
            <AblationEvalSection
              title={`Git Co-change Retrieval Ablation — ${activeRun.gitCochange.repoName}`}
              subtitle={`${activeRun.gitCochange.commitsEvaluated} commits evaluated (${activeRun.gitCochange.source})`}
              ablationByMode={activeRun.gitCochange.retrievalAblation}
            />
          ) : null}

          {activeRun.abstraction ? (
            <AbstractionBenchmarkSection section={activeRun.abstraction} />
          ) : null}

          {activeRun.incremental ? (
            <IncrementalSpeedupSection section={activeRun.incremental} />
          ) : null}

          <CochangeAndPerfSection
            gitCochange={activeRun.gitCochange}
            performance={activeRun.performance}
          />
        </div>
      )}
    </div>
  );
}
