import {
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  FileCode2,
  GitBranch,
  Sparkles,
  Zap,
} from 'lucide-react';
import { useState } from 'react';
import {
  NODE_KIND_LABELS,
  RETRIEVAL_MODE_META,
  RETRIEVAL_MODE_ORDER,
  type RetrievalHit,
  type RetrievalMode,
  type RetrievalModeResult,
} from '../../types/codeatlas.js';

interface AblationComparisonGridProps {
  results: Record<RetrievalMode, RetrievalModeResult>;
  selectedHitNodeId: string | null;
  onSelectHitNode: (nodeId: string) => void;
  onInspectNode: (nodeId: string) => void;
  onSimulateImpact: (nodeId: string) => void;
}

interface HitCardProps {
  hit: RetrievalHit;
  selected: boolean;
  onSelectHitNode: (nodeId: string) => void;
  onInspectNode: (nodeId: string) => void;
  onSimulateImpact: (nodeId: string) => void;
}

function HitCard({
  hit,
  selected,
  onSelectHitNode,
  onInspectNode,
  onSimulateImpact,
}: HitCardProps) {
  const [snippetExpanded, setSnippetExpanded] = useState(false);
  const { scoreBreakdown, expansion } = hit;

  return (
    <article
      className={`rounded-lg border p-3 transition-colors ${
        selected
          ? 'border-[#22D3EE] bg-[#22D3EE]/10'
          : 'border-[#1F2937] bg-[#161D27] hover:border-[#334155]'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <button
          type="button"
          onClick={() => onSelectHitNode(hit.nodeId)}
          className="min-w-0 flex-1 text-left focus-visible:outline-2 focus-visible:outline-[#22D3EE]"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded bg-[#0B0F14] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#22D3EE] tabular-nums">
              #{hit.rank}
            </span>
            <span className="rounded border border-[#1F2937] bg-[#0B0F14] px-1.5 py-0.5 font-mono text-[10px] text-[#8B949E]">
              {NODE_KIND_LABELS[hit.kind]}
            </span>
            {expansion?.isExpanded ? (
              <span className="inline-flex items-center gap-1 rounded border border-[#10B981]/40 bg-[#10B981]/15 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#6EE7B7] tabular-nums">
                <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                <span>Graph Discovery (+{expansion.hop} hop)</span>
              </span>
            ) : null}
          </div>

          <h4 className="mt-1.5 truncate font-mono text-xs font-semibold text-[#E6EDF3]">
            {hit.qualifiedName || hit.name}
          </h4>
        </button>

        <span className="shrink-0 rounded border border-[#1F2937] bg-[#0B0F14] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#F59E0B] tabular-nums">
          {hit.score.toFixed(4)}
        </span>
      </div>

      <div className="mt-1 truncate font-mono text-[11px] text-[#8B949E] tabular-nums">
        {hit.filePath}
        {hit.range ? `:${hit.range.start.line}-${hit.range.end.line}` : ''}
      </div>

      {/* Path chain cho node mở rộng qua đồ thị */}
      {expansion?.isExpanded && expansion.path.length > 0 ? (
        <div className="mt-2 rounded border border-[#10B981]/25 bg-[#0B0F14] px-2 py-1.5 font-mono text-[10px] text-[#6EE7B7]">
          <div className="flex flex-wrap items-center gap-1">
            <GitBranch className="h-3 w-3 shrink-0" aria-hidden="true" />
            {expansion.viaEdgeKind ? (
              <span className="rounded bg-[#10B981]/15 px-1 py-0.5 text-[9px] text-[#10B981]">
                {expansion.viaEdgeKind}
              </span>
            ) : null}
            <span className="break-all">
              {expansion.path.map((step) => step.split('#').pop() ?? step).join(' -> ')}
            </span>
          </div>
        </div>
      ) : null}

      {/* Score Breakdown */}
      <div className="mt-2 flex flex-wrap gap-1.5 font-mono text-[10px] text-[#8B949E] tabular-nums">
        {typeof scoreBreakdown.bm25Score === 'number' ? (
          <span className="rounded bg-[#0B0F14] px-1.5 py-0.5">
            BM25: {scoreBreakdown.bm25Score.toFixed(3)}
          </span>
        ) : null}
        {typeof scoreBreakdown.vectorScore === 'number' ? (
          <span className="rounded bg-[#0B0F14] px-1.5 py-0.5 text-[#38BDF8]">
            Vec: {scoreBreakdown.vectorScore.toFixed(3)}
          </span>
        ) : null}
        {typeof scoreBreakdown.rrfScore === 'number' ? (
          <span className="rounded bg-[#0B0F14] px-1.5 py-0.5 text-[#F59E0B]">
            RRF: {scoreBreakdown.rrfScore.toFixed(4)}
          </span>
        ) : null}
        {typeof scoreBreakdown.pprScore === 'number' ? (
          <span className="rounded bg-[#0B0F14] px-1.5 py-0.5 text-[#10B981]">
            PPR: {scoreBreakdown.pprScore.toFixed(4)}
          </span>
        ) : null}
      </div>

      {/* Matched Terms */}
      {hit.matchedTerms.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-1">
          {hit.matchedTerms.slice(0, 6).map((term) => (
            <span
              key={term}
              className="rounded border border-[#22D3EE]/25 bg-[#22D3EE]/10 px-1.5 py-0.5 font-mono text-[10px] text-[#22D3EE]"
            >
              {term}
            </span>
          ))}
        </div>
      ) : null}

      {/* Expandable Snippet */}
      {hit.snippet ? (
        <div className="mt-2">
          <button
            type="button"
            onClick={() => setSnippetExpanded((prev) => !prev)}
            aria-expanded={snippetExpanded}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#8B949E] hover:text-[#E6EDF3]"
          >
            {snippetExpanded ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
            <span>
              {snippetExpanded ? 'Ẩn snippet' : 'Xem snippet'} ({hit.tokenCount} tok)
            </span>
          </button>
          {snippetExpanded ? (
            <pre className="mt-1.5 max-h-44 overflow-auto rounded border border-[#1F2937] bg-[#0B0F14] p-2 font-mono text-[10px] leading-4 text-[#E6EDF3]">
              {hit.snippet}
            </pre>
          ) : null}
        </div>
      ) : null}

      {/* Nút điều hướng sang Graph Explorer và Impact Simulator */}
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-[#1F2937] pt-2">
        <button
          type="button"
          onClick={() => onInspectNode(hit.nodeId)}
          className="wb-interactive inline-flex min-h-[34px] flex-1 items-center justify-center gap-1 rounded border border-[#1F2937] bg-[#0B0F14] px-2 text-[11px] font-medium text-[#E6EDF3] hover:border-[#22D3EE]/60 focus-visible:outline-2 focus-visible:outline-[#22D3EE]"
        >
          <ExternalLink className="h-3 w-3 text-[#22D3EE]" aria-hidden="true" />
          <span>Mở trong Graph</span>
        </button>
        <button
          type="button"
          onClick={() => onSimulateImpact(hit.nodeId)}
          className="wb-interactive inline-flex min-h-[34px] flex-1 items-center justify-center gap-1 rounded border border-[#1F2937] bg-[#0B0F14] px-2 text-[11px] font-medium text-[#E6EDF3] hover:border-[#F59E0B]/60 focus-visible:outline-2 focus-visible:outline-[#22D3EE]"
        >
          <Zap className="h-3 w-3 text-[#F59E0B]" aria-hidden="true" />
          <span>Mô phỏng Tác động</span>
        </button>
      </div>
    </article>
  );
}

export function AblationComparisonGrid({
  results,
  selectedHitNodeId,
  onSelectHitNode,
  onInspectNode,
  onSimulateImpact,
}: AblationComparisonGridProps) {
  const [mobileMode, setMobileMode] = useState<RetrievalMode>('graph-augmented');

  const renderColumn = (mode: RetrievalMode, isMobileHidden: boolean) => {
    const modeResult = results[mode];
    const meta = RETRIEVAL_MODE_META[mode];

    return (
      <section
        key={mode}
        aria-label={meta.title}
        className={`${
          isMobileHidden ? 'hidden md:flex' : 'flex'
        } flex-col rounded-xl border border-[#1F2937] bg-[#11161D] overflow-hidden`}
      >
        <header className="border-b border-[#1F2937] bg-[#161D27] p-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: meta.accent }}
              />
              <h3 className="truncate text-sm font-semibold text-[#E6EDF3]">{meta.title}</h3>
            </div>
            <span className="inline-flex shrink-0 items-center gap-1 rounded bg-[#0B0F14] px-2 py-0.5 font-mono text-[11px] text-[#10B981] tabular-nums">
              <Clock className="h-3 w-3" aria-hidden="true" />
              {modeResult.latencyMs.toFixed(2)} ms
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-[#8B949E]">{meta.subtitle}</p>

          <div className="mt-2.5 grid grid-cols-3 gap-1.5 rounded border border-[#1F2937] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-[10px] text-[#8B949E] tabular-nums">
            <div>
              <span className="block text-[9px] uppercase">Hits</span>
              <span className="font-semibold text-[#E6EDF3]">{modeResult.hits.length}</span>
            </div>
            <div>
              <span className="block text-[9px] uppercase">Files</span>
              <span className="inline-flex items-center gap-1 font-semibold text-[#22D3EE]">
                <FileCode2 className="h-3 w-3" aria-hidden="true" />
                {modeResult.uniqueFilesCovered}
              </span>
            </div>
            <div>
              <span className="block text-[9px] uppercase">Tokens</span>
              <span className="font-semibold text-[#E6EDF3]">
                {modeResult.totalTokensEstimate}
              </span>
            </div>
          </div>
        </header>

        <div className="flex-1 space-y-2.5 p-3">
          {modeResult.hits.length === 0 ? (
            <div className="rounded-lg border border-[#1F2937] bg-[#0B0F14] p-4 text-center text-xs text-[#8B949E]">
              Không tìm thấy kết quả khớp trong chế độ này.
            </div>
          ) : (
            modeResult.hits.map((hit) => (
              <HitCard
                key={`${mode}-${hit.nodeId}`}
                hit={hit}
                selected={selectedHitNodeId === hit.nodeId}
                onSelectHitNode={onSelectHitNode}
                onInspectNode={onInspectNode}
                onSimulateImpact={onSimulateImpact}
              />
            ))
          )}
        </div>
      </section>
    );
  };

  return (
    <div className="space-y-3">
      {/* Selector 4 chế độ trên mobile (< md) để đảm bảo 0 overflow ở 390px */}
      <div
        role="tablist"
        aria-label="Chọn chế độ hiển thị trên thiết bị nhỏ"
        className="grid grid-cols-4 gap-1 rounded-lg border border-[#1F2937] bg-[#11161D] p-1 md:hidden"
      >
        {RETRIEVAL_MODE_ORDER.map((mode) => {
          const meta = RETRIEVAL_MODE_META[mode];
          const active = mobileMode === mode;
          return (
            <button
              key={mode}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setMobileMode(mode)}
              className={`wb-interactive min-h-[40px] rounded px-1.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-[#22D3EE] ${
                active
                  ? 'bg-[#22D3EE] font-semibold text-[#0B0F14]'
                  : 'text-[#8B949E] hover:text-[#E6EDF3]'
              }`}
            >
              {meta.shortTitle}
            </button>
          );
        })}
      </div>

      {/* Lưới 4 cột trên xl, 2 cột trên md/lg, 1 cột trên mobile */}
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {RETRIEVAL_MODE_ORDER.map((mode) =>
          renderColumn(mode, mode !== mobileMode),
        )}
      </div>
    </div>
  );
}
