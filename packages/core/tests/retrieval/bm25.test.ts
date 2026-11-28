import { describe, expect, it } from 'vitest';
import { BM25Index } from '../../src/retrieval/index.js';
import type { CodeChunk } from '../../src/types/index.js';

function makeChunk(overrides: Partial<CodeChunk> & { nodeId: string; name: string }): CodeChunk {
  const { nodeId, name, ...rest } = overrides;
  const body = rest.body ?? '';
  return {
    nodeId,
    chunkHash: `hash-${nodeId}`,
    kind: rest.kind ?? 'function',
    name,
    qualifiedName: rest.qualifiedName ?? name,
    filePath: rest.filePath ?? `src/${name}.ts`,
    language: rest.language ?? 'typescript',
    signature: rest.signature,
    docComment: rest.docComment,
    body,
    tokenCount: Math.max(1, Math.ceil(body.length / 4)),
  };
}

describe('BM25Index (Multi-field Okapi BM25)', () => {
  it('ưu tiên trọng số trường name (3.0) cao hơn body (1.0)', () => {
    const index = new BM25Index();
    index.build([
      makeChunk({
        nodeId: 'sym:in-body',
        name: 'processData',
        qualifiedName: 'processData',
        filePath: 'src/process.ts',
        body: 'const ledger = createLedger(); return ledger;',
      }),
      makeChunk({
        nodeId: 'sym:in-name',
        name: 'ledger',
        qualifiedName: 'ledger',
        filePath: 'src/other.ts',
        body: 'return 42;',
      }),
      makeChunk({
        nodeId: 'sym:unrelated-1',
        name: 'alphaHelper',
        filePath: 'src/alpha.ts',
        body: 'return alpha + 1;',
      }),
      makeChunk({
        nodeId: 'sym:unrelated-2',
        name: 'betaHelper',
        filePath: 'src/beta.ts',
        body: 'return beta + 2;',
      }),
    ]);

    const hits = index.search('ledger', 5);
    expect(hits.length).toBe(2);
    expect(hits[0]!.nodeId).toBe('sym:in-name');
    expect(hits[0]!.score).toBeGreaterThan(hits[1]!.score);
    expect(hits[0]!.matchedTerms).toEqual(['ledger']);
  });

  it('tính IDF ưu tiên từ hiếm hơn từ phổ biến xuất hiện ở nhiều chunk', () => {
    const index = new BM25Index();
    index.build([
      makeChunk({
        nodeId: 'sym:common-only',
        name: 'handlerA',
        filePath: 'src/a.ts',
        body: 'service handler common token',
      }),
      makeChunk({
        nodeId: 'sym:common-2',
        name: 'handlerB',
        filePath: 'src/b.ts',
        body: 'service handler common token',
      }),
      makeChunk({
        nodeId: 'sym:common-3',
        name: 'handlerC',
        filePath: 'src/c.ts',
        body: 'service handler common token',
      }),
      makeChunk({
        nodeId: 'sym:rare-target',
        name: 'handlerD',
        filePath: 'src/d.ts',
        body: 'idempotent token',
      }),
    ]);

    const hits = index.search('service idempotent', 4);
    expect(hits[0]!.nodeId).toBe('sym:rare-target');
    expect(hits[0]!.matchedTerms).toEqual(['idempotent']);
  });

  it('hỗ trợ addChunk tăng dần và ghi đè sạch khi trùng nodeId', () => {
    const index = new BM25Index();
    index.addChunk(
      makeChunk({
        nodeId: 'sym:one',
        name: 'oldTokenName',
        body: 'legacy implementation',
      }),
    );
    index.addChunk(
      makeChunk({
        nodeId: 'sym:two',
        name: 'otherFn',
        body: 'helper utility',
      }),
    );

    expect(index.size()).toBe(2);
    expect(index.search('oldTokenName', 5).map((h) => h.nodeId)).toEqual(['sym:one']);

    index.addChunk(
      makeChunk({
        nodeId: 'sym:one',
        name: 'alphaSigmaOmega',
        body: 'quantum tensor computation',
      }),
    );

    expect(index.size()).toBe(2);
    expect(index.search('oldTokenName', 5)).toEqual([]);
    expect(index.search('alphaSigmaOmega', 5).map((h) => h.nodeId)).toEqual(['sym:one']);
  });

  it('serialize và deserialize giữ nguyên hoàn toàn kích thước, điểm số và matchedTerms', () => {
    const original = new BM25Index();
    original.build([
      makeChunk({
        nodeId: 'sym:auth',
        name: 'verifyJwtToken',
        qualifiedName: 'AuthService.verifyJwtToken',
        signature: 'verifyJwtToken(token: string): SessionClaims',
        docComment: 'Validate JWT signature and expiration',
        filePath: 'src/auth/jwt.ts',
        body: 'return decodeAndVerify(token);',
      }),
      makeChunk({
        nodeId: 'sym:user',
        name: 'UserRecord',
        qualifiedName: 'UserRecord',
        filePath: 'src/models/user.ts',
        body: 'export class UserRecord { id: string; }',
      }),
    ]);

    const restored = BM25Index.deserialize(original.serialize());
    expect(restored.size()).toBe(original.size());

    const q = 'verify jwt signature';
    expect(restored.search(q, 5)).toEqual(original.search(q, 5));
    expect(restored.search('', 5)).toEqual([]);
    expect(restored.search(q, 0)).toEqual([]);
  });

  it('removeChunk xóa sạch postings, giữ bất biến điểm số khớp BM25Index.build(remaining) và hỗ trợ serialize/deserialize', () => {
    const chunks: CodeChunk[] = [
      makeChunk({
        nodeId: 'sym:auth',
        name: 'verifySessionToken',
        qualifiedName: 'AuthService.verifySessionToken',
        signature: 'verifySessionToken(token: string): boolean',
        docComment: 'Validate active session token',
        filePath: 'src/auth/session.ts',
        body: 'return checkSignature(token) && !isExpired(token);',
      }),
      makeChunk({
        nodeId: 'sym:billing',
        name: 'computeInvoiceTotal',
        qualifiedName: 'Billing.computeInvoiceTotal',
        signature: 'computeInvoiceTotal(items: LineItem[]): number',
        docComment: 'Compute subtotal and tax for invoice',
        filePath: 'src/billing/invoice.ts',
        body: 'return items.reduce((sum, item) => sum + item.amount, 0);',
      }),
      makeChunk({
        nodeId: 'sym:cache',
        name: 'evictExpiredEntries',
        qualifiedName: 'CacheStore.evictExpiredEntries',
        signature: 'evictExpiredEntries(nowMs: number): number',
        filePath: 'src/cache/store.ts',
        body: 'if (isExpired(nowMs)) { deleteEntry(); } return 1;',
      }),
      makeChunk({
        nodeId: 'sym:unique-only',
        name: 'ephemeralOrphanSymbol',
        filePath: 'src/orphan.ts',
        body: 'const xyzzyUniqueMarker = true; return xyzzyUniqueMarker;',
      }),
    ];

    const incremental = new BM25Index();
    incremental.build(chunks);

    // Xóa node không tồn tại phải trả false và giữ nguyên size().
    expect(incremental.removeChunk('sym:does-not-exist')).toBe(false);
    expect(incremental.size()).toBe(4);

    // Xóa node nằm ở giữa (sym:billing) và node cuối (sym:unique-only) để kiểm chứng swap-with-last compaction.
    expect(incremental.removeChunk('sym:billing')).toBe(true);
    expect(incremental.removeChunk('sym:unique-only')).toBe(true);
    expect(incremental.removeChunk('sym:billing')).toBe(false);
    expect(incremental.size()).toBe(2);

    // Từ khóa độc quyền của node đã xóa không còn trả kết quả nào.
    expect(incremental.search('xyzzyUniqueMarker', 5)).toEqual([]);
    expect(incremental.search('computeInvoiceTotal', 5)).toEqual([]);

    // Điểm số & kết quả tìm kiếm trên các node còn lại phải trùng khớp 100% với build lại từ đầu.
    const remaining = [chunks[0]!, chunks[2]!];
    const fresh = new BM25Index();
    fresh.build(remaining);

    for (const query of ['isExpired token', 'verifySessionToken', 'evictExpiredEntries', 'store']) {
      expect(incremental.search(query, 5)).toEqual(fresh.search(query, 5));
    }

    // Kiểm tra serialize / deserialize sau khi removeChunk vẫn khớp hoàn toàn với fresh index.
    const roundTripped = BM25Index.deserialize(incremental.serialize());
    expect(roundTripped.size()).toBe(2);
    expect(roundTripped.search('isExpired token', 5)).toEqual(fresh.search('isExpired token', 5));

    // Kiểm tra removeChunk + addChunk thay thế và xóa sạch hoàn toàn về 0.
    const replacement = makeChunk({
      nodeId: 'sym:billing',
      name: 'reconcileLedgerBatch',
      filePath: 'src/billing/reconcile.ts',
      body: 'return reconcile(batch);',
    });
    expect(incremental.removeChunk('sym:auth')).toBe(true);
    incremental.addChunk(replacement);
    expect(incremental.size()).toBe(2);
    expect(incremental.search('reconcileLedgerBatch', 5).map((h) => h.nodeId)).toEqual([
      'sym:billing',
    ]);
    expect(incremental.search('verifySessionToken', 5)).toEqual([]);

    expect(incremental.removeChunk('sym:cache')).toBe(true);
    expect(incremental.removeChunk('sym:billing')).toBe(true);
    expect(incremental.size()).toBe(0);
    expect(incremental.search('reconcileLedgerBatch', 5)).toEqual([]);
    expect(BM25Index.deserialize(incremental.serialize()).size()).toBe(0);
  });
});
