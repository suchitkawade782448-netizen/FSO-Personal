import { addDaysISO, db, daysDiffFromToday, ensureDefaultProfile, todayISO, uid } from './db';
import { findMatchingShop, normalizeShopKey } from './fileExtractor';
import { buildCanonicalFromEntities, computeBusinessContentHash } from './importEngine/normalizer';
import { resolveImprovementBusinessKey } from './importEngine/keyResolver';
import type { RecordChangeHistoryEntry, RegisterRecordEntity } from './importEngine/types';
import type { ParsedImprovementRegisterResult, RegisterStage } from './registerParser';
import { sanitizeFssaiInput } from './validation';
import type { DocCategory, FboShop, InspectionRecord, ShopNoticeStatus } from './types';

async function syncManualInspectionLedger(params: {
  ins: InspectionRecord;
  shop?: FboShop;
  changedBy?: string;
  now: number;
}): Promise<void> {
  const { ins, shop, now } = params;
  const canonical = buildCanonicalFromEntities(ins, shop);
  const resolved = resolveImprovementBusinessKey({
    explicitRef: ins.foscorisRefId || ins.noticeRefNo,
    canonical,
  });
  const businessKey = ins.businessKey || resolved.businessKey;
  if (!businessKey) return;

  const existingByEntity = await db.registerRecords
    .where('entityId')
    .equals(ins.id)
    .first();
  const existingByKey = !existingByEntity
    ? await db.registerRecords.where('[registerType+businessKey]').equals(['improvement_register', businessKey]).first()
    : undefined;
  const prev = existingByEntity || existingByKey;
  const nextHash = computeBusinessContentHash(canonical);
  const nextVersion = (prev?.version || ins.version || 0) + 1;

  if (prev && prev.contentHash === nextHash && ins.businessKey === prev.businessKey && ins.version === prev.version) {
    return;
  }

  const nextReg: RegisterRecordEntity = {
    id: prev?.id || `reg_${ins.id}`,
    registerType: 'improvement_register',
    businessKey: prev?.businessKey || businessKey,
    keyTier: prev?.keyTier || resolved.keyTier,
    entityTable: 'inspections',
    entityId: ins.id,
    shopId: ins.shopId,
    businessData: canonical,
    contentHash: nextHash,
    version: nextVersion,
    lastImportBatchId: prev?.lastImportBatchId || ins.lastImportBatchId,
    createdAt: prev?.createdAt || ins.createdAt,
    updatedAt: now,
  };
  await db.registerRecords.put(nextReg);
  await db.inspections.update(ins.id, {
    registerType: 'improvement_register',
    businessKey: nextReg.businessKey,
    contentHash: nextHash,
    version: nextVersion,
  });

  if (prev && prev.contentHash !== nextHash) {
    const historyEntry: RecordChangeHistoryEntry = {
      id: uid('hist'),
      registerType: 'improvement_register',
      businessKey: nextReg.businessKey,
      entityId: ins.id,
      importBatchId: 'manual_edit',
      action: 'MANUAL_EDIT',
      oldValues: prev.businessData
        ? {
            shopName: prev.businessData.shopName,
            inspectionDateIso: prev.businessData.inspectionDateIso,
            fsoName: prev.businessData.fsoName,
            closedOnFoscos: prev.businessData.closedOnFoscos ? 'Closed' : 'Open',
            finalRemark: prev.businessData.finalRemark,
          }
        : {},
      newValues: {
        shopName: canonical.shopName,
        inspectionDateIso: canonical.inspectionDateIso,
        fsoName: canonical.fsoName,
        closedOnFoscos: canonical.closedOnFoscos ? 'Closed' : 'Open',
        finalRemark: canonical.finalRemark,
      },
      changedFields: ['manual_edit'],
      previousContentHash: prev.contentHash,
      newContentHash: nextHash,
      changedBy: params.changedBy || canonical.fsoName || 'Officer',
      changedAt: now,
    };
    await db.recordChangeHistory.put(historyEntry);
  }
}

export interface RegisterImportSummary {
  totalRows: number;
  createdShops: number;
  updatedShops: number;
  createdInspections: number;
  updatedInspections: number;
  selectedOfficer: string;
}

export function normalizeOfficerKey(name?: string): string {
  return (name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function isBlankOfficerName(name?: string): boolean {
  const t = (name || '').trim();
  return !t || /^unassigned(\s+fso)?$/i.test(t);
}

function cleanOfficerOrEmpty(val?: string): string {
  return isBlankOfficerName(val) ? '' : val!.trim();
}

export function getEffectiveOfficer(
  ins: Pick<InspectionRecord, 'assignedFsoName' | 'taggedToFsoName'>,
  shop?: Pick<FboShop, 'assignedFsoName' | 'taggedToFsoName'>
): string {
  return (
    cleanOfficerOrEmpty(ins.taggedToFsoName) ||
    cleanOfficerOrEmpty(ins.assignedFsoName) ||
    cleanOfficerOrEmpty(shop?.taggedToFsoName) ||
    cleanOfficerOrEmpty(shop?.assignedFsoName) ||
    ''
  );
}

export function getEffectiveShopOfficer(
  shop?: Pick<FboShop, 'assignedFsoName' | 'taggedToFsoName'>
): string {
  if (!shop) return '';
  return cleanOfficerOrEmpty(shop.taggedToFsoName) || cleanOfficerOrEmpty(shop.assignedFsoName) || '';
}

export function isShopForOfficer(shop: FboShop, myOfficerName?: string): boolean {
  const myKey = normalizeOfficerKey(myOfficerName);
  if (!myKey) return true;
  const eff = normalizeOfficerKey(getEffectiveShopOfficer(shop));
  if (!eff) return false;
  return eff === myKey;
}

/**
 * Returns true if this record belongs to `myOfficerName` OR was manually created /
 * uploaded via PDF/Word by the current officer without an external FSO assignment.
 */
export function isRecordForOfficer(
  ins: InspectionRecord,
  myOfficerName?: string,
  shop?: FboShop
): boolean {
  const myKey = normalizeOfficerKey(myOfficerName);
  if (!myKey) return true;
  const eff = normalizeOfficerKey(getEffectiveOfficer(ins, shop));
  if (!eff) return ins.source !== 'excel_register';
  return eff === myKey;
}

export function computeCombinedStage(ins: InspectionRecord): RegisterStage {
  if (ins.closedOnFoscos) return 'completed_closed';
  if (ins.outcome === 'clean') return 'completed_closed';

  const followupDone =
    Boolean(ins.reinspectionCompletedDate) ||
    Boolean(ins.followupDatesText?.trim()) ||
    Boolean(ins.followupRecommendation?.trim()) ||
    ins.reinspectionResult === 'complied';

  if (followupDone) {
    // Non-excel local entries marked complied count as completed
    if (ins.source !== 'excel_register' && ins.source !== 'combined' && ins.reinspectionResult === 'complied') {
      return 'completed_closed';
    }
    return 'followup_done_pending_close';
  }

  const replyDone =
    Boolean(ins.answersReceivedDate) ||
    Boolean(ins.replyReceivedFlag) ||
    Boolean(ins.replyInwardRef?.trim());

  if (replyDone) return 'reply_received_reinspection_due';

  const hasNotice =
    ins.outcome === 'notice_sec32' &&
    (Boolean(ins.noticeOfflineDate) ||
      Boolean(ins.noticeOnlineDate) ||
      Boolean(ins.noticeDueDate) ||
      ins.source !== 'excel_register');

  if (hasNotice || ins.outcome === 'panchnama_seizure' || ins.outcome === 'sample_taken') {
    return 'notice_issued_waiting_reply';
  }
  return 'notice_pending';
}

function stageToShopNoticeStatus(stage: RegisterStage): ShopNoticeStatus {
  switch (stage) {
    case 'completed_closed':
      return 'closed';
    case 'followup_done_pending_close':
    case 'reply_received_reinspection_due':
      return 'answers_received';
    case 'notice_issued_waiting_reply':
    case 'notice_pending':
      return 'notice_sent';
  }
}

export async function recomputeShopStatusFromInspections(shopId: string): Promise<void> {
  const shop = await db.shops.get(shopId);
  if (!shop) return;
  const remaining = await db.inspections.where('shopId').equals(shopId).toArray();
  const now = Date.now();
  if (remaining.length === 0) {
    await db.shops.update(shopId, {
      noticeStatus: 'none',
      lastInspectedDate: undefined,
      updatedAt: now,
    });
    return;
  }

  let hasEscalated = false;
  let hasAnswers = false;
  let hasOverdueNotice = false;
  let hasWaitingNotice = false;
  let hasClosed = false;
  let latestDate = '';

  for (const ins of remaining) {
    const insDate =
      ins.reinspectionCompletedDate ||
      ins.answersReceivedDate ||
      ins.noticeOnlineDate ||
      ins.noticeOfflineDate ||
      ins.visitDate ||
      '';
    if (insDate && (!latestDate || insDate > latestDate)) {
      latestDate = insDate;
    }

    if (ins.reinspectionResult === 'escalated_do') {
      hasEscalated = true;
      continue;
    }
    const stage = computeCombinedStage(ins);
    if (stage === 'reply_received_reinspection_due' || stage === 'followup_done_pending_close') {
      hasAnswers = true;
    } else if (stage === 'notice_issued_waiting_reply' || stage === 'notice_pending') {
      const diff = daysDiffFromToday(ins.noticeDueDate);
      if (diff !== null && diff < 0) hasOverdueNotice = true;
      else hasWaitingNotice = true;
    } else if (stage === 'completed_closed') {
      hasClosed = true;
    }
  }

  const nextStatus: ShopNoticeStatus = hasEscalated
    ? 'escalated'
    : hasAnswers
      ? 'answers_received'
      : hasOverdueNotice
        ? 'overdue'
        : hasWaitingNotice
          ? 'notice_sent'
          : hasClosed
            ? 'closed'
            : 'none';

  await db.shops.update(shopId, {
    noticeStatus: nextStatus,
    lastInspectedDate: latestDate || undefined,
    updatedAt: now,
  });
}

export async function importImprovementRegisterToDb(
  parsed: ParsedImprovementRegisterResult,
  selectedOfficerName = '',
  options?: { fillBlankFsoWithSelected?: boolean }
): Promise<RegisterImportSummary> {
  const now = Date.now();
  const today = todayISO();
  const cleanOfficer = cleanOfficerOrEmpty(selectedOfficerName);

  const existingProfile = await db.profile.get('default');
  const noticeDays = existingProfile?.defaultNoticeDays || 14;
  const reinspectDays = existingProfile?.defaultReinspectDays || 5;

  let createdShops = 0;
  let updatedShops = 0;
  let createdInspections = 0;
  let updatedInspections = 0;

  await db.transaction('rw', [db.shops, db.inspections, db.profile], async () => {
    if (cleanOfficer) {
      if (existingProfile) {
        await db.profile.update('default', {
          registerFsoName: cleanOfficer,
          name: existingProfile.name || cleanOfficer,
          updatedAt: now,
        });
      } else {
        await db.profile.put({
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
        });
      }
    }

    const liveShops = await db.shops.toArray();
    const liveInspections = await db.inspections.toArray();

    const shopByLic = new Map<string, FboShop>();
    for (const s of liveShops) {
      const lic = (s.fssaiNo || '').replace(/\s+/g, '');
      if (lic) shopByLic.set(lic, s);
    }

    const inspByKey = new Map<string, InspectionRecord>();
    for (const ins of liveInspections) {
      inspByKey.set(`${ins.shopId}::${ins.visitDate}`, ins);
    }

    const shopsToPut = new Map<string, FboShop>();
    const inspsToPut = new Map<string, InspectionRecord>();

    for (const row of parsed.rows) {
      const cleanLic = (row.fssaiNo || '').replace(/\s+/g, '');
      let shop = cleanLic ? shopByLic.get(cleanLic) : undefined;
      if (!shop) {
        shop = findMatchingShop(liveShops, cleanLic, row.shopName, '', '') || undefined;
      }

      const visitDate = row.inspectionDateIso || today;
      const stageStatus = stageToShopNoticeStatus(row.stage);
      const rowFsoClean = cleanOfficerOrEmpty(row.fsoName);
      const resolvedRowFso =
        rowFsoClean || (options?.fillBlankFsoWithSelected && cleanOfficer ? cleanOfficer : '');

      if (!shop) {
        const newShop: FboShop = {
          id: uid('shop'),
          shopName: row.shopName,
          ownerName: row.ownerName,
          fssaiNo: cleanLic,
          phone: '',
          address: row.address,
          wardArea: row.wardArea,
          category: 'General',
          noticeStatus: stageStatus,
          lastInspectedDate: visitDate,
          assignedFsoName: resolvedRowFso || undefined,
          createdAt: now,
          updatedAt: now,
        };
        liveShops.push(newShop);
        if (cleanLic) shopByLic.set(cleanLic, newShop);
        shop = newShop;
        shopsToPut.set(shop.id, shop);
        createdShops++;
      } else {
        const existingShopFso = cleanOfficerOrEmpty(shop.assignedFsoName);
        const mergedShop: FboShop = {
          ...shop,
          ownerName: shop.ownerName || row.ownerName,
          address: shop.address || row.address,
          wardArea: shop.wardArea || row.wardArea,
          assignedFsoName: existingShopFso || resolvedRowFso || undefined,
          lastInspectedDate:
            !shop.lastInspectedDate || visitDate >= shop.lastInspectedDate
              ? visitDate
              : shop.lastInspectedDate,
          noticeStatus:
            shop.noticeStatus === 'escalated'
              ? 'escalated'
              : row.stage === 'completed_closed'
                ? 'closed'
                : stageStatus,
          updatedAt: now,
        };
        if (cleanLic) shopByLic.set(cleanLic, mergedShop);
        shopsToPut.set(mergedShop.id, mergedShop);
        shop = mergedShop;
        updatedShops++;
      }

      const noticeBase = row.noticeOfflineDateIso || row.noticeOnlineDateIso || visitDate;
      const noticeDueDate =
        row.noticeOfflineDateIso || row.noticeOnlineDateIso ? addDaysISO(noticeBase, noticeDays) : undefined;
      const replyBase = row.replyDateIso || (row.replyReceived ? today : undefined);
      const reinspectDue =
        row.replyReceived && !row.followupDone && !row.closedOnFoscos && replyBase
          ? addDaysISO(replyBase, reinspectDays)
          : undefined;

      const lookupKey = `${shop.id}::${visitDate}`;
      const existingIns = inspByKey.get(lookupKey);

      const isNonEmptyText = (s?: string) => Boolean(s && !/^(n\/?a|nil|none)$/i.test(s.trim()));
      const summaryNotes = [
        isNonEmptyText(row.followupRecommendation) ? row.followupRecommendation : '',
        isNonEmptyText(row.finalRemark) ? row.finalRemark : '',
        isNonEmptyText(row.hearingOrder) ? `Hearing: ${row.hearingOrder}` : '',
      ]
        .filter(Boolean)
        .join(' · ');

      const rawExtra: Record<string, string> = {
        ...(existingIns?.extraFields || {}),
        rawFirmAndAddress: row.rawFirmAndAddress,
        rawNoticeOffline: row.noticeOfflineRaw,
        rawNoticeOnline: row.noticeOnlineRaw,
        rawReply: row.replyRaw,
        rawFollowup: row.followupDatesText,
        rawFollowupRec: row.followupRecommendation,
        rawHearingDate: row.hearingDateRaw,
        rawHearingOrder: row.hearingOrder,
        rawPostInspection: row.postInspectionRaw,
        rawPostRec: row.postRecommendation,
        rawSuspension: row.suspensionStatus,
        rawAppeal: row.appealStatus,
        rawRemark: row.finalRemark,
      };

      if (existingIns) {
        const nextSource =
          existingIns.source && existingIns.source !== 'excel_register' ? 'combined' : 'excel_register';
        const existingInsFso = cleanOfficerOrEmpty(existingIns.assignedFsoName);
        const mergedIns: InspectionRecord = {
          ...existingIns,
          source: nextSource,
          registerSrNo: row.srNo || existingIns.registerSrNo,
          assignedFsoName: resolvedRowFso || existingInsFso || undefined,
          // Preserve manual tag override if officer already claimed this case
          taggedToFsoName: existingIns.taggedToFsoName,
          taggedAt: existingIns.taggedAt,
          tagNote: existingIns.tagNote,
          noticeOfflineDate: row.noticeOfflineDateIso || existingIns.noticeOfflineDate,
          noticeOnlineDate: row.noticeOnlineDateIso || existingIns.noticeOnlineDate,
          noticeDueDate: noticeDueDate || existingIns.noticeDueDate,
          replyInwardRef: row.replyInwardRef || existingIns.replyInwardRef,
          replyReceivedFlag: row.replyReceived || existingIns.replyReceivedFlag,
          answersReceivedDate: row.replyDateIso || existingIns.answersReceivedDate,
          answersSummary:
            row.replyInwardRef && !existingIns.answersSummary
              ? `Reply Ref: ${row.replyRaw}`
              : existingIns.answersSummary,
          reinspectionDueDate: reinspectDue || existingIns.reinspectionDueDate,
          reinspectionCompletedDate: row.followupDateIso || existingIns.reinspectionCompletedDate,
          followupDatesText: row.followupDatesText || existingIns.followupDatesText,
          followupRecommendation: row.followupRecommendation || existingIns.followupRecommendation,
          hearingDate: row.hearingDateIso || existingIns.hearingDate,
          hearingOrder: row.hearingOrder || existingIns.hearingOrder,
          postInspectionDate: row.postInspectionRaw || existingIns.postInspectionDate,
          postRecommendation: row.postRecommendation || existingIns.postRecommendation,
          suspensionStatus: row.suspensionStatus || existingIns.suspensionStatus,
          appealStatus: row.appealStatus || existingIns.appealStatus,
          finalRemark: row.finalRemark || existingIns.finalRemark,
          closedOnFoscos: row.closedOnFoscos || existingIns.closedOnFoscos,
          reinspectionResult: row.closedOnFoscos ? 'complied' : existingIns.reinspectionResult,
          dataQualityNote: row.dataQualityNotes.join('; ') || undefined,
          extraFields: rawExtra,
          notes: existingIns.notes || summaryNotes || '',
          updatedAt: now,
        };
        inspByKey.set(lookupKey, mergedIns);
        inspsToPut.set(mergedIns.id, mergedIns);
        updatedInspections++;
      } else {
        const freshIns: InspectionRecord = {
          id: uid('ins'),
          shopId: shop.id,
          visitType: 'routine',
          visitDate,
          notes: summaryNotes,
          defects: [],
          outcome: 'notice_sec32',
          source: 'excel_register',
          registerSrNo: row.srNo,
          assignedFsoName: resolvedRowFso || undefined,
          noticeOfflineDate: row.noticeOfflineDateIso,
          noticeOnlineDate: row.noticeOnlineDateIso,
          noticeDueDate,
          replyInwardRef: row.replyInwardRef,
          replyReceivedFlag: row.replyReceived,
          answersReceivedDate: row.replyDateIso,
          answersSummary: row.replyRaw ? `Register Reply: ${row.replyRaw}` : undefined,
          reinspectionDueDate: reinspectDue,
          reinspectionCompletedDate: row.followupDateIso,
          reinspectionResult: row.closedOnFoscos ? 'complied' : undefined,
          followupDatesText: row.followupDatesText || undefined,
          followupRecommendation: row.followupRecommendation || undefined,
          hearingDate: row.hearingDateIso,
          hearingOrder: row.hearingOrder || undefined,
          postInspectionDate: row.postInspectionRaw || undefined,
          postRecommendation: row.postRecommendation || undefined,
          suspensionStatus: row.suspensionStatus || undefined,
          appealStatus: row.appealStatus || undefined,
          finalRemark: row.finalRemark || undefined,
          closedOnFoscos: row.closedOnFoscos,
          dataQualityNote: row.dataQualityNotes.join('; ') || undefined,
          extraFields: rawExtra,
          createdAt: now,
          updatedAt: now,
        };
        inspByKey.set(lookupKey, freshIns);
        inspsToPut.set(freshIns.id, freshIns);
        createdInspections++;
      }
    }

    if (shopsToPut.size > 0) {
      await db.shops.bulkPut(Array.from(shopsToPut.values()));
    }
    if (inspsToPut.size > 0) {
      await db.inspections.bulkPut(Array.from(inspsToPut.values()));
    }
  });

  return {
    totalRows: parsed.rows.length,
    createdShops,
    updatedShops,
    createdInspections,
    updatedInspections,
    selectedOfficer: cleanOfficer,
  };
}

export async function tagInspectionsToOfficer(
  inspectionIds: string[],
  targetOfficerName: string,
  note?: string
): Promise<void> {
  const cleanName = targetOfficerName.trim();
  if (!cleanName || inspectionIds.length === 0) return;
  const now = Date.now();

  await db.transaction('rw', [db.inspections, db.shops], async () => {
    const records = await db.inspections.bulkGet(inspectionIds);
    const shopIds = new Set<string>();
    for (const ins of records) {
      if (!ins) continue;
      shopIds.add(ins.shopId);
      const insBlank = isBlankOfficerName(ins.assignedFsoName);
      await db.inspections.update(ins.id, {
        assignedFsoName: insBlank ? cleanName : ins.assignedFsoName,
        taggedToFsoName: insBlank ? undefined : cleanName,
        taggedAt: now,
        tagNote: insBlank ? undefined : note?.trim() || ins.tagNote || 'Complaint / Follow-up claimed',
        updatedAt: now,
      });
    }
    for (const sid of shopIds) {
      const shop = await db.shops.get(sid);
      const shopIns = await db.inspections.where('shopId').equals(sid).toArray();
      const latestIns = shopIns.sort((a, b) => b.visitDate.localeCompare(a.visitDate))[0];
      const latestDate = latestIns
        ? latestIns.reinspectionCompletedDate ||
          latestIns.answersReceivedDate ||
          latestIns.noticeOnlineDate ||
          latestIns.noticeOfflineDate ||
          latestIns.visitDate
        : shop?.lastInspectedDate;
      const shopBlank = !shop?.assignedFsoName || isBlankOfficerName(shop.assignedFsoName);
      await db.shops.update(sid, {
        assignedFsoName: shopBlank ? cleanName : shop?.assignedFsoName,
        taggedToFsoName: shopBlank ? undefined : cleanName,
        tagNote: shopBlank ? undefined : note?.trim() || 'Tagged to active officer',
        lastInspectedDate:
          !shop?.lastInspectedDate || (latestDate && latestDate >= shop.lastInspectedDate)
            ? latestDate
            : shop.lastInspectedDate,
        noticeStatus: latestIns ? stageToShopNoticeStatus(computeCombinedStage(latestIns)) : shop?.noticeStatus,
        updatedAt: now,
      });
    }
  });
}

export async function untagInspections(inspectionIds: string[]): Promise<void> {
  if (inspectionIds.length === 0) return;
  const now = Date.now();
  await db.transaction('rw', [db.inspections, db.shops], async () => {
    const records = await db.inspections.bulkGet(inspectionIds);
    const shopIds = new Set<string>();
    for (const ins of records) {
      if (!ins) continue;
      shopIds.add(ins.shopId);
      await db.inspections.update(ins.id, {
        taggedToFsoName: undefined,
        taggedAt: undefined,
        tagNote: undefined,
        updatedAt: now,
      });
    }
    for (const sid of shopIds) {
      await db.shops.update(sid, {
        taggedToFsoName: undefined,
        tagNote: undefined,
        updatedAt: now,
      });
    }
  });
}

export async function tagShopToOfficer(
  shopId: string,
  targetOfficerName: string,
  note?: string
): Promise<void> {
  const cleanName = targetOfficerName.trim();
  if (!cleanName || isBlankOfficerName(cleanName)) return;
  const now = Date.now();
  await db.transaction('rw', [db.shops, db.inspections], async () => {
    const shop = await db.shops.get(shopId);
    const shopIns = await db.inspections.where('shopId').equals(shopId).toArray();
    const latestIns = shopIns.sort((a, b) => b.visitDate.localeCompare(a.visitDate))[0];
    const latestDate = latestIns
      ? latestIns.reinspectionCompletedDate ||
        latestIns.answersReceivedDate ||
        latestIns.noticeOnlineDate ||
        latestIns.noticeOfflineDate ||
        latestIns.visitDate
      : shop?.lastInspectedDate;

    const shopHadBlankOfficer = !shop?.assignedFsoName || isBlankOfficerName(shop.assignedFsoName);

    await db.shops.update(shopId, {
      assignedFsoName: shopHadBlankOfficer ? cleanName : shop?.assignedFsoName,
      taggedToFsoName: shopHadBlankOfficer ? undefined : cleanName,
      tagNote: shopHadBlankOfficer ? undefined : note?.trim() || 'Tagged to active officer',
      lastInspectedDate:
        !shop?.lastInspectedDate || (latestDate && latestDate >= shop.lastInspectedDate)
          ? latestDate
          : shop.lastInspectedDate,
      noticeStatus: latestIns ? stageToShopNoticeStatus(computeCombinedStage(latestIns)) : shop?.noticeStatus,
      updatedAt: now,
    });
    for (const ins of shopIns) {
      const insBlank = isBlankOfficerName(ins.assignedFsoName);
      await db.inspections.update(ins.id, {
        assignedFsoName: insBlank ? cleanName : ins.assignedFsoName,
        taggedToFsoName: insBlank ? undefined : cleanName,
        taggedAt: now,
        tagNote: insBlank ? undefined : note?.trim() || 'Tagged via Shop Folder',
        updatedAt: now,
      });
    }
  });
}

export async function untagShopFromOfficer(shopId: string): Promise<void> {
  const now = Date.now();
  await db.transaction('rw', [db.shops, db.inspections], async () => {
    await db.shops.update(shopId, {
      taggedToFsoName: undefined,
      tagNote: undefined,
      updatedAt: now,
    });
    await db.inspections
      .where('shopId')
      .equals(shopId)
      .modify({
        taggedToFsoName: undefined,
        taggedAt: undefined,
        tagNote: undefined,
        updatedAt: now,
      });
  });
}

export function collectKnownOfficerNames(
  shops: Pick<FboShop, 'assignedFsoName' | 'taggedToFsoName'>[],
  inspections: Pick<InspectionRecord, 'assignedFsoName' | 'taggedToFsoName'>[],
  myOfficerName?: string
): string[] {
  const map = new Map<string, string>();
  const add = (val?: string) => {
    if (isBlankOfficerName(val)) return;
    const t = val!.trim();
    const k = normalizeOfficerKey(t);
    if (!map.has(k)) map.set(k, t);
  };
  add(myOfficerName);
  for (const s of shops) {
    add(s.assignedFsoName);
    add(s.taggedToFsoName);
  }
  for (const ins of inspections) {
    add(ins.assignedFsoName);
    add(ins.taggedToFsoName);
  }
  return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
}

export async function saveActiveRegisterOfficer(officerName: string): Promise<void> {
  const clean = officerName.trim();
  if (!clean) return;
  const base = await ensureDefaultProfile();
  await db.profile.put({
    ...base,
    registerFsoName: clean,
    name: base.name || clean,
    updatedAt: Date.now(),
  });
}

export async function updateRegisterCycleStatus(
  inspectionId: string,
  patch: Partial<
    Pick<
      InspectionRecord,
      | 'noticeOfflineDate'
      | 'noticeOnlineDate'
      | 'answersReceivedDate'
      | 'replyInwardRef'
      | 'replyReceivedFlag'
      | 'reinspectionCompletedDate'
      | 'followupDatesText'
      | 'followupRecommendation'
      | 'finalRemark'
      | 'closedOnFoscos'
    >
  >
): Promise<void> {
  const existing = await db.inspections.get(inspectionId);
  if (!existing) return;
  const now = Date.now();
  const profile = await db.profile.get('default');
  const noticeDays = profile?.defaultNoticeDays || 14;
  const reinspectDays = profile?.defaultReinspectDays || 5;

  const mergedExtra = { ...(existing.extraFields || {}) };
  if (patch.noticeOfflineDate !== undefined) delete mergedExtra.rawNoticeOffline;
  if (patch.noticeOnlineDate !== undefined) delete mergedExtra.rawNoticeOnline;
  if (patch.answersReceivedDate !== undefined || patch.replyInwardRef !== undefined) delete mergedExtra.rawReply;
  if (patch.reinspectionCompletedDate !== undefined || patch.followupDatesText !== undefined) delete mergedExtra.rawFollowup;
  if (patch.followupRecommendation !== undefined) delete mergedExtra.rawFollowupRec;
  if (patch.finalRemark !== undefined) delete mergedExtra.rawRemark;

  const next: InspectionRecord = {
    ...existing,
    ...patch,
    source: existing.source === 'excel_register' ? 'combined' : existing.source,
    noticeDueDate:
      patch.noticeOfflineDate || patch.noticeOnlineDate
        ? addDaysISO(patch.noticeOfflineDate || patch.noticeOnlineDate || existing.visitDate, noticeDays)
        : existing.noticeDueDate,
    reinspectionDueDate:
      patch.answersReceivedDate && !(patch.reinspectionCompletedDate || existing.reinspectionCompletedDate)
        ? addDaysISO(patch.answersReceivedDate, reinspectDays)
        : existing.reinspectionDueDate,
    reinspectionResult: patch.closedOnFoscos ? 'complied' : existing.reinspectionResult,
    extraFields: mergedExtra,
    updatedAt: now,
  };
  const stage = computeCombinedStage(next);
  const latestDate =
    next.reinspectionCompletedDate ||
    next.answersReceivedDate ||
    next.noticeOnlineDate ||
    next.noticeOfflineDate ||
    next.visitDate;

  await db.transaction('rw', [db.inspections, db.shops, db.registerRecords, db.recordChangeHistory], async () => {
    await db.inspections.put(next);
    const shop = await db.shops.get(existing.shopId);
    await db.shops.update(existing.shopId, {
      noticeStatus: stageToShopNoticeStatus(stage),
      lastInspectedDate:
        !shop?.lastInspectedDate || (latestDate && latestDate >= shop.lastInspectedDate)
          ? latestDate
          : shop.lastInspectedDate,
      updatedAt: now,
    });
    await syncManualInspectionLedger({ ins: next, shop, changedBy: profile?.name, now });
  });
}

export interface FullRegisterEntryInput {
  inspectionId?: string;
  shopId?: string;
  shopName: string;
  ownerName: string;
  fssaiNo: string;
  wardArea: string;
  address: string;
  assigneeName: string;
  registerSrNo?: string;
  visitDate: string;
  noticeOfflineDate?: string;
  noticeOnlineDate?: string;
  answersReceivedDate?: string;
  replyInwardRef?: string;
  replyReceivedFlag?: boolean;
  reinspectionCompletedDate?: string;
  followupDatesText?: string;
  followupRecommendation?: string;
  hearingDate?: string;
  hearingOrder?: string;
  postInspectionDate?: string;
  postRecommendation?: string;
  suspensionStatus?: string;
  appealStatus?: string;
  finalRemark?: string;
  closedOnFoscos?: boolean;
  customValues?: Record<string, string>;
}

export const CUSTOM_REGISTER_COL_PREFIX = 'customCol:';

export function collectCustomRegisterColumns(
  profile?: { customRegisterColumns?: string[] },
  inspections: InspectionRecord[] = []
): string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const raw of profile?.customRegisterColumns || []) {
    const clean = raw.trim();
    if (clean && !seen.has(clean.toLowerCase())) {
      seen.add(clean.toLowerCase());
      ordered.push(clean);
    }
  }
  for (const ins of inspections) {
    const extra = ins.extraFields || {};
    for (const key of Object.keys(extra)) {
      if (!key.startsWith(CUSTOM_REGISTER_COL_PREFIX)) continue;
      const col = key.slice(CUSTOM_REGISTER_COL_PREFIX.length).trim();
      if (col && !seen.has(col.toLowerCase())) {
        seen.add(col.toLowerCase());
        ordered.push(col);
      }
    }
  }
  return ordered;
}

export async function addCustomRegisterColumn(columnTitle: string): Promise<string[]> {
  const clean = columnTitle.trim();
  if (!clean) return [];
  const profile = (await db.profile.get('default')) || {
    id: 'default',
    name: '',
    designation: 'Food Safety Officer',
    fsoCode: '',
    talukaWard: '',
    district: '',
    officeAddress: 'Office of Assistant Commissioner (Food), FDA Maharashtra',
    defaultNoticeDays: 14,
    defaultReinspectDays: 5,
    updatedAt: Date.now(),
  };
  const current = profile.customRegisterColumns || [];
  if (current.some((c) => c.trim().toLowerCase() === clean.toLowerCase())) {
    return current;
  }
  const next = [...current, clean];
  await db.profile.put({ ...profile, customRegisterColumns: next, updatedAt: Date.now() });
  return next;
}

export async function removeCustomRegisterColumn(columnTitle: string): Promise<string[]> {
  const target = columnTitle.trim().toLowerCase();
  const profile = await db.profile.get('default');
  const next = (profile?.customRegisterColumns || []).filter(
    (c) => c.trim().toLowerCase() !== target
  );
  if (profile) {
    await db.profile.update('default', { customRegisterColumns: next, updatedAt: Date.now() });
  }
  const allIns = await db.inspections.toArray();
  const toPatch = allIns.filter((ins) => {
    const extra = ins.extraFields || {};
    return Object.keys(extra).some(
      (k) =>
        k.startsWith(CUSTOM_REGISTER_COL_PREFIX) &&
        k.slice(CUSTOM_REGISTER_COL_PREFIX.length).trim().toLowerCase() === target
    );
  });
  if (toPatch.length > 0) {
    await db.transaction('rw', db.inspections, async () => {
      for (const ins of toPatch) {
        const nextExtra = { ...(ins.extraFields || {}) };
        for (const k of Object.keys(nextExtra)) {
          if (
            k.startsWith(CUSTOM_REGISTER_COL_PREFIX) &&
            k.slice(CUSTOM_REGISTER_COL_PREFIX.length).trim().toLowerCase() === target
          ) {
            delete nextExtra[k];
          }
        }
        await db.inspections.update(ins.id, { extraFields: nextExtra, updatedAt: Date.now() });
      }
    });
  }
  return next;
}

export async function updateCustomRegisterCell(
  inspectionId: string,
  columnTitle: string,
  value: string
): Promise<void> {
  const existing = await db.inspections.get(inspectionId);
  if (!existing) return;
  const cleanCol = columnTitle.trim();
  if (!cleanCol) return;
  const nextExtra = { ...(existing.extraFields || {}) };
  const key = `${CUSTOM_REGISTER_COL_PREFIX}${cleanCol}`;
  const trimmedVal = value.trim();
  if (trimmedVal) {
    nextExtra[key] = trimmedVal;
  } else {
    delete nextExtra[key];
  }
  const now = Date.now();
  const updated: InspectionRecord = {
    ...existing,
    extraFields: nextExtra,
    updatedAt: now,
  };
  await db.transaction('rw', [db.inspections, db.shops, db.registerRecords, db.recordChangeHistory], async () => {
    await db.inspections.put(updated);
    const shop = await db.shops.get(existing.shopId);
    await syncManualInspectionLedger({ ins: updated, shop, now });
  });
}

export async function saveFullRegisterEntry(input: FullRegisterEntryInput): Promise<{ shopId: string; inspectionId: string }> {
  const now = Date.now();
  const profile = await db.profile.get('default');
  const noticeDays = profile?.defaultNoticeDays || 14;
  const reinspectDays = profile?.defaultReinspectDays || 5;
  const cleanName = input.shopName.trim() || 'Unnamed Establishment';
  const cleanLic = sanitizeFssaiInput(input.fssaiNo);
  const cleanAssignee = cleanOfficerOrEmpty(input.assigneeName);
  const isEditing = Boolean(input.inspectionId);

  let savedShopId = input.shopId || '';
  let savedInspectionId = input.inspectionId || '';

  await db.transaction('rw', [db.shops, db.inspections, db.registerRecords, db.recordChangeHistory], async () => {
    const existingIns = savedInspectionId ? await db.inspections.get(savedInspectionId) : undefined;
    if (existingIns && !savedShopId) savedShopId = existingIns.shopId;

    let shop = savedShopId ? await db.shops.get(savedShopId) : undefined;
    if (!shop && cleanLic) {
      shop = (await db.shops.where('fssaiNo').equals(cleanLic).first()) || undefined;
    }
    if (!shop) {
      const cleanNameKey = normalizeShopKey(cleanName);
      if (cleanNameKey.length >= 4) {
        const areaLower = input.wardArea.trim().toLowerCase();
        const candidates = await db.shops.toArray();
        shop = candidates.find((s) => {
          const sKey = normalizeShopKey(s.shopName);
          if (sKey !== cleanNameKey) return false;
          const sLic = sanitizeFssaiInput(s.fssaiNo);
          if (cleanLic.length === 14 && sLic.length === 14 && sLic !== cleanLic) return false;
          if (areaLower && s.wardArea.trim() && s.wardArea.trim().toLowerCase() !== areaLower && !cleanLic) {
            return false;
          }
          return true;
        });
      }
    }

    const noticeBase = input.noticeOfflineDate || input.noticeOnlineDate;
    const noticeDueDate = noticeBase ? addDaysISO(noticeBase, noticeDays) : existingIns?.noticeDueDate;
    const replyDone = Boolean(
      input.answersReceivedDate || input.replyInwardRef?.trim() || input.replyReceivedFlag
    );
    const reinspectDueDate =
      replyDone && !input.reinspectionCompletedDate && !input.followupDatesText?.trim() && !input.closedOnFoscos
        ? addDaysISO(input.answersReceivedDate || todayISO(), reinspectDays)
        : undefined;

    const tempIns: InspectionRecord = {
      id: existingIns?.id || uid('ins'),
      shopId: shop?.id || '',
      foscorisRefId: existingIns?.foscorisRefId,
      visitType: existingIns?.visitType || 'routine',
      visitDate: input.visitDate || todayISO(),
      notes: input.finalRemark?.trim() || existingIns?.notes || '',
      defects: existingIns?.defects || [],
      outcome: 'notice_sec32',
      source: existingIns?.source === 'excel_register' ? 'combined' : existingIns?.source || 'manual',
      registerSrNo: input.registerSrNo?.trim() || existingIns?.registerSrNo,
      assignedFsoName:
        isEditing && !cleanAssignee
          ? undefined
          : existingIns?.assignedFsoName || cleanAssignee || undefined,
      taggedToFsoName:
        isEditing && !cleanAssignee
          ? undefined
          : cleanAssignee &&
              existingIns?.assignedFsoName &&
              normalizeOfficerKey(cleanAssignee) !== normalizeOfficerKey(existingIns.assignedFsoName)
            ? cleanAssignee
            : existingIns?.taggedToFsoName && cleanAssignee
              ? cleanAssignee
              : existingIns?.taggedToFsoName,
      taggedAt: isEditing && !cleanAssignee ? undefined : cleanAssignee ? now : existingIns?.taggedAt,
      noticeOfflineDate: input.noticeOfflineDate || undefined,
      noticeOnlineDate: input.noticeOnlineDate || undefined,
      noticeDueDate,
      answersReceivedDate: input.answersReceivedDate || undefined,
      replyInwardRef: input.replyInwardRef?.trim() || undefined,
      replyReceivedFlag: replyDone,
      reinspectionDueDate: reinspectDueDate,
      reinspectionCompletedDate: input.reinspectionCompletedDate || undefined,
      followupDatesText: input.followupDatesText?.trim() || undefined,
      followupRecommendation: input.followupRecommendation?.trim() || undefined,
      hearingDate: input.hearingDate || undefined,
      hearingOrder: input.hearingOrder?.trim() || undefined,
      postInspectionDate: input.postInspectionDate?.trim() || undefined,
      postRecommendation: input.postRecommendation?.trim() || undefined,
      suspensionStatus: input.suspensionStatus?.trim() || undefined,
      appealStatus: input.appealStatus?.trim() || undefined,
      finalRemark: input.finalRemark?.trim() || undefined,
      closedOnFoscos: Boolean(input.closedOnFoscos),
      reinspectionResult: input.closedOnFoscos ? 'complied' : existingIns?.reinspectionResult,
      extraFields: (() => {
        const merged: Record<string, string> = {
          ...(existingIns?.extraFields || {}),
          rawFirmAndAddress: `${cleanName}${input.ownerName.trim() ? `, ${input.ownerName.trim()}` : ''}\n${input.address.trim() || input.wardArea.trim()}`.trim(),
          rawNoticeOffline: '',
          rawNoticeOnline: '',
          rawReply: '',
          rawFollowup: '',
          rawFollowupRec: input.followupRecommendation?.trim() || '',
          rawHearingDate: '',
          rawHearingOrder: input.hearingOrder?.trim() || '',
          rawPostInspection: input.postInspectionDate?.trim() || '',
          rawPostRec: input.postRecommendation?.trim() || '',
          rawSuspension: input.suspensionStatus?.trim() || '',
          rawAppeal: input.appealStatus?.trim() || '',
          rawRemark: input.finalRemark?.trim() || '',
        };
        if (input.customValues) {
          for (const [col, val] of Object.entries(input.customValues)) {
            const k = `${CUSTOM_REGISTER_COL_PREFIX}${col.trim()}`;
            if (val.trim()) {
              merged[k] = val.trim();
            } else {
              delete merged[k];
            }
          }
        }
        return merged;
      })(),
      createdAt: existingIns?.createdAt || now,
      updatedAt: now,
    };

    const stage = computeCombinedStage(tempIns);
    const stageNotice = stageToShopNoticeStatus(stage);
    const latestDate =
      tempIns.reinspectionCompletedDate ||
      tempIns.answersReceivedDate ||
      tempIns.noticeOnlineDate ||
      tempIns.noticeOfflineDate ||
      tempIns.visitDate;

    if (!shop) {
      const newShopId = uid('shop');
      const newShop: FboShop = {
        id: newShopId,
        shopName: cleanName,
        ownerName: input.ownerName.trim(),
        fssaiNo: cleanLic,
        phone: '',
        wardArea: input.wardArea.trim(),
        address: input.address.trim(),
        category: 'General',
        noticeStatus: stageNotice,
        lastInspectedDate: latestDate,
        assignedFsoName: cleanAssignee || undefined,
        createdAt: now,
        updatedAt: now,
      };
      await db.shops.put(newShop);
      savedShopId = newShopId;
    } else {
      savedShopId = shop.id;
      await db.shops.update(shop.id, {
        shopName: cleanName,
        ownerName: input.ownerName.trim(),
        fssaiNo: cleanLic,
        wardArea: input.wardArea.trim(),
        address: input.address.trim(),
        noticeStatus: stageNotice,
        lastInspectedDate:
          !shop.lastInspectedDate || latestDate >= shop.lastInspectedDate
            ? latestDate
            : shop.lastInspectedDate,
        assignedFsoName:
          isEditing && !cleanAssignee
            ? undefined
            : shop.assignedFsoName || cleanAssignee || undefined,
        taggedToFsoName:
          isEditing && !cleanAssignee
            ? undefined
            : cleanAssignee &&
                shop.assignedFsoName &&
                normalizeOfficerKey(cleanAssignee) !== normalizeOfficerKey(shop.assignedFsoName)
              ? cleanAssignee
              : cleanAssignee || shop.taggedToFsoName,
        updatedAt: now,
      });
    }

    tempIns.shopId = savedShopId;
    await db.inspections.put(tempIns);
    savedInspectionId = tempIns.id;
    const savedShop = await db.shops.get(savedShopId);
    await syncManualInspectionLedger({
      ins: tempIns,
      shop: savedShop,
      changedBy: profile?.name || cleanAssignee,
      now,
    });
  });

  return { shopId: savedShopId, inspectionId: savedInspectionId };
}

export async function syncUploadedFileMetadataToShop(params: {
  fileId: string;
  shopId: string | null;
  docCategory: DocCategory;
  detectedDate?: string;
  refNo?: string;
  fssaiNo?: string;
  notes?: string;
  extractedText?: string;
}): Promise<void> {
  const now = Date.now();
  const profile = await db.profile.get('default');
  const officerName = profile?.registerFsoName || profile?.name || undefined;
  const noticeDays = profile?.defaultNoticeDays || 14;
  const reinspectDays = profile?.defaultReinspectDays || 5;
  const existingFile = await db.files.get(params.fileId);
  if (!existingFile) return;

  await db.transaction('rw', [db.files, db.shops, db.inspections], async () => {
    await db.files.update(params.fileId, {
      shopId: params.shopId || null,
      linkedEntityType: params.shopId ? 'shop' : 'inbox',
      docCategory: params.docCategory,
      notes: params.notes?.trim() || undefined,
      extractedText: params.extractedText ?? existingFile.extractedText,
      extractedMeta: {
        ...existingFile.extractedMeta,
        detectedDate: params.detectedDate || existingFile.extractedMeta.detectedDate,
        refNo: params.refNo || existingFile.extractedMeta.refNo,
        fssaiNo: params.fssaiNo || existingFile.extractedMeta.fssaiNo,
      },
    });

    if (!params.shopId) return;
    const shop = await db.shops.get(params.shopId);
    if (!shop) return;
    const dateIso = params.detectedDate || existingFile.extractedMeta.detectedDate || todayISO();

    const shopPatch: Partial<FboShop> = { updatedAt: now };
    if (!shop.lastInspectedDate || dateIso >= shop.lastInspectedDate) {
      shopPatch.lastInspectedDate = dateIso;
    }

    if (params.docCategory === 'fbo_answers') {
      shopPatch.noticeStatus = 'answers_received';
      const active = await db.inspections
        .where('shopId')
        .equals(shop.id)
        .filter((i) => !i.closedOnFoscos && !i.reinspectionCompletedDate)
        .first();
      const reinspectDue = addDaysISO(dateIso, reinspectDays);
      if (active) {
        await db.inspections.update(active.id, {
          answersReceivedDate: dateIso,
          replyReceivedFlag: true,
          replyInwardRef: params.refNo || active.replyInwardRef,
          reinspectionDueDate: reinspectDue,
          source: active.source === 'excel_register' ? 'combined' : active.source,
          updatedAt: now,
        });
      } else {
        await db.inspections.put({
          id: uid('ins'),
          shopId: shop.id,
          visitType: 'routine',
          visitDate: dateIso,
          notes: params.notes?.trim() || `FBO Answers (${existingFile.fileName})`,
          defects: [],
          outcome: 'notice_sec32',
          source: 'pdf_upload',
          assignedFsoName: shop.taggedToFsoName || shop.assignedFsoName || officerName,
          answersReceivedDate: dateIso,
          replyInwardRef: params.refNo || undefined,
          replyReceivedFlag: true,
          reinspectionDueDate: reinspectDue,
          createdAt: now,
          updatedAt: now,
        });
      }
    } else if (params.docCategory === 'notice_sec32') {
      shopPatch.noticeStatus = 'notice_sent';
      const due = addDaysISO(dateIso, noticeDays);
      const active = await db.inspections
        .where('shopId')
        .equals(shop.id)
        .filter((i) => !i.closedOnFoscos && !i.reinspectionCompletedDate)
        .first();
      if (active) {
        await db.inspections.update(active.id, {
          outcome: 'notice_sec32',
          noticeOfflineDate: dateIso,
          noticeDueDate: due,
          noticeRefNo: params.refNo || active.noticeRefNo,
          source: active.source === 'excel_register' ? 'combined' : active.source,
          updatedAt: now,
        });
      } else {
        await db.inspections.put({
          id: uid('ins'),
          shopId: shop.id,
          visitType: 'routine',
          visitDate: dateIso,
          notes: params.notes?.trim() || `Sec 32 Notice (${existingFile.fileName})`,
          defects: [],
          outcome: 'notice_sec32',
          source: 'pdf_upload',
          assignedFsoName: shop.taggedToFsoName || shop.assignedFsoName || officerName,
          noticeOfflineDate: dateIso,
          noticeDueDate: due,
          noticeRefNo: params.refNo || undefined,
          createdAt: now,
          updatedAt: now,
        });
      }
    }

    await db.shops.update(shop.id, shopPatch);
  });
}
