'use client';

import React, { useCallback, useMemo, useState } from 'react';
import Link from 'next/link';
import { Briefcase, CalendarPlus, Plus, Trash2, X } from 'lucide-react';
import { useFsoData } from '@/context/FsoDataContext';
import { useWorkspaceSection } from '@/context/WorkspaceContext';
import { useAutoResetConfirm } from '@/hooks/useAutoResetConfirm';
import { db, daysDiffFromToday, formatDisplayDate } from '@/lib/db';
import { createCaseRecord, updateCaseRecord } from '@/lib/caseActions';
import { downloadCalendarEventIcs } from '@/lib/caseExporter';
import { clampNonNegativeNumber, isValidIsoDate } from '@/lib/validation';
import type { LegalCaseRecord } from '@/lib/types';
import ModalPortal from '@/components/ui/ModalPortal';
import ThemeSelect from '@/components/ui/ThemeSelect';

const CASE_TYPE_LABELS: Record<LegalCaseRecord['caseType'], string> = {
  ao_sec68: 'AO Adjudication (Sec 68)',
  court_unsafe: 'JMFC / Special Court (Unsafe Food)',
  compounding_sec69: 'Compounding (Sec 69)',
  gutka_police: 'Gutka / Police FIR Raid',
};

const CASE_STATUS_LABELS: Record<LegalCaseRecord['status'], string> = {
  do_sanction_pending: 'DO Sanction Pending',
  filed: 'Filed (AO / Court)',
  hearing: 'Hearing Stage',
  penalty_ordered: 'Penalty / Order Passed',
  closed: 'Closed',
};

export default function CasesPage() {
  const { draft: caseDraft, update: updateCaseDraft } = useWorkspaceSection('cases');
  const { shops, samples, cases } = useFsoData();

  const { armedId: confirmDeleteId, arm: armDelete, reset: resetDelete } = useAutoResetConfirm();
  const [visibleLimit, setVisibleLimit] = useState(50);
  const [caseError, setCaseError] = useState<string | null>(null);
  const { modalOpen, shopId, sampleId, caseType, caseNumber, nextHearingDate, sec77LimitDate, notes } =
    caseDraft;

  const setModalOpen = useCallback((val: boolean) => updateCaseDraft({ modalOpen: val }), [updateCaseDraft]);
  const setShopId = useCallback((val: string) => updateCaseDraft({ shopId: val }), [updateCaseDraft]);
  const setSampleId = useCallback((val: string) => updateCaseDraft({ sampleId: val }), [updateCaseDraft]);
  const setCaseType = useCallback(
    (val: LegalCaseRecord['caseType']) => updateCaseDraft({ caseType: val }),
    [updateCaseDraft]
  );
  const setCaseNumber = useCallback((val: string) => updateCaseDraft({ caseNumber: val }), [updateCaseDraft]);
  const setNextHearingDate = useCallback(
    (val: string) => updateCaseDraft({ nextHearingDate: val }),
    [updateCaseDraft]
  );
  const setSec77LimitDate = useCallback(
    (val: string) => updateCaseDraft({ sec77LimitDate: val }),
    [updateCaseDraft]
  );
  const setNotes = useCallback((val: string) => updateCaseDraft({ notes: val }), [updateCaseDraft]);

  const shopMap = useMemo(() => new Map(shops.map((s) => [s.id, s])), [shops]);
  const sampleMap = useMemo(() => new Map(samples.map((s) => [s.id, s])), [samples]);
  const shopSelectOptions = useMemo(
    () =>
      shops.map((s) => ({
        value: s.id,
        label: s.shopName,
        description: s.fssaiNo ? `FSSAI: ${s.fssaiNo}` : s.wardArea || undefined,
      })),
    [shops]
  );
  const sampleSelectOptions = useMemo(
    () => [
      { value: '', label: 'None' },
      ...samples
        .filter((s) => s.shopId === shopId)
        .map((s) => ({
          value: s.id,
          label: `${s.sampleCode} · ${s.foodItem}`,
        })),
    ],
    [samples, shopId]
  );

  async function handleSaveCase(e: React.FormEvent) {
    e.preventDefault();
    setCaseError(null);
    if (!shopId) {
      setCaseError('Select a Shop / FBO first.');
      return;
    }
    if (nextHearingDate && !isValidIsoDate(nextHearingDate)) {
      setCaseError('Enter a valid Next Hearing Date.');
      return;
    }
    if (sec77LimitDate && !isValidIsoDate(sec77LimitDate)) {
      setCaseError('Enter a valid Sec 77 1-Year Limit Date.');
      return;
    }
    const linkedSample = sampleId ? sampleMap.get(sampleId) : undefined;
    try {
      await createCaseRecord({
        shopId,
        sampleId: sampleId || undefined,
        caseType,
        caseNumber,
        nextHearingDate: nextHearingDate || undefined,
        sec77LimitDate: sec77LimitDate || linkedSample?.sec77LimitDate,
        status: caseNumber.trim() ? 'filed' : 'do_sanction_pending',
        notes,
      });
      setModalOpen(false);
      setCaseNumber('');
      setNextHearingDate('');
      setSec77LimitDate('');
      setNotes('');
      setSampleId('');
    } catch (err) {
      setCaseError(err instanceof Error ? err.message : 'Failed to save case.');
    }
  }

  async function handleDeleteCase(id: string) {
    if (confirmDeleteId !== id) {
      armDelete(id);
      return;
    }
    await db.cases.delete(id);
    resetDelete();
  }

  return (
    <div className="space-y-3 lg:space-y-0 lg:h-full lg:flex lg:flex-col lg:gap-3 lg:min-h-0">
      <section className="sticky top-[49px] z-20 md:static bg-surface shrink-0 fso-card rounded-2xl p-3 sm:p-4 flex items-center justify-between gap-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <div className="p-1.5 rounded-xl bg-indigo-500/10 text-indigo-600 ring-1 ring-indigo-500/20 shrink-0">
              <Briefcase className="w-4 h-4" />
            </div>
            <h1 className="text-sm sm:text-base font-bold text-ink truncate">
              <span className="sm:hidden">Court &amp; AO Cases</span>
              <span className="hidden sm:inline">Court &amp; AO Cases — Hearings &amp; Deadlines</span>
            </h1>
          </div>
          <p className="text-[11px] sm:text-xs text-ink-muted mt-0.5 truncate sm:whitespace-normal">
            <span className="sm:hidden">{cases.length} active case(s) · DO Sanctions &amp; Sec 77</span>
            <span className="hidden sm:inline">
              Keep track of DO permissions, next hearing dates, fines ordered &amp; 1-year filing limits ({cases.length} case(s)).
            </span>
          </p>
        </div>

        <button
          type="button"
          disabled={shops.length === 0}
          onClick={() => {
            setCaseError(null);
            setShopId(shops[0]?.id || '');
            setSec77LimitDate('');
            setModalOpen(true);
          }}
          className="inline-flex items-center gap-1.5 px-3 sm:px-4 py-2 rounded-xl text-xs font-semibold bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs hover:-translate-y-0.5 transition-transform disabled:opacity-40 cursor-pointer shrink-0"
        >
          <Plus className="w-4 h-4" />
          Add Case
        </button>
      </section>

      <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto pane-scroll pr-1 p-0.5">
        {cases.length === 0 ? (
          <div className="fso-card rounded-2xl border-dashed p-8 text-center text-xs text-ink-muted">
            No active legal cases yet. You can add one here or create directly from a failed sample on the Samples tab.
          </div>
        ) : (
          <div className="space-y-3">
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
          {cases.slice(0, visibleLimit).map((c) => {
            const shop = shopMap.get(c.shopId);
            const smp = c.sampleId ? sampleMap.get(c.sampleId) : undefined;
            const sec77Days = daysDiffFromToday(c.sec77LimitDate);
            const hearingDays = daysDiffFromToday(c.nextHearingDate);
            const isFiledOrClosed = c.status !== 'do_sanction_pending';

            return (
              <div
                key={c.id}
                className="fso-card-interactive rounded-2xl p-4 space-y-2.5 text-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Link href={`/fbos?shopId=${c.shopId}`} className="text-sm font-bold text-ink hover:underline">
                        {shop?.shopName || 'Unknown Shop'}
                      </Link>
                      <span className="px-2 py-0.5 rounded-full bg-surface-muted text-ink-secondary font-semibold">
                        {CASE_TYPE_LABELS[c.caseType]}
                      </span>
                      {c.caseNumber && (
                        <span className="px-2 py-0.5 rounded-full bg-brand-soft text-brand-ink border border-brand-border font-mono font-semibold">
                          #{c.caseNumber}
                        </span>
                      )}
                    </div>
                    {smp && (
                      <div className="text-[11px] text-ink-muted mt-0.5">
                        Linked Sample: <strong className="font-mono">{smp.sampleCode}</strong> ({smp.foodItem} · {smp.status})
                      </div>
                    )}
                  </div>

                  <ThemeSelect
                    size="xs"
                    align="right"
                    ariaLabel={`Case status for ${shop?.shopName || 'shop'}`}
                    menuTitle="Case Status"
                    value={c.status}
                    onChange={(val) => updateCaseRecord(c.id, { status: val as LegalCaseRecord['status'] })}
                    className="w-full sm:w-auto sm:min-w-[180px]"
                    options={(Object.keys(CASE_STATUS_LABELS) as LegalCaseRecord['status'][]).map((st) => ({
                      value: st,
                      label: CASE_STATUS_LABELS[st],
                    }))}
                  />
                </div>

                {c.notes && <p className="text-ink-secondary">{c.notes}</p>}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-line-subtle">
                  <label className="space-y-0.5">
                    <span className="text-[11px] font-semibold text-ink-muted">Case / Reg No.</span>
                    <input
                      type="text"
                      defaultValue={c.caseNumber || ''}
                      onBlur={(e) => updateCaseRecord(c.id, { caseNumber: e.target.value.trim() || undefined })}
                      placeholder="e.g., AO/2026/114"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-line bg-surface-muted text-ink"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[11px] font-semibold text-ink-muted">Next Hearing Date</span>
                    <input
                      type="date"
                      value={c.nextHearingDate || ''}
                      onChange={(e) => updateCaseRecord(c.id, { nextHearingDate: e.target.value || undefined })}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-line bg-surface-muted text-ink"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[11px] font-semibold text-ink-muted">Penalty Ordered (₹)</span>
                    <input
                      type="number"
                      min={0}
                      defaultValue={c.penaltyAmountRs || ''}
                      onBlur={(e) => {
                        const cleanPenalty = clampNonNegativeNumber(e.target.value);
                        if (Number(e.target.value) < 0) {
                          e.target.value = cleanPenalty ? String(cleanPenalty) : '';
                        }
                        updateCaseRecord(c.id, { penaltyAmountRs: cleanPenalty > 0 ? cleanPenalty : undefined });
                      }}
                      placeholder="0"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-line bg-surface-muted text-ink"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
                  <div className="flex flex-wrap items-center gap-3">
                    {c.sec77LimitDate && (
                      <span
                        className={
                          !isFiledOrClosed && sec77Days !== null && sec77Days <= 60
                            ? 'text-danger-ink font-bold'
                            : 'text-ink-muted'
                        }
                      >
                        Sec 77 1-Yr Bar: {formatDisplayDate(c.sec77LimitDate)}
                        {sec77Days !== null ? ` (${sec77Days}d left)` : ''}
                      </span>
                    )}
                    {c.nextHearingDate && hearingDays !== null && (
                      <span className={hearingDays <= 3 ? 'text-brand-ink font-bold' : 'text-ink-muted'}>
                        Hearing: {formatDisplayDate(c.nextHearingDate)} ({hearingDays === 0 ? 'Today' : `${hearingDays}d`})
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-1.5 w-full sm:w-auto shrink-0">
                    {c.nextHearingDate && shop && (
                      <button
                        type="button"
                        onClick={() =>
                          downloadCalendarEventIcs(
                            `fso-hearing-${c.id}`,
                            `FSO Hearing (${CASE_TYPE_LABELS[c.caseType]}): ${shop.shopName}`,
                            'Collectorate AO / Magistrate Court',
                            `Case #${c.caseNumber || 'Pending'} | ${c.notes || ''}`,
                            c.nextHearingDate!,
                            `hearing-${shop.shopName}`
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-surface-muted border border-line font-semibold text-ink hover:opacity-85 cursor-pointer"
                      >
                        <CalendarPlus className="w-3.5 h-3.5 text-brand" />
                        Add Hearing (.ics)
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleDeleteCase(c.id)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border font-semibold cursor-pointer ${
                        confirmDeleteId === c.id
                          ? 'bg-danger-solid text-white border-danger-solid'
                          : 'bg-surface-muted border-line text-danger-ink hover:bg-danger-bg'
                      }`}
                    >
                      <Trash2 className="w-3 h-3" />
                      {confirmDeleteId === c.id ? 'Confirm Delete' : 'Delete'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
          </div>
          {cases.length > visibleLimit && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={() => setVisibleLimit((prev) => prev + 50)}
                className="px-4 py-2 rounded-xl text-xs font-semibold border border-line bg-surface text-ink hover:border-brand cursor-pointer"
              >
                Show More ({Math.min(50, cases.length - visibleLimit)} of {cases.length - visibleLimit} remaining)
              </button>
            </div>
          )}
          </div>
        )}
      </div>

      {modalOpen && (
        <ModalPortal onClose={() => setModalOpen(false)} zIndexClass="z-50" ariaLabel="New Legal Case">
          <form onSubmit={handleSaveCase} className="w-full sm:max-w-lg bg-surface rounded-t-2xl sm:rounded-2xl border border-line p-4 sm:p-5 space-y-3 max-h-[90dvh] overflow-y-auto pane-scroll overscroll-contain shadow-2xl">
            <div className="flex items-center justify-between border-b border-line-subtle pb-2">
              <h3 className="text-sm font-bold text-ink">New AO / Court / Compounding Case</h3>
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
                <span className="font-semibold text-ink-secondary block">Case Forum</span>
                <ThemeSelect
                  size="md"
                  ariaLabel="Case Forum"
                  menuTitle="Case Forum"
                  value={caseType}
                  onChange={(val) => setCaseType(val as LegalCaseRecord['caseType'])}
                  options={[
                    { value: 'ao_sec68', label: 'AO Adjudication (Sec 68)' },
                    { value: 'court_unsafe', label: 'Court (Unsafe Sec 59)' },
                    { value: 'compounding_sec69', label: 'Compounding (Sec 69)' },
                    { value: 'gutka_police', label: 'Gutka / Police FIR' },
                  ]}
                />
              </div>
              <div className="space-y-1">
                <span className="font-semibold text-ink-secondary block">Linked Sample (Optional)</span>
                <ThemeSelect
                  size="md"
                  ariaLabel="Linked Sample"
                  menuTitle="Linked Sample"
                  value={sampleId}
                  onChange={setSampleId}
                  options={sampleSelectOptions}
                />
              </div>
              <label className="space-y-1">
                <span className="font-semibold text-ink-secondary">Case Number (if filed)</span>
                <input type="text" value={caseNumber} onChange={(e) => setCaseNumber(e.target.value)} placeholder="e.g., AO/2026/089" className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink" />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-ink-secondary">Next Hearing Date</span>
                <input type="date" value={nextHearingDate} onChange={(e) => setNextHearingDate(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink" />
              </label>
              <label className="space-y-1 sm:col-span-2">
                <span className="font-semibold text-ink-secondary">Sec 77 1-Year Limit Date (Optional, defaults +365d)</span>
                <input type="date" value={sec77LimitDate} onChange={(e) => setSec77LimitDate(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink" />
              </label>
              <label className="space-y-1 sm:col-span-2">
                <span className="font-semibold text-ink-secondary">Notes</span>
                <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink" />
              </label>
            </div>
            {caseError && (
              <div role="alert" className="p-2.5 rounded-xl bg-danger-bg border border-danger-border text-xs text-danger-ink">
                {caseError}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModalOpen(false)} className="px-3.5 py-2 rounded-lg text-xs border border-line text-ink-secondary cursor-pointer">Cancel</button>
              <button type="submit" className="px-4 py-2 rounded-lg text-xs font-semibold bg-brand text-brand-fg hover:bg-brand-hover cursor-pointer">Create Case</button>
            </div>
          </form>
        </ModalPortal>
      )}
    </div>
  );
}
