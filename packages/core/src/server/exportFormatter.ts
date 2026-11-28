import type {
  GraphNode,
  NodeMetrics,
  RepoListItem,
  RepoMetricsSummary,
  SccCluster,
} from '../types/index.js';

function escapeCsvCell(value: string | number | boolean | undefined): string {
  if (value === undefined || value === null) {
    return '';
  }
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Định dạng toàn bộ độ đo cấp node thành chuỗi CSV chuẩn RFC 4180 phục vụ Excel/Pandas.
 */
export function formatMetricsCsv(
  nodeMetrics: NodeMetrics[],
  nodesById: Map<string, GraphNode>,
): string {
  const headers = [
    'nodeId',
    'name',
    'kind',
    'filePath',
    'language',
    'inDegree',
    'outDegree',
    'weightedInDegree',
    'weightedOutDegree',
    'pageRank',
    'instability',
    'complexity',
    'loc',
    'inCycle',
    'sccId',
  ];

  const lines: string[] = [headers.join(',')];
  for (const metric of nodeMetrics) {
    const node = nodesById.get(metric.nodeId);
    const row = [
      metric.nodeId,
      node?.name ?? '',
      node?.kind ?? '',
      node?.filePath ?? '',
      node?.language ?? '',
      metric.inDegree,
      metric.outDegree,
      metric.weightedInDegree.toFixed(4),
      metric.weightedOutDegree.toFixed(4),
      metric.pageRank.toFixed(8),
      metric.instability !== undefined ? metric.instability.toFixed(4) : '',
      metric.complexity ?? node?.complexity ?? '',
      metric.loc ?? node?.loc ?? '',
      metric.inCycle ? 'true' : 'false',
      metric.sccId ?? '',
    ];
    lines.push(row.map((cell) => escapeCsvCell(cell)).join(','));
  }

  return `${lines.join('\n')}\n`;
}

/**
 * Tạo báo cáo Markdown chi tiết (song ngữ Việt/thuật ngữ Anh) phục vụ tài liệu luận văn.
 */
export function formatMetricsMarkdownReport(params: {
  repo: RepoListItem;
  summary: RepoMetricsSummary;
  cycles: SccCluster[];
  nodesById: Map<string, GraphNode>;
}): string {
  const { repo, summary, cycles, nodesById } = params;
  const lines: string[] = [];

  lines.push(`# Báo cáo Phân tích Kiến trúc CodeAtlas: ${repo.name}`);
  lines.push('');
  lines.push(`- **Repo ID**: \`${repo.repoId}\``);
  lines.push(`- **Nguồn**: \`${repo.sourcePathOrUrl}\` (${repo.sourceType})`);
  if (repo.branch) {
    lines.push(`- **Branch**: \`${repo.branch}\``);
  }
  if (repo.commitSha) {
    lines.push(`- **Commit SHA**: \`${repo.commitSha}\``);
  }
  lines.push(`- **Thời điểm lập chỉ mục**: ${summary.indexedAt}`);
  lines.push('');

  lines.push('## 1. Tổng quan Đồ thị Phụ thuộc');
  lines.push('');
  lines.push('| Chỉ số | Giá trị |');
  lines.push('| :--- | ---: |');
  lines.push(`| Tổng tệp nguồn ($V_{\\text{file}}$) | ${summary.totalFiles} |`);
  lines.push(`| Tổng symbol ($V_{\\text{sym}}$) | ${summary.totalSymbols} |`);
  lines.push(`| Tổng đỉnh ($|V|$) | ${summary.totalNodes} |`);
  lines.push(`| Tổng cạnh ($|E|$) | ${summary.totalEdges} |`);
  lines.push(`| Số cụm phụ thuộc vòng (Tarjan SCC) | ${summary.cycleCount} |`);
  lines.push(`| Kích thước vòng lớn nhất | ${summary.largestCycleSize} |`);
  lines.push(`| Mật độ đồ thị (Graph Density) | ${summary.density.toFixed(6)} |`);
  lines.push(`| Bậc trung bình (Avg Degree) | ${summary.avgDegree.toFixed(3)} |`);
  lines.push('');

  lines.push('## 2. Thời gian Thực thi Pipeline (`StageTimingsMs`)');
  lines.push('');
  lines.push('| Giai đoạn | Thời gian (ms) |');
  lines.push('| :--- | ---: |');
  lines.push(`| Scan Repository | ${summary.timingsMs.scan.toFixed(2)} |`);
  lines.push(`| AST Parse (` + '`web-tree-sitter`' + `) | ${summary.timingsMs.parse.toFixed(2)} |`);
  lines.push(`| Graph Construction | ${summary.timingsMs.graphBuild.toFixed(2)} |`);
  lines.push(`| Algorithms (Tarjan + PageRank + Metrics) | ${summary.timingsMs.algorithms.toFixed(2)} |`);
  lines.push(`| SQLite Persist | ${summary.timingsMs.persist.toFixed(2)} |`);
  lines.push(`| **Total** | **${summary.timingsMs.total.toFixed(2)}** |`);
  lines.push('');

  lines.push('## 3. Phân bố Ngôn ngữ & Loại Cạnh');
  lines.push('');
  lines.push('### Ngôn ngữ');
  for (const [lang, count] of Object.entries(summary.languageBreakdown)) {
    lines.push(`- \`${lang}\`: ${count}`);
  }
  lines.push('');
  lines.push('### Loại cạnh (`EdgeKind`)');
  for (const [kind, count] of Object.entries(summary.edgeKindBreakdown)) {
    lines.push(`- \`${kind}\`: ${count}`);
  }
  lines.push('');

  lines.push('## 4. Top 10 Thành phần Trọng yếu (Weighted PageRank Hubs)');
  lines.push('');
  lines.push('| # | Node | Loại | File | PageRank | Fan-In | Fan-Out |');
  lines.push('| :-: | :--- | :--- | :--- | ---: | ---: | ---: |');
  summary.topRankedNodes.slice(0, 10).forEach((item, index) => {
    lines.push(
      `| ${index + 1} | \`${item.name}\` | \`${item.kind}\` | \`${item.filePath}\` | ${item.pageRank.toFixed(6)} | ${item.inDegree} | ${item.outDegree} |`,
    );
  });
  lines.push('');

  lines.push('## 5. Phụ thuộc Vòng (Tarjan Strongly Connected Components)');
  lines.push('');
  if (cycles.length === 0) {
    lines.push('Không phát hiện phụ thuộc vòng nào.');
  } else {
    for (const cycle of cycles) {
      const labels = cycle.nodeIds.map((id) => {
        const node = nodesById.get(id);
        return node ? `\`${node.qualifiedName}\` (\`${node.filePath}\`)` : `\`${id}\``;
      });
      lines.push(
        `- **${cycle.id}** (size=${cycle.size}, internalEdges=${cycle.internalEdgeCount}): ${labels.join(' -> ')}`,
      );
    }
  }
  lines.push('');

  return lines.join('\n');
}
