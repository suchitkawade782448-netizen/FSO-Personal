'use client';

import React, { createContext, useCallback, useContext, useEffect, useSyncExternalStore } from 'react';
import type { AgentActionLink } from '@/lib/aiAgent';
import { todayISO } from '@/lib/db';
import type { DocBuilderInput, DocTemplateType } from '@/lib/docPreviewModel';
import type { LegalCaseRecord, SampleType } from '@/lib/types';

export interface AgentChatTurn {
  id: string;
  role: 'user' | 'agent';
  text: string;
  links?: AgentActionLink[];
}

export type FbosFilterTab =
  | 'all'
  | 'action_due'
  | 'clean_closed'
  | 'notice_sent'
  | 'answers_received'
  | 'none'
  | 'closed';
export type ReportsTab = 'analytics' | 'register' | 'mis' | 'backup' | 'guide';

export interface WorkspaceDrafts {
  home: {
    globalQuery: string;
    rightTab: 'alerts' | 'deadlines' | 'charts';
  };
  fbos: {
    selectedShopId: string | null | undefined;
    filterTabOverride: FbosFilterTab | null;
    cabinetTab: 'files' | 'visits' | 'upload';
    search: string;
    addModalOpen: boolean;
    editingShopId: string | null;
    newShop: {
      shopName: string;
      ownerName: string;
      fssaiNo: string;
      phone: string;
      wardArea: string;
      address: string;
      category: string;
    };
  };
  documents: {
    docSection: 'fso' | 'fbo';
    selectedShopId: string;
    selectedSampleId: string;
    studioStep: 1 | 2 | 3;
    form: DocBuilderInput;
  };
  samples: {
    modalOpen: boolean;
    editingSampleId: string | null;
    shopId: string;
    sampleType: SampleType;
    sampleCode: string;
    foodItem: string;
    quantityText: string;
    retailCostRs: string;
    sampleDate: string;
  };
  cases: {
    modalOpen: boolean;
    shopId: string;
    sampleId: string;
    caseType: LegalCaseRecord['caseType'];
    caseNumber: string;
    nextHearingDate: string;
    sec77LimitDate: string;
    notes: string;
  };
  agent: {
    chatInput: string;
    messages: AgentChatTurn[];
    draftShopId: string;
    draftDocType: DocTemplateType;
    draftLang: 'en' | 'mr' | 'bilingual';
    roughNotes: string;
    voiceLang: 'mr-IN' | 'en-IN';
    finalDraft: string;
  };
  reports: {
    tabOverride: ReportsTab | null;
    selectedMonth: string;
    guideMode: 'samples' | 'penalties';
    guideSearch: string;
    clientIdDraft: string | null;
    registerOfficer: string;
    registerStage: string;
    registerSearch: string;
  };
}

const SESSION_STORAGE_KEY = 'fso_workspace_drafts_v1';

export function createInitialWorkspaceDrafts(): WorkspaceDrafts {
  const today = todayISO();
  return {
    home: {
      globalQuery: '',
      rightTab: 'alerts',
    },
    fbos: {
      selectedShopId: undefined,
      filterTabOverride: null,
      cabinetTab: 'files',
      search: '',
      addModalOpen: false,
      editingShopId: null,
      newShop: {
        shopName: '',
        ownerName: '',
        fssaiNo: '',
        phone: '',
        wardArea: '',
        address: '',
        category: 'General',
      },
    },
    documents: {
      docSection: 'fso',
      selectedShopId: '',
      selectedSampleId: '',
      studioStep: 1,
      form: {
        docType: 'non_compliance',
        docDate: today,
        refNo: '',
        defectsText: '',
        notesText: '',
        daysGiven: 14,
        sampleCode: '',
        foodItem: '',
        sampleQty: '',
        retailCostRs: '',
        preservativeAdded: '',
        sealImpressionNo: '',
        pancha1: '',
        pancha2: '',
        seizedItemsText: '',
        seizureAction: 'seized_custody',
      },
    },
    samples: {
      modalOpen: false,
      editingSampleId: null,
      shopId: '',
      sampleType: 'statutory',
      sampleCode: '',
      foodItem: '',
      quantityText: '',
      retailCostRs: '',
      sampleDate: today,
    },
    cases: {
      modalOpen: false,
      shopId: '',
      sampleId: '',
      caseType: 'ao_sec68',
      caseNumber: '',
      nextHearingDate: '',
      sec77LimitDate: '',
      notes: '',
    },
    agent: {
      chatInput: '',
      messages: [
        {
          id: 'welcome',
          role: 'agent',
          text: 'Hello! I am your on-device FSO AI Agent. Ask me about Notice Answers, pending samples, shop files, or speak/type rough notes below to draft a Panchnama or Sec 32 Notice.',
        },
      ],
      draftShopId: '',
      draftDocType: 'panchnama',
      draftLang: 'bilingual',
      roughNotes: '',
      voiceLang: 'mr-IN',
      finalDraft: '',
    },
    reports: {
      tabOverride: null,
      selectedMonth: today.slice(0, 7),
      guideMode: 'samples',
      guideSearch: '',
      clientIdDraft: null,
      registerOfficer: 'my',
      registerStage: 'all_pending',
      registerSearch: '',
    },
  };
}

const SERVER_SNAPSHOT = createInitialWorkspaceDrafts();
let storeState: WorkspaceDrafts = createInitialWorkspaceDrafts();
let didHydrateSession = false;
const listeners = new Set<() => void>();

function notifyListeners() {
  for (const fn of listeners) fn();
}

let persistTimer: number | null = null;
let idlePersistHandle: number | null = null;

function writeSessionNow(next: WorkspaceDrafts) {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota restrictions cleanly
  }
}

function persistToSession(next: WorkspaceDrafts) {
  if (typeof window === 'undefined') return;
  if (persistTimer !== null) {
    window.clearTimeout(persistTimer);
  }
  if (idlePersistHandle !== null) {
    const cancelIdle = (window as unknown as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback;
    cancelIdle?.(idlePersistHandle);
    idlePersistHandle = null;
  }
  persistTimer = window.setTimeout(() => {
    persistTimer = null;
    const reqIdle = (window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    }).requestIdleCallback;
    if (typeof reqIdle === 'function') {
      idlePersistHandle = reqIdle(() => {
        idlePersistHandle = null;
        writeSessionNow(storeState);
      }, { timeout: 600 });
    } else {
      writeSessionNow(storeState);
    }
  }, 350);
  void next;
}

function flushSessionDrafts() {
  if (typeof window === 'undefined') return;
  if (idlePersistHandle !== null) {
    const cancelIdle = (window as unknown as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback;
    cancelIdle?.(idlePersistHandle);
    idlePersistHandle = null;
  }
  if (persistTimer !== null) {
    window.clearTimeout(persistTimer);
    persistTimer = null;
    writeSessionNow(storeState);
  }
}

function hydrateFromSession() {
  if (didHydrateSession || typeof window === 'undefined') return;
  didHydrateSession = true;
  try {
    const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Partial<WorkspaceDrafts>;
    const base = createInitialWorkspaceDrafts();
    storeState = {
      home: { ...base.home, ...parsed.home },
      fbos: {
        ...base.fbos,
        ...parsed.fbos,
        newShop: { ...base.fbos.newShop, ...parsed.fbos?.newShop },
      },
      documents: {
        ...base.documents,
        ...parsed.documents,
        form: { ...base.documents.form, ...parsed.documents?.form },
      },
      samples: { ...base.samples, ...parsed.samples },
      cases: { ...base.cases, ...parsed.cases },
      agent: {
        ...base.agent,
        ...parsed.agent,
        messages:
          Array.isArray(parsed.agent?.messages) && parsed.agent.messages.length > 0
            ? parsed.agent.messages
            : base.agent.messages,
      },
      reports: { ...base.reports, ...parsed.reports },
    };
    notifyListeners();
  } catch {
    // Ignore malformed JSON in sessionStorage
  }
}

function subscribeWorkspaceStore(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function getWorkspaceSnapshot(): WorkspaceDrafts {
  return storeState;
}

function getWorkspaceServerSnapshot(): WorkspaceDrafts {
  return SERVER_SNAPSHOT;
}

export type SectionDraftUpdater<K extends keyof WorkspaceDrafts> =
  | Partial<WorkspaceDrafts[K]>
  | ((prev: WorkspaceDrafts[K]) => WorkspaceDrafts[K]);

export function setSectionDraft<K extends keyof WorkspaceDrafts>(
  section: K,
  updater: SectionDraftUpdater<K>
): void {
  const prevSection = storeState[section];
  const nextSection =
    typeof updater === 'function'
      ? (updater as (prev: WorkspaceDrafts[K]) => WorkspaceDrafts[K])(prevSection)
      : { ...prevSection, ...updater };

  storeState = {
    ...storeState,
    [section]: nextSection,
  };
  persistToSession(storeState);
  notifyListeners();
}

export function resetSectionDraft<K extends keyof WorkspaceDrafts>(section: K): void {
  const fresh = createInitialWorkspaceDrafts();
  storeState = {
    ...storeState,
    [section]: fresh[section],
  };
  persistToSession(storeState);
  notifyListeners();
}

interface WorkspaceContextValue {
  updateSection: typeof setSectionDraft;
  resetSection: typeof resetSectionDraft;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    queueMicrotask(() => {
      hydrateFromSession();
    });
    const onFlush = () => flushSessionDrafts();
    window.addEventListener('pagehide', onFlush);
    return () => {
      window.removeEventListener('pagehide', onFlush);
      flushSessionDrafts();
    };
  }, []);

  const updateSection = useCallback(
    <K extends keyof WorkspaceDrafts>(section: K, updater: SectionDraftUpdater<K>) => {
      setSectionDraft(section, updater);
    },
    []
  );

  const resetSection = useCallback(<K extends keyof WorkspaceDrafts>(section: K) => {
    resetSectionDraft(section);
  }, []);

  const ctxValue = React.useMemo(
    () => ({ updateSection, resetSection }),
    [updateSection, resetSection]
  );

  return (
    <WorkspaceContext.Provider value={ctxValue}>
      {children}
    </WorkspaceContext.Provider>
  );
}

/**
 * Legacy full-drafts hook retained for backward compatibility.
 * Prefer `useWorkspaceSection(section)` so edits in one tab never re-render others.
 */
export function useWorkspaceDrafts(): WorkspaceContextValue & { drafts: WorkspaceDrafts } {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error('useWorkspaceDrafts must be used inside <WorkspaceProvider>.');
  }
  const drafts = useSyncExternalStore(
    subscribeWorkspaceStore,
    getWorkspaceSnapshot,
    getWorkspaceServerSnapshot
  );
  return { ...ctx, drafts };
}

/**
 * Granular section subscription: only re-renders when `storeState[section]` changes.
 */
export function useWorkspaceSection<K extends keyof WorkspaceDrafts>(section: K): {
  draft: WorkspaceDrafts[K];
  update: (updater: SectionDraftUpdater<K>) => void;
  reset: () => void;
} {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error('useWorkspaceSection must be used inside <WorkspaceProvider>.');
  }
  const draft = useSyncExternalStore(
    subscribeWorkspaceStore,
    () => storeState[section],
    () => SERVER_SNAPSHOT[section]
  );
  const update = useCallback(
    (updater: SectionDraftUpdater<K>) => ctx.updateSection(section, updater),
    [ctx, section]
  );
  const reset = useCallback(() => ctx.resetSection(section), [ctx, section]);
  return { draft, update, reset };
}

let cachedGuidanceSignature = '';
let cachedGuidanceDrafts: WorkspaceDrafts = SERVER_SNAPSHOT;

function getGuidanceDraftsSnapshot(): WorkspaceDrafts {
  const d = storeState;
  const sig = [
    d.home.globalQuery.trim().length > 0 ? 1 : 0,
    d.fbos.selectedShopId || '',
    d.fbos.addModalOpen && (d.fbos.newShop.shopName.trim() || d.fbos.newShop.fssaiNo.trim()) ? 1 : 0,
    d.documents.studioStep,
    d.documents.form.docType,
    d.documents.form.defectsText.trim() ||
    d.documents.form.notesText.trim() ||
    d.documents.form.seizedItemsText.trim() ||
    d.documents.form.sampleCode.trim()
      ? 1
      : 0,
    d.samples.modalOpen && (d.samples.foodItem.trim() || d.samples.sampleCode.trim()) ? 1 : 0,
    d.cases.modalOpen && d.cases.notes.trim() ? 1 : 0,
    d.agent.roughNotes.trim() || d.agent.finalDraft.trim() ? 1 : 0,
    d.agent.messages.some((m) => m.role === 'user') ? 1 : 0,
  ].join('|');

  if (sig !== cachedGuidanceSignature) {
    cachedGuidanceSignature = sig;
    cachedGuidanceDrafts = d;
  }
  return cachedGuidanceDrafts;
}

/**
 * Stabilized snapshot for navigation/guidance indicators.
 * Prevents AppShell/TopNavBar re-renders during keystrokes when workflow status flags don't change.
 */
export function useGuidanceDraftsSnapshot(): WorkspaceDrafts {
  return useSyncExternalStore(
    subscribeWorkspaceStore,
    getGuidanceDraftsSnapshot,
    getWorkspaceServerSnapshot
  );
}
