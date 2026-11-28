import { useMemo, useState } from 'react';
import type { DsmCell, DsmMatrix } from '../../types/codeatlas.js';
import { computeDsmCellFill, formatCompactNumber, truncateSvgLabel } from './chartMath.js';

interface DependencyMatrixChartProps {
  dsm: DsmMatrix;
  selectedModuleId?: string | null;
  onSelectModule?: (moduleId: string) => void;
}

/**
 * Ma trận cấu trúc phụ thuộc (Dependency Structure Matrix - DSM)
 * sắp xếp theo tầng DAG để làm nổi bật vi phạm phân tầng và vòng lặp kiến trúc.
 */
export function DependencyMatrixChart({
  dsm,
  selectedModuleId,
  onSelectModule,
}: DependencyMatrixChartProps) {
  const [hoveredCell, setHoveredCell] = useState<DsmCell | null>(null);

  const count = dsm.moduleIds.length;
  const maxVisible = Math.min(count, 24);

  const cellLookup = useMemo(() => {
    const map = new Map<string, DsmCell>();
    for (const cell of dsm.cells) {
      if (cell.row < maxVisible && cell.col < maxVisible) {
        map.set(`${cell.row}:${cell.col}`, cell);
      }
    }
    return map;
  }, [dsm.cells, maxVisible]);

  if (count === 0) {
    return (
      <div className="flex h-64 items-center justify-center rounded-lg border border-dashed border-[#1F2937] bg-[#0B0F14] px-4 text-center text-xs text-[#8B949E]">
        Chưa đủ module để dựng ma trận phụ thuộc DSM.
      </div>
    );
  }

  const cellSize = maxVisible <= 10 ? 26 : maxVisible <= 16 ? 21 : 17;
  const leftLabelWidth = 148;
  const topLabelHeight = 104;
  const svgWidth = leftLabelWidth + maxVisible * cellSize + 16;
  const svgHeight = topLabelHeight + maxVisible * cellSize + 16;

  return (
    <div className="min-w-0 max-w-full space-y-3">
      <div className="w-full max-w-full overflow-x-auto rounded-lg border border-[#1F2937] bg-[#0B0F14] p-2">
        <svg
          width={svgWidth}
          height={svgHeight}
          viewBox={`0 0 ${svgWidth} ${svgHeight}`}
          className="block select-none"
          role="img"
          aria-label="Ma trận cấu trúc phụ thuộc DSM sắp xếp theo tầng DAG"
        >
          {/* Hướng ma trận */}
          <text
            x={8}
            y={20}
            fill="#8B949E"
            fontSize="10"
            fontWeight="600"
          >
            Hàng → Cột
          </text>
          <text
            x={8}
            y={34}
            fill="#8B949E"
            fontSize="9.5"
            fontFamily="'JetBrains Mono', monospace"
          >
            Source → Target
          </text>

          {/* Nhãn cột (Target) */}
          {dsm.labels.slice(0, maxVisible).map((label, colIdx) => {
            const x = leftLabelWidth + colIdx * cellSize + cellSize / 2;
            const y = topLabelHeight - 8;
            const modId = dsm.moduleIds[colIdx] ?? '';
            const isSelected = selectedModuleId === modId;
            return (
              <text
                key={`col-${modId}-${colIdx}`}
                x={x}
                y={y}
                textAnchor="start"
                fill={isSelected ? '#22D3EE' : '#8B949E'}
                fontSize="10"
                fontFamily="'JetBrains Mono', monospace"
                transform={`rotate(-48 ${x} ${y})`}
                className="cursor-pointer"
                onClick={() => modId && onSelectModule?.(modId)}
              >
                {truncateSvgLabel(label, 14)}
              </text>
            );
          })}

          {/* Nhãn hàng (Source) + Ô ma trận */}
          {dsm.labels.slice(0, maxVisible).map((rowLabel, rowIdx) => {
            const rowModId = dsm.moduleIds[rowIdx] ?? '';
            const rowLayer = dsm.layers[rowIdx] ?? 0;
            const y = topLabelHeight + rowIdx * cellSize;
            const isRowSelected = selectedModuleId === rowModId;

            return (
              <g key={`row-${rowModId}-${rowIdx}`}>
                <text
                  x={leftLabelWidth - 8}
                  y={y + cellSize * 0.68}
                  textAnchor="end"
                  fill={isRowSelected ? '#22D3EE' : '#E6EDF3'}
                  fontSize="10"
                  fontFamily="'JetBrains Mono', monospace"
                  className="cursor-pointer"
                  onClick={() => rowModId && onSelectModule?.(rowModId)}
                >
                  L{rowLayer} {truncateSvgLabel(rowLabel, 14)}
                </text>

                {dsm.moduleIds.slice(0, maxVisible).map((colModId, colIdx) => {
                  const x = leftLabelWidth + colIdx * cellSize;
                  if (rowIdx === colIdx) {
                    return (
                      <rect
                        key={`${rowIdx}-${colIdx}`}
                        x={x + 1}
                        y={y + 1}
                        width={cellSize - 2}
                        height={cellSize - 2}
                        rx="2"
                        fill="#161D27"
                        stroke="#263244"
                        strokeWidth="1"
                      />
                    );
                  }

                  const cell = cellLookup.get(`${rowIdx}:${colIdx}`);
                  const weight = cell?.weight ?? 0;
                  const visual = computeDsmCellFill(
                    weight,
                    dsm.maxWeight,
                    Boolean(cell?.isCyclic),
                    Boolean(cell?.isLayerViolation),
                  );
                  const isActiveRowOrCol =
                    selectedModuleId === rowModId || selectedModuleId === colModId;

                  return (
                    <g key={`${rowIdx}-${colIdx}`}>
                      <rect
                        x={x + 1}
                        y={y + 1}
                        width={cellSize - 2}
                        height={cellSize - 2}
                        rx="2"
                        fill={visual.fill}
                        stroke={isActiveRowOrCol && weight > 0 ? '#22D3EE' : visual.stroke}
                        strokeWidth={isActiveRowOrCol && weight > 0 ? 1.5 : visual.strokeWidth}
                        className={cell ? 'cursor-pointer' : undefined}
                        onMouseEnter={() => cell && setHoveredCell(cell)}
                        onMouseLeave={() =>
                          setHoveredCell((prev) =>
                            prev && prev.row === rowIdx && prev.col === colIdx ? null : prev,
                          )
                        }
                        onClick={() => {
                          if (cell && onSelectModule) {
                            onSelectModule(cell.sourceId);
                          }
                        }}
                      />
                      {cell && cell.edgeCount > 0 && cellSize >= 21 && (
                        <text
                          x={x + cellSize / 2}
                          y={y + cellSize * 0.66}
                          textAnchor="middle"
                          fill="#E6EDF3"
                          fontSize="9"
                          fontFamily="'JetBrains Mono', monospace"
                          pointerEvents="none"
                        >
                          {cell.edgeCount}
                        </text>
                      )}
                    </g>
                  );
                })}
              </g>
            );
          })}
        </svg>
      </div>

      {/* Thanh thông tin ô đang di chuột & chú thích */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#1F2937] bg-[#161D27] px-3 py-2 text-[11px]">
        {hoveredCell ? (
          <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums text-[#E6EDF3]">
            <span className="text-[#22D3EE]">
              {dsm.labels[hoveredCell.row] ?? hoveredCell.sourceId}
            </span>
            <span className="text-[#8B949E]">→</span>
            <span className="text-[#E6EDF3]">
              {dsm.labels[hoveredCell.col] ?? hoveredCell.targetId}
            </span>
            <span className="text-[#8B949E]">
              ({hoveredCell.edgeCount} cạnh · trọng số {formatCompactNumber(hoveredCell.weight)})
            </span>
            {hoveredCell.isCyclic && (
              <span className="rounded border border-[#F43F5E]/40 bg-[#F43F5E]/15 px-1.5 py-0.5 text-[10px] text-[#F43F5E]">
                Vòng lặp SCC
              </span>
            )}
            {!hoveredCell.isCyclic && hoveredCell.isLayerViolation && (
              <span className="rounded border border-[#F59E0B]/40 bg-[#F59E0B]/15 px-1.5 py-0.5 text-[10px] text-[#F59E0B]">
                Vi phạm tầng
              </span>
            )}
          </div>
        ) : (
          <span className="text-[#8B949E]">
            Di chuột lên ô có màu để xem hướng phụ thuộc giữa các module
            {count > maxVisible ? ` (hiển thị ${maxVisible}/${count} module đầu)` : ''}.
          </span>
        )}

        <div className="flex flex-wrap items-center gap-3 text-[#8B949E]">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-[#22D3EE]/70" />
            Phụ thuộc hợp lệ
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm border border-[#F59E0B] bg-[#F59E0B]/50" />
            Vi phạm tầng
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm border border-[#F43F5E] bg-[#F43F5E]/60" />
            Vòng lặp SCC
          </span>
        </div>
      </div>
    </div>
  );
}
