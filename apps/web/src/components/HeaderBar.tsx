import {
  BarChart3,
  ChevronDown,
  FlaskConical,
  GitBranch,
  GitCompareArrows,
  Loader2,
  Network,
  Plus,
  RefreshCw,
  Zap,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { RepoListItem, WorkbenchView } from '../types/codeatlas.js';
import { BrandMark } from './BrandMark.js';

interface HeaderBarProps {
  repos: RepoListItem[];
  activeRepoId: string | null;
  activeView: WorkbenchView;
  loadingRepos: boolean;
  syncingIncremental: boolean;
  onSelectRepo: (repoId: string) => void;
  onChangeView: (view: WorkbenchView) => void;
  onOpenIndexModal: () => void;
  onRefreshRepos: () => void;
  onTriggerIncrementalSync: () => void;
}

const NAV_TABS: Array<{
  id: WorkbenchView;
  label: string;
  shortLabel: string;
  icon: ReactNode;
}> = [
  {
    id: 'explorer',
    label: 'Graph Explorer',
    shortLabel: 'Graph',
    icon: <Network className="h-4 w-4" aria-hidden="true" />,
  },
  {
    id: 'impact',
    label: 'Impact Simulator',
    shortLabel: 'Impact',
    icon: <Zap className="h-4 w-4" aria-hidden="true" />,
  },
  {
    id: 'retrieval',
    label: 'Retrieval Lab',
    shortLabel: 'Retrieval',
    icon: <FlaskConical className="h-4 w-4" aria-hidden="true" />,
  },
  {
    id: 'metrics',
    label: 'Benchmark & Metrics',
    shortLabel: 'Metrics',
    icon: <BarChart3 className="h-4 w-4" aria-hidden="true" />,
  },
];

export function HeaderBar({
  repos,
  activeRepoId,
  activeView,
  loadingRepos,
  syncingIncremental,
  onSelectRepo,
  onChangeView,
  onOpenIndexModal,
  onRefreshRepos,
  onTriggerIncrementalSync,
}: HeaderBarProps) {
  const activeRepo = repos.find((r) => r.repoId === activeRepoId) ?? null;

  return (
    <header className="sticky top-0 z-30 border-b border-[#1F2937] bg-[#11161D]/95 backdrop-blur-sm">
      <div className="mx-auto flex max-w-[1920px] flex-wrap items-center justify-between gap-2 px-3 py-2.5 sm:flex-nowrap sm:gap-3 sm:px-5">
        {/* Khối nhận diện */}
        <div className="order-1 flex shrink-0 items-center gap-2 sm:gap-3">
          <BrandMark className="h-8 w-8 shrink-0" />
          <div className="leading-tight">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold tracking-tight text-[#E6EDF3] sm:text-base">
                CodeAtlas
              </span>
              <span className="hidden rounded border border-[#1F2937] bg-[#161D27] px-1.5 py-0.5 font-mono text-[10px] text-[#22D3EE] sm:inline-block">
                PHASE 3
              </span>
            </div>
            <p className="hidden text-[11px] text-[#8B949E] md:block">
              Knowledge Graph &amp; Change Impact Workbench
            </p>
          </div>
          <div className="hidden h-6 w-px shrink-0 bg-[#1F2937] sm:block" aria-hidden="true" />
        </div>

        {/* Active repo selector + Incremental Sync: full-width dòng 2 trên mobile, inline trên sm+ */}
        <div className="order-3 flex w-full items-center gap-1.5 sm:order-2 sm:w-auto sm:min-w-0 sm:flex-1 sm:max-w-md lg:max-w-lg">
          <div className="relative min-w-0 flex-1">
            <label htmlFor="active-repo-select" className="sr-only">
              Chọn repository đang hoạt động
            </label>
            <select
              id="active-repo-select"
              value={activeRepoId ?? ''}
              onChange={(e) => onSelectRepo(e.target.value)}
              disabled={repos.length === 0}
              aria-label="Chọn repository đang phân tích"
              className="wb-interactive min-h-[40px] w-full appearance-none rounded-md border border-[#1F2937] bg-[#161D27] py-1.5 pl-3 pr-8 text-xs font-medium text-[#E6EDF3] focus-visible:outline-2 focus-visible:outline-[#22D3EE] disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
            >
              {repos.length === 0 ? (
                <option value="">Chưa có repository nào được index</option>
              ) : (
                repos.map((repo) => (
                  <option key={repo.repoId} value={repo.repoId}>
                    {repo.name} ({repo.totalFiles} files · {repo.totalEdges} edges)
                  </option>
                ))
              )}
            </select>
            <ChevronDown
              className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8B949E]"
              aria-hidden="true"
            />
          </div>

          <button
            type="button"
            onClick={onRefreshRepos}
            disabled={loadingRepos}
            title="Làm mới danh sách repository"
            aria-label="Làm mới danh sách repository"
            className="wb-interactive inline-flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-md border border-[#1F2937] bg-[#161D27] text-[#8B949E] hover:border-[#334155] hover:text-[#E6EDF3] focus-visible:outline-2 focus-visible:outline-[#22D3EE] disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${loadingRepos ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            onClick={onTriggerIncrementalSync}
            disabled={!activeRepoId || syncingIncremental}
            title="Đồng bộ đồ thị gia tăng (Incremental Sync)"
            aria-label="Chạy Incremental Sync cho repository hiện tại"
            className="wb-interactive inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-md border border-[#10B981]/40 bg-[#10B981]/10 px-2.5 text-xs font-medium text-[#6EE7B7] hover:bg-[#10B981]/20 focus-visible:outline-2 focus-visible:outline-[#10B981] disabled:cursor-not-allowed disabled:opacity-45"
          >
            {syncingIncremental ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <GitCompareArrows className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span className="md:hidden">Sync</span>
            <span className="hidden md:inline">Incremental Sync</span>
          </button>
        </div>

        {activeRepo ? (
          <div className="hidden items-center gap-2 sm:order-3 xl:flex">
            <span className="inline-flex items-center gap-1 rounded border border-[#1F2937] bg-[#0B0F14] px-2 py-1 font-mono text-[11px] text-[#8B949E] tabular-nums">
              <GitBranch className="h-3.5 w-3.5 text-[#22D3EE]" aria-hidden="true" />
              {activeRepo.sourceType === 'github'
                ? activeRepo.branch || 'default'
                : 'local'}
            </span>
            <span className="rounded border border-[#1F2937] bg-[#0B0F14] px-2 py-1 font-mono text-[11px] text-[#E6EDF3] tabular-nums">
              {activeRepo.totalNodes} nodes
            </span>
            {activeRepo.cycleCount > 0 ? (
              <span className="rounded border border-[#F43F5E]/35 bg-[#F43F5E]/10 px-2 py-1 font-mono text-[11px] font-medium text-[#FDA4AF] tabular-nums">
                {activeRepo.cycleCount} SCC cycles
              </span>
            ) : (
              <span className="rounded border border-[#10B981]/30 bg-[#10B981]/10 px-2 py-1 font-mono text-[11px] text-[#6EE7B7] tabular-nums">
                0 cycles
              </span>
            )}
          </div>
        ) : null}

        {/* CTA Index Repository */}
        <button
          type="button"
          onClick={onOpenIndexModal}
          className="wb-interactive order-2 inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-md bg-[#22D3EE] px-3 py-2 text-xs font-semibold text-[#0B0F14] hover:bg-[#67E8F9] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#22D3EE] sm:order-4 sm:ml-auto sm:px-3.5 sm:text-sm"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span className="sm:hidden">Index Repo</span>
          <span className="hidden sm:inline">Index Repository</span>
        </button>
      </div>

      {/* Thanh điều hướng 4 chế độ Workbench */}
      <nav
        aria-label="Chế độ Workbench"
        className="mx-auto flex max-w-[1920px] items-center border-t border-[#1F2937]/80 px-2 sm:px-5"
      >
        <div
          role="tablist"
          aria-label="Chế độ hiển thị"
          className="grid w-full grid-cols-4 gap-0.5 sm:flex sm:w-auto sm:items-center sm:gap-1"
        >
          {NAV_TABS.map((tab) => {
            const active = activeView === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onChangeView(tab.id)}
                className={`wb-interactive relative inline-flex min-h-[42px] items-center justify-center gap-1 whitespace-nowrap px-1 py-2 text-[11px] font-medium focus-visible:outline-2 focus-visible:outline-[#22D3EE] sm:justify-start sm:gap-2 sm:px-3.5 sm:text-sm ${
                  active
                    ? 'text-[#22D3EE]'
                    : 'text-[#8B949E] hover:text-[#E6EDF3]'
                }`}
              >
                {tab.icon}
                <span className="hidden sm:inline">{tab.label}</span>
                <span className="truncate sm:hidden">{tab.shortLabel}</span>
                {active ? (
                  <span
                    className="absolute inset-x-1 bottom-0 h-[2px] rounded-full bg-[#22D3EE] sm:inset-x-2"
                    aria-hidden="true"
                  />
                ) : null}
              </button>
            );
          })}
        </div>
      </nav>
    </header>
  );
}
