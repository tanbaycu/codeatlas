import { useState } from 'react';
import type { HistogramBin } from '../../types/codeatlas.js';
import { computeNiceTicks, linearScale, truncateSvgLabel } from './chartMath.js';

interface DistributionHistogramChartProps {
  title: string;
  subtitle?: string;
  bins: HistogramBin[];
  accentColor?: string;
  xAxisLabel?: string;
  summaryBadge?: {
    label: string;
    value: string;
    tone?: 'cyan' | 'emerald' | 'amber' | 'rose';
  };
  height?: number;
}

const VIEW_WIDTH = 520;
const VIEW_HEIGHT = 220;
const MARGIN = { top: 18, right: 16, bottom: 42, left: 42 };
const PLOT_WIDTH = VIEW_WIDTH - MARGIN.left - MARGIN.right;
const PLOT_HEIGHT = VIEW_HEIGHT - MARGIN.top - MARGIN.bottom;

const BADGE_CLASSES: Record<'cyan' | 'emerald' | 'amber' | 'rose', string> = {
  cyan: 'border-[#22D3EE]/35 bg-[#22D3EE]/10 text-[#22D3EE]',
  emerald: 'border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]',
  amber: 'border-[#F59E0B]/35 bg-[#F59E0B]/10 text-[#F59E0B]',
  rose: 'border-[#F43F5E]/35 bg-[#F43F5E]/10 text-[#F43F5E]',
};

/**
 * Biểu đồ phân phối tần suất (Histogram SVG) cho Instability và Bậc phụ thuộc.
 */
export function DistributionHistogramChart({
  title,
  subtitle,
  bins,
  accentColor = '#22D3EE',
  xAxisLabel,
  summaryBadge,
  height = 220,
}: DistributionHistogramChartProps) {
  const [hoveredBinIdx, setHoveredBinIdx] = useState<number | null>(null);

  const maxCount = Math.max(1, ...bins.map((b) => (Number.isFinite(b.count) ? b.count : 0)));
  const ticks = computeNiceTicks(0, maxCount, 4);
  const domainMax = ticks[ticks.length - 1] ?? maxCount;
  const hoveredBin = hoveredBinIdx !== null ? bins[hoveredBinIdx] ?? null : null;

  return (
    <div className="min-w-0 space-y-2 rounded-lg border border-[#1F2937] bg-[#161D27] p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h4 className="text-xs font-semibold text-[#E6EDF3]">{title}</h4>
          {subtitle && <p className="text-[11px] text-[#8B949E]">{subtitle}</p>}
        </div>
        {summaryBadge && (
          <span
            className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
              BADGE_CLASSES[summaryBadge.tone ?? 'cyan']
            }`}
          >
            <span className="text-[#8B949E]">{summaryBadge.label}:</span>
            <span>{summaryBadge.value}</span>
          </span>
        )}
      </div>

      {bins.length === 0 ? (
        <div className="flex h-40 items-center justify-center rounded border border-dashed border-[#1F2937] bg-[#0B0F14] text-xs text-[#8B949E]">
          Không có dữ liệu phân phối.
        </div>
      ) : (
        <div className="overflow-hidden rounded border border-[#1F2937] bg-[#0B0F14] p-1.5">
          <svg
            viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
            style={{ maxHeight: `${height}px` }}
            className="h-auto w-full select-none"
            role="img"
            aria-label={title}
          >
            {ticks.map((tick) => {
              const ty = linearScale(tick, 0, domainMax, MARGIN.top + PLOT_HEIGHT, MARGIN.top);
              return (
                <g key={tick}>
                  <line
                    x1={MARGIN.left}
                    y1={ty}
                    x2={MARGIN.left + PLOT_WIDTH}
                    y2={ty}
                    stroke="#1F2937"
                    strokeDasharray="3 3"
                  />
                  <text
                    x={MARGIN.left - 6}
                    y={ty + 3.5}
                    textAnchor="end"
                    fill="#8B949E"
                    fontSize="10"
                    fontFamily="'JetBrains Mono', monospace"
                  >
                    {Math.round(tick)}
                  </text>
                </g>
              );
            })}

            {bins.map((bin, idx) => {
              const slotWidth = PLOT_WIDTH / bins.length;
              const barWidth = Math.max(8, slotWidth * 0.68);
              const bx = MARGIN.left + idx * slotWidth + (slotWidth - barWidth) / 2;
              const safeCount = Number.isFinite(bin.count) ? Math.max(0, bin.count) : 0;
              const by = linearScale(
                safeCount,
                0,
                domainMax,
                MARGIN.top + PLOT_HEIGHT,
                MARGIN.top,
              );
              const bh = Math.max(safeCount > 0 ? 3 : 1, MARGIN.top + PLOT_HEIGHT - by);
              const isHovered = hoveredBinIdx === idx;

              return (
                <g
                  key={`${bin.label}-${idx}`}
                  onMouseEnter={() => setHoveredBinIdx(idx)}
                  onMouseLeave={() => setHoveredBinIdx((prev) => (prev === idx ? null : prev))}
                >
                  <rect
                    x={bx}
                    y={by}
                    width={barWidth}
                    height={bh}
                    rx="3"
                    fill={accentColor}
                    fillOpacity={safeCount === 0 ? 0.14 : isHovered ? 0.95 : 0.72}
                    stroke={isHovered ? '#E6EDF3' : 'none'}
                    strokeWidth="1"
                  />
                  {safeCount > 0 && (
                    <text
                      x={bx + barWidth / 2}
                      y={by - 4}
                      textAnchor="middle"
                      fill="#E6EDF3"
                      fontSize="9.5"
                      fontFamily="'JetBrains Mono', monospace"
                    >
                      {safeCount}
                    </text>
                  )}
                  <text
                    x={bx + barWidth / 2}
                    y={MARGIN.top + PLOT_HEIGHT + 16}
                    textAnchor="middle"
                    fill={isHovered ? '#E6EDF3' : '#8B949E'}
                    fontSize="9.5"
                    fontFamily="'JetBrains Mono', monospace"
                  >
                    {truncateSvgLabel(bin.label, 10)}
                  </text>
                </g>
              );
            })}

            {xAxisLabel && (
              <text
                x={MARGIN.left + PLOT_WIDTH / 2}
                y={VIEW_HEIGHT - 6}
                textAnchor="middle"
                fill="#8B949E"
                fontSize="10"
              >
                {xAxisLabel}
              </text>
            )}
          </svg>
        </div>
      )}

      <div className="flex min-h-[18px] items-center justify-between text-[11px] text-[#8B949E]">
        {hoveredBin ? (
          <span className="font-mono tabular-nums text-[#E6EDF3]">
            Khoảng [{hoveredBin.min.toFixed(2)}, {hoveredBin.max.toFixed(2)}]:{' '}
            <strong className="text-[#22D3EE]">{hoveredBin.count}</strong> phần tử
          </span>
        ) : (
          <span>Di chuột lên từng cột để xem phạm vi giá trị chính xác.</span>
        )}
      </div>
    </div>
  );
}
