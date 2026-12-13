import Dexie, { type Table } from 'dexie';
import type {
  ImportBatchRecord,
  ImportStagingRecord,
  RecordChangeHistoryEntry,
  RegisterColumnMappingProfile,
  RegisterRecordEntity,
} from './importEngine/types';
import {
  buildCanonicalFromEntities,
  computeBusinessContentHash,
  normalizeBlankSentinel,
} from './importEngine/normalizer';
import { resolveImprovementBusinessKey } from './importEngine/keyResolver';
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
  registerRecords!: Table<RegisterRecordEntity, string>;
  importBatches!: Table<ImportBatchRecord, string>;
  importStagingRecords!: Table<ImportStagingRecord, string>;
  recordChangeHistory!: Table<RecordChangeHistoryEntry, string>;
  registerColumnMappings!: Table<RegisterColumnMappingProfile, string>;

  constructor(dbName = 'MaharashtraFsoAssistantDB') {
    super(dbName);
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

    this.version(4)
      .stores({
        profile: 'id',
        shops: 'id, shopName, fssaiNo, wardArea, noticeStatus, assignedFsoName, taggedToFsoName, businessKey, createdAt, updatedAt',
        files: 'id, shopId, linkedEntityType, linkedEntityId, docCategory, fileName, sha256Hash, createdAt',
        inspections:
          'id, shopId, visitDate, outcome, source, assignedFsoName, taggedToFsoName, closedOnFoscos, noticeDueDate, reinspectionDueDate, [registerType+businessKey], businessKey, createdAt, updatedAt',
        samples: 'id, shopId, sampleCode, sampleType, status, sampleDate, labReportDueDate, sec77LimitDate, createdAt, updatedAt',
        cases: 'id, shopId, sampleId, caseType, nextHearingDate, status, createdAt, updatedAt',
        templates: 'id, templateType, createdAt, updatedAt',
        registerRecords:
          '&id, &[registerType+businessKey], registerType, entityTable, entityId, shopId, contentHash, version, lastImportBatchId, updatedAt',
        importBatches:
          '&id, registerType, fileHash, fileName, importStatus, importedBy, importedAt',
        importStagingRecords:
          '&id, batchId, [batchId+classification], [batchId+resolution], businessKey, createdAt',
        recordChangeHistory:
          '&id, [registerType+businessKey], importBatchId, entityId, action, changedBy, changedAt',
        registerColumnMappings:
          '&id, &[registerType+headerSignature], registerType, updatedAt',
      })
      .upgrade(async (tx) => {
        const shops = (await tx.table('shops').toArray()) as FboShop[];
        const shopMap = new Map(shops.map((s) => [s.id, s]));
        const inspections = (await tx.table('inspections').toArray()) as InspectionRecord[];
        const regByKey = new Map<string, RegisterRecordEntity>();
        const insUpdates: InspectionRecord[] = [];

        for (const ins of inspections) {
          if (ins.source !== 'excel_register' && ins.source !== 'combined') continue;
          const shop = shopMap.get(ins.shopId);
          const canonical = buildCanonicalFromEntities(ins, shop);
          const resolved = resolveImprovementBusinessKey({
            explicitRef: ins.foscorisRefId || ins.noticeRefNo,
            canonical,
          });
          if (!resolved.businessKey) continue;

          const contentHash = computeBusinessContentHash(canonical);
          const mapKey = `improvement_register::${resolved.businessKey}`;
          const prev = regByKey.get(mapKey);

          // Deduplicate safely if pre-v4 uploads already left duplicate rows for the same businessKey
          if (!prev || ins.updatedAt >= prev.updatedAt) {
            regByKey.set(mapKey, {
              id: prev?.id || `reg_${ins.id}`,
              registerType: 'improvement_register',
              businessKey: resolved.businessKey,
              keyTier: resolved.keyTier,
              entityTable: 'inspections',
              entityId: ins.id,
              shopId: ins.shopId,
              businessData: canonical,
              contentHash,
              version: ins.version || 1,
              lastImportBatchId: ins.lastImportBatchId,
              createdAt: ins.createdAt,
              updatedAt: ins.updatedAt,
            });
          }

          if (ins.businessKey !== resolved.businessKey || !ins.registerType || !ins.contentHash) {
            insUpdates.push({
              ...ins,
              registerType: 'improvement_register',
              businessKey: resolved.businessKey,
              contentHash,
              version: ins.version || 1,
            });
          }
        }

        const dedupedRegs = Array.from(regByKey.values());
        if (dedupedRegs.length > 0) {
          await tx.table('registerRecords').bulkPut(dedupedRegs);
        }
        if (insUpdates.length > 0) {
          await tx.table('inspections').bulkPut(insUpdates);
        }
      });

    this.version(5)
      .stores({
        profile: 'id',
        shops: 'id, shopName, fssaiNo, wardArea, noticeStatus, assignedFsoName, taggedToFsoName, businessKey, createdAt, updatedAt',
        files: 'id, shopId, linkedEntityType, linkedEntityId, docCategory, fileName, sha256Hash, createdAt',
        inspections:
          'id, shopId, visitDate, outcome, source, assignedFsoName, taggedToFsoName, closedOnFoscos, noticeDueDate, reinspectionDueDate, [registerType+businessKey], businessKey, createdAt, updatedAt',
        samples: 'id, shopId, sampleCode, sampleType, status, sampleDate, labReportDueDate, sec77LimitDate, createdAt, updatedAt',
        cases: 'id, shopId, sampleId, caseType, nextHearingDate, status, createdAt, updatedAt',
        templates: 'id, templateType, createdAt, updatedAt',
        registerRecords:
          '&id, &[registerType+businessKey], registerType, entityTable, entityId, shopId, contentHash, version, lastImportBatchId, updatedAt',
        importBatches:
          '&id, registerType, fileHash, fileName, importStatus, importedBy, importedAt',
        importStagingRecords:
          '&id, batchId, [batchId+classification], [batchId+resolution], businessKey, createdAt',
        recordChangeHistory:
          '&id, [registerType+businessKey], importBatchId, entityId, action, changedBy, changedAt',
        registerColumnMappings:
          '&id, &[registerType+headerSignature], registerType, updatedAt',
      })
      .upgrade(async (tx) => {
        const shops = (await tx.table('shops').toArray()) as FboShop[];
        const shopMap = new Map(shops.map((s) => [s.id, s]));
        const existingRegs = (await tx.table('registerRecords').toArray()) as RegisterRecordEntity[];
        const existingRegByEntity = new Map(existingRegs.map((r) => [r.entityId, r]));
        const preservedOtherRegs = existingRegs.filter((r) => r.entityTable !== 'inspections');

        const inspections = (await tx.table('inspections').toArray()) as InspectionRecord[];
        const regByKey = new Map<string, RegisterRecordEntity>();
        const insUpdates: InspectionRecord[] = [];

        for (const ins of inspections) {
          if (ins.source !== 'excel_register' && ins.source !== 'combined') continue;
          const cleanedIns: InspectionRecord = {
            ...ins,
            replyInwardRef: normalizeBlankSentinel(ins.replyInwardRef),
            followupDatesText: normalizeBlankSentinel(ins.followupDatesText),
            followupRecommendation: normalizeBlankSentinel(ins.followupRecommendation),
            hearingOrder: normalizeBlankSentinel(ins.hearingOrder),
            postInspectionDate: normalizeBlankSentinel(ins.postInspectionDate),
            postRecommendation: normalizeBlankSentinel(ins.postRecommendation),
            suspensionStatus: normalizeBlankSentinel(ins.suspensionStatus),
            appealStatus: normalizeBlankSentinel(ins.appealStatus),
            finalRemark: normalizeBlankSentinel(ins.finalRemark),
          };

          const shop = shopMap.get(cleanedIns.shopId);
          const canonical = buildCanonicalFromEntities(cleanedIns, shop);
          const resolved = resolveImprovementBusinessKey({
            explicitRef: cleanedIns.foscorisRefId || cleanedIns.noticeRefNo,
            canonical,
          });
          if (!resolved.businessKey) {
            insUpdates.push(cleanedIns);
            continue;
          }

          const contentHash = computeBusinessContentHash(canonical);
          const mapKey = `improvement_register::${resolved.businessKey}`;
          const prev = regByKey.get(mapKey);
          const oldReg = existingRegByEntity.get(cleanedIns.id);

          if (!prev || cleanedIns.updatedAt >= prev.updatedAt) {
            regByKey.set(mapKey, {
              id: oldReg?.id || prev?.id || `reg_${cleanedIns.id}`,
              registerType: 'improvement_register',
              businessKey: resolved.businessKey,
              keyTier: resolved.keyTier,
              entityTable: 'inspections',
              entityId: cleanedIns.id,
              shopId: cleanedIns.shopId,
              businessData: canonical,
              contentHash,
              version: oldReg?.version || cleanedIns.version || 1,
              lastImportBatchId: oldReg?.lastImportBatchId || cleanedIns.lastImportBatchId,
              createdAt: oldReg?.createdAt || cleanedIns.createdAt,
              updatedAt: cleanedIns.updatedAt,
            });
          }

          insUpdates.push({
            ...cleanedIns,
            registerType: 'improvement_register',
            businessKey: resolved.businessKey,
            contentHash,
            version: oldReg?.version || cleanedIns.version || 1,
          });
        }

        await tx.table('registerRecords').clear();
        const nextRegs = [...preservedOtherRegs, ...Array.from(regByKey.values())];
        if (nextRegs.length > 0) {
          await tx.table('registerRecords').bulkPut(nextRegs);
        }
        if (insUpdates.length > 0) {
          await tx.table('inspections').bulkPut(insUpdates);
        }

        // Supersede un-executed v4 draft batches so users re-analyze cleanly with v5 keys
        const batches = (await tx.table('importBatches').toArray()) as ImportBatchRecord[];
        const staleDrafts = batches
          .filter((b) => b.importStatus === 'analyzed' || b.importStatus === 'executing')
          .map((b) => ({
            ...b,
            importStatus: 'failed' as const,
            errorMessage: 'Superseded by v5 Smart Key & blank-sentinel upgrade — please re-analyze file.',
          }));
        if (staleDrafts.length > 0) {
          await tx.table('importBatches').bulkPut(staleDrafts);
        }
      });
  }
}

export const db = new FsoAssistantDB();

if (typeof window !== 'undefined') {
  db.on('ready', () => {
    void requestPersistentStorage();
  });
}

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
  const match = String(baseIso || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return '';
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d) || m < 1 || m > 12 || d < 1 || d > 31) {
    return '';
  }
  const dt = new Date(y, m - 1, d);
  if (Number.isNaN(dt.getTime())) return '';
  dt.setDate(dt.getDate() + (Number.isFinite(days) ? days : 0));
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

export async function getFileBlob(fileId: string): Promise<Blob | null> {
  const rec = await db.files.get(fileId);
  return rec?.blob || null;
}

export async function getStorageSummary(): Promise<{
  totalFileBytes: number;
  fileCount: number;
  shopCount: number;
  quotaBytes?: number;
  usageBytes?: number;
}> {
  let totalFileBytes = 0;
  let fileCount = 0;
  const [, shopCount] = await Promise.all([
    db.files.each((f) => {
      totalFileBytes += f.sizeBytes || 0;
      fileCount++;
    }),
    db.shops.count(),
  ]);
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
  return { totalFileBytes, fileCount, shopCount, quotaBytes, usageBytes };
}
