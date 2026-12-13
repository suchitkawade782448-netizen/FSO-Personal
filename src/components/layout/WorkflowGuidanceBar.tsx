'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleDashed,
  Clock,
  Compass,
  Sparkles,
} from 'lucide-react';
import { animateGuidanceTransition, animateProgressFill } from '@/lib/gsapMotion';
import type { WorkflowGuidanceModel, WorkflowStageState } from '@/lib/workflowEngine';

interface WorkflowGuidanceBarProps {
  guidance: WorkflowGuidanceModel;
}

const STATE_META: Record<
  WorkflowStageState,
  {
    label: string;
    pillCls: string;
    dotCls: string;
    Icon: typeof CheckCircle2;
  }
> = {
  completed: {
    label: 'Completed',
    pillCls: 'bg-success-bg text-success-ink border-success-border',
    dotCls: 'bg-emerald-500',
    Icon: CheckCircle2,
  },
  in_progress: {
    label: 'In Progress',
    pillCls: 'bg-info-bg text-info-ink border-info-border',
    dotCls: 'bg-amber-400',
    Icon: Clock,
  },
  needs_attention: {
    label: 'Needs Attention',
    pillCls: 'bg-warning-bg text-warning-ink border-warning-border',
    dotCls: 'bg-rose-500',
    Icon: AlertCircle,
  },
  not_started: {
    label: 'Not Started',
    pillCls: 'bg-surface-muted text-ink-muted border-line-subtle',
    dotCls: 'bg-ink-muted/40',
    Icon: CircleDashed,
  },
};

export default function WorkflowGuidanceBar({ guidance }: WorkflowGuidanceBarProps) {
  const [overviewOpen, setOverviewOpen] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const progressBarRef = useRef<HTMLDivElement>(null);

  const { current, nextRecommendation, counts, stages, resumeDrafts } = guidance;
  const currentMeta = STATE_META[current.state];
  const CurrentIcon = currentMeta.Icon;

  useEffect(() => {
    return animateGuidanceTransition(contentRef.current);
  }, [current.href, nextRecommendation.title, current.activitySummary]);

  useEffect(() => {
    animateProgressFill(progressBarRef.current, counts.progressPercent);
  }, [counts.progressPercent]);

  return (
    <div className="border-t border-line-subtle/80 bg-surface/70 backdrop-blur-sm">
      <div className="max-w-[1720px] mx-auto px-3 sm:px-5 py-1.5">
        <div
          ref={contentRef}
          className="flex flex-col lg:flex-row lg:items-center justify-between gap-2 min-w-0"
        >
          {/* Current Step (Calm Single-Line Summary) */}
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border shrink-0 ${currentMeta.pillCls}`}
            >
              <CurrentIcon className="w-3 h-3" />
              <span>{currentMeta.label}</span>
            </span>

            <div className="min-w-0 text-[11px] leading-snug truncate">
              <span className="font-semibold text-ink">{current.activitySummary}</span>
            </div>
          </div>

          {/* Center-Right: Live Progress Overview Toggle + Quick Resume + Next Recommended CTA */}
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {/* Resumable Unfinished Drafts from Other Sections */}
            {resumeDrafts.slice(0, 1).map((draft) => (
              <Link
                key={draft.id}
                href={draft.href}
                title={draft.detail}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/25 hover:bg-amber-500/15 transition-colors"
              >
                <Sparkles className="w-3 h-3 shrink-0" />
                <span>{draft.label}</span>
              </Link>
            ))}

            {/* Progress Overview Button + Animated Fill */}
            <button
              type="button"
              onClick={() => setOverviewOpen((v) => !v)}
              aria-expanded={overviewOpen}
              className="inline-flex items-center gap-2 px-2.5 py-1 rounded-xl text-[11px] font-semibold bg-surface-muted border border-line-subtle text-ink hover:border-brand transition-colors cursor-pointer"
            >
              <Compass className="w-3.5 h-3.5 text-brand shrink-0" />
              <span>
                {counts.completed}/{counts.total} Ready
              </span>
              {counts.needsAttention > 0 && (
                <span className="px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-warning-bg text-warning-ink border border-warning-border">
                  {counts.needsAttention} Due
                </span>
              )}
              <span className="hidden sm:inline-block w-12 h-1.5 rounded-full bg-line-subtle overflow-hidden">
                <span
                  ref={progressBarRef}
                  className="block h-full w-full origin-left rounded-full bg-gradient-to-r from-brand via-brand-accent to-emerald-400"
                  style={{ transform: `scaleX(${counts.progressPercent / 100})` }}
                />
              </span>
              {overviewOpen ? (
                <ChevronUp className="w-3.5 h-3.5 text-ink-muted" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 text-ink-muted" />
              )}
            </button>

            {/* Primary Guided Next-Action Button (Advisory Only — Never Restricts Navigation) */}
            <Link
              href={nextRecommendation.href}
              title={nextRecommendation.reason}
              className={`group inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-[11px] font-semibold shadow-sm hover:-translate-y-0.5 transition-all ${
                nextRecommendation.priority === 'urgent'
                  ? 'bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-brand/25'
                  : 'bg-action-dark text-action-dark-fg hover:bg-action-dark-hover'
              }`}
            >
              <span className="hidden sm:inline opacity-80 font-medium">Next:</span>
              <span>{nextRecommendation.actionLabel}</span>
              <ArrowRight className="w-3 h-3 group-hover:translate-x-0.5 transition-transform" />
            </Link>
          </div>
        </div>

        {/* Expandable Workflow Map & Advisory Recommendation Panel */}
        {overviewOpen && (
          <div className="mt-2 pt-2 border-t border-line-subtle space-y-2 fso-tab-enter">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="text-ink-secondary space-y-0.5">
                <div>
                  <strong className="text-ink">Recommended Next: {nextRecommendation.title}</strong>
                  <span className="ml-1.5 text-ink-muted">— {nextRecommendation.reason}</span>
                </div>
                <div className="text-[11px] text-ink-muted">{current.contextualInstruction}</div>
              </div>
              <span className="text-[11px] text-ink-muted">
                All sections open freely — switch anytime without losing drafts.
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-1.5">
              {stages.map((st) => {
                const meta = STATE_META[st.state];
                const StageIcon = meta.Icon;
                const isActive = current.href === st.href;

                return (
                  <Link
                    key={st.href}
                    href={st.href}
                    onClick={() => setOverviewOpen(false)}
                    className={`fso-row-card p-2 rounded-xl border text-left space-y-1 transition-all ${
                      isActive
                        ? 'bg-brand-soft/60 border-brand ring-1 ring-brand/20'
                        : 'bg-surface border-line-subtle hover:border-brand'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[11px] font-bold text-ink truncate">{st.shortTitle}</span>
                      <span
                        className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[9px] font-bold border ${meta.pillCls}`}
                      >
                        <StageIcon className="w-2.5 h-2.5" />
                        <span className="hidden xl:inline">{meta.label}</span>
                      </span>
                    </div>
                    <div className="text-[10px] text-ink-muted truncate">{st.statusDetail}</div>
                  </Link>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
