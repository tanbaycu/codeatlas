import { useState } from 'react';
import {
  clampTooltipPosition,
  computeNiceTicks,
  formatCompactNumber,
  linearScale,
  truncateSvgLabel,
} from './chartMath.js';

export interface GroupedBarSeries {
  key: string;
  label: string;
  color: string;
  values: number[];
  formatter?: (value: number) => string;
}

interface GroupedMetricsBarChartProps {
  title?: string;
  categories: string[];
  series: GroupedBarSeries[];
  yMax?: number;
  yLabel?: string;
  unit?: string;
  height?: number;
}

const VIEW_WIDTH = 680;
const VIEW_HEIGHT = 280;
const MARGIN = { top: 20, right: 20, bottom: 44, left: 54 };
const PLOT_WIDTH = VIEW_WIDTH - MARGIN.left - MARGIN.right;
const PLOT_HEIGHT = VIEW_HEIGHT - MARGIN.top - MARGIN.bottom;

/**
 * Biểu đồ cột nhóm SVG tương tác dùng chung cho Ablation 4 chế độ và Benchmark đối chiếu.
 */
export function GroupedMetricsBarChart({
  title,
  categories,
  series,
  yMax,
  yLabel,
  unit = '',
  height = 280,
}: GroupedMetricsBarChartProps) {
  const [hoveredCatIndex, setHoveredCatIndex] = useState<number | null>(null);

  if (categories.length === 0 || series.length === 0) {
    return (
      <div className="flex h-52 items-center justify-center rounded-lg border border-dashed border-[#1F2937] bg-[#0B0F14] px-4 text-xs text-[#8B949E]">
        Chưa có dữ liệu cột để hiển thị.
      </div>
    );
  }

  const allValues = series.flatMap((s) =>
    categories.map((_, idx) => {
      const val = s.values[idx] ?? 0;
      return Number.isFinite(val) ? Math.max(0, val) : 0;
    }),
  );
  const rawMax = Math.max(yMax ?? 0, ...allValues, 0.01);
  const ticks = computeNiceTicks(0, yMax ?? rawMax, 5);
  const domainMax = yMax ?? ticks[ticks.length - 1] ?? rawMax;

  const groupWidth = PLOT_WIDTH / categories.length;
  const innerGroupWidth = Math.max(18, groupWidth * 0.72);
  const barGap = series.length > 1 ? 3 : 0;
  const barWidth = Math.max(
    5,
    (innerGroupWidth - barGap * Math.max(0, series.length - 1)) / series.length,
  );

  const yPos = (val: number) =>
    linearScale(val, 0, domainMax, MARGIN.top + PLOT_HEIGHT, MARGIN.top);

  return (
    <div className="space-y-2.5">
      {(title || series.length > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {title ? <h4 className="text-xs font-semibold text-[#E6EDF3]">{title}</h4> : <span />}
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#8B949E]">
            {series.map((s) => (
              <span key={s.key} className="inline-flex items-center gap-1.5">
                <span
                  className="h-2.5 w-2.5 rounded-sm"
                  style={{ backgroundColor: s.color }}
                />
                {s.label}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="overflow-hidden rounded-lg border border-[#1F2937] bg-[#0B0F14] p-2">
        <svg
          viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
          style={{ maxHeight: `${height}px` }}
          className="h-auto w-full select-none"
          role="img"
          aria-label={title ?? 'Biểu đồ cột so sánh chỉ số'}
        >
          {/* Lưới ngang & nhãn trục Y */}
          {ticks.map((tick) => {
            const ty = yPos(tick);
            return (
              <g key={tick}>
                <line
                  x1={MARGIN.left}
                  y1={ty}
                  x2={MARGIN.left + PLOT_WIDTH}
                  y2={ty}
                  stroke="#1F2937"
                  strokeDasharray="3 3"
                  strokeWidth="1"
                />
                <text
                  x={MARGIN.left - 8}
                  y={ty + 3.5}
                  textAnchor="end"
                  fill="#8B949E"
                  fontSize="10"
                  fontFamily="'JetBrains Mono', monospace"
                >
                  {formatCompactNumber(tick, domainMax <= 1.2 ? 2 : 1)}
                  {unit}
                </text>
              </g>
            );
          })}

          {yLabel && (
            <text
              x={14}
              y={MARGIN.top + PLOT_HEIGHT / 2}
              textAnchor="middle"
              fill="#8B949E"
              fontSize="10.5"
              transform={`rotate(-90 14 ${MARGIN.top + PLOT_HEIGHT / 2})`}
            >
              {yLabel}
            </text>
          )}

          {/* Nhóm cột theo danh mục */}
          {categories.map((cat, catIdx) => {
            const groupLeft = MARGIN.left + catIdx * groupWidth;
            const totalBarsWidth =
              series.length * barWidth + Math.max(0, series.length - 1) * barGap;
            const startX = groupLeft + (groupWidth - totalBarsWidth) / 2;
            const isHovered = hoveredCatIndex === catIdx;

            return (
              <g
                key={`${cat}-${catIdx}`}
                onMouseEnter={() => setHoveredCatIndex(catIdx)}
                onMouseLeave={() => setHoveredCatIndex((prev) => (prev === catIdx ? null : prev))}
              >
                <rect
                  x={groupLeft + 2}
                  y={MARGIN.top}
                  width={Math.max(4, groupWidth - 4)}
                  height={PLOT_HEIGHT}
                  rx="4"
                  fill={isHovered ? 'rgba(34, 211, 238, 0.06)' : 'transparent'}
                />

                {series.map((s, sIdx) => {
                  const raw = s.values[catIdx] ?? 0;
                  const safeVal = Number.isFinite(raw) ? Math.max(0, raw) : 0;
                  const barTop = yPos(Math.min(domainMax, safeVal));
                  const barHeight = Math.max(1.5, MARGIN.top + PLOT_HEIGHT - barTop);
                  const bx = startX + sIdx * (barWidth + barGap);

                  return (
                    <rect
                      key={`${s.key}-${catIdx}`}
                      x={bx}
                      y={barTop}
                      width={barWidth}
                      height={barHeight}
                      rx="2"
                      fill={s.color}
                      fillOpacity={isHovered ? 0.95 : 0.82}
                    />
                  );
                })}

                <text
                  x={groupLeft + groupWidth / 2}
                  y={MARGIN.top + PLOT_HEIGHT + 18}
                  textAnchor="middle"
                  fill={isHovered ? '#E6EDF3' : '#8B949E'}
                  fontSize="10.5"
                  fontFamily="'JetBrains Mono', monospace"
                >
                  {truncateSvgLabel(cat, 14)}
                </text>
              </g>
            );
          })}

          {/* Tooltip nhóm cột đang hover */}
          {hoveredCatIndex !== null && (() => {
            const groupCenterX = MARGIN.left + (hoveredCatIndex + 0.5) * groupWidth;
            const boxHeight = 28 + series.length * 17;
            const pos = clampTooltipPosition(
              groupCenterX,
              MARGIN.top + PLOT_HEIGHT * 0.4,
              VIEW_WIDTH,
              VIEW_HEIGHT,
              215,
              boxHeight,
            );
            return (
              <g transform={`translate(${pos.x}, ${pos.y})`} pointerEvents="none">
                <rect
                  width="215"
                  height={boxHeight}
                  rx="6"
                  fill="#161D27"
                  stroke="#22D3EE"
                  strokeOpacity="0.55"
                  strokeWidth="1"
                />
                <text x="10" y="18" fill="#E6EDF3" fontSize="11" fontWeight="600">
                  {truncateSvgLabel(categories[hoveredCatIndex] ?? '', 24)}
                </text>
                {series.map((s, idx) => {
                  const val = s.values[hoveredCatIndex] ?? 0;
                  const text = s.formatter
                    ? s.formatter(val)
                    : `${formatCompactNumber(val, domainMax <= 1.2 ? 3 : 2)}${unit}`;
                  return (
                    <g key={s.key} transform={`translate(10, ${35 + idx * 17})`}>
                      <circle cx="4" cy="-3.5" r="3.5" fill={s.color} />
                      <text x="12" y="0" fill="#8B949E" fontSize="10">
                        {truncateSvgLabel(s.label, 16)}:
                      </text>
                      <text
                        x="194"
                        y="0"
                        textAnchor="end"
                        fill="#E6EDF3"
                        fontSize="10"
                        fontFamily="'JetBrains Mono', monospace"
                      >
                        {text}
                      </text>
                    </g>
                  );
                })}
              </g>
            );
          })()}
        </svg>
      </div>
    </div>
  );
}
