import { assertSkewTolerance, normalizeEpochMillis } from './clockWindow';

export interface CredentialVerifier {
  verifyClaim(rawToken: string, issuedAt: number, nowEpoch: number): boolean;
}

export abstract class BaseSessionGuard implements CredentialVerifier {
  abstract verifyClaim(rawToken: string, issuedAt: number, nowEpoch: number): boolean;

  protected rejectStaleNonce(issuedAt: number, nowEpoch: number): boolean {
    const normalizedIssued = normalizeEpochMillis(issuedAt);
    const normalizedNow = normalizeEpochMillis(nowEpoch);
    return assertSkewTolerance(normalizedIssued, normalizedNow);
  }
}
