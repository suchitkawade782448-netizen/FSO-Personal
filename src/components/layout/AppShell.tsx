'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ChevronsLeft, ChevronsRight, X } from 'lucide-react';
import { NAV_ITEMS } from '@/config/navigation';
import { getThemeSnapshot, setAppTheme, subscribeTheme } from '@/config/theme';
import { FsoDataProvider, useFsoData } from '@/context/FsoDataContext';
import { useGuidanceDraftsSnapshot, WorkspaceProvider } from '@/context/WorkspaceContext';
import { db, ensureDefaultProfile, requestPersistentStorage, todayISO } from '@/lib/db';
import {
  getDriveServerSnapshot,
  getDriveStateSnapshot,
  initAutoDriveSyncWatcher,
  subscribeDriveState,
} from '@/lib/googleDriveSync';
import {
  getMobileNotifyPrefsServerSnapshot,
  getMobileNotifyPrefsSnapshot,
  sendTodayAlertsToTelegram,
  subscribeMobileNotifyPrefs,
  syncMaskedAlertSchedule,
  updateMobileNotifyPrefs,
} from '@/lib/mobileNotifications';
import type { OfficerProfile } from '@/lib/types';
import { computeWorkflowGuidance } from '@/lib/workflowEngine';
import { sha256Pin } from './PinLockOverlay';
import TopNavBar from './TopNavBar';
import ModalPortal from '@/components/ui/ModalPortal';

const MobileAlertsModal = dynamic(() => import('@/components/field/MobileAlertsModal'), {
  ssr: false,
});
const PinLockOverlay = dynamic(() => import('./PinLockOverlay'), {
  ssr: false,
});

function subscribeOnline(callback: () => void) {
  window.addEventListener('online', callback);
  window.addEventListener('offline', callback);
  return () => {
    window.removeEventListener('online', callback);
    window.removeEventListener('offline', callback);
  };
}

function subscribePinStore(callback: () => void) {
  window.addEventListener('fso-pin-change', callback);
  window.addEventListener('storage', callback);
  return () => {
    window.removeEventListener('fso-pin-change', callback);
    window.removeEventListener('storage', callback);
  };
}

function getPinLockedSnapshot(): boolean {
  const hash = localStorage.getItem('fso_pin_hash');
  if (!hash) return false;
  return sessionStorage.getItem('fso_pin_unlocked') !== '1';
}

function getPinConfiguredSnapshot(): boolean {
  return Boolean(localStorage.getItem('fso_pin_hash'));
}

function AppShellInner({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const isOnline = useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
  const theme = useSyncExternalStore(subscribeTheme, getThemeSnapshot, () => 'light');
  const isPinLocked = useSyncExternalStore(subscribePinStore, getPinLockedSnapshot, () => false);
  const pinEnabled = useSyncExternalStore(subscribePinStore, getPinConfiguredSnapshot, () => false);
  const driveState = useSyncExternalStore(subscribeDriveState, getDriveStateSnapshot, getDriveServerSnapshot);
  const notifyPrefs = useSyncExternalStore(
    subscribeMobileNotifyPrefs,
    getMobileNotifyPrefsSnapshot,
    getMobileNotifyPrefsServerSnapshot
  );

  const guidanceDrafts = useGuidanceDraftsSnapshot();
  const { profile, shops, files, inspections, samples, cases, inboxFiles, dueAlerts, dueAlertCount } =
    useFsoData();

  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [alertsModalOpen, setAlertsModalOpen] = useState(false);
  const [newPinInput, setNewPinInput] = useState('');
  const lastAuthCheckRef = useRef(0);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [hasPinConfigured, setHasPinConfigured] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileDrawerPath, setMobileDrawerPath] = useState<string | null>(null);
  const mobileDrawerOpen = mobileDrawerPath === pathname;
  const [nowMs, setNowMs] = useState(0);
  const mobileNavContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (typeof window !== 'undefined' && window.innerWidth >= 768 && window.scrollY !== 0) {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
    const navWrap = mobileNavContainerRef.current;
    if (!navWrap) return;
    const activeEl = navWrap.querySelector<HTMLElement>('[data-nav-active="true"]');
    if (activeEl) {
      const targetLeft = Math.max(
        0,
        activeEl.offsetLeft - (navWrap.clientWidth - activeEl.clientWidth) / 2
      );
      navWrap.scrollTo({ left: targetLeft, behavior: 'auto' });
    }
  }, [pathname]);

  const inboxCount = inboxFiles.length;

  const guidance = useMemo(
    () =>
      computeWorkflowGuidance({
        pathname,
        shops,
        files,
        inspections,
        samples,
        cases,
        profile,
        driveState,
        drafts: guidanceDrafts,
        nowMs,
      }),
    [pathname, shops, files, inspections, samples, cases, profile, driveState, guidanceDrafts, nowMs]
  );

  const [formState, setFormState] = useState<OfficerProfile | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', getThemeSnapshot());
    ensureDefaultProfile();
    requestPersistentStorage().then(setPersisted);
    initAutoDriveSyncWatcher();

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch((err) => {
        console.warn('Service worker registration failed:', err);
      });
    }
  }, []);

  // Re-verify live server session on open/wake so password changes immediately sign out all PWAs & tabs
  useEffect(() => {
    if (pathname === '/login') return;
    let cancelled = false;

    const verifyLiveSession = async () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      const now = Date.now();
      if (now - lastAuthCheckRef.current < 15000) return;
      lastAuthCheckRef.current = now;
      try {
        const res = await fetch('/api/auth/login', { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as { authEnabled?: boolean; authenticated?: boolean };
        if (cancelled || !data.authEnabled || data.authenticated) return;

        sessionStorage.removeItem('fso_pin_unlocked');
        if (typeof caches !== 'undefined') {
          const keys = await caches.keys().catch(() => [] as string[]);
          await Promise.all(keys.map((k) => caches.delete(k)));
        }
        window.location.replace('/login');
      } catch {
        // Ignore transient offline errors
      }
    };

    void verifyLiveSession();
    const onWake = () => {
      if (document.visibilityState === 'visible') {
        void verifyLiveSession();
      }
    };
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('focus', onWake);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('focus', onWake);
    };
  }, [pathname]);

  useEffect(() => {
    queueMicrotask(() => {
      setNowMs(Date.now());
    });
  }, [files.length, profile?.lastBackupAt]);

  // Background privacy-masked schedule sync & daily-once-on-open Telegram auto-ping
  useEffect(() => {
    const syncEnabled = notifyPrefs.morningScheduleSyncEnabled || notifyPrefs.webPushEnabled;
    const autoTelegram = notifyPrefs.autoTelegramOnOpen;
    if (!syncEnabled && !autoTelegram) return;

    const timer = window.setTimeout(() => {
      if (syncEnabled && notifyPrefs.deviceId) {
        syncMaskedAlertSchedule({ items: dueAlerts, prefs: notifyPrefs }).catch(() => {});
      }

      const today = todayISO();
      if (autoTelegram && dueAlerts.length > 0 && notifyPrefs.lastAutoTelegramDate !== today) {
        sendTodayAlertsToTelegram({ items: dueAlerts, prefs: notifyPrefs })
          .then((res) => {
            if (res.ok) {
              updateMobileNotifyPrefs({ lastAutoTelegramDate: today });
            }
          })
          .catch(() => {});
      }
    }, 1500);

    return () => window.clearTimeout(timer);
  }, [dueAlerts, notifyPrefs]);

  const openProfileModal = useCallback(() => {
    setHasPinConfigured(Boolean(localStorage.getItem('fso_pin_hash')));
    setProfileError(null);
    setNewPinInput('');
    if (profile) {
      setFormState({ ...profile });
    } else {
      setFormState({
        id: 'default',
        name: '',
        designation: 'Food Safety Officer',
        fsoCode: '',
        talukaWard: '',
        district: '',
        officeAddress: 'Office of Assistant Commissioner (Food), FDA Maharashtra',
        defaultNoticeDays: 14,
        defaultReinspectDays: 5,
        updatedAt: Date.now(),
      });
    }
    setProfileModalOpen(true);
  }, [profile]);

  const handleOpenMobileDrawer = useCallback(() => setMobileDrawerPath(pathname), [pathname]);
  const handleCloseMobileDrawer = useCallback(() => setMobileDrawerPath(null), []);
  const handleOpenAlerts = useCallback(() => setAlertsModalOpen(true), []);

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!formState) return;
    setProfileError(null);
    if (!formState.name.trim() && !(formState.registerFsoName || '').trim()) {
      setProfileError('Enter Officer Full Name or Zone Register Name before saving.');
      return;
    }
    const cleanPin = newPinInput.trim();
    if (cleanPin && !/^\d{4,6}$/.test(cleanPin)) {
      setProfileError('App Quick Lock PIN must be 4 to 6 numeric digits.');
      return;
    }
    setSavingProfile(true);
    try {
      await db.profile.put({
        ...formState,
        name: formState.name.trim(),
        registerFsoName: formState.registerFsoName?.trim() || '',
        id: 'default',
        updatedAt: Date.now(),
      });
      if (cleanPin) {
        const hash = await sha256Pin(cleanPin);
        localStorage.setItem('fso_pin_hash', hash);
        sessionStorage.setItem('fso_pin_unlocked', '1');
        setHasPinConfigured(true);
        window.dispatchEvent(new Event('fso-pin-change'));
      }
      setNewPinInput('');
      setProfileModalOpen(false);
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : 'Failed to save Officer Profile.');
    } finally {
      setSavingProfile(false);
    }
  }

  function handleClearPin() {
    localStorage.removeItem('fso_pin_hash');
    sessionStorage.removeItem('fso_pin_unlocked');
    setHasPinConfigured(false);
    setNewPinInput('');
    window.dispatchEvent(new Event('fso-pin-change'));
  }

  const toggleTheme = useCallback(() => {
    setAppTheme(theme === 'dark' ? 'light' : 'dark');
  }, [theme]);

  const handleLockNow = useCallback(() => {
    sessionStorage.removeItem('fso_pin_unlocked');
    window.dispatchEvent(new Event('fso-pin-change'));
  }, []);

  async function handleSignOut() {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    if (typeof caches !== 'undefined') {
      try {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      } catch {
        // ignore cache eviction errors
      }
    }
    router.replace('/login');
  }

  if (pathname === '/login') {
    return <div className="fso-mesh-bg min-h-[100dvh] text-ink">{children}</div>;
  }

  return (
    <div
      id="app-shell"
      className="fso-mesh-bg min-h-[100dvh] md:h-[100dvh] md:overflow-hidden flex flex-col text-ink"
    >
      {/* Premium Sticky Top Bar */}
      <header className="no-print shrink-0 sticky top-0 z-30 bg-header backdrop-blur-md border-b border-line-subtle shadow-xs">
        <TopNavBar
          pathname={pathname}
          guidance={guidance}
          profile={profile}
          inboxCount={inboxCount}
          dueAlertCount={dueAlertCount}
          isOnline={isOnline}
          theme={theme === 'dark' ? 'dark' : 'light'}
          pinEnabled={pinEnabled}
          mobileDrawerOpen={mobileDrawerOpen}
          onOpenMobileDrawer={handleOpenMobileDrawer}
          onCloseMobileDrawer={handleCloseMobileDrawer}
          onToggleTheme={toggleTheme}
          onLockNow={handleLockNow}
          onOpenProfile={openProfileModal}
          onOpenAlerts={handleOpenAlerts}
        />
      </header>

      {/* Sidebar (Tablet, Scaled Laptop & Desktop md+) + Active Workspace */}
      <div className="flex-1 flex min-h-0 min-w-0">
        <aside
          aria-label="Primary Sidebar Navigation"
          className={`no-print hidden md:flex flex-col shrink-0 h-full min-h-0 overflow-hidden border-r border-line-subtle bg-surface/95 transition-[width] duration-200 ease-out ${
            sidebarCollapsed ? 'w-[68px]' : 'w-[196px] lg:w-[224px]'
          }`}
        >
          <nav className="flex-1 overflow-y-auto pane-scroll p-2.5 space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
              const stage = guidance.stages.find((s) => s.href === item.href);
              const showInboxBadge = item.href === '/' && inboxCount > 0;
              const dotCls = active
                ? 'bg-brand-fg/80'
                : stage?.state === 'needs_attention'
                  ? 'bg-amber-400 ring-2 ring-amber-400/25'
                  : stage?.state === 'in_progress'
                    ? 'bg-brand'
                    : stage?.state === 'completed'
                      ? 'bg-success-solid'
                      : 'bg-ink-muted/35';

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onMouseEnter={() => router.prefetch(item.href)}
                  onTouchStart={() => router.prefetch(item.href)}
                  title={`${item.label}${stage ? ` (${stage.statusDetail})` : ''} — ${item.hint}`}
                  className={`flex items-center ${
                    sidebarCollapsed ? 'justify-center px-2' : 'justify-between px-3'
                  } gap-2.5 py-2.5 rounded-xl text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs'
                      : 'text-ink-secondary hover:text-ink hover:bg-surface-muted'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Icon className="w-4 h-4 shrink-0" />
                    {!sidebarCollapsed && (
                      <div className="min-w-0">
                        <div className="truncate">{item.label}</div>
                        <div
                          className={`text-[10px] font-normal truncate ${
                            active ? 'text-brand-fg/80' : 'text-ink-muted'
                          }`}
                        >
                          {item.hint}
                        </div>
                      </div>
                    )}
                  </div>

                  {!sidebarCollapsed &&
                    (showInboxBadge ? (
                      <span
                        className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                          active
                            ? 'bg-black/15 text-brand-fg'
                            : 'bg-warning-bg text-warning-ink border border-warning-border'
                        }`}
                      >
                        {inboxCount}
                      </span>
                    ) : stage ? (
                      <span aria-hidden="true" className={`w-2 h-2 rounded-full shrink-0 ${dotCls}`} />
                    ) : null)}
                </Link>
              );
            })}
          </nav>

          <div
            className={`p-2.5 border-t border-line-subtle flex items-center ${
              sidebarCollapsed ? 'justify-center' : 'justify-between gap-2'
            }`}
          >
            {!sidebarCollapsed && (
              <div className="text-[10px] text-ink-muted flex items-center gap-1.5 min-w-0">
                <span>
                  {guidance.counts.completed}/{guidance.counts.total} Ready
                </span>
                <span className="font-semibold text-ink-secondary">
                  · {guidance.counts.progressPercent}%
                </span>
              </div>
            )}
            <button
              type="button"
              onClick={() => setSidebarCollapsed((prev) => !prev)}
              aria-label={sidebarCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
              title={sidebarCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-surface-muted text-ink-secondary hover:text-ink border border-line-subtle hover:border-line text-[11px] font-medium cursor-pointer shrink-0 transition-colors"
            >
              {sidebarCollapsed ? (
                <ChevronsRight className="w-4 h-4" />
              ) : (
                <>
                  <ChevronsLeft className="w-3.5 h-3.5" />
                  <span>Hide</span>
                </>
              )}
            </button>
          </div>
        </aside>

        {/* Single Active Full-Width Workspace */}
        <main
          id="app-main"
          className="flex-1 min-w-0 md:min-h-0 md:overflow-y-auto lg:overflow-hidden pane-scroll px-3 sm:px-5 pt-2.5 pb-4 lg:pb-3"
        >
          <div className="max-w-[1720px] mx-auto h-full min-h-0 min-w-0">
            {children}
          </div>
        </main>
      </div>

      {/* 1-Tap Mobile Bottom Tab Bar — All 7 Tabs in Sequence (< md) */}
      <nav
        aria-label="Mobile Bottom Navigation"
        className="no-print md:hidden shrink-0 sticky bottom-0 z-30 bg-header border-t border-line-subtle shadow-[0_-4px_16px_rgba(0,0,0,0.06)] px-1.5 pt-1 pb-[max(0.35rem,env(safe-area-inset-bottom))]"
      >
        <div
          ref={mobileNavContainerRef}
          className="flex items-center gap-0.5 max-w-2xl mx-auto overflow-x-auto no-scrollbar relative"
        >
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
            const stage = guidance.stages.find((s) => s.href === item.href);
            const showInboxBadge = item.href === '/' && inboxCount > 0;
            const dotCls =
              stage?.state === 'needs_attention'
                ? 'bg-amber-400'
                : stage?.state === 'in_progress'
                  ? 'bg-brand'
                  : stage?.state === 'completed'
                    ? 'bg-success-solid'
                    : '';

            return (
              <Link
                key={item.href}
                href={item.href}
                data-nav-active={active ? 'true' : undefined}
                onMouseEnter={() => router.prefetch(item.href)}
                onTouchStart={() => router.prefetch(item.href)}
                className={`relative flex-1 min-w-[49px] shrink-0 flex flex-col items-center justify-center gap-0.5 py-1.5 px-0.5 rounded-xl text-[9.5px] font-semibold transition-colors ${
                  active
                    ? 'bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs'
                    : 'text-ink-secondary hover:text-ink hover:bg-surface-muted'
                }`}
              >
                <div className="relative">
                  <Icon className="w-4 h-4 shrink-0" />
                  {showInboxBadge ? (
                    <span className="absolute -top-1.5 -right-2 px-1 min-w-[13px] h-[13px] rounded-full text-[8.5px] font-bold bg-amber-400 text-slate-950 flex items-center justify-center">
                      {inboxCount > 9 ? '9+' : inboxCount}
                    </span>
                  ) : !active && dotCls ? (
                    <span aria-hidden="true" className={`absolute -top-0.5 -right-1 w-1.5 h-1.5 rounded-full ${dotCls}`} />
                  ) : null}
                </div>
                <span className="truncate max-w-full leading-none">{item.mobileLabel}</span>
              </Link>
            );
          })}
        </div>
      </nav>

      {/* Global Mobile Push & Telegram Alerts Modal (Accessible from Header Bell) */}
      {alertsModalOpen && (
        <MobileAlertsModal
          shops={shops}
          inspections={inspections}
          samples={samples}
          cases={cases}
          activeOfficerName={profile?.registerFsoName}
          onClose={() => setAlertsModalOpen(false)}
        />
      )}

      {/* Officer Profile Setup Modal */}
      {profileModalOpen && formState && (
        <ModalPortal onClose={() => setProfileModalOpen(false)} zIndexClass="z-50" ariaLabel="Officer Profile Setup">
          <form
            onSubmit={handleSaveProfile}
            className="w-full sm:max-w-lg bg-surface rounded-t-2xl sm:rounded-2xl border border-line p-4 sm:p-5 space-y-3 max-h-[90dvh] overflow-y-auto pane-scroll overscroll-contain shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-line-subtle pb-2">
              <div>
                <h2 className="text-base font-bold text-ink">Officer Profile (One-Time Setup)</h2>
                <p className="text-xs text-ink-muted">Auto-fills notices, Panchnamas, and monthly MIS sheets.</p>
              </div>
              <button
                type="button"
                onClick={() => setProfileModalOpen(false)}
                className="p-1.5 rounded-lg text-ink-muted hover:bg-surface-muted cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <label className="space-y-1">
                <span className="font-semibold text-ink-secondary">Officer Full Name</span>
                <input
                  type="text"
                  value={formState.name}
                  onChange={(e) => setFormState({ ...formState, name: e.target.value })}
                  placeholder="e.g., Priya Kulkarni"
                  className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-ink-secondary">Zone Register Name (Excel / Alerts)</span>
                <input
                  type="text"
                  value={formState.registerFsoName || ''}
                  onChange={(e) => setFormState({ ...formState, registerFsoName: e.target.value })}
                  placeholder="e.g., H.A.Yeole / A.S.Jadhav"
                  className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-ink-secondary">Designation</span>
                <input
                  type="text"
                  value={formState.designation}
                  onChange={(e) => setFormState({ ...formState, designation: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-ink-secondary">Taluka / Ward / Zone</span>
                <input
                  type="text"
                  value={formState.talukaWard}
                  onChange={(e) => setFormState({ ...formState, talukaWard: e.target.value })}
                  placeholder="e.g., Haveli / Ward C"
                  className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-ink-secondary">District</span>
                <input
                  type="text"
                  value={formState.district}
                  onChange={(e) => setFormState({ ...formState, district: e.target.value })}
                  placeholder="e.g., Pune / Thane"
                  className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-ink-secondary">FSO Code / ID (Optional)</span>
                <input
                  type="text"
                  value={formState.fsoCode}
                  onChange={(e) => setFormState({ ...formState, fsoCode: e.target.value })}
                  placeholder="e.g., MH-PUN-FSO-04"
                  className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-ink-secondary">Re-Inspect After Answers (Days)</span>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={formState.defaultReinspectDays}
                  onChange={(e) =>
                    setFormState({ ...formState, defaultReinspectDays: Math.max(1, Number(e.target.value) || 5) })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink"
                />
              </label>
            </div>

            <label className="space-y-1 block text-xs">
              <span className="font-semibold text-ink-secondary">Office Address (for Letterheads)</span>
              <textarea
                rows={2}
                value={formState.officeAddress}
                onChange={(e) => setFormState({ ...formState, officeAddress: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink"
              />
            </label>

            <div className="p-3 rounded-xl bg-surface-muted border border-line-subtle space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-ink-secondary block">
                    App Quick Lock PIN (Optional 4–6 digits)
                  </span>
                  <span className="text-[10px] text-ink-muted">
                    Convenience privacy screen on this device (account password remains primary server gate).
                  </span>
                </div>
                {hasPinConfigured && (
                  <button
                    type="button"
                    onClick={handleClearPin}
                    className="text-[11px] font-semibold text-danger-ink hover:underline cursor-pointer shrink-0"
                  >
                    Disable PIN
                  </button>
                )}
              </div>
              <input
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={newPinInput}
                onChange={(e) => {
                  setProfileError(null);
                  setNewPinInput(e.target.value.replace(/\D/g, ''));
                }}
                placeholder="Enter 4-6 digits to set/update PIN (leave blank to keep unchanged)"
                className="w-full px-3 py-2 rounded-lg border border-line bg-surface text-ink"
              />
            </div>

            {profileError && (
              <div role="alert" className="p-2.5 rounded-xl bg-danger-bg border border-danger-border text-xs text-danger-ink">
                {profileError}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-line-subtle text-[11px] text-ink-muted">
              <span>
                Local Vault: <strong className="text-ink">{files.length} files</strong>
                {persisted ? ' · Persistent storage active' : ''}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="px-3 py-2 rounded-lg text-xs font-semibold border border-danger-border bg-danger-bg text-danger-ink hover:opacity-90 cursor-pointer"
                >
                  Sign Out
                </button>
                <button
                  type="button"
                  onClick={() => setProfileModalOpen(false)}
                  className="px-3.5 py-2 rounded-lg text-xs font-semibold border border-line text-ink-secondary cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingProfile}
                  className="px-4 py-2 rounded-lg text-xs font-semibold bg-brand text-brand-fg hover:bg-brand-hover disabled:opacity-50 cursor-pointer"
                >
                  {savingProfile ? 'Saving...' : 'Save Officer Profile'}
                </button>
              </div>
            </div>
          </form>
        </ModalPortal>
      )}

      {isPinLocked && <PinLockOverlay />}
    </div>
  );
}

export default function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <WorkspaceProvider>
      <FsoDataProvider>
        <AppShellInner>{children}</AppShellInner>
      </FsoDataProvider>
    </WorkspaceProvider>
  );
}
