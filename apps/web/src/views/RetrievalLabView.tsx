import { AlertTriangle, FlaskConical, Plus } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  ApiRequestError,
  buildRetrievalIndex,
  getRetrievalProviders,
  getRetrievalStatus,
  runRetrievalAblation,
} from '../api/client.js';
import { AblationComparisonGrid } from '../components/retrieval/AblationComparisonGrid.js';
import { AblationControlsPanel } from '../components/retrieval/AblationControlsPanel.js';
import { GraphRagSynthesisDrawer } from '../components/retrieval/GraphRagSynthesisDrawer.js';
import { OverlapAndGraphPanel } from '../components/retrieval/OverlapAndGraphPanel.js';
import { RetrievalIndexBar } from '../components/retrieval/RetrievalIndexBar.js';
import type {
  AblationQueryResponse,
  EmbeddingProviderId,
  EmbeddingProviderInfo,
  RepoListItem,
  RetrievalIndexMeta,
} from '../types/codeatlas.js';

interface RetrievalLabViewProps {
  activeRepo: RepoListItem | null;
  onInspectNode?: (nodeId: string) => void;
  onSimulateImpact?: (nodeId: string) => void;
  onOpenIndexModal?: () => void;
}

export function RetrievalLabView({
  activeRepo,
  onInspectNode,
  onSimulateImpact,
  onOpenIndexModal,
}: RetrievalLabViewProps) {
  const [availableProviders, setAvailableProviders] = useState<EmbeddingProviderInfo[]>([]);
  const [ready, setReady] = useState(false);
  const [indexMeta, setIndexMeta] = useState<RetrievalIndexMeta | undefined>(undefined);
  const [loadingStatus, setLoadingStatus] = useState(false);

  // State provider & BYOK giữ thuần trong RAM (không lưu localStorage)
  const [selectedProvider, setSelectedProvider] = useState<EmbeddingProviderId>('local-onnx');
  const [modelOverride, setModelOverride] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [apiBaseUrl, setApiBaseUrl] = useState('');
  const [forceRebuild, setForceRebuild] = useState(false);

  const [buildingIndex, setBuildingIndex] = useState(false);
  const [indexError, setIndexError] = useState<{ code: string; message: string } | null>(null);

  // Tham số truy vấn Ablation
  const [query, setQuery] = useState('UserRecord audit summary workflow');
  const [topK, setTopK] = useState(10);
  const [graphAlpha, setGraphAlpha] = useState(0.35);
  const [maxHops, setMaxHops] = useState(2);
  const [tokenBudget, setTokenBudget] = useState('');

  const [runningAblation, setRunningAblation] = useState(false);
  const [ablationError, setAblationError] = useState<{ code: string; message: string } | null>(
    null,
  );
  const [ablationResponse, setAblationResponse] = useState<AblationQueryResponse | null>(null);
  const [selectedHitNodeId, setSelectedHitNodeId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getRetrievalProviders()
      .then((res) => {
        if (!cancelled) setAvailableProviders(res.providers);
      })
      .catch(() => {
        if (!cancelled) setAvailableProviders([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!activeRepo) {
      setReady(false);
      setIndexMeta(undefined);
      setAblationResponse(null);
      setSelectedHitNodeId(null);
      return;
    }

    let cancelled = false;
    setLoadingStatus(true);
    setIndexError(null);
    setAblationError(null);
    setAblationResponse(null);
    setSelectedHitNodeId(null);

    getRetrievalStatus(activeRepo.repoId)
      .then((res) => {
        if (cancelled) return;
        setReady(res.ready);
        setIndexMeta(res.indexMeta);
        if (res.availableProviders.length > 0) {
          setAvailableProviders(res.availableProviders);
        }
        if (res.indexMeta?.providerId) {
          setSelectedProvider(res.indexMeta.providerId);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiRequestError) {
          setIndexError({ code: err.code, message: err.message });
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingStatus(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeRepo]);

  const handleBuildIndex = useCallback(
    async (overrideProvider?: EmbeddingProviderId) => {
      if (!activeRepo) return;
      const providerToUse = overrideProvider ?? selectedProvider;
      setBuildingIndex(true);
      setIndexError(null);
      try {
        const res = await buildRetrievalIndex(activeRepo.repoId, {
          provider: providerToUse,
          model: modelOverride.trim() || undefined,
          apiKey: apiKey.trim() || undefined,
          apiBaseUrl: apiBaseUrl.trim() || undefined,
          forceRebuild,
        });
        setReady(true);
        setIndexMeta(res.indexMeta);
        setSelectedProvider(res.indexMeta.providerId);
      } catch (err) {
        if (err instanceof ApiRequestError) {
          setIndexError({ code: err.code, message: err.message });
        } else {
          setIndexError({
            code: 'INDEX_BUILD_ERROR',
            message: err instanceof Error ? err.message : 'Không thể dựng chỉ mục retrieval.',
          });
        }
      } finally {
        setBuildingIndex(false);
      }
    },
    [activeRepo, selectedProvider, modelOverride, apiKey, apiBaseUrl, forceRebuild],
  );

  const handleRunAblation = useCallback(async () => {
    if (!activeRepo || !query.trim()) return;
    setRunningAblation(true);
    setAblationError(null);
    try {
      const parsedBudget = Number(tokenBudget.trim());
      const res = await runRetrievalAblation(activeRepo.repoId, {
        query: query.trim(),
        topK,
        provider: selectedProvider,
        model: modelOverride.trim() || undefined,
        apiKey: apiKey.trim() || undefined,
        apiBaseUrl: apiBaseUrl.trim() || undefined,
        graphAlpha,
        maxHops,
        tokenBudget:
          tokenBudget.trim() && Number.isFinite(parsedBudget) && parsedBudget > 0
            ? Math.floor(parsedBudget)
            : undefined,
      });
      setAblationResponse(res);
      setReady(true);
      setIndexMeta(res.indexMeta);
      setSelectedHitNodeId(res.results['graph-augmented']?.hits[0]?.nodeId ?? null);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setAblationError({ code: err.code, message: err.message });
      } else {
        setAblationError({
          code: 'ABLATION_ERROR',
          message: err instanceof Error ? err.message : 'Lỗi chạy truy vấn ablation.',
        });
      }
    } finally {
      setRunningAblation(false);
    }
  }, [
    activeRepo,
    query,
    topK,
    selectedProvider,
    modelOverride,
    apiKey,
    apiBaseUrl,
    graphAlpha,
    maxHops,
    tokenBudget,
  ]);

  if (!activeRepo) {
    return (
      <main className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
        <section className="rounded-xl border border-[#1F2937] bg-[#11161D] p-6 text-center">
          <FlaskConical className="mx-auto h-8 w-8 text-[#22D3EE]" aria-hidden="true" />
          <h1 className="mt-3 text-base font-semibold text-[#E6EDF3] sm:text-lg">
            Chưa chọn Repository cho Retrieval Lab
          </h1>
          <p className="mt-1.5 text-sm text-[#8B949E]">
            Hãy index một repository trước để trích xuất CodeChunk và đánh giá đối chiếu 4 chế độ
            BM25, Vector HNSW, Hybrid RRF và Graph-Augmented.
          </p>
          {onOpenIndexModal ? (
            <button
              type="button"
              onClick={onOpenIndexModal}
              className="wb-interactive mt-4 inline-flex min-h-[42px] items-center gap-2 rounded-md bg-[#22D3EE] px-4 text-xs font-semibold text-[#0B0F14] hover:bg-[#67E8F9] sm:text-sm"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Index Repository</span>
            </button>
          ) : null}
        </section>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-[1760px] space-y-5 px-3 py-4 sm:px-5 sm:py-6">
      <RetrievalIndexBar
        ready={ready}
        indexMeta={indexMeta}
        availableProviders={availableProviders}
        selectedProvider={selectedProvider}
        modelOverride={modelOverride}
        apiKey={apiKey}
        apiBaseUrl={apiBaseUrl}
        forceRebuild={forceRebuild}
        loadingStatus={loadingStatus}
        buildingIndex={buildingIndex}
        errorBanner={indexError}
        onChangeProvider={setSelectedProvider}
        onChangeModel={setModelOverride}
        onChangeApiKey={setApiKey}
        onChangeApiBaseUrl={setApiBaseUrl}
        onChangeForceRebuild={setForceRebuild}
        onBuildIndex={handleBuildIndex}
      />

      <AblationControlsPanel
        query={query}
        topK={topK}
        graphAlpha={graphAlpha}
        maxHops={maxHops}
        tokenBudget={tokenBudget}
        running={runningAblation}
        disabled={buildingIndex}
        onChangeQuery={setQuery}
        onChangeTopK={setTopK}
        onChangeGraphAlpha={setGraphAlpha}
        onChangeMaxHops={setMaxHops}
        onChangeTokenBudget={setTokenBudget}
        onRunAblation={() => void handleRunAblation()}
      />

      {ablationError ? (
        <div
          role="alert"
          className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-[#F43F5E]/40 bg-[#F43F5E]/10 px-4 py-3 text-xs text-[#FDA4AF]"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#F43F5E]" />
            <div>
              <div className="font-mono text-[11px] font-semibold text-[#F43F5E]">
                {ablationError.code}
              </div>
              <div className="mt-0.5">{ablationError.message}</div>
            </div>
          </div>
          {selectedProvider !== 'hashed-ngram' ? (
            <button
              type="button"
              onClick={() => {
                setSelectedProvider('hashed-ngram');
                void handleBuildIndex('hashed-ngram');
              }}
              className="wb-interactive rounded border border-[#10B981]/50 bg-[#0B0F14] px-2.5 py-1 font-mono text-[11px] font-medium text-[#6EE7B7]"
            >
              Chuyển sang hashed-ngram
            </button>
          ) : null}
        </div>
      ) : null}

      {ablationResponse ? (
        <>
          <AblationComparisonGrid
            results={ablationResponse.results}
            selectedHitNodeId={selectedHitNodeId}
            onSelectHitNode={setSelectedHitNodeId}
            onInspectNode={(nodeId) => onInspectNode?.(nodeId)}
            onSimulateImpact={(nodeId) => onSimulateImpact?.(nodeId)}
          />

          <OverlapAndGraphPanel
            repoId={activeRepo.repoId}
            overlap={ablationResponse.overlap}
            graphOverlay={ablationResponse.graphOverlay}
            selectedHitNodeId={selectedHitNodeId}
            onSelectHitNode={setSelectedHitNodeId}
          />
        </>
      ) : null}

      <GraphRagSynthesisDrawer
        repoId={activeRepo.repoId}
        query={query}
        topK={topK}
        graphAlpha={graphAlpha}
        maxHops={maxHops}
        embeddingProvider={selectedProvider}
        embeddingModel={modelOverride}
        embeddingApiKey={apiKey}
        embeddingApiBaseUrl={apiBaseUrl}
        onInspectNode={(nodeId) => onInspectNode?.(nodeId)}
      />
    </main>
  );
}
