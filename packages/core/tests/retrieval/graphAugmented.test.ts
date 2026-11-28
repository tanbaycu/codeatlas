import { describe, expect, it } from 'vitest';
import { CodeGraph } from '../../src/graph/index.js';
import {
  BM25Index,
  DeterministicHashEmbeddingProvider,
  HnswIndex,
  RetrievalEngine,
  RetrievalEngineError,
  formatChunkForEmbedding,
  fuseReciprocalRank,
} from '../../src/retrieval/index.js';
import type { CodeChunk, RetrievalIndexMeta } from '../../src/types/index.js';

function createChunkFromNode(
  graph: CodeGraph,
  params: {
    id: string;
    kind: CodeChunk['kind'];
    name: string;
    qualifiedName?: string;
    filePath: string;
    signature?: string;
    docComment?: string;
    body: string;
  },
): CodeChunk {
  graph.addNode({
    id: params.id,
    kind: params.kind,
    name: params.name,
    qualifiedName: params.qualifiedName ?? params.name,
    filePath: params.filePath,
    language: 'typescript',
    signature: params.signature,
    docComment: params.docComment,
    range: { start: { line: 1, column: 0 }, end: { line: 4, column: 1 } },
  });

  return {
    nodeId: params.id,
    chunkHash: `hash:${params.id}`,
    kind: params.kind,
    name: params.name,
    qualifiedName: params.qualifiedName ?? params.name,
    filePath: params.filePath,
    language: 'typescript',
    range: { start: { line: 1, column: 0 }, end: { line: 4, column: 1 } },
    signature: params.signature,
    docComment: params.docComment,
    body: params.body,
    tokenCount: Math.max(1, Math.ceil(params.body.length / 4)),
  };
}

describe('Graph-Augmented Retrieval & Ablation Engine', () => {
  async function setupRealisticScenario() {
    const graph = new CodeGraph();
    const chunks: CodeChunk[] = [];

    // Seed lexical/vector match: khớp trực tiếp truy vấn "invoice settlement handler"
    const seedFn = createChunkFromNode(graph, {
      id: 'sym:src/billing/handler.ts#handleInvoiceSettlement',
      kind: 'function',
      name: 'handleInvoiceSettlement',
      qualifiedName: 'handleInvoiceSettlement',
      filePath: 'src/billing/handler.ts',
      signature: 'handleInvoiceSettlement(batchId: string): Promise<void>',
      docComment: 'Primary invoice settlement handler entrypoint',
      body: 'export async function handleInvoiceSettlement(batchId: string) { return qx9Kernel(batchId); }',
    });
    chunks.push(seedFn);

    // Seed class kế thừa một lớp nền có tên hoàn toàn không trùng từ khóa
    const seedClass = createChunkFromNode(graph, {
      id: 'sym:src/billing/engine.ts#InvoiceSettlementEngine',
      kind: 'class',
      name: 'InvoiceSettlementEngine',
      qualifiedName: 'InvoiceSettlementEngine',
      filePath: 'src/billing/engine.ts',
      docComment: 'Invoice settlement workflow processor',
      body: 'export class InvoiceSettlementEngine extends Zebra7Kernel { run() { return 1; } }',
    });
    chunks.push(seedClass);

    // Target helper 1: KHÔNG có bất kỳ từ khóa hay n-gram nào liên quan "invoice settlement handler"
    const targetCallee = createChunkFromNode(graph, {
      id: 'sym:src/core/reconciler.ts#qx9Kernel',
      kind: 'function',
      name: 'qx9Kernel',
      qualifiedName: 'qx9Kernel',
      filePath: 'src/core/reconciler.ts',
      signature: 'qx9Kernel(id: string): number',
      docComment: 'Low-level deterministic accumulator',
      body: 'export function qx9Kernel(id: string): number { return id.length * 17; }',
    });
    chunks.push(targetCallee);

    // Target base class 2: KHÔNG có từ khóa truy vấn, kết nối qua cạnh EXTENDS từ InvoiceSettlementEngine
    const targetParent = createChunkFromNode(graph, {
      id: 'sym:src/core/zebra.ts#Zebra7Kernel',
      kind: 'class',
      name: 'Zebra7Kernel',
      qualifiedName: 'Zebra7Kernel',
      filePath: 'src/core/zebra.ts',
      docComment: 'Abstract runtime execution scaffold',
      body: 'export abstract class Zebra7Kernel { abstract run(): number; }',
    });
    chunks.push(targetParent);

    // Caller upstream: gọi vào seedFn (kiểm chứng Bidirectional PPR lan ngược chiều caller -> seed)
    const callerFn = createChunkFromNode(graph, {
      id: 'sym:src/api/webhook.ts#dispatchWebhookBatch',
      kind: 'function',
      name: 'dispatchWebhookBatch',
      qualifiedName: 'dispatchWebhookBatch',
      filePath: 'src/api/webhook.ts',
      body: 'export function dispatchWebhookBatch() { return handleInvoiceSettlement("b1"); }',
    });
    chunks.push(callerFn);

    // Các distractor khác: vài hàm liên quan gián tiếp với điểm thấp và đa số module không liên quan
    const distractorTopics = [
      'formatBillingAuditNote',
      'archivePaymentReceipt',
      'renderCanvasGrid',
      'parseYamlManifest',
      'matrixEigenSolver',
      'fibonacciHeapNode',
      'tokenizeMarkdownHeading',
      'compressTarballArchive',
      'computeCrc32Checksum',
      'decodePngChunkHeader',
      'scheduleCronJobWorker',
      'validateIpv6SubnetMask',
    ];
    for (let i = 0; i < distractorTopics.length; i++) {
      const topic = distractorTopics[i]!;
      chunks.push(
        createChunkFromNode(graph, {
          id: `sym:src/misc/${topic}.ts#${topic}`,
          kind: 'function',
          name: topic,
          qualifiedName: topic,
          filePath: `src/misc/${topic}.ts`,
          body: `export function ${topic}(input: string) { return input.trim(); }`,
        }),
      );
    }

    // Dựng các cạnh phụ thuộc ngữ nghĩa thật trên CodeGraph
    graph.addEdge({
      id: `CALLS:${seedFn.nodeId}->${targetCallee.nodeId}`,
      source: seedFn.nodeId,
      target: targetCallee.nodeId,
      kind: 'CALLS',
      weight: 1.0,
    });
    graph.addEdge({
      id: `EXTENDS:${seedClass.nodeId}->${targetParent.nodeId}`,
      source: seedClass.nodeId,
      target: targetParent.nodeId,
      kind: 'EXTENDS',
      weight: 0.95,
    });
    graph.addEdge({
      id: `CALLS:${callerFn.nodeId}->${seedFn.nodeId}`,
      source: callerFn.nodeId,
      target: seedFn.nodeId,
      kind: 'CALLS',
      weight: 1.0,
    });

    const provider = new DeterministicHashEmbeddingProvider();
    await provider.init();
    const embeddings = await provider.embedBatch(chunks.map(formatChunkForEmbedding));

    const bm25Index = new BM25Index();
    bm25Index.build(chunks);

    const hnswIndex = new HnswIndex(provider.dimensions, {
      M: 16,
      efConstruction: 100,
      efSearch: 64,
      seed: 42,
    });
    for (let i = 0; i < chunks.length; i++) {
      hnswIndex.add(chunks[i]!.nodeId, embeddings[i]!);
    }

    const indexMeta: RetrievalIndexMeta = {
      repoId: 'test-repo',
      providerId: provider.id,
      modelId: provider.modelId,
      dimensions: provider.dimensions,
      chunkCount: chunks.length,
      hnswParams: hnswIndex.getParams(),
      cacheHits: 0,
      cacheMisses: chunks.length,
      timingsMs: {
        chunkExtract: 1,
        bm25Build: 1,
        embed: 1,
        hnswBuild: 1,
        persist: 0,
        total: 4,
      },
      indexedAt: '2026-11-28T00:00:00.000Z',
    };

    const engine = new RetrievalEngine({
      graph,
      chunks,
      bm25Index,
      hnswIndex,
      indexMeta,
    });

    return { engine, provider, seedFn, seedClass, targetCallee, targetParent, callerFn };
  }

  it('phát hiện helper không trùng từ khóa qua CALLS/EXTENDS và đưa vào graphOnlyDiscoveries', async () => {
    const { engine, provider, targetCallee, targetParent } =
      await setupRealisticScenario();

    const query = 'invoice settlement handler';
    const queryVector = await provider.embedQuery(query);

    const ablation = engine.runAblation(
      {
        query,
        topK: 6,
        seedCount: 4,
        maxHops: 2,
        graphAlpha: 0.5,
      },
      queryVector,
    );

    const bm25Ids = new Set(ablation.results.bm25.hits.map((h) => h.nodeId));
    const vectorIds = new Set(ablation.results.vector.hits.map((h) => h.nodeId));
    const graphIds = new Set(ablation.results['graph-augmented'].hits.map((h) => h.nodeId));

    // Xác nhận target helper/base class không lọt topK của BM25 lẫn Vector
    expect(bm25Ids.has(targetCallee.nodeId)).toBe(false);
    expect(vectorIds.has(targetCallee.nodeId)).toBe(false);
    expect(bm25Ids.has(targetParent.nodeId)).toBe(false);
    expect(vectorIds.has(targetParent.nodeId)).toBe(false);

    // Graph-augmented phải khám phá được ít nhất targetCallee và/hoặc targetParent
    expect(graphIds.has(targetCallee.nodeId)).toBe(true);
    expect(graphIds.has(targetParent.nodeId)).toBe(true);

    const discoveryIds = new Set(ablation.overlap.graphOnlyDiscoveries.map((h) => h.nodeId));
    expect(discoveryIds.has(targetCallee.nodeId)).toBe(true);
    expect(discoveryIds.has(targetParent.nodeId)).toBe(true);

    const calleeHit = ablation.results['graph-augmented'].hits.find(
      (h) => h.nodeId === targetCallee.nodeId,
    )!;
    expect(calleeHit.expansion?.isExpanded).toBe(true);
    expect(calleeHit.expansion?.hop).toBe(1);
    expect(calleeHit.expansion?.viaEdgeKind).toBe('CALLS');
    expect(calleeHit.expansion?.path.length).toBe(2);

    const parentHit = ablation.results['graph-augmented'].hits.find(
      (h) => h.nodeId === targetParent.nodeId,
    )!;
    expect(parentHit.expansion?.isExpanded).toBe(true);
    expect(parentHit.expansion?.viaEdgeKind).toBe('EXTENDS');

    expect(ablation.graphOverlay.seedNodeIds.length).toBeGreaterThan(0);
    expect(ablation.graphOverlay.expandedNodeIds).toContain(targetCallee.nodeId);
    expect(ablation.graphOverlay.connectingEdgeIds.length).toBeGreaterThan(0);
    expect(Object.keys(ablation.overlap.pairwiseOverlap)).toHaveLength(6);
    expect(ablation.totalLatencyMs).toBeGreaterThanOrEqual(0);
  });

  it('xử lý query bm25 không cần queryVector, báo lỗi nếu vector thiếu queryVector, và tôn trọng tokenBudget', async () => {
    const { engine, provider } = await setupRealisticScenario();
    const query = 'invoice settlement handler';

    const bm25Only = engine.query({ query, mode: 'bm25', topK: 3 }, null);
    expect(bm25Only.result.mode).toBe('bm25');
    expect(bm25Only.result.hits.length).toBeGreaterThan(0);
    expect(bm25Only.graphOverlay).toBeUndefined();

    expect(() => engine.query({ query, mode: 'vector', topK: 3 }, null)).toThrow(
      RetrievalEngineError,
    );

    const queryVector = await provider.embedQuery(query);
    const budgeted = engine.query(
      { query, mode: 'graph-augmented', topK: 10, tokenBudget: 40 },
      queryVector,
    );
    expect(budgeted.result.totalTokensEstimate).toBeLessThanOrEqual(40);
  });

  it('fuseReciprocalRank tính chính xác RRF score và breakdown đầy đủ', () => {
    const fused = fuseReciprocalRank(
      [
        { nodeId: 'a', score: 5.0, matchedTerms: ['foo'] },
        { nodeId: 'b', score: 3.0, matchedTerms: ['bar'] },
      ],
      [
        { id: 'b', score: 0.95 },
        { id: 'c', score: 0.8 },
      ],
      { rrfK: 60 },
    );

    expect(fused.map((h) => h.nodeId)).toEqual(['b', 'a', 'c']);
    const hitB = fused[0]!;
    expect(hitB.scoreBreakdown.bm25Rank).toBe(2);
    expect(hitB.scoreBreakdown.vectorRank).toBe(1);
    expect(hitB.scoreBreakdown.rrfScore).toBeCloseTo(1 / 62 + 1 / 61, 10);
    expect(hitB.scoreBreakdown.finalScore).toBeCloseTo(hitB.scoreBreakdown.rrfScore!, 10);
  });
});
