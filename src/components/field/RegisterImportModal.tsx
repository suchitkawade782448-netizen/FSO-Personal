'use client';

import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, FileSpreadsheet, UserCheck, X } from 'lucide-react';
import { db, uid } from '@/lib/db';
import { buildWorkbookBlobFromRows } from '@/lib/excelEngine';
import type { ParsedImprovementRegisterResult } from '@/lib/registerParser';
import { importImprovementRegisterToDb, type RegisterImportSummary } from '@/lib/registerSync';
import ModalPortal from '@/components/ui/ModalPortal';

interface RegisterImportModalProps {
  parsed: ParsedImprovementRegisterResult;
  fileName: string;
  initialOfficerName?: string;
  onClose: () => void;
  onImported: (summary: RegisterImportSummary) => void;
}

export default function RegisterImportModal({
  parsed,
  fileName,
  initialOfficerName,
  onClose,
  onImported,
}: RegisterImportModalProps) {
  const [selectedOfficer, setSelectedOfficer] = useState(
    initialOfficerName && parsed.detectedFsoNames.includes(initialOfficerName)
      ? initialOfficerName
      : parsed.detectedFsoNames[0] || initialOfficerName || ''
  );
  const [customOfficer, setCustomOfficer] = useState('');
  const [useCustom, setUseCustom] = useState(false);
  const [skipOfficerSelection, setSkipOfficerSelection] = useState(false);
  const [fillBlankWithSelected, setFillBlankWithSelected] = useState(false);
  const [saveCleanExcelToVault, setSaveCleanExcelToVault] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const effectiveOfficer = skipOfficerSelection
    ? ''
    : (useCustom ? customOfficer : selectedOfficer).trim();
  const dataQualityCount = parsed.rows.filter((r) => r.dataQualityNotes.length > 0).length;
  const openCount = parsed.rows.length - parsed.stageCounts.completed_closed;

  async function handleConfirmImport() {
    setBusy(true);
    setError(null);
    try {
      const summary = await importImprovementRegisterToDb(parsed, effectiveOfficer, {
        fillBlankFsoWithSelected: Boolean(fillBlankWithSelected && effectiveOfficer),
      });

      if (saveCleanExcelToVault) {
        try {
          const tableRows: string[][] = [
            [
              'Sr. No',
              'FSO Name',
              'Inspection Date',
              'Firm Name and Address',
              'Licence No.',
              'Improvement notice Date offline',
              'improvement Notic online upload date',
              'Reply Submitted by FBO Date',
              'Followup Inspection Date',
              'Reccommndation after Followup inspection',
              'Hearing Date IF any',
              'Hearing Order',
              'Post Inspection after if any',
              'Reccommndation',
              'Suspention',
              'Appel',
              'Remark',
              'Closed on Foscos',
            ],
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
          const cleanBlob = await buildWorkbookBlobFromRows(parsed.sheetName || 'Sheet2', tableRows);
          const now = Date.now();
          await db.files.put({
            id: uid('file'),
            shopId: null,
            linkedEntityType: 'general',
            fileName,
            mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            fileExt: 'xlsx',
            sizeBytes: cleanBlob.size,
            docCategory: 'excel_register',
            extractedText: `${fileName} · ${parsed.rows.length} rows (${parsed.detectedFsoNames.join(', ')})`,
            extractedMeta: { guessedCategory: 'excel_register' },
            notes: effectiveOfficer
              ? `Imported ${parsed.rows.length} register rows as ${effectiveOfficer}`
              : `Imported ${parsed.rows.length} register rows (FSO selection skipped — assign later)`,
            blob: cleanBlob,
            createdAt: now,
          });
        } catch {
          // Non-fatal if vault archive write hits quota
        }
      }

      onImported(summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save register records.');
      setBusy(false);
    }
  }

  return (
    <ModalPortal onClose={onClose} zIndexClass="z-50" ariaLabel="Zone Improvement Register Import">
      <div className="w-full sm:max-w-xl bg-surface rounded-t-2xl sm:rounded-2xl border border-line p-4 sm:p-5 space-y-3.5 max-h-[90dvh] overflow-y-auto pane-scroll overscroll-contain shadow-2xl">
        <div className="flex items-start justify-between gap-2 border-b border-line-subtle pb-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-brand-soft text-brand shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-ink truncate">
                Zone Improvement Register Detected
              </h3>
              <p className="text-[11px] text-ink-muted truncate">
                {fileName} · Sheet &ldquo;{parsed.sheetName}&rdquo; ({parsed.rows.length} rows)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Register Import"
            className="p-1.5 rounded-lg text-ink-muted hover:text-ink cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Summary Scorecard */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
          <div className="p-2.5 rounded-xl bg-surface-muted border border-line-subtle">
            <div className="text-[10px] text-ink-muted">Total Rows</div>
            <div className="text-base font-bold text-ink">{parsed.rows.length}</div>
          </div>
          <div className="p-2.5 rounded-xl bg-warning-bg border border-warning-border text-warning-ink">
            <div className="text-[10px]">Pending / Open</div>
            <div className="text-base font-bold">{openCount}</div>
          </div>
          <div className="p-2.5 rounded-xl bg-success-bg border border-success-border text-success-ink col-span-2 sm:col-span-1">
            <div className="text-[10px]">Closed on FoSCoS</div>
            <div className="text-base font-bold">{parsed.stageCounts.completed_closed}</div>
          </div>
        </div>

        {/* 5-Stage Breakdown */}
        <div className="p-3 rounded-xl bg-surface-muted/70 border border-line-subtle space-y-1.5 text-[11px]">
          <div className="font-semibold text-ink">Stage Breakdown Found in Excel:</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-ink-secondary">
            <span>• Reply Received (Re-Inspect Due): <strong className="text-ink">{parsed.stageCounts.reply_received_reinspection_due}</strong></span>
            <span>• Follow-Up Done (Close on FoSCoS): <strong className="text-ink">{parsed.stageCounts.followup_done_pending_close}</strong></span>
            <span>• Notice Issued (Waiting Reply): <strong className="text-ink">{parsed.stageCounts.notice_issued_waiting_reply}</strong></span>
            <span>• Notice Not Issued Yet: <strong className="text-ink">{parsed.stageCounts.notice_pending}</strong></span>
          </div>
          {parsed.skippedDuplicateSheets.length > 0 && (
            <div className="text-[10px] text-ink-muted pt-1">
              Ignored duplicate scratch sheet(s): {parsed.skippedDuplicateSheets.join(', ')}
            </div>
          )}
          {dataQualityCount > 0 && (
            <div className="flex items-center gap-1.5 text-[10px] text-warning-ink pt-0.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>{dataQualityCount} row(s) have Inward Ref numbers or date typos — safely preserved &amp; flagged for review.</span>
            </div>
          )}
        </div>

        {/* Blank FSO Name Validation Alert */}
        {parsed.blankFsoRowCount > 0 && (
          <div className="p-3 rounded-xl bg-warning-bg border border-warning-border text-warning-ink space-y-2 text-xs">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="space-y-1 min-w-0">
                <div className="font-bold">
                  Validation: {parsed.blankFsoRowCount} Firm(s) Have Blank &ldquo;FSO Name&rdquo;
                </div>
                <p className="text-[11px]">
                  Flagged firms:{' '}
                  <strong>
                    {parsed.blankFsoSampleFirms.slice(0, 5).join(', ')}
                    {parsed.blankFsoRowCount > 5
                      ? ` (+${parsed.blankFsoRowCount - 5} more)`
                      : ''}
                  </strong>
                  . You can continue importing now and assign officer names anytime from Shop Folders or Improvement Register.
                </p>
              </div>
            </div>
            {effectiveOfficer && (
              <label className="flex items-center gap-2 text-[11px] font-semibold cursor-pointer pt-0.5">
                <input
                  type="checkbox"
                  checked={fillBlankWithSelected}
                  onChange={(e) => setFillBlankWithSelected(e.target.checked)}
                  className="accent-brand"
                />
                <span>Assign those {parsed.blankFsoRowCount} blank row(s) to {effectiveOfficer} automatically</span>
              </label>
            )}
          </div>
        )}

        {/* Step 1: Pick Her Officer Name */}
        <div className="space-y-2 text-xs">
          <div className="flex items-center gap-1.5 font-bold text-ink">
            <UserCheck className="w-4 h-4 text-brand" />
            <span>Step 1: Pick Your FSO Name (or Continue Without Name)</span>
          </div>
          <p className="text-[11px] text-ink-muted">
            Shop Folders, Telegram alerts, and your default report will automatically filter to your selected name — or skip to view all and assign later.
          </p>

          <div className="flex flex-wrap gap-1.5">
            {parsed.detectedFsoNames.map((fso) => {
              const active = !skipOfficerSelection && !useCustom && selectedOfficer === fso;
              return (
                <button
                  key={fso}
                  type="button"
                  onClick={() => {
                    setSkipOfficerSelection(false);
                    setUseCustom(false);
                    setSelectedOfficer(fso);
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                    active
                      ? 'bg-brand text-brand-fg border-brand shadow-xs'
                      : 'bg-surface-muted text-ink border-line-subtle hover:border-brand'
                  }`}
                >
                  {fso} ({parsed.fsoCounts[fso] || 0})
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => {
                setSkipOfficerSelection(false);
                setUseCustom(true);
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                !skipOfficerSelection && useCustom
                  ? 'bg-brand text-brand-fg border-brand shadow-xs'
                  : 'bg-surface-muted text-ink-secondary border-line-subtle hover:border-brand'
              }`}
            >
              + Other / My Name
            </button>
            <button
              type="button"
              onClick={() => setSkipOfficerSelection(true)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                skipOfficerSelection
                  ? 'bg-action-dark text-action-dark-fg border-action-dark shadow-xs'
                  : 'bg-surface-muted text-ink-secondary border-line-subtle hover:border-line'
              }`}
            >
              Continue Without Name
            </button>
          </div>

          {!skipOfficerSelection && useCustom && (
            <input
              type="text"
              value={customOfficer}
              onChange={(e) => setCustomOfficer(e.target.value)}
              placeholder="Type your exact FSO name (e.g. S.R.Kulkarni)"
              className="w-full px-3 py-2 rounded-xl border border-line bg-surface-muted text-ink text-xs focus:outline-none focus:border-brand"
            />
          )}
        </div>

        <label className="flex items-center gap-2 text-xs text-ink-secondary cursor-pointer pt-1">
          <input
            type="checkbox"
            checked={saveCleanExcelToVault}
            onChange={(e) => setSaveCleanExcelToVault(e.target.checked)}
            className="accent-brand"
          />
          <span>Keep a lightweight editable copy of this Excel file in Saved Files</span>
        </label>

        {error && (
          <div className="p-2.5 rounded-xl bg-danger-bg border border-danger-border text-danger-ink text-xs">
            {error}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-line-subtle">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-xl text-xs font-semibold border border-line text-ink-secondary cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={handleConfirmImport}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-brand text-brand-fg hover:bg-brand-hover disabled:opacity-50 cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4" />
            {busy
              ? 'Importing & Merging...'
              : effectiveOfficer
                ? `Import ${parsed.rows.length} Rows as ${effectiveOfficer}`
                : `Continue & Import ${parsed.rows.length} Rows`}
          </button>
        </div>
      </div>
    </ModalPortal>
  );
}
