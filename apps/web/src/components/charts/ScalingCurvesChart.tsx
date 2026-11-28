import { useId, useState } from 'react';
import {
  clampTooltipPosition,
  computeNiceTicks,
  formatCompactNumber,
  linearScale,
  truncateSvgLabel,
} from './chartMath.js';

export interface ScalingCurveSeries {
  key: string;
  label: string;
  color: string;
  values: number[];
  showArea?: boolean;
  formatter?: (value: number) => string;
}

interface ScalingCurvesChartProps {
  title?: string;
  xLabels: string[];
  series: ScalingCurveSeries[];
  yLabel?: string;
  unit?: string;
  height?: number;
}

const VIEW_WIDTH = 680;
const VIEW_HEIGHT = 270;
const MARGIN = { top: 20, right: 24, bottom: 42, left: 56 };
const PLOT_WIDTH = VIEW_WIDTH - MARGIN.left - MARGIN.right;
const PLOT_HEIGHT = VIEW_HEIGHT - MARGIN.top - MARGIN.bottom;

/**
 * Biểu đồ đường đa chuỗi theo bậc quy mô (Scale Tiers / Speedup Curves).
 */
export function ScalingCurvesChart({
  title,
  xLabels,
  series,
  yLabel,
  unit = '',
  height = 270,
}: ScalingCurvesChartProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const gradPrefix = useId();

  if (xLabels.length === 0 || series.length === 0) {
    return (
      <div className="flex h-52 items-center justify-center rounded-lg border border-dashed border-[#1F2937] bg-[#0B0F14] px-4 text-xs text-[#8B949E]">
        Chưa có chuỗi điểm để vẽ đồ thị tăng trưởng.
      </div>
    );
  }

  const allValues = series.flatMap((s) =>
    xLabels.map((_, idx) => {
      const val = s.values[idx] ?? 0;
      return Number.isFinite(val) ? Math.max(0, val) : 0;
    }),
  );
  const maxVal = Math.max(...allValues, 1);
  const ticks = computeNiceTicks(0, maxVal, 5);
  const domainMax = ticks[ticks.length - 1] ?? maxVal;

  const xPos = (idx: number) => {
    if (xLabels.length === 1) return MARGIN.left + PLOT_WIDTH / 2;
    return linearScale(idx, 0, xLabels.length - 1, MARGIN.left + 12, MARGIN.left + PLOT_WIDTH - 12);
  };
  const yPos = (val: number) =>
    linearScale(val, 0, domainMax, MARGIN.top + PLOT_HEIGHT, MARGIN.top);

  const baselineY = MARGIN.top + PLOT_HEIGHT;

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {title ? <h4 className="text-xs font-semibold text-[#E6EDF3]">{title}</h4> : <span />}
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#8B949E]">
          {series.map((s) => (
            <span key={s.key} className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-3 rounded-full" style={{ backgroundColor: s.color }} />
              {s.label}
            </span>
          ))}
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border border-[#1F2937] bg-[#0B0F14] p-2">
        <svg
          viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
          style={{ maxHeight: `${height}px` }}
          className="h-auto w-full select-none"
          role="img"
          aria-label={title ?? 'Đồ thị đường tăng trưởng theo quy mô'}
        >
          <defs>
            {series.map((s, idx) => (
              <linearGradient
                key={s.key}
                id={`${gradPrefix}-${idx}`}
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop offset="0%" stopColor={s.color} stopOpacity="0.28" />
                <stop offset="100%" stopColor={s.color} stopOpacity="0.02" />
              </linearGradient>
            ))}
          </defs>

          {/* Lưới trục Y */}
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
                  {formatCompactNumber(tick, domainMax <= 2 ? 2 : 1)}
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

          {/* Đường + vùng + nút điểm */}
          {series.map((s, sIdx) => {
            const pts = xLabels.map((_, idx) => {
              const raw = s.values[idx] ?? 0;
              const safeVal = Number.isFinite(raw) ? Math.max(0, raw) : 0;
              return { x: xPos(idx), y: yPos(safeVal) };
            });

            const polylinePoints = pts.map((p) => `${p.x},${p.y}`).join(' ');
            const firstPt = pts[0];
            const lastPt = pts[pts.length - 1];
            const areaPath =
              firstPt && lastPt && pts.length > 1
                ? `M ${firstPt.x} ${baselineY} ${pts.map((p) => `L ${p.x} ${p.y}`).join(' ')} L ${lastPt.x} ${baselineY} Z`
                : '';

            return (
              <g key={s.key}>
                {s.showArea !== false && areaPath && (
                  <path d={areaPath} fill={`url(#${gradPrefix}-${sIdx})`} />
                )}
                {pts.length > 1 && (
                  <polyline
                    points={polylinePoints}
                    fill="none"
                    stroke={s.color}
                    strokeWidth="2.2"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                )}
                {pts.map((p, idx) => (
                  <circle
                    key={`${s.key}-${idx}`}
                    cx={p.x}
                    cy={p.y}
                    r={hoveredIdx === idx ? 5 : 3.5}
                    fill={s.color}
                    stroke="#0B0F14"
                    strokeWidth="1.4"
                  />
                ))}
              </g>
            );
          })}

          {/* Vùng bắt chuột theo cột X + nhãn X */}
          {xLabels.map((label, idx) => {
            const cx = xPos(idx);
            const colWidth = PLOT_WIDTH / xLabels.length;
            return (
              <g
                key={`${label}-${idx}`}
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx((prev) => (prev === idx ? null : prev))}
              >
                {hoveredIdx === idx && (
                  <line
                    x1={cx}
                    y1={MARGIN.top}
                    x2={cx}
                    y2={baselineY}
                    stroke="#22D3EE"
                    strokeOpacity="0.45"
                    strokeDasharray="3 3"
                  />
                )}
                <rect
                  x={cx - colWidth / 2}
                  y={MARGIN.top}
                  width={Math.max(12, colWidth)}
                  height={PLOT_HEIGHT}
                  fill="transparent"
                />
                <text
                  x={cx}
                  y={baselineY + 18}
                  textAnchor="middle"
                  fill={hoveredIdx === idx ? '#E6EDF3' : '#8B949E'}
                  fontSize="10.5"
                  fontFamily="'JetBrains Mono', monospace"
                >
                  {truncateSvgLabel(label, 12)}
                </text>
              </g>
            );
          })}

          {/* Tooltip điểm đang hover */}
          {hoveredIdx !== null && (() => {
            const cx = xPos(hoveredIdx);
            const boxHeight = 28 + series.length * 17;
            const pos = clampTooltipPosition(
              cx,
              MARGIN.top + PLOT_HEIGHT * 0.35,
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
                  {truncateSvgLabel(xLabels[hoveredIdx] ?? '', 24)}
                </text>
                {series.map((s, idx) => {
                  const val = s.values[hoveredIdx] ?? 0;
                  const text = s.formatter
                    ? s.formatter(val)
                    : `${formatCompactNumber(val, domainMax <= 2 ? 3 : 2)}${unit}`;
                  return (
                    <g key={s.key} transform={`translate(10, ${35 + idx * 17})`}>
                      <circle cx="4" cy="-3.5" r="3.5" fill={s.color} />
                      <text x="12" y="0" fill="#8B949E" fontSize="10">
                        {truncateSvgLabel(s.label, 15)}:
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
