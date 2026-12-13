import ExcelJS from 'exceljs';
import { db, formatDisplayDate } from './db';
import { shareOrDownloadFile } from './caseExporter';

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
