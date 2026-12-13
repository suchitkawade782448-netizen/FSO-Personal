import { addDaysISO, db, todayISO, uid } from './db';
import type { LegalCaseRecord, SampleRecord } from './types';

export async function createCaseRecord(input: {
  shopId: string;
  sampleId?: string;
  caseType: LegalCaseRecord['caseType'];
  caseNumber?: string;
  nextHearingDate?: string;
  sec77LimitDate?: string;
  status: LegalCaseRecord['status'];
  penaltyAmountRs?: number;
  notes?: string;
}): Promise<string> {
  const now = Date.now();
  const id = uid('case');
  await db.cases.put({
    id,
    shopId: input.shopId,
    sampleId: input.sampleId || undefined,
    caseType: input.caseType,
    caseNumber: input.caseNumber?.trim() || undefined,
    nextHearingDate: input.nextHearingDate || undefined,
    sec77LimitDate: input.sec77LimitDate || addDaysISO(todayISO(), 365),
    status: input.status,
    penaltyAmountRs: input.penaltyAmountRs || undefined,
    notes: input.notes?.trim() || undefined,
    createdAt: now,
    updatedAt: now,
  });
  return id;
}

export async function createCaseFromFailedSample(sample: SampleRecord): Promise<string> {
  const existing = await db.cases.where('sampleId').equals(sample.id).first();
  if (existing) return existing.id;

  const caseType: LegalCaseRecord['caseType'] =
    sample.status === 'unsafe' ? 'court_unsafe' : 'ao_sec68';

  return createCaseRecord({
    shopId: sample.shopId,
    sampleId: sample.id,
    caseType,
    sec77LimitDate: sample.sec77LimitDate,
    status: 'do_sanction_pending',
    notes: `Auto-created from ${sample.status.toUpperCase()} sample ${sample.sampleCode} (${sample.foodItem})`,
  });
}

export async function updateCaseRecord(
  id: string,
  patch: Partial<LegalCaseRecord>
): Promise<void> {
  await db.cases.update(id, { ...patch, updatedAt: Date.now() });
}
