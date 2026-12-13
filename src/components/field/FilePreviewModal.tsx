'use client';

import React, { useEffect, useState } from 'react';
import { Download, Loader2, MapPin, ScanText, Share2, ShieldCheck, Trash2, X } from 'lucide-react';
import { db, formatBytes } from '@/lib/db';
import { downloadBlob, shareOrDownloadFile } from '@/lib/caseExporter';
import { isExtractedPdfTextGarbled } from '@/lib/fileExtractor';
import { runScanOcrOnFile } from '@/lib/scanOcr';
import { DOC_CATEGORY_OPTIONS, type DocCategory, type FboShop, type StoredFile } from '@/lib/types';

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
  const [extractedText, setExtractedText] = useState<string>(file.extractedText || '');
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrStatus, setOcrStatus] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const isImage = file.mimeType.startsWith('image/');
  const isPdf = file.fileExt === 'pdf' || file.mimeType === 'application/pdf';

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

  async function handleAssignShop(newShopId: string) {
    setAssignedShopId(newShopId);
    await db.files.update(file.id, {
      shopId: newShopId || null,
      linkedEntityType: newShopId ? 'shop' : 'inbox',
    });
  }

  async function handleCategoryChange(nextCat: DocCategory) {
    setDocCategory(nextCat);
    await db.files.update(file.id, { docCategory: nextCat });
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
    <div className="fixed inset-0 z-50 bg-overlay flex items-center justify-center p-2 sm:p-4">
      <div className="w-full max-w-3xl bg-surface rounded-2xl border border-line overflow-hidden flex flex-col max-h-[92dvh]">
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

        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {(file.sha256Hash || file.gpsLat !== undefined || file.extractedMeta.fssaiNo || file.extractedMeta.sampleCode) && (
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
              {file.extractedMeta.fssaiNo && (
                <span className="px-2 py-0.5 rounded-full bg-brand-soft text-brand-ink border border-brand-border font-mono">
                  FSSAI: {file.extractedMeta.fssaiNo}
                </span>
              )}
              {file.extractedMeta.sampleCode && (
                <span className="px-2 py-0.5 rounded-full bg-info-bg text-info-ink border border-info-border font-mono">
                  Sample: {file.extractedMeta.sampleCode}
                </span>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 text-xs bg-surface-muted p-2.5 rounded-xl border border-line-subtle">
            <span className="font-semibold text-ink-secondary">Assigned Shop:</span>
            <select
              value={assignedShopId}
              onChange={(e) => handleAssignShop(e.target.value)}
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
              onChange={(e) => handleCategoryChange(e.target.value as DocCategory)}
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
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg font-semibold bg-brand text-brand-fg hover:bg-brand-hover disabled:opacity-50 cursor-pointer shrink-0"
              >
                {ocrBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ScanText className="w-3.5 h-3.5" />}
                {ocrBusy ? 'Scanning (मराठी + Eng)...' : 'Scan मराठी + Eng (OCR)'}
              </button>
            )}
          </div>

          {isPdf && isExtractedPdfTextGarbled(extractedText) && (
            <div className="p-2.5 rounded-xl bg-warning-bg border border-warning-border text-xs text-warning-ink flex flex-wrap items-center justify-between gap-2">
              <span>
                This Marathi PDF uses custom font encoding (garbled boxes in raw text). Tap{' '}
                <strong>Scan मराठी + Eng (OCR)</strong> above to extract clean searchable Marathi &amp; English text!
              </span>
            </div>
          )}

          {ocrStatus && (
            <div className="p-2 rounded-xl bg-info-bg border border-info-border text-xs text-info-ink">
              {ocrStatus}
            </div>
          )}

          {file.notes && (
            <div className="p-2.5 rounded-xl bg-warning-bg border border-warning-border text-xs text-warning-ink">
              <strong>Note:</strong> {file.notes}
            </div>
          )}

          {isImage && objectUrl && (
            <div className="rounded-xl overflow-hidden border border-line bg-sidebar flex justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={objectUrl} alt={file.fileName} className="max-h-[55vh] w-auto object-contain" />
            </div>
          )}

          {isPdf && objectUrl && (
            <iframe
              src={objectUrl}
              title={file.fileName}
              className="w-full h-[48vh] rounded-xl border border-line bg-surface-muted"
            />
          )}

          {extractedText && (
            <div className="space-y-1">
              <div className="text-xs font-semibold text-ink-secondary">Extracted Searchable Text:</div>
              <pre className="p-3 rounded-xl bg-surface-muted border border-line-subtle text-xs font-sans leading-relaxed text-ink-secondary whitespace-pre-wrap max-h-52 overflow-y-auto">
                {extractedText.slice(0, 6000)}
                {extractedText.length > 6000 ? '\n... [truncated in preview]' : ''}
              </pre>
            </div>
          )}

          {!isImage && !isPdf && !extractedText && (
            <div className="p-6 text-center rounded-xl border border-dashed border-line text-xs text-ink-muted">
              Preview not available for .{file.fileExt} files. Tap Download / Share to open in Excel/Word on your device.
            </div>
          )}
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
    </div>
  );
}
