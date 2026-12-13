import Dexie, { type Table } from 'dexie';
import type {
  CustomTemplate,
  FboShop,
  InspectionRecord,
  LegalCaseRecord,
  OfficerProfile,
  SampleRecord,
  StoredFile,
} from './types';

export class FsoAssistantDB extends Dexie {
  profile!: Table<OfficerProfile, string>;
  shops!: Table<FboShop, string>;
  files!: Table<StoredFile, string>;
  inspections!: Table<InspectionRecord, string>;
  samples!: Table<SampleRecord, string>;
  cases!: Table<LegalCaseRecord, string>;
  templates!: Table<CustomTemplate, string>;

  constructor() {
    super('MaharashtraFsoAssistantDB');
    this.version(1).stores({
      profile: 'id',
      shops: 'id, shopName, fssaiNo, wardArea, noticeStatus, updatedAt',
      files: 'id, shopId, linkedEntityType, linkedEntityId, docCategory, fileName, createdAt',
      inspections: 'id, shopId, visitDate, outcome, noticeDueDate, reinspectionDueDate, updatedAt',
      samples: 'id, shopId, sampleCode, sampleType, status, sampleDate, labReportDueDate, sec77LimitDate, updatedAt',
      cases: 'id, shopId, sampleId, caseType, nextHearingDate, status, updatedAt',
      templates: 'id, templateType, updatedAt',
    });

    this.version(2).stores({
      profile: 'id',
      shops: 'id, shopName, fssaiNo, wardArea, noticeStatus, createdAt, updatedAt',
      files: 'id, shopId, linkedEntityType, linkedEntityId, docCategory, fileName, createdAt',
      inspections: 'id, shopId, visitDate, outcome, noticeDueDate, reinspectionDueDate, createdAt, updatedAt',
      samples: 'id, shopId, sampleCode, sampleType, status, sampleDate, labReportDueDate, sec77LimitDate, createdAt, updatedAt',
      cases: 'id, shopId, sampleId, caseType, nextHearingDate, status, createdAt, updatedAt',
      templates: 'id, templateType, createdAt, updatedAt',
    });

    this.version(3).stores({
      profile: 'id',
      shops: 'id, shopName, fssaiNo, wardArea, noticeStatus, assignedFsoName, taggedToFsoName, createdAt, updatedAt',
      files: 'id, shopId, linkedEntityType, linkedEntityId, docCategory, fileName, createdAt',
      inspections:
        'id, shopId, visitDate, outcome, source, assignedFsoName, taggedToFsoName, closedOnFoscos, noticeDueDate, reinspectionDueDate, createdAt, updatedAt',
      samples: 'id, shopId, sampleCode, sampleType, status, sampleDate, labReportDueDate, sec77LimitDate, createdAt, updatedAt',
      cases: 'id, shopId, sampleId, caseType, nextHearingDate, status, createdAt, updatedAt',
      templates: 'id, templateType, createdAt, updatedAt',
    });
  }
}

export const db = new FsoAssistantDB();

export function uid(prefix = 'id'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export function todayISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysISO(baseIso: string, days: number): string {
  const [y, m, d] = baseIso.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  dt.setDate(dt.getDate() + days);
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function daysDiffFromToday(targetIso?: string): number | null {
  if (!targetIso) return null;
  const [ty, tm, td] = targetIso.split('-').map(Number);
  if (!ty || !tm || !td) return null;
  const now = new Date();
  const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const targetMidnight = new Date(ty, tm - 1, td).getTime();
  return Math.round((targetMidnight - todayMidnight) / 86400000);
}

export function formatDisplayDate(iso?: string): string {
  if (!iso) return '—';
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export async function ensureDefaultProfile(): Promise<OfficerProfile> {
  const existing = await db.profile.get('default');
  if (existing) return existing;
  const fresh: OfficerProfile = {
    id: 'default',
    name: '',
    designation: 'Food Safety Officer',
    fsoCode: '',
    talukaWard: '',
    district: '',
    officeAddress: 'Office of Assistant Commissioner (Food), Food & Drug Administration, Maharashtra',
    defaultNoticeDays: 14,
    defaultReinspectDays: 5,
    updatedAt: Date.now(),
  };
  await db.profile.put(fresh);
  return fresh;
}

export async function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) return false;
  try {
    const already = await navigator.storage.persisted();
    if (already) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

export async function getStorageSummary(): Promise<{
  totalFileBytes: number;
  fileCount: number;
  shopCount: number;
  quotaBytes?: number;
  usageBytes?: number;
}> {
  const [files, shopCount] = await Promise.all([db.files.toArray(), db.shops.count()]);
  const totalFileBytes = files.reduce((sum, f) => sum + (f.sizeBytes || 0), 0);
  let quotaBytes: number | undefined;
  let usageBytes: number | undefined;
  if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
    try {
      const est = await navigator.storage.estimate();
      quotaBytes = est.quota;
      usageBytes = est.usage;
    } catch {
      // ignore on restricted environments
    }
  }
  return { totalFileBytes, fileCount: files.length, shopCount, quotaBytes, usageBytes };
}
