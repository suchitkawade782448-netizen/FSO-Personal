'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileSpreadsheet, RefreshCw, X } from 'lucide-react';
import ModalPortal from '@/components/ui/ModalPortal';
import { buildWorkbookBlobFromRows, OFFICIAL_REGISTER_HEADERS } from '@/lib/excelEngine';
import {
  analyzeExcelImportUpload,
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
import PreviousFileWarningBanner from './PreviousFileWarningBanner';
import WorksheetAndColumnMapper from './WorksheetAndColumnMapper';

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
        className="w-full sm:max-w-3xl bg-surface rounded-t-2xl sm:rounded-2xl border border-line p-4 sm:p-5 space-y-3.5 max-h-[92dvh] overflow-y-auto pane-scroll overscroll-contain shadow-2xl"
      >
        <div className="flex items-start justify-between gap-2 border-b border-line-subtle pb-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-brand-soft text-brand shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-ink truncate">
                Smart Improvement Register Import (.xlsx)
              </h3>
              <p className="text-[11px] text-ink-muted truncate">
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
          <div className="py-8 space-y-3 text-center">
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
          <div className="space-y-3">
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

        {/* Phase: Staging Analysis & Diff Preview */}
        {(phase === 'preview' || phase === 'executing') && batch && workbook && mapping && (
          <>
            {previousBatch && <PreviousFileWarningBanner previousBatch={previousBatch} />}

            {batch.conflictCount > 0 && (
              <div className="p-3 rounded-xl bg-warning-bg border border-warning-border text-warning-ink flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
                <div>
                  <strong>Concurrent Edit Detected:</strong> {batch.conflictCount} record(s) changed in local database after preview. Revalidate before executing.
                </div>
                <button
                  type="button"
                  onClick={handleRevalidateConflicts}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-surface border border-warning-border text-ink font-semibold cursor-pointer shrink-0"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Re-validate Now
                </button>
              </div>
            )}

            <WorksheetAndColumnMapper
              sheets={workbook.sheets}
              selectedSheetName={preferredSheetName || workbook.selectedSheetName}
              mapping={mapping}
              manualOverrides={manualOverrides}
              saveMappingProfile={saveMappingProfile}
              busy={phase === 'executing'}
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
            />

            <ImportAnalysisDashboard
              batch={batch}
              initialOfficerName={initialOfficerName}
              selectedOfficer={selectedOfficer}
              customOfficer={customOfficer}
              useCustomOfficer={useCustomOfficer}
              skipOfficerSelection={skipOfficerSelection}
              fillBlankWithSelected={fillBlankWithSelected}
              saveCleanExcelToVault={saveCleanExcelToVault}
              onChangeSelectedOfficer={setSelectedOfficer}
              onChangeCustomOfficer={setCustomOfficer}
              onChangeUseCustomOfficer={setUseCustomOfficer}
              onChangeSkipOfficer={setSkipOfficerSelection}
              onChangeFillBlank={setFillBlankWithSelected}
              onChangeSaveToVault={setSaveCleanExcelToVault}
              onBatchMutated={() => void refreshBatchFromDb(batch.id)}
            />

            {errorMsg && (
              <div className="p-2.5 rounded-xl bg-danger-bg border border-danger-border text-danger-ink text-xs">
                {errorMsg}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-line-subtle">
              <div className="text-[11px] text-ink-muted">
                Ready: +{batch.newRows} insert · {batch.unchangedRows} skip · {batch.modifiedRows} modified
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={phase === 'executing'}
                  onClick={handleDismissDraft}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold border border-line text-ink-secondary cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={
                    phase === 'executing' ||
                    mapping.missingMandatoryFields.length > 0 ||
                    mapping.duplicateTargetConflicts.length > 0
                  }
                  onClick={handleExecuteImport}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-brand text-brand-fg hover:bg-brand-hover disabled:opacity-50 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {phase === 'executing'
                    ? 'Committing Atomically...'
                    : `Execute Smart Sync (${batch.newRows + batch.modifiedRows} active)`}
                </button>
              </div>
            </div>
          </>
        )}

        {/* Phase: Completed Summary & Reconciliation Report */}
        {phase === 'done' && executionResult && (
          <ImportExecutionSummary result={executionResult} onDone={handleDone} />
        )}
      </div>
    </ModalPortal>
  );
}
