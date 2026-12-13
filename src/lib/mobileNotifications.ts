import { daysDiffFromToday, todayISO } from './db';
import { computeCombinedStage, isRecordForOfficer } from './registerSync';
import type { MaskedAlertScheduleItem, StoredPushSubscription } from './server/alertScheduleStore';
import type { FboShop, InspectionRecord, LegalCaseRecord, SampleRecord } from './types';

export interface MobileNotifyPrefs {
  deviceId: string;
  telegramEnabled: boolean;
  telegramBotToken: string;
  telegramChatId: string;
  autoTelegramOnOpen: boolean;
  includeAllZoneAlerts?: boolean;
  webPushEnabled: boolean;
  morningScheduleSyncEnabled: boolean;
  pushSubscription: StoredPushSubscription | null;
  lastAutoTelegramDate?: string;
  lastSyncedAt?: number;
  lastSyncedCount?: number;
}

const PREFS_STORAGE_KEY = 'fso_mobile_notify_prefs_v1';
const notifyListeners = new Set<() => void>();

function createDefaultDeviceId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `dev_${crypto.randomUUID()}`;
  }
  return `dev_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

const DEFAULT_SERVER_PREFS: MobileNotifyPrefs = {
  deviceId: '',
  telegramEnabled: false,
  telegramBotToken: '',
  telegramChatId: '',
  autoTelegramOnOpen: false,
  webPushEnabled: false,
  morningScheduleSyncEnabled: false,
  pushSubscription: null,
};

let cachedPrefsSnapshot: MobileNotifyPrefs | null = null;

function loadPrefsFromStorage(): MobileNotifyPrefs {
  if (typeof window === 'undefined') return DEFAULT_SERVER_PREFS;
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) {
      const fresh: MobileNotifyPrefs = {
        ...DEFAULT_SERVER_PREFS,
        deviceId: createDefaultDeviceId(),
      };
      localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(fresh));
      return fresh;
    }
    const parsed = JSON.parse(raw) as Partial<MobileNotifyPrefs>;
    return {
      ...DEFAULT_SERVER_PREFS,
      ...parsed,
      deviceId: parsed.deviceId || createDefaultDeviceId(),
    };
  } catch {
    return { ...DEFAULT_SERVER_PREFS, deviceId: createDefaultDeviceId() };
  }
}

export function subscribeMobileNotifyPrefs(cb: () => void): () => void {
  notifyListeners.add(cb);
  if (typeof window !== 'undefined') {
    const onStorage = (e: StorageEvent) => {
      if (e.key === PREFS_STORAGE_KEY) {
        cachedPrefsSnapshot = null;
        cb();
      }
    };
    window.addEventListener('storage', onStorage);
    return () => {
      notifyListeners.delete(cb);
      window.removeEventListener('storage', onStorage);
    };
  }
  return () => {
    notifyListeners.delete(cb);
  };
}

export function getMobileNotifyPrefsSnapshot(): MobileNotifyPrefs {
  if (typeof window === 'undefined') return DEFAULT_SERVER_PREFS;
  if (!cachedPrefsSnapshot) {
    cachedPrefsSnapshot = loadPrefsFromStorage();
  }
  return cachedPrefsSnapshot;
}

export function getMobileNotifyPrefsServerSnapshot(): MobileNotifyPrefs {
  return DEFAULT_SERVER_PREFS;
}

export function updateMobileNotifyPrefs(patch: Partial<MobileNotifyPrefs>): MobileNotifyPrefs {
  const current = getMobileNotifyPrefsSnapshot();
  const next: MobileNotifyPrefs = {
    ...current,
    ...patch,
    deviceId: patch.deviceId || current.deviceId || createDefaultDeviceId(),
  };
  cachedPrefsSnapshot = next;
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore quota failures
    }
  }
  for (const fn of notifyListeners) fn();
  return next;
}

function sanitizeShortShopLabel(shopName?: string): string {
  if (!shopName) return 'Shop Folder';
  // Keep masked/compact identifier without phone numbers or addresses
  return shopName.replace(/\d{10,14}/g, '').trim().slice(0, 42) || 'Shop Folder';
}

/**
 * Pure deterministic collector producing privacy-masked mobile alert schedule items.
 * Contains zero phone numbers, owner personal info, addresses, or attached files.
 */
export function collectDueAlertsForNotification(params: {
  shops: FboShop[];
  inspections: InspectionRecord[];
  samples: SampleRecord[];
  cases: LegalCaseRecord[];
  activeOfficerName?: string;
  includeAllOfficers?: boolean;
  referenceDateIso?: string;
}): MaskedAlertScheduleItem[] {
  const shopMap = new Map(params.shops.map((s) => [s.id, s]));
  const items: MaskedAlertScheduleItem[] = [];
  const baseDate = params.referenceDateIso || todayISO();

  const dayDiff = (targetIso?: string): number | null => {
    if (!targetIso) return null;
    if (params.referenceDateIso) {
      const [by, bm, bd] = params.referenceDateIso.split('-').map(Number);
      const [ty, tm, td] = targetIso.split('-').map(Number);
      if (!by || !bm || !bd || !ty || !tm || !td) return null;
      const bMs = Date.UTC(by, bm - 1, bd);
      const tMs = Date.UTC(ty, tm - 1, td);
      return Math.round((tMs - bMs) / 86400000);
    }
    return daysDiffFromToday(targetIso);
  };

  for (const ins of params.inspections) {
    if (ins.outcome !== 'notice_sec32') continue;
    const shop = shopMap.get(ins.shopId);
    if (params.activeOfficerName && !params.includeAllOfficers) {
      if (!isRecordForOfficer(ins, params.activeOfficerName, shop)) continue;
    }

    const stage = computeCombinedStage(ins);
    if (stage === 'completed_closed') continue;

    const shopLabel = sanitizeShortShopLabel(shop?.shopName);
    const taggedPrefix = ins.taggedToFsoName && ins.assignedFsoName && ins.taggedToFsoName !== ins.assignedFsoName
      ? `[Tagged from ${ins.assignedFsoName}] `
      : '';

    if (stage === 'notice_pending') {
      items.push({
        id: `pending_notice_${ins.id}`,
        shopLabel,
        kind: 'notice_pending',
        title: `${taggedPrefix}Inspection Done — Issue & Upload Sec 32 Notice`,
        dueDate: ins.visitDate || baseDate,
        urgency: 'urgent',
        route: `/fbos?shopId=${encodeURIComponent(ins.shopId)}`,
      });
    } else if (stage === 'reply_received_reinspection_due') {
      const due = ins.reinspectionDueDate || ins.answersReceivedDate || ins.visitDate || baseDate;
      const diff = dayDiff(due) ?? 0;
      const refTag = ins.replyInwardRef ? ` (Ref #${ins.replyInwardRef})` : '';
      items.push({
        id: `reinsp_${ins.id}`,
        shopLabel,
        kind: 'reinspection',
        title: `${taggedPrefix}FBO Reply Received${refTag} — Re-Inspect Due`,
        dueDate: due,
        urgency: diff <= 0 ? 'urgent' : 'upcoming',
        route: `/fbos?shopId=${encodeURIComponent(ins.shopId)}`,
      });
    } else if (stage === 'followup_done_pending_close') {
      const followupIso = ins.reinspectionCompletedDate || ins.visitDate || baseDate;
      items.push({
        id: `close_${ins.id}`,
        shopLabel,
        kind: 'foscos_close',
        title: `${taggedPrefix}Follow-Up Done — Mark Closed on FoSCoS`,
        dueDate: followupIso,
        urgency: 'upcoming',
        route: `/fbos?shopId=${encodeURIComponent(ins.shopId)}`,
      });
    } else if (ins.noticeDueDate) {
      const diff = dayDiff(ins.noticeDueDate) ?? 0;
      if (diff <= 7) {
        items.push({
          id: `notice_${ins.id}`,
          shopLabel,
          kind: 'notice_overdue',
          title:
            diff <= 0
              ? `${taggedPrefix}Sec 32 Notice Expired — Check Reply / Escalate`
              : `${taggedPrefix}Sec 32 Notice deadline (${diff}d)`,
          dueDate: ins.noticeDueDate,
          urgency: diff <= 0 ? 'urgent' : 'upcoming',
          route: `/fbos?shopId=${encodeURIComponent(ins.shopId)}`,
        });
      }
    }
  }

  for (const smp of params.samples) {
    const shopLabel = sanitizeShortShopLabel(shopMap.get(smp.shopId)?.shopName);
    if (smp.status === 'lifted') {
      const diff = dayDiff(smp.dispatchDueDate) ?? 0;
      items.push({
        id: `disp_${smp.id}`,
        shopLabel,
        kind: 'sample_dispatch',
        title: `Dispatch Sample ${smp.sampleCode} (${smp.foodItem})`,
        dueDate: smp.dispatchDueDate,
        urgency: diff <= 0 ? 'urgent' : 'upcoming',
        route: '/samples',
      });
    } else if (smp.status === 'dispatched') {
      const diff = dayDiff(smp.labReportDueDate) ?? 0;
      if (diff <= 5) {
        items.push({
          id: `lab_${smp.id}`,
          shopLabel,
          kind: 'sample_lab',
          title: `14-Day Lab Report Check (${smp.sampleCode})`,
          dueDate: smp.labReportDueDate,
          urgency: diff <= 0 ? 'urgent' : 'upcoming',
          route: '/samples',
        });
      }
    } else if (smp.status === 'substandard' || smp.status === 'misbranded' || smp.status === 'unsafe') {
      if (smp.rflAppealDueDate) {
        const rflDiff = dayDiff(smp.rflAppealDueDate) ?? 0;
        if (rflDiff >= -2 && rflDiff <= 14) {
          items.push({
            id: `rfl_${smp.id}`,
            shopLabel,
            kind: 'sample_rfl',
            title: `30-Day Sec 46(4) RFL Appeal Window (${smp.sampleCode})`,
            dueDate: smp.rflAppealDueDate,
            urgency: rflDiff <= 3 ? 'urgent' : 'upcoming',
            route: '/samples',
          });
        }
      }
      const sec77Diff = dayDiff(smp.sec77LimitDate) ?? 999;
      if (sec77Diff <= 60) {
        items.push({
          id: `s77_${smp.id}`,
          shopLabel,
          kind: 'sec77_bar',
          title: `Sec 77 1-Year Filing Bar (${smp.sampleCode})`,
          dueDate: smp.sec77LimitDate,
          urgency: sec77Diff <= 30 ? 'urgent' : 'upcoming',
          route: '/cases',
        });
      }
    }
  }

  for (const c of params.cases) {
    if (c.status === 'closed') continue;
    const shopLabel = sanitizeShortShopLabel(shopMap.get(c.shopId)?.shopName);
    if (c.nextHearingDate) {
      const diff = dayDiff(c.nextHearingDate) ?? 999;
      if (diff <= 7) {
        items.push({
          id: `hear_${c.id}`,
          shopLabel,
          kind: 'case_hearing',
          title: `Court / AO Hearing${c.caseNumber ? ` #${c.caseNumber}` : ''}`,
          dueDate: c.nextHearingDate,
          urgency: diff <= 1 ? 'urgent' : 'upcoming',
          route: '/cases',
        });
      }
    }
  }

  void baseDate;
  return items.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function isWebNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function isPushManagerSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'Notification' in window &&
    'serviceWorker' in navigator &&
    'PushManager' in window
  );
}

/**
 * Displays an instant notification using ServiceWorkerRegistration (best on Android Chrome/PWA)
 * with graceful fallback to window.Notification.
 */
export async function showLocalInstantNotification(
  title: string,
  body: string,
  url = '/'
): Promise<{ ok: boolean; error?: string }> {
  if (!isWebNotificationSupported()) {
    return { ok: false, error: 'Browser notifications are not supported on this device.' };
  }

  const permission =
    Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (permission !== 'granted') {
    return { ok: false, error: 'Notification permission was denied in browser settings.' };
  }

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.ready;
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, {
          body,
          icon: '/icons/icon-192.png',
          badge: '/icons/icon-192.png',
          tag: 'fso-instant-alert',
          data: { url },
        });
        return { ok: true };
      }
    }
    new Notification(title, { body, icon: '/icons/icon-192.png' });
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not display notification.',
    };
  }
}

export async function subscribeToBrowserWebPush(vapidPublicKey: string): Promise<{
  ok: boolean;
  subscription?: StoredPushSubscription;
  error?: string;
}> {
  if (!isPushManagerSupported()) {
    return {
      ok: false,
      error: 'Web Push is unavailable here. On iPhone Safari, first tap Share -> Add to Home Screen.',
    };
  }
  if (!vapidPublicKey.trim()) {
    return {
      ok: false,
      error: 'Server VAPID keys are not configured yet (using local notifications + Telegram instead).',
    };
  }

  const permission =
    Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (permission !== 'granted') {
    return { ok: false, error: 'Please allow Notifications in your browser prompt.' };
  }

  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidPublicKey.trim()),
    });
  }

  const json = sub.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
    return { ok: false, error: 'Browser returned an incomplete push subscription.' };
  }

  return {
    ok: true,
    subscription: {
      endpoint: json.endpoint,
      expirationTime: json.expirationTime ?? null,
      keys: {
        p256dh: json.keys.p256dh,
        auth: json.keys.auth,
      },
    },
  };
}

export async function syncMaskedAlertSchedule(params: {
  items: MaskedAlertScheduleItem[];
  prefs: MobileNotifyPrefs;
}): Promise<{ ok: boolean; syncedCount: number; error?: string }> {
  const resp = await fetch('/api/alerts/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      deviceId: params.prefs.deviceId,
      enabled: params.prefs.morningScheduleSyncEnabled || params.prefs.webPushEnabled,
      telegramEnabled: params.prefs.telegramEnabled,
      telegramChatId: params.prefs.telegramChatId.trim() || undefined,
      webPushEnabled: params.prefs.webPushEnabled,
      pushSubscription: params.prefs.pushSubscription,
      items: params.items,
    }),
  });
  const data = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    syncedCount?: number;
    error?: string;
  };
  if (!resp.ok || !data.ok) {
    return { ok: false, syncedCount: 0, error: data.error || `Sync failed (${resp.status})` };
  }
  updateMobileNotifyPrefs({ lastSyncedAt: Date.now(), lastSyncedCount: data.syncedCount ?? params.items.length });
  return { ok: true, syncedCount: data.syncedCount ?? params.items.length };
}

export async function sendTodayAlertsToTelegram(params: {
  items: MaskedAlertScheduleItem[];
  prefs: MobileNotifyPrefs;
  testMessage?: string;
}): Promise<{ ok: boolean; code?: string; error?: string }> {
  const resp = await fetch('/api/alerts/telegram', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      botToken: params.prefs.telegramBotToken.trim() || undefined,
      chatId: params.prefs.telegramChatId.trim() || undefined,
      items: params.items,
      dateIst: todayISO(),
      testMessage: params.testMessage,
    }),
  });
  const data = (await resp.json().catch(() => ({}))) as { ok?: boolean; code?: string; error?: string };
  if (!resp.ok || !data.ok) {
    return {
      ok: false,
      code: data.code,
      error: data.error || `Telegram send failed (${resp.status})`,
    };
  }
  return { ok: true };
}
