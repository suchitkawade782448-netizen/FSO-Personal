import { db } from '@/lib/db';
import type { RegisterType } from './types';

export interface MasterResetPreviewCounts {
  excelRegisterRows: number;
  manualRows: number;
  smartSyncKeys: number;
  importBatches: number;
  stagingRows: number;
  changeHistoryEntries: number;
  archivedExcelFiles: number;
  autoCreatedEmptyShops: number;
  protectedShopsKept: number;
  protectedSamplesCount: number;
  protectedCasesCount: number;
  protectedDocsCount: number;
}

export interface MasterResetOptions {
  registerType?: RegisterType;
  includeManualRows?: boolean;
  deleteArchivedExcelFiles?: boolean;
  pruneEmptyAutoCreatedShops?: boolean;
  clearSavedColumnMappings?: boolean;
}

export interface MasterResetResult {
  deletedInspections: number;
  deletedRegisterKeys: number;
  deletedBatches: number;
  deletedStagingRows: number;
  deletedHistoryEntries: number;
  deletedExcelFiles: number;
  deletedEmptyShops: number;
  preservedShops: number;
  clearedMappings: number;
}

function isExcelOrCombinedSource(source?: string): boolean {
  return source === 'excel_register' || source === 'combined';
}

function computeResetSets(params: {
  allInspections: { id: string; shopId: string; source?: string }[];
  allShops: { id: string }[];
  allSamples: { shopId: string }[];
  allCases: { shopId: string }[];
  allFiles: { id: string; shopId: string | null; docCategory?: string }[];
  includeManualRows: boolean;
  deleteArchivedExcelFiles: boolean;
}) {
  const targetInspectionIds = new Set<string>();
  const keptInspectionShopIds = new Set<string>();

  for (const ins of params.allInspections) {
    const isTarget = params.includeManualRows ? true : isExcelOrCombinedSource(ins.source);
    if (isTarget) {
      targetInspectionIds.add(ins.id);
    } else if (ins.shopId) {
      keptInspectionShopIds.add(ins.shopId);
    }
  }

  const targetExcelFileIds = new Set<string>();
  const protectedFileShopIds = new Set<string>();
  let protectedDocsCount = 0;

  for (const f of params.allFiles) {
    const isExcelArchive = f.docCategory === 'excel_register';
    if (isExcelArchive && params.deleteArchivedExcelFiles) {
      targetExcelFileIds.add(f.id);
    } else {
      if (!isExcelArchive) protectedDocsCount++;
      if (f.shopId) protectedFileShopIds.add(f.shopId);
    }
  }

  const sampleShopIds = new Set(params.allSamples.map((s) => s.shopId).filter(Boolean));
  const caseShopIds = new Set(params.allCases.map((c) => c.shopId).filter(Boolean));

  const emptyShopIdsToDelete: string[] = [];
  let protectedShopsKept = 0;

  for (const s of params.allShops) {
    const hasKeptWork =
      keptInspectionShopIds.has(s.id) ||
      sampleShopIds.has(s.id) ||
      caseShopIds.has(s.id) ||
      protectedFileShopIds.has(s.id);
    if (hasKeptWork) {
      protectedShopsKept++;
    } else {
      emptyShopIdsToDelete.push(s.id);
    }
  }

  return {
    targetInspectionIds,
    keptInspectionShopIds,
    targetExcelFileIds,
    emptyShopIdsToDelete,
    protectedShopsKept,
    protectedDocsCount,
  };
}

/**
 * Computes exact live counts of what Master Delete will remove vs keep safe
 * before the officer confirms the reset.
 */
export async function getImprovementRegisterResetPreview(
  options?: MasterResetOptions
): Promise<MasterResetPreviewCounts> {
  const registerType: RegisterType = options?.registerType || 'improvement_register';
  const includeManualRows = options?.includeManualRows ?? true;
  const deleteArchivedExcelFiles = options?.deleteArchivedExcelFiles ?? true;

  const [
    allInspections,
    allShops,
    allSamples,
    allCases,
    allFiles,
    regRecordsCount,
    batches,
    historyCount,
  ] = await Promise.all([
    db.inspections.toArray(),
    db.shops.toArray(),
    db.samples.toArray(),
    db.cases.toArray(),
    db.files.toArray(),
    db.registerRecords.where('registerType').equals(registerType).count(),
    db.importBatches.where('registerType').equals(registerType).toArray(),
    db.recordChangeHistory.where('[registerType+businessKey]').between([registerType, ''], [registerType, '\uffff']).count().catch(() => db.recordChangeHistory.count()),
  ]);

  let excelRegisterRows = 0;
  let manualRows = 0;
  for (const ins of allInspections) {
    if (isExcelOrCombinedSource(ins.source)) excelRegisterRows++;
    else manualRows++;
  }

  const batchIds = batches.map((b) => b.id);
  const stagingRows =
    batchIds.length > 0
      ? await db.importStagingRecords.where('batchId').anyOf(batchIds).count()
      : 0;

  const sets = computeResetSets({
    allInspections,
    allShops,
    allSamples,
    allCases,
    allFiles,
    includeManualRows,
    deleteArchivedExcelFiles,
  });

  return {
    excelRegisterRows,
    manualRows,
    smartSyncKeys: regRecordsCount,
    importBatches: batches.length,
    stagingRows,
    changeHistoryEntries: historyCount,
    archivedExcelFiles: sets.targetExcelFileIds.size,
    autoCreatedEmptyShops: options?.pruneEmptyAutoCreatedShops === false ? 0 : sets.emptyShopIdsToDelete.length,
    protectedShopsKept: sets.protectedShopsKept,
    protectedSamplesCount: allSamples.length,
    protectedCasesCount: allCases.length,
    protectedDocsCount: sets.protectedDocsCount,
  };
}

/**
 * Atomically deletes Improvement Register rows, Smart Sync keys, staging drafts,
 * history, and archived Excel blobs while preserving protected Food Samples,
 * Legal Cases, and non-Excel Shop documents.
 */
export async function masterDeleteImprovementRegister(
  options?: MasterResetOptions
): Promise<MasterResetResult> {
  const registerType: RegisterType = options?.registerType || 'improvement_register';
  const includeManualRows = options?.includeManualRows ?? true;
  const deleteArchivedExcelFiles = options?.deleteArchivedExcelFiles ?? true;
  const pruneEmptyAutoCreatedShops = options?.pruneEmptyAutoCreatedShops ?? true;
  const clearSavedColumnMappings = options?.clearSavedColumnMappings ?? false;

  let res: MasterResetResult = {
    deletedInspections: 0,
    deletedRegisterKeys: 0,
    deletedBatches: 0,
    deletedStagingRows: 0,
    deletedHistoryEntries: 0,
    deletedExcelFiles: 0,
    deletedEmptyShops: 0,
    preservedShops: 0,
    clearedMappings: 0,
  };

  await db.transaction(
    'rw',
    [
      db.shops,
      db.inspections,
      db.samples,
      db.cases,
      db.files,
      db.registerRecords,
      db.importBatches,
      db.importStagingRecords,
      db.recordChangeHistory,
      db.registerColumnMappings,
    ],
    async () => {
      const [allInspections, allShops, allSamples, allCases, allFiles, regRecords, batches, historyRows] =
        await Promise.all([
          db.inspections.toArray(),
          db.shops.toArray(),
          db.samples.toArray(),
          db.cases.toArray(),
          db.files.toArray(),
          db.registerRecords.where('registerType').equals(registerType).toArray(),
          db.importBatches.where('registerType').equals(registerType).toArray(),
          db.recordChangeHistory.toArray(),
        ]);

      const sets = computeResetSets({
        allInspections,
        allShops,
        allSamples,
        allCases,
        allFiles,
        includeManualRows,
        deleteArchivedExcelFiles,
      });

      const inspIdsToDelete = Array.from(sets.targetInspectionIds);
      if (inspIdsToDelete.length > 0) {
        await db.inspections.bulkDelete(inspIdsToDelete);
      }

      // Remove registerRecords matching deleted inspections (or all for this registerType when full wipe)
      const regIdsToDelete = regRecords
        .filter((r) => includeManualRows || r.entityTable !== 'inspections' || sets.targetInspectionIds.has(r.entityId))
        .map((r) => r.id);
      if (regIdsToDelete.length > 0) {
        await db.registerRecords.bulkDelete(regIdsToDelete);
      }

      const batchIds = batches.map((b) => b.id);
      let deletedStagingRows = 0;
      if (batchIds.length > 0) {
        const staging = await db.importStagingRecords.where('batchId').anyOf(batchIds).toArray();
        if (staging.length > 0) {
          await db.importStagingRecords.bulkDelete(staging.map((s) => s.id));
          deletedStagingRows = staging.length;
        }
        await db.importBatches.bulkDelete(batchIds);
      }

      const historyIds = historyRows
        .filter((h) => h.registerType === registerType)
        .filter((h) => includeManualRows || !h.entityId || sets.targetInspectionIds.has(h.entityId))
        .map((h) => h.id);
      if (historyIds.length > 0) {
        await db.recordChangeHistory.bulkDelete(historyIds);
      }

      const fileIdsToDelete = Array.from(sets.targetExcelFileIds);
      if (fileIdsToDelete.length > 0) {
        await db.files.bulkDelete(fileIdsToDelete);
      }

      let deletedEmptyShops = 0;
      if (pruneEmptyAutoCreatedShops && sets.emptyShopIdsToDelete.length > 0) {
        await db.shops.bulkDelete(sets.emptyShopIdsToDelete);
        deletedEmptyShops = sets.emptyShopIdsToDelete.length;
      }

      let clearedMappings = 0;
      if (clearSavedColumnMappings) {
        const mappings = await db.registerColumnMappings
          .where('registerType')
          .equals(registerType)
          .toArray();
        if (mappings.length > 0) {
          await db.registerColumnMappings.bulkDelete(mappings.map((m) => m.id));
          clearedMappings = mappings.length;
        }
      }

      res = {
        deletedInspections: inspIdsToDelete.length,
        deletedRegisterKeys: regIdsToDelete.length,
        deletedBatches: batchIds.length,
        deletedStagingRows,
        deletedHistoryEntries: historyIds.length,
        deletedExcelFiles: fileIdsToDelete.length,
        deletedEmptyShops,
        preservedShops: sets.protectedShopsKept,
        clearedMappings,
      };
    }
  );

  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const ch = new BroadcastChannel('fso_import_sync');
      ch.postMessage({ type: 'register_master_reset', registerType, at: Date.now() });
      ch.close();
    } catch {
      // ignore
    }
  }

  return res;
}
