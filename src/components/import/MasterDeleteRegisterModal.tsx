'use client';

import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import ModalPortal from '@/components/ui/ModalPortal';
import {
  getImprovementRegisterResetPreview,
  masterDeleteImprovementRegister,
  type MasterResetPreviewCounts,
  type MasterResetResult,
} from '@/lib/importEngine/masterReset';

interface MasterDeleteRegisterModalProps {
  onClose: () => void;
  onResetComplete: (result: MasterResetResult, openUploadAfter: boolean) => void;
}

export default function MasterDeleteRegisterModal({
  onClose,
  onResetComplete,
}: MasterDeleteRegisterModalProps) {
  const [includeManualRows, setIncludeManualRows] = useState(true);
  const [deleteArchivedExcelFiles, setDeleteArchivedExcelFiles] = useState(true);
  const [pruneEmptyAutoCreatedShops, setPruneEmptyAutoCreatedShops] = useState(true);
  const [clearSavedColumnMappings, setClearSavedColumnMappings] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  const [preview, setPreview] = useState<MasterResetPreviewCounts | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<MasterResetResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void getImprovementRegisterResetPreview({
      includeManualRows,
      deleteArchivedExcelFiles,
      pruneEmptyAutoCreatedShops,
      clearSavedColumnMappings,
    })
      .then((counts) => {
        if (active) setPreview(counts);
      })
      .catch(() => {
        if (active) setErrorMsg('Could not inspect current register counts.');
      });
    return () => {
      active = false;
    };
  }, [
    includeManualRows,
    deleteArchivedExcelFiles,
    pruneEmptyAutoCreatedShops,
    clearSavedColumnMappings,
  ]);

  const targetRowCount = preview
    ? includeManualRows
      ? preview.excelRegisterRows + preview.manualRows
      : preview.excelRegisterRows
    : 0;

  async function handleConfirmReset() {
    if (!confirmed || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await masterDeleteImprovementRegister({
        includeManualRows,
        deleteArchivedExcelFiles,
        pruneEmptyAutoCreatedShops,
        clearSavedColumnMappings,
      });
      setResult(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Master delete failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <ModalPortal onClose={busy ? () => {} : onClose} zIndexClass="z-50" ariaLabel="Master Delete Improvement Register">
      <div className="w-full sm:max-w-lg max-h-[90dvh] flex flex-col overflow-hidden bg-surface rounded-t-2xl sm:rounded-2xl border border-line shadow-2xl">
        <div className="shrink-0 flex items-center justify-between gap-2 px-4 py-3 border-b border-line-subtle">
          <div className="flex items-center gap-2 min-w-0">
            <div className="p-1.5 rounded-xl bg-danger-bg text-danger-ink shrink-0">
              <Trash2 className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-ink truncate">
                Master Delete — Reset Register &amp; Start Fresh
              </h3>
              <p className="text-[11px] text-ink-muted truncate">
                Clears Improvement Register rows so you can re-upload clean Excel data
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Close Master Delete modal"
            className="p-1 rounded-lg text-ink-muted hover:text-ink cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto pane-scroll p-4 space-y-3 text-xs">
          {result ? (
            <div className="space-y-3">
              <div className="p-3.5 rounded-xl bg-success-bg border border-success-border text-success-ink flex items-start gap-2.5">
                <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="text-sm font-bold">Improvement Register Cleared Cleanly</div>
                  <p className="text-[11px] leading-relaxed">
                    Removed <strong>{result.deletedInspections}</strong> register rows,{' '}
                    <strong>{result.deletedRegisterKeys}</strong> Smart Sync keys,{' '}
                    <strong>{result.deletedExcelFiles}</strong> archived Excel files, and{' '}
                    <strong>{result.deletedEmptyShops}</strong> empty auto-imported shop folders.
                  </p>
                  <p className="text-[11px]">
                    Kept <strong>{result.preservedShops}</strong> shop folder(s) that contain your uploaded PDFs, Samples, or Cases.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => onResetComplete(result, false)}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold border border-line text-ink cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() => onResetComplete(result, true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-brand text-brand-fg hover:bg-brand-hover cursor-pointer"
                >
                  <Upload className="w-4 h-4" />
                  Upload Clean Excel Now
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="p-3 rounded-xl bg-danger-bg/70 border border-danger-border text-danger-ink space-y-1.5">
                <div className="font-bold flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>Will Be Deleted From This Device</span>
                </div>
                {preview ? (
                  <ul className="text-[11px] space-y-0.5 pl-5 list-disc">
                    <li>
                      <strong>{targetRowCount}</strong> Improvement Register row(s) ({preview.excelRegisterRows} Excel +{' '}
                      {includeManualRows ? preview.manualRows : 0} manual)
                    </li>
                    <li>
                      <strong>{preview.smartSyncKeys}</strong> Smart Sync keys ·{' '}
                      <strong>{preview.importBatches}</strong> import batch(es) ·{' '}
                      <strong>{preview.changeHistoryEntries}</strong> audit entries
                    </li>
                    <li>
                      <strong>{preview.archivedExcelFiles}</strong> archived Excel copy file(s)
                    </li>
                    <li>
                      <strong>{preview.autoCreatedEmptyShops}</strong> empty Shop Folder(s) created only by Excel import
                    </li>
                  </ul>
                ) : (
                  <p className="text-[11px]">Calculating live device storage counts...</p>
                )}
              </div>

              <div className="p-3 rounded-xl bg-success-bg/70 border border-success-border text-success-ink space-y-1">
                <div className="font-bold flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>Kept 100% Safe &amp; Untouched</span>
                </div>
                {preview && (
                  <p className="text-[11px] leading-relaxed">
                    <strong>{preview.protectedDocsCount}</strong> Shop PDFs / Notices / Photos ·{' '}
                    <strong>{preview.protectedSamplesCount}</strong> Food Samples ·{' '}
                    <strong>{preview.protectedCasesCount}</strong> Court/AO Cases ·{' '}
                    <strong>{preview.protectedShopsKept}</strong> Shop Folder(s) linked to those items.
                  </p>
                )}
              </div>

              <div className="space-y-1.5 p-3 rounded-xl bg-surface-muted border border-line-subtle">
                <div className="text-[11px] font-bold text-ink mb-1">Reset Options</div>
                <label className="flex items-center gap-2 text-[11px] text-ink-secondary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeManualRows}
                    onChange={(e) => setIncludeManualRows(e.target.checked)}
                    className="accent-brand"
                  />
                  <span>Also delete manually added rows inside Register ({preview?.manualRows ?? 0})</span>
                </label>
                <label className="flex items-center gap-2 text-[11px] text-ink-secondary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pruneEmptyAutoCreatedShops}
                    onChange={(e) => setPruneEmptyAutoCreatedShops(e.target.checked)}
                    className="accent-brand"
                  />
                  <span>Clean empty Shop Folders created only by Excel (keeps folders with PDFs/Samples/Cases)</span>
                </label>
                <label className="flex items-center gap-2 text-[11px] text-ink-secondary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={deleteArchivedExcelFiles}
                    onChange={(e) => setDeleteArchivedExcelFiles(e.target.checked)}
                    className="accent-brand"
                  />
                  <span>Remove previously archived Excel register files from Saved Files</span>
                </label>
                <label className="flex items-center gap-2 text-[11px] text-ink-secondary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={clearSavedColumnMappings}
                    onChange={(e) => setClearSavedColumnMappings(e.target.checked)}
                    className="accent-brand"
                  />
                  <span>Also clear remembered Excel column mapping profiles</span>
                </label>
              </div>

              <label className="flex items-start gap-2 p-2.5 rounded-xl border border-danger-border/60 bg-danger-bg/30 text-[11px] font-semibold text-ink cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                  className="accent-brand mt-0.5"
                />
                <span>
                  I understand this deletes the Improvement Register data from this device so I can upload my Excel file fresh.
                </span>
              </label>

              {errorMsg && (
                <div className="p-2 rounded-lg bg-danger-bg border border-danger-border text-danger-ink text-[11px]">
                  {errorMsg}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={onClose}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold border border-line text-ink-secondary cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!confirmed || busy}
                  onClick={() => void handleConfirmReset()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-danger-ink text-white hover:opacity-90 disabled:opacity-45 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {busy ? 'Clearing Register...' : 'Delete All Register & Reset'}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </ModalPortal>
  );
}
