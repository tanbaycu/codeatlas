import type {
  BenchmarkExportFormat,
  BenchmarkSuiteResult,
  RetrievalEvalMetrics,
  RetrievalMode,
} from '@codeatlas/core';

const MODES: readonly RetrievalMode[] = [
  'bm25',
  'vector',
  'hybrid',
  'graph-augmented',
];

const MODE_LABELS: Record<RetrievalMode, string> = {
  bm25: 'BM25 Lexical',
  vector: 'Vector (HNSW)',
  hybrid: 'Hybrid (RRF)',
  'graph-augmented': 'Graph-Augmented (PPR)',
};

function escapeCsvCell(raw: string | number | boolean | undefined): string {
  const str = raw === undefined ? '' : String(raw);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function escapeLatexText(raw: string): string {
  return raw
    .replace(/\\/g, '\\textbackslash{}')
    .replace(/([_%&#${}])/g, '\\$1')
    .replace(/~/g, '\\textasciitilde{}')
    .replace(/\^/g, '\\textasciicircum{}');
}

function formatPct(value: number): string {
  return `${(value * 100).toFixed(2)}%`;
}

function formatSignedPct(value: number): string {
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}%`;
}

function formatCsv(result: BenchmarkSuiteResult): string {
  const rows: string[][] = [
    ['section', 'group', 'metric', 'value', 'unit', 'notes'],
    ['meta', 'run', 'runId', result.runId, '', ''],
    ['meta', 'run', 'repoName', result.repoName, '', ''],
    ['meta', 'run', 'suites', result.suites.join('|'), '', ''],
    ['meta', 'run', 'providerId', result.providerId, '', ''],
    ['meta', 'run', 'scalePreset', result.scalePreset, '', ''],
    ['meta', 'run', 'totalDurationMs', String(result.totalDurationMs), 'ms', ''],
  ];

  if (result.performance) {
    const p = result.performance;
    rows.push(
      ['performance', 'summary', 'totalFiles', String(p.totalFiles), 'files', p.repoName],
      ['performance', 'summary', 'totalSymbols', String(p.totalSymbols), 'symbols', p.repoName],
      ['performance', 'summary', 'totalNodes', String(p.totalNodes), 'nodes', p.repoName],
      ['performance', 'summary', 'totalEdges', String(p.totalEdges), 'edges', p.repoName],
      ['performance', 'resource', 'heapUsedMb', String(p.heapUsedMb), 'MB', ''],
      ['performance', 'resource', 'dbSizeKb', String(p.dbSizeKb), 'KB', ''],
      ['performance', 'throughput', 'filesPerSecond', String(p.filesPerSecond), 'files/s', ''],
    );
    for (const mode of MODES) {
      const lat = p.queryLatencyByMode[mode];
      rows.push(
        ['performance', `latency:${mode}`, 'p50Ms', String(lat.p50Ms), 'ms', `n=${lat.count}`],
        ['performance', `latency:${mode}`, 'p95Ms', String(lat.p95Ms), 'ms', `n=${lat.count}`],
        ['performance', `latency:${mode}`, 'p99Ms', String(lat.p99Ms), 'ms', `n=${lat.count}`],
        ['performance', `latency:${mode}`, 'meanMs', String(lat.meanMs), 'ms', `n=${lat.count}`],
      );
    }
    for (const tier of p.scalabilityTiers ?? []) {
      rows.push(
        ['performance', `tier:${tier.tier}`, 'fullIndexMs', String(tier.fullIndexMs), 'ms', `files=${tier.files}`],
        ['performance', `tier:${tier.tier}`, 'incremental1FileMs', String(tier.incremental1FileMs), 'ms', `speedup=${tier.speedup}x`],
      );
    }
  }

  if (result.incremental) {
    const inc = result.incremental;
    rows.push(
      ['incremental', 'summary', 'avgSpeedup', String(inc.avgSpeedup), 'x', inc.repoName],
      ['incremental', 'summary', 'maxSpeedup', String(inc.maxSpeedup), 'x', inc.repoName],
    );
    for (const trial of inc.trials) {
      rows.push(
        ['incremental', `trial:${trial.label}`, 'fullIndexMs', String(trial.fullIndexMs), 'ms', `changed=${trial.changedFileCount}`],
        ['incremental', `trial:${trial.label}`, 'incrementalIndexMs', String(trial.incrementalIndexMs), 'ms', `parity=${trial.graphParityOk}`],
        ['incremental', `trial:${trial.label}`, 'speedup', String(trial.speedup), 'x', `parseRed=${trial.parseReductionPct}%`],
        ['incremental', `trial:${trial.label}`, 'cacheHitRate', String(trial.cacheHitRate), 'ratio', ''],
      );
    }
  }

  if (result.gitCochange) {
    const gc = result.gitCochange;
    rows.push(
      ['git-cochange', 'impact', 'commitsEvaluated', String(gc.commitsEvaluated), 'commits', gc.source],
      ['git-cochange', 'impact', 'recallAt5', String(gc.impactAccuracy.recallAt5), 'ratio', ''],
      ['git-cochange', 'impact', 'recallAt10', String(gc.impactAccuracy.recallAt10), 'ratio', ''],
      ['git-cochange', 'impact', 'precisionAt5', String(gc.impactAccuracy.precisionAt5), 'ratio', ''],
      ['git-cochange', 'impact', 'mrr', String(gc.impactAccuracy.mrr), 'ratio', ''],
      ['git-cochange', 'impact', 'hitRate', String(gc.impactAccuracy.hitRate), 'ratio', ''],
    );
    pushAblationCsvRows(rows, 'git-cochange', gc.retrievalAblation);
  }

  if (result.sweBench) {
    const sb = result.sweBench;
    rows.push(
      ['swebench-sample', 'summary', 'casesEvaluated', String(sb.casesEvaluated), 'cases', sb.datasetName],
      ['swebench-sample', 'deltaVsBm25', 'recallAt5Pct', String(sb.deltaVsBm25.recallAt5Pct), '%', ''],
      ['swebench-sample', 'deltaVsBm25', 'recallAt10Pct', String(sb.deltaVsBm25.recallAt10Pct), '%', ''],
      ['swebench-sample', 'deltaVsBm25', 'mrrPct', String(sb.deltaVsBm25.mrrPct), '%', ''],
      ['swebench-sample', 'deltaVsBm25', 'ndcgAt10Pct', String(sb.deltaVsBm25.ndcgAt10Pct), '%', ''],
    );
    pushAblationCsvRows(rows, 'swebench-sample', sb.ablationByMode);
  }

  if (result.abstraction) {
    const abs = result.abstraction;
    for (const [label, sum] of [
      ['directory', abs.directorySummary],
      ['community', abs.communitySummary],
    ] as const) {
      rows.push(
        ['abstraction', label, 'moduleCount', String(sum.moduleCount), 'modules', abs.repoName],
        ['abstraction', label, 'superEdgeCount', String(sum.superEdgeCount), 'edges', ''],
        ['abstraction', label, 'compressionRatio', String(sum.compressionRatio), 'ratio', ''],
        ['abstraction', label, 'modularityQ', String(sum.modularityQ), 'score', ''],
        ['abstraction', label, 'layerCount', String(sum.layerCount), 'layers', ''],
        ['abstraction', label, 'moduleCycleCount', String(sum.moduleCycleCount), 'cycles', ''],
        ['abstraction', label, 'layerViolationCount', String(sum.layerViolationCount), 'violations', ''],
        ['abstraction', label, 'meanMainSequenceDistance', String(sum.meanMainSequenceDistance), 'distance', ''],
        ['abstraction', label, 'pageRankGini', String(sum.pageRankGini), 'gini', ''],
      );
    }
    for (const tier of abs.scaleTiers) {
      rows.push(
        ['abstraction', `tier:${tier.tier}`, 'directoryModularityQ', String(tier.directoryModularityQ), 'score', `mods=${tier.directoryModuleCount}`],
        ['abstraction', `tier:${tier.tier}`, 'communityModularityQ', String(tier.communityModularityQ), 'score', `comm=${tier.communityCount}`],
        ['abstraction', `tier:${tier.tier}`, 'compressionRatio', String(tier.compressionRatio), 'ratio', `layers=${tier.layerCount}`],
        ['abstraction', `tier:${tier.tier}`, 'buildMs', String(tier.buildMs), 'ms', `louvainMs=${tier.louvainMs}`],
      );
    }
  }

  return rows.map((row) => row.map(escapeCsvCell).join(',')).join('\n');
}

function pushAblationCsvRows(
  rows: string[][],
  section: string,
  ablation: Record<RetrievalMode, RetrievalEvalMetrics>,
): void {
  for (const mode of MODES) {
    const m = ablation[mode];
    rows.push(
      [section, `ablation:${mode}`, 'recallAt5', String(m.recallAt5), 'ratio', ''],
      [section, `ablation:${mode}`, 'recallAt10', String(m.recallAt10), 'ratio', ''],
      [section, `ablation:${mode}`, 'precisionAt5', String(m.precisionAt5), 'ratio', ''],
      [section, `ablation:${mode}`, 'mrr', String(m.mrr), 'ratio', ''],
      [section, `ablation:${mode}`, 'ndcgAt10', String(m.ndcgAt10), 'ratio', ''],
      [section, `ablation:${mode}`, 'p50Ms', String(m.latency.p50Ms), 'ms', ''],
      [section, `ablation:${mode}`, 'p95Ms', String(m.latency.p95Ms), 'ms', ''],
    );
  }
}

function formatMarkdown(result: BenchmarkSuiteResult): string {
  const lines: string[] = [
    `# CodeAtlas Phase 3 Benchmark Report — ${result.repoName}`,
    ``,
    `- **Run ID**: \`${result.runId}\``,
    `- **Suites**: ${result.suites.join(', ')}`,
    `- **Embedding Provider**: \`${result.providerId}\` (Scale: \`${result.scalePreset}\`)`,
    `- **Total Duration**: ${result.totalDurationMs.toFixed(2)} ms`,
    `- **Generated At**: ${result.createdAt}`,
    ``,
  ];

  if (result.sweBench) {
    const sb = result.sweBench;
    lines.push(
      `## 1. SWE-bench Lite Sample Retrieval Ablation (${sb.datasetName}, n=${sb.casesEvaluated})`,
      ``,
      `| Mode | Recall@5 | Recall@10 | Precision@5 | MRR | NDCG@10 | p50 (ms) | p95 (ms) |`,
      `| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |`,
    );
    for (const mode of MODES) {
      const m = sb.ablationByMode[mode];
      lines.push(
        `| ${MODE_LABELS[mode]} | ${formatPct(m.recallAt5)} | ${formatPct(m.recallAt10)} | ${formatPct(m.precisionAt5)} | ${m.mrr.toFixed(4)} | ${m.ndcgAt10.toFixed(4)} | ${m.latency.p50Ms.toFixed(2)} | ${m.latency.p95Ms.toFixed(2)} |`,
      );
    }
    lines.push(
      ``,
      `**Graph-Augmented vs BM25**: Recall@5 ${formatSignedPct(sb.deltaVsBm25.recallAt5Pct)} | Recall@10 ${formatSignedPct(sb.deltaVsBm25.recallAt10Pct)} | MRR ${formatSignedPct(sb.deltaVsBm25.mrrPct)} | NDCG@10 ${formatSignedPct(sb.deltaVsBm25.ndcgAt10Pct)}`,
      ``,
    );
  }

  if (result.incremental) {
    const inc = result.incremental;
    lines.push(
      `## 2. Incremental Indexing Speedup (${inc.repoName}, avg=${inc.avgSpeedup.toFixed(2)}x, max=${inc.maxSpeedup.toFixed(2)}x)`,
      ``,
      `| Trial | Changed Files | Full (ms) | Incremental (ms) | Speedup | Parse Reduction | Cache Hit Rate | Graph Parity |`,
      `| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |`,
    );
    for (const t of inc.trials) {
      lines.push(
        `| ${t.label} | ${t.changedFileCount} (${(t.mutationRatio * 100).toFixed(1)}%) | ${t.fullIndexMs.toFixed(2)} | ${t.incrementalIndexMs.toFixed(2)} | ${t.speedup.toFixed(2)}x | ${t.parseReductionPct.toFixed(1)}% | ${formatPct(t.cacheHitRate)} | ${t.graphParityOk ? 'OK' : 'MISMATCH'} |`,
      );
    }
    lines.push(``);
  }

  if (result.gitCochange) {
    const gc = result.gitCochange;
    lines.push(
      `## 3. Git Co-change Impact & Retrieval (${gc.source}, commits=${gc.commitsEvaluated})`,
      ``,
      `- **Impact Analysis Accuracy**: Recall@5=${formatPct(gc.impactAccuracy.recallAt5)}, Recall@10=${formatPct(gc.impactAccuracy.recallAt10)}, Precision@5=${formatPct(gc.impactAccuracy.precisionAt5)}, MRR=${gc.impactAccuracy.mrr.toFixed(4)}, HitRate=${formatPct(gc.impactAccuracy.hitRate)}`,
      ``,
      `| Mode | Recall@5 | Recall@10 | Precision@5 | MRR | NDCG@10 | p50 (ms) |`,
      `| :--- | :---: | :---: | :---: | :---: | :---: | :---: |`,
    );
    for (const mode of MODES) {
      const m = gc.retrievalAblation[mode];
      lines.push(
        `| ${MODE_LABELS[mode]} | ${formatPct(m.recallAt5)} | ${formatPct(m.recallAt10)} | ${formatPct(m.precisionAt5)} | ${m.mrr.toFixed(4)} | ${m.ndcgAt10.toFixed(4)} | ${m.latency.p50Ms.toFixed(2)} |`,
      );
    }
    lines.push(``);
  }

  if (result.performance) {
    const p = result.performance;
    lines.push(
      `## 4. Performance & Scalability (${p.repoName})`,
      ``,
      `- **Scale**: ${p.totalFiles} files, ${p.totalSymbols} symbols, ${p.totalNodes} nodes, ${p.totalEdges} edges`,
      `- **Throughput & Footprint**: ${p.filesPerSecond.toFixed(2)} files/s | Heap=${p.heapUsedMb.toFixed(2)} MB | SQLite=${p.dbSizeKb.toFixed(2)} KB`,
      ``,
      `| Mode | Count | Min (ms) | Mean (ms) | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) |`,
      `| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |`,
    );
    for (const mode of MODES) {
      const l = p.queryLatencyByMode[mode];
      lines.push(
        `| ${MODE_LABELS[mode]} | ${l.count} | ${l.minMs.toFixed(2)} | ${l.meanMs.toFixed(2)} | ${l.p50Ms.toFixed(2)} | ${l.p95Ms.toFixed(2)} | ${l.p99Ms.toFixed(2)} | ${l.maxMs.toFixed(2)} |`,
      );
    }
    if (p.scalabilityTiers && p.scalabilityTiers.length > 0) {
      lines.push(
        ``,
        `### Synthetic Scalability Tiers`,
        ``,
        `| Tier | Files | Symbols | Full (ms) | 1-File Inc (ms) | Speedup | SQLite (KB) |`,
        `| :--- | :---: | :---: | :---: | :---: | :---: | :---: |`,
      );
      for (const tier of p.scalabilityTiers) {
        lines.push(
          `| ${tier.tier} | ${tier.files} | ${tier.symbols} | ${tier.fullIndexMs.toFixed(2)} | ${tier.incremental1FileMs.toFixed(2)} | ${tier.speedup.toFixed(2)}x | ${tier.dbSizeKb.toFixed(2)} |`,
        );
      }
    }
    lines.push(``);
  }

  if (result.abstraction) {
    const abs = result.abstraction;
    const d = abs.directorySummary;
    const c = abs.communitySummary;
    lines.push(
      `## 5. Architectural Abstraction & Louvain Modularity (${abs.repoName})`,
      ``,
      `| Mode | Modules | Super-Edges | Compression | Modularity Q | Layers | Cycles | Violations | Mean D | Gini |`,
      `| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |`,
      `| Directory (depth=${d.depth}) | ${d.moduleCount} | ${d.superEdgeCount} | ${formatPct(d.compressionRatio)} | ${d.modularityQ.toFixed(4)} | ${d.layerCount} | ${d.moduleCycleCount} | ${d.layerViolationCount} | ${d.meanMainSequenceDistance.toFixed(4)} | ${d.pageRankGini.toFixed(4)} |`,
      `| Community (Louvain γ=${c.resolution.toFixed(1)}) | ${c.moduleCount} | ${c.superEdgeCount} | ${formatPct(c.compressionRatio)} | ${c.modularityQ.toFixed(4)} | ${c.layerCount} | ${c.moduleCycleCount} | ${c.layerViolationCount} | ${c.meanMainSequenceDistance.toFixed(4)} | ${c.pageRankGini.toFixed(4)} |`,
      ``,
    );
    if (abs.scaleTiers.length > 0) {
      lines.push(
        `### Abstraction Scalability Tiers`,
        ``,
        `| Tier | Files | Symbols | Dir Mod | Comm | Dir Q | Comm Q | Compression | Mean D | Layers | Violations | Build (ms) | Louvain (ms) |`,
        `| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |`,
      );
      for (const t of abs.scaleTiers) {
        lines.push(
          `| ${t.tier} | ${t.files} | ${t.symbols} | ${t.directoryModuleCount} | ${t.communityCount} | ${t.directoryModularityQ.toFixed(4)} | ${t.communityModularityQ.toFixed(4)} | ${formatPct(t.compressionRatio)} | ${t.meanMainSequenceDistance.toFixed(4)} | ${t.layerCount} | ${t.layerViolationCount} | ${t.buildMs.toFixed(2)} | ${t.louvainMs.toFixed(2)} |`,
        );
      }
      lines.push(``);
    }
  }

  return lines.join('\n');
}

function buildLatexAblationTable(
  caption: string,
  label: string,
  ablation: Record<RetrievalMode, RetrievalEvalMetrics>,
): string[] {
  const lines: string[] = [
    `\\begin{table}[htbp]`,
    `  \\centering`,
    `  \\caption{${escapeLatexText(caption)}}`,
    `  \\label{${label}}`,
    `  \\begin{tabular}{lccccccc}`,
    `    \\toprule`,
    `    Mode & Recall@5 & Recall@10 & Precision@5 & MRR & NDCG@10 & p50 (ms) & p95 (ms) \\\\`,
    `    \\midrule`,
  ];

  for (const mode of MODES) {
    const m = ablation[mode];
    const name =
      mode === 'graph-augmented'
        ? `\\textbf{${escapeLatexText(MODE_LABELS[mode])}}`
        : escapeLatexText(MODE_LABELS[mode]);
    lines.push(
      `    ${name} & ${(m.recallAt5 * 100).toFixed(2)}\\% & ${(m.recallAt10 * 100).toFixed(2)}\\% & ${(m.precisionAt5 * 100).toFixed(2)}\\% & ${m.mrr.toFixed(4)} & ${m.ndcgAt10.toFixed(4)} & ${m.latency.p50Ms.toFixed(2)} & ${m.latency.p95Ms.toFixed(2)} \\\\`,
    );
  }

  lines.push(
    `    \\bottomrule`,
    `  \\end{tabular}`,
    `\\end{table}`,
  );
  return lines;
}

function formatLatex(result: BenchmarkSuiteResult): string {
  const blocks: string[] = [
    `% CodeAtlas Phase 3 Benchmark Tables (${escapeLatexText(result.repoName)}, run=${escapeLatexText(result.runId)})`,
    `% Requires \\usepackage{booktabs}`,
    ``,
  ];

  if (result.sweBench) {
    const sb = result.sweBench;
    blocks.push(
      ...buildLatexAblationTable(
        `Retrieval Ablation Study on ${sb.datasetName} (n=${sb.casesEvaluated}, provider=${sb.providerId})`,
        'tab:codeatlas_swebench_ablation',
        sb.ablationByMode,
      ),
      ``,
    );
  }

  if (result.incremental) {
    const inc = result.incremental;
    blocks.push(
      `\\begin{table}[htbp]`,
      `  \\centering`,
      `  \\caption{${escapeLatexText(`Full vs Incremental Indexing Speedup on ${inc.repoName} (avg=${inc.avgSpeedup.toFixed(2)}x)`)}}`,
      `  \\label{tab:codeatlas_incremental_speedup}`,
      `  \\begin{tabular}{lccccccc}`,
      `    \\toprule`,
      `    Trial & Changed & Full (ms) & Inc (ms) & Speedup & Parse Red. & Cache Hit & Parity \\\\`,
      `    \\midrule`,
    );
    for (const t of inc.trials) {
      blocks.push(
        `    ${escapeLatexText(t.label)} & ${t.changedFileCount} & ${t.fullIndexMs.toFixed(2)} & ${t.incrementalIndexMs.toFixed(2)} & ${t.speedup.toFixed(2)}x & ${t.parseReductionPct.toFixed(1)}\\% & ${(t.cacheHitRate * 100).toFixed(1)}\\% & ${t.graphParityOk ? 'OK' : 'FAIL'} \\\\`,
      );
    }
    blocks.push(
      `    \\bottomrule`,
      `  \\end{tabular}`,
      `\\end{table}`,
      ``,
    );
  }

  if (result.gitCochange) {
    const gc = result.gitCochange;
    blocks.push(
      ...buildLatexAblationTable(
        `Git Co-change Retrieval Ablation (${gc.source}, commits=${gc.commitsEvaluated})`,
        'tab:codeatlas_git_cochange',
        gc.retrievalAblation,
      ),
      ``,
    );
  }

  if (result.performance) {
    const p = result.performance;
    blocks.push(
      `\\begin{table}[htbp]`,
      `  \\centering`,
      `  \\caption{${escapeLatexText(`Query Latency Percentiles on ${p.repoName} (${p.totalFiles} files, ${p.totalNodes} nodes)`)}}`,
      `  \\label{tab:codeatlas_latency_percentiles}`,
      `  \\begin{tabular}{lcccccc}`,
      `    \\toprule`,
      `    Mode & Count & Min (ms) & Mean (ms) & p50 (ms) & p95 (ms) & p99 (ms) \\\\`,
      `    \\midrule`,
    );
    for (const mode of MODES) {
      const l = p.queryLatencyByMode[mode];
      blocks.push(
        `    ${escapeLatexText(MODE_LABELS[mode])} & ${l.count} & ${l.minMs.toFixed(2)} & ${l.meanMs.toFixed(2)} & ${l.p50Ms.toFixed(2)} & ${l.p95Ms.toFixed(2)} & ${l.p99Ms.toFixed(2)} \\\\`,
      );
    }
    blocks.push(
      `    \\bottomrule`,
      `  \\end{tabular}`,
      `\\end{table}`,
      ``,
    );
  }

  if (result.abstraction) {
    const abs = result.abstraction;
    const d = abs.directorySummary;
    const c = abs.communitySummary;
    blocks.push(
      `\\begin{table}[htbp]`,
      `  \\centering`,
      `  \\caption{${escapeLatexText(`Architectural Abstraction Metrics on ${abs.repoName}`)}}`,
      `  \\label{tab:codeatlas_abstraction_summary}`,
      `  \\begin{tabular}{lccccccccc}`,
      `    \\toprule`,
      `    Mode & $|V_{\\text{mod}}|$ & $|E_{\\text{mod}}|$ & Comp. & $Q$ & Layers & Cycles & Viol. & $\\bar{D}$ & Gini \\\\`,
      `    \\midrule`,
      `    ${escapeLatexText(`Directory (depth=${d.depth})`)} & ${d.moduleCount} & ${d.superEdgeCount} & ${(d.compressionRatio * 100).toFixed(1)}\\% & ${d.modularityQ.toFixed(4)} & ${d.layerCount} & ${d.moduleCycleCount} & ${d.layerViolationCount} & ${d.meanMainSequenceDistance.toFixed(4)} & ${d.pageRankGini.toFixed(4)} \\\\`,
      `    ${escapeLatexText(`Community (Louvain)`)} & ${c.moduleCount} & ${c.superEdgeCount} & ${(c.compressionRatio * 100).toFixed(1)}\\% & ${c.modularityQ.toFixed(4)} & ${c.layerCount} & ${c.moduleCycleCount} & ${c.layerViolationCount} & ${c.meanMainSequenceDistance.toFixed(4)} & ${c.pageRankGini.toFixed(4)} \\\\`,
      `    \\bottomrule`,
      `  \\end{tabular}`,
      `\\end{table}`,
      ``,
    );

    if (abs.scaleTiers.length > 0) {
      blocks.push(
        `\\begin{table}[htbp]`,
        `  \\centering`,
        `  \\caption{${escapeLatexText(`Architectural Abstraction Scalability Tiers (${abs.repoName})`)}}`,
        `  \\label{tab:codeatlas_abstraction_tiers}`,
        `  \\begin{tabular}{lccccccccc}`,
        `    \\toprule`,
        `    Tier & Files & Dir Mod & Comm & Dir $Q$ & Comm $Q$ & Comp. & $\\bar{D}$ & Build (ms) & Louvain (ms) \\\\`,
        `    \\midrule`,
      );
      for (const t of abs.scaleTiers) {
        blocks.push(
          `    ${escapeLatexText(t.tier)} & ${t.files} & ${t.directoryModuleCount} & ${t.communityCount} & ${t.directoryModularityQ.toFixed(4)} & ${t.communityModularityQ.toFixed(4)} & ${(t.compressionRatio * 100).toFixed(1)}\\% & ${t.meanMainSequenceDistance.toFixed(4)} & ${t.buildMs.toFixed(2)} & ${t.louvainMs.toFixed(2)} \\\\`,
        );
      }
      blocks.push(
        `    \\bottomrule`,
        `  \\end{tabular}`,
        `\\end{table}`,
        ``,
      );
    }
  }

  return blocks.join('\n');
}

/**
 * Định dạng kết quả `BenchmarkSuiteResult` sang 1 trong 4 định dạng chuẩn:
 * `json`, `csv`, `markdown`, hoặc `latex` (`booktabs` sẵn sàng đưa thẳng vào luận văn).
 */
export function exportBenchmarkReport(
  result: BenchmarkSuiteResult,
  format: BenchmarkExportFormat,
): { content: string; contentType: string; extension: string } {
  switch (format) {
    case 'json':
      return {
        content: JSON.stringify(result, null, 2),
        contentType: 'application/json; charset=utf-8',
        extension: 'json',
      };
    case 'csv':
      return {
        content: formatCsv(result),
        contentType: 'text/csv; charset=utf-8',
        extension: 'csv',
      };
    case 'markdown':
      return {
        content: formatMarkdown(result),
        contentType: 'text/markdown; charset=utf-8',
        extension: 'md',
      };
    case 'latex':
      return {
        content: formatLatex(result),
        contentType: 'application/x-tex; charset=utf-8',
        extension: 'tex',
      };
    default: {
      const exhaustive: never = format;
      throw new Error(`Unsupported benchmark export format: ${String(exhaustive)}`);
    }
  }
}
