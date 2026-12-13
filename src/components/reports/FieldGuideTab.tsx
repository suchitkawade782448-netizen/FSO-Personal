'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { BookOpen, Scale } from 'lucide-react';
import { useWorkspaceSection } from '@/context/WorkspaceContext';
import {
  getCachedFssReferenceSync,
  getFssReferenceData,
  type FssMinSampleItem,
  type FssPenaltyItem,
} from '@/lib/referenceCache';

export default function FieldGuideTab() {
  const { draft, update } = useWorkspaceSection('reports');
  const { guideMode, guideSearch } = draft;
  const setGuideMode = (val: 'samples' | 'penalties') => update({ guideMode: val });
  const setGuideSearch = (val: string) => update({ guideSearch: val });

  const [minSamples, setMinSamples] = useState<FssMinSampleItem[]>(
    () => getCachedFssReferenceSync()?.minSampleQuantities || []
  );
  const [penalties, setPenalties] = useState<FssPenaltyItem[]>(
    () => getCachedFssReferenceSync()?.fssActPenalties || []
  );

  useEffect(() => {
    getFssReferenceData().then((data) => {
      if (data.minSampleQuantities.length > 0) setMinSamples(data.minSampleQuantities);
      if (data.fssActPenalties.length > 0) setPenalties(data.fssActPenalties);
    });
  }, []);

  const filteredGuide = useMemo(() => {
    const q = guideSearch.trim().toLowerCase();
    return minSamples.filter(
      (item) => !q || item.food.toLowerCase().includes(q) || item.notes.toLowerCase().includes(q)
    );
  }, [minSamples, guideSearch]);

  const filteredPenalties = useMemo(() => {
    const q = guideSearch.trim().toLowerCase();
    return penalties.filter(
      (p) =>
        !q ||
        p.section.toLowerCase().includes(q) ||
        p.offence.toLowerCase().includes(q) ||
        p.forum.toLowerCase().includes(q) ||
        p.maxPenalty.toLowerCase().includes(q)
    );
  }, [penalties, guideSearch]);

  return (
    <section className="bg-surface rounded-2xl border border-line-subtle p-4 sm:p-5 space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setGuideMode('samples')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer ${
              guideMode === 'samples'
                ? 'bg-brand text-brand-fg border-brand'
                : 'bg-surface-muted text-ink-secondary border-line-subtle hover:text-ink'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            Minimum Sample Quantities
          </button>
          <button
            type="button"
            onClick={() => setGuideMode('penalties')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer ${
              guideMode === 'penalties'
                ? 'bg-brand text-brand-fg border-brand'
                : 'bg-surface-muted text-ink-secondary border-line-subtle hover:text-ink'
            }`}
          >
            <Scale className="w-3.5 h-3.5" />
            FSS Act 2006 Penalties (Sec 50–77)
          </button>
        </div>
        <input
          type="search"
          value={guideSearch}
          onChange={(e) => setGuideSearch(e.target.value)}
          placeholder={
            guideMode === 'samples'
              ? 'Search food item (Milk, Paneer...)'
              : 'Search section or offence (Sec 51, Misbranded...)'
          }
          className="px-3 py-1.5 rounded-lg border border-line bg-surface-muted text-ink text-xs w-full sm:w-64"
        />
      </div>

      {guideMode === 'samples' ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-line-subtle text-ink-muted">
                <th className="py-2 pr-3 font-semibold">Food Item</th>
                <th className="py-2 pr-3 font-semibold">Minimum Quantity</th>
                <th className="py-2 font-semibold">Field Note</th>
              </tr>
            </thead>
            <tbody>
              {filteredGuide.map((item) => (
                <tr key={item.food} className="border-b border-line-subtle last:border-b-0">
                  <td className="py-2 pr-3 font-semibold text-ink">{item.food}</td>
                  <td className="py-2 pr-3 font-mono text-brand-ink font-semibold">{item.quantity}</td>
                  <td className="py-2 text-ink-secondary">{item.notes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-line-subtle text-ink-muted">
                <th className="py-2 pr-3 font-semibold">Section</th>
                <th className="py-2 pr-3 font-semibold">Offence / Provision</th>
                <th className="py-2 pr-3 font-semibold">Forum</th>
                <th className="py-2 font-semibold">Penalty / Limit</th>
              </tr>
            </thead>
            <tbody>
              {filteredPenalties.map((p) => (
                <tr key={p.section} className="border-b border-line-subtle last:border-b-0">
                  <td className="py-2 pr-3 font-mono font-bold text-brand-ink whitespace-nowrap">{p.section}</td>
                  <td className="py-2 pr-3 font-semibold text-ink">{p.offence}</td>
                  <td className="py-2 pr-3 text-ink-secondary whitespace-nowrap">{p.forum}</td>
                  <td className="py-2 text-ink-secondary">{p.maxPenalty}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
