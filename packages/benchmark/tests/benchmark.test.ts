import { describe, expect, it } from 'vitest';
import { DEFAULT_EDGE_WEIGHTS } from '@codeatlas/core';
import type { BenchmarkCaseResult } from '../src/index.js';

describe('@codeatlas/benchmark skeleton', () => {
  it('resolves shared @codeatlas/core contracts cleanly', () => {
    const stubResult: BenchmarkCaseResult = {
      repoName: 'sample-polyglot',
      summary: {
        repoId: 'sample-polyglot',
        totalFiles: 0,
        totalSymbols: 0,
        totalNodes: 0,
        totalEdges: 0,
        languageBreakdown: {},
        edgeKindBreakdown: {},
        nodeKindBreakdown: {},
        cycleCount: 0,
        largestCycleSize: 0,
        density: 0,
        avgDegree: 0,
        topRankedNodes: [],
        timingsMs: {
          scan: 0,
          parse: 0,
          graphBuild: 0,
          algorithms: 0,
          persist: 0,
          total: 0,
        },
        indexedAt: new Date(0).toISOString(),
      },
    };

    expect(stubResult.repoName).toBe('sample-polyglot');
    expect(DEFAULT_EDGE_WEIGHTS.CALLS).toBe(1.0);
  });
});
