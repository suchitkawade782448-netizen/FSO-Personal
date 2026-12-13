import ExcelJS from 'exceljs';
import { db, formatDisplayDate } from './db';
import { shareOrDownloadFile } from './caseExporter';
import type { RegisterStage } from './registerParser';
import {
  computeCombinedStage,
  CUSTOM_REGISTER_COL_PREFIX,
  getEffectiveOfficer,
  isRecordForOfficer,
} from './registerSync';
import type { FboShop, InspectionRecord, StoredFile } from './types';

export const OFFICIAL_REGISTER_HEADERS = [
  'Sr. No',
  'FSO Name',
  'Inspection Date',
  'Firm Name and Address',
  'Licence No.',
  'Improvement notice Date offline',
  'improvement Notic online upload date',
  'Reply Submitted by FBO Date',
  'Followup Inspection Date',
  'Reccommndation after Followup inspection',
  'Hearing Date IF any',
  'Hearing Order',
  'Post Inspection after if any',
  'Reccommndation',
  'Suspention',
  'Appel',
  'Remark',
  'Closed on Foscos',
] as const;

export interface OfficialRegisterExportRow {
  inspection: InspectionRecord;
  shop?: FboShop;
  stage: RegisterStage;
  isCompleted: boolean;
  sourceLabel: string;
  filesCount: number;
  effFso: string;
  origFso: string;
  cells: [
    string, string, string, string, string, string,
    string, string, string, string, string, string,
    string, string, string, string, string, string
  ];
  customCells: string[];
}

export function formatDotDate(iso?: string): string {
  if (!iso) return '';
  const p = iso.split('-');
  return p.length === 3 ? `${p[2]}.${p[1]}.${p[0]}` : iso;
}

export function buildOfficialRegisterPreviewRows(params: {
  shops: FboShop[];
  inspections: InspectionRecord[];
  files: StoredFile[];
  scope: 'my' | 'all';
  statusFilter: 'all' | 'pending' | 'completed';
  activeOfficer?: string;
  customColumns?: string[];
}): OfficialRegisterExportRow[] {
  const shopMap = new Map(params.shops.map((s) => [s.id, s]));
  const filesByShop = new Map<string, number>();
  for (const f of params.files) {
    if (f.shopId) filesByShop.set(f.shopId, (filesByShop.get(f.shopId) || 0) + 1);
  }

  const activeOfficer = (params.activeOfficer || '').trim();
  const scoped = params.inspections.filter((ins) => {
    if (params.scope === 'all' || !activeOfficer) return true;
    return isRecordForOfficer(ins, activeOfficer, shopMap.get(ins.shopId));
  });

  const sorted = [...scoped].sort((a, b) => {
    const srA = parseInt((a.registerSrNo || '').trim(), 10);
    const srB = parseInt((b.registerSrNo || '').trim(), 10);
    if (Number.isFinite(srA) && Number.isFinite(srB) && srA !== srB) return srA - srB;
    return a.visitDate.localeCompare(b.visitDate);
  });

  const mapped: OfficialRegisterExportRow[] = [];

  for (const ins of sorted) {
    const shop = shopMap.get(ins.shopId);
    const stage = computeCombinedStage(ins);
    const isCompleted = stage === 'completed_closed';
    if (params.statusFilter === 'pending' && isCompleted) continue;
    if (params.statusFilter === 'completed' && !isCompleted) continue;

    const effFso = getEffectiveOfficer(ins, shop) || activeOfficer || '';
    const origFso = ins.assignedFsoName || effFso;
    const raw = ins.extraFields || {};

    const firmText =
      raw.rawFirmAndAddress ||
      (shop
        ? `${shop.shopName}${shop.ownerName ? `, ${shop.ownerName}` : ''}\n${shop.address || shop.wardArea || ''}`.trim()
        : 'Unknown Firm');

    const noff = ins.noticeOfflineDate ? formatDotDate(ins.noticeOfflineDate) : raw.rawNoticeOffline || '';
    const nonl = ins.noticeOnlineDate ? formatDotDate(ins.noticeOnlineDate) : raw.rawNoticeOnline || '';
    const reply = ins.answersReceivedDate
      ? raw.rawReply &&
        !/^(no|n\/a)$/i.test(raw.rawReply.trim()) &&
        raw.rawReply.includes(formatDotDate(ins.answersReceivedDate))
        ? raw.rawReply
        : `${formatDotDate(ins.answersReceivedDate)}${ins.replyInwardRef ? ` (${ins.replyInwardRef})` : ''}`
      : raw.rawReply || ins.replyInwardRef || (ins.replyReceivedFlag ? 'Yes' : '');
    const fdate = ins.reinspectionCompletedDate
      ? raw.rawFollowup && raw.rawFollowup.includes(formatDotDate(ins.reinspectionCompletedDate))
        ? raw.rawFollowup
        : formatDotDate(ins.reinspectionCompletedDate)
      : ins.followupDatesText || raw.rawFollowup || '';
    const hdate = ins.hearingDate ? formatDotDate(ins.hearingDate) : raw.rawHearingDate || '';
    const isClosed = Boolean(ins.closedOnFoscos || ins.outcome === 'clean');

    const sr = String(mapped.length + 1);
    const cells: OfficialRegisterExportRow['cells'] = [
      sr,
      effFso,
      formatDotDate(ins.visitDate),
      firmText,
      shop?.fssaiNo || '',
      noff,
      nonl,
      reply,
      fdate,
      ins.followupRecommendation || raw.rawFollowupRec || '',
      hdate,
      ins.hearingOrder || raw.rawHearingOrder || '',
      ins.postInspectionDate || raw.rawPostInspection || '',
      ins.postRecommendation || raw.rawPostRec || '',
      ins.suspensionStatus || raw.rawSuspension || '',
      ins.appealStatus || raw.rawAppeal || '',
      ins.finalRemark || raw.rawRemark || ins.notes || '',
      isClosed ? 'Yes' : '',
    ];

    const customCells = (params.customColumns || []).map(
      (col) => raw[`${CUSTOM_REGISTER_COL_PREFIX}${col}`] || ''
    );

    mapped.push({
      inspection: ins,
      shop,
      stage,
      isCompleted,
      sourceLabel: formatSourceLabel(ins.source),
      filesCount: shop ? filesByShop.get(shop.id) || 0 : 0,
      effFso,
      origFso,
      cells,
      customCells,
    });
  }

  return mapped;
}

function styleHeaderRow(row: ExcelJS.Row) {
  row.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
  row.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF0F172A' },
  };
  row.alignment = { vertical: 'middle', wrapText: true };
  row.height = 24;
}

function applyThinBorders(sheet: ExcelJS.Worksheet) {
  sheet.eachRow((row) => {
    row.eachCell((cell) => {
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      };
      if (!cell.alignment) {
        cell.alignment = { vertical: 'top', wrapText: true };
      }
    });
  });
}

export async function buildMonthlyMisWorkbookBlob(monthPrefix: string): Promise<{ blob: Blob; fileName: string }> {
  const [profile, shops, inspections, samples, cases] = await Promise.all([
    db.profile.get('default'),
    db.shops.toArray(),
    db.inspections.toArray(),
    db.samples.toArray(),
    db.cases.toArray(),
  ]);

  const shopMap = new Map(shops.map((s) => [s.id, s]));
  const sampleMap = new Map(samples.map((s) => [s.id, s]));

  const monthInspections = inspections.filter((i) => i.visitDate.startsWith(monthPrefix));
  const monthSamples = samples.filter((s) => s.sampleDate.startsWith(monthPrefix));

  const noticesCount = monthInspections.filter((i) => i.outcome === 'notice_sec32').length;
  const cleanCount = monthInspections.filter((i) => i.outcome === 'clean').length;
  const panchnamaCount = monthInspections.filter((i) => i.outcome === 'panchnama_seizure').length;
  const answersReceivedCount = monthInspections.filter((i) => Boolean(i.answersReceivedDate)).length;
  const reinspectedCount = monthInspections.filter((i) => Boolean(i.reinspectionCompletedDate)).length;
  const statSampleCount = monthSamples.filter((s) => s.sampleType === 'statutory').length;
  const survSampleCount = monthSamples.filter((s) => s.sampleType === 'surveillance').length;
  const totalSampleCost = monthSamples.reduce((sum, s) => sum + (s.retailCostRs || 0), 0);

  const wb = new ExcelJS.Workbook();
  wb.creator = profile?.name || 'Maharashtra FDA FSO Assistant';
  wb.created = new Date();

  // Sheet 1: Monthly Summary
  const s1 = wb.addWorksheet('Monthly Summary');
  s1.columns = [
    { header: 'Metric / Particulars', key: 'metric', width: 42 },
    { header: 'Count / Value', key: 'val', width: 28 },
  ];
  styleHeaderRow(s1.getRow(1));
  s1.addRows([
    { metric: 'Officer Name', val: profile?.name || 'Not configured' },
    { metric: 'Designation & Area', val: `${profile?.designation || 'FSO'} — ${profile?.talukaWard || ''} ${profile?.district || ''}`.trim() },
    { metric: 'Reporting Month', val: monthPrefix },
    { metric: 'Total Inspections Logged', val: monthInspections.length },
    { metric: 'Clean Visits (No Notice)', val: cleanCount },
    { metric: 'Improvement Notices Issued (Sec 32)', val: noticesCount },
    { metric: 'FBO Notice Answers Received', val: answersReceivedCount },
    { metric: 'Re-Inspections Completed', val: reinspectedCount },
    { metric: 'Panchnama / Seizure Actions', val: panchnamaCount },
    { metric: 'Statutory / Enforcement Samples Lifted (Sec 47)', val: statSampleCount },
    { metric: 'Surveillance Samples Lifted', val: survSampleCount },
    { metric: 'Total Sample Purchase Cost (₹)', val: totalSampleCost },
    { metric: 'Total Active Legal Cases (AO / Court)', val: cases.filter((c) => c.status !== 'closed').length },
    { metric: 'Total FBOs in Directory', val: shops.length },
  ]);
  applyThinBorders(s1);

  // Sheet 2: Daily Inspection & Notice Register
  const s2 = wb.addWorksheet('Inspection & Notice Reg');
  s2.columns = [
    { header: 'Sr.', key: 'sr', width: 6 },
    { header: 'Visit Date', key: 'date', width: 13 },
    { header: 'Shop / FBO Name', key: 'shop', width: 28 },
    { header: 'FSSAI No.', key: 'fssai', width: 18 },
    { header: 'Area / Ward', key: 'ward', width: 16 },
    { header: 'Visit Type', key: 'vtype', width: 14 },
    { header: 'Outcome', key: 'outcome', width: 18 },
    { header: 'Notice Due', key: 'due', width: 13 },
    { header: 'Answers Date', key: 'ans', width: 13 },
    { header: 'Re-Inspect Result', key: 'res', width: 16 },
    { header: 'Notes', key: 'notes', width: 34 },
  ];
  styleHeaderRow(s2.getRow(1));
  monthInspections.forEach((ins, idx) => {
    const sh = shopMap.get(ins.shopId);
    s2.addRow({
      sr: idx + 1,
      date: formatDisplayDate(ins.visitDate),
      shop: sh?.shopName || 'Unknown',
      fssai: sh?.fssaiNo || '',
      ward: sh?.wardArea || '',
      vtype: ins.visitType,
      outcome: ins.outcome,
      due: formatDisplayDate(ins.noticeDueDate),
      ans: formatDisplayDate(ins.answersReceivedDate),
      res: ins.reinspectionResult || '—',
      notes: ins.notes || '',
    });
  });
  applyThinBorders(s2);

  // Sheet 3: Sample & Cost Reimbursement Register
  const s3 = wb.addWorksheet('Sample & Cost Ledger');
  s3.columns = [
    { header: 'Sr.', key: 'sr', width: 6 },
    { header: 'Sample Date', key: 'date', width: 13 },
    { header: 'Sample Code', key: 'code', width: 16 },
    { header: 'Type', key: 'stype', width: 13 },
    { header: 'Shop / FBO Name', key: 'shop', width: 26 },
    { header: 'Food Item', key: 'food', width: 22 },
    { header: 'Quantity', key: 'qty', width: 16 },
    { header: 'Cost Paid (₹)', key: 'cost', width: 14 },
    { header: 'Dispatch Date', key: 'disp', width: 13 },
    { header: 'Status', key: 'status', width: 16 },
    { header: 'Sec 77 Limit', key: 'sec77', width: 13 },
  ];
  styleHeaderRow(s3.getRow(1));
  monthSamples.forEach((smp, idx) => {
    const sh = shopMap.get(smp.shopId);
    s3.addRow({
      sr: idx + 1,
      date: formatDisplayDate(smp.sampleDate),
      code: smp.sampleCode,
      stype: smp.sampleType,
      shop: sh?.shopName || 'Unknown',
      food: smp.foodItem,
      qty: smp.quantityText || '—',
      cost: smp.retailCostRs || 0,
      disp: formatDisplayDate(smp.dispatchedDate),
      status: smp.status,
      sec77: formatDisplayDate(smp.sec77LimitDate),
    });
  });
  const totalRow = s3.addRow({
    food: 'TOTAL SAMPLE PURCHASE REIMBURSEMENT (₹)',
    cost: totalSampleCost,
  });
  totalRow.font = { bold: true };
  applyThinBorders(s3);

  // Sheet 4: Active AO / Court Cases
  const s4 = wb.addWorksheet('AO & Court Cases');
  s4.columns = [
    { header: 'Sr.', key: 'sr', width: 6 },
    { header: 'Forum', key: 'forum', width: 22 },
    { header: 'Case No.', key: 'cno', width: 16 },
    { header: 'Shop / FBO Name', key: 'shop', width: 26 },
    { header: 'Sample Code', key: 'smp', width: 16 },
    { header: 'Status', key: 'status', width: 18 },
    { header: 'Next Hearing', key: 'hearing', width: 14 },
    { header: 'Penalty (₹)', key: 'penalty', width: 13 },
    { header: 'Sec 77 Limit', key: 'sec77', width: 13 },
    { header: 'Notes', key: 'notes', width: 32 },
  ];
  styleHeaderRow(s4.getRow(1));
  cases.forEach((c, idx) => {
    const sh = shopMap.get(c.shopId);
    const smp = c.sampleId ? sampleMap.get(c.sampleId) : undefined;
    s4.addRow({
      sr: idx + 1,
      forum: c.caseType,
      cno: c.caseNumber || 'Pending',
      shop: sh?.shopName || 'Unknown',
      smp: smp?.sampleCode || '—',
      status: c.status,
      hearing: formatDisplayDate(c.nextHearingDate),
      penalty: c.penaltyAmountRs || 0,
      sec77: formatDisplayDate(c.sec77LimitDate),
      notes: c.notes || '',
    });
  });
  applyThinBorders(s4);

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  return { blob, fileName: `Maharashtra_FSO_MIS_${monthPrefix}.xlsx` };
}

export async function exportMonthlyMisWorkbook(monthPrefix: string): Promise<'shared' | 'downloaded'> {
  const { blob, fileName } = await buildMonthlyMisWorkbookBlob(monthPrefix);
  return shareOrDownloadFile(blob, fileName, `FSO MIS ${monthPrefix}`);
}

export async function buildChargeHandoverWorkbookBlob(): Promise<{ blob: Blob; fileName: string }> {
  const [profile, shops, inspections, samples, cases] = await Promise.all([
    db.profile.get('default'),
    db.shops.toArray(),
    db.inspections.toArray(),
    db.samples.toArray(),
    db.cases.toArray(),
  ]);

  const shopMap = new Map(shops.map((s) => [s.id, s]));
  const openNotices = inspections.filter((i) => i.outcome === 'notice_sec32' && !i.reinspectionCompletedDate);
  const openSamples = samples.filter((s) => s.status !== 'safe');
  const openCases = cases.filter((c) => c.status !== 'closed');

  const wb = new ExcelJS.Workbook();
  wb.creator = profile?.name || 'Maharashtra FDA FSO Assistant';

  const s1 = wb.addWorksheet('Pending Sec 32 Notices');
  s1.columns = [
    { header: 'Shop Name', key: 'shop', width: 28 },
    { header: 'FSSAI No.', key: 'fssai', width: 18 },
    { header: 'Notice Date', key: 'vdate', width: 13 },
    { header: 'Due Date', key: 'due', width: 13 },
    { header: 'Answers Received', key: 'ans', width: 15 },
    { header: 'Re-Inspect Due', key: 're', width: 14 },
    { header: 'Notes', key: 'notes', width: 34 },
  ];
  styleHeaderRow(s1.getRow(1));
  openNotices.forEach((ins) => {
    const sh = shopMap.get(ins.shopId);
    s1.addRow({
      shop: sh?.shopName || 'Unknown',
      fssai: sh?.fssaiNo || '',
      vdate: formatDisplayDate(ins.visitDate),
      due: formatDisplayDate(ins.noticeDueDate),
      ans: formatDisplayDate(ins.answersReceivedDate),
      re: formatDisplayDate(ins.reinspectionDueDate),
      notes: ins.notes || '',
    });
  });
  applyThinBorders(s1);

  const s2 = wb.addWorksheet('Pending Samples');
  s2.columns = [
    { header: 'Sample Code', key: 'code', width: 16 },
    { header: 'Shop Name', key: 'shop', width: 28 },
    { header: 'Food Item', key: 'food', width: 22 },
    { header: 'Lifted Date', key: 'sdate', width: 13 },
    { header: 'Status', key: 'status', width: 16 },
    { header: 'Sec 77 Limit', key: 'sec77', width: 13 },
  ];
  styleHeaderRow(s2.getRow(1));
  openSamples.forEach((smp) => {
    const sh = shopMap.get(smp.shopId);
    s2.addRow({
      code: smp.sampleCode,
      shop: sh?.shopName || 'Unknown',
      food: smp.foodItem,
      sdate: formatDisplayDate(smp.sampleDate),
      status: smp.status,
      sec77: formatDisplayDate(smp.sec77LimitDate),
    });
  });
  applyThinBorders(s2);

  const s3 = wb.addWorksheet('Pending AO & Court Cases');
  s3.columns = [
    { header: 'Forum', key: 'forum', width: 22 },
    { header: 'Case No.', key: 'cno', width: 16 },
    { header: 'Shop Name', key: 'shop', width: 28 },
    { header: 'Status', key: 'status', width: 18 },
    { header: 'Next Hearing', key: 'hearing', width: 14 },
    { header: 'Sec 77 Limit', key: 'sec77', width: 13 },
  ];
  styleHeaderRow(s3.getRow(1));
  openCases.forEach((c) => {
    const sh = shopMap.get(c.shopId);
    s3.addRow({
      forum: c.caseType,
      cno: c.caseNumber || 'Pending',
      shop: sh?.shopName || 'Unknown',
      status: c.status,
      hearing: formatDisplayDate(c.nextHearingDate),
      sec77: formatDisplayDate(c.sec77LimitDate),
    });
  });
  applyThinBorders(s3);

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const stamp = new Date().toISOString().slice(0, 10);
  return { blob, fileName: `FSO_Charge_Handover_${stamp}.xlsx` };
}

export async function exportChargeHandoverWorkbook(): Promise<'shared' | 'downloaded'> {
  const { blob, fileName } = await buildChargeHandoverWorkbookBlob();
  return shareOrDownloadFile(blob, fileName, 'FSO Transfer Charge Handover');
}

const STAGE_LABEL_TEXT: Record<RegisterStage, string> = {
  completed_closed: 'Completed & Closed on FoSCoS',
  followup_done_pending_close: 'Follow-Up Done (Pending FoSCoS Close)',
  reply_received_reinspection_due: 'Reply Received (Re-Inspection Due)',
  notice_issued_waiting_reply: 'Notice Issued (Waiting FBO Reply)',
  notice_pending: 'Inspection Done (Sec 32 Notice Pending)',
};

const STAGE_PRIORITY: Record<RegisterStage, number> = {
  notice_pending: 1,
  reply_received_reinspection_due: 2,
  notice_issued_waiting_reply: 3,
  followup_done_pending_close: 4,
  completed_closed: 5,
};

function formatSourceLabel(source?: string): string {
  switch (source) {
    case 'excel_register':
      return 'Excel Register';
    case 'pdf_upload':
      return 'PDF / Word Upload';
    case 'combined':
      return 'Excel + Manual/PDF';
    default:
      return 'Manual Entry';
  }
}

export async function buildCombinedRegisterWorkbookBlob(
  scope: 'my' | 'all' = 'my',
  explicitOfficer?: string
): Promise<{ blob: Blob; fileName: string; pendingCount: number; completedCount: number }> {
  const [profile, shops, inspections, files] = await Promise.all([
    db.profile.get('default'),
    db.shops.toArray(),
    db.inspections.toArray(),
    db.files.toArray(),
  ]);

  const activeOfficer = explicitOfficer?.trim() || profile?.registerFsoName || profile?.name || '';
  const shopMap = new Map(shops.map((s) => [s.id, s]));
  const filesByShop = new Map<string, number>();
  for (const f of files) {
    if (f.shopId) filesByShop.set(f.shopId, (filesByShop.get(f.shopId) || 0) + 1);
  }

  const scopedInspections = inspections.filter((ins) => {
    if (scope === 'all' || !activeOfficer) return true;
    return isRecordForOfficer(ins, activeOfficer, shopMap.get(ins.shopId));
  });

  const enriched = scopedInspections.map((ins) => {
    const shop = shopMap.get(ins.shopId);
    const stage = computeCombinedStage(ins);
    const effFso = getEffectiveOfficer(ins, shop) || activeOfficer || 'Unassigned';
    return {
      ins,
      shop,
      stage,
      isCompleted: stage === 'completed_closed',
      effFso,
      filesCount: shop ? filesByShop.get(shop.id) || 0 : 0,
    };
  });

  const pendingItems = enriched
    .filter((x) => !x.isCompleted)
    .sort((a, b) => STAGE_PRIORITY[a.stage] - STAGE_PRIORITY[b.stage] || a.ins.visitDate.localeCompare(b.ins.visitDate));
  const completedItems = enriched
    .filter((x) => x.isCompleted)
    .sort((a, b) => b.ins.visitDate.localeCompare(a.ins.visitDate));

  const stageCounts: Record<RegisterStage, number> = {
    completed_closed: completedItems.length,
    followup_done_pending_close: enriched.filter((x) => x.stage === 'followup_done_pending_close').length,
    reply_received_reinspection_due: enriched.filter((x) => x.stage === 'reply_received_reinspection_due').length,
    notice_issued_waiting_reply: enriched.filter((x) => x.stage === 'notice_issued_waiting_reply').length,
    notice_pending: enriched.filter((x) => x.stage === 'notice_pending').length,
  };

  const wb = new ExcelJS.Workbook();
  wb.creator = activeOfficer || 'Maharashtra FDA FSO Assistant';
  wb.created = new Date();

  // Tab 1: Combined Summary (Excel + Manual + PDF/Word)
  const s1 = wb.addWorksheet('Summary');
  s1.columns = [
    { header: 'Report Metric (Excel + Manual + PDF/Word Combined)', key: 'metric', width: 48 },
    { header: 'Count', key: 'val', width: 18 },
  ];
  styleHeaderRow(s1.getRow(1));
  const claimedCount = enriched.filter(
    (x) =>
      Boolean(x.ins.taggedToFsoName) &&
      Boolean(x.ins.assignedFsoName) &&
      (x.ins.taggedToFsoName || '').toLowerCase() !== (x.ins.assignedFsoName || '').toLowerCase()
  ).length;
  s1.addRows([
    { metric: 'Officer Scope', val: scope === 'my' && activeOfficer ? `${activeOfficer} (Own + Tagged)` : 'All Zone / Officers' },
    { metric: 'Total Cases (Excel + Manual + PDF/Word)', val: enriched.length },
    { metric: 'Completed / Closed Cases', val: completedItems.length },
    { metric: 'Pending / Not Completed Cases', val: pendingItems.length },
    { metric: '   1. Notice Yet to Issue (Inspection Only)', val: stageCounts.notice_pending },
    { metric: '   2. FBO Reply Received — Re-Inspect Due', val: stageCounts.reply_received_reinspection_due },
    { metric: '   3. Sec 32 Notice Issued — Waiting Reply', val: stageCounts.notice_issued_waiting_reply },
    { metric: '   4. Follow-Up Done — Pending FoSCoS Closure', val: stageCounts.followup_done_pending_close },
    { metric: 'Cases Claimed / Tagged from Other FSOs', val: claimedCount },
    { metric: 'From Excel Register Only', val: enriched.filter((x) => x.ins.source === 'excel_register').length },
    { metric: 'From Manual / PDF / Combined Entries', val: enriched.filter((x) => x.ins.source !== 'excel_register').length },
  ]);
  applyThinBorders(s1);

  // Tab 2: Pending (Not Completed)
  const s2 = wb.addWorksheet('Pending (Not Completed)');
  s2.columns = [
    { header: 'Sr.', key: 'sr', width: 6 },
    { header: 'Priority Action Stage', key: 'stage', width: 32 },
    { header: 'Handled / Tagged FSO', key: 'effFso', width: 18 },
    { header: 'Original FSO', key: 'origFso', width: 16 },
    { header: 'Source', key: 'source', width: 18 },
    { header: 'Firm Name & Address', key: 'firm', width: 44 },
    { header: 'Licence No.', key: 'lic', width: 18 },
    { header: 'Inspection Date', key: 'vdate', width: 14 },
    { header: 'Notice Offline', key: 'noff', width: 14 },
    { header: 'Notice Online', key: 'nonl', width: 14 },
    { header: 'Reply / Inward Ref', key: 'reply', width: 20 },
    { header: 'Follow-Up Date', key: 'fdate', width: 18 },
    { header: 'Attached Docs', key: 'docs', width: 13 },
    { header: 'Notes / Remark', key: 'notes', width: 32 },
  ];
  styleHeaderRow(s2.getRow(1));
  pendingItems.forEach((item, idx) => {
    const { ins, shop } = item;
    const firmText = shop
      ? `${shop.shopName}${shop.ownerName ? ` (${shop.ownerName})` : ''}\n${shop.address || shop.wardArea || ''}`.trim()
      : 'Unknown Firm';
    s2.addRow({
      sr: idx + 1,
      stage: STAGE_LABEL_TEXT[item.stage],
      effFso: item.effFso,
      origFso: ins.assignedFsoName || item.effFso,
      source: formatSourceLabel(ins.source),
      firm: firmText,
      lic: shop?.fssaiNo || '',
      vdate: formatDisplayDate(ins.visitDate),
      noff: formatDisplayDate(ins.noticeOfflineDate),
      nonl: formatDisplayDate(ins.noticeOnlineDate),
      reply: ins.answersReceivedDate
        ? `${formatDisplayDate(ins.answersReceivedDate)}${ins.replyInwardRef ? ` (Ref ${ins.replyInwardRef})` : ''}`
        : ins.replyInwardRef
          ? `Ref #${ins.replyInwardRef}`
          : ins.replyReceivedFlag
            ? 'Yes'
            : 'Pending',
      fdate: ins.followupDatesText || formatDisplayDate(ins.reinspectionCompletedDate),
      docs: item.filesCount,
      notes: [ins.tagNote, ins.finalRemark, ins.notes].filter(Boolean).join(' · '),
    });
  });
  applyThinBorders(s2);

  // Tab 3: Completed & Closed
  const s3 = wb.addWorksheet('Completed & Closed');
  s3.columns = [
    { header: 'Sr.', key: 'sr', width: 6 },
    { header: 'Handled / Tagged FSO', key: 'effFso', width: 18 },
    { header: 'Original FSO', key: 'origFso', width: 16 },
    { header: 'Source', key: 'source', width: 18 },
    { header: 'Firm Name & Address', key: 'firm', width: 44 },
    { header: 'Licence No.', key: 'lic', width: 18 },
    { header: 'Inspection Date', key: 'vdate', width: 14 },
    { header: 'Follow-Up Date', key: 'fdate', width: 18 },
    { header: 'Recommendation / Remark', key: 'rec', width: 34 },
    { header: 'Closed on FoSCoS', key: 'closed', width: 16 },
  ];
  styleHeaderRow(s3.getRow(1));
  completedItems.forEach((item, idx) => {
    const { ins, shop } = item;
    const firmText = shop
      ? `${shop.shopName}${shop.ownerName ? ` (${shop.ownerName})` : ''}\n${shop.address || shop.wardArea || ''}`.trim()
      : 'Unknown Firm';
    s3.addRow({
      sr: idx + 1,
      effFso: item.effFso,
      origFso: ins.assignedFsoName || item.effFso,
      source: formatSourceLabel(ins.source),
      firm: firmText,
      lic: shop?.fssaiNo || '',
      vdate: formatDisplayDate(ins.visitDate),
      fdate: ins.followupDatesText || formatDisplayDate(ins.reinspectionCompletedDate),
      rec: [ins.followupRecommendation, ins.finalRemark, ins.notes].filter(Boolean).join(' · '),
      closed: ins.closedOnFoscos ? 'Yes' : 'Complied',
    });
  });
  applyThinBorders(s3);

  const formatDotDate = (iso?: string): string => {
    if (!iso) return '';
    const p = iso.split('-');
    return p.length === 3 ? `${p[2]}.${p[1]}.${p[0]}` : iso;
  };

  // Tab 4: Exact Official 18-Column Register Format (Columns A–R, DD.MM.YYYY, zero 450MB bloat)
  const s4 = wb.addWorksheet('18-Col Zone Register');
  s4.columns = [
    { header: 'Sr. No', key: 'sr', width: 8 },
    { header: 'FSO Name', key: 'fso', width: 15 },
    { header: 'Inspection Date', key: 'idate', width: 14 },
    { header: 'Firm Name and Address', key: 'firm', width: 46 },
    { header: 'Licence No.', key: 'lic', width: 18 },
    { header: 'Improvement notice Date offline', key: 'noff', width: 16 },
    { header: 'improvement Notic online upload date', key: 'nonl', width: 16 },
    { header: 'Reply Submitted by FBO Date', key: 'reply', width: 22 },
    { header: 'Followup Inspection Date', key: 'fdate', width: 18 },
    { header: 'Reccommndation after Followup inspection', key: 'frec', width: 28 },
    { header: 'Hearing Date IF any', key: 'hdate', width: 14 },
    { header: 'Hearing Order', key: 'hord', width: 16 },
    { header: 'Post Inspection after if any', key: 'postd', width: 16 },
    { header: 'Reccommndation', key: 'prec', width: 18 },
    { header: 'Suspention', key: 'susp', width: 12 },
    { header: 'Appel', key: 'app', width: 12 },
    { header: 'Remark', key: 'rem', width: 30 },
    { header: 'Closed on Foscos', key: 'closed', width: 15 },
  ];
  styleHeaderRow(s4.getRow(1));
  enriched.forEach((item, idx) => {
    const { ins, shop } = item;
    const raw = ins.extraFields || {};
    const firmText =
      raw.rawFirmAndAddress ||
      (shop
        ? `${shop.shopName}${shop.ownerName ? `, ${shop.ownerName}` : ''}\n${shop.address || shop.wardArea || ''}`.trim()
        : 'Unknown Firm');
    const noff = ins.noticeOfflineDate ? formatDotDate(ins.noticeOfflineDate) : raw.rawNoticeOffline || '';
    const nonl = ins.noticeOnlineDate ? formatDotDate(ins.noticeOnlineDate) : raw.rawNoticeOnline || '';
    const reply = ins.answersReceivedDate
      ? raw.rawReply && !/^(no|n\/a)$/i.test(raw.rawReply.trim()) && raw.rawReply.includes(formatDotDate(ins.answersReceivedDate))
        ? raw.rawReply
        : `${formatDotDate(ins.answersReceivedDate)}${ins.replyInwardRef ? ` (${ins.replyInwardRef})` : ''}`
      : raw.rawReply || ins.replyInwardRef || (ins.replyReceivedFlag ? 'Yes' : '');
    const fdate = ins.reinspectionCompletedDate
      ? raw.rawFollowup && raw.rawFollowup.includes(formatDotDate(ins.reinspectionCompletedDate))
        ? raw.rawFollowup
        : formatDotDate(ins.reinspectionCompletedDate)
      : ins.followupDatesText || raw.rawFollowup || '';
    const hdate = ins.hearingDate ? formatDotDate(ins.hearingDate) : raw.rawHearingDate || '';
    const isClosed = Boolean(ins.closedOnFoscos || ins.outcome === 'clean');

    s4.addRow({
      sr: String(idx + 1),
      fso: item.effFso,
      idate: formatDotDate(ins.visitDate),
      firm: firmText,
      lic: shop?.fssaiNo || '',
      noff,
      nonl,
      reply,
      fdate,
      frec: ins.followupRecommendation || raw.rawFollowupRec || '',
      hdate,
      hord: ins.hearingOrder || raw.rawHearingOrder || '',
      postd: ins.postInspectionDate || raw.rawPostInspection || '',
      prec: ins.postRecommendation || raw.rawPostRec || '',
      susp: ins.suspensionStatus || raw.rawSuspension || '',
      app: ins.appealStatus || raw.rawAppeal || '',
      rem: ins.finalRemark || raw.rawRemark || ins.notes || '',
      closed: isClosed ? 'Yes' : '',
    });
  });
  applyThinBorders(s4);

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const stamp = new Date().toISOString().slice(0, 10);
  const tagSlug =
    scope === 'my' && activeOfficer ? activeOfficer.replace(/[^a-zA-Z0-9]+/g, '_') : 'Zone_All';
  return {
    blob,
    fileName: `Combined_Improvement_Register_${tagSlug}_${stamp}.xlsx`,
    pendingCount: pendingItems.length,
    completedCount: completedItems.length,
  };
}

export async function exportCombinedRegisterWorkbook(
  scope: 'my' | 'all' = 'my',
  explicitOfficer?: string
): Promise<{ mode: 'shared' | 'downloaded'; pendingCount: number; completedCount: number }> {
  const { blob, fileName, pendingCount, completedCount } = await buildCombinedRegisterWorkbookBlob(
    scope,
    explicitOfficer
  );
  const mode = await shareOrDownloadFile(blob, fileName, 'Combined FSO Improvement Register Report');
  return { mode, pendingCount, completedCount };
}

export async function buildExactFormatCombinedRegisterBlob(params: {
  rows: OfficialRegisterExportRow[];
  scope: 'my' | 'all';
  statusFilter: 'all' | 'pending' | 'completed';
  activeOfficer?: string;
  customColumns?: string[];
}): Promise<{ blob: Blob; fileName: string }> {
  const wb = new ExcelJS.Workbook();
  wb.creator = params.activeOfficer || 'Maharashtra FDA FSO Assistant';
  wb.created = new Date();

  const extraCols = params.customColumns || [];
  const allHeaders = [...OFFICIAL_REGISTER_HEADERS, ...extraCols];

  const ws = wb.addWorksheet('Sheet2');
  const widths = [8, 15, 14, 46, 18, 16, 16, 22, 18, 28, 14, 16, 16, 18, 12, 12, 30, 15];
  ws.columns = allHeaders.map((header, idx) => ({
    header,
    key: `c${idx}`,
    width: widths[idx] || 22,
  }));
  styleHeaderRow(ws.getRow(1));

  params.rows.forEach((r, idx) => {
    const rowCells = [String(idx + 1), ...r.cells.slice(1)];
    ws.addRow([...rowCells, ...(r.customCells || [])]);
  });
  applyThinBorders(ws);
  ws.views = [{ state: 'frozen', ySplit: 1 }];

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const stamp = new Date().toISOString().slice(0, 10);
  const officerSlug =
    params.scope === 'my' && params.activeOfficer
      ? params.activeOfficer.replace(/[^a-zA-Z0-9]+/g, '_')
      : 'Zone_All';
  const statusSlug = params.statusFilter === 'all' ? '' : `_${params.statusFilter}`;
  return {
    blob,
    fileName: `Improvement_Register_${officerSlug}${statusSlug}_${stamp}.xlsx`,
  };
}

export async function exportExactFormatCombinedRegister(params: {
  rows: OfficialRegisterExportRow[];
  scope: 'my' | 'all';
  statusFilter: 'all' | 'pending' | 'completed';
  activeOfficer?: string;
  customColumns?: string[];
}): Promise<'shared' | 'downloaded'> {
  const { blob, fileName } = await buildExactFormatCombinedRegisterBlob(params);
  return shareOrDownloadFile(blob, fileName, 'Official 18-Col Improvement Register');
}

export async function buildWorkbookBlobFromRows(sheetName: string, rows: string[][]): Promise<Blob> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetName.slice(0, 30) || 'Sheet1');
  if (rows.length > 0) {
    rows.forEach((r, idx) => {
      const added = ws.addRow(r);
      if (idx === 0) styleHeaderRow(added);
    });
    applyThinBorders(ws);
  }
  const buffer = await wb.xlsx.writeBuffer();
  return new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}
