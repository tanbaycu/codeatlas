import { useId, useState } from 'react';
import type { AbstractionModuleNode } from '../../types/codeatlas.js';
import {
  clamp,
  clampTooltipPosition,
  formatCompactNumber,
  getMartinZoneMeta,
  linearScale,
  truncateSvgLabel,
} from './chartMath.js';

interface MainSequenceScatterChartProps {
  modules: AbstractionModuleNode[];
  selectedModuleId?: string | null;
  onSelectModule?: (moduleId: string) => void;
  height?: number;
}

const VIEW_WIDTH = 720;
const VIEW_HEIGHT = 360;
const MARGIN = { top: 24, right: 24, bottom: 48, left: 56 };
const PLOT_WIDTH = VIEW_WIDTH - MARGIN.left - MARGIN.right;
const PLOT_HEIGHT = VIEW_HEIGHT - MARGIN.top - MARGIN.bottom;
const AXIS_TICKS = [0, 0.25, 0.5, 0.75, 1] as const;

/**
 * Biểu đồ phân tán Robert C. Martin (Instability I vs Abstractness A)
 * thể hiện đường Main Sequence (A + I = 1), Zone of Pain và Zone of Uselessness.
 */
export function MainSequenceScatterChart({
  modules,
  selectedModuleId,
  onSelectModule,
  height = 340,
}: MainSequenceScatterChartProps) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const patternId = useId();

  const xPos = (instability: number) =>
    linearScale(instability, 0, 1, MARGIN.left, MARGIN.left + PLOT_WIDTH);
  const yPos = (abstractness: number) =>
    linearScale(abstractness, 0, 1, MARGIN.top + PLOT_HEIGHT, MARGIN.top);

  const maxLoc = Math.max(
    1,
    ...modules.map((mod) => Math.max(mod.locTotal, mod.fileCount * 40)),
  );

  const activeModule =
    modules.find((mod) => mod.id === hoveredId) ??
    modules.find((mod) => mod.id === selectedModuleId) ??
    null;

  // Vùng tam giác Zone of Pain: I + A <= 0.55; Zone of Uselessness: I + A >= 1.45
  const painPolygon = `${xPos(0)},${yPos(0)} ${xPos(0.55)},${yPos(0)} ${xPos(0)},${yPos(0.55)}`;
  const uselessPolygon = `${xPos(1)},${yPos(1)} ${xPos(0.45)},${yPos(1)} ${xPos(1)},${yPos(0.45)}`;

  // Dải Main Sequence lý tưởng (D <= 0.2)
  const corridorPolygon = [
    `${xPos(0)},${yPos(1)}`,
    `${xPos(0.2)},${yPos(1)}`,
    `${xPos(1)},${yPos(0.2)}`,
    `${xPos(1)},${yPos(0)}`,
    `${xPos(0.8)},${yPos(0)}`,
    `${xPos(0)},${yPos(0.8)}`,
  ].join(' ');

  if (modules.length === 0) {
    return (
      <div className="flex h-64 items-center justify-center rounded-lg border border-dashed border-[#1F2937] bg-[#0B0F14] px-4 text-center text-xs text-[#8B949E]">
        Chưa có module nào để vẽ biểu đồ Main Sequence (I vs A).
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="relative overflow-hidden rounded-lg border border-[#1F2937] bg-[#0B0F14] p-2">
        <svg
          viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
          style={{ maxHeight: `${height}px` }}
          className="h-auto w-full select-none"
          role="img"
          aria-label="Biểu đồ Robert C. Martin Main Sequence Instability so với Abstractness"
        >
          <defs>
            <pattern id={patternId} width="8" height="8" patternUnits="userSpaceOnUse">
              <path
                d="M 0 8 L 8 0"
                stroke="rgba(34, 211, 238, 0.14)"
                strokeWidth="1"
              />
            </pattern>
          </defs>

          {/* Nền vùng biểu đồ */}
          <rect
            x={MARGIN.left}
            y={MARGIN.top}
            width={PLOT_WIDTH}
            height={PLOT_HEIGHT}
            fill="#0D1219"
            stroke="#1F2937"
            strokeWidth="1"
          />

          {/* Vùng ngữ nghĩa Robert C. Martin */}
          <polygon points={painPolygon} fill="rgba(244, 63, 94, 0.12)" />
          <polygon points={uselessPolygon} fill="rgba(245, 158, 11, 0.12)" />
          <polygon points={corridorPolygon} fill={`url(#${patternId})`} />

          {/* Lưới chia trục */}
          {AXIS_TICKS.map((tick) => {
            const tx = xPos(tick);
            const ty = yPos(tick);
            return (
              <g key={tick}>
                <line
                  x1={tx}
                  y1={MARGIN.top}
                  x2={tx}
                  y2={MARGIN.top + PLOT_HEIGHT}
                  stroke="#1F2937"
                  strokeDasharray="3 3"
                  strokeWidth="1"
                />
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
                  x={tx}
                  y={MARGIN.top + PLOT_HEIGHT + 16}
                  textAnchor="middle"
                  fill="#8B949E"
                  fontSize="10.5"
                  fontFamily="'JetBrains Mono', monospace"
                >
                  {tick.toFixed(2)}
                </text>
                <text
                  x={MARGIN.left - 8}
                  y={ty + 3.5}
                  textAnchor="end"
                  fill="#8B949E"
                  fontSize="10.5"
                  fontFamily="'JetBrains Mono', monospace"
                >
                  {tick.toFixed(2)}
                </text>
              </g>
            );
          })}

          {/* Đường Main Sequence lý tưởng A + I = 1 */}
          <line
            x1={xPos(0)}
            y1={yPos(1)}
            x2={xPos(1)}
            y2={yPos(0)}
            stroke="#22D3EE"
            strokeWidth="1.5"
            strokeDasharray="6 4"
            opacity="0.85"
          />

          {/* Nhãn vùng */}
          <text
            x={xPos(0.03)}
            y={yPos(0.05)}
            fill="#F43F5E"
            fontSize="10.5"
            fontWeight="600"
          >
            Zone of Pain
          </text>
          <text
            x={xPos(0.97)}
            y={yPos(0.94)}
            textAnchor="end"
            fill="#F59E0B"
            fontSize="10.5"
            fontWeight="600"
          >
            Zone of Uselessness
          </text>
          <text
            x={xPos(0.5)}
            y={yPos(0.52)}
            textAnchor="middle"
            fill="#22D3EE"
            fontSize="10"
            fontWeight="500"
            opacity="0.9"
          >
            Main Sequence (A + I = 1)
          </text>

          {/* Tên 2 trục */}
          <text
            x={MARGIN.left + PLOT_WIDTH / 2}
            y={VIEW_HEIGHT - 8}
            textAnchor="middle"
            fill="#8B949E"
            fontSize="11"
            fontWeight="500"
          >
            Instability I = Ce / (Ca + Ce)
          </text>
          <text
            x={16}
            y={MARGIN.top + PLOT_HEIGHT / 2}
            textAnchor="middle"
            fill="#8B949E"
            fontSize="11"
            fontWeight="500"
            transform={`rotate(-90 16 ${MARGIN.top + PLOT_HEIGHT / 2})`}
          >
            Abstractness A
          </text>

          {/* Bong bóng từng Module */}
          {modules.map((mod) => {
            const cx = xPos(mod.instability);
            const cy = yPos(mod.abstractness);
            const weightMeasure = Math.max(mod.locTotal, mod.fileCount * 40);
            const radius = clamp(6 + Math.sqrt(weightMeasure / maxLoc) * 14, 6, 20);
            const meta = getMartinZoneMeta(mod.zone);
            const isSelected = selectedModuleId === mod.id;
            const isHovered = hoveredId === mod.id;

            return (
              <g
                key={mod.id}
                className="cursor-pointer focus:outline-none"
                tabIndex={0}
                role="button"
                aria-label={`Module ${mod.label}: I=${mod.instability.toFixed(2)}, A=${mod.abstractness.toFixed(2)}, D=${mod.distanceFromMainSequence.toFixed(2)}`}
                onMouseEnter={() => setHoveredId(mod.id)}
                onMouseLeave={() => setHoveredId((prev) => (prev === mod.id ? null : prev))}
                onFocus={() => setHoveredId(mod.id)}
                onBlur={() => setHoveredId((prev) => (prev === mod.id ? null : prev))}
                onClick={() => onSelectModule?.(mod.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectModule?.(mod.id);
                  }
                }}
              >
                {(isSelected || isHovered) && (
                  <circle
                    cx={cx}
                    cy={cy}
                    r={radius + 4}
                    fill="none"
                    stroke="#22D3EE"
                    strokeWidth="1.5"
                    opacity="0.9"
                  />
                )}
                <circle
                  cx={cx}
                  cy={cy}
                  r={radius}
                  fill={meta.color}
                  fillOpacity={isSelected || isHovered ? 0.92 : 0.72}
                  stroke={isSelected ? '#E6EDF3' : '#0B0F14'}
                  strokeWidth={isSelected ? 1.8 : 1.2}
                />
                {(isSelected || isHovered || radius >= 13) && (
                  <text
                    x={cx}
                    y={cy - radius - 5}
                    textAnchor="middle"
                    fill="#E6EDF3"
                    fontSize="10"
                    fontFamily="'JetBrains Mono', monospace"
                    pointerEvents="none"
                  >
                    {truncateSvgLabel(mod.label, 14)}
                  </text>
                )}
              </g>
            );
          })}

          {/* Tooltip trực quan trên SVG khi hover */}
          {hoveredId && activeModule && (() => {
            const ax = xPos(activeModule.instability);
            const ay = yPos(activeModule.abstractness);
            const pos = clampTooltipPosition(ax, ay, VIEW_WIDTH, VIEW_HEIGHT, 230, 114);
            const meta = getMartinZoneMeta(activeModule.zone);
            return (
              <g transform={`translate(${pos.x}, ${pos.y})`} pointerEvents="none">
                <rect
                  width="230"
                  height="114"
                  rx="6"
                  fill="#161D27"
                  stroke="#22D3EE"
                  strokeOpacity="0.55"
                  strokeWidth="1"
                />
                <text x="10" y="18" fill="#E6EDF3" fontSize="11" fontWeight="600">
                  {truncateSvgLabel(activeModule.label, 28)}
                </text>
                <text x="10" y="34" fill={meta.color} fontSize="10" fontWeight="500">
                  {meta.shortLabel} · Layer L{activeModule.layer}
                </text>
                <text
                  x="10"
                  y="54"
                  fill="#8B949E"
                  fontSize="10"
                  fontFamily="'JetBrains Mono', monospace"
                >
                  Ca: {activeModule.afferentCoupling} · Ce: {activeModule.efferentCoupling} · Files: {activeModule.fileCount}
                </text>
                <text
                  x="10"
                  y="72"
                  fill="#E6EDF3"
                  fontSize="10.5"
                  fontFamily="'JetBrains Mono', monospace"
                >
                  I={activeModule.instability.toFixed(2)} · A={activeModule.abstractness.toFixed(2)} · D={activeModule.distanceFromMainSequence.toFixed(2)}
                </text>
                <text
                  x="10"
                  y="90"
                  fill="#8B949E"
                  fontSize="10"
                  fontFamily="'JetBrains Mono', monospace"
                >
                  LOC: {formatCompactNumber(activeModule.locTotal, 0)} · Cohesion: {(activeModule.cohesion * 100).toFixed(0)}%
                </text>
                {activeModule.inCycle && (
                  <text x="10" y="105" fill="#F43F5E" fontSize="9.5" fontWeight="600">
                    Nằm trong vòng lặp kiến trúc (SCC)
                  </text>
                )}
              </g>
            );
          })()}
        </svg>
      </div>

      {/* Chú giải 3 vùng Robert C. Martin */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#8B949E]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#10B981]" />
            Main Sequence (Cân bằng)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#F43F5E]" />
            Zone of Pain (Cứng nhắc)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#F59E0B]" />
            Zone of Uselessness (Dư trừu tượng)
          </span>
        </div>
        <span className="font-mono tabular-nums text-[#8B949E]">
          Kích thước nút tỉ lệ với LOC / số tệp
        </span>
      </div>
    </div>
  );
}
