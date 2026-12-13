'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertTriangle,
  Briefcase,
  CalendarPlus,
  CheckCircle2,
  ClipboardCheck,
  FileText,
  FileUp,
  FlaskConical,
  Inbox,
  Search,
  Sparkles,
  Store,
  Trash2,
} from 'lucide-react';
import AssigneeSelect from '@/components/field/AssigneeSelect';
import FileDropzone from '@/components/field/FileDropzone';
import FilePreviewModal from '@/components/field/FilePreviewModal';
import { VisitEntryForm } from '@/components/field/QuickVisitModal';
import { useWorkspaceDrafts } from '@/context/WorkspaceContext';
import { db, daysDiffFromToday, formatBytes, formatDisplayDate, todayISO } from '@/lib/db';
import { downloadReinspectionCalendarIcs } from '@/lib/caseExporter';
import { clearSampleDemoData, loadSampleDemoData } from '@/lib/demoData';
import { normalizeSearchText } from '@/lib/marathiTools';
import {
  collectKnownOfficerNames,
  computeCombinedStage,
  isRecordForOfficer,
  tagInspectionsToOfficer,
  untagInspections,
} from '@/lib/registerSync';
import type { FboShop, InspectionRecord, StoredFile } from '@/lib/types';

export default function HomePage() {
  const { drafts, updateSection } = useWorkspaceDrafts();
  const profile = useLiveQuery(() => db.profile.get('default'), []);
  const shops = useLiveQuery(() => db.shops.orderBy('shopName').toArray(), [], []);
  const files = useLiveQuery(() => db.files.orderBy('createdAt').reverse().toArray(), [], []);
  const inspections = useLiveQuery(() => db.inspections.orderBy('createdAt').reverse().toArray(), [], []);
  const samples = useLiveQuery(() => db.samples.orderBy('createdAt').reverse().toArray(), [], []);
  const cases = useLiveQuery(() => db.cases.orderBy('createdAt').reverse().toArray(), [], []);

  const { globalQuery, rightTab } = drafts.home;
  const effectiveRightTab: 'alerts' | 'deadlines' = rightTab === 'deadlines' ? 'deadlines' : 'alerts';
  const setGlobalQuery = (val: string) => updateSection('home', { globalQuery: val });
  const setRightTab = (val: 'alerts' | 'deadlines') => updateSection('home', { rightTab: val });

  const [previewFile, setPreviewFile] = useState<StoredFile | null>(null);
  const [captureMode, setCaptureMode] = useState<'upload' | 'manual'>('upload');
  const [mobileSection, setMobileSection] = useState<'capture' | 'alerts' | 'deadlines'>('capture');
  const [demoBusy, setDemoBusy] = useState(false);

  const shopMap = useMemo(() => {
    const map = new Map<string, FboShop>();
    for (const s of shops) map.set(s.id, s);
    return map;
  }, [shops]);

  const myOfficerName = (profile?.registerFsoName || profile?.name || '').trim();
  const knownOfficers = useMemo(
    () => collectKnownOfficerNames(shops, inspections, myOfficerName),
    [shops, inspections, myOfficerName]
  );

  const hasDemoData = useMemo(() => shops.some((s) => s.tags?.includes('demo')), [shops]);
  const inboxFiles = useMemo(
    () => files.filter((f) => f.linkedEntityType === 'inbox' || (!f.shopId && f.linkedEntityType !== 'general')),
    [files]
  );
  const totalSampleCost = useMemo(
    () => samples.reduce((sum, s) => sum + (s.retailCostRs || 0), 0),
    [samples]
  );

  const alerts = useMemo(() => {
    const list: {
      id: string;
      kind: 'answers_received' | 'notice_overdue' | 'notice_due_soon';
      shop: FboShop;
      inspection: InspectionRecord;
      dueDate: string;
      diffDays: number;
      label: string;
    }[] = [];

    const officerName = profile?.registerFsoName;
    for (const ins of inspections) {
      if (ins.outcome !== 'notice_sec32') continue;
      const shop = shopMap.get(ins.shopId);
      if (!shop) continue;
      if (officerName && !isRecordForOfficer(ins, officerName, shop)) continue;

      const stage = computeCombinedStage(ins);
      if (stage === 'completed_closed') continue;

      const tagNote =
        ins.taggedToFsoName && ins.assignedFsoName && ins.taggedToFsoName !== ins.assignedFsoName
          ? `[Tagged from ${ins.assignedFsoName}] `
          : '';

      if (stage === 'notice_pending') {
        const due = ins.visitDate || todayISO();
        list.push({
          id: ins.id,
          kind: 'notice_overdue',
          shop,
          inspection: ins,
          dueDate: due,
          diffDays: daysDiffFromToday(due) ?? 0,
          label: `${tagNote}Inspection Done — Issue & Upload Sec 32 Notice`,
        });
      } else if (stage === 'reply_received_reinspection_due') {
        const due = ins.reinspectionDueDate || ins.answersReceivedDate || ins.visitDate || todayISO();
        const diff = daysDiffFromToday(due) ?? 0;
        const replyInfo = ins.answersReceivedDate
          ? formatDisplayDate(ins.answersReceivedDate)
          : ins.replyInwardRef
            ? `Inward Ref #${ins.replyInwardRef}`
            : 'Reply Logged';
        list.push({
          id: ins.id,
          kind: 'answers_received',
          shop,
          inspection: ins,
          dueDate: due,
          diffDays: diff,
          label: `${tagNote}FBO Answers Received (${replyInfo}) — Re-Inspect Now!`,
        });
      } else if (stage === 'followup_done_pending_close') {
        const due = ins.reinspectionCompletedDate || ins.visitDate || todayISO();
        list.push({
          id: ins.id,
          kind: 'notice_due_soon',
          shop,
          inspection: ins,
          dueDate: due,
          diffDays: daysDiffFromToday(due) ?? 0,
          label: `${tagNote}Follow-Up Done — Mark Closed on FoSCoS`,
        });
      } else if (ins.noticeDueDate) {
        const diff = daysDiffFromToday(ins.noticeDueDate) ?? 0;
        if (diff <= 0) {
          list.push({
            id: ins.id,
            kind: 'notice_overdue',
            shop,
            inspection: ins,
            dueDate: ins.noticeDueDate,
            diffDays: diff,
            label: `${tagNote}14+ Day Notice Expired (${Math.abs(diff)}d ago, no reply) — Re-Inspect / Escalate`,
          });
        } else if (diff <= 7) {
          list.push({
            id: ins.id,
            kind: 'notice_due_soon',
            shop,
            inspection: ins,
            dueDate: ins.noticeDueDate,
            diffDays: diff,
            label: `${tagNote}Sec 32 Notice deadline in ${diff} day(s)`,
          });
        }
      }
    }

    return list.sort((a, b) => a.diffDays - b.diffDays);
  }, [inspections, shopMap, profile?.registerFsoName]);

  const legalDeadlines = useMemo(() => {
    const items: {
      id: string;
      href: string;
      title: string;
      detail: string;
      dueDate: string;
      diffDays: number;
      urgent: boolean;
      kind: 'sample' | 'case';
    }[] = [];

    for (const smp of samples) {
      const shop = shopMap.get(smp.shopId);
      const shopLabel = shop ? shop.shopName : 'Shop';
      if (smp.status === 'lifted') {
        const diff = daysDiffFromToday(smp.dispatchDueDate) ?? 0;
        items.push({
          id: `disp-${smp.id}`,
          href: '/samples',
          kind: 'sample',
          title: `Dispatch Sample ${smp.sampleCode} (${smp.foodItem})`,
          detail: `${shopLabel} · Next-Working-Day dispatch required`,
          dueDate: smp.dispatchDueDate,
          diffDays: diff,
          urgent: diff <= 0,
        });
      } else if (smp.status === 'dispatched') {
        const diff = daysDiffFromToday(smp.labReportDueDate) ?? 0;
        if (diff <= 5) {
          items.push({
            id: `lab-${smp.id}`,
            href: '/samples',
            kind: 'sample',
            title: `14-Day Lab Report: ${smp.sampleCode}`,
            detail: `${shopLabel} · ${smp.foodItem}`,
            dueDate: smp.labReportDueDate,
            diffDays: diff,
            urgent: diff <= 0,
          });
        }
      } else if (smp.status === 'substandard' || smp.status === 'misbranded' || smp.status === 'unsafe') {
        if (smp.rflAppealDueDate) {
          const rflDiff = daysDiffFromToday(smp.rflAppealDueDate) ?? 999;
          if (rflDiff >= -7 && rflDiff <= 30) {
            items.push({
              id: `rfl-${smp.id}`,
              href: '/samples',
              kind: 'sample',
              title: `30-Day RFL Appeal Window: ${smp.sampleCode}`,
              detail: `${shopLabel} · Send Part IV to Referral Lab if FBO appeals`,
              dueDate: smp.rflAppealDueDate,
              diffDays: rflDiff,
              urgent: rflDiff <= 7,
            });
          }
        }
        const sec77Diff = daysDiffFromToday(smp.sec77LimitDate) ?? 999;
        if (sec77Diff <= 60) {
          items.push({
            id: `sec77-${smp.id}`,
            href: '/samples',
            kind: 'sample',
            title: `Sec 77 1-Year Court Limit: ${smp.sampleCode}`,
            detail: `${shopLabel} · Failed (${smp.status}) — must file before expiry`,
            dueDate: smp.sec77LimitDate,
            diffDays: sec77Diff,
            urgent: sec77Diff <= 30,
          });
        }
      }
    }

    for (const c of cases) {
      if (c.status === 'closed') continue;
      const shop = shopMap.get(c.shopId);
      const shopLabel = shop ? shop.shopName : 'Shop';
      if (c.nextHearingDate) {
        const diff = daysDiffFromToday(c.nextHearingDate) ?? 0;
        if (diff <= 14) {
          items.push({
            id: `hear-${c.id}`,
            href: '/cases',
            kind: 'case',
            title: `Hearing: ${shopLabel}${c.caseNumber ? ` (#${c.caseNumber})` : ''}`,
            detail: `${c.caseType.replace('_', ' ')}`,
            dueDate: c.nextHearingDate,
            diffDays: diff,
            urgent: diff <= 2,
          });
        }
      }
      if (c.status === 'do_sanction_pending' && c.sec77LimitDate) {
        const sec77Diff = daysDiffFromToday(c.sec77LimitDate) ?? 999;
        if (sec77Diff <= 60) {
          items.push({
            id: `c77-${c.id}`,
            href: '/cases',
            kind: 'case',
            title: `Sec 77 Filing Limit: ${shopLabel}`,
            detail: 'DO sanction pending — 1-Year statutory bar',
            dueDate: c.sec77LimitDate,
            diffDays: sec77Diff,
            urgent: sec77Diff <= 30,
          });
        }
      }
    }

    return items.sort((a, b) => a.diffDays - b.diffDays);
  }, [samples, cases, shopMap]);

  const searchResults = useMemo(() => {
    const q = normalizeSearchText(globalQuery);
    if (!q) return null;

    const matchedShops = shops.filter(
      (s) =>
        normalizeSearchText(s.shopName).includes(q) ||
        normalizeSearchText(s.fssaiNo).includes(q) ||
        normalizeSearchText(s.ownerName).includes(q) ||
        normalizeSearchText(s.wardArea).includes(q) ||
        normalizeSearchText(s.address).includes(q)
    );

    const matchedFiles = files.filter(
      (f) =>
        normalizeSearchText(f.fileName).includes(q) ||
        f.docCategory.toLowerCase().includes(q) ||
        (f.notes && normalizeSearchText(f.notes).includes(q)) ||
        (f.extractedMeta.sampleCode && normalizeSearchText(f.extractedMeta.sampleCode).includes(q)) ||
        (f.extractedMeta.fssaiNo && f.extractedMeta.fssaiNo.includes(q)) ||
        normalizeSearchText(f.extractedText).includes(q)
    );

    return { matchedShops: matchedShops.slice(0, 10), matchedFiles: matchedFiles.slice(0, 15) };
  }, [globalQuery, shops, files]);

  async function markReinspectionDone(ins: InspectionRecord, result: 'complied' | 'escalated_do') {
    const today = todayISO();
    const now = Date.now();
    await db.transaction('rw', [db.inspections, db.shops], async () => {
      await db.inspections.update(ins.id, {
        reinspectionCompletedDate: today,
        reinspectionResult: result,
        updatedAt: now,
      });
      await db.shops.update(ins.shopId, {
        noticeStatus: result === 'complied' ? 'closed' : 'escalated',
        lastInspectedDate: today,
        updatedAt: now,
      });
    });
  }

  async function handleLoadDemo() {
    setDemoBusy(true);
    try {
      await loadSampleDemoData();
    } finally {
      setDemoBusy(false);
    }
  }

  async function handleClearDemo() {
    setDemoBusy(true);
    try {
      await clearSampleDemoData();
    } finally {
      setDemoBusy(false);
    }
  }

  return (
    <div className="space-y-3 lg:h-full lg:flex lg:flex-col lg:gap-3 lg:space-y-0 lg:min-h-0">
      {/* Top Fixed Strip: Calm 4-KPI Cards + Search & Primary Action */}
      <div className="shrink-0 space-y-2.5">
        <section className="fso-stagger grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          <Link
            href="/fbos"
            className="group fso-card-interactive bg-surface rounded-2xl border border-line-subtle p-3 hover:border-brand flex items-center justify-between gap-2.5"
          >
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-ink-muted truncate">Shop Folders</div>
              <div className="text-xl font-bold text-ink tabular-nums mt-0.5">{shops.length}</div>
            </div>
            <span className="w-8 h-8 rounded-xl bg-brand-soft border border-brand-border flex items-center justify-center text-brand group-hover:scale-105 transition-transform shrink-0">
              <Store className="w-4 h-4" />
            </span>
          </Link>

          <button
            type="button"
            onClick={() => {
              setRightTab('alerts');
              setMobileSection('alerts');
            }}
            className="group text-left fso-card-interactive bg-surface rounded-2xl border border-line-subtle p-2.5 sm:p-3 hover:border-line flex items-center justify-between gap-2.5 cursor-pointer"
          >
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-ink-muted truncate">Visits Due Today</div>
              <div className="text-lg sm:text-xl font-bold text-brand-ink tabular-nums mt-0.5">{alerts.length}</div>
            </div>
            <span className="w-8 h-8 rounded-xl bg-warning-bg border border-warning-border flex items-center justify-center text-amber-500 group-hover:scale-105 transition-transform shrink-0">
              <AlertTriangle className="w-4 h-4" />
            </span>
          </button>

          <Link
            href="/samples"
            className="group fso-card-interactive bg-surface rounded-2xl border border-line-subtle p-3 hover:border-emerald-500 flex items-center justify-between gap-2.5"
          >
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-ink-muted truncate">Food Samples</div>
              <div className="text-xl font-bold text-ink tabular-nums mt-0.5">
                {samples.length}{' '}
                <span className="text-xs font-medium text-ink-muted">· ₹{totalSampleCost}</span>
              </div>
            </div>
            <span className="w-8 h-8 rounded-xl bg-success-bg border border-success-border flex items-center justify-center text-success-solid group-hover:scale-105 transition-transform shrink-0">
              <FlaskConical className="w-4 h-4" />
            </span>
          </Link>

          <Link
            href="/reports?tab=backup"
            className="group fso-card-interactive bg-surface rounded-2xl border border-line-subtle p-3 hover:border-indigo-400 flex items-center justify-between gap-2.5"
          >
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-ink-muted truncate">Saved Files</div>
              <div className="text-xl font-bold text-ink tabular-nums mt-0.5">{files.length}</div>
            </div>
            <span className="w-8 h-8 rounded-xl bg-info-bg border border-info-border flex items-center justify-center text-info-ink group-hover:scale-105 transition-transform shrink-0">
              <FileText className="w-4 h-4" />
            </span>
          </Link>
        </section>

        {/* Global Instant Search + Primary Action */}
        <section className="fso-card bg-surface rounded-2xl border border-line-subtle p-2.5 sm:p-3 space-y-2.5">
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={globalQuery}
                onChange={(e) => setGlobalQuery(e.target.value)}
                placeholder="Search Shop Name, FSSAI No., Sample Code, or words inside PDFs..."
                className="w-full min-h-[38px] pl-9 pr-3 py-1.5 rounded-xl border border-line bg-surface-muted text-xs sm:text-sm text-ink focus:bg-surface focus:outline-none focus:border-brand"
              />
            </div>
            {(shops.length === 0 || hasDemoData) && (
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                {shops.length === 0 ? (
                  <button
                    type="button"
                    disabled={demoBusy}
                    onClick={handleLoadDemo}
                    className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-brand text-brand-fg hover:bg-brand-hover disabled:opacity-50 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {demoBusy ? 'Loading...' : 'Load Demo Data'}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={demoBusy}
                    onClick={handleClearDemo}
                    className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-surface-muted text-ink-secondary border border-line hover:text-ink disabled:opacity-50 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Clear Demo
                  </button>
                )}
              </div>
            )}
          </div>

          {searchResults && (
            <div className="p-2.5 rounded-xl bg-surface-muted border border-line-subtle space-y-2 max-h-52 overflow-y-auto pane-scroll">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-ink">
                  Search Results for &ldquo;{globalQuery}&rdquo; ({searchResults.matchedShops.length} shops, {searchResults.matchedFiles.length} files)
                </span>
                <button
                  type="button"
                  onClick={() => setGlobalQuery('')}
                  className="text-brand font-semibold hover:underline cursor-pointer"
                >
                  Clear
                </button>
              </div>

              {searchResults.matchedShops.length === 0 && searchResults.matchedFiles.length === 0 ? (
                <div className="text-xs text-ink-muted py-1.5">No matching shops or documents found.</div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {searchResults.matchedShops.map((s) => (
                    <Link
                      key={s.id}
                      href={`/fbos?shopId=${s.id}`}
                      className="p-2 rounded-xl bg-surface border border-line-subtle hover:border-brand flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-ink truncate">{s.shopName}</div>
                        <div className="text-[11px] text-ink-muted truncate">
                          {s.fssaiNo || 'No FSSAI'} · {s.wardArea || s.address || 'No area'}
                        </div>
                      </div>
                      <span className="text-[11px] font-semibold text-brand shrink-0">Open Case &rarr;</span>
                    </Link>
                  ))}

                  {searchResults.matchedFiles.map((f) => {
                    const ownerShop = f.shopId ? shopMap.get(f.shopId) : null;
                    return (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setPreviewFile(f)}
                        className="text-left p-2 rounded-xl bg-surface border border-line-subtle hover:border-brand flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <div className="min-w-0 flex items-start gap-2">
                          <FileText className="w-4 h-4 text-brand shrink-0 mt-0.5" />
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-ink truncate">{f.fileName}</div>
                            <div className="text-[11px] text-ink-muted truncate">
                              {ownerShop ? ownerShop.shopName : 'Unfiled Inbox'} · {f.docCategory}
                            </div>
                          </div>
                        </div>
                        <span className="text-[11px] font-semibold text-ink-secondary shrink-0">View</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Sticky Mobile Switcher (< lg) so users never scroll up/down to switch Upload vs Today Alerts */}
      <div className="lg:hidden sticky top-[49px] z-20 -mx-1 px-1 py-1 bg-canvas/85 backdrop-blur-md">
        <div
          className="grid grid-cols-3 gap-1 p-1 rounded-2xl bg-surface border border-line-subtle shadow-xs text-[11px]"
          role="tablist"
          aria-label="Today Mobile Sections"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mobileSection === 'capture'}
            onClick={() => setMobileSection('capture')}
            className={`px-2 py-1.5 rounded-xl font-semibold transition-all cursor-pointer truncate ${
              mobileSection === 'capture'
                ? 'bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs'
                : 'text-ink-secondary hover:text-ink'
            }`}
          >
            Upload / Log
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileSection === 'alerts'}
            onClick={() => {
              setMobileSection('alerts');
              setRightTab('alerts');
            }}
            className={`px-2 py-1.5 rounded-xl font-semibold transition-all cursor-pointer truncate ${
              mobileSection === 'alerts'
                ? 'bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs'
                : 'text-ink-secondary hover:text-ink'
            }`}
          >
            Due Today ({alerts.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileSection === 'deadlines'}
            onClick={() => {
              setMobileSection('deadlines');
              setRightTab('deadlines');
            }}
            className={`px-2 py-1.5 rounded-xl font-semibold transition-all cursor-pointer truncate ${
              mobileSection === 'deadlines'
                ? 'bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs'
                : 'text-ink-secondary hover:text-ink'
            }`}
          >
            Deadlines ({legalDeadlines.length})
          </button>
        </div>
      </div>

      {/* Main 1080p Single-Screen Split Bento: Left Clean Upload Zone + Inbox, Right Tabbed Radar */}
      <div className="lg:flex-1 lg:min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-3">
        {/* Left Pane: Unified Upload PDF/Photo + Manual Visit Entry + Unfiled Inbox */}
        <div
          className={`lg:col-span-5 min-w-0 lg:h-full lg:flex lg:flex-col lg:min-h-0 lg:overflow-y-auto pane-scroll gap-3 pr-0.5 ${
            mobileSection === 'capture' ? 'flex flex-col' : 'hidden lg:flex'
          }`}
        >
          <div className="shrink-0 grid grid-cols-2 gap-1 p-1 rounded-2xl bg-surface border border-line-subtle text-xs">
            <button
              type="button"
              onClick={() => setCaptureMode('upload')}
              className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl font-semibold transition-all cursor-pointer ${
                captureMode === 'upload'
                  ? 'bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-sm'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              <FileUp className="w-3.5 h-3.5" />
              Upload PDF / Photo
            </button>
            <button
              type="button"
              onClick={() => setCaptureMode('manual')}
              className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl font-semibold transition-all cursor-pointer ${
                captureMode === 'manual'
                  ? 'bg-action-dark text-action-dark-fg shadow-sm'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              <ClipboardCheck className="w-3.5 h-3.5" />
              Add Details Manually
            </button>
          </div>

          {captureMode === 'upload' ? (
            <FileDropzone shops={shops} fillHeight={inboxFiles.length === 0} />
          ) : (
            <section className="fso-card fso-tab-enter bg-surface rounded-2xl border border-line-subtle p-4 space-y-3">
              <div>
                <h2 className="text-sm font-bold text-ink">Add Inspection / Notice Details Manually</h2>
                <p className="text-[11px] text-ink-muted">
                  Use this when you don&apos;t have a portal PDF yet — updates shop status and re-inspection reminders.
                </p>
              </div>
              <VisitEntryForm shops={shops} />
            </section>
          )}

          {inboxFiles.length > 0 && (
            <section className="fso-card bg-surface rounded-2xl border border-warning-border p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Inbox className="w-4 h-4 text-warning-ink" />
                  <h2 className="text-xs sm:text-sm font-bold text-ink">Unfiled Inbox ({inboxFiles.length})</h2>
                </div>
                <span className="text-[11px] text-ink-muted">Tap to assign shop</span>
              </div>
              <div className="fso-stagger space-y-1.5">
                {inboxFiles.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setPreviewFile(f)}
                    className="fso-row-card w-full text-left p-2.5 rounded-xl bg-warning-bg border border-warning-border hover:border-brand flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-ink truncate">{f.fileName}</div>
                      <div className="text-[11px] text-ink-secondary">
                        {f.docCategory} · {formatBytes(f.sizeBytes)}
                      </div>
                    </div>
                    <span className="text-[11px] font-semibold text-brand shrink-0">Assign &rarr;</span>
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>

        {/* Right Pane: Tabbed Alerts & Deadlines */}
        <section
          className={`fso-card lg:col-span-7 min-w-0 lg:h-full lg:flex lg:flex-col lg:min-h-0 bg-surface rounded-2xl border border-line-subtle p-3.5 sm:p-4 ${
            mobileSection !== 'capture' ? 'flex flex-col' : 'hidden lg:flex'
          }`}
        >
          <div className="hidden lg:flex shrink-0 flex-wrap items-center justify-between gap-2 pb-3 mb-3 border-b border-line-subtle">
            <div
              className="inline-flex flex-wrap items-center gap-1 p-1 rounded-2xl bg-surface-muted border border-line-subtle"
              role="tablist"
              aria-label="Dashboard Work Tabs"
            >
              <button
                type="button"
                role="tab"
                aria-selected={effectiveRightTab === 'alerts'}
                onClick={() => setRightTab('alerts')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all duration-200 cursor-pointer ${
                  effectiveRightTab === 'alerts'
                    ? 'bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs'
                    : 'text-ink-secondary hover:text-ink hover:bg-surface/70'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                Visits Due Today
                <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${effectiveRightTab === 'alerts' ? 'bg-black/15 text-brand-fg' : 'bg-surface text-ink'}`}>
                  {alerts.length}
                </span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={effectiveRightTab === 'deadlines'}
                onClick={() => setRightTab('deadlines')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all duration-200 cursor-pointer ${
                  effectiveRightTab === 'deadlines'
                    ? 'bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs'
                    : 'text-ink-secondary hover:text-ink hover:bg-surface/70'
                }`}
              >
                <FlaskConical className="w-3.5 h-3.5" />
                Lab &amp; Legal Deadlines
                <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${effectiveRightTab === 'deadlines' ? 'bg-black/15 text-brand-fg' : 'bg-surface text-ink'}`}>
                  {legalDeadlines.length}
                </span>
              </button>
            </div>
          </div>

          <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto pane-scroll pr-0.5">
            {((mobileSection === 'alerts' && effectiveRightTab === 'alerts') || effectiveRightTab === 'alerts') && (
              <div key="tab-alerts" className="fso-tab-enter fso-stagger space-y-2.5">
                {alerts.length === 0 ? (
                  <div className="p-6 rounded-2xl bg-gradient-to-br from-surface-muted/70 via-surface to-brand-soft/40 border border-line-subtle text-center space-y-3">
                    <div className="fso-float mx-auto w-12 h-12 rounded-2xl bg-gradient-to-br from-brand to-brand-accent text-brand-fg flex items-center justify-center shadow-sm">
                      <CheckCircle2 className="w-6 h-6" />
                    </div>
                    <div className="space-y-1 max-w-md mx-auto">
                      <h3 className="text-sm font-bold text-ink">All Re-Inspections Caught Up!</h3>
                      <p className="text-xs text-ink-muted">
                        Upload any <strong>FBO Notice Answer</strong> on the left or record a <strong>Sec 32 Improvement Notice</strong> to track re-inspection deadlines automatically.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setCaptureMode('manual');
                          setMobileSection('capture');
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-action-dark text-action-dark-fg hover:bg-action-dark-hover cursor-pointer"
                      >
                        <ClipboardCheck className="w-3.5 h-3.5" />
                        Add Visit Manually
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRightTab('deadlines');
                          setMobileSection('deadlines');
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-surface border border-line text-ink hover:border-brand cursor-pointer"
                      >
                        <FlaskConical className="w-3.5 h-3.5 text-brand" />
                        View Deadlines ({legalDeadlines.length})
                      </button>
                      {shops.length === 0 && (
                        <button
                          type="button"
                          disabled={demoBusy}
                          onClick={handleLoadDemo}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-brand text-brand-fg hover:bg-brand-hover disabled:opacity-50 cursor-pointer"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          {demoBusy ? 'Loading...' : 'Load Sample Maharashtra Data'}
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  alerts.map((al) => {
                    const badgeClass =
                      al.kind === 'answers_received'
                        ? 'bg-surface border-line-subtle'
                        : al.kind === 'notice_overdue'
                        ? 'bg-danger-bg/85 border-danger-border'
                        : 'bg-warning-bg/85 border-warning-border';

                    return (
                      <div
                        key={al.id}
                        className={`fso-row-card p-3.5 rounded-2xl border ${badgeClass} flex flex-col 2xl:flex-row 2xl:items-center justify-between gap-2.5`}
                      >
                        <div className="space-y-1 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <AlertTriangle className="w-4 h-4 text-brand shrink-0" />
                            <Link href={`/fbos?shopId=${al.shop.id}`} className="text-xs sm:text-sm font-bold text-ink hover:underline break-words">
                              {al.shop.shopName}
                            </Link>
                            {al.shop.wardArea && (
                              <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-surface border border-line text-ink-secondary">
                                {al.shop.wardArea}
                              </span>
                            )}
                          </div>
                          <div className="text-xs font-medium text-ink-secondary break-words">{al.label}</div>
                          <div className="text-[11px] text-ink-muted">
                            Target Date: <strong>{formatDisplayDate(al.dueDate)}</strong>
                            {al.shop.fssaiNo ? ` · FSSAI: ${al.shop.fssaiNo}` : ''}
                          </div>
                        </div>

                        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-1.5 min-w-0 2xl:justify-end">
                          <AssigneeSelect
                            compact
                            currentAssignee={
                              al.inspection.taggedToFsoName ||
                              al.inspection.assignedFsoName ||
                              al.shop.taggedToFsoName ||
                              al.shop.assignedFsoName
                            }
                            originalAssignee={al.inspection.assignedFsoName || al.shop.assignedFsoName}
                            myOfficerName={myOfficerName}
                            knownOfficers={knownOfficers}
                            onAssign={(name) =>
                              tagInspectionsToOfficer([al.inspection.id], name, 'Assigned from Today Alerts')
                            }
                            onRevert={() => untagInspections([al.inspection.id])}
                          />
                          <div className="grid grid-cols-3 sm:flex sm:flex-wrap items-center gap-1.5 w-full sm:w-auto">
                            <button
                              type="button"
                              onClick={() => downloadReinspectionCalendarIcs(al.shop, al.dueDate, al.label)}
                              className="inline-flex items-center justify-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-xl sm:rounded-lg text-[11px] font-semibold bg-surface border border-line text-ink hover:opacity-85 cursor-pointer"
                            >
                              <CalendarPlus className="w-3.5 h-3.5 text-brand shrink-0" />
                              <span className="truncate">.ics Alarm</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => markReinspectionDone(al.inspection, 'complied')}
                              className="inline-flex items-center justify-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-xl sm:rounded-lg text-[11px] font-semibold bg-success-solid text-brand-fg hover:opacity-90 cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate">Complied</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => markReinspectionDone(al.inspection, 'escalated_do')}
                              className="inline-flex items-center justify-center px-2 sm:px-2.5 py-1.5 rounded-xl sm:rounded-lg text-[11px] font-semibold bg-danger-solid text-white hover:opacity-90 cursor-pointer"
                            >
                              <span className="truncate">Escalate DO</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {effectiveRightTab === 'deadlines' && (
              <div key="tab-deadlines" className="fso-tab-enter space-y-2.5">
                {legalDeadlines.length === 0 ? (
                  <div className="p-6 rounded-2xl bg-surface-muted/70 border border-dashed border-line text-xs text-ink-muted text-center">
                    No active Sample Dispatch, 14-Day Lab, 30-Day RFL Appeal, Sec 77 Prosecution Bar, or Hearing alerts right now.
                  </div>
                ) : (
                  <div className="fso-stagger grid grid-cols-1 xl:grid-cols-2 gap-2.5">
                    {legalDeadlines.map((ld) => (
                      <Link
                        key={ld.id}
                        href={ld.href}
                        className={`fso-row-card p-3.5 rounded-2xl border flex items-start gap-2.5 ${
                          ld.urgent ? 'bg-danger-bg/85 border-danger-border' : 'bg-warning-bg/85 border-warning-border'
                        }`}
                      >
                        {ld.kind === 'sample' ? (
                          <FlaskConical className="w-4 h-4 text-brand shrink-0 mt-0.5" />
                        ) : (
                          <Briefcase className="w-4 h-4 text-brand shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-bold text-ink truncate">{ld.title}</div>
                          <div className="text-[11px] text-ink-secondary truncate">{ld.detail}</div>
                          <div className="text-[11px] font-semibold text-ink mt-0.5">
                            Due: {formatDisplayDate(ld.dueDate)} ({ld.diffDays <= 0 ? (ld.diffDays === 0 ? 'Today' : `${Math.abs(ld.diffDays)}d overdue`) : `in ${ld.diffDays}d`})
                          </div>
                        </div>
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      </div>

      {previewFile && (
        <FilePreviewModal
          file={previewFile}
          shops={shops}
          files={inboxFiles}
          onSelectFile={setPreviewFile}
          onClose={() => setPreviewFile(null)}
        />
      )}
    </div>
  );
}
