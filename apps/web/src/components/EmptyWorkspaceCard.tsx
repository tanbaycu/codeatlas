import { AlertTriangle, FolderGit2, FolderOpen, Loader2, Play } from 'lucide-react';
import { useState } from 'react';
import { ApiRequestError, indexLocalRepo } from '../api/client.js';
import type { IndexResponse } from '../types/codeatlas.js';
import { BrandMark } from './BrandMark.js';

interface EmptyWorkspaceCardProps {
  onIndexed: (result: IndexResponse) => void;
  onOpenModal: () => void;
}

export function EmptyWorkspaceCard({ onIndexed, onOpenModal }: EmptyWorkspaceCardProps) {
  const [quickTarget, setQuickTarget] = useState<'fixture' | 'workspace' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleQuickIndex = async (kind: 'fixture' | 'workspace') => {
    setErrorMsg(null);
    setQuickTarget(kind);
    try {
      const result = await indexLocalRepo({
        path: kind === 'fixture' ? 'fixtures/sample-polyglot' : '.',
        name: kind === 'fixture' ? 'sample-polyglot' : 'codeatlas-workspace',
      });
      onIndexed(result);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setErrorMsg(`[${err.code}] ${err.message}`);
      } else {
        setErrorMsg(
          err instanceof Error ? err.message : 'Không thể index repository mẫu.',
        );
      }
    } finally {
      setQuickTarget(null);
    }
  };

  return (
    <div className="flex min-h-[calc(100vh-130px)] items-center justify-center px-4 py-8">
      <section className="w-full max-w-2xl rounded-xl border border-[#1F2937] bg-[#11161D] p-6 sm:p-8">
        <div className="flex items-start gap-4">
          <BrandMark className="h-11 w-11 shrink-0" />
          <div>
            <div className="inline-flex items-center gap-2 rounded border border-[#22D3EE]/30 bg-[#22D3EE]/10 px-2 py-0.5 font-mono text-[11px] text-[#22D3EE]">
              READY TO INDEX
            </div>
            <h1 className="mt-2 text-lg font-semibold tracking-tight text-[#E6EDF3] sm:text-xl">
              Chưa có Repository nào trong SQLite Knowledge Graph
            </h1>
            <p className="mt-1.5 text-sm leading-relaxed text-[#8B949E]">
              Khởi tạo đồ thị phụ thuộc đa ngôn ngữ (TypeScript, JavaScript, Python) bằng
              Tree-sitter WASM, phát hiện phụ thuộc vòng với{' '}
              <span className="font-mono text-[#E6EDF3]">Tarjan SCC</span>, xếp hạng tâm kiến
              trúc qua <span className="font-mono text-[#E6EDF3]">Weighted PageRank</span> và mô
              phỏng lan truyền thay đổi.
            </p>
          </div>
        </div>

        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          <button
            type="button"
            disabled={quickTarget !== null}
            onClick={() => handleQuickIndex('fixture')}
            className="wb-interactive flex min-h-[52px] items-center justify-between gap-3 rounded-lg bg-[#22D3EE] px-4 py-3 text-left text-[#0B0F14] hover:bg-[#67E8F9] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#22D3EE] disabled:opacity-70"
          >
            <div>
              <div className="text-sm font-semibold">Index Sample Polyglot</div>
              <div className="font-mono text-[11px] text-[#0B0F14]/80">
                fixtures/sample-polyglot (TS + Python + SCC)
              </div>
            </div>
            {quickTarget === 'fixture' ? (
              <Loader2 className="h-5 w-5 shrink-0 animate-spin" />
            ) : (
              <Play className="h-5 w-5 shrink-0" />
            )}
          </button>

          <button
            type="button"
            disabled={quickTarget !== null}
            onClick={() => handleQuickIndex('workspace')}
            className="wb-interactive flex min-h-[52px] items-center justify-between gap-3 rounded-lg border border-[#1F2937] bg-[#161D27] px-4 py-3 text-left text-[#E6EDF3] hover:border-[#10B981]/50 hover:bg-[#1C2533] focus-visible:outline-2 focus-visible:outline-[#22D3EE] disabled:opacity-70"
          >
            <div>
              <div className="text-sm font-semibold">Index Workspace Hiện Tại</div>
              <div className="font-mono text-[11px] text-[#8B949E]">
                . (Self-analyze monorepo CodeAtlas)
              </div>
            </div>
            {quickTarget === 'workspace' ? (
              <Loader2 className="h-5 w-5 shrink-0 animate-spin text-[#10B981]" />
            ) : (
              <FolderOpen className="h-5 w-5 shrink-0 text-[#10B981]" />
            )}
          </button>
        </div>

        <div className="mt-3">
          <button
            type="button"
            disabled={quickTarget !== null}
            onClick={onOpenModal}
            className="wb-interactive inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg border border-dashed border-[#334155] bg-[#0B0F14]/60 px-4 py-2.5 text-xs font-medium text-[#8B949E] hover:border-[#22D3EE]/50 hover:text-[#E6EDF3] focus-visible:outline-2 focus-visible:outline-[#22D3EE] sm:text-sm"
          >
            <FolderGit2 className="h-4 w-4 text-[#22D3EE]" aria-hidden="true" />
            <span>Hoặc dán đường dẫn thư mục tùy chỉnh / URL GitHub công khai...</span>
          </button>
        </div>

        {errorMsg ? (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2.5 rounded-md border border-[#F43F5E]/40 bg-[#F43F5E]/10 px-3.5 py-2.5 text-xs text-[#FDA4AF]"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#F43F5E]" />
            <span>{errorMsg}</span>
          </div>
        ) : null}
      </section>
    </div>
  );
}
