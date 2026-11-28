import type { MartinZone } from '../../types/codeatlas.js';

/**
 * Chuẩn hóa giá trị số về khoảng [min, max], trả về min nếu gặp NaN/Infinity.
 */
export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/**
 * Chuẩn hóa giá trị về khoảng [0, 1].
 */
export function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

/**
 * Ánh xạ tuyến tính từ miền [domainMin, domainMax] sang [rangeMin, rangeMax].
 * Bảo vệ trường hợp miền suy biến (domainMin === domainMax) để tránh chia cho 0 / NaN trong SVG.
 */
export function linearScale(
  value: number,
  domainMin: number,
  domainMax: number,
  rangeMin: number,
  rangeMax: number,
): number {
  if (!Number.isFinite(value) || !Number.isFinite(domainMin) || !Number.isFinite(domainMax)) {
    return (rangeMin + rangeMax) / 2;
  }
  const span = domainMax - domainMin;
  if (Math.abs(span) < 1e-9) {
    return (rangeMin + rangeMax) / 2;
  }
  const ratio = (value - domainMin) / span;
  return rangeMin + ratio * (rangeMax - rangeMin);
}

/**
 * Sinh dãy mốc chia trục (nice ticks) gọn gàng cho SVG chart.
 * Luôn trả về ít nhất 2 mốc hợp lệ ngay cả khi min === max === 0.
 */
export function computeNiceTicks(minInput: number, maxInput: number, targetCount = 5): number[] {
  const safeMin = Number.isFinite(minInput) ? minInput : 0;
  const safeMax = Number.isFinite(maxInput) ? maxInput : 1;
  const count = Math.max(2, Math.round(targetCount));

  let min = Math.min(safeMin, safeMax);
  let max = Math.max(safeMin, safeMax);

  if (Math.abs(max - min) < 1e-9) {
    if (Math.abs(min) < 1e-9) {
      return [0, 0.25, 0.5, 0.75, 1];
    }
    const pad = Math.max(Math.abs(min) * 0.2, 1);
    min = min >= 0 ? Math.max(0, min - pad) : min - pad;
    max = max + pad;
  }

  const rawStep = (max - min) / Math.max(1, count - 1);
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const residual = rawStep / magnitude;

  let niceFraction: number;
  if (residual <= 1) niceFraction = 1;
  else if (residual <= 2) niceFraction = 2;
  else if (residual <= 2.5) niceFraction = 2.5;
  else if (residual <= 5) niceFraction = 5;
  else niceFraction = 10;

  const step = niceFraction * magnitude;
  const niceMin = Math.floor(min / step) * step;
  const niceMax = Math.ceil(max / step) * step;

  const ticks: number[] = [];
  const precision = Math.max(0, -Math.floor(Math.log10(step)) + 2);
  for (let current = niceMin; current <= niceMax + step * 0.25; current += step) {
    const rounded = Number(current.toFixed(precision));
    ticks.push(Object.is(rounded, -0) ? 0 : rounded);
    if (ticks.length > 24) break;
  }

  return ticks.length >= 2 ? ticks : [min, max];
}

/**
 * Khoảng cách chuẩn hóa từ đường Main Sequence: D = |A + I - 1| ∈ [0, 1].
 */
export function computeMainSequenceDistance(abstractness: number, instability: number): number {
  const a = clamp01(abstractness);
  const i = clamp01(instability);
  return clamp01(Math.abs(a + i - 1));
}

/**
 * Phân loại vùng Robert C. Martin dựa trên A, I và ngưỡng khoảng cách D.
 */
export function classifyMartinZone(
  abstractness: number,
  instability: number,
  threshold = 0.45,
): MartinZone {
  const a = clamp01(abstractness);
  const i = clamp01(instability);
  const d = computeMainSequenceDistance(a, i);
  if (d <= threshold) return 'main-sequence';
  return a + i < 1 ? 'zone-of-pain' : 'zone-of-uselessness';
}

export interface MartinZoneStyle {
  label: string;
  shortLabel: string;
  color: string;
  tint: string;
  badgeTextClass: string;
  badgeBorderClass: string;
  badgeBgClass: string;
}

const MARTIN_ZONE_STYLES: Readonly<Record<MartinZone, MartinZoneStyle>> = {
  'main-sequence': {
    label: 'Main Sequence (Cân bằng)',
    shortLabel: 'Main Sequence',
    color: '#10B981',
    tint: 'rgba(16, 185, 129, 0.16)',
    badgeTextClass: 'text-[#10B981]',
    badgeBorderClass: 'border-[#10B981]/40',
    badgeBgClass: 'bg-[#10B981]/10',
  },
  'zone-of-pain': {
    label: 'Zone of Pain (Cứng nhắc)',
    shortLabel: 'Zone of Pain',
    color: '#F43F5E',
    tint: 'rgba(244, 63, 94, 0.16)',
    badgeTextClass: 'text-[#F43F5E]',
    badgeBorderClass: 'border-[#F43F5E]/40',
    badgeBgClass: 'bg-[#F43F5E]/10',
  },
  'zone-of-uselessness': {
    label: 'Zone of Uselessness (Dư trừu tượng)',
    shortLabel: 'Uselessness',
    color: '#F59E0B',
    tint: 'rgba(245, 158, 11, 0.16)',
    badgeTextClass: 'text-[#F59E0B]',
    badgeBorderClass: 'border-[#F59E0B]/40',
    badgeBgClass: 'bg-[#F59E0B]/10',
  },
};

export function getMartinZoneMeta(zone: MartinZone): MartinZoneStyle {
  return MARTIN_ZONE_STYLES[zone];
}

// Bảng màu phân tầng DAG hoàn toàn nằm trong hệ màu Engineering Dark (không dùng tím/violet/indigo).
const LAYER_PALETTE = ['#22D3EE', '#38BDF8', '#10B981', '#F59E0B', '#F43F5E'] as const;

/**
 * Chọn màu theo tầng DAG topological (Layer 0 là nền tảng / sink).
 */
export function computeLayerColor(layer: number, maxLayer: number): string {
  if (!Number.isFinite(layer) || layer <= 0 || !Number.isFinite(maxLayer) || maxLayer <= 0) {
    return LAYER_PALETTE[0];
  }
  const ratio = clamp01(layer / Math.max(1, maxLayer));
  const idx = Math.min(
    LAYER_PALETTE.length - 1,
    Math.floor(ratio * (LAYER_PALETTE.length - 1) + 1e-9),
  );
  return LAYER_PALETTE[idx] ?? LAYER_PALETTE[0];
}

export interface DsmCellVisual {
  fill: string;
  stroke: string;
  strokeWidth: number;
}

/**
 * Tính màu ô trong Dependency Structure Matrix theo cường độ trọng số & cờ chu trình / vi phạm tầng.
 */
export function computeDsmCellFill(
  weight: number,
  maxWeight: number,
  isCyclic: boolean,
  isLayerViolation: boolean,
): DsmCellVisual {
  const safeMax = Number.isFinite(maxWeight) && maxWeight > 0 ? maxWeight : 1;
  const safeWeight = Number.isFinite(weight) && weight > 0 ? weight : 0;
  if (safeWeight <= 0) {
    return {
      fill: '#0E141C',
      stroke: '#1F2937',
      strokeWidth: 0.75,
    };
  }

  const normalized = clamp01(safeWeight / safeMax);
  const alpha = (0.24 + normalized * 0.66).toFixed(2);

  if (isCyclic) {
    return {
      fill: `rgba(244, 63, 94, ${alpha})`,
      stroke: '#F43F5E',
      strokeWidth: 1.5,
    };
  }
  if (isLayerViolation) {
    return {
      fill: `rgba(245, 158, 11, ${alpha})`,
      stroke: '#F59E0B',
      strokeWidth: 1.4,
    };
  }
  return {
    fill: `rgba(34, 211, 238, ${alpha})`,
    stroke: '#1E3A4C',
    strokeWidth: 0.85,
  };
}

/**
 * Rút gọn nhãn dài hiển thị trong SVG mà vẫn giữ dễ nhận diện.
 */
export function truncateSvgLabel(label: string, maxChars = 16): string {
  if (label.length <= maxChars) return label;
  if (maxChars <= 3) return label.slice(0, maxChars);
  return `${label.slice(0, maxChars - 1)}…`;
}

/**
 * Giữ tooltip nổi luôn nằm trong khung viewBox SVG, tránh bị cắt ở mép phải/dưới.
 */
export function clampTooltipPosition(
  anchorX: number,
  anchorY: number,
  viewWidth: number,
  viewHeight: number,
  boxWidth = 220,
  boxHeight = 112,
  padding = 8,
): { x: number; y: number } {
  const preferRight = anchorX + 14 + boxWidth <= viewWidth - padding;
  const rawX = preferRight ? anchorX + 14 : anchorX - boxWidth - 14;
  const rawY = anchorY - boxHeight / 2;

  return {
    x: clamp(rawX, padding, Math.max(padding, viewWidth - boxWidth - padding)),
    y: clamp(rawY, padding, Math.max(padding, viewHeight - boxHeight - padding)),
  };
}

/**
 * Định dạng số an toàn cho trục và bảng chỉ số tabular-nums.
 */
export function formatCompactNumber(value: number, decimals = 2): string {
  if (!Number.isFinite(value)) return '0';
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (abs >= 10_000) return `${(value / 1_000).toFixed(1)}k`;
  if (Number.isInteger(value)) return value.toLocaleString('en-US');
  return value.toFixed(decimals);
}
