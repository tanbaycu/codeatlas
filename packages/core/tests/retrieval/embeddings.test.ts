import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DeterministicHashEmbeddingProvider,
  EmbeddingProviderError,
  GeminiEmbeddingProvider,
  LocalOnnxEmbeddingProvider,
  OpenAIEmbeddingProvider,
  createEmbeddingProvider,
  listAvailableEmbeddingProviders,
  synthesizeGraphRagAnswer,
} from '../../src/retrieval/index.js';
import type { RetrievalHit } from '../../src/types/index.js';

function dotProduct(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    sum += a[i]! * b[i]!;
  }
  return sum;
}

describe('Embedding Providers & GraphRAG Synthesizer', () => {
  const originalFetch = globalThis.fetch;
  const originalOpenAiKey = process.env.OPENAI_API_KEY;
  const originalGeminiKey = process.env.GEMINI_API_KEY;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalOpenAiKey === undefined) {
      delete process.env.OPENAI_API_KEY;
    } else {
      process.env.OPENAI_API_KEY = originalOpenAiKey;
    }
    if (originalGeminiKey === undefined) {
      delete process.env.GEMINI_API_KEY;
    } else {
      process.env.GEMINI_API_KEY = originalGeminiKey;
    }
    vi.restoreAllMocks();
  });

  it('DeterministicHashEmbeddingProvider tất định, chuẩn hóa L2 và phản ánh tương đồng ngữ nghĩa mã nguồn', async () => {
    const provider = createEmbeddingProvider({ provider: 'hashed-ngram' });
    expect(provider).toBeInstanceOf(DeterministicHashEmbeddingProvider);
    expect(provider.dimensions).toBe(384);
    await provider.init();

    const [v1, v2, vUnrelated] = await provider.embedBatch([
      'function verifyUserToken(token: string) { return decodeJwt(token); }',
      'verify user token decode jwt',
      'compute matrix eigenvalue decomposition sparse laplacian',
    ]);

    const norm1 = Math.sqrt(dotProduct(v1!, v1!));
    expect(norm1).toBeCloseTo(1.0, 5);

    const vQueryAgain = await provider.embedQuery('verify user token decode jwt');
    expect(Array.from(vQueryAgain)).toEqual(Array.from(v2!));

    const simRelated = dotProduct(v1!, v2!);
    const simUnrelated = dotProduct(v1!, vUnrelated!);
    expect(simRelated).toBeGreaterThan(simUnrelated);
    expect(simRelated).toBeGreaterThan(0.45);
  });

  it('OpenAI và Gemini ném EmbeddingProviderError(MISSING_API_KEY) khi thiếu khóa', async () => {
    delete process.env.OPENAI_API_KEY;
    delete process.env.GEMINI_API_KEY;

    const openai = new OpenAIEmbeddingProvider({});
    await expect(openai.init()).rejects.toMatchObject({
      name: 'EmbeddingProviderError',
      code: 'MISSING_API_KEY',
    });

    const gemini = new GeminiEmbeddingProvider({});
    await expect(gemini.embedQuery('hello')).rejects.toMatchObject({
      name: 'EmbeddingProviderError',
      code: 'MISSING_API_KEY',
    });
  });

  it('OpenAIEmbeddingProvider gọi fetch đúng endpoint, header và chuẩn hóa L2 (mocked)', async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          data: [
            { index: 1, embedding: [0, 3, 4] },
            { index: 0, embedding: [3, 4, 0] },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const provider = createEmbeddingProvider({
      provider: 'openai',
      apiKey: 'sk-test-secret',
      apiBaseUrl: 'https://mock-openai.local/v1/',
      model: 'text-embedding-3-small',
    });

    const vectors = await provider.embedBatch(['first', 'second']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://mock-openai.local/v1/embeddings');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-test-secret');

    expect(vectors).toHaveLength(2);
    expect(vectors[0]![0]).toBeCloseTo(0.6, 5);
    expect(vectors[0]![1]).toBeCloseTo(0.8, 5);
    expect(vectors[1]![1]).toBeCloseTo(0.6, 5);
    expect(vectors[1]![2]).toBeCloseTo(0.8, 5);
  });

  it('GeminiEmbeddingProvider gọi fetch đúng batchEmbedContents và xử lý lỗi HTTP (mocked)', async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          embeddings: [{ values: [0, 0, 5] }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const provider = createEmbeddingProvider({
      provider: 'gemini',
      apiKey: 'gm-test-secret',
      apiBaseUrl: 'https://mock-gemini.local/v1beta',
    });

    const vec = await provider.embedQuery('test query');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      'https://mock-gemini.local/v1beta/models/text-embedding-004:batchEmbedContents',
    );
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('gm-test-secret');
    expect(vec[2]).toBeCloseTo(1.0, 5);

    globalThis.fetch = vi.fn(async () => new Response('quota exceeded', { status: 429 })) as unknown as typeof fetch;
    await expect(provider.embedQuery('retry')).rejects.toThrow(EmbeddingProviderError);
  });

  it(
    'LocalOnnxEmbeddingProvider bọc lỗi khởi tạo kèm gợi ý fallback hashed-ngram',
    async () => {
      const provider = new LocalOnnxEmbeddingProvider({
        model: 'invalid/local/nonexistent/model-xyz',
        cacheDir: './.codeatlas/test-nonexistent-cache',
      });
      // Chặn tải từ xa qua mock fetch toàn cục — không bao giờ tải model thật.
      globalThis.fetch = vi.fn(async () => {
        throw new Error('Offline test environment: network disabled');
      }) as unknown as typeof fetch;

      await expect(provider.init()).rejects.toMatchObject({
        name: 'EmbeddingProviderError',
        code: 'ONNX_INIT_FAILED',
        message: expect.stringContaining('hashed-ngram'),
      });
    },
    20000,
  );

  it('listAvailableEmbeddingProviders liệt kê đủ 4 providers không tải model', async () => {
    delete process.env.OPENAI_API_KEY;
    process.env.GEMINI_API_KEY = 'dummy-key';

    const list = await listAvailableEmbeddingProviders();
    expect(list.map((p) => p.id)).toEqual(['local-onnx', 'hashed-ngram', 'openai', 'gemini']);
    expect(list.find((p) => p.id === 'hashed-ngram')?.available).toBe(true);
    expect(list.find((p) => p.id === 'openai')?.available).toBe(false);
    expect(list.find((p) => p.id === 'gemini')?.available).toBe(true);
    expect(list.find((p) => p.id === 'local-onnx')?.available).toBe(true);
  });

  it('synthesizeGraphRagAnswer tạo trích dẫn filePath:startLine-endLine qua mocked fetch', async () => {
    const hits: RetrievalHit[] = [
      {
        nodeId: 'sym:ts/service.ts#UserRecord.summary',
        name: 'summary',
        qualifiedName: 'UserRecord.summary',
        kind: 'method',
        filePath: 'ts/service.ts',
        language: 'typescript',
        range: { start: { line: 16, column: 2 }, end: { line: 19, column: 3 } },
        rank: 1,
        score: 0.9,
        scoreBreakdown: { finalScore: 0.9 },
        matchedTerms: ['summary'],
        snippet: 'summary(): string { return createAuditStamp("user"); }',
        tokenCount: 14,
      },
    ];

    await expect(
      synthesizeGraphRagAnswer({
        query: 'How does UserRecord.summary work?',
        hits,
        config: { provider: 'openai', apiKey: '' },
      }),
    ).rejects.toMatchObject({ code: 'MISSING_API_KEY' });

    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: 'UserRecord.summary formats the audit stamp at ts/service.ts:16-19.',
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as unknown as typeof fetch;

    const synth = await synthesizeGraphRagAnswer({
      query: 'How does UserRecord.summary work?',
      hits,
      config: { provider: 'gemini', apiKey: 'gm-synth-key' },
    });

    expect(synth.provider).toBe('gemini');
    expect(synth.answer).toContain('ts/service.ts:16-19');
    expect(synth.citations).toEqual([
      {
        nodeId: 'sym:ts/service.ts#UserRecord.summary',
        filePath: 'ts/service.ts',
        startLine: 16,
        endLine: 19,
      },
    ]);
  });
});
