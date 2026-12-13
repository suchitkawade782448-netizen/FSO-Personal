'use client';

import React, { Suspense, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import {
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  DatabaseBackup,
  FileSpreadsheet,
} from 'lucide-react';
import { useFsoData } from '@/context/FsoDataContext';
import { useWorkspaceSection, type ReportsTab } from '@/context/WorkspaceContext';
import { parseImprovementRegisterFile, type ParsedImprovementRegisterResult } from '@/lib/registerParser';
import type { StoredFile } from '@/lib/types';

const ImprovementRegisterPanel = dynamic(
  () => import('@/components/field/ImprovementRegisterPanel'),
  { ssr: false, loading: () => <div className="p-6 text-xs text-ink-muted">Loading Improvement Register...</div> }
);
const MisAndChartsTab = dynamic(() => import('@/components/reports/MisAndChartsTab'), {
  ssr: false,
  loading: () => <div className="p-6 text-xs text-ink-muted">Loading Monthly MIS &amp; Charts...</div>,
});
const DriveAndBackupTab = dynamic(() => import('@/components/reports/DriveAndBackupTab'), {
  ssr: false,
  loading: () => <div className="p-6 text-xs text-ink-muted">Loading Drive &amp; Vault Backup...</div>,
});
const FieldGuideTab = dynamic(() => import('@/components/reports/FieldGuideTab'), {
  ssr: false,
  loading: () => <div className="p-6 text-xs text-ink-muted">Loading Field Guide...</div>,
});
const FilePreviewModal = dynamic(() => import('@/components/field/FilePreviewModal'), {
  ssr: false,
});
const RegisterImportModal = dynamic(() => import('@/components/field/RegisterImportModal'), {
  ssr: false,
});
const CombinedReportPreviewModal = dynamic(
  () => import('@/components/field/CombinedReportPreviewModal'),
  { ssr: false }
);

type CanonicalReportsTab = 'register' | 'mis' | 'backup' | 'guide';

function normalizeReportsTab(tab: ReportsTab | null | undefined): CanonicalReportsTab {
  if (tab === 'register' || tab === 'backup' || tab === 'guide') return tab;
  return 'mis';
}

function ReportsAndBackupInner() {
  const searchParams = useSearchParams();
  const paramTab = searchParams.get('tab');
  const initialTab: CanonicalReportsTab =
    paramTab === 'register' || paramTab === 'mis' || paramTab === 'backup' || paramTab === 'guide'
      ? paramTab
      : 'mis';

  const { profile, shops, files, inspections, samples } = useFsoData();
  const { draft, update } = useWorkspaceSection('reports');
  const { tabOverride } = draft;
  const setTabOverride = (val: CanonicalReportsTab) => update({ tabOverride: val });

  const activeTab: CanonicalReportsTab = normalizeReportsTab(tabOverride ?? initialTab);

  // Lazy-mount each tab cleanly once visited, and preserve state + scroll position on tab switch
  const [visitedTabs, setVisitedTabs] = useState<CanonicalReportsTab[]>(() => [activeTab]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<StoredFile | null>(null);
  const [registerModalOpen, setRegisterModalOpen] = useState(false);
  const [pendingRegisterImport, setPendingRegisterImport] = useState<{
    parsed: ParsedImprovementRegisterResult;
    fileName: string;
  } | null>(null);
  const registerUploadRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (
      paramTab === 'analytics' ||
      paramTab === 'register' ||
      paramTab === 'mis' ||
      paramTab === 'backup' ||
      paramTab === 'guide'
    ) {
      queueMicrotask(() => {
        update({ tabOverride: paramTab });
      });
    }
  }, [paramTab, update]);

  function selectTab(tab: CanonicalReportsTab) {
    setVisitedTabs((prev) => (prev.includes(tab) ? prev : [...prev, tab]));
    setTabOverride(tab);
  }

  const isMounted = (tab: CanonicalReportsTab) => tab === activeTab || visitedTabs.includes(tab);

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

  return (
    <div className="space-y-3 lg:space-y-0 lg:h-full lg:flex lg:flex-col lg:gap-3 lg:min-h-0">
      {/* Top Internal Navigation Tabs Bar (4 clean sticky tabs fitting all mobile widths) */}
      <section className="sticky top-[49px] z-20 lg:static bg-surface/95 backdrop-blur-md -mx-3 px-2.5 sm:mx-0 lg:bg-surface lg:backdrop-blur-md no-print shrink-0 min-h-[44px] sm:min-h-0 fso-card rounded-none sm:rounded-2xl border-x-0 sm:border-x py-1 sm:p-2 flex items-center justify-between gap-2">
        <div
          className="flex items-center justify-between sm:justify-start gap-0.5 sm:gap-1 p-0.5 sm:p-1 rounded-xl sm:rounded-2xl bg-surface-muted border border-line-subtle w-full sm:w-auto overflow-x-auto no-scrollbar"
          role="tablist"
          aria-label="Reports & Vault Tabs"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'register'}
            onClick={() => selectTab('register')}
            className={`inline-flex items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 rounded-lg sm:rounded-xl text-[11px] sm:text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === 'register'
                ? 'bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs'
                : 'text-ink-secondary hover:text-ink hover:bg-surface/70'
            }`}
          >
            <ClipboardCheck className="w-3.5 h-3.5 shrink-0" />
            <span className="sm:hidden">
              <span className="hidden min-[400px]:inline">Zone </span>Register
            </span>
            <span className="hidden sm:inline">Improvement Register</span>
            {inspections.length > 0 && (
              <span
                className={`px-1 sm:px-1.5 py-0.5 rounded-full text-[9.5px] sm:text-[10px] font-bold leading-none ${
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
            aria-selected={activeTab === 'mis'}
            onClick={() => selectTab('mis')}
            className={`inline-flex items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 rounded-lg sm:rounded-xl text-[11px] sm:text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === 'mis'
                ? 'bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs'
                : 'text-ink-secondary hover:text-ink hover:bg-surface/70'
            }`}
          >
            <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
            <span className="sm:hidden">
              MIS<span className="hidden min-[385px]:inline"> Charts</span>
            </span>
            <span className="hidden sm:inline">Monthly MIS &amp; Charts</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'backup'}
            onClick={() => selectTab('backup')}
            className={`inline-flex items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 rounded-lg sm:rounded-xl text-[11px] sm:text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === 'backup'
                ? 'bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs'
                : 'text-ink-secondary hover:text-ink hover:bg-surface/70'
            }`}
          >
            <DatabaseBackup className="w-3.5 h-3.5 shrink-0" />
            <span className="sm:hidden">Drive</span>
            <span className="hidden sm:inline">Drive &amp; Backup</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'guide'}
            onClick={() => selectTab('guide')}
            className={`inline-flex items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 rounded-lg sm:rounded-xl text-[11px] sm:text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === 'guide'
                ? 'bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs'
                : 'text-ink-secondary hover:text-ink hover:bg-surface/70'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5 shrink-0" />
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

      <input
        ref={registerUploadRef}
        type="file"
        accept=".xlsx"
        onChange={handleUploadZoneRegister}
        className="hidden"
      />

      {/* Keep-alive containers preserve filter, chart & scroll state on tab switch */}
      <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto pane-scroll print-reset-scroll lg:pr-1 lg:p-0.5">
        {isMounted('register') && (
          <div className={activeTab === 'register' ? 'no-print lg:h-full min-h-0 flex flex-col' : 'hidden'}>
            <ImprovementRegisterPanel
              profile={profile}
              shops={shops}
              inspections={inspections}
              files={files}
              onTriggerUploadRegister={() => registerUploadRef.current?.click()}
            />
          </div>
        )}

        {isMounted('mis') && (
          <div className={activeTab === 'mis' ? 'block' : 'hidden'}>
            <MisAndChartsTab
              onStatusMsg={setStatusMsg}
              onPreviewFile={setPreviewFile}
              onOpenRegisterModal={() => setRegisterModalOpen(true)}
            />
          </div>
        )}

        {isMounted('backup') && (
          <div className={activeTab === 'backup' ? 'no-print block' : 'hidden'}>
            <DriveAndBackupTab onStatusMsg={setStatusMsg} />
          </div>
        )}

        {isMounted('guide') && (
          <div className={activeTab === 'guide' ? 'no-print block' : 'hidden'}>
            <FieldGuideTab />
          </div>
        )}
      </div>

      {previewFile && (
        <FilePreviewModal file={previewFile} shops={shops} onClose={() => setPreviewFile(null)} />
      )}
      {registerModalOpen && (
        <CombinedReportPreviewModal
          profile={profile}
          shops={shops}
          inspections={inspections}
          files={files}
          initialScope={profile?.registerFsoName || profile?.name ? 'my' : 'all'}
          initialStatusFilter="all"
          onClose={() => setRegisterModalOpen(false)}
        />
      )}
      {pendingRegisterImport && (
        <RegisterImportModal
          parsed={pendingRegisterImport.parsed}
          fileName={pendingRegisterImport.fileName}
          initialOfficerName={profile?.registerFsoName || profile?.name}
          onClose={() => setPendingRegisterImport(null)}
          onImported={(summary) => {
            setPendingRegisterImport(null);
            selectTab('register');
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
