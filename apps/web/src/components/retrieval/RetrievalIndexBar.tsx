import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Database,
  KeyRound,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { useState } from 'react';
import type {
  EmbeddingProviderId,
  EmbeddingProviderInfo,
  RetrievalIndexMeta,
} from '../../types/codeatlas.js';

interface RetrievalIndexBarProps {
  ready: boolean;
  indexMeta?: RetrievalIndexMeta;
  availableProviders: EmbeddingProviderInfo[];
  selectedProvider: EmbeddingProviderId;
  modelOverride: string;
  apiKey: string;
  apiBaseUrl: string;
  forceRebuild: boolean;
  loadingStatus: boolean;
  buildingIndex: boolean;
  errorBanner: { code: string; message: string } | null;
  onChangeProvider: (provider: EmbeddingProviderId) => void;
  onChangeModel: (model: string) => void;
  onChangeApiKey: (apiKey: string) => void;
  onChangeApiBaseUrl: (url: string) => void;
  onChangeForceRebuild: (force: boolean) => void;
  onBuildIndex: (overrideProvider?: EmbeddingProviderId) => void;
}

export function RetrievalIndexBar({
  ready,
  indexMeta,
  availableProviders,
  selectedProvider,
  modelOverride,
  apiKey,
  apiBaseUrl,
  forceRebuild,
  loadingStatus,
  buildingIndex,
  errorBanner,
  onChangeProvider,
  onChangeModel,
  onChangeApiKey,
  onChangeApiBaseUrl,
  onChangeForceRebuild,
  onBuildIndex,
}: RetrievalIndexBarProps) {
  const [byokOpen, setByokOpen] = useState(false);
  const currentProviderInfo = availableProviders.find((p) => p.id === selectedProvider);
  const needsByok = Boolean(currentProviderInfo?.requiresApiKey);

  return (
    <section
      aria-label="Trạng thái Chỉ mục Retrieval và Embedding Provider"
      className="rounded-xl border border-[#1F2937] bg-[#11161D] p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded border border-[#22D3EE]/35 bg-[#22D3EE]/10 px-2.5 py-0.5 font-mono text-[11px] font-medium text-[#22D3EE]">
              <Database className="h-3.5 w-3.5" aria-hidden="true" />
              <span>RETRIEVAL INDEX STATUS</span>
            </span>
            {loadingStatus ? (
              <span className="inline-flex items-center gap-1 text-xs text-[#8B949E]">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#22D3EE]" />
                <span>Đang kiểm tra trạng thái...</span>
              </span>
            ) : ready && indexMeta ? (
              <span className="inline-flex items-center gap-1 rounded border border-[#10B981]/35 bg-[#10B981]/10 px-2 py-0.5 font-mono text-[11px] text-[#6EE7B7]">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Ready</span>
              </span>
            ) : (
              <span className="rounded border border-[#F59E0B]/35 bg-[#F59E0B]/10 px-2 py-0.5 font-mono text-[11px] text-[#FCD34D]">
                Chưa dựng chỉ mục
              </span>
            )}
          </div>
          <h1 className="mt-2 text-base font-semibold tracking-tight text-[#E6EDF3] sm:text-lg">
            Retrieval Ablation Lab — BM25, HNSW Vector, Hybrid RRF &amp; Graph-Augmented
          </h1>
        </div>

        <button
          type="button"
          disabled={buildingIndex}
          onClick={() => onBuildIndex()}
          className="wb-interactive inline-flex min-h-[42px] shrink-0 items-center gap-2 rounded-md bg-[#22D3EE] px-4 py-2 text-xs font-semibold text-[#0B0F14] hover:bg-[#67E8F9] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#22D3EE] disabled:cursor-wait disabled:opacity-70 sm:text-sm"
        >
          {buildingIndex ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Đang lập chỉ mục...</span>
            </>
          ) : (
            <>
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              <span>Build / Rebuild Retrieval Index</span>
            </>
          )}
        </button>
      </div>

      {/* Thẻ thông số chỉ mục thực tế khi Ready */}
      {indexMeta ? (
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-lg border border-[#1F2937] bg-[#161D27] p-2.5">
            <div className="text-[10px] uppercase tracking-wider text-[#8B949E]">Chunks</div>
            <div className="mt-1 font-mono text-sm font-semibold text-[#22D3EE] tabular-nums">
              {indexMeta.chunkCount}
            </div>
          </div>
          <div className="rounded-lg border border-[#1F2937] bg-[#161D27] p-2.5">
            <div className="text-[10px] uppercase tracking-wider text-[#8B949E]">Provider</div>
            <div className="mt-1 truncate font-mono text-xs font-semibold text-[#E6EDF3]">
              {indexMeta.providerId}
            </div>
          </div>
          <div className="rounded-lg border border-[#1F2937] bg-[#161D27] p-2.5">
            <div className="text-[10px] uppercase tracking-wider text-[#8B949E]">Model</div>
            <div
              className="mt-1 truncate font-mono text-xs text-[#E6EDF3]"
              title={indexMeta.modelId}
            >
              {indexMeta.modelId}
            </div>
          </div>
          <div className="rounded-lg border border-[#1F2937] bg-[#161D27] p-2.5">
            <div className="text-[10px] uppercase tracking-wider text-[#8B949E]">Dimensions</div>
            <div className="mt-1 font-mono text-sm font-semibold text-[#38BDF8] tabular-nums">
              {indexMeta.dimensions}d
            </div>
          </div>
          <div className="rounded-lg border border-[#1F2937] bg-[#161D27] p-2.5">
            <div className="text-[10px] uppercase tracking-wider text-[#8B949E]">
              Cache Hit / Miss
            </div>
            <div className="mt-1 font-mono text-sm font-semibold text-[#10B981] tabular-nums">
              {indexMeta.cacheHits} <span className="text-[#8B949E]">/</span>{' '}
              <span className="text-[#F59E0B]">{indexMeta.cacheMisses}</span>
            </div>
          </div>
          <div className="rounded-lg border border-[#1F2937] bg-[#161D27] p-2.5">
            <div className="text-[10px] uppercase tracking-wider text-[#8B949E]">Build Total</div>
            <div className="mt-1 font-mono text-sm font-semibold text-[#E6EDF3] tabular-nums">
              {indexMeta.timingsMs.total.toFixed(1)} ms
            </div>
          </div>
        </div>
      ) : null}

      {indexMeta ? (
        <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-[#8B949E] tabular-nums">
          <span>chunkExtract: {indexMeta.timingsMs.chunkExtract.toFixed(1)} ms</span>
          <span>bm25Build: {indexMeta.timingsMs.bm25Build.toFixed(1)} ms</span>
          <span>embed: {indexMeta.timingsMs.embed.toFixed(1)} ms</span>
          <span>hnswBuild: {indexMeta.timingsMs.hnswBuild.toFixed(1)} ms</span>
          <span>persist: {indexMeta.timingsMs.persist.toFixed(1)} ms</span>
        </div>
      ) : null}

      {/* Cấu hình Embedding Provider */}
      <div className="mt-4 grid gap-3 border-t border-[#1F2937] pt-4 md:grid-cols-12 md:items-end">
        <div className="md:col-span-5">
          <label
            htmlFor="embedding-provider-select"
            className="mb-1.5 block text-xs font-medium text-[#E6EDF3]"
          >
            Embedding Provider
          </label>
          <select
            id="embedding-provider-select"
            value={selectedProvider}
            disabled={buildingIndex}
            onChange={(e) => onChangeProvider(e.target.value as EmbeddingProviderId)}
            className="min-h-[40px] w-full rounded-md border border-[#1F2937] bg-[#0B0F14] px-3 py-1.5 text-xs text-[#E6EDF3] focus-visible:border-[#22D3EE] focus-visible:outline-none sm:text-sm"
          >
            {availableProviders.length === 0 ? (
              <>
                <option value="local-onnx">local-onnx (Offline ONNX)</option>
                <option value="hashed-ngram">hashed-ngram (Zero-network Offline)</option>
                <option value="openai">openai (OpenAI Embeddings API)</option>
                <option value="gemini">gemini (Gemini Embeddings API)</option>
              </>
            ) : (
              availableProviders.map((provider) => (
                <option key={provider.id} value={provider.id}>
                  {provider.label} — {provider.defaultModel} ({provider.dimensions}d)
                </option>
              ))
            )}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-3 md:col-span-7 md:justify-between">
          <label className="flex min-h-[40px] cursor-pointer items-center gap-2 text-xs text-[#8B949E]">
            <input
              type="checkbox"
              checked={forceRebuild}
              onChange={(e) => onChangeForceRebuild(e.target.checked)}
              disabled={buildingIndex}
              className="h-4 w-4 rounded border-[#1F2937] bg-[#0B0F14] accent-[#22D3EE]"
            />
            <span>Force Rebuild (tái tạo BM25 + HNSW)</span>
          </label>

          <button
            type="button"
            onClick={() => setByokOpen((prev) => !prev)}
            aria-expanded={byokOpen || needsByok}
            className="wb-interactive inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-[#1F2937] bg-[#161D27] px-3 text-xs font-medium text-[#E6EDF3] hover:border-[#22D3EE]/50 focus-visible:outline-2 focus-visible:outline-[#22D3EE]"
          >
            <KeyRound className="h-3.5 w-3.5 text-[#F59E0B]" aria-hidden="true" />
            <span>Cấu hình Model / BYOK Key</span>
            {byokOpen || needsByok ? (
              <ChevronUp className="h-3.5 w-3.5 text-[#8B949E]" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 text-[#8B949E]" />
            )}
          </button>
        </div>
      </div>

      {currentProviderInfo ? (
        <p className="mt-2 text-xs text-[#8B949E]">
          {currentProviderInfo.note}{' '}
          {currentProviderInfo.offlineCapable ? (
            <span className="font-mono text-[#10B981]">· Offline Capable</span>
          ) : (
            <span className="font-mono text-[#F59E0B]">· Requires Network / API Key</span>
          )}
        </p>
      ) : null}

      {/* Panel BYOK / Model Override (chỉ giữ trong state RAM, tuyệt đối không lưu localStorage) */}
      {byokOpen || needsByok ? (
        <div className="mt-3 grid gap-3 rounded-lg border border-[#1F2937] bg-[#0B0F14] p-3.5 sm:grid-cols-3">
          <div>
            <label
              htmlFor="embedding-model-input"
              className="mb-1 block text-[11px] font-medium text-[#E6EDF3]"
            >
              Model ID (tùy chọn)
            </label>
            <input
              id="embedding-model-input"
              type="text"
              value={modelOverride}
              onChange={(e) => onChangeModel(e.target.value)}
              disabled={buildingIndex}
              placeholder={currentProviderInfo?.defaultModel ?? 'Mặc định theo provider'}
              className="min-h-[38px] w-full rounded border border-[#1F2937] bg-[#11161D] px-2.5 font-mono text-xs text-[#E6EDF3] placeholder:text-[#6E7681] focus-visible:border-[#22D3EE] focus-visible:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="embedding-apikey-input"
              className="mb-1 block text-[11px] font-medium text-[#E6EDF3]"
            >
              API Key (RAM only, không lưu localStorage)
            </label>
            <input
              id="embedding-apikey-input"
              type="password"
              autoComplete="off"
              value={apiKey}
              onChange={(e) => onChangeApiKey(e.target.value)}
              disabled={buildingIndex}
              placeholder={needsByok ? 'Bắt buộc nếu chưa set env server' : 'Không cần cho offline'}
              className="min-h-[38px] w-full rounded border border-[#1F2937] bg-[#11161D] px-2.5 font-mono text-xs text-[#E6EDF3] placeholder:text-[#6E7681] focus-visible:border-[#22D3EE] focus-visible:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="embedding-baseurl-input"
              className="mb-1 block text-[11px] font-medium text-[#E6EDF3]"
            >
              API Base URL (tùy chọn)
            </label>
            <input
              id="embedding-baseurl-input"
              type="url"
              value={apiBaseUrl}
              onChange={(e) => onChangeApiBaseUrl(e.target.value)}
              disabled={buildingIndex}
              placeholder="Mặc định theo nhà cung cấp"
              className="min-h-[38px] w-full rounded border border-[#1F2937] bg-[#11161D] px-2.5 font-mono text-xs text-[#E6EDF3] placeholder:text-[#6E7681] focus-visible:border-[#22D3EE] focus-visible:outline-none"
            />
          </div>
        </div>
      ) : null}

      {errorBanner ? (
        <div
          role="alert"
          className="mt-3 flex flex-wrap items-start justify-between gap-2 rounded-lg border border-[#F43F5E]/40 bg-[#F43F5E]/10 px-3.5 py-2.5 text-xs text-[#FDA4AF]"
        >
          <div className="flex min-w-0 items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#F43F5E]" />
            <div className="min-w-0">
              <div className="font-mono text-[11px] font-semibold text-[#F43F5E]">
                {errorBanner.code}
              </div>
              <div className="mt-0.5 break-words">{errorBanner.message}</div>
            </div>
          </div>
          {selectedProvider !== 'hashed-ngram' ? (
            <button
              type="button"
              disabled={buildingIndex}
              onClick={() => {
                onChangeProvider('hashed-ngram');
                onBuildIndex('hashed-ngram');
              }}
              className="wb-interactive shrink-0 rounded border border-[#10B981]/50 bg-[#0B0F14] px-2.5 py-1.5 font-mono text-[11px] font-medium text-[#6EE7B7] hover:bg-[#10B981]/10"
            >
              Dùng fallback hashed-ngram
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
