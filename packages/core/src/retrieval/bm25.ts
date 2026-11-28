import { compareLex } from '../graph/utils.js';
import type { CodeChunk } from '../types/index.js';
import { tokenizeCode } from './tokenizer.js';

const BM25_FIELDS = [
  'name',
  'qualifiedName',
  'signature',
  'filePath',
  'docComment',
  'body',
] as const;

type BM25Field = (typeof BM25_FIELDS)[number];

const DEFAULT_K1 = 1.5;
const DEFAULT_B = 0.75;
const DEFAULT_FIELD_WEIGHTS: Readonly<Record<BM25Field, number>> = {
  name: 3.0,
  qualifiedName: 2.5,
  signature: 2.0,
  filePath: 1.5,
  docComment: 1.5,
  body: 1.0,
};

export interface BM25SearchHit {
  nodeId: string;
  score: number;
  matchedTerms: string[];
}

interface SerializedBM25Index {
  version: 1;
  k1: number;
  b: number;
  fieldWeights: Record<BM25Field, number>;
  docIds: string[];
  docFieldLengths: number[][];
  avgFieldLengths: number[];
  /** term -> danh sách [docIdx, tf_name, tf_qualifiedName, tf_signature, tf_filePath, tf_docComment, tf_body] */
  postings: Record<string, number[][]>;
}

/**
 * Chỉ mục nghịch đảo Multi-field Okapi BM25 (BM25F) tự cài đặt 100% bằng TypeScript thuần
 * (không dùng SQLite FTS5 để kiểm soát hoàn toàn trọng số trường và công thức xếp hạng).
 *
 * Công thức toán học (Robertson & Zaragoza BM25F):
 * - Chuẩn hóa tần suất theo từng trường f có trọng số w_f, độ dài dl_{d,f} và trung bình avgdl_f:
 *     tf_norm(d, t) = sum_f [ w_f * tf_{d,f}(t) / (1 - b + b * (dl_{d,f} / avgdl_f)) ]
 * - Điểm bão hòa phi tuyến theo k1 = 1.5, b = 0.75 và IDF không âm:
 *     IDF(t) = ln(1 + (N - df(t) + 0.5) / (df(t) + 0.5))
 *     score(d, q) = sum_{t in q} IDF(t) * (tf_norm(d, t) * (k1 + 1)) / (tf_norm(d, t) + k1)
 *
 * Trọng số trường: name (3.0), qualifiedName (2.5), signature (2.0), filePath (1.5), docComment (1.5), body (1.0).
 *
 * Độ phức tạp:
 * - Lập chỉ mục (`build`): O(sum_{d} |tokens(d)|).
 * - Truy vấn (`search`): O(sum_{t in q} df(t) + K log K) nhờ tra cứu trực tiếp postings list.
 */
export class BM25Index {
  private readonly k1: number;
  private readonly b: number;
  private readonly fieldWeights: Record<BM25Field, number>;

  private docIds: string[] = [];
  private nodeIdToDocIdx = new Map<string, number>();
  /** Lưu độ dài token trên từng trường cho mỗi docIdx: `[len_name, len_qn, len_sig, len_path, len_doc, len_body]`. */
  private docFieldLengths: number[][] = [];
  /** Danh sách term xuất hiện trong mỗi document để hỗ trợ cập nhật/xóa O(|d|) khi `addChunk` trùng nodeId. */
  private docUniqueTerms: string[][] = [];
  /** Inverted index: term -> (docIdx -> mảng 6 tần suất theo thứ tự `BM25_FIELDS`). */
  private postings = new Map<string, Map<number, number[]>>();
  private avgFieldLengths: number[] = new Array(BM25_FIELDS.length).fill(1);
  private statsDirty = false;

  constructor(options?: {
    k1?: number;
    b?: number;
    fieldWeights?: Partial<Record<BM25Field, number>>;
  }) {
    this.k1 = options?.k1 ?? DEFAULT_K1;
    this.b = options?.b ?? DEFAULT_B;
    this.fieldWeights = {
      ...DEFAULT_FIELD_WEIGHTS,
      ...options?.fieldWeights,
    };
  }

  /** Thêm hoặc cập nhật một `CodeChunk` vào chỉ mục nghịch đảo. */
  addChunk(chunk: CodeChunk): void {
    const existingIdx = this.nodeIdToDocIdx.get(chunk.nodeId);
    let docIdx: number;

    if (existingIdx !== undefined) {
      // Gỡ postings cũ của document trước khi ghi đè để không làm lệch `df` hay `tf`.
      this.clearDocPostings(existingIdx);
      docIdx = existingIdx;
    } else {
      docIdx = this.docIds.length;
      this.docIds.push(chunk.nodeId);
      this.nodeIdToDocIdx.set(chunk.nodeId, docIdx);
      this.docFieldLengths.push(new Array(BM25_FIELDS.length).fill(0));
      this.docUniqueTerms.push([]);
    }

    const lengths = new Array<number>(BM25_FIELDS.length).fill(0);
    const termFreqsInDoc = new Map<string, number[]>();

    const fieldValues: readonly string[] = [
      chunk.name,
      chunk.qualifiedName,
      chunk.signature ?? '',
      chunk.filePath,
      chunk.docComment ?? '',
      chunk.body,
    ];

    for (let f = 0; f < BM25_FIELDS.length; f++) {
      const tokens = tokenizeCode(fieldValues[f]!);
      lengths[f] = tokens.length;

      for (const token of tokens) {
        let counts = termFreqsInDoc.get(token);
        if (!counts) {
          counts = new Array<number>(BM25_FIELDS.length).fill(0);
          termFreqsInDoc.set(token, counts);
        }
        counts[f] = counts[f]! + 1;
      }
    }

    this.docFieldLengths[docIdx] = lengths;
    this.docUniqueTerms[docIdx] = Array.from(termFreqsInDoc.keys());

    for (const [term, counts] of termFreqsInDoc) {
      let termMap = this.postings.get(term);
      if (!termMap) {
        termMap = new Map<number, number[]>();
        this.postings.set(term, termMap);
      }
      termMap.set(docIdx, counts);
    }

    this.statsDirty = true;
  }

  /**
   * Xóa hoàn toàn một `CodeChunk` theo `nodeId` khỏi chỉ mục nghịch đảo (cập nhật tăng dần cho Phase 3).
   *
   * Cách bảo toàn bất biến chỉ mục trong O(|tokens(node)|):
   * 1. Xóa mọi posting của `docIdx` trong `postings` và dọn sạch các term có `df = 0`
   *    để thống kê tần suất tài liệu (`df`) luôn khớp chính xác với tập tài liệu còn lại.
   * 2. Áp dụng kỹ thuật hoán đổi với phần tử cuối (swap-with-last) để nén đặc các mảng
   *    `docIds`, `docFieldLengths`, `docUniqueTerms` và cập nhật chỉ mục `docIdx` tương ứng
   *    trong `postings` và `nodeIdToDocIdx` mà không cần rebuild toàn bộ chỉ mục.
   * 3. Đánh dấu `statsDirty = true` để `avgFieldLengths` được tính lại trên tập tài liệu mới
   *    trước khi `search()` hoặc `serialize()`, bảo đảm điểm BM25 và `size()` trùng khớp tuyệt đối
   *    với việc dựng mới `BM25Index.build(remainingChunks)`.
   *
   * Độ phức tạp: O(|terms(removed)| + |terms(last)|).
   */
  removeChunk(nodeId: string): boolean {
    const docIdx = this.nodeIdToDocIdx.get(nodeId);
    if (docIdx === undefined) {
      return false;
    }

    // Gỡ toàn bộ postings của node bị xóa và xóa entry term rỗng.
    this.clearDocPostings(docIdx);
    this.nodeIdToDocIdx.delete(nodeId);

    const lastIdx = this.docIds.length - 1;
    if (docIdx !== lastIdx) {
      // Dời tài liệu cuối mảng vào vị trí `docIdx` để giữ chỉ số tài liệu liên tục không lỗ hổng.
      const movedNodeId = this.docIds[lastIdx]!;
      const movedTerms = this.docUniqueTerms[lastIdx] ?? [];

      for (const term of movedTerms) {
        const termMap = this.postings.get(term);
        if (!termMap) {
          continue;
        }
        const counts = termMap.get(lastIdx);
        if (counts !== undefined) {
          termMap.delete(lastIdx);
          termMap.set(docIdx, counts);
        }
      }

      this.docIds[docIdx] = movedNodeId;
      this.nodeIdToDocIdx.set(movedNodeId, docIdx);
      this.docFieldLengths[docIdx] = this.docFieldLengths[lastIdx]!;
      this.docUniqueTerms[docIdx] = movedTerms;
    }

    this.docIds.pop();
    this.docFieldLengths.pop();
    this.docUniqueTerms.pop();
    this.statsDirty = true;
    return true;
  }

  /** Xây dựng lại toàn bộ chỉ mục BM25 từ danh sách `chunks`. */
  build(chunks: CodeChunk[]): void {
    this.docIds = [];
    this.nodeIdToDocIdx.clear();
    this.docFieldLengths = [];
    this.docUniqueTerms = [];
    this.postings.clear();
    this.avgFieldLengths = new Array(BM25_FIELDS.length).fill(1);
    this.statsDirty = false;

    for (const chunk of chunks) {
      this.addChunk(chunk);
    }
    this.ensureStats();
  }

  /** Số lượng chunk hiện có trong chỉ mục. */
  size(): number {
    return this.docIds.length;
  }

  /**
   * Tìm kiếm `topK` chunk khớp nhất theo điểm Multi-field Okapi BM25
   * kèm danh sách `matchedTerms` phục vụ giải thích kết quả.
   */
  search(query: string, topK: number): BM25SearchHit[] {
    const N = this.docIds.length;
    if (N === 0 || topK <= 0) {
      return [];
    }

    this.ensureStats();

    const rawQueryTokens = tokenizeCode(query);
    if (rawQueryTokens.length === 0) {
      return [];
    }

    // Khử trùng lặp query term nhưng giữ nguyên thứ tự xuất hiện để tránh nhân đôi điểm khi tách camelCase.
    const uniqueQueryTerms: string[] = [];
    const seenTerms = new Set<string>();
    for (const token of rawQueryTokens) {
      if (!seenTerms.has(token)) {
        seenTerms.add(token);
        uniqueQueryTerms.push(token);
      }
    }

    const scores = new Float64Array(N);
    const touchedDocs: number[] = [];
    const matchedTermsByDoc = new Map<number, string[]>();
    const weights = BM25_FIELDS.map((field) => this.fieldWeights[field]);

    for (const term of uniqueQueryTerms) {
      const termPostings = this.postings.get(term);
      if (!termPostings || termPostings.size === 0) {
        continue;
      }

      const df = termPostings.size;
      const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
      if (idf <= 0) {
        continue;
      }

      for (const [docIdx, fieldTfs] of termPostings) {
        const lengths = this.docFieldLengths[docIdx]!;
        let pseudoTf = 0;

        for (let f = 0; f < BM25_FIELDS.length; f++) {
          const tf = fieldTfs[f]!;
          if (tf <= 0) {
            continue;
          }
          const avgLen = this.avgFieldLengths[f]!;
          const normDenom = 1 - this.b + this.b * (lengths[f]! / avgLen);
          pseudoTf += (weights[f]! * tf) / (normDenom > 0 ? normDenom : 1);
        }

        if (pseudoTf <= 0) {
          continue;
        }

        const termScore = idf * ((pseudoTf * (this.k1 + 1)) / (pseudoTf + this.k1));
        if (scores[docIdx] === 0) {
          touchedDocs.push(docIdx);
          matchedTermsByDoc.set(docIdx, [term]);
        } else {
          matchedTermsByDoc.get(docIdx)!.push(term);
        }
        scores[docIdx] = scores[docIdx]! + termScore;
      }
    }

    const hits: BM25SearchHit[] = touchedDocs.map((docIdx) => ({
      nodeId: this.docIds[docIdx]!,
      score: scores[docIdx]!,
      matchedTerms: matchedTermsByDoc.get(docIdx) ?? [],
    }));

    hits.sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      return compareLex(a.nodeId, b.nodeId);
    });

    return hits.slice(0, Math.floor(topK));
  }

  /** Tuần tự hóa chỉ mục BM25 thành chuỗi JSON để lưu vào SQLite. */
  serialize(): string {
    this.ensureStats();

    const serializedPostings: Record<string, number[][]> = {};
    const sortedTerms = Array.from(this.postings.keys()).sort(compareLex);
    for (const term of sortedTerms) {
      const termMap = this.postings.get(term)!;
      const entries: number[][] = [];
      const sortedDocIdxs = Array.from(termMap.keys()).sort((a, b) => a - b);
      for (const docIdx of sortedDocIdxs) {
        entries.push([docIdx, ...termMap.get(docIdx)!]);
      }
      serializedPostings[term] = entries;
    }

    const payload: SerializedBM25Index = {
      version: 1,
      k1: this.k1,
      b: this.b,
      fieldWeights: { ...this.fieldWeights },
      docIds: [...this.docIds],
      docFieldLengths: this.docFieldLengths.map((arr) => [...arr]),
      avgFieldLengths: [...this.avgFieldLengths],
      postings: serializedPostings,
    };

    return JSON.stringify(payload);
  }

  /** Khôi phục `BM25Index` từ chuỗi JSON đã tuần tự hóa. */
  static deserialize(json: string): BM25Index {
    const parsed = JSON.parse(json) as SerializedBM25Index;
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.docIds)) {
      throw new Error('Invalid serialized BM25Index payload.');
    }

    const index = new BM25Index({
      k1: parsed.k1,
      b: parsed.b,
      fieldWeights: parsed.fieldWeights,
    });

    index.docIds = [...parsed.docIds];
    index.docFieldLengths = parsed.docFieldLengths.map((arr) => [...arr]);
    index.avgFieldLengths = [...parsed.avgFieldLengths];
    index.docUniqueTerms = Array.from({ length: parsed.docIds.length }, () => []);

    for (let i = 0; i < index.docIds.length; i++) {
      index.nodeIdToDocIdx.set(index.docIds[i]!, i);
    }

    for (const [term, entries] of Object.entries(parsed.postings)) {
      const termMap = new Map<number, number[]>();
      for (const entry of entries) {
        const docIdx = entry[0]!;
        const counts = entry.slice(1);
        termMap.set(docIdx, counts);
        index.docUniqueTerms[docIdx]?.push(term);
      }
      index.postings.set(term, termMap);
    }

    index.statsDirty = false;
    return index;
  }

  /**
   * Tính độ dài trung bình trên các trường có nội dung (`length > 0`)
   * nhằm tránh trường rỗng (ví dụ symbol không có docComment) kéo tụt `avgdl`.
   */
  private ensureStats(): void {
    if (!this.statsDirty) {
      return;
    }

    const N = this.docIds.length;
    if (N === 0) {
      this.avgFieldLengths.fill(1);
      this.statsDirty = false;
      return;
    }

    for (let f = 0; f < BM25_FIELDS.length; f++) {
      let sum = 0;
      let nonEmptyCount = 0;
      for (let d = 0; d < N; d++) {
        const len = this.docFieldLengths[d]![f]!;
        if (len > 0) {
          sum += len;
          nonEmptyCount++;
        }
      }
      this.avgFieldLengths[f] = nonEmptyCount > 0 ? sum / nonEmptyCount : 1;
    }

    this.statsDirty = false;
  }

  /** Gỡ toàn bộ posting của tài liệu `docIdx` và dọn các term rỗng khỏi chỉ mục nghịch đảo. */
  private clearDocPostings(docIdx: number): void {
    const oldTerms = this.docUniqueTerms[docIdx] ?? [];
    for (const term of oldTerms) {
      const termMap = this.postings.get(term);
      if (!termMap) {
        continue;
      }
      termMap.delete(docIdx);
      if (termMap.size === 0) {
        this.postings.delete(term);
      }
    }
  }
}
