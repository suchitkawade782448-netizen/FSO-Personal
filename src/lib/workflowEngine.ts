import type { WorkspaceDrafts } from '@/context/WorkspaceContext';
import { daysDiffFromToday } from './db';
import type { DriveSyncState } from './googleDriveSync';
import type {
  FboShop,
  InspectionRecord,
  LegalCaseRecord,
  OfficerProfile,
  SampleRecord,
  StoredFileMeta,
} from './types';

export type WorkflowStageState = 'not_started' | 'in_progress' | 'completed' | 'needs_attention';

export interface WorkflowStageSummary {
  href: string;
  shortTitle: string;
  label: string;
  state: WorkflowStageState;
  badgeText?: string;
  statusDetail: string;
}

export interface WorkflowResumeItem {
  id: string;
  label: string;
  detail: string;
  href: string;
}

export interface WorkflowGuidanceModel {
  stages: WorkflowStageSummary[];
  counts: {
    completed: number;
    inProgress: number;
    needsAttention: number;
    notStarted: number;
    total: number;
    progressPercent: number;
  };
  current: {
    href: string;
    label: string;
    state: WorkflowStageState;
    activitySummary: string;
    contextualInstruction: string;
  };
  nextRecommendation: {
    title: string;
    reason: string;
    actionLabel: string;
    href: string;
    priority: 'urgent' | 'recommended' | 'maintenance';
  };
  resumeDrafts: WorkflowResumeItem[];
  quickLinks: { label: string; href: string }[];
}

export interface WorkflowComputeInput {
  pathname: string;
  shops: FboShop[];
  files: StoredFileMeta[];
  inspections: InspectionRecord[];
  samples: SampleRecord[];
  cases: LegalCaseRecord[];
  profile?: OfficerProfile;
  driveState: DriveSyncState;
  drafts: WorkspaceDrafts;
  nowMs?: number;
}

const FORMAL_DOC_CATEGORIES = new Set([
  'notice_sec32',
  'panchnama',
  'form_va',
  'form_vi',
  'seizure_memo',
]);

function normalizeSectionPath(pathname: string): string {
  if (pathname === '/') return '/';
  const roots = ['/fbos', '/documents', '/samples', '/cases', '/agent', '/reports'];
  for (const r of roots) {
    if (pathname.startsWith(r)) return r;
  }
  return '/';
}

/**
 * Computes real workflow stage statuses and context-aware guidance strictly from
 * live IndexedDB records, Drive backup status, and unfinished session drafts.
 */
export function computeWorkflowGuidance(input: WorkflowComputeInput): WorkflowGuidanceModel {
  const activeRoute = normalizeSectionPath(input.pathname);
  const { shops, files, inspections, samples, cases, profile, driveState, drafts } = input;

  // Derived real domain metrics
  const inboxFiles = files.filter((f) => f.linkedEntityType === 'inbox' || (!f.shopId && f.linkedEntityType !== 'general'));
  const urgentVisitAlerts = inspections.filter(
    (ins) =>
      ins.outcome === 'notice_sec32' &&
      !ins.reinspectionCompletedDate &&
      (Boolean(ins.answersReceivedDate) || (daysDiffFromToday(ins.noticeDueDate) ?? 1) <= 0)
  );
  const answersReadyShops = shops.filter((s) => s.noticeStatus === 'answers_received');
  const waitingNoticeShops = shops.filter(
    (s) => s.noticeStatus === 'notice_sent' || s.noticeStatus === 'overdue'
  );
  const overdueShops = shops.filter((s) => s.noticeStatus === 'overdue');

  const formalFiles = files.filter((f) => FORMAL_DOC_CATEGORIES.has(f.docCategory));
  const shopIdsWithFormalNotice = new Set(
    formalFiles.filter((f) => f.shopId && f.docCategory === 'notice_sec32').map((f) => f.shopId!)
  );
  const noticeShopsNeedingFormalDoc = waitingNoticeShops.filter((s) => !shopIdsWithFormalNotice.has(s.id));

  const caseBySampleId = new Set(cases.filter((c) => c.sampleId).map((c) => c.sampleId!));
  const failedSamplesWithoutCase = samples.filter(
    (s) =>
      (s.status === 'substandard' || s.status === 'misbranded' || s.status === 'unsafe') &&
      !caseBySampleId.has(s.id)
  );
  const urgentDispatchSamples = samples.filter(
    (s) => s.status === 'lifted' && (daysDiffFromToday(s.dispatchDueDate) ?? 1) <= 0
  );
  const activeSamples = samples.filter(
    (s) => s.status === 'lifted' || s.status === 'dispatched' || s.status === 'lab_received'
  );

  const urgentCases = cases.filter((c) => {
    if (c.status === 'closed') return false;
    const hDiff = daysDiffFromToday(c.nextHearingDate);
    const sDiff = daysDiffFromToday(c.sec77LimitDate);
    return (
      c.status === 'do_sanction_pending' ||
      (hDiff !== null && hDiff <= 3) ||
      (sDiff !== null && sDiff <= 60)
    );
  });
  const openCases = cases.filter((c) => c.status !== 'closed');

  const hasDocDraft = Boolean(
    drafts.documents.form.defectsText.trim() ||
      drafts.documents.form.notesText.trim() ||
      drafts.documents.form.seizedItemsText.trim() ||
      drafts.documents.form.sampleCode.trim()
  );
  const hasShopModalDraft = Boolean(
    drafts.fbos.addModalOpen &&
      (drafts.fbos.newShop.shopName.trim() || drafts.fbos.newShop.fssaiNo.trim())
  );
  const hasSampleModalDraft = Boolean(
    drafts.samples.modalOpen && (drafts.samples.foodItem.trim() || drafts.samples.sampleCode.trim())
  );
  const hasCaseModalDraft = Boolean(drafts.cases.modalOpen && drafts.cases.notes.trim());
  const hasAgentDraft = Boolean(
    drafts.agent.roughNotes.trim() || drafts.agent.finalDraft.trim()
  );
  const hasAgentConversation = drafts.agent.messages.some((m) => m.role === 'user');

  const lastBackupDaysAgo =
    profile?.lastBackupAt && typeof input.nowMs === 'number' && input.nowMs > 0
      ? Math.floor((input.nowMs - profile.lastBackupAt) / 86400000)
      : null;
  const backupNeedsAttention =
    files.length > 0 &&
    (driveState.status === 'token_expired' ||
      (!driveState.hasValidToken && (lastBackupDaysAgo === null || lastBackupDaysAgo >= 7)));

  // 1. Today's Radar & Upload ('/')
  const todayState: WorkflowStageState =
    urgentVisitAlerts.length > 0 || inboxFiles.length > 0
      ? 'needs_attention'
      : files.length > 0 || inspections.length > 0
      ? 'completed'
      : drafts.home.globalQuery.trim().length > 0
      ? 'in_progress'
      : 'not_started';

  // 2. Shop Folders ('/fbos')
  const fbosState: WorkflowStageState =
    answersReadyShops.length > 0 || overdueShops.length > 0
      ? 'needs_attention'
      : waitingNoticeShops.length > 0 || hasShopModalDraft
      ? 'in_progress'
      : shops.length > 0
      ? 'completed'
      : 'not_started';

  // 3. Notices & Forms ('/documents')
  const docsState: WorkflowStageState = hasDocDraft
    ? 'in_progress'
    : noticeShopsNeedingFormalDoc.length > 0
    ? 'needs_attention'
    : formalFiles.length > 0
    ? 'completed'
    : 'not_started';

  // 4. Food Samples ('/samples')
  const samplesState: WorkflowStageState =
    failedSamplesWithoutCase.length > 0 || urgentDispatchSamples.length > 0
      ? 'needs_attention'
      : activeSamples.length > 0 || hasSampleModalDraft
      ? 'in_progress'
      : samples.length > 0
      ? 'completed'
      : 'not_started';

  // 5. Court & AO Cases ('/cases')
  const casesState: WorkflowStageState =
    urgentCases.length > 0
      ? 'needs_attention'
      : openCases.length > 0 || hasCaseModalDraft
      ? 'in_progress'
      : cases.length > 0
      ? 'completed'
      : 'not_started';

  // 6. Smart AI Assistant ('/agent')
  const agentState: WorkflowStageState = hasAgentDraft
    ? 'in_progress'
    : hasAgentConversation
    ? 'completed'
    : 'not_started';

  // 7. Excel & Google Drive ('/reports')
  const reportsState: WorkflowStageState = backupNeedsAttention
    ? 'needs_attention'
    : driveState.status === 'syncing'
    ? 'in_progress'
    : driveState.status === 'synced' ||
      driveState.hasValidToken ||
      (lastBackupDaysAgo !== null && lastBackupDaysAgo < 7)
    ? 'completed'
    : files.length > 0
    ? 'in_progress'
    : 'not_started';

  const stages: WorkflowStageSummary[] = [
    {
      href: '/',
      shortTitle: 'Today',
      label: "Today's Work & Upload",
      state: todayState,
      badgeText:
        urgentVisitAlerts.length + inboxFiles.length > 0
          ? String(urgentVisitAlerts.length + inboxFiles.length)
          : undefined,
      statusDetail:
        urgentVisitAlerts.length > 0
          ? `${urgentVisitAlerts.length} visit(s) due`
          : inboxFiles.length > 0
          ? `${inboxFiles.length} file(s) in Inbox`
          : files.length > 0
          ? `${files.length} file(s) filed`
          : 'No uploads yet',
    },
    {
      href: '/fbos',
      shortTitle: 'Shops',
      label: 'Shop Folders',
      state: fbosState,
      badgeText: answersReadyShops.length > 0 ? String(answersReadyShops.length) : undefined,
      statusDetail:
        answersReadyShops.length > 0
          ? `${answersReadyShops.length} replied — re-visit`
          : shops.length > 0
          ? `${shops.length} shop folder(s)`
          : 'No shops added',
    },
    {
      href: '/documents',
      shortTitle: 'Forms',
      label: 'Make Notice / Form',
      state: docsState,
      statusDetail: hasDocDraft
        ? 'Draft in progress'
        : noticeShopsNeedingFormalDoc.length > 0
        ? `${noticeShopsNeedingFormalDoc.length} shop(s) need notice`
        : formalFiles.length > 0
        ? `${formalFiles.length} document(s) saved`
        : 'Ready to draft notices',
    },
    {
      href: '/samples',
      shortTitle: 'Samples',
      label: 'Food Samples',
      state: samplesState,
      badgeText:
        failedSamplesWithoutCase.length + urgentDispatchSamples.length > 0
          ? String(failedSamplesWithoutCase.length + urgentDispatchSamples.length)
          : undefined,
      statusDetail:
        failedSamplesWithoutCase.length > 0
          ? `${failedSamplesWithoutCase.length} failed sample needs case`
          : urgentDispatchSamples.length > 0
          ? `${urgentDispatchSamples.length} sample dispatch due`
          : activeSamples.length > 0
          ? `${activeSamples.length} active sample(s)`
          : samples.length > 0
          ? `${samples.length} sample(s) complete`
          : 'No samples logged',
    },
    {
      href: '/cases',
      shortTitle: 'Cases',
      label: 'Court & AO Cases',
      state: casesState,
      badgeText: urgentCases.length > 0 ? String(urgentCases.length) : undefined,
      statusDetail:
        urgentCases.length > 0
          ? `${urgentCases.length} case(s) need attention`
          : openCases.length > 0
          ? `${openCases.length} active case(s)`
          : cases.length > 0
          ? 'All cases closed'
          : 'No active cases',
    },
    {
      href: '/agent',
      shortTitle: 'Helper',
      label: 'Smart Assistant',
      state: agentState,
      statusDetail: hasAgentDraft
        ? 'Rough notes ready'
        : hasAgentConversation
        ? 'Assistant active'
        : 'Optional voice & Q&A',
    },
    {
      href: '/reports',
      shortTitle: 'Backup',
      label: 'Excel & Google Drive',
      state: reportsState,
      statusDetail: backupNeedsAttention
        ? 'Backup overdue'
        : driveState.hasValidToken
        ? 'Drive connected'
        : files.length > 0
        ? 'Ready to export'
        : 'Waiting for records',
    },
  ];

  const completed = stages.filter((s) => s.state === 'completed').length;
  const inProgress = stages.filter((s) => s.state === 'in_progress').length;
  const needsAttention = stages.filter((s) => s.state === 'needs_attention').length;
  const notStarted = stages.filter((s) => s.state === 'not_started').length;
  // Real completion score: weighted strictly on actual records completed vs active stages
  const activeBaseline = Math.max(1, completed + inProgress + needsAttention);
  const progressPercent =
    completed === 0 && inProgress === 0 && needsAttention === 0
      ? 0
      : Math.round(((completed + inProgress * 0.5) / stages.length) * 100);

  // Unfinished work shortcuts outside active route
  const resumeDrafts: WorkflowResumeItem[] = [];
  if (hasDocDraft && activeRoute !== '/documents') {
    resumeDrafts.push({
      id: 'resume-doc',
      label: 'Resume Notice Draft',
      detail: 'Unfinished mistakes/notes preserved on Notices page',
      href: '/documents',
    });
  }
  if (hasAgentDraft && activeRoute !== '/agent') {
    resumeDrafts.push({
      id: 'resume-agent',
      label: 'Resume Voice / Notes Draft',
      detail: 'Rough notes preserved in Smart Assistant',
      href: '/agent',
    });
  }
  if (hasShopModalDraft && activeRoute !== '/fbos') {
    resumeDrafts.push({
      id: 'resume-shop',
      label: 'Resume New Shop Entry',
      detail: drafts.fbos.newShop.shopName || 'Unsaved shop form preserved',
      href: '/fbos',
    });
  }
  if (hasSampleModalDraft && activeRoute !== '/samples') {
    resumeDrafts.push({
      id: 'resume-sample',
      label: 'Resume Sample Entry',
      detail: drafts.samples.foodItem || 'Unsaved sample form preserved',
      href: '/samples',
    });
  }
  if (hasCaseModalDraft && activeRoute !== '/cases') {
    resumeDrafts.push({
      id: 'resume-case',
      label: 'Resume Case Entry',
      detail: 'Unsaved Court / AO case notes preserved',
      href: '/cases',
    });
  }

  const currentStage = stages.find((s) => s.href === activeRoute) || stages[0];

  // Context-aware Current Activity & Next Recommended Action
  let activitySummary = currentStage.statusDetail;
  let contextualInstruction =
    'Explore freely across any tab — your unfinished forms, searches, and filters stay saved.';

  if (activeRoute === '/') {
    if (shops.length === 0) {
      activitySummary = 'Getting Started — Vault Ready';
      contextualInstruction =
        'Add or import FBO shops first (or tap Load Demo Data below), or upload any portal PDF to auto-read its shop details.';
    } else if (urgentVisitAlerts.length > 0) {
      activitySummary = `${urgentVisitAlerts.length} urgent re-inspection(s) waiting today`;
      contextualInstruction =
        'Review urgent replies on the right panel or upload spot inspection photos/PDFs on the left.';
    } else {
      activitySummary = `${shops.length} shops · ${files.length} files tracked`;
      contextualInstruction =
        'Upload new field documents on the left, or jump to Shop Folders, Notices, or Monthly MIS.';
    }
  } else if (activeRoute === '/fbos') {
    activitySummary =
      shops.length === 0
        ? 'No Shop Folders Yet'
        : `${shops.length} shop(s) · ${answersReadyShops.length} need re-visit`;
    contextualInstruction =
      shops.length === 0
        ? 'Tap Add Shop or Import FoSCoS Excel/CSV so all PDFs, Notices, and Answers auto-group by shop.'
        : 'Select any shop on the left to inspect its timeline, files, or generate its Sec 32 Notice directly.';
  } else if (activeRoute === '/documents') {
    activitySummary = hasDocDraft
      ? `Drafting Step ${drafts.documents.studioStep}/3 (${drafts.documents.form.docType.replace('_', ' ')})`
      : 'Notice & Legal Form Studio';
    contextualInstruction =
      drafts.documents.studioStep === 1
        ? 'Pick the document type and shop, then continue to Step 2 to tick inspection defects.'
        : drafts.documents.studioStep === 2
        ? 'Add defects or sample details, verify the live bilingual A4 preview, then go to Step 3 to print or save.'
        : 'Print Marathi PDF or click Save .docx to Shop Folder so it appears automatically in Google Drive backup.';
  } else if (activeRoute === '/samples') {
    activitySummary =
      samples.length === 0
        ? 'Food Sample Ledger Empty'
        : `${samples.length} sample(s) · ${failedSamplesWithoutCase.length} awaiting AO/Court case`;
    contextualInstruction =
      failedSamplesWithoutCase.length > 0
        ? 'A failed sample (Substandard/Misbranded/Unsafe) is ready — tap Open AO/Court Case on its card.'
        : 'Log lifted food samples to track Next-Day Dispatch, 14-day Lab Report, and Sec 77 1-year filing limits.';
  } else if (activeRoute === '/cases') {
    activitySummary =
      cases.length === 0
        ? 'No Court / AO Cases Logged'
        : `${openCases.length} open case(s) · ${urgentCases.length} priority deadline(s)`;
    contextualInstruction =
      'Update Case/Reg numbers, hearing dates, or export hearing reminders (.ics) to your phone calendar.';
  } else if (activeRoute === '/agent') {
    activitySummary = hasAgentDraft
      ? 'Rough Notes / Draft Active'
      : 'On-Device FSO Helper & Voice Drafter';
    contextualInstruction =
      'Ask offline questions about shops/PDFs on the left, or dictate rough notes on the right to send straight to Notices.';
  } else if (activeRoute === '/reports') {
    activitySummary = backupNeedsAttention
      ? 'Backup Recommended — Protect Vault Files'
      : 'Charts, Improvement Register, MIS & Google Drive';
    contextualInstruction =
      'Switch between Work Charts, Improvement Register, Monthly MIS & PDF, Drive Backup, and Field Guide.';
  }

  // Intelligent Next Recommended Action based on activeRoute + real state
  const nextRecommendation = computeNextRecommendation({
    activeRoute,
    shops,
    filesCount: files.length,
    inboxCount: inboxFiles.length,
    urgentVisitAlertsCount: urgentVisitAlerts.length,
    answersReadyCount: answersReadyShops.length,
    noticeShopsNeedingDocCount: noticeShopsNeedingFormalDoc.length,
    hasDocDraft,
    hasAgentDraft,
    failedSamplesWithoutCaseCount: failedSamplesWithoutCase.length,
    urgentDispatchCount: urgentDispatchSamples.length,
    urgentCasesCount: urgentCases.length,
    backupNeedsAttention,
    selectedFboShopId: drafts.fbos.selectedShopId || shops[0]?.id,
  });

  // Contextual related links (always excluding activeRoute unless deep-linking param)
  const quickLinks = stages
    .filter((s) => s.href !== activeRoute && s.href !== nextRecommendation.href.split('?')[0])
    .sort((a, b) => rankStagePriority(a.state) - rankStagePriority(b.state))
    .slice(0, 2)
    .map((s) => ({ label: s.shortTitle, href: s.href }));

  void activeBaseline;

  return {
    stages,
    counts: {
      completed,
      inProgress,
      needsAttention,
      notStarted,
      total: stages.length,
      progressPercent,
    },
    current: {
      href: activeRoute,
      label: currentStage.label,
      state: currentStage.state,
      activitySummary,
      contextualInstruction,
    },
    nextRecommendation,
    resumeDrafts,
    quickLinks,
  };
}

function rankStagePriority(state: WorkflowStageState): number {
  if (state === 'needs_attention') return 0;
  if (state === 'in_progress') return 1;
  if (state === 'not_started') return 2;
  return 3;
}

function computeNextRecommendation(ctx: {
  activeRoute: string;
  shops: FboShop[];
  filesCount: number;
  inboxCount: number;
  urgentVisitAlertsCount: number;
  answersReadyCount: number;
  noticeShopsNeedingDocCount: number;
  hasDocDraft: boolean;
  hasAgentDraft: boolean;
  failedSamplesWithoutCaseCount: number;
  urgentDispatchCount: number;
  urgentCasesCount: number;
  backupNeedsAttention: boolean;
  selectedFboShopId?: string;
}): WorkflowGuidanceModel['nextRecommendation'] {
  const { activeRoute, shops } = ctx;

  if (shops.length === 0 && activeRoute !== '/fbos') {
    return {
      title: 'Add or Import Your First Shop',
      reason: 'Shops power auto-matching for uploaded PDFs, notices, and follow-up alerts.',
      actionLabel: 'Go to Shop Folders',
      href: '/fbos',
      priority: 'recommended',
    };
  }

  if (activeRoute !== '/cases' && ctx.failedSamplesWithoutCaseCount > 0) {
    return {
      title: `${ctx.failedSamplesWithoutCaseCount} Failed Sample(s) Awaiting Case`,
      reason: 'Substandard / Misbranded / Unsafe lab reports need an AO Sec 68 or Court case within Sec 77 limit.',
      actionLabel: 'Open Food Samples',
      href: activeRoute === '/samples' ? '/cases' : '/samples',
      priority: 'urgent',
    };
  }

  if (activeRoute === '/') {
    if (ctx.answersReadyCount > 0) {
      return {
        title: `${ctx.answersReadyCount} Shop Reply Received — Plan Re-Visit`,
        reason: 'Review FBO compliance answers and attached files directly inside their Shop Folder.',
        actionLabel: 'Open Replies in Shops',
        href: '/fbos?status=answers_received',
        priority: 'urgent',
      };
    }
    if (ctx.urgentVisitAlertsCount > 0) {
      return {
        title: `${ctx.urgentVisitAlertsCount} Urgent Follow-Up Due`,
        reason: 'Open overdue Sec 32 shops to draft escalation or log compliance visit.',
        actionLabel: 'Open Shop Folders',
        href: '/fbos?status=notice_sent',
        priority: 'urgent',
      };
    }
    if (ctx.hasDocDraft) {
      return {
        title: 'Finish Unsaved Notice Draft',
        reason: 'You have an active form draft preserved in Make Notice / Form.',
        actionLabel: 'Resume Notice',
        href: '/documents',
        priority: 'recommended',
      };
    }
    if (ctx.backupNeedsAttention) {
      return {
        title: 'Back Up Vault to Google Drive',
        reason: 'Keep your shop PDFs and inspection evidence synced safely in systematic folders.',
        actionLabel: 'Open Excel & Backup',
        href: '/reports?tab=backup',
        priority: 'maintenance',
      };
    }
    return {
      title: 'Browse All Shop Folders',
      reason: 'Open any shop cabinet to view PDFs, photos, notices, or log a new inspection.',
      actionLabel: 'Open Shop Folders',
      href: '/fbos',
      priority: 'recommended',
    };
  }

  if (activeRoute === '/fbos') {
    if (ctx.noticeShopsNeedingDocCount > 0 || shops.length > 0) {
      const targetHref = ctx.selectedFboShopId
        ? `/documents?shopId=${encodeURIComponent(ctx.selectedFboShopId)}`
        : '/documents';
      return {
        title:
          ctx.noticeShopsNeedingDocCount > 0
            ? `${ctx.noticeShopsNeedingDocCount} Shop(s) Need Official Notice`
            : 'Draft Bilingual Notice / Panchnama',
        reason: 'Auto-fills selected shop FSSAI, owner, and address directly into print-ready forms.',
        actionLabel: 'Create Form for Shop',
        href: targetHref,
        priority: ctx.noticeShopsNeedingDocCount > 0 ? 'urgent' : 'recommended',
      };
    }
    return {
      title: 'Review Today’s Upload & Radar',
      reason: 'Upload portal PDFs or spot photos on the main dashboard once shops are set.',
      actionLabel: 'Go to Today',
      href: '/',
      priority: 'recommended',
    };
  }

  if (activeRoute === '/documents') {
    if (ctx.urgentDispatchCount > 0 || ctx.failedSamplesWithoutCaseCount > 0) {
      return {
        title: 'Check Food Sample Dispatch & Lab Reports',
        reason: 'Samples have strict next-day dispatch and 14-day Food Analyst report deadlines.',
        actionLabel: 'Open Food Samples',
        href: '/samples',
        priority: 'urgent',
      };
    }
    if (ctx.backupNeedsAttention) {
      return {
        title: 'Export MIS & Sync Saved Documents',
        reason: 'Download Monthly MIS Excel or upload generated notices to Google Drive folders.',
        actionLabel: 'Excel & Google Drive',
        href: '/reports?tab=backup',
        priority: 'maintenance',
      };
    }
    return {
      title: 'Verify Files Inside Shop Folders',
      reason: 'View saved .docx/.pdf notices together with photos and FBO replies per shop.',
      actionLabel: 'Open Shop Folders',
      href: ctx.selectedFboShopId ? `/fbos?shopId=${encodeURIComponent(ctx.selectedFboShopId)}` : '/fbos',
      priority: 'recommended',
    };
  }

  if (activeRoute === '/samples') {
    if (ctx.urgentCasesCount > 0 || ctx.failedSamplesWithoutCaseCount > 0) {
      return {
        title: 'Track Hearings & Sec 77 Limits in Cases',
        reason: 'Manage DO sanction status, court dates, and 1-year prosecution limits.',
        actionLabel: 'Go to Court & AO Cases',
        href: '/cases',
        priority: 'urgent',
      };
    }
    return {
      title: 'Prepare Form V-A / Form VI Memos',
      reason: 'Generate print-ready Rule 2.4.1 sampling notices pre-filled with sample codes.',
      actionLabel: 'Make Sampling Form',
      href: '/documents',
      priority: 'recommended',
    };
  }

  if (activeRoute === '/cases') {
    if (ctx.backupNeedsAttention) {
      return {
        title: 'Protect Legal Records in Drive / Encrypted Backup',
        reason: 'Create a tamper-safe encrypted .fsobackup or sync legal folders to Google Drive.',
        actionLabel: 'Open Backup Vault',
        href: '/reports?tab=backup',
        priority: 'urgent',
      };
    }
    return {
      title: 'Check Today’s Inspection Radar',
      reason: 'Verify field follow-ups, sample deadlines, and inbox uploads.',
      actionLabel: 'Return to Today',
      href: '/',
      priority: 'recommended',
    };
  }

  if (activeRoute === '/agent') {
    if (ctx.hasAgentDraft) {
      return {
        title: 'Move Rough Draft Into Formal Paperwork',
        reason: 'Format your dictated notes directly into a printable Sec 32 Notice or Panchnama.',
        actionLabel: 'Open Make Notice / Form',
        href: '/documents',
        priority: 'recommended',
      };
    }
    return {
      title: 'Inspect Flagged Shops Directly',
      reason: 'Browse shop folders and PDFs or log a new compliance visit.',
      actionLabel: 'Open Shop Folders',
      href: '/fbos',
      priority: 'recommended',
    };
  }

  // '/reports'
  if (ctx.urgentVisitAlertsCount > 0 || ctx.inboxCount > 0) {
    return {
      title: 'Handle Pending Field Visits & Inbox',
      reason: 'Complete urgent due inspections and categorize unlinked portal files.',
      actionLabel: 'Go to Today’s Radar',
      href: '/',
      priority: 'urgent',
    };
  }
  return {
    title: 'Continue Day-to-Day Inspections',
    reason: 'Your reports and backups are ready — open Shop Folders or Today’s Radar anytime.',
    actionLabel: 'Open Today’s Work',
    href: '/',
    priority: 'maintenance',
  };
}
