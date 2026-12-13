import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import {
  constantTimeEqual,
  createSessionToken,
  getExpectedLoginId,
  isAuthConfigured,
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SECONDS,
  verifySessionToken,
} from '@/lib/authSession';

export async function GET() {
  const authEnabled = isAuthConfigured() || process.env.NODE_ENV === 'production';
  if (!authEnabled) {
    return NextResponse.json({ authEnabled: false, authenticated: true });
  }
  const store = await cookies();
  const token = store.get(SESSION_COOKIE_NAME)?.value;
  const verified = await verifySessionToken(token);
  return NextResponse.json({
    authEnabled: true,
    authenticated: verified.valid,
    userId: verified.userId || null,
  });
}

export async function POST(req: Request) {
  const configuredPassword = (process.env.FSO_ACCESS_PASSWORD || '').trim();
  if (!configuredPassword) {
    return NextResponse.json(
      {
        ok: false,
        error:
          'Server login password is not configured yet. Add FSO_ACCESS_PASSWORD in Vercel Environment Variables and redeploy.',
      },
      { status: 503 }
    );
  }

  try {
    const body = (await req.json()) as { username?: string; password?: string };
    const username = (body.username || '').trim();
    const password = (body.password || '').trim();
    const expectedUser = getExpectedLoginId();

    const userOk = username.toLowerCase() === expectedUser.toLowerCase();
    const passOk = constantTimeEqual(password, configuredPassword);

    if (!userOk || !passOk) {
      return NextResponse.json(
        { ok: false, error: 'Invalid Officer ID or Password.' },
        { status: 401 }
      );
    }

    const token = await createSessionToken(expectedUser);
    const res = NextResponse.json({ ok: true, userId: expectedUser });
    res.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: SESSION_MAX_AGE_SECONDS,
    });
    return res;
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid login request.' }, { status: 400 });
  }
}
