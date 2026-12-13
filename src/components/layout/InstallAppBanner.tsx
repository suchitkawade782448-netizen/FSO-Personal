'use client';

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Copy, Download, Share2, Smartphone, X } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export default function InstallAppTrigger({
  variant = 'pill',
}: {
  variant?: 'pill' | 'sidebar';
}) {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIos, setIsIos] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  useEffect(() => {
    const standalone =
      window.matchMedia?.('(display-mode: standalone)')?.matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    queueMicrotask(() => {
      if (standalone) setIsInstalled(true);
      setIsIos(/iPhone|iPad|iPod/i.test(navigator.userAgent));
    });

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const onInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
      setModalOpen(false);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  useEffect(() => {
    if (!modalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setModalOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modalOpen]);

  async function handleInstallClick() {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const res = await deferredPrompt.userChoice;
      if (res.outcome === 'accepted') {
        setDeferredPrompt(null);
      }
      return;
    }
    setModalOpen(true);
  }

  async function handleCopyAppLink() {
    const url = window.location.origin;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // ignore if clipboard blocked
    }
  }

  async function handleShareAppLink() {
    const url = window.location.origin;
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: 'Maharashtra FDA FSO Assistant App',
          text: 'Open this link in Chrome/Safari and tap Install / Add to Home Screen to install the FSO App on your phone:',
          url,
        });
        return;
      } catch {
        // fallback to copy
      }
    }
    await handleCopyAppLink();
  }

  if (isInstalled) return null;

  return (
    <>
      {variant === 'sidebar' ? (
        <button
          type="button"
          onClick={handleInstallClick}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold bg-brand text-brand-fg hover:bg-brand-hover transition-colors cursor-pointer"
        >
          <Smartphone className="w-4 h-4 shrink-0" />
          <span>Install Mobile App</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={handleInstallClick}
          title="Install FSO App on Mobile"
          className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 rounded-full text-[11px] font-semibold bg-surface-muted text-ink-secondary border border-line-subtle hover:border-line hover:text-ink transition-colors cursor-pointer"
        >
          <Smartphone className="w-3 h-3 shrink-0" />
          <span className="hidden sm:inline lg:hidden xl:inline">Install App</span>
          <span className="sm:hidden">App</span>
        </button>
      )}

      {modalOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-50 bg-overlay flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) setModalOpen(false);
            }}
          >
            <div className="w-full sm:max-w-md bg-surface rounded-t-2xl sm:rounded-2xl border border-line p-4 sm:p-5 space-y-3.5 shadow-xl max-h-[90dvh] overflow-y-auto pane-scroll overscroll-contain">
              <div className="flex items-center justify-between border-b border-line-subtle pb-2.5">
                <div className="flex items-center gap-2">
                  <div className="h-8 w-8 rounded-xl bg-brand-soft text-brand-ink flex items-center justify-center">
                    <Smartphone className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-ink">Install FSO App on Mobile</h3>
                    <p className="text-[11px] text-ink-muted">Works offline like a native phone app</p>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="Close install modal"
                  onClick={() => setModalOpen(false)}
                  className="p-1.5 rounded-lg text-ink-muted hover:bg-surface-muted cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {deferredPrompt ? (
                <button
                  type="button"
                  onClick={handleInstallClick}
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-semibold bg-brand text-brand-fg hover:bg-brand-hover cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  Install Now (1-Tap)
                </button>
              ) : isIos ? (
                <div className="p-3 rounded-xl bg-surface-muted border border-line-subtle text-xs text-ink-secondary space-y-1.5">
                  <div className="font-bold text-ink">iPhone / iPad Safari Steps:</div>
                  <div>1. Tap the <strong>Share</strong> icon (square with upward arrow) at the bottom of Safari.</div>
                  <div>2. Scroll down and tap <strong>Add to Home Screen</strong>.</div>
                </div>
              ) : (
                <div className="p-3 rounded-xl bg-surface-muted border border-line-subtle text-xs text-ink-secondary space-y-1.5">
                  <div className="font-bold text-ink">Android Chrome / Desktop Steps:</div>
                  <div>1. Open this app link in <strong>Google Chrome</strong> (or Edge).</div>
                  <div>2. Tap the <strong>⋮ menu</strong> (top-right) and select <strong>Install app</strong> / <strong>Add to Home screen</strong>.</div>
                </div>
              )}

              <div className="p-3 rounded-xl bg-surface-muted border border-line-subtle space-y-2 text-xs">
                <div className="font-semibold text-ink">Send App Link to Her Mobile:</div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={typeof window !== 'undefined' ? window.location.origin : ''}
                    className="flex-1 px-2.5 py-1.5 rounded-lg border border-line bg-surface text-[11px] font-mono text-ink-secondary"
                  />
                  <button
                    type="button"
                    onClick={handleCopyAppLink}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-line bg-surface font-semibold text-ink cursor-pointer shrink-0"
                  >
                    {copiedLink ? <Check className="w-3.5 h-3.5 text-success-solid" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedLink ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={handleShareAppLink}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-semibold bg-action-dark text-action-dark-fg hover:bg-action-dark-hover cursor-pointer"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  Share App Installation Link (WhatsApp)
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
