import { Auditable, BaseRecord, RecordId, createAuditStamp } from './models';
import { stepA } from './cycleA';

export class UserRecord extends BaseRecord implements Auditable {
  private readonly displayName: string;

  constructor(id: RecordId, displayName: string) {
    super(id);
    this.displayName = displayName;
  }

  getAuditId(): RecordId {
    return this.id;
  }

  summary(): string {
    const stamp = createAuditStamp('user');
    return `${stamp}:${this.describe()}:${this.displayName}`;
  }
}

export function runWorkflow(userId: RecordId): string {
  const record = new UserRecord(userId, 'Tester');
  const trace = stepA(2);
  return `${record.summary()}|${trace}`;
}
