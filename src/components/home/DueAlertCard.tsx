'use client';

import React, { memo } from 'react';
import Link from 'next/link';
import { AlertTriangle, CalendarPlus, CheckCircle2 } from 'lucide-react';
import AssigneeSelect from '@/components/field/AssigneeSelect';
import { downloadReinspectionCalendarIcs } from '@/lib/caseExporter';
import { formatDisplayDate } from '@/lib/db';
import type { FboShop, InspectionRecord } from '@/lib/types';

export interface DueAlertItem {
  id: string;
  kind: 'answers_received' | 'notice_overdue' | 'notice_due_soon';
  shop: FboShop;
  inspection: InspectionRecord;
  dueDate: string;
  diffDays: number;
  label: string;
}

interface DueAlertCardProps {
  alert: DueAlertItem;
  myOfficerName: string;
  knownOfficers: string[];
  onAssign: (inspectionId: string, name: string) => Promise<void> | void;
  onRevert: (inspectionId: string) => Promise<void> | void;
  onComplete: (inspection: InspectionRecord, result: 'complied' | 'escalated_do') => Promise<void> | void;
}

const DueAlertCard = memo(function DueAlertCard({
  alert: al,
  myOfficerName,
  knownOfficers,
  onAssign,
  onRevert,
  onComplete,
}: DueAlertCardProps) {
  const badgeClass =
    al.kind === 'answers_received'
      ? 'bg-surface border-line-subtle'
      : al.kind === 'notice_overdue'
        ? 'bg-danger-bg/85 border-danger-border'
        : 'bg-warning-bg/85 border-warning-border';

  return (
    <div
      className={`fso-row-card p-3.5 rounded-2xl border ${badgeClass} flex flex-col 2xl:flex-row 2xl:items-center justify-between gap-2.5`}
    >
      <div className="space-y-1 min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <AlertTriangle className="w-4 h-4 text-brand shrink-0" />
          <Link
            href={`/fbos?shopId=${al.shop.id}`}
            className="text-xs sm:text-sm font-bold text-ink hover:underline break-words"
          >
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
          onAssign={(name) => onAssign(al.inspection.id, name)}
          onRevert={() => onRevert(al.inspection.id)}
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
            onClick={() => onComplete(al.inspection, 'complied')}
            className="inline-flex items-center justify-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-xl sm:rounded-lg text-[11px] font-semibold bg-success-solid text-brand-fg hover:opacity-90 cursor-pointer"
          >
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Complied</span>
          </button>
          <button
            type="button"
            onClick={() => onComplete(al.inspection, 'escalated_do')}
            className="inline-flex items-center justify-center px-2 sm:px-2.5 py-1.5 rounded-xl sm:rounded-lg text-[11px] font-semibold bg-danger-solid text-white hover:opacity-90 cursor-pointer"
          >
            <span className="truncate">Escalate DO</span>
          </button>
        </div>
      </div>
    </div>
  );
});

export default DueAlertCard;
