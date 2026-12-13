'use client';

import React, { Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  BarChart3,
  BookOpen,
  Briefcase,
  CheckCircle2,
  ClipboardCheck,
  Cloud,
  CloudOff,
  DatabaseBackup,
  Download,
  FileSpreadsheet,
  FileText,
  FolderGit2,
  FolderTree,
  HardDrive,
  Lock,
  Printer,
  RefreshCw,
  Scale,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import {
  DocumentVaultBars,
  InspectionStatusDonut,
  MonthlyActivityBarChart,
} from '@/components/analytics/FsoCharts';
import FilePreviewModal from '@/components/field/FilePreviewModal';
import ImprovementRegisterPanel from '@/components/field/ImprovementRegisterPanel';
import RegisterImportModal from '@/components/field/RegisterImportModal';
import ModalPortal from '@/components/ui/ModalPortal';
import ThemeSelect, { type ThemeSelectOption } from '@/components/ui/ThemeSelect';
import { useWorkspaceDrafts, type ReportsTab } from '@/context/WorkspaceContext';
import { db, formatBytes, formatDisplayDate, getStorageSummary, todayISO } from '@/lib/db';
import {
  getCachedFssReferenceSync,
  getFssReferenceData,
  type FssMinSampleItem,
  type FssPenaltyItem,
} from '@/lib/referenceCache';
import { parseImprovementRegisterFile, type ParsedImprovementRegisterResult } from '@/lib/registerParser';
import type { DocCategory, StoredFile } from '@/lib/types';
import {
  BackupPasswordError,
  exportEncryptedFsoBackup,
  exportFullMobileBackup,
  exportSystematicFolderZip,
  exportToDeviceFolderPicker,
  isLocalFolderMirrorSupported,
  restoreFullMobileBackup,
} from '@/lib/backupEngine';
import {
  connectGoogleDrive,
  disconnectGoogleDrive,
  getDriveServerSnapshot,
  getDriveStateSnapshot,
  setDriveAutoSyncEnabled,
  setGoogleClientId,
  subscribeDriveState,
  syncVaultToGoogleDrive,
} from '@/lib/googleDriveSync';
import {
  exportChargeHandoverWorkbook,
  exportMonthlyMisWorkbook,
} from '@/lib/excelEngine';

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function formatMonthLabel(ym: string): string {
  const m = ym.match(/^(\d{4})-(\d{2})$/);
  if (!m) return ym;
  const idx = Number(m[2]) - 1;
  return `${MONTH_NAMES[idx] || m[2]} ${m[1]}`;
}

type MinSampleItem = FssMinSampleItem;
type PenaltyItem = FssPenaltyItem;

function ReportsAndBackupInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const paramTab = searchParams.get('tab');
  const initialTab: ReportsTab =
    paramTab === 'register' || paramTab === 'mis' || paramTab === 'backup' || paramTab === 'guide'
      ? paramTab
      : 'analytics';

  const { drafts, updateSection } = useWorkspaceDrafts();
  const profile = useLiveQuery(() => db.profile.get('default'), []);
  const shops = useLiveQuery(() => db.shops.toArray(), [], []);
  const files = useLiveQuery(() => db.files.toArray(), [], []);
  const inspections = useLiveQuery(() => db.inspections.toArray(), [], []);
  const samples = useLiveQuery(() => db.samples.toArray(), [], []);
  const cases = useLiveQuery(() => db.cases.toArray(), [], []);

  const [storageInfo, setStorageInfo] = useState<{ totalFileBytes: number; quotaBytes?: number }>({
    totalFileBytes: 0,
  });
  const [exportingMis, setExportingMis] = useState(false);
  const [exportingHandover, setExportingHandover] = useState(false);
  const [pendingRegisterImport, setPendingRegisterImport] = useState<{
    parsed: ParsedImprovementRegisterResult;
    fileName: string;
  } | null>(null);
  const registerUploadRef = useRef<HTMLInputElement>(null);
  const [backingUp, setBackingUp] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [minSamples, setMinSamples] = useState<MinSampleItem[]>(
    () => getCachedFssReferenceSync()?.minSampleQuantities || []
  );
  const [penalties, setPenalties] = useState<PenaltyItem[]>(
    () => getCachedFssReferenceSync()?.fssActPenalties || []
  );
  const [selectedBarGroup, setSelectedBarGroup] = useState<{ label: string; cats: DocCategory[] } | null>(null);
  const [previewFile, setPreviewFile] = useState<StoredFile | null>(null);

  const [passwordModalMode, setPasswordModalMode] = useState<'export' | 'restore' | null>(null);
  const [pendingRestoreFile, setPendingRestoreFile] = useState<File | null>(null);
  const [backupPassword, setBackupPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);

  const { tabOverride, selectedMonth, guideMode, guideSearch, clientIdDraft } = drafts.reports;
  const setTabOverride = (val: ReportsTab | null) => updateSection('reports', { tabOverride: val });
  const setSelectedMonth = (val: string) => updateSection('reports', { selectedMonth: val });
  const setGuideMode = (val: 'samples' | 'penalties') => updateSection('reports', { guideMode: val });
  const setGuideSearch = (val: string) => updateSection('reports', { guideSearch: val });
  const setClientIdDraft = (val: string | null) => updateSection('reports', { clientIdDraft: val });

  const activeTab: ReportsTab = tabOverride ?? initialTab;

  const shopMap = useMemo(() => new Map(shops.map((s) => [s.id, s])), [shops]);
  const barMatchedFiles = useMemo(() => {
    if (!selectedBarGroup) return [];
    return files.filter((f) => selectedBarGroup.cats.includes(f.docCategory));
  }, [files, selectedBarGroup]);

  const monthOptions: ThemeSelectOption[] = useMemo(() => {
    const counts = new Map<string, number>();
    for (const ins of inspections) {
      const ym = ins.visitDate?.slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(ym)) counts.set(ym, (counts.get(ym) || 0) + 1);
    }
    for (const smp of samples) {
      const ym = smp.sampleDate?.slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(ym)) counts.set(ym, (counts.get(ym) || 0) + 1);
    }

    const ymSet = new Set<string>(counts.keys());
    const [baseY, baseM] = todayISO().slice(0, 7).split('-').map(Number);
    if (baseY && baseM) {
      for (let offset = -12; offset <= 12; offset++) {
        const d = new Date(Date.UTC(baseY, baseM - 1 + offset, 1));
        const y = d.getUTCFullYear();
        const m = String(d.getUTCMonth() + 1).padStart(2, '0');
        ymSet.add(`${y}-${m}`);
      }
    }
    if (/^\d{4}-\d{2}$/.test(selectedMonth)) ymSet.add(selectedMonth);

    return Array.from(ymSet)
      .sort((a, b) => b.localeCompare(a))
      .map((ym) => {
        const c = counts.get(ym) || 0;
        return {
          value: ym,
          label: formatMonthLabel(ym),
          badge: c > 0 ? String(c) : undefined,
          badgeTone: c > 0 ? ('brand' as const) : ('default' as const),
        };
      });
  }, [inspections, samples, selectedMonth]);

  const misSummary = useMemo(() => {
    const mIns = inspections.filter((i) => i.visitDate.startsWith(selectedMonth));
    const mSmp = samples.filter((s) => s.sampleDate.startsWith(selectedMonth));
    return {
      monthInspections: mIns,
      monthSamples: mSmp,
      cleanCount: mIns.filter((i) => i.outcome === 'clean').length,
      noticesCount: mIns.filter((i) => i.outcome === 'notice_sec32').length,
      answersCount: mIns.filter((i) => Boolean(i.answersReceivedDate)).length,
      reinspectedCount: mIns.filter((i) => Boolean(i.reinspectionCompletedDate)).length,
      panchnamaCount: mIns.filter((i) => i.outcome === 'panchnama_seizure').length,
      statSamples: mSmp.filter((s) => s.sampleType === 'statutory').length,
      survSamples: mSmp.filter((s) => s.sampleType === 'surveillance').length,
      sampleCostRs: mSmp.reduce((sum, s) => sum + (s.retailCostRs || 0), 0),
      activeCasesCount: cases.filter((c) => c.status !== 'closed').length,
    };
  }, [inspections, samples, cases, selectedMonth]);

  const driveState = useSyncExternalStore(subscribeDriveState, getDriveStateSnapshot, getDriveServerSnapshot);
  const [driveBusy, setDriveBusy] = useState(false);
  const [showDriveSetup, setShowDriveSetup] = useState(false);
  const localMirrorSupported = useSyncExternalStore(() => () => {}, isLocalFolderMirrorSupported, () => false);

  const restoreInputRef = useRef<HTMLInputElement>(null);
  const clientIdInput = clientIdDraft !== null ? clientIdDraft : driveState.clientId;

  useEffect(() => {
    getStorageSummary().then((s) => setStorageInfo({ totalFileBytes: s.totalFileBytes, quotaBytes: s.quotaBytes }));
  }, [files.length, shops.length]);

  useEffect(() => {
    getFssReferenceData().then((data) => {
      if (data.minSampleQuantities.length > 0) setMinSamples(data.minSampleQuantities);
      if (data.fssActPenalties.length > 0) setPenalties(data.fssActPenalties);
    });
  }, []);

  useEffect(() => {
    if (paramTab === 'analytics' || paramTab === 'register' || paramTab === 'mis' || paramTab === 'backup' || paramTab === 'guide') {
      queueMicrotask(() => {
        updateSection('reports', { tabOverride: paramTab });
      });
    }
  }, [paramTab, updateSection]);

  async function handleExportMis() {
    setExportingMis(true);
    setStatusMsg(null);
    try {
      await exportMonthlyMisWorkbook(selectedMonth);
      setStatusMsg(`Generated Monthly MIS Excel workbook for ${selectedMonth}!`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Excel export failed.');
    } finally {
      setExportingMis(false);
    }
  }

  async function handleExportHandover() {
    setExportingHandover(true);
    setStatusMsg(null);
    try {
      await exportChargeHandoverWorkbook();
      setStatusMsg('Generated FSO Transfer Charge Handover Excel pack!');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Handover export failed.');
    } finally {
      setExportingHandover(false);
    }
  }

  async function handleUploadZoneRegister(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setStatusMsg('Reading Zone Improvement Register Excel (streaming mode)...');
    try {
      const parsed = await parseImprovementRegisterFile(file);
      if (!parsed || parsed.rows.length === 0) {
        setStatusMsg('Could not detect Improvement Register columns (FSO Name, Firm Name & Address, Licence No.).');
        return;
      }
      setStatusMsg(null);
      setPendingRegisterImport({ parsed, fileName: file.name });
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to parse Excel register.');
    }
  }

  async function handleExportBackup() {
    setBackingUp(true);
    setStatusMsg(null);
    try {
      const res = await exportFullMobileBackup();
      setStatusMsg(
        res.mode === 'shared'
          ? `Backup shared (${res.shopCount} shops, ${res.fileCount} files). Save it to Google Drive / Files!`
          : `Backup downloaded (${res.shopCount} shops, ${res.fileCount} files). Keep this .zip safe!`
      );
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Backup failed.');
    } finally {
      setBackingUp(false);
    }
  }

  async function handleRestoreBackup(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setRestoring(true);
    setStatusMsg(null);
    try {
      const res = await restoreFullMobileBackup(file);
      setStatusMsg(`Restored ${res.shops} shops, ${res.files} files, and ${res.inspections} inspection records!`);
    } catch (err) {
      if (err instanceof BackupPasswordError) {
        setPendingRestoreFile(file);
        setBackupPassword('');
        setPasswordError(null);
        setPasswordModalMode('restore');
      } else {
        setStatusMsg(err instanceof Error ? err.message : 'Restore failed.');
      }
    } finally {
      setRestoring(false);
    }
  }

  async function handleSubmitBackupPassword(e: React.FormEvent) {
    e.preventDefault();
    setPasswordError(null);
    if (!backupPassword.trim()) {
      setPasswordError('Enter password.');
      return;
    }

    if (passwordModalMode === 'export') {
      setBackingUp(true);
      try {
        const res = await exportEncryptedFsoBackup(backupPassword);
        setPasswordModalMode(null);
        setBackupPassword('');
        setStatusMsg(
          res.mode === 'shared'
            ? `Encrypted .fsobackup shared (${res.shopCount} shops, ${res.fileCount} files).`
            : `Encrypted .fsobackup downloaded (${res.shopCount} shops, ${res.fileCount} files). Keep your password safe!`
        );
      } catch (err) {
        setPasswordError(err instanceof Error ? err.message : 'Failed to encrypt backup.');
      } finally {
        setBackingUp(false);
      }
      return;
    }

    if (passwordModalMode === 'restore' && pendingRestoreFile) {
      setRestoring(true);
      try {
        const res = await restoreFullMobileBackup(pendingRestoreFile, backupPassword);
        setPasswordModalMode(null);
        setPendingRestoreFile(null);
        setBackupPassword('');
        setStatusMsg(`Decrypted & restored ${res.shops} shops, ${res.files} files, and ${res.inspections} inspection records!`);
      } catch (err) {
        setPasswordError(err instanceof Error ? err.message : 'Decryption failed.');
      } finally {
        setRestoring(false);
      }
    }
  }

  async function handleConnectAndSyncDrive() {
    setDriveBusy(true);
    setStatusMsg(null);
    try {
      setGoogleClientId(clientIdInput);
      const email = await connectGoogleDrive(clientIdInput);
      const res = await syncVaultToGoogleDrive();
      setStatusMsg(
        `Connected (${email}) and synced ${res.total} files systematically into "${driveState.rootFolderName}" (${res.uploaded} uploaded, ${res.skipped} unchanged).`
      );
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Google Drive connection failed.');
    } finally {
      setDriveBusy(false);
    }
  }

  async function handleSyncDriveNow(forceFull = false) {
    setDriveBusy(true);
    setStatusMsg(null);
    try {
      const res = await syncVaultToGoogleDrive({ forceFull });
      setStatusMsg(
        `Google Drive synced into "${driveState.rootFolderName}": ${res.uploaded} updated, ${res.skipped} already up-to-date.`
      );
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Google Drive sync failed.');
    } finally {
      setDriveBusy(false);
    }
  }

  async function handleExportStructuredZip() {
    setBackingUp(true);
    setStatusMsg(null);
    try {
      const res = await exportSystematicFolderZip();
      setStatusMsg(
        res.mode === 'shared'
          ? `Shared systematic folder pack (${res.entryCount} files across ${res.shopCount} shop folders).`
          : `Downloaded systematic folder pack (.zip) with ${res.entryCount} files across ${res.shopCount} shop folders.`
      );
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Structured export failed.');
    } finally {
      setBackingUp(false);
    }
  }

  async function handleMirrorDeviceFolder() {
    setBackingUp(true);
    setStatusMsg(null);
    try {
      const res = await exportToDeviceFolderPicker();
      setStatusMsg(`Mirrored ${res.writtenCount} organized files into folder "${res.folderName}".`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Folder mirror failed or cancelled.');
    } finally {
      setBackingUp(false);
    }
  }

  const filteredGuide = minSamples.filter((item) => {
    const q = guideSearch.trim().toLowerCase();
    return !q || item.food.toLowerCase().includes(q) || item.notes.toLowerCase().includes(q);
  });

  const filteredPenalties = penalties.filter((p) => {
    const q = guideSearch.trim().toLowerCase();
    return (
      !q ||
      p.section.toLowerCase().includes(q) ||
      p.offence.toLowerCase().includes(q) ||
      p.forum.toLowerCase().includes(q) ||
      p.maxPenalty.toLowerCase().includes(q)
    );
  });

  const showMisTab = activeTab === 'mis' || activeTab === 'analytics';

  return (
    <div className="space-y-3 lg:space-y-0 lg:h-full lg:flex lg:flex-col lg:gap-3 lg:min-h-0">
      {/* Top Internal Navigation Tabs Bar (4 clean sticky tabs on mobile) */}
      <section className="sticky top-[49px] z-20 lg:static bg-surface/95 backdrop-blur-md no-print shrink-0 fso-card rounded-2xl p-1.5 sm:p-2.5 flex items-center justify-between gap-2">
        <div
          className="flex items-center gap-1 p-1 rounded-2xl bg-surface-muted border border-line-subtle overflow-x-auto no-scrollbar max-w-full"
          role="tablist"
          aria-label="Reports & Vault Tabs"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'register'}
            onClick={() => setTabOverride('register')}
            className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-semibold transition-all duration-200 cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === 'register'
                ? 'bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs'
                : 'text-ink-secondary hover:text-ink hover:bg-surface/70'
            }`}
          >
            <ClipboardCheck className="w-3.5 h-3.5" />
            <span className="sm:hidden">Register</span>
            <span className="hidden sm:inline">Improvement Register</span>
            {inspections.length > 0 && (
              <span
                className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                  activeTab === 'register' ? 'bg-black/15 text-brand-fg' : 'bg-surface text-ink-secondary'
                }`}
              >
                {inspections.length}
              </span>
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={showMisTab}
            onClick={() => setTabOverride('mis')}
            className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-semibold transition-all duration-200 cursor-pointer whitespace-nowrap shrink-0 ${
              showMisTab
                ? 'bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs'
                : 'text-ink-secondary hover:text-ink hover:bg-surface/70'
            }`}
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span className="sm:hidden">MIS &amp; Charts</span>
            <span className="hidden sm:inline">Monthly MIS &amp; Charts</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'backup'}
            onClick={() => setTabOverride('backup')}
            className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-semibold transition-all duration-200 cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === 'backup'
                ? 'bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs'
                : 'text-ink-secondary hover:text-ink hover:bg-surface/70'
            }`}
          >
            <DatabaseBackup className="w-3.5 h-3.5" />
            <span className="sm:hidden">Drive</span>
            <span className="hidden sm:inline">Drive &amp; Backup</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'guide'}
            onClick={() => setTabOverride('guide')}
            className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-semibold transition-all duration-200 cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === 'guide'
                ? 'bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs'
                : 'text-ink-secondary hover:text-ink hover:bg-surface/70'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span className="sm:hidden">Guide</span>
            <span className="hidden sm:inline">Field Guide</span>
          </button>
        </div>

        <span className="text-[11px] font-medium text-ink-muted hidden md:inline px-2 shrink-0">
          {shops.length} Shops · {files.length} Files · {samples.length} Samples
        </span>
      </section>

      {statusMsg && (
        <div className="no-print shrink-0 p-2.5 rounded-xl bg-success-bg border border-success-border text-xs text-success-ink flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      <div key={showMisTab ? 'mis' : activeTab} className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto pane-scroll print-reset-scroll pr-1 p-0.5 space-y-3 fso-tab-enter">
        <input
          ref={registerUploadRef}
          type="file"
          accept=".xlsx"
          onChange={handleUploadZoneRegister}
          className="hidden"
        />

        {activeTab === 'register' && (
          <div className="no-print lg:h-full min-h-0 flex flex-col">
            <ImprovementRegisterPanel
              profile={profile}
              shops={shops}
              inspections={inspections}
              files={files}
              onTriggerUploadRegister={() => registerUploadRef.current?.click()}
            />
          </div>
        )}

        {showMisTab && (
          <div className="space-y-4">
            <section className="no-print bg-surface rounded-2xl border border-line-subtle p-3.5 sm:p-5 space-y-3">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 sm:w-5 sm:h-5 text-brand shrink-0" />
                <h1 className="text-sm sm:text-base font-bold text-ink">
                  <span className="sm:hidden">Monthly MIS &amp; PDF Report</span>
                  <span className="hidden sm:inline">Monthly MIS Excel, Charge Handover &amp; Printable PDF</span>
                </h1>
              </div>
              <p className="hidden sm:block text-xs text-ink-muted">
                Exports a 4-sheet Monthly MIS Excel workbook or prints the A4 Monthly Performance Summary PDF below, alongside your live Work &amp; Evidence Charts.
              </p>

              <div className="space-y-2 sm:space-y-0 sm:flex sm:flex-wrap sm:items-end gap-2.5 text-xs">
                <div className="space-y-1 w-full sm:w-52 shrink-0">
                  <span className="font-semibold text-ink-secondary block">Select Month</span>
                  <ThemeSelect
                    size="md"
                    ariaLabel="Select report month"
                    menuTitle="Select Report Month"
                    searchable
                    searchPlaceholder="Search month or year..."
                    value={selectedMonth}
                    onChange={(val) => setSelectedMonth(val)}
                    options={monthOptions}
                  />
                </div>

                <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={exportingMis}
                    onClick={handleExportMis}
                    className="inline-flex items-center justify-center gap-1.5 px-3 sm:px-4 py-2.5 rounded-xl font-semibold bg-action-dark text-action-dark-fg hover:bg-action-dark-hover disabled:opacity-50 cursor-pointer"
                  >
                    <Download className="w-4 h-4 shrink-0" />
                    <span className="sm:hidden truncate">{exportingMis ? 'Saving...' : 'MIS Excel'}</span>
                    <span className="hidden sm:inline">{exportingMis ? 'Generating...' : 'Export Monthly MIS (.xlsx)'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center justify-center gap-1.5 px-3 sm:px-4 py-2.5 rounded-xl font-semibold bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs hover:opacity-95 cursor-pointer"
                  >
                    <Printer className="w-4 h-4 shrink-0" />
                    <span className="sm:hidden truncate">Print PDF</span>
                    <span className="hidden sm:inline">Print Monthly MIS PDF</span>
                  </button>
                </div>

                <div className="flex items-center justify-between sm:justify-start gap-2 pt-1.5 sm:pt-0 border-t sm:border-t-0 border-line-subtle">
                  <span className="text-[11px] text-ink-muted sm:hidden">Officer transfer?</span>
                  <button
                    type="button"
                    disabled={exportingHandover}
                    onClick={handleExportHandover}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 sm:py-2.5 rounded-xl font-semibold bg-surface-muted text-ink border border-line hover:border-brand disabled:opacity-50 cursor-pointer text-[11px] sm:text-xs"
                  >
                    <Briefcase className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-brand shrink-0" />
                    <span>{exportingHandover ? 'Preparing...' : 'Charge Handover (.xlsx)'}</span>
                  </button>
                </div>
              </div>
            </section>

            {/* Printable A4 Monthly MIS Summary Sheet */}
            <article className="bg-white rounded-2xl border border-slate-300 p-5 sm:p-7 space-y-4 text-slate-900 shadow-xs print:border-0 print:shadow-none print:p-3 print-reset-scroll">
              <div className="text-center border-b border-slate-300 pb-3 space-y-1">
                <div className="text-sm font-bold tracking-wide">FOOD AND DRUG ADMINISTRATION, MAHARASHTRA STATE</div>
                <div className="text-xs font-medium text-slate-700">
                  MONTHLY ENFORCEMENT &amp; MIS SUMMARY REPORT — {selectedMonth}
                </div>
                <div className="text-[11px] text-slate-600">
                  Officer: {profile?.name || 'Food Safety Officer'} · Jurisdiction: {[profile?.talukaWard, profile?.district].filter(Boolean).join(', ') || 'Maharashtra'} · Generated: {formatDisplayDate(todayISO())}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                <div className="p-2.5 rounded-lg border border-slate-300 bg-slate-50">
                  <div className="text-slate-600">Inspections ({selectedMonth})</div>
                  <div className="text-lg font-bold">{misSummary.monthInspections.length}</div>
                </div>
                <div className="p-2.5 rounded-lg border border-slate-300 bg-slate-50">
                  <div className="text-slate-600">Sec 32 Notices / Replies</div>
                  <div className="text-lg font-bold">{misSummary.noticesCount} / {misSummary.answersCount}</div>
                </div>
                <div className="p-2.5 rounded-lg border border-slate-300 bg-slate-50">
                  <div className="text-slate-600">Samples (Stat / Surv)</div>
                  <div className="text-lg font-bold">{misSummary.statSamples} / {misSummary.survSamples}</div>
                </div>
                <div className="p-2.5 rounded-lg border border-slate-300 bg-slate-50">
                  <div className="text-slate-600">Sample Purchase Cost</div>
                  <div className="text-lg font-bold">₹{misSummary.sampleCostRs}/-</div>
                </div>
              </div>

              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100 border border-slate-300">
                    <th className="p-2 text-left border-r border-slate-300">Enforcement Parameter</th>
                    <th className="p-2 text-right">Count / Value</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    ['Total FBO Shops in Directory', String(shops.length)],
                    ['Clean Visits (No Notice)', String(misSummary.cleanCount)],
                    ['Re-Inspections Completed', String(misSummary.reinspectedCount)],
                    ['Panchnama / Seizure Actions', String(misSummary.panchnamaCount)],
                    ['Active AO (Sec 68) & Court Cases', String(misSummary.activeCasesCount)],
                  ].map(([k, v]) => (
                    <tr key={k} className="border border-slate-300">
                      <td className="p-2 border-r border-slate-300 font-medium">{k}</td>
                      <td className="p-2 text-right font-bold tabular-nums">{v}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </article>

            {/* Work & Evidence Charts (merged cleanly into MIS & Charts tab, hidden from A4 print) */}
            <div className="no-print space-y-3 fso-stagger pt-1">
              <div className="flex items-center gap-2 px-1">
                <BarChart3 className="w-4 h-4 text-brand shrink-0" />
                <h2 className="text-sm font-bold text-ink">Work &amp; Evidence Charts</h2>
              </div>
              <section className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                <InspectionStatusDonut
                  shops={shops}
                  onStatusClick={(statusKey) => router.push(`/fbos?status=${encodeURIComponent(statusKey)}`)}
                />
                <MonthlyActivityBarChart inspections={inspections} samples={samples} />
              </section>
              <DocumentVaultBars
                files={files}
                onGroupClick={(label, cats) => setSelectedBarGroup({ label, cats })}
              />
              {selectedBarGroup && (
                <section className="bg-surface rounded-2xl border border-brand-border p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-ink">
                      {selectedBarGroup.label} ({barMatchedFiles.length} file(s))
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedBarGroup(null)}
                      className="text-brand font-semibold hover:underline cursor-pointer"
                    >
                      Close
                    </button>
                  </div>
                  {barMatchedFiles.length === 0 ? (
                    <div className="text-xs text-ink-muted">No files stored in this category yet.</div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2">
                      {barMatchedFiles.map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setPreviewFile(f)}
                          className="text-left p-2.5 rounded-xl bg-surface-muted border border-line-subtle hover:border-brand flex items-start justify-between gap-2 cursor-pointer"
                        >
                          <div className="flex items-start gap-2 min-w-0">
                            <FileText className="w-4 h-4 text-brand shrink-0 mt-0.5" />
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-ink truncate">{f.fileName}</div>
                              <div className="text-[11px] text-ink-muted truncate">
                                {(f.shopId && shopMap.get(f.shopId)?.shopName) || 'Unfiled Inbox'}
                              </div>
                            </div>
                          </div>
                          <span className="text-[11px] font-semibold text-brand shrink-0">Open</span>
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              )}
            </div>
          </div>
        )}

        {activeTab === 'backup' && (
          <div className="space-y-3 fso-stagger">
            {/* Automatic Google Drive Folder Backup Panel */}
            <section className="fso-card rounded-2xl p-4 sm:p-5 space-y-4 relative overflow-hidden">
              <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-sky-500 via-brand to-emerald-500 opacity-85" />
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-0.5">
                <div>
                  <div className="flex items-center gap-2">
                    <div className="p-1.5 rounded-xl bg-brand-soft text-brand ring-1 ring-brand-border">
                      <Cloud className="w-4 h-4" />
                    </div>
                    <h2 className="text-base font-bold text-ink">Automatic Google Drive Folder Sync</h2>
                  </div>
                  <p className="text-xs text-ink-muted mt-0.5">
                    Creates a systematic folder tree inside your Google Drive and auto-uploads new Inspections, Notices, Answers, Photos &amp; MIS Excel whenever records change.
                  </p>
                </div>

                <span
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border self-start shrink-0 ${
                    driveState.status === 'synced' || driveState.status === 'ready'
                      ? 'bg-success-bg text-success-ink border-success-border'
                      : driveState.status === 'syncing'
                      ? 'bg-info-bg text-info-ink border-info-border'
                      : driveState.status === 'token_expired' || driveState.status === 'error'
                      ? 'bg-warning-bg text-warning-ink border-warning-border'
                      : 'bg-surface-muted text-ink-secondary border-line-subtle'
                  }`}
                >
                  {driveState.hasValidToken ? (
                    <Cloud className="w-3.5 h-3.5" />
                  ) : (
                    <CloudOff className="w-3.5 h-3.5" />
                  )}
                  {driveState.status === 'syncing'
                    ? 'Syncing Folders...'
                    : driveState.status === 'synced'
                    ? `Synced · ${driveState.connectedEmail || 'Drive'}`
                    : driveState.status === 'ready'
                    ? `Connected · ${driveState.connectedEmail || 'Ready'}`
                    : driveState.status === 'token_expired'
                    ? 'Session Expired — Reconnect'
                    : 'Drive Not Connected'}
                </span>
              </div>

              {/* Systematic Folder Tree Preview */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
                <div className="lg:col-span-6 p-3.5 rounded-xl bg-surface-muted border border-line-subtle space-y-2 text-xs">
                  <div className="flex items-center gap-1.5 font-bold text-ink">
                    <FolderTree className="w-4 h-4 text-brand" />
                    Systematic Folder Tree in Google Drive
                  </div>
                  <ul className="space-y-1 font-mono text-[11px] text-ink-secondary pl-1">
                    <li>📁 <strong className="text-ink">{driveState.rootFolderName}/</strong></li>
                    <li className="pl-4">├── 📁 <strong>00-Full-Vault-Snapshots/</strong> (.zip full restore pack)</li>
                    <li className="pl-4">├── 📁 <strong>01-Monthly-MIS-and-Handover/</strong> (.xlsx registers)</li>
                    <li className="pl-4">├── 📁 <strong>02-Shop-Case-Cabinets/</strong> ({shops.length} shop folders)</li>
                    <li className="pl-8 text-ink-muted">└── 📁 ShopName__FSSAI/ (_Shop_Case_Summary.txt + PDFs + Photos)</li>
                    <li className="pl-4">├── 📁 <strong>03-Samples-Sec47-and-Lab/</strong> (samples JSON)</li>
                    <li className="pl-4">├── 📁 <strong>04-Legal-Cases-AO-Court/</strong> (cases JSON)</li>
                    <li className="pl-4">└── 📁 <strong>05-Unfiled-Inbox/</strong> (unlinked files)</li>
                  </ul>
                </div>

                <div className="lg:col-span-6 p-3.5 rounded-xl bg-surface-muted border border-line-subtle space-y-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-2 font-semibold text-ink cursor-pointer">
                      <input
                        type="checkbox"
                        checked={driveState.autoSyncEnabled}
                        onChange={(e) => setDriveAutoSyncEnabled(e.target.checked)}
                        className="w-4 h-4 accent-brand rounded cursor-pointer"
                      />
                      Auto-Sync in background on every new file/visit
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowDriveSetup((prev) => !prev)}
                      className="text-[11px] font-semibold text-brand hover:underline cursor-pointer shrink-0"
                    >
                      {showDriveSetup ? 'Hide Setup' : 'Setup Guide'}
                    </button>
                  </div>

                  <div className="space-y-1">
                    <span className="text-[11px] font-semibold text-ink-muted block">
                      Google OAuth Web Client ID (<code>drive.file</code> least-privilege scope)
                    </span>
                    <input
                      type="text"
                      value={clientIdInput}
                      onChange={(e) => setClientIdDraft(e.target.value)}
                      onBlur={() => setGoogleClientId(clientIdInput)}
                      placeholder="1234567890-xxxx.apps.googleusercontent.com"
                      className="w-full px-3 py-2 rounded-lg border border-line bg-surface text-xs text-ink font-mono"
                    />
                  </div>

                  {showDriveSetup && (
                    <ol className="text-[11px] text-ink-secondary space-y-1 list-decimal pl-4 bg-surface p-2.5 rounded-lg border border-line-subtle">
                      <li>In Google Cloud Console &rarr; APIs &amp; Services &rarr; enable <strong>Google Drive API</strong>.</li>
                      <li>Create OAuth 2.0 Client ID (<strong>Web application</strong>) and add this app origin to Authorized JavaScript Origins.</li>
                      <li>Paste the Client ID above and tap <strong>Connect &amp; Sync Google Drive</strong>.</li>
                    </ol>
                  )}

                  {driveState.lastError && (
                    <div className="p-2 rounded-lg bg-warning-bg border border-warning-border text-[11px] text-warning-ink">
                      {driveState.lastError}
                    </div>
                  )}

                  <div className="text-[11px] text-ink-muted">
                    Last Drive Sync:{' '}
                    <strong className="text-ink">
                      {driveState.lastSyncAt
                        ? `${new Date(driveState.lastSyncAt).toLocaleString('en-IN')} (${driveState.lastSyncedFilesCount} items)`
                        : 'Not synced to Drive yet'}
                    </strong>
                    {driveState.pendingChanges && (
                      <span className="ml-2 text-brand-ink font-semibold">· Pending changes queued</span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {!driveState.hasValidToken ? (
                      <button
                        type="button"
                        disabled={driveBusy}
                        onClick={handleConnectAndSyncDrive}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-brand text-brand-fg hover:bg-brand-hover disabled:opacity-50 cursor-pointer"
                      >
                        <Cloud className="w-4 h-4" />
                        {driveBusy
                          ? 'Connecting...'
                          : driveState.status === 'token_expired'
                          ? 'Reconnect & Sync Drive'
                          : 'Connect & Sync Google Drive'}
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={driveBusy}
                          onClick={() => handleSyncDriveNow(false)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-brand text-brand-fg hover:bg-brand-hover disabled:opacity-50 cursor-pointer"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${driveBusy ? 'animate-spin' : ''}`} />
                          {driveBusy ? 'Syncing...' : 'Sync Systematic Folders Now'}
                        </button>
                        <button
                          type="button"
                          onClick={disconnectGoogleDrive}
                          className="px-3 py-2 rounded-xl text-xs font-semibold border border-line bg-surface text-ink-secondary hover:opacity-85 cursor-pointer"
                        >
                          Disconnect
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            </section>

            {/* Offline Systematic Folder Export & Mobile Vault Restore */}
            <section className="bg-surface rounded-2xl border border-line-subtle p-4 sm:p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <DatabaseBackup className="w-5 h-5 text-brand" />
                    <h2 className="text-base font-bold text-ink">Offline Mobile Vault Backup &amp; Restore</h2>
                  </div>
                  <p className="text-xs text-ink-muted mt-0.5">
                    Works 100% offline anytime: export the exact same systematic shop folders as a .zip, mirror to a device folder, or restore onto a new phone.
                  </p>
                </div>
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-success-bg text-success-ink border border-success-border self-start">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  On-Device Privacy
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                <div className="p-3 rounded-xl bg-surface-muted border border-line-subtle">
                  <div className="text-ink-muted">Shops Saved</div>
                  <div className="text-base font-bold text-ink">{shops.length}</div>
                </div>
                <div className="p-3 rounded-xl bg-surface-muted border border-line-subtle">
                  <div className="text-ink-muted">Files &amp; Photos</div>
                  <div className="text-base font-bold text-ink">{files.length}</div>
                </div>
                <div className="p-3 rounded-xl bg-surface-muted border border-line-subtle">
                  <div className="text-ink-muted">Visits &amp; Notices</div>
                  <div className="text-base font-bold text-ink">{inspections.length}</div>
                </div>
                <div className="p-3 rounded-xl bg-surface-muted border border-line-subtle">
                  <div className="text-ink-muted flex items-center gap-1">
                    <HardDrive className="w-3.5 h-3.5" /> Vault Used
                  </div>
                  <div className="text-base font-bold text-brand-ink">{formatBytes(storageInfo.totalFileBytes)}</div>
                </div>
              </div>

              <div className="text-xs text-ink-secondary">
                Last Backup:{' '}
                <strong>
                  {profile?.lastBackupAt ? new Date(profile.lastBackupAt).toLocaleString('en-IN') : 'Never exported yet'}
                </strong>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={backingUp}
                  onClick={handleExportStructuredZip}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold bg-brand text-brand-fg hover:bg-brand-hover disabled:opacity-50 cursor-pointer"
                >
                  <FolderTree className="w-4 h-4" />
                  {backingUp ? 'Preparing...' : 'Systematic Folders Pack (.zip)'}
                </button>

                {localMirrorSupported && (
                  <button
                    type="button"
                    disabled={backingUp}
                    onClick={handleMirrorDeviceFolder}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold bg-surface-muted text-ink border border-line hover:opacity-85 disabled:opacity-50 cursor-pointer"
                  >
                    <FolderGit2 className="w-4 h-4 text-brand" />
                    Mirror to Device / Drive Folder
                  </button>
                )}

                <button
                  type="button"
                  disabled={backingUp}
                  onClick={handleExportBackup}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold bg-surface-muted text-ink border border-line hover:opacity-85 disabled:opacity-50 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  Full Restore Pack (.zip)
                </button>

                <button
                  type="button"
                  disabled={backingUp}
                  onClick={() => {
                    setBackupPassword('');
                    setPasswordError(null);
                    setPasswordModalMode('export');
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold bg-surface-muted text-ink border border-line hover:opacity-85 disabled:opacity-50 cursor-pointer"
                >
                  <Lock className="w-4 h-4 text-brand" />
                  Encrypted Backup (.fsobackup)
                </button>

                <button
                  type="button"
                  disabled={restoring}
                  onClick={() => restoreInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold bg-action-dark text-action-dark-fg hover:bg-action-dark-hover disabled:opacity-50 cursor-pointer"
                >
                  <Upload className="w-4 h-4" />
                  {restoring ? 'Restoring...' : 'Restore (.zip / .fsobackup)'}
                </button>
                <input
                  ref={restoreInputRef}
                  type="file"
                  accept=".zip,.fsobackup,application/zip"
                  onChange={handleRestoreBackup}
                  className="hidden"
                />
              </div>
            </section>
          </div>
        )}

        {activeTab === 'guide' && (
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
                placeholder={guideMode === 'samples' ? 'Search food item (Milk, Paneer...)' : 'Search section or offence (Sec 51, Misbranded...)'}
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
        )}
      </div>

      {passwordModalMode && (
        <ModalPortal
          onClose={() => {
            setPasswordModalMode(null);
            setPendingRestoreFile(null);
            setBackupPassword('');
          }}
          zIndexClass="z-50"
          ariaLabel="Backup Password"
        >
          <form
            onSubmit={handleSubmitBackupPassword}
            className="w-full sm:max-w-sm bg-surface rounded-t-2xl sm:rounded-2xl border border-line p-4 sm:p-5 space-y-3 max-h-[90dvh] overflow-y-auto pane-scroll overscroll-contain shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-line-subtle pb-2">
              <div className="flex items-center gap-2">
                <Lock className="w-4 h-4 text-brand" />
                <h3 className="text-sm font-bold text-ink">
                  {passwordModalMode === 'export' ? 'Set Encryption Password' : 'Decrypt .fsobackup Archive'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPasswordModalMode(null);
                  setPendingRestoreFile(null);
                  setBackupPassword('');
                }}
                className="p-1.5 rounded-lg text-ink-muted hover:bg-surface-muted cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-ink-muted">
              {passwordModalMode === 'export'
                ? 'Encrypts your entire vault with AES-256-GCM before downloading. Remember this password—it cannot be recovered.'
                : `Enter the password used when exporting "${pendingRestoreFile?.name || '.fsobackup'}".`}
            </p>
            <input
              type="password"
              autoFocus
              required
              minLength={4}
              value={backupPassword}
              onChange={(e) => setBackupPassword(e.target.value)}
              placeholder="Enter password (min 4 characters)"
              className="w-full px-3 py-2 rounded-xl border border-line bg-surface-muted text-xs text-ink"
            />
            {passwordError && (
              <div className="p-2 rounded-lg bg-danger-bg border border-danger-border text-xs text-danger-ink">
                {passwordError}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setPasswordModalMode(null);
                  setPendingRestoreFile(null);
                }}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold border border-line text-ink-secondary cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={backingUp || restoring}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-brand text-brand-fg hover:bg-brand-hover disabled:opacity-50 cursor-pointer"
              >
                {passwordModalMode === 'export'
                  ? backingUp
                    ? 'Encrypting...'
                    : 'Download Encrypted .fsobackup'
                  : restoring
                  ? 'Decrypting...'
                  : 'Decrypt & Restore'}
              </button>
            </div>
          </form>
        </ModalPortal>
      )}

      {previewFile && (
        <FilePreviewModal file={previewFile} shops={shops} onClose={() => setPreviewFile(null)} />
      )}
      {pendingRegisterImport && (
        <RegisterImportModal
          parsed={pendingRegisterImport.parsed}
          fileName={pendingRegisterImport.fileName}
          initialOfficerName={profile?.registerFsoName || profile?.name}
          onClose={() => setPendingRegisterImport(null)}
          onImported={(summary) => {
            setPendingRegisterImport(null);
            setTabOverride('register');
            setStatusMsg(
              summary.selectedOfficer
                ? `Imported ${summary.totalRows} Improvement Register rows (${summary.createdShops} new shops, ${summary.createdInspections + summary.updatedInspections} records synced under "${summary.selectedOfficer}").`
                : `Imported ${summary.totalRows} Improvement Register rows (${summary.createdShops} new shops). Blank-FSO rows are flagged at the top to assign anytime.`
            );
          }}
        />
      )}
    </div>
  );
}

export default function ReportsAndBackupPage() {
  return (
    <Suspense fallback={<div className="p-4 text-xs text-ink-muted">Loading Excel &amp; Google Drive...</div>}>
      <ReportsAndBackupInner />
    </Suspense>
  );
}
