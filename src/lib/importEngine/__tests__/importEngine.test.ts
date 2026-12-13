import 'fake-indexeddb/auto';
import { createHash } from 'node:crypto';
import ExcelJS from 'exceljs';
import Dexie from 'dexie';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildFullRestoreZipBlob, encryptBytesWithPassword, restoreFullMobileBackup } from '@/lib/backupEngine';
import { db, FsoAssistantDB } from '@/lib/db';
import { OFFICIAL_REGISTER_HEADERS } from '@/lib/excelEngine';
import {
  analyzeExcelImportUpload,
  bulkKeepFirstOfAllExactDuplicates,
  bulkSetModifiedResolution,
  deleteDuplicateStagingCopy,
  keepSingleDuplicateCopy,
  queryBatchStagingPage,
  relinkStagingRowToCandidate,
  restoreDuplicateGroupToReview,
  revalidateStaleConflictsForBatch,
  setStagingRowResolution,
} from '@/lib/importEngine/analyzer';
import { parseExcelWorkbookForImport } from '@/lib/importEngine/excelParser';
import { executeImportBatch, reconcileDeferredStagingItems } from '@/lib/importEngine/executor';
import { sha256HexSync } from '@/lib/importEngine/fileHasher';
import {
  getImprovementRegisterResetPreview,
  masterDeleteImprovementRegister,
} from '@/lib/importEngine/masterReset';
import { buildImportBatchReportWorkbook } from '@/lib/importEngine/reportExporter';
import { saveFullRegisterEntry } from '@/lib/registerSync';

async function clearDatabaseTables() {
  await db.transaction(
    'rw',
    [
      db.profile,
      db.shops,
      db.files,
      db.inspections,
      db.samples,
      db.cases,
      db.templates,
      db.registerRecords,
      db.importBatches,
      db.importStagingRecords,
      db.recordChangeHistory,
      db.registerColumnMappings,
    ],
    async () => {
      await Promise.all([
        db.profile.clear(),
        db.shops.clear(),
        db.files.clear(),
        db.inspections.clear(),
        db.samples.clear(),
        db.cases.clear(),
        db.templates.clear(),
        db.registerRecords.clear(),
        db.importBatches.clear(),
        db.importStagingRecords.clear(),
        db.recordChangeHistory.clear(),
        db.registerColumnMappings.clear(),
      ]);
    }
  );
}

async function buildXlsxBuffer(headers: string[], rows: (string | number)[][], sheetName = 'Sheet2'): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetName);
  ws.addRow(headers);
  for (const r of rows) {
    ws.addRow(r);
  }
  const out = await wb.xlsx.writeBuffer();
  if (out instanceof ArrayBuffer) return out;
  const copy = new Uint8Array(out as Uint8Array);
  return copy.buffer;
}

function makeStandardRow(idx: number, overrides?: Partial<{
  srNo: string;
  fso: string;
  inspDate: string;
  firm: string;
  lic: string;
  noticeOff: string;
  remark: string;
  suspension: string;
  closed: string;
}>): string[] {
  const n = idx + 1;
  const fssai = overrides?.lic ?? `1152400100${String(1000 + n).padStart(4, '0')}`;
  return [
    overrides?.srNo ?? String(n),
    overrides?.fso ?? (n % 2 === 0 ? 'S.R.Kulkarni' : 'P.P.Patil'),
    overrides?.inspDate ?? '10.12.2026',
    overrides?.firm ?? `Store Number ${n}\nShop ${n}, Ward-A`,
    fssai,
    overrides?.noticeOff ?? '12.12.2026',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    overrides?.suspension ?? '',
    '',
    overrides?.remark ?? `Remark for store ${n}`,
    overrides?.closed ?? '',
  ];
}

describe('Universal Smart Excel Import Engine', () => {
  beforeEach(async () => {
    await clearDatabaseTables();
  });

  it('computes SHA-256 identically to Node crypto (including Devanagari Unicode)', () => {
    const samples = [
      '',
      'hello-fso-register',
      'ABC Store | 11524001000001 | सुधारणा नोटीस · महाराष्ट्र FDA',
    ];
    for (const s of samples) {
      const expected = createHash('sha256').update(s, 'utf8').digest('hex');
      expect(sha256HexSync(s)).toBe(expected);
    }
  });

  it('Scenario 1: 50 existing + 55 incoming inserts only 5 new rows and skips 50 unchanged', async () => {
    const day1Rows = Array.from({ length: 50 }, (_, i) => makeStandardRow(i));
    const buf1 = await buildXlsxBuffer([...OFFICIAL_REGISTER_HEADERS], day1Rows);

    const a1 = await analyzeExcelImportUpload({
      fileName: 'zone_day1.xlsx',
      buffer: buf1,
      importedBy: 'S.R.Kulkarni',
    });
    expect(a1.batch.newRows).toBe(50);
    expect(a1.batch.unchangedRows).toBe(0);

    const exec1 = await executeImportBatch({
      batchId: a1.batch.id,
      selectedOfficerName: 'S.R.Kulkarni',
      saveCleanExcelToVault: false,
    });
    expect(exec1.insertedRecords).toBe(50);
    expect(await db.registerRecords.count()).toBe(50);
    expect(await db.inspections.count()).toBe(50);

    // Day 2: same 50 + 5 brand new rows
    const day2Rows = Array.from({ length: 55 }, (_, i) => makeStandardRow(i));
    const buf2 = await buildXlsxBuffer([...OFFICIAL_REGISTER_HEADERS], day2Rows);

    const a2 = await analyzeExcelImportUpload({
      fileName: 'zone_day2_updated.xlsx',
      buffer: buf2,
      importedBy: 'S.R.Kulkarni',
    });
    expect(a2.batch.totalRows).toBe(55);
    expect(a2.batch.newRows).toBe(5);
    expect(a2.batch.unchangedRows).toBe(50);
    expect(a2.batch.modifiedRows).toBe(0);

    const exec2 = await executeImportBatch({
      batchId: a2.batch.id,
      selectedOfficerName: 'S.R.Kulkarni',
      saveCleanExcelToVault: false,
    });
    expect(exec2.insertedRecords).toBe(5);
    expect(exec2.skippedUnchanged).toBe(50);
    expect(exec2.approvedUpdated).toBe(0);
    expect(await db.registerRecords.count()).toBe(55);
    expect(await db.inspections.count()).toBe(55);
  });

  it('Scenario 2: 50 existing + 55 incoming (5 new, 3 modified) identifies field diffs and commits approved updates', async () => {
    const day1Rows = Array.from({ length: 50 }, (_, i) => makeStandardRow(i));
    const buf1 = await buildXlsxBuffer([...OFFICIAL_REGISTER_HEADERS], day1Rows);
    const a1 = await analyzeExcelImportUpload({ fileName: 'd1.xlsx', buffer: buf1 });
    await executeImportBatch({ batchId: a1.batch.id, saveCleanExcelToVault: false });

    const day2Rows = Array.from({ length: 55 }, (_, i) => {
      if (i === 2 || i === 14 || i === 29) {
        return makeStandardRow(i, {
          closed: 'Yes',
          remark: `Complied on visit #${i + 1}`,
        });
      }
      return makeStandardRow(i);
    });
    const buf2 = await buildXlsxBuffer([...OFFICIAL_REGISTER_HEADERS], day2Rows);
    const a2 = await analyzeExcelImportUpload({ fileName: 'd2.xlsx', buffer: buf2 });

    expect(a2.batch.newRows).toBe(5);
    expect(a2.batch.modifiedRows).toBe(3);
    expect(a2.batch.unchangedRows).toBe(47);

    const modPage = await queryBatchStagingPage({
      batchId: a2.batch.id,
      category: 'MODIFIED_RECORD',
    });
    expect(modPage.items).toHaveLength(3);
    expect(
      modPage.items[0].changedFields.some(
        (d) => d.fieldName === 'closedOnFoscos' && d.status === 'modified' && d.newValue.includes('Closed')
      )
    ).toBe(true);

    await bulkSetModifiedResolution(a2.batch.id, 'accept_incoming');
    const exec2 = await executeImportBatch({ batchId: a2.batch.id, saveCleanExcelToVault: false });
    expect(exec2.insertedRecords).toBe(5);
    expect(exec2.approvedUpdated).toBe(3);
    expect(exec2.skippedUnchanged).toBe(47);

    const updatedRec = await db.registerRecords.get(modPage.items[0].existingRecordId!);
    expect(updatedRec?.version).toBe(2);
    expect(updatedRec?.businessData.closedOnFoscos).toBe(true);

    const hist = await db.recordChangeHistory.where('action').equals('UPDATE_ACCEPTED').toArray();
    expect(hist).toHaveLength(3);
  });

  it('Scenario 3: recognizes renamed Excel headers and avoids duplicate inserts', async () => {
    const headersV1 = ['Improvement ID', 'Shop Name', 'Inspection Date', 'Improvement Status'];
    const rowsV1 = Array.from({ length: 50 }, (_, i) => [
      `IMP-${String(i + 1).padStart(3, '0')}`,
      `Renamed Shop ${i + 1}`,
      '2026-12-10',
      i % 5 === 0 ? 'Closed' : 'Open',
    ]);
    const buf1 = await buildXlsxBuffer(headersV1, rowsV1);
    const a1 = await analyzeExcelImportUpload({
      fileName: 'format_v1.xlsx',
      buffer: buf1,
      saveMappingProfile: true,
    });
    expect(a1.mapping.missingMandatoryFields).toHaveLength(0);
    await executeImportBatch({ batchId: a1.batch.id, saveCleanExcelToVault: false });
    expect(await db.registerRecords.count()).toBe(50);

    // Same 50 records with renamed columns
    const headersV2 = ['Improvement ID', 'Establishment Name', 'Date of Inspection', 'Status'];
    const buf2 = await buildXlsxBuffer(headersV2, rowsV1);
    const a2 = await analyzeExcelImportUpload({
      fileName: 'format_renamed.xlsx',
      buffer: buf2,
      saveMappingProfile: true,
    });
    expect(a2.mapping.missingMandatoryFields).toHaveLength(0);
    expect(a2.batch.unchangedRows).toBe(50);
    expect(a2.batch.newRows).toBe(0);
    expect(a2.batch.modifiedRows).toBe(0);
    expect(await db.registerColumnMappings.count()).toBe(2);
  });

  it('Scenario 4: detects modified inspection date & status and supports Keep Existing / Review Later / Tier-3 relink', async () => {
    const headers = ['Improvement ID', 'Shop Name', 'Inspection Date', 'Status'];
    const buf1 = await buildXlsxBuffer(headers, [
      ['IMP-001', 'ABC Store', '10.12.2026', 'Open'],
      ['IMP-002', 'XYZ Bakery', '10.12.2026', 'Open'],
    ]);
    const a1 = await analyzeExcelImportUpload({ fileName: 's4_1.xlsx', buffer: buf1 });
    await executeImportBatch({ batchId: a1.batch.id, saveCleanExcelToVault: false });

    const buf2 = await buildXlsxBuffer(headers, [
      ['IMP-001', 'ABC Store', '11.12.2026', 'Closed'],
      ['IMP-002', 'XYZ Bakery', '11.12.2026', 'Closed'],
    ]);
    const a2 = await analyzeExcelImportUpload({ fileName: 's4_2.xlsx', buffer: buf2 });
    expect(a2.batch.modifiedRows).toBe(2);

    const modRows = (
      await queryBatchStagingPage({ batchId: a2.batch.id, category: 'MODIFIED_RECORD' })
    ).items;
    const imp1 = modRows.find((r) => r.businessKey === 'ref:IMP-001')!;
    const imp2 = modRows.find((r) => r.businessKey === 'ref:IMP-002')!;

    expect(
      imp1.changedFields.some(
        (f) => f.fieldName === 'inspectionDateIso' && f.oldValue === '2026-12-10' && f.newValue === '2026-12-11'
      )
    ).toBe(true);

    // Keep IMP-001 existing, defer IMP-002 to Review Later
    await setStagingRowResolution({ batchId: a2.batch.id, stagingId: imp1.id, resolution: 'keep_existing' });
    await setStagingRowResolution({ batchId: a2.batch.id, stagingId: imp2.id, resolution: 'review_later' });

    const exec2 = await executeImportBatch({ batchId: a2.batch.id, saveCleanExcelToVault: false });
    expect(exec2.rejectedChanges).toBe(1);
    expect(exec2.reviewLaterCount).toBe(1);
    expect(exec2.batch.importStatus).toBe('completed_with_pending');

    const stored1 = await db.registerRecords
      .where('[registerType+businessKey]')
      .equals(['improvement_register', 'ref:IMP-001'])
      .first();
    expect(stored1?.businessData.inspectionDateIso).toBe('2026-12-10');
    expect(stored1?.businessData.closedOnFoscos).toBe(false);

    // Later reconcile IMP-002
    const recRes = await reconcileDeferredStagingItems({
      batchId: a2.batch.id,
      decisions: { [imp2.id]: 'accept_incoming' },
      officerName: 'P.P.Patil',
    });
    expect(recRes.approvedUpdated).toBe(1);

    // Also verify Tier-3 Date-Drift Re-Link when Improvement ID is absent
    const std1 = await buildXlsxBuffer([...OFFICIAL_REGISTER_HEADERS], [makeStandardRow(70)]);
    const s3a1 = await analyzeExcelImportUpload({ fileName: 'nat1.xlsx', buffer: std1 });
    await executeImportBatch({ batchId: s3a1.batch.id, saveCleanExcelToVault: false });

    const std2 = await buildXlsxBuffer(
      [...OFFICIAL_REGISTER_HEADERS],
      [makeStandardRow(70, { inspDate: '15.12.2026', closed: 'Yes' })]
    );
    const s3a2 = await analyzeExcelImportUpload({ fileName: 'nat2.xlsx', buffer: std2 });
    const driftCandidates = (
      await queryBatchStagingPage({ batchId: s3a2.batch.id, category: 'NEW_RECORD' })
    ).items;
    expect(driftCandidates[0]?.probableRelinkCandidate).toBeDefined();
    const relinked = await relinkStagingRowToCandidate(s3a2.batch.id, driftCandidates[0].id);
    expect(relinked?.classification).toBe('MODIFIED_RECORD');
  });

  it('Scenario 5: detects identical file SHA-256 on duplicate upload and prevents duplicate inserts', async () => {
    const rows = Array.from({ length: 10 }, (_, i) => makeStandardRow(i));
    const buf = await buildXlsxBuffer([...OFFICIAL_REGISTER_HEADERS], rows);

    const a1 = await analyzeExcelImportUpload({
      fileName: 'exact_copy.xlsx',
      buffer: buf,
      importedBy: 'Officer A',
    });
    expect(a1.previousBatch).toBeUndefined();
    await executeImportBatch({
      batchId: a1.batch.id,
      selectedOfficerName: 'Officer A',
      saveCleanExcelToVault: false,
    });

    const a2 = await analyzeExcelImportUpload({
      fileName: 'exact_copy.xlsx',
      buffer: buf,
      importedBy: 'Officer A',
    });
    expect(a2.previousBatch).toBeDefined();
    expect(a2.previousBatch?.id).toBe(a1.batch.id);
    expect(a2.batch.unchangedRows).toBe(10);
    expect(a2.batch.newRows).toBe(0);

    const exec2 = await executeImportBatch({ batchId: a2.batch.id, saveCleanExcelToVault: false });
    expect(exec2.insertedRecords).toBe(0);
    expect(await db.registerRecords.count()).toBe(10);
  });

  it('Scenario 6: enforces optimistic concurrency lock when a record changes between preview and execution', async () => {
    const headers = ['Improvement ID', 'Shop Name', 'Inspection Date', 'Remark', 'Status'];
    const buf1 = await buildXlsxBuffer(headers, [['IMP-99', 'Concurrent Mart', '2026-12-10', 'Old Note', 'Open']]);
    const a1 = await analyzeExcelImportUpload({ fileName: 'c1.xlsx', buffer: buf1 });
    await executeImportBatch({ batchId: a1.batch.id, saveCleanExcelToVault: false });

    const reg = await db.registerRecords
      .where('[registerType+businessKey]')
      .equals(['improvement_register', 'ref:IMP-99'])
      .first();
    const ins = await db.inspections.get(reg!.entityId);

    // Phase 1 preview starts expecting version 1
    const buf2 = await buildXlsxBuffer(headers, [['IMP-99', 'Concurrent Mart', '2026-12-10', 'Excel Note', 'Open']]);
    const a2 = await analyzeExcelImportUpload({ fileName: 'c2.xlsx', buffer: buf2 });
    await bulkSetModifiedResolution(a2.batch.id, 'accept_incoming');

    // Mid-preview manual edit in another tab bumps version to 2
    await saveFullRegisterEntry({
      inspectionId: ins!.id,
      shopId: ins!.shopId,
      shopName: 'Concurrent Mart',
      ownerName: '',
      fssaiNo: '',
      wardArea: '',
      address: '',
      assigneeName: '',
      visitDate: '2026-12-10',
      finalRemark: 'Manual Newer Edit',
      closedOnFoscos: true,
    });

    // Execute Phase 2 must catch version mismatch and abort cleanly without partial writes
    const execConflict = await executeImportBatch({ batchId: a2.batch.id, saveCleanExcelToVault: false });
    expect(execConflict.revalidationRequired).toBe(true);
    expect(execConflict.conflictRows).toBe(1);

    const liveAfterAbort = await db.inspections.get(ins!.id);
    expect(liveAfterAbort?.finalRemark).toBe('Manual Newer Edit');
    expect(liveAfterAbort?.closedOnFoscos).toBe(true);

    // Revalidate and commit updated status safely
    const revalidated = await revalidateStaleConflictsForBatch(a2.batch.id);
    expect(revalidated?.modifiedRows).toBe(1);
    expect(revalidated?.conflictCount).toBe(0);
  });

  it('Scenario 7: preserves existing non-empty fields on blank cells or missing columns unless explicitly cleared', async () => {
    const fullHeaders = ['Improvement ID', 'Shop Name', 'Inspection Date', 'Suspension', 'Remark', 'Status'];
    const buf1 = await buildXlsxBuffer(fullHeaders, [
      ['IMP-77', 'Preserved Sweets', '2026-12-10', 'Show Cause Notice', 'Existing Important Remark', 'Open'],
    ]);
    const a1 = await analyzeExcelImportUpload({ fileName: 'blank_1.xlsx', buffer: buf1 });
    await executeImportBatch({ batchId: a1.batch.id, saveCleanExcelToVault: false });

    // Upload 2 removes "Suspension" column completely AND leaves "Remark" blank while closing status
    const reducedHeaders = ['Improvement ID', 'Shop Name', 'Inspection Date', 'Remark', 'Status'];
    const buf2 = await buildXlsxBuffer(reducedHeaders, [
      ['IMP-77', 'Preserved Sweets', '2026-12-10', '', 'Closed'],
    ]);
    const a2 = await analyzeExcelImportUpload({ fileName: 'blank_2.xlsx', buffer: buf2 });
    const mod = (await queryBatchStagingPage({ batchId: a2.batch.id, category: 'MODIFIED_RECORD' })).items[0];
    expect(mod.blankPreservedFields).toContain('finalRemark');

    await setStagingRowResolution({ batchId: a2.batch.id, stagingId: mod.id, resolution: 'accept_incoming' });
    await executeImportBatch({ batchId: a2.batch.id, saveCleanExcelToVault: false });

    const rec = await db.registerRecords
      .where('[registerType+businessKey]')
      .equals(['improvement_register', 'ref:IMP-77'])
      .first();
    expect(rec?.businessData.closedOnFoscos).toBe(true);
    expect(rec?.businessData.finalRemark).toBe('Existing Important Remark');
    expect(rec?.businessData.suspensionStatus).toBe('Show Cause Notice');
  });

  it('Scenario 8: detects duplicate business keys inside the same Excel and blocks ambiguous insert', async () => {
    const headers = ['Improvement ID', 'Shop Name', 'Inspection Date', 'Status'];
    const buf = await buildXlsxBuffer(headers, [
      ['IMP-DUP', 'Alpha Foods', '2026-12-10', 'Open'],
      ['IMP-OK', 'Beta Dairy', '2026-12-10', 'Open'],
      ['IMP-DUP', 'Alpha Foods', '2026-12-10', 'Closed'],
    ]);
    const a = await analyzeExcelImportUpload({ fileName: 'dup_in_file.xlsx', buffer: buf });
    expect(a.batch.duplicateRows).toBe(2);
    expect(a.batch.newRows).toBe(1);

    const dupPage = await queryBatchStagingPage({ batchId: a.batch.id, category: 'DUPLICATE_IN_UPLOAD' });
    expect(dupPage.items).toHaveLength(2);
    expect(dupPage.items[0].collidingRowNumbers).toEqual([2, 4]);

    const exec = await executeImportBatch({ batchId: a.batch.id, saveCleanExcelToVault: false });
    expect(exec.insertedRecords).toBe(1);
    expect(exec.duplicateBlocked).toBe(2);
    expect(await db.registerRecords.count()).toBe(1);
  });

  it('validates format restrictions (.xls rejected, absent DB rows preserved, report export & encrypted backup smart-merge)', async () => {
    // 1. Reject binary .xls cleanly
    const dummy = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0x00]).buffer;
    await expect(
      parseExcelWorkbookForImport({
        fileName: 'legacy.xls',
        buffer: dummy,
        registerType: 'improvement_register',
      })
    ).rejects.toMatchObject({ code: 'UNSUPPORTED_XLS' });

    // 2. Absent DB records are never auto-deleted + report builds cleanly + encrypted backup smart-merges without duplicates
    const buf1 = await buildXlsxBuffer([...OFFICIAL_REGISTER_HEADERS], [
      makeStandardRow(0),
      makeStandardRow(1),
      makeStandardRow(2),
    ]);
    const a1 = await analyzeExcelImportUpload({ fileName: 'three.xlsx', buffer: buf1 });
    await executeImportBatch({ batchId: a1.batch.id, saveCleanExcelToVault: false });

    const bufPartial = await buildXlsxBuffer([...OFFICIAL_REGISTER_HEADERS], [makeStandardRow(0)]);
    const a2 = await analyzeExcelImportUpload({ fileName: 'one.xlsx', buffer: bufPartial });
    expect(a2.batch.absentExistingCount).toBe(2);
    const exec2 = await executeImportBatch({ batchId: a2.batch.id, saveCleanExcelToVault: false });
    expect(await db.registerRecords.count()).toBe(3);

    const report = await buildImportBatchReportWorkbook(exec2.batch.id);
    const repWb = new ExcelJS.Workbook();
    await repWb.xlsx.load(await report.blob.arrayBuffer());
    expect(repWb.worksheets.map((w) => w.name)).toEqual([
      'Import Summary',
      'Record Analysis',
      'Audit Change History',
    ]);

    // Phone <-> Laptop Encrypted Backup Smart Merge preserves zero duplicates
    const { blob: zipBlob } = await buildFullRestoreZipBlob();
    const encEnvelope = await encryptBytesWithPassword(new Uint8Array(await zipBlob.arrayBuffer()), 'pass1234');
    const encBlob = new Blob([encEnvelope], { type: 'application/json' });
    const restoreRes = await restoreFullMobileBackup(encBlob, 'pass1234', { mode: 'merge' });
    expect(restoreRes.inspections).toBe(3);
    expect(await db.registerRecords.count()).toBe(3);
    expect(await db.inspections.count()).toBe(3);
  });

  it('Scenario 9: treats blank sentinels (NA, Na, N/A, Nil, -) as empty strings without false Modified diffs', async () => {
    // 1. Existing row imported with empty strings in post/hearing columns
    const rowEmpty = [...makeStandardRow(0)];
    rowEmpty[11] = ''; // Hearing Order
    rowEmpty[12] = ''; // Post-Inspection Date
    rowEmpty[13] = ''; // Recommendation
    rowEmpty[14] = ''; // Suspension
    rowEmpty[15] = ''; // Appeal

    const buf1 = await buildXlsxBuffer([...OFFICIAL_REGISTER_HEADERS], [rowEmpty]);
    const a1 = await analyzeExcelImportUpload({ fileName: 'z3_clean.xlsx', buffer: buf1 });
    await executeImportBatch({ batchId: a1.batch.id, saveCleanExcelToVault: false });

    // 2. Re-upload with "Na" / "NA" / "Nil" / "-" placeholders in those same empty columns
    const rowNa = [...makeStandardRow(0)];
    rowNa[11] = 'Na';
    rowNa[12] = 'NA';
    rowNa[13] = 'N/A';
    rowNa[14] = 'Nil';
    rowNa[15] = '-';

    const buf2 = await buildXlsxBuffer([...OFFICIAL_REGISTER_HEADERS], [rowNa]);
    const a2 = await analyzeExcelImportUpload({ fileName: 'z3_with_na.xlsx', buffer: buf2 });
    expect(a2.batch.modifiedRows).toBe(0);
    expect(a2.batch.unchangedRows).toBe(1);
    expect(a2.batch.newRows).toBe(0);

    // 3. Reverse protection: existing real Hearing Order must NOT be cleared by incoming "Na"
    const bufRealOrder = [...OFFICIAL_REGISTER_HEADERS];
    const rowWithOrder = [...makeStandardRow(1)];
    rowWithOrder[11] = 'Order Issued';
    const b1 = await analyzeExcelImportUpload({
      fileName: 'real_order.xlsx',
      buffer: await buildXlsxBuffer(bufRealOrder, [rowWithOrder]),
    });
    await executeImportBatch({ batchId: b1.batch.id, saveCleanExcelToVault: false });

    const rowIncomingNa = [...makeStandardRow(1)];
    rowIncomingNa[11] = 'Na';
    const b2 = await analyzeExcelImportUpload({
      fileName: 'na_over_order.xlsx',
      buffer: await buildXlsxBuffer(bufRealOrder, [rowIncomingNa]),
    });
    expect(b2.batch.modifiedRows).toBe(0);
    expect(b2.batch.unchangedRows).toBe(1);
  });

  it('Scenario 10: distinguishes distinct shops sharing a copied FSSAI typo while blocking genuine duplicate rows', async () => {
    const rowRegal = [
      '173',
      'P.P.Patil',
      '08.09.2026',
      'REGAL HOLIDAY HOMES PRIVATE LIMITED (MUTUSWAMI)\nShop 1, Ward-A',
      '11516003000049',
      '10.09.2026',
      '', '', '', '', '', '', '', '', '', '', '', '',
    ];
    const rowBrijwasi = [
      '174',
      'P.P.Patil',
      '08.09.2026',
      'M/S BRIJWASI SWEETS,MR.PRATIK GOYAL\nShop 2, Ward-A',
      '11516003000049',
      '10.09.2026',
      '', '', '', '', '', '', '', '', '', '', '', '',
    ];
    const rowAditi1 = [
      '305',
      'H.A.Yeole',
      '03.12.2026',
      'aditi veg restaurant\nWard-B',
      '11517003000191',
      '05.12.2026',
      '', '', '', '', '', '', '', '', '', '', '', '',
    ];
    const rowAditi2 = [
      '307',
      'H.A.Yeole',
      '03.12.2026',
      'aditi veg restaurant\nWard-B',
      '11517003000191',
      '05.12.2026',
      '', '', '', '', '', '', '', '', '', '', '', '',
    ];

    const buf = await buildXlsxBuffer([...OFFICIAL_REGISTER_HEADERS], [
      rowRegal,
      rowBrijwasi,
      rowAditi1,
      rowAditi2,
    ]);
    const a1 = await analyzeExcelImportUpload({ fileName: 'z3_collisions.xlsx', buffer: buf });
    expect(a1.batch.newRows).toBe(2);
    expect(a1.batch.duplicateRows).toBe(2);

    const newItems = (await queryBatchStagingPage({ batchId: a1.batch.id, category: 'NEW_RECORD' })).items;
    expect(newItems.some((r) => r.warnings.some((w) => w.includes('Shared FSSAI 11516003000049')))).toBe(true);

    const exec = await executeImportBatch({ batchId: a1.batch.id, saveCleanExcelToVault: false });
    expect(exec.insertedRecords).toBe(2);
    expect(exec.duplicateBlocked).toBe(2);

    // Ensure both Regal Holiday Homes and Brijwasi Sweets remain separate shops & records
    const shops = await db.shops.toArray();
    expect(shops).toHaveLength(2);
    expect(shops.some((s) => s.shopName.includes('REGAL HOLIDAY HOMES'))).toBe(true);
    expect(shops.some((s) => s.shopName.includes('BRIJWASI SWEETS'))).toBe(true);

    // Re-uploading preserves 2 unchanged + catches only the 2 repeated aditi veg restaurant rows
    const a2 = await analyzeExcelImportUpload({ fileName: 'z3_collisions_reupload.xlsx', buffer: buf });
    expect(a2.batch.newRows).toBe(0);
    expect(a2.batch.unchangedRows).toBe(2);
    expect(a2.batch.modifiedRows).toBe(0);
    expect(a2.batch.duplicateRows).toBe(2);
  });

  it('Scenario 11: v4 -> v5 Dexie upgrade cleans NA sentinels, re-keys natural composite keys, and cancels stale drafts', async () => {
    const testDbName = `TestMigrationV4toV5_${Date.now()}`;
    await Dexie.delete(testDbName);

    const legacyV4 = new Dexie(testDbName);
    legacyV4.version(4).stores({
      profile: 'id',
      shops: 'id, shopName, fssaiNo, wardArea, noticeStatus, assignedFsoName, taggedToFsoName, businessKey, createdAt, updatedAt',
      files: 'id, shopId, linkedEntityType, linkedEntityId, docCategory, fileName, sha256Hash, createdAt',
      inspections:
        'id, shopId, visitDate, outcome, source, assignedFsoName, taggedToFsoName, closedOnFoscos, noticeDueDate, reinspectionDueDate, [registerType+businessKey], businessKey, createdAt, updatedAt',
      samples: 'id, shopId, sampleCode, sampleType, status, sampleDate, labReportDueDate, sec77LimitDate, createdAt, updatedAt',
      cases: 'id, shopId, sampleId, caseType, nextHearingDate, status, createdAt, updatedAt',
      templates: 'id, templateType, createdAt, updatedAt',
      registerRecords:
        '&id, &[registerType+businessKey], registerType, entityTable, entityId, shopId, contentHash, version, lastImportBatchId, updatedAt',
      importBatches: '&id, registerType, fileHash, fileName, importStatus, importedBy, importedAt',
      importStagingRecords: '&id, batchId, [batchId+classification], [batchId+resolution], businessKey, createdAt',
      recordChangeHistory: '&id, [registerType+businessKey], importBatchId, entityId, action, changedBy, changedAt',
      registerColumnMappings: '&id, &[registerType+headerSignature], registerType, updatedAt',
    });
    await legacyV4.open();

    const now = Date.now();
    await legacyV4.table('shops').put({
      id: 'shop_v4_1',
      shopName: 'M/S PANCHVATI BAKERY',
      ownerName: '',
      fssaiNo: '11517003000230',
      phone: '',
      address: 'Ward-A',
      wardArea: 'Ward-A',
      category: 'General',
      noticeStatus: 'notice_sent',
      createdAt: now,
      updatedAt: now,
    });
    await legacyV4.table('inspections').put({
      id: 'ins_v4_1',
      shopId: 'shop_v4_1',
      visitDate: '2026-04-02',
      outcome: 'improvement_notice',
      source: 'excel_register',
      hearingOrder: 'Na',
      postInspectionDate: 'NA',
      postRecommendation: 'Nil',
      suspensionStatus: 'NA',
      appealStatus: '-',
      findings: '',
      assignedFsoName: 'P.P.Patil',
      registerType: 'improvement_register',
      businessKey: 'lic:11517003000230::2026-04-02',
      createdAt: now,
      updatedAt: now,
    });
    await legacyV4.table('registerRecords').put({
      id: 'reg_ins_v4_1',
      registerType: 'improvement_register',
      businessKey: 'lic:11517003000230::2026-04-02',
      keyTier: 'natural_composite',
      entityTable: 'inspections',
      entityId: 'ins_v4_1',
      shopId: 'shop_v4_1',
      businessData: {
        srNo: '',
        fsoName: 'P.P.Patil',
        inspectionDateIso: '2026-04-02',
        shopName: 'M/S PANCHVATI BAKERY',
        ownerName: '',
        address: 'Ward-A',
        wardArea: 'Ward-A',
        fssaiNo: '11517003000230',
        noticeOfflineDateIso: '',
        noticeOnlineDateIso: '',
        replyDateIso: '',
        replyPortalUploadDateIso: '',
        replyInwardRef: '',
        replyReceived: false,
        followupDateIso: '',
        followupDatesText: '',
        followupRecommendation: '',
        hearingDateIso: '',
        hearingOrder: 'Na',
        postInspectionRaw: 'NA',
        postRecommendation: 'Nil',
        suspensionStatus: 'NA',
        appealStatus: '-',
        finalRemark: '',
        closedOnFoscos: false,
        customColumns: {},
      },
      contentHash: 'stale_v4_hash',
      version: 2,
      createdAt: now,
      updatedAt: now,
    });
    await legacyV4.table('importBatches').put({
      id: 'batch_draft_v4',
      registerType: 'improvement_register',
      fileName: 'old.xlsx',
      fileHash: 'abc',
      sheetName: 'Sheet1',
      totalRows: 1,
      newRows: 0,
      unchangedRows: 0,
      modifiedRows: 1,
      duplicateRows: 0,
      invalidRows: 0,
      reviewRequiredRows: 1,
      absentExistingCount: 0,
      conflictCount: 0,
      importedBy: 'P.P.Patil',
      importedAt: now,
      importStatus: 'analyzed',
    });
    legacyV4.close();

    // Open with real FsoAssistantDB v5 to trigger version(5).upgrade
    const upgraded = new FsoAssistantDB(testDbName);
    await upgraded.open();
    const migratedReg = await upgraded.registerRecords.toArray();
    const migratedIns = await upgraded.inspections.get('ins_v4_1');
    const migratedDraft = await upgraded.importBatches.get('batch_draft_v4');

    expect(migratedReg).toHaveLength(1);
    expect(migratedReg[0].businessKey).toBe('lic:11517003000230~panchvati-bakery::2026-04-02');
    expect(migratedReg[0].version).toBe(2);
    expect(migratedReg[0].businessData.hearingOrder).toBe('');
    expect(migratedReg[0].businessData.postInspectionRaw).toBe('');
    expect(migratedReg[0].businessData.suspensionStatus).toBe('');
    expect(migratedIns?.hearingOrder).toBe('');
    expect(migratedIns?.businessKey).toBe('lic:11517003000230~panchvati-bakery::2026-04-02');
    expect(migratedDraft?.importStatus).toBe('failed');

    upgraded.close();
    await Dexie.delete(testDbName);
  });

  it('Scenario 12: Master Delete clears register rows, keys, batches & archived Excel while preserving protected PDFs, samples & cases', async () => {
    const rows = Array.from({ length: 4 }, (_, i) => makeStandardRow(i));
    const buf = await buildXlsxBuffer([...OFFICIAL_REGISTER_HEADERS], rows);
    const a1 = await analyzeExcelImportUpload({ fileName: 'reset_target.xlsx', buffer: buf });
    await executeImportBatch({ batchId: a1.batch.id, saveCleanExcelToVault: false });

    // Simulate an archived Excel copy + a protected Shop PDF Notice + Food Sample on shop[0]
    const allShops = await db.shops.orderBy('shopName').toArray();
    const protectedShop = allShops[0];
    const now = Date.now();
    await db.files.put({
      id: 'file_excel_arc',
      shopId: null,
      linkedEntityType: 'general',
      fileName: 'reset_target.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      fileExt: 'xlsx',
      sizeBytes: 100,
      docCategory: 'excel_register',
      extractedText: '',
      extractedMeta: { guessedCategory: 'excel_register' },
      blob: new Blob([new Uint8Array([1, 2, 3])]),
      createdAt: now,
    });
    await db.files.put({
      id: 'file_pdf_notice',
      shopId: protectedShop.id,
      linkedEntityType: 'shop',
      linkedEntityId: protectedShop.id,
      fileName: 'sec32_notice.pdf',
      mimeType: 'application/pdf',
      fileExt: 'pdf',
      sizeBytes: 100,
      docCategory: 'notice_sec32',
      extractedText: '',
      extractedMeta: { guessedCategory: 'notice_sec32' },
      blob: new Blob([new Uint8Array([4, 5, 6])]),
      createdAt: now,
    });
    await db.samples.put({
      id: 'smp_keep_1',
      shopId: protectedShop.id,
      sampleCode: 'SMP-001',
      sampleType: 'surveillance',
      foodItem: 'Milk',
      quantityText: '500 ml',
      retailCostRs: 500,
      sampleDate: '2026-12-10',
      dispatchDueDate: '2026-12-11',
      labReportDueDate: '2026-12-24',
      sec77LimitDate: '2027-06-10',
      status: 'dispatched',
      createdAt: now,
      updatedAt: now,
    });

    const preview = await getImprovementRegisterResetPreview();
    expect(preview.excelRegisterRows).toBe(4);
    expect(preview.archivedExcelFiles).toBe(1);
    expect(preview.autoCreatedEmptyShops).toBe(3);
    expect(preview.protectedShopsKept).toBe(1);
    expect(preview.protectedDocsCount).toBe(1);
    expect(preview.protectedSamplesCount).toBe(1);

    const resetRes = await masterDeleteImprovementRegister();
    expect(resetRes.deletedInspections).toBe(4);
    expect(resetRes.deletedRegisterKeys).toBe(4);
    expect(resetRes.deletedExcelFiles).toBe(1);
    expect(resetRes.deletedEmptyShops).toBe(3);
    expect(resetRes.preservedShops).toBe(1);

    // Remaining state: 0 inspections/keys/batches, 1 protected Shop Folder + PDF + Sample preserved
    expect(await db.inspections.count()).toBe(0);
    expect(await db.registerRecords.count()).toBe(0);
    expect(await db.importBatches.count()).toBe(0);
    expect(await db.shops.count()).toBe(1);
    expect(await db.files.get('file_pdf_notice')).toBeDefined();
    expect(await db.files.get('file_excel_arc')).toBeUndefined();
    expect(await db.samples.get('smp_keep_1')).toBeDefined();

    // Fresh upload after Master Delete treats all 4 rows cleanly as New without previous-file warning
    const aAfter = await analyzeExcelImportUpload({ fileName: 'reset_target.xlsx', buffer: buf });
    expect(aAfter.previousBatch).toBeUndefined();
    expect(aAfter.batch.newRows).toBe(4);
    expect(aAfter.batch.unchangedRows).toBe(0);
  });

  it('Scenario 13: checks every column (Name, Address, Dates, Remarks) before flagging Excel duplicates', async () => {
    // 1. Two rows sharing same copied FSSAI + same first 3 words + same inspection date,
    //    but DIFFERENT full Name, Address & Remarks -> MUST NOT be falsely blocked as duplicates
    const rowUnit1 = [
      '10',
      'P.P.Patil',
      '08.09.2026',
      'M/S BRIJWASI DAIRY FARM UNIT ONE\nShop 1, Dadar East, Ward-F/N',
      '11518003000137',
      '10.09.2026',
      '', '', '', '', '', '', '', '', '', '', 'Notice A Issued', '',
    ];
    const rowUnit2 = [
      '11',
      'P.P.Patil',
      '08.09.2026',
      'M/S BRIJWASI DAIRY FARM UNIT TWO\nShop 99, Matunga West, Ward-G/N',
      '11518003000137',
      '11.09.2026',
      '', '', '', '', '', '', '', '', '', '', 'Notice B Issued', '',
    ];
    // 2. Two exact duplicate rows matching EVERY column (Name, Address, FSSAI, Date, Details) with different Sr. No
    const rowExactDup1 = [
      '305',
      'H.A.Yeole',
      '03.12.2026',
      'aditi veg restaurant\nParel House, Ward-F/S',
      '11517003000191',
      '05.12.2026',
      '', '', '', '', '', '', '', '', '', '', 'Clean check', '',
    ];
    const rowExactDup2 = [
      '307',
      'H.A.Yeole',
      '03.12.2026',
      'aditi veg restaurant\nParel House, Ward-F/S',
      '11517003000191',
      '05.12.2026',
      '', '', '', '', '', '', '', '', '', '', 'Clean check', '',
    ];

    const buf = await buildXlsxBuffer([...OFFICIAL_REGISTER_HEADERS], [
      rowUnit1,
      rowUnit2,
      rowExactDup1,
      rowExactDup2,
    ]);
    const a1 = await analyzeExcelImportUpload({ fileName: 'full_col_dup.xlsx', buffer: buf });
    expect(a1.batch.newRows).toBe(2);
    expect(a1.batch.duplicateRows).toBe(2);

    const dupItems = (await queryBatchStagingPage({ batchId: a1.batch.id, category: 'DUPLICATE_IN_UPLOAD' })).items;
    expect(dupItems).toHaveLength(2);
    expect(dupItems.every((d) => d.displayTitle.includes('aditi veg restaurant'))).toBe(true);

    const exec = await executeImportBatch({ batchId: a1.batch.id, saveCleanExcelToVault: false });
    expect(exec.insertedRecords).toBe(2);
    expect(exec.duplicateBlocked).toBe(2);
    expect(await db.shops.count()).toBe(2);

    // Re-uploading exact same file skips both disambiguated units cleanly (0 New, 2 Unchanged)
    const a2 = await analyzeExcelImportUpload({ fileName: 'full_col_dup_reupload.xlsx', buffer: buf });
    expect(a2.batch.newRows).toBe(0);
    expect(a2.batch.unchangedRows).toBe(2);
    expect(a2.batch.modifiedRows).toBe(0);
    expect(a2.batch.duplicateRows).toBe(2);
  });

  it('Scenario 14: lets officer delete extra duplicate copy (auto-promoting single record), undo, or keep single copy before commit', async () => {
    const dupRowA = [
      '305',
      'H.A.Yeole',
      '03.12.2026',
      'aditi veg restaurant\nParel House, Ward-F/S',
      '11517003000191',
      '05.12.2026',
      '', '', '', '', '', '', '', '', '', '', 'Clean check', '',
    ];
    const dupRowB = [
      '307',
      'H.A.Yeole',
      '03.12.2026',
      'aditi veg restaurant\nParel House, Ward-F/S',
      '11517003000191',
      '05.12.2026',
      '', '', '', '', '', '', '', '', '', '', 'Clean check', '',
    ];
    const uniqueRow = makeStandardRow(0);

    const buf = await buildXlsxBuffer([...OFFICIAL_REGISTER_HEADERS], [
      uniqueRow,
      dupRowA,
      dupRowB,
    ]);
    const a1 = await analyzeExcelImportUpload({ fileName: 'resolve_dup.xlsx', buffer: buf });
    expect(a1.batch.newRows).toBe(1);
    expect(a1.batch.duplicateRows).toBe(2);
    expect(a1.batch.reviewRequiredRows).toBe(2);

    const dupItems = (await queryBatchStagingPage({ batchId: a1.batch.id, category: 'DUPLICATE_IN_UPLOAD' })).items;
    expect(dupItems).toHaveLength(2);
    const groupKey = dupItems[0].duplicateGroupKey!;

    // 1. Delete second duplicate copy -> first copy promotes automatically to NEW_RECORD
    const afterDelete = await deleteDuplicateStagingCopy({
      batchId: a1.batch.id,
      dropStagingId: dupItems[1].id,
    });
    expect(afterDelete?.newRows).toBe(2);
    expect(afterDelete?.duplicateRows).toBe(1);
    expect(afterDelete?.reviewRequiredRows).toBe(0);

    // 2. Undo restores both copies cleanly to DUPLICATE_IN_UPLOAD review state
    const afterUndo = await restoreDuplicateGroupToReview({
      batchId: a1.batch.id,
      duplicateGroupKey: groupKey,
    });
    expect(afterUndo?.newRows).toBe(1);
    expect(afterUndo?.duplicateRows).toBe(2);
    expect(afterUndo?.reviewRequiredRows).toBe(2);

    // 3. Bulk Keep 1st Copy (also covers keepSingleDuplicateCopy) and execute cleanly
    const afterBulk = await bulkKeepFirstOfAllExactDuplicates(a1.batch.id);
    expect(afterBulk?.newRows).toBe(2);
    expect(afterBulk?.duplicateRows).toBe(1);
    expect(afterBulk?.reviewRequiredRows).toBe(0);

    const exec = await executeImportBatch({ batchId: a1.batch.id, saveCleanExcelToVault: false });
    expect(exec.insertedRecords).toBe(2);
    expect(exec.duplicateBlocked).toBe(1);
    expect(await db.registerRecords.count()).toBe(2);

    // 4. Re-upload -> keepSingleDuplicateCopy promotes remaining copy cleanly to UNCHANGED_RECORD (0 new inserts)
    const a2 = await analyzeExcelImportUpload({ fileName: 'resolve_dup_again.xlsx', buffer: buf });
    const dup2 = (await queryBatchStagingPage({ batchId: a2.batch.id, category: 'DUPLICATE_IN_UPLOAD' })).items;
    const keptExisting = await keepSingleDuplicateCopy({
      batchId: a2.batch.id,
      keepStagingId: dup2[0].id,
    });
    expect(keptExisting?.newRows).toBe(0);
    expect(keptExisting?.unchangedRows).toBe(2);
    expect(keptExisting?.duplicateRows).toBe(1);
    expect(keptExisting?.reviewRequiredRows).toBe(0);
  });
});
