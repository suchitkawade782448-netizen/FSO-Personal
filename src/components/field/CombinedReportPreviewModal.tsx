'use client';

import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Columns3,
  Download,
  FileSpreadsheet,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import RegisterRowEditorModal from '@/components/field/RegisterRowEditorModal';
import ModalPortal from '@/components/ui/ModalPortal';
import {
  buildOfficialRegisterPreviewRows,
  exportCombinedRegisterWorkbook,
  exportExactFormatCombinedRegister,
  OFFICIAL_REGISTER_HEADERS,
  type OfficialRegisterExportRow,
} from '@/lib/excelEngine';
import {
  addCustomRegisterColumn,
  collectCustomRegisterColumns,
  collectKnownOfficerNames,
  removeCustomRegisterColumn,
  updateCustomRegisterCell,
} from '@/lib/registerSync';
import type { FboShop, InspectionRecord, OfficerProfile, StoredFileMeta } from '@/lib/types';

interface CombinedReportPreviewModalProps {
  profile?: OfficerProfile;
  shops: FboShop[];
  inspections: InspectionRecord[];
  files: StoredFileMeta[];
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
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [downloading, setDownloading] = useState<'exact' | 'summary' | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [rowModal, setRowModal] = useState<
    | { mode: 'new' }
    | { mode: 'edit'; row: OfficialRegisterExportRow }
    | null
  >(null);
  const [showAddColumnBar, setShowAddColumnBar] = useState(false);
  const [newColumnTitle, setNewColumnTitle] = useState('');

  const customColumns = useMemo(
    () => collectCustomRegisterColumns(profile, inspections),
    [profile, inspections]
  );
  const totalColCount = OFFICIAL_REGISTER_HEADERS.length + customColumns.length;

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
        customColumns,
      }),
    [shops, inspections, files, scope, activeOfficer, customColumns]
  );

  const completedCount = useMemo(() => allInScope.filter((r) => r.isCompleted).length, [allInScope]);
  const pendingCount = allInScope.length - completedCount;

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matched = allInScope.filter((r) => {
      if (statusFilter === 'pending' && r.isCompleted) return false;
      if (statusFilter === 'completed' && !r.isCompleted) return false;
      if (!q) return true;
      return (
        r.cells.some((c) => c.toLowerCase().includes(q)) ||
        r.customCells.some((c) => c.toLowerCase().includes(q)) ||
        r.sourceLabel.toLowerCase().includes(q)
      );
    });
    return matched.map((r, idx) => {
      const cells: OfficialRegisterExportRow['cells'] = [
        String(idx + 1),
        ...r.cells.slice(1),
      ] as OfficialRegisterExportRow['cells'];
      return { ...r, cells };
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
        customColumns,
      });
      setStatusMsg(
        mode === 'shared'
          ? `Shared ${totalColCount}-column Excel (${filteredRows.length} rows)!`
          : `Downloaded ${totalColCount}-column Excel (${filteredRows.length} rows matching your register format)!`
      );
    } finally {
      setDownloading(null);
    }
  }

  async function handleAddColumn(e: React.FormEvent) {
    e.preventDefault();
    const clean = newColumnTitle.trim();
    if (!clean) return;
    await addCustomRegisterColumn(clean);
    setNewColumnTitle('');
    setShowAddColumnBar(false);
    setStatusMsg(`Added extra column "${clean}" — fill cells inline or via Edit, and it exports automatically.`);
  }

  async function handleRemoveColumn(col: string) {
    await removeCustomRegisterColumn(col);
    setStatusMsg(`Removed extra column "${col}". Official 18 columns A–R untouched.`);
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
    <ModalPortal
      onClose={onClose}
      zIndexClass="z-50"
      alignClass="items-end sm:items-center justify-center p-0 sm:p-4"
      ariaLabel="Combined Improvement Register Preview"
    >
      <div className="w-full max-w-6xl bg-surface rounded-none sm:rounded-2xl border-0 sm:border border-line overflow-hidden flex flex-col h-[100dvh] sm:h-auto sm:max-h-[92dvh] shadow-2xl">
        {/* Top Modal Header */}
        <div className="px-3 sm:px-4 py-2.5 sm:py-3 border-b border-line-subtle bg-surface-muted flex items-start justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h3 className="text-xs sm:text-base font-bold text-ink flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-brand shrink-0" />
              <span className="truncate">Combined Improvement Register Preview ({totalColCount}-Col)</span>
            </h3>
            <p className="hidden sm:block text-[11px] text-ink-muted mt-0.5 line-clamp-2">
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
        <div className="p-2.5 sm:p-3 sm:px-4 border-b border-line-subtle space-y-2 text-xs bg-surface shrink-0">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2">
            {/* Search + Mobile Filters Toggle */}
            <div className="flex items-center gap-1.5 lg:hidden">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-ink-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter firm, licence, FSO..."
                  className="w-full pl-8 pr-2.5 py-1.5 rounded-xl border border-line bg-surface-muted text-ink text-xs"
                />
              </div>
              <button
                type="button"
                onClick={() => setMobileFiltersOpen((prev) => !prev)}
                aria-expanded={mobileFiltersOpen}
                className={`sm:hidden inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-[11px] font-semibold cursor-pointer shrink-0 ${
                  mobileFiltersOpen || scope !== 'my' || statusFilter !== 'all'
                    ? 'border-brand bg-brand-soft text-brand-ink'
                    : 'border-line bg-surface-muted text-ink-secondary'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                Filters
              </button>
            </div>

            <div className={`${mobileFiltersOpen ? 'flex flex-wrap' : 'hidden'} sm:flex sm:flex-wrap items-center gap-1.5`}>
              <div className="inline-flex p-0.5 rounded-xl bg-surface-muted border border-line-subtle">
                <button
                  type="button"
                  onClick={() => setScope('my')}
                  className={`px-2 sm:px-2.5 py-1 rounded-lg font-semibold cursor-pointer text-[11px] sm:text-xs ${
                    scope === 'my' ? 'bg-brand text-brand-fg' : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  My &amp; Tagged ({activeOfficer || 'All'})
                </button>
                <button
                  type="button"
                  onClick={() => setScope('all')}
                  className={`px-2 sm:px-2.5 py-1 rounded-lg font-semibold cursor-pointer text-[11px] sm:text-xs ${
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
                  className={`px-2 sm:px-2.5 py-1 rounded-lg font-semibold cursor-pointer text-[11px] sm:text-xs ${
                    statusFilter === 'all' ? 'bg-surface text-ink shadow-xs' : 'text-ink-secondary'
                  }`}
                >
                  All ({allInScope.length})
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter('pending')}
                  className={`px-2 sm:px-2.5 py-1 rounded-lg font-semibold cursor-pointer text-[11px] sm:text-xs ${
                    statusFilter === 'pending' ? 'bg-warning-bg text-warning-ink' : 'text-ink-secondary'
                  }`}
                >
                  Pending ({pendingCount})
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter('completed')}
                  className={`px-2 sm:px-2.5 py-1 rounded-lg font-semibold cursor-pointer text-[11px] sm:text-xs ${
                    statusFilter === 'completed' ? 'bg-success-bg text-success-ink' : 'text-ink-secondary'
                  }`}
                >
                  Completed ({completedCount})
                </button>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-1.5 sm:gap-2">
              <div className="relative hidden lg:block w-44">
                <Search className="w-3.5 h-3.5 text-ink-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter firm, licence, FSO..."
                  className="w-full pl-8 pr-2.5 py-1.5 rounded-xl border border-line bg-surface-muted text-ink text-xs"
                />
              </div>
              <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setRowModal({ mode: 'new' })}
                  className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-xl font-semibold bg-surface-muted border border-line text-ink hover:border-brand cursor-pointer text-[11px] sm:text-xs"
                  title="Add a new FBO / inspection row directly in this report"
                >
                  <Plus className="w-3.5 h-3.5 text-brand" />
                  Add Row
                </button>
                <button
                  type="button"
                  onClick={() => setShowAddColumnBar((prev) => !prev)}
                  className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-xl font-semibold bg-surface-muted border border-line text-ink hover:border-brand cursor-pointer text-[11px] sm:text-xs"
                  title="Add an extra custom column to this register & Excel export"
                >
                  <Columns3 className="w-3.5 h-3.5 text-brand" />
                  Add Column
                </button>
                <button
                  type="button"
                  disabled={downloading !== null || filteredRows.length === 0}
                  onClick={handleDownloadExact}
                  className="inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 rounded-xl font-semibold bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs hover:opacity-95 disabled:opacity-50 cursor-pointer text-[11px] sm:text-xs"
                >
                  <Download className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    {downloading === 'exact'
                      ? 'Preparing...'
                      : `${totalColCount}-Col Excel (${filteredRows.length})`}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={downloading !== null || inspections.length === 0}
                  onClick={handleDownloadFourTabSummary}
                  title="Download 4-tab summary workbook (Summary + Pending + Completed + Officer Tags)"
                  className="inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl font-semibold bg-action-dark text-action-dark-fg hover:bg-action-dark-hover disabled:opacity-50 cursor-pointer text-[11px] sm:text-xs"
                >
                  <Download className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    {downloading === 'summary' ? 'Building...' : '4-Tab Summary'}
                  </span>
                </button>
              </div>
            </div>
          </div>

          {showAddColumnBar && (
            <form
              onSubmit={handleAddColumn}
              className="flex flex-wrap items-center gap-2 p-2.5 rounded-xl bg-brand-soft/45 border border-brand-border"
            >
              <Columns3 className="w-4 h-4 text-brand shrink-0" />
              <input
                type="text"
                autoFocus
                required
                value={newColumnTitle}
                onChange={(e) => setNewColumnTitle(e.target.value)}
                placeholder="New Column Name (e.g., Sample Code, Penalty ₹, DO Priority)..."
                className="flex-1 min-w-[210px] px-3 py-1.5 rounded-lg border border-line bg-surface text-ink text-xs focus:outline-none focus:border-brand"
              />
              <button
                type="submit"
                className="px-3 py-1.5 rounded-lg bg-brand text-brand-fg font-semibold text-xs hover:bg-brand-hover cursor-pointer"
              >
                + Add Column
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowAddColumnBar(false);
                  setNewColumnTitle('');
                }}
                className="px-2.5 py-1.5 rounded-lg border border-line bg-surface text-ink-secondary text-xs cursor-pointer"
              >
                Cancel
              </button>
            </form>
          )}

          {statusMsg && (
            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-success-bg border border-success-border text-success-ink text-xs">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>{statusMsg}</span>
            </div>
          )}
        </div>

        {/* Exact Column Table Preview */}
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
                  {customColumns.map((col) => (
                    <th
                      key={`custom-hdr-${col}`}
                      className="p-2 border border-line-subtle text-left whitespace-nowrap bg-brand/90 text-brand-fg"
                    >
                      <div className="inline-flex items-center gap-1.5">
                        <span>{col}</span>
                        <button
                          type="button"
                          onClick={() => handleRemoveColumn(col)}
                          title={`Remove custom column "${col}"`}
                          aria-label={`Remove custom column ${col}`}
                          className="p-0.5 rounded hover:bg-black/20 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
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
                          onClick={() => setRowModal({ mode: 'edit', row })}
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
                    {customColumns.map((col, ccIdx) => {
                      const val = row.customCells[ccIdx] || '';
                      return (
                        <td key={`custom-cell-${col}`} className="p-1 border border-line-subtle align-top min-w-[140px]">
                          <input
                            key={`${row.inspection.id}:${col}:${val}`}
                            type="text"
                            defaultValue={val}
                            placeholder="Type..."
                            onBlur={(e) => {
                              const next = e.currentTarget.value;
                              if (next !== val) {
                                void updateCustomRegisterCell(row.inspection.id, col, next);
                              }
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.currentTarget.blur();
                              }
                            }}
                            className="w-full px-1.5 py-1 rounded border border-transparent hover:border-line focus:border-brand focus:bg-surface bg-transparent text-[11px] text-ink focus:outline-none"
                          />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Footer */}
        <div className="px-3 sm:px-4 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] border-t border-line-subtle bg-surface-muted flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-muted shrink-0">
          <span>
            Showing <strong>{filteredRows.length}</strong> row(s) · Format: <strong>18 Official Cols (A–R)</strong>
            {customColumns.length > 0 ? ` + ${customColumns.length} Custom Col(s)` : ''} · <strong>DD.MM.YYYY, single sheet</strong>.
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

      {rowModal && (
        <RegisterRowEditorModal
          existingInspection={rowModal.mode === 'edit' ? rowModal.row.inspection : undefined}
          existingShop={rowModal.mode === 'edit' ? rowModal.row.shop : undefined}
          myOfficerName={activeOfficer}
          knownOfficers={knownOfficers}
          customColumns={customColumns}
          onClose={() => setRowModal(null)}
          onSaved={(msg) => {
            setRowModal(null);
            setStatusMsg(msg);
          }}
        />
      )}
    </ModalPortal>
  );
}
