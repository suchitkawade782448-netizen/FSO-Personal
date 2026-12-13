'use client';

import React, { useState } from 'react';
import { CheckCircle2, Plus, Store, X } from 'lucide-react';
import MarathiTextArea from '@/components/field/MarathiTextArea';
import ShopPickerCombobox from '@/components/field/ShopPickerCombobox';
import ModalPortal from '@/components/ui/ModalPortal';
import ThemeSelect from '@/components/ui/ThemeSelect';
import { addDaysISO, db, todayISO, uid } from '@/lib/db';
import { findMatchingShop } from '@/lib/fileExtractor';
import { isValidIsoDate, sanitizeFssaiInput, validateFssaiOptional } from '@/lib/validation';
import type { FboShop, InspectionRecord, VisitOutcome } from '@/lib/types';

export function VisitEntryForm({
  shops,
  presetShopId,
  existingInspection,
  onCancel,
  onSaved,
}: {
  shops: FboShop[];
  presetShopId?: string;
  existingInspection?: InspectionRecord;
  onCancel?: () => void;
  onSaved?: (summary: string) => void;
}) {
  const [shopId, setShopId] = useState(existingInspection?.shopId || presetShopId || shops[0]?.id || '');
  const [newShopMode, setNewShopMode] = useState(false);
  const [newShopName, setNewShopName] = useState('');
  const [newShopFssai, setNewShopFssai] = useState('');
  const [newShopArea, setNewShopArea] = useState('');

  const [visitDate, setVisitDate] = useState(existingInspection?.visitDate || todayISO());
  const [visitType, setVisitType] = useState<'routine' | 'pre_license' | 'complaint' | 'drive' | 'reinspection'>(
    existingInspection?.visitType || 'routine'
  );
  const [foscorisRefId, setFoscorisRefId] = useState(existingInspection?.foscorisRefId || '');
  const [outcome, setOutcome] = useState<VisitOutcome>(existingInspection?.outcome || 'clean');
  const [noticeDays, setNoticeDays] = useState(existingInspection?.noticeDaysGiven || 14);
  const [notes, setNotes] = useState(existingInspection?.notes || '');
  const [saving, setSaving] = useState(false);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const isCreatingNewShop = !existingInspection && (newShopMode || shops.length === 0);
  const effectiveShopId = shopId || shops[0]?.id || '';
  const canSubmit = isCreatingNewShop ? Boolean(newShopName.trim()) : Boolean(effectiveShopId);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (!canSubmit) {
      setFormError(isCreatingNewShop ? 'Enter the new Shop / FBO Name first.' : 'Select a Shop / FBO first.');
      return;
    }
    if (!isValidIsoDate(visitDate)) {
      setFormError('Enter a valid Visit Date.');
      return;
    }
    if (isCreatingNewShop) {
      const fssaiErr = validateFssaiOptional(newShopFssai);
      if (fssaiErr) {
        setFormError(fssaiErr);
        return;
      }
    }
    setSaving(true);
    setSavedBanner(null);
    try {
      const now = Date.now();
      const profile = await db.profile.get('default');
      const officerName = profile?.registerFsoName || profile?.name || undefined;
      const noticeDueDate = outcome === 'notice_sec32' ? addDaysISO(visitDate, noticeDays) : undefined;
      let targetShopId = effectiveShopId;
      let displayShopName = shops.find((s) => s.id === effectiveShopId)?.shopName || 'Shop';
      let createdNewFolder = false;

      await db.transaction('rw', [db.inspections, db.shops], async () => {
        if (isCreatingNewShop) {
          const cleanName = newShopName.trim();
          const cleanFssai = newShopFssai.replace(/\D/g, '').slice(0, 14);
          const cleanArea = newShopArea.trim();

          const existingMatch = findMatchingShop(
            shops,
            cleanFssai.length === 14 ? cleanFssai : undefined,
            cleanName
          );

          if (existingMatch) {
            targetShopId = existingMatch.id;
            displayShopName = existingMatch.shopName;
          } else {
            targetShopId = uid('shop');
            displayShopName = cleanName;
            createdNewFolder = true;
            await db.shops.put({
              id: targetShopId,
              shopName: cleanName,
              ownerName: '',
              fssaiNo: cleanFssai,
              phone: '',
              wardArea: cleanArea,
              address: cleanArea,
              category: 'General',
              noticeStatus: outcome === 'notice_sec32' ? 'notice_sent' : 'none',
              lastInspectedDate: visitDate,
              assignedFsoName: officerName,
              createdAt: now,
              updatedAt: now,
            });
          }
        }

        if (existingInspection) {
          await db.inspections.update(existingInspection.id, {
            shopId: targetShopId,
            foscorisRefId: foscorisRefId.trim() || undefined,
            visitType,
            visitDate,
            notes: notes.trim(),
            outcome,
            source:
              existingInspection.source === 'excel_register' || existingInspection.source === 'pdf_upload'
                ? 'combined'
                : existingInspection.source || 'manual',
            noticeDaysGiven: outcome === 'notice_sec32' ? noticeDays : undefined,
            noticeDueDate,
            noticeOfflineDate:
              outcome === 'notice_sec32' ? existingInspection.noticeOfflineDate || visitDate : existingInspection.noticeOfflineDate,
            updatedAt: now,
          });
        } else {
          await db.inspections.put({
            id: uid('ins'),
            shopId: targetShopId,
            foscorisRefId: foscorisRefId.trim() || undefined,
            visitType,
            visitDate,
            notes: notes.trim(),
            defects: [],
            outcome,
            source: 'manual',
            assignedFsoName: officerName,
            noticeDaysGiven: outcome === 'notice_sec32' ? noticeDays : undefined,
            noticeDueDate,
            noticeOfflineDate: outcome === 'notice_sec32' ? visitDate : undefined,
            createdAt: now,
            updatedAt: now,
          });
        }

        if (!createdNewFolder) {
          const shopPatch: Partial<FboShop> = {
            lastInspectedDate: visitDate,
            updatedAt: now,
          };
          if (outcome === 'notice_sec32' && !existingInspection?.reinspectionCompletedDate) {
            shopPatch.noticeStatus = existingInspection?.answersReceivedDate ? 'answers_received' : 'notice_sent';
          } else if (existingInspection && outcome === 'clean') {
            shopPatch.noticeStatus = 'none';
          }
          await db.shops.update(targetShopId, shopPatch);
        }
      });

      const msg = createdNewFolder
        ? `Created shop "${displayShopName}" & saved visit${outcome === 'notice_sec32' ? ` (Due in ${noticeDays} days)` : ''}!`
        : outcome === 'notice_sec32'
        ? `Saved Sec 32 Notice visit for ${displayShopName} (Due in ${noticeDays} days)`
        : `Saved visit log for ${displayShopName}`;

      if (!existingInspection) {
        setNotes('');
        setFoscorisRefId('');
        if (isCreatingNewShop) {
          setShopId(targetShopId);
          setNewShopName('');
          setNewShopFssai('');
          setNewShopArea('');
          setNewShopMode(false);
        }
      }
      setSavedBanner(msg);
      onSaved?.(msg);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save visit record.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3 text-xs">
      {formError && (
        <div role="alert" className="p-2.5 rounded-xl bg-danger-bg border border-danger-border text-[11px] text-danger-ink">
          {formError}
        </div>
      )}
      {savedBanner && (
        <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-success-bg border border-success-border text-[11px] text-success-ink">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {savedBanner}
          </span>
          <button
            type="button"
            onClick={() => setSavedBanner(null)}
            className="font-semibold hover:underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="space-y-2.5">
        {isCreatingNewShop ? (
          <div className="p-3 rounded-xl bg-surface-muted/70 border border-brand-border space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-bold text-ink">
                <Store className="w-3.5 h-3.5 text-brand" />
                Enter New Shop Details *
              </span>
              {shops.length > 0 && (
                <button
                  type="button"
                  onClick={() => setNewShopMode(false)}
                  className="text-[11px] font-semibold text-brand hover:underline cursor-pointer"
                >
                  Pick Existing Shop ({shops.length})
                </button>
              )}
            </div>

            <input
              type="text"
              required
              value={newShopName}
              onChange={(e) => setNewShopName(e.target.value)}
              placeholder="Type Shop / Business Name (e.g., Sai Bakery & Sweets) *"
              className="w-full px-3 py-2 rounded-lg border border-line bg-surface text-ink focus:outline-none focus:border-brand"
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                inputMode="numeric"
                maxLength={14}
                value={newShopFssai}
                onChange={(e) => setNewShopFssai(sanitizeFssaiInput(e.target.value))}
                placeholder="14-digit FSSAI No. (Optional)"
                className="w-full px-3 py-1.5 rounded-lg border border-line bg-surface text-ink"
              />
              <input
                type="text"
                value={newShopArea}
                onChange={(e) => setNewShopArea(e.target.value)}
                placeholder="Ward / Area / Market (Optional)"
                className="w-full px-3 py-1.5 rounded-lg border border-line bg-surface text-ink"
              />
            </div>
          </div>
        ) : (
          <ShopPickerCombobox
            shops={shops}
            selectedShopId={effectiveShopId}
            onSelect={setShopId}
            label="Shop / FBO *"
            headerAction={
              !existingInspection ? (
                <button
                  type="button"
                  onClick={() => setNewShopMode(true)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-brand-soft text-brand-ink border border-brand-border hover:bg-brand/15 cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  Type New Shop
                </button>
              ) : undefined
            }
          />
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <label className="space-y-1 block">
            <span className="font-semibold text-ink-secondary">Visit Date</span>
            <input
              type="date"
              value={visitDate}
              onChange={(e) => setVisitDate(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink"
            />
          </label>
          <div className="space-y-1 block">
            <span className="font-semibold text-ink-secondary block">Visit Type</span>
            <ThemeSelect
              size="md"
              value={visitType}
              onChange={(val) => setVisitType(val as typeof visitType)}
              menuTitle="Visit Type"
              options={[
                { value: 'routine', label: 'Routine Inspection' },
                { value: 'pre_license', label: 'FoSCoS Pre-License Check' },
                { value: 'complaint', label: 'Citizen Complaint' },
                { value: 'drive', label: 'Special Drive (Festival / Milk / Gutka)' },
                { value: 'reinspection', label: 'Re-Inspection' },
              ]}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="space-y-1 block">
            <span className="font-semibold text-ink-secondary block">Outcome</span>
            <ThemeSelect
              size="md"
              value={outcome}
              onChange={(val) => setOutcome(val as VisitOutcome)}
              menuTitle="Inspection Outcome"
              options={[
                { value: 'clean', label: 'Clean / No Notice Issued' },
                { value: 'notice_sec32', label: 'Improvement Notice (Sec 32)' },
                { value: 'sample_taken', label: 'Sample Lifted (Sec 47)' },
                { value: 'panchnama_seizure', label: 'Panchnama / Seizure' },
              ]}
            />
          </div>

          {outcome === 'notice_sec32' ? (
            <label className="space-y-1 block">
              <span className="font-semibold text-ink-secondary">Days Given (Min 14)</span>
              <input
                type="number"
                min={14}
                max={90}
                value={noticeDays}
                onChange={(e) => setNoticeDays(Math.max(14, Number(e.target.value) || 14))}
                className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink"
              />
            </label>
          ) : (
            <label className="space-y-1 block">
              <span className="font-semibold text-ink-secondary">FoSCoRIS Ref ID (Optional)</span>
              <input
                type="text"
                value={foscorisRefId}
                onChange={(e) => setFoscorisRefId(e.target.value)}
                placeholder="Portal ref number"
                className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink"
              />
            </label>
          )}
        </div>

        <div className="space-y-1">
          <span className="font-semibold text-ink-secondary block">Quick Notes / Observations</span>
          <MarathiTextArea
            showSnippets
            rows={3}
            value={notes}
            onChange={setNotes}
            ariaLabel="Quick Notes and Observations"
            placeholder="Write observations, defects, or compliance details (English or मराठी)..."
            className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink"
          />
        </div>
      </div>

      <div className="flex items-center justify-end gap-2 pt-1">
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="px-3.5 py-2 rounded-lg text-xs font-semibold border border-line text-ink-secondary cursor-pointer"
          >
            Cancel
          </button>
        )}
        <button
          type="submit"
          disabled={saving}
          className="px-4 py-2 rounded-xl text-xs font-semibold bg-brand text-brand-fg hover:bg-brand-hover disabled:opacity-50 cursor-pointer"
        >
          {saving ? 'Saving...' : existingInspection ? 'Update Visit' : 'Save Visit / Notice'}
        </button>
      </div>
    </form>
  );
}

export default function QuickVisitModal({
  shops,
  presetShopId,
  existingInspection,
  onClose,
}: {
  shops: FboShop[];
  presetShopId?: string;
  existingInspection?: InspectionRecord;
  onClose: () => void;
}) {
  return (
    <ModalPortal onClose={onClose} zIndexClass="z-50" ariaLabel="Inspection Visit / Notice Form">
      <div className="w-full sm:max-w-lg bg-surface rounded-t-2xl sm:rounded-2xl border border-line p-4 sm:p-5 space-y-3 max-h-[90dvh] overflow-y-auto pane-scroll overscroll-contain shadow-2xl">
        <div className="flex items-center justify-between border-b border-line-subtle pb-2">
          <div>
            <h3 className="text-sm font-bold text-ink">
              {existingInspection ? 'Edit Visit / Notice Record' : 'Record Inspection Visit / Notice'}
            </h3>
            <p className="text-[11px] text-ink-muted">Keep track of Sec 32 Improvement Notices vs. Clean visits.</p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg text-ink-muted hover:bg-surface-muted cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <VisitEntryForm
          shops={shops}
          presetShopId={presetShopId}
          existingInspection={existingInspection}
          onCancel={onClose}
          onSaved={() => onClose()}
        />
      </div>
    </ModalPortal>
  );
}
