'use client';

import React, { useEffect, useId, useRef, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';

const emptySubscribe = () => () => {};
const modalStack: string[] = [];

interface ModalPortalProps {
  onClose: () => void;
  children: React.ReactNode;
  zIndexClass?: string;
  alignClass?: string;
  ariaLabel?: string;
}

export default function ModalPortal({
  onClose,
  children,
  zIndexClass = 'z-50',
  alignClass = 'items-end sm:items-center justify-center p-0 sm:p-4',
  ariaLabel,
}: ModalPortalProps) {
  const isClient = useSyncExternalStore(emptySubscribe, () => true, () => false);
  const pointerDownOnBackdrop = useRef(false);
  const modalId = useId();
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!isClient) return;
    modalStack.push(modalId);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && modalStack[modalStack.length - 1] === modalId) {
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      const idx = modalStack.lastIndexOf(modalId);
      if (idx !== -1) modalStack.splice(idx, 1);
    };
  }, [isClient, modalId]);

  if (!isClient) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      onMouseDown={(e) => {
        pointerDownOnBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && pointerDownOnBackdrop.current) {
          onCloseRef.current();
        }
        pointerDownOnBackdrop.current = false;
      }}
      className={`fixed inset-0 ${zIndexClass} bg-overlay backdrop-blur-[2px] flex ${alignClass} overscroll-contain`}
    >
      {children}
    </div>,
    document.body
  );
}
