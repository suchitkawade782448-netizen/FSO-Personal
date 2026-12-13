'use client';

import React, { useState } from 'react';
import { Check, Clock, ShieldCheck, X } from 'lucide-react';
import type { ImportStagingRecord, StagingResolution } from '@/lib/importEngine/types';

interface ModifiedRecordDiffViewerProps {
  record: ImportStagingRecord;
  onSelectResolution: (
    stagingId: string,
    resolution: StagingResolution,
    clearApprovedFields?: string[]
  ) => void;
}

export default function ModifiedRecordDiffViewer({
  record,
  onSelectResolution,
}: ModifiedRecordDiffViewerProps) {
  const [showAllUnchanged, setShowAllUnchanged] = useState(false);
  const [showHashes, setShowHashes] = useState(false);

  const diffs = record.changedFields.filter((d) =>
    showAllUnchanged ? true : d.status !== 'unchanged'
  );
  const clearSet = new Set(record.clearApprovedFields || []);

  const toggleClearBlankField = (fieldName: string) => {
    const next = clearSet.has(fieldName)
      ? Array.from(clearSet).filter((f) => f !== fieldName)
      : [...Array.from(clearSet), fieldName];
    onSelectResolution(record.id, record.resolution, next);
  };

  return (
    <div className="p-3 rounded-xl bg-surface border border-line space-y-2.5 text-xs">
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="font-bold text-ink">{record.displayTitle}</span>
            <span className="px-1.5 py-0.5 rounded bg-warning-bg text-warning-ink border border-warning-border text-[10px] font-semibold">
              Row #{record.rowNumber} · Modified
            </span>
          </div>
          <div className="text-[10px] text-ink-muted font-mono break-all">
            Key: {record.businessKey}
          </div>
        </div>

        {/* Row Decision Buttons */}
        <div className="flex flex-wrap items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => onSelectResolution(record.id, 'accept_incoming')}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
              record.resolution === 'accept_incoming'
                ? 'bg-success-bg text-success-ink border-success-border ring-1 ring-success-border'
                : 'bg-surface-muted text-ink-secondary border-line-subtle hover:border-brand'
            }`}
          >
            <Check className="w-3 h-3" /> Accept Changes
          </button>
          <button
            type="button"
            onClick={() => onSelectResolution(record.id, 'keep_existing')}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
              record.resolution === 'keep_existing'
                ? 'bg-action-dark text-action-dark-fg border-action-dark'
                : 'bg-surface-muted text-ink-secondary border-line-subtle hover:border-line'
            }`}
          >
            <X className="w-3 h-3" /> Keep Existing
          </button>
          <button
            type="button"
            onClick={() => onSelectResolution(record.id, 'review_later')}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
              record.resolution === 'review_later' || record.resolution === 'pending'
                ? 'bg-warning-bg text-warning-ink border-warning-border'
                : 'bg-surface-muted text-ink-secondary border-line-subtle hover:border-warning-border'
            }`}
          >
            <Clock className="w-3 h-3" /> Review Later
          </button>
        </div>
      </div>

      {/* Field Comparison Table */}
      <div className="overflow-x-auto rounded-lg border border-line-subtle">
        <table className="w-full text-left border-collapse text-[11px]">
          <thead className="bg-surface-muted text-ink-muted">
            <tr>
              <th className="py-1.5 px-2 font-semibold">Field</th>
              <th className="py-1.5 px-2 font-semibold">Existing (Saved)</th>
              <th className="py-1.5 px-2 font-semibold">Incoming (Excel)</th>
              <th className="py-1.5 px-2 font-semibold">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line-subtle">
            {diffs.map((d) => {
              const badgeCls =
                d.status === 'modified' || d.status === 'explicitly_cleared'
                  ? 'bg-warning-bg text-warning-ink border-warning-border'
                  : d.status === 'new_value'
                    ? 'bg-success-bg text-success-ink border-success-border'
                    : d.status === 'blank_preserved'
                      ? 'bg-info-bg text-info-ink border-info-border'
                      : 'bg-surface-muted text-ink-muted border-line-subtle';

              return (
                <tr key={d.fieldName} className={d.status !== 'unchanged' ? 'bg-brand-soft/20' : ''}>
                  <td className="py-1.5 px-2 font-semibold text-ink whitespace-nowrap">{d.label}</td>
                  <td className="py-1.5 px-2 text-ink-secondary break-words max-w-[160px]">
                    {d.oldValue || <span className="opacity-50">—</span>}
                  </td>
                  <td className="py-1.5 px-2 font-medium text-ink break-words max-w-[160px]">
                    {d.status === 'blank_preserved' ? (
                      <div className="space-y-0.5">
                        <span className="text-[10px] text-info-ink">Blank in Excel (Existing kept)</span>
                        <label className="flex items-center gap-1 text-[10px] cursor-pointer text-ink-secondary">
                          <input
                            type="checkbox"
                            checked={clearSet.has(d.fieldName)}
                            onChange={() => toggleClearBlankField(d.fieldName)}
                            className="accent-brand"
                          />
                          <span>Approve clear</span>
                        </label>
                      </div>
                    ) : (
                      d.newValue || <span className="opacity-50">—</span>
                    )}
                  </td>
                  <td className="py-1.5 px-2 whitespace-nowrap">
                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${badgeCls}`}>
                      {d.status === 'blank_preserved'
                        ? 'Blank Preserved'
                        : d.status === 'new_value'
                          ? 'New Value'
                          : d.status === 'explicitly_cleared'
                            ? 'Cleared'
                            : d.status === 'modified'
                              ? 'Modified'
                              : 'Unchanged'}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-ink-muted">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setShowAllUnchanged((p) => !p)}
            className="underline hover:text-ink cursor-pointer"
          >
            {showAllUnchanged
              ? 'Show Changed Fields Only'
              : `Show All Fields (${record.changedFields.length})`}
          </button>
          <button
            type="button"
            onClick={() => setShowHashes((p) => !p)}
            className="inline-flex items-center gap-1 underline hover:text-ink cursor-pointer"
          >
            <ShieldCheck className="w-3 h-3" />
            <span>{showHashes ? 'Hide SHA-256 Hashes' : 'Show Content Hashes'}</span>
          </button>
        </div>
        {record.expectedVersion !== undefined && (
          <span>Optimistic Version: v{record.expectedVersion}</span>
        )}
      </div>

      {showHashes && (
        <div className="p-2 rounded-lg bg-surface-muted font-mono text-[10px] text-ink-secondary break-all space-y-0.5">
          <div>Previous Hash: {record.existingContentHash || 'none'}</div>
          <div>Incoming Hash: {record.incomingContentHash}</div>
        </div>
      )}
    </div>
  );
}
