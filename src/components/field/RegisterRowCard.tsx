'use client';

import React, { memo } from 'react';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, ExternalLink, Pencil } from 'lucide-react';
import AssigneeSelect from '@/components/field/AssigneeSelect';
import { formatDisplayDate, todayISO } from '@/lib/db';
import type { RegisterStage } from '@/lib/registerParser';
import type { FboShop, InspectionRecord } from '@/lib/types';

export const REGISTER_STAGE_BADGES: Record<RegisterStage, { label: string; cls: string }> = {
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

export interface RegisterRowCardProps {
  ins: InspectionRecord;
  shop?: FboShop;
  stage: RegisterStage;
  effOfficer: string;
  origOfficer: string;
  isFsoBlank: boolean;
  isTaggedFromOther: boolean;
  filesCount: number;
  checked: boolean;
  activeOfficer: string;
  knownOfficers: string[];
  onToggleSelect: (id: string) => void;
  onEdit: (ins: InspectionRecord, shop?: FboShop) => void;
  onTagOfficer: (id: string, targetName: string) => Promise<void> | void;
  onUntagOfficer: (id: string) => Promise<void> | void;
  onUpdateCycle: (id: string, patch: Partial<InspectionRecord>) => Promise<void> | void;
}

const RegisterRowCard = memo(function RegisterRowCard({
  ins,
  shop,
  stage,
  effOfficer,
  origOfficer,
  isFsoBlank,
  isTaggedFromOther,
  filesCount,
  checked,
  activeOfficer,
  knownOfficers,
  onToggleSelect,
  onEdit,
  onTagOfficer,
  onUntagOfficer,
  onUpdateCycle,
}: RegisterRowCardProps) {
  const badge = REGISTER_STAGE_BADGES[stage];
  const srcBadge = getSourceBadge(ins.source);

  return (
    <div className="fso-row-card bg-surface rounded-2xl border border-line-subtle p-3 sm:p-3.5 space-y-2.5 text-xs">
      <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-2">
        {/* Main FBO Details */}
        <div className="flex items-start gap-2.5 min-w-0 flex-1">
          <input
            type="checkbox"
            checked={checked}
            onChange={() => onToggleSelect(ins.id)}
            aria-label={`Select ${shop?.shopName || ins.id}`}
            className="mt-1 accent-brand shrink-0"
          />
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex items-start gap-1.5 flex-wrap">
              {ins.registerSrNo && (
                <span className="px-1.5 py-0.5 rounded bg-surface-muted text-ink-muted text-[10px] font-mono shrink-0 mt-0.5">
                  #{ins.registerSrNo}
                </span>
              )}
              <span className="font-bold text-[13px] sm:text-sm text-ink leading-snug break-words min-w-0 flex-1">
                {shop?.shopName || 'Unknown Establishment'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border whitespace-nowrap ${badge.cls}`}
              >
                {badge.label}
              </span>
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-medium border whitespace-nowrap ${srcBadge.cls}`}
              >
                {srcBadge.label}
              </span>
              {filesCount > 0 && (
                <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-success-bg/70 text-success-ink border border-success-border/60 whitespace-nowrap">
                  {filesCount} doc(s)
                </span>
              )}
            </div>

            <div className="text-[11px] text-ink-muted flex flex-wrap items-center gap-x-3 gap-y-1">
              {shop?.fssaiNo && (
                <span className="whitespace-nowrap">
                  FSSAI: <strong className="text-ink-secondary font-mono">{shop.fssaiNo}</strong>
                </span>
              )}
              {shop?.wardArea && <span className="whitespace-nowrap">{shop.wardArea}</span>}
              <span className="whitespace-nowrap">
                Inspected: <strong className="text-ink-secondary">{formatDisplayDate(ins.visitDate)}</strong>
              </span>
              <span className="whitespace-nowrap">
                {isFsoBlank ? (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-warning-bg text-warning-ink border border-warning-border text-[10px] font-bold">
                    <AlertTriangle className="w-2.5 h-2.5" />
                    Blank FSO Name
                  </span>
                ) : (
                  <>
                    FSO: <strong className="text-ink-secondary">{origOfficer}</strong>
                    {isTaggedFromOther && (
                      <span className="ml-1 text-brand-ink font-semibold">
                        → Tagged to {ins.taggedToFsoName}
                      </span>
                    )}
                  </>
                )}
              </span>
            </div>
          </div>
        </div>

        {/* Assignee + Edit + Folder (Full-width bar on mobile, top-right on md+) */}
        <div className="flex flex-wrap items-center justify-between md:justify-end gap-1.5 pt-1.5 border-t border-line-subtle/60 md:pt-0 md:border-t-0 shrink-0 pl-6 md:pl-0">
          <AssigneeSelect
            compact
            currentAssignee={effOfficer}
            originalAssignee={origOfficer}
            myOfficerName={activeOfficer}
            knownOfficers={knownOfficers}
            onAssign={(targetName) => onTagOfficer(ins.id, targetName)}
            onRevert={() => onUntagOfficer(ins.id)}
          />
          <div className="inline-flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onEdit(ins, shop)}
              title="Edit all 18 columns, Shop Name & Dates"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-line bg-surface-muted text-ink hover:border-brand cursor-pointer"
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
      </div>

      {/* Dates Timeline Row */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 text-[11px] bg-surface-muted/60 rounded-xl p-2.5 border border-line-subtle">
        <div className="min-w-0">
          <span className="text-ink-muted block text-[10px]">Notice Offline / Online</span>
          <span className="font-medium text-ink break-words">
            {ins.noticeOfflineDate ? formatDisplayDate(ins.noticeOfflineDate) : '—'} /{' '}
            {ins.noticeOnlineDate ? formatDisplayDate(ins.noticeOnlineDate) : '—'}
          </span>
        </div>
        <div className="min-w-0">
          <span className="text-ink-muted block text-[10px]">FBO Reply / Inward</span>
          <span className="font-medium text-ink break-words">
            {ins.answersReceivedDate
              ? formatDisplayDate(ins.answersReceivedDate)
              : ins.replyInwardRef
                ? `Ref #${ins.replyInwardRef}`
                : ins.replyReceivedFlag
                  ? 'Yes'
                  : 'Not Received'}
          </span>
        </div>
        <div className="min-w-0">
          <span className="text-ink-muted block text-[10px]">Follow-Up Inspection</span>
          <span className="font-medium text-ink break-words">
            {ins.followupDatesText ||
              (ins.reinspectionCompletedDate ? formatDisplayDate(ins.reinspectionCompletedDate) : 'Pending')}
          </span>
        </div>
        <div className="min-w-0">
          <span className="text-ink-muted block text-[10px]">FoSCoS Closure</span>
          <span className="font-medium text-ink break-words">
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
                onUpdateCycle(ins.id, {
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
                onUpdateCycle(ins.id, {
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
              onUpdateCycle(ins.id, {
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
});

export default RegisterRowCard;
