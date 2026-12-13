'use client';

import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, RotateCcw, UserCheck, UserPlus, X } from 'lucide-react';
import { normalizeOfficerKey, saveActiveRegisterOfficer } from '@/lib/registerSync';

interface AssigneeSelectProps {
  currentAssignee?: string;
  originalAssignee?: string;
  myOfficerName?: string;
  knownOfficers: string[];
  compact?: boolean;
  onAssign: (officerName: string) => Promise<void> | void;
  onRevert?: () => Promise<void> | void;
}

const AssigneeSelect = memo(function AssigneeSelect({
  currentAssignee,
  originalAssignee,
  myOfficerName,
  knownOfficers,
  compact = false,
  onAssign,
  onRevert,
}: AssigneeSelectProps) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; width: number; isDesktop: boolean }>({
    top: 0,
    left: 0,
    width: 264,
    isDesktop: true,
  });
  const [customName, setCustomName] = useState('');
  const [myDraft, setMyDraft] = useState('');
  const [busy, setBusy] = useState(false);

  const cleanCurrent = (currentAssignee || '').trim();
  const cleanOriginal = (originalAssignee || '').trim();
  const cleanMe = (myOfficerName || '').trim();
  const isAssignedToMe = Boolean(cleanMe && normalizeOfficerKey(cleanCurrent) === normalizeOfficerKey(cleanMe));
  const isReassigned =
    Boolean(cleanCurrent) &&
    Boolean(cleanOriginal) &&
    normalizeOfficerKey(cleanCurrent) !== normalizeOfficerKey(cleanOriginal);

  const options = useMemo(() => {
    const map = new Map<string, string>();
    for (const name of [cleanMe, cleanCurrent, cleanOriginal, ...knownOfficers]) {
      const t = (name || '').trim();
      if (!t) continue;
      const k = normalizeOfficerKey(t);
      if (!map.has(k)) map.set(k, t);
    }
    return Array.from(map.values());
  }, [cleanMe, cleanCurrent, cleanOriginal, knownOfficers]);

  function openMenu() {
    if (triggerRef.current && typeof window !== 'undefined') {
      const rect = triggerRef.current.getBoundingClientRect();
      const menuW = Math.min(272, window.innerWidth - 24);
      const estH = 300;
      const left = Math.max(12, Math.min(rect.left, window.innerWidth - menuW - 12));
      const fitsBelow = rect.bottom + 6 + estH <= window.innerHeight - 12;
      const top = fitsBelow
        ? rect.bottom + 6
        : Math.max(12, rect.top - estH - 6);
      setPos({ top, left, width: menuW, isDesktop: window.innerWidth >= 640 });
    }
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  async function pickOfficer(name: string) {
    const clean = name.trim();
    if (!clean) return;
    setBusy(true);
    try {
      await onAssign(clean);
      setCustomName('');
      setOpen(false);
    } finally {
      setBusy(false);
    }
  }

  async function handleAssignToMeQuick(e?: React.MouseEvent) {
    e?.stopPropagation();
    if (!cleanMe) {
      openMenu();
      return;
    }
    await pickOfficer(cleanMe);
  }

  async function handleSaveMyIdentityAndAssign(e: React.FormEvent) {
    e.preventDefault();
    const clean = myDraft.trim();
    if (!clean) return;
    setBusy(true);
    try {
      await saveActiveRegisterOfficer(clean);
      await onAssign(clean);
      setMyDraft('');
      setOpen(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="inline-flex flex-wrap items-center gap-1.5">
      <button
        ref={triggerRef}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          if (open) setOpen(false);
          else openMenu();
        }}
        title="Change Assignee (Assign shop/case to any FSO)"
        className={`inline-flex items-center gap-1.5 rounded-lg border font-semibold transition-colors cursor-pointer ${
          compact ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1.5 text-xs'
        } ${
          isAssignedToMe
            ? 'bg-brand-soft text-brand-ink border-brand-border hover:bg-brand/15'
            : cleanCurrent
              ? 'bg-surface-muted text-ink border-line hover:border-brand'
              : 'bg-surface-muted text-ink-muted border-line-subtle hover:border-brand hover:text-ink'
        }`}
      >
        <UserCheck className="w-3.5 h-3.5 shrink-0 text-brand" />
        <span className="truncate max-w-[130px]">
          {cleanCurrent || 'Unassigned'}
        </span>
        {isReassigned && (
          <span className="hidden sm:inline text-[10px] opacity-75">
            (from {cleanOriginal})
          </span>
        )}
        <ChevronDown className="w-3 h-3 shrink-0 opacity-70" />
      </button>

      {!isAssignedToMe && (
        <button
          type="button"
          disabled={busy}
          onClick={handleAssignToMeQuick}
          title={cleanMe ? `Assign directly to ${cleanMe}` : 'Set your name & assign to yourself'}
          className={`inline-flex items-center gap-1 rounded-lg font-semibold bg-brand text-brand-fg hover:bg-brand-hover disabled:opacity-50 cursor-pointer ${
            compact ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1.5 text-xs'
          }`}
        >
          <UserPlus className="w-3 h-3 shrink-0" />
          Assign to me
        </button>
      )}

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[80] bg-black/35 sm:bg-transparent backdrop-blur-[1px] sm:backdrop-blur-none"
            onClick={(e) => {
              e.stopPropagation();
              setOpen(false);
            }}
          >
            <div
              style={pos.isDesktop ? { top: pos.top, left: pos.left, width: pos.width } : undefined}
              onClick={(e) => e.stopPropagation()}
              className="fixed inset-x-0 bottom-0 sm:inset-auto sm:bottom-auto z-[81] bg-surface/98 backdrop-blur-xl border-t sm:border border-line rounded-t-3xl sm:rounded-2xl shadow-2xl p-3.5 sm:p-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-3 space-y-2.5 text-xs max-h-[82dvh] overflow-y-auto pane-scroll"
            >
              <div className="sm:hidden w-10 h-1 rounded-full bg-line mx-auto -mt-1" />
              <div className="flex items-center justify-between border-b border-line-subtle pb-1.5">
                <span className="font-bold text-ink">Assign Shop / Case</span>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="p-1 rounded-lg text-ink-muted hover:text-ink cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {cleanMe ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => pickOfficer(cleanMe)}
                  className="w-full flex items-center justify-between px-2.5 py-2 rounded-xl bg-brand-soft border border-brand-border text-brand-ink font-semibold hover:bg-brand/15 cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <UserPlus className="w-3.5 h-3.5" />
                    Assign to me ({cleanMe})
                  </span>
                  {isAssignedToMe && <Check className="w-3.5 h-3.5" />}
                </button>
              ) : (
                <form onSubmit={handleSaveMyIdentityAndAssign} className="space-y-1.5 p-2 rounded-xl bg-brand-soft/60 border border-brand-border">
                  <div className="text-[11px] font-semibold text-brand-ink">Set Your Name to &ldquo;Assign to me&rdquo;</div>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      required
                      value={myDraft}
                      onChange={(e) => setMyDraft(e.target.value)}
                      placeholder="e.g., H.A.Yeole"
                      className="flex-1 min-w-0 px-2.5 py-1 rounded-lg border border-line bg-surface text-ink text-xs"
                    />
                    <button
                      type="submit"
                      disabled={busy}
                      className="px-2.5 py-1 rounded-lg bg-brand text-brand-fg font-semibold cursor-pointer shrink-0"
                    >
                      Save
                    </button>
                  </div>
                </form>
              )}

              {options.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-ink-muted px-1">
                    Select Officer
                  </div>
                  <div className="max-h-36 overflow-y-auto pane-scroll space-y-1">
                    {options.map((name) => {
                      const active = normalizeOfficerKey(name) === normalizeOfficerKey(cleanCurrent);
                      return (
                        <button
                          key={name}
                          type="button"
                          disabled={busy}
                          onClick={() => pickOfficer(name)}
                          className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-left transition-colors cursor-pointer ${
                            active
                              ? 'bg-surface-muted text-ink font-bold border border-line'
                              : 'text-ink-secondary hover:bg-surface-muted hover:text-ink'
                          }`}
                        >
                          <span className="truncate">{name}</span>
                          {active && <Check className="w-3.5 h-3.5 text-brand shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  pickOfficer(customName);
                }}
                className="space-y-1 pt-1.5 border-t border-line-subtle"
              >
                <div className="text-[10px] font-semibold text-ink-muted">Assign to Any Person Name</div>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={customName}
                    onChange={(e) => setCustomName(e.target.value)}
                    placeholder="Type officer name..."
                    className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-line bg-surface-muted text-ink text-xs"
                  />
                  <button
                    type="submit"
                    disabled={busy || !customName.trim()}
                    className="px-2.5 py-1.5 rounded-lg bg-action-dark text-action-dark-fg font-semibold disabled:opacity-40 cursor-pointer shrink-0"
                  >
                    Assign
                  </button>
                </div>
              </form>

              {isReassigned && onRevert && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await onRevert();
                      setOpen(false);
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-line text-ink-secondary hover:text-ink hover:bg-surface-muted cursor-pointer text-[11px]"
                >
                  <RotateCcw className="w-3 h-3" />
                  Revert to Original ({cleanOriginal})
                </button>
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
});

export default AssigneeSelect;
