import { AlertTriangle, CheckCircle2, Loader2, X } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { ApiRequestError, triggerIncrementalReindex } from './api/client.js';
import { EmptyWorkspaceCard } from './components/EmptyWorkspaceCard.js';
import { HeaderBar } from './components/HeaderBar.js';
import { IndexRepoModal } from './components/IndexRepoModal.js';
import { useWorkbenchRepos } from './hooks/useWorkbenchData.js';
import type {
  IncrementalUpdateReport,
  IndexResponse,
  WorkbenchView,
} from './types/codeatlas.js';

// Tách chunk theo chế độ xem để tối ưu bundle tải ban đầu
const GraphExplorerView = lazy(() =>
  import('./views/GraphExplorerView.js').then((m) => ({ default: m.GraphExplorerView })),
);
const ImpactSimulatorView = lazy(() =>
  import('./views/ImpactSimulatorView.js').then((m) => ({ default: m.ImpactSimulatorView })),
);
const RetrievalLabView = lazy(() =>
  import('./views/RetrievalLabView.js').then((m) => ({ default: m.RetrievalLabView })),
);
const BenchmarkMetricsView = lazy(() =>
  import('./views/BenchmarkMetricsView.js').then((m) => ({ default: m.BenchmarkMetricsView })),
);

function ViewFallback() {
  return (
    <div className="flex min-h-[calc(100vh-130px)] items-center justify-center gap-2.5 text-sm text-[#8B949E]">
      <Loader2 className="h-5 w-5 animate-spin text-[#22D3EE]" />
      <span>Đang tải module giao diện...</span>
    </div>
  );
}

export function App() {
  const {
    repos,
    activeRepo,
    activeRepoId,
    setActiveRepoId,
    loading,
    error,
    refresh,
    registerIndexedRepo,
    upsertRepoItem,
  } = useWorkbenchRepos();

  const [activeView, setActiveView] = useState<WorkbenchView>('explorer');
  const [indexModalOpen, setIndexModalOpen] = useState(false);

  const [explorerFocusNodeId, setExplorerFocusNodeId] = useState<string | null>(null);
  const [explorerFocusClusterId, setExplorerFocusClusterId] = useState<string | null>(null);
  const [impactTargetNodeId, setImpactTargetNodeId] = useState<string | null>(null);

  const [syncingIncremental, setSyncingIncremental] = useState(false);
  const [syncEpoch, setSyncEpoch] = useState(0);
  const [latestIncrementalReport, setLatestIncrementalReport] =
    useState<IncrementalUpdateReport | null>(null);
  const [syncToastVisible, setSyncToastVisible] = useState(false);
  const [syncErrorMsg, setSyncErrorMsg] = useState<string | null>(null);

  const handleIndexed = (result: IndexResponse) => {
    registerIndexedRepo(result);
    setExplorerFocusNodeId(null);
    setExplorerFocusClusterId(null);
    setImpactTargetNodeId(null);
    setLatestIncrementalReport(null);
    setSyncToastVisible(false);
    setActiveView('explorer');
  };

  const handleIncrementalSync = async () => {
    if (!activeRepoId || syncingIncremental) return;
    setSyncingIncremental(true);
    setSyncErrorMsg(null);
    try {
      const response = await triggerIncrementalReindex(activeRepoId, {
        mode: 'auto',
        updateRetrieval: true,
      });
      upsertRepoItem(response.repo);
      setLatestIncrementalReport(response.report);
      setSyncToastVisible(true);
      setSyncEpoch((prev) => prev + 1);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setSyncErrorMsg(`[${err.code}] ${err.message}`);
      } else {
        setSyncErrorMsg(err instanceof Error ? err.message : 'Incremental Sync thất bại.');
      }
    } finally {
      setSyncingIncremental(false);
    }
  };

  const handleOpenImpactForNode = (nodeId: string) => {
    setImpactTargetNodeId(nodeId);
    setActiveView('impact');
  };

  const handleInspectNodeInExplorer = (nodeId: string) => {
    setExplorerFocusClusterId(null);
    setExplorerFocusNodeId(nodeId);
    setActiveView('explorer');
  };

  const handleInspectCycleInExplorer = (clusterId: string) => {
    setExplorerFocusNodeId(null);
    setExplorerFocusClusterId(clusterId);
    setActiveView('explorer');
  };

  return (
    <div className="min-h-screen bg-[#0B0F14] text-[#E6EDF3]">
      <HeaderBar
        repos={repos}
        activeRepoId={activeRepoId}
        activeView={activeView}
        loadingRepos={loading}
        syncingIncremental={syncingIncremental}
        onSelectRepo={(repoId) => {
          setActiveRepoId(repoId);
          setExplorerFocusNodeId(null);
          setExplorerFocusClusterId(null);
          setImpactTargetNodeId(null);
          setLatestIncrementalReport(null);
          setSyncToastVisible(false);
          setSyncErrorMsg(null);
        }}
        onChangeView={setActiveView}
        onOpenIndexModal={() => setIndexModalOpen(true)}
        onRefreshRepos={() => void refresh()}
        onTriggerIncrementalSync={() => void handleIncrementalSync()}
      />

      {syncToastVisible && latestIncrementalReport ? (
        <div className="mx-auto max-w-[1600px] px-3 pt-3 sm:px-5">
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#10B981]/40 bg-[#10B981]/10 px-3.5 py-2 text-xs text-[#E6EDF3]"
          >
            <div className="flex flex-wrap items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#10B981]" aria-hidden="true" />
              <span className="font-semibold text-[#6EE7B7]">Incremental Sync hoàn tất</span>
              <span className="rounded bg-[#0B0F14] px-2 py-0.5 font-mono text-[11px] text-[#22D3EE]">
                {latestIncrementalReport.mode}
              </span>
              <span className="font-mono text-[11px] text-[#8B949E] tabular-nums">
                reparsed: {latestIncrementalReport.reparsedFiles}/{latestIncrementalReport.totalFiles}{' '}
                files · cache hit: {(latestIncrementalReport.cacheHitRate * 100).toFixed(1)}% ·{' '}
                {latestIncrementalReport.timingsMs.total.toFixed(1)} ms
              </span>
            </div>
            <button
              type="button"
              onClick={() => setSyncToastVisible(false)}
              aria-label="Đóng thông báo Incremental Sync"
              className="rounded p-1 text-[#8B949E] hover:text-[#E6EDF3]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      ) : null}

      {syncErrorMsg ? (
        <div className="mx-auto max-w-[1600px] px-3 pt-3 sm:px-5">
          <div
            role="alert"
            className="flex items-center justify-between gap-2 rounded-lg border border-[#F43F5E]/40 bg-[#F43F5E]/10 px-3.5 py-2 text-xs text-[#FDA4AF]"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-[#F43F5E]" />
              <span>{syncErrorMsg}</span>
            </div>
            <button
              type="button"
              onClick={() => setSyncErrorMsg(null)}
              aria-label="Đóng cảnh báo Incremental Sync"
              className="rounded p-1 text-[#FDA4AF] hover:text-[#E6EDF3]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      ) : null}

      {error ? (
        <div className="mx-auto max-w-4xl px-4 pt-4">
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-lg border border-[#F43F5E]/40 bg-[#F43F5E]/10 px-4 py-3 text-xs text-[#FDA4AF]"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-[#F43F5E]" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={() => void refresh()}
              className="wb-interactive shrink-0 rounded border border-[#F43F5E]/40 bg-[#0B0F14] px-2.5 py-1 font-medium text-[#E6EDF3] hover:border-[#22D3EE]"
            >
              Thử lại
            </button>
          </div>
        </div>
      ) : null}

      {loading && repos.length === 0 ? (
        <div className="flex min-h-[calc(100vh-130px)] items-center justify-center gap-2.5 text-sm text-[#8B949E]">
          <Loader2 className="h-5 w-5 animate-spin text-[#22D3EE]" />
          <span>Đang kết nối tới CodeAtlas SQLite store...</span>
        </div>
      ) : activeView === 'retrieval' ? (
        <Suspense fallback={<ViewFallback />}>
          <RetrievalLabView
            activeRepo={activeRepo}
            onInspectNode={handleInspectNodeInExplorer}
            onSimulateImpact={handleOpenImpactForNode}
            onOpenIndexModal={() => setIndexModalOpen(true)}
          />
        </Suspense>
      ) : !activeRepo ? (
        <EmptyWorkspaceCard
          onIndexed={handleIndexed}
          onOpenModal={() => setIndexModalOpen(true)}
        />
      ) : (
        <Suspense fallback={<ViewFallback />}>
          {activeView === 'explorer' ? (
            <GraphExplorerView
              key={`explorer-${activeRepo.repoId}-${syncEpoch}`}
              repoId={activeRepo.repoId}
              initialFocusNodeId={explorerFocusNodeId}
              initialFocusClusterId={explorerFocusClusterId}
              onSimulateImpact={handleOpenImpactForNode}
            />
          ) : activeView === 'impact' ? (
            <ImpactSimulatorView
              key={`impact-${activeRepo.repoId}-${syncEpoch}`}
              repoId={activeRepo.repoId}
              initialTargetNodeId={impactTargetNodeId}
            />
          ) : (
            <BenchmarkMetricsView
              key={`metrics-${activeRepo.repoId}-${syncEpoch}`}
              activeRepo={activeRepo}
              latestIncrementalReport={latestIncrementalReport}
              onIncrementalReport={(report, updatedRepo) => {
                setLatestIncrementalReport(report);
                upsertRepoItem(updatedRepo);
              }}
              onInspectNode={handleInspectNodeInExplorer}
              onInspectCycle={handleInspectCycleInExplorer}
            />
          )}
        </Suspense>
      )}

      <IndexRepoModal
        open={indexModalOpen}
        onClose={() => setIndexModalOpen(false)}
        onIndexed={handleIndexed}
      />
    </div>
  );
}
