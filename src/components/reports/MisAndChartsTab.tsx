'use client';

import React, { useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { BarChart3, Briefcase, ClipboardCheck, Download, FileSpreadsheet, FileText, Printer } from 'lucide-react';
import ThemeSelect, { type ThemeSelectOption } from '@/components/ui/ThemeSelect';
import { useFsoData } from '@/context/FsoDataContext';
import { useWorkspaceSection } from '@/context/WorkspaceContext';
import { formatDisplayDate, todayISO } from '@/lib/db';
import { exportChargeHandoverWorkbook, exportMonthlyMisWorkbook } from '@/lib/excelEngine';
import type { DocCategory, StoredFile } from '@/lib/types';

const InspectionStatusDonut = dynamic(
  () => import('@/components/analytics/FsoCharts').then((m) => m.InspectionStatusDonut),
  { ssr: false, loading: () => <div className="h-52 rounded-2xl bg-surface-muted/60 animate-pulse" /> }
);
const MonthlyActivityBarChart = dynamic(
  () => import('@/components/analytics/FsoCharts').then((m) => m.MonthlyActivityBarChart),
  { ssr: false, loading: () => <div className="h-52 rounded-2xl bg-surface-muted/60 animate-pulse" /> }
);
const DocumentVaultBars = dynamic(
  () => import('@/components/analytics/FsoCharts').then((m) => m.DocumentVaultBars),
  { ssr: false, loading: () => <div className="h-44 rounded-2xl bg-surface-muted/60 animate-pulse" /> }
);

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function formatMonthLabel(ym: string): string {
  const m = ym.match(/^(\d{4})-(\d{2})$/);
  if (!m) return ym;
  const idx = Number(m[2]) - 1;
  return `${MONTH_NAMES[idx] || m[2]} ${m[1]}`;
}

export default function MisAndChartsTab({
  onStatusMsg,
  onPreviewFile,
  onOpenRegisterModal,
}: {
  onStatusMsg: (msg: string | null) => void;
  onPreviewFile: (file: StoredFile) => void;
  onOpenRegisterModal?: () => void;
}) {
  const router = useRouter();
  const { profile, shops, files, inspections, samples, cases, shopMap } = useFsoData();
  const { draft, update } = useWorkspaceSection('reports');
  const { selectedMonth } = draft;
  const setSelectedMonth = (val: string) => update({ selectedMonth: val });

  const [exportingMis, setExportingMis] = useState(false);
  const [exportingHandover, setExportingHandover] = useState(false);
  const [selectedBarGroup, setSelectedBarGroup] = useState<{
    label: string;
    cats: DocCategory[];
  } | null>(null);

  const monthOptions: ThemeSelectOption[] = useMemo(() => {
    const counts = new Map<string, number>();
    for (const ins of inspections) {
      const ym = ins.visitDate?.slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(ym)) counts.set(ym, (counts.get(ym) || 0) + 1);
    }
    for (const smp of samples) {
      const ym = smp.sampleDate?.slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(ym)) counts.set(ym, (counts.get(ym) || 0) + 1);
    }

    const ymSet = new Set<string>(counts.keys());
    const [baseY, baseM] = todayISO().slice(0, 7).split('-').map(Number);
    if (baseY && baseM) {
      for (let offset = -12; offset <= 12; offset++) {
        const d = new Date(Date.UTC(baseY, baseM - 1 + offset, 1));
        const y = d.getUTCFullYear();
        const m = String(d.getUTCMonth() + 1).padStart(2, '0');
        ymSet.add(`${y}-${m}`);
      }
    }
    if (/^\d{4}-\d{2}$/.test(selectedMonth)) ymSet.add(selectedMonth);

    return Array.from(ymSet)
      .sort((a, b) => b.localeCompare(a))
      .map((ym) => {
        const c = counts.get(ym) || 0;
        return {
          value: ym,
          label: formatMonthLabel(ym),
          badge: c > 0 ? String(c) : undefined,
          badgeTone: c > 0 ? ('brand' as const) : ('default' as const),
        };
      });
  }, [inspections, samples, selectedMonth]);

  const misSummary = useMemo(() => {
    const mIns = inspections.filter((i) => i.visitDate.startsWith(selectedMonth));
    const mSmp = samples.filter((s) => s.sampleDate.startsWith(selectedMonth));
    return {
      monthInspections: mIns,
      monthSamples: mSmp,
      cleanCount: mIns.filter((i) => i.outcome === 'clean').length,
      noticesCount: mIns.filter((i) => i.outcome === 'notice_sec32').length,
      answersCount: mIns.filter((i) => Boolean(i.answersReceivedDate)).length,
      reinspectedCount: mIns.filter((i) => Boolean(i.reinspectionCompletedDate)).length,
      panchnamaCount: mIns.filter((i) => i.outcome === 'panchnama_seizure').length,
      statSamples: mSmp.filter((s) => s.sampleType === 'statutory').length,
      survSamples: mSmp.filter((s) => s.sampleType === 'surveillance').length,
      sampleCostRs: mSmp.reduce((sum, s) => sum + (s.retailCostRs || 0), 0),
      activeCasesCount: cases.filter((c) => c.status !== 'closed').length,
    };
  }, [inspections, samples, cases, selectedMonth]);

  const barMatchedFiles = useMemo(() => {
    if (!selectedBarGroup) return [];
    const catSet = new Set(selectedBarGroup.cats);
    return files.filter((f) => catSet.has(f.docCategory));
  }, [files, selectedBarGroup]);

  async function handleExportMis() {
    setExportingMis(true);
    onStatusMsg(null);
    try {
      await exportMonthlyMisWorkbook(selectedMonth);
      onStatusMsg(`Generated Monthly MIS Excel workbook for ${selectedMonth}!`);
    } catch (err) {
      onStatusMsg(err instanceof Error ? err.message : 'Excel export failed.');
    } finally {
      setExportingMis(false);
    }
  }

  async function handleExportHandover() {
    setExportingHandover(true);
    onStatusMsg(null);
    try {
      await exportChargeHandoverWorkbook();
      onStatusMsg('Generated FSO Transfer Charge Handover Excel pack!');
    } catch (err) {
      onStatusMsg(err instanceof Error ? err.message : 'Handover export failed.');
    } finally {
      setExportingHandover(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="no-print sticky top-[95px] z-10 lg:static bg-canvas/95 backdrop-blur-md -mx-3 px-3 pt-1 pb-1.5 border-b border-line-subtle/50 lg:bg-transparent lg:backdrop-blur-none lg:mx-0 lg:px-0 lg:pt-0 lg:pb-0 lg:border-b-0">
        <section className="fso-card bg-surface rounded-2xl border border-line-subtle p-2.5 sm:p-4 space-y-2 sm:space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <FileSpreadsheet className="w-4 h-4 sm:w-5 sm:h-5 text-brand shrink-0" />
                  <h1 className="text-xs sm:text-base font-bold text-ink truncate">
                    <span className="sm:hidden">Monthly MIS &amp; Reports</span>
                    <span className="hidden sm:inline">Monthly MIS Excel, Charge Handover &amp; Printable PDF</span>
                  </h1>
                </div>
                {onOpenRegisterModal && (
                  <button
                    type="button"
                    disabled={inspections.length === 0}
                    onClick={onOpenRegisterModal}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-semibold bg-brand-soft text-brand-ink border border-brand-border hover:opacity-90 disabled:opacity-50 cursor-pointer shrink-0 whitespace-nowrap"
                    title="Open 18-Column Improvement Register Modal"
                  >
                    <ClipboardCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>View Register</span>
                  </button>
                )}
              </div>
              <p className="hidden sm:block text-xs text-ink-muted mt-0.5">
                Exports a 4-sheet Monthly MIS Excel workbook or prints the A4 Monthly Performance Summary PDF below, alongside your live Work &amp; Evidence Charts.
              </p>
            </div>

            <div className="w-full sm:w-56 shrink-0">
              <ThemeSelect
                size="md"
                ariaLabel="Select report month"
                menuTitle="Select Report Month"
                searchable
                searchPlaceholder="Search month or year..."
                value={selectedMonth}
                onChange={(val) => setSelectedMonth(val)}
                options={monthOptions}
              />
            </div>
          </div>

          <div className="grid grid-cols-3 sm:flex sm:flex-wrap items-center gap-1.5 sm:gap-2 text-[11px] sm:text-xs">
            <button
              type="button"
              disabled={exportingMis}
              onClick={handleExportMis}
              className="inline-flex items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-3.5 py-2 rounded-xl font-semibold bg-action-dark text-action-dark-fg hover:bg-action-dark-hover disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
              <span className="sm:hidden truncate">{exportingMis ? 'Saving...' : 'MIS Excel'}</span>
              <span className="hidden sm:inline">{exportingMis ? 'Generating...' : 'Export Monthly MIS (.xlsx)'}</span>
            </button>

            <button
              type="button"
              disabled={exportingHandover}
              onClick={handleExportHandover}
              className="inline-flex items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-3.5 py-2 rounded-xl font-semibold bg-surface-muted text-ink border border-line hover:border-brand disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <Briefcase className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-brand shrink-0" />
              <span className="sm:hidden truncate">{exportingHandover ? 'Saving...' : 'Handover'}</span>
              <span className="hidden sm:inline">{exportingHandover ? 'Preparing...' : 'Charge Handover (.xlsx)'}</span>
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-3.5 py-2 rounded-xl font-semibold bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs hover:opacity-95 cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
              <span className="sm:hidden truncate">Print PDF</span>
              <span className="hidden sm:inline">Print Monthly MIS PDF</span>
            </button>
          </div>
        </section>
      </div>

      {/* Printable A4 Monthly MIS Summary Sheet */}
      <article className="bg-white rounded-2xl border border-slate-300 p-5 sm:p-7 space-y-4 text-slate-900 shadow-xs print:border-0 print:shadow-none print:p-3 print-reset-scroll">
        <div className="text-center border-b border-slate-300 pb-3 space-y-1">
          <div className="text-sm font-bold tracking-wide">FOOD AND DRUG ADMINISTRATION, MAHARASHTRA STATE</div>
          <div className="text-xs font-medium text-slate-700">
            MONTHLY ENFORCEMENT &amp; MIS SUMMARY REPORT — {selectedMonth}
          </div>
          <div className="text-[11px] text-slate-600">
            Officer: {profile?.name || 'Food Safety Officer'} · Jurisdiction:{' '}
            {[profile?.talukaWard, profile?.district].filter(Boolean).join(', ') || 'Maharashtra'} · Generated:{' '}
            {formatDisplayDate(todayISO())}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
          <div className="p-2.5 rounded-lg border border-slate-300 bg-slate-50">
            <div className="text-slate-600">Inspections ({selectedMonth})</div>
            <div className="text-lg font-bold">{misSummary.monthInspections.length}</div>
          </div>
          <div className="p-2.5 rounded-lg border border-slate-300 bg-slate-50">
            <div className="text-slate-600">Sec 32 Notices / Replies</div>
            <div className="text-lg font-bold">
              {misSummary.noticesCount} / {misSummary.answersCount}
            </div>
          </div>
          <div className="p-2.5 rounded-lg border border-slate-300 bg-slate-50">
            <div className="text-slate-600">Samples (Stat / Surv)</div>
            <div className="text-lg font-bold">
              {misSummary.statSamples} / {misSummary.survSamples}
            </div>
          </div>
          <div className="p-2.5 rounded-lg border border-slate-300 bg-slate-50">
            <div className="text-slate-600">Sample Purchase Cost</div>
            <div className="text-lg font-bold">₹{misSummary.sampleCostRs}/-</div>
          </div>
        </div>

        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="bg-slate-100 border border-slate-300">
              <th className="p-2 text-left border-r border-slate-300">Enforcement Parameter</th>
              <th className="p-2 text-right">Count / Value</th>
            </tr>
          </thead>
          <tbody>
            {[
              ['Total FBO Shops in Directory', String(shops.length)],
              ['Clean Visits (No Notice)', String(misSummary.cleanCount)],
              ['Re-Inspections Completed', String(misSummary.reinspectedCount)],
              ['Panchnama / Seizure Actions', String(misSummary.panchnamaCount)],
              ['Active AO (Sec 68) & Court Cases', String(misSummary.activeCasesCount)],
            ].map(([k, v]) => (
              <tr key={k} className="border border-slate-300">
                <td className="p-2 border-r border-slate-300 font-medium">{k}</td>
                <td className="p-2 text-right font-bold tabular-nums">{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </article>

      {/* Work & Evidence Charts (hidden from A4 print) */}
      <div className="no-print space-y-3 pt-1">
        <div className="flex items-center gap-2 px-1">
          <BarChart3 className="w-4 h-4 text-brand shrink-0" />
          <h2 className="text-sm font-bold text-ink">Work &amp; Evidence Charts</h2>
        </div>
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <InspectionStatusDonut
            shops={shops}
            onStatusClick={(statusKey) => router.push(`/fbos?status=${encodeURIComponent(statusKey)}`)}
          />
          <MonthlyActivityBarChart inspections={inspections} samples={samples} />
        </section>
        <DocumentVaultBars
          files={files}
          onGroupClick={(label, cats) => setSelectedBarGroup({ label, cats })}
        />
        {selectedBarGroup && (
          <section className="bg-surface rounded-2xl border border-brand-border p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-bold text-ink">
                {selectedBarGroup.label} ({barMatchedFiles.length} file(s))
              </span>
              <button
                type="button"
                onClick={() => setSelectedBarGroup(null)}
                className="text-brand font-semibold hover:underline cursor-pointer"
              >
                Close
              </button>
            </div>
            {barMatchedFiles.length === 0 ? (
              <div className="text-xs text-ink-muted">No files stored in this category yet.</div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2">
                {barMatchedFiles.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => onPreviewFile(f)}
                    className="text-left p-2.5 rounded-xl bg-surface-muted border border-line-subtle hover:border-brand flex items-start justify-between gap-2 cursor-pointer"
                  >
                    <div className="flex items-start gap-2 min-w-0">
                      <FileText className="w-4 h-4 text-brand shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-ink truncate">{f.fileName}</div>
                        <div className="text-[11px] text-ink-muted truncate">
                          {(f.shopId && shopMap.get(f.shopId)?.shopName) || 'Unfiled Inbox'}
                        </div>
                      </div>
                    </div>
                    <span className="text-[11px] font-semibold text-brand shrink-0">Open</span>
                  </button>
                ))}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
