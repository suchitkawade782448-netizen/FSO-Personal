'use client';

import React from 'react';
import { X } from 'lucide-react';
import ModalPortal from '@/components/ui/ModalPortal';
import type { WorkspaceDrafts } from '@/context/WorkspaceContext';
import { sanitizeFssaiInput, sanitizePhoneInput } from '@/lib/validation';

type ShopFormState = WorkspaceDrafts['fbos']['newShop'];

interface ShopFormModalProps {
  editingShopId: string | null;
  newShop: ShopFormState;
  shopAssigneeDraft: string;
  knownOfficers: string[];
  formError?: string | null;
  onChangeNewShop: (next: ShopFormState) => void;
  onChangeAssignee: (val: string) => void;
  onSubmit: (e: React.FormEvent) => void;
  onClose: () => void;
}

export default function ShopFormModal({
  editingShopId,
  newShop,
  shopAssigneeDraft,
  knownOfficers,
  formError,
  onChangeNewShop,
  onChangeAssignee,
  onSubmit,
  onClose,
}: ShopFormModalProps) {
  return (
    <ModalPortal onClose={onClose} zIndexClass="z-50" ariaLabel="Add or Edit Shop">
      <form
        onSubmit={onSubmit}
        className="w-full sm:max-w-lg bg-surface rounded-t-2xl sm:rounded-2xl border border-line p-4 sm:p-5 space-y-3 max-h-[90dvh] overflow-y-auto pane-scroll overscroll-contain shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-line-subtle pb-2">
          <h3 className="text-sm font-bold text-ink">
            {editingShopId ? 'Edit Shop / FBO Details' : 'Add New Shop / FBO'}
          </h3>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg text-ink-muted hover:bg-surface-muted cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
          <label className="space-y-1 sm:col-span-2">
            <span className="font-semibold text-ink-secondary">Shop / Establishment Name *</span>
            <input
              required
              type="text"
              value={newShop.shopName}
              onChange={(e) => onChangeNewShop({ ...newShop, shopName: e.target.value })}
              placeholder="e.g., Shri Ganesh Dairy & Sweets"
              className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-ink-secondary">14-Digit FSSAI License / Reg No.</span>
            <input
              type="text"
              inputMode="numeric"
              maxLength={14}
              value={newShop.fssaiNo}
              onChange={(e) => onChangeNewShop({ ...newShop, fssaiNo: sanitizeFssaiInput(e.target.value) })}
              placeholder="e.g., 11524001000123"
              className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-ink-secondary">Owner / Proprietor Name</span>
            <input
              type="text"
              value={newShop.ownerName}
              onChange={(e) => onChangeNewShop({ ...newShop, ownerName: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-ink-secondary">Ward / Taluka / Market Area</span>
            <input
              type="text"
              value={newShop.wardArea}
              onChange={(e) => onChangeNewShop({ ...newShop, wardArea: e.target.value })}
              placeholder="e.g., Market Road / Ward 4"
              className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-ink-secondary">Phone</span>
            <input
              type="tel"
              inputMode="tel"
              maxLength={13}
              value={newShop.phone}
              onChange={(e) => onChangeNewShop({ ...newShop, phone: sanitizePhoneInput(e.target.value) })}
              placeholder="e.g., 9876543210"
              className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-ink-secondary">Assigned FSO / Officer</span>
            <input
              type="text"
              list="shop-fso-assignees"
              value={shopAssigneeDraft}
              onChange={(e) => onChangeAssignee(e.target.value)}
              placeholder="e.g., H.A.Yeole"
              className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink"
            />
            <datalist id="shop-fso-assignees">
              {knownOfficers.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </label>
          <label className="space-y-1 sm:col-span-2">
            <span className="font-semibold text-ink-secondary">Address</span>
            <input
              type="text"
              value={newShop.address}
              onChange={(e) => onChangeNewShop({ ...newShop, address: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink"
            />
          </label>
        </div>
        {formError && (
          <div role="alert" className="p-2.5 rounded-xl bg-danger-bg border border-danger-border text-xs text-danger-ink">
            {formError}
          </div>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="px-3.5 py-2 rounded-lg text-xs border border-line text-ink-secondary cursor-pointer">
            Cancel
          </button>
          <button type="submit" className="px-4 py-2 rounded-lg text-xs font-semibold bg-brand text-brand-fg hover:bg-brand-hover cursor-pointer">
            Save Shop
          </button>
        </div>
      </form>
    </ModalPortal>
  );
}
