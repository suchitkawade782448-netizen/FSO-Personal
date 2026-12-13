'use client';

import gsap from 'gsap';

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Smoothly slides and resizes the top navigation active pill indicator
 * using GPU-accelerated transforms without layout thrashing.
 */
export function animateNavIndicator(
  indicatorEl: HTMLElement | null,
  activeItemEl: HTMLElement | null,
  immediate = false
): void {
  if (!indicatorEl) return;
  if (!activeItemEl) {
    gsap.set(indicatorEl, { opacity: 0 });
    return;
  }

  const targetX = activeItemEl.offsetLeft;
  const targetWidth = activeItemEl.offsetWidth;

  gsap.killTweensOf(indicatorEl);

  if (immediate || prefersReducedMotion()) {
    gsap.set(indicatorEl, {
      x: targetX,
      width: targetWidth,
      opacity: 1,
    });
    return;
  }

  gsap.to(indicatorEl, {
    x: targetX,
    width: targetWidth,
    opacity: 1,
    duration: 0.32,
    ease: 'power3.out',
    overwrite: 'auto',
  });
}

/**
 * Subtle workspace transition when switching active routes.
 * Clears transform/opacity props immediately after completion to prevent fixed-modal stacking issues.
 */
export function animateWorkspaceEnter(containerEl: HTMLElement | null): () => void {
  if (!containerEl || prefersReducedMotion()) return () => {};

  const ctx = gsap.context(() => {
    gsap.fromTo(
      containerEl,
      { autoAlpha: 0, y: 10 },
      {
        autoAlpha: 1,
        y: 0,
        duration: 0.26,
        ease: 'power2.out',
        clearProps: 'transform,opacity,visibility',
      }
    );
  }, containerEl);

  return () => ctx.revert();
}

/**
 * Subtle refresh transition when the contextual workflow guidance updates.
 */
export function animateGuidanceTransition(guidanceEl: HTMLElement | null): () => void {
  if (!guidanceEl || prefersReducedMotion()) return () => {};

  const ctx = gsap.context(() => {
    gsap.fromTo(
      guidanceEl,
      { opacity: 0.65, y: 4 },
      {
        opacity: 1,
        y: 0,
        duration: 0.22,
        ease: 'power2.out',
        clearProps: 'transform,opacity',
      }
    );
  }, guidanceEl);

  return () => ctx.revert();
}

/**
 * Animates the workflow completion bar fill smoothly when task counts change.
 */
export function animateProgressFill(barEl: HTMLElement | null, percent: number): void {
  if (!barEl) return;
  const clamped = Math.max(0, Math.min(100, percent));
  gsap.killTweensOf(barEl);

  if (prefersReducedMotion()) {
    gsap.set(barEl, { scaleX: clamped / 100 });
    return;
  }

  gsap.to(barEl, {
    scaleX: clamped / 100,
    duration: 0.42,
    ease: 'power3.out',
    overwrite: 'auto',
  });
}
