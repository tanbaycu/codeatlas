import { stepA } from './cycleA';

/**
 * Hàm nằm trong phụ thuộc vòng cố ý với cycleA.ts.
 */
export function stepB(depth: number): string {
  if (depth <= 0) {
    return 'B(0)';
  }
  return `B(${depth})->${stepA(depth - 1)}`;
}
