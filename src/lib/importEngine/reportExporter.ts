import { shareOrDownloadFile } from '@/lib/caseExporter';
import { db } from '@/lib/db';
import type { ImportBatchRecord, RecordChangeHistoryEntry } from './types';

async function loadExcelJS() {
  const mod = await import('exceljs');
  return mod.default;
}

export async function buildImportBatchReportWorkbook(batchId: string): Promise<{
  blob: Blob;
  fileName: string;
  batch: ImportBatchRecord;
}> {
  const batch = await db.importBatches.get(batchId);
  if (!batch) {
    throw new Error(`Import batch "${batchId}" not found.`);
  }
  const [staging, history] = await Promise.all([
    db.importStagingRecords.where('batchId').equals(batchId).toArray(),
    db.recordChangeHistory.where('importBatchId').equals(batchId).toArray(),
  ]);
  staging.sort((a, b) => a.rowNumber - b.rowNumber);

  const ExcelJS = await loadExcelJS();
  const wb = new ExcelJS.Workbook();
  wb.creator = batch.importedBy || 'Maharashtra FDA FSO Assistant';
  wb.created = new Date(batch.importedAt);

  // Sheet 1: Execution Summary
  const summarySheet = wb.addWorksheet('Import Summary');
  summarySheet.columns = [
    { header: 'Metric', key: 'metric', width: 34 },
    { header: 'Value', key: 'value', width: 42 },
  ];
  summarySheet.addRows([
    { metric: 'Batch ID', value: batch.id },
    { metric: 'File Name', value: batch.fileName },
    { metric: 'Worksheet', value: batch.sheetName },
    { metric: 'File SHA-256 Fingerprint', value: batch.fileHash },
    { metric: 'Register Type', value: batch.registerType },
    { metric: 'Imported By', value: batch.importedBy },
    { metric: 'Analyzed At', value: new Date(batch.importedAt).toLocaleString() },
    {
      metric: 'Executed At',
      value: batch.executedAt ? new Date(batch.executedAt).toLocaleString() : 'Pending Preview',
    },
    { metric: 'Status', value: batch.importStatus },
    { metric: 'Total Incoming Rows', value: batch.totalRows },
    { metric: 'Inserted (New Records)', value: batch.insertedCount },
    { metric: 'Skipped (Unchanged Records)', value: batch.skippedUnchangedCount },
    { metric: 'Approved & Updated (Modified)', value: batch.approvedUpdatedCount },
    { metric: 'Rejected Changes (Kept Existing)', value: batch.rejectedCount },
    { metric: 'Deferred (Review Later)', value: batch.reviewLaterCount },
    { metric: 'Blocked Duplicates in File', value: batch.duplicateRows },
    { metric: 'Invalid / Failed Rows', value: batch.invalidRows },
    { metric: 'Existing DB Records Absent From File (Preserved)', value: batch.absentExistingCount },
  ]);

  // Sheet 2: Staging Records Classification
  const rowsSheet = wb.addWorksheet('Record Analysis');
  rowsSheet.columns = [
    { header: 'Excel Row', key: 'rowNumber', width: 11 },
    { header: 'Business Key', key: 'businessKey', width: 36 },
    { header: 'Classification', key: 'classification', width: 22 },
    { header: 'Action / Resolution', key: 'resolution', width: 20 },
    { header: 'Firm / Shop Name', key: 'shop', width: 32 },
    { header: 'FSSAI Licence', key: 'fssai', width: 18 },
    { header: 'FSO Name', key: 'fso', width: 20 },
    { header: 'Changed / Diff Fields', key: 'diffs', width: 45 },
    { header: 'Errors / Warnings', key: 'notes', width: 42 },
  ];

  for (const r of staging) {
    const diffSummary = r.changedFields
      .filter((d) => d.status !== 'unchanged')
      .map((d) => `${d.label}: "${d.oldValue || '—'}" -> "${d.newValue || '—'}" (${d.status})`)
      .join('; ');
    const notesSummary = [...r.validationErrors, ...r.warnings].join('; ');
    rowsSheet.addRow({
      rowNumber: r.rowNumber,
      businessKey: r.businessKey,
      classification: r.classification,
      resolution: r.resolution,
      shop: r.incomingData.shopName,
      fssai: r.incomingData.fssaiNo,
      fso: r.fsoName || 'Unassigned',
      diffs: diffSummary,
      notes: notesSummary,
    });
  }

  // Sheet 3: Change History
  const histSheet = wb.addWorksheet('Audit Change History');
  histSheet.columns = [
    { header: 'Action', key: 'action', width: 20 },
    { header: 'Business Key', key: 'businessKey', width: 36 },
    { header: 'Changed Fields', key: 'changedFields', width: 30 },
    { header: 'Old Values (JSON)', key: 'oldValues', width: 40 },
    { header: 'New Values (JSON)', key: 'newValues', width: 40 },
    { header: 'Prev Content Hash', key: 'prevHash', width: 22 },
    { header: 'New Content Hash', key: 'newHash', width: 22 },
    { header: 'Changed By', key: 'changedBy', width: 18 },
  ];

  for (const h of history) {
    histSheet.addRow({
      action: h.action,
      businessKey: h.businessKey,
      changedFields: h.changedFields.join(', '),
      oldValues: JSON.stringify(h.oldValues),
      newValues: JSON.stringify(h.newValues),
      prevHash: h.previousContentHash?.slice(0, 14) || '',
      newHash: h.newContentHash.slice(0, 14),
      changedBy: h.changedBy,
    });
  }

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const stamp = new Date(batch.importedAt).toISOString().slice(0, 10);
  return {
    blob,
    fileName: `Import_Reconciliation_Report_${stamp}_${batch.id.slice(-6)}.xlsx`,
    batch,
  };
}

export async function exportImportBatchReport(batchId: string): Promise<'shared' | 'downloaded'> {
  const { blob, fileName } = await buildImportBatchReportWorkbook(batchId);
  return shareOrDownloadFile(blob, fileName, 'Excel Import Reconciliation Report');
}

export async function buildImportBatchJsonSummary(batchId: string): Promise<{
  batch: ImportBatchRecord | undefined;
  stagingCount: number;
  history: RecordChangeHistoryEntry[];
}> {
  const [batch, stagingCount, history] = await Promise.all([
    db.importBatches.get(batchId),
    db.importStagingRecords.where('batchId').equals(batchId).count(),
    db.recordChangeHistory.where('importBatchId').equals(batchId).toArray(),
  ]);
  return { batch, stagingCount, history };
}
