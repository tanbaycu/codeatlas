import type {
  LatencyPercentiles,
  RetrievalEvalMetrics,
  RetrievalMode,
} from '@codeatlas/core';

/**
 * Chuẩn hóa đường dẫn tệp sang chuẩn POSIX (`/`) và bỏ tiền tố `./` để so khớp nhất quán trên Windows/Linux.
 */
export function normalizeBenchmarkFilePath(filePath: string): string {
  return filePath
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '');
}

/**
 * Khử trùng lặp danh sách đường dẫn tệp đã xếp hạng nhưng vẫn giữ nguyên thứ tự xuất hiện đầu tiên.
 * Quan trọng trong đánh giá IR cấp tệp vì nhiều symbol (function/method) trong cùng một tệp có thể cùng được trả về.
 */
export function deduplicateRankedFiles(retrievedFiles: string[]): string[] {
  const seen = new Set<string>();
  const deduped: string[] = [];
  for (const rawPath of retrievedFiles) {
    const normalized = normalizeBenchmarkFilePath(rawPath);
    if (!normalized || seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
    deduped.push(normalized);
  }
  return deduped;
}

/**
 * Làm tròn số thực tới `decimals` chữ số thập phân để loại nhiễu dấu phẩy động IEEE-754.
 */
export function roundMetric(value: number, decimals = 6): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function buildGroundTruthSet(groundTruthFiles: string[]): Set<string> {
  const gtSet = new Set<string>();
  for (const rawPath of groundTruthFiles) {
    const normalized = normalizeBenchmarkFilePath(rawPath);
    if (normalized) {
      gtSet.add(normalized);
    }
  }
  return gtSet;
}

/**
 * Tính Recall@k trên danh sách tệp đã khử trùng lặp theo thứ tự xếp hạng:
 *
 *   Recall@k = |retrieved[:k] ∩ groundTruth| / |groundTruth|
 *
 * Đo lường tỷ lệ tệp đích thực sự được bao phủ trong top-k kết quả. Trả về 0 nếu k <= 0 hoặc tập chuẩn rỗng.
 */
export function computeRecallAtK(
  retrievedFiles: string[],
  groundTruthFiles: string[],
  k: number,
): number {
  const gtSet = buildGroundTruthSet(groundTruthFiles);
  const kInt = Math.floor(k);
  if (kInt <= 0 || gtSet.size === 0) {
    return 0;
  }

  const ranked = deduplicateRankedFiles(retrievedFiles).slice(0, kInt);
  let hits = 0;
  for (const file of ranked) {
    if (gtSet.has(file)) {
      hits += 1;
    }
  }
  return hits / gtSet.size;
}

/**
 * Tính Precision@k trên danh sách tệp đã khử trùng lặp theo thứ tự xếp hạng:
 *
 *   Precision@k = |retrieved[:k] ∩ groundTruth| / min(k, |retrieved|)
 *
 * Chia cho min(k, |retrieved|) thay vì k cố định để không phạt oan khi hệ thống trả về ít hơn k tệp duy nhất.
 */
export function computePrecisionAtK(
  retrievedFiles: string[],
  groundTruthFiles: string[],
  k: number,
): number {
  const gtSet = buildGroundTruthSet(groundTruthFiles);
  const kInt = Math.floor(k);
  const ranked = deduplicateRankedFiles(retrievedFiles);
  const denom = Math.min(kInt, ranked.length);
  if (kInt <= 0 || denom <= 0 || gtSet.size === 0) {
    return 0;
  }

  let hits = 0;
  for (const file of ranked.slice(0, kInt)) {
    if (gtSet.has(file)) {
      hits += 1;
    }
  }
  return hits / denom;
}

/**
 * Tính Mean Reciprocal Rank (MRR) cho một truy vấn:
 *
 *   MRR = 1 / firstRelevantRank   (nếu tìm thấy tệp thuộc groundTruth tại hạng 1-based r)
 *       = 0                       (nếu không có tệp liên quan nào trong danh sách)
 *
 * Phản ánh mức độ ưu tiên đưa tệp đúng đầu tiên lên top đầu cho lập trình viên.
 */
export function computeMRR(
  retrievedFiles: string[],
  groundTruthFiles: string[],
): number {
  const gtSet = buildGroundTruthSet(groundTruthFiles);
  if (gtSet.size === 0) {
    return 0;
  }

  const ranked = deduplicateRankedFiles(retrievedFiles);
  for (let idx = 0; idx < ranked.length; idx += 1) {
    if (gtSet.has(ranked[idx]!)) {
      return 1 / (idx + 1);
    }
  }
  return 0;
}

/**
 * Tính Normalized Discounted Cumulative Gain tại k (NDCG@k) với nhãn liên quan nhị phân (0/1):
 *
 *   DCG@k  = Σ_{i=0}^{min(k,|R|)-1}  rel_i / log2(i + 2)
 *   IDCG@k = Σ_{i=0}^{min(k,|GT|)-1} 1 / log2(i + 2)
 *   NDCG@k = DCG@k / IDCG@k
 *
 * Đánh giá đồng thời cả độ bao phủ lẫn thứ tự xếp hạng các tệp liên quan trong top-k.
 */
export function computeNDCGAtK(
  retrievedFiles: string[],
  groundTruthFiles: string[],
  k: number,
): number {
  const gtSet = buildGroundTruthSet(groundTruthFiles);
  const kInt = Math.floor(k);
  if (kInt <= 0 || gtSet.size === 0) {
    return 0;
  }

  const ranked = deduplicateRankedFiles(retrievedFiles).slice(0, kInt);
  let dcg = 0;
  for (let i = 0; i < ranked.length; i += 1) {
    if (gtSet.has(ranked[i]!)) {
      dcg += 1 / Math.log2(i + 2);
    }
  }

  const idealCount = Math.min(kInt, gtSet.size);
  let idcg = 0;
  for (let i = 0; i < idealCount; i += 1) {
    idcg += 1 / Math.log2(i + 2);
  }

  return idcg > 0 ? dcg / idcg : 0;
}

/**
 * Tính các phân vị độ trễ theo phương pháp nội suy tuyến tính R-7:
 *   pos = (p / 100) * (n - 1)
 *   val = sorted[floor(pos)] * (1 - frac) + sorted[ceil(pos)] * frac
 *
 * Đảm bảo tính đơn điệu `minMs <= p50Ms <= p95Ms <= p99Ms <= maxMs` trên mọi kích thước mẫu.
 */
export function computeLatencyPercentiles(latenciesMs: number[]): LatencyPercentiles {
  const valid = latenciesMs
    .filter((value) => Number.isFinite(value) && value >= 0)
    .sort((a, b) => a - b);

  if (valid.length === 0) {
    return {
      count: 0,
      minMs: 0,
      meanMs: 0,
      p50Ms: 0,
      p95Ms: 0,
      p99Ms: 0,
      maxMs: 0,
    };
  }

  const interpolate = (percentile: number): number => {
    const idx = (percentile / 100) * (valid.length - 1);
    const lo = Math.floor(idx);
    const hi = Math.ceil(idx);
    const frac = idx - lo;
    return valid[lo]! * (1 - frac) + valid[hi]! * frac;
  };

  const sum = valid.reduce((acc, item) => acc + item, 0);

  return {
    count: valid.length,
    minMs: roundMetric(valid[0]!, 4),
    meanMs: roundMetric(sum / valid.length, 4),
    p50Ms: roundMetric(interpolate(50), 4),
    p95Ms: roundMetric(interpolate(95), 4),
    p99Ms: roundMetric(interpolate(99), 4),
    maxMs: roundMetric(valid[valid.length - 1]!, 4),
  };
}

/** Chỉ số đánh giá trung gian của một case đơn lẻ trước khi tổng hợp toàn bộ dataset. */
export interface CaseRetrievalMetricsInput {
  recallAt5: number;
  recallAt10: number;
  precisionAt5: number;
  mrr: number;
  ndcgAt10: number;
}

/**
 * Tổng hợp các độ đo IR trung bình cộng (macro-average) qua tập mẫu đánh giá,
 * kèm phân vị độ trễ và tỷ lệ case được mở rộng đồ thị cứu hộ (`graphOnlyHitRate`).
 */
export function aggregateRetrievalEvalMetrics(
  mode: RetrievalMode,
  caseMetrics: CaseRetrievalMetricsInput[],
  latenciesMs: number[],
  graphOnlyFlags?: boolean[],
): RetrievalEvalMetrics {
  const n = caseMetrics.length;
  let sumRecall5 = 0;
  let sumRecall10 = 0;
  let sumPrecision5 = 0;
  let sumMrr = 0;
  let sumNdcg10 = 0;

  for (const item of caseMetrics) {
    sumRecall5 += item.recallAt5;
    sumRecall10 += item.recallAt10;
    sumPrecision5 += item.precisionAt5;
    sumMrr += item.mrr;
    sumNdcg10 += item.ndcgAt10;
  }

  const latency = computeLatencyPercentiles(latenciesMs);
  const graphOnlyHitRate =
    graphOnlyFlags && graphOnlyFlags.length > 0
      ? roundMetric(
          graphOnlyFlags.filter(Boolean).length / graphOnlyFlags.length,
          6,
        )
      : undefined;

  return {
    mode,
    recallAt5: n > 0 ? roundMetric(sumRecall5 / n, 6) : 0,
    recallAt10: n > 0 ? roundMetric(sumRecall10 / n, 6) : 0,
    precisionAt5: n > 0 ? roundMetric(sumPrecision5 / n, 6) : 0,
    mrr: n > 0 ? roundMetric(sumMrr / n, 6) : 0,
    ndcgAt10: n > 0 ? roundMetric(sumNdcg10 / n, 6) : 0,
    latency,
    ...(graphOnlyHitRate !== undefined ? { graphOnlyHitRate } : {}),
  };
}
