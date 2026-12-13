import { NextResponse } from 'next/server';
import { listAllDeviceSchedules, upsertDeviceSchedule } from '@/lib/server/alertScheduleStore';
import {
  buildDailyDigestText,
  sendTelegramAlertMessage,
  sendWebPushAlert,
  todayIstISO,
} from '@/lib/server/notificationSender';

function isAuthorizedCronRequest(req: Request): boolean {
  const secret = (process.env.CRON_SECRET || '').trim();
  if (!secret) {
    return process.env.NODE_ENV !== 'production' && process.env.ALLOW_UNAUTHENTICATED_CRON === 'true';
  }
  const auth = req.headers.get('authorization') || '';
  return auth === `Bearer ${secret}`;
}

async function runDailyNotifications(req: Request) {
  if (!isAuthorizedCronRequest(req)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  const secretConfigured = Boolean((process.env.CRON_SECRET || '').trim());
  const force = secretConfigured && new URL(req.url).searchParams.get('force') === '1';
  const dateIst = todayIstISO();
  const schedules = await listAllDeviceSchedules();

  let notifiedDevices = 0;
  let telegramSent = 0;
  let webPushSent = 0;

  for (const dev of schedules) {
    if (!dev.enabled) continue;
    if (!force && dev.lastNotifiedDateIst === dateIst) continue;

    const dueItems = dev.items.filter((i) => i.urgency === 'urgent' || i.dueDate <= dateIst);
    if (dueItems.length === 0) continue;

    let sentAny = false;
    let nextSub = dev.pushSubscription;

    if (dev.telegramEnabled) {
      const tg = await sendTelegramAlertMessage({
        text: buildDailyDigestText(dueItems, dateIst),
        chatId: dev.telegramChatId,
      });
      if (tg.ok) {
        telegramSent++;
        sentAny = true;
      }
    }

    if (dev.webPushEnabled && dev.pushSubscription) {
      const first = dueItems[0];
      const title =
        dueItems.length === 1
          ? `FSO Alert: ${first.shopLabel}`
          : `FSO Today: ${dueItems.length} Tasks Need Action`;
      const body =
        dueItems.length === 1
          ? first.title
          : `${first.shopLabel} — ${first.title} (+${dueItems.length - 1} more)`;

      const wp = await sendWebPushAlert(dev.pushSubscription, {
        title,
        body,
        url: first.route || '/',
        tag: `fso-daily-${dateIst}`,
      });
      if (wp.ok) {
        webPushSent++;
        sentAny = true;
      } else if (wp.expired) {
        nextSub = null;
      }
    }

    if (sentAny || nextSub !== dev.pushSubscription) {
      await upsertDeviceSchedule({
        ...dev,
        pushSubscription: nextSub,
        lastNotifiedDateIst: sentAny ? dateIst : dev.lastNotifiedDateIst,
        updatedAt: Date.now(),
      });
      if (sentAny) notifiedDevices++;
    }
  }

  return NextResponse.json({
    ok: true,
    dateIst,
    totalDevices: schedules.length,
    notifiedDevices,
    telegramSent,
    webPushSent,
  });
}

export async function GET(req: Request) {
  return runDailyNotifications(req);
}

export async function POST(req: Request) {
  return runDailyNotifications(req);
}
