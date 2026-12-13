import { NextResponse } from 'next/server';
import type { StoredPushSubscription } from '@/lib/server/alertScheduleStore';
import { sendWebPushAlert } from '@/lib/server/notificationSender';

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      subscription?: StoredPushSubscription;
      title?: string;
      body?: string;
      url?: string;
    };

    if (!body.subscription?.endpoint) {
      return NextResponse.json({ ok: false, error: 'Missing push subscription.' }, { status: 400 });
    }

    const res = await sendWebPushAlert(body.subscription, {
      title: body.title || 'FSO Assistant — Lock-Screen Test',
      body: body.body || 'Push notifications are connected and ready for 8:30 AM daily alerts!',
      url: body.url || '/',
      tag: 'fso-test-push',
    });

    if (!res.ok) {
      return NextResponse.json(res, { status: res.expired ? 410 : 500 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Test push failed.' },
      { status: 500 }
    );
  }
}
