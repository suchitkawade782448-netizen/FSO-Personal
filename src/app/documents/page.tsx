'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  CheckCircle2,
  Download,
  FileText,
  FolderPlus,
  Pencil,
  Printer,
  Trash2,
  Upload,
} from 'lucide-react';
import DocumentCanvas from '@/components/documents/DocumentCanvas';
import MarathiTextArea from '@/components/field/MarathiTextArea';
import ShopPickerCombobox from '@/components/field/ShopPickerCombobox';
import ThemeSelect from '@/components/ui/ThemeSelect';
import { useFsoData } from '@/context/FsoDataContext';
import { useWorkspaceSection } from '@/context/WorkspaceContext';
import { db, formatDisplayDate } from '@/lib/db';
import { shareOrDownloadFile } from '@/lib/caseExporter';
import {
  buildDocPreviewModel,
  DOC_TYPE_DEFINITIONS,
  type DocBuilderInput,
  type DocTemplateType,
  type RenderedDocModel,
} from '@/lib/docPreviewModel';
import { getCachedFssReferenceSync, getFssReferenceData, type FssDefectPhrase } from '@/lib/referenceCache';
import type { FboShop, OfficerProfile } from '@/lib/types';

type DefectPhrase = FssDefectPhrase;

const FALLBACK_PROFILE: OfficerProfile = {
  id: 'default',
  name: '',
  designation: 'Food Safety Officer',
  fsoCode: '',
  talukaWard: '',
  district: '',
  officeAddress: 'Office of Assistant Commissioner (Food), FDA Maharashtra',
  defaultNoticeDays: 14,
  defaultReinspectDays: 5,
  updatedAt: 0,
};

const FALLBACK_PREVIEW_SHOP: FboShop = {
  id: 'preview_sample_shop',
  shopName: 'Sample Shop (Add Shop in Shop Folders)',
  ownerName: 'Proprietor Name',
  fssaiNo: '11521003000000',
  phone: '',
  wardArea: 'Ward / Taluka',
  address: 'Shop Address, Maharashtra',
  category: 'General',
  noticeStatus: 'none',
  createdAt: 0,
  updatedAt: 0,
};

function DocumentsStudioInner() {
  const searchParams = useSearchParams();
  const paramShopId = searchParams.get('shopId') || '';
  const fromAgent = searchParams.get('fromAgent') === '1';

  const { draft: docDraft, update: updateDocDraft } = useWorkspaceSection('documents');
  const { profile, shops, samples, files, templates } = useFsoData();

  const { docSection, selectedShopId, selectedSampleId, studioStep, form } = docDraft;
  const sectionFilter: 'fso' | 'fbo' = docSection === 'fbo' ? 'fbo' : 'fso';
  const setSectionFilter = useCallback(
    (group: 'fso' | 'fbo') => {
      const firstInGroup = DOC_TYPE_DEFINITIONS.find((d) => d.sectionGroup === group)?.id;
      updateDocDraft((prev) => ({
        ...prev,
        docSection: group,
        form:
          firstInGroup &&
          DOC_TYPE_DEFINITIONS.find((d) => d.id === prev.form.docType)?.sectionGroup !== group
            ? { ...prev.form, docType: firstInGroup }
            : prev.form,
      }));
    },
    [updateDocDraft]
  );
  const [mobilePreviewOpen, setMobilePreviewOpen] = useState(false);
  const selectDocTemplate = useCallback(
    (docId: DocTemplateType, group: 'fso' | 'fbo') => {
      updateDocDraft((prev) => ({
        ...prev,
        docSection: group,
        form: { ...prev.form, docType: docId },
      }));
    },
    [updateDocDraft]
  );
  const setSelectedShopId = useCallback(
    (val: string) => updateDocDraft({ selectedShopId: val }),
    [updateDocDraft]
  );
  const setSelectedSampleId = useCallback(
    (val: string) => updateDocDraft({ selectedSampleId: val }),
    [updateDocDraft]
  );
  const setStudioStep = useCallback(
    (val: 1 | 2 | 3) => updateDocDraft({ studioStep: val }),
    [updateDocDraft]
  );
  const setForm = useCallback(
    (updater: DocBuilderInput | ((prev: DocBuilderInput) => DocBuilderInput)) =>
      updateDocDraft((prev) => ({
        ...prev,
        form: typeof updater === 'function' ? updater(prev.form) : updater,
      })),
    [updateDocDraft]
  );

  const [defectPhrases, setDefectPhrases] = useState<DefectPhrase[]>(
    () => getCachedFssReferenceSync()?.commonDefectPhrases || []
  );
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showMoreFso, setShowMoreFso] = useState(false);
  const [showTemplatesDrawer, setShowTemplatesDrawer] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [customDraft, setCustomDraft] = useState<{ key: string; model: RenderedDocModel } | null>(null);

  const templateInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    getFssReferenceData().then((d) => {
      if (d.commonDefectPhrases.length > 0) setDefectPhrases(d.commonDefectPhrases);
    });
  }, []);

  useEffect(() => {
    if (!paramShopId) return;
    queueMicrotask(() => {
      updateDocDraft({ selectedShopId: paramShopId });
    });
  }, [paramShopId, updateDocDraft]);

  useEffect(() => {
    if (!fromAgent) return;
    try {
      const raw = sessionStorage.getItem('fso_agent_draft');
      if (!raw) return;
      const parsed = JSON.parse(raw) as { shopId?: string; docType?: DocTemplateType; defectsText?: string };
      sessionStorage.removeItem('fso_agent_draft');
      queueMicrotask(() => {
        updateDocDraft((prev) => ({
          ...prev,
          selectedShopId: parsed.shopId || prev.selectedShopId,
          studioStep: 2,
          form: {
            ...prev.form,
            docType: parsed.docType || prev.form.docType,
            defectsText: parsed.defectsText || prev.form.defectsText,
          },
        }));
      });
    } catch {
      // ignore invalid session payload
    }
  }, [fromAgent, updateDocDraft]);

  const effectiveShopId = selectedShopId || shops[0]?.id || '';
  const selectedShop: FboShop | null = useMemo(
    () => shops.find((s) => s.id === effectiveShopId) || null,
    [shops, effectiveShopId]
  );

  const shopSamples = useMemo(
    () => samples.filter((s) => s.shopId === effectiveShopId),
    [samples, effectiveShopId]
  );

  const linkedSample = useMemo(
    () => shopSamples.find((s) => s.id === selectedSampleId) || shopSamples[0],
    [shopSamples, selectedSampleId]
  );

  const shopPhotos = useMemo(
    () => files.filter((f) => f.shopId === effectiveShopId && f.mimeType.startsWith('image/')),
    [files, effectiveShopId]
  );

  const customTemplate = useMemo(
    () => templates.find((t) => t.templateType === form.docType) || null,
    [templates, form.docType]
  );

  const activeProfile = profile || FALLBACK_PROFILE;
  const effectivePreviewShop = selectedShop || FALLBACK_PREVIEW_SHOP;
  const docDraftKey = `${effectivePreviewShop.id}::${form.docType}`;

  const generatedModel = useMemo(() => {
    return buildDocPreviewModel(form, activeProfile, effectivePreviewShop, shopPhotos, linkedSample);
  }, [form, activeProfile, effectivePreviewShop, shopPhotos, linkedSample]);

  const hasCustomEdits = Boolean(customDraft && customDraft.key === docDraftKey);
  const previewModel = hasCustomEdits ? customDraft!.model : generatedModel;

  const sampleSelectOptions = useMemo(
    () =>
      shopSamples.map((smp) => ({
        value: smp.id,
        label: `${smp.sampleCode} · ${smp.foodItem}`,
      })),
    [shopSamples]
  );

  const handleToggleEditMode = useCallback(() => {
    setEditMode((v) => !v);
  }, []);

  const handleChangeDocModel = useCallback(
    (next: RenderedDocModel) => {
      setCustomDraft({ key: docDraftKey, model: next });
    },
    [docDraftKey]
  );

  const handleResetDocModel = useCallback(() => {
    setCustomDraft(null);
    setEditMode(false);
  }, []);

  function appendDefectPhrase(phrase: DefectPhrase) {
    const line = `• ${phrase.en}\n  (${phrase.mr})`;
    setForm((prev) => ({
      ...prev,
      defectsText: prev.defectsText.trim() ? `${prev.defectsText.trim()}\n${line}` : line,
    }));
  }

  async function buildDocxForCurrentState(): Promise<{ blob: Blob; fileName: string } | null> {
    if (!previewModel) return null;
    const def = DOC_TYPE_DEFINITIONS.find((d) => d.id === form.docType);
    const cleanShop = effectivePreviewShop.shopName.replace(/[^a-zA-Z0-9\u0900-\u097F]+/g, '_');
    const fileName = `${def?.defaultFilePrefix || 'FSO_Doc'}_${cleanShop}_${form.docDate}.docx`;

    const dataMap: Record<string, string> = {
      shopName: effectivePreviewShop.shopName,
      ownerName: effectivePreviewShop.ownerName || '',
      fssaiNo: effectivePreviewShop.fssaiNo || '',
      address: effectivePreviewShop.address || '',
      wardArea: effectivePreviewShop.wardArea || '',
      officerName: activeProfile.name || '',
      designation: activeProfile.designation || 'Food Safety Officer',
      district: activeProfile.district || '',
      officeAddress: activeProfile.officeAddress || '',
      date: formatDisplayDate(form.docDate),
      refNo: form.refNo,
      defects: form.defectsText,
      notes: form.notesText,
      daysGiven: String(form.daysGiven || 14),
      sampleCode: form.sampleCode || linkedSample?.sampleCode || '',
      foodItem: form.foodItem || linkedSample?.foodItem || '',
      sampleQty: form.sampleQty || linkedSample?.quantityText || '',
      retailCostRs: form.retailCostRs || (linkedSample ? String(linkedSample.retailCostRs) : ''),
      pancha1: form.pancha1,
      pancha2: form.pancha2,
      seizedItems: form.seizedItemsText || form.foodItem || linkedSample?.foodItem || '',
    };

    const {
      buildStandardDocxBlob,
      fillCustomDocxTemplate,
      fillOfficialTemplateFromUrl,
    } = await import('@/lib/docxEngine');

    if (!hasCustomEdits && customTemplate) {
      const blob = await fillCustomDocxTemplate(customTemplate.blob, dataMap);
      return { blob, fileName };
    }

    if (!hasCustomEdits && def?.realTemplateUrl) {
      const officialBlob = await fillOfficialTemplateFromUrl(def.realTemplateUrl, dataMap);
      if (officialBlob) {
        return { blob: officialBlob, fileName };
      }
    }

    const blob = buildStandardDocxBlob(previewModel);
    return { blob, fileName };
  }

  async function handleDownloadDocx(alsoSaveToVault: boolean) {
    if (!selectedShop) {
      setStatusMsg(
        alsoSaveToVault
          ? 'Add or pick a real Shop Folder first to save directly into its vault.'
          : 'Add or select a real Shop Folder first so the Word file has real FBO details instead of sample placeholder text.'
      );
      return;
    }
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await buildDocxForCurrentState();
      if (!res || !previewModel) return;
      if (alsoSaveToVault) {
        const { saveDocxToShopVault } = await import('@/lib/docxEngine');
        await saveDocxToShopVault(selectedShop.id, form.docType, res.fileName, res.blob, previewModel);
        setStatusMsg(`Saved "${res.fileName}" directly inside ${selectedShop.shopName}'s Case Cabinet!`);
      } else {
        await shareOrDownloadFile(res.blob, res.fileName, previewModel.title);
        setStatusMsg(`Exported "${res.fileName}".`);
      }
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to generate Word document.');
    } finally {
      setBusy(false);
    }
  }

  async function handleUploadCustomTemplate(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await db.templates.put({
      id: `tpl_${form.docType}`,
      templateType: form.docType,
      fileName: file.name,
      blob: file,
      updatedAt: Date.now(),
    });
    setStatusMsg(`Uploaded custom .docx template "${file.name}" for ${form.docType}!`);
  }

  async function handleRemoveCustomTemplate() {
    if (!customTemplate) return;
    await db.templates.delete(customTemplate.id);
    setStatusMsg('Switched back to built-in standard template.');
  }

  const showNoticeFields = form.docType === 'sec32_draft';
  const showSampleFields =
    form.docType === 'form_va' ||
    form.docType === 'vendor_disclosure' ||
    form.docType === 'cash_memo' ||
    form.docType === 'form_vi' ||
    form.docType === 'specimen_seal' ||
    form.docType === 'seizure_memo' ||
    form.docType === 'seizure_order_form_iii';
  const showPanchaFields =
    form.docType === 'panchnama' ||
    form.docType === 'seizure_memo' ||
    form.docType === 'seizure_order_form_iii' ||
    form.docType === 'form_va' ||
    form.docType === 'vendor_disclosure' ||
    form.docType === 'cash_memo' ||
    form.docType === 'inspection_116';
  const showDefectChips =
    form.docType === 'inspection_116' ||
    form.docType === 'non_compliance' ||
    form.docType === 'sec32_draft' ||
    form.docType === 'panchnama' ||
    form.docType === 'complaint_resolution' ||
    form.docType === 'form_va' ||
    form.docType === 'fbo_compliance_reply' ||
    form.docType === 'fbo_self_audit';
  const showSeizureFields =
    form.docType === 'seizure_memo' || form.docType === 'seizure_order_form_iii';
  const activeDocDef = DOC_TYPE_DEFINITIONS.find((d) => d.id === form.docType);
  const CORE_FSO_DOC_IDS = new Set<DocTemplateType>([
    'inspection_116',
    'non_compliance',
    'sec32_draft',
    'panchnama',
  ]);
  const fsoDocs = DOC_TYPE_DEFINITIONS.filter((d) => d.sectionGroup === 'fso');
  const fboDocs = DOC_TYPE_DEFINITIONS.filter((d) => d.sectionGroup === 'fbo');
  const coreFsoDocs = fsoDocs.filter((d) => CORE_FSO_DOC_IDS.has(d.id));
  const secondaryFsoCount = fsoDocs.length - coreFsoDocs.length;
  const fsoExpanded =
    showMoreFso || (activeDocDef?.sectionGroup === 'fso' && !CORE_FSO_DOC_IDS.has(form.docType));
  const visibleFsoDocs = fsoExpanded ? fsoDocs : coreFsoDocs;

  return (
    <div className="space-y-3 lg:space-y-0 lg:h-full lg:grid lg:grid-cols-12 lg:gap-4 lg:min-h-0">
      {/* Sticky Mobile Bar for Steps + Live A4 Toggle (< lg) */}
      <div className="no-print lg:hidden sticky top-[49px] md:top-0 z-20 -mx-3 px-3 py-1 h-[46px] bg-canvas">
        <div className="flex items-center gap-1.5 p-1 rounded-2xl bg-surface border border-line-subtle shadow-xs text-[11px]">
          <div className="grid grid-cols-3 gap-1 flex-1" role="tablist" aria-label="Document Builder Steps Mobile">
            {(
              [
                [1, '1. Form'],
                [2, '2. Info'],
                [3, '3. Print'],
              ] as [1 | 2 | 3, string][]
            ).map(([stepNum, label]) => (
              <button
                key={stepNum}
                type="button"
                role="tab"
                aria-selected={!mobilePreviewOpen && studioStep === stepNum}
                onClick={() => {
                  setMobilePreviewOpen(false);
                  setStudioStep(stepNum);
                }}
                className={`px-2 py-1.5 rounded-xl font-semibold transition-all cursor-pointer truncate ${
                  !mobilePreviewOpen && studioStep === stepNum
                    ? 'bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs'
                    : 'text-ink-secondary hover:text-ink'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setMobilePreviewOpen((v) => !v)}
            className={`px-2.5 py-1.5 rounded-xl font-semibold border cursor-pointer shrink-0 ${
              mobilePreviewOpen
                ? 'bg-action-dark text-action-dark-fg border-action-dark'
                : 'bg-brand-soft text-brand-ink border-brand-border'
            }`}
          >
            {mobilePreviewOpen ? 'Edit' : 'A4 Paper'}
          </button>
        </div>
      </div>

      {/* Sticky Top Block: Title + Step Switcher + Shop / Date / Ref */}
      <section
        className={`no-print lg:col-span-5 lg:h-full lg:flex lg:flex-col lg:min-h-0 fso-card rounded-2xl p-3.5 sm:p-4 space-y-2.5 ${
          mobilePreviewOpen ? 'hidden lg:flex' : 'flex flex-col'
        }`}
      >
        <div className="shrink-0 space-y-1.5 sm:space-y-2 pb-2 sm:pb-2.5 border-b border-line-subtle sticky top-[95px] z-10 lg:static bg-surface -mx-3.5 px-3.5 pt-1 -mt-1 rounded-t-2xl lg:rounded-none lg:mx-0 lg:px-0 lg:pt-0 lg:mt-0 lg:bg-transparent">
          <div>
            <div className="flex items-center gap-2">
              <FileText className="w-4 h-4 sm:w-5 sm:h-5 text-brand shrink-0" />
              <h1 className="text-sm sm:text-base font-bold text-ink">Make Notice or Form</h1>
            </div>
            <p className="hidden sm:block text-xs text-ink-muted mt-0.5">
              Choose <strong>FSO Forms</strong> or <strong>FBO Documents</strong> below.
            </p>
          </div>

          <div className="hidden lg:grid grid-cols-3 gap-1.5 p-1 rounded-2xl bg-surface-muted border border-line-subtle text-[11px]" role="tablist" aria-label="Document Builder Steps">
              {(
                [
                  [1, '1. Shop & Form'],
                  [2, '2. Mistakes & Info'],
                  [3, '3. Print / Save'],
                ] as [1 | 2 | 3, string][]
              ).map(([stepNum, label]) => (
                <button
                  key={stepNum}
                  type="button"
                  role="tab"
                  aria-selected={studioStep === stepNum}
                  onClick={() => setStudioStep(stepNum)}
                  className={`px-2.5 py-2 rounded-xl font-semibold transition-all duration-200 cursor-pointer truncate ${
                    studioStep === stepNum
                      ? 'bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs'
                      : 'text-ink-secondary hover:text-ink hover:bg-surface/70'
                  }`}
                >
                  {label}
                </button>
              ))}
          </div>

          {shops.length === 0 ? (
            <div className="p-2.5 rounded-xl bg-warning-bg border border-warning-border text-[11px] text-warning-ink">
              No shop added yet — previewing with sample details. Add a shop on <strong>Shop Folders</strong> to auto-fill Shop Name &amp; FSSAI.
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-1.5 sm:gap-2 text-xs p-2 sm:p-2.5 rounded-xl bg-surface-muted/60 border border-line-subtle">
              <ShopPickerCombobox
                shops={shops}
                selectedShopId={effectiveShopId}
                onSelect={(shopId) => {
                  setSelectedShopId(shopId);
                  setSelectedSampleId('');
                }}
              />

              <label className="space-y-1">
                <span className="font-semibold text-ink-secondary">Date</span>
                <input
                  type="date"
                  value={form.docDate}
                  onChange={(e) => setForm({ ...form, docDate: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded-xl border border-line bg-surface text-ink"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-ink-secondary">Ref / Outward No.</span>
                <input
                  type="text"
                  value={form.refNo}
                  onChange={(e) => setForm({ ...form, refNo: e.target.value })}
                  placeholder="e.g., 2026/042"
                  className="w-full px-2.5 py-1.5 rounded-xl border border-line bg-surface text-ink"
                />
              </label>
            </div>
          )}

          {studioStep === 1 && (
            <div
              className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-surface-muted border border-line-subtle"
              role="tablist"
              aria-label="Document Section"
            >
              <button
                type="button"
                role="tab"
                aria-selected={sectionFilter === 'fso'}
                onClick={() => setSectionFilter('fso')}
                className={`px-2.5 py-1.5 sm:py-2 rounded-lg text-xs font-bold transition-all cursor-pointer truncate ${
                  sectionFilter === 'fso'
                    ? 'bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs'
                    : 'text-ink-secondary hover:text-ink'
                }`}
              >
                FSO Forms ({fsoDocs.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sectionFilter === 'fbo'}
                onClick={() => setSectionFilter('fbo')}
                className={`px-2.5 py-1.5 sm:py-2 rounded-lg text-xs font-bold transition-all cursor-pointer truncate ${
                  sectionFilter === 'fbo'
                    ? 'bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs'
                    : 'text-ink-secondary hover:text-ink'
                }`}
              >
                FBO Documents ({fboDocs.length})
              </button>
            </div>
          )}
        </div>

        <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto pane-scroll pr-1 p-0.5 space-y-3.5">
            <div className={studioStep === 1 ? 'space-y-3.5' : 'hidden'}>

                <div className="space-y-3 text-xs">
                  {/* Section 1: FSO Notices & Official Forms */}
                  {sectionFilter === 'fso' && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-ink">FSO Notices &amp; Official Forms ({fsoDocs.length})</span>
                        <span className="text-[10px] text-ink-muted">Officer Side</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 fso-stagger">
                        {visibleFsoDocs.map((d) => {
                          const active = form.docType === d.id;
                          return (
                            <button
                              key={d.id}
                              type="button"
                              onClick={() => selectDocTemplate(d.id, 'fso')}
                              className={`fso-row-card text-left p-2.5 rounded-xl border cursor-pointer space-y-0.5 ${
                                active
                                  ? 'bg-surface border-brand text-brand-ink shadow-xs'
                                  : 'bg-surface-muted border-line-subtle text-ink hover:border-line'
                              }`}
                            >
                              <div className="font-bold text-xs leading-tight">{d.title}</div>
                              <div className="text-[11px] text-ink-muted line-clamp-1">{d.subtitle}</div>
                            </button>
                          );
                        })}
                      </div>
                      {secondaryFsoCount > 0 && (
                        <button
                          type="button"
                          onClick={() => setShowMoreFso((v) => !v)}
                          className="w-full py-2 px-3 rounded-xl text-[11px] font-semibold bg-surface-muted border border-line-subtle text-ink-secondary hover:border-brand hover:text-ink transition-colors cursor-pointer"
                        >
                          {fsoExpanded
                            ? 'Show Core 4 Daily FSO Forms Only'
                            : `+ More Legal & Sampling Forms (${secondaryFsoCount}) — Form V-A, Seizure, Form VI, Seals...`}
                        </button>
                      )}
                    </div>
                  )}

                  {/* Section 2: FBO Compliance Documents */}
                  {sectionFilter === 'fbo' && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-ink">FBO Documents &amp; Compliance Formats ({fboDocs.length})</span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-brand-soft text-brand-ink border border-brand-border">
                          FBO Reply &amp; Logs
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 fso-stagger">
                        {fboDocs.map((d) => {
                          const active = form.docType === d.id;
                          return (
                            <button
                              key={d.id}
                              type="button"
                              onClick={() => selectDocTemplate(d.id, 'fbo')}
                              className={`fso-row-card text-left p-2.5 rounded-xl border cursor-pointer space-y-0.5 ${
                                active
                                  ? 'bg-surface border-brand text-brand-ink shadow-xs'
                                  : 'bg-surface-muted border-line-subtle text-ink hover:border-line'
                              }`}
                            >
                              <div className="font-bold text-xs leading-tight">{d.title}</div>
                              <div className="text-[11px] text-ink-muted line-clamp-1">{d.subtitle}</div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex justify-end pt-1">
                  <button
                    type="button"
                    onClick={() => setStudioStep(2)}
                    className="px-4 py-2 rounded-xl text-xs font-semibold bg-brand text-brand-fg hover:bg-brand-hover cursor-pointer"
                  >
                    Next: Details &amp; Mistakes &rarr;
                  </button>
                </div>
            </div>

            <div className={studioStep === 2 ? 'space-y-3.5' : 'hidden'}>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              {showNoticeFields && (
                <label className="space-y-1">
                  <span className="font-semibold text-ink-secondary">Sec 32 Compliance Days</span>
                  <input
                    type="number"
                    min={14}
                    max={90}
                    value={form.daysGiven}
                    onChange={(e) => setForm({ ...form, daysGiven: Math.max(14, Number(e.target.value) || 14) })}
                    className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink"
                  />
                </label>
              )}

              {showSampleFields && (
                <>
                  {shopSamples.length > 0 && (
                    <div className="space-y-1">
                      <span className="font-semibold text-ink-secondary block">Auto-Fill from Sample</span>
                      <ThemeSelect
                        size="md"
                        ariaLabel="Auto-Fill from Sample"
                        menuTitle="Select Linked Sample"
                        value={linkedSample?.id || ''}
                        onChange={setSelectedSampleId}
                        options={sampleSelectOptions}
                      />
                    </div>
                  )}
                  <label className="space-y-1">
                    <span className="font-semibold text-ink-secondary">Sample Code</span>
                    <input
                      type="text"
                      value={form.sampleCode}
                      onChange={(e) => setForm({ ...form, sampleCode: e.target.value })}
                      placeholder={linkedSample?.sampleCode || 'e.g., MH-PUN-042'}
                      className="w-full px-2.5 py-2 rounded-lg border border-line bg-surface-muted text-ink"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold text-ink-secondary">Food Article</span>
                    <input
                      type="text"
                      value={form.foodItem}
                      onChange={(e) => setForm({ ...form, foodItem: e.target.value })}
                      placeholder={linkedSample?.foodItem || 'e.g., Loose Paneer'}
                      className="w-full px-2.5 py-2 rounded-lg border border-line bg-surface-muted text-ink"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold text-ink-secondary">Qty / Retail Cost (₹)</span>
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={form.sampleQty}
                        onChange={(e) => setForm({ ...form, sampleQty: e.target.value })}
                        placeholder={linkedSample?.quantityText || '1kg'}
                        className="w-1/2 px-2 py-2 rounded-lg border border-line bg-surface-muted text-ink"
                      />
                      <input
                        type="text"
                        value={form.retailCostRs}
                        onChange={(e) => setForm({ ...form, retailCostRs: e.target.value })}
                        placeholder={linkedSample ? `₹${linkedSample.retailCostRs}` : '₹'}
                        className="w-1/2 px-2 py-2 rounded-lg border border-line bg-surface-muted text-ink"
                      />
                    </div>
                  </label>
                </>
              )}

              {showPanchaFields && (
                <>
                  <label className="space-y-1">
                    <span className="font-semibold text-ink-secondary">Witness / Pancha 1</span>
                    <input
                      type="text"
                      value={form.pancha1}
                      onChange={(e) => setForm({ ...form, pancha1: e.target.value })}
                      placeholder="Name & address"
                      className="w-full px-2.5 py-2 rounded-lg border border-line bg-surface-muted text-ink"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold text-ink-secondary">Witness / Pancha 2</span>
                    <input
                      type="text"
                      value={form.pancha2}
                      onChange={(e) => setForm({ ...form, pancha2: e.target.value })}
                      placeholder="Name & address"
                      className="w-full px-2.5 py-2 rounded-lg border border-line bg-surface-muted text-ink"
                    />
                  </label>
                </>
              )}
            </div>

            {showSeizureFields && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                {form.docType === 'seizure_memo' && (
                  <div className="space-y-1">
                    <span className="font-semibold text-ink-secondary block">Stock Action</span>
                    <ThemeSelect
                      size="md"
                      ariaLabel="Stock Action"
                      menuTitle="Select Stock Action"
                      value={form.seizureAction}
                      onChange={(val) =>
                        setForm({ ...form, seizureAction: val as 'seized_custody' | 'destroyed_perishable' })
                      }
                      options={[
                        { value: 'seized_custody', label: 'Seized & Kept in Safe Custody' },
                        { value: 'destroyed_perishable', label: 'Perishable Unfit — Destroyed on Spot' },
                      ]}
                    />
                  </div>
                )}
                <label className={`space-y-1 ${form.docType === 'seizure_memo' ? 'sm:col-span-2' : 'sm:col-span-3'}`}>
                  <span className="font-semibold text-ink-secondary">Seized / Destroyed Stock Details (Item, Qty, Value)</span>
                  <input
                    type="text"
                    value={form.seizedItemsText}
                    onChange={(e) => setForm({ ...form, seizedItemsText: e.target.value })}
                    placeholder="e.g., 25 kg spoiled Mawa approx ₹6,500/-"
                    className="w-full px-2.5 py-2 rounded-lg border border-line bg-surface-muted text-ink"
                  />
                </label>
              </div>
            )}

            {showDefectChips && defectPhrases.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-ink-muted">
                  1-Tap Standard Violation Phrases (English + मराठी):
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {defectPhrases.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => appendDefectPhrase(p)}
                      className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-brand-soft text-brand-ink border border-brand-border hover:opacity-85 cursor-pointer"
                    >
                      + {p.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="space-y-1">
                <span className="font-semibold text-ink-secondary block">Violations / Spot Findings (English or मराठी)</span>
                <MarathiTextArea
                  showSnippets
                  rows={3}
                  value={form.defectsText}
                  onChange={(val) => setForm({ ...form, defectsText: val })}
                  ariaLabel="Violations and Spot Findings"
                  placeholder="Tap chips above or type spot findings..."
                  className="w-full px-3 py-2 rounded-xl border border-line bg-surface-muted text-ink"
                />
              </div>
              <div className="space-y-1">
                <span className="font-semibold text-ink-secondary block">Additional Remarks / Instructions</span>
                <MarathiTextArea
                  compact
                  rows={3}
                  value={form.notesText}
                  onChange={(val) => setForm({ ...form, notesText: val })}
                  ariaLabel="Additional Remarks and Instructions"
                  placeholder="Optional remarks..."
                  className="w-full px-3 py-2 rounded-xl border border-line bg-surface-muted text-ink"
                />
              </div>
            </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setStudioStep(1)}
                    className="px-3.5 py-2 rounded-xl text-xs font-semibold border border-line bg-surface-muted text-ink hover:opacity-85 cursor-pointer"
                  >
                    &larr; Back
                  </button>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setEditMode(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-surface-muted border border-line text-ink hover:border-brand cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5 text-brand" />
                      Edit Full Document Directly
                    </button>
                    <button
                      type="button"
                      onClick={() => setStudioStep(3)}
                      className="px-4 py-2 rounded-xl text-xs font-semibold bg-brand text-brand-fg hover:bg-brand-hover cursor-pointer"
                    >
                      Next: Print / Save &rarr;
                    </button>
                  </div>
                </div>
            </div>

            <div className={studioStep === 3 ? 'space-y-3.5' : 'hidden'}>
                {statusMsg && (
                  <div className="p-3 rounded-xl bg-success-bg border border-success-border text-xs text-success-ink flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>{statusMsg}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-2 rounded-xl text-xs font-semibold bg-action-dark text-action-dark-fg hover:bg-action-dark-hover cursor-pointer"
                  >
                    <Printer className="w-4 h-4" />
                    Print / Save Marathi PDF
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleDownloadDocx(false)}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-2 rounded-xl text-xs font-semibold bg-brand text-brand-fg hover:bg-brand-hover disabled:opacity-50 cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    Download Word (.docx)
                  </button>
                  <button
                    type="button"
                    disabled={busy || !selectedShop}
                    onClick={() => handleDownloadDocx(true)}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-2 rounded-xl text-xs font-semibold bg-success-solid text-brand-fg hover:opacity-90 disabled:opacity-50 cursor-pointer"
                  >
                    <FolderPlus className="w-4 h-4" />
                    Save .docx to Shop Folder
                  </button>
                </div>

                {/* Collapsible Custom / Starter Word Templates (keeps Step 3 clean on mobile) */}
                <div className="rounded-xl border border-line-subtle bg-surface-muted/70 overflow-hidden text-xs">
                  <button
                    type="button"
                    onClick={() => setShowTemplatesDrawer((prev) => !prev)}
                    aria-expanded={showTemplatesDrawer}
                    className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-surface-muted cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1.5 font-semibold text-ink-secondary">
                      <FileText className="w-3.5 h-3.5 text-brand shrink-0" />
                      <span>
                        {customTemplate
                          ? `Custom Template: ${customTemplate.fileName}`
                          : 'Custom & Starter Word Templates (.docx)'}
                      </span>
                    </span>
                    <span className="text-[11px] font-semibold text-brand shrink-0">
                      {showTemplatesDrawer ? 'Hide' : 'Options'}
                    </span>
                  </button>

                  {showTemplatesDrawer && (
                    <div className="p-3 pt-2 border-t border-line-subtle space-y-3">
                      <div className="p-2.5 rounded-xl bg-surface border border-line-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="space-y-0.5">
                          <div className="font-semibold text-ink">
                            Template Source:{' '}
                            <span className="text-brand-ink">
                              {customTemplate
                                ? `Custom Office Template (${customTemplate.fileName})`
                                : activeDocDef?.realTemplateUrl
                                ? `Official FDA Word Template (${activeDocDef.realTemplateUrl.split('/').pop()})`
                                : 'Built-In Standard Format'}
                            </span>
                          </div>
                          <div className="text-[11px] text-ink-muted">
                            Placeholders in custom <code>.docx</code>: <code>{'{shopName}'}</code>, <code>{'{fssaiNo}'}</code>,{' '}
                            <code>{'{ownerName}'}</code>, <code>{'{address}'}</code>, <code>{'{date}'}</code>, <code>{'{officerName}'}</code>,{' '}
                            <code>{'{defects}'}</code>, <code>{'{sampleCode}'}</code>, <code>{'{pancha1}'}</code>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => templateInputRef.current?.click()}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-surface-muted border border-line font-semibold text-ink hover:border-brand cursor-pointer"
                          >
                            <Upload className="w-3.5 h-3.5" />
                            Upload .docx
                          </button>
                          <input ref={templateInputRef} type="file" accept=".docx" onChange={handleUploadCustomTemplate} className="hidden" />
                          {customTemplate && (
                            <button
                              type="button"
                              onClick={handleRemoveCustomTemplate}
                              className="p-1.5 rounded-lg border border-line text-danger-ink hover:bg-danger-bg cursor-pointer"
                              title="Remove custom template"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="space-y-1.5 text-[11px]">
                        <div className="font-semibold text-ink-secondary">
                          Starter Office Templates (<code>.docx</code> — edit in Word &amp; re-upload above):
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {[
                            ['Non-Compliance (.docx)', '/templates/Non_Compliance_Report_Template.docx'],
                            ['Sec 32 Notice (.docx)', '/templates/Sec32_Improvement_Notice_Template.docx'],
                            ['Panchnama (.docx)', '/templates/Panchnama_Marathi_English_Template.docx'],
                            ['Form V-A (.docx)', '/templates/Form_VA_Sampling_Notice_Template.docx'],
                            ['Complaint Resolution (.docx)', '/templates/01_Complaint_Resolution_Letter.docx'],
                            ['Inspection Report 116 (.docx)', '/templates/02_Inspection_Report_116_Marks.docx'],
                            ['Form V-A Official (.docx)', '/templates/03_Form_VA_Sampling_Notice.docx'],
                            ['Vendor Notice (.docx)', '/templates/04_Notice_Vendor_Disclosure.docx'],
                            ['Cash Memo (.docx)', '/templates/05_Cash_Memo.docx'],
                            ['Seizure Memo Form II (.docx)', '/templates/06_Seizure_Memo_Form_II.docx'],
                            ['Order of Seizure Form III (.docx)', '/templates/07_Order_of_Seizure_Form_III.docx'],
                          ].map(([label, href]) => (
                            <a
                              key={href}
                              href={href}
                              download
                              className="px-2 py-1 rounded-lg bg-surface border border-line text-brand-ink font-semibold hover:border-brand"
                            >
                              &darr; {label}
                            </a>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex justify-start pt-1">
                  <button
                    type="button"
                    onClick={() => setStudioStep(2)}
                    className="px-3.5 py-2 rounded-xl text-xs font-semibold border border-line bg-surface-muted text-ink hover:opacity-85 cursor-pointer"
                  >
                    &larr; Edit Mistakes &amp; Details
                  </button>
                </div>
            </div>
          </div>
      </section>

      {/* A4 Official Print-Ready Paper Preview & Full Manual Editor */}
      <div
        className={`lg:col-span-7 lg:h-full lg:overflow-y-auto pane-scroll print-reset-scroll pr-1 p-0.5 ${
          mobilePreviewOpen ? 'block' : 'hidden lg:block'
        }`}
      >
        {previewModel ? (
          <DocumentCanvas
            model={previewModel}
            editMode={editMode}
            hasCustomEdits={hasCustomEdits}
            onToggleEditMode={handleToggleEditMode}
            onChangeModel={handleChangeDocModel}
            onResetToTemplate={handleResetDocModel}
          />
        ) : (
          <div className="bg-surface rounded-2xl border border-line-subtle p-10 text-center text-xs text-ink-muted">
            Select or add a shop on the left to preview the A4 print-ready document live here.
          </div>
        )}
      </div>
    </div>
  );
}

export default function DocumentsPage() {
  return (
    <Suspense fallback={<div className="p-4 text-xs text-ink-muted">Loading Document Studio...</div>}>
      <DocumentsStudioInner />
    </Suspense>
  );
}
