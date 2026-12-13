import { NextResponse } from 'next/server';

interface TelegramUpdateItem {
  message?: {
    chat?: {
      id?: number;
      type?: string;
      first_name?: string;
      username?: string;
      title?: string;
    };
  };
  my_chat_member?: {
    chat?: {
      id?: number;
      type?: string;
      title?: string;
      username?: string;
      first_name?: string;
    };
  };
}

export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as { botToken?: string };
    const provided = (body.botToken || '').trim();
    const token = provided || (process.env.TELEGRAM_BOT_TOKEN || '').trim();

    if (!token) {
      return NextResponse.json(
        { ok: false, error: 'Paste your Telegram Bot Token first.' },
        { status: 400 }
      );
    }

    if (!/^\d{5,16}:[A-Za-z0-9_-]{30,80}$/.test(token)) {
      return NextResponse.json(
        { ok: false, error: 'Invalid Telegram Bot Token format.' },
        { status: 400 }
      );
    }

    const resp = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/getUpdates?limit=10`, {
      method: 'GET',
      cache: 'no-store',
    });
    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      description?: string;
      result?: TelegramUpdateItem[];
    };

    if (!resp.ok || !data.ok) {
      return NextResponse.json(
        { ok: false, error: data.description || 'Could not verify Bot Token with Telegram.' },
        { status: 400 }
      );
    }

    const updates = Array.isArray(data.result) ? data.result : [];
    for (let i = updates.length - 1; i >= 0; i--) {
      const chat = updates[i]?.message?.chat || updates[i]?.my_chat_member?.chat;
      if (chat && typeof chat.id === 'number') {
        return NextResponse.json({
          ok: true,
          chatId: String(chat.id),
          label: chat.first_name || chat.title || chat.username || `Chat ${chat.id}`,
        });
      }
    }

    return NextResponse.json(
      {
        ok: false,
        error:
          'No message seen by your bot yet. Open your bot in Telegram, tap Start (or send "Hi"), then tap Auto-Detect again.',
      },
      { status: 404 }
    );
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Auto-detect failed.' },
      { status: 500 }
    );
  }
}
