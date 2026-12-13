'use client';

import React, { useDeferredValue, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Columns3,
  History,
  Info,
  Link2,
  RefreshCw,
  Search,
  Trash2,
  Undo2,
  UserCheck,
  X,
} from 'lucide-react';
import { db } from '@/lib/db';
import {
  bulkKeepFirstOfAllExactDuplicates,
  bulkSetModifiedResolution,
  deleteDuplicateStagingCopy,
  keepSingleDuplicateCopy,
  queryBatchStagingPage,
  relinkStagingRowToCandidate,
  restoreDuplicateGroupToReview,
  setStagingRowResolution,
} from '@/lib/importEngine/analyzer';
import type {
  ColumnMappingAnalysis,
  ImportBatchRecord,
  ParsedWorkbookAnalysis,
  RecordClassification,
  StagingResolution,
} from '@/lib/importEngine/types';
import ModifiedRecordDiffViewer from './ModifiedRecordDiffViewer';
import PreviousFileWarningBanner from './PreviousFileWarningBanner';
import WorksheetAndColumnMapper from './WorksheetAndColumnMapper';

interface ImportAnalysisDashboardProps {
  batch: ImportBatchRecord;
  workbook: ParsedWorkbookAnalysis;
  mapping: ColumnMappingAnalysis;
  previousBatch?: ImportBatchRecord;
  preferredSheetName?: string;
  manualOverrides: Record<number, string | null>;
  saveMappingProfile: boolean;
  busy?: boolean;
  errorMsg?: string | null;
  selectedOfficer: string;
  customOfficer: string;
  useCustomOfficer: boolean;
  skipOfficerSelection: boolean;
  fillBlankWithSelected: boolean;
  saveCleanExcelToVault: boolean;
  modifiedCounts: { accepted: number; keepExisting: number; pending: number };
  onChangeSheet: (sheetName: string) => void;
  onChangeColumnTarget: (excelIndex: number, targetField: string | null) => void;
  onToggleSaveMapping: (save: boolean) => void;
  onReanalyze: () => void;
  onRevalidateConflicts: () => void;
  onChangeSelectedOfficer: (name: string) => void;
  onChangeCustomOfficer: (name: string) => void;
  onChangeUseCustomOfficer: (flag: boolean) => void;
  onChangeSkipOfficer: (flag: boolean) => void;
  onChangeFillBlank: (flag: boolean) => void;
  onChangeSaveToVault: (flag: boolean) => void;
  onBatchMutated: () => void;
}

type CategoryTab = 'all' | RecordClassification;
type OpenDrawerKey = 'none' | 'prevFile' | 'mapping' | 'absentInfo' | 'officerVault';

export default function ImportAnalysisDashboard({
  batch,
  workbook,
  mapping,
  previousBatch,
  preferredSheetName,
  manualOverrides,
  saveMappingProfile,
  busy = false,
  errorMsg,
  selectedOfficer,
  customOfficer,
  useCustomOfficer,
  skipOfficerSelection,
  fillBlankWithSelected,
  saveCleanExcelToVault,
  modifiedCounts,
  onChangeSheet,
  onChangeColumnTarget,
  onToggleSaveMapping,
  onReanalyze,
  onRevalidateConflicts,
  onChangeSelectedOfficer,
  onChangeCustomOfficer,
  onChangeUseCustomOfficer,
  onChangeSkipOfficer,
  onChangeFillBlank,
  onChangeSaveToVault,
  onBatchMutated,
}: ImportAnalysisDashboardProps) {
  const defaultTab: CategoryTab =
    batch.invalidRows > 0
      ? 'INVALID_RECORD'
      : batch.duplicateRows > 0
        ? 'DUPLICATE_IN_UPLOAD'
        : batch.modifiedRows > 0
          ? 'MODIFIED_RECORD'
          : batch.newRows > 0
            ? 'NEW_RECORD'
            : 'all';

  const mappingNeedsAttention =
    mapping.missingMandatoryFields.length > 0 ||
    mapping.duplicateTargetConflicts.length > 0 ||
    mapping.requiresConfirmation;

  const [activeTab, setActiveTab] = useState<CategoryTab>(defaultTab);
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [page, setPage] = useState(1);
  const [openDrawer, setOpenDrawer] = useState<OpenDrawerKey>(
    mappingNeedsAttention ? 'mapping' : 'none'
  );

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
    [
      batch.id,
      activeTab,
      deferredSearch,
      page,
      batch.modifiedRows,
      batch.newRows,
      batch.unchangedRows,
      batch.duplicateRows,
      batch.reviewRequiredRows,
      batch.conflictCount,
    ]
  );

  const unresolvedDupStats = useLiveQuery(async () => {
    const dupRows = await db.importStagingRecords
      .where('[batchId+classification]')
      .equals([batch.id, 'DUPLICATE_IN_UPLOAD'])
      .toArray();
    let unresolvedCount = 0;
    const exactGroups = new Set<string>();
    for (const d of dupRows) {
      if (!d.duplicateDropped) {
        unresolvedCount++;
        if (d.duplicateGroupKey && !d.duplicateGroupKey.startsWith('explicit:')) {
          exactGroups.add(d.duplicateGroupKey);
        }
      }
    }
    return { unresolvedCount, exactGroupCount: exactGroups.size };
  }, [batch.id, batch.duplicateRows, batch.reviewRequiredRows]) ?? {
    unresolvedCount: batch.duplicateRows,
    exactGroupCount: 0,
  };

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

  async function handleBulkModified(
    resolution: 'accept_incoming' | 'keep_existing' | 'review_later'
  ) {
    await bulkSetModifiedResolution(batch.id, resolution);
    onBatchMutated();
  }

  async function handleRelinkDateDrift(stagingId: string) {
    await relinkStagingRowToCandidate(batch.id, stagingId);
    onBatchMutated();
  }

  async function handleKeepDuplicateCopy(stagingId: string) {
    await keepSingleDuplicateCopy({ batchId: batch.id, keepStagingId: stagingId });
    onBatchMutated();
  }

  async function handleDeleteDuplicateCopy(stagingId: string) {
    await deleteDuplicateStagingCopy({ batchId: batch.id, dropStagingId: stagingId });
    onBatchMutated();
  }

  async function handleRestoreDuplicateGroup(duplicateGroupKey?: string) {
    if (!duplicateGroupKey) return;
    await restoreDuplicateGroupToReview({ batchId: batch.id, duplicateGroupKey });
    onBatchMutated();
  }

  async function handleBulkKeepFirstExactDuplicates() {
    await bulkKeepFirstOfAllExactDuplicates(batch.id);
    onBatchMutated();
  }

  const toggleDrawer = (key: Exclude<OpenDrawerKey, 'none'>) => {
    setOpenDrawer((prev) => (prev === key ? 'none' : key));
  };

  const activeColsCount = mapping.choices.filter((c) => c.targetField).length;
  const totalColsCount = mapping.choices.length;

  // Sorted logically by officer review priority:
  // 1. New to Add -> 2. Modified -> 3. Repeated in Excel -> 4. Invalid -> 5. Already in App -> 6. All Rows
  const categoryCards: {
    id: CategoryTab;
    label: string;
    sublabel: string;
    count: number;
    accentCls: string;
  }[] = [
    {
      id: 'NEW_RECORD',
      label: 'New to Add',
      sublabel: 'Will insert',
      count: batch.newRows,
      accentCls:
        batch.newRows > 0
          ? 'bg-success-bg/70 border-success-border text-success-ink'
          : 'bg-surface-muted border-line-subtle text-ink-muted',
    },
    {
      id: 'MODIFIED_RECORD',
      label: 'Modified',
      sublabel:
        batch.modifiedRows > 0
          ? modifiedCounts.pending > 0
            ? `${modifiedCounts.pending} pending`
            : `${modifiedCounts.accepted} OK`
          : 'Changed',
      count: batch.modifiedRows,
      accentCls:
        batch.modifiedRows > 0
          ? 'bg-warning-bg/80 border-warning-border text-warning-ink'
          : 'bg-surface-muted border-line-subtle text-ink-muted',
    },
    {
      id: 'DUPLICATE_IN_UPLOAD',
      label: 'Repeated in Excel',
      sublabel:
        unresolvedDupStats.unresolvedCount > 0
          ? `${unresolvedDupStats.unresolvedCount} choose`
          : batch.duplicateRows > 0
            ? 'Skipped'
            : 'Dup in file',
      count: batch.duplicateRows,
      accentCls:
        unresolvedDupStats.unresolvedCount > 0
          ? 'bg-danger-bg/80 border-danger-border text-danger-ink'
          : 'bg-surface-muted border-line-subtle text-ink-muted',
    },
    {
      id: 'INVALID_RECORD',
      label: 'Invalid',
      sublabel: 'Needs fix',
      count: batch.invalidRows,
      accentCls:
        batch.invalidRows > 0
          ? 'bg-danger-bg/80 border-danger-border text-danger-ink'
          : 'bg-surface-muted border-line-subtle text-ink-muted',
    },
    {
      id: 'UNCHANGED_RECORD',
      label: 'Already in App',
      sublabel: 'Same, skipped',
      count: batch.unchangedRows,
      accentCls: 'bg-surface-muted border-line-subtle text-ink-secondary',
    },
    {
      id: 'all',
      label: 'Total Rows',
      sublabel: 'Full sheet',
      count: batch.totalRows,
      accentCls: 'bg-surface-muted border-line-subtle text-ink',
    },
  ];

  const reviewBadgeTarget: CategoryTab =
    batch.duplicateRows > 0
      ? 'DUPLICATE_IN_UPLOAD'
      : batch.modifiedRows > 0
        ? 'MODIFIED_RECORD'
        : 'all';

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* STICKY CONTROL HEADER */}
      <div className="shrink-0 bg-surface border-b border-line-subtle px-3 py-2 sm:px-4 space-y-2 z-10">
        {batch.conflictCount > 0 && (
          <div className="p-2 rounded-xl bg-warning-bg border border-warning-border text-warning-ink flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 text-[11px]">
            <div>
              <strong>Concurrent Edit Detected:</strong> {batch.conflictCount} record(s) changed in local DB after preview.
            </div>
            <button
              type="button"
              onClick={onRevalidateConflicts}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-surface border border-warning-border text-ink font-semibold cursor-pointer shrink-0 self-start sm:self-auto"
            >
              <RefreshCw className="w-3 h-3" /> Re-validate Now
            </button>
          </div>
        )}

        {errorMsg && (
          <div className="p-2 rounded-xl bg-danger-bg border border-danger-border text-danger-ink text-[11px]">
            {errorMsg}
          </div>
        )}

        {/* Row 1: Compact Expandable Info & Settings Pills (all fields 1 tap away, zero clutter) */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {previousBatch && (
            <button
              type="button"
              onClick={() => toggleDrawer('prevFile')}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-semibold whitespace-nowrap cursor-pointer shrink-0 transition-colors ${
                openDrawer === 'prevFile'
                  ? 'bg-info-bg border-info-border text-info-ink ring-1 ring-info-border'
                  : 'bg-info-bg/60 border-info-border/60 text-info-ink hover:bg-info-bg'
              }`}
            >
              <History className="w-3 h-3 shrink-0" />
              <span>Same File Before</span>
              {openDrawer === 'prevFile' ? (
                <ChevronUp className="w-3 h-3" />
              ) : (
                <ChevronDown className="w-3 h-3" />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => toggleDrawer('mapping')}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-semibold whitespace-nowrap cursor-pointer shrink-0 transition-colors ${
              mappingNeedsAttention
                ? 'bg-warning-bg border-warning-border text-warning-ink'
                : openDrawer === 'mapping'
                  ? 'bg-brand-soft border-brand/40 text-brand-ink'
                  : 'bg-surface-muted border-line-subtle text-ink-secondary hover:text-ink'
            }`}
          >
            <Columns3 className="w-3 h-3 shrink-0" />
            <span>
              Columns: {activeColsCount}/{totalColsCount}
              {mappingNeedsAttention ? ' · Review' : ' Mapped'}
            </span>
            {openDrawer === 'mapping' ? (
              <ChevronUp className="w-3 h-3" />
            ) : (
              <ChevronDown className="w-3 h-3" />
            )}
          </button>

          {batch.absentExistingCount > 0 && (
            <button
              type="button"
              onClick={() => toggleDrawer('absentInfo')}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-semibold whitespace-nowrap cursor-pointer shrink-0 transition-colors ${
                openDrawer === 'absentInfo'
                  ? 'bg-surface border-brand text-ink'
                  : 'bg-surface-muted border-line-subtle text-ink-secondary hover:text-ink'
              }`}
            >
              <Info className="w-3 h-3 shrink-0 text-brand" />
              <span>{batch.absentExistingCount} Saved Kept Safe</span>
              {openDrawer === 'absentInfo' ? (
                <ChevronUp className="w-3 h-3" />
              ) : (
                <ChevronDown className="w-3 h-3" />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => toggleDrawer('officerVault')}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-semibold whitespace-nowrap cursor-pointer shrink-0 transition-colors ${
              batch.blankFsoRowCount > 0
                ? 'bg-warning-bg/70 border-warning-border text-warning-ink'
                : openDrawer === 'officerVault'
                  ? 'bg-brand-soft border-brand/40 text-brand-ink'
                  : 'bg-surface-muted border-line-subtle text-ink-secondary hover:text-ink'
            }`}
          >
            <UserCheck className="w-3 h-3 shrink-0" />
            <span>
              FSO: {effectiveOfficer || 'None'}
              {batch.blankFsoRowCount > 0 ? ` · ${batch.blankFsoRowCount} Blank` : ''}
            </span>
            {openDrawer === 'officerVault' ? (
              <ChevronUp className="w-3 h-3" />
            ) : (
              <ChevronDown className="w-3 h-3" />
            )}
          </button>
        </div>

        {/* Optional Expanded Drawer Area (capped height so list below always stays visible) */}
        {openDrawer !== 'none' && (
          <div className="max-h-44 overflow-y-auto pane-scroll rounded-xl border border-line-subtle bg-surface-muted/40 p-2 space-y-2">
            {openDrawer === 'prevFile' && previousBatch && (
              <PreviousFileWarningBanner previousBatch={previousBatch} />
            )}

            {openDrawer === 'mapping' && (
              <WorksheetAndColumnMapper
                sheets={workbook.sheets}
                selectedSheetName={preferredSheetName || workbook.selectedSheetName}
                mapping={mapping}
                manualOverrides={manualOverrides}
                saveMappingProfile={saveMappingProfile}
                busy={busy}
                defaultExpanded
                onChangeSheet={onChangeSheet}
                onChangeColumnTarget={onChangeColumnTarget}
                onToggleSaveMapping={onToggleSaveMapping}
                onReanalyze={onReanalyze}
              />
            )}

            {openDrawer === 'absentInfo' && (
              <div className="p-2.5 rounded-xl bg-surface border border-line-subtle text-[11px] text-ink-secondary flex items-start gap-2">
                <Info className="w-4 h-4 text-brand shrink-0 mt-0.5" />
                <span>
                  <strong>{batch.absentExistingCount} previously stored record(s)</strong> are not present in this uploaded Excel file — none will be auto-deleted. Use <strong>Master Delete</strong> in the Register toolbar if you want to clear old data and start fresh.
                </span>
              </div>
            )}

            {openDrawer === 'officerVault' && (
              <div className="p-2.5 rounded-xl bg-surface border border-line-subtle space-y-2 text-xs">
                {batch.blankFsoRowCount > 0 && (
                  <div className="p-2 rounded-lg bg-warning-bg border border-warning-border text-warning-ink space-y-1.5 text-[11px]">
                    <div className="flex items-start gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>
                        <strong>{batch.blankFsoRowCount} Firm(s)</strong> have blank &ldquo;FSO Name&rdquo; (you can assign now or anytime later).
                      </span>
                    </div>
                    {effectiveOfficer && (
                      <label className="flex items-center gap-2 font-semibold cursor-pointer">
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

                <div className="space-y-1.5">
                  <div className="text-[11px] font-bold text-ink">Select Active FSO Officer:</div>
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
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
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
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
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
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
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
                      placeholder="Type exact FSO name (e.g. P.P.Patil)"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-line bg-surface-muted text-ink text-xs focus:outline-none focus:border-brand"
                    />
                  )}
                </div>

                <label className="flex items-center gap-2 text-[11px] text-ink-secondary cursor-pointer pt-1 border-t border-line-subtle">
                  <input
                    type="checkbox"
                    checked={saveCleanExcelToVault}
                    onChange={(e) => onChangeSaveToVault(e.target.checked)}
                    className="accent-brand"
                  />
                  <span>Save clean copy to Saved Files (auto-deduplicated by SHA-256)</span>
                </label>
              </div>
            )}
          </div>
        )}

        {/* Row 2: Unified Sorted KPI + Filter Strip (eliminates duplicate boxes & duplicate tabs) */}
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2 text-[10px]">
            <span className="font-semibold text-ink-muted">
              Sorted Summary — tap any box to filter rows below
            </span>
            <button
              type="button"
              onClick={() => {
                setActiveTab(reviewBadgeTarget);
                setPage(1);
              }}
              className={`px-2 py-0.5 rounded-full font-bold border cursor-pointer ${
                batch.reviewRequiredRows > 0
                  ? 'bg-brand-soft border-brand/40 text-brand-ink'
                  : 'bg-surface-muted border-line-subtle text-ink-muted'
              }`}
            >
              Needs Review: {batch.reviewRequiredRows}
            </button>
          </div>

          <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5" role="tablist" aria-label="Import Record Categories">
            {categoryCards.map((c) => {
              const selected = activeTab === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => {
                    setActiveTab(c.id);
                    setPage(1);
                  }}
                  className={`px-2 py-1.5 rounded-xl border text-left transition-all cursor-pointer ${c.accentCls} ${
                    selected
                      ? 'ring-2 ring-brand shadow-xs'
                      : 'opacity-85 hover:opacity-100'
                  }`}
                >
                  <div className="flex items-baseline justify-between gap-1">
                    <span className="text-sm sm:text-base font-extrabold leading-tight">
                      {c.count}
                    </span>
                    <span className="text-[9px] font-medium opacity-80 truncate hidden sm:inline">
                      {c.sublabel}
                    </span>
                  </div>
                  <div className="text-[10px] font-semibold truncate">{c.label}</div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Row 3: Contextual Bulk Actions (only when Modified rows are present in view) */}
        {batch.modifiedRows > 0 && (activeTab === 'MODIFIED_RECORD' || activeTab === 'all') && (
          <div className="p-2 rounded-xl bg-warning-bg/70 border border-warning-border flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
            <span className="font-semibold text-warning-ink">
              Modified ({modifiedCounts.accepted} OK · {modifiedCounts.keepExisting} kept · {modifiedCounts.pending} pending):
            </span>
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => handleBulkModified('accept_incoming')}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-success-bg border border-success-border text-success-ink font-semibold cursor-pointer"
              >
                <Check className="w-3 h-3" /> Accept All
              </button>
              <button
                type="button"
                onClick={() => handleBulkModified('keep_existing')}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-surface border border-line text-ink font-semibold cursor-pointer"
              >
                <X className="w-3 h-3" /> Keep All
              </button>
              <button
                type="button"
                onClick={() => handleBulkModified('review_later')}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-surface border border-warning-border text-warning-ink font-semibold cursor-pointer"
              >
                <Clock className="w-3 h-3" /> Review Later
              </button>
            </div>
          </div>
        )}

        {/* Row 3b: Contextual Bulk Duplicate Cleanup */}
        {unresolvedDupStats.unresolvedCount > 0 &&
          (activeTab === 'DUPLICATE_IN_UPLOAD' || activeTab === 'all') && (
            <div className="p-2 rounded-xl bg-danger-bg/70 border border-danger-border flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
              <span className="font-semibold text-danger-ink">
                {unresolvedDupStats.unresolvedCount} duplicate copy row(s) flagged — delete extra copy or keep 1 row to add cleanly:
              </span>
              {unresolvedDupStats.exactGroupCount > 0 && (
                <button
                  type="button"
                  onClick={() => void handleBulkKeepFirstExactDuplicates()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-success-bg border border-success-border text-success-ink font-semibold cursor-pointer shrink-0"
                >
                  <Check className="w-3 h-3" /> Keep 1st Copy &amp; Delete Extra ({unresolvedDupStats.exactGroupCount})
                </button>
              )}
            </div>
          )}

        {/* Row 4: Search + Inline Page Switcher */}
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1 min-w-0">
            <Search className="w-3.5 h-3.5 text-ink-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search Shop Name, FSSAI, Business Key, or FSO..."
              className="w-full pl-8 pr-7 py-1.5 rounded-xl border border-line bg-surface-muted text-xs text-ink focus:outline-none focus:border-brand"
            />
            {search && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setPage(1);
                }}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-ink-muted hover:text-ink cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {totalFiltered > 0 && (
            <div className="flex items-center gap-1 shrink-0 text-[11px] text-ink-muted bg-surface-muted border border-line-subtle rounded-xl px-2 py-1">
              <span className="font-semibold text-ink whitespace-nowrap">
                {totalPages > 1 ? `P${page}/${totalPages} (${totalFiltered})` : `${totalFiltered} rows`}
              </span>
              {totalPages > 1 && (
                <>
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    aria-label="Previous preview page"
                    className="p-0.5 rounded border border-line bg-surface disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    aria-label="Next preview page"
                    className="p-0.5 rounded border border-line bg-surface disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* SCROLLABLE MIDDLE RECORD LIST (no nested scrollbars!) */}
      <div className="flex-1 min-h-0 overflow-y-auto pane-scroll bg-canvas/30 px-3 py-2.5 sm:px-4 space-y-2">
        {loadingPage ? (
          <div className="p-6 text-center text-xs text-ink-muted">Loading preview rows...</div>
        ) : pageRows.length === 0 ? (
          <div className="p-6 rounded-xl bg-surface border border-line-subtle text-center text-xs text-ink-muted">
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

            const statusMeta =
              rec.classification === 'NEW_RECORD'
                ? {
                    label: 'New to Add',
                    cls: 'bg-success-bg text-success-ink border-success-border',
                  }
                : rec.classification === 'UNCHANGED_RECORD'
                  ? {
                      label: 'Already in App',
                      cls: 'bg-surface-muted text-ink-secondary border-line-subtle',
                    }
                  : rec.classification === 'CONFLICT_STALE'
                    ? {
                        label: 'Conflict · Refresh',
                        cls: 'bg-warning-bg text-warning-ink border-warning-border',
                      }
                    : rec.classification === 'DUPLICATE_IN_UPLOAD'
                      ? rec.duplicateDropped
                        ? {
                            label: 'Copy Deleted',
                            cls: 'bg-surface-muted text-ink-muted border-line-subtle line-through',
                          }
                        : {
                            label: 'Repeated in Excel',
                            cls: 'bg-danger-bg text-danger-ink border-danger-border',
                          }
                      : {
                          label: 'Invalid',
                          cls: 'bg-danger-bg text-danger-ink border-danger-border',
                        };

            return (
              <div
                key={rec.id}
                className="p-2.5 rounded-xl bg-surface border border-line-subtle space-y-1.5 text-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-bold text-ink truncate">{rec.displayTitle}</span>
                      <span className="text-[10px] text-ink-muted">Row #{rec.rowNumber}</span>
                      {rec.fsoName && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-surface-muted text-ink-secondary">
                          {rec.fsoName}
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-ink-muted">{rec.displaySubtitle}</div>
                    {rec.businessKey && (
                      <div className="text-[10px] font-mono text-ink-muted truncate">
                        Key: {rec.businessKey}
                      </div>
                    )}
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border shrink-0 ${statusMeta.cls}`}
                  >
                    {statusMeta.label}
                  </span>
                </div>

                {rec.classification === 'DUPLICATE_IN_UPLOAD' && (
                  <div className="space-y-1.5">
                    {rec.duplicateDropped ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-surface-muted border border-line-subtle rounded-lg px-2.5 py-1.5 text-ink-secondary">
                        <span>
                          <strong>Duplicate copy deleted</strong> — keeping Row #{rec.collidingRowNumbers?.[0] || '?'} instead.
                        </span>
                        {rec.duplicateGroupKey && (
                          <button
                            type="button"
                            onClick={() => void handleRestoreDuplicateGroup(rec.duplicateGroupKey)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-line bg-surface text-ink font-semibold cursor-pointer"
                          >
                            <Undo2 className="w-3 h-3" /> Undo
                          </button>
                        )}
                      </div>
                    ) : (
                      <>
                        {rec.collidingRowNumbers && (
                          <div className="text-[11px] text-danger-ink bg-danger-bg/60 rounded-lg px-2 py-1">
                            {rec.keyTier === 'explicit_ref'
                              ? `Duplicate Reference ID inside this Excel file — rows #${rec.collidingRowNumbers.join(', #')} share the exact same ID.`
                              : `Exact duplicate across all columns (Shop Name, Address, FSSAI, Inspection Date & Details) — rows #${rec.collidingRowNumbers.join(', #')} match identically.`}
                          </div>
                        )}
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleKeepDuplicateCopy(rec.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-success-bg border border-success-border text-success-ink hover:opacity-90 cursor-pointer"
                          >
                            <Check className="w-3 h-3" /> Keep This Copy &amp; Add Single
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteDuplicateCopy(rec.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-surface border border-danger-border text-danger-ink hover:bg-danger-bg cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" /> Delete This Duplicate Copy
                          </button>
                        </div>
                      </>
                    )}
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

        {totalPages > 1 && (
          <div className="flex items-center justify-between pt-1 pb-2 text-[11px] text-ink-muted">
            <span>
              Page {page} of {totalPages} ({totalFiltered} records)
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-line bg-surface disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" /> Prev
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-line bg-surface disabled:opacity-40 cursor-pointer"
              >
                Next <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
