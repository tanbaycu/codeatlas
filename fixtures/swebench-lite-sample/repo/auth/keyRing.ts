export interface SlotDescriptor {
  slotTag: string;
  digest: string;
  retired: boolean;
}

/**
 * Cryptographic slot storage for active and retired verification material.
 */
export class KeyMaterialVault {
  private readonly slots = new Map<string, SlotDescriptor>();

  registerSlot(slotTag: string, digest: string): void {
    this.slots.set(slotTag, { slotTag, digest, retired: false });
  }

  rotateSlot(oldTag: string, newTag: string, newDigest: string): void {
    const previous = this.slots.get(oldTag);
    if (previous) {
      this.slots.set(oldTag, { ...previous, retired: true });
    }
    this.registerSlot(newTag, newDigest);
  }

  resolveSlotDigest(slotTag: string): string | null {
    const entry = this.slots.get(slotTag);
    if (!entry || entry.retired) {
      return null;
    }
    return entry.digest;
  }
}
