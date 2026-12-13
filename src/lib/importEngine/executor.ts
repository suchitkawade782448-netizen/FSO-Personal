import { db, uid } from '@/lib/db';
import { OFFICIAL_REGISTER_HEADERS, buildWorkbookBlobFromRows } from '@/lib/excelEngine';
import {
  buildInspectionEntityFromCanonical,
  computeShopStatusFromMemory,
  resolveOrCreateShopForImport,
} from './adapters/improvementRegisterAdapter';
import { resolveEffectiveMergedBusinessData } from './hashAndDiff';
import { computeShopAnchor } from './keyResolver';
import { normalizeOfficerDisplayName } from './normalizer';
import type {
  CanonicalImprovementBusinessData,
  ImportBatchRecord,
  ImportExecutionResult,
  ImportStagingRecord,
  RecordChangeHistoryEntry,
  RegisterRecordEntity,
} from './types';
import type { FboShop, InspectionRecord, OfficerProfile } from '@/lib/types';

async function withImportLock<T>(lockKey: string, fn: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks?.request) {
    return navigator.locks.request(lockKey, fn);
  }
  return fn();
}

function broadcastImportSync(batchId: string, registerType: string): void {
  if (typeof BroadcastChannel === 'undefined') return;
  try {
    const ch = new BroadcastChannel('fso_import_sync');
    ch.postMessage({ type: 'batch_executed', batchId, registerType, at: Date.now() });
    ch.close();
  } catch {
    // Ignore restricted contexts
  }
}

function toDiffValueMaps(row: ImportStagingRecord, effective: CanonicalImprovementBusinessData): {
  oldValues: Record<string, string>;
  newValues: Record<string, string>;
  changedFieldNames: string[];
} {
  const oldValues: Record<string, string> = {};
  const newValues: Record<string, string> = {};
  const changedFieldNames: string[] = [];

  if (row.changedFields.length > 0) {
    for (const d of row.changedFields) {
      if (d.status !== 'unchanged') {
        changedFieldNames.push(d.fieldName);
        oldValues[d.fieldName] = d.oldValue;
        newValues[d.fieldName] = d.newValue;
      }
    }
  } else {
    changedFieldNames.push('record_created');
    newValues.shopName = effective.shopName;
    newValues.fssaiNo = effective.fssaiNo;
    newValues.inspectionDateIso = effective.inspectionDateIso;
    newValues.fsoName = effective.fsoName;
    newValues.closedOnFoscos = effective.closedOnFoscos ? 'Closed' : 'Open';
  }
  return { oldValues, newValues, changedFieldNames };
}

export interface ExecuteImportOptions {
  batchId: string;
  selectedOfficerName?: string;
  fillBlankFsoWithSelected?: boolean;
  allowClearAllBlanks?: boolean;
  saveCleanExcelToVault?: boolean;
}

/**
 * Phase 2: Revalidate against live IndexedDB state, detect optimistic version/concurrency
 * conflicts, commit inserts & approved updates in a single atomic transaction, preserve
 * absent/rejected data, and record complete change history.
 */
export async function executeImportBatch(
  options: ExecuteImportOptions
): Promise<ImportExecutionResult> {
  const cleanOfficer = normalizeOfficerDisplayName(options.selectedOfficerName);

  return withImportLock(`fso_import_exec_${options.batchId}`, async () => {
    const now = Date.now();
    let resultPayload: ImportExecutionResult | null = null;
    const approvedRecordsForVault: CanonicalImprovementBusinessData[] = [];

    await db.transaction(
      'rw',
      [
        db.registerRecords,
        db.importBatches,
        db.importStagingRecords,
        db.recordChangeHistory,
        db.shops,
        db.inspections,
        db.profile,
      ],
      async () => {
        const batch = await db.importBatches.get(options.batchId);
        if (!batch) {
          throw new Error(`Import batch "${options.batchId}" was not found.`);
        }

        const stagingRows = await db.importStagingRecords
          .where('batchId')
          .equals(batch.id)
          .toArray();
        stagingRows.sort((a, b) => a.rowNumber - b.rowNumber);

        const existingProfile = await db.profile.get('default');
        const noticeDays = existingProfile?.defaultNoticeDays || 14;
        const reinspectDays = existingProfile?.defaultReinspectDays || 5;

        const liveRegisterRecords = await db.registerRecords
          .where('registerType')
          .equals(batch.registerType)
          .toArray();
        const liveByKey = new Map(liveRegisterRecords.map((r) => [r.businessKey, r]));
        const liveById = new Map(liveRegisterRecords.map((r) => [r.id, r]));

        // 1. Optimistic Concurrency & Version Revalidation Gate (before ANY writes!)
        const conflictedStagingIds = new Set<string>();
        for (const row of stagingRows) {
          if (row.classification === 'NEW_RECORD' && row.resolution === 'insert') {
            if (liveByKey.has(row.businessKey)) {
              conflictedStagingIds.add(row.id);
            }
          } else if (
            row.classification === 'MODIFIED_RECORD' &&
            (row.resolution === 'accept_incoming' || row.resolution === 'pending')
          ) {
            const live =
              (row.existingRecordId ? liveById.get(row.existingRecordId) : undefined) ||
              liveByKey.get(row.businessKey);
            if (
              !live ||
              live.version !== row.expectedVersion ||
              live.contentHash !== row.existingContentHash
            ) {
              conflictedStagingIds.add(row.id);
            }
          }
        }

        if (conflictedStagingIds.size > 0) {
          const markedRows = stagingRows.map((row) =>
            conflictedStagingIds.has(row.id)
              ? {
                  ...row,
                  classification: 'CONFLICT_STALE' as const,
                  resolution: 'conflict_stale' as const,
                }
              : row
          );
          const staleBatch: ImportBatchRecord = {
            ...batch,
            importStatus: 'analyzed',
            conflictCount: conflictedStagingIds.size,
            errorMessage: `${conflictedStagingIds.size} record(s) changed in the database after preview was generated. Re-validate before saving.`,
          };
          await db.importStagingRecords.bulkPut(markedRows);
          await db.importBatches.put(staleBatch);

          resultPayload = {
            batch: staleBatch,
            createdShops: 0,
            updatedShops: 0,
            insertedRecords: 0,
            skippedUnchanged: 0,
            approvedUpdated: 0,
            rejectedChanges: 0,
            reviewLaterCount: 0,
            duplicateBlocked: batch.duplicateRows,
            invalidBlocked: batch.invalidRows,
            conflictRows: conflictedStagingIds.size,
            absentExistingCount: batch.absentExistingCount,
            selectedOfficer: cleanOfficer,
            revalidationRequired: true,
          };
          return;
        }

        // 2. Load live entities once for fast memory batching
        if (cleanOfficer) {
          if (existingProfile) {
            await db.profile.update('default', {
              registerFsoName: cleanOfficer,
              name: existingProfile.name || cleanOfficer,
              updatedAt: now,
            });
          } else {
            const freshProfile: OfficerProfile = {
              id: 'default',
              name: cleanOfficer,
              registerFsoName: cleanOfficer,
              designation: 'Food Safety Officer',
              fsoCode: '',
              talukaWard: '',
              district: '',
              officeAddress: 'Office of Assistant Commissioner (Food), FDA Maharashtra',
              defaultNoticeDays: 14,
              defaultReinspectDays: 5,
              updatedAt: now,
            };
            await db.profile.put(freshProfile);
          }
        }

        const liveShops = await db.shops.toArray();
        const liveInspections = await db.inspections.toArray();

        const shopById = new Map(liveShops.map((s) => [s.id, s]));
        const shopByLic = new Map<string, FboShop>();
        for (const s of liveShops) {
          const anchor = computeShopAnchor(s.shopName, s.fssaiNo, s.wardArea || s.address);
          if (anchor) shopByLic.set(anchor, s);
          const lic = (s.fssaiNo || '').replace(/\D/g, '') || s.fssaiNo.replace(/\s+/g, '');
          if (lic && !shopByLic.has(lic)) shopByLic.set(lic, s);
        }
        const insById = new Map(liveInspections.map((i) => [i.id, i]));
        const insByShop = new Map<string, InspectionRecord[]>();
        for (const ins of liveInspections) {
          const list = insByShop.get(ins.shopId) || [];
          list.push(ins);
          insByShop.set(ins.shopId, list);
        }

        const shopsToPut = new Map<string, FboShop>();
        const inspsToPut = new Map<string, InspectionRecord>();
        const regsToPut = new Map<string, RegisterRecordEntity>();
        const historyToPut: RecordChangeHistoryEntry[] = [];
        const updatedStaging: ImportStagingRecord[] = [];
        const touchedShopIds = new Set<string>();

        let createdShops = 0;
        let updatedShops = 0;
        let insertedRecords = 0;
        let skippedUnchanged = 0;
        let approvedUpdated = 0;
        let rejectedChanges = 0;
        let reviewLaterCount = 0;
        let duplicateBlocked = 0;
        let invalidBlocked = 0;

        for (const row of stagingRows) {
          if (row.classification === 'INVALID_RECORD') {
            invalidBlocked++;
            updatedStaging.push(row);
            continue;
          }
          if (row.classification === 'DUPLICATE_IN_UPLOAD') {
            duplicateBlocked++;
            updatedStaging.push(row);
            continue;
          }
          if (row.classification === 'UNCHANGED_RECORD') {
            skippedUnchanged++;
            approvedRecordsForVault.push(row.incomingData);
            updatedStaging.push(row);
            continue;
          }

          if (row.classification === 'NEW_RECORD' && row.resolution === 'insert') {
            const resolvedRowFso =
              row.incomingData.fsoName ||
              (options.fillBlankFsoWithSelected && cleanOfficer ? cleanOfficer : '');

            const shopRes = resolveOrCreateShopForImport({
              canonical: row.incomingData,
              shopById,
              shopByLic,
              shopsList: liveShops,
              resolvedOfficerName: resolvedRowFso,
              now,
              noticeDays,
              reinspectDays,
            });
            if (shopRes.created) createdShops++;
            if (shopRes.updated) updatedShops++;
            shopsToPut.set(shopRes.shop.id, shopRes.shop);
            touchedShopIds.add(shopRes.shop.id);

            const built = buildInspectionEntityFromCanonical({
              shop: shopRes.shop,
              canonical: row.incomingData,
              businessKey: row.businessKey,
              nextVersion: 1,
              batchId: batch.id,
              resolvedOfficerName: resolvedRowFso,
              now,
              noticeDays,
              reinspectDays,
            });

            inspsToPut.set(built.inspection.id, built.inspection);
            const list = insByShop.get(shopRes.shop.id) || [];
            list.push(built.inspection);
            insByShop.set(shopRes.shop.id, list);

            const regEntity: RegisterRecordEntity = {
              id: `reg_${built.inspection.id}`,
              registerType: batch.registerType,
              businessKey: row.businessKey,
              keyTier: row.keyTier,
              entityTable: 'inspections',
              entityId: built.inspection.id,
              shopId: shopRes.shop.id,
              businessData: built.normalizedCanonical,
              contentHash: built.contentHash,
              version: 1,
              lastImportBatchId: batch.id,
              createdAt: now,
              updatedAt: now,
            };
            regsToPut.set(regEntity.id, regEntity);
            liveByKey.set(row.businessKey, regEntity);
            approvedRecordsForVault.push(built.normalizedCanonical);

            const diffMaps = toDiffValueMaps(row, built.normalizedCanonical);
            historyToPut.push({
              id: uid('hist'),
              registerType: batch.registerType,
              businessKey: row.businessKey,
              entityId: built.inspection.id,
              importBatchId: batch.id,
              action: 'INSERT',
              oldValues: {},
              newValues: diffMaps.newValues,
              changedFields: diffMaps.changedFieldNames,
              newContentHash: built.contentHash,
              changedBy: cleanOfficer || batch.importedBy,
              changedAt: now,
            });

            insertedRecords++;
            updatedStaging.push(row);
            continue;
          }

          if (row.classification === 'MODIFIED_RECORD') {
            const live =
              (row.existingRecordId ? liveById.get(row.existingRecordId) : undefined) ||
              liveByKey.get(row.businessKey);

            if (!live) {
              invalidBlocked++;
              updatedStaging.push({
                ...row,
                classification: 'INVALID_RECORD',
                resolution: 'blocked_invalid',
                validationErrors: [...row.validationErrors, 'Target existing record missing at commit time.'],
              });
              continue;
            }

            if (row.resolution === 'accept_incoming') {
              const presenceMap =
                row.presenceMap ||
                Object.fromEntries(row.changedFields.map((d) => [d.fieldName, d.presence]));
              const mergeRes = resolveEffectiveMergedBusinessData({
                existing: live.businessData,
                incoming: row.incomingData,
                presenceMap,
                clearApprovedFields: row.clearApprovedFields,
                allowClearAllBlanks: options.allowClearAllBlanks,
              });

              const resolvedRowFso =
                mergeRes.merged.fsoName ||
                (options.fillBlankFsoWithSelected && cleanOfficer ? cleanOfficer : '');

              const existingIns = insById.get(live.entityId);
              const shopRes = resolveOrCreateShopForImport({
                canonical: mergeRes.merged,
                preferredShopId: existingIns?.shopId || live.shopId,
                shopById,
                shopByLic,
                shopsList: liveShops,
                resolvedOfficerName: resolvedRowFso,
                now,
                noticeDays,
                reinspectDays,
              });
              if (shopRes.created) createdShops++;
              if (shopRes.updated) updatedShops++;
              shopsToPut.set(shopRes.shop.id, shopRes.shop);
              touchedShopIds.add(shopRes.shop.id);

              const nextVersion = live.version + 1;
              const built = buildInspectionEntityFromCanonical({
                existingIns,
                shop: shopRes.shop,
                canonical: mergeRes.merged,
                businessKey: live.businessKey,
                nextVersion,
                batchId: batch.id,
                resolvedOfficerName: resolvedRowFso,
                now,
                noticeDays,
                reinspectDays,
              });

              inspsToPut.set(built.inspection.id, built.inspection);
              const list = (insByShop.get(shopRes.shop.id) || []).filter(
                (i) => i.id !== built.inspection.id
              );
              list.push(built.inspection);
              insByShop.set(shopRes.shop.id, list);

              const updatedReg: RegisterRecordEntity = {
                ...live,
                keyTier: row.keyTier === 'relinked_date_drift' ? 'relinked_date_drift' : live.keyTier,
                entityId: built.inspection.id,
                shopId: shopRes.shop.id,
                businessData: built.normalizedCanonical,
                contentHash: built.contentHash,
                version: nextVersion,
                lastImportBatchId: batch.id,
                updatedAt: now,
              };
              regsToPut.set(updatedReg.id, updatedReg);
              approvedRecordsForVault.push(built.normalizedCanonical);

              const diffMaps = toDiffValueMaps(row, built.normalizedCanonical);
              historyToPut.push({
                id: uid('hist'),
                registerType: batch.registerType,
                businessKey: live.businessKey,
                entityId: built.inspection.id,
                importBatchId: batch.id,
                action: 'UPDATE_ACCEPTED',
                oldValues: diffMaps.oldValues,
                newValues: diffMaps.newValues,
                changedFields: diffMaps.changedFieldNames,
                previousContentHash: live.contentHash,
                newContentHash: built.contentHash,
                changedBy: cleanOfficer || batch.importedBy,
                changedAt: now,
              });

              approvedUpdated++;
              updatedStaging.push(row);
            } else if (row.resolution === 'keep_existing') {
              rejectedChanges++;
              approvedRecordsForVault.push(live.businessData);
              const diffMaps = toDiffValueMaps(row, row.incomingData);
              historyToPut.push({
                id: uid('hist'),
                registerType: batch.registerType,
                businessKey: live.businessKey,
                entityId: live.entityId,
                importBatchId: batch.id,
                action: 'MODIFIED_REJECTED',
                oldValues: diffMaps.oldValues,
                newValues: diffMaps.newValues,
                changedFields: diffMaps.changedFieldNames,
                previousContentHash: live.contentHash,
                newContentHash: live.contentHash,
                changedBy: cleanOfficer || batch.importedBy,
                changedAt: now,
              });
              updatedStaging.push(row);
            } else {
              // pending / review_later
              reviewLaterCount++;
              approvedRecordsForVault.push(live.businessData);
              const nextRow: ImportStagingRecord = {
                ...row,
                resolution: 'review_later',
              };
              const diffMaps = toDiffValueMaps(row, row.incomingData);
              historyToPut.push({
                id: uid('hist'),
                registerType: batch.registerType,
                businessKey: live.businessKey,
                entityId: live.entityId,
                importBatchId: batch.id,
                action: 'REVIEW_LATER',
                oldValues: diffMaps.oldValues,
                newValues: diffMaps.newValues,
                changedFields: diffMaps.changedFieldNames,
                previousContentHash: live.contentHash,
                newContentHash: live.contentHash,
                changedBy: cleanOfficer || batch.importedBy,
                changedAt: now,
              });
              updatedStaging.push(nextRow);
            }
          }
        }

        // Recompute shop noticeStatus cleanly once per touched shop before single bulkPut
        for (const sid of touchedShopIds) {
          const s = shopsToPut.get(sid) || shopById.get(sid);
          if (!s) continue;
          const status = computeShopStatusFromMemory(s, insByShop.get(sid) || []);
          shopsToPut.set(sid, {
            ...s,
            noticeStatus: status.noticeStatus,
            lastInspectedDate: status.lastInspectedDate,
            updatedAt: now,
          });
        }

        const completedBatch: ImportBatchRecord = {
          ...batch,
          importedBy: cleanOfficer || batch.importedBy,
          executedAt: now,
          importStatus: reviewLaterCount > 0 ? 'completed_with_pending' : 'completed',
          insertedCount: insertedRecords,
          skippedUnchangedCount: skippedUnchanged,
          approvedUpdatedCount: approvedUpdated,
          rejectedCount: rejectedChanges,
          reviewLaterCount,
          failedCount: invalidBlocked + duplicateBlocked,
          conflictCount: 0,
          errorMessage: undefined,
        };

        if (shopsToPut.size > 0) await db.shops.bulkPut(Array.from(shopsToPut.values()));
        if (inspsToPut.size > 0) await db.inspections.bulkPut(Array.from(inspsToPut.values()));
        if (regsToPut.size > 0) await db.registerRecords.bulkPut(Array.from(regsToPut.values()));
        if (historyToPut.length > 0) await db.recordChangeHistory.bulkPut(historyToPut);
        if (updatedStaging.length > 0) await db.importStagingRecords.bulkPut(updatedStaging);
        await db.importBatches.put(completedBatch);

        resultPayload = {
          batch: completedBatch,
          createdShops,
          updatedShops,
          insertedRecords,
          skippedUnchanged,
          approvedUpdated,
          rejectedChanges,
          reviewLaterCount,
          duplicateBlocked,
          invalidBlocked,
          conflictRows: 0,
          absentExistingCount: completedBatch.absentExistingCount,
          selectedOfficer: cleanOfficer,
          revalidationRequired: false,
        };
      }
    );

    const finalResult = resultPayload!;
    if (!finalResult.revalidationRequired) {
      broadcastImportSync(finalResult.batch.id, finalResult.batch.registerType);

      // Deduplicated clean Excel vault archive (never writes duplicate blobs for same fileHash)
      if (options.saveCleanExcelToVault && approvedRecordsForVault.length > 0) {
        try {
          const alreadyArchived = await db.files
            .where('sha256Hash')
            .equals(finalResult.batch.fileHash)
            .count();
          if (alreadyArchived === 0) {
            const tableRows: string[][] = [
              [...OFFICIAL_REGISTER_HEADERS],
              ...approvedRecordsForVault.map((r) => [
                r.srNo,
                r.fsoName,
                r.inspectionDateIso,
                [r.shopName + (r.ownerName ? `, ${r.ownerName}` : ''), r.address].filter(Boolean).join('\n'),
                r.fssaiNo,
                r.noticeOfflineDateIso,
                r.noticeOnlineDateIso,
                r.replyDateIso || r.replyInwardRef,
                r.followupDatesText || r.followupDateIso,
                r.followupRecommendation,
                r.hearingDateIso,
                r.hearingOrder,
                r.postInspectionRaw,
                r.postRecommendation,
                r.suspensionStatus,
                r.appealStatus,
                r.finalRemark,
                r.closedOnFoscos ? 'Yes' : '',
              ]),
            ];
            const cleanBlob = await buildWorkbookBlobFromRows(
              finalResult.batch.sheetName || 'Sheet2',
              tableRows
            );
            await db.files.put({
              id: uid('file'),
              shopId: null,
              linkedEntityType: 'general',
              fileName: finalResult.batch.fileName,
              mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              fileExt: 'xlsx',
              sizeBytes: cleanBlob.size,
              docCategory: 'excel_register',
              sha256Hash: finalResult.batch.fileHash,
              extractedText: `${finalResult.batch.fileName} · ${finalResult.batch.totalRows} rows`,
              extractedMeta: { guessedCategory: 'excel_register' },
              notes: `Smart Import Batch ${finalResult.batch.id}: +${finalResult.insertedRecords} new, ${finalResult.approvedUpdated} updated, ${finalResult.skippedUnchanged} skipped`,
              blob: cleanBlob,
              createdAt: Date.now(),
            });
          }
        } catch {
          // Non-fatal if vault archive write hits browser storage quota
        }
      }
    }

    return finalResult;
  });
}

/**
 * Allows an officer to resolve items marked "Review Later" inside Import History later.
 */
export async function reconcileDeferredStagingItems(params: {
  batchId: string;
  decisions: Record<string, 'accept_incoming' | 'keep_existing'>;
  officerName?: string;
}): Promise<ImportExecutionResult> {
  const stagingRows = await db.importStagingRecords
    .where('batchId')
    .equals(params.batchId)
    .toArray();
  const updates = stagingRows
    .filter((r) => params.decisions[r.id])
    .map((r) => ({ ...r, resolution: params.decisions[r.id] }));

  if (updates.length > 0) {
    await db.importStagingRecords.bulkPut(updates);
  }
  return executeImportBatch({
    batchId: params.batchId,
    selectedOfficerName: params.officerName,
    saveCleanExcelToVault: false,
  });
}
