import { addDaysISO, daysDiffFromToday, todayISO, uid } from '@/lib/db';
import { classifyRegisterStage } from '@/lib/registerParser';
import type { FboShop, InspectionRecord, ShopNoticeStatus } from '@/lib/types';
import { computeBusinessContentHash, normalizeFssaiDigits, normalizeOfficerDisplayName, normalizeShopNameKey } from '../normalizer';
import { computeShopAnchor } from '../keyResolver';
import type { CanonicalImprovementBusinessData } from '../types';

export function stageToNoticeStatus(stage: ReturnType<typeof classifyRegisterStage>): ShopNoticeStatus {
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

export function computeShopStatusFromMemory(
  shop: FboShop,
  shopInspections: InspectionRecord[]
): { noticeStatus: ShopNoticeStatus; lastInspectedDate?: string } {
  if (shopInspections.length === 0) {
    return { noticeStatus: shop.noticeStatus || 'none', lastInspectedDate: shop.lastInspectedDate };
  }

  let hasEscalated = false;
  let hasAnswers = false;
  let hasOverdueNotice = false;
  let hasWaitingNotice = false;
  let hasClosed = false;
  let latestDate = '';

  for (const ins of shopInspections) {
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
    const stage = classifyRegisterStage({
      closedOnFoscos: Boolean(ins.closedOnFoscos || ins.outcome === 'clean'),
      followupDone: Boolean(
        ins.reinspectionCompletedDate ||
          ins.followupDatesText?.trim() ||
          ins.followupRecommendation?.trim() ||
          ins.reinspectionResult === 'complied'
      ),
      replyReceived: Boolean(
        ins.answersReceivedDate || ins.replyReceivedFlag || ins.replyInwardRef?.trim()
      ),
      hasNoticeIssued: Boolean(
        ins.noticeOfflineDate || ins.noticeOnlineDate || ins.noticeDueDate
      ),
    });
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

  const noticeStatus: ShopNoticeStatus = hasEscalated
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

  return {
    noticeStatus,
    lastInspectedDate: latestDate || shop.lastInspectedDate,
  };
}

/**
 * Resolves a matching Shop strictly without dangerous fuzzy 11-digit cross-licence merges.
 */
export function resolveOrCreateShopForImport(params: {
  canonical: CanonicalImprovementBusinessData;
  preferredShopId?: string;
  shopById: Map<string, FboShop>;
  shopByLic: Map<string, FboShop>;
  shopsList: FboShop[];
  resolvedOfficerName: string;
  now: number;
  noticeDays: number;
  reinspectDays: number;
}): {
  shop: FboShop;
  created: boolean;
  updated: boolean;
} {
  const { canonical, shopById, shopByLic, shopsList, now } = params;
  const cleanLic = normalizeFssaiDigits(canonical.fssaiNo) || canonical.fssaiNo.replace(/\s+/g, '');
  const valid14Lic = /^\d{14}$/.test(cleanLic) ? cleanLic : '';

  let shop: FboShop | undefined;
  if (params.preferredShopId) {
    shop = shopById.get(params.preferredShopId);
  }
  if (!shop && cleanLic) {
    const tKey = normalizeShopNameKey(canonical.shopName);
    const isSyntheticTarget = !tKey || tKey.startsWith('fssai ');
    const exactLicNameKey = !isSyntheticTarget ? `${cleanLic}::${tKey}` : '';
    const byExact = exactLicNameKey ? shopByLic.get(exactLicNameKey) : undefined;
    if (byExact) {
      shop = byExact;
    } else {
      const targetAnchor = computeShopAnchor(canonical.shopName, cleanLic, canonical.wardArea || canonical.address);
      const anchorOrLicCandidate = (targetAnchor ? shopByLic.get(targetAnchor) : undefined) || shopByLic.get(cleanLic);
      if (anchorOrLicCandidate) {
        const cKey = normalizeShopNameKey(anchorOrLicCandidate.shopName);
        const isSyntheticCand = !cKey || cKey.startsWith('fssai ');
        if (isSyntheticTarget || isSyntheticCand || tKey === cKey) {
          shop = anchorOrLicCandidate;
        }
      }
    }
  }
  if (!shop) {
    const targetNameKey = normalizeShopNameKey(canonical.shopName);
    const targetWardLower = canonical.wardArea.trim().toLowerCase();
    if (targetNameKey.length >= 3) {
      shop = shopsList.find((s) => {
        const sLic = normalizeFssaiDigits(s.fssaiNo);
        // CRITICAL SAFETY GUARD: Never merge two records carrying distinct valid 14-digit FSSAI numbers
        if (valid14Lic && /^\d{14}$/.test(sLic) && sLic !== valid14Lic) return false;
        const sKey = normalizeShopNameKey(s.shopName);
        if (sKey !== targetNameKey) return false;
        if (targetWardLower && s.wardArea.trim() && s.wardArea.trim().toLowerCase() !== targetWardLower && !valid14Lic) {
          return false;
        }
        return true;
      });
    }
  }

  const stage = classifyRegisterStage({
    closedOnFoscos: canonical.closedOnFoscos,
    followupDone: Boolean(
      canonical.followupDateIso || canonical.followupDatesText || canonical.followupRecommendation
    ),
    replyReceived: canonical.replyReceived,
    hasNoticeIssued: Boolean(canonical.noticeOfflineDateIso || canonical.noticeOnlineDateIso),
  });
  const stageStatus = stageToNoticeStatus(stage);
  const visitDate = canonical.inspectionDateIso || todayISO();

  if (!shop) {
    const fresh: FboShop = {
      id: uid('shop'),
      shopName: canonical.shopName || 'Unnamed Establishment',
      ownerName: canonical.ownerName || '',
      fssaiNo: cleanLic,
      phone: '',
      address: canonical.address || '',
      wardArea: canonical.wardArea || '',
      category: 'General',
      noticeStatus: stageStatus,
      lastInspectedDate: visitDate,
      assignedFsoName: params.resolvedOfficerName || undefined,
      createdAt: now,
      updatedAt: now,
    };
    shopById.set(fresh.id, fresh);
    const freshKey = normalizeShopNameKey(fresh.shopName);
    if (cleanLic && freshKey && !freshKey.startsWith('fssai ')) {
      shopByLic.set(`${cleanLic}::${freshKey}`, fresh);
    }
    const freshAnchor = computeShopAnchor(fresh.shopName, cleanLic, fresh.wardArea || fresh.address);
    if (freshAnchor && !shopByLic.has(freshAnchor)) shopByLic.set(freshAnchor, fresh);
    if (cleanLic && !shopByLic.has(cleanLic)) shopByLic.set(cleanLic, fresh);
    shopsList.push(fresh);
    return { shop: fresh, created: true, updated: false };
  }

  const existingOfficer = normalizeOfficerDisplayName(shop.assignedFsoName);
  const nextShop: FboShop = {
    ...shop,
    shopName: canonical.shopName || shop.shopName,
    ownerName: canonical.ownerName || shop.ownerName,
    fssaiNo: cleanLic || shop.fssaiNo,
    address: canonical.address || shop.address,
    wardArea: canonical.wardArea || shop.wardArea,
    assignedFsoName: existingOfficer || params.resolvedOfficerName || undefined,
    lastInspectedDate:
      !shop.lastInspectedDate || visitDate >= shop.lastInspectedDate
        ? visitDate
        : shop.lastInspectedDate,
    updatedAt: now,
  };

  shopById.set(nextShop.id, nextShop);
  const nextKey = normalizeShopNameKey(nextShop.shopName);
  if (cleanLic && nextKey && !nextKey.startsWith('fssai ')) {
    shopByLic.set(`${cleanLic}::${nextKey}`, nextShop);
  }
  const nextAnchor = computeShopAnchor(nextShop.shopName, cleanLic, nextShop.wardArea || nextShop.address);
  if (nextAnchor && !shopByLic.has(nextAnchor)) shopByLic.set(nextAnchor, nextShop);
  if (cleanLic && !shopByLic.has(cleanLic)) shopByLic.set(cleanLic, nextShop);
  const idx = shopsList.findIndex((x) => x.id === nextShop.id);
  if (idx >= 0) shopsList[idx] = nextShop;

  return { shop: nextShop, created: false, updated: true };
}

export function buildInspectionEntityFromCanonical(params: {
  existingIns?: InspectionRecord;
  shop: FboShop;
  canonical: CanonicalImprovementBusinessData;
  businessKey: string;
  nextVersion: number;
  batchId: string;
  resolvedOfficerName: string;
  now: number;
  noticeDays: number;
  reinspectDays: number;
}): {
  inspection: InspectionRecord;
  normalizedCanonical: CanonicalImprovementBusinessData;
  contentHash: string;
} {
  const { existingIns, shop, canonical, businessKey, nextVersion, batchId, now } = params;
  const effectiveCanonical: CanonicalImprovementBusinessData = {
    ...canonical,
    fsoName: canonical.fsoName || params.resolvedOfficerName || '',
  };

  const visitDate = effectiveCanonical.inspectionDateIso || existingIns?.visitDate || todayISO();
  const noticeBase =
    effectiveCanonical.noticeOfflineDateIso || effectiveCanonical.noticeOnlineDateIso || visitDate;
  const noticeDueDate =
    effectiveCanonical.noticeOfflineDateIso || effectiveCanonical.noticeOnlineDateIso
      ? addDaysISO(noticeBase, params.noticeDays)
      : undefined;

  const followupDone = Boolean(
    effectiveCanonical.followupDateIso ||
      effectiveCanonical.followupDatesText ||
      effectiveCanonical.followupRecommendation
  );
  const replyBase =
    effectiveCanonical.replyDateIso || (effectiveCanonical.replyReceived ? todayISO() : undefined);
  const reinspectDue =
    effectiveCanonical.replyReceived && !followupDone && !effectiveCanonical.closedOnFoscos && replyBase
      ? addDaysISO(replyBase, params.reinspectDays)
      : undefined;

  const isNonEmptyText = (s?: string) => Boolean(s && !/^(n\/?a|nil|none)$/i.test(s.trim()));
  const summaryNotes = [
    isNonEmptyText(effectiveCanonical.followupRecommendation)
      ? effectiveCanonical.followupRecommendation
      : '',
    isNonEmptyText(effectiveCanonical.finalRemark) ? effectiveCanonical.finalRemark : '',
    isNonEmptyText(effectiveCanonical.hearingOrder) ? `Hearing: ${effectiveCanonical.hearingOrder}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const extraFields: Record<string, string> = {};
  if (existingIns?.extraFields) {
    for (const [k, v] of Object.entries(existingIns.extraFields)) {
      if (!k.startsWith('customCol:')) extraFields[k] = v;
    }
  }
  extraFields.rawInspectionDate = effectiveCanonical.inspectionDateIso;
  if (effectiveCanonical.replyPortalUploadDateIso) {
    extraFields.replyPortalUploadDateIso = effectiveCanonical.replyPortalUploadDateIso;
  } else {
    delete extraFields.replyPortalUploadDateIso;
  }
  extraFields.rawFirmAndAddress = [
    effectiveCanonical.shopName + (effectiveCanonical.ownerName ? `, ${effectiveCanonical.ownerName}` : ''),
    effectiveCanonical.address,
  ]
    .filter(Boolean)
    .join('\n');

  for (const [col, val] of Object.entries(effectiveCanonical.customColumns || {})) {
    if (val?.trim()) {
      extraFields[`customCol:${col.trim()}`] = val.trim();
    }
  }

  const contentHash = computeBusinessContentHash(effectiveCanonical);
  const nextSource =
    existingIns?.source && existingIns.source !== 'excel_register' ? 'combined' : 'excel_register';

  const inspection: InspectionRecord = {
    id: existingIns?.id || uid('ins'),
    shopId: shop.id,
    foscorisRefId: existingIns?.foscorisRefId,
    visitType: existingIns?.visitType || 'routine',
    visitDate,
    notes: summaryNotes || existingIns?.notes || '',
    defects: existingIns?.defects || [],
    outcome: existingIns?.outcome || 'notice_sec32',
    source: nextSource,
    registerSrNo: effectiveCanonical.srNo || undefined,
    assignedFsoName: effectiveCanonical.fsoName || undefined,
    taggedToFsoName: existingIns?.taggedToFsoName,
    taggedAt: existingIns?.taggedAt,
    tagNote: existingIns?.tagNote,
    noticeRefNo: existingIns?.noticeRefNo,
    noticeOfflineDate: effectiveCanonical.noticeOfflineDateIso || undefined,
    noticeOnlineDate: effectiveCanonical.noticeOnlineDateIso || undefined,
    noticeDueDate,
    replyInwardRef: effectiveCanonical.replyInwardRef || undefined,
    replyReceivedFlag: effectiveCanonical.replyReceived,
    answersReceivedDate: effectiveCanonical.replyDateIso || undefined,
    answersSummary:
      effectiveCanonical.replyInwardRef || effectiveCanonical.replyDateIso
        ? `Reply Ref: ${effectiveCanonical.replyInwardRef || effectiveCanonical.replyDateIso}`
        : undefined,
    reinspectionDueDate: reinspectDue,
    reinspectionCompletedDate: effectiveCanonical.followupDateIso || undefined,
    reinspectionResult: effectiveCanonical.closedOnFoscos
      ? 'complied'
      : existingIns?.reinspectionResult === 'escalated_do'
        ? 'escalated_do'
        : undefined,
    followupDatesText: effectiveCanonical.followupDatesText || undefined,
    followupRecommendation: effectiveCanonical.followupRecommendation || undefined,
    hearingDate: effectiveCanonical.hearingDateIso || undefined,
    hearingOrder: effectiveCanonical.hearingOrder || undefined,
    postInspectionDate: effectiveCanonical.postInspectionRaw || undefined,
    postRecommendation: effectiveCanonical.postRecommendation || undefined,
    suspensionStatus: effectiveCanonical.suspensionStatus || undefined,
    appealStatus: effectiveCanonical.appealStatus || undefined,
    finalRemark: effectiveCanonical.finalRemark || undefined,
    closedOnFoscos: effectiveCanonical.closedOnFoscos,
    extraFields,
    registerType: 'improvement_register',
    businessKey,
    contentHash,
    version: nextVersion,
    lastImportBatchId: batchId,
    createdAt: existingIns?.createdAt || now,
    updatedAt: now,
  };

  return {
    inspection,
    normalizedCanonical: effectiveCanonical,
    contentHash,
  };
}
