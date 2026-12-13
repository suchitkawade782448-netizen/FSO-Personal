import webpush from 'web-push';
import type { MaskedAlertScheduleItem, StoredPushSubscription } from './alertScheduleStore';

export interface NotificationEnvStatus {
  telegramEnvConfigured: boolean;
  webPushConfigured: boolean;
  vapidPublicKey: string;
}

export function getNotificationEnvStatus(): NotificationEnvStatus {
  const vapidPublicKey = (process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || '').trim();
  const vapidPrivateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const telegramToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const telegramChat = (process.env.TELEGRAM_CHAT_ID || '').trim();

  return {
    telegramEnvConfigured: Boolean(telegramToken && telegramChat),
    webPushConfigured: Boolean(vapidPublicKey && vapidPrivateKey),
    vapidPublicKey,
  };
}

export function escapeTelegramHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function todayIstISO(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  return parts;
}

/**
 * Formats due/overdue masked deadlines into a clean mobile Telegram digest.
 */
export function buildDailyDigestText(
  items: MaskedAlertScheduleItem[],
  dateIst = todayIstISO(),
  includeHeader = true
): string {
  const urgent = items.filter((i) => i.urgency === 'urgent' || i.dueDate <= dateIst);
  const upcoming = items.filter((i) => i.urgency !== 'urgent' && i.dueDate > dateIst).slice(0, 6);

  const lines: string[] = [];
  if (includeHeader) {
    lines.push(`🔔 <b>FSO Assistant — Daily Task Alert (${escapeTelegramHtml(dateIst)})</b>`);
  }

  if (urgent.length === 0 && upcoming.length === 0) {
    lines.push('✅ <b>All Caught Up!</b> No urgent re-inspections, sample dispatches, or hearings pending right now.');
    return lines.join('\n');
  }

  if (urgent.length > 0) {
    lines.push('');
    lines.push(`🚨 <b>Due Today / Overdue (${urgent.length}):</b>`);
    for (const item of urgent.slice(0, 12)) {
      lines.push(
        `• <b>${escapeTelegramHtml(item.shopLabel)}</b> — ${escapeTelegramHtml(item.title)} (Due: ${escapeTelegramHtml(item.dueDate)})`
      );
    }
    if (urgent.length > 12) {
      lines.push(`  …and ${urgent.length - 12} more urgent item(s) inside the app.`);
    }
  }

  if (upcoming.length > 0) {
    lines.push('');
    lines.push(`📅 <b>Upcoming Deadlines (${upcoming.length}):</b>`);
    for (const item of upcoming) {
      lines.push(
        `• <b>${escapeTelegramHtml(item.shopLabel)}</b> — ${escapeTelegramHtml(item.title)} (${escapeTelegramHtml(item.dueDate)})`
      );
    }
  }

  lines.push('');
  lines.push('Open your <b>FSO Assistant</b> app on phone to act cleanly with 1 tap.');
  return lines.join('\n');
}

export async function sendTelegramAlertMessage(params: {
  text: string;
  botToken?: string;
  chatId?: string;
}): Promise<{ ok: boolean; error?: string; code?: string }> {
  const token = (params.botToken || process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = (params.chatId || process.env.TELEGRAM_CHAT_ID || '').trim();

  if (!token || !chatId) {
    return {
      ok: false,
      code: 'NO_TELEGRAM_CREDENTIALS',
      error: 'Telegram Bot Token or Chat ID is not configured yet.',
    };
  }

  const endpoint = `https://api.telegram.org/bot${token}/sendMessage`;
  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text: params.text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    }),
  });

  const data = (await resp.json().catch(() => ({}))) as { ok?: boolean; description?: string };
  if (!resp.ok || !data.ok) {
    return {
      ok: false,
      code: 'TELEGRAM_API_ERROR',
      error: data.description || `Telegram responded with HTTP ${resp.status}`,
    };
  }
  return { ok: true };
}

export async function sendWebPushAlert(
  subscription: StoredPushSubscription,
  payload: {
    title: string;
    body: string;
    url: string;
    tag?: string;
  }
): Promise<{ ok: boolean; expired?: boolean; error?: string }> {
  const publicKey = (process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || '').trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = (process.env.VAPID_SUBJECT || 'mailto:fso-assistant@example.com').trim();

  if (!publicKey || !privateKey) {
    return {
      ok: false,
      error: 'VAPID Web Push keys (NEXT_PUBLIC_VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY) are not configured on server.',
    };
  }

  webpush.setVapidDetails(subject, publicKey, privateKey);

  try {
    await webpush.sendNotification(
      subscription,
      JSON.stringify({
        title: payload.title,
        body: payload.body,
        url: payload.url,
        tag: payload.tag || 'fso-daily-alert',
      }),
      { TTL: 86400 }
    );
    return { ok: true };
  } catch (err: unknown) {
    const statusCode =
      typeof err === 'object' && err !== null && 'statusCode' in err
        ? Number((err as { statusCode?: number }).statusCode)
        : 0;
    if (statusCode === 404 || statusCode === 410) {
      return { ok: false, expired: true, error: 'Push subscription expired on device.' };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Web Push delivery failed.',
    };
  }
}
