import { NextResponse } from 'next/server';
import {
  deleteDeviceSchedule,
  getDeviceSchedule,
  type MaskedAlertScheduleItem,
  type StoredPushSubscription,
  upsertDeviceSchedule,
} from '@/lib/server/alertScheduleStore';

const ALLOWED_ALERT_KINDS = new Set<MaskedAlertScheduleItem['kind']>([
  'reinspection',
  'notice_overdue',
  'foscos_close',
  'notice_pending',
  'sample_dispatch',
  'sample_lab',
  'sample_rfl',
  'sec77_bar',
  'case_hearing',
]);

function isValidPushSub(sub: StoredPushSubscription | null | undefined): sub is StoredPushSubscription {
  if (!sub || typeof sub !== 'object') return false;
  if (typeof sub.endpoint !== 'string' || !sub.endpoint.startsWith('https://') || sub.endpoint.length > 512) {
    return false;
  }
  if (!sub.keys || typeof sub.keys.p256dh !== 'string' || typeof sub.keys.auth !== 'string') {
    return false;
  }
  return sub.keys.p256dh.length > 0 && sub.keys.p256dh.length <= 256 && sub.keys.auth.length > 0 && sub.keys.auth.length <= 128;
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      deviceId?: string;
      enabled?: boolean;
      telegramEnabled?: boolean;
      telegramChatId?: string;
      webPushEnabled?: boolean;
      pushSubscription?: StoredPushSubscription | null;
      items?: MaskedAlertScheduleItem[];
    };

    const deviceId = (body.deviceId || '').trim();
    if (!deviceId || deviceId.length > 96 || !/^[a-zA-Z0-9_-]+$/.test(deviceId)) {
      return NextResponse.json({ ok: false, error: 'Invalid deviceId.' }, { status: 400 });
    }

    if (body.pushSubscription && !isValidPushSub(body.pushSubscription)) {
      return NextResponse.json({ ok: false, error: 'Invalid pushSubscription payload.' }, { status: 400 });
    }

    const telegramChatId = body.telegramChatId?.trim();
    if (telegramChatId && !/^-?\d{4,20}$/.test(telegramChatId)) {
      return NextResponse.json({ ok: false, error: 'Invalid Telegram chat ID format.' }, { status: 400 });
    }

    const existing = await getDeviceSchedule(deviceId);
    const sanitizedItems: MaskedAlertScheduleItem[] = Array.isArray(body.items)
      ? body.items.slice(0, 100).map((it) => ({
          id: String(it.id || '').slice(0, 64),
          shopLabel: String(it.shopLabel || 'Shop Folder').slice(0, 48),
          kind: ALLOWED_ALERT_KINDS.has(it.kind) ? it.kind : ('notice_pending' as const),
          title: String(it.title || 'Due Task').slice(0, 100),
          dueDate: /^\d{4}-\d{2}-\d{2}$/.test(String(it.dueDate || '')) ? String(it.dueDate) : '',
          urgency: it.urgency === 'urgent' ? 'urgent' : 'upcoming',
          route: String(it.route || '/').startsWith('/') ? String(it.route).slice(0, 96) : '/',
        }))
      : [];

    await upsertDeviceSchedule({
      deviceId,
      enabled: Boolean(body.enabled),
      telegramEnabled: Boolean(body.telegramEnabled),
      telegramChatId: telegramChatId || undefined,
      webPushEnabled: Boolean(body.webPushEnabled),
      pushSubscription: body.pushSubscription || null,
      items: sanitizedItems,
      lastNotifiedDateIst: existing?.lastNotifiedDateIst,
      updatedAt: Date.now(),
    });

    return NextResponse.json({ ok: true, syncedCount: sanitizedItems.length });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Failed to save schedule.' },
      { status: 500 }
    );
  }
}

export async function DELETE(req: Request) {
  try {
    const url = new URL(req.url);
    const deviceId = url.searchParams.get('deviceId')?.trim() || '';
    if (!deviceId) {
      return NextResponse.json({ ok: false, error: 'Missing deviceId.' }, { status: 400 });
    }
    await deleteDeviceSchedule(deviceId);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Failed to delete schedule.' },
      { status: 500 }
    );
  }
}
