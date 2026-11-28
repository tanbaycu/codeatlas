import { resolve } from 'node:path';
import type {
  EmbeddingProviderConfig,
  EmbeddingProviderId,
  EmbeddingProviderInfo,
} from '../types/index.js';
import { tokenizeCode } from './tokenizer.js';

const DEFAULT_HASHED_DIMS = 384;
const DEFAULT_ONNX_MODEL = 'Xenova/all-MiniLM-L6-v2';
const DEFAULT_ONNX_CACHE_DIR = '.codeatlas/models';
const DEFAULT_OPENAI_MODEL = 'text-embedding-3-small';
const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_GEMINI_MODEL = 'text-embedding-004';
const DEFAULT_GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

/**
 * Lỗi chuẩn hóa từ tầng Embedding Provider (thiếu API key, lỗi ONNX runtime hoặc lỗi gọi API từ xa).
 * Không bao giờ chứa `apiKey` trong message hoặc details.
 */
export class EmbeddingProviderError extends Error {
  public readonly code: string;
  public readonly details?: unknown;

  constructor(code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'EmbeddingProviderError';
    this.code = code;
    this.details = details;
  }
}

/**
 * Giao diện thống nhất cho cả Local Offline Provider (`local-onnx`, `hashed-ngram`)
 * lẫn Remote API Provider (`openai`, `gemini`).
 */
export interface EmbeddingProvider {
  readonly id: EmbeddingProviderId;
  readonly modelId: string;
  readonly dimensions: number;
  init(): Promise<void>;
  embedBatch(texts: string[]): Promise<Float32Array[]>;
  embedQuery(text: string): Promise<Float32Array>;
}

function l2Normalize(vec: Float32Array): Float32Array {
  let normSq = 0;
  for (let i = 0; i < vec.length; i++) {
    const val = vec[i]!;
    normSq += val * val;
  }
  const norm = Math.sqrt(normSq);
  if (norm > 0 && Number.isFinite(norm)) {
    const inv = 1 / norm;
    for (let i = 0; i < vec.length; i++) {
      vec[i] = vec[i]! * inv;
    }
  }
  return vec;
}

function fnv1a32(text: string, seedOffset: number): number {
  let hash = (0x811c9dc5 ^ seedOffset) >>> 0;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/**
 * Provider `hashed-ngram` thuần JS 100% offline, tất định, không cần mạng hay tải trọng số model.
 *
 * Cơ chế:
 * - Áp dụng Signed Feature Hashing (Weinberger et al.) lên các code token (`tokenizeCode`)
 *   kết hợp ký tự 3-gram có biên `^...$` vào không gian vector `dimensions` (mặc định 384d),
 *   sau đó chuẩn hóa L2 để dùng trực tiếp tích vô hướng trong HNSW.
 * - Dùng làm fallback an toàn trong CI/test offline hoặc máy giới hạn RAM.
 *
 * Độ phức tạp: O(L) cho mỗi văn bản độ dài L.
 */
export class DeterministicHashEmbeddingProvider implements EmbeddingProvider {
  public readonly id: EmbeddingProviderId = 'hashed-ngram';
  public readonly modelId: string;
  public readonly dimensions: number;

  constructor(config?: Partial<EmbeddingProviderConfig>) {
    this.modelId = config?.model?.trim() || 'hashed-ngram-v1';
    this.dimensions = Math.max(32, Math.floor(config?.dimensions ?? DEFAULT_HASHED_DIMS));
  }

  async init(): Promise<void> {
    // Không cần khởi tạo tài nguyên ngoài hay mạng.
  }

  async embedBatch(texts: string[]): Promise<Float32Array[]> {
    return texts.map((text) => this.embedSingle(text));
  }

  async embedQuery(text: string): Promise<Float32Array> {
    return this.embedSingle(text);
  }

  private embedSingle(text: string): Float32Array {
    const vec = new Float32Array(this.dimensions);
    const tokens = tokenizeCode(text);
    if (tokens.length === 0) {
      return vec;
    }

    for (const token of tokens) {
      this.accumulateFeature(`t:${token}`, 1.5, vec);
      const padded = `^${token}$`;
      for (let i = 0; i <= padded.length - 3; i++) {
        const gram = padded.slice(i, i + 3);
        this.accumulateFeature(`g:${gram}`, 0.5, vec);
      }
    }

    return l2Normalize(vec);
  }

  private accumulateFeature(feature: string, weight: number, vec: Float32Array): void {
    const bucket = fnv1a32(feature, 0x9e3779b9) % this.dimensions;
    const signHash = fnv1a32(feature, 0x85ebca6b);
    const sign = (signHash & 1) === 0 ? 1 : -1;
    vec[bucket] = vec[bucket]! + sign * weight;
  }
}

type FeatureExtractionFn = (
  texts: string | string[],
  options?: { pooling?: 'mean' | 'none' | 'cls'; normalize?: boolean },
) => Promise<{ data: ArrayLike<number>; dims: number[] }>;

/**
 * Provider `local-onnx` dùng `@huggingface/transformers` (ONNX Runtime Node) chạy cục bộ hoàn toàn.
 * Nạp động lazy `import('@huggingface/transformers')` trong `init()` để không ảnh hưởng tốc độ khởi động
 * khi dùng provider khác hoặc trong môi trường test offline.
 */
export class LocalOnnxEmbeddingProvider implements EmbeddingProvider {
  public readonly id: EmbeddingProviderId = 'local-onnx';
  public readonly modelId: string;
  private _dimensions: number;
  private readonly cacheDir: string;
  private extractor: FeatureExtractionFn | null = null;
  private initPromise: Promise<void> | null = null;

  constructor(config?: Partial<EmbeddingProviderConfig>) {
    this.modelId = config?.model?.trim() || DEFAULT_ONNX_MODEL;
    this._dimensions = Math.max(1, Math.floor(config?.dimensions ?? DEFAULT_HASHED_DIMS));
    this.cacheDir = resolve(config?.cacheDir?.trim() || DEFAULT_ONNX_CACHE_DIR);
  }

  get dimensions(): number {
    return this._dimensions;
  }

  async init(): Promise<void> {
    if (this.extractor) {
      return;
    }
    if (!this.initPromise) {
      this.initPromise = this.loadPipeline().catch((error) => {
        this.initPromise = null;
        throw error;
      });
    }
    await this.initPromise;
  }

  async embedBatch(texts: string[]): Promise<Float32Array[]> {
    if (texts.length === 0) {
      return [];
    }

    await this.init();
    const extractor = this.extractor!;
    const results: Float32Array[] = [];
    const microBatchSize = 16;

    try {
      for (let start = 0; start < texts.length; start += microBatchSize) {
        const slice = texts.slice(start, start + microBatchSize);
        const tensor = await extractor(slice, { pooling: 'mean', normalize: true });
        const dims = tensor.dims;
        const dim = dims.length >= 2 ? dims[dims.length - 1]! : dims[0] ?? this._dimensions;
        this._dimensions = dim;

        for (let row = 0; row < slice.length; row++) {
          const vec = new Float32Array(dim);
          const offset = row * dim;
          for (let d = 0; d < dim; d++) {
            vec[d] = Number(tensor.data[offset + d] ?? 0);
          }
          results.push(l2Normalize(vec));
        }
      }
      return results;
    } catch (error) {
      if (error instanceof EmbeddingProviderError) {
        throw error;
      }
      const message = error instanceof Error ? error.message : String(error);
      throw new EmbeddingProviderError(
        'ONNX_EMBED_FAILED',
        `Failed to run local-onnx embeddings for model "${this.modelId}". You can switch to the offline "hashed-ngram" provider as fallback. Detail: ${message}`,
      );
    }
  }

  async embedQuery(text: string): Promise<Float32Array> {
    const batch = await this.embedBatch([text]);
    return batch[0]!;
  }

  private async loadPipeline(): Promise<void> {
    try {
      const transformers = await import('@huggingface/transformers');
      transformers.env.cacheDir = this.cacheDir;
      transformers.env.allowLocalModels = true;
      const pipe = await transformers.pipeline('feature-extraction', this.modelId, {
        dtype: 'q8',
      });
      this.extractor = pipe as unknown as FeatureExtractionFn;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new EmbeddingProviderError(
        'ONNX_INIT_FAILED',
        `Failed to initialize local-onnx model "${this.modelId}" (cacheDir: ${this.cacheDir}). Ensure network access or cached ONNX weights, or use the offline "hashed-ngram" fallback provider. Detail: ${message}`,
      );
    }
  }
}

/**
 * Provider OpenAI Embeddings API dùng thuần `fetch`, hỗ trợ cấu hình `apiBaseUrl`.
 */
export class OpenAIEmbeddingProvider implements EmbeddingProvider {
  public readonly id: EmbeddingProviderId = 'openai';
  public readonly modelId: string;
  private _dimensions: number;
  private readonly explicitDimensions?: number;
  private readonly apiKey: string;
  private readonly apiBaseUrl: string;

  constructor(config?: Partial<EmbeddingProviderConfig>) {
    this.modelId = config?.model?.trim() || DEFAULT_OPENAI_MODEL;
    this.explicitDimensions = config?.dimensions;
    this._dimensions = Math.max(1, Math.floor(config?.dimensions ?? 1536));
    this.apiKey = config?.apiKey?.trim() || process.env.OPENAI_API_KEY?.trim() || '';
    this.apiBaseUrl = (config?.apiBaseUrl?.trim() || DEFAULT_OPENAI_BASE_URL).replace(
      /\/+$/,
      '',
    );
  }

  get dimensions(): number {
    return this._dimensions;
  }

  async init(): Promise<void> {
    if (!this.apiKey) {
      throw new EmbeddingProviderError(
        'MISSING_API_KEY',
        'OpenAI API key is required. Pass apiKey in request or set OPENAI_API_KEY.',
      );
    }
  }

  async embedBatch(texts: string[]): Promise<Float32Array[]> {
    await this.init();
    if (texts.length === 0) {
      return [];
    }

    const endpoint = `${this.apiBaseUrl}/embeddings`;
    const results: Float32Array[] = [];
    const batchSize = 64;

    for (let start = 0; start < texts.length; start += batchSize) {
      const batch = texts.slice(start, start + batchSize);
      const bodyPayload: Record<string, unknown> = {
        model: this.modelId,
        input: batch,
      };
      if (this.explicitDimensions !== undefined) {
        bodyPayload.dimensions = this.explicitDimensions;
      }

      let response: Response;
      try {
        response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${this.apiKey}`,
          },
          body: JSON.stringify(bodyPayload),
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new EmbeddingProviderError(
          'OPENAI_NETWORK_ERROR',
          `Failed to connect to OpenAI Embeddings API (${endpoint}): ${message}`,
        );
      }

      if (!response.ok) {
        const detailText = await response.text().catch(() => '');
        throw new EmbeddingProviderError(
          'OPENAI_API_ERROR',
          `OpenAI Embeddings API returned HTTP ${response.status}: ${detailText || response.statusText}`,
          { status: response.status },
        );
      }

      const data = (await response.json()) as {
        data?: Array<{ index: number; embedding: number[] }>;
      };
      if (!data.data || !Array.isArray(data.data) || data.data.length !== batch.length) {
        throw new EmbeddingProviderError(
          'OPENAI_INVALID_RESPONSE',
          'OpenAI Embeddings API returned an unexpected payload shape.',
        );
      }

      const sorted = [...data.data].sort((a, b) => a.index - b.index);
      for (const item of sorted) {
        const vec = l2Normalize(Float32Array.from(item.embedding));
        this._dimensions = vec.length;
        results.push(vec);
      }
    }

    return results;
  }

  async embedQuery(text: string): Promise<Float32Array> {
    const batch = await this.embedBatch([text]);
    return batch[0]!;
  }
}

/**
 * Provider Google Gemini Embeddings API dùng thuần `fetch`, hỗ trợ cấu hình `apiBaseUrl`.
 */
export class GeminiEmbeddingProvider implements EmbeddingProvider {
  public readonly id: EmbeddingProviderId = 'gemini';
  public readonly modelId: string;
  private _dimensions: number;
  private readonly apiKey: string;
  private readonly apiBaseUrl: string;

  constructor(config?: Partial<EmbeddingProviderConfig>) {
    const rawModel = config?.model?.trim() || DEFAULT_GEMINI_MODEL;
    this.modelId = rawModel.replace(/^models\//, '');
    this._dimensions = Math.max(1, Math.floor(config?.dimensions ?? 768));
    this.apiKey = config?.apiKey?.trim() || process.env.GEMINI_API_KEY?.trim() || '';
    this.apiBaseUrl = (config?.apiBaseUrl?.trim() || DEFAULT_GEMINI_BASE_URL).replace(
      /\/+$/,
      '',
    );
  }

  get dimensions(): number {
    return this._dimensions;
  }

  async init(): Promise<void> {
    if (!this.apiKey) {
      throw new EmbeddingProviderError(
        'MISSING_API_KEY',
        'Gemini API key is required. Pass apiKey in request or set GEMINI_API_KEY.',
      );
    }
  }

  async embedBatch(texts: string[]): Promise<Float32Array[]> {
    await this.init();
    if (texts.length === 0) {
      return [];
    }

    const endpoint = `${this.apiBaseUrl}/models/${encodeURIComponent(this.modelId)}:batchEmbedContents`;
    const results: Float32Array[] = [];
    const batchSize = 64;

    for (let start = 0; start < texts.length; start += batchSize) {
      const batch = texts.slice(start, start + batchSize);
      const requests = batch.map((text) => ({
        model: `models/${this.modelId}`,
        content: {
          parts: [{ text }],
        },
      }));

      let response: Response;
      try {
        response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': this.apiKey,
          },
          body: JSON.stringify({ requests }),
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new EmbeddingProviderError(
          'GEMINI_NETWORK_ERROR',
          `Failed to connect to Gemini Embeddings API (${endpoint}): ${message}`,
        );
      }

      if (!response.ok) {
        const detailText = await response.text().catch(() => '');
        throw new EmbeddingProviderError(
          'GEMINI_API_ERROR',
          `Gemini Embeddings API returned HTTP ${response.status}: ${detailText || response.statusText}`,
          { status: response.status },
        );
      }

      const data = (await response.json()) as {
        embeddings?: Array<{ values: number[] }>;
      };
      if (
        !data.embeddings ||
        !Array.isArray(data.embeddings) ||
        data.embeddings.length !== batch.length
      ) {
        throw new EmbeddingProviderError(
          'GEMINI_INVALID_RESPONSE',
          'Gemini Embeddings API returned an unexpected payload shape.',
        );
      }

      for (const item of data.embeddings) {
        const vec = l2Normalize(Float32Array.from(item.values));
        this._dimensions = vec.length;
        results.push(vec);
      }
    }

    return results;
  }

  async embedQuery(text: string): Promise<Float32Array> {
    const batch = await this.embedBatch([text]);
    return batch[0]!;
  }
}

/** Factory khởi tạo `EmbeddingProvider` từ cấu hình yêu cầu. */
export function createEmbeddingProvider(
  config: EmbeddingProviderConfig,
): EmbeddingProvider {
  switch (config.provider) {
    case 'hashed-ngram':
      return new DeterministicHashEmbeddingProvider(config);
    case 'local-onnx':
      return new LocalOnnxEmbeddingProvider(config);
    case 'openai':
      return new OpenAIEmbeddingProvider(config);
    case 'gemini':
      return new GeminiEmbeddingProvider(config);
    default:
      throw new EmbeddingProviderError(
        'UNSUPPORTED_PROVIDER',
        `Unsupported embedding provider: ${String(config.provider)}`,
      );
  }
}

/**
 * Liệt kê tất cả 4 embedding providers và kiểm tra trạng thái sẵn sàng
 * (biến môi trường API key + khả năng nạp `@huggingface/transformers` không cần tải model).
 */
export async function listAvailableEmbeddingProviders(): Promise<EmbeddingProviderInfo[]> {
  let onnxImportable = false;
  try {
    await import('@huggingface/transformers');
    onnxImportable = true;
  } catch {
    onnxImportable = false;
  }

  const hasOpenAiKey = Boolean(process.env.OPENAI_API_KEY?.trim());
  const hasGeminiKey = Boolean(process.env.GEMINI_API_KEY?.trim());

  return [
    {
      id: 'local-onnx',
      label: 'Local ONNX (Transformers.js)',
      defaultModel: DEFAULT_ONNX_MODEL,
      dimensions: DEFAULT_HASHED_DIMS,
      requiresApiKey: false,
      offlineCapable: true,
      available: onnxImportable,
      note: onnxImportable
        ? 'Nạp sẵn @huggingface/transformers + ONNX Runtime; chạy cục bộ sau khi cache model.'
        : 'Không nạp được @huggingface/transformers trên môi trường hiện tại; dùng hashed-ngram để thay thế.',
    },
    {
      id: 'hashed-ngram',
      label: 'Deterministic Hashed N-gram',
      defaultModel: 'hashed-ngram-v1',
      dimensions: DEFAULT_HASHED_DIMS,
      requiresApiKey: false,
      offlineCapable: true,
      available: true,
      note: '100% offline & tất định bằng feature hashing + char 3-gram chuẩn hóa L2.',
    },
    {
      id: 'openai',
      label: 'OpenAI Embeddings API',
      defaultModel: DEFAULT_OPENAI_MODEL,
      dimensions: 1536,
      requiresApiKey: true,
      offlineCapable: false,
      available: hasOpenAiKey,
      note: hasOpenAiKey
        ? 'Phát hiện OPENAI_API_KEY trong môi trường (hoặc truyền API key theo phiên).'
        : 'Cần truyền apiKey theo phiên hoặc thiết lập biến môi trường OPENAI_API_KEY.',
    },
    {
      id: 'gemini',
      label: 'Google Gemini Embeddings API',
      defaultModel: DEFAULT_GEMINI_MODEL,
      dimensions: 768,
      requiresApiKey: true,
      offlineCapable: false,
      available: hasGeminiKey,
      note: hasGeminiKey
        ? 'Phát hiện GEMINI_API_KEY trong môi trường (hoặc truyền API key theo phiên).'
        : 'Cần truyền apiKey theo phiên hoặc thiết lập biến môi trường GEMINI_API_KEY.',
    },
  ];
}
