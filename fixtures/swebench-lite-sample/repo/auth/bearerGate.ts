import { BaseSessionGuard } from './sessionGuard';
import { KeyMaterialVault } from './keyRing';

export interface ParsedBearerHeader {
  slotTag: string;
  signatureDigest: string;
  issuedAt: number;
}

export class BearerGate extends BaseSessionGuard {
  private readonly vault: KeyMaterialVault;

  constructor(vault: KeyMaterialVault) {
    super();
    this.vault = vault;
  }

  verifyClaim(rawToken: string, issuedAt: number, nowEpoch: number): boolean {
    if (!this.rejectStaleNonce(issuedAt, nowEpoch)) {
      return false;
    }
    const [slotTag, digest] = rawToken.split(':');
    if (!slotTag || !digest) {
      return false;
    }
    const activeDigest = this.vault.resolveSlotDigest(slotTag);
    return activeDigest === digest;
  }

  authorizeRequest(headerValue: string, nowEpoch: number): { allowed: boolean; reason: string } {
    const trimmed = headerValue.replace(/^Bearer\s+/i, '').trim();
    const parts = trimmed.split('|');
    if (parts.length !== 2) {
      return { allowed: false, reason: 'malformed_header' };
    }
    const issuedAt = Number(parts[1]);
    if (!Number.isFinite(issuedAt)) {
      return { allowed: false, reason: 'invalid_timestamp' };
    }
    const allowed = this.verifyClaim(parts[0], issuedAt, nowEpoch);
    return { allowed, reason: allowed ? 'ok' : 'rejected_claim' };
  }
}
