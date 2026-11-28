import type {
  AblationQueryResponse,
  AbstractionGraphResult,
  BenchmarkSuiteResult,
  CyclesResponse,
  GraphNode,
  ImpactResult,
  IncrementalReindexResponse,
  IndexResponse,
  RetrievalIndexMeta,
  RetrievalMode,
  RetrievalQueryResponse,
} from '@codeatlas/core';

/** Định dạng kết quả lệnh `codeatlas index` thân thiện cho terminal. */
export function formatIndexOutput(
  res: IndexResponse,
  retrievalMeta?: RetrievalIndexMeta,
): string {
  const { repo, summary, cached } = res;
  const lines: string[] = [
    `[CodeAtlas] Đã lập chỉ mục: ${repo.name} (${repo.repoId})`,
    `  Nguồn      : ${repo.sourcePathOrUrl} (${repo.sourceType})`,
    `  Trạng thái : ${cached ? 'Cache hit (tái sử dụng snapshot SQLite)' : 'Indexed fresh'}`,
    `  Quy mô     : ${summary.totalFiles} files | ${summary.totalSymbols} symbols | ${summary.totalNodes} nodes | ${summary.totalEdges} edges`,
    `  Cycles     : ${summary.cycleCount} (lớn nhất: ${summary.largestCycleSize})`,
    `  Thời gian  : ${summary.timingsMs.total.toFixed(2)} ms`,
  ];

  if (retrievalMeta) {
    lines.push(
      `  Retrieval  : ${retrievalMeta.chunkCount} chunks | provider=${retrievalMeta.providerId} (${retrievalMeta.modelId}, ${retrievalMeta.dimensions}d) | cacheHits=${retrievalMeta.cacheHits} | total=${retrievalMeta.timingsMs.total.toFixed(2)} ms`,
    );
  }

  return lines.join('\n');
}

/** Định dạng báo cáo tổng hợp cho lệnh `codeatlas analyze`. */
export function formatAnalyzeOutput(
  res: IndexResponse,
  cycles: CyclesResponse['clusters'],
): string {
  const { repo, summary, cached } = res;
  const lines: string[] = [];

  lines.push(`=== CodeAtlas Analysis: ${repo.name} ===`);
  lines.push(`Repo ID     : ${repo.repoId}`);
  lines.push(`Nguồn       : ${repo.sourcePathOrUrl} (${repo.sourceType})`);
  lines.push(`Cache       : ${cached ? 'HIT (không thay đổi nội dung)' : 'MISS (phân tích mới)'}`);
  lines.push('');
  lines.push('1) Thống kê Cấu trúc (Structural Metrics)');
  lines.push(
    `   Files: ${summary.totalFiles} | Symbols: ${summary.totalSymbols} | Nodes: ${summary.totalNodes} | Edges: ${summary.totalEdges}`,
  );
  lines.push(
    `   Density: ${summary.density.toFixed(6)} | Avg Degree: ${summary.avgDegree.toFixed(2)} | Cycles: ${summary.cycleCount}`,
  );

  const langs = Object.entries(summary.languageBreakdown)
    .map(([lang, count]) => `${lang}=${count}`)
    .join(', ');
  const edgeKinds = Object.entries(summary.edgeKindBreakdown)
    .map(([kind, count]) => `${kind}=${count}`)
    .join(', ');
  if (langs) lines.push(`   Ngôn ngữ  : ${langs}`);
  if (edgeKinds) lines.push(`   Loại cạnh : ${edgeKinds}`);

  lines.push('');
  lines.push('2) Top 10 PageRank Architectural Hubs');
  if (summary.topRankedNodes.length === 0) {
    lines.push('   (Không có node nào)');
  } else {
    summary.topRankedNodes.slice(0, 10).forEach((item, idx) => {
      lines.push(
        `   ${String(idx + 1).padStart(2, ' ')}. [${item.kind}] ${item.name} (${item.filePath}) — PR=${item.pageRank.toFixed(6)}, in=${item.inDegree}, out=${item.outDegree}`,
      );
    });
  }

  lines.push('');
  lines.push(`3) Tarjan SCC Circular Dependencies (${cycles.length})`);
  if (cycles.length === 0) {
    lines.push('   Không phát hiện phụ thuộc vòng.');
  } else {
    for (const cluster of cycles) {
      lines.push(
        `   - ${cluster.id} (size=${cluster.size}, internalEdges=${cluster.internalEdgeCount}): ${cluster.nodeIds.join(' <-> ')}`,
      );
    }
  }

  lines.push('');
  lines.push('4) Pipeline Timings (ms)');
  lines.push(
    `   scan=${summary.timingsMs.scan.toFixed(2)}ms | parse=${summary.timingsMs.parse.toFixed(2)}ms | graph=${summary.timingsMs.graphBuild.toFixed(2)}ms | algo=${summary.timingsMs.algorithms.toFixed(2)}ms | persist=${summary.timingsMs.persist.toFixed(2)}ms | total=${summary.timingsMs.total.toFixed(2)}ms`,
  );

  return lines.join('\n');
}

/** Định dạng cây lan truyền tác động cho lệnh `codeatlas impact`. */
export function formatImpactOutput(
  targetNode: GraphNode,
  result: ImpactResult,
  nodesById: Map<string, GraphNode>,
): string {
  const lines: string[] = [];
  lines.push(`=== Change Impact Analysis ===`);
  lines.push(`Target      : ${targetNode.id} (${targetNode.kind} · ${targetNode.filePath})`);
  lines.push(`Direction   : ${result.direction} | Max Depth: ${result.maxDepth}`);
  lines.push(
    `Affected    : ${result.totalAffected} nodes trên ${result.affectedFiles.length} files`,
  );

  if (result.impacted.length === 0) {
    lines.push('Không phát hiện thành phần nào nằm trong bán kính ảnh hưởng.');
    return lines.join('\n');
  }

  const byDepth = new Map<number, typeof result.impacted>();
  for (const item of result.impacted) {
    const group = byDepth.get(item.depth) ?? [];
    group.push(item);
    byDepth.set(item.depth, group);
  }

  for (const [depth, items] of [...byDepth.entries()].sort((a, b) => a[0] - b[0])) {
    lines.push('');
    lines.push(`Hop ${depth} (${items.length} nodes):`);
    for (const item of items) {
      const node = nodesById.get(item.nodeId);
      const label = node ? `${node.qualifiedName} (${node.filePath})` : item.nodeId;
      lines.push(
        `  - [score=${item.score.toFixed(4)} via ${item.viaEdgeKind}] ${label}`,
      );
      lines.push(`    path: ${item.path.join(' -> ')}`);
    }
  }

  return lines.join('\n');
}

/** Định dạng danh sách cụm phụ thuộc vòng cho lệnh `codeatlas cycles`. */
export function formatCyclesOutput(
  repoId: string,
  level: string,
  clusters: CyclesResponse['clusters'],
  nodesById: Map<string, GraphNode>,
): string {
  const lines: string[] = [
    `=== Circular Dependencies (Tarjan SCC) — ${repoId} [level=${level}] ===`,
    `Tổng số vòng phụ thuộc: ${clusters.length}`,
  ];

  if (clusters.length === 0) {
    lines.push('Không phát hiện phụ thuộc vòng.');
    return lines.join('\n');
  }

  for (const cluster of clusters) {
    lines.push('');
    lines.push(
      `• ${cluster.id} (size=${cluster.size}, internalEdges=${cluster.internalEdgeCount}, files=${cluster.filePaths.join(', ')})`,
    );
    for (const nodeId of cluster.nodeIds) {
      const node = nodesById.get(nodeId);
      lines.push(
        `  - ${nodeId}${node ? ` [${node.kind} ${node.qualifiedName}]` : ''}`,
      );
    }
  }

  return lines.join('\n');
}

/** Định dạng kết quả truy vấn đơn chế độ cho lệnh `codeatlas search`. */
export function formatRetrievalQueryOutput(res: RetrievalQueryResponse): string {
  const { indexMeta, result } = res;
  const lines: string[] = [
    `=== CodeAtlas Search [${result.mode}] ===`,
    `Repo        : ${res.repoId} | Provider: ${indexMeta.providerId} (${indexMeta.modelId}, ${indexMeta.dimensions}d)`,
    `Query       : "${res.query}"`,
    `Latency     : ${result.latencyMs.toFixed(2)} ms | Hits: ${result.hits.length} | Files: ${result.uniqueFilesCovered} | Tokens~: ${result.totalTokensEstimate}`,
    '',
  ];

  if (result.hits.length === 0) {
    lines.push('Không tìm thấy đoạn mã phù hợp.');
    return lines.join('\n');
  }

  for (const hit of result.hits) {
    const loc = hit.range ? `:${hit.range.start.line}-${hit.range.end.line}` : '';
    const expansionTag = hit.expansion?.isExpanded
      ? ` [Graph Discovery +${hit.expansion.hop} via ${hit.expansion.viaEdgeKind ?? 'EDGE'}]`
      : '';
    lines.push(
      `${String(hit.rank).padStart(2, ' ')}. [${hit.kind}] ${hit.qualifiedName} (${hit.filePath}${loc}) — score=${hit.score.toFixed(4)}${expansionTag}`,
    );
    if (hit.matchedTerms.length > 0) {
      lines.push(`    matched: ${hit.matchedTerms.join(', ')}`);
    }
    if (hit.expansion?.path && hit.expansion.path.length > 1) {
      lines.push(`    path   : ${hit.expansion.path.join(' -> ')}`);
    }
  }

  return lines.join('\n');
}

/** Định dạng bảng đối chiếu ablation 4 chế độ cho lệnh `codeatlas search --ablation`. */
export function formatAblationOutput(res: AblationQueryResponse): string {
  const modes: RetrievalMode[] = ['bm25', 'vector', 'hybrid', 'graph-augmented'];
  const lines: string[] = [
    `=== CodeAtlas Retrieval Ablation Study ===`,
    `Repo        : ${res.repoId} | Provider: ${res.indexMeta.providerId} (${res.indexMeta.modelId})`,
    `Query       : "${res.query}"`,
    `Chunks      : ${res.indexMeta.chunkCount} | Total Latency: ${res.totalLatencyMs.toFixed(2)} ms | Avg Mode: ${res.overlap.avgLatencyMs.toFixed(2)} ms`,
    '',
  ];

  for (const mode of modes) {
    const modeRes = res.results[mode];
    if (!modeRes) continue;
    lines.push(
      `--- ${mode.toUpperCase()} (${modeRes.latencyMs.toFixed(2)} ms, files=${modeRes.uniqueFilesCovered}, tokens~=${modeRes.totalTokensEstimate}) ---`,
    );
    if (modeRes.hits.length === 0) {
      lines.push('  (không có kết quả)');
      continue;
    }
    for (const hit of modeRes.hits) {
      const tag = hit.expansion?.isExpanded ? ` [Graph +${hit.expansion.hop}]` : '';
      lines.push(
        `  #${hit.rank} ${hit.qualifiedName} (${hit.filePath}) score=${hit.score.toFixed(4)}${tag}`,
      );
    }
    lines.push('');
  }

  lines.push(
    `Graph-Only Discoveries (${res.overlap.graphOnlyDiscoveries.length}): ${
      res.overlap.graphOnlyDiscoveries.map((h) => h.qualifiedName).join(', ') || 'không có'
    }`,
  );
  return lines.join('\n');
}

/** Định dạng báo cáo cập nhật đồ thị gia tăng cho lệnh `codeatlas index --incremental`. */
export function formatIncrementalIndexOutput(res: IncrementalReindexResponse): string {
  const { repo, summary, report } = res;
  const lines: string[] = [
    `[CodeAtlas Incremental] ${repo.name} (${repo.repoId})`,
    `  Chế độ     : ${report.mode}${report.headCommitSha ? ` (${report.headCommitSha.slice(0, 7)})` : ''}`,
    `  Tệp nguồn  : ${report.totalFiles} tổng | +${report.addedFiles} thêm | ~${report.modifiedFiles} sửa | -${report.deletedFiles} xóa | ${report.unchangedFiles} giữ nguyên`,
    `  Cache Hit  : ${(report.cacheHitRate * 100).toFixed(1)}% (reparsed=${report.reparsedFiles}, affectedImporters=${report.affectedImporters})`,
    `  Delta Graph: +${report.nodesAdded}/~${report.nodesUpdated}/-${report.nodesRemoved} nodes | +${report.edgesAdded}/-${report.edgesRemoved} edges | retrievalUpdated=${report.retrievalUpdated}`,
    `  Quy mô mới : ${summary.totalFiles} files | ${summary.totalSymbols} symbols | ${summary.totalNodes} nodes | ${summary.totalEdges} edges | cycles=${summary.cycleCount}`,
    `  Thời gian  : diff=${report.timingsMs.diffDetect.toFixed(2)}ms | parse=${report.timingsMs.parseDelta.toFixed(2)}ms | patch=${report.timingsMs.graphPatch.toFixed(2)}ms | algo=${report.timingsMs.algorithms.toFixed(2)}ms | persist=${report.timingsMs.persistDelta.toFixed(2)}ms | total=${report.timingsMs.total.toFixed(2)}ms`,
  ];
  return lines.join('\n');
}

/** Định dạng tóm tắt terminal cho lệnh `codeatlas benchmark`. */
export function formatBenchmarkSummaryOutput(result: BenchmarkSuiteResult): string {
  const lines: string[] = [
    `=== CodeAtlas Benchmark Run: ${result.runId} ===`,
    `Repo        : ${result.repoName}${result.repoId ? ` (${result.repoId})` : ''}`,
    `Suites      : ${result.suites.join(', ')} | Scale: ${result.scalePreset} | Provider: ${result.providerId}`,
    `Duration    : ${result.totalDurationMs.toFixed(2)} ms`,
  ];

  if (result.performance) {
    const p = result.performance;
    lines.push('');
    lines.push('1) Performance & Scalability');
    lines.push(
      `   Files=${p.totalFiles} | Symbols=${p.totalSymbols} | Nodes=${p.totalNodes} | Edges=${p.totalEdges}`,
    );
    lines.push(
      `   Throughput=${p.filesPerSecond.toFixed(1)} files/s | Heap=${p.heapUsedMb.toFixed(1)} MB | DB=${p.dbSizeKb.toFixed(1)} KB`,
    );
  }

  if (result.incremental) {
    const inc = result.incremental;
    lines.push('');
    lines.push(
      `2) Incremental Speedup (avg=${inc.avgSpeedup.toFixed(2)}x, max=${inc.maxSpeedup.toFixed(2)}x)`,
    );
    for (const trial of inc.trials) {
      lines.push(
        `   - ${trial.label}: full=${trial.fullIndexMs.toFixed(2)}ms vs inc=${trial.incrementalIndexMs.toFixed(2)}ms (${trial.speedup.toFixed(2)}x, parseReduction=${trial.parseReductionPct.toFixed(1)}%, parity=${trial.graphParityOk ? 'OK' : 'FAIL'})`,
      );
    }
  }

  if (result.gitCochange) {
    const gc = result.gitCochange;
    lines.push('');
    lines.push(
      `3) Git Co-change Impact (${gc.source}, commits=${gc.commitsEvaluated})`,
    );
    lines.push(
      `   Impact Recall@5=${gc.impactAccuracy.recallAt5.toFixed(4)} | Recall@10=${gc.impactAccuracy.recallAt10.toFixed(4)} | MRR=${gc.impactAccuracy.mrr.toFixed(4)} | HitRate=${gc.impactAccuracy.hitRate.toFixed(4)}`,
    );
  }

  if (result.sweBench) {
    const sw = result.sweBench;
    lines.push('');
    lines.push(
      `4) SWE-bench Sample Ablation (${sw.datasetName}, cases=${sw.casesEvaluated}, provider=${sw.providerId})`,
    );
    for (const mode of ['bm25', 'vector', 'hybrid', 'graph-augmented'] as const) {
      const m = sw.ablationByMode[mode];
      lines.push(
        `   - ${mode.padEnd(15, ' ')} Recall@5=${m.recallAt5.toFixed(4)} | Recall@10=${m.recallAt10.toFixed(4)} | MRR=${m.mrr.toFixed(4)} | NDCG@10=${m.ndcgAt10.toFixed(4)} | p50=${m.latency.p50Ms.toFixed(2)}ms`,
      );
    }
    lines.push(
      `   Delta vs BM25: Recall@5 ${sw.deltaVsBm25.recallAt5Pct >= 0 ? '+' : ''}${sw.deltaVsBm25.recallAt5Pct.toFixed(1)}% | MRR ${sw.deltaVsBm25.mrrPct >= 0 ? '+' : ''}${sw.deltaVsBm25.mrrPct.toFixed(1)}%`,
    );
  }

  if (result.abstraction) {
    const ab = result.abstraction;
    const dir = ab.directorySummary;
    const comm = ab.communitySummary;
    lines.push('');
    lines.push(`5) Architectural Abstraction (${ab.repoName})`);
    lines.push(
      `   Directory (d=${dir.depth}) : modules=${dir.moduleCount} | edges=${dir.superEdgeCount} | Q=${dir.modularityQ.toFixed(4)} | meanD=${dir.meanMainSequenceDistance.toFixed(4)} | layers=${dir.layerCount} | violations=${dir.layerViolationCount}`,
    );
    lines.push(
      `   Community (Louvain)     : modules=${comm.moduleCount} | edges=${comm.superEdgeCount} | Q=${comm.modularityQ.toFixed(4)} | meanD=${comm.meanMainSequenceDistance.toFixed(4)} | layers=${comm.layerCount} | violations=${comm.layerViolationCount}`,
    );
    for (const tier of ab.scaleTiers) {
      lines.push(
        `   - tier ${tier.tier}: ${tier.files} files (${tier.symbols} sym) | dirQ=${tier.directoryModularityQ.toFixed(4)} | commQ=${tier.communityModularityQ.toFixed(4)} | comp=${(tier.compressionRatio * 100).toFixed(1)}% | louvain=${tier.louvainMs.toFixed(2)}ms`,
      );
    }
  }

  return lines.join('\n');
}

/** Định dạng bảng tóm tắt trừu tượng hóa kiến trúc cho lệnh `codeatlas abstract`. */
export function formatAbstractionOutput(res: AbstractionGraphResult): string {
  const { summary, modules, cycles } = res;
  const lines: string[] = [
    `=== CodeAtlas Architectural Abstraction (${summary.mode}) ===`,
    `Repo        : ${res.repoId ?? '(local)'} | Mode: ${summary.mode} | Depth: ${summary.depth} | Resolution: ${summary.resolution.toFixed(2)}`,
    `Compression : ${summary.baseNodeCount} nodes / ${summary.baseEdgeCount} edges -> ${summary.moduleCount} modules / ${summary.superEdgeCount} super-edges (${(summary.compressionRatio * 100).toFixed(1)}%)`,
    `Quality     : Modularity Q=${summary.modularityQ.toFixed(4)} | PageRank Gini=${summary.pageRankGini.toFixed(4)} | Layers=${summary.layerCount} | Cycles=${summary.moduleCycleCount} | Violations=${summary.layerViolationCount}`,
    `Martin Avg  : I=${summary.meanInstability.toFixed(3)} | A=${summary.meanAbstractness.toFixed(3)} | D=${summary.meanMainSequenceDistance.toFixed(3)} | Time=${summary.computeTimeMs.toFixed(2)} ms`,
    `Martin Zones: main-sequence=${summary.zoneCounts.mainSequence} | zone-of-pain=${summary.zoneCounts.zoneOfPain} | zone-of-uselessness=${summary.zoneCounts.zoneOfUselessness}`,
  ];

  lines.push('');
  lines.push(`Modules (${modules.length}, sorted by topological layer):`);
  if (modules.length === 0) {
    lines.push('  (Không có mô-đun nào)');
  } else {
    for (const mod of modules) {
      const cycleTag = mod.inCycle ? ' [CYCLE]' : '';
      lines.push(
        `  L${mod.layer} ${mod.label.padEnd(28, ' ')} | files=${String(mod.fileCount).padStart(2, ' ')} | sym=${String(mod.symbolCount).padStart(3, ' ')} | Ca=${mod.afferentCoupling} Ce=${mod.efferentCoupling} | I=${mod.instability.toFixed(2)} A=${mod.abstractness.toFixed(2)} D=${mod.distanceFromMainSequence.toFixed(2)} | coh=${mod.cohesion.toFixed(2)} | ${mod.zone}${cycleTag}`,
      );
    }
  }

  if (cycles.length > 0) {
    lines.push('');
    lines.push(`Module SCC Cycles (${cycles.length}):`);
    for (const c of cycles) {
      lines.push(`  - ${c.id}: ${c.nodeIds.join(' <-> ')}`);
    }
  }

  return lines.join('\n');
}
