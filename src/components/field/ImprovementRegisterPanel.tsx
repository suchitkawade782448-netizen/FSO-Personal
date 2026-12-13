'use client';

import React, { useCallback, useDeferredValue, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  AlertTriangle,
  ClipboardCheck,
  Download,
  ExternalLink,
  History,
  Plus,
  Search,
  SlidersHorizontal,
  Tag,
  Trash2,
  Upload,
} from 'lucide-react';
import RegisterRowCard from '@/components/field/RegisterRowCard';
import ThemeSelect from '@/components/ui/ThemeSelect';
import { useWorkspaceSection } from '@/context/WorkspaceContext';
import type { RegisterStage } from '@/lib/registerParser';
import {
  collectCustomRegisterColumns,
  collectKnownOfficerNames,
  computeCombinedStage,
  getEffectiveOfficer,
  isBlankOfficerName,
  isRecordForOfficer,
  normalizeOfficerKey,
  saveActiveRegisterOfficer,
  tagInspectionsToOfficer,
  untagInspections,
  updateRegisterCycleStatus,
} from '@/lib/registerSync';
import type { FboShop, InspectionRecord, OfficerProfile, StoredFileMeta } from '@/lib/types';

const CombinedReportPreviewModal = dynamic(
  () => import('@/components/field/CombinedReportPreviewModal'),
  { ssr: false }
);
const FilePreviewModal = dynamic(() => import('@/components/field/FilePreviewModal'), {
  ssr: false,
});
const RegisterRowEditorModal = dynamic(
  () => import('@/components/field/RegisterRowEditorModal'),
  { ssr: false }
);
const ImportHistoryDrawer = dynamic(
  () => import('@/components/import/ImportHistoryDrawer'),
  { ssr: false }
);
const MasterDeleteRegisterModal = dynamic(
  () => import('@/components/import/MasterDeleteRegisterModal'),
  { ssr: false }
);

interface ImprovementRegisterPanelProps {
  profile?: OfficerProfile;
  shops: FboShop[];
  inspections: InspectionRecord[];
  files: StoredFileMeta[];
  onTriggerUploadRegister?: () => void;
}

type StageFilter = 'all_pending' | 'all' | RegisterStage | 'warnings';

export default function ImprovementRegisterPanel({
  profile,
  shops,
  inspections,
  files,
  onTriggerUploadRegister,
}: ImprovementRegisterPanelProps) {
  const { draft: reportsDraft, update: updateReportsDraft } = useWorkspaceSection('reports');
  const officerFilter = (reportsDraft.registerOfficer || 'my') as 'my' | 'tagged_to_me' | 'unassigned' | 'all' | string;
  const stageFilter = (reportsDraft.registerStage || 'all_pending') as StageFilter;
  const search = reportsDraft.registerSearch || '';
  const setOfficerFilter = useCallback(
    (val: string) => updateReportsDraft({ registerOfficer: val }),
    [updateReportsDraft]
  );
  const setStageFilter = useCallback(
    (val: StageFilter) => updateReportsDraft({ registerStage: val }),
    [updateReportsDraft]
  );
  const setSearch = useCallback(
    (val: string) => updateReportsDraft({ registerSearch: val }),
    [updateReportsDraft]
  );
  const deferredSearch = useDeferredValue(search);
  const [visibleLimit, setVisibleLimit] = useState(50);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [customOfficerDraft, setCustomOfficerDraft] = useState('');
  const [editingMyOfficer, setEditingMyOfficer] = useState(false);
  const [bulkCustomTarget, setBulkCustomTarget] = useState('');
  const [editorTarget, setEditorTarget] = useState<{
    mode: 'new' | 'edit';
    inspection?: InspectionRecord;
    shop?: FboShop;
  } | null>(null);
  const [previewExcelFile, setPreviewExcelFile] = useState<StoredFileMeta | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [masterDeleteOpen, setMasterDeleteOpen] = useState(false);
  const [reportPreviewOpen, setReportPreviewOpen] = useState<{
    scope: 'my' | 'all';
    status: 'all' | 'pending' | 'completed';
  } | null>(null);

  const registerExcelFiles = useMemo(
    () => files.filter((f) => f.docCategory === 'excel_register' || f.fileExt === 'xlsx'),
    [files]
  );

  const activeOfficer = (profile?.registerFsoName || profile?.name || '').trim();
  const activeKey = normalizeOfficerKey(activeOfficer);

  const knownOfficers = useMemo(
    () => collectKnownOfficerNames(shops, inspections, activeOfficer),
    [shops, inspections, activeOfficer]
  );
  const customColumns = useMemo(
    () => collectCustomRegisterColumns(profile, inspections),
    [profile, inspections]
  );

  const shopMap = useMemo(() => new Map(shops.map((s) => [s.id, s])), [shops]);
  const filesByShop = useMemo(() => {
    const map = new Map<string, number>();
    for (const f of files) {
      if (f.shopId) map.set(f.shopId, (map.get(f.shopId) || 0) + 1);
    }
    return map;
  }, [files]);

  const detectedOfficers = useMemo(() => {
    const counts = new Map<string, number>();
    for (const ins of inspections) {
      if (isBlankOfficerName(ins.assignedFsoName)) continue;
      const name = ins.assignedFsoName!.trim();
      counts.set(name, (counts.get(name) || 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({ name, count }));
  }, [inspections]);

  const enriched = useMemo(() => {
    return inspections.map((ins) => {
      const shop = shopMap.get(ins.shopId);
      const stage = computeCombinedStage(ins);
      const effOfficer = getEffectiveOfficer(ins, shop);
      const origOfficer = isBlankOfficerName(ins.assignedFsoName) ? '' : ins.assignedFsoName!.trim();
      const isFsoBlank = !effOfficer;
      const isTaggedFromOther =
        !isBlankOfficerName(ins.taggedToFsoName) &&
        !isBlankOfficerName(ins.assignedFsoName) &&
        normalizeOfficerKey(ins.taggedToFsoName) !== normalizeOfficerKey(ins.assignedFsoName);
      const belongsToMe = activeOfficer ? isRecordForOfficer(ins, activeOfficer, shop) : true;
      const searchHaystack = [
        shop?.shopName,
        shop?.fssaiNo,
        shop?.ownerName,
        shop?.wardArea,
        shop?.address,
        effOfficer,
        origOfficer,
        ins.replyInwardRef,
        ins.notes,
        ins.finalRemark,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

      return {
        ins,
        shop,
        stage,
        effOfficer,
        origOfficer,
        isFsoBlank,
        isTaggedFromOther,
        belongsToMe,
        filesCount: shop ? filesByShop.get(shop.id) || 0 : 0,
        searchHaystack,
      };
    });
  }, [inspections, shopMap, filesByShop, activeOfficer]);

  const blankFsoRows = useMemo(() => enriched.filter((x) => x.isFsoBlank), [enriched]);

  const myScopeRows = useMemo(() => {
    if (officerFilter === 'all') return enriched;
    if (officerFilter === 'unassigned') {
      return enriched.filter((x) => x.isFsoBlank);
    }
    if (officerFilter === 'tagged_to_me') {
      return enriched.filter(
        (x) =>
          x.isTaggedFromOther &&
          (!activeKey || normalizeOfficerKey(x.ins.taggedToFsoName) === activeKey)
      );
    }
    if (officerFilter === 'my') {
      return activeOfficer ? enriched.filter((x) => x.belongsToMe) : enriched;
    }
    const targetKey = normalizeOfficerKey(officerFilter);
    return enriched.filter(
      (x) =>
        normalizeOfficerKey(x.origOfficer) === targetKey ||
        normalizeOfficerKey(x.effOfficer) === targetKey
    );
  }, [enriched, officerFilter, activeOfficer, activeKey]);

  const stageCounts = useMemo(() => {
    const c = {
      total: myScopeRows.length,
      pending: 0,
      completed_closed: 0,
      followup_done_pending_close: 0,
      reply_received_reinspection_due: 0,
      notice_issued_waiting_reply: 0,
      notice_pending: 0,
      warnings: 0,
    };
    for (const r of myScopeRows) {
      c[r.stage]++;
      if (r.stage !== 'completed_closed') c.pending++;
      if (r.ins.dataQualityNote) c.warnings++;
    }
    return c;
  }, [myScopeRows]);

  const visibleRows = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return myScopeRows
      .filter((r) => {
        if (stageFilter === 'all_pending') {
          if (r.stage === 'completed_closed') return false;
        } else if (stageFilter === 'warnings') {
          if (!r.ins.dataQualityNote) return false;
        } else if (stageFilter !== 'all') {
          if (r.stage !== stageFilter) return false;
        }
        return !q || r.searchHaystack.includes(q);
      })
      .sort((a, b) => {
        if (a.isFsoBlank !== b.isFsoBlank) return a.isFsoBlank ? -1 : 1;
        return b.ins.visitDate.localeCompare(a.ins.visitDate);
      });
  }, [myScopeRows, stageFilter, deferredSearch]);

  async function handleSaveActiveOfficer(name: string) {
    const clean = name.trim();
    if (!clean) return;
    await saveActiveRegisterOfficer(clean);
    setEditingMyOfficer(false);
    setCustomOfficerDraft('');
    setStatusBanner(`Active officer set to "${clean}". Alerts & "My Cases" updated.`);
  }

  async function handleBulkTagSelected() {
    if (!activeOfficer) {
      setEditingMyOfficer(true);
      setStatusBanner('Select or type your FSO name first before claiming cases.');
      return;
    }
    if (selectedIds.length === 0) return;
    await tagInspectionsToOfficer(selectedIds, activeOfficer, 'Claimed / Shared Zone Complaint');
    const count = selectedIds.length;
    setSelectedIds([]);
    setStatusBanner(`Tagged ${count} selected case(s) to ${activeOfficer}.`);
  }

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }, []);

  const handleEditRow = useCallback((ins: InspectionRecord, shop?: FboShop) => {
    setEditorTarget({ mode: 'edit', inspection: ins, shop });
  }, []);

  const handleTagRow = useCallback((id: string, targetName: string) => {
    return tagInspectionsToOfficer([id], targetName, 'Assigned in Improvement Register');
  }, []);

  const handleUntagRow = useCallback((id: string) => {
    return untagInspections([id]);
  }, []);

  const handleUpdateRowCycle = useCallback((id: string, patch: Partial<InspectionRecord>) => {
    return updateRegisterCycleStatus(id, patch);
  }, []);

  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const renderedRows = useMemo(
    () => visibleRows.slice(0, visibleLimit),
    [visibleRows, visibleLimit]
  );

  const myScopeCount = activeOfficer ? enriched.filter((x) => x.belongsToMe).length : enriched.length;
  const claimedCount = enriched.filter(
    (x) =>
      x.isTaggedFromOther &&
      (!activeKey || normalizeOfficerKey(x.ins.taggedToFsoName) === activeKey)
  ).length;
  const pendingTabActive = stageFilter !== 'completed_closed' && stageFilter !== 'all';

  return (
    <div className="space-y-2.5 lg:space-y-3 lg:flex lg:flex-col lg:min-h-0 lg:h-full">
      {/* Mobile-Sticky Organized Header, Action Toolbar, Tabs & Search */}
      <div className="sticky top-[95px] z-10 md:static shrink-0 bg-canvas -mx-3 px-3 pt-1 pb-1.5 border-b border-line-subtle/50 md:bg-transparent md:mx-0 md:px-0 md:pt-0 md:pb-0 md:border-b-0">
        <div className="fso-card bg-surface rounded-2xl border border-line-subtle p-2.5 sm:p-3.5 space-y-2">
          {/* Row 1: Title + Unclipped FSO Name + Primary Report Action on Desktop */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div className="min-w-0 flex flex-wrap items-center justify-between sm:justify-start gap-x-3 gap-y-1">
              <h2 className="text-xs sm:text-base font-bold text-ink flex items-center gap-1.5 sm:gap-2 whitespace-nowrap">
                <ClipboardCheck className="w-4 h-4 text-brand shrink-0" />
                <span className="sm:hidden">Zone Register</span>
                <span className="hidden sm:inline">Zone Improvement Register</span>
              </h2>
              <div className="flex items-center gap-1.5 text-[11px] text-ink-muted whitespace-nowrap">
                <span className="hidden sm:inline">My FSO:</span>
                <strong className="text-brand-ink">
                  {activeOfficer || 'Pick FSO'}
                </strong>
                <button
                  type="button"
                  onClick={() => {
                    setCustomOfficerDraft(activeOfficer);
                    setEditingMyOfficer((prev) => !prev);
                  }}
                  className="font-semibold text-brand hover:underline cursor-pointer"
                >
                  {editingMyOfficer ? 'Close' : activeOfficer ? 'Change' : 'Set'}
                </button>
                <span className="hidden xl:inline">· Excel + Manual + PDF/Word</span>
              </div>
            </div>

            <button
              type="button"
              disabled={inspections.length === 0}
              onClick={() =>
                setReportPreviewOpen({
                  scope: officerFilter === 'all' ? 'all' : 'my',
                  status:
                    stageFilter === 'completed_closed'
                      ? 'completed'
                      : stageFilter === 'all'
                        ? 'all'
                        : 'pending',
                })
              }
              className="hidden sm:inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs hover:opacity-95 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>View &amp; Download Report</span>
            </button>
          </div>

          {/* Row 2: Clean 2-col Action Grid on Mobile & Single Unified Toolbar Row on Desktop */}
          <div className="grid grid-cols-2 gap-1.5 w-full sm:flex sm:flex-wrap sm:items-center">
            <button
              type="button"
              onClick={() => setEditorTarget({ mode: 'new' })}
              className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] sm:text-xs font-semibold bg-surface-muted border border-line text-ink hover:border-brand cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5 text-brand shrink-0" />
              <span>Add Row</span>
            </button>
            {onTriggerUploadRegister && (
              <button
                type="button"
                onClick={onTriggerUploadRegister}
                className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] sm:text-xs font-semibold bg-surface-muted border border-line text-ink hover:border-brand cursor-pointer whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5 text-brand shrink-0" />
                <span>Upload Excel</span>
              </button>
            )}
            {registerExcelFiles.length > 0 && (
              <button
                type="button"
                onClick={() => setPreviewExcelFile(registerExcelFiles[0])}
                className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] sm:text-xs font-semibold bg-surface-muted border border-line text-ink hover:border-brand cursor-pointer whitespace-nowrap"
                title={`View/Edit ${registerExcelFiles[0].fileName}`}
              >
                <ExternalLink className="w-3.5 h-3.5 text-brand shrink-0" />
                <span>Edit Excel ({registerExcelFiles.length})</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setHistoryOpen(true)}
              className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] sm:text-xs font-semibold bg-surface-muted border border-line text-ink hover:border-brand cursor-pointer whitespace-nowrap"
              title="View Smart Excel Import History & Deferred Review Queue"
            >
              <History className="w-3.5 h-3.5 text-brand shrink-0" />
              <span>Import History</span>
            </button>
            <button
              type="button"
              onClick={() => setMasterDeleteOpen(true)}
              className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] sm:text-xs font-semibold bg-danger-bg/50 border border-danger-border/70 text-danger-ink hover:bg-danger-bg cursor-pointer whitespace-nowrap"
              title="Master Delete — Reset Improvement Register & Upload Fresh Excel"
            >
              <Trash2 className="w-3.5 h-3.5 shrink-0" />
              <span>Master Delete</span>
            </button>
            <button
              type="button"
              disabled={inspections.length === 0}
              onClick={() =>
                setReportPreviewOpen({
                  scope: officerFilter === 'all' ? 'all' : 'my',
                  status:
                    stageFilter === 'completed_closed'
                      ? 'completed'
                      : stageFilter === 'all'
                        ? 'all'
                        : 'pending',
                })
              }
              className={`sm:hidden ${
                registerExcelFiles.length > 0 ? '' : 'col-span-2'
              } inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs hover:opacity-95 disabled:opacity-50 cursor-pointer whitespace-nowrap`}
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>View Register</span>
            </button>
          </div>

          {/* Inline Officer Switcher (Only Shown When Clicked) */}
          {editingMyOfficer && (
            <div className="flex flex-wrap items-center gap-1.5 p-2.5 rounded-xl bg-surface-muted border border-line-subtle text-xs">
              <span className="text-[11px] font-semibold text-ink-secondary mr-1">Select your FSO name:</span>
              {detectedOfficers.map((o) => (
                <button
                  key={o.name}
                  type="button"
                  onClick={() => handleSaveActiveOfficer(o.name)}
                  className="px-2.5 py-1 rounded-lg bg-surface border border-line text-ink hover:border-brand cursor-pointer text-[11px] font-semibold"
                >
                  {o.name} ({o.count})
                </button>
              ))}
              <input
                type="text"
                value={customOfficerDraft}
                onChange={(e) => setCustomOfficerDraft(e.target.value)}
                placeholder="Or type custom FSO name"
                className="px-2.5 py-1 rounded-lg border border-line bg-surface text-ink text-[11px]"
              />
              <button
                type="button"
                onClick={() => handleSaveActiveOfficer(customOfficerDraft)}
                className="px-2.5 py-1 rounded-lg bg-brand text-brand-fg text-[11px] font-semibold cursor-pointer"
              >
                Save
              </button>
              <button
                type="button"
                onClick={() => setEditingMyOfficer(false)}
                className="px-2 py-1 text-[11px] text-ink-muted cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}

          {/* Clean Filter Bar: 3 Status Tabs + Collapsible Filters on Mobile + Search */}
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 pt-2 border-t border-line-subtle">
            <div className="flex items-center justify-between gap-1.5 w-full sm:w-auto">
              <div
                className="grid grid-cols-3 flex-1 sm:inline-flex items-center p-0.5 rounded-xl bg-surface-muted border border-line-subtle text-[11px]"
                role="tablist"
                aria-label="Register Status Tabs"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={pendingTabActive}
                  onClick={() => setStageFilter('all_pending')}
                  className={`px-2 py-1 rounded-lg font-semibold transition-colors cursor-pointer truncate ${
                    pendingTabActive
                      ? 'bg-brand text-brand-fg shadow-xs'
                      : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  Pending ({stageCounts.pending})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={stageFilter === 'completed_closed'}
                  onClick={() => setStageFilter('completed_closed')}
                  className={`px-2 py-1 rounded-lg font-semibold transition-colors cursor-pointer truncate ${
                    stageFilter === 'completed_closed'
                      ? 'bg-brand text-brand-fg shadow-xs'
                      : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  <span className="sm:hidden">Done ({stageCounts.completed_closed})</span>
                  <span className="hidden sm:inline">Completed ({stageCounts.completed_closed})</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={stageFilter === 'all'}
                  onClick={() => setStageFilter('all')}
                  className={`px-2 py-1 rounded-lg font-semibold transition-colors cursor-pointer truncate ${
                    stageFilter === 'all'
                      ? 'bg-brand text-brand-fg shadow-xs'
                      : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  All ({stageCounts.total})
                </button>
              </div>

              <button
                type="button"
                onClick={() => setMobileFiltersOpen((prev) => !prev)}
                aria-expanded={mobileFiltersOpen}
                className={`sm:hidden inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-[11px] font-semibold cursor-pointer shrink-0 ${
                  mobileFiltersOpen ||
                  officerFilter !== 'my' ||
                  (stageFilter !== 'all_pending' && stageFilter !== 'completed_closed' && stageFilter !== 'all')
                    ? 'border-brand bg-brand-soft text-brand-ink'
                    : 'border-line bg-surface-muted text-ink-secondary'
                }`}
              >
                <SlidersHorizontal className="w-3 h-3" />
                Filters
              </button>
            </div>

            <div
              className={`${
                mobileFiltersOpen ? 'grid grid-cols-1 gap-2 w-full' : 'hidden'
              } sm:flex sm:flex-wrap sm:items-center sm:gap-2`}
            >
              <ThemeSelect
                size="sm"
                ariaLabel="Filter by notice stage"
                menuTitle="Notice Stage Filter"
                value={stageFilter}
                onChange={(val) => setStageFilter(val as StageFilter)}
                className="w-full sm:w-auto sm:min-w-[185px]"
                options={[
                  { value: 'all_pending', label: 'Stage: All Pending', badge: String(stageCounts.pending) },
                  {
                    value: 'reply_received_reinspection_due',
                    label: 'Reply Recvd → Re-Inspect',
                    badge: String(stageCounts.reply_received_reinspection_due),
                    badgeTone: 'brand',
                  },
                  { value: 'notice_pending', label: 'Notice Pending', badge: String(stageCounts.notice_pending) },
                  {
                    value: 'notice_issued_waiting_reply',
                    label: 'Waiting Reply',
                    badge: String(stageCounts.notice_issued_waiting_reply),
                  },
                  {
                    value: 'followup_done_pending_close',
                    label: 'Close on FoSCoS',
                    badge: String(stageCounts.followup_done_pending_close),
                  },
                  {
                    value: 'completed_closed',
                    label: 'Completed',
                    badge: String(stageCounts.completed_closed),
                    badgeTone: 'success',
                  },
                  { value: 'all', label: 'All Stages', badge: String(stageCounts.total) },
                  ...(stageCounts.warnings > 0
                    ? [
                        {
                          value: 'warnings',
                          label: 'Check Dates',
                          badge: String(stageCounts.warnings),
                          badgeTone: 'warning' as const,
                        },
                      ]
                    : []),
                ]}
              />

              <ThemeSelect
                size="sm"
                ariaLabel="Filter by FSO officer"
                menuTitle="Filter by FSO Officer"
                value={officerFilter}
                onChange={(val) => setOfficerFilter(val)}
                className="w-full sm:w-auto sm:min-w-[175px]"
                options={[
                  {
                    value: 'my',
                    label: activeOfficer ? `FSO: ${activeOfficer}` : 'FSO: My & Tagged',
                    badge: String(myScopeCount),
                    badgeTone: 'brand',
                  },
                  ...(blankFsoRows.length > 0
                    ? [
                        {
                          value: 'unassigned',
                          label: 'Needs FSO Name',
                          badge: String(blankFsoRows.length),
                          badgeTone: 'warning' as const,
                        },
                      ]
                    : []),
                  { value: 'tagged_to_me', label: 'Claimed from Others', badge: String(claimedCount) },
                  { value: 'all', label: 'All Zone', badge: String(enriched.length) },
                  ...detectedOfficers
                    .filter((o) => !activeKey || normalizeOfficerKey(o.name) !== activeKey)
                    .map((o) => ({
                      value: o.name,
                      label: o.name,
                      badge: String(o.count),
                    })),
                ]}
              />
            </div>

            <div className="relative flex-1 min-w-[180px]">
              <Search className="w-3.5 h-3.5 text-ink-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search shop, licence no., Inward no., or FSO..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-line bg-surface-muted text-ink text-xs focus:outline-none focus:border-brand"
              />
            </div>
          </div>

          {selectedIds.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-xl bg-brand-soft border border-brand-border text-xs">
              <span className="font-semibold text-brand-ink">
                {selectedIds.length} row(s) selected
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {activeOfficer && (
                  <button
                    type="button"
                    onClick={handleBulkTagSelected}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-brand text-brand-fg font-semibold cursor-pointer"
                  >
                    <Tag className="w-3.5 h-3.5" />
                    Assign to {activeOfficer}
                  </button>
                )}
                <input
                  type="text"
                  value={bulkCustomTarget}
                  onChange={(e) => setBulkCustomTarget(e.target.value)}
                  placeholder="Or type person name..."
                  className="px-2 py-1 rounded-lg border border-line bg-surface text-ink text-xs w-36"
                />
                {bulkCustomTarget.trim() && (
                  <button
                    type="button"
                    onClick={async () => {
                      const target = bulkCustomTarget.trim();
                      await tagInspectionsToOfficer(selectedIds, target, 'Bulk assigned');
                      setStatusBanner(`Assigned ${selectedIds.length} case(s) to ${target}.`);
                      setSelectedIds([]);
                      setBulkCustomTarget('');
                    }}
                    className="px-2.5 py-1 rounded-lg bg-action-dark text-action-dark-fg font-semibold cursor-pointer"
                  >
                    Assign
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedIds([])}
                  className="px-2.5 py-1 rounded-lg border border-line bg-surface text-ink-secondary cursor-pointer"
                >
                  Clear
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {(blankFsoRows.length > 0 || statusBanner) && (
        <div className="shrink-0 space-y-1.5">
          {blankFsoRows.length > 0 && (
            <div className="p-2 rounded-xl bg-warning-bg border border-warning-border text-warning-ink text-[11px] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-start gap-1.5 min-w-0 flex-1">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span className="min-w-0">
                  <strong>{blankFsoRows.length} row(s) have Blank FSO Name:</strong>{' '}
                  {blankFsoRows
                    .slice(0, 3)
                    .map((r) => r.shop?.shopName || 'Unknown Firm')
                    .join(', ')}
                  {blankFsoRows.length > 3 ? ` (+${blankFsoRows.length - 3} more)` : ''}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setStageFilter('all');
                  setOfficerFilter(officerFilter === 'unassigned' ? 'my' : 'unassigned');
                }}
                className="px-2.5 py-1 rounded-lg bg-surface text-ink border border-warning-border font-semibold cursor-pointer shrink-0"
              >
                {officerFilter === 'unassigned' ? 'Show My Cases' : `Show Flagged (${blankFsoRows.length})`}
              </button>
            </div>
          )}

          {statusBanner && (
            <div className="p-2 rounded-xl bg-success-bg border border-success-border text-success-ink text-xs flex items-center justify-between gap-2">
              <span>{statusBanner}</span>
              <button type="button" onClick={() => setStatusBanner(null)} className="text-[11px] underline cursor-pointer">
                Dismiss
              </button>
            </div>
          )}
        </div>
      )}

      {/* Rows List (Scrollable on Laptop, Natural Flow on Mobile) */}
      <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto pane-scroll space-y-2 lg:pr-0.5">
        {visibleRows.length === 0 ? (
          <div className="fso-card bg-surface rounded-2xl border border-line-subtle p-6 text-center text-xs text-ink-muted space-y-2">
            <p className="font-semibold text-ink">No register entries match this filter yet.</p>
            <p>Upload your Zone Improvement Register Excel, log a visit manually, or switch filter to &ldquo;All Zone&rdquo;.</p>
          </div>
        ) : (
          renderedRows.map(
            ({ ins, shop, stage, effOfficer, origOfficer, isFsoBlank, isTaggedFromOther, filesCount }) => (
              <RegisterRowCard
                key={ins.id}
                ins={ins}
                shop={shop}
                stage={stage}
                effOfficer={effOfficer}
                origOfficer={origOfficer}
                isFsoBlank={isFsoBlank}
                isTaggedFromOther={isTaggedFromOther}
                filesCount={filesCount}
                checked={selectedIdSet.has(ins.id)}
                activeOfficer={activeOfficer}
                knownOfficers={knownOfficers}
                onToggleSelect={toggleSelect}
                onEdit={handleEditRow}
                onTagOfficer={handleTagRow}
                onUntagOfficer={handleUntagRow}
                onUpdateCycle={handleUpdateRowCycle}
              />
            )
          )
        )}

        {visibleRows.length > visibleLimit && (
          <div className="flex items-center justify-center py-2">
            <button
              type="button"
              onClick={() => setVisibleLimit((prev) => prev + 60)}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-surface border border-line text-ink hover:border-brand cursor-pointer"
            >
              Show More ({Math.min(60, visibleRows.length - visibleLimit)} of{' '}
              {visibleRows.length - visibleLimit} remaining)
            </button>
          </div>
        )}
      </div>

      {editorTarget && (
        <RegisterRowEditorModal
          existingInspection={editorTarget.inspection}
          existingShop={editorTarget.shop}
          myOfficerName={activeOfficer}
          knownOfficers={knownOfficers}
          customColumns={customColumns}
          onClose={() => setEditorTarget(null)}
          onSaved={(msg) => {
            setEditorTarget(null);
            setStatusBanner(msg);
          }}
        />
      )}
      {previewExcelFile && (
        <FilePreviewModal
          file={previewExcelFile}
          shops={shops}
          onClose={() => setPreviewExcelFile(null)}
        />
      )}
      {reportPreviewOpen && (
        <CombinedReportPreviewModal
          profile={profile}
          shops={shops}
          inspections={inspections}
          files={files}
          initialScope={reportPreviewOpen.scope}
          initialStatusFilter={reportPreviewOpen.status}
          onClose={() => setReportPreviewOpen(null)}
        />
      )}
      {historyOpen && <ImportHistoryDrawer onClose={() => setHistoryOpen(false)} />}
      {masterDeleteOpen && (
        <MasterDeleteRegisterModal
          onClose={() => setMasterDeleteOpen(false)}
          onResetComplete={(res, openUploadAfter) => {
            setMasterDeleteOpen(false);
            setSelectedIds([]);
            setStatusBanner(
              `Register reset complete: deleted ${res.deletedInspections} row(s), ${res.deletedExcelFiles} archived Excel file(s), and ${res.deletedEmptyShops} empty shop folder(s).`
            );
            if (openUploadAfter && onTriggerUploadRegister) {
              setTimeout(() => onTriggerUploadRegister(), 80);
            }
          }}
        />
      )}
    </div>
  );
}
