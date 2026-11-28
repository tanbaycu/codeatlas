/**
 * Arithmetic primitives for minor-unit integer rounding and floor clamping.
 */
export function clampFloorMinorUnits(amountMinor: number): number {
  return Math.trunc(amountMinor);
}

export function scaleBasisPoints(principalMinor: number, bps: number): number {
  if (principalMinor <= 0 || bps <= 0) {
    return 0;
  }
  return Math.round((principalMinor * bps) / 10_000);
}
