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
import type {
  ColumnMappingAnalysis,
  ImportBatchRecord,
  ImportStagingRecord,
  ParsedWorkbookAnalysis,
  RecordClassification,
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

  const allStaging = await db.importStagingRecords.where('batchId').equals(batchId).toArray();
  const liveRegs = await db.registerRecords.where('registerType').equals(batch.registerType).toArray();
  const liveByKey = new Map(liveRegs.map((r) => [r.businessKey, r]));

  const refreshed: ImportStagingRecord[] = [];
  let newRows = 0;
  let unchangedRows = 0;
  let modifiedRows = 0;
  let duplicateRows = 0;
  let invalidRows = 0;
  let reviewRequiredRows = 0;

  for (const row of allStaging) {
    if (row.classification === 'INVALID_RECORD') {
      invalidRows++;
      refreshed.push(row);
      continue;
    }
    if (row.classification === 'DUPLICATE_IN_UPLOAD') {
      duplicateRows++;
      reviewRequiredRows++;
      refreshed.push(row);
      continue;
    }

    const live = liveByKey.get(row.businessKey);
    if (!live) {
      newRows++;
      refreshed.push({
        ...row,
        classification: 'NEW_RECORD',
        resolution: 'insert',
        existingData: undefined,
        existingRecordId: undefined,
        existingEntityId: undefined,
        existingShopId: undefined,
        existingContentHash: undefined,
        expectedVersion: undefined,
        changedFields: [],
      });
      continue;
    }

    const presenceMap = rebuildPresenceMap(row);
    const mergeRes = resolveEffectiveMergedBusinessData({
      existing: live.businessData,
      incoming: row.incomingData,
      presenceMap,
      clearApprovedFields: row.clearApprovedFields,
    });
    const diffRes = computeFieldLevelDiffs({
      existing: live.businessData,
      effectiveMerged: mergeRes.merged,
      incoming: row.incomingData,
      presenceMap,
      blankPreservedFields: mergeRes.blankPreservedFields,
    });

    if (!diffRes.hasAnyBusinessChange) {
      unchangedRows++;
      refreshed.push({
        ...row,
        classification: 'UNCHANGED_RECORD',
        resolution: 'skip_unchanged',
        existingData: live.businessData,
        existingRecordId: live.id,
        existingEntityId: live.entityId,
        existingShopId: live.shopId,
        existingContentHash: live.contentHash,
        incomingContentHash: diffRes.effectiveMergedHash,
        expectedVersion: live.version,
        changedFields: diffRes.diffs,
        blankPreservedFields: mergeRes.blankPreservedFields,
      });
    } else {
      modifiedRows++;
      reviewRequiredRows++;
      refreshed.push({
        ...row,
        classification: 'MODIFIED_RECORD',
        resolution: row.resolution === 'conflict_stale' || row.resolution === 'insert' ? 'pending' : row.resolution,
        existingData: live.businessData,
        existingRecordId: live.id,
        existingEntityId: live.entityId,
        existingShopId: live.shopId,
        existingContentHash: live.contentHash,
        incomingContentHash: diffRes.effectiveMergedHash,
        expectedVersion: live.version,
        changedFields: diffRes.diffs,
        blankPreservedFields: mergeRes.blankPreservedFields,
      });
    }
  }

  const nextBatch: ImportBatchRecord = {
    ...batch,
    importStatus: 'analyzed',
    newRows,
    unchangedRows,
    modifiedRows,
    duplicateRows,
    invalidRows,
    reviewRequiredRows,
    conflictCount: 0,
    errorMessage: undefined,
  };

  await db.transaction('rw', [db.importBatches, db.importStagingRecords], async () => {
    await db.importBatches.put(nextBatch);
    await db.importStagingRecords.bulkPut(refreshed);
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
