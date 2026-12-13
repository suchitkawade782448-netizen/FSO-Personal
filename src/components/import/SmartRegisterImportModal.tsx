'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { AlertTriangle, Check, CheckCircle2, FileSpreadsheet, RefreshCw, X } from 'lucide-react';
import ModalPortal from '@/components/ui/ModalPortal';
import { db } from '@/lib/db';
import { buildWorkbookBlobFromRows, OFFICIAL_REGISTER_HEADERS } from '@/lib/excelEngine';
import {
  analyzeExcelImportUpload,
  bulkSetModifiedResolution,
  discardAnalyzedBatch,
  revalidateStaleConflictsForBatch,
} from '@/lib/importEngine/analyzer';
import type { CoreAnalysisProgress } from '@/lib/importEngine/analyzerCore';
import { executeImportBatch } from '@/lib/importEngine/executor';
import type {
  ColumnMappingAnalysis,
  ImportBatchRecord,
  ImportExecutionResult,
  ParsedWorkbookAnalysis,
} from '@/lib/importEngine/types';
import type { ParsedImprovementRegisterResult } from '@/lib/registerParser';
import type { RegisterImportSummary } from '@/lib/registerSync';
import ImportAnalysisDashboard from './ImportAnalysisDashboard';
import ImportExecutionSummary from './ImportExecutionSummary';

export interface SmartRegisterImportModalProps {
  file?: File;
  parsed?: ParsedImprovementRegisterResult;
  fileName: string;
  initialOfficerName?: string;
  onClose: () => void;
  onImported: (summary: RegisterImportSummary) => void;
}

export default function SmartRegisterImportModal({
  file,
  parsed,
  fileName,
  initialOfficerName,
  onClose,
  onImported,
}: SmartRegisterImportModalProps) {
  const [phase, setPhase] = useState<'analyzing' | 'preview' | 'executing' | 'done' | 'error'>('analyzing');
  const [progress, setProgress] = useState<CoreAnalysisProgress>({
    phase: 'parsing',
    percent: 10,
    message: 'Starting smart Excel analysis...',
  });
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [sourceBuffer, setSourceBuffer] = useState<ArrayBuffer | null>(null);
  const [batch, setBatch] = useState<ImportBatchRecord | null>(null);
  const [workbook, setWorkbook] = useState<ParsedWorkbookAnalysis | null>(null);
  const [mapping, setMapping] = useState<ColumnMappingAnalysis | null>(null);
  const [previousBatch, setPreviousBatch] = useState<ImportBatchRecord | undefined>(undefined);
  const [executionResult, setExecutionResult] = useState<ImportExecutionResult | null>(null);

  const [preferredSheetName, setPreferredSheetName] = useState<string | undefined>(undefined);
  const [manualOverrides, setManualOverrides] = useState<Record<number, string | null>>({});
  const [saveMappingProfile, setSaveMappingProfile] = useState(true);

  const [selectedOfficer, setSelectedOfficer] = useState(initialOfficerName || '');
  const [customOfficer, setCustomOfficer] = useState('');
  const [useCustomOfficer, setUseCustomOfficer] = useState(false);
  const [skipOfficerSelection, setSkipOfficerSelection] = useState(false);
  const [fillBlankWithSelected, setFillBlankWithSelected] = useState(false);
  const [saveCleanExcelToVault, setSaveCleanExcelToVault] = useState(true);
  const [tick, setTick] = useState(0);
  const initialAnalysisStartedRef = useRef(false);
  const activeDraftBatchIdRef = useRef<string | null>(null);

  const effectiveOfficer = skipOfficerSelection
    ? ''
    : (useCustomOfficer ? customOfficer : selectedOfficer).trim();

  const liveModifiedCounts = useLiveQuery(async () => {
    if (!batch?.id) return { accepted: 0, keepExisting: 0, pending: 0 };
    const modRows = await db.importStagingRecords
      .where('[batchId+classification]')
      .equals([batch.id, 'MODIFIED_RECORD'])
      .toArray();
    let accepted = 0;
    let keepExisting = 0;
    let pending = 0;
    for (const r of modRows) {
      if (r.resolution === 'accept_incoming') accepted++;
      else if (r.resolution === 'keep_existing') keepExisting++;
      else pending++;
    }
    return { accepted, keepExisting, pending };
  }, [batch?.id, batch?.modifiedRows, tick]);

  const modifiedCounts = liveModifiedCounts ?? {
    accepted: 0,
    keepExisting: 0,
    pending: batch?.modifiedRows || 0,
  };

  async function handleAcceptAllAndSync() {
    if (!batch) return;
    await bulkSetModifiedResolution(batch.id, 'accept_incoming');
    await refreshBatchFromDb(batch.id);
    await handleExecuteImport();
  }

  const runPhase1Analysis = useCallback(
    async (opts?: {
      buf?: ArrayBuffer;
      sheetName?: string;
      overrides?: Record<number, string | null>;
      saveProfile?: boolean;
    }) => {
      setPhase('analyzing');
      setErrorMsg(null);
      try {
        let buf = opts?.buf || sourceBuffer;
        if (!buf) {
          if (file) {
            buf = await file.arrayBuffer();
          } else if (parsed) {
            const rows: string[][] = [
              [...OFFICIAL_REGISTER_HEADERS],
              ...parsed.rows.map((r) => [
                r.srNo,
                r.fsoName,
                r.inspectionDateRaw,
                r.rawFirmAndAddress,
                r.fssaiNo,
                r.noticeOfflineRaw,
                r.noticeOnlineRaw,
                r.replyRaw,
                r.followupDatesText,
                r.followupRecommendation,
                r.hearingDateRaw,
                r.hearingOrder,
                r.postInspectionRaw,
                r.postRecommendation,
                r.suspensionStatus,
                r.appealStatus,
                r.finalRemark,
                r.closedOnFoscos ? 'Yes' : '',
              ]),
            ];
            const blob = await buildWorkbookBlobFromRows(parsed.sheetName || 'Sheet2', rows);
            buf = await blob.arrayBuffer();
          } else {
            throw new Error('No Excel file or parsed rows provided.');
          }
          setSourceBuffer(buf);
        }

        const prevDraftId = activeDraftBatchIdRef.current;
        if (prevDraftId) {
          activeDraftBatchIdRef.current = null;
          await discardAnalyzedBatch(prevDraftId);
        }

        const analysisRes = await analyzeExcelImportUpload({
          fileName,
          buffer: buf,
          registerType: 'improvement_register',
          preferredSheetName: opts?.sheetName,
          manualOverrides:
            opts?.overrides && Object.keys(opts.overrides).length > 0 ? opts.overrides : undefined,
          saveMappingProfile: opts?.saveProfile ?? saveMappingProfile,
          importedBy: effectiveOfficer || initialOfficerName || 'Officer',
          onProgress: (p) => setProgress(p),
        });

        activeDraftBatchIdRef.current = analysisRes.batch.id;
        setBatch(analysisRes.batch);
        setWorkbook(analysisRes.workbook);
        setMapping(analysisRes.mapping);
        setPreviousBatch(analysisRes.previousBatch);
        setPreferredSheetName(analysisRes.workbook.selectedSheetName);

        const detected = analysisRes.batch.detectedFsoNames;
        if (detected.length > 0 && (!selectedOfficer || !detected.includes(selectedOfficer))) {
          if (initialOfficerName && detected.includes(initialOfficerName)) {
            setSelectedOfficer(initialOfficerName);
          } else {
            setSelectedOfficer(detected[0]);
          }
        }

        setPhase('preview');
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to analyze Excel file.');
        setPhase('error');
      }
    },
    [
      file,
      parsed,
      fileName,
      sourceBuffer,
      saveMappingProfile,
      effectiveOfficer,
      initialOfficerName,
      selectedOfficer,
    ]
  );

  useEffect(() => {
    if (initialAnalysisStartedRef.current) return;
    initialAnalysisStartedRef.current = true;
    queueMicrotask(() => {
      void runPhase1Analysis();
    });
    // Run once on initial mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handleDismissDraft() {
    const draftId = activeDraftBatchIdRef.current;
    activeDraftBatchIdRef.current = null;
    if (draftId && phase !== 'done') {
      void discardAnalyzedBatch(draftId);
    }
    onClose();
  }

  async function refreshBatchFromDb(batchId: string) {
    const { db } = await import('@/lib/db');
    const updated = await db.importBatches.get(batchId);
    if (updated) setBatch(updated);
    setTick((t) => t + 1);
  }

  async function handleExecuteImport() {
    if (!batch || !mapping) return;
    if (mapping.requiresConfirmation && mapping.missingMandatoryFields.length > 0) {
      setErrorMsg('Map all mandatory columns before executing the import.');
      return;
    }

    setPhase('executing');
    setErrorMsg(null);
    try {
      const execRes = await executeImportBatch({
        batchId: batch.id,
        selectedOfficerName: effectiveOfficer,
        fillBlankFsoWithSelected: Boolean(fillBlankWithSelected && effectiveOfficer),
        saveCleanExcelToVault,
      });

      if (execRes.revalidationRequired) {
        setBatch(execRes.batch);
        setErrorMsg(
          execRes.batch.errorMessage ||
            'Records changed in another tab or manual edit. Click "Re-validate & Refresh Diff" below.'
        );
        setPhase('preview');
        return;
      }

      activeDraftBatchIdRef.current = null;
      setExecutionResult(execRes);
      setPhase('done');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to commit Excel import.');
      setPhase('preview');
    }
  }

  async function handleRevalidateConflicts() {
    if (!batch) return;
    setErrorMsg(null);
    const updated = await revalidateStaleConflictsForBatch(batch.id);
    if (updated) setBatch(updated);
    setTick((t) => t + 1);
  }

  function handleDone() {
    if (!executionResult) {
      onClose();
      return;
    }
    onImported({
      totalRows: executionResult.batch.totalRows,
      createdShops: executionResult.createdShops,
      updatedShops: executionResult.updatedShops,
      createdInspections: executionResult.insertedRecords,
      updatedInspections: executionResult.approvedUpdated,
      selectedOfficer: executionResult.selectedOfficer,
    });
  }

  return (
    <ModalPortal onClose={phase === 'done' ? handleDone : handleDismissDraft} zIndexClass="z-50" ariaLabel="Smart Excel Import Engine">
      <div
        data-tick={tick}
        className={`w-full sm:max-w-4xl bg-surface rounded-t-2xl sm:rounded-2xl border border-line flex flex-col overflow-hidden overscroll-contain shadow-2xl ${
          phase === 'preview' || phase === 'executing'
            ? 'h-[92dvh] sm:h-[88dvh]'
            : 'max-h-[92dvh]'
        }`}
      >
        <div className="shrink-0 flex items-center justify-between gap-2 border-b border-line-subtle px-3.5 py-2.5 sm:px-4 sm:py-3 bg-surface">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-1.5 sm:p-2 rounded-xl bg-brand-soft text-brand shrink-0">
              <FileSpreadsheet className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-xs sm:text-sm font-bold text-ink truncate">
                Smart Improvement Register Import (.xlsx)
              </h3>
              <p className="text-[10px] sm:text-[11px] text-ink-muted truncate">
                {fileName}
                {workbook ? ` · Sheet "${workbook.selectedSheetName}"` : ''}
                {batch ? ` · ${batch.totalRows} data rows` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={phase === 'done' ? handleDone : handleDismissDraft}
            aria-label="Close Smart Import"
            className="p-1.5 rounded-lg text-ink-muted hover:text-ink cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Phase: Analyzing (Web Worker Progress) */}
        {phase === 'analyzing' && (
          <div className="flex-1 min-h-0 overflow-y-auto pane-scroll p-5 py-10 space-y-3 text-center">
            <div className="inline-flex p-3 rounded-2xl bg-brand-soft text-brand">
              <RefreshCw className="w-6 h-6 animate-spin" />
            </div>
            <div className="text-sm font-bold text-ink">{progress.message}</div>
            <div className="max-w-sm mx-auto h-2 rounded-full bg-surface-muted overflow-hidden border border-line-subtle">
              <div
                className="h-full bg-brand transition-all duration-200"
                style={{ width: `${Math.max(10, progress.percent)}%` }}
              />
            </div>
            <div className="text-[11px] text-ink-muted">
              Validating `.xlsx` structure, normalizing dates, checking SHA-256 duplicates...
            </div>
          </div>
        )}

        {/* Phase: Validation / Parse Error (e.g. legacy binary .xls or corrupted file) */}
        {phase === 'error' && (
          <div className="flex-1 min-h-0 overflow-y-auto pane-scroll p-4 space-y-3">
            <div className="p-3.5 rounded-xl bg-danger-bg border border-danger-border text-danger-ink flex items-start gap-2.5 text-xs">
              <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-bold">Cannot Analyze Excel File</div>
                <p className="text-[11px] leading-relaxed">{errorMsg}</p>
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl text-xs font-semibold border border-line text-ink cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        )}

        {/* Phase: Sticky Header + Scrollable List + Sticky Footer */}
        {(phase === 'preview' || phase === 'executing') && batch && workbook && mapping && (
          <>
            <ImportAnalysisDashboard
              batch={batch}
              workbook={workbook}
              mapping={mapping}
              previousBatch={previousBatch}
              preferredSheetName={preferredSheetName}
              manualOverrides={manualOverrides}
              saveMappingProfile={saveMappingProfile}
              busy={phase === 'executing'}
              errorMsg={errorMsg}
              selectedOfficer={selectedOfficer}
              customOfficer={customOfficer}
              useCustomOfficer={useCustomOfficer}
              skipOfficerSelection={skipOfficerSelection}
              fillBlankWithSelected={fillBlankWithSelected}
              saveCleanExcelToVault={saveCleanExcelToVault}
              modifiedCounts={modifiedCounts}
              onChangeSheet={(sheetName) => {
                setPreferredSheetName(sheetName);
                setManualOverrides({});
                void runPhase1Analysis({ sheetName, overrides: {} });
              }}
              onChangeColumnTarget={(excelIdx, target) => {
                setManualOverrides((prev) => ({ ...prev, [excelIdx]: target }));
              }}
              onToggleSaveMapping={setSaveMappingProfile}
              onReanalyze={() =>
                void runPhase1Analysis({
                  sheetName: preferredSheetName,
                  overrides: manualOverrides,
                  saveProfile: saveMappingProfile,
                })
              }
              onRevalidateConflicts={() => void handleRevalidateConflicts()}
              onChangeSelectedOfficer={setSelectedOfficer}
              onChangeCustomOfficer={setCustomOfficer}
              onChangeUseCustomOfficer={setUseCustomOfficer}
              onChangeSkipOfficer={setSkipOfficerSelection}
              onChangeFillBlank={setFillBlankWithSelected}
              onChangeSaveToVault={setSaveCleanExcelToVault}
              onBatchMutated={() => void refreshBatchFromDb(batch.id)}
            />

            {/* STICKY FOOTER */}
            <div className="shrink-0 border-t border-line-subtle bg-surface px-3.5 py-2.5 sm:px-4 space-y-1.5">
              {modifiedCounts.pending > 0 && (
                <div className="px-2.5 py-1.5 rounded-lg bg-warning-bg/70 border border-warning-border text-warning-ink text-[10px] sm:text-[11px]">
                  <strong>{modifiedCounts.pending} modified row(s)</strong> pending approval — only accepted changes update saved records unless you click <strong>Accept All Updates &amp; Sync</strong>.
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[11px] text-ink-muted">
                  {batch.newRows === 0 && modifiedCounts.accepted === 0 && modifiedCounts.pending === 0
                    ? `All ${batch.unchangedRows} row(s) already in app — 0 inserts.`
                    : `Ready: +${batch.newRows} add · ${modifiedCounts.accepted} update OK · ${batch.unchangedRows} in app${modifiedCounts.pending > 0 ? ` · ${modifiedCounts.pending} pending` : ''}`}
                </div>
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 ml-auto">
                  <button
                    type="button"
                    disabled={phase === 'executing'}
                    onClick={handleDismissDraft}
                    className="px-3 py-1.5 sm:px-3.5 sm:py-2 rounded-xl text-xs font-semibold border border-line text-ink-secondary cursor-pointer"
                  >
                    Cancel
                  </button>
                  {modifiedCounts.pending > 0 && (
                    <button
                      type="button"
                      disabled={
                        phase === 'executing' ||
                        mapping.missingMandatoryFields.length > 0 ||
                        mapping.duplicateTargetConflicts.length > 0
                      }
                      onClick={() => void handleAcceptAllAndSync()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 sm:px-3.5 sm:py-2 rounded-xl text-xs font-semibold bg-success-bg border border-success-border text-success-ink hover:opacity-90 disabled:opacity-50 cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                      Accept All {modifiedCounts.pending} &amp; Sync
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={
                      phase === 'executing' ||
                      mapping.missingMandatoryFields.length > 0 ||
                      mapping.duplicateTargetConflicts.length > 0
                    }
                    onClick={handleExecuteImport}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 sm:px-4 sm:py-2 rounded-xl text-xs font-semibold bg-brand text-brand-fg hover:bg-brand-hover disabled:opacity-50 cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    {phase === 'executing'
                      ? 'Committing...'
                      : batch.newRows === 0 && modifiedCounts.accepted === 0 && modifiedCounts.pending === 0
                        ? 'Finish (Already Synced)'
                        : batch.newRows === 0 && modifiedCounts.accepted === 0 && modifiedCounts.pending > 0
                          ? `Skip Pending (${modifiedCounts.pending})`
                          : `Execute Smart Sync (+${batch.newRows} add, ${modifiedCounts.accepted} upd)`}
                  </button>
                </div>
              </div>
            </div>
          </>
        )}

        {/* Phase: Completed Summary & Reconciliation Report */}
        {phase === 'done' && executionResult && (
          <div className="flex-1 min-h-0 overflow-y-auto pane-scroll p-4">
            <ImportExecutionSummary result={executionResult} onDone={handleDone} />
          </div>
        )}
      </div>
    </ModalPortal>
  );
}
