export type RecordId = string;

/**
 * Giao diện đánh dấu các thực thể hỗ trợ truy vết kiểm toán.
 */
export interface Auditable {
  getAuditId(): RecordId;
  summary(): string;
}

export class BaseRecord {
  protected readonly id: RecordId;

  constructor(id: RecordId) {
    this.id = id;
  }

  describe(): string {
    return `record:${this.id}`;
  }
}

export function createAuditStamp(prefix: string): string {
  return `${prefix.toUpperCase()}::AUDIT`;
}
