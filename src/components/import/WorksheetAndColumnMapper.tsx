'use client';

import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, Columns3, RefreshCw } from 'lucide-react';
import { getRegisterImportConfig } from '@/lib/importEngine/registry';
import type { ColumnMappingAnalysis, SheetCandidate } from '@/lib/importEngine/types';

interface WorksheetAndColumnMapperProps {
  sheets: SheetCandidate[];
  selectedSheetName: string;
  mapping: ColumnMappingAnalysis;
  manualOverrides: Record<number, string | null>;
  saveMappingProfile: boolean;
  busy?: boolean;
  defaultExpanded?: boolean;
  onChangeSheet: (sheetName: string) => void;
  onChangeColumnTarget: (excelIndex: number, targetField: string | null) => void;
  onToggleSaveMapping: (save: boolean) => void;
  onReanalyze: () => void;
}

export default function WorksheetAndColumnMapper({
  sheets,
  selectedSheetName,
  mapping,
  saveMappingProfile,
  busy = false,
  defaultExpanded = false,
  onChangeSheet,
  onChangeColumnTarget,
  onToggleSaveMapping,
  onReanalyze,
}: WorksheetAndColumnMapperProps) {
  const [expanded, setExpanded] = useState(
    defaultExpanded || mapping.requiresConfirmation || mapping.unknownColumns.length > 0
  );
  const cfg = getRegisterImportConfig(mapping.registerType);

  const badgeForStatus = (status: ColumnMappingAnalysis['choices'][number]['status']) => {
    switch (status) {
      case 'auto_exact':
        return { label: 'Exact', cls: 'bg-success-bg text-success-ink border-success-border' };
      case 'auto_alias':
        return { label: 'Alias', cls: 'bg-info-bg text-info-ink border-info-border' };
      case 'saved_profile':
        return { label: 'Saved', cls: 'bg-brand-soft text-brand-ink border-brand/30' };
      case 'ambiguous':
        return { label: 'Check', cls: 'bg-warning-bg text-warning-ink border-warning-border' };
      case 'custom_column':
        return { label: 'Custom Col', cls: 'bg-surface text-ink-secondary border-line-subtle' };
      default:
        return { label: 'Skipped', cls: 'bg-surface text-ink-muted border-line-subtle' };
    }
  };

  return (
    <div className="p-3 rounded-xl bg-surface-muted/70 border border-line-subtle space-y-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Columns3 className="w-4 h-4 text-brand shrink-0" />
          <div className="min-w-0">
            <div className="font-bold text-ink flex items-center gap-1.5 flex-wrap">
              <span>Worksheet &amp; Dynamic Column Mapping</span>
              {mapping.usedSavedProfile && (
                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-brand-soft text-brand-ink">
                  Saved Mapping Loaded
                </span>
              )}
              {mapping.requiresConfirmation ? (
                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-warning-bg text-warning-ink border border-warning-border">
                  Needs Review
                </span>
              ) : (
                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-success-bg text-success-ink border border-success-border">
                  <CheckCircle2 className="w-3 h-3" /> Mapped
                </span>
              )}
            </div>
            <p className="text-[10px] text-ink-muted">
              {mapping.choices.filter((c) => c.targetField).length} of {mapping.choices.length} columns active
              {mapping.missingOptionalFields.length > 0
                ? ` · ${mapping.missingOptionalFields.length} optional omitted (existing DB values preserved)`
                : ''}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((p) => !p)}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-surface border border-line text-[11px] font-semibold text-ink cursor-pointer"
        >
          <span>{expanded ? 'Hide Mapper' : 'Configure Sheet / Columns'}</span>
          {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>
      </div>

      {mapping.missingMandatoryFields.length > 0 && (
        <div className="p-2.5 rounded-lg bg-danger-bg border border-danger-border text-danger-ink flex items-start gap-2 text-[11px]">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <strong>Missing Mandatory Column(s):</strong>{' '}
            {mapping.missingMandatoryFields.map((m) => m.label).join(', ')}. Map a column below before importing.
          </div>
        </div>
      )}

      {mapping.duplicateTargetConflicts.length > 0 && (
        <div className="p-2.5 rounded-lg bg-warning-bg border border-warning-border text-warning-ink flex items-start gap-2 text-[11px]">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <strong>Conflicting Column Mapping:</strong> Two columns point to the same field (
            {mapping.duplicateTargetConflicts
              .map((c) => cfg.fields.find((f) => f.key === c.targetField)?.label || c.targetField)
              .join(', ')}
            ). Resolve below.
          </div>
        </div>
      )}

      {expanded && (
        <div className="space-y-2.5 pt-1 border-t border-line-subtle">
          {sheets.length > 1 && (
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="smart-sheet-select" className="text-[11px] font-semibold text-ink">
                Worksheet:
              </label>
              <select
                id="smart-sheet-select"
                value={selectedSheetName}
                onChange={(e) => onChangeSheet(e.target.value)}
                disabled={busy}
                className="px-2.5 py-1.5 rounded-lg border border-line bg-surface text-xs text-ink"
              >
                {sheets.map((s) => (
                  <option key={s.sheetName} value={s.sheetName}>
                    {s.sheetName} ({s.nonEmptyRows} data rows{s.isRecommended ? ' · Recommended' : ''})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="max-h-56 overflow-y-auto pane-scroll rounded-lg border border-line bg-surface divide-y divide-line-subtle">
            {mapping.choices.map((ch) => {
              const badge = badgeForStatus(ch.status);
              return (
                <div
                  key={`${ch.excelIndex}_${ch.excelHeader}`}
                  className="p-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5"
                >
                  <div className="min-w-0 flex items-center gap-1.5">
                    <span className="text-[10px] font-mono text-ink-muted shrink-0">#{ch.excelIndex + 1}</span>
                    <span className="font-semibold text-ink truncate">{ch.excelHeader}</span>
                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border shrink-0 ${badge.cls}`}>
                      {badge.label}
                    </span>
                  </div>
                  <select
                    aria-label={`Map Excel column ${ch.excelHeader}`}
                    value={ch.targetField || '__IGNORE__'}
                    onChange={(e) => {
                      const val = e.target.value;
                      onChangeColumnTarget(ch.excelIndex, val === '__IGNORE__' ? null : val);
                    }}
                    className="w-full sm:w-64 px-2 py-1 rounded-lg border border-line bg-surface-muted text-[11px] text-ink"
                  >
                    <option value="__IGNORE__">— Skip / Ignore Column —</option>
                    <option value={`customCol:${ch.excelHeader}`}>
                      Keep as Extra Custom Column ({ch.excelHeader})
                    </option>
                    {cfg.fields.map((f) => (
                      <option key={f.key} value={f.key}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <label className="flex items-center gap-1.5 text-[11px] text-ink-secondary cursor-pointer">
              <input
                type="checkbox"
                checked={saveMappingProfile}
                onChange={(e) => onToggleSaveMapping(e.target.checked)}
                className="accent-brand"
              />
              <span>Remember this column mapping for future uploads</span>
            </label>
            <button
              type="button"
              disabled={busy}
              onClick={onReanalyze}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-brand text-brand-fg text-[11px] font-semibold hover:bg-brand-hover disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
              <span>Re-Analyze Mapping</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
