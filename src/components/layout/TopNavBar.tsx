'use client';

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import {
  BellRing,
  Lock,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Sun,
  UserCircle2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { NAV_ITEMS } from '@/config/navigation';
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
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  onToggleTheme: () => void;
  onLockNow: () => void;
  onOpenProfile: () => void;
  onOpenAlerts: () => void;
}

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
  sidebarCollapsed,
  onToggleSidebar,
  onToggleTheme,
  onLockNow,
  onOpenProfile,
  onOpenAlerts,
}: TopNavBarProps) {
  const [drawerOpenPath, setDrawerOpenPath] = useState<string | null>(null);
  const mobileDrawerOpen = drawerOpenPath === pathname;

  useEffect(() => {
    if (!mobileDrawerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerOpenPath(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileDrawerOpen]);

  const stageByHref = new Map(guidance.stages.map((s) => [s.href, s]));

  const activeNavHref =
    NAV_ITEMS.find((item) => (item.href === '/' ? pathname === '/' : pathname.startsWith(item.href)))?.href || '/';

  return (
    <div className="w-full px-3 sm:px-5 pt-2 pb-1.5">
      {/* Primary Top Row: Sidebar/Drawer Toggle + Brand + Utilities */}
      <div className="flex items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setDrawerOpenPath(pathname)}
            aria-label="Open Navigation Menu"
            title="Open Navigation Menu"
            className="lg:hidden p-1.5 rounded-lg bg-surface-muted text-ink border border-line hover:opacity-85 active:scale-95 transition-transform cursor-pointer shrink-0"
          >
            <Menu className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onToggleSidebar}
            aria-label={sidebarCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
            title={sidebarCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
            className="hidden lg:inline-flex p-1.5 rounded-lg bg-surface-muted text-ink border border-line hover:opacity-85 active:scale-95 transition-transform cursor-pointer shrink-0"
          >
            {sidebarCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
          </button>

          {/* Left: Compact App Brand */}
          <Link href="/" className="flex items-center gap-2 min-w-0 group">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/icons/icon.svg"
              alt="FSO Assistant"
              className="h-8 w-8 rounded-xl shadow-xs group-hover:scale-105 transition-transform shrink-0"
            />
            <div className="min-w-0 leading-tight">
              <div className="flex items-center gap-1.5">
                <span className="text-xs sm:text-sm font-bold text-ink truncate max-w-[130px] sm:max-w-[240px]">
                  {profile?.name ? `${profile.name} · FSO` : 'FSO Assistant'}
                </span>
              </div>
              <div className="hidden sm:block text-[10px] text-ink-muted truncate max-w-[240px]">
                {profile?.talukaWard || profile?.district || 'Maharashtra FDA · Offline PWA'}
              </div>
            </div>
          </Link>
        </div>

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

      {/* Mobile / Tablet Slide-Over Sidebar Drawer (< lg) */}
      {mobileDrawerOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-50 lg:hidden flex bg-overlay backdrop-blur-xs"
            onClick={(e) => {
              if (e.target === e.currentTarget) setDrawerOpenPath(null);
            }}
          >
            <aside
              aria-label="Mobile Sidebar Navigation"
              className="w-[280px] max-w-[84vw] h-full bg-surface border-r border-line shadow-2xl flex flex-col"
            >
              <div className="px-4 py-3 border-b border-line-subtle flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/icons/icon.svg"
                    alt="FSO Assistant"
                    className="h-8 w-8 rounded-xl shadow-xs shrink-0"
                  />
                  <div className="min-w-0 leading-tight">
                    <div className="text-sm font-bold text-ink truncate">
                      {profile?.name ? `${profile.name} · FSO` : 'FSO Assistant'}
                    </div>
                    <div className="text-[10px] text-ink-muted truncate">
                      {profile?.talukaWard || profile?.district || 'Maharashtra FDA · Offline PWA'}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDrawerOpenPath(null)}
                  aria-label="Close Navigation Menu"
                  className="p-1.5 rounded-lg text-ink-muted hover:text-ink hover:bg-surface-muted cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <nav className="flex-1 overflow-y-auto pane-scroll p-3 space-y-1.5">
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const active = item.href === activeNavHref;
                  const stage = stageByHref.get(item.href);
                  const showInboxBadge = item.href === '/' && inboxCount > 0;

                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => setDrawerOpenPath(null)}
                      className={`flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold transition-colors ${
                        active
                          ? 'bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs'
                          : 'text-ink-secondary hover:text-ink hover:bg-surface-muted'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Icon className="w-4 h-4 shrink-0" />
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
                      </div>

                      {showInboxBadge ? (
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
                        <span
                          aria-hidden="true"
                          className={`w-2 h-2 rounded-full shrink-0 ${getStageDotClass(stage.state, active)}`}
                        />
                      ) : null}
                    </Link>
                  );
                })}
              </nav>

              <div className="p-3 border-t border-line-subtle grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpenPath(null);
                    onOpenAlerts();
                  }}
                  className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-surface-muted text-ink border border-line-subtle cursor-pointer"
                >
                  <BellRing className="w-3.5 h-3.5 text-warning-ink" />
                  <span>Alerts{dueAlertCount > 0 ? ` (${dueAlertCount})` : ''}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpenPath(null);
                    onOpenProfile();
                  }}
                  className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-surface-muted text-ink border border-line-subtle cursor-pointer"
                >
                  <UserCircle2 className="w-3.5 h-3.5 text-brand" />
                  <span>{profile?.name ? 'Profile' : 'Setup'}</span>
                </button>
              </div>
            </aside>
          </div>,
          document.body
        )}
    </div>
  );
}
