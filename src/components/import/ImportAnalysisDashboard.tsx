'use client';

import React, { useDeferredValue, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Info,
  Link2,
  Search,
  UserCheck,
  X,
} from 'lucide-react';
import {
  bulkSetModifiedResolution,
  queryBatchStagingPage,
  relinkStagingRowToCandidate,
  setStagingRowResolution,
} from '@/lib/importEngine/analyzer';
import type {
  ImportBatchRecord,
  RecordClassification,
  StagingResolution,
} from '@/lib/importEngine/types';
import ModifiedRecordDiffViewer from './ModifiedRecordDiffViewer';

interface ImportAnalysisDashboardProps {
  batch: ImportBatchRecord;
  initialOfficerName?: string;
  selectedOfficer: string;
  customOfficer: string;
  useCustomOfficer: boolean;
  skipOfficerSelection: boolean;
  fillBlankWithSelected: boolean;
  saveCleanExcelToVault: boolean;
  onChangeSelectedOfficer: (name: string) => void;
  onChangeCustomOfficer: (name: string) => void;
  onChangeUseCustomOfficer: (flag: boolean) => void;
  onChangeSkipOfficer: (flag: boolean) => void;
  onChangeFillBlank: (flag: boolean) => void;
  onChangeSaveToVault: (flag: boolean) => void;
  onBatchMutated: () => void;
}

type CategoryTab = 'all' | RecordClassification;

export default function ImportAnalysisDashboard({
  batch,
  selectedOfficer,
  customOfficer,
  useCustomOfficer,
  skipOfficerSelection,
  fillBlankWithSelected,
  saveCleanExcelToVault,
  onChangeSelectedOfficer,
  onChangeCustomOfficer,
  onChangeUseCustomOfficer,
  onChangeSkipOfficer,
  onChangeFillBlank,
  onChangeSaveToVault,
  onBatchMutated,
}: ImportAnalysisDashboardProps) {
  const defaultTab: CategoryTab =
    batch.modifiedRows > 0
      ? 'MODIFIED_RECORD'
      : batch.duplicateRows > 0
        ? 'DUPLICATE_IN_UPLOAD'
        : batch.newRows > 0
          ? 'NEW_RECORD'
          : 'all';

  const [activeTab, setActiveTab] = useState<CategoryTab>(defaultTab);
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [page, setPage] = useState(1);

  const effectiveOfficer = skipOfficerSelection
    ? ''
    : (useCustomOfficer ? customOfficer : selectedOfficer).trim();

  const pageData = useLiveQuery(
    () =>
      queryBatchStagingPage({
        batchId: batch.id,
        category: activeTab,
        search: deferredSearch,
        page,
        pageSize: 20,
      }),
    [batch.id, activeTab, deferredSearch, page, batch.modifiedRows, batch.newRows, batch.conflictCount]
  );

  const loadingPage = pageData === undefined;
  const pageRows = pageData?.items || [];
  const totalFiltered = pageData?.totalFiltered || 0;
  const totalPages = pageData?.totalPages || 1;

  async function handleRowResolution(
    stagingId: string,
    resolution: StagingResolution,
    clearApprovedFields?: string[]
  ) {
    await setStagingRowResolution({
      batchId: batch.id,
      stagingId,
      resolution,
      clearApprovedFields,
    });
    onBatchMutated();
  }

  async function handleBulkModified(resolution: 'accept_incoming' | 'keep_existing' | 'review_later') {
    await bulkSetModifiedResolution(batch.id, resolution);
    onBatchMutated();
  }

  async function handleRelinkDateDrift(stagingId: string) {
    await relinkStagingRowToCandidate(batch.id, stagingId);
    onBatchMutated();
  }

  const summaryCards: {
    label: string;
    count: number;
    tab: CategoryTab;
    cls: string;
  }[] = [
    { label: 'Total Rows', count: batch.totalRows, tab: 'all', cls: 'bg-surface-muted border-line-subtle text-ink' },
    { label: 'New', count: batch.newRows, tab: 'NEW_RECORD', cls: 'bg-success-bg border-success-border text-success-ink' },
    { label: 'Unchanged', count: batch.unchangedRows, tab: 'UNCHANGED_RECORD', cls: 'bg-surface-muted border-line-subtle text-ink-secondary' },
    { label: 'Modified', count: batch.modifiedRows, tab: 'MODIFIED_RECORD', cls: 'bg-warning-bg border-warning-border text-warning-ink' },
    { label: 'Duplicates', count: batch.duplicateRows, tab: 'DUPLICATE_IN_UPLOAD', cls: 'bg-danger-bg border-danger-border text-danger-ink' },
    { label: 'Invalid', count: batch.invalidRows, tab: 'INVALID_RECORD', cls: 'bg-danger-bg border-danger-border text-danger-ink' },
    { label: 'Needs Review', count: batch.reviewRequiredRows, tab: 'MODIFIED_RECORD', cls: 'bg-brand-soft border-brand/30 text-brand-ink' },
  ];

  const tabs: { id: CategoryTab; label: string; count: number }[] = [
    { id: 'all', label: 'All', count: batch.totalRows },
    { id: 'NEW_RECORD', label: 'New', count: batch.newRows },
    { id: 'UNCHANGED_RECORD', label: 'Unchanged', count: batch.unchangedRows },
    { id: 'MODIFIED_RECORD', label: 'Modified', count: batch.modifiedRows },
    { id: 'DUPLICATE_IN_UPLOAD', label: 'Duplicates', count: batch.duplicateRows },
    { id: 'INVALID_RECORD', label: 'Invalid', count: batch.invalidRows },
  ];

  return (
    <div className="space-y-3">
      {/* 7 Summary KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-1.5 text-xs">
        {summaryCards.map((c) => (
          <button
            key={c.label}
            type="button"
            onClick={() => {
              setActiveTab(c.tab);
              setPage(1);
            }}
            className={`text-left p-2 rounded-xl border transition-all cursor-pointer ${c.cls} ${
              activeTab === c.tab ? 'ring-2 ring-brand/60' : 'hover:opacity-90'
            }`}
          >
            <div className="text-[10px] opacity-85 truncate">{c.label}</div>
            <div className="text-base font-bold">{c.count}</div>
          </button>
        ))}
      </div>

      {/* Policy & Absent Existing Guarantee */}
      {batch.absentExistingCount > 0 && (
        <div className="p-2.5 rounded-xl bg-surface-muted border border-line-subtle text-[11px] text-ink-secondary flex items-start gap-2">
          <Info className="w-4 h-4 text-brand shrink-0 mt-0.5" />
          <span>
            <strong>{batch.absentExistingCount} previously stored record(s)</strong> are not present in this upload — none will be auto-deleted.
          </span>
        </div>
      )}

      {/* Bulk Controls for Modified Records */}
      {batch.modifiedRows > 0 && (
        <div className="p-2.5 rounded-xl bg-warning-bg/70 border border-warning-border flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
          <div className="text-warning-ink font-semibold text-[11px]">
            {batch.modifiedRows} existing record(s) changed in Excel — choose how to apply updates:
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleBulkModified('accept_incoming')}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-success-bg border border-success-border text-success-ink text-[11px] font-semibold cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" /> Accept All Changes
            </button>
            <button
              type="button"
              onClick={() => handleBulkModified('keep_existing')}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-surface border border-line text-ink text-[11px] font-semibold cursor-pointer"
            >
              <X className="w-3.5 h-3.5" /> Keep All Existing
            </button>
            <button
              type="button"
              onClick={() => handleBulkModified('review_later')}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-surface border border-warning-border text-warning-ink text-[11px] font-semibold cursor-pointer"
            >
              <Clock className="w-3.5 h-3.5" /> Review Later All
            </button>
          </div>
        </div>
      )}

      {/* 6 Category Tabs + Search */}
      <div className="space-y-2">
        <div className="flex items-center gap-1 p-1 rounded-xl bg-surface-muted border border-line-subtle overflow-x-auto no-scrollbar">
          {tabs.map((t) => {
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setActiveTab(t.id);
                  setPage(1);
                }}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                  active
                    ? 'bg-brand text-brand-fg shadow-xs'
                    : 'text-ink-secondary hover:text-ink'
                }`}
              >
                {t.label} ({t.count})
              </button>
            );
          })}
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search preview by Shop Name, FSSAI, Business Key, FSO, or error..."
            className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-line bg-surface-muted text-xs text-ink focus:outline-none focus:border-brand"
          />
        </div>
      </div>

      {/* Paginated Staging List */}
      <div className="max-h-72 overflow-y-auto pane-scroll space-y-2 pr-0.5">
        {loadingPage ? (
          <div className="p-4 text-center text-xs text-ink-muted">Loading preview rows...</div>
        ) : pageRows.length === 0 ? (
          <div className="p-4 rounded-xl bg-surface-muted/60 border border-line-subtle text-center text-xs text-ink-muted">
            No records in this category match your filter.
          </div>
        ) : (
          pageRows.map((rec) => {
            if (rec.classification === 'MODIFIED_RECORD') {
              return (
                <ModifiedRecordDiffViewer
                  key={rec.id}
                  record={rec}
                  onSelectResolution={handleRowResolution}
                />
              );
            }

            const statusCls =
              rec.classification === 'NEW_RECORD'
                ? 'bg-success-bg text-success-ink border-success-border'
                : rec.classification === 'UNCHANGED_RECORD'
                  ? 'bg-surface-muted text-ink-secondary border-line-subtle'
                  : rec.classification === 'CONFLICT_STALE'
                    ? 'bg-warning-bg text-warning-ink border-warning-border'
                    : 'bg-danger-bg text-danger-ink border-danger-border';

            return (
              <div key={rec.id} className="p-2.5 rounded-xl bg-surface border border-line-subtle space-y-1.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-bold text-ink truncate">{rec.displayTitle}</span>
                      <span className="text-[10px] text-ink-muted">Row #{rec.rowNumber}</span>
                    </div>
                    <div className="text-[10px] text-ink-muted">{rec.displaySubtitle}</div>
                    {rec.businessKey && (
                      <div className="text-[10px] font-mono text-ink-muted truncate">
                        Key: {rec.businessKey}
                      </div>
                    )}
                  </div>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border shrink-0 ${statusCls}`}>
                    {rec.classification.replace(/_/g, ' ')}
                  </span>
                </div>

                {rec.classification === 'DUPLICATE_IN_UPLOAD' && rec.collidingRowNumbers && (
                  <div className="text-[11px] text-danger-ink bg-danger-bg/60 rounded-lg px-2 py-1">
                    Duplicate Business Key within uploaded file — colliding rows: #{rec.collidingRowNumbers.join(', #')}. Blocked to prevent ambiguous insert.
                  </div>
                )}

                {rec.validationErrors.length > 0 && (
                  <div className="text-[11px] text-danger-ink bg-danger-bg/60 rounded-lg px-2 py-1">
                    {rec.validationErrors.join(' · ')}
                  </div>
                )}

                {rec.warnings.length > 0 && (
                  <div className="text-[10px] text-warning-ink">
                    Note: {rec.warnings.join(' · ')}
                  </div>
                )}

                {rec.probableRelinkCandidate && (
                  <div className="p-2 rounded-lg bg-warning-bg border border-warning-border text-warning-ink flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-[11px]">
                    <div>
                      <strong>Probable Date Correction Match:</strong> {rec.probableRelinkCandidate.reason} (
                      {rec.probableRelinkCandidate.oldInspectionDate} → {rec.probableRelinkCandidate.newInspectionDate})
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRelinkDateDrift(rec.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-surface border border-warning-border text-ink font-semibold cursor-pointer shrink-0"
                    >
                      <Link2 className="w-3 h-3" /> Link as Modified
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Pagination Bar */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between text-[11px] text-ink-muted pt-1">
          <span>
            Showing page {page} of {totalPages} ({totalFiltered} records)
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="p-1 rounded-lg border border-line bg-surface disabled:opacity-40 cursor-pointer"
              aria-label="Previous preview page"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="p-1 rounded-lg border border-line bg-surface disabled:opacity-40 cursor-pointer"
              aria-label="Next preview page"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Blank FSO Name Validation Alert */}
      {batch.blankFsoRowCount > 0 && (
        <div className="p-3 rounded-xl bg-warning-bg border border-warning-border text-warning-ink space-y-2 text-xs">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="text-[11px]">
              <strong>Validation: {batch.blankFsoRowCount} Firm(s) Have Blank &ldquo;FSO Name&rdquo;.</strong>{' '}
              You can import now and assign officer names anytime later.
            </div>
          </div>
          {effectiveOfficer && (
            <label className="flex items-center gap-2 text-[11px] font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={fillBlankWithSelected}
                onChange={(e) => onChangeFillBlank(e.target.checked)}
                className="accent-brand"
              />
              <span>Assign those {batch.blankFsoRowCount} blank row(s) to {effectiveOfficer}</span>
            </label>
          )}
        </div>
      )}

      {/* Officer Selection */}
      <div className="space-y-2 text-xs pt-1 border-t border-line-subtle">
        <div className="flex items-center gap-1.5 font-bold text-ink">
          <UserCheck className="w-4 h-4 text-brand" />
          <span>Active FSO Officer Filter &amp; Archive Options</span>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {batch.detectedFsoNames.map((fso) => {
            const active = !skipOfficerSelection && !useCustomOfficer && selectedOfficer === fso;
            return (
              <button
                key={fso}
                type="button"
                onClick={() => {
                  onChangeSkipOfficer(false);
                  onChangeUseCustomOfficer(false);
                  onChangeSelectedOfficer(fso);
                }}
                className={`px-2.5 py-1 rounded-xl text-[11px] font-semibold border cursor-pointer ${
                  active
                    ? 'bg-brand text-brand-fg border-brand'
                    : 'bg-surface-muted text-ink border-line-subtle hover:border-brand'
                }`}
              >
                {fso}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => {
              onChangeSkipOfficer(false);
              onChangeUseCustomOfficer(true);
            }}
            className={`px-2.5 py-1 rounded-xl text-[11px] font-semibold border cursor-pointer ${
              !skipOfficerSelection && useCustomOfficer
                ? 'bg-brand text-brand-fg border-brand'
                : 'bg-surface-muted text-ink-secondary border-line-subtle hover:border-brand'
            }`}
          >
            + Other / My Name
          </button>
          <button
            type="button"
            onClick={() => onChangeSkipOfficer(true)}
            className={`px-2.5 py-1 rounded-xl text-[11px] font-semibold border cursor-pointer ${
              skipOfficerSelection
                ? 'bg-action-dark text-action-dark-fg border-action-dark'
                : 'bg-surface-muted text-ink-secondary border-line-subtle'
            }`}
          >
            Continue Without Name
          </button>
        </div>

        {!skipOfficerSelection && useCustomOfficer && (
          <input
            type="text"
            value={customOfficer}
            onChange={(e) => onChangeCustomOfficer(e.target.value)}
            placeholder="Type your exact FSO name (e.g. S.R.Kulkarni)"
            className="w-full px-3 py-1.5 rounded-xl border border-line bg-surface-muted text-ink text-xs focus:outline-none focus:border-brand"
          />
        )}

        <label className="flex items-center gap-2 text-[11px] text-ink-secondary cursor-pointer">
          <input
            type="checkbox"
            checked={saveCleanExcelToVault}
            onChange={(e) => onChangeSaveToVault(e.target.checked)}
            className="accent-brand"
          />
          <span>Save clean copy to Saved Files if not already archived (auto-deduplicated by SHA-256)</span>
        </label>
      </div>
    </div>
  );
}
