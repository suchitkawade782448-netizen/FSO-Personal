'use client';

import React, { useEffect, useLayoutEffect, useRef } from 'react';
import Link from 'next/link';
import {
  BellRing,
  Lock,
  Moon,
  Sun,
  UserCircle2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { NAV_ITEMS } from '@/config/navigation';
import { animateNavIndicator } from '@/lib/gsapMotion';
import type { OfficerProfile } from '@/lib/types';
import type { WorkflowGuidanceModel, WorkflowStageState } from '@/lib/workflowEngine';
import InstallAppTrigger from './InstallAppBanner';

interface TopNavBarProps {
  pathname: string;
  guidance: WorkflowGuidanceModel;
  profile?: OfficerProfile;
  inboxCount: number;
  dueAlertCount: number;
  isOnline: boolean;
  theme: 'light' | 'dark';
  pinEnabled: boolean;
  onToggleTheme: () => void;
  onLockNow: () => void;
  onOpenProfile: () => void;
  onOpenAlerts: () => void;
}

const COMPACT_NAV_LABELS: Record<string, string> = {
  '/': 'Today',
  '/fbos': 'Shop Folders',
  '/documents': 'Notices',
  '/samples': 'Samples',
  '/cases': 'Cases',
  '/agent': 'Smart AI',
  '/reports': 'Excel & Drive',
};

function getStageDotClass(state: WorkflowStageState, active: boolean): string {
  if (active) return 'bg-brand-fg/80';
  switch (state) {
    case 'needs_attention':
      return 'bg-amber-400 ring-2 ring-amber-400/25';
    case 'in_progress':
      return 'bg-brand';
    case 'completed':
      return 'bg-success-solid';
    default:
      return 'bg-ink-muted/35';
  }
}

export default function TopNavBar({
  pathname,
  guidance,
  profile,
  inboxCount,
  dueAlertCount,
  isOnline,
  theme,
  pinEnabled,
  onToggleTheme,
  onLockNow,
  onOpenProfile,
  onOpenAlerts,
}: TopNavBarProps) {
  const navTrackRef = useRef<HTMLDivElement>(null);
  const indicatorRef = useRef<HTMLSpanElement>(null);
  const itemRefs = useRef<Record<string, HTMLAnchorElement | null>>({});
  const didMountIndicator = useRef(false);

  const stageByHref = new Map(guidance.stages.map((s) => [s.href, s]));

  const activeNavHref =
    NAV_ITEMS.find((item) => (item.href === '/' ? pathname === '/' : pathname.startsWith(item.href)))?.href || '/';

  useLayoutEffect(() => {
    const activeEl = itemRefs.current[activeNavHref] || null;
    animateNavIndicator(indicatorRef.current, activeEl, !didMountIndicator.current);
    didMountIndicator.current = true;

    if (activeEl && navTrackRef.current && navTrackRef.current.scrollWidth > navTrackRef.current.clientWidth) {
      activeEl.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  }, [activeNavHref]);

  useEffect(() => {
    const handleResize = () => {
      const activeEl = itemRefs.current[activeNavHref] || null;
      animateNavIndicator(indicatorRef.current, activeEl, true);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [activeNavHref]);

  return (
    <div className="max-w-[1720px] mx-auto px-3 sm:px-5 pt-2 pb-1.5 space-y-1.5">
      {/* Primary Top Row: Brand + Desktop Horizontal Nav + Utilities */}
      <div className="flex items-center justify-between gap-2 min-w-0">
        {/* Left: Compact App Brand */}
        <Link href="/" className="flex items-center gap-2 min-w-0 shrink sm:shrink-0 group">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/icons/icon.svg"
            alt="FSO Assistant"
            className="h-8 w-8 rounded-xl shadow-xs group-hover:scale-105 transition-transform shrink-0"
          />
          <div className="min-w-0 leading-tight">
            <div className="flex items-center gap-1.5">
              <span className="text-xs sm:text-sm font-bold text-ink truncate max-w-[125px] sm:max-w-[160px]">
                {profile?.name ? `${profile.name} · FSO` : 'FSO Assistant'}
              </span>
            </div>
            <div className="hidden sm:block text-[10px] text-ink-muted truncate max-w-[160px]">
              {profile?.talukaWard || profile?.district || 'Maharashtra FDA · Offline PWA'}
            </div>
          </div>
        </Link>

        {/* Center (Desktop lg+): Horizontal Primary Navigation Bar with GSAP Sliding Active Indicator */}
        <nav
          aria-label="Primary Horizontal Navigation"
          className="hidden lg:flex shrink-0 justify-center min-w-0"
        >
          <div
            ref={navTrackRef}
            className="relative inline-flex items-center gap-0.5 p-1 rounded-2xl bg-surface-muted/90 border border-line-subtle shadow-xs"
          >
            {/* GSAP-animated sliding active pill */}
            <span
              ref={indicatorRef}
              aria-hidden="true"
              className="pointer-events-none absolute top-1 bottom-1 left-0 rounded-xl bg-gradient-to-r from-brand to-brand-accent shadow-xs opacity-0"
            />

            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = item.href === activeNavHref;
              const stage = stageByHref.get(item.href);
              const showInboxBadge = item.href === '/' && inboxCount > 0;

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  ref={(el) => {
                    itemRefs.current[item.href] = el;
                  }}
                  title={`${item.label}${stage ? ` (${stage.statusDetail})` : ''} — ${item.hint}`}
                  className={`relative z-10 inline-flex items-center gap-1.5 px-2 xl:px-2.5 2xl:px-3 py-1.5 rounded-xl text-[11px] 2xl:text-xs font-semibold whitespace-nowrap transition-colors duration-150 ${
                    active ? 'text-brand-fg' : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="xl:hidden">{item.mobileLabel}</span>
                  <span className="hidden xl:inline 2xl:hidden">
                    {COMPACT_NAV_LABELS[item.href] || item.mobileLabel}
                  </span>
                  <span className="hidden 2xl:inline">
                    {COMPACT_NAV_LABELS[item.href] || item.label}
                  </span>

                  {showInboxBadge ? (
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                        active ? 'bg-black/15 text-brand-fg' : 'bg-warning-bg text-warning-ink border border-warning-border'
                      }`}
                    >
                      {inboxCount}
                    </span>
                  ) : stage ? (
                    <span
                      aria-hidden="true"
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${getStageDotClass(stage.state, active)}`}
                    />
                  ) : null}
                </Link>
              );
            })}
          </div>
        </nav>

        {/* Right: Calm Compact Utility Cluster */}
        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onOpenAlerts}
            title="Mobile Push & Telegram Morning Alerts"
            aria-label={`Mobile & Telegram Alerts (${dueAlertCount} due)`}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors cursor-pointer ${
              dueAlertCount > 0
                ? 'bg-warning-bg text-warning-ink border-warning-border hover:opacity-90'
                : 'bg-surface-muted text-ink-secondary border-line-subtle hover:border-line hover:text-ink'
            }`}
          >
            <BellRing className={`w-3.5 h-3.5 shrink-0 ${dueAlertCount > 0 ? 'text-warning-ink' : 'text-ink-muted'}`} />
            <span className="hidden md:inline">Alerts</span>
            {dueAlertCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-amber-400 text-slate-950">
                {dueAlertCount}
              </span>
            )}
          </button>

          <InstallAppTrigger variant="pill" />

          <span
            title={isOnline ? 'Connected' : 'Offline Mode — IndexedDB Active'}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-medium border ${
              isOnline
                ? 'bg-success-bg/70 text-success-ink border-success-border/70'
                : 'bg-warning-bg text-warning-ink border-warning-border'
            }`}
          >
            {isOnline ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
            <span className="hidden xl:inline">{isOnline ? 'Online' : 'Offline'}</span>
          </span>

          {pinEnabled && (
            <button
              type="button"
              onClick={onLockNow}
              title="Lock App Immediately"
              aria-label="Lock App Immediately"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold bg-surface-muted text-ink border border-line hover:opacity-85 cursor-pointer"
            >
              <Lock className="w-3 h-3 text-brand" />
            </button>
          )}

          <button
            type="button"
            onClick={onToggleTheme}
            title={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} mode`}
            aria-label={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} mode`}
            className="p-1.5 rounded-lg bg-surface-muted text-ink border border-line hover:opacity-85 active:scale-95 transition-transform duration-200 cursor-pointer"
          >
            <span
              className={`block transition-transform duration-300 ease-out ${
                theme === 'dark' ? 'rotate-0' : 'rotate-180'
              }`}
            >
              {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenProfile}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-surface-muted text-ink border border-line hover:opacity-85 cursor-pointer"
          >
            <UserCircle2 className="w-3.5 h-3.5 text-brand" />
            <span className="hidden sm:inline">{profile?.name ? 'Profile' : 'Setup'}</span>
          </button>
        </div>
      </div>

      {/* Tablet / Mobile Horizontal Scrollable Navigation Rail (< lg) — No Sidebar */}
      <nav
        aria-label="Compact Horizontal Navigation"
        className="lg:hidden flex items-center gap-1 p-1 rounded-xl bg-surface-muted/90 border border-line-subtle overflow-x-auto no-scrollbar min-w-0"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = item.href === activeNavHref;
          const stage = stageByHref.get(item.href);

          return (
            <Link
              key={item.href}
              href={item.href}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 transition-all ${
                active
                  ? 'bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs'
                  : 'text-ink-secondary hover:text-ink hover:bg-surface/70'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{item.mobileLabel}</span>
              {stage && (
                <span
                  aria-hidden="true"
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${getStageDotClass(stage.state, active)}`}
                />
              )}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
