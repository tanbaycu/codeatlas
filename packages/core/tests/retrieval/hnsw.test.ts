import { describe, expect, it } from 'vitest';
import { HnswIndex } from '../../src/retrieval/index.js';

function createPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generateClusteredVectors(
  count: number,
  dimensions: number,
  numClusters: number,
  seed: number,
): { vectors: Float32Array[]; queries: Float32Array[] } {
  const rand = createPrng(seed);
  const centroids: Float32Array[] = [];
  for (let c = 0; c < numClusters; c++) {
    const centroid = new Float32Array(dimensions);
    for (let d = 0; d < dimensions; d++) {
      centroid[d] = rand() * 2 - 1;
    }
    centroids.push(centroid);
  }

  const vectors: Float32Array[] = [];
  for (let i = 0; i < count; i++) {
    const center = centroids[i % numClusters]!;
    const vec = new Float32Array(dimensions);
    for (let d = 0; d < dimensions; d++) {
      vec[d] = center[d]! + (rand() * 2 - 1) * 0.25;
    }
    vectors.push(vec);
  }

  const queries: Float32Array[] = [];
  for (let q = 0; q < 20; q++) {
    const center = centroids[q % numClusters]!;
    const vec = new Float32Array(dimensions);
    for (let d = 0; d < dimensions; d++) {
      vec[d] = center[d]! + (rand() * 2 - 1) * 0.2;
    }
    queries.push(vec);
  }

  return { vectors, queries };
}

function computeRecallAtK(
  approxIds: string[],
  exactIds: string[],
): number {
  const exactSet = new Set(exactIds);
  let hits = 0;
  for (const id of approxIds) {
    if (exactSet.has(id)) {
      hits++;
    }
  }
  return exactSet.size > 0 ? hits / exactSet.size : 1;
}

describe('HnswIndex (Custom Float32Array HNSW)', () => {
  it('xử lý an toàn chỉ mục rỗng, chỉ mục nhỏ và chuẩn hóa L2', () => {
    const empty = new HnswIndex(4, { seed: 7 });
    expect(empty.size()).toBe(0);
    expect(empty.search(new Float32Array([1, 0, 0, 0]), 5)).toEqual([]);
    expect(empty.exactSearch(new Float32Array([1, 0, 0, 0]), 5)).toEqual([]);

    const small = new HnswIndex(4, { M: 8, efConstruction: 32, efSearch: 16, seed: 7 });
    small.add('v1', new Float32Array([3, 4, 0, 0]));
    small.add('v2', new Float32Array([0, 0, 5, 0]));
    expect(small.size()).toBe(2);

    // Vector chưa chuẩn hóa [6, 8, 0, 0] cùng hướng với [3, 4, 0, 0] -> cosine = 1.0
    const hits = small.search(new Float32Array([6, 8, 0, 0]), 2);
    expect(hits[0]!.id).toBe('v1');
    expect(hits[0]!.score).toBeCloseTo(1.0, 5);
    expect(hits[1]!.id).toBe('v2');
    expect(hits[1]!.score).toBeCloseTo(0.0, 5);

    expect(() => small.add('bad', new Float32Array([1, 2]))).toThrow(/mismatch/i);
  });

  it(
    'đạt Recall@10 >= 0.95 so với exactSearch trên >= 250 vector phân cụm 32d và 64d',
    () => {
      for (const dimensions of [32, 64]) {
        const { vectors, queries } = generateClusteredVectors(280, dimensions, 10, 1337 + dimensions);
        const index = new HnswIndex(dimensions, {
          M: 16,
          efConstruction: 100,
          efSearch: 64,
          seed: 2026,
        });

        for (let i = 0; i < vectors.length; i++) {
          index.add(`vec:${i}`, vectors[i]!);
        }

        expect(index.size()).toBe(280);
        expect(index.getParams()).toEqual({
          M: 16,
          efConstruction: 100,
          efSearch: 64,
          seed: 2026,
        });

        let recallSum = 0;
        for (const query of queries) {
          const approx = index.search(query, 10);
          const exact = index.exactSearch(query, 10);
          recallSum += computeRecallAtK(
            approx.map((h) => h.id),
            exact.map((h) => h.id),
          );
        }
        const meanRecall = recallSum / queries.length;
        expect(meanRecall).toBeGreaterThanOrEqual(0.95);
      }
    },
    20_000,
  );

  it(
    'serialize/deserialize nhị phân bảo toàn chính xác tuyệt đối kết quả và Recall',
    () => {
      const dimensions = 32;
      const { vectors, queries } = generateClusteredVectors(260, dimensions, 8, 99);
      const index = new HnswIndex(dimensions, {
        M: 16,
        efConstruction: 100,
        efSearch: 64,
        seed: 42,
      });

      for (let i = 0; i < vectors.length; i++) {
        index.add(`node:${i}`, vectors[i]!);
      }

      const blob = index.serialize();
      // Mô phỏng Buffer có byteOffset lệch biên 4-byte giống khi đọc từ SQLite BLOB.
      const unalignedWrapper = new Uint8Array(blob.byteLength + 3);
      unalignedWrapper.set(blob, 3);
      const unalignedSlice = unalignedWrapper.subarray(3);

      const restored = HnswIndex.deserialize(unalignedSlice);
      expect(restored.size()).toBe(index.size());
      expect(restored.getParams()).toEqual(index.getParams());

      for (const query of queries) {
        const origHits = index.search(query, 10);
        const restoredHits = restored.search(query, 10);
        expect(restoredHits.map((h) => h.id)).toEqual(origHits.map((h) => h.id));
        for (let k = 0; k < origHits.length; k++) {
          expect(restoredHits[k]!.score).toBeCloseTo(origHits[k]!.score, 6);
        }
      }
    },
    20_000,
  );
});
