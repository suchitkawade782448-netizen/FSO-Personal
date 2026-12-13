import { NextResponse } from 'next/server';
import type { MaskedAlertScheduleItem } from '@/lib/server/alertScheduleStore';
import {
  buildDailyDigestText,
  escapeTelegramHtml,
  sendTelegramAlertMessage,
  todayIstISO,
} from '@/lib/server/notificationSender';

export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      botToken?: string;
      chatId?: string;
      items?: MaskedAlertScheduleItem[];
      dateIst?: string;
      testMessage?: string;
    };

    const items = Array.isArray(body.items) ? body.items.slice(0, 50) : [];
    const dateIst = body.dateIst || todayIstISO();

    const text = body.testMessage
      ? `✅ <b>FSO Assistant Test Alert</b>\n${escapeTelegramHtml(body.testMessage)}`
      : buildDailyDigestText(items, dateIst);

    const res = await sendTelegramAlertMessage({
      text,
      botToken: body.botToken,
      chatId: body.chatId,
    });

    if (!res.ok) {
      return NextResponse.json(res, { status: res.code === 'NO_TELEGRAM_CREDENTIALS' ? 400 : 502 });
    }
    return NextResponse.json({ ok: true, sentItemsCount: items.length });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Telegram request failed.' },
      { status: 500 }
    );
  }
}
