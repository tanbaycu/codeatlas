import { compareLex } from '../graph/utils.js';
import type { RetrievalScoreBreakdown } from '../types/index.js';
import type { BM25SearchHit } from './bm25.js';
import type { HnswSearchHit } from './hnsw.js';

const DEFAULT_RRF_K = 60;

export interface RrfOptions {
  rrfK?: number;
  topK?: number;
}

export interface FusedHit {
  nodeId: string;
  score: number;
  matchedTerms: string[];
  scoreBreakdown: RetrievalScoreBreakdown;
}

interface MutableFusionEntry {
  nodeId: string;
  bm25Score?: number;
  bm25Rank?: number;
  vectorScore?: number;
  vectorRank?: number;
  matchedTerms: string[];
}

/**
 * Hợp nhất danh sách xếp hạng từ BM25 (lexical) và HNSW Vector (semantic)
 * bằng thuật toán Reciprocal Rank Fusion (Cormack et al., 2009):
 *
 *   RRF(d) = sum_{r in {BM25, Vector}} 1 / (k_rrf + rank_r(d))
 *
 * trong đó `k_rrf` (mặc định 60) giúp làm mượt chênh lệch ở nhóm top đầu và không cần chuẩn hóa thang điểm thô.
 *
 * Độ phức tạp: O((|B| + |V|) log(|B| + |V|)) với |B|, |V| là kích thước hai tập ứng viên.
 */
export function fuseReciprocalRank(
  bm25Hits: readonly BM25SearchHit[],
  vectorHits: readonly HnswSearchHit[],
  options?: RrfOptions,
): FusedHit[] {
  const rawK = options?.rrfK ?? DEFAULT_RRF_K;
  const rrfK = Number.isFinite(rawK) && rawK >= 1 ? rawK : DEFAULT_RRF_K;

  const merged = new Map<string, MutableFusionEntry>();

  for (let i = 0; i < bm25Hits.length; i++) {
    const hit = bm25Hits[i]!;
    const rank = i + 1;
    let entry = merged.get(hit.nodeId);
    if (!entry) {
      entry = {
        nodeId: hit.nodeId,
        matchedTerms: [...hit.matchedTerms],
      };
      merged.set(hit.nodeId, entry);
    } else if (entry.matchedTerms.length === 0 && hit.matchedTerms.length > 0) {
      entry.matchedTerms = [...hit.matchedTerms];
    }
    if (entry.bm25Rank === undefined) {
      entry.bm25Score = hit.score;
      entry.bm25Rank = rank;
    }
  }

  for (let i = 0; i < vectorHits.length; i++) {
    const hit = vectorHits[i]!;
    const rank = i + 1;
    let entry = merged.get(hit.id);
    if (!entry) {
      entry = {
        nodeId: hit.id,
        matchedTerms: [],
      };
      merged.set(hit.id, entry);
    }
    if (entry.vectorRank === undefined) {
      entry.vectorScore = hit.score;
      entry.vectorRank = rank;
    }
  }

  const fused: FusedHit[] = [];
  for (const entry of merged.values()) {
    const bm25Contrib = entry.bm25Rank !== undefined ? 1 / (rrfK + entry.bm25Rank) : 0;
    const vectorContrib = entry.vectorRank !== undefined ? 1 / (rrfK + entry.vectorRank) : 0;
    const rrfScore = bm25Contrib + vectorContrib;

    fused.push({
      nodeId: entry.nodeId,
      score: rrfScore,
      matchedTerms: entry.matchedTerms,
      scoreBreakdown: {
        ...(entry.bm25Score !== undefined ? { bm25Score: entry.bm25Score } : {}),
        ...(entry.bm25Rank !== undefined ? { bm25Rank: entry.bm25Rank } : {}),
        ...(entry.vectorScore !== undefined ? { vectorScore: entry.vectorScore } : {}),
        ...(entry.vectorRank !== undefined ? { vectorRank: entry.vectorRank } : {}),
        rrfScore,
        finalScore: rrfScore,
      },
    });
  }

  fused.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    return compareLex(a.nodeId, b.nodeId);
  });

  if (options?.topK !== undefined) {
    const limit = Math.max(0, Math.floor(options.topK));
    return fused.slice(0, limit);
  }

  return fused;
}
