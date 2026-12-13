import { NextRequest, NextResponse } from 'next/server';
import { isAuthConfigured, SESSION_COOKIE_NAME, verifySessionToken } from '@/lib/authSession';

const PUBLIC_EXACT_PATHS = new Set([
  '/login',
  '/manifest.json',
  '/sw.js',
  '/favicon.ico',
  '/pdf.worker.min.mjs',
  '/api/auth/login',
  '/api/auth/logout',
  '/api/alerts/cron',
]);

const PUBLIC_PREFIXES = ['/_next/', '/icons/', '/tessdata/', '/data/', '/templates/'];

function isPublicPath(pathname: string): boolean {
  if (PUBLIC_EXACT_PATHS.has(pathname)) return true;
  return PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

export async function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;

  if (isPublicPath(pathname)) {
    return NextResponse.next();
  }

  // Require login in production OR whenever FSO_ACCESS_PASSWORD is set locally
  const enforceAuth = isAuthConfigured() || process.env.NODE_ENV === 'production';
  if (!enforceAuth) {
    return NextResponse.next();
  }

  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const verified = await verifySessionToken(token);
  if (verified.valid) {
    return NextResponse.next();
  }

  if (pathname.startsWith('/api/')) {
    return NextResponse.json({ ok: false, error: 'Authentication required' }, { status: 401 });
  }

  const loginUrl = new URL('/login', req.url);
  if (pathname && pathname !== '/') {
    loginUrl.searchParams.set('next', `${pathname}${search}`);
  }
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image).*)'],
};
