'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Download,
  ExternalLink,
  Pencil,
  Plus,
  Search,
  Tag,
  Upload,
  UserCheck,
} from 'lucide-react';
import AssigneeSelect from '@/components/field/AssigneeSelect';
import CombinedReportPreviewModal from '@/components/field/CombinedReportPreviewModal';
import FilePreviewModal from '@/components/field/FilePreviewModal';
import RegisterRowEditorModal from '@/components/field/RegisterRowEditorModal';
import { formatDisplayDate, todayISO } from '@/lib/db';
import { exportCombinedRegisterWorkbook } from '@/lib/excelEngine';
import type { RegisterStage } from '@/lib/registerParser';
import {
  collectKnownOfficerNames,
  computeCombinedStage,
  getEffectiveOfficer,
  isRecordForOfficer,
  normalizeOfficerKey,
  saveActiveRegisterOfficer,
  tagInspectionsToOfficer,
  untagInspections,
  updateRegisterCycleStatus,
} from '@/lib/registerSync';
import type { FboShop, InspectionRecord, OfficerProfile, StoredFile } from '@/lib/types';

interface ImprovementRegisterPanelProps {
  profile?: OfficerProfile;
  shops: FboShop[];
  inspections: InspectionRecord[];
  files: StoredFile[];
  onTriggerUploadRegister?: () => void;
}

const STAGE_BADGES: Record<RegisterStage, { label: string; cls: string }> = {
  notice_pending: {
    label: 'Notice Pending',
    cls: 'bg-danger-bg text-danger-ink border-danger-border',
  },
  reply_received_reinspection_due: {
    label: 'Reply Received · Re-Inspect',
    cls: 'bg-warning-bg text-warning-ink border-warning-border',
  },
  notice_issued_waiting_reply: {
    label: 'Notice Sent · Waiting Reply',
    cls: 'bg-info-bg text-info-ink border-info-border',
  },
  followup_done_pending_close: {
    label: 'Follow-Up Done · Close FoSCoS',
    cls: 'bg-brand-soft text-brand-ink border-brand-border',
  },
  completed_closed: {
    label: 'Completed / Closed',
    cls: 'bg-success-bg text-success-ink border-success-border',
  },
};

function getSourceBadge(source?: string): { label: string; cls: string } {
  switch (source) {
    case 'excel_register':
      return { label: 'Excel', cls: 'bg-surface-muted text-ink-secondary border-line-subtle' };
    case 'pdf_upload':
      return { label: 'PDF/Word', cls: 'bg-info-bg text-info-ink border-info-border' };
    case 'combined':
      return { label: 'Excel+Doc', cls: 'bg-brand-soft text-brand-ink border-brand-border' };
    default:
      return { label: 'Manual', cls: 'bg-surface-muted text-ink-secondary border-line-subtle' };
  }
}

type StageFilter = 'all_pending' | 'all' | RegisterStage | 'warnings';

export default function ImprovementRegisterPanel({
  profile,
  shops,
  inspections,
  files,
  onTriggerUploadRegister,
}: ImprovementRegisterPanelProps) {
  const [officerFilter, setOfficerFilter] = useState<'my' | 'tagged_to_me' | 'all' | string>('my');
  const [stageFilter, setStageFilter] = useState<StageFilter>('all_pending');
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [exporting, setExporting] = useState<'my' | 'all' | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [customOfficerDraft, setCustomOfficerDraft] = useState('');
  const [editingMyOfficer, setEditingMyOfficer] = useState(false);
  const [bulkCustomTarget, setBulkCustomTarget] = useState('');
  const [editorTarget, setEditorTarget] = useState<{
    mode: 'new' | 'edit';
    inspection?: InspectionRecord;
    shop?: FboShop;
  } | null>(null);
  const [previewExcelFile, setPreviewExcelFile] = useState<StoredFile | null>(null);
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
      const name = ins.assignedFsoName?.trim();
      if (name) counts.set(name, (counts.get(name) || 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({ name, count }));
  }, [inspections]);

  const enriched = useMemo(() => {
    return inspections.map((ins) => {
      const shop = shopMap.get(ins.shopId);
      const stage = computeCombinedStage(ins);
      const effOfficer = getEffectiveOfficer(ins, shop) || activeOfficer || 'Unassigned';
      const origOfficer = ins.assignedFsoName?.trim() || effOfficer;
      const isTaggedFromOther =
        Boolean(ins.taggedToFsoName) &&
        Boolean(ins.assignedFsoName) &&
        normalizeOfficerKey(ins.taggedToFsoName) !== normalizeOfficerKey(ins.assignedFsoName);
      const belongsToMe = activeOfficer ? isRecordForOfficer(ins, activeOfficer, shop) : true;
      return {
        ins,
        shop,
        stage,
        effOfficer,
        origOfficer,
        isTaggedFromOther,
        belongsToMe,
        filesCount: shop ? filesByShop.get(shop.id) || 0 : 0,
      };
    });
  }, [inspections, shopMap, filesByShop, activeOfficer]);

  const myScopeRows = useMemo(() => {
    if (officerFilter === 'all') return enriched;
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
    const q = search.trim().toLowerCase();
    return myScopeRows
      .filter((r) => {
        if (stageFilter === 'all_pending') {
          if (r.stage === 'completed_closed') return false;
        } else if (stageFilter === 'warnings') {
          if (!r.ins.dataQualityNote) return false;
        } else if (stageFilter !== 'all') {
          if (r.stage !== stageFilter) return false;
        }
        if (!q) return true;
        const hay = [
          r.shop?.shopName,
          r.shop?.fssaiNo,
          r.shop?.ownerName,
          r.shop?.wardArea,
          r.shop?.address,
          r.effOfficer,
          r.origOfficer,
          r.ins.replyInwardRef,
          r.ins.notes,
          r.ins.finalRemark,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      })
      .sort((a, b) => b.ins.visitDate.localeCompare(a.ins.visitDate));
  }, [myScopeRows, stageFilter, search]);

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

  async function handleExportCombined(scope: 'my' | 'all') {
    setExporting(scope);
    try {
      const res = await exportCombinedRegisterWorkbook(scope, activeOfficer || undefined);
      setStatusBanner(
        `Combined Excel exported (${res.pendingCount} Pending + ${res.completedCount} Completed across Excel, Manual & PDF uploads).`
      );
    } finally {
      setExporting(null);
    }
  }

  function toggleSelect(id: string) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  return (
    <div className="space-y-3 flex flex-col min-h-0 h-full">
      {/* Header & Combined Actions */}
      <div className="fso-card bg-surface rounded-2xl border border-line-subtle p-3.5 space-y-2.5 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold text-ink flex items-center gap-2">
              <ClipboardCheck className="w-4 h-4 text-brand shrink-0" />
              <span>Combined Improvement Register (Excel + Manual + PDF/Word)</span>
            </h2>
            <p className="text-[11px] text-ink-muted">
              Manage all FSO cases, claim/tag other officers&apos; complaints to your name, track Completed vs Pending, and export one combined report.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setEditorTarget({ mode: 'new' })}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-surface-muted border border-line text-ink hover:border-brand cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 text-brand" />
              + Add FBO / Row
            </button>
            {onTriggerUploadRegister && (
              <button
                type="button"
                onClick={onTriggerUploadRegister}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-surface-muted border border-line text-ink hover:border-brand cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5 text-brand" />
                Upload Zone Excel
              </button>
            )}
            {registerExcelFiles.length > 0 && (
              <button
                type="button"
                onClick={() => setPreviewExcelFile(registerExcelFiles[0])}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-surface-muted border border-line text-ink hover:border-brand cursor-pointer"
                title={`View/Edit ${registerExcelFiles[0].fileName}`}
              >
                <ExternalLink className="w-3.5 h-3.5 text-brand" />
                View / Edit Excel ({registerExcelFiles.length})
              </button>
            )}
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
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs hover:opacity-95 disabled:opacity-50 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              View &amp; Download Report (18-Col Format)
            </button>
            <button
              type="button"
              disabled={exporting !== null || inspections.length === 0}
              onClick={() => handleExportCombined('my')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-action-dark text-action-dark-fg hover:bg-action-dark-hover disabled:opacity-50 cursor-pointer"
              title="Download 4-tab Summary + Pending + Completed workbook"
            >
              <Download className="w-3.5 h-3.5" />
              {exporting === 'my' ? 'Building...' : '4-Tab Summary (.xlsx)'}
            </button>
          </div>
        </div>

        {/* Active Officer Picker Bar */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-line-subtle text-xs">
          <span className="inline-flex items-center gap-1 font-semibold text-ink-secondary">
            <UserCheck className="w-3.5 h-3.5 text-brand" />
            My FSO Name:
          </span>

          {!editingMyOfficer ? (
            <>
              <span className="px-2.5 py-1 rounded-lg bg-brand-soft border border-brand-border text-brand-ink font-bold">
                {activeOfficer || 'Not Picked Yet'}
              </span>
              <button
                type="button"
                onClick={() => {
                  setCustomOfficerDraft(activeOfficer);
                  setEditingMyOfficer(true);
                }}
                className="text-[11px] font-semibold text-brand hover:underline cursor-pointer"
              >
                {activeOfficer ? 'Change Officer' : 'Pick Your FSO Name'}
              </button>
            </>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5">
              {detectedOfficers.map((o) => (
                <button
                  key={o.name}
                  type="button"
                  onClick={() => handleSaveActiveOfficer(o.name)}
                  className="px-2.5 py-1 rounded-lg bg-surface-muted border border-line text-ink hover:border-brand cursor-pointer text-[11px] font-semibold"
                >
                  {o.name} ({o.count})
                </button>
              ))}
              <input
                type="text"
                value={customOfficerDraft}
                onChange={(e) => setCustomOfficerDraft(e.target.value)}
                placeholder="Type custom FSO name"
                className="px-2.5 py-1 rounded-lg border border-line bg-surface-muted text-ink text-[11px]"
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

          {/* Officer Scope Chips */}
          <div className="flex flex-wrap items-center gap-1 ml-auto">
            <button
              type="button"
              onClick={() => setOfficerFilter('my')}
              className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer ${
                officerFilter === 'my'
                  ? 'bg-action-dark text-action-dark-fg border-action-dark'
                  : 'bg-surface-muted text-ink-secondary border-line-subtle'
              }`}
            >
              My &amp; Tagged ({activeOfficer ? enriched.filter((x) => x.belongsToMe).length : enriched.length})
            </button>
            <button
              type="button"
              onClick={() => setOfficerFilter('tagged_to_me')}
              className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer ${
                officerFilter === 'tagged_to_me'
                  ? 'bg-brand text-brand-fg border-brand'
                  : 'bg-surface-muted text-ink-secondary border-line-subtle'
              }`}
            >
              Claimed from Others (
              {
                enriched.filter(
                  (x) =>
                    x.isTaggedFromOther &&
                    (!activeKey || normalizeOfficerKey(x.ins.taggedToFsoName) === activeKey)
                ).length
              }
              )
            </button>
            <button
              type="button"
              onClick={() => setOfficerFilter('all')}
              className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer ${
                officerFilter === 'all'
                  ? 'bg-action-dark text-action-dark-fg border-action-dark'
                  : 'bg-surface-muted text-ink-secondary border-line-subtle'
              }`}
            >
              All Zone ({enriched.length})
            </button>
            {detectedOfficers.map((o) => (
              <button
                key={o.name}
                type="button"
                onClick={() => setOfficerFilter(o.name)}
                className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer ${
                  officerFilter === o.name
                    ? 'bg-brand-soft text-brand-ink border-brand-border'
                    : 'bg-surface-muted text-ink-muted border-line-subtle'
                }`}
              >
                {o.name} ({o.count})
              </button>
            ))}
          </div>
        </div>

        {/* 5-Stage Filter Strip & Search */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          {[
            { id: 'all_pending' as const, label: `All Pending (${stageCounts.pending})` },
            { id: 'reply_received_reinspection_due' as const, label: `Reply Recvd → Re-Inspect (${stageCounts.reply_received_reinspection_due})` },
            { id: 'notice_pending' as const, label: `Notice Pending (${stageCounts.notice_pending})` },
            { id: 'notice_issued_waiting_reply' as const, label: `Waiting Reply (${stageCounts.notice_issued_waiting_reply})` },
            { id: 'followup_done_pending_close' as const, label: `Close on FoSCoS (${stageCounts.followup_done_pending_close})` },
            { id: 'completed_closed' as const, label: `Completed (${stageCounts.completed_closed})` },
            { id: 'all' as const, label: `All (${stageCounts.total})` },
            ...(stageCounts.warnings > 0
              ? [{ id: 'warnings' as const, label: `Check Dates (${stageCounts.warnings})` }]
              : []),
          ].map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setStageFilter(pill.id)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer transition-colors ${
                stageFilter === pill.id
                  ? 'bg-brand text-brand-fg border-brand'
                  : 'bg-surface-muted text-ink-secondary border-line-subtle hover:border-line'
              }`}
            >
              {pill.label}
            </button>
          ))}

          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-ink-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search shop, licence no., Inward no., or FSO..."
              className="w-full pl-8 pr-3 py-1 rounded-lg border border-line bg-surface-muted text-ink text-xs focus:outline-none focus:border-brand"
            />
          </div>
        </div>

        {selectedIds.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-brand-soft border border-brand-border text-xs">
            <span className="font-semibold text-brand-ink">
              {selectedIds.length} row(s) selected
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {activeOfficer && (
                <button
                  type="button"
                  onClick={handleBulkTagSelected}
                  className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-brand text-brand-fg font-semibold cursor-pointer"
                >
                  <Tag className="w-3.5 h-3.5" />
                  Assign Selected to Me ({activeOfficer})
                </button>
              )}
              <input
                type="text"
                value={bulkCustomTarget}
                onChange={(e) => setBulkCustomTarget(e.target.value)}
                placeholder="Or type person name..."
                className="px-2.5 py-1 rounded-lg border border-line bg-surface text-ink text-xs w-40"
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

        {statusBanner && (
          <div className="p-2 rounded-xl bg-success-bg border border-success-border text-success-ink text-xs flex items-center justify-between gap-2">
            <span>{statusBanner}</span>
            <button type="button" onClick={() => setStatusBanner(null)} className="text-[11px] underline cursor-pointer">
              Dismiss
            </button>
          </div>
        )}
      </div>

      {/* Rows List (Scrollable on Laptop, Natural Flow on Mobile) */}
      <div className="flex-1 min-h-0 overflow-y-auto pane-scroll space-y-2 pr-0.5">
        {visibleRows.length === 0 ? (
          <div className="fso-card bg-surface rounded-2xl border border-line-subtle p-6 text-center text-xs text-ink-muted space-y-2">
            <p className="font-semibold text-ink">No register entries match this filter yet.</p>
            <p>Upload your Zone Improvement Register Excel, log a visit manually, or switch filter to &ldquo;All Zone&rdquo;.</p>
          </div>
        ) : (
          visibleRows.slice(0, 150).map(({ ins, shop, stage, effOfficer, origOfficer, isTaggedFromOther, filesCount }) => {
            const badge = STAGE_BADGES[stage];
            const srcBadge = getSourceBadge(ins.source);
            const checked = selectedIds.includes(ins.id);

            return (
              <div
                key={ins.id}
                className="fso-row-card bg-surface rounded-2xl border border-line-subtle p-3 space-y-2 text-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleSelect(ins.id)}
                      aria-label={`Select ${shop?.shopName || ins.id}`}
                      className="mt-1 accent-brand shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {ins.registerSrNo && (
                          <span className="px-1.5 py-0.5 rounded bg-surface-muted text-ink-muted text-[10px] font-mono">
                            #{ins.registerSrNo}
                          </span>
                        )}
                        <span className="font-bold text-ink truncate max-w-full">
                          {shop?.shopName || 'Unknown Establishment'}
                        </span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${badge.cls}`}>
                          {badge.label}
                        </span>
                        <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium border ${srcBadge.cls}`}>
                          {srcBadge.label}
                        </span>
                      </div>

                      <div className="text-[11px] text-ink-muted mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                        {shop?.fssaiNo && <span>FSSAI: <strong className="text-ink-secondary">{shop.fssaiNo}</strong></span>}
                        {shop?.wardArea && <span>{shop.wardArea}</span>}
                        <span>Inspected: <strong className="text-ink-secondary">{formatDisplayDate(ins.visitDate)}</strong></span>
                        <span>
                          FSO: <strong className="text-ink-secondary">{origOfficer}</strong>
                          {isTaggedFromOther && (
                            <span className="ml-1 text-brand-ink font-semibold">
                              → Tagged to {ins.taggedToFsoName}
                            </span>
                          )}
                        </span>
                        {filesCount > 0 && (
                          <span className="text-success-ink font-semibold">{filesCount} doc(s)</span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Jira-Style Assignee + Assign to Me + Folder Actions */}
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <AssigneeSelect
                      compact
                      currentAssignee={effOfficer}
                      originalAssignee={ins.assignedFsoName}
                      myOfficerName={activeOfficer}
                      knownOfficers={knownOfficers}
                      onAssign={(targetName) =>
                        tagInspectionsToOfficer([ins.id], targetName, 'Assigned in Improvement Register')
                      }
                      onRevert={() => untagInspections([ins.id])}
                    />
                    <button
                      type="button"
                      onClick={() => setEditorTarget({ mode: 'edit', inspection: ins, shop })}
                      title="Edit all 18 columns, Shop Name & Dates"
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold border border-line bg-surface-muted text-ink hover:border-brand cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" />
                      Edit
                    </button>
                    {shop && (
                      <Link
                        href={`/fbos?shopId=${encodeURIComponent(shop.id)}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-line bg-surface-muted text-ink hover:border-brand"
                      >
                        <ExternalLink className="w-3 h-3" />
                        Folder
                      </Link>
                    )}
                  </div>
                </div>

                {/* Dates Timeline Row */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 pt-1 text-[11px] bg-surface-muted/60 rounded-xl p-2 border border-line-subtle">
                  <div>
                    <span className="text-ink-muted block text-[10px]">Notice Offline / Online</span>
                    <span className="font-medium text-ink">
                      {ins.noticeOfflineDate ? formatDisplayDate(ins.noticeOfflineDate) : '—'} /{' '}
                      {ins.noticeOnlineDate ? formatDisplayDate(ins.noticeOnlineDate) : '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-ink-muted block text-[10px]">FBO Reply / Inward</span>
                    <span className="font-medium text-ink">
                      {ins.answersReceivedDate
                        ? formatDisplayDate(ins.answersReceivedDate)
                        : ins.replyInwardRef
                          ? `Ref #${ins.replyInwardRef}`
                          : ins.replyReceivedFlag
                            ? 'Yes'
                            : 'Not Received'}
                    </span>
                  </div>
                  <div>
                    <span className="text-ink-muted block text-[10px]">Follow-Up Inspection</span>
                    <span className="font-medium text-ink">
                      {ins.followupDatesText || (ins.reinspectionCompletedDate ? formatDisplayDate(ins.reinspectionCompletedDate) : 'Pending')}
                    </span>
                  </div>
                  <div>
                    <span className="text-ink-muted block text-[10px]">FoSCoS Closure</span>
                    <span className="font-medium text-ink">
                      {ins.closedOnFoscos ? 'Closed ✓' : ins.finalRemark || 'Open'}
                    </span>
                  </div>
                </div>

                {ins.dataQualityNote && (
                  <div className="flex items-center gap-1.5 text-[10px] text-warning-ink bg-warning-bg/60 border border-warning-border px-2.5 py-1 rounded-lg">
                    <AlertTriangle className="w-3 h-3 shrink-0" />
                    <span>{ins.dataQualityNote}</span>
                  </div>
                )}

                {/* 1-Tap Lifecycle Status Actions */}
                {stage !== 'completed_closed' && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    {!ins.answersReceivedDate && !ins.replyReceivedFlag && (
                      <button
                        type="button"
                        onClick={() =>
                          updateRegisterCycleStatus(ins.id, {
                            answersReceivedDate: todayISO(),
                            replyReceivedFlag: true,
                          })
                        }
                        className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-warning-bg text-warning-ink border border-warning-border hover:opacity-90 cursor-pointer"
                      >
                        Mark Reply Received Today
                      </button>
                    )}
                    {!ins.reinspectionCompletedDate && !ins.followupDatesText && (
                      <button
                        type="button"
                        onClick={() =>
                          updateRegisterCycleStatus(ins.id, {
                            reinspectionCompletedDate: todayISO(),
                            followupRecommendation: 'Improvement done. No action required',
                          })
                        }
                        className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-info-bg text-info-ink border border-info-border hover:opacity-90 cursor-pointer"
                      >
                        Log Follow-Up Today
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        updateRegisterCycleStatus(ins.id, {
                          closedOnFoscos: true,
                          finalRemark: ins.finalRemark || 'Improvements are done after I.N. Hence matter is closed',
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-success-bg text-success-ink border border-success-border hover:opacity-90 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3 h-3" />
                      Mark Closed on FoSCoS
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}

        {visibleRows.length > 150 && (
          <div className="text-center text-[11px] text-ink-muted py-2">
            Showing first 150 of {visibleRows.length} rows — use Search or Stage filters to narrow down, or export Full Combined Excel above.
          </div>
        )}
      </div>

      {editorTarget && (
        <RegisterRowEditorModal
          existingInspection={editorTarget.inspection}
          existingShop={editorTarget.shop}
          myOfficerName={activeOfficer}
          knownOfficers={knownOfficers}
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
    </div>
  );
}
