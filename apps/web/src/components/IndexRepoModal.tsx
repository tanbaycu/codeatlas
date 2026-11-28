import { AlertTriangle, FolderGit2, FolderOpen, Loader2, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { ApiRequestError, indexGitHubRepo, indexLocalRepo } from '../api/client.js';
import type { IndexResponse } from '../types/codeatlas.js';

interface IndexRepoModalProps {
  open: boolean;
  onClose: () => void;
  onIndexed: (result: IndexResponse) => void;
}

type IndexTab = 'local' | 'github';

export function IndexRepoModal({ open, onClose, onIndexed }: IndexRepoModalProps) {
  const [activeTab, setActiveTab] = useState<IndexTab>('local');
  const [localPath, setLocalPath] = useState('fixtures/sample-polyglot');
  const [repoName, setRepoName] = useState('');
  const [githubUrl, setGithubUrl] = useState('');
  const [branch, setBranch] = useState('');
  const [forceReindex, setForceReindex] = useState(false);
  const [includeTests, setIncludeTests] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorBanner, setErrorBanner] = useState<{ code: string; message: string } | null>(
    null,
  );

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, submitting, onClose]);

  if (!open) return null;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setErrorBanner(null);

    if (activeTab === 'local') {
      const trimmedPath = localPath.trim();
      if (!trimmedPath) {
        setErrorBanner({
          code: 'VALIDATION_ERROR',
          message: 'Vui lòng nhập đường dẫn thư mục cục bộ cần phân tích.',
        });
        return;
      }
      setSubmitting(true);
      try {
        const result = await indexLocalRepo({
          path: trimmedPath,
          name: repoName.trim() || undefined,
          forceReindex,
          includeTests,
        });
        onIndexed(result);
        onClose();
      } catch (err) {
        if (err instanceof ApiRequestError) {
          setErrorBanner({ code: err.code, message: err.message });
        } else {
          setErrorBanner({
            code: 'UNKNOWN_ERROR',
            message: err instanceof Error ? err.message : 'Lỗi không xác định khi index local.',
          });
        }
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const trimmedUrl = githubUrl.trim();
    if (!trimmedUrl) {
      setErrorBanner({
        code: 'VALIDATION_ERROR',
        message: 'Vui lòng nhập URL repository GitHub công khai (https://github.com/owner/repo).',
      });
      return;
    }
    setSubmitting(true);
    try {
      const result = await indexGitHubRepo({
        repoUrl: trimmedUrl,
        branch: branch.trim() || undefined,
        name: repoName.trim() || undefined,
        forceReindex,
      });
      onIndexed(result);
      onClose();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setErrorBanner({ code: err.code, message: err.message });
      } else {
        setErrorBanner({
          code: 'UNKNOWN_ERROR',
          message: err instanceof Error ? err.message : 'Lỗi không xác định khi clone GitHub.',
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B0F14]/80 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="index-modal-title"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <div
        className="w-full max-w-lg rounded-xl border border-[#1F2937] bg-[#11161D] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#1F2937] px-5 py-4">
          <div>
            <h2 id="index-modal-title" className="text-base font-semibold text-[#E6EDF3]">
              Index Repository vào CodeAtlas
            </h2>
            <p className="mt-0.5 text-xs text-[#8B949E]">
              Phân tích AST đa ngôn ngữ (TS/JS/Python), xây đồ thị phụ thuộc &amp; lưu SQLite.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Đóng hộp thoại Index Repository"
            className="wb-interactive inline-flex h-10 w-10 items-center justify-center rounded-md text-[#8B949E] hover:bg-[#161D27] hover:text-[#E6EDF3] focus-visible:outline-2 focus-visible:outline-[#22D3EE] disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 2 tab nguồn: Local Path vs GitHub URL */}
        <div className="grid grid-cols-2 gap-2 border-b border-[#1F2937] bg-[#0B0F14]/50 px-5 py-3">
          <button
            type="button"
            disabled={submitting}
            onClick={() => {
              setActiveTab('local');
              setErrorBanner(null);
            }}
            className={`wb-interactive inline-flex min-h-[40px] items-center justify-center gap-2 rounded-md border px-3 text-xs font-medium focus-visible:outline-2 focus-visible:outline-[#22D3EE] sm:text-sm ${
              activeTab === 'local'
                ? 'border-[#22D3EE]/50 bg-[#22D3EE]/10 text-[#22D3EE]'
                : 'border-[#1F2937] bg-[#161D27] text-[#8B949E] hover:text-[#E6EDF3]'
            }`}
          >
            <FolderOpen className="h-4 w-4" aria-hidden="true" />
            <span>Local Path</span>
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => {
              setActiveTab('github');
              setErrorBanner(null);
            }}
            className={`wb-interactive inline-flex min-h-[40px] items-center justify-center gap-2 rounded-md border px-3 text-xs font-medium focus-visible:outline-2 focus-visible:outline-[#22D3EE] sm:text-sm ${
              activeTab === 'github'
                ? 'border-[#22D3EE]/50 bg-[#22D3EE]/10 text-[#22D3EE]'
                : 'border-[#1F2937] bg-[#161D27] text-[#8B949E] hover:text-[#E6EDF3]'
            }`}
          >
            <FolderGit2 className="h-4 w-4" aria-hidden="true" />
            <span>GitHub URL</span>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 px-5 py-4">
          {activeTab === 'local' ? (
            <div className="space-y-3">
              <div>
                <label
                  htmlFor="local-path-input"
                  className="mb-1.5 block text-xs font-medium text-[#E6EDF3]"
                >
                  Đường dẫn thư mục (tương đối theo workspace hoặc tuyệt đối)
                </label>
                <input
                  id="local-path-input"
                  type="text"
                  value={localPath}
                  onChange={(e) => setLocalPath(e.target.value)}
                  disabled={submitting}
                  placeholder="fixtures/sample-polyglot hoặc D:\repos\my-app"
                  className="min-h-[42px] w-full rounded-md border border-[#1F2937] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#E6EDF3] placeholder:text-[#6E7681] focus-visible:border-[#22D3EE] focus-visible:outline-none sm:text-sm"
                />
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-[#8B949E]">Điền nhanh:</span>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      setLocalPath('fixtures/sample-polyglot');
                      if (!repoName) setRepoName('sample-polyglot');
                    }}
                    className="wb-interactive rounded border border-[#1F2937] bg-[#161D27] px-2.5 py-1 font-mono text-[11px] text-[#22D3EE] hover:border-[#22D3EE]/40"
                  >
                    fixtures/sample-polyglot
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      setLocalPath('.');
                      if (!repoName) setRepoName('codeatlas-workspace');
                    }}
                    className="wb-interactive rounded border border-[#1F2937] bg-[#161D27] px-2.5 py-1 font-mono text-[11px] text-[#10B981] hover:border-[#10B981]/40"
                  >
                    . (Workspace hiện tại)
                  </button>
                </div>
              </div>

              <label className="flex cursor-pointer items-center gap-2.5 text-xs text-[#8B949E]">
                <input
                  type="checkbox"
                  checked={includeTests}
                  onChange={(e) => setIncludeTests(e.target.checked)}
                  disabled={submitting}
                  className="h-4 w-4 rounded border-[#1F2937] bg-[#0B0F14] accent-[#22D3EE]"
                />
                <span>
                  Bao gồm cả các tệp kiểm thử (
                  <code className="font-mono text-[#E6EDF3]">*.test.*</code>,{' '}
                  <code className="font-mono text-[#E6EDF3]">tests/</code>)
                </span>
              </label>
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <label
                  htmlFor="github-url-input"
                  className="mb-1.5 block text-xs font-medium text-[#E6EDF3]"
                >
                  Public GitHub Repository URL
                </label>
                <input
                  id="github-url-input"
                  type="url"
                  value={githubUrl}
                  onChange={(e) => setGithubUrl(e.target.value)}
                  disabled={submitting}
                  placeholder="https://github.com/owner/repository"
                  className="min-h-[42px] w-full rounded-md border border-[#1F2937] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#E6EDF3] placeholder:text-[#6E7681] focus-visible:border-[#22D3EE] focus-visible:outline-none sm:text-sm"
                />
              </div>

              <div>
                <label
                  htmlFor="github-branch-input"
                  className="mb-1.5 block text-xs font-medium text-[#E6EDF3]"
                >
                  Branch (tùy chọn)
                </label>
                <input
                  id="github-branch-input"
                  type="text"
                  value={branch}
                  onChange={(e) => setBranch(e.target.value)}
                  disabled={submitting}
                  placeholder="main"
                  className="min-h-[40px] w-full rounded-md border border-[#1F2937] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#E6EDF3] placeholder:text-[#6E7681] focus-visible:border-[#22D3EE] focus-visible:outline-none sm:text-sm"
                />
              </div>
            </div>
          )}

          <div>
            <label
              htmlFor="repo-name-input"
              className="mb-1.5 block text-xs font-medium text-[#E6EDF3]"
            >
              Tên hiển thị (tùy chọn)
            </label>
            <input
              id="repo-name-input"
              type="text"
              value={repoName}
              onChange={(e) => setRepoName(e.target.value)}
              disabled={submitting}
              placeholder="Tự động suy diễn từ tên thư mục / URL nếu bỏ trống"
              className="min-h-[40px] w-full rounded-md border border-[#1F2937] bg-[#0B0F14] px-3 py-2 text-xs text-[#E6EDF3] placeholder:text-[#6E7681] focus-visible:border-[#22D3EE] focus-visible:outline-none sm:text-sm"
            />
          </div>

          <label className="flex cursor-pointer items-center gap-2.5 text-xs text-[#8B949E]">
            <input
              type="checkbox"
              checked={forceReindex}
              onChange={(e) => setForceReindex(e.target.checked)}
              disabled={submitting}
              className="h-4 w-4 rounded border-[#1F2937] bg-[#0B0F14] accent-[#22D3EE]"
            />
            <span>Force Re-index (phân tích lại toàn bộ, bỏ qua cache cũ)</span>
          </label>

          {errorBanner ? (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-md border border-[#F43F5E]/40 bg-[#F43F5E]/10 px-3 py-2.5 text-xs text-[#FDA4AF]"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#F43F5E]" />
              <div className="min-w-0">
                <div className="font-mono text-[11px] font-semibold text-[#F43F5E]">
                  {errorBanner.code}
                </div>
                <div className="mt-0.5 break-words">{errorBanner.message}</div>
              </div>
            </div>
          ) : null}

          <div className="flex items-center justify-end gap-2 border-t border-[#1F2937] pt-3">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="wb-interactive min-h-[40px] rounded-md border border-[#1F2937] bg-[#161D27] px-4 text-xs font-medium text-[#E6EDF3] hover:border-[#334155] focus-visible:outline-2 focus-visible:outline-[#22D3EE] disabled:opacity-50 sm:text-sm"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="wb-interactive inline-flex min-h-[40px] items-center gap-2 rounded-md bg-[#22D3EE] px-4 text-xs font-semibold text-[#0B0F14] hover:bg-[#67E8F9] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#22D3EE] disabled:cursor-wait disabled:opacity-70 sm:text-sm"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Đang phân tích AST &amp; đồ thị...</span>
                </>
              ) : (
                <span>Bắt đầu Index</span>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
