'use client';

import React, { memo } from 'react';
import { AlertTriangle } from 'lucide-react';
import AssigneeSelect from '@/components/field/AssigneeSelect';
import { formatDisplayDate } from '@/lib/db';
import type { FboShop, ShopNoticeStatus } from '@/lib/types';

export const SHOP_STATUS_BADGE: Record<ShopNoticeStatus, { label: string; cls: string }> = {
  none: { label: 'No Notice / Clean', cls: 'bg-surface-muted text-ink-secondary border-line-subtle' },
  notice_sent: { label: 'Notice Sent', cls: 'bg-warning-bg text-warning-ink border-warning-border' },
  answers_received: { label: 'Answers Received — Re-Inspect!', cls: 'bg-brand-soft text-brand-ink border-brand-border' },
  overdue: { label: 'Overdue', cls: 'bg-danger-bg text-danger-ink border-danger-border' },
  closed: { label: 'Complied & Closed', cls: 'bg-success-bg text-success-ink border-success-border' },
  escalated: { label: 'Escalated to DO', cls: 'bg-danger-bg text-danger-ink border-danger-border' },
};

interface ShopListItemProps {
  shop: FboShop;
  active: boolean;
  filesCount: number;
  visitsCount: number;
  effShopOfficer: string;
  myOfficerName: string;
  knownOfficers: string[];
  onSelect: (shopId: string) => void;
  onAssignBlankShop: (shopId: string, name: string) => Promise<void> | void;
}

const ShopListItem = memo(function ShopListItem({
  shop,
  active,
  filesCount,
  visitsCount,
  effShopOfficer,
  myOfficerName,
  knownOfficers,
  onSelect,
  onAssignBlankShop,
}: ShopListItemProps) {
  const badge = SHOP_STATUS_BADGE[shop.noticeStatus] || SHOP_STATUS_BADGE.none;
  const isBlankFso = !effShopOfficer;

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onSelect(shop.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(shop.id);
        }
      }}
      className={`fso-row-card w-full text-left p-3 rounded-xl border cursor-pointer space-y-1.5 transition-colors ${
        isBlankFso
          ? active
            ? 'border-warning-border bg-warning-bg/50 shadow-xs'
            : 'border-warning-border/70 bg-warning-bg/25 hover:bg-warning-bg/45'
          : active
            ? 'border-line bg-surface-muted shadow-xs'
            : 'border-line-subtle bg-surface hover:bg-surface-muted/70'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-1.5 min-w-0">
        <div className="text-xs sm:text-sm font-bold text-ink leading-snug break-words min-w-[160px] flex-1">
          {shop.shopName}
        </div>
        <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border whitespace-nowrap shrink-0 ${badge.cls}`}>
          {badge.label}
        </span>
      </div>
      <div className="text-[11px] text-ink-muted truncate">
        {shop.fssaiNo ? `FSSAI: ${shop.fssaiNo} · ` : ''}
        {shop.wardArea || shop.address || 'No area'}
      </div>
      <div className="text-[11px] text-ink-secondary flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
          <span>{filesCount} file(s)</span>
          <span>· {visitsCount} visit(s)</span>
          {effShopOfficer ? (
            <span className="text-brand-ink font-semibold">· {effShopOfficer}</span>
          ) : (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-warning-bg text-warning-ink border border-warning-border text-[10px] font-bold">
              <AlertTriangle className="w-2.5 h-2.5" />
              Blank FSO Name
            </span>
          )}
          {shop.lastInspectedDate && <span>· Last: {formatDisplayDate(shop.lastInspectedDate)}</span>}
        </div>
        {isBlankFso && (
          <div onClick={(e) => e.stopPropagation()} className="shrink-0">
            <AssigneeSelect
              compact
              currentAssignee=""
              originalAssignee=""
              myOfficerName={myOfficerName}
              knownOfficers={knownOfficers}
              onAssign={(name) => onAssignBlankShop(shop.id, name)}
            />
          </div>
        )}
      </div>
    </div>
  );
});

export default ShopListItem;
