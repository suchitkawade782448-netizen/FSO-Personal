'use client';

import React, { useState } from 'react';
import { Lock } from 'lucide-react';

export async function sha256Pin(pin: string): Promise<string> {
  const bytes = new TextEncoder().encode(`fso-pin:${pin}`);
  const buf = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export default function PinLockOverlay() {
  const [pinAttempt, setPinAttempt] = useState('');
  const [pinError, setPinError] = useState('');

  async function handleUnlockPin(e: React.FormEvent) {
    e.preventDefault();
    const stored = localStorage.getItem('fso_pin_hash');
    if (!stored) return;
    const entered = await sha256Pin(pinAttempt.trim());
    if (entered === stored) {
      sessionStorage.setItem('fso_pin_unlocked', '1');
      setPinAttempt('');
      setPinError('');
      window.dispatchEvent(new Event('fso-pin-change'));
    } else {
      setPinError('Incorrect PIN. Please try again.');
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-overlay backdrop-blur-sm flex items-center justify-center p-4">
      <form
        onSubmit={handleUnlockPin}
        className="w-full max-w-xs bg-surface border border-line rounded-2xl p-5 space-y-3 text-center shadow-xl"
      >
        <div className="mx-auto h-11 w-11 rounded-full bg-brand-soft text-brand-ink flex items-center justify-center">
          <Lock className="w-5 h-5" />
        </div>
        <h2 className="text-base font-bold text-ink">FSO Vault Locked</h2>
        <p className="text-xs text-ink-muted">
          Enter your 4–6 digit PIN to access inspection records &amp; files.
        </p>
        <input
          type="password"
          inputMode="numeric"
          autoFocus
          maxLength={6}
          value={pinAttempt}
          onChange={(e) => setPinAttempt(e.target.value.replace(/\D/g, ''))}
          placeholder="••••"
          className="w-full text-center tracking-[0.5em] text-lg font-bold px-3 py-2.5 rounded-xl border border-line bg-surface-muted text-ink"
        />
        {pinError && <div className="text-xs font-semibold text-danger-ink">{pinError}</div>}
        <button
          type="submit"
          className="w-full py-2.5 rounded-xl text-xs font-semibold bg-brand text-brand-fg hover:bg-brand-hover cursor-pointer"
        >
          Unlock App
        </button>
      </form>
    </div>
  );
}
