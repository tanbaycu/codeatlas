import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Code2,
  GitFork,
  Loader2,
  RefreshCw,
  X,
  Zap,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { ApiRequestError, getNodeDetail } from '../api/client.js';
import {
  LANGUAGE_LABELS,
  NODE_KIND_LABELS,
  type NodeDetailResponse,
} from '../types/codeatlas.js';

interface NodeInspectorDrawerProps {
  repoId: string | null;
  nodeId: string | null;
  onClose: () => void;
  onSelectNeighbor: (nodeId: string) => void;
  onSimulateImpact: (nodeId: string) => void;
  onInspectCycle?: (sccId: string) => void;
}

export function NodeInspectorDrawer({
  repoId,
  nodeId,
  onClose,
  onSelectNeighbor,
  onSimulateImpact,
  onInspectCycle,
}: NodeInspectorDrawerProps) {
  const [detail, setDetail] = useState<NodeDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!repoId || !nodeId) {
      setDetail(null);
      setErrorMsg(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);

    getNodeDetail(repoId, nodeId)
      .then((res) => {
        if (!cancelled) setDetail(res);
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiRequestError) {
          setErrorMsg(`[${err.code}] ${err.message}`);
        } else {
          setErrorMsg(err instanceof Error ? err.message : 'Không tải được chi tiết node.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [repoId, nodeId]);

  if (!nodeId) return null;

  const snippetLines = detail?.sourceSnippet?.content.split(/\r?\n/) ?? [];
  const snippetStart = detail?.sourceSnippet?.startLine ?? 1;
  const nodeStartLine = detail?.node.range?.start.line;
  const nodeEndLine = detail?.node.range?.end.line;

  return (
    <aside
      aria-label="Chi tiết Node (Node Inspector)"
      className="fixed inset-y-0 right-0 z-40 flex w-full flex-col border-l border-[#1F2937] bg-[#11161D] shadow-2xl sm:w-[410px] lg:static lg:z-10 lg:h-full lg:w-[380px] lg:shrink-0 lg:shadow-none"
    >
      <div className="flex items-center justify-between border-b border-[#1F2937] px-4 py-3">
        <div className="flex items-center gap-2">
          <Code2 className="h-4 w-4 text-[#22D3EE]" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-[#E6EDF3]">Node Inspector</h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Đóng Node Inspector"
          className="wb-interactive inline-flex h-9 w-9 items-center justify-center rounded-md text-[#8B949E] hover:bg-[#161D27] hover:text-[#E6EDF3] focus-visible:outline-2 focus-visible:outline-[#22D3EE]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4">
        {loading ? (
          <div className="flex flex-col items-center justify-center gap-2.5 py-14 text-xs text-[#8B949E]">
            <Loader2 className="h-5 w-5 animate-spin text-[#22D3EE]" />
            <span>Đang tải thông tin node &amp; mã nguồn...</span>
          </div>
        ) : errorMsg ? (
          <div className="rounded-md border border-[#F43F5E]/40 bg-[#F43F5E]/10 p-3 text-xs text-[#FDA4AF]">
            <div className="flex items-center gap-2 font-medium text-[#F43F5E]">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>Không thể tải chi tiết node</span>
            </div>
            <p className="mt-1 break-words">{errorMsg}</p>
          </div>
        ) : detail ? (
          <div className="space-y-4">
            {/* Header thông tin đỉnh */}
            <div className="rounded-lg border border-[#1F2937] bg-[#161D27] p-3.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded border border-[#22D3EE]/35 bg-[#22D3EE]/10 px-2 py-0.5 font-mono text-[11px] font-medium text-[#22D3EE]">
                  {NODE_KIND_LABELS[detail.node.kind]}
                </span>
                <span className="rounded border border-[#1F2937] bg-[#0B0F14] px-2 py-0.5 font-mono text-[11px] text-[#E6EDF3]">
                  {LANGUAGE_LABELS[detail.node.language]}
                </span>
                {detail.node.exported ? (
                  <span className="rounded border border-[#10B981]/35 bg-[#10B981]/10 px-2 py-0.5 font-mono text-[11px] text-[#6EE7B7]">
                    exported
                  </span>
                ) : null}
                {detail.metrics.inCycle ? (
                  <button
                    type="button"
                    onClick={() => {
                      if (detail.metrics.sccId && onInspectCycle) {
                        onInspectCycle(detail.metrics.sccId);
                      }
                    }}
                    className="wb-interactive inline-flex items-center gap-1 rounded border border-[#F43F5E]/40 bg-[#F43F5E]/15 px-2 py-0.5 font-mono text-[11px] font-medium text-[#FDA4AF] hover:bg-[#F43F5E]/25"
                  >
                    <RefreshCw className="h-3 w-3" aria-hidden="true" />
                    <span>SCC {detail.metrics.sccId ?? 'Cycle'}</span>
                  </button>
                ) : null}
              </div>

              <h3 className="mt-2.5 break-words font-mono text-sm font-semibold text-[#E6EDF3]">
                {detail.node.qualifiedName || detail.node.name}
              </h3>

              <div className="mt-1.5 break-all font-mono text-[11px] text-[#8B949E]">
                {detail.node.filePath}
                {detail.node.range ? (
                  <span className="text-[#22D3EE] tabular-nums">
                    :{detail.node.range.start.line}-{detail.node.range.end.line}
                  </span>
                ) : null}
              </div>

              {detail.node.signature ? (
                <div className="mt-2 rounded border border-[#1F2937] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-[11px] text-[#E6EDF3] overflow-x-auto">
                  {detail.node.signature}
                </div>
              ) : null}

              {detail.parentNode ? (
                <div className="mt-2 flex items-center gap-1.5 text-[11px] text-[#8B949E]">
                  <span>Thuộc:</span>
                  <button
                    type="button"
                    onClick={() => onSelectNeighbor(detail.parentNode!.id)}
                    className="font-mono text-[#22D3EE] hover:underline"
                  >
                    {detail.parentNode.name}
                  </button>
                </div>
              ) : null}

              <button
                type="button"
                onClick={() => onSimulateImpact(detail.node.id)}
                className="wb-interactive mt-3 inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-md bg-[#22D3EE] px-3 py-2 text-xs font-semibold text-[#0B0F14] hover:bg-[#67E8F9] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#22D3EE]"
              >
                <Zap className="h-4 w-4" aria-hidden="true" />
                <span>Phân tích Tác động (Simulate Impact) →</span>
              </button>
            </div>

            {/* Lưới độ đo cấu trúc */}
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-md border border-[#1F2937] bg-[#161D27] p-2.5">
                <div className="text-[10px] uppercase tracking-wider text-[#8B949E]">
                  Complexity
                </div>
                <div className="mt-1 font-mono text-sm font-semibold text-[#E6EDF3] tabular-nums">
                  {detail.metrics.complexity ?? detail.node.complexity ?? '—'}
                </div>
              </div>
              <div className="rounded-md border border-[#1F2937] bg-[#161D27] p-2.5">
                <div className="text-[10px] uppercase tracking-wider text-[#8B949E]">LOC</div>
                <div className="mt-1 font-mono text-sm font-semibold text-[#E6EDF3] tabular-nums">
                  {detail.metrics.loc ?? detail.node.loc ?? '—'}
                </div>
              </div>
              <div className="rounded-md border border-[#1F2937] bg-[#161D27] p-2.5">
                <div className="text-[10px] uppercase tracking-wider text-[#8B949E]">
                  Instability I
                </div>
                <div className="mt-1 font-mono text-sm font-semibold text-[#E6EDF3] tabular-nums">
                  {typeof detail.metrics.instability === 'number'
                    ? detail.metrics.instability.toFixed(2)
                    : '—'}
                </div>
              </div>
              <div className="rounded-md border border-[#1F2937] bg-[#161D27] p-2.5">
                <div className="text-[10px] uppercase tracking-wider text-[#8B949E]">
                  Fan-In (Ca)
                </div>
                <div className="mt-1 font-mono text-sm font-semibold text-[#10B981] tabular-nums">
                  {detail.metrics.inDegree}
                </div>
              </div>
              <div className="rounded-md border border-[#1F2937] bg-[#161D27] p-2.5">
                <div className="text-[10px] uppercase tracking-wider text-[#8B949E]">
                  Fan-Out (Ce)
                </div>
                <div className="mt-1 font-mono text-sm font-semibold text-[#38BDF8] tabular-nums">
                  {detail.metrics.outDegree}
                </div>
              </div>
              <div className="rounded-md border border-[#1F2937] bg-[#161D27] p-2.5">
                <div className="text-[10px] uppercase tracking-wider text-[#8B949E]">
                  PageRank
                </div>
                <div className="mt-1 font-mono text-sm font-semibold text-[#F59E0B] tabular-nums">
                  {detail.metrics.pageRank.toFixed(4)}
                </div>
              </div>
            </div>

            {/* Incoming Neighbors */}
            <section className="rounded-lg border border-[#1F2937] bg-[#161D27] p-3">
              <div className="flex items-center justify-between">
                <h4 className="flex items-center gap-1.5 text-xs font-semibold text-[#E6EDF3]">
                  <ArrowDownLeft className="h-3.5 w-3.5 text-[#10B981]" aria-hidden="true" />
                  <span>Incoming Dependencies</span>
                </h4>
                <span className="font-mono text-[11px] text-[#8B949E] tabular-nums">
                  {detail.incoming.length}
                </span>
              </div>
              {detail.incoming.length === 0 ? (
                <p className="mt-2 text-xs text-[#8B949E]">Không có thành phần nào trỏ tới.</p>
              ) : (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {detail.incoming.map(({ node, edge }) => (
                    <button
                      key={edge.id}
                      type="button"
                      onClick={() => onSelectNeighbor(node.id)}
                      title={`${edge.kind}: ${node.filePath}`}
                      className="wb-interactive inline-flex max-w-full items-center gap-1.5 rounded border border-[#1F2937] bg-[#0B0F14] px-2 py-1 text-left text-[11px] hover:border-[#22D3EE]/60 focus-visible:outline-2 focus-visible:outline-[#22D3EE]"
                    >
                      <span className="shrink-0 font-mono text-[10px] text-[#10B981]">
                        {edge.kind}
                      </span>
                      <span className="truncate font-mono text-[#E6EDF3]">{node.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* Outgoing Neighbors */}
            <section className="rounded-lg border border-[#1F2937] bg-[#161D27] p-3">
              <div className="flex items-center justify-between">
                <h4 className="flex items-center gap-1.5 text-xs font-semibold text-[#E6EDF3]">
                  <ArrowUpRight className="h-3.5 w-3.5 text-[#38BDF8]" aria-hidden="true" />
                  <span>Outgoing Dependencies</span>
                </h4>
                <span className="font-mono text-[11px] text-[#8B949E] tabular-nums">
                  {detail.outgoing.length}
                </span>
              </div>
              {detail.outgoing.length === 0 ? (
                <p className="mt-2 text-xs text-[#8B949E]">Không phụ thuộc ra ngoài.</p>
              ) : (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {detail.outgoing.map(({ node, edge }) => (
                    <button
                      key={edge.id}
                      type="button"
                      onClick={() => onSelectNeighbor(node.id)}
                      title={`${edge.kind}: ${node.filePath}`}
                      className="wb-interactive inline-flex max-w-full items-center gap-1.5 rounded border border-[#1F2937] bg-[#0B0F14] px-2 py-1 text-left text-[11px] hover:border-[#22D3EE]/60 focus-visible:outline-2 focus-visible:outline-[#22D3EE]"
                    >
                      <span className="shrink-0 font-mono text-[10px] text-[#38BDF8]">
                        {edge.kind}
                      </span>
                      <span className="truncate font-mono text-[#E6EDF3]">{node.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* Defined Symbols */}
            {detail.definedSymbols.length > 0 ? (
              <section className="rounded-lg border border-[#1F2937] bg-[#161D27] p-3">
                <div className="flex items-center justify-between">
                  <h4 className="flex items-center gap-1.5 text-xs font-semibold text-[#E6EDF3]">
                    <GitFork className="h-3.5 w-3.5 text-[#F59E0B]" aria-hidden="true" />
                    <span>Defined Symbols</span>
                  </h4>
                  <span className="font-mono text-[11px] text-[#8B949E] tabular-nums">
                    {detail.definedSymbols.length}
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {detail.definedSymbols.map((sym) => (
                    <button
                      key={sym.id}
                      type="button"
                      onClick={() => onSelectNeighbor(sym.id)}
                      className="wb-interactive inline-flex items-center gap-1.5 rounded border border-[#1F2937] bg-[#0B0F14] px-2 py-1 font-mono text-[11px] text-[#E6EDF3] hover:border-[#22D3EE]/60"
                    >
                      <span className="text-[10px] text-[#8B949E]">{sym.kind}</span>
                      <span>{sym.name}</span>
                    </button>
                  ))}
                </div>
              </section>
            ) : null}

            {/* Source Snippet */}
            {detail.sourceSnippet ? (
              <section className="rounded-lg border border-[#1F2937] bg-[#0B0F14]">
                <div className="flex items-center justify-between border-b border-[#1F2937] bg-[#161D27] px-3 py-2">
                  <span className="truncate font-mono text-[11px] text-[#8B949E]">
                    {detail.sourceSnippet.filePath}
                  </span>
                  <span className="shrink-0 font-mono text-[10px] text-[#8B949E] tabular-nums">
                    L{detail.sourceSnippet.startLine}–L{detail.sourceSnippet.endLine}
                  </span>
                </div>
                <div className="max-h-72 overflow-auto py-2 font-mono text-[11px] leading-5">
                  {snippetLines.map((line, index) => {
                    const lineNumber = snippetStart + index;
                    const highlighted =
                      typeof nodeStartLine === 'number' &&
                      typeof nodeEndLine === 'number' &&
                      lineNumber >= nodeStartLine &&
                      lineNumber <= nodeEndLine;

                    return (
                      <div
                        key={lineNumber}
                        className={`flex px-2 ${
                          highlighted ? 'bg-[#22D3EE]/10' : ''
                        }`}
                      >
                        <span className="w-9 shrink-0 select-none pr-2 text-right text-[#6E7681] tabular-nums">
                          {lineNumber}
                        </span>
                        <span className="whitespace-pre text-[#E6EDF3]">
                          {line || ' '}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </section>
            ) : null}
          </div>
        ) : null}
      </div>
    </aside>
  );
}
