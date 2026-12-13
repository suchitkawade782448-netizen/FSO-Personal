import type { RegisterStage } from '@/lib/registerParser';
import { computeFieldLevelDiffs, resolveEffectiveMergedBusinessData } from './hashAndDiff';
import {
  computeShopAnchor,
  findProbableDateDriftCandidate,
  resolveImprovementBusinessKey,
} from './keyResolver';
import {
  computeBusinessContentHash,
  computeRowDuplicateContentHash,
  normalizeFssaiDigits,
  normalizeImprovementRow,
  normalizeWhitespaceCollapse,
  type NormalizedImprovementRowResult,
  type RawMappedRowInput,
} from './normalizer';
import { getRegisterImportConfig } from './registry';
import type {
  CellPresence,
  ColumnMappingAnalysis,
  ImportBatchRecord,
  ImportStagingRecord,
  ParsedWorkbookAnalysis,
  RecordClassification,
  RegisterRecordEntity,
  StagingResolution,
} from './types';

export interface CoreAnalysisProgress {
  phase: 'parsing' | 'normalizing' | 'comparing' | 'staging';
  percent: number;
  message: string;
}

export interface CoreAnalysisOutput {
  stagingRecords: ImportStagingRecord[];
  batchCounts: {
    totalRows: number;
    newRows: number;
    unchangedRows: number;
    modifiedRows: number;
    duplicateRows: number;
    invalidRows: number;
    reviewRequiredRows: number;
    absentExistingCount: number;
    blankFsoRowCount: number;
    detectedFsoNames: string[];
    stageCounts: Record<RegisterStage, number>;
  };
}

function buildMappedRowInput(
  rowNumber: number,
  rawRow: string[],
  mapping: ColumnMappingAnalysis
): RawMappedRowInput {
  const mappedFields: Record<string, { raw: string; presence: CellPresence }> = {};
  const customColumns: Record<string, { raw: string; presence: CellPresence }> = {};

  for (const ch of mapping.choices) {
    if (!ch.targetField) continue;
    const rawCell = (rawRow[ch.excelIndex] ?? '').toString();
    const presence: CellPresence = rawCell.trim() ? 'present' : 'blank_cell';
    if (ch.targetField.startsWith('customCol:')) {
      const colName = ch.targetField.slice('customCol:'.length).trim();
      if (colName) customColumns[colName] = { raw: rawCell, presence };
    } else {
      mappedFields[ch.targetField] = { raw: rawCell, presence };
    }
  }

  return { rowNumber, mappedFields, customColumns };
}

function buildMappingSnapshotMap(mapping: ColumnMappingAnalysis): Record<string, string> {
  const out: Record<string, string> = {};
  for (const ch of mapping.choices) {
    if (ch.excelHeader && ch.targetField) {
      out[ch.excelHeader] = ch.targetField;
    }
  }
  return out;
}

export function analyzeWorkbookRowsCore(params: {
  batchId: string;
  workbook: ParsedWorkbookAnalysis;
  mapping: ColumnMappingAnalysis;
  existingRecords: RegisterRecordEntity[];
  allowClearAllBlanks?: boolean;
  onProgress?: (p: CoreAnalysisProgress) => void;
}): CoreAnalysisOutput {
  const { batchId, workbook, mapping, existingRecords, onProgress } = params;
  const now = Date.now();
  const cfg = getRegisterImportConfig(mapping.registerType);

  onProgress?.({ phase: 'normalizing', percent: 25, message: 'Normalizing Excel rows & dates...' });

  const normalizedRows: NormalizedImprovementRowResult[] = [];
  const fsoSet = new Set<string>();
  let blankFsoRowCount = 0;
  const stageCounts: Record<RegisterStage, number> = {
    completed_closed: 0,
    followup_done_pending_close: 0,
    reply_received_reinspection_due: 0,
    notice_issued_waiting_reply: 0,
    notice_pending: 0,
  };

  for (let i = 0; i < workbook.rawRows.length; i++) {
    const rawRow = workbook.rawRows[i];
    if (!rawRow || rawRow.every((c) => !String(c || '').trim())) continue;

    const excelRowNum = workbook.headerRowIndex + 2 + i;
    const mappedInput = buildMappedRowInput(excelRowNum, rawRow, mapping);
    const fsoCheck = (mappedInput.mappedFields.fsoName?.raw || '').trim();
    const firmCheck =
      (mappedInput.mappedFields.firmAndAddress?.raw || mappedInput.mappedFields.shopName?.raw || '').trim();
    const licCheck = (mappedInput.mappedFields.licenceNo?.raw || '').trim();

    if (!fsoCheck && !firmCheck && !licCheck && !mappedInput.mappedFields.explicitRef?.raw?.trim()) {
      continue;
    }
    if (/^(total|grand total)/i.test(fsoCheck) || /^(total|grand total)/i.test(firmCheck)) {
      continue;
    }

    const norm = normalizeImprovementRow(mappedInput);

    // Attach cell formula warnings for this row if any
    for (const fw of workbook.formulaWarnings) {
      if (fw.rowNumber === excelRowNum) {
        norm.warnings.push(fw.message);
      }
    }

    normalizedRows.push(norm);
    stageCounts[norm.stage]++;
    if (norm.isFsoBlank) {
      blankFsoRowCount++;
    } else if (norm.canonical.fsoName) {
      fsoSet.add(norm.canonical.fsoName);
    }
  }

  onProgress?.({ phase: 'comparing', percent: 60, message: `Resolving keys for ${normalizedRows.length} rows...` });

  // Index existing DB records in O(N) once
  const existingByKey = new Map<string, RegisterRecordEntity>();
  const existingByShopAnchor = new Map<string, RegisterRecordEntity[]>();
  for (const rec of existingRecords) {
    existingByKey.set(rec.businessKey, rec);
    const sAnchor = computeShopAnchor(
      rec.businessData.shopName,
      rec.businessData.fssaiNo,
      rec.businessData.wardArea || rec.businessData.address
    );
    if (sAnchor) {
      const list = existingByShopAnchor.get(sAnchor) || [];
      list.push(rec);
      existingByShopAnchor.set(sAnchor, list);
    }
  }

  // Pass 1: Resolve business keys & compute full-row content hashes (all columns except Sr. No.)
  const explicitKeyOccurrences = new Map<string, number[]>();
  const baseKeyOccurrences = new Map<string, number[]>();
  const fullRowDupOccurrences = new Map<string, number[]>();
  const licToAnchors = new Map<string, Set<string>>();

  const rowMeta = normalizedRows.map((norm) => {
    const resolved = resolveImprovementBusinessKey({
      explicitRef: norm.explicitRef,
      canonical: norm.canonical,
    });
    const fullRowDupHash = computeRowDuplicateContentHash(norm.canonical);
    if (resolved.businessKey && norm.validationErrors.length === 0) {
      if (resolved.keyTier === 'explicit_ref') {
        const arr = explicitKeyOccurrences.get(resolved.businessKey) || [];
        arr.push(norm.rowNumber);
        explicitKeyOccurrences.set(resolved.businessKey, arr);
      } else {
        const dupArr = fullRowDupOccurrences.get(fullRowDupHash) || [];
        dupArr.push(norm.rowNumber);
        fullRowDupOccurrences.set(fullRowDupHash, dupArr);

        const baseArr = baseKeyOccurrences.get(resolved.businessKey) || [];
        baseArr.push(norm.rowNumber);
        baseKeyOccurrences.set(resolved.businessKey, baseArr);
      }

      const rowLicDigits = normalizeFssaiDigits(norm.canonical.fssaiNo);
      if (rowLicDigits.length >= 12 && resolved.shopAnchor) {
        const anchorSet = licToAnchors.get(rowLicDigits) || new Set<string>();
        anchorSet.add(resolved.shopAnchor);
        licToAnchors.set(rowLicDigits, anchorSet);
      }
    }
    return { resolved, fullRowDupHash, disambigNote: '' };
  });

  // Pass 1.5: If natural-composite rows share a key prefix (e.g. same FSSAI + 1st 3 words + date)
  // WITHOUT matching across all columns, disambiguate cleanly so distinct details never block each other.
  for (let i = 0; i < normalizedRows.length; i++) {
    const meta = rowMeta[i];
    const norm = normalizedRows[i];
    const baseKey = meta.resolved.businessKey;
    if (!baseKey || meta.resolved.keyTier === 'explicit_ref' || norm.validationErrors.length > 0) {
      continue;
    }

    const fullOcc = fullRowDupOccurrences.get(meta.fullRowDupHash) || [];
    if (fullOcc.length > 1) continue;

    const baseOcc = baseKeyOccurrences.get(baseKey) || [];
    if (baseOcc.length > 1) {
      const existingHit = existingByKey.get(baseKey);
      const matchesExistingIdentity =
        existingHit &&
        normalizeWhitespaceCollapse(existingHit.businessData.shopName).toLowerCase() ===
          normalizeWhitespaceCollapse(norm.canonical.shopName).toLowerCase() &&
        normalizeWhitespaceCollapse(existingHit.businessData.address).toLowerCase() ===
          normalizeWhitespaceCollapse(norm.canonical.address).toLowerCase();

      const otherRows = baseOcc.filter((n) => n !== norm.rowNumber);
      if (!matchesExistingIdentity) {
        meta.resolved = {
          ...meta.resolved,
          businessKey: `${baseKey}~v:${meta.fullRowDupHash.slice(0, 8)}`,
        };
      }
      meta.disambigNote = `Shares FSSAI/Date prefix with Row #${otherRows.join(', #')} — kept separate because Name, Address, or column details differ.`;
    }
  }

  // Track which existing records already matched Level-1 directly (for Tier-3 date-drift re-link)
  const matchedExistingIds = new Set<string>();
  for (const meta of rowMeta) {
    if (meta.resolved.businessKey) {
      const hit = existingByKey.get(meta.resolved.businessKey);
      if (hit) matchedExistingIds.add(hit.id);
    }
  }

  const stagingRecords: ImportStagingRecord[] = [];
  let newRows = 0;
  let unchangedRows = 0;
  let modifiedRows = 0;
  let duplicateRows = 0;
  let invalidRows = 0;
  let reviewRequiredRows = 0;

  for (let i = 0; i < normalizedRows.length; i++) {
    const norm = normalizedRows[i];
    const { resolved, fullRowDupHash, disambigNote } = rowMeta[i];
    const incomingHash = computeBusinessContentHash(norm.canonical);
    const allErrors = [...norm.validationErrors];
    if (resolved.error && !allErrors.includes(resolved.error)) {
      allErrors.push(resolved.error);
    }
    const allWarnings = [...norm.warnings];
    const rowLicDigits = normalizeFssaiDigits(norm.canonical.fssaiNo);
    if (rowLicDigits.length >= 12 && (licToAnchors.get(rowLicDigits)?.size ?? 0) > 1) {
      allWarnings.push(
        `Shared FSSAI ${rowLicDigits} appears on multiple distinct shops in this Excel — please verify if copy-pasted.`
      );
    }
    if (disambigNote) {
      allWarnings.push(disambigNote);
    }

    let classification: RecordClassification;
    let resolution: StagingResolution;
    let existing: RegisterRecordEntity | undefined;
    let collidingRowNumbers: number[] | undefined;
    let duplicateGroupKey: string | undefined;
    let changedFields: ImportStagingRecord['changedFields'] = [];
    let blankPreservedFields: string[] = [];
    let effectiveHash = incomingHash;
    let probableRelinkCandidate: ImportStagingRecord['probableRelinkCandidate'];

    if (allErrors.length > 0 || !resolved.businessKey) {
      classification = 'INVALID_RECORD';
      resolution = 'blocked_invalid';
      invalidRows++;
    } else {
      const occ =
        resolved.keyTier === 'explicit_ref'
          ? explicitKeyOccurrences.get(resolved.businessKey) || []
          : fullRowDupOccurrences.get(fullRowDupHash) || [];
      if (occ.length > 1) {
        classification = 'DUPLICATE_IN_UPLOAD';
        resolution = 'blocked_duplicate';
        collidingRowNumbers = occ;
        duplicateGroupKey =
          resolved.keyTier === 'explicit_ref'
            ? `explicit:${resolved.businessKey}`
            : `full:${fullRowDupHash}`;
        duplicateRows++;
        reviewRequiredRows++;
      } else {
        existing = existingByKey.get(resolved.businessKey);
        if (!existing) {
          classification = 'NEW_RECORD';
          resolution = 'insert';
          newRows++;

          // Tier-3 check: did an existing unmatched open record for this same shop get its inspection date corrected?
          const shopCandidates = (existingByShopAnchor.get(resolved.shopAnchor) || []).filter(
            (r) => !matchedExistingIds.has(r.id)
          );
          probableRelinkCandidate = findProbableDateDriftCandidate({
            shopAnchor: resolved.shopAnchor,
            incoming: norm.canonical,
            unmatchedExistingForShop: shopCandidates,
          });
          if (probableRelinkCandidate) {
            reviewRequiredRows++;
          }
        } else {
          // Level-2 Content Comparison (honoring blank preservation & missing-column preservation)
          const mergeRes = resolveEffectiveMergedBusinessData({
            existing: existing.businessData,
            incoming: norm.canonical,
            presenceMap: norm.presenceMap,
            clearApprovedFields: norm.clearRequestedFields,
            allowClearAllBlanks: params.allowClearAllBlanks,
          });
          blankPreservedFields = mergeRes.blankPreservedFields;

          const diffRes = computeFieldLevelDiffs({
            existing: existing.businessData,
            effectiveMerged: mergeRes.merged,
            incoming: norm.canonical,
            presenceMap: norm.presenceMap,
            blankPreservedFields,
          });
          changedFields = diffRes.diffs;
          effectiveHash = diffRes.effectiveMergedHash;

          if (!diffRes.hasAnyBusinessChange) {
            classification = 'UNCHANGED_RECORD';
            resolution = 'skip_unchanged';
            unchangedRows++;
          } else {
            classification = 'MODIFIED_RECORD';
            resolution = cfg.updatePolicy === 'require_approval' ? 'pending' : 'accept_incoming';
            modifiedRows++;
            reviewRequiredRows++;
          }
        }
      }
    }

    stagingRecords.push({
      id: `${batchId}_row_${norm.rowNumber}`,
      batchId,
      registerType: mapping.registerType,
      rowNumber: norm.rowNumber,
      collidingRowNumbers,
      duplicateGroupKey,
      businessKey: resolved.businessKey,
      keyTier: resolved.keyTier,
      classification,
      resolution,
      displayTitle: norm.displayTitle,
      displaySubtitle: norm.displaySubtitle,
      fsoName: norm.canonical.fsoName,
      isFsoBlank: norm.isFsoBlank,
      stage: norm.stage,
      incomingData: norm.canonical,
      incomingRaw: norm.rawByField,
      presenceMap: norm.presenceMap,
      existingData: existing?.businessData,
      existingRecordId: existing?.id,
      existingEntityId: existing?.entityId,
      existingShopId: existing?.shopId,
      incomingContentHash: effectiveHash,
      existingContentHash: existing?.contentHash,
      expectedVersion: existing?.version,
      changedFields,
      clearApprovedFields: norm.clearRequestedFields,
      blankPreservedFields,
      validationErrors: allErrors,
      warnings: allWarnings,
      probableRelinkCandidate,
      createdAt: now,
    });
  }

  const absentExistingCount = Math.max(0, existingRecords.length - matchedExistingIds.size);

  onProgress?.({ phase: 'staging', percent: 95, message: 'Saving analysis preview...' });

  return {
    stagingRecords,
    batchCounts: {
      totalRows: normalizedRows.length,
      newRows,
      unchangedRows,
      modifiedRows,
      duplicateRows,
      invalidRows,
      reviewRequiredRows,
      absentExistingCount,
      blankFsoRowCount,
      detectedFsoNames: Array.from(fsoSet).sort(),
      stageCounts,
    },
  };
}

export function buildInitialImportBatchRecord(params: {
  batchId: string;
  workbook: ParsedWorkbookAnalysis;
  mapping: ColumnMappingAnalysis;
  counts: CoreAnalysisOutput['batchCounts'];
  importedBy: string;
  previousBatch?: ImportBatchRecord;
}): ImportBatchRecord {
  const { batchId, workbook, mapping, counts, importedBy, previousBatch } = params;
  return {
    id: batchId,
    registerType: mapping.registerType,
    fileName: workbook.fileName,
    sheetName: workbook.selectedSheetName,
    fileHash: workbook.fileHash,
    fileSizeBytes: workbook.fileSizeBytes,
    importedBy: importedBy || 'Officer',
    importedAt: Date.now(),
    importStatus: 'analyzed',
    totalRows: counts.totalRows,
    newRows: counts.newRows,
    unchangedRows: counts.unchangedRows,
    modifiedRows: counts.modifiedRows,
    duplicateRows: counts.duplicateRows,
    invalidRows: counts.invalidRows,
    reviewRequiredRows: counts.reviewRequiredRows,
    insertedCount: 0,
    skippedUnchangedCount: 0,
    approvedUpdatedCount: 0,
    rejectedCount: 0,
    reviewLaterCount: 0,
    failedCount: 0,
    conflictCount: 0,
    absentExistingCount: counts.absentExistingCount,
    detectedFsoNames: counts.detectedFsoNames,
    blankFsoRowCount: counts.blankFsoRowCount,
    stageCounts: counts.stageCounts,
    columnMappingUsed: buildMappingSnapshotMap(mapping),
    previousBatchId: previousBatch?.id,
    previousBatchAt: previousBatch?.importedAt,
    previousBatchBy: previousBatch?.importedBy,
  };
}
