'use client';

import React, { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Check, Clock, Download, History, X } from 'lucide-react';
import ModalPortal from '@/components/ui/ModalPortal';
import { db } from '@/lib/db';
import { reconcileDeferredStagingItems } from '@/lib/importEngine/executor';
import { exportImportBatchReport } from '@/lib/importEngine/reportExporter';
import type { ImportStagingRecord } from '@/lib/importEngine/types';

interface ImportHistoryDrawerProps {
  onClose: () => void;
}

export default function ImportHistoryDrawer({ onClose }: ImportHistoryDrawerProps) {
  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(null);
  const [tab, setTab] = useState<'batches' | 'deferred' | 'audit'>('batches');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const batchesQuery = useLiveQuery(
    () => db.importBatches.orderBy('importedAt').reverse().toArray(),
    []
  );
  const historyQuery = useLiveQuery(
    () => db.recordChangeHistory.orderBy('changedAt').reverse().limit(100).toArray(),
    []
  );
  const deferredQuery = useLiveQuery(
    () =>
      db.importStagingRecords
        .filter((s) => s.classification === 'MODIFIED_RECORD' && s.resolution === 'review_later')
        .toArray(),
    []
  );

  const batches = (batchesQuery || []).filter((b) => b.importStatus !== 'analyzed');
  const historyItems = historyQuery || [];
  const deferredItems = deferredQuery || [];

  async function handleDownloadReport(batchId: string) {
    setBusyId(batchId);
    setStatusMsg(null);
    try {
      const mode = await exportImportBatchReport(batchId);
      setStatusMsg(
        mode === 'shared' ? 'Report shared.' : 'Import Reconciliation Report downloaded (.xlsx).'
      );
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to export report.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleResolveDeferred(
    row: ImportStagingRecord,
    decision: 'accept_incoming' | 'keep_existing'
  ) {
    setBusyId(row.id);
    setStatusMsg(null);
    try {
      await reconcileDeferredStagingItems({
        batchId: row.batchId,
        decisions: { [row.id]: decision },
      });
      setStatusMsg(
        decision === 'accept_incoming'
          ? `Accepted update for ${row.displayTitle}.`
          : `Kept existing saved record for ${row.displayTitle}.`
      );
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Could not apply deferred decision.');
    } finally {
      setBusyId(null);
    }
  }

  const visibleHistory = selectedBatchId
    ? historyItems.filter((h) => h.importBatchId === selectedBatchId)
    : historyItems;

  return (
    <ModalPortal onClose={onClose} zIndexClass="z-50" ariaLabel="Excel Import History & Audit Log">
      <div className="w-full sm:max-w-2xl bg-surface rounded-t-2xl sm:rounded-2xl border border-line p-4 sm:p-5 space-y-3 max-h-[90dvh] overflow-y-auto pane-scroll shadow-2xl">
        <div className="flex items-start justify-between gap-2 border-b border-line-subtle pb-2.5">
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-xl bg-brand-soft text-brand">
              <History className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-ink">Excel Import History &amp; Audit Trail</h3>
              <p className="text-[11px] text-ink-muted">
                Review uploaded batches, field changes, and deferred items
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Import History"
            className="p-1.5 rounded-lg text-ink-muted hover:text-ink cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-xl bg-surface-muted border border-line-subtle text-xs">
          <button
            type="button"
            onClick={() => setTab('batches')}
            className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer ${
              tab === 'batches' ? 'bg-brand text-brand-fg' : 'text-ink-secondary'
            }`}
          >
            Batches ({batches.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('deferred')}
            className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer ${
              tab === 'deferred' ? 'bg-brand text-brand-fg' : 'text-ink-secondary'
            }`}
          >
            Review Later ({deferredItems.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setSelectedBatchId(null);
              setTab('audit');
            }}
            className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer ${
              tab === 'audit' ? 'bg-brand text-brand-fg' : 'text-ink-secondary'
            }`}
          >
            Change Log ({historyItems.length})
          </button>
        </div>

        {statusMsg && (
          <div className="p-2 rounded-lg bg-info-bg border border-info-border text-info-ink text-xs">
            {statusMsg}
          </div>
        )}

        <div className="max-h-96 overflow-y-auto pane-scroll space-y-2 pr-0.5 text-xs">
          {tab === 'batches' && (
            <>
              {batches.length === 0 ? (
                <div className="p-6 text-center text-ink-muted">
                  No Excel import batches recorded yet.
                </div>
              ) : (
                batches.map((b) => (
                  <div key={b.id} className="p-3 rounded-xl bg-surface-muted/60 border border-line-subtle space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-ink truncate">{b.fileName}</div>
                        <div className="text-[10px] text-ink-muted">
                          {new Date(b.importedAt).toLocaleString()} · By {b.importedBy} · Sheet &ldquo;{b.sheetName}&rdquo;
                        </div>
                      </div>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-surface border border-line text-ink">
                        {b.importStatus}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-2 text-[11px] text-ink-secondary">
                      <span>New: <strong className="text-success-ink">+{b.insertedCount}</strong></span>
                      <span>Updated: <strong className="text-brand-ink">{b.approvedUpdatedCount}</strong></span>
                      <span>Skipped: <strong>{b.skippedUnchangedCount}</strong></span>
                      <span>Review Later: <strong className="text-warning-ink">{b.reviewLaterCount}</strong></span>
                      <span>Blocked: <strong className="text-danger-ink">{b.failedCount}</strong></span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        disabled={busyId === b.id}
                        onClick={() => handleDownloadReport(b.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-surface border border-line text-[11px] font-semibold text-ink hover:border-brand cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5 text-brand" />
                        <span>{busyId === b.id ? 'Preparing...' : 'Report (.xlsx)'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedBatchId(b.id);
                          setTab('audit');
                        }}
                        className="px-2.5 py-1 rounded-lg bg-surface border border-line text-[11px] font-semibold text-ink-secondary hover:text-ink cursor-pointer"
                      >
                        Inspect Audit Trail
                      </button>
                    </div>
                  </div>
                ))
              )}
            </>
          )}

          {tab === 'deferred' && (
            <>
              {deferredItems.length === 0 ? (
                <div className="p-6 text-center text-ink-muted">
                  No pending &ldquo;Review Later&rdquo; modifications right now.
                </div>
              ) : (
                deferredItems.map((row) => (
                  <div key={row.id} className="p-3 rounded-xl bg-warning-bg/40 border border-warning-border space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-bold text-ink">{row.displayTitle}</div>
                        <div className="text-[10px] font-mono text-ink-muted">{row.businessKey}</div>
                      </div>
                      <Clock className="w-4 h-4 text-warning-ink shrink-0" />
                    </div>
                    <div className="space-y-1 text-[11px]">
                      {row.changedFields
                        .filter((d) => d.status !== 'unchanged')
                        .map((d) => (
                          <div key={d.fieldName} className="flex flex-wrap gap-1">
                            <strong>{d.label}:</strong>
                            <span className="text-ink-muted line-through">{d.oldValue || '—'}</span>
                            <span>→</span>
                            <span className="font-semibold text-ink">{d.newValue || '—'}</span>
                          </div>
                        ))}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busyId === row.id}
                        onClick={() => handleResolveDeferred(row, 'accept_incoming')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-success-bg border border-success-border text-success-ink font-semibold cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" /> Accept Incoming
                      </button>
                      <button
                        type="button"
                        disabled={busyId === row.id}
                        onClick={() => handleResolveDeferred(row, 'keep_existing')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-surface border border-line text-ink font-semibold cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" /> Keep Existing
                      </button>
                    </div>
                  </div>
                ))
              )}
            </>
          )}

          {tab === 'audit' && (
            <>
              {selectedBatchId && (
                <div className="flex items-center justify-between text-[11px] pb-1">
                  <span className="text-ink-muted">Filtered to batch {selectedBatchId}</span>
                  <button
                    type="button"
                    onClick={() => setSelectedBatchId(null)}
                    className="underline text-brand cursor-pointer"
                  >
                    Show All History
                  </button>
                </div>
              )}
              {visibleHistory.length === 0 ? (
                <div className="p-6 text-center text-ink-muted">
                  No change history entries recorded yet.
                </div>
              ) : (
                visibleHistory.map((h) => (
                  <div key={h.id} className="p-2.5 rounded-xl bg-surface-muted/60 border border-line-subtle space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-ink">{h.action}</span>
                      <span className="text-[10px] text-ink-muted">
                        {new Date(h.changedAt).toLocaleString()} · {h.changedBy}
                      </span>
                    </div>
                    <div className="text-[10px] font-mono text-ink-muted truncate">{h.businessKey}</div>
                    <div className="text-[11px] text-ink-secondary">
                      Fields: <strong>{h.changedFields.join(', ')}</strong>
                    </div>
                  </div>
                ))
              )}
            </>
          )}
        </div>
      </div>
    </ModalPortal>
  );
}
