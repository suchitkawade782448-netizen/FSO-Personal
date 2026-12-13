'use client';

import React, { createContext, useCallback, useContext, useEffect, useSyncExternalStore } from 'react';
import type { AgentActionLink } from '@/lib/aiAgent';
import { todayISO } from '@/lib/db';
import type { DocBuilderInput, DocTemplateType } from '@/lib/docxEngine';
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

function persistToSession(next: WorkspaceDrafts) {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota restrictions cleanly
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
  drafts: WorkspaceDrafts;
  updateSection: typeof setSectionDraft;
  resetSection: typeof resetSectionDraft;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const drafts = useSyncExternalStore(
    subscribeWorkspaceStore,
    getWorkspaceSnapshot,
    getWorkspaceServerSnapshot
  );

  useEffect(() => {
    queueMicrotask(() => {
      hydrateFromSession();
    });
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

  return (
    <WorkspaceContext.Provider value={{ drafts, updateSection, resetSection }}>
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspaceDrafts(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error('useWorkspaceDrafts must be used inside <WorkspaceProvider>.');
  }
  return ctx;
}
