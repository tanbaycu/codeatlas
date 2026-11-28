import { compareLex } from '../graph/utils.js';
import type { HnswParams } from '../types/index.js';

const DEFAULT_HNSW_M = 16;
const DEFAULT_EF_CONSTRUCTION = 100;
const DEFAULT_EF_SEARCH = 64;
const INITIAL_CAPACITY = 64;
const MAGIC_BYTES = [0x48, 0x4e, 0x53, 0x57] as const; // 'HNSW'
const SERIALIZATION_VERSION = 1;

export interface HnswSearchHit {
  id: string;
  score: number;
}

interface HeapItem {
  idx: number;
  dist: number;
}

/**
 * Binary Heap tổng quát cho tìm kiếm beam `searchLayer` trong HNSW:
 * - `isMinHeap = true`: lấy phần tử có khoảng cách nhỏ nhất trước (tập ứng viên mở rộng C).
 * - `isMinHeap = false`: lấy phần tử có khoảng cách lớn nhất trước (tập kết quả W giới hạn kích thước `ef`).
 *
 * Độ phức tạp: O(log n) cho `push` và `pop`; O(1) cho `peek`.
 */
class CandidateBinaryHeap {
  private readonly items: HeapItem[] = [];
  private readonly isMinHeap: boolean;

  constructor(isMinHeap: boolean) {
    this.isMinHeap = isMinHeap;
  }

  get size(): number {
    return this.items.length;
  }

  peek(): HeapItem | undefined {
    return this.items[0];
  }

  push(item: HeapItem): void {
    this.items.push(item);
    this.siftUp(this.items.length - 1);
  }

  pop(): HeapItem | undefined {
    const len = this.items.length;
    if (len === 0) {
      return undefined;
    }
    const top = this.items[0]!;
    const last = this.items.pop()!;
    if (len > 1) {
      this.items[0] = last;
      this.siftDown(0);
    }
    return top;
  }

  toArray(): HeapItem[] {
    return [...this.items];
  }

  private hasHigherPriority(a: HeapItem, b: HeapItem): boolean {
    if (this.isMinHeap) {
      return a.dist < b.dist || (a.dist === b.dist && a.idx < b.idx);
    }
    return a.dist > b.dist || (a.dist === b.dist && a.idx > b.idx);
  }

  private siftUp(index: number): void {
    let i = index;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.hasHigherPriority(this.items[i]!, this.items[parent]!)) {
        const tmp = this.items[parent]!;
        this.items[parent] = this.items[i]!;
        this.items[i] = tmp;
        i = parent;
      } else {
        break;
      }
    }
  }

  private siftDown(index: number): void {
    let i = index;
    const len = this.items.length;
    while (true) {
      const left = (i << 1) + 1;
      const right = left + 1;
      let best = i;

      if (left < len && this.hasHigherPriority(this.items[left]!, this.items[best]!)) {
        best = left;
      }
      if (right < len && this.hasHigherPriority(this.items[right]!, this.items[best]!)) {
        best = right;
      }
      if (best === i) {
        break;
      }
      const tmp = this.items[best]!;
      this.items[best] = this.items[i]!;
      this.items[i] = tmp;
      i = best;
    }
  }
}

/**
 * Bộ sinh số giả ngẫu nhiên tất định `mulberry32` (32-bit) dùng để chọn tầng node
 * giúp cấu trúc HNSW tái lập chính xác khi đặt `seed`.
 */
class SeededPrng {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  getState(): number {
    return this.state >>> 0;
  }

  setState(state: number): void {
    this.state = state >>> 0;
  }
}

function l2NormalizeCopy(source: Float32Array, target: Float32Array, targetOffset = 0): void {
  let normSq = 0;
  for (let i = 0; i < source.length; i++) {
    const val = source[i]!;
    normSq += val * val;
  }
  const norm = Math.sqrt(normSq);
  if (norm > 0 && Number.isFinite(norm)) {
    const inv = 1 / norm;
    for (let i = 0; i < source.length; i++) {
      target[targetOffset + i] = source[i]! * inv;
    }
  } else {
    target.fill(0, targetOffset, targetOffset + source.length);
  }
}

/**
 * Chỉ mục tìm kiếm láng giềng gần đúng Hierarchical Navigable Small World (HNSW)
 * tự cài đặt 100%, lưu toàn bộ vector trong vùng nhớ liên tiếp `Float32Array`.
 *
 * Nguyên lý:
 * - Mọi vector khi chèn và truy vấn đều được chuẩn hóa L2: ||v||_2 = 1.
 * - Khi đó độ tương đồng cosine rút gọn thành tích vô hướng:
 *     cos(a, b) = dot(a, b),  khoảng cách = 1 - dot(a, b).
 * - Phân phối tầng theo hàm mũ ngược với m_L = 1 / ln(M), Mmax0 = 2 * M ở tầng đáy.
 * - Tìm kiếm gồm hai pha: hạ tầng tham lam (greedy descent) từ `maxLevel` xuống tầng 1,
 *   và beam search (`searchLayer` với `efSearch`) trên tầng đáy 0.
 *
 * Độ phức tạp:
 * - Chèn (`add`): O(efConstruction * M * log N * d) kỳ vọng.
 * - Truy vấn (`search`): O(efSearch * M * log N * d) kỳ vọng (so với O(N * d) của `exactSearch`).
 */
export class HnswIndex {
  public readonly dimensions: number;
  private readonly params: HnswParams;
  private readonly mMax: number;
  private readonly mMax0: number;
  private readonly mL: number;
  private readonly prng: SeededPrng | null;

  private capacity = INITIAL_CAPACITY;
  private vectors: Float32Array;
  private ids: string[] = [];
  private idToIdx = new Map<string, number>();
  private nodeLevels: number[] = [];
  /** `adjacency[nodeIdx][layer]` = danh sách `nodeIdx` láng giềng ở tầng `layer`. */
  private adjacency: number[][][] = [];

  private entryPoint = -1;
  private maxLevel = -1;

  // Bộ đệm dấu thăm tái sử dụng để `searchLayer` không cần cấp phát lại Set hay mảng O(N) mỗi lượt gọi.
  private visitStamps: Int32Array;
  private currentStamp = 0;

  constructor(dimensions: number, params?: Partial<HnswParams>) {
    if (!Number.isInteger(dimensions) || dimensions <= 0) {
      throw new Error(`HnswIndex requires positive integer dimensions, got: ${dimensions}`);
    }

    const M = Math.max(2, Math.floor(params?.M ?? DEFAULT_HNSW_M));
    const efConstruction = Math.max(
      1,
      Math.floor(params?.efConstruction ?? DEFAULT_EF_CONSTRUCTION),
    );
    const efSearch = Math.max(1, Math.floor(params?.efSearch ?? DEFAULT_EF_SEARCH));
    const seed = params?.seed !== undefined ? Math.floor(params.seed) : undefined;

    this.dimensions = dimensions;
    this.params = {
      M,
      efConstruction,
      efSearch,
      ...(seed !== undefined ? { seed } : {}),
    };
    this.mMax = M;
    this.mMax0 = 2 * M;
    this.mL = 1 / Math.log(M);
    this.prng = seed !== undefined ? new SeededPrng(seed) : null;

    this.vectors = new Float32Array(this.capacity * this.dimensions);
    this.visitStamps = new Int32Array(this.capacity);
  }

  /** Số vector hiện có trong chỉ mục. */
  size(): number {
    return this.ids.length;
  }

  /** Trả về bản sao siêu tham số cấu hình của HNSW. */
  getParams(): HnswParams {
    return { ...this.params };
  }

  /** Chèn (hoặc cập nhật vector nếu `id` đã tồn tại) vào đồ thị HNSW nhiều tầng. */
  add(id: string, vector: Float32Array): void {
    if (vector.length !== this.dimensions) {
      throw new Error(
        `Vector dimension mismatch for "${id}": expected ${this.dimensions}, got ${vector.length}`,
      );
    }

    const existingIdx = this.idToIdx.get(id);
    if (existingIdx !== undefined) {
      l2NormalizeCopy(vector, this.vectors, existingIdx * this.dimensions);
      return;
    }

    const qIdx = this.ids.length;
    this.ensureCapacity(qIdx + 1);

    this.ids.push(id);
    this.idToIdx.set(id, qIdx);
    l2NormalizeCopy(vector, this.vectors, qIdx * this.dimensions);

    const qLevel = this.sampleLevel();
    this.nodeLevels.push(qLevel);
    this.adjacency.push(Array.from({ length: qLevel + 1 }, () => []));

    if (this.entryPoint === -1) {
      this.entryPoint = qIdx;
      this.maxLevel = qLevel;
      return;
    }

    const qOffset = qIdx * this.dimensions;
    let currObj = this.entryPoint;
    let currDist = this.distanceBetweenNodes(qOffset, currObj);

    // Pha 1: Hạ tầng tham lam (ef = 1) từ tầng đỉnh xuống tầng qLevel + 1.
    for (let lc = this.maxLevel; lc > qLevel; lc--) {
      let improved = true;
      while (improved) {
        improved = false;
        const neighbors = this.adjacency[currObj]![lc]!;
        for (let i = 0; i < neighbors.length; i++) {
          const nb = neighbors[i]!;
          const dist = this.distanceBetweenNodes(qOffset, nb);
          if (dist < currDist) {
            currDist = dist;
            currObj = nb;
            improved = true;
          }
        }
      }
    }

    // Pha 2: Beam search với efConstruction từ min(qLevel, maxLevel) xuống tầng đáy 0.
    const topAttachLayer = Math.min(qLevel, this.maxLevel);
    for (let lc = topAttachLayer; lc >= 0; lc--) {
      const candidates = this.searchLayerByNode(
        qOffset,
        currObj,
        this.params.efConstruction,
        lc,
      );
      const selected = this.selectNeighborsSimple(candidates, this.params.M);
      const maxConn = lc === 0 ? this.mMax0 : this.mMax;

      const qNeighbors = this.adjacency[qIdx]![lc]!;
      for (let i = 0; i < selected.length; i++) {
        const nb = selected[i]!;
        if (nb === qIdx) {
          continue;
        }
        qNeighbors.push(nb);

        const nbNeighbors = this.adjacency[nb]![lc]!;
        if (!nbNeighbors.includes(qIdx)) {
          nbNeighbors.push(qIdx);
          if (nbNeighbors.length > maxConn) {
            this.pruneNeighbors(nb, lc, maxConn);
          }
        }
      }

      if (qNeighbors.length > maxConn) {
        this.pruneNeighbors(qIdx, lc, maxConn);
      }

      if (candidates.length > 0) {
        currObj = candidates[0]!.idx;
      }
    }

    if (qLevel > this.maxLevel) {
      this.maxLevel = qLevel;
      this.entryPoint = qIdx;
    }
  }

  /**
   * Tìm `topK` láng giềng gần nhất bằng đồ thị HNSW.
   * Điểm trả về là độ tương đồng cosine trong `[-1, 1]` (lớn hơn là gần hơn).
   */
  search(query: Float32Array, topK: number, efSearch?: number): HnswSearchHit[] {
    if (this.ids.length === 0 || topK <= 0 || this.entryPoint === -1) {
      return [];
    }
    if (query.length !== this.dimensions) {
      throw new Error(
        `Query dimension mismatch: expected ${this.dimensions}, got ${query.length}`,
      );
    }

    const normQuery = new Float32Array(this.dimensions);
    l2NormalizeCopy(query, normQuery, 0);

    let currObj = this.entryPoint;
    let currDist = 1 - this.dotQueryNode(normQuery, currObj);

    for (let lc = this.maxLevel; lc >= 1; lc--) {
      let improved = true;
      while (improved) {
        improved = false;
        const neighbors = this.adjacency[currObj]![lc]!;
        for (let i = 0; i < neighbors.length; i++) {
          const nb = neighbors[i]!;
          const dist = 1 - this.dotQueryNode(normQuery, nb);
          if (dist < currDist) {
            currDist = dist;
            currObj = nb;
            improved = true;
          }
        }
      }
    }

    const ef = Math.max(Math.floor(topK), Math.floor(efSearch ?? this.params.efSearch));
    const candidates = this.searchLayerByQuery(normQuery, currObj, ef, 0);

    const hits: HnswSearchHit[] = candidates.map((item) => ({
      id: this.ids[item.idx]!,
      score: this.dotQueryNode(normQuery, item.idx),
    }));

    hits.sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      return compareLex(a.id, b.id);
    });

    return hits.slice(0, Math.floor(topK));
  }

  /** Tìm kiếm chính xác vét cạn O(N * d) dùng làm baseline đo Recall@k cho HNSW. */
  exactSearch(query: Float32Array, topK: number): HnswSearchHit[] {
    const n = this.ids.length;
    if (n === 0 || topK <= 0) {
      return [];
    }
    if (query.length !== this.dimensions) {
      throw new Error(
        `Query dimension mismatch: expected ${this.dimensions}, got ${query.length}`,
      );
    }

    const normQuery = new Float32Array(this.dimensions);
    l2NormalizeCopy(query, normQuery, 0);

    const hits: HnswSearchHit[] = new Array(n);
    for (let i = 0; i < n; i++) {
      hits[i] = {
        id: this.ids[i]!,
        score: this.dotQueryNode(normQuery, i),
      };
    }

    hits.sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      return compareLex(a.id, b.id);
    });

    return hits.slice(0, Math.floor(topK));
  }

  /**
   * Tuần tự hóa nhị phân toàn bộ đồ thị HNSW + vector `Float32Array` sang `Uint8Array`
   * dùng chuẩn little-endian `DataView` để lưu trực tiếp vào cột BLOB của SQLite.
   */
  serialize(): Uint8Array {
    const encoder = new TextEncoder();
    const encodedIds = this.ids.map((id) => encoder.encode(id));

    // Tính chính xác tổng byte cần cấp phát một lần duy nhất.
    let totalBytes = 4 + 4 * 5 + 1 + 4 * 5; // magic(4) + 5 u32 + hasSeed(1) + seed/n/entry/maxL/prng(20) = 45
    for (let i = 0; i < this.ids.length; i++) {
      totalBytes += 4 + encodedIds[i]!.byteLength; // idLen + idBytes
      totalBytes += 4; // level
      totalBytes += this.dimensions * 4; // float32 vector
      const layers = this.adjacency[i]!;
      for (let l = 0; l < layers.length; l++) {
        totalBytes += 4 + layers[l]!.length * 4; // deg + neighbor indices
      }
    }

    const buffer = new ArrayBuffer(totalBytes);
    const bytes = new Uint8Array(buffer);
    const view = new DataView(buffer);
    let offset = 0;

    for (let i = 0; i < MAGIC_BYTES.length; i++) {
      bytes[offset++] = MAGIC_BYTES[i]!;
    }

    view.setUint32(offset, SERIALIZATION_VERSION, true);
    offset += 4;
    view.setUint32(offset, this.dimensions, true);
    offset += 4;
    view.setUint32(offset, this.params.M, true);
    offset += 4;
    view.setUint32(offset, this.params.efConstruction, true);
    offset += 4;
    view.setUint32(offset, this.params.efSearch, true);
    offset += 4;

    view.setUint8(offset, this.params.seed !== undefined ? 1 : 0);
    offset += 1;
    view.setInt32(offset, this.params.seed ?? 0, true);
    offset += 4;
    view.setUint32(offset, this.ids.length, true);
    offset += 4;
    view.setInt32(offset, this.entryPoint, true);
    offset += 4;
    view.setInt32(offset, this.maxLevel, true);
    offset += 4;
    view.setUint32(offset, this.prng ? this.prng.getState() : 0, true);
    offset += 4;

    for (let i = 0; i < this.ids.length; i++) {
      const idBytes = encodedIds[i]!;
      view.setUint32(offset, idBytes.byteLength, true);
      offset += 4;
      bytes.set(idBytes, offset);
      offset += idBytes.byteLength;

      const level = this.nodeLevels[i]!;
      view.setUint32(offset, level, true);
      offset += 4;

      const vecBase = i * this.dimensions;
      for (let d = 0; d < this.dimensions; d++) {
        view.setFloat32(offset, this.vectors[vecBase + d]!, true);
        offset += 4;
      }

      const layers = this.adjacency[i]!;
      for (let l = 0; l <= level; l++) {
        const neighbors = layers[l]!;
        view.setUint32(offset, neighbors.length, true);
        offset += 4;
        for (let k = 0; k < neighbors.length; k++) {
          view.setUint32(offset, neighbors[k]!, true);
          offset += 4;
        }
      }
    }

    return bytes;
  }

  /** Khôi phục nguyên vẹn `HnswIndex` từ BLOB nhị phân (đảm bảo Recall parity tuyệt đối). */
  static deserialize(blob: Uint8Array): HnswIndex {
    if (blob.byteLength < 45) {
      throw new Error('Invalid HNSW binary blob: header too short.');
    }

    const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
    let offset = 0;

    for (let i = 0; i < MAGIC_BYTES.length; i++) {
      if (blob[offset++] !== MAGIC_BYTES[i]) {
        throw new Error('Invalid HNSW binary blob: magic header mismatch.');
      }
    }

    const version = view.getUint32(offset, true);
    offset += 4;
    if (version !== SERIALIZATION_VERSION) {
      throw new Error(`Unsupported HNSW serialization version: ${version}`);
    }

    const dimensions = view.getUint32(offset, true);
    offset += 4;
    const M = view.getUint32(offset, true);
    offset += 4;
    const efConstruction = view.getUint32(offset, true);
    offset += 4;
    const efSearch = view.getUint32(offset, true);
    offset += 4;

    const hasSeed = view.getUint8(offset) === 1;
    offset += 1;
    const seed = view.getInt32(offset, true);
    offset += 4;
    const nodeCount = view.getUint32(offset, true);
    offset += 4;
    const entryPoint = view.getInt32(offset, true);
    offset += 4;
    const maxLevel = view.getInt32(offset, true);
    offset += 4;
    const prngState = view.getUint32(offset, true);
    offset += 4;

    const index = new HnswIndex(dimensions, {
      M,
      efConstruction,
      efSearch,
      ...(hasSeed ? { seed } : {}),
    });

    index.ensureCapacity(Math.max(INITIAL_CAPACITY, nodeCount));
    index.entryPoint = entryPoint;
    index.maxLevel = maxLevel;
    if (index.prng) {
      index.prng.setState(prngState);
    }

    const decoder = new TextDecoder();
    for (let i = 0; i < nodeCount; i++) {
      const idLen = view.getUint32(offset, true);
      offset += 4;
      const id = decoder.decode(blob.subarray(offset, offset + idLen));
      offset += idLen;

      const level = view.getUint32(offset, true);
      offset += 4;

      const vecBase = i * dimensions;
      for (let d = 0; d < dimensions; d++) {
        index.vectors[vecBase + d] = view.getFloat32(offset, true);
        offset += 4;
      }

      const layers: number[][] = new Array(level + 1);
      for (let l = 0; l <= level; l++) {
        const deg = view.getUint32(offset, true);
        offset += 4;
        const neighbors = new Array<number>(deg);
        for (let k = 0; k < deg; k++) {
          neighbors[k] = view.getUint32(offset, true);
          offset += 4;
        }
        layers[l] = neighbors;
      }

      index.ids.push(id);
      index.idToIdx.set(id, i);
      index.nodeLevels.push(level);
      index.adjacency.push(layers);
    }

    return index;
  }

  private sampleLevel(): number {
    const raw = this.prng ? this.prng.next() : Math.random();
    const clamped = Math.max(1e-12, raw);
    return Math.floor(-Math.log(clamped) * this.mL);
  }

  private ensureCapacity(required: number): void {
    if (required <= this.capacity) {
      return;
    }
    let nextCapacity = this.capacity;
    while (nextCapacity < required) {
      nextCapacity *= 2;
    }

    const nextVectors = new Float32Array(nextCapacity * this.dimensions);
    nextVectors.set(this.vectors);
    this.vectors = nextVectors;

    const nextStamps = new Int32Array(nextCapacity);
    nextStamps.set(this.visitStamps);
    this.visitStamps = nextStamps;

    this.capacity = nextCapacity;
  }

  private nextVisitStamp(): number {
    this.currentStamp++;
    if (this.currentStamp >= 0x7fffffff) {
      this.visitStamps.fill(0);
      this.currentStamp = 1;
    }
    return this.currentStamp;
  }

  private dotQueryNode(normQuery: Float32Array, nodeIdx: number): number {
    const base = nodeIdx * this.dimensions;
    let sum = 0;
    for (let i = 0; i < this.dimensions; i++) {
      sum += normQuery[i]! * this.vectors[base + i]!;
    }
    return sum;
  }

  private distanceBetweenNodes(offsetA: number, nodeB: number): number {
    const offsetB = nodeB * this.dimensions;
    let sum = 0;
    for (let i = 0; i < this.dimensions; i++) {
      sum += this.vectors[offsetA + i]! * this.vectors[offsetB + i]!;
    }
    return 1 - sum;
  }

  private searchLayerByNode(
    targetOffset: number,
    entryIdx: number,
    ef: number,
    layer: number,
  ): HeapItem[] {
    return this.runSearchLayer(
      (nodeIdx) => this.distanceBetweenNodes(targetOffset, nodeIdx),
      entryIdx,
      ef,
      layer,
    );
  }

  private searchLayerByQuery(
    normQuery: Float32Array,
    entryIdx: number,
    ef: number,
    layer: number,
  ): HeapItem[] {
    return this.runSearchLayer(
      (nodeIdx) => 1 - this.dotQueryNode(normQuery, nodeIdx),
      entryIdx,
      ef,
      layer,
    );
  }

  private runSearchLayer(
    distFn: (nodeIdx: number) => number,
    entryIdx: number,
    ef: number,
    layer: number,
  ): HeapItem[] {
    const stamp = this.nextVisitStamp();
    this.visitStamps[entryIdx] = stamp;

    const entryDist = distFn(entryIdx);
    const candidates = new CandidateBinaryHeap(true);
    const results = new CandidateBinaryHeap(false);

    candidates.push({ idx: entryIdx, dist: entryDist });
    results.push({ idx: entryIdx, dist: entryDist });

    while (candidates.size > 0) {
      const curr = candidates.pop()!;
      const farthest = results.peek()!;
      if (curr.dist > farthest.dist && results.size >= ef) {
        break;
      }

      const neighbors = this.adjacency[curr.idx]![layer]!;
      for (let i = 0; i < neighbors.length; i++) {
        const nb = neighbors[i]!;
        if (this.visitStamps[nb] === stamp) {
          continue;
        }
        this.visitStamps[nb] = stamp;

        const d = distFn(nb);
        const worst = results.peek()!;
        if (results.size < ef || d < worst.dist) {
          candidates.push({ idx: nb, dist: d });
          results.push({ idx: nb, dist: d });
          if (results.size > ef) {
            results.pop();
          }
        }
      }
    }

    const sorted = results.toArray();
    sorted.sort((a, b) => a.dist - b.dist || a.idx - b.idx);
    return sorted;
  }

  private selectNeighborsSimple(candidates: HeapItem[], limit: number): number[] {
    const count = Math.min(limit, candidates.length);
    const selected = new Array<number>(count);
    for (let i = 0; i < count; i++) {
      selected[i] = candidates[i]!.idx;
    }
    return selected;
  }

  private pruneNeighbors(nodeIdx: number, layer: number, maxConn: number): void {
    const neighbors = this.adjacency[nodeIdx]![layer]!;
    if (neighbors.length <= maxConn) {
      return;
    }

    const baseOffset = nodeIdx * this.dimensions;
    const scored: HeapItem[] = neighbors.map((nb) => ({
      idx: nb,
      dist: this.distanceBetweenNodes(baseOffset, nb),
    }));
    scored.sort((a, b) => a.dist - b.dist || a.idx - b.idx);

    const pruned = new Array<number>(maxConn);
    for (let i = 0; i < maxConn; i++) {
      pruned[i] = scored[i]!.idx;
    }
    this.adjacency[nodeIdx]![layer] = pruned;
  }
}
