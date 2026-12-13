'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  MapPin,
  Pencil,
  Save,
  ScanText,
  Search,
  Share2,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { db, formatBytes } from '@/lib/db';
import { downloadBlob, shareOrDownloadFile } from '@/lib/caseExporter';
import { buildWorkbookBlobFromRows } from '@/lib/excelEngine';
import { isExtractedPdfTextGarbled, parseCsvRows } from '@/lib/fileExtractor';
import { streamParseXlsxWorkbook } from '@/lib/registerParser';
import { syncUploadedFileMetadataToShop } from '@/lib/registerSync';
import { runScanOcrOnFile } from '@/lib/scanOcr';
import { DOC_CATEGORY_OPTIONS, type DocCategory, type FboShop, type StoredFile } from '@/lib/types';
import ModalPortal from '@/components/ui/ModalPortal';

export default function FilePreviewModal({
  file,
  shops,
  onClose,
}: {
  file: StoredFile;
  shops: FboShop[];
  onClose: () => void;
}) {
  const [objectUrl, setObjectUrl] = useState<string>('');
  const [assignedShopId, setAssignedShopId] = useState<string>(file.shopId || '');
  const [docCategory, setDocCategory] = useState<DocCategory>(file.docCategory);
  const [detectedDate, setDetectedDate] = useState<string>(file.extractedMeta.detectedDate || '');
  const [refNo, setRefNo] = useState<string>(file.extractedMeta.refNo || '');
  const [fssaiNo, setFssaiNo] = useState<string>(file.extractedMeta.fssaiNo || '');
  const [notes, setNotes] = useState<string>(file.notes || '');
  const [extractedText, setExtractedText] = useState<string>(file.extractedText || '');
  const [editingContent, setEditingContent] = useState(false);

  const [ocrBusy, setOcrBusy] = useState(false);
  const [savingMeta, setSavingMeta] = useState(false);
  const [ocrStatus, setOcrStatus] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Interactive Excel / CSV Viewer & Editor state
  const isImage = file.mimeType.startsWith('image/');
  const isPdf = file.fileExt === 'pdf' || file.mimeType === 'application/pdf';
  const isSpreadsheet = file.fileExt === 'xlsx' || file.fileExt === 'csv';
  const [loadedFileId, setLoadedFileId] = useState<string | null>(null);
  const sheetLoading = isSpreadsheet && loadedFileId !== file.id;
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [activeSheetName, setActiveSheetName] = useState<string>('');
  const [allSheets, setAllSheets] = useState<{ name: string; rows: string[][] }[]>([]);
  const [sheetSearch, setSheetSearch] = useState('');
  const [sheetDirty, setSheetDirty] = useState(false);
  const [savingSheet, setSavingSheet] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const url = URL.createObjectURL(file.blob);
    queueMicrotask(() => {
      if (!cancelled) setObjectUrl(url);
    });
    return () => {
      cancelled = true;
      URL.revokeObjectURL(url);
    };
  }, [file]);

  useEffect(() => {
    if (!isSpreadsheet) return;
    let cancelled = false;
    (async () => {
      try {
        if (file.fileExt === 'csv') {
          const text = await file.blob.text();
          const rows = parseCsvRows(text);
          if (!cancelled) {
            setAllSheets([{ name: 'CSV Sheet', rows }]);
            setSheetNames(['CSV Sheet']);
            setActiveSheetName('CSV Sheet');
          }
        } else {
          const buf = await file.blob.arrayBuffer();
          const parsed = await streamParseXlsxWorkbook(buf);
          if (!cancelled && parsed.length > 0) {
            setAllSheets(parsed);
            setSheetNames(parsed.map((s) => s.name));
            setActiveSheetName(parsed[0].name);
          }
        }
      } catch {
        // Fallback cleanly to extracted text / download
      } finally {
        if (!cancelled) setLoadedFileId(file.id);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [file, isSpreadsheet]);

  const currentSheetRows = useMemo(() => {
    return allSheets.find((s) => s.name === activeSheetName)?.rows || [];
  }, [allSheets, activeSheetName]);

  const visibleSheetIndices = useMemo(() => {
    if (currentSheetRows.length === 0) return [];
    const q = sheetSearch.trim().toLowerCase();
    const indices: number[] = [];
    for (let i = 1; i < currentSheetRows.length; i++) {
      if (!q || currentSheetRows[i].some((c) => c.toLowerCase().includes(q))) {
        indices.push(i);
      }
      if (indices.length >= 100) break;
    }
    return indices;
  }, [currentSheetRows, sheetSearch]);

  function handleCellChange(rowIdx: number, colIdx: number, value: string) {
    setAllSheets((prev) =>
      prev.map((s) => {
        if (s.name !== activeSheetName) return s;
        const nextRows = s.rows.map((r, rI) => {
          if (rI !== rowIdx) return r;
          const copy = [...r];
          while (copy.length <= colIdx) copy.push('');
          copy[colIdx] = value;
          return copy;
        });
        return { ...s, rows: nextRows };
      })
    );
    setSheetDirty(true);
  }

  async function handleSaveSpreadsheetBack() {
    if (!currentSheetRows.length) return;
    setSavingSheet(true);
    try {
      const nextBlob = await buildWorkbookBlobFromRows(activeSheetName || 'Sheet1', currentSheetRows);
      const nextText = currentSheetRows
        .slice(0, 350)
        .map((r) => r.filter(Boolean).join(' | '))
        .join('\n')
        .slice(0, 60000);
      await db.files.update(file.id, {
        blob: nextBlob,
        sizeBytes: nextBlob.size,
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        extractedText: nextText,
      });
      setExtractedText(nextText);
      setSheetDirty(false);
      setOcrStatus('Saved edited Excel workbook directly in your app Vault!');
    } finally {
      setSavingSheet(false);
    }
  }

  async function handleSaveDetailsAndSync() {
    setSavingMeta(true);
    try {
      await syncUploadedFileMetadataToShop({
        fileId: file.id,
        shopId: assignedShopId || null,
        docCategory,
        detectedDate: detectedDate || undefined,
        refNo: refNo.trim() || undefined,
        fssaiNo: fssaiNo.trim() || undefined,
        notes,
        extractedText,
      });
      setEditingContent(false);
      setOcrStatus('Saved document changes & synced Shop Folder dates + Alerts!');
    } finally {
      setSavingMeta(false);
    }
  }

  async function handleRunOcr() {
    setOcrBusy(true);
    setOcrStatus(null);
    try {
      const res = await runScanOcrOnFile(file.blob, file.fileName, file.mimeType, shops, 'eng+mar');
      if (!res.text) {
        setOcrStatus('OCR finished — no readable text found on this page.');
        return;
      }
      const nextShopId = assignedShopId || res.matchedShopId || '';
      setExtractedText(res.text);
      if (res.meta.detectedDate) setDetectedDate(res.meta.detectedDate);
      if (res.meta.refNo) setRefNo(res.meta.refNo);
      if (res.meta.fssaiNo) setFssaiNo(res.meta.fssaiNo);
      if (!assignedShopId && res.matchedShopId) {
        setAssignedShopId(res.matchedShopId);
      }
      await db.files.update(file.id, {
        extractedText: res.text,
        extractedMeta: res.meta,
        shopId: nextShopId || null,
        linkedEntityType: nextShopId ? 'shop' : 'inbox',
      });
      setOcrStatus(
        `Extracted ${res.text.length} searchable characters${res.matchedShopId ? ' & auto-matched shop' : ''}!`
      );
    } catch (err) {
      setOcrStatus(err instanceof Error ? err.message : 'OCR scan failed.');
    } finally {
      setOcrBusy(false);
    }
  }

  async function handleDelete() {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    await db.files.delete(file.id);
    onClose();
  }

  return (
    <ModalPortal
      onClose={onClose}
      zIndexClass="z-[60]"
      alignClass="items-end sm:items-center justify-center p-0 sm:p-4"
      ariaLabel={file.fileName}
    >
      <div className="w-full max-w-4xl bg-surface rounded-t-2xl sm:rounded-2xl border border-line overflow-hidden flex flex-col max-h-[92dvh] shadow-2xl">
        <div className="px-4 py-3 border-b border-line-subtle flex items-start justify-between gap-2 bg-surface-muted">
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-ink truncate">{file.fileName}</h3>
            <div className="text-[11px] text-ink-muted flex flex-wrap items-center gap-2 mt-0.5">
              <span>{DOC_CATEGORY_OPTIONS.find((o) => o.id === docCategory)?.label || docCategory}</span>
              <span>· {formatBytes(file.sizeBytes)}</span>
              <span>· {new Date(file.createdAt).toLocaleString('en-IN')}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-ink-muted hover:bg-surface cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto pane-scroll overscroll-contain p-4 space-y-3">
          {(file.sha256Hash || file.gpsLat !== undefined || fssaiNo || file.extractedMeta.sampleCode) && (
            <div className="flex flex-wrap gap-1.5 text-[11px]">
              {file.gpsLat !== undefined && file.gpsLng !== undefined && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-success-bg text-success-ink border border-success-border">
                  <MapPin className="w-3 h-3" />
                  GPS: {file.gpsLat}, {file.gpsLng}
                </span>
              )}
              {file.sha256Hash && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-surface-muted text-ink-secondary border border-line-subtle font-mono">
                  <ShieldCheck className="w-3 h-3 text-success-solid" />
                  SHA256: {file.sha256Hash.slice(0, 14)}...
                </span>
              )}
              {fssaiNo && (
                <span className="px-2 py-0.5 rounded-full bg-brand-soft text-brand-ink border border-brand-border font-mono">
                  FSSAI: {fssaiNo}
                </span>
              )}
              {file.extractedMeta.sampleCode && (
                <span className="px-2 py-0.5 rounded-full bg-info-bg text-info-ink border border-info-border font-mono">
                  Sample: {file.extractedMeta.sampleCode}
                </span>
              )}
            </div>
          )}

          {/* Editable Shop, Document Type, Date, Ref & Notes — Syncs directly to Shop Folder */}
          <div className="space-y-2 text-xs bg-surface-muted p-3 rounded-xl border border-line-subtle">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-ink-secondary">Assigned Shop:</span>
              <select
                value={assignedShopId}
                onChange={(e) => setAssignedShopId(e.target.value)}
                className="w-full sm:w-auto sm:flex-1 sm:min-w-[180px] px-2.5 py-1.5 rounded-lg border border-line bg-surface text-ink"
              >
                <option value="">Unfiled Inbox (Not linked to a shop)</option>
                {shops.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.shopName} {s.fssaiNo ? `(${s.fssaiNo})` : ''}
                  </option>
                ))}
              </select>
              <select
                value={docCategory}
                onChange={(e) => setDocCategory(e.target.value as DocCategory)}
                aria-label="Document Type"
                className="w-full sm:w-auto sm:min-w-[190px] max-w-full px-2.5 py-1.5 rounded-lg border border-line bg-surface text-ink"
              >
                {DOC_CATEGORY_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
              {(isImage || isPdf) && (
                <button
                  type="button"
                  disabled={ocrBusy}
                  onClick={handleRunOcr}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg font-semibold bg-surface border border-line text-ink hover:border-brand disabled:opacity-50 cursor-pointer shrink-0"
                >
                  {ocrBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ScanText className="w-3.5 h-3.5 text-brand" />}
                  {ocrBusy ? 'Scanning...' : 'Scan मराठी + Eng'}
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <label className="space-y-0.5">
                <span className="text-[10px] font-semibold text-ink-muted">Document / Visit Date</span>
                <input
                  type="date"
                  value={detectedDate}
                  onChange={(e) => setDetectedDate(e.target.value)}
                  className="w-full px-2 py-1 rounded-lg border border-line bg-surface text-ink text-xs"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[10px] font-semibold text-ink-muted">Ref / Inward No.</span>
                <input
                  type="text"
                  value={refNo}
                  onChange={(e) => setRefNo(e.target.value)}
                  placeholder="Optional ref..."
                  className="w-full px-2 py-1 rounded-lg border border-line bg-surface text-ink text-xs"
                />
              </label>
              <label className="space-y-0.5 sm:col-span-2">
                <span className="text-[10px] font-semibold text-ink-muted">Officer Note</span>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Add remark or compliance summary..."
                  className="w-full px-2 py-1 rounded-lg border border-line bg-surface text-ink text-xs"
                />
              </label>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                disabled={savingMeta}
                onClick={handleSaveDetailsAndSync}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-brand text-brand-fg hover:bg-brand-hover disabled:opacity-50 cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {savingMeta ? 'Saving & Syncing...' : 'Save Changes & Sync Shop Dates'}
              </button>
            </div>
          </div>

          {isPdf && isExtractedPdfTextGarbled(extractedText) && (
            <div className="p-2.5 rounded-xl bg-warning-bg border border-warning-border text-xs text-warning-ink flex flex-wrap items-center justify-between gap-2">
              <span>
                This Marathi PDF uses custom font encoding (garbled boxes in raw text). Tap{' '}
                <strong>Scan मराठी + Eng</strong> above to extract clean searchable Marathi &amp; English text!
              </span>
            </div>
          )}

          {ocrStatus && (
            <div className="p-2 rounded-xl bg-info-bg border border-info-border text-xs text-info-ink">
              {ocrStatus}
            </div>
          )}

          {/* Live Spreadsheet Viewer & Cell Editor (.xlsx / .csv) */}
          {isSpreadsheet && (
            <div className="rounded-xl border border-line bg-surface-muted/40 p-3 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4 text-brand" />
                  <span className="font-bold text-ink">Interactive Spreadsheet Editor</span>
                  {sheetNames.length > 1 && (
                    <select
                      value={activeSheetName}
                      onChange={(e) => setActiveSheetName(e.target.value)}
                      className="px-2 py-1 rounded-lg border border-line bg-surface text-ink text-[11px]"
                    >
                      {sheetNames.map((n) => (
                        <option key={n} value={n}>{n}</option>
                      ))}
                    </select>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <div className="relative">
                    <Search className="w-3 h-3 text-ink-muted absolute left-2 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={sheetSearch}
                      onChange={(e) => setSheetSearch(e.target.value)}
                      placeholder="Filter rows..."
                      className="pl-6 pr-2 py-1 rounded-lg border border-line bg-surface text-ink text-[11px] w-36"
                    />
                  </div>
                  {sheetDirty && (
                    <button
                      type="button"
                      disabled={savingSheet}
                      onClick={handleSaveSpreadsheetBack}
                      className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-brand text-brand-fg font-semibold cursor-pointer"
                    >
                      <Save className="w-3 h-3" />
                      {savingSheet ? 'Saving...' : 'Save Updated Excel'}
                    </button>
                  )}
                </div>
              </div>

              {sheetLoading ? (
                <div className="py-6 text-center text-ink-muted">Loading spreadsheet rows...</div>
              ) : currentSheetRows.length === 0 ? (
                <div className="py-4 text-center text-ink-muted">No tabular rows found in this file.</div>
              ) : (
                <div className="overflow-auto max-h-[42vh] rounded-lg border border-line bg-surface pane-scroll">
                  <table className="w-full border-collapse text-[11px]">
                    <thead className="sticky top-0 bg-surface-muted z-10">
                      <tr>
                        <th className="p-1.5 border border-line-subtle text-left text-ink-muted font-semibold">#</th>
                        {currentSheetRows[0].map((hdr, cIdx) => (
                          <th key={cIdx} className="p-1.5 border border-line-subtle text-left font-bold text-ink min-w-[110px]">
                            {hdr || `Col ${cIdx + 1}`}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {visibleSheetIndices.map((rIdx) => (
                        <tr key={rIdx} className="hover:bg-surface-muted/50">
                          <td className="p-1 border border-line-subtle text-ink-muted font-mono text-[10px]">{rIdx}</td>
                          {currentSheetRows[0].map((_, cIdx) => (
                            <td key={cIdx} className="p-0.5 border border-line-subtle">
                              <input
                                type="text"
                                value={currentSheetRows[rIdx]?.[cIdx] || ''}
                                onChange={(e) => handleCellChange(rIdx, cIdx, e.target.value)}
                                className="w-full px-1.5 py-1 bg-transparent text-ink focus:bg-surface-muted focus:outline-none rounded"
                              />
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="text-[10px] text-ink-muted">
                Showing up to 100 matching rows ({Math.max(0, currentSheetRows.length - 1)} total data rows). Edit any cell directly and click Save Updated Excel.
              </div>
            </div>
          )}

          {isImage && objectUrl && (
            <div className="rounded-xl overflow-hidden border border-line bg-sidebar flex justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={objectUrl} alt={file.fileName} className="max-h-[45vh] w-auto object-contain" />
            </div>
          )}

          {isPdf && objectUrl && (
            <iframe
              src={objectUrl}
              title={file.fileName}
              className="w-full h-[42vh] rounded-xl border border-line bg-surface-muted"
            />
          )}

          {/* Editable Document / Extracted Content */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-ink-secondary">
                Document Text / Notes (Searchable &amp; Editable)
              </span>
              <button
                type="button"
                onClick={() => setEditingContent((v) => !v)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-line bg-surface-muted text-ink hover:border-brand cursor-pointer text-[11px] font-semibold"
              >
                <Pencil className="w-3 h-3" />
                {editingContent ? 'Done Editing' : 'Edit Document Text'}
              </button>
            </div>
            {editingContent ? (
              <textarea
                rows={7}
                value={extractedText}
                onChange={(e) => setExtractedText(e.target.value)}
                placeholder="Type or update extracted text / compliance content (English or मराठी)..."
                className="w-full p-3 rounded-xl bg-surface-muted border border-brand text-xs font-sans leading-relaxed text-ink focus:outline-none"
              />
            ) : extractedText ? (
              <pre className="p-3 rounded-xl bg-surface-muted border border-line-subtle text-xs font-sans leading-relaxed text-ink-secondary whitespace-pre-wrap max-h-44 overflow-y-auto">
                {extractedText.slice(0, 6000)}
                {extractedText.length > 6000 ? '\n... [truncated — click Edit Document Text to view/edit]' : ''}
              </pre>
            ) : !isImage && !isPdf && !isSpreadsheet ? (
              <div className="p-5 text-center rounded-xl border border-dashed border-line text-xs text-ink-muted">
                No extracted text yet. Click <strong>Edit Document Text</strong> to add notes or tap Download / Share to open on your phone.
              </div>
            ) : null}
          </div>
        </div>

        <div className="px-4 py-3 border-t border-line-subtle bg-surface-muted flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleDelete}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
              confirmDelete
                ? 'bg-danger-solid text-white border-danger-solid'
                : 'bg-surface text-danger-ink border-line hover:bg-danger-bg'
            }`}
          >
            <Trash2 className="w-3.5 h-3.5" />
            {confirmDelete ? 'Tap Again to Delete' : 'Delete File'}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => downloadBlob(file.blob, file.fileName)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-surface border border-line text-ink hover:bg-canvas cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Download
            </button>
            <button
              type="button"
              onClick={() => shareOrDownloadFile(file.blob, file.fileName, file.fileName)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-brand text-brand-fg hover:bg-brand-hover cursor-pointer"
            >
              <Share2 className="w-3.5 h-3.5" />
              Share / Open
            </button>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
