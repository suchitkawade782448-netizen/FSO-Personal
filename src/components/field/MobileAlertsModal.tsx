'use client';

import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  Bell,
  BellRing,
  CheckCircle2,
  Clock,
  Lock,
  RefreshCw,
  Send,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react';
import { formatDisplayDate } from '@/lib/db';
import {
  collectDueAlertsForNotification,
  getMobileNotifyPrefsServerSnapshot,
  getMobileNotifyPrefsSnapshot,
  sendTodayAlertsToTelegram,
  showLocalInstantNotification,
  subscribeMobileNotifyPrefs,
  subscribeToBrowserWebPush,
  syncMaskedAlertSchedule,
  updateMobileNotifyPrefs,
} from '@/lib/mobileNotifications';
import type { FboShop, InspectionRecord, LegalCaseRecord, SampleRecord } from '@/lib/types';
import ModalPortal from '@/components/ui/ModalPortal';

interface MobileAlertsModalProps {
  shops: FboShop[];
  inspections: InspectionRecord[];
  samples: SampleRecord[];
  cases: LegalCaseRecord[];
  activeOfficerName?: string;
  onClose: () => void;
}

interface ServerAlertConfig {
  telegramEnvConfigured: boolean;
  webPushConfigured: boolean;
  vapidPublicKey: string;
  cronStoreMode: 'upstash_redis' | 'local_file';
}

export default function MobileAlertsModal({
  shops,
  inspections,
  samples,
  cases,
  activeOfficerName,
  onClose,
}: MobileAlertsModalProps) {
  const prefs = useSyncExternalStore(
    subscribeMobileNotifyPrefs,
    getMobileNotifyPrefsSnapshot,
    getMobileNotifyPrefsServerSnapshot
  );

  const [serverConfig, setServerConfig] = useState<ServerAlertConfig | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [showBotConfig, setShowBotConfig] = useState(false);

  const dueItems = useMemo(
    () =>
      collectDueAlertsForNotification({
        shops,
        inspections,
        samples,
        cases,
        activeOfficerName,
        includeAllOfficers: prefs.includeAllZoneAlerts,
      }),
    [shops, inspections, samples, cases, activeOfficerName, prefs.includeAllZoneAlerts]
  );

  const urgentCount = useMemo(
    () => dueItems.filter((i) => i.urgency === 'urgent').length,
    [dueItems]
  );

  useEffect(() => {
    let cancelled = false;
    fetch('/api/alerts/config')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data) setServerConfig(data as ServerAlertConfig);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const hasTelegramCreds = Boolean(
    serverConfig?.telegramEnvConfigured || (prefs.telegramBotToken.trim() && prefs.telegramChatId.trim())
  );

  async function handleDetectChatId() {
    setBusy('tg-detect');
    setStatusMsg(null);
    try {
      const resp = await fetch('/api/alerts/telegram-detect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ botToken: prefs.telegramBotToken }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        chatId?: string;
        label?: string;
        error?: string;
      };
      if (!resp.ok || !data.ok || !data.chatId) {
        setStatusMsg({
          ok: false,
          text:
            data.error ||
            'Open your bot in Telegram, tap Start (or send "Hi"), then click Auto-Detect Chat ID.',
        });
        return;
      }
      updateMobileNotifyPrefs({ telegramChatId: data.chatId });
      setStatusMsg({
        ok: true,
        text: `Detected Chat ID ${data.chatId} (${data.label || 'Telegram'})! Now tap Send Test Telegram Ping.`,
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleSendTelegramNow() {
    if (prefs.telegramChatId.trim().toLowerCase().endsWith('bot') || prefs.telegramChatId.trim().startsWith('@')) {
      setShowBotConfig(true);
      setStatusMsg({
        ok: false,
        text: 'Do not enter your bot @username as Chat ID. Open your bot in Telegram, tap Start, then click Auto-Detect Chat ID below.',
      });
      return;
    }
    setBusy('telegram');
    setStatusMsg(null);
    try {
      const res = await sendTodayAlertsToTelegram({ items: dueItems, prefs });
      if (res.ok) {
        updateMobileNotifyPrefs({ telegramEnabled: true });
        setStatusMsg({
          ok: true,
          text: `Sent today's task digest (${dueItems.length} item(s)) to your Telegram chat!`,
        });
      } else {
        setShowBotConfig(true);
        setStatusMsg({
          ok: false,
          text: res.error || 'Add your Telegram Bot Token & Chat ID below first.',
        });
      }
    } finally {
      setBusy(null);
    }
  }

  async function handleSendTelegramTest() {
    if (prefs.telegramChatId.trim().toLowerCase().endsWith('bot') || prefs.telegramChatId.trim().startsWith('@')) {
      setStatusMsg({
        ok: false,
        text: 'Do not enter your bot @username here — click Auto-Detect Chat ID after tapping Start inside @Fsosafety_bot.',
      });
      return;
    }
    setBusy('tg-test');
    setStatusMsg(null);
    try {
      const res = await sendTodayAlertsToTelegram({
        items: dueItems,
        prefs,
        testMessage: `Hello from Maharashtra FDA FSO Assistant! (${dueItems.length} active deadlines synced on phone.)`,
      });
      setStatusMsg(
        res.ok
          ? { ok: true, text: 'Test Telegram message delivered! Check your Telegram app.' }
          : { ok: false, text: res.error || 'Telegram test failed.' }
      );
    } finally {
      setBusy(null);
    }
  }

  async function handleTestLocalPush() {
    setBusy('local-push');
    setStatusMsg(null);
    try {
      const first = dueItems[0];
      const title =
        dueItems.length > 0
          ? `FSO Alert (${urgentCount} Urgent): ${first.shopLabel}`
          : 'FSO Assistant — Test Mobile Alert';
      const body =
        dueItems.length > 0
          ? `${first.title}${dueItems.length > 1 ? ` (+${dueItems.length - 1} more)` : ''}`
          : 'All re-inspections & sample deadlines are up to date!';

      const res = await showLocalInstantNotification(title, body, first?.route || '/');
      setStatusMsg(
        res.ok
          ? { ok: true, text: 'Mobile / Browser notification triggered! Check your notification tray.' }
          : { ok: false, text: res.error || 'Could not trigger notification.' }
      );
    } finally {
      setBusy(null);
    }
  }

  async function handleToggleWebPush(enable: boolean) {
    if (!enable) {
      const next = updateMobileNotifyPrefs({ webPushEnabled: false });
      await syncMaskedAlertSchedule({ items: dueItems, prefs: next });
      setStatusMsg({ ok: true, text: 'Lock-screen Web Push disabled for this device.' });
      return;
    }

    setBusy('webpush');
    setStatusMsg(null);
    try {
      const key = serverConfig?.vapidPublicKey || '';
      const subRes = await subscribeToBrowserWebPush(key);
      if (!subRes.ok || !subRes.subscription) {
        setStatusMsg({
          ok: false,
          text: subRes.error || 'Could not enable Web Push.',
        });
        return;
      }

      const next = updateMobileNotifyPrefs({
        webPushEnabled: true,
        morningScheduleSyncEnabled: true,
        pushSubscription: subRes.subscription,
      });
      const syncRes = await syncMaskedAlertSchedule({ items: dueItems, prefs: next });
      setStatusMsg(
        syncRes.ok
          ? {
              ok: true,
              text: `Lock-screen Push ON & synced ${syncRes.syncedCount} masked deadline(s) for 8:30 AM daily alert!`,
            }
          : { ok: false, text: syncRes.error || 'Subscribed locally, but schedule sync failed.' }
      );
    } finally {
      setBusy(null);
    }
  }

  async function handleSyncScheduleNow() {
    setBusy('sync');
    setStatusMsg(null);
    try {
      const next = updateMobileNotifyPrefs({ morningScheduleSyncEnabled: true });
      const res = await syncMaskedAlertSchedule({ items: dueItems, prefs: next });
      setStatusMsg(
        res.ok
          ? {
              ok: true,
              text: `Synced ${res.syncedCount} privacy-masked task(s) cleanly for 8:30 AM daily alerts.`,
            }
          : { ok: false, text: res.error || 'Schedule sync failed.' }
      );
    } finally {
      setBusy(null);
    }
  }

  return (
    <ModalPortal onClose={onClose} zIndexClass="z-50" ariaLabel="Mobile Push & Telegram Task Alerts">
      <div className="w-full sm:max-w-2xl bg-surface rounded-t-2xl sm:rounded-2xl border border-line p-4 sm:p-5 space-y-3.5 max-h-[90dvh] overflow-y-auto pane-scroll shadow-2xl">
        <div className="flex items-start justify-between gap-2 border-b border-line-subtle pb-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-brand-soft text-brand ring-1 ring-brand-border">
              <BellRing className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-ink">Mobile Push &amp; Telegram Task Alerts</h2>
              <p className="text-xs text-ink-muted">
                Privacy-first hybrid alerts: confidential PDFs &amp; phone numbers stay on your device.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Notifications Setup"
            className="p-1.5 rounded-lg text-ink-muted hover:bg-surface-muted cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {statusMsg && (
          <div
            className={`p-2.5 rounded-xl border text-xs flex items-center gap-2 ${
              statusMsg.ok
                ? 'bg-success-bg border-success-border text-success-ink'
                : 'bg-warning-bg border-warning-border text-warning-ink'
            }`}
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{statusMsg.text}</span>
          </div>
        )}

        {/* Privacy & Live Queue Banner */}
        <div className="p-3 rounded-xl bg-surface-muted border border-line-subtle flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-ink-secondary">
            <ShieldCheck className="w-4 h-4 text-success-solid shrink-0" />
            <span>
              <strong>{dueItems.length} task(s)</strong> in alert queue ({urgentCount} urgent) ·{' '}
              <span className="text-ink-muted">0 files / 0 PII leave phone</span>
            </span>
          </div>
          {prefs.lastSyncedAt && (
            <span className="text-[11px] text-ink-muted inline-flex items-center gap-1">
              <Clock className="w-3 h-3" />
              Synced {new Date(prefs.lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </span>
          )}
        </div>

        {/* Section 1: Telegram Instant & Daily Alerts */}
        <section className="p-3.5 rounded-2xl border border-line-subtle bg-surface space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-ink flex items-center gap-1.5">
                <Send className="w-4 h-4 text-brand" />
                Telegram Bot Alerts (Android &amp; iPhone)
              </h3>
              <p className="text-[11px] text-ink-muted">
                Send today&apos;s due checklist in 1 tap, or auto-send once daily when you open the app.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowBotConfig((v) => !v)}
              className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-surface-muted border border-line text-ink hover:border-brand cursor-pointer"
            >
              {hasTelegramCreds ? 'Bot Settings ✓' : 'Setup Bot Token'}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy !== null}
              onClick={handleSendTelegramNow}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-sm hover:-translate-y-0.5 transition-all disabled:opacity-50 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              {busy === 'telegram' ? 'Sending...' : `Send Today's ${dueItems.length} Tasks to Telegram`}
            </button>

            <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-surface-muted border border-line-subtle text-xs text-ink cursor-pointer">
              <input
                type="checkbox"
                checked={prefs.autoTelegramOnOpen}
                onChange={(e) =>
                  updateMobileNotifyPrefs({
                    autoTelegramOnOpen: e.target.checked,
                    telegramEnabled: e.target.checked || prefs.telegramEnabled,
                  })
                }
                className="accent-brand"
              />
              Auto-send once daily on app open
            </label>
          </div>

          {activeOfficerName && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-ink-secondary">
              <span>
                Officer Filter: <strong className="text-ink">{activeOfficerName}</strong> (own + tagged cases)
              </span>
              <label className="inline-flex items-center gap-1.5 cursor-pointer text-ink-muted hover:text-ink">
                <input
                  type="checkbox"
                  checked={Boolean(prefs.includeAllZoneAlerts)}
                  onChange={(e) => updateMobileNotifyPrefs({ includeAllZoneAlerts: e.target.checked })}
                  className="accent-brand"
                />
                Include other Zone FSOs too
              </label>
            </div>
          )}

          {showBotConfig && (
            <div className="p-3 rounded-xl bg-surface-muted border border-line-subtle space-y-2 text-xs">
              <div className="text-[11px] text-ink-muted">
                1. Paste Bot Token from <strong>@BotFather</strong>. 2. Open your bot in Telegram and tap{' '}
                <strong>Start</strong> (or send &ldquo;Hi&rdquo;), then click <strong>Auto-Detect Chat ID</strong>:
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-[11px] font-semibold text-ink-secondary">Telegram Bot Token</span>
                  <input
                    type="password"
                    value={prefs.telegramBotToken}
                    onChange={(e) => updateMobileNotifyPrefs({ telegramBotToken: e.target.value })}
                    placeholder={
                      serverConfig?.telegramEnvConfigured
                        ? 'Configured on server (.env.local)'
                        : '123456:ABC-DEF...'
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg border border-line bg-surface text-ink text-xs"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] font-semibold text-ink-secondary">Your Personal Numeric Chat ID</span>
                  <input
                    type="text"
                    value={prefs.telegramChatId}
                    onChange={(e) => updateMobileNotifyPrefs({ telegramChatId: e.target.value })}
                    placeholder={serverConfig?.telegramEnvConfigured ? 'Configured on server' : 'e.g., 987654321 (digits only)'}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-line bg-surface text-ink text-xs"
                  />
                </label>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={handleDetectChatId}
                  className="px-3 py-1.5 rounded-lg text-[11px] font-semibold bg-surface border border-line text-ink hover:border-brand cursor-pointer"
                >
                  {busy === 'tg-detect' ? 'Detecting...' : 'Auto-Detect Chat ID'}
                </button>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={handleSendTelegramTest}
                  className="px-3 py-1.5 rounded-lg text-[11px] font-semibold bg-action-dark text-action-dark-fg hover:opacity-90 cursor-pointer"
                >
                  {busy === 'tg-test' ? 'Testing...' : 'Send Test Telegram Ping'}
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Section 2: Native Lock-Screen Push & 8:30 AM Cron Sync */}
        <section className="p-3.5 rounded-2xl border border-line-subtle bg-surface space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-ink flex items-center gap-1.5">
                <Smartphone className="w-4 h-4 text-brand" />
                Mobile Lock-Screen Push &amp; 8:30 AM Morning Sync
              </h3>
              <p className="text-[11px] text-ink-muted">
                Syncs only masked task titles &amp; due dates to wake your installed PWA + Telegram every day at 8:30 AM IST.
              </p>
            </div>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-surface-muted text-ink-secondary border border-line-subtle">
              <Lock className="w-3 h-3 text-brand" />
              {serverConfig?.cronStoreMode === 'upstash_redis' ? 'Redis Schedule Store' : 'Local Cron Ready'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy !== null}
              onClick={handleTestLocalPush}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-surface-muted border border-line text-ink hover:border-brand cursor-pointer"
            >
              <Bell className="w-3.5 h-3.5 text-brand" />
              {busy === 'local-push' ? 'Triggering...' : 'Test Phone Notification Now'}
            </button>

            <button
              type="button"
              disabled={busy !== null}
              onClick={() => handleToggleWebPush(!prefs.webPushEnabled)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border cursor-pointer ${
                prefs.webPushEnabled
                  ? 'bg-success-bg text-success-ink border-success-border'
                  : 'bg-action-dark text-action-dark-fg border-action-dark'
              }`}
            >
              <BellRing className="w-3.5 h-3.5" />
              {prefs.webPushEnabled ? 'Lock-Screen Push ON (Disable)' : 'Enable Lock-Screen Push'}
            </button>

            <button
              type="button"
              disabled={busy !== null}
              onClick={handleSyncScheduleNow}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-brand-soft text-brand-ink border border-brand-border hover:opacity-85 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busy === 'sync' ? 'animate-spin' : ''}`} />
              Sync 8:30 AM Schedule
            </button>
          </div>

          {!serverConfig?.webPushConfigured && (
            <div className="text-[11px] text-ink-muted">
              Note: Instant device test notifications work immediately. To send closed-app Lock-Screen Web Push from server cron, add free VAPID keys in <code>.env.local</code> (documented in <code>.env.example</code>).
            </div>
          )}
        </section>

        {/* Preview of Masked Items */}
        {dueItems.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[11px] font-bold text-ink-secondary">
              Preview of Masked Deadlines ({dueItems.length}):
            </div>
            <div className="max-h-32 overflow-y-auto pane-scroll space-y-1">
              {dueItems.slice(0, 6).map((item) => (
                <div
                  key={item.id}
                  className="px-2.5 py-1.5 rounded-lg bg-surface-muted border border-line-subtle text-[11px] flex items-center justify-between gap-2"
                >
                  <span className="truncate text-ink">
                    <strong>{item.shopLabel}</strong> — {item.title}
                  </span>
                  <span className="shrink-0 font-mono text-[10px] text-ink-muted">
                    {formatDisplayDate(item.dueDate)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </ModalPortal>
  );
}
