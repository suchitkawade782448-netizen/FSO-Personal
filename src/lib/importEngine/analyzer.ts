import { db, uid } from '@/lib/db';
import {
  analyzeWorkbookRowsCore,
  buildInitialImportBatchRecord,
  type CoreAnalysisOutput,
  type CoreAnalysisProgress,
} from './analyzerCore';
import {
  analyzeColumnMapping,
  buildMappingProfilePayload,
  computeHeaderSignature,
} from './columnMapper';
import { parseExcelWorkbookForImport } from './excelParser';
import { computeFieldLevelDiffs, resolveEffectiveMergedBusinessData } from './hashAndDiff';
import { getRegisterImportConfig } from './registry';
import type {
  ColumnMappingAnalysis,
  ImportBatchRecord,
  ImportStagingRecord,
  ParsedWorkbookAnalysis,
  RecordClassification,
  RegisterImportConfig,
  RegisterRecordEntity,
  RegisterType,
  StagingResolution,
} from './types';
import type {
  WorkerAnalyzeRequest,
  WorkerAnalyzeResponse,
} from '@/workers/importAnalyzer.worker';

export interface AnalyzeExcelUploadResult {
  batch: ImportBatchRecord;
  workbook: ParsedWorkbookAnalysis;
  mapping: ColumnMappingAnalysis;
  previousBatch?: ImportBatchRecord;
}

async function runAnalysisInWorkerOrFallback(
  req: WorkerAnalyzeRequest,
  onProgress?: (p: CoreAnalysisProgress) => void
): Promise<{
  workbook: ParsedWorkbookAnalysis;
  mapping: ColumnMappingAnalysis;
  output: CoreAnalysisOutput;
}> {
  if (typeof window !== 'undefined' && typeof Worker !== 'undefined') {
    try {
      return await new Promise((resolve, reject) => {
        const worker = new Worker(
          new URL('../../workers/importAnalyzer.worker.ts', import.meta.url),
          { type: 'module' }
        );
        const timer = window.setTimeout(() => {
          worker.terminate();
          reject(new Error('Worker timeout'));
        }, 45000);

        worker.onmessage = (ev: MessageEvent<WorkerAnalyzeResponse>) => {
          const msg = ev.data;
          if (!msg || msg.requestId !== req.requestId) return;
          if (msg.type === 'progress') {
            onProgress?.(msg.progress);
          } else if (msg.type === 'result') {
            window.clearTimeout(timer);
            worker.terminate();
            resolve({
              workbook: msg.workbook,
              mapping: msg.mapping,
              output: msg.output,
            });
          } else if (msg.type === 'error') {
            window.clearTimeout(timer);
            worker.terminate();
            const err = new Error(msg.errorMessage) as Error & { code?: string };
            err.code = msg.errorCode;
            reject(err);
          }
        };

        worker.onerror = () => {
          window.clearTimeout(timer);
          worker.terminate();
          reject(new Error('WORKER_INIT_FAILED'));
        };

        worker.postMessage(req);
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      // Re-throw genuine validation errors rather than retrying identically on main thread
      if (msg !== 'WORKER_INIT_FAILED' && msg !== 'Worker timeout') {
        throw err;
      }
    }
  }

  onProgress?.({ phase: 'parsing', percent: 15, message: 'Reading Excel worksheets...' });
  const parsed = await parseExcelWorkbookForImport({
    fileName: req.fileName,
    buffer: req.buffer,
    registerType: req.registerType,
    preferredSheetName: req.preferredSheetName,
    preferredHeaderRowIndex: req.preferredHeaderRowIndex,
  });

  const mapping = analyzeColumnMapping({
    registerType: req.registerType,
    sheetName: parsed.analysis.selectedSheetName,
    headerRowIndex: parsed.analysis.headerRowIndex,
    rawHeaders: parsed.analysis.rawHeaders,
    savedProfile: req.savedProfile,
    manualOverrides: req.manualOverrides,
  });

  const output = analyzeWorkbookRowsCore({
    batchId: req.batchId,
    workbook: parsed.analysis,
    mapping,
    existingRecords: req.existingRecords,
    allowClearAllBlanks: req.allowClearAllBlanks,
    onProgress,
  });

  return { workbook: parsed.analysis, mapping, output };
}

/**
 * Phase 1: Analyze uploaded .xlsx file, detect previous duplicate file hashes,
 * auto-map / check dynamic columns, compute 2-level diff against IndexedDB records,
 * and stage results into importBatches + importStagingRecords (production tables untouched).
 */
export async function analyzeExcelImportUpload(params: {
  fileName: string;
  buffer: ArrayBuffer;
  registerType?: RegisterType;
  preferredSheetName?: string;
  preferredHeaderRowIndex?: number;
  manualOverrides?: Record<number, string | null>;
  saveMappingProfile?: boolean;
  allowClearAllBlanks?: boolean;
  importedBy?: string;
  onProgress?: (p: CoreAnalysisProgress) => void;
}): Promise<AnalyzeExcelUploadResult> {
  const registerType: RegisterType = params.registerType || 'improvement_register';
  const batchId = uid('batch');

  // Load baseline state in minimal bulk IndexedDB queries (no per-row DB calls!)
  const existingRecords = await db.registerRecords
    .where('registerType')
    .equals(registerType)
    .toArray();

  const profiles = await db.registerColumnMappings
    .where('registerType')
    .equals(registerType)
    .toArray();

  // Compute workbook cleanly and check saved headerSignature profile after parse
  const { workbook, mapping, output } = await runAnalysisInWorkerOrFallback(
    {
      requestId: uid('req'),
      batchId,
      fileName: params.fileName,
      buffer: params.buffer,
      registerType,
      preferredSheetName: params.preferredSheetName,
      preferredHeaderRowIndex: params.preferredHeaderRowIndex,
      manualOverrides: params.manualOverrides,
      savedProfile: null,
      existingRecords,
      allowClearAllBlanks: params.allowClearAllBlanks,
    },
    params.onProgress
  );

  // If a saved mapping profile exists for this exact headerSignature and no manual overrides were passed, apply it seamlessly
  const sig = computeHeaderSignature(workbook.rawHeaders);
  const savedProfile = profiles.find((p) => p.headerSignature === sig);
  let finalMapping = mapping;
  let finalOutput = output;

  if (savedProfile && !params.manualOverrides) {
    finalMapping = analyzeColumnMapping({
      registerType,
      sheetName: workbook.selectedSheetName,
      headerRowIndex: workbook.headerRowIndex,
      rawHeaders: workbook.rawHeaders,
      savedProfile,
    });
    finalOutput = analyzeWorkbookRowsCore({
      batchId,
      workbook,
      mapping: finalMapping,
      existingRecords,
      allowClearAllBlanks: params.allowClearAllBlanks,
    });
  }

  // Check file-level duplicate batch (by SHA-256 of raw file bytes)
  const priorBatches = await db.importBatches
    .where('fileHash')
    .equals(workbook.fileHash)
    .toArray();
  const previousBatch = priorBatches
    .filter((b) => b.importStatus !== 'failed')
    .sort((a, b) => b.importedAt - a.importedAt)[0];

  const batch = buildInitialImportBatchRecord({
    batchId,
    workbook,
    mapping: finalMapping,
    counts: finalOutput.batchCounts,
    importedBy: params.importedBy || 'Officer',
    previousBatch,
  });

  await db.transaction(
    'rw',
    [db.importBatches, db.importStagingRecords, db.registerColumnMappings],
    async () => {
      await db.importBatches.put(batch);
      if (finalOutput.stagingRecords.length > 0) {
        await db.importStagingRecords.bulkPut(finalOutput.stagingRecords);
      }
      if (params.saveMappingProfile && !finalMapping.requiresConfirmation) {
        const payload = buildMappingProfilePayload({
          analysis: finalMapping,
          confirmedBy: batch.importedBy,
        });
        const now = Date.now();
        await db.registerColumnMappings.put({
          id: savedProfile?.id || `map_${registerType}_${payload.headerSignature.slice(0, 12)}`,
          ...payload,
          createdAt: savedProfile?.createdAt || now,
          updatedAt: now,
        });
      }
    }
  );

  return {
    batch,
    workbook,
    mapping: finalMapping,
    previousBatch,
  };
}

export async function queryBatchStagingPage(params: {
  batchId: string;
  category: 'all' | RecordClassification | 'review_later';
  search?: string;
  page?: number;
  pageSize?: number;
}): Promise<{
  items: ImportStagingRecord[];
  totalFiltered: number;
  page: number;
  totalPages: number;
}> {
  const pageSize = Math.max(1, params.pageSize || 25);
  const q = (params.search || '').trim().toLowerCase();

  let rows: ImportStagingRecord[];
  if (params.category === 'all') {
    rows = await db.importStagingRecords.where('batchId').equals(params.batchId).toArray();
  } else if (params.category === 'review_later') {
    rows = await db.importStagingRecords
      .where('[batchId+resolution]')
      .equals([params.batchId, 'review_later'])
      .toArray();
  } else {
    rows = await db.importStagingRecords
      .where('[batchId+classification]')
      .equals([params.batchId, params.category])
      .toArray();
  }

  rows.sort((a, b) => a.rowNumber - b.rowNumber);

  const filtered = q
    ? rows.filter(
        (r) =>
          r.displayTitle.toLowerCase().includes(q) ||
          r.businessKey.toLowerCase().includes(q) ||
          r.fsoName.toLowerCase().includes(q) ||
          r.incomingData.fssaiNo.toLowerCase().includes(q) ||
          r.validationErrors.some((e) => e.toLowerCase().includes(q))
      )
    : rows;

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(Math.max(1, params.page || 1), totalPages);
  const start = (safePage - 1) * pageSize;

  return {
    items: filtered.slice(start, start + pageSize),
    totalFiltered: filtered.length,
    page: safePage,
    totalPages,
  };
}

function rebuildPresenceMap(row: ImportStagingRecord): Record<string, 'present' | 'blank_cell' | 'missing_column'> {
  if (row.presenceMap) return row.presenceMap;
  const fallback: Record<string, 'present' | 'blank_cell' | 'missing_column'> = {};
  for (const [k, v] of Object.entries(row.incomingRaw || {})) {
    fallback[k] = v?.trim() ? 'present' : 'blank_cell';
  }
  return fallback;
}

export async function setStagingRowResolution(params: {
  batchId: string;
  stagingId: string;
  resolution: StagingResolution;
  clearApprovedFields?: string[];
}): Promise<void> {
  const row = await db.importStagingRecords.get(params.stagingId);
  if (!row || row.batchId !== params.batchId) return;

  let nextFields = row.changedFields;
  let nextBlankPreserved = row.blankPreservedFields;
  let nextHash = row.incomingContentHash;

  if (params.clearApprovedFields && row.existingData) {
    const presenceFromDiff = rebuildPresenceMap(row);
    const mergeRes = resolveEffectiveMergedBusinessData({
      existing: row.existingData,
      incoming: row.incomingData,
      presenceMap: presenceFromDiff,
      clearApprovedFields: params.clearApprovedFields,
    });
    const diffRes = computeFieldLevelDiffs({
      existing: row.existingData,
      effectiveMerged: mergeRes.merged,
      incoming: row.incomingData,
      presenceMap: presenceFromDiff,
      blankPreservedFields: mergeRes.blankPreservedFields,
    });
    nextFields = diffRes.diffs;
    nextBlankPreserved = mergeRes.blankPreservedFields;
    nextHash = diffRes.effectiveMergedHash;
  }

  await db.importStagingRecords.update(params.stagingId, {
    resolution: params.resolution,
    clearApprovedFields: params.clearApprovedFields ?? row.clearApprovedFields,
    changedFields: nextFields,
    blankPreservedFields: nextBlankPreserved,
    incomingContentHash: nextHash,
  });
}

export async function bulkSetModifiedResolution(
  batchId: string,
  resolution: 'accept_incoming' | 'keep_existing' | 'review_later'
): Promise<number> {
  const modified = await db.importStagingRecords
    .where('[batchId+classification]')
    .equals([batchId, 'MODIFIED_RECORD'])
    .toArray();
  if (modified.length === 0) return 0;

  await db.transaction('rw', db.importStagingRecords, async () => {
    await db.importStagingRecords.bulkPut(
      modified.map((m) => ({
        ...m,
        resolution,
      }))
    );
  });
  return modified.length;
}

/**
 * Resolves a Tier-3 Date-Drift Candidate so an unmatched row (e.g., officer corrected Inspection Date
 * from 10-12-2026 to 11-12-2026) links cleanly to the existing DB record as a MODIFIED_RECORD
 * instead of inserting a duplicate.
 */
export async function relinkStagingRowToCandidate(
  batchId: string,
  stagingId: string
): Promise<ImportStagingRecord | null> {
  const row = await db.importStagingRecords.get(stagingId);
  if (!row || row.batchId !== batchId || !row.probableRelinkCandidate) return null;

  const existing = await db.registerRecords.get(row.probableRelinkCandidate.existingRecordId);
  if (!existing) return null;

  const presenceFromIncoming = rebuildPresenceMap(row);
  const mergeRes = resolveEffectiveMergedBusinessData({
    existing: existing.businessData,
    incoming: row.incomingData,
    presenceMap: presenceFromIncoming,
    clearApprovedFields: row.clearApprovedFields,
  });
  const diffRes = computeFieldLevelDiffs({
    existing: existing.businessData,
    effectiveMerged: mergeRes.merged,
    incoming: row.incomingData,
    presenceMap: presenceFromIncoming,
    blankPreservedFields: mergeRes.blankPreservedFields,
  });

  const updated: ImportStagingRecord = {
    ...row,
    businessKey: existing.businessKey,
    keyTier: 'relinked_date_drift',
    classification: 'MODIFIED_RECORD',
    resolution: 'accept_incoming',
    existingData: existing.businessData,
    existingRecordId: existing.id,
    existingEntityId: existing.entityId,
    existingShopId: existing.shopId,
    existingContentHash: existing.contentHash,
    incomingContentHash: diffRes.effectiveMergedHash,
    expectedVersion: existing.version,
    changedFields: diffRes.diffs,
    blankPreservedFields: mergeRes.blankPreservedFields,
    warnings: row.warnings.concat('Re-linked via Inspection Date correction match'),
  };

  await db.importStagingRecords.put(updated);
  return updated;
}

export async function revalidateStaleConflictsForBatch(batchId: string): Promise<ImportBatchRecord | null> {
  const batch = await db.importBatches.get(batchId);
  if (!batch) return null;

  const cfg = getRegisterImportConfig(batch.registerType);
  const allStaging = await db.importStagingRecords.where('batchId').equals(batchId).toArray();
  const liveRegs = await db.registerRecords.where('registerType').equals(batch.registerType).toArray();
  const liveByKey = new Map(liveRegs.map((r) => [r.businessKey, r]));

  const refreshed = allStaging.map((row) => {
    if (row.classification === 'INVALID_RECORD' || row.classification === 'DUPLICATE_IN_UPLOAD') {
      return row;
    }
    const nextRow = classifyRowAgainstExistingRecord({
      row,
      live: liveByKey.get(row.businessKey),
      updatePolicy: cfg.updatePolicy,
    });
    if (nextRow.classification === 'MODIFIED_RECORD' && row.resolution === 'conflict_stale') {
      return { ...nextRow, resolution: 'pending' as const };
    }
    return nextRow;
  });

  const nextBatch: ImportBatchRecord = {
    ...recalculateBatchCountersFromStaging(batch, refreshed),
    importStatus: 'analyzed',
    errorMessage: undefined,
  };

  await db.transaction('rw', [db.importBatches, db.importStagingRecords], async () => {
    await db.importBatches.put(nextBatch);
    await db.importStagingRecords.bulkPut(refreshed);
  });

  return nextBatch;
}

function classifyRowAgainstExistingRecord(params: {
  row: ImportStagingRecord;
  live?: RegisterRecordEntity;
  updatePolicy: RegisterImportConfig['updatePolicy'];
}): ImportStagingRecord {
  if (!params.live) {
    return {
      ...params.row,
      classification: 'NEW_RECORD',
      resolution: 'insert',
      collidingRowNumbers: undefined,
      duplicateDropped: undefined,
      existingData: undefined,
      existingRecordId: undefined,
      existingEntityId: undefined,
      existingShopId: undefined,
      existingContentHash: undefined,
      expectedVersion: undefined,
      changedFields: [],
    };
  }

  const presenceMap = rebuildPresenceMap(params.row);
  const mergeRes = resolveEffectiveMergedBusinessData({
    existing: params.live.businessData,
    incoming: params.row.incomingData,
    presenceMap,
    clearApprovedFields: params.row.clearApprovedFields,
  });
  const diffRes = computeFieldLevelDiffs({
    existing: params.live.businessData,
    effectiveMerged: mergeRes.merged,
    incoming: params.row.incomingData,
    presenceMap,
    blankPreservedFields: mergeRes.blankPreservedFields,
  });

  if (!diffRes.hasAnyBusinessChange) {
    return {
      ...params.row,
      classification: 'UNCHANGED_RECORD',
      resolution: 'skip_unchanged',
      collidingRowNumbers: undefined,
      duplicateDropped: undefined,
      existingData: params.live.businessData,
      existingRecordId: params.live.id,
      existingEntityId: params.live.entityId,
      existingShopId: params.live.shopId,
      existingContentHash: params.live.contentHash,
      incomingContentHash: diffRes.effectiveMergedHash,
      expectedVersion: params.live.version,
      changedFields: diffRes.diffs,
      blankPreservedFields: mergeRes.blankPreservedFields,
    };
  }

  const preservedDecision =
    params.row.resolution === 'accept_incoming' ||
    params.row.resolution === 'keep_existing' ||
    params.row.resolution === 'review_later'
      ? params.row.resolution
      : 'pending';

  return {
    ...params.row,
    classification: 'MODIFIED_RECORD',
    resolution: params.updatePolicy === 'require_approval' ? preservedDecision : 'accept_incoming',
    collidingRowNumbers: undefined,
    duplicateDropped: undefined,
    existingData: params.live.businessData,
    existingRecordId: params.live.id,
    existingEntityId: params.live.entityId,
    existingShopId: params.live.shopId,
    existingContentHash: params.live.contentHash,
    incomingContentHash: diffRes.effectiveMergedHash,
    expectedVersion: params.live.version,
    changedFields: diffRes.diffs,
    blankPreservedFields: mergeRes.blankPreservedFields,
  };
}

function recalculateBatchCountersFromStaging(
  batch: ImportBatchRecord,
  allStaging: ImportStagingRecord[]
): ImportBatchRecord {
  let newRows = 0;
  let unchangedRows = 0;
  let modifiedRows = 0;
  let duplicateRows = 0;
  let invalidRows = 0;
  let reviewRequiredRows = 0;
  let conflictCount = 0;

  for (const r of allStaging) {
    if (r.classification === 'NEW_RECORD') newRows++;
    else if (r.classification === 'UNCHANGED_RECORD') unchangedRows++;
    else if (r.classification === 'MODIFIED_RECORD') {
      modifiedRows++;
      if (r.resolution === 'pending' || r.resolution === 'review_later') {
        reviewRequiredRows++;
      }
    } else if (r.classification === 'DUPLICATE_IN_UPLOAD') {
      duplicateRows++;
      if (!r.duplicateDropped) reviewRequiredRows++;
    } else if (r.classification === 'INVALID_RECORD') {
      invalidRows++;
    } else if (r.classification === 'CONFLICT_STALE') {
      conflictCount++;
      reviewRequiredRows++;
    }
  }

  return {
    ...batch,
    newRows,
    unchangedRows,
    modifiedRows,
    duplicateRows,
    invalidRows,
    reviewRequiredRows,
    conflictCount,
  };
}

function getDuplicateGroupSiblings(
  allStaging: ImportStagingRecord[],
  target: ImportStagingRecord
): ImportStagingRecord[] {
  if (target.duplicateGroupKey) {
    return allStaging
      .filter((r) => r.duplicateGroupKey === target.duplicateGroupKey)
      .sort((a, b) => a.rowNumber - b.rowNumber);
  }
  return allStaging
    .filter((r) => r.classification === 'DUPLICATE_IN_UPLOAD' && r.businessKey === target.businessKey)
    .sort((a, b) => a.rowNumber - b.rowNumber);
}

/**
 * User clicks "Keep This & Add" on one copy inside a duplicate group:
 * promotes the selected copy against live DB (`NEW_RECORD` / `UNCHANGED` / `MODIFIED`)
 * and marks all extra sibling copies as skipped (`duplicateDropped: true`).
 */
export async function keepSingleDuplicateCopy(params: {
  batchId: string;
  keepStagingId: string;
}): Promise<ImportBatchRecord | null> {
  const batch = await db.importBatches.get(params.batchId);
  if (!batch) return null;

  const allStaging = await db.importStagingRecords.where('batchId').equals(params.batchId).toArray();
  const target = allStaging.find((r) => r.id === params.keepStagingId);
  if (!target) return batch;

  const groupRows = getDuplicateGroupSiblings(allStaging, target);
  const cfg = getRegisterImportConfig(batch.registerType);
  const live = await db.registerRecords
    .where('[registerType+businessKey]')
    .equals([batch.registerType, target.businessKey])
    .first();

  const droppedNumbers = groupRows.filter((r) => r.id !== target.id).map((r) => r.rowNumber);
  const promotedBase = classifyRowAgainstExistingRecord({
    row: target,
    live,
    updatePolicy: cfg.updatePolicy,
  });
  const promoted: ImportStagingRecord = {
    ...promotedBase,
    warnings: promotedBase.warnings
      .filter((w) => !w.startsWith('Kept single copy') && !w.startsWith('Duplicate copy deleted'))
      .concat(
        droppedNumbers.length > 0
          ? `Kept single copy — deleted duplicate Row #${droppedNumbers.join(', #')} from sync.`
          : []
      ),
  };

  const updates: ImportStagingRecord[] = [promoted];
  for (const sib of groupRows) {
    if (sib.id === target.id) continue;
    updates.push({
      ...sib,
      classification: 'DUPLICATE_IN_UPLOAD',
      resolution: 'blocked_duplicate',
      duplicateDropped: true,
      collidingRowNumbers: [target.rowNumber],
      warnings: sib.warnings
        .filter((w) => !w.startsWith('Kept single copy') && !w.startsWith('Duplicate copy deleted'))
        .concat(`Duplicate copy deleted — keeping Row #${target.rowNumber}.`),
    });
  }

  const updateMap = new Map(updates.map((u) => [u.id, u]));
  const mergedStaging = allStaging.map((r) => updateMap.get(r.id) || r);
  const nextBatch = recalculateBatchCountersFromStaging(batch, mergedStaging);

  await db.transaction('rw', [db.importBatches, db.importStagingRecords], async () => {
    await db.importStagingRecords.bulkPut(updates);
    await db.importBatches.put(nextBatch);
  });

  return nextBatch;
}

/**
 * User clicks "Delete Copy" on a duplicate row: discards that copy from the import
 * and, if only 1 sibling copy remains, automatically promotes that sole remaining copy.
 */
export async function deleteDuplicateStagingCopy(params: {
  batchId: string;
  dropStagingId: string;
}): Promise<ImportBatchRecord | null> {
  const batch = await db.importBatches.get(params.batchId);
  if (!batch) return null;

  const allStaging = await db.importStagingRecords.where('batchId').equals(params.batchId).toArray();
  const target = allStaging.find((r) => r.id === params.dropStagingId);
  if (!target) return batch;

  const groupRows = getDuplicateGroupSiblings(allStaging, target);
  const remainingActive = groupRows.filter((r) => r.id !== target.id && !r.duplicateDropped);

  if (remainingActive.length === 1) {
    return keepSingleDuplicateCopy({
      batchId: params.batchId,
      keepStagingId: remainingActive[0].id,
    });
  }

  const remainingNums = remainingActive.map((r) => r.rowNumber);
  const updates: ImportStagingRecord[] = [
    {
      ...target,
      classification: 'DUPLICATE_IN_UPLOAD',
      resolution: 'blocked_duplicate',
      duplicateDropped: true,
      collidingRowNumbers: remainingNums,
      warnings: target.warnings
        .filter((w) => !w.startsWith('Duplicate copy deleted'))
        .concat('Duplicate copy deleted from sync.'),
    },
    ...remainingActive.map((r) => ({
      ...r,
      collidingRowNumbers: remainingNums,
    })),
  ];

  const updateMap = new Map(updates.map((u) => [u.id, u]));
  const mergedStaging = allStaging.map((r) => updateMap.get(r.id) || r);
  const nextBatch = recalculateBatchCountersFromStaging(batch, mergedStaging);

  await db.transaction('rw', [db.importBatches, db.importStagingRecords], async () => {
    await db.importStagingRecords.bulkPut(updates);
    await db.importBatches.put(nextBatch);
  });

  return nextBatch;
}

/**
 * Restores a resolved duplicate group back to unresolved review state ("Undo Delete").
 */
export async function restoreDuplicateGroupToReview(params: {
  batchId: string;
  duplicateGroupKey: string;
}): Promise<ImportBatchRecord | null> {
  const batch = await db.importBatches.get(params.batchId);
  if (!batch || !params.duplicateGroupKey) return null;

  const allStaging = await db.importStagingRecords.where('batchId').equals(params.batchId).toArray();
  const groupRows = allStaging
    .filter((r) => r.duplicateGroupKey === params.duplicateGroupKey)
    .sort((a, b) => a.rowNumber - b.rowNumber);
  if (groupRows.length < 2) return batch;

  const allNums = groupRows.map((r) => r.rowNumber);
  const updates: ImportStagingRecord[] = groupRows.map((r) => ({
    ...r,
    classification: 'DUPLICATE_IN_UPLOAD',
    resolution: 'blocked_duplicate',
    duplicateDropped: false,
    collidingRowNumbers: allNums,
    existingData: undefined,
    existingRecordId: undefined,
    existingEntityId: undefined,
    existingShopId: undefined,
    existingContentHash: undefined,
    expectedVersion: undefined,
    changedFields: [],
    warnings: r.warnings.filter(
      (w) => !w.startsWith('Kept single copy') && !w.startsWith('Duplicate copy deleted')
    ),
  }));

  const updateMap = new Map(updates.map((u) => [u.id, u]));
  const mergedStaging = allStaging.map((r) => updateMap.get(r.id) || r);
  const nextBatch = recalculateBatchCountersFromStaging(batch, mergedStaging);

  await db.transaction('rw', [db.importBatches, db.importStagingRecords], async () => {
    await db.importStagingRecords.bulkPut(updates);
    await db.importBatches.put(nextBatch);
  });

  return nextBatch;
}

/**
 * Bulk action for exact duplicate groups (same Name, Address & all details):
 * keeps the first row of each group and deletes all extra duplicate copies.
 */
export async function bulkKeepFirstOfAllExactDuplicates(
  batchId: string
): Promise<ImportBatchRecord | null> {
  const batch = await db.importBatches.get(batchId);
  if (!batch) return null;

  const allStaging = await db.importStagingRecords.where('batchId').equals(batchId).toArray();
  const groups = new Map<string, ImportStagingRecord[]>();
  for (const r of allStaging) {
    if (
      r.classification === 'DUPLICATE_IN_UPLOAD' &&
      !r.duplicateDropped &&
      r.duplicateGroupKey &&
      !r.duplicateGroupKey.startsWith('explicit:')
    ) {
      const list = groups.get(r.duplicateGroupKey) || [];
      list.push(r);
      groups.set(r.duplicateGroupKey, list);
    }
  }
  if (groups.size === 0) return batch;

  const cfg = getRegisterImportConfig(batch.registerType);
  const liveRegs = await db.registerRecords.where('registerType').equals(batch.registerType).toArray();
  const liveByKey = new Map(liveRegs.map((r) => [r.businessKey, r]));

  const updates: ImportStagingRecord[] = [];
  for (const list of groups.values()) {
    list.sort((a, b) => a.rowNumber - b.rowNumber);
    const keep = list[0];
    const extras = list.slice(1);
    const promoted = classifyRowAgainstExistingRecord({
      row: keep,
      live: liveByKey.get(keep.businessKey),
      updatePolicy: cfg.updatePolicy,
    });
    updates.push({
      ...promoted,
      warnings: promoted.warnings
        .filter((w) => !w.startsWith('Kept single copy'))
        .concat(
          extras.length > 0
            ? `Kept single copy — deleted duplicate Row #${extras.map((e) => e.rowNumber).join(', #')} from sync.`
            : []
        ),
    });
    for (const sib of extras) {
      updates.push({
        ...sib,
        classification: 'DUPLICATE_IN_UPLOAD',
        resolution: 'blocked_duplicate',
        duplicateDropped: true,
        collidingRowNumbers: [keep.rowNumber],
        warnings: sib.warnings
          .filter((w) => !w.startsWith('Duplicate copy deleted'))
          .concat(`Duplicate copy deleted — keeping Row #${keep.rowNumber}.`),
      });
    }
  }

  const updateMap = new Map(updates.map((u) => [u.id, u]));
  const mergedStaging = allStaging.map((r) => updateMap.get(r.id) || r);
  const nextBatch = recalculateBatchCountersFromStaging(batch, mergedStaging);

  await db.transaction('rw', [db.importBatches, db.importStagingRecords], async () => {
    await db.importStagingRecords.bulkPut(updates);
    await db.importBatches.put(nextBatch);
  });

  return nextBatch;
}

export async function discardAnalyzedBatch(batchId: string): Promise<void> {
  const batch = await db.importBatches.get(batchId);
  if (!batch || batch.importStatus !== 'analyzed') return;
  await db.transaction('rw', [db.importBatches, db.importStagingRecords], async () => {
    await db.importStagingRecords.where('batchId').equals(batchId).delete();
    await db.importBatches.delete(batchId);
  });
}
