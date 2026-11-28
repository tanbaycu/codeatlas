import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Loader2,
  MessageSquareCode,
  Sparkles,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { ApiRequestError, runRetrievalQuery } from '../../api/client.js';
import {
  RETRIEVAL_MODE_ORDER,
  type EmbeddingProviderId,
  type RetrievalMode,
  type RetrievalQueryResponse,
} from '../../types/codeatlas.js';

interface GraphRagSynthesisDrawerProps {
  repoId: string;
  query: string;
  topK: number;
  graphAlpha: number;
  maxHops: number;
  embeddingProvider: EmbeddingProviderId;
  embeddingModel: string;
  embeddingApiKey: string;
  embeddingApiBaseUrl: string;
  onInspectNode: (nodeId: string) => void;
}

export function GraphRagSynthesisDrawer({
  repoId,
  query,
  topK,
  graphAlpha,
  maxHops,
  embeddingProvider,
  embeddingModel,
  embeddingApiKey,
  embeddingApiBaseUrl,
  onInspectNode,
}: GraphRagSynthesisDrawerProps) {
  const [open, setOpen] = useState(false);
  const [llmProvider, setLlmProvider] = useState<'gemini' | 'openai'>('gemini');
  const [llmApiKey, setLlmApiKey] = useState('');
  const [llmModel, setLlmModel] = useState('');
  const [mode, setMode] = useState<RetrievalMode>('graph-augmented');
  const [synthesizing, setSynthesizing] = useState(false);
  const [errorBanner, setErrorBanner] = useState<{ code: string; message: string } | null>(
    null,
  );
  const [response, setResponse] = useState<RetrievalQueryResponse | null>(null);

  const handleSynthesize = async (event: FormEvent) => {
    event.preventDefault();
    setErrorBanner(null);

    if (!query.trim()) {
      setErrorBanner({
        code: 'VALIDATION_ERROR',
        message: 'Vui lòng nhập truy vấn ở khung Ablation phía trên.',
      });
      return;
    }
    if (!llmApiKey.trim()) {
      setErrorBanner({
        code: 'MISSING_API_KEY',
        message: 'Nhập API Key của Gemini hoặc OpenAI (chỉ giữ trong RAM) để chạy tổng hợp GraphRAG.',
      });
      return;
    }

    setSynthesizing(true);
    try {
      const res = await runRetrievalQuery(repoId, {
        query: query.trim(),
        mode,
        topK,
        provider: embeddingProvider,
        model: embeddingModel.trim() || undefined,
        apiKey: embeddingApiKey.trim() || undefined,
        apiBaseUrl: embeddingApiBaseUrl.trim() || undefined,
        graphAlpha,
        maxHops,
        synthesize: {
          provider: llmProvider,
          apiKey: llmApiKey.trim(),
          model: llmModel.trim() || undefined,
        },
      });
      setResponse(res);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setErrorBanner({ code: err.code, message: err.message });
      } else {
        setErrorBanner({
          code: 'SYNTHESIS_ERROR',
          message: err instanceof Error ? err.message : 'Lỗi tổng hợp GraphRAG.',
        });
      }
    } finally {
      setSynthesizing(false);
    }
  };

  return (
    <section
      aria-label="GraphRAG Synthesis tùy chọn BYOK"
      className="rounded-xl border border-[#1F2937] bg-[#11161D] overflow-hidden"
    >
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className="flex min-h-[48px] w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-[#161D27] focus-visible:outline-2 focus-visible:outline-[#22D3EE] sm:px-5"
      >
        <div className="flex flex-wrap items-center gap-2">
          <MessageSquareCode className="h-4 w-4 text-[#22D3EE]" aria-hidden="true" />
          <span className="text-sm font-semibold text-[#E6EDF3]">
            GraphRAG Synthesis (Tùy chọn BYOK LLM)
          </span>
          <span className="rounded border border-[#1F2937] bg-[#161D27] px-2 py-0.5 font-mono text-[10px] text-[#8B949E]">
            In-memory key · Không lưu đĩa
          </span>
        </div>
        {open ? (
          <ChevronUp className="h-4 w-4 shrink-0 text-[#8B949E]" />
        ) : (
          <ChevronDown className="h-4 w-4 shrink-0 text-[#8B949E]" />
        )}
      </button>

      {open ? (
        <div className="space-y-4 border-t border-[#1F2937] p-4 sm:p-5">
          <form onSubmit={handleSynthesize} className="grid gap-3 md:grid-cols-12 md:items-end">
            <div className="md:col-span-2">
              <label
                htmlFor="graphrag-llm-provider"
                className="mb-1 block text-xs font-medium text-[#E6EDF3]"
              >
                LLM Provider
              </label>
              <select
                id="graphrag-llm-provider"
                value={llmProvider}
                onChange={(e) => setLlmProvider(e.target.value as 'gemini' | 'openai')}
                className="min-h-[40px] w-full rounded-md border border-[#1F2937] bg-[#0B0F14] px-2.5 text-xs text-[#E6EDF3] focus-visible:border-[#22D3EE] focus-visible:outline-none"
              >
                <option value="gemini">Gemini</option>
                <option value="openai">OpenAI</option>
              </select>
            </div>

            <div className="md:col-span-3">
              <label
                htmlFor="graphrag-retrieval-mode"
                className="mb-1 block text-xs font-medium text-[#E6EDF3]"
              >
                Retrieval Mode
              </label>
              <select
                id="graphrag-retrieval-mode"
                value={mode}
                onChange={(e) => setMode(e.target.value as RetrievalMode)}
                className="min-h-[40px] w-full rounded-md border border-[#1F2937] bg-[#0B0F14] px-2.5 text-xs text-[#E6EDF3] focus-visible:border-[#22D3EE] focus-visible:outline-none"
              >
                {RETRIEVAL_MODE_ORDER.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <label
                htmlFor="graphrag-model-input"
                className="mb-1 block text-xs font-medium text-[#E6EDF3]"
              >
                Model (tùy chọn)
              </label>
              <input
                id="graphrag-model-input"
                type="text"
                value={llmModel}
                onChange={(e) => setLlmModel(e.target.value)}
                placeholder={llmProvider === 'gemini' ? 'gemini-2.5-flash' : 'gpt-4o-mini'}
                className="min-h-[40px] w-full rounded-md border border-[#1F2937] bg-[#0B0F14] px-2.5 font-mono text-xs text-[#E6EDF3] placeholder:text-[#6E7681] focus-visible:border-[#22D3EE] focus-visible:outline-none"
              />
            </div>

            <div className="md:col-span-3">
              <label
                htmlFor="graphrag-apikey-input"
                className="mb-1 block text-xs font-medium text-[#E6EDF3]"
              >
                BYOK API Key (RAM only)
              </label>
              <input
                id="graphrag-apikey-input"
                type="password"
                autoComplete="off"
                value={llmApiKey}
                onChange={(e) => setLlmApiKey(e.target.value)}
                placeholder="Dán API Key để tổng hợp..."
                className="min-h-[40px] w-full rounded-md border border-[#1F2937] bg-[#0B0F14] px-2.5 font-mono text-xs text-[#E6EDF3] placeholder:text-[#6E7681] focus-visible:border-[#22D3EE] focus-visible:outline-none"
              />
            </div>

            <div className="md:col-span-2">
              <button
                type="submit"
                disabled={synthesizing}
                className="wb-interactive inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-md bg-[#10B981] px-3 text-xs font-semibold text-[#0B0F14] hover:bg-[#34D399] focus-visible:outline-2 focus-visible:outline-[#10B981] disabled:opacity-60"
              >
                {synthesizing ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Đang sinh...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Tổng hợp</span>
                  </>
                )}
              </button>
            </div>
          </form>

          {errorBanner ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-[#F43F5E]/40 bg-[#F43F5E]/10 px-3 py-2.5 text-xs text-[#FDA4AF]"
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

          {response?.synthesis ? (
            <div className="space-y-3 rounded-lg border border-[#10B981]/30 bg-[#0B0F14] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1F2937] pb-2">
                <span className="font-mono text-xs font-semibold text-[#10B981]">
                  {response.synthesis.provider} · {response.synthesis.model}
                </span>
                <span className="font-mono text-[11px] text-[#8B949E] tabular-nums">
                  {response.synthesis.latencyMs.toFixed(1)} ms
                </span>
              </div>
              <div className="whitespace-pre-wrap text-xs leading-relaxed text-[#E6EDF3] sm:text-sm">
                {response.synthesis.answer}
              </div>

              {response.synthesis.citations.length > 0 ? (
                <div className="border-t border-[#1F2937] pt-2.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#8B949E]">
                    Trích dẫn mã nguồn ({response.synthesis.citations.length})
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {response.synthesis.citations.map((cite, idx) => (
                      <button
                        key={`${cite.nodeId}-${idx}`}
                        type="button"
                        onClick={() => onInspectNode(cite.nodeId)}
                        className="wb-interactive inline-flex items-center gap-1.5 rounded border border-[#22D3EE]/35 bg-[#161D27] px-2.5 py-1 font-mono text-[11px] text-[#22D3EE] hover:border-[#22D3EE] tabular-nums"
                      >
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        <span>
                          {cite.filePath}
                          {typeof cite.startLine === 'number'
                            ? `:${cite.startLine}${typeof cite.endLine === 'number' ? `-${cite.endLine}` : ''}`
                            : ''}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
