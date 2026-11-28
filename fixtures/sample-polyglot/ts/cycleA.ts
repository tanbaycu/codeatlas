import { stepB } from './cycleB';

function localTagA(depth: number): string {
  return `A(${depth})`;
}

/**
 * Hàm nằm trong phụ thuộc vòng cố ý với cycleB.ts.
 */
export function stepA(depth: number): string {
  const tag = localTagA(depth);
  if (depth <= 0) {
    return tag;
  }
  return `${tag}->${stepB(depth - 1)}`;
}
