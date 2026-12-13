'use client';

import React, { createContext, useContext, useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db';
import { collectDueAlertsForNotification, getMobileNotifyPrefsServerSnapshot, getMobileNotifyPrefsSnapshot, subscribeMobileNotifyPrefs } from '@/lib/mobileNotifications';
import { collectKnownOfficerNames } from '@/lib/registerSync';
import type {
  CustomTemplate,
  FboShop,
  InspectionRecord,
  LegalCaseRecord,
  OfficerProfile,
  SampleRecord,
  StoredFile,
} from '@/lib/types';

export interface FsoDataContextValue {
  ready: boolean;
  profile: OfficerProfile | undefined;
  shops: FboShop[];
  files: StoredFile[];
  inspections: InspectionRecord[];
  samples: SampleRecord[];
  cases: LegalCaseRecord[];
  templates: CustomTemplate[];
  shopMap: Map<string, FboShop>;
  filesByShop: Map<string, StoredFile[]>;
  inspectionsByShop: Map<string, InspectionRecord[]>;
  samplesByShop: Map<string, SampleRecord[]>;
  inboxFiles: StoredFile[];
  myOfficerName: string;
  knownOfficers: string[];
  totalFileBytes: number;
  dueAlertCount: number;
}

const FsoDataContext = createContext<FsoDataContextValue | null>(null);

const EMPTY_SHOPS: FboShop[] = [];
const EMPTY_FILES: StoredFile[] = [];
const EMPTY_INSPECTIONS: InspectionRecord[] = [];
const EMPTY_SAMPLES: SampleRecord[] = [];
const EMPTY_CASES: LegalCaseRecord[] = [];
const EMPTY_TEMPLATES: CustomTemplate[] = [];

/**
 * Single app-wide Dexie IndexedDB live store & index cache.
 * Keeps data warm across all tab transitions so switching routes executes
 * synchronously without redundant full-table Blob deserialization or blank flicker.
 */
export function FsoDataProvider({ children }: { children: React.ReactNode }) {
  const profileQuery = useLiveQuery(() => db.profile.get('default'), []);
  const shopsQuery = useLiveQuery(() => db.shops.orderBy('shopName').toArray(), []);
  const filesQuery = useLiveQuery(() => db.files.orderBy('createdAt').reverse().toArray(), []);
  const inspectionsQuery = useLiveQuery(() => db.inspections.orderBy('createdAt').reverse().toArray(), []);
  const samplesQuery = useLiveQuery(() => db.samples.orderBy('createdAt').reverse().toArray(), []);
  const casesQuery = useLiveQuery(() => db.cases.orderBy('createdAt').reverse().toArray(), []);
  const templatesQuery = useLiveQuery(() => db.templates.toArray(), []);

  const notifyPrefs = React.useSyncExternalStore(
    subscribeMobileNotifyPrefs,
    getMobileNotifyPrefsSnapshot,
    getMobileNotifyPrefsServerSnapshot
  );

  const ready =
    shopsQuery !== undefined &&
    filesQuery !== undefined &&
    inspectionsQuery !== undefined &&
    samplesQuery !== undefined &&
    casesQuery !== undefined;

  const shops = shopsQuery ?? EMPTY_SHOPS;
  const files = filesQuery ?? EMPTY_FILES;
  const inspections = inspectionsQuery ?? EMPTY_INSPECTIONS;
  const samples = samplesQuery ?? EMPTY_SAMPLES;
  const cases = casesQuery ?? EMPTY_CASES;
  const templates = templatesQuery ?? EMPTY_TEMPLATES;

  const shopMap = useMemo(() => {
    const map = new Map<string, FboShop>();
    for (const s of shops) map.set(s.id, s);
    return map;
  }, [shops]);

  const filesByShop = useMemo(() => {
    const map = new Map<string, StoredFile[]>();
    for (const f of files) {
      if (!f.shopId) continue;
      let arr = map.get(f.shopId);
      if (!arr) {
        arr = [];
        map.set(f.shopId, arr);
      }
      arr.push(f);
    }
    return map;
  }, [files]);

  const inspectionsByShop = useMemo(() => {
    const map = new Map<string, InspectionRecord[]>();
    for (const ins of inspections) {
      let arr = map.get(ins.shopId);
      if (!arr) {
        arr = [];
        map.set(ins.shopId, arr);
      }
      arr.push(ins);
    }
    return map;
  }, [inspections]);

  const samplesByShop = useMemo(() => {
    const map = new Map<string, SampleRecord[]>();
    for (const smp of samples) {
      let arr = map.get(smp.shopId);
      if (!arr) {
        arr = [];
        map.set(smp.shopId, arr);
      }
      arr.push(smp);
    }
    return map;
  }, [samples]);

  const inboxFiles = useMemo(
    () =>
      files.filter(
        (f) => f.linkedEntityType === 'inbox' || (!f.shopId && f.linkedEntityType !== 'general')
      ),
    [files]
  );

  const myOfficerName = (profileQuery?.registerFsoName || profileQuery?.name || '').trim();

  const knownOfficers = useMemo(
    () => collectKnownOfficerNames(shops, inspections, myOfficerName),
    [shops, inspections, myOfficerName]
  );

  const totalFileBytes = useMemo(
    () => files.reduce((sum, f) => sum + (f.sizeBytes || 0), 0),
    [files]
  );

  const dueAlertCount = useMemo(
    () =>
      collectDueAlertsForNotification({
        shops,
        inspections,
        samples,
        cases,
        activeOfficerName: profileQuery?.registerFsoName,
        includeAllOfficers: notifyPrefs.includeAllZoneAlerts,
      }).length,
    [shops, inspections, samples, cases, profileQuery?.registerFsoName, notifyPrefs.includeAllZoneAlerts]
  );

  const value = useMemo<FsoDataContextValue>(
    () => ({
      ready,
      profile: profileQuery,
      shops,
      files,
      inspections,
      samples,
      cases,
      templates,
      shopMap,
      filesByShop,
      inspectionsByShop,
      samplesByShop,
      inboxFiles,
      myOfficerName,
      knownOfficers,
      totalFileBytes,
      dueAlertCount,
    }),
    [
      ready,
      profileQuery,
      shops,
      files,
      inspections,
      samples,
      cases,
      templates,
      shopMap,
      filesByShop,
      inspectionsByShop,
      samplesByShop,
      inboxFiles,
      myOfficerName,
      knownOfficers,
      totalFileBytes,
      dueAlertCount,
    ]
  );

  return <FsoDataContext.Provider value={value}>{children}</FsoDataContext.Provider>;
}

export function useFsoData(): FsoDataContextValue {
  const ctx = useContext(FsoDataContext);
  if (!ctx) {
    throw new Error('useFsoData must be used inside FsoDataProvider / AppShell');
  }
  return ctx;
}
