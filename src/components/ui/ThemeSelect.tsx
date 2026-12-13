'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, X } from 'lucide-react';

export interface ThemeSelectOption {
  value: string;
  label: string;
  description?: string;
  badge?: string;
  badgeTone?: 'default' | 'brand' | 'warning' | 'success' | 'danger';
  disabled?: boolean;
}

interface ThemeSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: ThemeSelectOption[];
  placeholder?: string;
  disabled?: boolean;
  ariaLabel?: string;
  menuTitle?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  size?: 'xs' | 'sm' | 'md';
  align?: 'left' | 'right';
  className?: string;
  triggerClassName?: string;
  icon?: React.ReactNode;
}

const BADGE_CLASSES: Record<NonNullable<ThemeSelectOption['badgeTone']>, string> = {
  default: 'bg-surface-muted text-ink-secondary border-line-subtle',
  brand: 'bg-brand-soft text-brand-ink border-brand-border',
  warning: 'bg-warning-bg text-warning-ink border-warning-border',
  success: 'bg-success-bg text-success-ink border-success-border',
  danger: 'bg-danger-bg text-danger-ink border-danger-border',
};

const SIZE_CLASSES: Record<'xs' | 'sm' | 'md', string> = {
  xs: 'px-2.5 py-1 text-[11px] rounded-xl min-h-[30px]',
  sm: 'px-2.5 py-1.5 text-xs rounded-xl min-h-[34px]',
  md: 'px-3 py-2 text-xs rounded-xl min-h-[38px]',
};

/**
 * Theme-aware global dropdown replacing native OS <select> menus.
 * Renders a glassmorphic portal popover on tablet/desktop and a smooth
 * thumb-friendly bottom-sheet picker on small mobile viewports.
 */
export default function ThemeSelect({
  value,
  onChange,
  options,
  placeholder = 'Select option...',
  disabled = false,
  ariaLabel,
  menuTitle,
  searchable,
  searchPlaceholder = 'Search options...',
  size = 'sm',
  align = 'left',
  className = '',
  triggerClassName = '',
  icon,
}: ThemeSelectProps) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [pos, setPos] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
    isDesktop: boolean;
  }>({
    top: 0,
    left: 0,
    width: 220,
    maxHeight: 280,
    isDesktop: true,
  });

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) || null,
    [options, value]
  );

  const showSearch = searchable ?? options.length >= 8;

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        (opt.description && opt.description.toLowerCase().includes(q)) ||
        (opt.badge && opt.badge.toLowerCase().includes(q))
    );
  }, [options, query]);

  function openMenu() {
    if (disabled) return;
    if (triggerRef.current && typeof window !== 'undefined') {
      const rect = triggerRef.current.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const width = Math.min(vw - 24, Math.max(rect.width, 120));
      const estMenuH = showSearch ? 340 : Math.min(310, Math.max(120, options.length * 40 + 24));
      const spaceBelow = vh - rect.bottom - 12;
      const spaceAbove = rect.top - 12;
      const openUpward = spaceBelow < 180 && spaceAbove > spaceBelow;
      const maxHeight = Math.max(140, Math.min(320, openUpward ? spaceAbove - 10 : spaceBelow - 10));
      const top = openUpward
        ? Math.max(12, rect.top - Math.min(estMenuH, maxHeight + 16) - 6)
        : Math.min(vh - 160, rect.bottom + 6);
      const desiredLeft = align === 'right' ? rect.right - width : rect.left;
      const left = Math.max(12, Math.min(desiredLeft, vw - width - 12));
      setPos({ top, left, width, maxHeight, isDesktop: vw >= 640 });
    }

    const activeIdx = options.findIndex((opt) => opt.value === value && !opt.disabled);
    setHighlightIdx(activeIdx >= 0 ? activeIdx : 0);
    setQuery('');
    setOpen(true);
  }

  function closeMenu(restoreFocus = false) {
    setOpen(false);
    setQuery('');
    if (restoreFocus) {
      queueMicrotask(() => triggerRef.current?.focus());
    }
  }

  function pickValue(opt: ThemeSelectOption) {
    if (opt.disabled) return;
    onChange(opt.value);
    closeMenu(true);
  }

  useEffect(() => {
    if (!open) return;
    if (showSearch && typeof window !== 'undefined' && window.innerWidth >= 640) {
      const timer = window.setTimeout(() => searchInputRef.current?.focus(), 25);
      return () => window.clearTimeout(timer);
    }
  }, [open, showSearch]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeMenu(true);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setHighlightIdx((prev) =>
          filteredOptions.length === 0 ? 0 : (prev + 1) % filteredOptions.length
        );
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setHighlightIdx((prev) =>
          filteredOptions.length === 0
            ? 0
            : (prev - 1 + filteredOptions.length) % filteredOptions.length
        );
      } else if (e.key === 'Home') {
        e.preventDefault();
        setHighlightIdx(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        setHighlightIdx(Math.max(0, filteredOptions.length - 1));
      } else if (e.key === 'Enter' && document.activeElement !== triggerRef.current) {
        const picked = filteredOptions[highlightIdx];
        if (picked && !picked.disabled) {
          e.preventDefault();
          pickValue(picked);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  useEffect(() => {
    if (!open) return;
    const closeOnScroll = (ev: Event) => {
      const target = ev.target as HTMLElement | null;
      if (target && target.closest('[data-theme-select-menu="true"]')) return;
      setOpen(false);
    };
    window.addEventListener('resize', closeOnScroll);
    window.addEventListener('scroll', closeOnScroll, true);
    return () => {
      window.removeEventListener('resize', closeOnScroll);
      window.removeEventListener('scroll', closeOnScroll, true);
    };
  }, [open]);

  return (
    <div className={`relative ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel || menuTitle || placeholder}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          if (open) closeMenu(false);
          else openMenu();
        }}
        className={`w-full inline-flex items-center justify-between gap-2 border font-semibold transition-all duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${SIZE_CLASSES[size]} ${
          open
            ? 'bg-surface border-brand ring-2 ring-brand/20 text-ink shadow-xs'
            : 'bg-surface-muted/95 hover:bg-surface border-line hover:border-brand/70 text-ink'
        } ${triggerClassName}`}
      >
        <span className="inline-flex items-center gap-1.5 min-w-0 flex-1 text-left">
          {icon && <span className="shrink-0 text-brand">{icon}</span>}
          <span className={`truncate ${selectedOption ? 'text-ink' : 'text-ink-muted'}`}>
            {selectedOption ? selectedOption.label : placeholder}
          </span>
        </span>
        <span className="inline-flex items-center gap-1 shrink-0">
          {selectedOption?.badge && (
            <span
              className={`px-1.5 py-0.2 rounded-full text-[10px] font-semibold border ${BADGE_CLASSES[selectedOption.badgeTone || 'default']}`}
            >
              {selectedOption.badge}
            </span>
          )}
          <ChevronDown
            className={`w-3.5 h-3.5 shrink-0 text-ink-muted transition-transform duration-150 ${
              open ? 'rotate-180 text-brand' : ''
            }`}
          />
        </span>
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[80] bg-black/35 sm:bg-transparent backdrop-blur-[1px] sm:backdrop-blur-none"
            onClick={(e) => {
              e.stopPropagation();
              closeMenu(false);
            }}
          >
            {/* Desktop/Tablet floating popover OR Mobile bottom sheet */}
            <div
              data-theme-select-menu="true"
              role="listbox"
              aria-label={ariaLabel || menuTitle || 'Select option'}
              onClick={(e) => e.stopPropagation()}
              style={
                pos.isDesktop
                  ? {
                      top: pos.top,
                      left: pos.left,
                      width: pos.width,
                    }
                  : undefined
              }
              className="fixed inset-x-0 bottom-0 sm:inset-auto sm:bottom-auto z-[81] bg-surface/98 backdrop-blur-xl border-t sm:border border-line rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[75dvh] sm:max-h-[360px] pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:pb-0"
            >
              {/* Mobile Bottom-Sheet Header */}
              <div className="sm:hidden shrink-0 pt-2 pb-1.5 px-4 border-b border-line-subtle bg-surface-muted/80">
                <div className="w-10 h-1 rounded-full bg-line mx-auto mb-2" />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-ink truncate">
                    {menuTitle || ariaLabel || 'Select Option'}
                  </span>
                  <button
                    type="button"
                    onClick={() => closeMenu(true)}
                    aria-label="Close selector"
                    className="p-1.5 rounded-lg text-ink-muted hover:text-ink hover:bg-surface cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {showSearch && (
                <div className="shrink-0 p-2 border-b border-line-subtle bg-surface-muted/40">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-ink-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      ref={searchInputRef}
                      type="text"
                      value={query}
                      onChange={(e) => {
                        setQuery(e.target.value);
                        setHighlightIdx(0);
                      }}
                      placeholder={searchPlaceholder}
                      className="w-full pl-8 pr-2.5 py-1.5 rounded-xl border border-line bg-surface text-ink text-xs focus:outline-none focus:border-brand"
                    />
                  </div>
                </div>
              )}

              <div
                style={pos.isDesktop ? { maxHeight: pos.maxHeight } : undefined}
                className="flex-1 min-h-0 overflow-y-auto pane-scroll p-1.5 space-y-0.5"
              >
                {filteredOptions.length === 0 ? (
                  <div className="py-5 px-3 text-center text-xs text-ink-muted">
                    No matching option found.
                  </div>
                ) : (
                  filteredOptions.map((opt, idx) => {
                    const selected = opt.value === value;
                    const highlighted = idx === highlightIdx;
                    return (
                      <button
                        key={`${opt.value}-${idx}`}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        disabled={opt.disabled}
                        onMouseEnter={() => setHighlightIdx(idx)}
                        onClick={() => pickValue(opt)}
                        className={`w-full flex items-center justify-between gap-1.5 px-2.5 py-2.5 sm:py-2 rounded-xl text-left text-xs transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                          selected
                            ? 'bg-gradient-to-r from-brand to-brand-accent text-brand-fg font-semibold shadow-xs'
                            : highlighted
                              ? 'bg-brand-soft text-brand-ink'
                              : 'text-ink hover:bg-brand-soft/75 hover:text-brand-ink'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate leading-snug">{opt.label}</div>
                          {opt.description && (
                            <div
                              className={`text-[10px] truncate mt-0.5 ${
                                selected ? 'text-brand-fg/80' : 'text-ink-muted'
                              }`}
                            >
                              {opt.description}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {opt.badge && (
                            <span
                              className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold border ${
                                selected
                                  ? 'bg-black/15 text-brand-fg border-transparent'
                                  : BADGE_CLASSES[opt.badgeTone || 'default']
                              }`}
                            >
                              {opt.badge}
                            </span>
                          )}
                          {selected && <Check className="w-3.5 h-3.5 shrink-0" />}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
