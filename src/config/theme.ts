import { flushSync } from 'react-dom';

export type AppTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'fso_assistant_theme';

export function getThemeSnapshot(): AppTheme {
  if (typeof window === 'undefined') return 'light';
  const stored = localStorage.getItem(THEME_STORAGE_KEY);
  return stored === 'dark' ? 'dark' : 'light';
}

export function subscribeTheme(callback: () => void): () => void {
  window.addEventListener('fso-theme-change', callback);
  window.addEventListener('storage', callback);
  return () => {
    window.removeEventListener('fso-theme-change', callback);
    window.removeEventListener('storage', callback);
  };
}

let themeTransitionTimer: number | null = null;

type DocumentWithViewTransition = Document & {
  startViewTransition?: (updateCallback: () => void) => { finished: Promise<void> };
};

export function setAppTheme(theme: AppTheme): void {
  if (typeof window === 'undefined') return;
  const root = document.documentElement;
  const doc = document as DocumentWithViewTransition;
  const prefersReducedMotion =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const applyTheme = () => {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
    root.setAttribute('data-theme', theme);
    flushSync(() => {
      window.dispatchEvent(new Event('fso-theme-change'));
    });
  };

  if (prefersReducedMotion) {
    applyTheme();
    return;
  }

  // Prefer GPU-composited View Transitions API so gradients, backdrop-blur cards, and Chart.js canvases crossfade cleanly with zero flicker
  if (typeof doc.startViewTransition === 'function') {
    doc.startViewTransition(() => {
      applyTheme();
    });
    return;
  }

  // Fallback for browsers without View Transitions API
  root.classList.add('fso-theme-transition');
  if (themeTransitionTimer !== null) {
    window.clearTimeout(themeTransitionTimer);
  }
  themeTransitionTimer = window.setTimeout(() => {
    root.classList.remove('fso-theme-transition');
    themeTransitionTimer = null;
  }, 340);

  applyTheme();
}
