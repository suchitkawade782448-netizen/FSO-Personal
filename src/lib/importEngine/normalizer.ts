import {
  classifyRegisterStage,
  parseFirmAndAddressBlock,
  parseRegisterDateCell,
  type RegisterStage,
} from '@/lib/registerParser';
import type { FboShop, InspectionRecord } from '@/lib/types';
import { computeCanonicalObjectSha256 } from './fileHasher';
import type {
  CanonicalImprovementBusinessData,
  CellPresence,
  NormalizedFieldCell,
} from './types';

export const EXPLICIT_CLEAR_TOKEN = '--CLEAR--';

export function normalizeWhitespaceCollapse(val: string | undefined | null): string {
  return String(val ?? '')
    .replace(/\u00A0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeMultilineText(val: string | undefined | null): string {
  return String(val ?? '')
    .replace(/\u00A0/g, ' ')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

export function normalizeBlankSentinel(val: string | undefined | null): string {
  const s = normalizeWhitespaceCollapse(val);
  if (!s) return '';
  if (/^(?:n\.?\s*\/?\s*a\.?|nil|none|[-–—]+|null)$/i.test(s)) return '';
  return s;
}

export function normalizeFssaiDigits(val: string | undefined | null): string {
  const digits = String(val ?? '').replace(/\D/g, '');
  return digits.slice(0, 14);
}

export function normalizeOfficerDisplayName(val: string | undefined | null): string {
  const clean = normalizeWhitespaceCollapse(val);
  if (!clean || /^unassigned(\s+fso)?$/i.test(clean)) return '';
  return clean;
}

export function normalizeShopNameKey(raw: string | undefined | null): string {
  return normalizeWhitespaceCollapse(raw)
    .replace(/\uFFFD+/g, ' ')
    .replace(/^(?:m\s*\/\s*s\.?|ms\.?|messrs\.?)\s+/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeClosedStatusFlag(val: string | undefined | null): {
  closed: boolean;
  explicitStatusText: string;
} {
  const s = normalizeWhitespaceCollapse(val);
  if (!s) return { closed: false, explicitStatusText: '' };
  if (/^(yes|closed|complied|completed|true|1)$/i.test(s)) {
    return { closed: true, explicitStatusText: '' };
  }
  if (/^(no|open|pending|false|0|n\/?a|nil|none|-+)$/i.test(s)) {
    return { closed: false, explicitStatusText: '' };
  }
  return { closed: false, explicitStatusText: s };
}

export interface RawMappedRowInput {
  rowNumber: number;
  mappedFields: Record<string, { raw: string; presence: CellPresence }>;
  customColumns: Record<string, { raw: string; presence: CellPresence }>;
}

export interface NormalizedImprovementRowResult {
  rowNumber: number;
  explicitRef: string;
  rawFirmAndAddress: string;
  canonical: CanonicalImprovementBusinessData;
  presenceMap: Record<string, CellPresence>;
  clearRequestedFields: string[];
  rawByField: Record<string, string>;
  stage: RegisterStage;
  isFsoBlank: boolean;
  warnings: string[];
  validationErrors: string[];
  displayTitle: string;
  displaySubtitle: string;
}

function readCell(
  input: RawMappedRowInput,
  fieldKey: string
): { raw: string; presence: CellPresence; clearRequested: boolean } {
  const entry = input.mappedFields[fieldKey];
  if (!entry) {
    return { raw: '', presence: 'missing_column', clearRequested: false };
  }
  const trimmed = entry.raw.trim();
  if (trimmed === EXPLICIT_CLEAR_TOKEN) {
    return { raw: '', presence: 'present', clearRequested: true };
  }
  const hasMeaningfulContent = Boolean(normalizeBlankSentinel(trimmed));
  return {
    raw: entry.raw,
    presence: hasMeaningfulContent ? 'present' : 'blank_cell',
    clearRequested: false,
  };
}

function normalizeDateOrRefCell(raw: string, presence: CellPresence): NormalizedFieldCell {
  const trimmed = normalizeWhitespaceCollapse(raw);
  if (!trimmed) {
    return { raw: '', normalized: '', presence };
  }
  const parsed = parseRegisterDateCell(trimmed);
  return {
    raw: trimmed,
    normalized: parsed.primaryIso || trimmed,
    presence,
    secondaryIso: parsed.secondaryIso,
    inwardOrFlag: parsed.inwardOrFlag,
    isYes: parsed.isYes,
    isNoOrNa: parsed.isNoOrNa,
    warning: parsed.warning,
  };
}

export function normalizeImprovementRow(input: RawMappedRowInput): NormalizedImprovementRowResult {
  const warnings: string[] = [];
  const validationErrors: string[] = [];
  const presenceMap: Record<string, CellPresence> = {};
  const clearRequestedFields: string[] = [];
  const rawByField: Record<string, string> = {};

  const getField = (key: string) => {
    const res = readCell(input, key);
    presenceMap[key] = res.presence;
    rawByField[key] = res.raw;
    if (res.clearRequested) clearRequestedFields.push(key);
    return res;
  };

  const explicitRefCell = getField('explicitRef');
  const srNoCell = getField('srNo');
  const fsoCell = getField('fsoName');
  const inspDateCell = getField('inspectionDate');
  const firmAddrCell = getField('firmAndAddress');
  const shopNameCell = getField('shopName');
  const addressCell = getField('address');
  const wardCell = getField('wardArea');
  const licCell = getField('licenceNo');
  const noticeOffCell = getField('noticeOffline');
  const noticeOnCell = getField('noticeOnline');
  const replyCellRaw = getField('replySubmitted');
  const followupDateRaw = getField('followupDate');
  const followupRecCell = getField('followupRec');
  const hearingDateRaw = getField('hearingDate');
  const hearingOrderCell = getField('hearingOrder');
  const postInspCell = getField('postInspection');
  const postRecCell = getField('postRec');
  const suspCell = getField('suspension');
  const appealCell = getField('appeal');
  const remarkCell = getField('remark');
  const closedCell = getField('closedOnFoscos');

  const rawCombinedFirm = normalizeMultilineText(firmAddrCell.raw);
  const directShop = normalizeWhitespaceCollapse(shopNameCell.raw);
  const directAddr = normalizeWhitespaceCollapse(addressCell.raw);
  const directWard = normalizeWhitespaceCollapse(wardCell.raw);

  let shopName = directShop;
  let ownerName = '';
  let address = directAddr;
  let wardArea = directWard;
  let rawFirmAndAddress = rawCombinedFirm;

  if (rawCombinedFirm) {
    const parsedFirm = parseFirmAndAddressBlock(rawCombinedFirm);
    if (!shopName) shopName = parsedFirm.shopName === 'Unnamed Establishment' ? '' : parsedFirm.shopName;
    ownerName = parsedFirm.ownerName;
    if (!address) address = parsedFirm.address;
    if (!wardArea) wardArea = parsedFirm.wardArea;
  } else if (directShop) {
    rawFirmAndAddress = directAddr ? `${directShop}\n${directAddr}` : directShop;
    if (!wardArea && directAddr) {
      const wardMatch = /\bWard[-\s]*([A-Z0-9]+(?:\/[A-Z0-9]+)?)\b/i.exec(directAddr);
      if (wardMatch) wardArea = `Ward-${wardMatch[1].toUpperCase()}`;
    }
    if (!address) address = directShop;
  }

  presenceMap.shopName = shopName ? 'present' : firmAddrCell.presence !== 'missing_column' ? firmAddrCell.presence : shopNameCell.presence;
  presenceMap.address = addressCell.presence !== 'missing_column' ? addressCell.presence : firmAddrCell.presence;
  presenceMap.wardArea = wardCell.presence !== 'missing_column' ? wardCell.presence : firmAddrCell.presence;

  const rawLicClean = String(licCell.raw || '').replace(/\s+/g, '');
  const fssaiDigits = normalizeFssaiDigits(rawLicClean);
  if (rawLicClean && !/^\d{14}$/.test(rawLicClean)) {
    if (/^\d{12,13}$/.test(rawLicClean)) {
      warnings.push(`Licence No. "${rawLicClean}" has ${rawLicClean.length} digits (expected 14 digits).`);
    } else if (!/^(n\/?a|nil|none|-+|unregistered|applied)$/i.test(rawLicClean)) {
      warnings.push(`Unrecognized Licence format "${rawLicClean}" stored for reference.`);
    }
  }

  const inspParsed = parseRegisterDateCell(inspDateCell.raw);
  if (inspDateCell.raw.trim() && !inspParsed.primaryIso && !inspParsed.isNoOrNa) {
    validationErrors.push(`Invalid Inspection Date "${inspDateCell.raw.trim()}"`);
  }
  if (inspParsed.warning) warnings.push(`Inspection Date: ${inspParsed.warning}`);

  const noticeOffParsed = normalizeDateOrRefCell(noticeOffCell.raw, noticeOffCell.presence);
  if (noticeOffParsed.warning) warnings.push(`Offline Notice Date: ${noticeOffParsed.warning}`);
  if (noticeOffCell.raw.trim() && !parseRegisterDateCell(noticeOffCell.raw).primaryIso && !noticeOffParsed.isNoOrNa) {
    warnings.push(`Offline Notice "${noticeOffCell.raw.trim()}" could not parse as YYYY-MM-DD`);
  }

  const noticeOnParsed = normalizeDateOrRefCell(noticeOnCell.raw, noticeOnCell.presence);
  if (noticeOnParsed.warning) warnings.push(`Online Notice Date: ${noticeOnParsed.warning}`);
  if (noticeOnParsed.inwardOrFlag) {
    warnings.push(`Online Upload column contains ref "${noticeOnParsed.inwardOrFlag}" instead of date`);
  }

  const replyParsed = parseRegisterDateCell(replyCellRaw.raw);
  if (replyParsed.warning) warnings.push(`Reply Date: ${replyParsed.warning}`);
  if (replyParsed.inwardOrFlag && /^\d+$/.test(replyParsed.inwardOrFlag)) {
    warnings.push(`Reply logged with Inward No. ${replyParsed.inwardOrFlag} (no exact date)`);
  }

  const followupParsed = parseRegisterDateCell(followupDateRaw.raw);
  if (followupParsed.warning) warnings.push(`Follow-Up Date: ${followupParsed.warning}`);

  const hearingParsed = parseRegisterDateCell(hearingDateRaw.raw);
  if (hearingParsed.warning) warnings.push(`Hearing Date: ${hearingParsed.warning}`);

  const closedNormalized = normalizeClosedStatusFlag(closedCell.raw);
  const fsoName = normalizeOfficerDisplayName(fsoCell.raw);
  const isFsoBlank = !fsoName;
  if (isFsoBlank && fsoCell.presence !== 'missing_column') {
    warnings.push('Blank FSO Name — assign later');
  }

  const followupRecommendation = normalizeBlankSentinel(followupRecCell.raw);
  const replyReceived =
    replyParsed.isYes || Boolean(replyParsed.primaryIso) || Boolean(replyParsed.inwardOrFlag);
  const followupDone =
    Boolean(followupParsed.primaryIso) ||
    followupParsed.isYes ||
    Boolean(followupRecommendation);
  const hasNoticeIssued =
    Boolean(parseRegisterDateCell(noticeOffCell.raw).primaryIso) ||
    Boolean(parseRegisterDateCell(noticeOnCell.raw).primaryIso) ||
    Boolean(noticeOnParsed.inwardOrFlag);

  const closedOnFoscos = closedNormalized.closed;
  const stage = classifyRegisterStage({
    closedOnFoscos,
    followupDone,
    replyReceived,
    hasNoticeIssued,
  });

  if (!shopName && !fssaiDigits) {
    validationErrors.push('Missing both Firm / Shop Name and Licence No.');
  }

  const customColumns: Record<string, string> = {};
  for (const [colName, colVal] of Object.entries(input.customColumns)) {
    presenceMap[`customCol:${colName}`] = colVal.presence;
    const cleanVal = normalizeWhitespaceCollapse(colVal.raw);
    if (cleanVal && cleanVal !== EXPLICIT_CLEAR_TOKEN) {
      customColumns[colName] = cleanVal;
    } else if (colVal.raw.trim() === EXPLICIT_CLEAR_TOKEN) {
      clearRequestedFields.push(`customCol:${colName}`);
    }
  }

  // If "Status" held free text besides Closed/Open, keep remark synced if Remark empty
  let finalRemark = normalizeBlankSentinel(remarkCell.raw);
  if (!finalRemark && closedNormalized.explicitStatusText) {
    finalRemark = normalizeBlankSentinel(closedNormalized.explicitStatusText);
    presenceMap.remark = presenceMap.remark === 'missing_column' ? closedCell.presence : presenceMap.remark;
  }

  const canonical: CanonicalImprovementBusinessData = {
    srNo: normalizeBlankSentinel(srNoCell.raw),
    fsoName,
    inspectionDateIso: inspParsed.primaryIso || '',
    shopName: shopName || (fssaiDigits ? `FSSAI ${fssaiDigits}` : ''),
    ownerName: normalizeWhitespaceCollapse(ownerName),
    address: normalizeWhitespaceCollapse(address),
    wardArea: normalizeWhitespaceCollapse(wardArea),
    fssaiNo: fssaiDigits || normalizeBlankSentinel(rawLicClean),
    noticeOfflineDateIso: parseRegisterDateCell(noticeOffCell.raw).primaryIso || '',
    noticeOnlineDateIso: parseRegisterDateCell(noticeOnCell.raw).primaryIso || '',
    replyDateIso: replyParsed.primaryIso || '',
    replyPortalUploadDateIso: replyParsed.secondaryIso || '',
    replyInwardRef: normalizeBlankSentinel(replyParsed.inwardOrFlag),
    replyReceived,
    followupDateIso: followupParsed.primaryIso || '',
    followupDatesText: normalizeBlankSentinel(followupParsed.rawText),
    followupRecommendation,
    hearingDateIso: hearingParsed.primaryIso || '',
    hearingOrder: normalizeBlankSentinel(hearingOrderCell.raw),
    postInspectionRaw: normalizeBlankSentinel(postInspCell.raw),
    postRecommendation: normalizeBlankSentinel(postRecCell.raw),
    suspensionStatus: normalizeBlankSentinel(suspCell.raw),
    appealStatus: normalizeBlankSentinel(appealCell.raw),
    finalRemark,
    closedOnFoscos,
    customColumns,
  };

  return {
    rowNumber: input.rowNumber,
    explicitRef: normalizeWhitespaceCollapse(explicitRefCell.raw),
    rawFirmAndAddress: rawFirmAndAddress || canonical.shopName,
    canonical,
    presenceMap,
    clearRequestedFields,
    rawByField,
    stage,
    isFsoBlank,
    warnings,
    validationErrors,
    displayTitle: canonical.shopName || `Row #${input.rowNumber}`,
    displaySubtitle: [
      canonical.fssaiNo ? `FSSAI: ${canonical.fssaiNo}` : 'No FSSAI',
      canonical.inspectionDateIso ? `Insp: ${canonical.inspectionDateIso}` : 'No Insp Date',
      canonical.srNo ? `Sr.${canonical.srNo}` : '',
    ]
      .filter(Boolean)
      .join(' · '),
  };
}

/**
 * Reconstructs canonical business data identically from stored DB entities so
 * re-uploading the same Excel (even after legacy v3->v4 backfill or manual edits)
 * matches hashes identically when no fields changed.
 */
export function buildCanonicalFromEntities(
  ins: InspectionRecord,
  shop?: FboShop
): CanonicalImprovementBusinessData {
  const customColumns: Record<string, string> = {};
  const extra = ins.extraFields || {};
  for (const [k, v] of Object.entries(extra)) {
    if (k.startsWith('customCol:') && v?.trim()) {
      customColumns[k.slice('customCol:'.length)] = normalizeWhitespaceCollapse(v);
    }
  }

  const rawInspRecorded = extra.rawInspectionDate;
  const inspectionDateIso =
    rawInspRecorded !== undefined ? rawInspRecorded : ins.visitDate || '';

  return {
    srNo: normalizeWhitespaceCollapse(ins.registerSrNo),
    fsoName: normalizeOfficerDisplayName(ins.assignedFsoName),
    inspectionDateIso,
    shopName: normalizeWhitespaceCollapse(shop?.shopName),
    ownerName: normalizeWhitespaceCollapse(shop?.ownerName),
    address: normalizeWhitespaceCollapse(shop?.address),
    wardArea: normalizeWhitespaceCollapse(shop?.wardArea),
    fssaiNo: normalizeBlankSentinel(shop?.fssaiNo),
    noticeOfflineDateIso: ins.noticeOfflineDate || '',
    noticeOnlineDateIso: ins.noticeOnlineDate || '',
    replyDateIso: ins.answersReceivedDate || '',
    replyPortalUploadDateIso: normalizeWhitespaceCollapse(extra.replyPortalUploadDateIso),
    replyInwardRef: normalizeBlankSentinel(ins.replyInwardRef),
    replyReceived: Boolean(
      ins.replyReceivedFlag || ins.answersReceivedDate || normalizeBlankSentinel(ins.replyInwardRef)
    ),
    followupDateIso: ins.reinspectionCompletedDate || '',
    followupDatesText: normalizeBlankSentinel(ins.followupDatesText),
    followupRecommendation: normalizeBlankSentinel(ins.followupRecommendation),
    hearingDateIso: ins.hearingDate || '',
    hearingOrder: normalizeBlankSentinel(ins.hearingOrder),
    postInspectionRaw: normalizeBlankSentinel(ins.postInspectionDate),
    postRecommendation: normalizeBlankSentinel(ins.postRecommendation),
    suspensionStatus: normalizeBlankSentinel(ins.suspensionStatus),
    appealStatus: normalizeBlankSentinel(ins.appealStatus),
    finalRemark: normalizeBlankSentinel(ins.finalRemark),
    closedOnFoscos: Boolean(
      ins.closedOnFoscos ||
        ins.outcome === 'clean' ||
        (ins.source !== 'excel_register' &&
          ins.source !== 'combined' &&
          ins.reinspectionResult === 'complied')
    ),
    customColumns,
  };
}

/**
 * Produces normalized comparison payload excluding non-business metadata and
 * device timestamps.
 */
export function buildComparableHashInput(data: CanonicalImprovementBusinessData): Record<string, unknown> {
  return {
    srNo: normalizeBlankSentinel(data.srNo),
    fsoName: normalizeWhitespaceCollapse(data.fsoName).toLowerCase(),
    inspectionDateIso: data.inspectionDateIso || '',
    shopName: normalizeShopNameKey(data.shopName),
    ownerName: normalizeWhitespaceCollapse(data.ownerName).toLowerCase(),
    address: normalizeWhitespaceCollapse(data.address).toLowerCase(),
    wardArea: normalizeWhitespaceCollapse(data.wardArea).toLowerCase(),
    fssaiNo: normalizeFssaiDigits(data.fssaiNo) || normalizeBlankSentinel(data.fssaiNo),
    noticeOfflineDateIso: data.noticeOfflineDateIso || '',
    noticeOnlineDateIso: data.noticeOnlineDateIso || '',
    replyDateIso: data.replyDateIso || '',
    replyPortalUploadDateIso: data.replyPortalUploadDateIso || '',
    replyInwardRef: normalizeBlankSentinel(data.replyInwardRef),
    replyReceived: Boolean(data.replyReceived),
    followupDateIso: data.followupDateIso || '',
    followupDatesText: normalizeBlankSentinel(data.followupDatesText).toLowerCase(),
    followupRecommendation: normalizeBlankSentinel(data.followupRecommendation).toLowerCase(),
    hearingDateIso: data.hearingDateIso || '',
    hearingOrder: normalizeBlankSentinel(data.hearingOrder).toLowerCase(),
    postInspectionRaw: normalizeBlankSentinel(data.postInspectionRaw).toLowerCase(),
    postRecommendation: normalizeBlankSentinel(data.postRecommendation).toLowerCase(),
    suspensionStatus: normalizeBlankSentinel(data.suspensionStatus).toLowerCase(),
    appealStatus: normalizeBlankSentinel(data.appealStatus).toLowerCase(),
    finalRemark: normalizeBlankSentinel(data.finalRemark).toLowerCase(),
    closedOnFoscos: Boolean(data.closedOnFoscos),
    customColumns: Object.fromEntries(
      Object.entries(data.customColumns || {})
        .filter(([, v]) => Boolean(normalizeWhitespaceCollapse(v)))
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k.trim(), normalizeWhitespaceCollapse(v).toLowerCase()])
    ),
  };
}

export function computeBusinessContentHash(data: CanonicalImprovementBusinessData): string {
  return computeCanonicalObjectSha256(buildComparableHashInput(data));
}

/**
 * Full-row normalized fingerprint across EVERY business column (Shop Name, Address,
 * Owner, Ward, FSSAI, FSO, Inspection Date, Notices, Replies, Follow-Up, Hearing,
 * Post-Inspection, Recommendation, Suspension, Appeal, Remark, Closed Status, and Custom Columns),
 * excluding only the sequential row index (`srNo`), to verify true exact row duplicates.
 */
export function computeRowDuplicateContentHash(data: CanonicalImprovementBusinessData): string {
  const input = buildComparableHashInput(data);
  delete input.srNo;
  return computeCanonicalObjectSha256(input);
}
