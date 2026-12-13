'use client';

import React, { useCallback, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Briefcase, FlaskConical, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useFsoData } from '@/context/FsoDataContext';
import { useWorkspaceSection } from '@/context/WorkspaceContext';
import { useAutoResetConfirm } from '@/hooks/useAutoResetConfirm';
import { addDaysISO, db, daysDiffFromToday, formatDisplayDate, todayISO, uid } from '@/lib/db';
import { createCaseFromFailedSample } from '@/lib/caseActions';
import { changeSampleStatus } from '@/lib/fileActions';
import { clampNonNegativeNumber, isValidIsoDate, nextUniqueSampleCode } from '@/lib/validation';
import type { SampleRecord, SampleStatus, SampleType } from '@/lib/types';
import ModalPortal from '@/components/ui/ModalPortal';
import ThemeSelect from '@/components/ui/ThemeSelect';

export default function SamplesPage() {
  const router = useRouter();
  const { draft: sampleDraft, update: updateSampleDraft } = useWorkspaceSection('samples');
  const { shops, samples, cases } = useFsoData();

  const { armedId: confirmDeleteId, arm: armDelete, reset: resetDelete } = useAutoResetConfirm();
  const [visibleLimit, setVisibleLimit] = useState(50);
  const [sampleError, setSampleError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [expandedDatesIds, setExpandedDatesIds] = useState<Record<string, boolean>>({});
  const toggleSampleDates = (id: string) =>
    setExpandedDatesIds((prev) => ({ ...prev, [id]: !prev[id] }));
  const {
    modalOpen,
    editingSampleId,
    shopId,
    sampleType,
    sampleCode,
    foodItem,
    quantityText,
    retailCostRs,
    sampleDate,
  } = sampleDraft;

  const setModalOpen = useCallback((val: boolean) => updateSampleDraft({ modalOpen: val }), [updateSampleDraft]);
  const setEditingSampleId = useCallback(
    (val: string | null) => updateSampleDraft({ editingSampleId: val }),
    [updateSampleDraft]
  );
  const setShopId = useCallback((val: string) => updateSampleDraft({ shopId: val }), [updateSampleDraft]);
  const setSampleType = useCallback(
    (val: SampleType) => updateSampleDraft({ sampleType: val }),
    [updateSampleDraft]
  );
  const setSampleCode = useCallback((val: string) => updateSampleDraft({ sampleCode: val }), [updateSampleDraft]);
  const setFoodItem = useCallback((val: string) => updateSampleDraft({ foodItem: val }), [updateSampleDraft]);
  const setQuantityText = useCallback(
    (val: string) => updateSampleDraft({ quantityText: val }),
    [updateSampleDraft]
  );
  const setRetailCostRs = useCallback(
    (val: string) => updateSampleDraft({ retailCostRs: val }),
    [updateSampleDraft]
  );
  const setSampleDate = useCallback((val: string) => updateSampleDraft({ sampleDate: val }), [updateSampleDraft]);

  const shopMap = useMemo(() => new Map(shops.map((s) => [s.id, s])), [shops]);
  const caseBySample = useMemo(() => new Map(cases.filter((c) => c.sampleId).map((c) => [c.sampleId!, c])), [cases]);
  const shopSelectOptions = useMemo(
    () =>
      shops.map((s) => ({
        value: s.id,
        label: s.shopName,
        description: s.fssaiNo ? `FSSAI: ${s.fssaiNo}` : s.wardArea || undefined,
      })),
    [shops]
  );

  const totalReimbursement = useMemo(
    () => samples.reduce((sum, s) => sum + (s.retailCostRs || 0), 0),
    [samples]
  );

  function openNewSampleModal() {
    setSampleError(null);
    setEditingSampleId(null);
    setShopId(shops[0]?.id || '');
    setSampleType('statutory');
    setSampleCode('');
    setFoodItem('');
    setQuantityText('');
    setRetailCostRs('');
    setSampleDate(todayISO());
    setModalOpen(true);
  }

  function openEditSampleModal(smp: SampleRecord) {
    setSampleError(null);
    setEditingSampleId(smp.id);
    setShopId(smp.shopId);
    setSampleType(smp.sampleType);
    setSampleCode(smp.sampleCode);
    setFoodItem(smp.foodItem);
    setQuantityText(smp.quantityText);
    setRetailCostRs(String(smp.retailCostRs || ''));
    setSampleDate(smp.sampleDate);
    setModalOpen(true);
  }

  async function handleSaveSample(e: React.FormEvent) {
    e.preventDefault();
    setSampleError(null);
    if (!shopId) {
      setSampleError('Select a Shop / FBO first.');
      return;
    }
    if (!foodItem.trim()) {
      setSampleError('Enter the Food Item name.');
      return;
    }
    if (!isValidIsoDate(sampleDate)) {
      setSampleError('Enter a valid Sample Lifted Date.');
      return;
    }
    const cleanCost = clampNonNegativeNumber(retailCostRs);
    const autoCode = nextUniqueSampleCode(
      samples.map((s) => s.sampleCode),
      `SMP-${new Date().getFullYear()}`
    );
    const finalCode = sampleCode.trim() || autoCode;
    const now = Date.now();
    try {
      if (editingSampleId) {
        await db.samples.update(editingSampleId, {
          shopId,
          sampleCode: finalCode,
          sampleType,
          foodItem: foodItem.trim(),
          quantityText: quantityText.trim(),
          retailCostRs: cleanCost,
          sampleDate,
          dispatchDueDate: addDaysISO(sampleDate, 1),
          labReportDueDate: addDaysISO(sampleDate, 14),
          sec77LimitDate: addDaysISO(sampleDate, 365),
          updatedAt: now,
        });
      } else {
        await db.samples.put({
          id: uid('smp'),
          shopId,
          sampleCode: finalCode,
          sampleType,
          foodItem: foodItem.trim(),
          quantityText: quantityText.trim(),
          retailCostRs: cleanCost,
          sampleDate,
          dispatchDueDate: addDaysISO(sampleDate, 1),
          labReportDueDate: addDaysISO(sampleDate, 14),
          sec77LimitDate: addDaysISO(sampleDate, 365),
          status: 'lifted',
          createdAt: now,
          updatedAt: now,
        });
      }
      setModalOpen(false);
      setEditingSampleId(null);
      setFoodItem('');
      setSampleCode('');
      setQuantityText('');
      setRetailCostRs('');
    } catch (err) {
      setSampleError(err instanceof Error ? err.message : 'Failed to save sample.');
    }
  }

  async function handleDeleteSample(id: string) {
    if (confirmDeleteId !== id) {
      armDelete(id);
      return;
    }
    let unlinkedCasesCount = 0;
    await db.transaction('rw', [db.samples, db.cases], async () => {
      const linkedCases = await db.cases.where('sampleId').equals(id).toArray();
      unlinkedCasesCount = linkedCases.length;
      if (linkedCases.length > 0) {
        await db.cases
          .where('sampleId')
          .equals(id)
          .modify({ sampleId: undefined, updatedAt: Date.now() });
      }
      await db.samples.delete(id);
    });
    resetDelete();
    if (unlinkedCasesCount > 0) {
      setStatusNotice(`Deleted sample and unlinked it cleanly from ${unlinkedCasesCount} Court / AO case(s).`);
    }
  }

  async function updateSampleStatus(id: string, status: SampleStatus) {
    await changeSampleStatus(id, status);
  }

  return (
    <div className="space-y-3 lg:space-y-0 lg:h-full lg:flex lg:flex-col lg:gap-3 lg:min-h-0">
      <section className="sticky top-[49px] z-20 md:static bg-surface shrink-0 fso-card rounded-2xl p-3 sm:p-4 flex items-center justify-between gap-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <div className="p-1.5 rounded-xl bg-emerald-500/10 text-emerald-600 ring-1 ring-emerald-500/20 shrink-0">
              <FlaskConical className="w-4 h-4" />
            </div>
            <h1 className="text-sm sm:text-base font-bold text-ink truncate">
              <span className="sm:hidden">Food Samples</span>
              <span className="hidden sm:inline">Food Samples &amp; Money Spent (₹)</span>
            </h1>
          </div>
          <p className="text-[11px] sm:text-xs text-ink-muted mt-0.5 truncate sm:whitespace-normal">
            <span className="sm:hidden">{samples.length} sample(s) · ₹{totalReimbursement} spent</span>
            <span className="hidden sm:inline">
              Step 1: Tap + Log Sample when lifting food &rarr; App alerts you for Next-Day Dispatch, 14d Lab Report &amp; ₹ Reimbursement ({samples.length} samples · ₹{totalReimbursement} spent).
            </span>
          </p>
        </div>
        <button
          type="button"
          disabled={shops.length === 0}
          onClick={openNewSampleModal}
          className="inline-flex items-center gap-1.5 px-3 sm:px-4 py-2 rounded-xl text-xs font-semibold bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs hover:-translate-y-0.5 transition-transform disabled:opacity-40 cursor-pointer shrink-0"
        >
          <Plus className="w-4 h-4" />
          Log Sample
        </button>
      </section>

      {statusNotice && (
        <div role="status" className="shrink-0 p-2.5 rounded-xl bg-info-bg border border-info-border text-xs text-info-ink flex items-center justify-between gap-2">
          <span>{statusNotice}</span>
          <button type="button" onClick={() => setStatusNotice(null)} className="text-[11px] font-semibold underline cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto pane-scroll pr-1 p-0.5">
        {samples.length === 0 ? (
          <div className="fso-card rounded-2xl border-dashed p-8 text-center text-xs text-ink-muted">
            No samples logged yet. Add a shop first, then log Statutory / Enforcement (4-part) or Surveillance samples here.
          </div>
        ) : (
          <div className="space-y-3">
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
          {samples.slice(0, visibleLimit).map((smp) => {
            const shop = shopMap.get(smp.shopId);
            const sec77Days = daysDiffFromToday(smp.sec77LimitDate);
            const isFailed = smp.status === 'substandard' || smp.status === 'misbranded' || smp.status === 'unsafe';
            const showAllDates = Boolean(expandedDatesIds[smp.id]);

            const nextDeadlineText =
              smp.status === 'lifted'
                ? `Dispatch Due: ${formatDisplayDate(smp.dispatchDueDate)}`
                : smp.status === 'dispatched'
                ? `14d Lab Due: ${formatDisplayDate(smp.labReportDueDate)}`
                : smp.status === 'safe'
                ? 'Safe — Closed'
                : `Sec 77 Limit: ${formatDisplayDate(smp.sec77LimitDate)} (${sec77Days}d left)`;

            return (
              <div
                key={smp.id}
                className={`fso-card-interactive rounded-2xl p-4 space-y-2 text-xs ${
                  isFailed ? 'border-danger-border/70' : ''
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-mono font-bold text-brand-ink">{smp.sampleCode}</span>
                    <span className="mx-1.5 text-line">|</span>
                    <strong className="text-ink">{smp.foodItem}</strong>
                    <span className="ml-2 px-2 py-0.5 rounded-full bg-surface-muted text-ink-secondary font-semibold">
                      {smp.sampleType === 'statutory' ? 'Statutory / Enforcement' : 'Surveillance'}
                    </span>
                  </div>
                  <ThemeSelect
                    size="xs"
                    align="right"
                    ariaLabel={`Sample ${smp.sampleCode} status`}
                    menuTitle="Sample Status"
                    value={smp.status}
                    onChange={(val) => updateSampleStatus(smp.id, val as SampleStatus)}
                    className="w-full sm:w-auto sm:min-w-[185px]"
                    options={[
                      { value: 'lifted', label: 'Lifted (Dispatch Due)', badgeTone: 'warning' },
                      { value: 'dispatched', label: 'Dispatched to Lab & DO' },
                      { value: 'lab_received', label: 'Lab Report Received' },
                      { value: 'safe', label: 'Safe (Closed)', badgeTone: 'success' },
                      { value: 'substandard', label: 'Substandard (AO Sec 68)', badgeTone: 'danger' },
                      { value: 'misbranded', label: 'Misbranded (AO Sec 68)', badgeTone: 'danger' },
                      { value: 'unsafe', label: 'Unsafe (Court)', badgeTone: 'danger' },
                    ]}
                  />
                </div>

                <div className="text-ink-secondary flex flex-wrap gap-3">
                  <span>Shop: <strong>{shop?.shopName || 'Unknown'}</strong></span>
                  <span>Lifted: {formatDisplayDate(smp.sampleDate)}</span>
                  <span>Qty: {smp.quantityText || '—'}</span>
                  <span>Cost Paid: <strong>₹{smp.retailCostRs}</strong></span>
                </div>

                <div className="text-[11px] flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-line-subtle">
                  <div className="flex flex-wrap items-center gap-2 text-ink-muted">
                    {!showAllDates ? (
                      <>
                        <span
                          className={
                            sec77Days !== null && sec77Days <= 60 && smp.status !== 'lifted' && smp.status !== 'dispatched' && smp.status !== 'safe'
                              ? 'text-danger-ink font-bold'
                              : 'font-medium text-ink'
                          }
                        >
                          {nextDeadlineText}
                        </span>
                        <button
                          type="button"
                          onClick={() => toggleSampleDates(smp.id)}
                          className="text-[11px] font-semibold text-brand hover:underline cursor-pointer"
                        >
                          + All Dates
                        </button>
                      </>
                    ) : (
                      <>
                        <span>Dispatch Due: <strong className="text-ink">{formatDisplayDate(smp.dispatchDueDate)}</strong></span>
                        <span>14d Lab Due: <strong className="text-ink">{formatDisplayDate(smp.labReportDueDate)}</strong></span>
                        <span className={sec77Days !== null && sec77Days <= 60 ? 'text-danger-ink font-bold' : ''}>
                          Sec 77 Limit: {formatDisplayDate(smp.sec77LimitDate)} ({sec77Days}d left)
                        </span>
                        <button
                          type="button"
                          onClick={() => toggleSampleDates(smp.id)}
                          className="text-[11px] font-semibold text-ink-secondary hover:underline cursor-pointer"
                        >
                          Hide
                        </button>
                      </>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(smp.status === 'substandard' || smp.status === 'misbranded' || smp.status === 'unsafe') && (
                      <button
                        type="button"
                        onClick={async () => {
                          await createCaseFromFailedSample(smp);
                          router.push('/cases');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-brand text-brand-fg font-semibold hover:bg-brand-hover cursor-pointer"
                      >
                        <Briefcase className="w-3 h-3" />
                        {caseBySample.has(smp.id) ? 'Open Case' : 'Open AO/Court Case'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openEditSampleModal(smp)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-surface-muted border border-line text-ink-secondary hover:text-ink font-semibold cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteSample(smp.id)}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border font-semibold cursor-pointer ${
                        confirmDeleteId === smp.id
                          ? 'bg-danger-solid text-white border-danger-solid'
                          : 'bg-surface-muted border-line text-danger-ink hover:bg-danger-bg'
                      }`}
                    >
                      <Trash2 className="w-3 h-3" />
                      {confirmDeleteId === smp.id ? 'Confirm' : 'Delete'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
          </div>
          {samples.length > visibleLimit && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={() => setVisibleLimit((prev) => prev + 50)}
                className="px-4 py-2 rounded-xl text-xs font-semibold border border-line bg-surface text-ink hover:border-brand cursor-pointer"
              >
                Show More ({Math.min(50, samples.length - visibleLimit)} of {samples.length - visibleLimit} remaining)
              </button>
            </div>
          )}
          </div>
        )}
      </div>

      {modalOpen && (
        <ModalPortal onClose={() => setModalOpen(false)} zIndexClass="z-50" ariaLabel="Sample Entry">
          <form onSubmit={handleSaveSample} className="w-full sm:max-w-lg bg-surface rounded-t-2xl sm:rounded-2xl border border-line p-4 sm:p-5 space-y-3 max-h-[90dvh] overflow-y-auto pane-scroll overscroll-contain shadow-2xl">
            <div className="flex items-center justify-between border-b border-line-subtle pb-2">
              <h3 className="text-sm font-bold text-ink">
                {editingSampleId ? 'Edit Sample Entry' : 'Log Food Sample'}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)} className="p-1.5 rounded-lg text-ink-muted cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <div className="space-y-1 sm:col-span-2">
                <span className="font-semibold text-ink-secondary block">Shop / FBO *</span>
                <ThemeSelect
                  size="md"
                  ariaLabel="Select Shop / FBO"
                  menuTitle="Select Shop / FBO"
                  searchable
                  searchPlaceholder="Search shop name or FSSAI..."
                  value={shopId}
                  onChange={setShopId}
                  options={shopSelectOptions}
                />
              </div>
              <div className="space-y-1">
                <span className="font-semibold text-ink-secondary block">Sample Type</span>
                <ThemeSelect
                  size="md"
                  ariaLabel="Sample Type"
                  menuTitle="Sample Type"
                  value={sampleType}
                  onChange={(val) => setSampleType(val as SampleType)}
                  options={[
                    { value: 'statutory', label: 'Statutory (Sec 47 - 4 Parts) / Enforcement' },
                    { value: 'surveillance', label: 'Surveillance (Monitoring)' },
                  ]}
                />
              </div>
              <label className="space-y-1">
                <span className="font-semibold text-ink-secondary">Date Lifted *</span>
                <input required type="date" value={sampleDate} onChange={(e) => setSampleDate(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink" />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-ink-secondary">Food Item *</span>
                <input required type="text" value={foodItem} onChange={(e) => setFoodItem(e.target.value)} placeholder="e.g., Loose Paneer / Buffalo Milk" className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink" />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-ink-secondary">Sample Code (Auto if blank)</span>
                <input type="text" value={sampleCode} onChange={(e) => setSampleCode(e.target.value)} placeholder="e.g., MH-PUN-042" className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink" />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-ink-secondary">Quantity Lifted</span>
                <input type="text" value={quantityText} onChange={(e) => setQuantityText(e.target.value)} placeholder="e.g., 1000 g (4 x 250g)" className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink" />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-ink-secondary">Retail Cost Paid (₹)</span>
                <input type="number" min={0} value={retailCostRs} onChange={(e) => setRetailCostRs(e.target.value)} placeholder="e.g., 320" className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink" />
              </label>
            </div>
            {sampleError && (
              <div role="alert" className="p-2.5 rounded-xl bg-danger-bg border border-danger-border text-xs text-danger-ink">
                {sampleError}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModalOpen(false)} className="px-3.5 py-2 rounded-lg text-xs border border-line text-ink-secondary cursor-pointer">Cancel</button>
              <button type="submit" className="px-4 py-2 rounded-lg text-xs font-semibold bg-brand text-brand-fg hover:bg-brand-hover cursor-pointer">Save Sample</button>
            </div>
          </form>
        </ModalPortal>
      )}
    </div>
  );
}
