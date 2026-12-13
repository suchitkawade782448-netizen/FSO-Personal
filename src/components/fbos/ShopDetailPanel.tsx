'use client';

import React, { useEffect, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  CheckCircle2,
  ClipboardCheck,
  FileSpreadsheet,
  FileText,
  Pencil,
  Trash2,
  Upload,
} from 'lucide-react';
import AssigneeSelect from '@/components/field/AssigneeSelect';
import FileDropzone from '@/components/field/FileDropzone';
import { SHOP_STATUS_BADGE } from '@/components/fbos/ShopListItem';
import { formatBytes, formatDisplayDate, getFileBlob } from '@/lib/db';
import { getEffectiveShopOfficer, isBlankOfficerName, tagShopToOfficer, untagShopFromOfficer } from '@/lib/registerSync';
import { DOC_CATEGORY_OPTIONS, type FboShop, type InspectionRecord, type StoredFileMeta } from '@/lib/types';

const DOC_CATEGORY_LABEL_MAP = new Map(
  DOC_CATEGORY_OPTIONS.map((opt) => [opt.id, opt.label.split('(')[0].trim()])
);

const DOC_GROUP_BUCKETS: {
  id: 'fso' | 'fbo' | 'media';
  title: string;
  categories: Set<StoredFileMeta['docCategory']>;
}[] = [
  {
    id: 'fso',
    title: 'FSO Notices, Inspections & Legal Reports',
    categories: new Set([
      'portal_inspection',
      'notice_sec32',
      'panchnama',
      'seizure_memo',
      'form_va',
      'form_vi',
      'lab_report',
    ]),
  },
  {
    id: 'fbo',
    title: 'FBO Replies, Annexures & Compliance Logs',
    categories: new Set([
      'fbo_answers',
      'annexure_list',
      'self_audit_checklist',
      'cleaning_checklist',
      'temp_log_checklist',
    ]),
  },
  {
    id: 'media',
    title: 'Spot Photos, Bills & Other Documents',
    categories: new Set(['photo', 'purchase_bill', 'dispatch_slip', 'excel_register', 'other']),
  },
];

function FileCardIcon({ file }: { file: StoredFileMeta }) {
  const isImage = file.mimeType.startsWith('image/');
  const isSheet = file.fileExt === 'xlsx' || file.fileExt === 'csv';
  const [thumbUrl, setThumbUrl] = useState<string>('');

  useEffect(() => {
    if (!isImage) return;
    let cancelled = false;
    let activeUrl = '';

    const loadThumb = async () => {
      const blob = file.blob || (await getFileBlob(file.id));
      if (!blob || cancelled) return;
      activeUrl = URL.createObjectURL(blob);
      setThumbUrl(activeUrl);
    };

    loadThumb().catch(() => {});
    return () => {
      cancelled = true;
      if (activeUrl) URL.revokeObjectURL(activeUrl);
    };
  }, [file.id, file.blob, isImage]);

  if (isImage && thumbUrl) {
    return (
      /* eslint-disable-next-line @next/next/no-img-element */
      <img
        src={thumbUrl}
        alt={file.fileName}
        className="w-10 h-10 rounded-lg object-cover border border-line shrink-0 bg-surface"
      />
    );
  }
  return (
    <div className="w-10 h-10 rounded-lg bg-brand-soft/60 border border-brand-border/40 flex items-center justify-center shrink-0">
      {isSheet ? (
        <FileSpreadsheet className="w-4 h-4 text-brand" />
      ) : (
        <FileText className="w-4 h-4 text-brand" />
      )}
    </div>
  );
}

interface ShopDetailPanelProps {
  shops: FboShop[];
  filteredCount: number;
  selectedShop: FboShop | null;
  selectedFiles: StoredFileMeta[];
  selectedInspections: InspectionRecord[];
  mobileDetailOpen: boolean;
  uploadPanelOpen: boolean;
  cabinetTab: 'files' | 'visits' | 'upload';
  myOfficerName: string;
  knownOfficers: string[];
  confirmDeleteShopId: string | null;
  confirmDeleteVisitId: string | null;
  exportingZip: boolean;
  onBackMobile: () => void;
  onToggleUploadPanel: () => void;
  onSetUploadPanelOpen: (open: boolean) => void;
  onSetCabinetTab: (tab: 'files' | 'visits' | 'upload') => void;
  onEditShop: (shop: FboShop) => void;
  onDeleteShop: (shopId: string) => void;
  onOpenNewVisit: () => void;
  onEditVisit: (ins: InspectionRecord) => void;
  onDeleteVisit: (visitId: string) => void;
  onLogAnswersReceived: (ins: InspectionRecord) => void;
  onExportZip: () => void;
  onPreviewFile: (file: StoredFileMeta) => void;
}

export default function ShopDetailPanel({
  shops,
  filteredCount,
  selectedShop,
  selectedFiles,
  selectedInspections,
  mobileDetailOpen,
  uploadPanelOpen,
  cabinetTab,
  myOfficerName,
  knownOfficers,
  confirmDeleteShopId,
  confirmDeleteVisitId,
  exportingZip,
  onBackMobile,
  onToggleUploadPanel,
  onSetUploadPanelOpen,
  onSetCabinetTab,
  onEditShop,
  onDeleteShop,
  onOpenNewVisit,
  onEditVisit,
  onDeleteVisit,
  onLogAnswersReceived,
  onExportZip,
  onPreviewFile,
}: ShopDetailPanelProps) {
  return (
    <div
      className={`lg:col-span-7 min-w-0 fso-card rounded-2xl p-3.5 sm:p-4 lg:h-full lg:flex lg:flex-col lg:min-h-0 space-y-3 lg:space-y-0 ${
        mobileDetailOpen && selectedShop ? 'flex flex-col' : 'hidden lg:flex'
      }`}
    >
      {!selectedShop ? (
        <div className="py-12 lg:my-auto text-center text-xs text-ink-muted space-y-2.5">
          <div className="fso-float mx-auto w-12 h-12 rounded-2xl bg-brand-soft text-brand border border-brand-border flex items-center justify-center shadow-xs">
            <FileSpreadsheet className="w-6 h-6" />
          </div>
          <div>Tap any shop on the left to view all its PDFs, Notices, Answers, Photos &amp; Visit History in 1 click.</div>
        </div>
      ) : (
        <>
          {/* Mobile Sticky Back + Upload Bar */}
          <div className="lg:hidden sticky top-[49px] z-20 -mx-3.5 px-3.5 py-2 -mt-1 mb-2 bg-surface/95 backdrop-blur-md flex items-center justify-between gap-2 border-b border-line-subtle shrink-0">
            <button
              type="button"
              onClick={onBackMobile}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-surface-muted border border-line text-xs font-semibold text-ink hover:border-brand cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-brand" />
              All Shops ({filteredCount})
            </button>
            <button
              type="button"
              onClick={onToggleUploadPanel}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-brand text-brand-fg text-xs font-semibold cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              {uploadPanelOpen ? 'Done' : '+ Upload File'}
            </button>
          </div>

          <div className="shrink-0 space-y-2.5 border-b border-line-subtle pb-3 mb-2.5 min-w-0">
            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h2 className="text-sm sm:text-base font-bold text-ink break-words flex-1 min-w-[180px]">
                  {selectedShop.shopName}
                </h2>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border whitespace-nowrap shrink-0 ${(SHOP_STATUS_BADGE[selectedShop.noticeStatus] || SHOP_STATUS_BADGE.none).cls}`}
                >
                  {(SHOP_STATUS_BADGE[selectedShop.noticeStatus] || SHOP_STATUS_BADGE.none).label}
                </span>
              </div>
              <div className="text-xs text-ink-secondary space-y-0.5">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                  <span>
                    <strong>FSSAI:</strong> {selectedShop.fssaiNo || 'Not added'}
                  </span>
                  <span>
                    <strong>Owner:</strong> {selectedShop.ownerName || '—'}
                  </span>
                </div>
                <div className="break-words">
                  <strong>Area/Address:</strong> {selectedShop.wardArea ? `${selectedShop.wardArea} — ` : ''}
                  {selectedShop.address || '—'}
                </div>
              </div>
            </div>

            <div className="space-y-2 pt-0.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <AssigneeSelect
                  compact
                  currentAssignee={getEffectiveShopOfficer(selectedShop)}
                  originalAssignee={
                    isBlankOfficerName(selectedShop.assignedFsoName) ? '' : selectedShop.assignedFsoName
                  }
                  myOfficerName={myOfficerName}
                  knownOfficers={knownOfficers}
                  onAssign={(name) => tagShopToOfficer(selectedShop.id, name, 'Assigned in Shop Folder')}
                  onRevert={() => untagShopFromOfficer(selectedShop.id)}
                />
                <div className="inline-flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => onEditShop(selectedShop)}
                    title="Edit shop details"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-surface-muted text-ink border border-line hover:border-brand cursor-pointer"
                  >
                    <Pencil className="w-3 h-3" />
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteShop(selectedShop.id)}
                    title="Delete shop folder"
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                      confirmDeleteShopId === selectedShop.id
                        ? 'bg-danger-solid text-white border-danger-solid'
                        : 'bg-surface-muted text-danger-ink border-line hover:bg-danger-bg'
                    }`}
                  >
                    <Trash2 className="w-3 h-3" />
                    {confirmDeleteShopId === selectedShop.id ? 'Confirm Delete' : 'Delete'}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={onToggleUploadPanel}
                  className={`hidden sm:inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-semibold border cursor-pointer transition-colors ${
                    uploadPanelOpen
                      ? 'bg-brand text-brand-fg border-brand shadow-xs'
                      : 'bg-brand-soft text-brand-ink border-brand-border hover:opacity-90'
                  }`}
                >
                  <Upload className="w-3.5 h-3.5 shrink-0" />
                  <span>{uploadPanelOpen ? 'Close Upload' : 'Upload File'}</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenNewVisit}
                  className="inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-2 sm:py-1.5 rounded-xl text-[11px] font-semibold bg-action-dark text-action-dark-fg hover:bg-action-dark-hover shadow-xs cursor-pointer"
                >
                  <ClipboardCheck className="w-3.5 h-3.5 shrink-0" />
                  <span>Log Visit</span>
                </button>
                <button
                  type="button"
                  disabled={exportingZip || (selectedFiles.length === 0 && selectedInspections.length === 0)}
                  onClick={onExportZip}
                  className="inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-2 sm:py-1.5 rounded-xl text-[11px] font-semibold bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs hover:opacity-95 disabled:opacity-40 cursor-pointer"
                >
                  <Archive className="w-3.5 h-3.5 shrink-0" />
                  <span className="sm:hidden">{exportingZip ? 'Zipping...' : 'Case ZIP'}</span>
                  <span className="hidden sm:inline">{exportingZip ? 'Zipping...' : 'Export Case ZIP'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* 4-Step Shop Status Progress Strip */}
          <div className="shrink-0 grid grid-cols-2 sm:grid-cols-4 gap-1.5 mb-2.5 text-[10px] sm:text-[11px]">
            {[
              {
                step: '1. Visited',
                done:
                  selectedInspections.length > 0 ||
                  Boolean(selectedShop.lastInspectedDate) ||
                  selectedShop.noticeStatus !== 'none',
              },
              {
                step: '2. Notice Given',
                done: selectedShop.noticeStatus !== 'none',
              },
              {
                step: '3. Shop Replied',
                done:
                  selectedShop.noticeStatus === 'answers_received' ||
                  selectedShop.noticeStatus === 'closed' ||
                  selectedShop.noticeStatus === 'escalated',
              },
              {
                step: selectedShop.noticeStatus === 'escalated' ? '4. Sent to DO' : '4. Closed',
                done: selectedShop.noticeStatus === 'closed' || selectedShop.noticeStatus === 'escalated',
              },
            ].map((st) => (
              <div
                key={st.step}
                className={`px-2 py-1 rounded-lg border text-center font-semibold truncate ${
                  st.done
                    ? 'bg-success-bg text-success-ink border-success-border'
                    : 'bg-surface-muted text-ink-muted border-line-subtle'
                }`}
              >
                {st.done ? `✓ ${st.step}` : st.step}
              </div>
            ))}
          </div>

          {/* 2 Clean Internal Shop Folder Tabs */}
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 mb-2.5">
            <div className="inline-flex items-center gap-1 p-1 rounded-2xl bg-surface-muted border border-line-subtle" role="tablist" aria-label="Shop Folder Tabs">
              <button
                type="button"
                role="tab"
                aria-selected={cabinetTab !== 'visits' && !uploadPanelOpen}
                onClick={() => {
                  onSetUploadPanelOpen(false);
                  onSetCabinetTab('files');
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                  cabinetTab !== 'visits' && !uploadPanelOpen
                    ? 'bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs'
                    : 'text-ink-secondary hover:text-ink hover:bg-surface/70'
                }`}
              >
                Files &amp; Photos ({selectedFiles.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={cabinetTab === 'visits' && !uploadPanelOpen}
                onClick={() => {
                  onSetUploadPanelOpen(false);
                  onSetCabinetTab('visits');
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                  cabinetTab === 'visits' && !uploadPanelOpen
                    ? 'bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs'
                    : 'text-ink-secondary hover:text-ink hover:bg-surface/70'
                }`}
              >
                Visit History ({selectedInspections.length})
              </button>
            </div>
          </div>

          <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto pane-scroll pr-1 p-0.5">
            {uploadPanelOpen && (
              <div className="space-y-2">
                <FileDropzone
                  shops={shops}
                  presetShopId={selectedShop.id}
                  onSaved={() => {
                    onSetUploadPanelOpen(false);
                    onSetCabinetTab('files');
                  }}
                />
              </div>
            )}

            <div className={!uploadPanelOpen && cabinetTab !== 'visits' ? 'space-y-3' : 'hidden'}>
              {selectedFiles.length === 0 ? (
                <div className="text-xs text-ink-muted p-5 rounded-xl bg-surface-muted border border-line-subtle text-center space-y-2.5">
                  <div>No files uploaded yet. Upload PDFs, Word docs, Excel sheets, or spot photos for this shop.</div>
                  <button
                    type="button"
                    onClick={() => onSetUploadPanelOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-brand text-brand-fg hover:bg-brand-hover cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    + Upload Photo / PDF Now
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  {DOC_GROUP_BUCKETS.map((bucket) => {
                    const groupFiles = selectedFiles.filter(
                      (f) =>
                        bucket.categories.has(f.docCategory) ||
                        (bucket.id === 'media' &&
                          !DOC_GROUP_BUCKETS[0].categories.has(f.docCategory) &&
                          !DOC_GROUP_BUCKETS[1].categories.has(f.docCategory))
                    );
                    if (groupFiles.length === 0) return null;
                    return (
                      <div key={bucket.id} className="space-y-1.5">
                        <div className="text-[11px] font-bold text-ink-secondary px-1 flex items-center justify-between">
                          <span>{bucket.title}</span>
                          <span className="text-[10px] text-ink-muted font-normal">
                            {groupFiles.length} file{groupFiles.length === 1 ? '' : 's'}
                          </span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {groupFiles.map((f) => {
                            const catLabel = DOC_CATEGORY_LABEL_MAP.get(f.docCategory) || f.docCategory;
                            return (
                              <button
                                key={f.id}
                                type="button"
                                onClick={() => onPreviewFile(f)}
                                className="fso-row-card text-left p-2.5 rounded-xl bg-surface-muted border border-line-subtle hover:border-brand flex items-center justify-between gap-2.5 cursor-pointer min-w-0"
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <FileCardIcon file={f} />
                                  <div className="min-w-0 space-y-0.5">
                                    <div className="text-xs font-bold text-ink truncate">{f.fileName}</div>
                                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-ink-muted">
                                      <span className="px-1.5 py-0.5 rounded bg-brand-soft text-brand-ink font-semibold border border-brand-border/50 truncate max-w-[155px]">
                                        {catLabel}
                                      </span>
                                      <span>{formatBytes(f.sizeBytes)}</span>
                                      {f.extractedMeta?.detectedDate && (
                                        <span>· {formatDisplayDate(f.extractedMeta.detectedDate)}</span>
                                      )}
                                    </div>
                                  </div>
                                </div>
                                <span className="text-[11px] font-semibold text-brand shrink-0">View</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className={!uploadPanelOpen && cabinetTab === 'visits' ? 'space-y-2' : 'hidden'}>
              {selectedInspections.length === 0 ? (
                <div className="text-xs text-ink-muted p-4 rounded-xl bg-surface-muted border border-line-subtle text-center">
                  No inspections logged yet for this shop. Click <strong>Log Visit</strong> above to add one.
                </div>
              ) : (
                selectedInspections.map((ins) => (
                  <div key={ins.id} className="fso-row-card p-3 rounded-xl bg-surface-muted border border-line-subtle space-y-1.5 text-xs">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <span className="font-bold text-ink">
                        {formatDisplayDate(ins.visitDate)} · {ins.visitType.replace('_', ' ')} ({ins.outcome.replace('_', ' ')})
                      </span>
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        {ins.outcome === 'notice_sec32' && !ins.answersReceivedDate && !ins.reinspectionCompletedDate && (
                          <button
                            type="button"
                            onClick={() => onLogAnswersReceived(ins)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-brand text-brand-fg hover:bg-brand-hover cursor-pointer"
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            Log Answers Received
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onEditVisit(ins)}
                          title="Edit visit"
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold bg-surface border border-line text-ink-secondary hover:text-ink cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteVisit(ins.id)}
                          title="Delete visit"
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                            confirmDeleteVisitId === ins.id
                              ? 'bg-danger-solid text-white border-danger-solid'
                              : 'bg-surface border-line text-danger-ink hover:bg-danger-bg'
                          }`}
                        >
                          <Trash2 className="w-3 h-3" />
                          {confirmDeleteVisitId === ins.id ? 'Confirm' : 'Delete'}
                        </button>
                      </div>
                    </div>
                    {ins.notes && <p className="text-ink-secondary">{ins.notes}</p>}
                    <div className="text-[11px] text-ink-muted flex flex-wrap gap-3">
                      {ins.noticeDueDate && <span>Notice Due: {formatDisplayDate(ins.noticeDueDate)}</span>}
                      {ins.answersReceivedDate && (
                        <span className="text-brand-ink font-semibold">
                          Answers Received: {formatDisplayDate(ins.answersReceivedDate)} &rarr; Re-Inspect:{' '}
                          {formatDisplayDate(ins.reinspectionDueDate)}
                        </span>
                      )}
                      {ins.reinspectionCompletedDate && (
                        <span className="text-success-ink font-semibold">
                          Re-Inspected: {formatDisplayDate(ins.reinspectionCompletedDate)} ({ins.reinspectionResult})
                        </span>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
