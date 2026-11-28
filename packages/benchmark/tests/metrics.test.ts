import { describe, expect, it } from 'vitest';
import {
  aggregateRetrievalEvalMetrics,
  computeLatencyPercentiles,
  computeMRR,
  computeNDCGAtK,
  computePrecisionAtK,
  computeRecallAtK,
  deduplicateRankedFiles,
} from '../src/index.js';

describe('benchmark IR & latency metrics', () => {
  it('deduplicates file rankings while normalizing Windows paths and preserving rank order', () => {
    const deduped = deduplicateRankedFiles([
      '.\\auth\\bearerGate.ts',
      'auth/bearerGate.ts',
      'billing\\checkout.ts',
      './auth/clockWindow.ts',
      'billing/checkout.ts',
    ]);

    expect(deduped).toEqual([
      'auth/bearerGate.ts',
      'billing/checkout.ts',
      'auth/clockWindow.ts',
    ]);
  });

  it('computes hand-verified Recall@k across deduplicated rankings and edge cases', () => {
    const retrieved = ['a.ts', 'a.ts', 'b.ts', 'c.ts'];
    const gt = ['b.ts', 'd.ts'];

    expect(computeRecallAtK(retrieved, gt, 1)).toBe(0);
    expect(computeRecallAtK(retrieved, gt, 2)).toBe(0.5);
    expect(computeRecallAtK(retrieved, gt, 5)).toBe(0.5);
    expect(computeRecallAtK(retrieved, gt, 0)).toBe(0);
    expect(computeRecallAtK([], gt, 5)).toBe(0);
    expect(computeRecallAtK(retrieved, [], 5)).toBe(0);
  });

  it('computes hand-verified Precision@k using min(k, |retrieved|) denominator', () => {
    const retrieved = ['a.ts', 'a.ts', 'b.ts'];
    const gt = ['a.ts', 'c.ts'];

    expect(computePrecisionAtK(retrieved, gt, 1)).toBe(1);
    expect(computePrecisionAtK(retrieved, gt, 2)).toBe(0.5);
    // Chỉ có 2 tệp duy nhất sau khử trùng lặp, nên mẫu số là min(5, 2) = 2.
    expect(computePrecisionAtK(retrieved, gt, 5)).toBe(0.5);
    expect(computePrecisionAtK([], gt, 5)).toBe(0);
  });

  it('computes hand-verified MRR over deduplicated file ranks', () => {
    expect(computeMRR(['x.ts', 'x.ts', 'y.ts', 'z.ts'], ['y.ts', 'z.ts'])).toBe(0.5);
    expect(computeMRR(['y.ts', 'x.ts'], ['y.ts'])).toBe(1);
    expect(computeMRR(['a.ts', 'b.ts'], ['c.ts'])).toBe(0);
    expect(computeMRR(['a.ts'], [])).toBe(0);
  });

  it('computes hand-verified binary NDCG@k without double-counting duplicate files', () => {
    const gt = ['a.ts', 'b.ts'];
    const idcg3 = 1 / Math.log2(2) + 1 / Math.log2(3);

    // Xếp hạng không lý tưởng: ['x.ts', 'a.ts', 'b.ts'] -> DCG = 1/log2(3) + 1/log2(4)
    const expectedSuboptimal = (1 / Math.log2(3) + 1 / Math.log2(4)) / idcg3;
    expect(computeNDCGAtK(['x.ts', 'a.ts', 'b.ts'], gt, 3)).toBeCloseTo(
      expectedSuboptimal,
      10,
    );

    // Xếp hạng lý tưởng đạt 1.0
    expect(computeNDCGAtK(['a.ts', 'b.ts', 'x.ts'], gt, 3)).toBeCloseTo(1, 10);

    // Tệp trùng lặp không được cộng dồn DCG lần 2: dedup = ['a.ts', 'x.ts']
    expect(computeNDCGAtK(['a.ts', 'a.ts', 'x.ts'], gt, 3)).toBeCloseTo(
      1 / idcg3,
      10,
    );
    expect(computeNDCGAtK(['a.ts'], gt, 0)).toBe(0);
  });

  it('computes exact R-7 linear interpolation latency percentiles', () => {
    expect(computeLatencyPercentiles([])).toEqual({
      count: 0,
      minMs: 0,
      meanMs: 0,
      p50Ms: 0,
      p95Ms: 0,
      p99Ms: 0,
      maxMs: 0,
    });

    expect(computeLatencyPercentiles([12.5])).toEqual({
      count: 1,
      minMs: 12.5,
      meanMs: 12.5,
      p50Ms: 12.5,
      p95Ms: 12.5,
      p99Ms: 12.5,
      maxMs: 12.5,
    });

    const stats = computeLatencyPercentiles([40, 10, 30, 20]);
    expect(stats.count).toBe(4);
    expect(stats.minMs).toBe(10);
    expect(stats.meanMs).toBe(25);
    expect(stats.p50Ms).toBe(25);
    expect(stats.p95Ms).toBe(38.5);
    expect(stats.p99Ms).toBe(39.7);
    expect(stats.maxMs).toBe(40);
  });

  it('aggregates RetrievalEvalMetrics macro averages and graphOnlyHitRate', () => {
    const agg = aggregateRetrievalEvalMetrics(
      'graph-augmented',
      [
        { recallAt5: 1, recallAt10: 1, precisionAt5: 0.4, mrr: 1, ndcgAt10: 1 },
        { recallAt5: 0.5, recallAt10: 1, precisionAt5: 0.2, mrr: 0.5, ndcgAt10: 0.6 },
      ],
      [4, 8],
      [true, false],
    );

    expect(agg.mode).toBe('graph-augmented');
    expect(agg.recallAt5).toBe(0.75);
    expect(agg.recallAt10).toBe(1);
    expect(agg.precisionAt5).toBe(0.3);
    expect(agg.mrr).toBe(0.75);
    expect(agg.ndcgAt10).toBe(0.8);
    expect(agg.graphOnlyHitRate).toBe(0.5);
    expect(agg.latency.meanMs).toBe(6);
    expect(agg.latency.p50Ms).toBe(6);
  });
});
