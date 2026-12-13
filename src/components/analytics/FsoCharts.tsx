'use client';

import React, { useMemo, useSyncExternalStore } from 'react';
import {
  ArcElement,
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Legend,
  LinearScale,
  Tooltip,
  type ChartOptions,
} from 'chart.js';
import { Bar, Doughnut } from 'react-chartjs-2';
import { getThemeSnapshot, subscribeTheme, type AppTheme } from '@/config/theme';
import type { DocCategory, FboShop, InspectionRecord, SampleRecord, StoredFileMeta } from '@/lib/types';

ChartJS.register(ArcElement, BarElement, CategoryScale, LinearScale, Tooltip, Legend);

function getChartPalette(theme: AppTheme) {
  if (theme === 'dark') {
    return {
      text: '#f8fafc',
      muted: '#cbd5e1',
      grid: 'rgba(148, 163, 184, 0.18)',
      tooltipBg: '#0f172a',
      tooltipBorder: 'rgba(148, 163, 184, 0.28)',
      surface: '#1e293b',
      brand: '#ec4899',
      amber: '#fbbf24',
      success: '#10b981',
      danger: '#f87171',
      slate: '#94a3b8',
      indigo: '#818cf8',
      emptyRing: 'rgba(148, 163, 184, 0.18)',
    };
  }
  return {
    text: '#0f172a',
    muted: '#64748b',
    grid: 'rgba(148, 163, 184, 0.2)',
    tooltipBg: '#0f172a',
    tooltipBorder: '#1e293b',
    surface: '#ffffff',
    brand: '#db2777',
    amber: '#f59e0b',
    success: '#10b981',
    danger: '#ef4444',
    slate: '#64748b',
    indigo: '#6366f1',
    emptyRing: '#e2e8f0',
  };
}

export function InspectionStatusDonut({
  shops,
  onStatusClick,
}: {
  shops: FboShop[];
  onStatusClick?: (statusKey: string) => void;
}) {
  const theme = useSyncExternalStore<AppTheme>(subscribeTheme, getThemeSnapshot, () => 'light');
  const palette = useMemo(() => getChartPalette(theme), [theme]);

  const segments = useMemo(() => {
    const counts = {
      none: 0,
      notice_sent: 0,
      answers_received: 0,
      closed: 0,
      escalated: 0,
    };

    for (const s of shops) {
      if (s.noticeStatus === 'notice_sent' || s.noticeStatus === 'overdue') counts.notice_sent++;
      else if (s.noticeStatus === 'answers_received') counts.answers_received++;
      else if (s.noticeStatus === 'closed') counts.closed++;
      else if (s.noticeStatus === 'escalated') counts.escalated++;
      else counts.none++;
    }

    return [
      { key: 'answers_received', label: 'Answers Received', count: counts.answers_received, color: palette.brand },
      { key: 'notice_sent', label: 'Notice Waiting', count: counts.notice_sent, color: palette.amber },
      { key: 'closed', label: 'Complied & Closed', count: counts.closed, color: palette.success },
      { key: 'escalated', label: 'Escalated DO', count: counts.escalated, color: palette.danger },
      { key: 'none', label: 'No Notice / Clean', count: counts.none, color: palette.slate },
    ];
  }, [shops, palette]);

  const total = shops.length;
  const hasAny = total > 0 && segments.some((s) => s.count > 0);

  const chartData = useMemo(() => {
    if (!hasAny) {
      return {
        labels: ['No shops yet'],
        datasets: [
          {
            data: [1],
            backgroundColor: [palette.emptyRing],
            borderColor: palette.surface,
            borderWidth: 2,
          },
        ],
      };
    }
    const nonZero = segments.filter((s) => s.count > 0);
    return {
      labels: nonZero.map((s) => s.label),
      datasets: [
        {
          data: nonZero.map((s) => s.count),
          backgroundColor: nonZero.map((s) => s.color),
          borderColor: palette.surface,
          borderWidth: 2,
          hoverOffset: 6,
        },
      ],
    };
  }, [hasAny, segments, palette]);

  const options = useMemo<ChartOptions<'doughnut'>>(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      cutout: '66%',
      plugins: {
        legend: { display: false },
        tooltip: {
          enabled: hasAny,
          backgroundColor: palette.tooltipBg,
          borderColor: palette.tooltipBorder,
          borderWidth: 1,
          padding: 9,
          cornerRadius: 8,
          callbacks: {
            label: (ctx) => {
              const val = Number(ctx.raw || 0);
              const pct = total > 0 ? Math.round((val / total) * 100) : 0;
              return ` ${ctx.label}: ${val} (${pct}%)`;
            },
          },
        },
      },
      onClick: (_event, elements) => {
        if (!onStatusClick || !hasAny || elements.length === 0) return;
        const nonZero = segments.filter((s) => s.count > 0);
        const target = nonZero[elements[0].index];
        if (target) onStatusClick(target.key);
      },
    }),
    [hasAny, onStatusClick, palette, segments, total]
  );

  return (
    <div className="@container fso-card bg-surface rounded-2xl border border-line-subtle p-4 space-y-3 min-w-0 overflow-hidden">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-ink">Notice &amp; Compliance Mix</h3>
          <p className="text-[11px] text-ink-muted">
            {onStatusClick ? 'Tap any slice or row to open matching Shop Folders' : 'Breakdown of all shops by notice status'}
          </p>
        </div>
        <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-surface-muted text-ink shrink-0">
          {total} Shops
        </span>
      </div>

      <div className="flex flex-col @[460px]:flex-row items-center gap-3.5 min-w-0">
        <div className={`relative w-32 h-32 shrink-0 ${onStatusClick && hasAny ? 'cursor-pointer' : ''}`}>
          <Doughnut data={chartData} options={options} />
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
            <span className="text-lg font-bold text-ink tabular-nums">{total}</span>
            <span className="text-[10px] font-medium text-ink-muted">FBOs</span>
          </div>
        </div>

        <div className="flex-1 min-w-0 w-full space-y-1 text-xs">
          {segments.map((seg) => {
            const pct = total > 0 ? Math.round((seg.count / total) * 100) : 0;
            return (
              <button
                key={seg.key}
                type="button"
                disabled={!onStatusClick}
                onClick={() => onStatusClick?.(seg.key)}
                className={`w-full min-w-0 flex items-center justify-between gap-2 px-2 py-1 rounded-lg text-left transition-colors ${
                  onStatusClick ? 'hover:bg-surface-muted cursor-pointer' : ''
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: seg.color }}
                  />
                  <span className="text-ink-secondary leading-tight">{seg.label}</span>
                </span>
                <span className="font-semibold text-ink tabular-nums shrink-0">
                  {seg.count} <span className="text-ink-muted font-normal">({pct}%)</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function MonthlyActivityBarChart({
  inspections,
  samples,
}: {
  inspections: InspectionRecord[];
  samples: SampleRecord[];
}) {
  const theme = useSyncExternalStore<AppTheme>(subscribeTheme, getThemeSnapshot, () => 'light');
  const palette = useMemo(() => getChartPalette(theme), [theme]);

  const months = useMemo(() => {
    const now = new Date();
    const buckets: {
      key: string;
      label: string;
      inspections: number;
      notices: number;
      samples: number;
    }[] = [];

    for (let i = 5; i >= 0; i--) {
      const dt = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const y = dt.getFullYear();
      const m = String(dt.getMonth() + 1).padStart(2, '0');
      const key = `${y}-${m}`;
      const label = dt.toLocaleString('en-IN', { month: 'short' });
      buckets.push({ key, label, inspections: 0, notices: 0, samples: 0 });
    }

    const byKey = new Map(buckets.map((b) => [b.key, b]));
    for (const ins of inspections) {
      const b = byKey.get(ins.visitDate.slice(0, 7));
      if (!b) continue;
      b.inspections++;
      if (ins.outcome === 'notice_sec32') b.notices++;
    }
    for (const smp of samples) {
      const b = byKey.get(smp.sampleDate.slice(0, 7));
      if (!b) continue;
      b.samples++;
    }
    return buckets;
  }, [inspections, samples]);

  const chartData = useMemo(
    () => ({
      labels: months.map((m) => m.label),
      datasets: [
        {
          label: 'Inspections',
          data: months.map((m) => m.inspections),
          backgroundColor: palette.brand,
          borderRadius: 5,
          maxBarThickness: 18,
        },
        {
          label: 'Sec 32 Notices',
          data: months.map((m) => m.notices),
          backgroundColor: palette.amber,
          borderRadius: 5,
          maxBarThickness: 18,
        },
        {
          label: 'Food Samples',
          data: months.map((m) => m.samples),
          backgroundColor: palette.success,
          borderRadius: 5,
          maxBarThickness: 18,
        },
      ],
    }),
    [months, palette]
  );

  const options = useMemo<ChartOptions<'bar'>>(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: palette.tooltipBg,
          borderColor: palette.tooltipBorder,
          borderWidth: 1,
          padding: 9,
          cornerRadius: 8,
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: { color: palette.muted, font: { size: 11 } },
          border: { display: false },
        },
        y: {
          beginAtZero: true,
          suggestedMax: 4,
          grid: { color: palette.grid },
          ticks: { color: palette.muted, precision: 0, font: { size: 11 } },
          border: { display: false },
        },
      },
    }),
    [palette]
  );

  return (
    <div className="fso-card bg-surface rounded-2xl border border-line-subtle p-4 space-y-3 min-w-0 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-ink">6-Month Activity Trend</h3>
          <p className="text-[11px] text-ink-muted">Inspections vs. Sec 32 Notices vs. Food Samples</p>
        </div>
        <div className="flex items-center gap-3 text-[11px] text-ink-secondary">
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-sm bg-brand" /> Inspections
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-sm bg-amber-500" /> Notices
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-sm bg-success-solid" /> Samples
          </span>
        </div>
      </div>

      <div className="relative h-44 sm:h-48 w-full">
        <Bar data={chartData} options={options} />
      </div>
    </div>
  );
}

export function DocumentVaultBars({
  files,
  onGroupClick,
}: {
  files: StoredFileMeta[];
  onGroupClick?: (label: string, cats: DocCategory[]) => void;
}) {
  const theme = useSyncExternalStore<AppTheme>(subscribeTheme, getThemeSnapshot, () => 'light');
  const palette = useMemo(() => getChartPalette(theme), [theme]);

  const rows = useMemo(() => {
    const groups: { label: string; cats: DocCategory[]; color: string }[] = [
      { label: 'Portal Inspections', cats: ['portal_inspection'], color: palette.brand },
      {
        label: 'Notices & Compliance',
        cats: ['notice_sec32', 'fbo_answers', 'annexure_list', 'self_audit_checklist', 'cleaning_checklist', 'temp_log_checklist'],
        color: palette.amber,
      },
      { label: 'Form V-A / Labs', cats: ['form_va', 'form_vi', 'lab_report', 'purchase_bill', 'dispatch_slip'], color: palette.indigo },
      { label: 'Panchnama / Seizure', cats: ['panchnama', 'seizure_memo'], color: palette.danger },
      { label: 'Stamped Photos', cats: ['photo'], color: palette.success },
      { label: 'Excel & Other', cats: ['excel_register', 'other'], color: palette.slate },
    ];

    return groups.map((g) => ({
      label: g.label,
      cats: g.cats,
      color: g.color,
      count: files.filter((f) => g.cats.includes(f.docCategory)).length,
    }));
  }, [files, palette]);

  const chartData = useMemo(
    () => ({
      labels: rows.map((r) => r.label),
      datasets: [
        {
          label: 'Files Stored',
          data: rows.map((r) => r.count),
          backgroundColor: rows.map((r) => r.color),
          borderRadius: 6,
          barThickness: 16,
        },
      ],
    }),
    [rows]
  );

  const options = useMemo<ChartOptions<'bar'>>(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      indexAxis: 'y',
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: palette.tooltipBg,
          borderColor: palette.tooltipBorder,
          borderWidth: 1,
          padding: 9,
          cornerRadius: 8,
        },
      },
      onClick: (_event, elements) => {
        if (!onGroupClick || elements.length === 0) return;
        const target = rows[elements[0].index];
        if (target) onGroupClick(target.label, target.cats);
      },
      scales: {
        x: {
          beginAtZero: true,
          suggestedMax: 4,
          grid: { color: palette.grid },
          ticks: { color: palette.muted, precision: 0, font: { size: 11 } },
          border: { display: false },
        },
        y: {
          grid: { display: false },
          ticks: { color: palette.text, font: { size: 11, weight: 'bold' } },
          border: { display: false },
        },
      },
    }),
    [onGroupClick, palette, rows]
  );

  return (
    <div className="fso-card bg-surface rounded-2xl border border-line-subtle p-4 space-y-3 min-w-0 overflow-hidden">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-ink">Document Vault Distribution</h3>
          <p className="text-[11px] text-ink-muted">
            {onGroupClick ? 'Tap any bar to preview matching saved files below' : 'All PDFs, Word docs, Excels & photos stored offline'}
          </p>
        </div>
        <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-surface-muted text-ink shrink-0">
          {files.length} Files
        </span>
      </div>

      <div className={`relative h-52 w-full ${onGroupClick ? 'cursor-pointer' : ''}`}>
        <Bar data={chartData} options={options} />
      </div>
    </div>
  );
}
