import type {
  AbstractionBenchmarkSection,
  AbstractionGraphResult,
  AbstractionModuleNode,
  BenchmarkSuiteResult,
  GeneratedChartArtifact,
  IncrementalBenchmarkSection,
  MartinZone,
  PerformanceBenchmarkSection,
  RetrievalMode,
  SweBenchBenchmarkSection,
} from '@codeatlas/core';

const PALETTE = {
  bg: '#0D1117',
  panel: '#161B22',
  border: '#30363D',
  grid: '#21262D',
  text: '#E6EDF3',
  muted: '#8B949E',
  cyan: '#22D3EE',
  emerald: '#10B981',
  amber: '#F59E0B',
  rose: '#F43F5E',
  sky: '#38BDF8',
  slate: '#64748B',
} as const;

const FONT_SANS = `'Inter', 'Segoe UI', system-ui, -apple-system, sans-serif`;
const FONT_MONO = `'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace`;

const MODE_ORDER: readonly RetrievalMode[] = [
  'bm25',
  'vector',
  'hybrid',
  'graph-augmented',
];

const MODE_META: Record<RetrievalMode, { label: string; color: string }> = {
  bm25: { label: 'BM25 Lexical', color: PALETTE.slate },
  vector: { label: 'Vector HNSW', color: PALETTE.sky },
  hybrid: { label: 'Hybrid RRF', color: PALETTE.amber },
  'graph-augmented': { label: 'Graph-Augmented', color: PALETTE.emerald },
};

const ZONE_COLOR: Record<MartinZone, string> = {
  'main-sequence': PALETTE.emerald,
  'zone-of-pain': PALETTE.rose,
  'zone-of-uselessness': PALETTE.amber,
};

/** Bảo vệ XML tuyệt đối cho nhãn động trước khi nhúng vào SVG. */
function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Đảm bảo giá trị số luôn hữu hạn trước khi ghi tọa độ SVG (tránh NaN/Infinity). */
function safeNum(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback;
}

function fmtCoord(value: number): string {
  return safeNum(value).toFixed(2);
}

function truncateText(raw: string, maxLen: number): string {
  if (raw.length <= maxLen) return raw;
  return `${raw.slice(0, Math.max(1, maxLen - 1))}…`;
}

function wrapSvgCard(
  width: number,
  height: number,
  ariaLabel: string,
  title: string,
  subtitle: string,
  body: string,
): string {
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(ariaLabel)}">`,
    `  <rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="12" fill="${PALETTE.bg}" stroke="${PALETTE.border}"/>`,
    `  <text x="24" y="32" fill="${PALETTE.text}" font-family="${FONT_SANS}" font-size="16" font-weight="700">${escapeXml(title)}</text>`,
    `  <text x="24" y="50" fill="${PALETTE.muted}" font-family="${FONT_SANS}" font-size="11.5">${escapeXml(subtitle)}</text>`,
    body,
    `</svg>`,
  ].join('\n');
}

function renderEmptyPanel(
  x: number,
  y: number,
  w: number,
  h: number,
  message: string,
): string {
  return [
    `  <rect x="${fmtCoord(x)}" y="${fmtCoord(y)}" width="${fmtCoord(w)}" height="${fmtCoord(h)}" rx="8" fill="${PALETTE.panel}" stroke="${PALETTE.border}"/>`,
    `  <text x="${fmtCoord(x + w / 2)}" y="${fmtCoord(y + h / 2)}" text-anchor="middle" fill="${PALETTE.muted}" font-family="${FONT_SANS}" font-size="13">${escapeXml(message)}</text>`,
  ].join('\n');
}

/**
 * Vẽ biểu đồ phân tán Robert C. Martin Instability (I) vs Abstractness (A):
 * - Đường chéo Main Sequence A + I = 1 và vùng dung sai |A + I - 1| <= 0.30.
 * - Tô vùng Zone of Pain (A + I < 0.7) bằng sắc Rose và Zone of Uselessness (A + I > 1.3) bằng sắc Amber.
 * - Kích thước bong bóng tỷ lệ căn bậc hai theo LOC/tệp của mô-đun, gắn nhãn các mô-đun trọng yếu.
 */
export function renderMainSequenceSvg(
  abstraction: AbstractionGraphResult,
  title?: string,
): string {
  const width = 860;
  const height = 500;
  const plotLeft = 72;
  const plotTop = 72;
  const plotW = 540;
  const plotH = 360;
  const plotRight = plotLeft + plotW;
  const plotBottom = plotTop + plotH;

  const toX = (instability: number): number =>
    plotLeft + Math.min(1, Math.max(0, safeNum(instability))) * plotW;
  const toY = (abstractness: number): number =>
    plotBottom - Math.min(1, Math.max(0, safeNum(abstractness))) * plotH;

  const chartTitle =
    title ??
    `Robert C. Martin Main Sequence (${abstraction.mode === 'community' ? 'Louvain Communities' : 'Directory Modules'})`;
  const s = abstraction.summary;
  const subtitle = `${s.moduleCount} modules | Q = ${safeNum(s.modularityQ).toFixed(3)} | mean D = ${safeNum(s.meanMainSequenceDistance).toFixed(3)} | compression = ${(safeNum(s.compressionRatio) * 100).toFixed(1)}%`;

  if (abstraction.modules.length === 0) {
    return wrapSvgCard(
      width,
      height,
      chartTitle,
      chartTitle,
      subtitle,
      renderEmptyPanel(plotLeft, plotTop, width - plotLeft - 24, plotH, 'No modules available for Main Sequence plot'),
    );
  }

  const parts: string[] = [];
  parts.push(
    `  <rect x="${plotLeft}" y="${plotTop}" width="${plotW}" height="${plotH}" fill="${PALETTE.panel}" stroke="${PALETTE.border}"/>`,
  );

  // Vẽ 3 vùng Martin: Main Sequence band (0.7 <= A+I <= 1.3), Zone of Pain, Zone of Uselessness.
  const mainSeqPts = [
    `${fmtCoord(toX(0.7))},${fmtCoord(toY(0))}`,
    `${fmtCoord(toX(1))},${fmtCoord(toY(0))}`,
    `${fmtCoord(toX(1))},${fmtCoord(toY(0.3))}`,
    `${fmtCoord(toX(0.3))},${fmtCoord(toY(1))}`,
    `${fmtCoord(toX(0))},${fmtCoord(toY(1))}`,
    `${fmtCoord(toX(0))},${fmtCoord(toY(0.7))}`,
  ].join(' ');
  parts.push(`  <polygon points="${mainSeqPts}" fill="${PALETTE.emerald}" fill-opacity="0.07"/>`);

  const painPts = [
    `${fmtCoord(toX(0))},${fmtCoord(toY(0))}`,
    `${fmtCoord(toX(0.7))},${fmtCoord(toY(0))}`,
    `${fmtCoord(toX(0))},${fmtCoord(toY(0.7))}`,
  ].join(' ');
  parts.push(`  <polygon points="${painPts}" fill="${PALETTE.rose}" fill-opacity="0.11"/>`);

  const uselessPts = [
    `${fmtCoord(toX(0.3))},${fmtCoord(toY(1))}`,
    `${fmtCoord(toX(1))},${fmtCoord(toY(1))}`,
    `${fmtCoord(toX(1))},${fmtCoord(toY(0.3))}`,
  ].join(' ');
  parts.push(`  <polygon points="${uselessPts}" fill="${PALETTE.amber}" fill-opacity="0.11"/>`);

  // Lưới tọa độ 0.0 -> 1.0
  for (let i = 0; i <= 5; i += 1) {
    const t = i * 0.2;
    const gx = toX(t);
    const gy = toY(t);
    parts.push(
      `  <line x1="${fmtCoord(gx)}" y1="${plotTop}" x2="${fmtCoord(gx)}" y2="${plotBottom}" stroke="${PALETTE.grid}" stroke-width="1"/>`,
      `  <line x1="${plotLeft}" y1="${fmtCoord(gy)}" x2="${plotRight}" y2="${fmtCoord(gy)}" stroke="${PALETTE.grid}" stroke-width="1"/>`,
      `  <text x="${fmtCoord(gx)}" y="${plotBottom + 18}" text-anchor="middle" fill="${PALETTE.muted}" font-family="${FONT_MONO}" font-size="10.5">${t.toFixed(1)}</text>`,
      `  <text x="${plotLeft - 8}" y="${fmtCoord(gy + 4)}" text-anchor="end" fill="${PALETTE.muted}" font-family="${FONT_MONO}" font-size="10.5">${t.toFixed(1)}</text>`,
    );
  }

  // Đường lý tưởng Main Sequence: A + I = 1
  parts.push(
    `  <line x1="${fmtCoord(toX(0))}" y1="${fmtCoord(toY(1))}" x2="${fmtCoord(toX(1))}" y2="${fmtCoord(toY(0))}" stroke="${PALETTE.cyan}" stroke-width="1.75" stroke-dasharray="6 4"/>`,
    `  <text x="${fmtCoord(toX(0.05))}" y="${fmtCoord(toY(0.08))}" fill="${PALETTE.rose}" font-family="${FONT_SANS}" font-size="11" font-weight="600">Zone of Pain</text>`,
    `  <text x="${fmtCoord(toX(0.95))}" y="${fmtCoord(toY(0.92))}" text-anchor="end" fill="${PALETTE.amber}" font-family="${FONT_SANS}" font-size="11" font-weight="600">Zone of Uselessness</text>`,
    `  <text x="${fmtCoord(toX(0.52))}" y="${fmtCoord(toY(0.52))}" fill="${PALETTE.cyan}" font-family="${FONT_SANS}" font-size="10.5" transform="rotate(-33 ${fmtCoord(toX(0.52))} ${fmtCoord(toY(0.52))})">Main Sequence (A + I = 1)</text>`,
  );

  // Tiêu đề trục X, Y
  parts.push(
    `  <text x="${fmtCoord(plotLeft + plotW / 2)}" y="${plotBottom + 40}" text-anchor="middle" fill="${PALETTE.text}" font-family="${FONT_SANS}" font-size="12" font-weight="600">Instability I = Ce / (Ca + Ce)</text>`,
    `  <text x="20" y="${fmtCoord(plotTop + plotH / 2)}" text-anchor="middle" fill="${PALETTE.text}" font-family="${FONT_SANS}" font-size="12" font-weight="600" transform="rotate(-90 20 ${fmtCoord(plotTop + plotH / 2)})">Abstractness A = N_abstract / N_sym</text>`,
  );

  // Vẽ từng điểm mô-đun và chọn top 8 mô-đun tiêu biểu để gắn nhãn không rối hình.
  const sortedBySize = [...abstraction.modules].sort(
    (a, b) => b.locTotal + b.fileCount * 20 - (a.locTotal + a.fileCount * 20),
  );
  const labeledIds = new Set(
    [...abstraction.modules]
      .sort(
        (a, b) =>
          b.afferentCoupling +
          b.efferentCoupling +
          b.distanceFromMainSequence * 4 -
          (a.afferentCoupling + a.efferentCoupling + a.distanceFromMainSequence * 4),
      )
      .slice(0, 8)
      .map((m) => m.id),
  );

  for (const mod of sortedBySize) {
    const cx = toX(mod.instability);
    const cy = toY(mod.abstractness);
    const weightMetric = Math.max(1, safeNum(mod.locTotal, 0) || mod.fileCount * 25);
    const radius = Math.min(20, Math.max(5.5, 3 + Math.sqrt(weightMetric) * 0.45));
    const color = ZONE_COLOR[mod.zone];
    parts.push(
      `  <circle cx="${fmtCoord(cx)}" cy="${fmtCoord(cy)}" r="${fmtCoord(radius)}" fill="${color}" fill-opacity="0.72" stroke="${PALETTE.bg}" stroke-width="1.5"/>`,
    );
  }

  const labelSpots: Array<{ x: number; y: number }> = [];
  for (const mod of abstraction.modules) {
    if (!labeledIds.has(mod.id)) continue;
    const cx = toX(mod.instability);
    let ly = toY(mod.abstractness) - 10;
    for (const prev of labelSpots) {
      if (Math.abs(prev.x - cx) < 90 && Math.abs(prev.y - ly) < 13) {
        ly = prev.y + 13;
      }
    }
    ly = Math.max(plotTop + 14, Math.min(plotBottom - 8, ly));
    labelSpots.push({ x: cx, y: ly });
    const anchor = mod.instability > 0.72 ? 'end' : 'start';
    const lx = mod.instability > 0.72 ? cx - 8 : cx + 8;
    parts.push(
      `  <text x="${fmtCoord(lx)}" y="${fmtCoord(ly)}" text-anchor="${anchor}" fill="${PALETTE.text}" font-family="${FONT_MONO}" font-size="10">${escapeXml(truncateText(mod.label, 22))}</text>`,
    );
  }

  // Hộp chú giải & thống kê bên phải
  const legX = plotRight + 18;
  const legW = width - legX - 24;
  parts.push(
    `  <rect x="${legX}" y="${plotTop}" width="${legW}" height="${plotH}" rx="8" fill="${PALETTE.panel}" stroke="${PALETTE.border}"/>`,
    `  <text x="${legX + 14}" y="${plotTop + 26}" fill="${PALETTE.text}" font-family="${FONT_SANS}" font-size="12.5" font-weight="700">Zones &amp; Summary</text>`,
    `  <circle cx="${legX + 20}" cy="${plotTop + 52}" r="5.5" fill="${PALETTE.emerald}"/>`,
    `  <text x="${legX + 32}" y="${plotTop + 56}" fill="${PALETTE.text}" font-family="${FONT_SANS}" font-size="11.5">Main Sequence (${s.zoneCounts.mainSequence})</text>`,
    `  <circle cx="${legX + 20}" cy="${plotTop + 76}" r="5.5" fill="${PALETTE.rose}"/>`,
    `  <text x="${legX + 32}" y="${plotTop + 80}" fill="${PALETTE.text}" font-family="${FONT_SANS}" font-size="11.5">Zone of Pain (${s.zoneCounts.zoneOfPain})</text>`,
    `  <circle cx="${legX + 20}" cy="${plotTop + 100}" r="5.5" fill="${PALETTE.amber}"/>`,
    `  <text x="${legX + 32}" y="${plotTop + 104}" fill="${PALETTE.text}" font-family="${FONT_SANS}" font-size="11.5">Uselessness (${s.zoneCounts.zoneOfUselessness})</text>`,
    `  <line x1="${legX + 14}" y1="${plotTop + 124}" x2="${legX + legW - 14}" y2="${plotTop + 124}" stroke="${PALETTE.border}"/>`,
    `  <text x="${legX + 14}" y="${plotTop + 148}" fill="${PALETTE.muted}" font-family="${FONT_SANS}" font-size="11">Modularity Q</text>`,
    `  <text x="${legX + legW - 14}" y="${plotTop + 148}" text-anchor="end" fill="${PALETTE.cyan}" font-family="${FONT_MONO}" font-size="11.5" font-weight="600">${safeNum(s.modularityQ).toFixed(4)}</text>`,
    `  <text x="${legX + 14}" y="${plotTop + 172}" fill="${PALETTE.muted}" font-family="${FONT_SANS}" font-size="11">Mean I / A</text>`,
    `  <text x="${legX + legW - 14}" y="${plotTop + 172}" text-anchor="end" fill="${PALETTE.text}" font-family="${FONT_MONO}" font-size="11">${safeNum(s.meanInstability).toFixed(2)} / ${safeNum(s.meanAbstractness).toFixed(2)}</text>`,
    `  <text x="${legX + 14}" y="${plotTop + 196}" fill="${PALETTE.muted}" font-family="${FONT_SANS}" font-size="11">Mean Distance D</text>`,
    `  <text x="${legX + legW - 14}" y="${plotTop + 196}" text-anchor="end" fill="${PALETTE.text}" font-family="${FONT_MONO}" font-size="11">${safeNum(s.meanMainSequenceDistance).toFixed(4)}</text>`,
    `  <text x="${legX + 14}" y="${plotTop + 220}" fill="${PALETTE.muted}" font-family="${FONT_SANS}" font-size="11">PageRank Gini</text>`,
    `  <text x="${legX + legW - 14}" y="${plotTop + 220}" text-anchor="end" fill="${PALETTE.text}" font-family="${FONT_MONO}" font-size="11">${safeNum(s.pageRankGini).toFixed(4)}</text>`,
    `  <text x="${legX + 14}" y="${plotTop + 244}" fill="${PALETTE.muted}" font-family="${FONT_SANS}" font-size="11">Topo Layers</text>`,
    `  <text x="${legX + legW - 14}" y="${plotTop + 244}" text-anchor="end" fill="${PALETTE.text}" font-family="${FONT_MONO}" font-size="11">${s.layerCount}</text>`,
    `  <text x="${legX + 14}" y="${plotTop + 268}" fill="${PALETTE.muted}" font-family="${FONT_SANS}" font-size="11">Layer Violations</text>`,
    `  <text x="${legX + legW - 14}" y="${plotTop + 268}" text-anchor="end" fill="${s.layerViolationCount > 0 ? PALETTE.rose : PALETTE.emerald}" font-family="${FONT_MONO}" font-size="11.5" font-weight="600">${s.layerViolationCount}</text>`,
  );

  return wrapSvgCard(width, height, chartTitle, chartTitle, subtitle, parts.join('\n'));
}

/**
 * Vẽ Ma trận Cấu trúc Phụ thuộc (Dependency Structure Matrix - DSM) sắp theo tầng tô-pô:
 * - Ô thuận tầng tô màu Cyan theo trọng số; ô vi phạm phân tầng tô Amber; ô thuộc chu trình SCC tô Rose.
 * - Đường kẻ phân tầng giúp nhận diện ngay cấu trúc phân lớp và các điểm phụ thuộc ngược.
 */
export function renderDsmMatrixSvg(
  abstraction: AbstractionGraphResult,
  title?: string,
): string {
  const { dsm, summary } = abstraction;
  const maxVisible = 20;
  const visibleCount = Math.min(dsm.moduleIds.length, maxVisible);
  const chartTitle =
    title ??
    `Layer-Sorted Dependency Structure Matrix (${abstraction.mode === 'community' ? 'Community' : 'Directory'})`;
  const subtitle = `${dsm.moduleIds.length} modules (${summary.layerCount} layers) | ${summary.superEdgeCount} super-edges | ${summary.moduleCycleCount} cycles | ${summary.layerViolationCount} layer violations`;

  if (visibleCount === 0) {
    return wrapSvgCard(
      820,
      360,
      chartTitle,
      chartTitle,
      subtitle,
      renderEmptyPanel(24, 72, 772, 260, 'No module dependencies to display in DSM'),
    );
  }

  const cellSize = Math.max(20, Math.min(32, Math.floor(420 / visibleCount)));
  const labelGutter = 175;
  const topGutter = 140;
  const rightLegendW = 190;
  const gridSize = visibleCount * cellSize;
  const width = Math.max(760, labelGutter + gridSize + rightLegendW + 32);
  const height = Math.max(400, topGutter + gridSize + 44);
  const parts: string[] = [];

  parts.push(
    `  <rect x="${labelGutter}" y="${topGutter}" width="${gridSize}" height="${gridSize}" fill="${PALETTE.panel}" stroke="${PALETTE.border}"/>`,
  );

  // Ô lưới nền và đường chéo chính
  for (let r = 0; r < visibleCount; r += 1) {
    const cy = topGutter + r * cellSize;
    const layer = dsm.layers[r] ?? 0;
    const label = truncateText(dsm.labels[r] ?? dsm.moduleIds[r] ?? '', 20);
    parts.push(
      `  <text x="${labelGutter - 8}" y="${fmtCoord(cy + cellSize * 0.65)}" text-anchor="end" fill="${PALETTE.text}" font-family="${FONT_MONO}" font-size="10">L${layer} ${escapeXml(label)}</text>`,
    );

    const cxHeader = labelGutter + r * cellSize + cellSize * 0.6;
    parts.push(
      `  <text x="${fmtCoord(cxHeader)}" y="${topGutter - 8}" text-anchor="start" fill="${PALETTE.muted}" font-family="${FONT_MONO}" font-size="10" transform="rotate(-45 ${fmtCoord(cxHeader)} ${topGutter - 8})">${escapeXml(label)}</text>`,
    );

    for (let c = 0; c < visibleCount; c += 1) {
      const cx = labelGutter + c * cellSize;
      const isDiag = r === c;
      parts.push(
        `  <rect x="${cx}" y="${cy}" width="${cellSize}" height="${cellSize}" fill="${isDiag ? '#1E2633' : 'transparent'}" stroke="${PALETTE.grid}" stroke-width="0.75"/>`,
      );
    }

    if (r > 0 && dsm.layers[r] !== dsm.layers[r - 1]) {
      parts.push(
        `  <line x1="${labelGutter}" y1="${cy}" x2="${labelGutter + gridSize}" y2="${cy}" stroke="${PALETTE.cyan}" stroke-opacity="0.45" stroke-width="1.25" stroke-dasharray="4 3"/>`,
        `  <line x1="${labelGutter + r * cellSize}" y1="${topGutter}" x2="${labelGutter + r * cellSize}" y2="${topGutter + gridSize}" stroke="${PALETTE.cyan}" stroke-opacity="0.45" stroke-width="1.25" stroke-dasharray="4 3"/>`,
      );
    }
  }

  // Tô màu các ô phụ thuộc khác 0
  const maxW = Math.max(1e-6, safeNum(dsm.maxWeight, 1));
  for (const cell of dsm.cells) {
    if (cell.row >= visibleCount || cell.col >= visibleCount) continue;
    const x = labelGutter + cell.col * cellSize + 2;
    const y = topGutter + cell.row * cellSize + 2;
    const inner = Math.max(8, cellSize - 4);
    const norm = Math.min(1, Math.max(0.25, safeNum(cell.weight) / maxW));

    const fill = cell.isCyclic
      ? PALETTE.rose
      : cell.isLayerViolation
        ? PALETTE.amber
        : PALETTE.cyan;
    const stroke = cell.isCyclic
      ? '#FDA4AF'
      : cell.isLayerViolation
        ? '#FCD34D'
        : PALETTE.cyan;

    parts.push(
      `  <rect x="${x}" y="${y}" width="${inner}" height="${inner}" rx="3" fill="${fill}" fill-opacity="${norm.toFixed(2)}" stroke="${stroke}" stroke-width="1"/>`,
    );
    if (cellSize >= 22) {
      parts.push(
        `  <text x="${fmtCoord(x + inner / 2)}" y="${fmtCoord(y + inner * 0.68)}" text-anchor="middle" fill="${PALETTE.bg}" font-family="${FONT_MONO}" font-size="9.5" font-weight="700">${cell.edgeCount}</text>`,
      );
    }
  }

  // Chú giải bên phải
  const legX = labelGutter + gridSize + 20;
  const legW = width - legX - 20;
  parts.push(
    `  <rect x="${legX}" y="${topGutter}" width="${legW}" height="175" rx="8" fill="${PALETTE.panel}" stroke="${PALETTE.border}"/>`,
    `  <text x="${legX + 12}" y="${topGutter + 24}" fill="${PALETTE.text}" font-family="${FONT_SANS}" font-size="12" font-weight="700">DSM Cell Legend</text>`,
    `  <rect x="${legX + 12}" y="${topGutter + 42}" width="14" height="14" rx="2" fill="${PALETTE.cyan}" fill-opacity="0.8"/>`,
    `  <text x="${legX + 34}" y="${topGutter + 53}" fill="${PALETTE.text}" font-family="${FONT_SANS}" font-size="11">Valid Layer Dep</text>`,
    `  <rect x="${legX + 12}" y="${topGutter + 68}" width="14" height="14" rx="2" fill="${PALETTE.amber}" fill-opacity="0.85"/>`,
    `  <text x="${legX + 34}" y="${topGutter + 79}" fill="${PALETTE.text}" font-family="${FONT_SANS}" font-size="11">Layer Violation</text>`,
    `  <rect x="${legX + 12}" y="${topGutter + 94}" width="14" height="14" rx="2" fill="${PALETTE.rose}" fill-opacity="0.9"/>`,
    `  <text x="${legX + 34}" y="${topGutter + 105}" fill="${PALETTE.text}" font-family="${FONT_SANS}" font-size="11">Cyclic SCC</text>`,
    `  <text x="${legX + 12}" y="${topGutter + 134}" fill="${PALETTE.muted}" font-family="${FONT_SANS}" font-size="10.5">Row depends on Col</text>`,
    `  <text x="${legX + 12}" y="${topGutter + 152}" fill="${PALETTE.muted}" font-family="${FONT_SANS}" font-size="10.5">Showing ${visibleCount}/${dsm.moduleIds.length} modules</text>`,
  );

  return wrapSvgCard(width, height, chartTitle, chartTitle, subtitle, parts.join('\n'));
}

/**
 * Vẽ biểu đồ cột nhóm đối chiếu 4 chiến lược truy hồi (`BM25`, `Vector`, `Hybrid`, `Graph-Augmented`)
 * trên 4 độ đo chuẩn `Recall@5`, `Recall@10`, `MRR`, `NDCG@10` kèm nhãn chênh lệch `deltaVsBm25`.
 */
export function renderAblationComparisonSvg(
  sweBench: SweBenchBenchmarkSection,
  title?: string,
): string {
  const width = 880;
  const height = 470;
  const plotLeft = 64;
  const plotTop = 86;
  const plotW = 788;
  const plotH = 290;
  const plotBottom = plotTop + plotH;

  const chartTitle =
    title ?? `Retrieval Ablation Comparison (${sweBench.datasetName})`;
  const subtitle = `${sweBench.casesEvaluated} cases | provider = ${sweBench.providerId} | Graph-Augmented vs BM25: R@5 ${sweBench.deltaVsBm25.recallAt5Pct >= 0 ? '+' : ''}${safeNum(sweBench.deltaVsBm25.recallAt5Pct).toFixed(2)}%, NDCG@10 ${sweBench.deltaVsBm25.ndcgAt10Pct >= 0 ? '+' : ''}${safeNum(sweBench.deltaVsBm25.ndcgAt10Pct).toFixed(2)}%`;

  const parts: string[] = [];
  parts.push(
    `  <rect x="${plotLeft}" y="${plotTop}" width="${plotW}" height="${plotH}" rx="6" fill="${PALETTE.panel}" stroke="${PALETTE.border}"/>`,
  );

  // Chú giải 4 chế độ ở đầu biểu đồ
  let legX = plotLeft;
  for (const mode of MODE_ORDER) {
    const meta = MODE_META[mode];
    parts.push(
      `  <rect x="${legX}" y="62" width="12" height="12" rx="2" fill="${meta.color}"/>`,
      `  <text x="${legX + 18}" y="72" fill="${PALETTE.text}" font-family="${FONT_SANS}" font-size="11.5" font-weight="600">${escapeXml(meta.label)}</text>`,
    );
    legX += 165;
  }

  for (let i = 0; i <= 4; i += 1) {
    const val = i * 0.25;
    const gy = plotBottom - val * plotH;
    parts.push(
      `  <line x1="${plotLeft}" y1="${fmtCoord(gy)}" x2="${plotLeft + plotW}" y2="${fmtCoord(gy)}" stroke="${PALETTE.grid}" stroke-width="1"/>`,
      `  <text x="${plotLeft - 8}" y="${fmtCoord(gy + 4)}" text-anchor="end" fill="${PALETTE.muted}" font-family="${FONT_MONO}" font-size="10.5">${val.toFixed(2)}</text>`,
    );
  }

  const metricGroups: Array<{
    key: 'recallAt5' | 'recallAt10' | 'mrr' | 'ndcgAt10';
    label: string;
  }> = [
    { key: 'recallAt5', label: 'Recall@5' },
    { key: 'recallAt10', label: 'Recall@10' },
    { key: 'mrr', label: 'MRR' },
    { key: 'ndcgAt10', label: 'NDCG@10' },
  ];

  const groupW = plotW / metricGroups.length;
  const barW = 32;
  const gap = 8;
  const groupContentW = MODE_ORDER.length * barW + (MODE_ORDER.length - 1) * gap;

  for (let g = 0; g < metricGroups.length; g += 1) {
    const group = metricGroups[g]!;
    const groupCenterX = plotLeft + g * groupW + groupW / 2;
    const startX = groupCenterX - groupContentW / 2;

    parts.push(
      `  <text x="${fmtCoord(groupCenterX)}" y="${plotBottom + 24}" text-anchor="middle" fill="${PALETTE.text}" font-family="${FONT_SANS}" font-size="12.5" font-weight="700">${escapeXml(group.label)}</text>`,
    );

    for (let m = 0; m < MODE_ORDER.length; m += 1) {
      const mode = MODE_ORDER[m]!;
      const metricVal = Math.min(
        1,
        Math.max(0, safeNum(sweBench.ablationByMode[mode][group.key])),
      );
      const barH = metricVal * plotH;
      const bx = startX + m * (barW + gap);
      const by = plotBottom - barH;
      const color = MODE_META[mode].color;

      parts.push(
        `  <rect x="${fmtCoord(bx)}" y="${fmtCoord(by)}" width="${barW}" height="${fmtCoord(Math.max(1, barH))}" rx="3" fill="${color}"/>`,
        `  <text x="${fmtCoord(bx + barW / 2)}" y="${fmtCoord(Math.max(plotTop + 12, by - 5))}" text-anchor="middle" fill="${PALETTE.text}" font-family="${FONT_MONO}" font-size="9.5">${metricVal.toFixed(2)}</text>`,
      );
    }
  }

  parts.push(
    `  <text x="${plotLeft}" y="${height - 18}" fill="${PALETTE.muted}" font-family="${FONT_SANS}" font-size="11">Metric scores normalized in [0.00, 1.00] over deduplicated file rankings.</text>`,
  );

  return wrapSvgCard(width, height, chartTitle, chartTitle, subtitle, parts.join('\n'));
}

/**
 * Vẽ biểu đồ đối chiếu thời gian Lập chỉ mục Toàn bộ vs Cập nhật Gia tăng kèm đường Speedup (x).
 */
export function renderIncrementalSpeedupSvg(
  incremental: IncrementalBenchmarkSection,
  title?: string,
): string {
  const width = 860;
  const height = 460;
  const plotLeft = 72;
  const plotTop = 84;
  const plotW = 708;
  const plotH = 290;
  const plotBottom = plotTop + plotH;
  const plotRight = plotLeft + plotW;

  const chartTitle =
    title ?? `Full Re-index vs Incremental Update (${incremental.repoName})`;
  const subtitle = `${incremental.totalFiles} files | avg speedup = ${safeNum(incremental.avgSpeedup).toFixed(2)}x | max speedup = ${safeNum(incremental.maxSpeedup).toFixed(2)}x`;

  if (incremental.trials.length === 0) {
    return wrapSvgCard(
      width,
      height,
      chartTitle,
      chartTitle,
      subtitle,
      renderEmptyPanel(plotLeft, plotTop, plotW, plotH, 'No incremental mutation trials available'),
    );
  }

  const maxMs = Math.max(
    1,
    ...incremental.trials.flatMap((t) => [
      safeNum(t.fullIndexMs),
      safeNum(t.incrementalIndexMs),
    ]),
  ) * 1.15;
  const maxSpeedup = Math.max(
    1.5,
    ...incremental.trials.map((t) => safeNum(t.speedup)),
  ) * 1.15;

  const parts: string[] = [
    `  <rect x="${plotLeft}" y="${plotTop}" width="${plotW}" height="${plotH}" rx="6" fill="${PALETTE.panel}" stroke="${PALETTE.border}"/>`,
    `  <rect x="${plotLeft}" y="60" width="12" height="12" rx="2" fill="${PALETTE.sky}"/>`,
    `  <text x="${plotLeft + 18}" y="70" fill="${PALETTE.text}" font-family="${FONT_SANS}" font-size="11.5" font-weight="600">Full Re-index (ms)</text>`,
    `  <rect x="${plotLeft + 165}" y="60" width="12" height="12" rx="2" fill="${PALETTE.emerald}"/>`,
    `  <text x="${plotLeft + 183}" y="70" fill="${PALETTE.text}" font-family="${FONT_SANS}" font-size="11.5" font-weight="600">Incremental Update (ms)</text>`,
    `  <circle cx="${plotLeft + 365}" cy="66" r="4.5" fill="${PALETTE.amber}"/>`,
    `  <text x="${plotLeft + 377}" y="70" fill="${PALETTE.text}" font-family="${FONT_SANS}" font-size="11.5" font-weight="600">Speedup Factor (x)</text>`,
  ];

  for (let i = 0; i <= 4; i += 1) {
    const ratio = i / 4;
    const gy = plotBottom - ratio * plotH;
    const msTick = maxMs * ratio;
    const spTick = maxSpeedup * ratio;
    parts.push(
      `  <line x1="${plotLeft}" y1="${fmtCoord(gy)}" x2="${plotRight}" y2="${fmtCoord(gy)}" stroke="${PALETTE.grid}" stroke-width="1"/>`,
      `  <text x="${plotLeft - 8}" y="${fmtCoord(gy + 4)}" text-anchor="end" fill="${PALETTE.muted}" font-family="${FONT_MONO}" font-size="10">${msTick.toFixed(0)}</text>`,
      `  <text x="${plotRight + 8}" y="${fmtCoord(gy + 4)}" text-anchor="start" fill="${PALETTE.amber}" font-family="${FONT_MONO}" font-size="10">${spTick.toFixed(1)}x</text>`,
    );
  }

  const groupW = plotW / incremental.trials.length;
  const barW = Math.min(44, Math.max(24, groupW * 0.24));
  const speedupPoints: Array<{ x: number; y: number; label: string }> = [];

  for (let i = 0; i < incremental.trials.length; i += 1) {
    const trial = incremental.trials[i]!;
    const cx = plotLeft + i * groupW + groupW / 2;
    const fullH = (safeNum(trial.fullIndexMs) / maxMs) * plotH;
    const incH = (safeNum(trial.incrementalIndexMs) / maxMs) * plotH;
    const fullX = cx - barW - 4;
    const incX = cx + 4;

    parts.push(
      `  <rect x="${fmtCoord(fullX)}" y="${fmtCoord(plotBottom - fullH)}" width="${fmtCoord(barW)}" height="${fmtCoord(Math.max(1, fullH))}" rx="3" fill="${PALETTE.sky}"/>`,
      `  <text x="${fmtCoord(fullX + barW / 2)}" y="${fmtCoord(Math.max(plotTop + 12, plotBottom - fullH - 5))}" text-anchor="middle" fill="${PALETTE.sky}" font-family="${FONT_MONO}" font-size="9.5">${safeNum(trial.fullIndexMs).toFixed(0)}</text>`,
      `  <rect x="${fmtCoord(incX)}" y="${fmtCoord(plotBottom - incH)}" width="${fmtCoord(barW)}" height="${fmtCoord(Math.max(1, incH))}" rx="3" fill="${PALETTE.emerald}"/>`,
      `  <text x="${fmtCoord(incX + barW / 2)}" y="${fmtCoord(Math.max(plotTop + 12, plotBottom - incH - 5))}" text-anchor="middle" fill="${PALETTE.emerald}" font-family="${FONT_MONO}" font-size="9.5">${safeNum(trial.incrementalIndexMs).toFixed(0)}</text>`,
      `  <text x="${fmtCoord(cx)}" y="${plotBottom + 20}" text-anchor="middle" fill="${PALETTE.text}" font-family="${FONT_SANS}" font-size="11.5" font-weight="700">${escapeXml(trial.label)}</text>`,
      `  <text x="${fmtCoord(cx)}" y="${plotBottom + 36}" text-anchor="middle" fill="${trial.graphParityOk ? PALETTE.emerald : PALETTE.rose}" font-family="${FONT_MONO}" font-size="10">${trial.graphParityOk ? 'Parity OK' : 'Parity Mismatch'} · -${safeNum(trial.parseReductionPct).toFixed(0)}% parse</text>`,
    );

    const sy = plotBottom - (safeNum(trial.speedup) / maxSpeedup) * plotH;
    speedupPoints.push({ x: cx, y: sy, label: `${safeNum(trial.speedup).toFixed(2)}x` });
  }

  if (speedupPoints.length >= 2) {
    const poly = speedupPoints.map((pt) => `${fmtCoord(pt.x)},${fmtCoord(pt.y)}`).join(' ');
    parts.push(
      `  <polyline points="${poly}" fill="none" stroke="${PALETTE.amber}" stroke-width="2.25"/>`,
    );
  }
  for (const pt of speedupPoints) {
    parts.push(
      `  <circle cx="${fmtCoord(pt.x)}" cy="${fmtCoord(pt.y)}" r="4.5" fill="${PALETTE.amber}" stroke="${PALETTE.bg}" stroke-width="1.5"/>`,
      `  <text x="${fmtCoord(pt.x)}" y="${fmtCoord(Math.max(plotTop + 14, pt.y - 9))}" text-anchor="middle" fill="${PALETTE.amber}" font-family="${FONT_MONO}" font-size="10.5" font-weight="700">${escapeXml(pt.label)}</text>`,
    );
  }

  return wrapSvgCard(width, height, chartTitle, chartTitle, subtitle, parts.join('\n'));
}

function renderLatencyFallbackPanel(
  perf: PerformanceBenchmarkSection,
  left: number,
  top: number,
  w: number,
  h: number,
): string {
  const bottom = top + h;
  const latencies = MODE_ORDER.map((m) => perf.queryLatencyByMode[m]);
  const maxMs = Math.max(0.5, ...latencies.map((l) => safeNum(l.p95Ms))) * 1.2;
  const parts: string[] = [
    `  <rect x="${left}" y="${top}" width="${w}" height="${h}" rx="6" fill="${PALETTE.panel}" stroke="${PALETTE.border}"/>`,
    `  <text x="${left + 12}" y="${top + 20}" fill="${PALETTE.text}" font-family="${FONT_SANS}" font-size="12" font-weight="700">Query Latency Percentiles (p50 vs p95 ms)</text>`,
  ];
  const innerTop = top + 34;
  const innerH = h - 68;
  const innerBottom = innerTop + innerH;
  const groupW = (w - 80) / MODE_ORDER.length;
  const baseLeft = left + 56;

  for (let i = 0; i <= 4; i += 1) {
    const r = i / 4;
    const gy = innerBottom - r * innerH;
    parts.push(
      `  <line x1="${baseLeft}" y1="${fmtCoord(gy)}" x2="${left + w - 16}" y2="${fmtCoord(gy)}" stroke="${PALETTE.grid}"/>`,
      `  <text x="${baseLeft - 6}" y="${fmtCoord(gy + 3.5)}" text-anchor="end" fill="${PALETTE.muted}" font-family="${FONT_MONO}" font-size="9.5">${(maxMs * r).toFixed(2)}</text>`,
    );
  }

  for (let idx = 0; idx < MODE_ORDER.length; idx += 1) {
    const mode = MODE_ORDER[idx]!;
    const lat = perf.queryLatencyByMode[mode];
    const cx = baseLeft + idx * groupW + groupW / 2;
    const p50H = (safeNum(lat.p50Ms) / maxMs) * innerH;
    const p95H = (safeNum(lat.p95Ms) / maxMs) * innerH;
    parts.push(
      `  <rect x="${fmtCoord(cx - 22)}" y="${fmtCoord(innerBottom - p50H)}" width="18" height="${fmtCoord(Math.max(1, p50H))}" rx="2" fill="${PALETTE.cyan}"/>`,
      `  <rect x="${fmtCoord(cx + 4)}" y="${fmtCoord(innerBottom - p95H)}" width="18" height="${fmtCoord(Math.max(1, p95H))}" rx="2" fill="${PALETTE.amber}"/>`,
      `  <text x="${fmtCoord(cx)}" y="${bottom - 14}" text-anchor="middle" fill="${PALETTE.text}" font-family="${FONT_SANS}" font-size="10.5">${escapeXml(MODE_META[mode].label)}</text>`,
    );
  }
  return parts.join('\n');
}

/**
 * Vẽ đường cong mở rộng hiệu năng & trừu tượng hóa kiến trúc theo quy mô tệp:
 * - Khi có `abstraction.scaleTiers`: vẽ đường thời gian `buildMs` (Directory) vs `louvainMs` (Community) và Modularity Q.
 * - Khi có `performance.scalabilityTiers`: vẽ đường `fullIndexMs` vs `incremental1FileMs`.
 * - Nếu chưa bật scale tiers (`quick` performance): fallback vẽ biểu đồ độ trễ `p50/p95` rõ ràng, không bao giờ trống.
 */
export function renderScalingCurveSvg(
  performance?: PerformanceBenchmarkSection,
  abstraction?: AbstractionBenchmarkSection,
  title?: string,
): string {
  const width = 880;
  const height = 460;
  const chartTitle = title ?? 'Scalability Curves & Architectural Modularity Across Tiers';

  const absTiers = abstraction?.scaleTiers ?? [];
  const perfTiers = performance?.scalabilityTiers ?? [];

  const subtitle = [
    performance ? `${performance.totalFiles} files @ ${safeNum(performance.filesPerSecond).toFixed(1)} files/s` : null,
    abstraction ? `Community Q = ${safeNum(abstraction.communitySummary.modularityQ).toFixed(3)}` : null,
    absTiers.length > 0 ? `${absTiers.length} abstraction tiers` : null,
    perfTiers.length > 0 ? `${perfTiers.length} indexing tiers` : null,
  ]
    .filter(Boolean)
    .join(' | ') || 'Benchmark scalability telemetry';

  const plotLeft = 72;
  const plotTop = 84;
  const plotW = 736;
  const plotH = 300;
  const plotBottom = plotTop + plotH;
  const plotRight = plotLeft + plotW;

  if (absTiers.length === 0 && perfTiers.length === 0) {
    if (performance) {
      return wrapSvgCard(
        width,
        height,
        chartTitle,
        chartTitle,
        subtitle,
        renderLatencyFallbackPanel(performance, plotLeft, plotTop, plotW, plotH),
      );
    }
    return wrapSvgCard(
      width,
      height,
      chartTitle,
      chartTitle,
      subtitle,
      renderEmptyPanel(plotLeft, plotTop, plotW, plotH, 'No scalability tier measurements available'),
    );
  }

  const parts: string[] = [];
  if (absTiers.length > 0) {
    const maxMs = Math.max(
      1,
      ...absTiers.flatMap((t) => [safeNum(t.buildMs), safeNum(t.louvainMs)]),
    ) * 1.15;

    parts.push(
      `  <rect x="${plotLeft}" y="${plotTop}" width="${plotW}" height="${plotH}" rx="6" fill="${PALETTE.panel}" stroke="${PALETTE.border}"/>`,
      `  <circle cx="${plotLeft + 8}" cy="66" r="4.5" fill="${PALETTE.cyan}"/>`,
      `  <text x="${plotLeft + 18}" y="70" fill="${PALETTE.text}" font-family="${FONT_SANS}" font-size="11.5" font-weight="600">Directory Build (ms)</text>`,
      `  <circle cx="${plotLeft + 180}" cy="66" r="4.5" fill="${PALETTE.amber}"/>`,
      `  <text x="${plotLeft + 190}" y="70" fill="${PALETTE.text}" font-family="${FONT_SANS}" font-size="11.5" font-weight="600">Louvain Community (ms)</text>`,
      `  <circle cx="${plotLeft + 380}" cy="66" r="4.5" fill="${PALETTE.emerald}"/>`,
      `  <text x="${plotLeft + 390}" y="70" fill="${PALETTE.text}" font-family="${FONT_SANS}" font-size="11.5" font-weight="600">Community Modularity Q (right)</text>`,
    );

    for (let i = 0; i <= 4; i += 1) {
      const r = i / 4;
      const gy = plotBottom - r * plotH;
      parts.push(
        `  <line x1="${plotLeft}" y1="${fmtCoord(gy)}" x2="${plotRight}" y2="${fmtCoord(gy)}" stroke="${PALETTE.grid}"/>`,
        `  <text x="${plotLeft - 8}" y="${fmtCoord(gy + 4)}" text-anchor="end" fill="${PALETTE.muted}" font-family="${FONT_MONO}" font-size="10">${(maxMs * r).toFixed(1)}</text>`,
        `  <text x="${plotRight + 8}" y="${fmtCoord(gy + 4)}" text-anchor="start" fill="${PALETTE.emerald}" font-family="${FONT_MONO}" font-size="10">${r.toFixed(2)}</text>`,
      );
    }

    const dirPts: string[] = [];
    const louvPts: string[] = [];
    const qPts: string[] = [];
    const stepW = absTiers.length > 1 ? (plotW - 120) / (absTiers.length - 1) : 0;

    for (let i = 0; i < absTiers.length; i += 1) {
      const tier = absTiers[i]!;
      const x = absTiers.length === 1 ? plotLeft + plotW / 2 : plotLeft + 60 + i * stepW;
      const yDir = plotBottom - (safeNum(tier.buildMs) / maxMs) * plotH;
      const yLouv = plotBottom - (safeNum(tier.louvainMs) / maxMs) * plotH;
      const yQ = plotBottom - Math.min(1, Math.max(0, safeNum(tier.communityModularityQ))) * plotH;

      dirPts.push(`${fmtCoord(x)},${fmtCoord(yDir)}`);
      louvPts.push(`${fmtCoord(x)},${fmtCoord(yLouv)}`);
      qPts.push(`${fmtCoord(x)},${fmtCoord(yQ)}`);

      parts.push(
        `  <text x="${fmtCoord(x)}" y="${plotBottom + 20}" text-anchor="middle" fill="${PALETTE.text}" font-family="${FONT_SANS}" font-size="11.5" font-weight="700">${escapeXml(tier.tier)} (${tier.symbols} sym)</text>`,
        `  <text x="${fmtCoord(x)}" y="${plotBottom + 36}" text-anchor="middle" fill="${PALETTE.muted}" font-family="${FONT_MONO}" font-size="10">C=${tier.communityCount} · comp=${(safeNum(tier.compressionRatio) * 100).toFixed(0)}%</text>`,
      );
    }

    if (absTiers.length >= 2) {
      parts.push(
        `  <polyline points="${dirPts.join(' ')}" fill="none" stroke="${PALETTE.cyan}" stroke-width="2.2"/>`,
        `  <polyline points="${louvPts.join(' ')}" fill="none" stroke="${PALETTE.amber}" stroke-width="2.2"/>`,
        `  <polyline points="${qPts.join(' ')}" fill="none" stroke="${PALETTE.emerald}" stroke-width="2.2" stroke-dasharray="5 3"/>`,
      );
    }

    for (let i = 0; i < absTiers.length; i += 1) {
      const tier = absTiers[i]!;
      const x = absTiers.length === 1 ? plotLeft + plotW / 2 : plotLeft + 60 + i * stepW;
      const yDir = plotBottom - (safeNum(tier.buildMs) / maxMs) * plotH;
      const yLouv = plotBottom - (safeNum(tier.louvainMs) / maxMs) * plotH;
      const yQ = plotBottom - Math.min(1, Math.max(0, safeNum(tier.communityModularityQ))) * plotH;
      parts.push(
        `  <circle cx="${fmtCoord(x)}" cy="${fmtCoord(yDir)}" r="4.5" fill="${PALETTE.cyan}"/>`,
        `  <circle cx="${fmtCoord(x)}" cy="${fmtCoord(yLouv)}" r="4.5" fill="${PALETTE.amber}"/>`,
        `  <circle cx="${fmtCoord(x)}" cy="${fmtCoord(yQ)}" r="4.5" fill="${PALETTE.emerald}"/>`,
        `  <text x="${fmtCoord(x)}" y="${fmtCoord(Math.max(plotTop + 12, yLouv - 8))}" text-anchor="middle" fill="${PALETTE.amber}" font-family="${FONT_MONO}" font-size="10">${safeNum(tier.louvainMs).toFixed(1)}ms</text>`,
        `  <text x="${fmtCoord(x)}" y="${fmtCoord(Math.max(plotTop + 12, yQ - 8))}" text-anchor="middle" fill="${PALETTE.emerald}" font-family="${FONT_MONO}" font-size="10">Q=${safeNum(tier.communityModularityQ).toFixed(2)}</text>`,
      );
    }
  } else {
    const maxMs = Math.max(
      1,
      ...perfTiers.flatMap((t) => [safeNum(t.fullIndexMs), safeNum(t.incremental1FileMs)]),
    ) * 1.15;

    parts.push(
      `  <rect x="${plotLeft}" y="${plotTop}" width="${plotW}" height="${plotH}" rx="6" fill="${PALETTE.panel}" stroke="${PALETTE.border}"/>`,
      `  <circle cx="${plotLeft + 8}" cy="66" r="4.5" fill="${PALETTE.sky}"/>`,
      `  <text x="${plotLeft + 18}" y="70" fill="${PALETTE.text}" font-family="${FONT_SANS}" font-size="11.5" font-weight="600">Full Index (ms)</text>`,
      `  <circle cx="${plotLeft + 150}" cy="66" r="4.5" fill="${PALETTE.emerald}"/>`,
      `  <text x="${plotLeft + 160}" y="70" fill="${PALETTE.text}" font-family="${FONT_SANS}" font-size="11.5" font-weight="600">1-File Incremental (ms)</text>`,
    );

    for (let i = 0; i <= 4; i += 1) {
      const r = i / 4;
      const gy = plotBottom - r * plotH;
      parts.push(
        `  <line x1="${plotLeft}" y1="${fmtCoord(gy)}" x2="${plotRight}" y2="${fmtCoord(gy)}" stroke="${PALETTE.grid}"/>`,
        `  <text x="${plotLeft - 8}" y="${fmtCoord(gy + 4)}" text-anchor="end" fill="${PALETTE.muted}" font-family="${FONT_MONO}" font-size="10">${(maxMs * r).toFixed(0)}</text>`,
      );
    }

    const fullPts: string[] = [];
    const incPts: string[] = [];
    const stepW = perfTiers.length > 1 ? (plotW - 120) / (perfTiers.length - 1) : 0;

    for (let i = 0; i < perfTiers.length; i += 1) {
      const tier = perfTiers[i]!;
      const x = perfTiers.length === 1 ? plotLeft + plotW / 2 : plotLeft + 60 + i * stepW;
      const yFull = plotBottom - (safeNum(tier.fullIndexMs) / maxMs) * plotH;
      const yInc = plotBottom - (safeNum(tier.incremental1FileMs) / maxMs) * plotH;
      fullPts.push(`${fmtCoord(x)},${fmtCoord(yFull)}`);
      incPts.push(`${fmtCoord(x)},${fmtCoord(yInc)}`);
      parts.push(
        `  <text x="${fmtCoord(x)}" y="${plotBottom + 20}" text-anchor="middle" fill="${PALETTE.text}" font-family="${FONT_SANS}" font-size="11.5" font-weight="700">${escapeXml(tier.tier)}</text>`,
        `  <text x="${fmtCoord(x)}" y="${plotBottom + 36}" text-anchor="middle" fill="${PALETTE.amber}" font-family="${FONT_MONO}" font-size="10">${safeNum(tier.speedup).toFixed(2)}x speedup</text>`,
      );
    }

    if (perfTiers.length >= 2) {
      parts.push(
        `  <polyline points="${fullPts.join(' ')}" fill="none" stroke="${PALETTE.sky}" stroke-width="2.2"/>`,
        `  <polyline points="${incPts.join(' ')}" fill="none" stroke="${PALETTE.emerald}" stroke-width="2.2"/>`,
      );
    }
    for (let i = 0; i < perfTiers.length; i += 1) {
      const tier = perfTiers[i]!;
      const x = perfTiers.length === 1 ? plotLeft + plotW / 2 : plotLeft + 60 + i * stepW;
      const yFull = plotBottom - (safeNum(tier.fullIndexMs) / maxMs) * plotH;
      const yInc = plotBottom - (safeNum(tier.incremental1FileMs) / maxMs) * plotH;
      parts.push(
        `  <circle cx="${fmtCoord(x)}" cy="${fmtCoord(yFull)}" r="4.5" fill="${PALETTE.sky}"/>`,
        `  <circle cx="${fmtCoord(x)}" cy="${fmtCoord(yInc)}" r="4.5" fill="${PALETTE.emerald}"/>`,
      );
    }
  }

  return wrapSvgCard(width, height, chartTitle, chartTitle, subtitle, parts.join('\n'));
}

/**
 * Sinh toàn bộ tập artifact SVG chuẩn hóa từ kết quả `BenchmarkSuiteResult` và đồ thị trừu tượng hóa.
 * Tên tệp cố định giúp CLI `--charts-dir` và báo cáo Markdown liên kết tất định.
 */
export function generateBenchmarkCharts(
  result: BenchmarkSuiteResult,
  abstraction?: AbstractionGraphResult,
  communityAbstraction?: AbstractionGraphResult,
): GeneratedChartArtifact[] {
  const artifacts: GeneratedChartArtifact[] = [];

  if (abstraction) {
    if (abstraction.mode === 'community') {
      artifacts.push({
        id: 'main-sequence-community',
        filename: 'main-sequence-community.svg',
        title: 'Main Sequence Scatter Plot (Community)',
        svg: renderMainSequenceSvg(abstraction),
      });
    } else {
      artifacts.push({
        id: 'main-sequence-directory',
        filename: 'main-sequence-directory.svg',
        title: 'Main Sequence Scatter Plot (Directory)',
        svg: renderMainSequenceSvg(abstraction),
      });
    }

    artifacts.push({
      id: 'dsm-matrix',
      filename: 'dsm-matrix.svg',
      title: 'Layer-Sorted Dependency Structure Matrix',
      svg: renderDsmMatrixSvg(abstraction),
    });
  }

  if (communityAbstraction && communityAbstraction.mode === 'community') {
    if (!artifacts.some((a) => a.filename === 'main-sequence-community.svg')) {
      artifacts.push({
        id: 'main-sequence-community',
        filename: 'main-sequence-community.svg',
        title: 'Main Sequence Scatter Plot (Community)',
        svg: renderMainSequenceSvg(communityAbstraction),
      });
    }
  }

  if (result.sweBench) {
    artifacts.push({
      id: 'ablation-comparison',
      filename: 'ablation-comparison.svg',
      title: '4-Mode Retrieval Ablation Comparison',
      svg: renderAblationComparisonSvg(result.sweBench),
    });
  }

  if (result.incremental) {
    artifacts.push({
      id: 'incremental-speedup',
      filename: 'incremental-speedup.svg',
      title: 'Full Re-index vs Incremental Speedup',
      svg: renderIncrementalSpeedupSvg(result.incremental),
    });
  }

  if (result.performance || result.abstraction) {
    artifacts.push({
      id: 'scaling-throughput',
      filename: 'scaling-throughput.svg',
      title: 'Scalability & Modularity Curves',
      svg: renderScalingCurveSvg(result.performance, result.abstraction),
    });
  }

  return artifacts;
}

/**
 * Sinh sơ đồ Mermaid `flowchart TB` nhóm theo tầng tô-pô (`Layer 0..k`),
 * hiển thị độ đo I, A, D trên từng mô-đun và tô nổi các mô-đun nằm trong chu trình SCC hoặc vi phạm phân tầng.
 */
export function formatMermaidAbstractionDiagram(
  abstraction: AbstractionGraphResult,
): string {
  const lines: string[] = [
    'flowchart TB',
    '  classDef mainSeq fill:#0c2b22,stroke:#10b981,color:#e6edf3;',
    '  classDef pain fill:#3b1219,stroke:#f43f5e,color:#fda4af;',
    '  classDef useless fill:#33240a,stroke:#f59e0b,color:#fde68a;',
    '  classDef cyclic stroke-width:2.5px,stroke-dasharray: 5 3;',
  ];

  if (abstraction.modules.length === 0) {
    lines.push('  empty["No architectural modules"]');
    return lines.join('\n');
  }

  const nodeIdByModId = new Map<string, string>();
  const byLayer = new Map<number, AbstractionModuleNode[]>();

  for (let i = 0; i < abstraction.modules.length; i += 1) {
    const mod = abstraction.modules[i]!;
    nodeIdByModId.set(mod.id, `M${i}`);
    const group = byLayer.get(mod.layer) ?? [];
    group.push(mod);
    byLayer.set(mod.layer, group);
  }

  const layers = Array.from(byLayer.keys()).sort((a, b) => a - b);
  for (const layer of layers) {
    const mods = byLayer.get(layer)!;
    const suffix = layer === 0 ? ' (Foundation)' : '';
    lines.push(`  subgraph L${layer}["Layer ${layer}${suffix}"]`);
    for (const mod of mods) {
      const mId = nodeIdByModId.get(mod.id)!;
      const safeLabel = mod.label.replace(/"/g, "'");
      lines.push(
        `    ${mId}["${safeLabel}<br/>${mod.fileCount} files | I=${mod.instability.toFixed(2)} A=${mod.abstractness.toFixed(2)} D=${mod.distanceFromMainSequence.toFixed(2)}"]`,
      );
      const zoneClass =
        mod.zone === 'main-sequence'
          ? 'mainSeq'
          : mod.zone === 'zone-of-pain'
            ? 'pain'
            : 'useless';
      lines.push(`    class ${mId} ${zoneClass}${mod.inCycle ? ',cyclic' : ''};`);
    }
    lines.push('  end');
  }

  for (const edge of abstraction.edges) {
    const src = nodeIdByModId.get(edge.source);
    const tgt = nodeIdByModId.get(edge.target);
    if (!src || !tgt) continue;
    const tag = edge.isCyclic
      ? ' [CYCLE]'
      : edge.isLayerViolation
        ? ' [VIOLATION]'
        : '';
    const arrow = edge.isCyclic || edge.isLayerViolation ? '-.->' : '-->';
    lines.push(
      `  ${src} ${arrow}|"${edge.edgeCount} ${edge.dominantKind}${tag}"| ${tgt}`,
    );
  }

  return lines.join('\n');
}

/** Tham số dựng báo cáo thực nghiệm tổng hợp Markdown phục vụ luận văn / kiểm thử. */
export interface EmpiricalMarkdownReportParams {
  result: BenchmarkSuiteResult;
  onnxSweBench?: SweBenchBenchmarkSection;
  abstractionDirectory: AbstractionGraphResult;
  abstractionCommunity: AbstractionGraphResult;
  chartsRelDir?: string;
  generatedChartFilenames?: string[];
}

/**
 * Tạo báo cáo thực nghiệm Markdown đầy đủ cho CodeAtlas v0.4.0 gồm:
 * bảng đối chiếu Directory vs Louvain Community, sơ đồ kiến trúc Mermaid, kết quả SWE-bench
 * (`hashed-ngram` + tùy chọn `local-onnx`), tăng tốc cập nhật gia tăng, Git co-change,
 * hiệu năng & đường dẫn ảnh SVG tương đối.
 */
export function buildEmpiricalMarkdownReport(
  params: EmpiricalMarkdownReportParams,
): string {
  const { result, abstractionDirectory, abstractionCommunity } = params;
  const chartsRelDir = (params.chartsRelDir ?? './charts').replace(/\/+$/, '');
  const dirSum = abstractionDirectory.summary;
  const commSum = abstractionCommunity.summary;

  const lines: string[] = [
    `# Báo cáo Đánh giá Thực nghiệm CodeAtlas — ${result.repoName}`,
    ``,
    `- **Run ID**: \`${result.runId}\``,
    `- **Suites**: ${result.suites.join(', ')}`,
    `- **Provider mặc định**: \`${result.providerId}\` (Scale preset: \`${result.scalePreset}\`)`,
    `- **Tổng thời gian chạy**: ${safeNum(result.totalDurationMs).toFixed(2)} ms`,
    `- **Thời điểm tạo**: ${result.createdAt}`,
    ``,
    `## 1. Trừu tượng hóa Kiến trúc: Directory vs Louvain Community`,
    ``,
    `| Chỉ số kiến trúc | Directory (\`depth=${dirSum.depth}\`) | Community (Louvain \`γ=${commSum.resolution.toFixed(1)}\`) |`,
    `| :--- | :---: | :---: |`,
    `| Số mô-đun ($|V_{\\text{mod}}|$) | ${dirSum.moduleCount} | ${commSum.moduleCount} |`,
    `| Số siêu cạnh ($|E_{\\text{mod}}|$) | ${dirSum.superEdgeCount} | ${commSum.superEdgeCount} |`,
    `| Tỷ lệ nén đồ thị | ${(safeNum(dirSum.compressionRatio) * 100).toFixed(2)}% | ${(safeNum(commSum.compressionRatio) * 100).toFixed(2)}% |`,
    `| Modularity $Q$ | ${safeNum(dirSum.modularityQ).toFixed(4)} | ${safeNum(commSum.modularityQ).toFixed(4)} |`,
    `| Số tầng tô-pô | ${dirSum.layerCount} | ${commSum.layerCount} |`,
    `| Chu trình mô-đun (SCC) | ${dirSum.moduleCycleCount} | ${commSum.moduleCycleCount} |`,
    `| Vi phạm phân tầng | ${dirSum.layerViolationCount} | ${commSum.layerViolationCount} |`,
    `| Trung bình $I$ / $A$ / $D$ | ${safeNum(dirSum.meanInstability).toFixed(3)} / ${safeNum(dirSum.meanAbstractness).toFixed(3)} / ${safeNum(dirSum.meanMainSequenceDistance).toFixed(3)} | ${safeNum(commSum.meanInstability).toFixed(3)} / ${safeNum(commSum.meanAbstractness).toFixed(3)} / ${safeNum(commSum.meanMainSequenceDistance).toFixed(3)} |`,
    `| PageRank Gini | ${safeNum(dirSum.pageRankGini).toFixed(4)} | ${safeNum(commSum.pageRankGini).toFixed(4)} |`,
    ``,
    `### Sơ đồ Kiến trúc Mô-đun (Louvain Community Layers)`,
    ``,
    '```mermaid',
    formatMermaidAbstractionDiagram(abstractionCommunity),
    '```',
    ``,
  ];

  if (result.abstraction?.scaleTiers && result.abstraction.scaleTiers.length > 0) {
    lines.push(
      `### Mở rộng Trừu tượng hóa theo Quy mô Tệp`,
      ``,
      `| Mốc quy mô | Files | Symbols | Dir Modules | Louvain Comm. | Dir $Q$ | Comm. $Q$ | Comp. Ratio | Mean $D$ | Layers | Violations | Build (ms) | Louvain (ms) |`,
      `| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |`,
    );
    for (const tier of result.abstraction.scaleTiers) {
      lines.push(
        `| ${tier.tier} | ${tier.files} | ${tier.symbols} | ${tier.directoryModuleCount} | ${tier.communityCount} | ${safeNum(tier.directoryModularityQ).toFixed(4)} | ${safeNum(tier.communityModularityQ).toFixed(4)} | ${(safeNum(tier.compressionRatio) * 100).toFixed(1)}% | ${safeNum(tier.meanMainSequenceDistance).toFixed(4)} | ${tier.layerCount} | ${tier.layerViolationCount} | ${safeNum(tier.buildMs).toFixed(2)} | ${safeNum(tier.louvainMs).toFixed(2)} |`,
      );
    }
    lines.push(``);
  }

  const pushSweBenchTable = (heading: string, sb: SweBenchBenchmarkSection): void => {
    lines.push(
      `### ${heading} (${sb.datasetName}, n=${sb.casesEvaluated}, provider=\`${sb.providerId}\`)`,
      ``,
      `| Chế độ | Recall@5 | Recall@10 | Precision@5 | MRR | NDCG@10 | p50 (ms) | p95 (ms) |`,
      `| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |`,
    );
    for (const mode of MODE_ORDER) {
      const m = sb.ablationByMode[mode];
      lines.push(
        `| ${MODE_META[mode].label} | ${(safeNum(m.recallAt5) * 100).toFixed(2)}% | ${(safeNum(m.recallAt10) * 100).toFixed(2)}% | ${(safeNum(m.precisionAt5) * 100).toFixed(2)}% | ${safeNum(m.mrr).toFixed(4)} | ${safeNum(m.ndcgAt10).toFixed(4)} | ${safeNum(m.latency.p50Ms).toFixed(2)} | ${safeNum(m.latency.p95Ms).toFixed(2)} |`,
      );
    }
    lines.push(
      ``,
      `- **So với BM25 (Graph-Augmented)**: Recall@5 ${sb.deltaVsBm25.recallAt5Pct >= 0 ? '+' : ''}${safeNum(sb.deltaVsBm25.recallAt5Pct).toFixed(2)}% | Recall@10 ${sb.deltaVsBm25.recallAt10Pct >= 0 ? '+' : ''}${safeNum(sb.deltaVsBm25.recallAt10Pct).toFixed(2)}% | MRR ${sb.deltaVsBm25.mrrPct >= 0 ? '+' : ''}${safeNum(sb.deltaVsBm25.mrrPct).toFixed(2)}% | NDCG@10 ${sb.deltaVsBm25.ndcgAt10Pct >= 0 ? '+' : ''}${safeNum(sb.deltaVsBm25.ndcgAt10Pct).toFixed(2)}%`,
      ``,
    );
  };

  if (result.sweBench || params.onnxSweBench) {
    lines.push(`## 2. Đánh giá Truy hồi Mã nguồn trên SWE-bench Lite Sample`, ``);
    if (result.sweBench) {
      pushSweBenchTable('Baseline Offline Provider', result.sweBench);
    }
    if (params.onnxSweBench) {
      pushSweBenchTable('Semantic ONNX Embedding Provider', params.onnxSweBench);
    }
  }

  if (result.incremental) {
    const inc = result.incremental;
    lines.push(
      `## 3. Hiệu năng Cập nhật Gia tăng (Incremental Indexing)`,
      ``,
      `- **Tăng tốc trung bình**: ${safeNum(inc.avgSpeedup).toFixed(2)}x | **Tối đa**: ${safeNum(inc.maxSpeedup).toFixed(2)}x`,
      ``,
      `| Phép thử | Tệp đổi | Full (ms) | Incremental (ms) | Speedup | Giảm Parse | Cache Hit | Graph Parity |`,
      `| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |`,
    );
    for (const t of inc.trials) {
      lines.push(
        `| ${t.label} | ${t.changedFileCount} | ${safeNum(t.fullIndexMs).toFixed(2)} | ${safeNum(t.incrementalIndexMs).toFixed(2)} | ${safeNum(t.speedup).toFixed(2)}x | ${safeNum(t.parseReductionPct).toFixed(1)}% | ${(safeNum(t.cacheHitRate) * 100).toFixed(1)}% | ${t.graphParityOk ? 'OK' : 'MISMATCH'} |`,
      );
    }
    lines.push(``);
  }

  if (result.gitCochange) {
    const gc = result.gitCochange;
    lines.push(
      `## 4. Kiểm chứng Lịch sử Git Co-change (${gc.source}, n=${gc.commitsEvaluated})`,
      ``,
      `- **Impact Analysis**: Recall@5 = ${(safeNum(gc.impactAccuracy.recallAt5) * 100).toFixed(2)}% | Recall@10 = ${(safeNum(gc.impactAccuracy.recallAt10) * 100).toFixed(2)}% | Precision@5 = ${(safeNum(gc.impactAccuracy.precisionAt5) * 100).toFixed(2)}% | MRR = ${safeNum(gc.impactAccuracy.mrr).toFixed(4)} | HitRate = ${(safeNum(gc.impactAccuracy.hitRate) * 100).toFixed(2)}%`,
      ``,
    );
  }

  if (result.performance) {
    const p = result.performance;
    lines.push(
      `## 5. Tài nguyên & Thông lượng Hệ thống`,
      ``,
      `- **Quy mô**: ${p.totalFiles} files | ${p.totalSymbols} symbols | ${p.totalNodes} nodes | ${p.totalEdges} edges`,
      `- **Thông lượng**: ${safeNum(p.filesPerSecond).toFixed(2)} files/s | **Heap**: ${safeNum(p.heapUsedMb).toFixed(2)} MB | **SQLite**: ${safeNum(p.dbSizeKb).toFixed(2)} KB`,
      ``,
    );
  }

  const chartFiles =
    params.generatedChartFilenames ??
    generateBenchmarkCharts(result, abstractionDirectory, abstractionCommunity).map(
      (c) => c.filename,
    );

  if (chartFiles.length > 0) {
    lines.push(`## 6. Biểu đồ Phân tích SVG`, ``);
    for (const filename of chartFiles) {
      lines.push(`- ![${filename}](${chartsRelDir}/${filename})`);
    }
    lines.push(``);
  }

  return lines.join('\n');
}
