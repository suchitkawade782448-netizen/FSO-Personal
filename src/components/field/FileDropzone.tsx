'use client';

import React, { useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { Camera, CheckCircle2, ChevronDown, ChevronUp, FileUp, Loader2, Pencil, Plus, ScanText, Sparkles, X } from 'lucide-react';
import ThemeSelect from '@/components/ui/ThemeSelect';
import { useFsoData } from '@/context/FsoDataContext';
import { db, formatBytes, todayISO, uid } from '@/lib/db';
import { prepareDroppedFiles, saveStagedFileToVault, type StagedDropItem } from '@/lib/fileActions';
import { isExtractedPdfTextGarbled } from '@/lib/fileExtractor';
import { detectWorkbookRegisterType } from '@/lib/importEngine/excelParser';
import { runScanOcrOnFile } from '@/lib/scanOcr';
import { sanitizeFssaiInput, validateFssaiOptional } from '@/lib/validation';
import { DOC_CATEGORY_OPTIONS, type DocCategory, type FboShop } from '@/lib/types';

const RegisterImportModal = dynamic(() => import('@/components/field/RegisterImportModal'), {
  ssr: false,
});

export default function FileDropzone({
  shops,
  presetShopId,
  compact = false,
  fillHeight = false,
  onSaved,
}: {
  shops: FboShop[];
  presetShopId?: string | null;
  compact?: boolean;
  fillHeight?: boolean;
  onSaved?: (count: number) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);

  const [dragging, setDragging] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [staged, setStaged] = useState<StagedDropItem[]>([]);
  const [savingAll, setSavingAll] = useState(false);
  const [quickShopTargetId, setQuickShopTargetId] = useState<string | null>(null);
  const [quickShopName, setQuickShopName] = useState('');
  const [quickShopLic, setQuickShopLic] = useState('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [ocrRunningId, setOcrRunningId] = useState<string | null>(null);
  const [expandedEditIds, setExpandedEditIds] = useState<Record<string, boolean>>({});
  const [pendingRegisterImport, setPendingRegisterImport] = useState<{
    file: File;
    fileName: string;
  } | null>(null);
  const { profile } = useFsoData();

  function toggleStagedEdit(tempId: string) {
    setExpandedEditIds((prev) => ({ ...prev, [tempId]: !prev[tempId] }));
  }

  async function handleFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setProcessing(true);
    setStatusMessage(null);
    try {
      const arr = Array.from(fileList);
      const nonRegisterFiles: File[] = [];
      for (const f of arr) {
        if (f.name.toLowerCase().endsWith('.xlsx')) {
          try {
            const buf = await f.arrayBuffer();
            const detected = await detectWorkbookRegisterType(f.name, buf);
            if (detected?.isRegisterMatch) {
              setPendingRegisterImport({ file: f, fileName: f.name });
              continue;
            }
          } catch {
            // Fall back to standard file staging if not a Zone Improvement Register
          }
        }
        nonRegisterFiles.push(f);
      }
      if (nonRegisterFiles.length > 0) {
        const items = await prepareDroppedFiles(nonRegisterFiles, shops, presetShopId);
        setStaged((prev) => [...prev, ...items]);
      }
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Could not read selected file(s).');
    } finally {
      setProcessing(false);
    }
  }

  function updateStagedItem(tempId: string, patch: Partial<StagedDropItem>) {
    setStaged((prev) => prev.map((it) => (it.tempId === tempId ? { ...it, ...patch } : it)));
  }

  function removeStagedItem(tempId: string) {
    setStaged((prev) => prev.filter((it) => it.tempId !== tempId));
  }

  async function handleRunStagedOcr(item: StagedDropItem) {
    setOcrRunningId(item.tempId);
    setStatusMessage(null);
    try {
      const res = await runScanOcrOnFile(item.blob, item.originalFile.name, item.mimeType, shops, 'eng+mar');
      if (!res.text) {
        setStatusMessage(`OCR ran on "${item.originalFile.name}", but no clear text was detected.`);
        return;
      }
      updateStagedItem(item.tempId, {
        extractedText: res.text,
        extractedMeta: res.meta,
        selectedShopId: item.selectedShopId || res.matchedShopId,
        pendingNewShopName:
          item.selectedShopId || res.matchedShopId
            ? item.pendingNewShopName
            : item.pendingNewShopName || res.meta.shopNameGuess || '',
        pendingNewShopFssai:
          item.selectedShopId || res.matchedShopId
            ? item.pendingNewShopFssai
            : item.pendingNewShopFssai || res.meta.fssaiNo || '',
        selectedCategory:
          item.selectedCategory === 'other' && res.meta.guessedCategory
            ? res.meta.guessedCategory
            : item.selectedCategory,
      });
      setStatusMessage(
        `OCR read ${res.text.length} chars from "${item.originalFile.name}"${res.matchedShopId ? ' & auto-matched shop' : ''}!`
      );
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'OCR scan failed.');
    } finally {
      setOcrRunningId(null);
    }
  }

  async function handleQuickCreateShop(tempId: string) {
    const cleanName = quickShopName.trim();
    if (!cleanName) {
      setStatusMessage('Enter a Shop Name before creating a quick folder.');
      return;
    }
    const fssaiErr = validateFssaiOptional(quickShopLic);
    if (fssaiErr) {
      setStatusMessage(fssaiErr);
      return;
    }
    const now = Date.now();
    try {
      const newShop: FboShop = {
        id: uid('shop'),
        shopName: cleanName,
        ownerName: '',
        fssaiNo: sanitizeFssaiInput(quickShopLic),
        phone: '',
        address: '',
        wardArea: '',
        category: 'General',
        noticeStatus: 'none',
        lastInspectedDate: todayISO(),
        createdAt: now,
        updatedAt: now,
      };
      await db.shops.put(newShop);
      updateStagedItem(tempId, { selectedShopId: newShop.id });
      setQuickShopTargetId(null);
      setQuickShopName('');
      setQuickShopLic('');
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Failed to create Shop Folder.');
    }
  }

  async function handleSaveAll() {
    if (staged.length === 0) return;
    for (const item of staged) {
      if (!item.selectedShopId && item.pendingNewShopFssai) {
        const fssaiErr = validateFssaiOptional(item.pendingNewShopFssai);
        if (fssaiErr) {
          setStatusMessage(`${item.originalFile.name}: ${fssaiErr}`);
          return;
        }
      }
    }
    setSavingAll(true);
    try {
      let answersTriggered = 0;
      let noticesTriggered = 0;
      let shopsAutoCreated = 0;
      for (const item of staged) {
        const hadNoShop = !item.selectedShopId;
        const saved = await saveStagedFileToVault(item);
        if (hadNoShop && saved.shopId) {
          shopsAutoCreated++;
        }
        if (saved.shopId && item.selectedCategory === 'fbo_answers') {
          answersTriggered++;
        } else if (saved.shopId && item.selectedCategory === 'notice_sec32') {
          noticesTriggered++;
        }
      }
      const savedCount = staged.length;
      setStaged([]);
      const notes: string[] = [`Saved ${savedCount} file(s)`];
      if (shopsAutoCreated > 0) notes.push(`created ${shopsAutoCreated} new Shop Folder(s)`);
      if (answersTriggered > 0) notes.push(`scheduled ${answersTriggered} Re-Inspection alert(s)`);
      else if (noticesTriggered > 0) notes.push(`tracked ${noticesTriggered} Sec 32 Notice deadline(s)`);
      setStatusMessage(`${notes.join(' · ')} cleanly!`);
      onSaved?.(savedCount);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Failed to save file(s) to Vault.');
    } finally {
      setSavingAll(false);
    }
  }

  const isHeroExpanded = Boolean(fillHeight && staged.length === 0);

  return (
    <div className={`${isHeroExpanded ? 'flex-1 min-h-0 flex flex-col gap-3' : 'space-y-3'} min-w-0`}>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          handleFiles(e.dataTransfer.files);
        }}
        className={`fso-card rounded-2xl border-2 border-dashed transition-all duration-200 ${
          dragging
            ? 'border-brand bg-surface-muted scale-[1.01] shadow-md'
            : 'border-line bg-surface hover:border-ink-muted'
        } ${
          isHeroExpanded
            ? 'flex-1 min-h-[250px] p-5 sm:p-6 flex flex-col items-center justify-center text-center gap-4'
            : compact
            ? 'p-4'
            : 'p-5'
        }`}
      >
        {isHeroExpanded ? (
          <>
            <div className="fso-float w-14 h-14 rounded-2xl bg-gradient-to-br from-brand to-brand-accent text-brand-fg shadow-sm flex items-center justify-center">
              <FileUp className="w-7 h-7" />
            </div>

            <div className="space-y-1.5 max-w-md">
              <h3 className="text-base font-bold text-ink">
                Upload Any Portal PDF, Excel, Word or Spot Photo
              </h3>
              <p className="text-xs text-ink-muted leading-relaxed">
                Drag &amp; drop files anywhere in this box or tap below. Automatically reads FSSAI No., Shop Name &amp; Marathi/English text and creates the folder &amp; alert.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                disabled={processing}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-action-dark text-action-dark-fg hover:bg-action-dark-hover hover:-translate-y-0.5 transition-all shadow-sm disabled:opacity-50 cursor-pointer"
              >
                {processing ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileUp className="w-4 h-4" />}
                {processing ? 'Reading...' : 'Pick PDF / Excel / Word'}
              </button>

              <button
                type="button"
                disabled={processing}
                onClick={() => cameraInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-gradient-to-r from-brand to-brand-accent text-brand-fg hover:-translate-y-0.5 transition-all shadow-xs disabled:opacity-50 cursor-pointer"
              >
                <Camera className="w-4 h-4" />
                Take / Pick Photo
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-1.5 text-[11px] text-ink-secondary pt-1">
              <span className="px-2.5 py-0.5 rounded-full bg-surface border border-line-subtle font-medium">
                1. Pick / Drop
              </span>
              <span className="text-ink-muted">&rarr;</span>
              <span className="px-2.5 py-0.5 rounded-full bg-surface border border-line-subtle font-medium">
                2. Auto-Reads Shop &amp; FSSAI
              </span>
              <span className="text-ink-muted">&rarr;</span>
              <span className="px-2.5 py-0.5 rounded-full bg-surface border border-line-subtle font-medium">
                3. Saved &amp; Alert Set
              </span>
            </div>
          </>
        ) : (
          <div className={`flex flex-col gap-3 ${compact ? '' : 'sm:flex-row sm:items-center justify-between'}`}>
            <div className="space-y-1.5 min-w-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="fso-float w-8 h-8 rounded-xl bg-brand-soft border border-brand-border flex items-center justify-center text-brand shrink-0">
                  <FileUp className="w-4 h-4" />
                </span>
                <h3 className="text-sm font-bold text-ink">
                  {presetShopId ? 'Add Files / Photos to This Shop Folder' : 'Upload Any Portal PDF, Excel, Word or Spot Photo'}
                </h3>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-ink-secondary">
                <span className="px-2 py-0.5 rounded-full bg-surface-muted border border-line-subtle font-medium">
                  1. Pick File / Photo
                </span>
                <span className="text-ink-muted">&rarr;</span>
                <span className="px-2 py-0.5 rounded-full bg-surface-muted border border-line-subtle font-medium">
                  2. Auto-Reads Shop &amp; FSSAI
                </span>
                <span className="text-ink-muted">&rarr;</span>
                <span className="px-2 py-0.5 rounded-full bg-surface-muted border border-line-subtle font-medium">
                  3. Saved &amp; Alert Set
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <button
                type="button"
                disabled={processing}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-action-dark text-action-dark-fg hover:bg-action-dark-hover disabled:opacity-50 cursor-pointer"
              >
                {processing ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileUp className="w-4 h-4" />}
                {processing ? 'Reading...' : 'Pick PDF / Excel / Word'}
              </button>

              <button
                type="button"
                disabled={processing}
                onClick={() => cameraInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-brand text-brand-fg hover:bg-brand-hover disabled:opacity-50 cursor-pointer"
              >
                <Camera className="w-4 h-4" />
                Take / Pick Photo
              </button>
            </div>
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".pdf,.xlsx,.xls,.csv,.docx,.doc,.jpg,.jpeg,.png,.webp,application/pdf,image/*"
          onChange={(e) => {
            handleFiles(e.target.files);
            e.target.value = '';
          }}
          className="hidden"
        />
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={(e) => {
            handleFiles(e.target.files);
            e.target.value = '';
          }}
          className="hidden"
        />
      </div>

      {statusMessage && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center justify-between gap-2 p-3 rounded-xl bg-success-bg border border-success-border text-xs text-success-ink"
        >
          <span className="inline-flex items-center gap-1.5 font-medium">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {statusMessage}
          </span>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="font-semibold hover:underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {staged.length > 0 && (
        <div className="rounded-2xl border border-brand-border bg-surface p-4 space-y-3 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-subtle pb-2">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-brand" />
              <h4 className="text-xs font-bold text-ink">
                Confirm &amp; File ({staged.length} ready)
              </h4>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setStaged([])}
                className="px-2.5 py-1 rounded-lg text-xs text-ink-secondary border border-line hover:bg-surface-muted cursor-pointer"
              >
                Clear
              </button>
              <button
                type="button"
                disabled={savingAll}
                onClick={handleSaveAll}
                className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-brand text-brand-fg hover:bg-brand-hover disabled:opacity-50 cursor-pointer"
              >
                {savingAll ? 'Saving...' : `Save All (${staged.length}) to Vault`}
              </button>
            </div>
          </div>

          <div className="space-y-2.5">
            {staged.map((item) => {
              const matchedShop = item.selectedShopId ? shops.find((s) => s.id === item.selectedShopId) : null;
              const targetShopLabel = presetShopId
                ? 'Current Shop Folder'
                : matchedShop
                ? matchedShop.shopName
                : item.pendingNewShopName?.trim()
                ? `+ New: ${item.pendingNewShopName.trim()}`
                : null;
              const categoryLabel =
                DOC_CATEGORY_OPTIONS.find((opt) => opt.id === item.selectedCategory)?.label || item.selectedCategory;
              const isExpanded = Boolean(expandedEditIds[item.tempId]) || !targetShopLabel;

              return (
              <div key={item.tempId} className="p-3 rounded-xl bg-surface-muted border border-line-subtle space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-ink truncate">{item.originalFile.name}</div>
                    {!isExpanded && targetShopLabel ? (
                      <div className="text-[11px] text-ink-secondary flex flex-wrap items-center gap-1.5 mt-0.5">
                        <span className="text-brand-ink font-semibold truncate max-w-[200px]">{targetShopLabel}</span>
                        <span className="text-ink-muted">·</span>
                        <span>{categoryLabel}</span>
                        <span className="text-ink-muted">· {formatBytes(item.sizeBytes)}</span>
                      </div>
                    ) : (
                      <div className="text-[11px] text-ink-muted flex flex-wrap gap-2 mt-0.5">
                        <span>{formatBytes(item.sizeBytes)}</span>
                        {item.extractedMeta.fssaiNo && (
                          <span className="text-brand-ink font-semibold">FSSAI: {item.extractedMeta.fssaiNo}</span>
                        )}
                        {item.extractedMeta.sampleCode && (
                          <span className="text-info-ink font-semibold">Sample: {item.extractedMeta.sampleCode}</span>
                        )}
                        {item.extractedMeta.detectedDate && (
                          <span>Date: {item.extractedMeta.detectedDate}</span>
                        )}
                        {item.sha256Hash && (
                          <span className="text-success-ink font-medium">GPS &amp; SHA-256 Stamped</span>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {targetShopLabel && (
                      <button
                        type="button"
                        onClick={() => toggleStagedEdit(item.tempId)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold bg-surface border border-line text-ink-secondary hover:text-ink hover:border-brand cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" />
                        <span>{isExpanded ? 'Done' : 'Edit'}</span>
                        {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                      </button>
                    )}
                    {isExpanded &&
                      (item.mimeType.startsWith('image/') ||
                        item.extractedText.trim().length < 25 ||
                        isExtractedPdfTextGarbled(item.extractedText)) && (
                      <button
                        type="button"
                        disabled={ocrRunningId === item.tempId}
                        onClick={() => handleRunStagedOcr(item)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold bg-surface border border-line text-ink hover:border-brand disabled:opacity-50 cursor-pointer"
                        title="Read English + Marathi text inside scanned PDF or photo using offline OCR"
                      >
                        {ocrRunningId === item.tempId ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <ScanText className="w-3 h-3 text-brand" />
                        )}
                        {ocrRunningId === item.tempId ? 'Scanning...' : 'Scan मराठी + Eng OCR'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => removeStagedItem(item.tempId)}
                      className="p-1 rounded-lg text-ink-muted hover:text-danger-ink cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {isExpanded && (
                  <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-ink-secondary">Assign to Shop</span>
                      {!presetShopId && (
                        <button
                          type="button"
                          onClick={() => {
                            setQuickShopTargetId(item.tempId);
                            setQuickShopName(item.extractedMeta.shopNameGuess || '');
                            setQuickShopLic(item.extractedMeta.fssaiNo || '');
                          }}
                          className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-brand hover:underline cursor-pointer"
                        >
                          <Plus className="w-3 h-3" /> Quick New Shop
                        </button>
                      )}
                    </div>
                    <ThemeSelect
                      size="md"
                      value={item.selectedShopId || ''}
                      disabled={Boolean(presetShopId)}
                      onChange={(val) => updateStagedItem(item.tempId, { selectedShopId: val || null })}
                      menuTitle="Select Shop / FBO"
                      searchable
                      searchPlaceholder="Search shop name or FSSAI..."
                      options={[
                        {
                          value: '',
                          label: item.pendingNewShopName?.trim()
                            ? `+ Auto-Create "${item.pendingNewShopName.trim()}" on Save`
                            : 'Unfiled Inbox (Or enter New Shop below)',
                        },
                        ...shops.map((s) => ({
                          value: s.id,
                          label: s.shopName,
                          description: s.fssaiNo ? `FSSAI: ${s.fssaiNo}` : s.wardArea || undefined,
                        })),
                      ]}
                    />
                  </div>

                  <div className="space-y-1">
                    <span className="font-semibold text-ink-secondary block">Document Type</span>
                    <ThemeSelect
                      size="md"
                      value={item.selectedCategory}
                      onChange={(val) => updateStagedItem(item.tempId, { selectedCategory: val as DocCategory })}
                      menuTitle="Document Type"
                      searchable
                      searchPlaceholder="Search document type..."
                      options={DOC_CATEGORY_OPTIONS.map((opt) => ({
                        value: opt.id,
                        label: opt.label,
                      }))}
                    />
                  </div>
                </div>

                {!presetShopId && !item.selectedShopId && quickShopTargetId !== item.tempId && (
                  <div className="p-2.5 rounded-xl bg-warning-bg/85 border border-warning-border space-y-2 text-xs">
                    <div className="text-[11px] font-semibold text-warning-ink">
                      Shop not found in Shop Folders yet — enter or confirm Shop Name below so its folder
                      {(item.selectedCategory === 'notice_sec32' || item.selectedCategory === 'fbo_answers')
                        ? ' & alert deadline'
                        : ''}{' '}
                      gets created automatically when you click Save:
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={item.pendingNewShopName || ''}
                        onChange={(e) => updateStagedItem(item.tempId, { pendingNewShopName: e.target.value })}
                        placeholder="Type Shop Name (e.g., Sai Bakery) — optional for Inbox"
                        className="px-2.5 py-1.5 rounded-lg border border-line bg-surface text-ink text-xs"
                      />
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={14}
                        value={item.pendingNewShopFssai || ''}
                        onChange={(e) => updateStagedItem(item.tempId, { pendingNewShopFssai: sanitizeFssaiInput(e.target.value) })}
                        placeholder="14-digit FSSAI No. (optional)"
                        className="px-2.5 py-1.5 rounded-lg border border-line bg-surface text-ink text-xs"
                      />
                    </div>
                  </div>
                )}

                {quickShopTargetId === item.tempId && (
                  <div className="p-2.5 rounded-lg bg-surface border border-brand-border grid grid-cols-1 sm:grid-cols-12 gap-2 text-xs">
                    <input
                      type="text"
                      value={quickShopName}
                      onChange={(e) => setQuickShopName(e.target.value)}
                      placeholder="New Shop Name *"
                      className="sm:col-span-5 px-2.5 py-1.5 rounded-lg border border-line bg-surface-muted text-ink"
                    />
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={14}
                      value={quickShopLic}
                      onChange={(e) => setQuickShopLic(sanitizeFssaiInput(e.target.value))}
                      placeholder="14-digit FSSAI No. (optional)"
                      className="sm:col-span-4 px-2.5 py-1.5 rounded-lg border border-line bg-surface-muted text-ink"
                    />
                    <div className="sm:col-span-3 flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleQuickCreateShop(item.tempId)}
                        className="flex-1 px-2.5 py-1.5 rounded-lg bg-brand text-brand-fg font-semibold cursor-pointer"
                      >
                        Create
                      </button>
                      <button
                        type="button"
                        onClick={() => setQuickShopTargetId(null)}
                        className="px-2 py-1.5 rounded-lg border border-line text-ink-muted cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                <input
                  type="text"
                  value={item.notes}
                  onChange={(e) => updateStagedItem(item.tempId, { notes: e.target.value })}
                  placeholder="Optional quick note (e.g., 'Shop owner replied on 10 Dec' or 'Batch #A4')..."
                  className="w-full px-2.5 py-1.5 rounded-lg border border-line bg-surface text-xs text-ink"
                />
                  </>
                )}
              </div>
              );
            })}
          </div>
        </div>
      )}

      {pendingRegisterImport && (
        <RegisterImportModal
          file={pendingRegisterImport.file}
          fileName={pendingRegisterImport.fileName}
          initialOfficerName={profile?.registerFsoName || profile?.name}
          onClose={() => setPendingRegisterImport(null)}
          onImported={(summary) => {
            setPendingRegisterImport(null);
            setStatusMessage(
              summary.selectedOfficer
                ? `Smart Sync complete (${summary.totalRows} rows): +${summary.createdInspections} inserted, ${summary.updatedInspections} updated under "${summary.selectedOfficer}". Shop Folders now filters automatically to "${summary.selectedOfficer}"!`
                : `Smart Sync complete (${summary.totalRows} rows): +${summary.createdInspections} inserted, ${summary.updatedInspections} updated. Blank-FSO firms remain flagged at the top of Shop Folders to assign anytime.`
            );
            onSaved?.(summary.totalRows);
          }}
        />
      )}
    </div>
  );
}
