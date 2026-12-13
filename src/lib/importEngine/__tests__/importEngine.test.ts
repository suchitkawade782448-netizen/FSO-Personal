import 'fake-indexeddb/auto';
import { createHash } from 'node:crypto';
import ExcelJS from 'exceljs';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildFullRestoreZipBlob, encryptBytesWithPassword, restoreFullMobileBackup } from '@/lib/backupEngine';
import { db } from '@/lib/db';
import { OFFICIAL_REGISTER_HEADERS } from '@/lib/excelEngine';
import {
  analyzeExcelImportUpload,
  bulkSetModifiedResolution,
  queryBatchStagingPage,
  relinkStagingRowToCandidate,
  revalidateStaleConflictsForBatch,
  setStagingRowResolution,
} from '@/lib/importEngine/analyzer';
import { parseExcelWorkbookForImport } from '@/lib/importEngine/excelParser';
import { executeImportBatch, reconcileDeferredStagingItems } from '@/lib/importEngine/executor';
import { sha256HexSync } from '@/lib/importEngine/fileHasher';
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
});
