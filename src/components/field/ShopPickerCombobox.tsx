'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  const searchInputRef = useRef<HTMLInputElement>(null);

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
    <div className="space-y-1.5 sm:col-span-2 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-ink-secondary">{label}</span>
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-ink-muted">{shops.length} shop(s)</span>
          {headerAction}
        </div>
      </div>

      {/* Selected Shop Trigger Card */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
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

      {/* Expandable Searchable List */}
      {open && (
        <div className="rounded-xl border border-brand-border bg-surface p-2.5 space-y-2 shadow-md fso-tab-enter">
          <div className="relative flex items-center">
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
              className="w-full pl-8 pr-8 py-1.5 rounded-lg border border-line bg-surface-muted text-xs text-ink focus:bg-surface focus:outline-none focus:border-brand"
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

          <div className="max-h-52 overflow-y-auto pane-scroll space-y-1 pr-0.5">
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
                    className={`w-full text-left px-2.5 py-2 rounded-lg border transition-colors flex items-start justify-between gap-2 cursor-pointer ${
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
      )}
    </div>
  );
}
