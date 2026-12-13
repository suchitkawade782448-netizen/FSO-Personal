'use client';

import React, { useState } from 'react';
import { CheckCircle2, Download, FileJson } from 'lucide-react';
import { buildImportBatchJsonSummary, exportImportBatchReport } from '@/lib/importEngine/reportExporter';
import { shareOrDownloadFile } from '@/lib/caseExporter';
import type { ImportExecutionResult } from '@/lib/importEngine/types';

interface ImportExecutionSummaryProps {
  result: ImportExecutionResult;
  onDone: () => void;
}

export default function ImportExecutionSummary({ result, onDone }: ImportExecutionSummaryProps) {
  const [downloading, setDownloading] = useState<'xlsx' | 'json' | null>(null);
  const [reportNotice, setReportNotice] = useState<string | null>(null);
  const { batch } = result;

  async function handleDownloadExcelReport() {
    setDownloading('xlsx');
    setReportNotice(null);
    try {
      const mode = await exportImportBatchReport(batch.id);
      setReportNotice(
        mode === 'shared'
          ? 'Reconciliation report opened in share sheet.'
          : 'Reconciliation report downloaded (.xlsx).'
      );
    } catch (err) {
      setReportNotice(err instanceof Error ? err.message : 'Failed to build report.');
    } finally {
      setDownloading(null);
    }
  }

  async function handleDownloadJsonSummary() {
    setDownloading('json');
    try {
      const summary = await buildImportBatchJsonSummary(batch.id);
      const blob = new Blob([JSON.stringify(summary, null, 2)], { type: 'application/json' });
      await shareOrDownloadFile(blob, `Import_Report_${batch.id.slice(-8)}.json`, 'Import JSON Summary');
      setReportNotice('JSON audit summary downloaded.');
    } finally {
      setDownloading(null);
    }
  }

  const cards = [
    { label: 'Total Processed', value: batch.totalRows, cls: 'bg-surface-muted border-line-subtle text-ink' },
    { label: 'Inserted (New)', value: result.insertedRecords, cls: 'bg-success-bg border-success-border text-success-ink' },
    { label: 'Skipped (Unchanged)', value: result.skippedUnchanged, cls: 'bg-surface-muted border-line-subtle text-ink-secondary' },
    { label: 'Approved Updated', value: result.approvedUpdated, cls: 'bg-brand-soft border-brand/30 text-brand-ink' },
    { label: 'Kept Existing (Rejected)', value: result.rejectedChanges, cls: 'bg-surface-muted border-line-subtle text-ink' },
    { label: 'Deferred (Review Later)', value: result.reviewLaterCount, cls: 'bg-warning-bg border-warning-border text-warning-ink' },
    { label: 'Duplicates Blocked', value: result.duplicateBlocked, cls: 'bg-danger-bg border-danger-border text-danger-ink' },
    { label: 'Invalid / Failed', value: result.invalidBlocked, cls: 'bg-danger-bg border-danger-border text-danger-ink' },
  ];

  return (
    <div className="space-y-4">
      <div className="p-3.5 rounded-xl bg-success-bg border border-success-border text-success-ink flex items-start gap-2.5 text-xs">
        <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
        <div className="space-y-0.5">
          <div className="font-bold text-sm">Import Committed Safely</div>
          <p className="text-[11px]">
            Batch <span className="font-mono">{batch.id}</span> finished atomically. Existing unchanged rows were skipped with zero duplicates, and all changes were logged to Audit History.
          </p>
          {result.absentExistingCount > 0 && (
            <p className="text-[11px] font-semibold">
              {result.absentExistingCount} previously stored record(s) not present in this Excel remain safely preserved in database.
            </p>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
        {cards.map((c) => (
          <div key={c.label} className={`p-2.5 rounded-xl border ${c.cls}`}>
            <div className="text-[10px] opacity-85">{c.label}</div>
            <div className="text-lg font-bold">{c.value}</div>
          </div>
        ))}
      </div>

      {reportNotice && (
        <div className="p-2 rounded-lg bg-info-bg border border-info-border text-info-ink text-[11px]">
          {reportNotice}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-line-subtle">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={downloading !== null}
            onClick={handleDownloadExcelReport}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-surface-muted border border-line text-ink hover:border-brand cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5 text-brand" />
            <span>{downloading === 'xlsx' ? 'Preparing Excel...' : 'Download Import Report (.xlsx)'}</span>
          </button>
          <button
            type="button"
            disabled={downloading !== null}
            onClick={handleDownloadJsonSummary}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-surface-muted border border-line text-ink-secondary hover:border-brand cursor-pointer disabled:opacity-50"
          >
            <FileJson className="w-3.5 h-3.5" />
            <span>Export JSON Audit</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onDone}
          className="px-4 py-2 rounded-xl text-xs font-semibold bg-brand text-brand-fg hover:bg-brand-hover cursor-pointer"
        >
          Finish &amp; View Register
        </button>
      </div>
    </div>
  );
}
