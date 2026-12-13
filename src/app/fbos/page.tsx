'use client';

import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  CheckCircle2,
  ClipboardCheck,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import AssigneeSelect from '@/components/field/AssigneeSelect';
import FileDropzone from '@/components/field/FileDropzone';
import FilePreviewModal from '@/components/field/FilePreviewModal';
import ImprovementRegisterPanel from '@/components/field/ImprovementRegisterPanel';
import QuickVisitModal from '@/components/field/QuickVisitModal';
import RegisterImportModal from '@/components/field/RegisterImportModal';
import ModalPortal from '@/components/ui/ModalPortal';
import ThemeSelect from '@/components/ui/ThemeSelect';
import { useWorkspaceDrafts, type FbosFilterTab } from '@/context/WorkspaceContext';
import { db, formatBytes, formatDisplayDate, uid } from '@/lib/db';
import { exportShopCaseZip } from '@/lib/caseExporter';
import {
  findDuplicateShopClusters,
  markNoticeAnswersReceived,
  mergeDuplicateShops,
} from '@/lib/fileActions';
import { parseShopsFromSpreadsheet } from '@/lib/fileExtractor';
import { normalizeSearchText } from '@/lib/marathiTools';
import { parseImprovementRegisterFile, type ParsedImprovementRegisterResult } from '@/lib/registerParser';
import {
  collectKnownOfficerNames,
  getEffectiveShopOfficer,
  isBlankOfficerName,
  isShopForOfficer,
  normalizeOfficerKey,
  tagShopToOfficer,
  untagShopFromOfficer,
} from '@/lib/registerSync';
import { DOC_CATEGORY_OPTIONS, type FboShop, type InspectionRecord, type ShopNoticeStatus, type StoredFile } from '@/lib/types';

type FilterTab = FbosFilterTab;

const STATUS_BADGE: Record<ShopNoticeStatus, { label: string; cls: string }> = {
  none: { label: 'No Notice / Clean', cls: 'bg-surface-muted text-ink-secondary border-line-subtle' },
  notice_sent: { label: 'Notice Sent', cls: 'bg-warning-bg text-warning-ink border-warning-border' },
  answers_received: { label: 'Answers Received — Re-Inspect!', cls: 'bg-brand-soft text-brand-ink border-brand-border' },
  overdue: { label: 'Overdue', cls: 'bg-danger-bg text-danger-ink border-danger-border' },
  closed: { label: 'Complied & Closed', cls: 'bg-success-bg text-success-ink border-success-border' },
  escalated: { label: 'Escalated to DO', cls: 'bg-danger-bg text-danger-ink border-danger-border' },
};

const DOC_GROUP_BUCKETS: {
  id: 'fso' | 'fbo' | 'media';
  title: string;
  categories: Set<StoredFile['docCategory']>;
}[] = [
  {
    id: 'fso',
    title: 'FSO Notices, Inspections & Legal Reports',
    categories: new Set([
      'portal_inspection',
      'notice_sec32',
      'panchnama',
      'seizure_memo',
      'form_va',
      'form_vi',
      'lab_report',
    ]),
  },
  {
    id: 'fbo',
    title: 'FBO Replies, Annexures & Compliance Logs',
    categories: new Set([
      'fbo_answers',
      'annexure_list',
      'self_audit_checklist',
      'cleaning_checklist',
      'temp_log_checklist',
    ]),
  },
  {
    id: 'media',
    title: 'Spot Photos, Bills & Other Documents',
    categories: new Set(['photo', 'purchase_bill', 'dispatch_slip', 'excel_register', 'other']),
  },
];

function FileCardIcon({ file }: { file: StoredFile }) {
  const isImage = file.mimeType.startsWith('image/');
  const isSheet = file.fileExt === 'xlsx' || file.fileExt === 'csv';
  const [thumbUrl, setThumbUrl] = useState<string>('');

  useEffect(() => {
    if (!isImage) return;
    let cancelled = false;
    const url = URL.createObjectURL(file.blob);
    queueMicrotask(() => {
      if (!cancelled) setThumbUrl(url);
    });
    return () => {
      cancelled = true;
      URL.revokeObjectURL(url);
    };
  }, [file, isImage]);

  if (isImage && thumbUrl) {
    return (
      /* eslint-disable-next-line @next/next/no-img-element */
      <img
        src={thumbUrl}
        alt={file.fileName}
        className="w-10 h-10 rounded-lg object-cover border border-line shrink-0 bg-surface"
      />
    );
  }
  return (
    <div className="w-10 h-10 rounded-lg bg-brand-soft/60 border border-brand-border/40 flex items-center justify-center shrink-0">
      {isSheet ? (
        <FileSpreadsheet className="w-4 h-4 text-brand" />
      ) : (
        <FileText className="w-4 h-4 text-brand" />
      )}
    </div>
  );
}

function FbosCabinetInner() {
  const searchParams = useSearchParams();
  const initialShopId = searchParams.get('shopId');
  const paramStatus = searchParams.get('status');
  const initialFilter: FilterTab =
    paramStatus === 'notice_sent' ||
    paramStatus === 'answers_received' ||
    paramStatus === 'none' ||
    paramStatus === 'closed'
      ? paramStatus
      : 'all';

  const { drafts, updateSection } = useWorkspaceDrafts();
  const profile = useLiveQuery(() => db.profile.get('default'), []);
  const shops = useLiveQuery(() => db.shops.orderBy('shopName').toArray(), [], []);
  const files = useLiveQuery(() => db.files.orderBy('createdAt').reverse().toArray(), [], []);
  const inspections = useLiveQuery(() => db.inspections.orderBy('createdAt').reverse().toArray(), [], []);

  const {
    selectedShopId,
    filterTabOverride,
    cabinetTab,
    search,
    addModalOpen,
    editingShopId,
    newShop,
  } = drafts.fbos;

  const setSelectedShopId = (val: string | null | undefined) => updateSection('fbos', { selectedShopId: val });
  const setFilterTabOverride = (val: FilterTab | null) => updateSection('fbos', { filterTabOverride: val });
  const setCabinetTab = (val: 'files' | 'visits' | 'upload') => updateSection('fbos', { cabinetTab: val });
  const setSearch = (val: string) => updateSection('fbos', { search: val });
  const setAddModalOpen = (val: boolean) => updateSection('fbos', { addModalOpen: val });
  const setEditingShopId = (val: string | null) => updateSection('fbos', { editingShopId: val });
  const setNewShop = (
    updater:
      | typeof newShop
      | ((prev: typeof newShop) => typeof newShop)
  ) =>
    updateSection('fbos', (prev) => ({
      ...prev,
      newShop: typeof updater === 'function' ? updater(prev.newShop) : updater,
    }));

  const filterTab: FilterTab = filterTabOverride ?? initialFilter;
  const myOfficerName = (profile?.registerFsoName || profile?.name || '').trim();
  const knownOfficers = useMemo(
    () => collectKnownOfficerNames(shops, inspections, myOfficerName),
    [shops, inspections, myOfficerName]
  );

  const [officerFilterOverride, setOfficerFilterOverride] = useState<'my' | 'unassigned' | 'all' | string | null>(
    null
  );

  const officerCounts = useMemo(() => {
    const counts = new Map<string, number>();
    let blankCount = 0;
    let myCount = 0;
    for (const s of shops) {
      const eff = getEffectiveShopOfficer(s);
      if (!eff) {
        blankCount++;
      } else {
        counts.set(eff, (counts.get(eff) || 0) + 1);
      }
      if (myOfficerName && isShopForOfficer(s, myOfficerName)) {
        myCount++;
      }
    }
    return {
      myCount,
      blankCount,
      byOfficer: Array.from(counts.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([name, count]) => ({ name, count })),
    };
  }, [shops, myOfficerName]);

  const initialShopBelongsElsewhere = useMemo(() => {
    if (!initialShopId || !myOfficerName) return false;
    const target = shops.find((s) => s.id === initialShopId);
    return Boolean(target && !isShopForOfficer(target, myOfficerName));
  }, [initialShopId, shops, myOfficerName]);

  const officerFilter: 'my' | 'unassigned' | 'all' | string =
    officerFilterOverride !== null
      ? officerFilterOverride
      : initialShopBelongsElsewhere
        ? 'all'
        : myOfficerName && officerCounts.myCount > 0
          ? 'my'
          : 'all';

  const blankOfficerShops = useMemo(
    () => shops.filter((s) => !getEffectiveShopOfficer(s)),
    [shops]
  );

  const [confirmDeleteShopId, setConfirmDeleteShopId] = useState<string | null>(null);
  const [visitModalOpen, setVisitModalOpen] = useState(false);
  const [editingVisit, setEditingVisit] = useState<InspectionRecord | null>(null);
  const [confirmDeleteVisitId, setConfirmDeleteVisitId] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<StoredFile | null>(null);
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [exportingZip, setExportingZip] = useState(false);
  const [viewMode, setViewMode] = useState<'folders' | 'register'>(() =>
    searchParams.get('view') === 'register' ? 'register' : 'folders'
  );
  const [mobileDetailOpen, setMobileDetailOpen] = useState(() => Boolean(initialShopId));
  const [uploadPanelOpen, setUploadPanelOpen] = useState(false);
  const [pendingRegisterImport, setPendingRegisterImport] = useState<{
    parsed: ParsedImprovementRegisterResult;
    fileName: string;
  } | null>(null);

  const importInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!initialShopId && !paramStatus) return;
    queueMicrotask(() => {
      updateSection('fbos', {
        ...(initialShopId ? { selectedShopId: initialShopId } : {}),
        ...(paramStatus &&
        (paramStatus === 'notice_sent' ||
          paramStatus === 'answers_received' ||
          paramStatus === 'none' ||
          paramStatus === 'closed')
          ? { filterTabOverride: paramStatus }
          : {}),
      });
    });
  }, [initialShopId, paramStatus, updateSection]);

  const activeShopId = selectedShopId !== undefined ? selectedShopId : initialShopId;

  const filesByShop = useMemo(() => {
    const map = new Map<string, StoredFile[]>();
    for (const f of files) {
      if (!f.shopId) continue;
      const arr = map.get(f.shopId) || [];
      arr.push(f);
      map.set(f.shopId, arr);
    }
    return map;
  }, [files]);

  const inspectionsByShop = useMemo(() => {
    const map = new Map<string, InspectionRecord[]>();
    for (const ins of inspections) {
      const arr = map.get(ins.shopId) || [];
      arr.push(ins);
      map.set(ins.shopId, arr);
    }
    return map;
  }, [inspections]);

  const officerScopedShops = useMemo(() => {
    if (officerFilter === 'all') return shops;
    if (officerFilter === 'unassigned') {
      return shops.filter((s) => !getEffectiveShopOfficer(s));
    }
    if (officerFilter === 'my') {
      return myOfficerName ? shops.filter((s) => isShopForOfficer(s, myOfficerName)) : shops;
    }
    const targetKey = normalizeOfficerKey(officerFilter);
    return shops.filter((s) => normalizeOfficerKey(getEffectiveShopOfficer(s)) === targetKey);
  }, [shops, officerFilter, myOfficerName]);

  const filteredShops = useMemo(() => {
    const q = normalizeSearchText(search);
    const list = officerScopedShops.filter((s) => {
      if (
        filterTab === 'action_due' &&
        s.noticeStatus !== 'notice_sent' &&
        s.noticeStatus !== 'overdue' &&
        s.noticeStatus !== 'answers_received'
      ) {
        return false;
      }
      if (
        filterTab === 'clean_closed' &&
        s.noticeStatus !== 'none' &&
        s.noticeStatus !== 'closed' &&
        s.noticeStatus !== 'escalated'
      ) {
        return false;
      }
      if (filterTab === 'notice_sent' && s.noticeStatus !== 'notice_sent' && s.noticeStatus !== 'overdue') {
        return false;
      }
      if (filterTab === 'answers_received' && s.noticeStatus !== 'answers_received') {
        return false;
      }
      if (filterTab === 'none' && s.noticeStatus !== 'none') {
        return false;
      }
      if (filterTab === 'closed' && s.noticeStatus !== 'closed' && s.noticeStatus !== 'escalated') {
        return false;
      }

      if (!q) return true;
      if (
        normalizeSearchText(s.shopName).includes(q) ||
        normalizeSearchText(s.ownerName).includes(q) ||
        normalizeSearchText(s.fssaiNo).includes(q) ||
        normalizeSearchText(s.wardArea).includes(q) ||
        normalizeSearchText(s.address).includes(q) ||
        normalizeSearchText(getEffectiveShopOfficer(s)).includes(q)
      ) {
        return true;
      }
      const shopFiles = filesByShop.get(s.id) || [];
      return shopFiles.some(
        (f) =>
          normalizeSearchText(f.fileName).includes(q) ||
          normalizeSearchText(f.extractedText).includes(q) ||
          (f.notes && normalizeSearchText(f.notes).includes(q))
      );
    });
    // Flagged shops with blank FSO Name always appear first ("Flag those firm Names Starting")
    return [...list].sort((a, b) => {
      const aBlank = !getEffectiveShopOfficer(a) ? 0 : 1;
      const bBlank = !getEffectiveShopOfficer(b) ? 0 : 1;
      if (aBlank !== bBlank) return aBlank - bBlank;
      return a.shopName.localeCompare(b.shopName);
    });
  }, [officerScopedShops, filterTab, search, filesByShop]);

  const tabCounts = useMemo(() => {
    const counts = {
      all: officerScopedShops.length,
      actionDue: 0,
      cleanClosed: 0,
      notice_sent: 0,
      answers_received: 0,
      none: 0,
      closed: 0,
    };
    for (const s of officerScopedShops) {
      if (s.noticeStatus === 'notice_sent' || s.noticeStatus === 'overdue') {
        counts.notice_sent++;
        counts.actionDue++;
      } else if (s.noticeStatus === 'answers_received') {
        counts.answers_received++;
        counts.actionDue++;
      } else if (s.noticeStatus === 'closed' || s.noticeStatus === 'escalated') {
        counts.closed++;
        counts.cleanClosed++;
      } else {
        counts.none++;
        counts.cleanClosed++;
      }
    }
    return counts;
  }, [officerScopedShops]);

  const selectedShop = useMemo(() => {
    const inFiltered = filteredShops.find((s) => s.id === activeShopId);
    if (inFiltered) return inFiltered;
    if (filteredShops.length > 0) return filteredShops[0];
    return shops.find((s) => s.id === activeShopId) || null;
  }, [shops, activeShopId, filteredShops]);

  const selectedFiles = useMemo(() => {
    if (!selectedShop) return [];
    const list = filesByShop.get(selectedShop.id) || [];
    const order = new Map(DOC_CATEGORY_OPTIONS.map((o, idx) => [o.id, idx]));
    return [...list].sort(
      (a, b) => (order.get(a.docCategory) ?? 99) - (order.get(b.docCategory) ?? 99)
    );
  }, [selectedShop, filesByShop]);

  const selectedInspections = useMemo(
    () => (selectedShop ? inspectionsByShop.get(selectedShop.id) || [] : []),
    [selectedShop, inspectionsByShop]
  );

  const duplicateClusters = useMemo(() => findDuplicateShopClusters(shops), [shops]);

  const [shopAssigneeDraft, setShopAssigneeDraft] = useState('');

  function openAddShopModal() {
    setEditingShopId(null);
    setShopAssigneeDraft(myOfficerName || '');
    setNewShop({
      shopName: '',
      ownerName: '',
      fssaiNo: '',
      phone: '',
      wardArea: '',
      address: '',
      category: 'General',
    });
    setAddModalOpen(true);
  }

  function openEditShopModal(shop: FboShop) {
    setEditingShopId(shop.id);
    setShopAssigneeDraft(getEffectiveShopOfficer(shop));
    setNewShop({
      shopName: shop.shopName,
      ownerName: shop.ownerName,
      fssaiNo: shop.fssaiNo,
      phone: shop.phone,
      wardArea: shop.wardArea,
      address: shop.address,
      category: shop.category || 'General',
    });
    setAddModalOpen(true);
  }

  async function handleAddOrUpdateShop(e: React.FormEvent) {
    e.preventDefault();
    if (!newShop.shopName.trim()) return;
    const now = Date.now();
    const cleanAssignee = isBlankOfficerName(shopAssigneeDraft) ? '' : shopAssigneeDraft.trim();
    if (editingShopId) {
      const prevShop = shops.find((s) => s.id === editingShopId);
      const prevOrig = prevShop?.assignedFsoName && !isBlankOfficerName(prevShop.assignedFsoName) ? prevShop.assignedFsoName.trim() : '';
      const nextAssigned = cleanAssignee ? (prevOrig || cleanAssignee) : undefined;
      const nextTagged =
        cleanAssignee && prevOrig && prevOrig.toLowerCase() !== cleanAssignee.toLowerCase()
          ? cleanAssignee
          : undefined;
      await db.transaction('rw', [db.shops, db.inspections], async () => {
        await db.shops.update(editingShopId, {
          shopName: newShop.shopName.trim(),
          ownerName: newShop.ownerName.trim(),
          fssaiNo: newShop.fssaiNo.replace(/\s+/g, ''),
          phone: newShop.phone.trim(),
          wardArea: newShop.wardArea.trim(),
          address: newShop.address.trim(),
          category: newShop.category,
          assignedFsoName: nextAssigned,
          taggedToFsoName: nextTagged,
          updatedAt: now,
        });
        if (cleanAssignee) {
          await db.inspections
            .where('shopId')
            .equals(editingShopId)
            .modify((ins) => {
              if (!ins.assignedFsoName || isBlankOfficerName(ins.assignedFsoName)) {
                ins.assignedFsoName = cleanAssignee;
                ins.taggedToFsoName = undefined;
              } else if (ins.assignedFsoName.toLowerCase() !== cleanAssignee.toLowerCase()) {
                ins.taggedToFsoName = cleanAssignee;
              } else {
                ins.taggedToFsoName = undefined;
              }
              ins.updatedAt = now;
            });
        }
      });
      setAddModalOpen(false);
      setEditingShopId(null);
      return;
    }

    const id = uid('shop');
    await db.shops.put({
      id,
      shopName: newShop.shopName.trim(),
      ownerName: newShop.ownerName.trim(),
      fssaiNo: newShop.fssaiNo.replace(/\s+/g, ''),
      phone: newShop.phone.trim(),
      wardArea: newShop.wardArea.trim(),
      address: newShop.address.trim(),
      category: newShop.category,
      assignedFsoName: cleanAssignee || undefined,
      noticeStatus: 'none',
      createdAt: now,
      updatedAt: now,
    });
    setAddModalOpen(false);
    setNewShop({
      shopName: '',
      ownerName: '',
      fssaiNo: '',
      phone: '',
      wardArea: '',
      address: '',
      category: 'General',
    });
    setSelectedShopId(id);
  }

  async function handleDeleteShop(shopId: string) {
    if (confirmDeleteShopId !== shopId) {
      setConfirmDeleteShopId(shopId);
      return;
    }
    await db.transaction('rw', [db.shops, db.inspections, db.samples, db.cases, db.files], async () => {
      await db.inspections.where('shopId').equals(shopId).delete();
      await db.samples.where('shopId').equals(shopId).delete();
      await db.cases.where('shopId').equals(shopId).delete();
      await db.files.where('shopId').equals(shopId).modify({ shopId: null, linkedEntityType: 'inbox' });
      await db.shops.delete(shopId);
    });
    setConfirmDeleteShopId(null);
    setSelectedShopId(undefined);
    setImportStatus('Deleted shop folder and moved any attached PDFs/photos safely to Unfiled Inbox.');
  }

  async function handleDeleteVisit(visitId: string) {
    if (confirmDeleteVisitId !== visitId) {
      setConfirmDeleteVisitId(visitId);
      return;
    }
    await db.inspections.delete(visitId);
    setConfirmDeleteVisitId(null);
  }

  async function handleBulkImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportStatus('Reading Excel/CSV file (streaming memory-safe mode)...');
    try {
      if (file.name.toLowerCase().endsWith('.xlsx')) {
        const reg = await parseImprovementRegisterFile(file);
        if (reg && reg.rows.length > 0) {
          setImportStatus(null);
          setPendingRegisterImport({ parsed: reg, fileName: file.name });
          return;
        }
      }

      const parsed = await parseShopsFromSpreadsheet(file);
      if (parsed.length === 0) {
        setImportStatus('No rows found. Ensure row 1 has column headers like Shop Name, FSSAI License No.');
        return;
      }

      const existingLic = new Set(shops.map((s) => s.fssaiNo).filter(Boolean));
      const existingNames = new Set(shops.map((s) => `${s.shopName.toLowerCase()}::${s.address.toLowerCase()}`));

      const now = Date.now();
      const toInsert: FboShop[] = [];
      let skipped = 0;

      for (const row of parsed) {
        const key = `${row.shopName.toLowerCase()}::${row.address.toLowerCase()}`;
        if ((row.fssaiNo && existingLic.has(row.fssaiNo)) || existingNames.has(key)) {
          skipped++;
          continue;
        }
        if (row.fssaiNo) existingLic.add(row.fssaiNo);
        existingNames.add(key);

        toInsert.push({
          id: uid('shop'),
          shopName: row.shopName,
          ownerName: row.ownerName,
          fssaiNo: row.fssaiNo,
          phone: row.phone,
          address: row.address,
          wardArea: row.wardArea,
          category: row.category || 'General',
          noticeStatus: 'none',
          createdAt: now,
          updatedAt: now,
        });
      }

      if (toInsert.length > 0) {
        await db.shops.bulkPut(toInsert);
      }
      setImportStatus(`Imported ${toInsert.length} shop(s)${skipped ? ` (${skipped} duplicates skipped)` : ''}.`);
    } catch (err) {
      setImportStatus(err instanceof Error ? err.message : 'Failed to import Excel/CSV.');
    }
  }

  async function handleLogAnswersReceived(ins: InspectionRecord) {
    await markNoticeAnswersReceived(ins);
  }

  async function handleMergeDuplicates() {
    const res = await mergeDuplicateShops();
    if (res.removedCount > 0) {
      setSelectedShopId(undefined);
      setImportStatus(
        `Merged ${res.clustersMerged} duplicate group(s) (${res.removedCount} duplicate shop folder removed; all PDFs & records kept safely together).`
      );
    }
  }

  async function handleExportZip() {
    if (!selectedShop) return;
    setExportingZip(true);
    try {
      await exportShopCaseZip(selectedShop, selectedFiles, selectedInspections);
    } finally {
      setExportingZip(false);
    }
  }

  const hideMobileListHeader = viewMode === 'folders' && mobileDetailOpen && Boolean(selectedShop);

  return (
    <div className="space-y-2.5 lg:h-full lg:flex lg:flex-col lg:gap-2.5 lg:space-y-0 lg:min-h-0">
      {/* Compact Header Strip */}
      <section className={`shrink-0 fso-card rounded-2xl p-3 space-y-2 ${hideMobileListHeader ? 'hidden lg:block' : ''}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="text-sm sm:text-base font-bold text-ink truncate">
              {viewMode === 'register'
                ? 'Zone Improvement Register'
                : `Shop Folders (${shops.length})`}
            </h1>
            <p className="text-[11px] text-ink-muted hidden sm:block">
              {viewMode === 'register'
                ? 'Pick your FSO name, claim/tag cases, and download your Combined Excel.'
                : 'Tap any Shop to open its PDFs, Notices, Answers, Photos & Visit History.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {viewMode === 'register' && (
              <button
                type="button"
                onClick={() => setViewMode('folders')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-surface-muted border border-line text-ink cursor-pointer"
              >
                &larr; Shop Folders
              </button>
            )}
            {duplicateClusters.length > 0 && (
              <button
                type="button"
                onClick={handleMergeDuplicates}
                className="fso-row-card inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-warning-bg text-warning-ink border border-warning-border hover:opacity-90 cursor-pointer"
                title="Combine duplicate shop folders with matching name or FSSAI number"
              >
                Merge ({duplicateClusters.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="fso-row-card inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-surface-muted text-ink border border-line hover:opacity-90 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Import Excel</span>
              <span className="sm:hidden">Import</span>
            </button>
            <input ref={importInputRef} type="file" accept=".xlsx,.csv" onChange={handleBulkImport} className="hidden" />
            <button
              type="button"
              onClick={openAddShopModal}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs hover:opacity-95 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Shop
            </button>
          </div>
        </div>

        {importStatus && (
          <div className="p-2 rounded-xl bg-success-bg border border-success-border text-xs text-success-ink flex items-center justify-between gap-2">
            <span>{importStatus}</span>
            <button type="button" onClick={() => setImportStatus(null)} className="font-semibold hover:underline cursor-pointer shrink-0">
              OK
            </button>
          </div>
        )}

        {viewMode === 'folders' && blankOfficerShops.length > 0 && (
          <div className="p-2 rounded-xl bg-warning-bg border border-warning-border text-[11px] text-warning-ink flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-start gap-1.5 min-w-0 flex-1">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <strong>{blankOfficerShops.length} Blank FSO Name:</strong>{' '}
                <span className="font-medium">
                  {blankOfficerShops.slice(0, 2).map((s) => s.shopName).join(', ')}
                  {blankOfficerShops.length > 2 ? ` (+${blankOfficerShops.length - 2})` : ''}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                setOfficerFilterOverride(officerFilter === 'unassigned' ? (myOfficerName ? 'my' : 'all') : 'unassigned')
              }
              className="px-2 py-1 rounded-lg bg-surface text-ink border border-warning-border font-semibold cursor-pointer text-[10px] shrink-0"
            >
              {officerFilter === 'unassigned' ? `Back to ${myOfficerName || 'All'}` : `Show Flagged (${blankOfficerShops.length})`}
            </button>
          </div>
        )}
      </section>

      {/* Sticky Filter & Search Bar on Mobile so users NEVER scroll back up */}
      {viewMode === 'folders' && (
        <section
          className={`sticky top-[49px] z-20 lg:static shrink-0 fso-card rounded-2xl p-2 sm:p-2.5 space-y-2 bg-surface/95 backdrop-blur-md ${
            hideMobileListHeader ? 'hidden lg:block' : ''
          }`}
        >
          <div className="flex flex-col lg:flex-row lg:items-center gap-2">
            <div className="flex items-center gap-1.5 flex-1 min-w-0">
              <div className="relative flex-1 min-w-0">
                <Search className="w-3.5 h-3.5 text-ink-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search shop, FSSAI, FSO, PDF..."
                  className="w-full pl-8 pr-2.5 py-1.5 rounded-xl border border-line bg-surface-muted text-xs text-ink focus:bg-surface focus:outline-none focus:border-brand"
                />
              </div>

              <ThemeSelect
                size="sm"
                align="right"
                ariaLabel="Filter shops by FSO officer"
                menuTitle="Filter by FSO Officer"
                value={officerFilter}
                onChange={(val) => setOfficerFilterOverride(val)}
                className="max-w-[165px] sm:max-w-[215px] shrink-0"
                options={[
                  ...(myOfficerName
                    ? [
                        {
                          value: 'my',
                          label: myOfficerName,
                          badge: String(officerCounts.myCount),
                          badgeTone: 'brand' as const,
                        },
                      ]
                    : []),
                  ...(blankOfficerShops.length > 0
                    ? [
                        {
                          value: 'unassigned',
                          label: 'Blank FSO Name',
                          badge: String(blankOfficerShops.length),
                          badgeTone: 'warning' as const,
                        },
                      ]
                    : []),
                  {
                    value: 'all',
                    label: 'All Zone',
                    badge: String(shops.length),
                  },
                  ...officerCounts.byOfficer
                    .filter(
                      (o) => !myOfficerName || normalizeOfficerKey(o.name) !== normalizeOfficerKey(myOfficerName)
                    )
                    .map((o) => ({
                      value: o.name,
                      label: o.name,
                      badge: String(o.count),
                    })),
                ]}
              />
            </div>

            <div className="grid grid-cols-3 lg:flex items-center gap-1 p-1 rounded-xl bg-surface-muted border border-line-subtle text-[11px]">
              {(
                [
                  [
                    'all',
                    `All (${tabCounts.all})`,
                    filterTab === 'all',
                  ],
                  [
                    'action_due',
                    `Due (${tabCounts.actionDue})`,
                    filterTab === 'action_due' || filterTab === 'notice_sent' || filterTab === 'answers_received',
                  ],
                  [
                    'clean_closed',
                    `Closed (${tabCounts.cleanClosed})`,
                    filterTab === 'clean_closed' || filterTab === 'none' || filterTab === 'closed',
                  ],
                ] as [FilterTab, string, boolean][]
              ).map(([key, label, isActive]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilterTabOverride(key)}
                  className={`px-2.5 py-1 rounded-lg font-semibold transition-all duration-200 cursor-pointer truncate ${
                    isActive
                      ? 'bg-action-dark text-action-dark-fg shadow-xs'
                      : 'text-ink-secondary hover:text-ink hover:bg-surface/70'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </section>
      )}

      {viewMode === 'register' ? (
        <div className="lg:flex-1 lg:min-h-0 flex flex-col">
          <ImprovementRegisterPanel
            profile={profile}
            shops={shops}
            inspections={inspections}
            files={files}
            onTriggerUploadRegister={() => importInputRef.current?.click()}
          />
        </div>
      ) : (
      <div className="lg:flex-1 lg:min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
        <div
          className={`lg:col-span-5 min-w-0 fso-card rounded-2xl p-2.5 space-y-2 lg:h-full lg:overflow-y-auto pane-scroll ${
            mobileDetailOpen && selectedShop ? 'hidden lg:block' : 'block'
          }`}
        >
          {filteredShops.length === 0 ? (
            <div className="py-8 px-3 text-center text-xs text-ink-muted space-y-2">
              <FolderOpen className="w-8 h-8 text-ink-muted mx-auto opacity-50" />
              <div>No shops match your filter yet. Add a shop or import your FoSCoS Excel/CSV list.</div>
            </div>
          ) : (
            filteredShops.map((shop) => {
              const badge = STATUS_BADGE[shop.noticeStatus] || STATUS_BADGE.none;
              const fCount = (filesByShop.get(shop.id) || []).length;
              const iCount = (inspectionsByShop.get(shop.id) || []).length;
              const active = selectedShop?.id === shop.id;
              const effShopOfficer = getEffectiveShopOfficer(shop);
              const isBlankFso = !effShopOfficer;

              return (
                <div
                  key={shop.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    setSelectedShopId(shop.id);
                    setMobileDetailOpen(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedShopId(shop.id);
                      setMobileDetailOpen(true);
                    }
                  }}
                  className={`fso-row-card w-full text-left p-3 rounded-xl border cursor-pointer space-y-1.5 transition-colors ${
                    isBlankFso
                      ? active
                        ? 'border-warning-border bg-warning-bg/50 shadow-xs'
                        : 'border-warning-border/70 bg-warning-bg/25 hover:bg-warning-bg/45'
                      : active
                        ? 'border-line bg-surface-muted shadow-xs'
                        : 'border-line-subtle bg-surface hover:bg-surface-muted/70'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <div className="text-xs sm:text-sm font-bold text-ink truncate min-w-0">{shop.shopName}</div>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border shrink-0 ${badge.cls}`}>
                      {badge.label}
                    </span>
                  </div>
                  <div className="text-[11px] text-ink-muted truncate">
                    {shop.fssaiNo ? `FSSAI: ${shop.fssaiNo} · ` : ''}
                    {shop.wardArea || shop.address || 'No area'}
                  </div>
                  <div className="text-[11px] text-ink-secondary flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                      <span>{fCount} file(s)</span>
                      <span>· {iCount} visit(s)</span>
                      {effShopOfficer ? (
                        <span className="text-brand-ink font-semibold">· {effShopOfficer}</span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-warning-bg text-warning-ink border border-warning-border text-[10px] font-bold">
                          <AlertTriangle className="w-2.5 h-2.5" />
                          Blank FSO Name
                        </span>
                      )}
                      {shop.lastInspectedDate && <span>· Last: {formatDisplayDate(shop.lastInspectedDate)}</span>}
                    </div>
                    {isBlankFso && (
                      <div onClick={(e) => e.stopPropagation()} className="shrink-0">
                        <AssigneeSelect
                          compact
                          currentAssignee=""
                          originalAssignee=""
                          myOfficerName={myOfficerName}
                          knownOfficers={knownOfficers}
                          onAssign={(name) => tagShopToOfficer(shop.id, name, 'Assigned blank FSO shop')}
                        />
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div
          className={`lg:col-span-7 min-w-0 fso-card rounded-2xl p-3.5 sm:p-4 lg:h-full lg:flex lg:flex-col lg:min-h-0 space-y-3 lg:space-y-0 ${
            mobileDetailOpen && selectedShop ? 'flex flex-col' : 'hidden lg:flex'
          }`}
        >
          {!selectedShop ? (
            <div className="py-12 lg:my-auto text-center text-xs text-ink-muted space-y-2.5">
              <div className="fso-float mx-auto w-12 h-12 rounded-2xl bg-brand-soft text-brand border border-brand-border flex items-center justify-center shadow-xs">
                <FileSpreadsheet className="w-6 h-6" />
              </div>
              <div>Tap any shop on the left to view all its PDFs, Notices, Answers, Photos &amp; Visit History in 1 click.</div>
            </div>
          ) : (
            <>
              {/* Mobile Sticky Back + Upload Bar */}
              <div className="lg:hidden sticky top-[49px] z-20 -mx-3.5 px-3.5 py-2 -mt-1 mb-2 bg-surface/95 backdrop-blur-md flex items-center justify-between gap-2 border-b border-line-subtle shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setUploadPanelOpen(false);
                    setMobileDetailOpen(false);
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-surface-muted border border-line text-xs font-semibold text-ink hover:border-brand cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5 text-brand" />
                  All Shops ({filteredShops.length})
                </button>
                <button
                  type="button"
                  onClick={() => setUploadPanelOpen((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-brand text-brand-fg text-xs font-semibold cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {uploadPanelOpen ? 'Done' : '+ Upload File'}
                </button>
              </div>
              <div className="shrink-0 space-y-2.5 border-b border-line-subtle pb-3 mb-2.5 min-w-0">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <h2 className="text-sm sm:text-base font-bold text-ink break-words flex-1 min-w-[180px]">
                      {selectedShop.shopName}
                    </h2>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border whitespace-nowrap shrink-0 ${(STATUS_BADGE[selectedShop.noticeStatus] || STATUS_BADGE.none).cls}`}
                    >
                      {(STATUS_BADGE[selectedShop.noticeStatus] || STATUS_BADGE.none).label}
                    </span>
                  </div>
                  <div className="text-xs text-ink-secondary space-y-0.5">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                      <span>
                        <strong>FSSAI:</strong> {selectedShop.fssaiNo || 'Not added'}
                      </span>
                      <span>
                        <strong>Owner:</strong> {selectedShop.ownerName || '—'}
                      </span>
                    </div>
                    <div className="break-words">
                      <strong>Area/Address:</strong> {selectedShop.wardArea ? `${selectedShop.wardArea} — ` : ''}
                      {selectedShop.address || '—'}
                    </div>
                  </div>
                </div>

                <div className="space-y-2 pt-0.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <AssigneeSelect
                      compact
                      currentAssignee={getEffectiveShopOfficer(selectedShop)}
                      originalAssignee={
                        isBlankOfficerName(selectedShop.assignedFsoName) ? '' : selectedShop.assignedFsoName
                      }
                      myOfficerName={myOfficerName}
                      knownOfficers={knownOfficers}
                      onAssign={(name) => tagShopToOfficer(selectedShop.id, name, 'Assigned in Shop Folder')}
                      onRevert={() => untagShopFromOfficer(selectedShop.id)}
                    />
                    <div className="inline-flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditShopModal(selectedShop)}
                        title="Edit shop details"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-surface-muted text-ink border border-line hover:border-brand cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" />
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteShop(selectedShop.id)}
                        title="Delete shop folder"
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                          confirmDeleteShopId === selectedShop.id
                            ? 'bg-danger-solid text-white border-danger-solid'
                            : 'bg-surface-muted text-danger-ink border-line hover:bg-danger-bg'
                        }`}
                      >
                        <Trash2 className="w-3 h-3" />
                        {confirmDeleteShopId === selectedShop.id ? 'Confirm Delete' : 'Delete'}
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setUploadPanelOpen((v) => !v)}
                      className={`hidden sm:inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-semibold border cursor-pointer transition-colors ${
                        uploadPanelOpen
                          ? 'bg-brand text-brand-fg border-brand shadow-xs'
                          : 'bg-brand-soft text-brand-ink border-brand-border hover:opacity-90'
                      }`}
                    >
                      <Upload className="w-3.5 h-3.5 shrink-0" />
                      <span>{uploadPanelOpen ? 'Close Upload' : 'Upload File'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingVisit(null);
                        setVisitModalOpen(true);
                      }}
                      className="inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-2 sm:py-1.5 rounded-xl text-[11px] font-semibold bg-action-dark text-action-dark-fg hover:bg-action-dark-hover shadow-xs cursor-pointer"
                    >
                      <ClipboardCheck className="w-3.5 h-3.5 shrink-0" />
                      <span>Log Visit</span>
                    </button>
                    <button
                      type="button"
                      disabled={exportingZip || (selectedFiles.length === 0 && selectedInspections.length === 0)}
                      onClick={handleExportZip}
                      className="inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-2 sm:py-1.5 rounded-xl text-[11px] font-semibold bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs hover:opacity-95 disabled:opacity-40 cursor-pointer"
                    >
                      <Archive className="w-3.5 h-3.5 shrink-0" />
                      <span className="sm:hidden">{exportingZip ? 'Zipping...' : 'Case ZIP'}</span>
                      <span className="hidden sm:inline">{exportingZip ? 'Zipping...' : 'Export Case ZIP'}</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* 4-Step Shop Status Progress Strip */}
              <div className="shrink-0 grid grid-cols-2 sm:grid-cols-4 gap-1.5 mb-2.5 text-[10px] sm:text-[11px]">
                {[
                  {
                    step: '1. Visited',
                    done:
                      selectedInspections.length > 0 ||
                      Boolean(selectedShop.lastInspectedDate) ||
                      selectedShop.noticeStatus !== 'none',
                  },
                  {
                    step: '2. Notice Given',
                    done: selectedShop.noticeStatus !== 'none',
                  },
                  {
                    step: '3. Shop Replied',
                    done:
                      selectedShop.noticeStatus === 'answers_received' ||
                      selectedShop.noticeStatus === 'closed' ||
                      selectedShop.noticeStatus === 'escalated',
                  },
                  {
                    step:
                      selectedShop.noticeStatus === 'escalated' ? '4. Sent to DO' : '4. Closed',
                    done:
                      selectedShop.noticeStatus === 'closed' ||
                      selectedShop.noticeStatus === 'escalated',
                  },
                ].map((st) => (
                  <div
                    key={st.step}
                    className={`px-2 py-1 rounded-lg border text-center font-semibold truncate ${
                      st.done
                        ? 'bg-success-bg text-success-ink border-success-border'
                        : 'bg-surface-muted text-ink-muted border-line-subtle'
                    }`}
                  >
                    {st.done ? `✓ ${st.step}` : st.step}
                  </div>
                ))}
              </div>

              {/* 2 Clean Internal Shop Folder Tabs: Files & Visits (Upload opens directly on toggle) */}
              <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 mb-2.5">
                <div className="inline-flex items-center gap-1 p-1 rounded-2xl bg-surface-muted border border-line-subtle" role="tablist" aria-label="Shop Folder Tabs">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={cabinetTab !== 'visits' && !uploadPanelOpen}
                    onClick={() => {
                      setUploadPanelOpen(false);
                      setCabinetTab('files');
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all duration-200 cursor-pointer ${
                      cabinetTab !== 'visits' && !uploadPanelOpen
                        ? 'bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs'
                        : 'text-ink-secondary hover:text-ink hover:bg-surface/70'
                    }`}
                  >
                    Files &amp; Photos ({selectedFiles.length})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={cabinetTab === 'visits' && !uploadPanelOpen}
                    onClick={() => {
                      setUploadPanelOpen(false);
                      setCabinetTab('visits');
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all duration-200 cursor-pointer ${
                      cabinetTab === 'visits' && !uploadPanelOpen
                        ? 'bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs'
                        : 'text-ink-secondary hover:text-ink hover:bg-surface/70'
                    }`}
                  >
                    Visit History ({selectedInspections.length})
                  </button>
                </div>
              </div>

              <div key={uploadPanelOpen ? 'upload' : cabinetTab} className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto pane-scroll pr-1 p-0.5 fso-tab-enter">
                {uploadPanelOpen ? (
                  <div className="space-y-2">
                    <FileDropzone
                      shops={shops}
                      presetShopId={selectedShop.id}
                      onSaved={() => {
                        setUploadPanelOpen(false);
                        setCabinetTab('files');
                      }}
                    />
                  </div>
                ) : cabinetTab !== 'visits' && (
                  <div className="space-y-3">
                    {selectedFiles.length === 0 ? (
                      <div className="text-xs text-ink-muted p-5 rounded-xl bg-surface-muted border border-line-subtle text-center space-y-2.5">
                        <div>No files uploaded yet. Upload PDFs, Word docs, Excel sheets, or spot photos for this shop.</div>
                        <button
                          type="button"
                          onClick={() => setUploadPanelOpen(true)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-brand text-brand-fg hover:bg-brand-hover cursor-pointer"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          + Upload Photo / PDF Now
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-3 fso-stagger">
                        {DOC_GROUP_BUCKETS.map((bucket) => {
                          const groupFiles = selectedFiles.filter(
                            (f) =>
                              bucket.categories.has(f.docCategory) ||
                              (bucket.id === 'media' &&
                                !DOC_GROUP_BUCKETS[0].categories.has(f.docCategory) &&
                                !DOC_GROUP_BUCKETS[1].categories.has(f.docCategory))
                          );
                          if (groupFiles.length === 0) return null;
                          return (
                            <div key={bucket.id} className="space-y-1.5">
                              <div className="text-[11px] font-bold text-ink-secondary px-1 flex items-center justify-between">
                                <span>{bucket.title}</span>
                                <span className="text-[10px] text-ink-muted font-normal">
                                  {groupFiles.length} file{groupFiles.length === 1 ? '' : 's'}
                                </span>
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                {groupFiles.map((f) => {
                                  const catLabel =
                                    DOC_CATEGORY_OPTIONS.find((opt) => opt.id === f.docCategory)?.label
                                      .split('(')[0]
                                      .trim() || f.docCategory;
                                  return (
                                    <button
                                      key={f.id}
                                      type="button"
                                      onClick={() => setPreviewFile(f)}
                                      className="fso-row-card text-left p-2.5 rounded-xl bg-surface-muted border border-line-subtle hover:border-brand flex items-center justify-between gap-2.5 cursor-pointer min-w-0"
                                    >
                                      <div className="flex items-center gap-2.5 min-w-0">
                                        <FileCardIcon file={f} />
                                        <div className="min-w-0 space-y-0.5">
                                          <div className="text-xs font-bold text-ink truncate">
                                            {f.fileName}
                                          </div>
                                          <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-ink-muted">
                                            <span className="px-1.5 py-0.5 rounded bg-brand-soft text-brand-ink font-semibold border border-brand-border/50 truncate max-w-[155px]">
                                              {catLabel}
                                            </span>
                                            <span>{formatBytes(f.sizeBytes)}</span>
                                            {f.extractedMeta?.detectedDate && (
                                              <span>· {formatDisplayDate(f.extractedMeta.detectedDate)}</span>
                                            )}
                                          </div>
                                        </div>
                                      </div>
                                      <span className="text-[11px] font-semibold text-brand shrink-0">
                                        View
                                      </span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {!uploadPanelOpen && cabinetTab === 'visits' && (
                  <div className="space-y-2 fso-stagger">
                    {selectedInspections.length === 0 ? (
                      <div className="text-xs text-ink-muted p-4 rounded-xl bg-surface-muted border border-line-subtle text-center">
                        No inspections logged yet for this shop. Click <strong>Log Visit</strong> above to add one.
                      </div>
                    ) : (
                      selectedInspections.map((ins) => (
                        <div key={ins.id} className="fso-row-card p-3 rounded-xl bg-surface-muted border border-line-subtle space-y-1.5 text-xs">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <span className="font-bold text-ink">
                              {formatDisplayDate(ins.visitDate)} · {ins.visitType.replace('_', ' ')} ({ins.outcome.replace('_', ' ')})
                            </span>
                            <div className="flex flex-wrap items-center justify-end gap-1.5">
                              {ins.outcome === 'notice_sec32' && !ins.answersReceivedDate && !ins.reinspectionCompletedDate && (
                                <button
                                  type="button"
                                  onClick={() => handleLogAnswersReceived(ins)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-brand text-brand-fg hover:bg-brand-hover cursor-pointer"
                                >
                                  <CheckCircle2 className="w-3 h-3" />
                                  Log Answers Received
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingVisit(ins);
                                  setVisitModalOpen(true);
                                }}
                                title="Edit visit"
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold bg-surface border border-line text-ink-secondary hover:text-ink cursor-pointer"
                              >
                                <Pencil className="w-3 h-3" />
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteVisit(ins.id)}
                                title="Delete visit"
                                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                                  confirmDeleteVisitId === ins.id
                                    ? 'bg-danger-solid text-white border-danger-solid'
                                    : 'bg-surface border-line text-danger-ink hover:bg-danger-bg'
                                }`}
                              >
                                <Trash2 className="w-3 h-3" />
                                {confirmDeleteVisitId === ins.id ? 'Confirm' : 'Delete'}
                              </button>
                            </div>
                          </div>
                          {ins.notes && <p className="text-ink-secondary">{ins.notes}</p>}
                          <div className="text-[11px] text-ink-muted flex flex-wrap gap-3">
                            {ins.noticeDueDate && <span>Notice Due: {formatDisplayDate(ins.noticeDueDate)}</span>}
                            {ins.answersReceivedDate && (
                              <span className="text-brand-ink font-semibold">
                                Answers Received: {formatDisplayDate(ins.answersReceivedDate)} &rarr; Re-Inspect: {formatDisplayDate(ins.reinspectionDueDate)}
                              </span>
                            )}
                            {ins.reinspectionCompletedDate && (
                              <span className="text-success-ink font-semibold">
                                Re-Inspected: {formatDisplayDate(ins.reinspectionCompletedDate)} ({ins.reinspectionResult})
                              </span>
                            )}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
      )}

      {addModalOpen && (
        <ModalPortal onClose={() => setAddModalOpen(false)} zIndexClass="z-50" ariaLabel="Add or Edit Shop">
          <form
            onSubmit={handleAddOrUpdateShop}
            className="w-full sm:max-w-lg bg-surface rounded-t-2xl sm:rounded-2xl border border-line p-4 sm:p-5 space-y-3 max-h-[90dvh] overflow-y-auto pane-scroll overscroll-contain shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-line-subtle pb-2">
              <h3 className="text-sm font-bold text-ink">
                {editingShopId ? 'Edit Shop / FBO Details' : 'Add New Shop / FBO'}
              </h3>
              <button type="button" onClick={() => setAddModalOpen(false)} className="p-1.5 rounded-lg text-ink-muted hover:bg-surface-muted cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <label className="space-y-1 sm:col-span-2">
                <span className="font-semibold text-ink-secondary">Shop / Establishment Name *</span>
                <input
                  required
                  type="text"
                  value={newShop.shopName}
                  onChange={(e) => setNewShop({ ...newShop, shopName: e.target.value })}
                  placeholder="e.g., Shri Ganesh Dairy & Sweets"
                  className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-ink-secondary">14-Digit FSSAI License / Reg No.</span>
                <input
                  type="text"
                  value={newShop.fssaiNo}
                  onChange={(e) => setNewShop({ ...newShop, fssaiNo: e.target.value })}
                  placeholder="e.g., 11524001000123"
                  className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-ink-secondary">Owner / Proprietor Name</span>
                <input
                  type="text"
                  value={newShop.ownerName}
                  onChange={(e) => setNewShop({ ...newShop, ownerName: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-ink-secondary">Ward / Taluka / Market Area</span>
                <input
                  type="text"
                  value={newShop.wardArea}
                  onChange={(e) => setNewShop({ ...newShop, wardArea: e.target.value })}
                  placeholder="e.g., Market Road / Ward 4"
                  className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-ink-secondary">Phone</span>
                <input
                  type="text"
                  value={newShop.phone}
                  onChange={(e) => setNewShop({ ...newShop, phone: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-ink-secondary">Assigned FSO / Officer</span>
                <input
                  type="text"
                  list="shop-fso-assignees"
                  value={shopAssigneeDraft}
                  onChange={(e) => setShopAssigneeDraft(e.target.value)}
                  placeholder="e.g., H.A.Yeole"
                  className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink"
                />
                <datalist id="shop-fso-assignees">
                  {knownOfficers.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              </label>
              <label className="space-y-1 sm:col-span-2">
                <span className="font-semibold text-ink-secondary">Address</span>
                <input
                  type="text"
                  value={newShop.address}
                  onChange={(e) => setNewShop({ ...newShop, address: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-line bg-surface-muted text-ink"
                />
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setAddModalOpen(false)} className="px-3.5 py-2 rounded-lg text-xs border border-line text-ink-secondary cursor-pointer">
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 rounded-lg text-xs font-semibold bg-brand text-brand-fg hover:bg-brand-hover cursor-pointer">
                Save Shop
              </button>
            </div>
          </form>
        </ModalPortal>
      )}

      {previewFile && (
        <FilePreviewModal
          file={previewFile}
          shops={shops}
          files={selectedFiles}
          onSelectFile={(nextFile) => setPreviewFile(nextFile)}
          onClose={() => setPreviewFile(null)}
        />
      )}
      {visitModalOpen && selectedShop && (
        <QuickVisitModal
          shops={shops}
          presetShopId={selectedShop.id}
          existingInspection={editingVisit || undefined}
          onClose={() => {
            setVisitModalOpen(false);
            setEditingVisit(null);
          }}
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
            setOfficerFilterOverride(summary.selectedOfficer ? 'my' : 'all');
            setImportStatus(
              summary.selectedOfficer
                ? `Imported ${summary.totalRows} rows (${summary.createdShops} new shops, ${summary.createdInspections + summary.updatedInspections} records). Automatically showing "${summary.selectedOfficer}".`
                : `Imported ${summary.totalRows} rows (${summary.createdShops} new shops). Blank-FSO firms are flagged at the top to assign later.`
            );
          }}
        />
      )}
    </div>
  );
}

export default function FbosPage() {
  return (
    <Suspense fallback={<div className="p-4 text-xs text-ink-muted">Loading Shop Cabinet...</div>}>
      <FbosCabinetInner />
    </Suspense>
  );
}
