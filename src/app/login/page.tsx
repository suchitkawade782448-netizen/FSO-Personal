'use client';

import React, { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Eye, EyeOff, Lock, ShieldCheck, User } from 'lucide-react';

function LoginFormInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const rawNext = searchParams.get('next') || '/';
  const safeNext = rawNext.startsWith('/') && !rawNext.startsWith('//') ? rawNext : '/';

  const [username, setUsername] = useState('fso');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setError(data.error || 'Login failed. Please check your credentials.');
        setBusy(false);
        return;
      }
      router.replace(safeNext);
      router.refresh();
    } catch {
      setError('Network error. Please check your internet connection.');
      setBusy(false);
    }
  }

  return (
    <div className="min-h-[100dvh] flex items-center justify-center p-4">
      <div className="w-full max-w-sm fso-card bg-surface border border-line rounded-3xl p-6 space-y-5 shadow-xl">
        <div className="text-center space-y-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/icons/icon.svg"
            alt="Maharashtra FDA FSO Assistant"
            className="mx-auto w-14 h-14 rounded-2xl shadow-md"
          />
          <div>
            <h1 className="text-lg font-bold text-ink">Maharashtra FDA · FSO Assistant</h1>
            <p className="text-xs text-ink-muted mt-0.5">
              Authorized Officer Sign-In · Device remembered for 30 days
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
          <label className="block space-y-1">
            <span className="font-semibold text-ink-secondary">Officer Login ID</span>
            <div className="relative">
              <User className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                required
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="fso"
                className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-line bg-surface-muted text-ink text-sm focus:outline-none focus:border-brand"
              />
            </div>
          </label>

          <label className="block space-y-1">
            <span className="font-semibold text-ink-secondary">Access Password</span>
            <div className="relative">
              <Lock className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type={showPassword ? 'text' : 'password'}
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter access password"
                className="w-full pl-9 pr-10 py-2.5 rounded-xl border border-line bg-surface-muted text-ink text-sm focus:outline-none focus:border-brand"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-ink-muted hover:text-ink cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </label>

          {error && (
            <div className="rounded-xl bg-danger-bg border border-danger-border text-danger-ink px-3 py-2 text-xs font-medium">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full py-2.5 rounded-xl text-sm font-semibold bg-brand text-brand-fg hover:bg-brand-hover disabled:opacity-50 transition-colors cursor-pointer"
          >
            {busy ? 'Signing in...' : 'Sign In & Open Workspace'}
          </button>
        </form>

        <div className="pt-2 border-t border-line-subtle flex items-center justify-center gap-1.5 text-[11px] text-ink-muted">
          <ShieldCheck className="w-3.5 h-3.5 text-success-solid shrink-0" />
          <span>Shop files &amp; notices stay private on this device</span>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-[100dvh] flex items-center justify-center p-4 text-xs text-ink-muted">
          Loading sign-in...
        </div>
      }
    >
      <LoginFormInner />
    </Suspense>
  );
}
