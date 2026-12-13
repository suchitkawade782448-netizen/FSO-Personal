'use client';

import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Pencil,
  Search,
  X,
} from 'lucide-react';
import RegisterRowEditorModal from '@/components/field/RegisterRowEditorModal';
import {
  buildOfficialRegisterPreviewRows,
  exportCombinedRegisterWorkbook,
  exportExactFormatCombinedRegister,
  OFFICIAL_REGISTER_HEADERS,
  type OfficialRegisterExportRow,
} from '@/lib/excelEngine';
import { collectKnownOfficerNames } from '@/lib/registerSync';
import type { FboShop, InspectionRecord, OfficerProfile, StoredFile } from '@/lib/types';

interface CombinedReportPreviewModalProps {
  profile?: OfficerProfile;
  shops: FboShop[];
  inspections: InspectionRecord[];
  files: StoredFile[];
  initialScope?: 'my' | 'all';
  initialStatusFilter?: 'all' | 'pending' | 'completed';
  onClose: () => void;
}

export default function CombinedReportPreviewModal({
  profile,
  shops,
  inspections,
  files,
  initialScope = 'my',
  initialStatusFilter = 'all',
  onClose,
}: CombinedReportPreviewModalProps) {
  const [scope, setScope] = useState<'my' | 'all'>(initialScope);
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'completed'>(initialStatusFilter);
  const [search, setSearch] = useState('');
  const [downloading, setDownloading] = useState<'exact' | 'summary' | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [editingRow, setEditingRow] = useState<OfficialRegisterExportRow | null>(null);

  const activeOfficer = (profile?.registerFsoName || profile?.name || '').trim();
  const knownOfficers = useMemo(
    () => collectKnownOfficerNames(shops, inspections, activeOfficer),
    [shops, inspections, activeOfficer]
  );

  const allInScope = useMemo(
    () =>
      buildOfficialRegisterPreviewRows({
        shops,
        inspections,
        files,
        scope,
        statusFilter: 'all',
        activeOfficer,
      }),
    [shops, inspections, files, scope, activeOfficer]
  );

  const completedCount = useMemo(() => allInScope.filter((r) => r.isCompleted).length, [allInScope]);
  const pendingCount = allInScope.length - completedCount;

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allInScope.filter((r) => {
      if (statusFilter === 'pending' && r.isCompleted) return false;
      if (statusFilter === 'completed' && !r.isCompleted) return false;
      if (!q) return true;
      return r.cells.some((c) => c.toLowerCase().includes(q)) || r.sourceLabel.toLowerCase().includes(q);
    });
  }, [allInScope, statusFilter, search]);

  async function handleDownloadExact() {
    setDownloading('exact');
    setStatusMsg(null);
    try {
      const mode = await exportExactFormatCombinedRegister({
        rows: filteredRows,
        scope,
        statusFilter,
        activeOfficer,
      });
      setStatusMsg(
        mode === 'shared'
          ? `Shared exact 18-column Excel (${filteredRows.length} rows)!`
          : `Downloaded exact 18-column Excel (${filteredRows.length} rows matching your uploaded format)!`
      );
    } finally {
      setDownloading(null);
    }
  }

  async function handleDownloadFourTabSummary() {
    setDownloading('summary');
    setStatusMsg(null);
    try {
      const res = await exportCombinedRegisterWorkbook(scope, activeOfficer || undefined);
      setStatusMsg(
        `Downloaded 4-Tab Summary (${res.pendingCount} Pending + ${res.completedCount} Completed across Excel, Manual & PDF/Word).`
      );
    } finally {
      setDownloading(null);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-overlay flex items-center justify-center p-2 sm:p-4">
      <div className="w-full max-w-6xl bg-surface rounded-2xl border border-line overflow-hidden flex flex-col max-h-[92dvh] shadow-2xl">
        {/* Top Modal Header */}
        <div className="px-4 py-3 border-b border-line-subtle bg-surface-muted flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-bold text-ink flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-brand shrink-0" />
              <span>Combined Improvement Register Preview (Exact 18-Col Format)</span>
            </h3>
            <p className="text-[11px] text-ink-muted mt-0.5">
              Combines Excel Register + Manual Visits + Uploaded PDFs/Word + Cases Assigned to You. Review any row or edit before downloading.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Preview"
            className="p-1.5 rounded-lg text-ink-muted hover:text-ink hover:bg-surface cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scope, Status Filters & Download Controls */}
        <div className="p-3 sm:px-4 border-b border-line-subtle space-y-2.5 text-xs bg-surface shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="inline-flex p-0.5 rounded-xl bg-surface-muted border border-line-subtle">
                <button
                  type="button"
                  onClick={() => setScope('my')}
                  className={`px-2.5 py-1 rounded-lg font-semibold cursor-pointer ${
                    scope === 'my' ? 'bg-brand text-brand-fg' : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  My &amp; Tagged ({activeOfficer || 'All'})
                </button>
                <button
                  type="button"
                  onClick={() => setScope('all')}
                  className={`px-2.5 py-1 rounded-lg font-semibold cursor-pointer ${
                    scope === 'all' ? 'bg-action-dark text-action-dark-fg' : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  All Zone FSOs
                </button>
              </div>

              <div className="inline-flex p-0.5 rounded-xl bg-surface-muted border border-line-subtle">
                <button
                  type="button"
                  onClick={() => setStatusFilter('all')}
                  className={`px-2.5 py-1 rounded-lg font-semibold cursor-pointer ${
                    statusFilter === 'all' ? 'bg-surface text-ink shadow-xs' : 'text-ink-secondary'
                  }`}
                >
                  All ({allInScope.length})
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter('pending')}
                  className={`px-2.5 py-1 rounded-lg font-semibold cursor-pointer ${
                    statusFilter === 'pending' ? 'bg-warning-bg text-warning-ink' : 'text-ink-secondary'
                  }`}
                >
                  Pending ({pendingCount})
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter('completed')}
                  className={`px-2.5 py-1 rounded-lg font-semibold cursor-pointer ${
                    statusFilter === 'completed' ? 'bg-success-bg text-success-ink' : 'text-ink-secondary'
                  }`}
                >
                  Completed ({completedCount})
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-ink-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter firm, licence, FSO..."
                  className="pl-8 pr-2.5 py-1.5 rounded-xl border border-line bg-surface-muted text-ink text-xs w-44 sm:w-56"
                />
              </div>
              <button
                type="button"
                disabled={downloading !== null || filteredRows.length === 0}
                onClick={handleDownloadExact}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl font-semibold bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs hover:opacity-95 disabled:opacity-50 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                {downloading === 'exact' ? 'Preparing...' : `Download Exact 18-Col Excel (${filteredRows.length})`}
              </button>
              <button
                type="button"
                disabled={downloading !== null || inspections.length === 0}
                onClick={handleDownloadFourTabSummary}
                title="Download 4-tab summary workbook (Summary + Pending + Completed + Officer Tags)"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-semibold bg-action-dark text-action-dark-fg hover:bg-action-dark-hover disabled:opacity-50 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                {downloading === 'summary' ? 'Building...' : '4-Tab Summary (.xlsx)'}
              </button>
            </div>
          </div>

          {statusMsg && (
            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-success-bg border border-success-border text-success-ink text-xs">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>{statusMsg}</span>
            </div>
          )}
        </div>

        {/* Exact 18-Column Table Preview */}
        <div className="flex-1 min-h-0 overflow-auto pane-scroll overscroll-contain bg-canvas/40">
          {filteredRows.length === 0 ? (
            <div className="p-10 text-center text-xs text-ink-muted">
              No records match this filter yet. Import your Excel register, log visits manually, or upload inspection PDFs first.
            </div>
          ) : (
            <table className="w-full border-collapse text-[11px]">
              <thead className="sticky top-0 z-10 bg-action-dark text-action-dark-fg">
                <tr>
                  <th className="p-2 border border-line-subtle text-left whitespace-nowrap">Action / Status</th>
                  {OFFICIAL_REGISTER_HEADERS.map((hdr, idx) => (
                    <th key={idx} className="p-2 border border-line-subtle text-left whitespace-nowrap">
                      {hdr}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((row) => (
                  <tr
                    key={row.inspection.id}
                    className={`border-b border-line-subtle ${
                      row.isCompleted ? 'bg-success-bg/25' : 'bg-surface hover:bg-surface-muted/60'
                    }`}
                  >
                    <td className="p-1.5 border border-line-subtle whitespace-nowrap align-top">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setEditingRow(row)}
                          title="Edit row inline before downloading"
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-line bg-surface-muted text-ink hover:border-brand cursor-pointer text-[10px] font-semibold"
                        >
                          <Pencil className="w-2.5 h-2.5" />
                          Edit
                        </button>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
                            row.isCompleted
                              ? 'bg-success-bg text-success-ink border-success-border'
                              : 'bg-warning-bg text-warning-ink border-warning-border'
                          }`}
                        >
                          {row.isCompleted ? 'Completed' : 'Pending'}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-surface-muted text-ink-muted text-[10px]">
                          {row.sourceLabel}
                        </span>
                      </div>
                    </td>
                    {row.cells.map((cell, cIdx) => (
                      <td
                        key={cIdx}
                        className={`p-1.5 border border-line-subtle align-top text-ink ${
                          cIdx === 3 ? 'min-w-[260px] whitespace-pre-wrap' : 'whitespace-nowrap'
                        }`}
                      >
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-2.5 border-t border-line-subtle bg-surface-muted flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-muted shrink-0">
          <span>
            Showing <strong>{filteredRows.length}</strong> row(s) · Format matches your uploaded Excel (<strong>Columns A–R, DD.MM.YYYY, single sheet</strong>).
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1 rounded-lg border border-line bg-surface text-ink font-semibold cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>

      {editingRow && (
        <RegisterRowEditorModal
          existingInspection={editingRow.inspection}
          existingShop={editingRow.shop}
          myOfficerName={activeOfficer}
          knownOfficers={knownOfficers}
          onClose={() => setEditingRow(null)}
          onSaved={(msg) => {
            setEditingRow(null);
            setStatusMsg(msg);
          }}
        />
      )}
    </div>
  );
}
