import { Loader2, Play, Search, SlidersHorizontal } from 'lucide-react';
import type { FormEvent } from 'react';

interface AblationControlsPanelProps {
  query: string;
  topK: number;
  graphAlpha: number;
  maxHops: number;
  tokenBudget: string;
  running: boolean;
  disabled: boolean;
  onChangeQuery: (query: string) => void;
  onChangeTopK: (topK: number) => void;
  onChangeGraphAlpha: (alpha: number) => void;
  onChangeMaxHops: (hops: number) => void;
  onChangeTokenBudget: (budget: string) => void;
  onRunAblation: () => void;
}

const SAMPLE_QUERIES = [
  'UserRecord audit summary workflow',
  'circular dependency stepA stepB ping_x',
  'PipelineWorker BaseWorker helper format',
  'Tarjan SCC cycle detection PageRank',
];

export function AblationControlsPanel({
  query,
  topK,
  graphAlpha,
  maxHops,
  tokenBudget,
  running,
  disabled,
  onChangeQuery,
  onChangeTopK,
  onChangeGraphAlpha,
  onChangeMaxHops,
  onChangeTokenBudget,
  onRunAblation,
}: AblationControlsPanelProps) {
  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!disabled && query.trim()) {
      onRunAblation();
    }
  };

  return (
    <section
      aria-label="Truy vấn và siêu tham số Ablation"
      className="rounded-xl border border-[#1F2937] bg-[#11161D] p-4 sm:p-5"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="ablation-query-input"
              className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#8B949E]"
            >
              <Search className="h-3.5 w-3.5 text-[#22D3EE]" aria-hidden="true" />
              <span>Truy vấn Ablation (Natural Language hoặc Identifier)</span>
            </label>
          </div>

          <div className="mt-2 flex flex-col gap-2 sm:flex-row">
            <input
              id="ablation-query-input"
              type="text"
              value={query}
              onChange={(e) => onChangeQuery(e.target.value)}
              disabled={running}
              placeholder="Ví dụ: UserRecord audit summary hoặc PipelineWorker helper..."
              className="min-h-[44px] flex-1 rounded-md border border-[#1F2937] bg-[#0B0F14] px-3.5 py-2 font-mono text-xs text-[#E6EDF3] placeholder:text-[#6E7681] focus-visible:border-[#22D3EE] focus-visible:outline-none sm:text-sm"
            />
            <button
              type="submit"
              disabled={running || disabled || !query.trim()}
              className="wb-interactive inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-md bg-[#22D3EE] px-4 py-2 text-xs font-semibold text-[#0B0F14] hover:bg-[#67E8F9] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#22D3EE] disabled:cursor-not-allowed disabled:opacity-60 sm:text-sm"
            >
              {running ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Đang chạy 4 chế độ...</span>
                </>
              ) : (
                <>
                  <Play className="h-4 w-4" aria-hidden="true" />
                  <span>Chạy Ablation 4 Chế độ</span>
                </>
              )}
            </button>
          </div>

          {/* Sample query chips */}
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-[#8B949E]">Mẫu truy vấn:</span>
            {SAMPLE_QUERIES.map((sample) => (
              <button
                key={sample}
                type="button"
                disabled={running}
                onClick={() => onChangeQuery(sample)}
                className="wb-interactive rounded border border-[#1F2937] bg-[#161D27] px-2.5 py-1 font-mono text-[11px] text-[#8B949E] hover:border-[#22D3EE]/50 hover:text-[#E6EDF3] focus-visible:outline-2 focus-visible:outline-[#22D3EE]"
              >
                {sample}
              </button>
            ))}
          </div>
        </div>

        {/* Parameter controls */}
        <div className="grid gap-3 border-t border-[#1F2937] pt-3.5 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg border border-[#1F2937] bg-[#161D27] p-3">
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="ablation-topk-slider" className="font-medium text-[#E6EDF3]">
                topK
              </label>
              <span className="rounded bg-[#0B0F14] px-2 py-0.5 font-mono text-xs text-[#22D3EE] tabular-nums">
                {topK} hits
              </span>
            </div>
            <input
              id="ablation-topk-slider"
              type="range"
              min={5}
              max={20}
              step={1}
              value={topK}
              onChange={(e) => onChangeTopK(Number(e.target.value))}
              className="mt-2 w-full accent-[#22D3EE]"
            />
          </div>

          <div className="rounded-lg border border-[#1F2937] bg-[#161D27] p-3">
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="ablation-alpha-slider" className="font-medium text-[#E6EDF3]">
                graphAlpha (PPR weight)
              </label>
              <span className="rounded bg-[#0B0F14] px-2 py-0.5 font-mono text-xs text-[#10B981] tabular-nums">
                {graphAlpha.toFixed(2)}
              </span>
            </div>
            <input
              id="ablation-alpha-slider"
              type="range"
              min={0}
              max={0.8}
              step={0.05}
              value={graphAlpha}
              onChange={(e) => onChangeGraphAlpha(Number(e.target.value))}
              className="mt-2 w-full accent-[#10B981]"
            />
          </div>

          <div className="rounded-lg border border-[#1F2937] bg-[#161D27] p-3">
            <span className="flex items-center gap-1.5 text-xs font-medium text-[#E6EDF3]">
              <SlidersHorizontal className="h-3.5 w-3.5 text-[#F59E0B]" aria-hidden="true" />
              <span>maxHops (K-Hop BFS)</span>
            </span>
            <div className="mt-2 grid grid-cols-3 gap-1 rounded border border-[#1F2937] bg-[#0B0F14] p-0.5">
              {[1, 2, 3].map((hop) => (
                <button
                  key={hop}
                  type="button"
                  aria-pressed={maxHops === hop}
                  onClick={() => onChangeMaxHops(hop)}
                  className={`wb-interactive min-h-[30px] rounded font-mono text-xs tabular-nums focus-visible:outline-2 focus-visible:outline-[#22D3EE] ${
                    maxHops === hop
                      ? 'bg-[#F59E0B] font-semibold text-[#0B0F14]'
                      : 'text-[#8B949E] hover:text-[#E6EDF3]'
                  }`}
                >
                  {hop} hop
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-lg border border-[#1F2937] bg-[#161D27] p-3">
            <label
              htmlFor="ablation-token-budget"
              className="block text-xs font-medium text-[#E6EDF3]"
            >
              tokenBudget (tùy chọn)
            </label>
            <input
              id="ablation-token-budget"
              type="number"
              min={200}
              max={64000}
              step={100}
              value={tokenBudget}
              onChange={(e) => onChangeTokenBudget(e.target.value)}
              placeholder="Không giới hạn (vd: 2400)"
              className="mt-1.5 min-h-[34px] w-full rounded border border-[#1F2937] bg-[#0B0F14] px-2.5 font-mono text-xs text-[#E6EDF3] placeholder:text-[#6E7681] tabular-nums focus-visible:border-[#22D3EE] focus-visible:outline-none"
            />
          </div>
        </div>
      </form>
    </section>
  );
}
