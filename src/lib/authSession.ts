export const SESSION_COOKIE_NAME = 'fso_session';
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days

const DEV_RUNTIME_SECRET =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? `dev-${crypto.randomUUID()}`
    : `dev-${Date.now()}-${Math.random().toString(36).slice(2)}`;

function getSigningSecret(): string {
  const explicit = (process.env.AUTH_SECRET || '').trim();
  const passwordSecret = (process.env.FSO_ACCESS_PASSWORD || '').trim();
  const expectedLoginId = getExpectedLoginId();
  if (explicit && passwordSecret) {
    return `${explicit}::${expectedLoginId}::${passwordSecret}`;
  }
  if (explicit) return `${explicit}::${expectedLoginId}`;
  if (passwordSecret) return `fso-pwd:${expectedLoginId}:${passwordSecret}`;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('AUTH_SECRET or FSO_ACCESS_PASSWORD must be configured in production.');
  }
  return DEV_RUNTIME_SECRET;
}

export function isAuthConfigured(): boolean {
  return Boolean((process.env.FSO_ACCESS_PASSWORD || '').trim());
}

export function getExpectedLoginId(): string {
  return (process.env.FSO_LOGIN_ID || 'fso').trim();
}

export function constantTimeEqual(a: string, b: string): boolean {
  const maxLen = Math.max(a.length, b.length);
  let mismatch = a.length === b.length ? 0 : 1;
  for (let i = 0; i < maxLen; i += 1) {
    const ca = i < a.length ? a.charCodeAt(i) : 0;
    const cb = i < b.length ? b.charCodeAt(i) : 0;
    mismatch |= ca ^ cb;
  }
  return mismatch === 0;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function signPayload(payloadB64: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(getSigningSecret()),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payloadB64));
  return bytesToBase64Url(new Uint8Array(sig));
}

export async function createSessionToken(userId: string): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + SESSION_MAX_AGE_SECONDS;
  const payload = JSON.stringify({ u: userId, exp });
  const payloadB64 = bytesToBase64Url(new TextEncoder().encode(payload));
  const sig = await signPayload(payloadB64);
  return `${payloadB64}.${sig}`;
}

export async function verifySessionToken(token: string | undefined): Promise<{ valid: boolean; userId?: string }> {
  if (!token) return { valid: false };
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return { valid: false };

  const payloadB64 = token.slice(0, dotIdx);
  const providedSig = token.slice(dotIdx + 1);
  if (!payloadB64 || !providedSig) return { valid: false };

  try {
    const expectedSig = await signPayload(payloadB64);
    if (!constantTimeEqual(providedSig, expectedSig)) {
      return { valid: false };
    }
    const normB64 = payloadB64.replace(/-/g, '+').replace(/_/g, '/');
    const pad = normB64.length % 4 === 0 ? '' : '='.repeat(4 - (normB64.length % 4));
    const json = atob(normB64 + pad);
    const parsed = JSON.parse(json) as { u?: string; exp?: number };
    if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
      return { valid: false };
    }
    return { valid: true, userId: parsed.u || 'fso' };
  } catch {
    return { valid: false };
  }
}
