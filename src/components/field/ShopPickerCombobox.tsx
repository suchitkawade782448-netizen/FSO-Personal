'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, Store, X } from 'lucide-react';
import { normalizeSearchText } from '@/lib/marathiTools';
import type { FboShop } from '@/lib/types';

interface ShopPickerComboboxProps {
  shops: FboShop[];
  selectedShopId: string;
  onSelect: (shopId: string) => void;
  label?: string;
  headerAction?: React.ReactNode;
}

export default function ShopPickerCombobox({
  shops,
  selectedShopId,
  onSelect,
  label = 'Pick Shop / FBO (Auto-fills Address & FSSAI)',
  headerAction,
}: ShopPickerComboboxProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [pos, setPos] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
    isDesktop: boolean;
  }>({
    top: 0,
    left: 0,
    width: 360,
    maxHeight: 260,
    isDesktop: true,
  });

  function openMenu() {
    if (triggerRef.current && typeof window !== 'undefined') {
      const rect = triggerRef.current.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const width = Math.min(vw - 24, Math.max(rect.width, 200));
      const spaceBelow = vh - rect.bottom - 12;
      const spaceAbove = rect.top - 12;
      const openUpward = spaceBelow < 210 && spaceAbove > spaceBelow;
      const maxHeight = Math.max(150, Math.min(280, (openUpward ? spaceAbove : spaceBelow) - 70));
      const estTotalH = maxHeight + 68;
      const top = openUpward
        ? Math.max(12, rect.top - estTotalH - 6)
        : Math.min(vh - 180, rect.bottom + 6);
      const left = Math.max(12, Math.min(rect.left, vw - width - 12));
      setPos({ top, left, width, maxHeight, isDesktop: vw >= 640 });
    }
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onScrollOrResize = (ev: Event) => {
      const t = ev.target as HTMLElement | null;
      if (t && t.closest('[data-shop-combobox-menu="true"]')) return;
      setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('scroll', onScrollOrResize, true);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('scroll', onScrollOrResize, true);
    };
  }, [open]);

  const selectedShop = useMemo(
    () => shops.find((s) => s.id === selectedShopId) || shops[0] || null,
    [shops, selectedShopId]
  );

  const filteredShops = useMemo(() => {
    const q = normalizeSearchText(query);
    if (!q) return shops;
    return shops.filter(
      (s) =>
        normalizeSearchText(s.shopName).includes(q) ||
        normalizeSearchText(s.ownerName).includes(q) ||
        normalizeSearchText(s.fssaiNo).includes(q) ||
        normalizeSearchText(s.wardArea).includes(q) ||
        normalizeSearchText(s.address).includes(q)
    );
  }, [shops, query]);

  useEffect(() => {
    if (open) {
      const id = window.setTimeout(() => {
        searchInputRef.current?.focus();
      }, 20);
      return () => window.clearTimeout(id);
    }
  }, [open]);

  return (
    <div className="space-y-1.5 col-span-full text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-ink-secondary">{label}</span>
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-ink-muted">{shops.length} shop(s)</span>
          {headerAction}
        </div>
      </div>

      {/* Selected Shop Trigger Card */}
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          if (open) setOpen(false);
          else openMenu();
        }}
        aria-expanded={open}
        className={`w-full text-left p-2.5 rounded-xl border transition-all flex items-center justify-between gap-2.5 cursor-pointer ${
          open
            ? 'border-brand bg-surface ring-2 ring-brand/15 shadow-xs'
            : 'border-line bg-surface hover:border-brand'
        }`}
      >
        <div className="flex items-start gap-2 min-w-0 flex-1">
          <span className="p-1.5 rounded-lg bg-brand-soft text-brand shrink-0 mt-0.5">
            <Store className="w-3.5 h-3.5" />
          </span>
          {selectedShop ? (
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-bold text-ink line-clamp-1">{selectedShop.shopName}</span>
                {selectedShop.fssaiNo && (
                  <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-brand-soft text-brand-ink border border-brand-border shrink-0">
                    {selectedShop.fssaiNo}
                  </span>
                )}
              </div>
              <div className="text-[11px] text-ink-muted line-clamp-1">
                {[selectedShop.ownerName, selectedShop.wardArea, selectedShop.address].filter(Boolean).join(' · ') ||
                  'Tap to search or switch shop'}
              </div>
            </div>
          ) : (
            <span className="text-ink-muted py-1">Select a shop...</span>
          )}
        </div>

        <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-surface-muted border border-line-subtle text-[11px] font-semibold text-ink-secondary shrink-0">
          <Search className="w-3 h-3 text-brand" />
          <span className="hidden sm:inline">{open ? 'Close' : 'Search / Change'}</span>
          <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
        </span>
      </button>

      {/* Portaled Searchable Shop List (Popover on sm+, Bottom-Sheet on Mobile) */}
      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[80] bg-black/35 sm:bg-transparent backdrop-blur-[1px] sm:backdrop-blur-none"
            onClick={(e) => {
              e.stopPropagation();
              setOpen(false);
            }}
          >
            <div
              data-shop-combobox-menu="true"
              onClick={(e) => e.stopPropagation()}
              style={
                pos.isDesktop
                  ? { top: pos.top, left: pos.left, width: pos.width }
                  : undefined
              }
              className="fixed inset-x-0 bottom-0 sm:inset-auto sm:bottom-auto z-[81] rounded-t-3xl sm:rounded-2xl border-t sm:border border-line sm:border-brand-border bg-surface/98 backdrop-blur-xl p-3 sm:p-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pb-2.5 space-y-2 shadow-2xl max-h-[80dvh] flex flex-col"
            >
              <div className="sm:hidden shrink-0">
                <div className="w-10 h-1 rounded-full bg-line mx-auto mb-2" />
                <div className="flex items-center justify-between gap-2 pb-1">
                  <span className="text-xs font-bold text-ink truncate">Select Shop / FBO ({shops.length})</span>
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    aria-label="Close shop picker"
                    className="p-1.5 rounded-lg text-ink-muted hover:text-ink hover:bg-surface-muted cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="relative flex items-center shrink-0">
                <Search className="w-3.5 h-3.5 text-ink-muted absolute left-3 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setOpen(false);
                  }}
                  placeholder="Search Shop Name, Owner, 14-digit FSSAI No., or Area..."
                  className="w-full pl-8 pr-8 py-1.5 rounded-xl border border-line bg-surface-muted text-xs text-ink focus:bg-surface focus:outline-none focus:border-brand"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    aria-label="Clear shop search"
                    className="p-1 text-ink-muted hover:text-ink absolute right-1.5 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div
                style={pos.isDesktop ? { maxHeight: pos.maxHeight } : undefined}
                className="flex-1 min-h-0 overflow-y-auto pane-scroll space-y-1 pr-0.5"
              >
                {filteredShops.length === 0 ? (
                  <div className="py-4 text-center text-[11px] text-ink-muted space-y-1">
                    <div>No shop matched &ldquo;{query}&rdquo;.</div>
                    <button
                      type="button"
                      onClick={() => setQuery('')}
                      className="text-brand font-semibold hover:underline cursor-pointer"
                    >
                      Show all {shops.length} shop(s)
                    </button>
                  </div>
                ) : (
                  filteredShops.map((shop) => {
                    const active = shop.id === selectedShop?.id;
                    return (
                      <button
                        key={shop.id}
                        type="button"
                        onClick={() => {
                          onSelect(shop.id);
                          setOpen(false);
                          setQuery('');
                        }}
                        className={`w-full text-left px-2.5 py-2 rounded-xl border transition-colors flex items-start justify-between gap-2 cursor-pointer ${
                          active
                            ? 'bg-brand-soft/80 border-brand text-brand-ink'
                            : 'bg-surface-muted/60 border-transparent hover:bg-surface-muted hover:border-line'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-bold text-xs text-ink break-words leading-snug">{shop.shopName}</div>
                          <div className="text-[11px] text-ink-muted truncate mt-0.5">
                            {shop.fssaiNo ? `FSSAI: ${shop.fssaiNo} · ` : ''}
                            {[shop.ownerName, shop.wardArea, shop.address].filter(Boolean).join(', ') || 'No address added'}
                          </div>
                        </div>
                        {active && <Check className="w-4 h-4 text-brand shrink-0 mt-0.5" />}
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
