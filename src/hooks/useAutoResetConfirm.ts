'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * Two-step destructive delete guard that automatically resets after `timeoutMs`
 * or on Escape so armed confirm buttons never remain stuck permanently.
 */
export function useAutoResetConfirm(timeoutMs = 4000) {
  const [armedId, setArmedId] = useState<string | null>(null);

  useEffect(() => {
    if (!armedId) return;
    const timer = window.setTimeout(() => setArmedId(null), timeoutMs);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setArmedId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKey);
    };
  }, [armedId, timeoutMs]);

  const reset = useCallback(() => setArmedId(null), []);
  return { armedId, arm: setArmedId, reset };
}
