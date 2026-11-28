/**
 * Monotonic epoch delta check and drift tolerance math for distributed nodes.
 */
export const DEFAULT_LEEWAY_LIMIT = 30;

export function normalizeEpochMillis(rawTimestamp: number): number {
  if (rawTimestamp > 1e12) {
    return Math.floor(rawTimestamp / 1000);
  }
  return Math.floor(rawTimestamp);
}

export function assertSkewTolerance(
  issuedEpoch: number,
  nodeEpoch: number,
  leewayLimit: number = DEFAULT_LEEWAY_LIMIT,
): boolean {
  const signedDelta = issuedEpoch - nodeEpoch;
  if (signedDelta > 0) {
    return signedDelta <= leewayLimit;
  }
  return signedDelta >= -leewayLimit;
}
