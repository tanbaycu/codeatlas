import { describe, expect, it } from 'vitest';
import {
  clampTooltipPosition,
  classifyMartinZone,
  computeDsmCellFill,
  computeLayerColor,
  computeMainSequenceDistance,
  computeNiceTicks,
  formatCompactNumber,
  linearScale,
  truncateSvgLabel,
} from './chartMath.js';

describe('chartMath pure SVG helpers', () => {
  it('ánh xạ linearScale chính xác và xử lý an toàn khi domainMax === domainMin hoặc NaN', () => {
    expect(linearScale(0.5, 0, 1, 40, 240)).toBe(140);
    // Trục Y SVG đảo chiều
    expect(linearScale(1, 0, 1, 300, 20)).toBe(20);
    expect(linearScale(5, 5, 5, 10, 90)).toBe(50);
    expect(linearScale(Number.NaN, 0, 10, 0, 100)).toBe(50);
  });

  it('sinh nice ticks hợp lệ cho các dải số bình thường, dải 0 và dải không hữu hạn', () => {
    const unitTicks = computeNiceTicks(0, 1, 5);
    expect(unitTicks[0]).toBe(0);
    expect(unitTicks[unitTicks.length - 1]).toBeGreaterThanOrEqual(1);

    const zeroTicks = computeNiceTicks(0, 0, 5);
    expect(zeroTicks.length).toBeGreaterThanOrEqual(2);
    expect(zeroTicks.every((t) => Number.isFinite(t))).toBe(true);

    const largeTicks = computeNiceTicks(12, 94, 5);
    expect(largeTicks[0]).toBeLessThanOrEqual(12);
    expect(largeTicks[largeTicks.length - 1]).toBeGreaterThanOrEqual(94);

    const nanTicks = computeNiceTicks(Number.NaN, Number.POSITIVE_INFINITY, 4);
    expect(nanTicks.length).toBeGreaterThanOrEqual(2);
    expect(nanTicks.every((t) => Number.isFinite(t))).toBe(true);
  });

  it('tính khoảng cách Main Sequence D = |A + I - 1| và phân loại Martin Zone chính xác', () => {
    expect(computeMainSequenceDistance(0.5, 0.5)).toBeCloseTo(0, 6);
    expect(computeMainSequenceDistance(0, 0)).toBeCloseTo(1, 6);
    expect(computeMainSequenceDistance(1, 1)).toBeCloseTo(1, 6);

    expect(classifyMartinZone(0.5, 0.5)).toBe('main-sequence');
    expect(classifyMartinZone(0.05, 0.05)).toBe('zone-of-pain');
    expect(classifyMartinZone(0.95, 0.95)).toBe('zone-of-uselessness');
  });

  it('chọn màu Layer không chứa tím/violet và phân biệt ô DSM bình thường vs vi phạm', () => {
    const forbiddenHex = ['#8B5CF6', '#6366F1', '#A855F7', '#7C3AED'];
    for (let layer = 0; layer <= 5; layer++) {
      const color = computeLayerColor(layer, 5);
      expect(forbiddenHex).not.toContain(color.toUpperCase());
    }

    const emptyCell = computeDsmCellFill(0, 10, false, false);
    expect(emptyCell.fill).toBe('#0E141C');

    const cyclicCell = computeDsmCellFill(5, 10, true, true);
    expect(cyclicCell.stroke).toBe('#F43F5E');

    const violationCell = computeDsmCellFill(5, 10, false, true);
    expect(violationCell.stroke).toBe('#F59E0B');

    const normalCell = computeDsmCellFill(8, 10, false, false);
    expect(normalCell.fill).toContain('rgba(34, 211, 238,');
  });

  it('giữ tọa độ tooltip trong khung viewBox SVG và định dạng nhãn/số an toàn', () => {
    const clamped = clampTooltipPosition(690, 340, 720, 360, 220, 110, 8);
    expect(clamped.x).toBeLessThanOrEqual(720 - 220 - 8);
    expect(clamped.y).toBeLessThanOrEqual(360 - 110 - 8);
    expect(clamped.x).toBeGreaterThanOrEqual(8);
    expect(clamped.y).toBeGreaterThanOrEqual(8);

    expect(truncateSvgLabel('packages/core/analyzer', 12)).toBe('packages/co…');
    expect(formatCompactNumber(Number.NaN)).toBe('0');
    expect(formatCompactNumber(12500)).toBe('12.5k');
  });
});
