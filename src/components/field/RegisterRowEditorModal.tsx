'use client';

import React, { useState } from 'react';
import { CheckCircle2, Store, UserPlus, X } from 'lucide-react';
import { todayISO } from '@/lib/db';
import { saveFullRegisterEntry } from '@/lib/registerSync';
import type { FboShop, InspectionRecord } from '@/lib/types';

interface RegisterRowEditorModalProps {
  existingInspection?: InspectionRecord;
  existingShop?: FboShop;
  myOfficerName: string;
  knownOfficers: string[];
  onClose: () => void;
  onSaved: (message: string) => void;
}

export default function RegisterRowEditorModal({
  existingInspection,
  existingShop,
  myOfficerName,
  knownOfficers,
  onClose,
  onSaved,
}: RegisterRowEditorModalProps) {
  const initialAssignee =
    existingInspection?.taggedToFsoName ||
    existingInspection?.assignedFsoName ||
    existingShop?.taggedToFsoName ||
    existingShop?.assignedFsoName ||
    myOfficerName ||
    '';

  const [shopName, setShopName] = useState(existingShop?.shopName || '');
  const [ownerName, setOwnerName] = useState(existingShop?.ownerName || '');
  const [fssaiNo, setFssaiNo] = useState(existingShop?.fssaiNo || '');
  const [wardArea, setWardArea] = useState(existingShop?.wardArea || '');
  const [address, setAddress] = useState(existingShop?.address || '');
  const [assigneeName, setAssigneeName] = useState(initialAssignee);
  const [registerSrNo, setRegisterSrNo] = useState(existingInspection?.registerSrNo || '');
  const [visitDate, setVisitDate] = useState(existingInspection?.visitDate || todayISO());
  const [noticeOfflineDate, setNoticeOfflineDate] = useState(existingInspection?.noticeOfflineDate || '');
  const [noticeOnlineDate, setNoticeOnlineDate] = useState(existingInspection?.noticeOnlineDate || '');
  const [answersReceivedDate, setAnswersReceivedDate] = useState(existingInspection?.answersReceivedDate || '');
  const [replyInwardRef, setReplyInwardRef] = useState(existingInspection?.replyInwardRef || '');
  const [replyReceivedFlag, setReplyReceivedFlag] = useState(Boolean(existingInspection?.replyReceivedFlag));
  const [reinspectionCompletedDate, setReinspectionCompletedDate] = useState(
    existingInspection?.reinspectionCompletedDate || ''
  );
  const [followupDatesText, setFollowupDatesText] = useState(existingInspection?.followupDatesText || '');
  const [followupRecommendation, setFollowupRecommendation] = useState(
    existingInspection?.followupRecommendation || ''
  );
  const [hearingDate, setHearingDate] = useState(existingInspection?.hearingDate || '');
  const [hearingOrder, setHearingOrder] = useState(existingInspection?.hearingOrder || '');
  const [postInspectionDate, setPostInspectionDate] = useState(existingInspection?.postInspectionDate || '');
  const [postRecommendation, setPostRecommendation] = useState(existingInspection?.postRecommendation || '');
  const [suspensionStatus, setSuspensionStatus] = useState(existingInspection?.suspensionStatus || '');
  const [appealStatus, setAppealStatus] = useState(existingInspection?.appealStatus || '');
  const [finalRemark, setFinalRemark] = useState(
    existingInspection?.finalRemark || existingInspection?.notes || ''
  );
  const [closedOnFoscos, setClosedOnFoscos] = useState(Boolean(existingInspection?.closedOnFoscos));
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!shopName.trim()) return;
    setSaving(true);
    try {
      await saveFullRegisterEntry({
        inspectionId: existingInspection?.id,
        shopId: existingShop?.id,
        shopName,
        ownerName,
        fssaiNo,
        wardArea,
        address,
        assigneeName,
        registerSrNo,
        visitDate,
        noticeOfflineDate: noticeOfflineDate || undefined,
        noticeOnlineDate: noticeOnlineDate || undefined,
        answersReceivedDate: answersReceivedDate || undefined,
        replyInwardRef,
        replyReceivedFlag,
        reinspectionCompletedDate: reinspectionCompletedDate || undefined,
        followupDatesText,
        followupRecommendation,
        hearingDate: hearingDate || undefined,
        hearingOrder,
        postInspectionDate,
        postRecommendation,
        suspensionStatus,
        appealStatus,
        finalRemark,
        closedOnFoscos,
      });
      onSaved(
        existingInspection
          ? `Updated "${shopName.trim()}" & synced Shop Folder dates and Alerts!`
          : `Added "${shopName.trim()}" (${assigneeName || 'Assigned'}) & updated Shop Folders and Alerts!`
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-overlay flex items-end sm:items-center justify-center p-0 sm:p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full sm:max-w-2xl bg-surface rounded-t-2xl sm:rounded-2xl border border-line p-4 sm:p-5 space-y-3 max-h-[90dvh] overflow-y-auto pane-scroll overscroll-contain shadow-2xl"
      >
        <div className="flex items-start justify-between gap-2 border-b border-line-subtle pb-2.5">
          <div className="flex items-center gap-2">
            <Store className="w-4 h-4 text-brand shrink-0" />
            <div>
              <h3 className="text-sm font-bold text-ink">
                {existingInspection ? 'Edit Improvement Register Entry & Shop' : 'Add New FBO / Improvement Register Entry'}
              </h3>
              <p className="text-[11px] text-ink-muted">
                All edits automatically sync Shop Name, Inspection Dates, Today Alerts &amp; Combined Excel.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-ink-muted hover:text-ink cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Shop & Assignee Details */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
          <label className="space-y-1 sm:col-span-2">
            <span className="font-semibold text-ink-secondary">Firm / Shop Name *</span>
            <input
              type="text"
              required
              value={shopName}
              onChange={(e) => setShopName(e.target.value)}
              placeholder="e.g., M/S SHREEJI SUPER MARKET"
              className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink"
            />
          </label>

          <label className="space-y-1">
            <span className="font-semibold text-ink-secondary">Licence No. (14-digit FSSAI)</span>
            <input
              type="text"
              value={fssaiNo}
              onChange={(e) => setFssaiNo(e.target.value.replace(/\s+/g, ''))}
              placeholder="11521003000071"
              className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink"
            />
          </label>

          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-ink-secondary">Assigned Officer (Assignee)</span>
              {myOfficerName && assigneeName !== myOfficerName && (
                <button
                  type="button"
                  onClick={() => setAssigneeName(myOfficerName)}
                  className="inline-flex items-center gap-1 text-[10px] font-bold text-brand hover:underline cursor-pointer"
                >
                  <UserPlus className="w-3 h-3" />
                  Assign to me
                </button>
              )}
            </div>
            <input
              type="text"
              list="fso-assignee-list"
              value={assigneeName}
              onChange={(e) => setAssigneeName(e.target.value)}
              placeholder="e.g., H.A.Yeole"
              className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink"
            />
            <datalist id="fso-assignee-list">
              {knownOfficers.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </div>

          <label className="space-y-1">
            <span className="font-semibold text-ink-secondary">Owner / Partner Name</span>
            <input
              type="text"
              value={ownerName}
              onChange={(e) => setOwnerName(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink"
            />
          </label>

          <label className="space-y-1">
            <span className="font-semibold text-ink-secondary">Ward / Area</span>
            <input
              type="text"
              value={wardArea}
              onChange={(e) => setWardArea(e.target.value)}
              placeholder="e.g., Ward-F/N"
              className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink"
            />
          </label>

          <label className="space-y-1 sm:col-span-2">
            <span className="font-semibold text-ink-secondary">Full Address</span>
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink"
            />
          </label>
        </div>

        {/* All Dates & Compliance Columns (A–R) */}
        <div className="p-3 rounded-xl bg-surface-muted/60 border border-line-subtle grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          <label className="space-y-1">
            <span className="font-semibold text-ink-secondary">Sr. No. (Optional)</span>
            <input
              type="text"
              value={registerSrNo}
              onChange={(e) => setRegisterSrNo(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-line bg-surface text-ink"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-ink-secondary">Inspection Date *</span>
            <input
              type="date"
              required
              value={visitDate}
              onChange={(e) => setVisitDate(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-line bg-surface text-ink"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-ink-secondary">Notice Offline Date</span>
            <input
              type="date"
              value={noticeOfflineDate}
              onChange={(e) => setNoticeOfflineDate(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-line bg-surface text-ink"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-ink-secondary">Notice Online Upload Date</span>
            <input
              type="date"
              value={noticeOnlineDate}
              onChange={(e) => setNoticeOnlineDate(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-line bg-surface text-ink"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-ink-secondary">Reply Submitted Date</span>
            <input
              type="date"
              value={answersReceivedDate}
              onChange={(e) => {
                setAnswersReceivedDate(e.target.value);
                if (e.target.value) setReplyReceivedFlag(true);
              }}
              className="w-full px-2.5 py-1.5 rounded-lg border border-line bg-surface text-ink"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-ink-secondary">Reply Inward / Portal Ref</span>
            <input
              type="text"
              value={replyInwardRef}
              onChange={(e) => {
                setReplyInwardRef(e.target.value);
                if (e.target.value.trim()) setReplyReceivedFlag(true);
              }}
              placeholder="e.g., 89 or yes"
              className="w-full px-2.5 py-1.5 rounded-lg border border-line bg-surface text-ink"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-ink-secondary">Follow-Up Inspection Date</span>
            <input
              type="date"
              value={reinspectionCompletedDate}
              onChange={(e) => setReinspectionCompletedDate(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-line bg-surface text-ink"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-ink-secondary">Follow-Up Multi-Dates Text</span>
            <input
              type="text"
              value={followupDatesText}
              onChange={(e) => setFollowupDatesText(e.target.value)}
              placeholder="e.g., 13.07.2026 / 12.08.2026"
              className="w-full px-2.5 py-1.5 rounded-lg border border-line bg-surface text-ink"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-ink-secondary">Recommendation after Follow-Up</span>
            <input
              type="text"
              value={followupRecommendation}
              onChange={(e) => setFollowupRecommendation(e.target.value)}
              placeholder="e.g., Improvement done"
              className="w-full px-2.5 py-1.5 rounded-lg border border-line bg-surface text-ink"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-ink-secondary">Hearing Date</span>
            <input
              type="date"
              value={hearingDate}
              onChange={(e) => setHearingDate(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-line bg-surface text-ink"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-ink-secondary">Hearing Order</span>
            <input
              type="text"
              value={hearingOrder}
              onChange={(e) => setHearingOrder(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-line bg-surface text-ink"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-ink-secondary">Post Inspection / Appeal / Susp.</span>
            <input
              type="text"
              value={postInspectionDate}
              onChange={(e) => setPostInspectionDate(e.target.value)}
              placeholder="Optional date/note"
              className="w-full px-2.5 py-1.5 rounded-lg border border-line bg-surface text-ink"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-ink-secondary">Post Recommendation</span>
            <input
              type="text"
              value={postRecommendation}
              onChange={(e) => setPostRecommendation(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-line bg-surface text-ink"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-ink-secondary">Suspension</span>
            <input
              type="text"
              value={suspensionStatus}
              onChange={(e) => setSuspensionStatus(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-line bg-surface text-ink"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-ink-secondary">Appeal</span>
            <input
              type="text"
              value={appealStatus}
              onChange={(e) => setAppealStatus(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-line bg-surface text-ink"
            />
          </label>
          <label className="space-y-1 sm:col-span-2">
            <span className="font-semibold text-ink-secondary">Remark</span>
            <input
              type="text"
              value={finalRemark}
              onChange={(e) => setFinalRemark(e.target.value)}
              placeholder="e.g., Improvements are done after I.N. Hence matter is closed"
              className="w-full px-2.5 py-1.5 rounded-lg border border-line bg-surface text-ink"
            />
          </label>
          <div className="flex flex-col justify-end gap-1.5 pb-1">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-ink cursor-pointer">
              <input
                type="checkbox"
                checked={replyReceivedFlag}
                onChange={(e) => setReplyReceivedFlag(e.target.checked)}
                className="accent-brand"
              />
              Reply Received
            </label>
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-success-ink cursor-pointer">
              <input
                type="checkbox"
                checked={closedOnFoscos}
                onChange={(e) => setClosedOnFoscos(e.target.checked)}
                className="accent-brand"
              />
              Closed on FoSCoS (Yes)
            </label>
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-line-subtle">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-xl text-xs font-semibold border border-line text-ink-secondary cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-brand text-brand-fg hover:bg-brand-hover disabled:opacity-50 cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4" />
            {saving ? 'Saving & Syncing...' : 'Save & Sync to App'}
          </button>
        </div>
      </form>
    </div>
  );
}
