import { NextResponse } from 'next/server';
import {
  deleteDeviceSchedule,
  getDeviceSchedule,
  type MaskedAlertScheduleItem,
  type StoredPushSubscription,
  upsertDeviceSchedule,
} from '@/lib/server/alertScheduleStore';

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
    if (!deviceId || deviceId.length > 96) {
      return NextResponse.json({ ok: false, error: 'Invalid deviceId.' }, { status: 400 });
    }

    const existing = await getDeviceSchedule(deviceId);
    const sanitizedItems: MaskedAlertScheduleItem[] = Array.isArray(body.items)
      ? body.items.slice(0, 100).map((it) => ({
          id: String(it.id || '').slice(0, 64),
          shopLabel: String(it.shopLabel || 'Shop Folder').slice(0, 48),
          kind: it.kind,
          title: String(it.title || 'Due Task').slice(0, 100),
          dueDate: String(it.dueDate || '').slice(0, 16),
          urgency: it.urgency === 'urgent' ? 'urgent' : 'upcoming',
          route: String(it.route || '/').startsWith('/') ? String(it.route).slice(0, 96) : '/',
        }))
      : [];

    await upsertDeviceSchedule({
      deviceId,
      enabled: Boolean(body.enabled),
      telegramEnabled: Boolean(body.telegramEnabled),
      telegramChatId: body.telegramChatId?.trim() || undefined,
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
