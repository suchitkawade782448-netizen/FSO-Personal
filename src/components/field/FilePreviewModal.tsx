'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  FileText,
  Loader2,
  MapPin,
  Pencil,
  Save,
  ScanText,
  Search,
  Share2,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import ModalPortal from '@/components/ui/ModalPortal';
import ThemeSelect from '@/components/ui/ThemeSelect';
import { useAutoResetConfirm } from '@/hooks/useAutoResetConfirm';
import { downloadBlob, shareOrDownloadFile } from '@/lib/caseExporter';
import { db, formatBytes, getFileBlob } from '@/lib/db';
import { buildWorkbookBlobFromRows } from '@/lib/excelEngine';
import { isExtractedPdfTextGarbled, parseCsvRows } from '@/lib/fileExtractor';
import { streamParseXlsxWorkbook } from '@/lib/registerParser';
import { syncUploadedFileMetadataToShop } from '@/lib/registerSync';
import { renderPdfPreviewPages, runScanOcrOnFile } from '@/lib/scanOcr';
import { DOC_CATEGORY_OPTIONS, type DocCategory, type FboShop, type StoredFileMeta } from '@/lib/types';

interface FilePreviewModalProps {
  file: StoredFileMeta;
  shops: FboShop[];
  files?: StoredFileMeta[];
  onSelectFile?: (file: StoredFileMeta) => void;
  onClose: () => void;
}

export default function FilePreviewModal({
  file,
  shops,
  files,
  onSelectFile,
  onClose,
}: FilePreviewModalProps) {
  return (
    <ModalPortal
      onClose={onClose}
      zIndexClass="z-[60]"
      alignClass="items-end sm:items-center justify-center p-0 sm:p-4"
      ariaLabel={file.fileName}
    >
      <FilePreviewBody
        key={file.id}
        file={file}
        shops={shops}
        files={files}
        onSelectFile={onSelectFile}
        onClose={onClose}
      />
    </ModalPortal>
  );
}

function FilePreviewBody({
  file,
  shops,
  files,
  onSelectFile,
  onClose,
}: FilePreviewModalProps) {
  const [resolvedBlob, setResolvedBlob] = useState<Blob | null>(() => file.blob || null);
  const [objectUrl, setObjectUrl] = useState<string>('');
  const [assignedShopId, setAssignedShopId] = useState<string>(file.shopId || '');
  const [docCategory, setDocCategory] = useState<DocCategory>(file.docCategory);
  const [detectedDate, setDetectedDate] = useState<string>(file.extractedMeta.detectedDate || '');
  const [refNo, setRefNo] = useState<string>(file.extractedMeta.refNo || '');
  const [fssaiNo] = useState<string>(file.extractedMeta.fssaiNo || '');
  const [notes, setNotes] = useState<string>(file.notes || '');
  const [extractedText, setExtractedText] = useState<string>(file.extractedText || '');
  const [editingContent, setEditingContent] = useState(false);
  const [activeTab, setActiveTab] = useState<'preview' | 'info'>('preview');
  const [zoomPct, setZoomPct] = useState<100 | 140 | 185>(100);

  const [ocrBusy, setOcrBusy] = useState(false);
  const [savingMeta, setSavingMeta] = useState(false);
  const [ocrStatus, setOcrStatus] = useState<string | null>(null);
  const { armedId: confirmDeleteId, arm: armDelete, reset: resetDelete } = useAutoResetConfirm();
  const confirmDelete = confirmDeleteId === file.id;

  const isImage = file.mimeType.startsWith('image/');
  const isPdf = file.fileExt === 'pdf' || file.mimeType === 'application/pdf';
  const isSpreadsheet = file.fileExt === 'xlsx' || file.fileExt === 'csv';

  // PDF multi-page canvas renderer (works reliably on Android Chrome & iOS Safari)
  const [pdfMaxPages, setPdfMaxPages] = useState(12);
  const [pdfLoadedKey, setPdfLoadedKey] = useState<string | null>(null);
  const [pdfPageUrls, setPdfPageUrls] = useState<string[]>([]);
  const [pdfTotalPages, setPdfTotalPages] = useState(0);
  const [pdfRenderError, setPdfRenderError] = useState(false);
  const pdfLoading = isPdf && pdfLoadedKey !== `${file.id}:${pdfMaxPages}`;

  // Interactive Excel / CSV Viewer & Editor state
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
    let activeUrl = '';

    const loadAndUrl = async () => {
      const blob = file.blob || (await getFileBlob(file.id));
      if (!blob || cancelled) return;
      setResolvedBlob(blob);
      activeUrl = URL.createObjectURL(blob);
      setObjectUrl(activeUrl);
    };

    loadAndUrl().catch(() => {});
    return () => {
      cancelled = true;
      if (activeUrl) URL.revokeObjectURL(activeUrl);
    };
  }, [file.id, file.blob]);

  useEffect(() => {
    if (!isPdf || !resolvedBlob) return;
    let cancelled = false;
    const renderKey = `${file.id}:${pdfMaxPages}`;
    (async () => {
      try {
        const res = await renderPdfPreviewPages(resolvedBlob, {
          maxPages: pdfMaxPages,
          scale: 1.65,
        });
        if (!cancelled) {
          setPdfPageUrls(res.pageUrls);
          setPdfTotalPages(res.totalPages);
          setPdfRenderError(false);
        }
      } catch {
        if (!cancelled) {
          setPdfRenderError(true);
        }
      } finally {
        if (!cancelled) {
          setPdfLoadedKey(renderKey);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [file.id, resolvedBlob, isPdf, pdfMaxPages]);

  useEffect(() => {
    if (!isSpreadsheet || !resolvedBlob) return;
    let cancelled = false;
    (async () => {
      try {
        if (file.fileExt === 'csv') {
          const text = await resolvedBlob.text();
          const rows = parseCsvRows(text);
          if (!cancelled) {
            setAllSheets([{ name: 'CSV Sheet', rows }]);
            setSheetNames(['CSV Sheet']);
            setActiveSheetName('CSV Sheet');
          }
        } else {
          const buf = await resolvedBlob.arrayBuffer();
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
  }, [file.id, file.fileExt, resolvedBlob, isSpreadsheet]);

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

  const galleryIndex = useMemo(() => {
    if (!files || files.length === 0) return -1;
    return files.findIndex((f) => f.id === file.id);
  }, [files, file.id]);

  const canFlipPrev = Boolean(files && onSelectFile && galleryIndex > 0);
  const canFlipNext = Boolean(files && onSelectFile && galleryIndex >= 0 && galleryIndex < files.length - 1);

  const categoryShortLabel =
    DOC_CATEGORY_OPTIONS.find((o) => o.id === docCategory)?.label.split('(')[0].trim() || docCategory;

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
      setResolvedBlob(nextBlob);
      setExtractedText(nextText);
      setSheetDirty(false);
      setOcrStatus('Saved edited Excel workbook directly in your app Vault!');
    } catch (err) {
      setOcrStatus(err instanceof Error ? err.message : 'Failed to save Excel workbook.');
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
    } catch (err) {
      setOcrStatus(err instanceof Error ? err.message : 'Failed to save document metadata.');
    } finally {
      setSavingMeta(false);
    }
  }

  async function handleExportAction(mode: 'download' | 'share') {
    const blob = resolvedBlob || (await getFileBlob(file.id));
    if (!blob) {
      setOcrStatus('File binary not found in local storage.');
      return;
    }
    if (mode === 'download') {
      downloadBlob(blob, file.fileName);
    } else {
      await shareOrDownloadFile(blob, file.fileName, file.fileName);
    }
  }

  async function handleRunOcr() {
    setOcrBusy(true);
    setOcrStatus(null);
    try {
      const blob = resolvedBlob || (await getFileBlob(file.id));
      if (!blob) {
        setOcrStatus('File content could not be loaded for OCR.');
        return;
      }
      const res = await runScanOcrOnFile(blob, file.fileName, file.mimeType, shops, 'eng+mar');
      if (!res.text) {
        setOcrStatus('OCR finished — no readable text found on this page.');
        return;
      }
      const nextShopId = assignedShopId || res.matchedShopId || '';
      setExtractedText(res.text);
      if (res.meta.detectedDate) setDetectedDate(res.meta.detectedDate);
      if (res.meta.refNo) setRefNo(res.meta.refNo);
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
      armDelete(file.id);
      return;
    }
    resetDelete();
    await db.files.delete(file.id);
    onClose();
  }

  function cycleZoom(dir: 1 | -1) {
    const steps: (100 | 140 | 185)[] = [100, 140, 185];
    const idx = steps.indexOf(zoomPct);
    const next = steps[Math.max(0, Math.min(steps.length - 1, idx + dir))];
    setZoomPct(next);
  }

  return (
    <div className="w-full max-w-4xl bg-surface rounded-none sm:rounded-2xl border-0 sm:border border-line overflow-hidden flex flex-col h-[100dvh] sm:h-auto sm:max-h-[92dvh] shadow-2xl">
      {/* Pinned Top Header with Prev/Next Gallery Controls */}
      <div className="shrink-0 px-3.5 sm:px-4 py-2.5 sm:py-3 border-b border-line-subtle flex items-center justify-between gap-2 bg-surface-muted">
        <div className="min-w-0 flex-1">
          <h3 className="text-xs sm:text-sm font-bold text-ink truncate">{file.fileName}</h3>
          <div className="text-[10px] sm:text-[11px] text-ink-muted flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
            <span className="font-semibold text-brand-ink">{categoryShortLabel}</span>
            <span>· {formatBytes(file.sizeBytes)}</span>
            {detectedDate && <span>· {detectedDate}</span>}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {files && files.length > 1 && onSelectFile && galleryIndex >= 0 && (
            <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-surface border border-line mr-1">
              <button
                type="button"
                disabled={!canFlipPrev}
                onClick={() => canFlipPrev && onSelectFile(files[galleryIndex - 1])}
                aria-label="Previous document"
                className="p-1 rounded hover:bg-surface-muted disabled:opacity-35 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4 text-ink" />
              </button>
              <span className="px-1.5 text-[10px] font-bold text-ink-secondary tabular-nums">
                {galleryIndex + 1}/{files.length}
              </span>
              <button
                type="button"
                disabled={!canFlipNext}
                onClick={() => canFlipNext && onSelectFile(files[galleryIndex + 1])}
                aria-label="Next document"
                className="p-1 rounded hover:bg-surface-muted disabled:opacity-35 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4 text-ink" />
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Document Preview"
            className="p-1.5 rounded-lg text-ink-muted hover:text-ink hover:bg-surface cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Pinned 2-Tab Bar: Preview | Info & Text */}
      <div className="shrink-0 px-3 sm:px-4 py-1.5 border-b border-line-subtle bg-surface flex items-center justify-between gap-2">
        <div
          className="grid grid-cols-2 sm:inline-flex gap-1 p-0.5 rounded-xl bg-surface-muted border border-line-subtle w-full sm:w-auto"
          role="tablist"
          aria-label="File Preview Tabs"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'preview'}
            onClick={() => setActiveTab('preview')}
            className={`inline-flex items-center justify-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              activeTab === 'preview'
                ? 'bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs'
                : 'text-ink-secondary hover:text-ink'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            Preview
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'info'}
            onClick={() => setActiveTab('info')}
            className={`inline-flex items-center justify-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              activeTab === 'info'
                ? 'bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs'
                : 'text-ink-secondary hover:text-ink'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Info &amp; Text
            {!assignedShopId && (
              <span
                className="w-1.5 h-1.5 rounded-full bg-amber-400"
                title="Not yet linked to a shop"
              />
            )}
          </button>
        </div>
      </div>

      {/* Scrollable Body — Full-height single scroll area on mobile */}
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden pane-scroll overscroll-contain p-3 sm:p-4 space-y-3">
        {ocrStatus && (
          <div className="p-2 rounded-xl bg-info-bg border border-info-border text-xs text-info-ink">
            {ocrStatus}
          </div>
        )}

        {activeTab === 'preview' && (
          <div className="space-y-3">
            {/* Visual Preview Area: Image / Multi-Page PDF / Spreadsheet */}
            {isImage && objectUrl && (
              <div className="rounded-xl overflow-hidden border border-line bg-surface-muted/50">
                <div className="px-2.5 py-1.5 border-b border-line-subtle bg-surface-muted flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-ink-secondary">Photo Preview</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={zoomPct === 100}
                      onClick={() => cycleZoom(-1)}
                      aria-label="Zoom out"
                      className="p-1 rounded border border-line bg-surface disabled:opacity-40 cursor-pointer"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <span className="px-1.5 font-mono text-[10px] text-ink-secondary">{zoomPct}%</span>
                    <button
                      type="button"
                      disabled={zoomPct === 185}
                      onClick={() => cycleZoom(1)}
                      aria-label="Zoom in"
                      className="p-1 rounded border border-line bg-surface disabled:opacity-40 cursor-pointer"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div className="overflow-auto sm:max-h-[60vh] bg-sidebar/40 p-2 flex justify-center">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={objectUrl}
                    alt={file.fileName}
                    style={{ width: zoomPct === 100 ? 'auto' : `${zoomPct}%`, maxWidth: zoomPct === 100 ? '100%' : 'none' }}
                    className="sm:max-h-[56vh] object-contain rounded-lg"
                  />
                </div>
              </div>
            )}

            {isPdf && (
              <div className="rounded-xl overflow-hidden border border-line bg-surface-muted/40">
                <div className="px-2.5 py-1.5 border-b border-line-subtle bg-surface-muted flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="font-semibold text-ink flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-brand" />
                    {pdfLoading
                      ? 'Rendering PDF pages...'
                      : pdfTotalPages > 0
                        ? `PDF Document · ${pdfTotalPages} Page${pdfTotalPages === 1 ? '' : 's'}`
                        : 'PDF Document'}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {(isImage || isPdf) && (
                      <button
                        type="button"
                        disabled={ocrBusy}
                        onClick={handleRunOcr}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg font-semibold bg-surface border border-line text-ink hover:border-brand disabled:opacity-50 cursor-pointer text-[10px]"
                      >
                        {ocrBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <ScanText className="w-3 h-3 text-brand" />}
                        {ocrBusy ? 'Scanning...' : 'Scan मराठी/Eng'}
                      </button>
                    )}
                    {!pdfLoading && pdfPageUrls.length > 0 && (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          disabled={zoomPct === 100}
                          onClick={() => cycleZoom(-1)}
                          aria-label="Zoom out PDF"
                          className="p-1 rounded border border-line bg-surface disabled:opacity-40 cursor-pointer"
                        >
                          <ZoomOut className="w-3.5 h-3.5" />
                        </button>
                        <span className="px-1 font-mono text-[10px] text-ink-secondary">{zoomPct}%</span>
                        <button
                          type="button"
                          disabled={zoomPct === 185}
                          onClick={() => cycleZoom(1)}
                          aria-label="Zoom in PDF"
                          className="p-1 rounded border border-line bg-surface disabled:opacity-40 cursor-pointer"
                        >
                          <ZoomIn className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {pdfLoading ? (
                  <div className="py-10 px-4 text-center text-xs text-ink-muted space-y-2">
                    <Loader2 className="w-6 h-6 animate-spin text-brand mx-auto" />
                    <div>Rendering PDF pages for clear mobile viewing...</div>
                  </div>
                ) : pdfRenderError || pdfPageUrls.length === 0 ? (
                  <div className="p-5 text-center space-y-2.5 text-xs text-ink-muted">
                    <div>Preview unavailable inline for this PDF encoding.</div>
                    <button
                      type="button"
                      onClick={() => handleExportAction('share')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-brand text-brand-fg cursor-pointer"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      Open in Phone PDF Viewer
                    </button>
                  </div>
                ) : (
                  <div className="overflow-auto sm:max-h-[58vh] p-2 sm:p-3 space-y-3 bg-canvas/60 pane-scroll">
                    {pdfPageUrls.map((url, idx) => (
                      <div key={idx} className="space-y-1 flex flex-col items-center">
                        <span className="text-[10px] font-semibold text-ink-muted">
                          Page {idx + 1} of {pdfTotalPages}
                        </span>
                        <div className="overflow-x-auto max-w-full rounded-lg border border-line bg-white shadow-xs">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={url}
                            alt={`${file.fileName} — Page ${idx + 1}`}
                            style={{
                              width: zoomPct === 100 ? '100%' : `${zoomPct}%`,
                              maxWidth: zoomPct === 100 ? '100%' : 'none',
                            }}
                            className="block h-auto"
                          />
                        </div>
                      </div>
                    ))}
                    {pdfTotalPages > pdfPageUrls.length && (
                      <div className="text-center pt-1 pb-2">
                        <button
                          type="button"
                          onClick={() => setPdfMaxPages(pdfTotalPages)}
                          className="px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-surface border border-line text-ink hover:border-brand cursor-pointer"
                        >
                          Load Remaining {pdfTotalPages - pdfPageUrls.length} Page(s)
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Interactive Spreadsheet Viewer & Cell Editor (.xlsx / .csv) */}
            {isSpreadsheet && (
              <div className="rounded-xl border border-line bg-surface-muted/40 p-3 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <FileSpreadsheet className="w-4 h-4 text-brand" />
                    <span className="font-bold text-ink">Interactive Spreadsheet Editor</span>
                    {sheetNames.length > 1 && (
                      <ThemeSelect
                        size="xs"
                        ariaLabel="Select worksheet tab"
                        menuTitle="Select Worksheet"
                        value={activeSheetName}
                        onChange={(val) => setActiveSheetName(val)}
                        className="min-w-[120px]"
                        options={sheetNames.map((n) => ({ value: n, label: n }))}
                      />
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
                  <div className="overflow-auto sm:max-h-[48vh] rounded-lg border border-line bg-surface pane-scroll">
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

            {isPdf && isExtractedPdfTextGarbled(extractedText) && (
              <div className="p-2.5 rounded-xl bg-warning-bg border border-warning-border text-xs text-warning-ink flex flex-wrap items-center justify-between gap-2">
                <span>
                  Raw PDF text uses custom Marathi font encoding — the visual pages above are accurate, and tapping{' '}
                  <strong>Scan मराठी/Eng</strong> extracts searchable Marathi text.
                </span>
              </div>
            )}

            {/* Word / TXT primary text view right inside Preview */}
            {!isImage && !isPdf && !isSpreadsheet && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-ink-secondary">
                    Document Content (Searchable &amp; Editable)
                  </span>
                  <button
                    type="button"
                    onClick={() => setEditingContent((v) => !v)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-line bg-surface-muted text-ink hover:border-brand cursor-pointer text-[11px] font-semibold"
                  >
                    <Pencil className="w-3 h-3" />
                    {editingContent ? 'Done Editing' : 'Edit Text'}
                  </button>
                </div>
                {editingContent ? (
                  <div className="space-y-2">
                    <textarea
                      rows={10}
                      value={extractedText}
                      onChange={(e) => setExtractedText(e.target.value)}
                      placeholder="Type or update extracted text / compliance content (English or मराठी)..."
                      className="w-full p-3 rounded-xl bg-surface-muted border border-brand text-xs font-sans leading-relaxed text-ink focus:outline-none"
                    />
                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={savingMeta}
                        onClick={handleSaveDetailsAndSync}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-brand text-brand-fg hover:bg-brand-hover disabled:opacity-50 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {savingMeta ? 'Saving...' : 'Save Document Text'}
                      </button>
                    </div>
                  </div>
                ) : extractedText ? (
                  <pre className="p-3 rounded-xl bg-surface-muted border border-line-subtle text-xs font-sans leading-relaxed text-ink whitespace-pre-wrap overflow-y-auto sm:max-h-[52vh]">
                    {extractedText.slice(0, 6000)}
                    {extractedText.length > 6000 ? '\n... [truncated — tap Edit Text to view/edit all]' : ''}
                  </pre>
                ) : (
                  <div className="p-5 text-center rounded-xl border border-dashed border-line text-xs text-ink-muted">
                    No extracted text preview available for this document. Tap <strong>Share / Open</strong> below to view in Word / Drive on your phone, or tap <strong>Edit Text</strong> to add notes.
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {activeTab === 'info' && (
          <div className="space-y-3">
            {/* Shop Assignment, Metadata & Forensic Stamps */}
            <div className="rounded-xl border border-line-subtle bg-surface-muted/70 p-3 space-y-2.5 text-xs">
              <div className="font-semibold text-ink flex items-center gap-1.5">
                <SlidersHorizontal className="w-3.5 h-3.5 text-brand shrink-0" />
                <span>Shop Assignment, Type, Date, Ref &amp; Evidence Stamps</span>
              </div>

              {(file.sha256Hash || file.gpsLat !== undefined || fssaiNo || file.extractedMeta.sampleCode) && (
                <div className="flex flex-wrap gap-1.5 text-[11px]">
                  {file.gpsLat !== undefined && file.gpsLng !== undefined && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-success-bg text-success-ink border border-success-border">
                      <MapPin className="w-3 h-3" />
                      GPS: {file.gpsLat}, {file.gpsLng}
                    </span>
                  )}
                  {file.sha256Hash && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-surface text-ink-secondary border border-line-subtle font-mono">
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

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="space-y-0.5">
                  <span className="text-[10px] font-semibold text-ink-muted block">Assigned Shop</span>
                  <ThemeSelect
                    size="sm"
                    ariaLabel="Assigned Shop"
                    menuTitle="Assign Shop Folder"
                    searchable
                    searchPlaceholder="Search shop name or FSSAI..."
                    value={assignedShopId}
                    onChange={(val) => setAssignedShopId(val)}
                    options={[
                      { value: '', label: 'Unfiled Inbox (Not linked to a shop)' },
                      ...shops.map((s) => ({
                        value: s.id,
                        label: s.shopName,
                        description: s.fssaiNo ? `FSSAI: ${s.fssaiNo}` : s.wardArea || undefined,
                      })),
                    ]}
                  />
                </div>

                <div className="space-y-0.5">
                  <span className="text-[10px] font-semibold text-ink-muted block">Document Type</span>
                  <ThemeSelect
                    size="sm"
                    ariaLabel="Document Type"
                    menuTitle="Document Type"
                    searchable
                    value={docCategory}
                    onChange={(val) => setDocCategory(val as DocCategory)}
                    options={DOC_CATEGORY_OPTIONS.map((opt) => ({
                      value: opt.id,
                      label: opt.label,
                    }))}
                  />
                </div>

                <label className="space-y-0.5">
                  <span className="text-[10px] font-semibold text-ink-muted">Document / Visit Date</span>
                  <input
                    type="date"
                    value={detectedDate}
                    onChange={(e) => setDetectedDate(e.target.value)}
                    className="w-full px-2 py-1.5 rounded-lg border border-line bg-surface text-ink text-xs"
                  />
                </label>

                <label className="space-y-0.5">
                  <span className="text-[10px] font-semibold text-ink-muted">Ref / Inward No.</span>
                  <input
                    type="text"
                    value={refNo}
                    onChange={(e) => setRefNo(e.target.value)}
                    placeholder="Optional ref..."
                    className="w-full px-2 py-1.5 rounded-lg border border-line bg-surface text-ink text-xs"
                  />
                </label>

                <label className="space-y-0.5 sm:col-span-2">
                  <span className="text-[10px] font-semibold text-ink-muted">Officer Note</span>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Add remark or compliance summary..."
                    className="w-full px-2 py-1.5 rounded-lg border border-line bg-surface text-ink text-xs"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2">
                {(isImage || isPdf) && (
                  <button
                    type="button"
                    disabled={ocrBusy}
                    onClick={handleRunOcr}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg font-semibold bg-surface border border-line text-ink hover:border-brand disabled:opacity-50 cursor-pointer"
                  >
                    {ocrBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ScanText className="w-3.5 h-3.5 text-brand" />}
                    {ocrBusy ? 'Scanning...' : 'Scan मराठी + Eng'}
                  </button>
                )}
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

            {/* Extracted / Editable Text inside Info Tab */}
            {(isImage || isPdf || isSpreadsheet || Boolean(extractedText) || editingContent) && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-ink-secondary">
                    Extracted Text / Notes (Searchable &amp; Editable)
                  </span>
                  <button
                    type="button"
                    onClick={() => setEditingContent((v) => !v)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-line bg-surface-muted text-ink hover:border-brand cursor-pointer text-[11px] font-semibold"
                  >
                    <Pencil className="w-3 h-3" />
                    {editingContent ? 'Done Editing' : 'Edit Text'}
                  </button>
                </div>
                {editingContent ? (
                  <div className="space-y-2">
                    <textarea
                      rows={8}
                      value={extractedText}
                      onChange={(e) => setExtractedText(e.target.value)}
                      placeholder="Type or update extracted text / compliance content (English or मराठी)..."
                      className="w-full p-3 rounded-xl bg-surface-muted border border-brand text-xs font-sans leading-relaxed text-ink focus:outline-none"
                    />
                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={savingMeta}
                        onClick={handleSaveDetailsAndSync}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-brand text-brand-fg hover:bg-brand-hover disabled:opacity-50 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {savingMeta ? 'Saving...' : 'Save Document Text'}
                      </button>
                    </div>
                  </div>
                ) : extractedText ? (
                  <pre className="p-3 rounded-xl bg-surface-muted border border-line-subtle text-xs font-sans leading-relaxed text-ink-secondary whitespace-pre-wrap overflow-y-auto sm:max-h-[40vh]">
                    {extractedText.slice(0, 6000)}
                    {extractedText.length > 6000 ? '\n... [truncated — tap Edit Text to view/edit all]' : ''}
                  </pre>
                ) : (
                  <div className="p-4 text-center rounded-xl border border-dashed border-line text-xs text-ink-muted">
                    No extracted text yet. Tap <strong>Scan मराठी + Eng</strong> above or <strong>Edit Text</strong> to add notes.
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Pinned Bottom Action Bar */}
      <div className="shrink-0 px-3.5 sm:px-4 py-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-line-subtle bg-surface-muted flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={handleDelete}
          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
            confirmDelete
              ? 'bg-danger-solid text-white border-danger-solid'
              : 'bg-surface border-line text-danger-ink hover:bg-danger-bg'
          }`}
        >
          <Trash2 className="w-3.5 h-3.5" />
          {confirmDelete ? 'Confirm Delete' : 'Delete'}
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => handleExportAction('download')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-surface border border-line text-ink hover:bg-canvas cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Download
          </button>
          <button
            type="button"
            onClick={() => handleExportAction('share')}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-brand text-brand-fg hover:bg-brand-hover cursor-pointer"
          >
            <Share2 className="w-3.5 h-3.5" />
            Share / Open
          </button>
        </div>
      </div>
    </div>
  );
}
