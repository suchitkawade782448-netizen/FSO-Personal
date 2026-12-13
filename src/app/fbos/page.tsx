'use client';

import React, { Suspense, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, FolderOpen, Plus, Search, Upload } from 'lucide-react';
import ShopDetailPanel from '@/components/fbos/ShopDetailPanel';
import ShopListItem from '@/components/fbos/ShopListItem';
import ThemeSelect from '@/components/ui/ThemeSelect';
import { useFsoData } from '@/context/FsoDataContext';
import { useWorkspaceSection, type FbosFilterTab } from '@/context/WorkspaceContext';
import { useAutoResetConfirm } from '@/hooks/useAutoResetConfirm';
import { exportShopCaseZip } from '@/lib/caseExporter';
import { db, uid } from '@/lib/db';
import {
  findDuplicateShopClusters,
  markNoticeAnswersReceived,
  mergeDuplicateShops,
} from '@/lib/fileActions';
import { parseShopsFromSpreadsheet } from '@/lib/fileExtractor';
import { detectWorkbookRegisterType } from '@/lib/importEngine/excelParser';
import { normalizeSearchText } from '@/lib/marathiTools';
import {
  getEffectiveShopOfficer,
  isBlankOfficerName,
  isShopForOfficer,
  normalizeOfficerKey,
  recomputeShopStatusFromInspections,
  tagShopToOfficer,
} from '@/lib/registerSync';
import { sanitizeFssaiInput, sanitizePhoneInput, validateFssaiOptional, validatePhoneOptional } from '@/lib/validation';
import { DOC_CATEGORY_OPTIONS, type FboShop, type InspectionRecord, type StoredFileMeta } from '@/lib/types';

const ShopFormModal = dynamic(() => import('@/components/fbos/ShopFormModal'), { ssr: false });
const FilePreviewModal = dynamic(() => import('@/components/field/FilePreviewModal'), { ssr: false });
const QuickVisitModal = dynamic(() => import('@/components/field/QuickVisitModal'), { ssr: false });
const RegisterImportModal = dynamic(() => import('@/components/field/RegisterImportModal'), { ssr: false });

type FilterTab = FbosFilterTab;

const DOC_ORDER_MAP = new Map(DOC_CATEGORY_OPTIONS.map((o, idx) => [o.id, idx]));

function FbosCabinetInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialShopId = searchParams.get('shopId');
  const paramStatus = searchParams.get('status');
  const paramView = searchParams.get('view');
  const initialFilter: FilterTab =
    paramStatus === 'notice_sent' ||
    paramStatus === 'answers_received' ||
    paramStatus === 'none' ||
    paramStatus === 'closed'
      ? paramStatus
      : 'all';

  const {
    profile,
    shops,
    filesByShop,
    inspectionsByShop,
    myOfficerName,
    knownOfficers,
  } = useFsoData();
  const { draft, update } = useWorkspaceSection('fbos');

  const {
    selectedShopId,
    filterTabOverride,
    cabinetTab,
    search,
    addModalOpen,
    editingShopId,
    newShop,
  } = draft;

  const setSelectedShopId = useCallback((val: string | null | undefined) => update({ selectedShopId: val }), [update]);
  const setFilterTabOverride = useCallback((val: FilterTab | null) => update({ filterTabOverride: val }), [update]);
  const setCabinetTab = useCallback((val: 'files' | 'visits' | 'upload') => update({ cabinetTab: val }), [update]);
  const setSearch = useCallback((val: string) => update({ search: val }), [update]);
  const setAddModalOpen = useCallback((val: boolean) => update({ addModalOpen: val }), [update]);
  const setEditingShopId = useCallback((val: string | null) => update({ editingShopId: val }), [update]);
  const setNewShop = useCallback(
    (next: typeof newShop) => update({ newShop: next }),
    [update]
  );

  const filterTab: FilterTab = filterTabOverride ?? initialFilter;
  const deferredSearch = useDeferredValue(search);

  // Redirect legacy ?view=register links cleanly to dedicated Reports Register tab
  useEffect(() => {
    if (paramView === 'register') {
      router.replace('/reports?tab=register');
    }
  }, [paramView, router]);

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

  const [visibleLimit, setVisibleLimit] = useState(50);
  const { armedId: confirmDeleteShopId, arm: armDeleteShop, reset: resetDeleteShop } = useAutoResetConfirm();
  const [visitModalOpen, setVisitModalOpen] = useState(false);
  const [editingVisit, setEditingVisit] = useState<InspectionRecord | null>(null);
  const { armedId: confirmDeleteVisitId, arm: armDeleteVisit, reset: resetDeleteVisit } = useAutoResetConfirm();
  const [previewFile, setPreviewFile] = useState<StoredFileMeta | null>(null);
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [exportingZip, setExportingZip] = useState(false);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(() => Boolean(initialShopId));
  const [uploadPanelOpen, setUploadPanelOpen] = useState(false);
  const [pendingRegisterImport, setPendingRegisterImport] = useState<{
    file: File;
    fileName: string;
  } | null>(null);
  const [shopAssigneeDraft, setShopAssigneeDraft] = useState('');
  const [shopFormError, setShopFormError] = useState<string | null>(null);

  const importInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!initialShopId && !paramStatus) return;
    queueMicrotask(() => {
      update({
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
  }, [initialShopId, paramStatus, update]);

  const activeShopId = selectedShopId !== undefined ? selectedShopId : initialShopId;

  // Pre-compute normalized shop+files search string once per data update -> sub-ms filtering per keystroke
  const shopSearchMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of shops) {
      const shopFiles = filesByShop.get(s.id) || [];
      const parts = [
        normalizeSearchText(s.shopName),
        normalizeSearchText(s.ownerName),
        normalizeSearchText(s.fssaiNo),
        normalizeSearchText(s.wardArea),
        normalizeSearchText(s.address),
        normalizeSearchText(getEffectiveShopOfficer(s)),
      ];
      for (const f of shopFiles) {
        parts.push(normalizeSearchText(f.fileName));
        if (f.extractedText) parts.push(normalizeSearchText(f.extractedText));
        if (f.notes) parts.push(normalizeSearchText(f.notes));
      }
      map.set(s.id, parts.filter(Boolean).join(' '));
    }
    return map;
  }, [shops, filesByShop]);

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
    const q = normalizeSearchText(deferredSearch);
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
      return (shopSearchMap.get(s.id) || '').includes(q);
    });

    return [...list].sort((a, b) => {
      const aBlank = !getEffectiveShopOfficer(a) ? 0 : 1;
      const bBlank = !getEffectiveShopOfficer(b) ? 0 : 1;
      if (aBlank !== bBlank) return aBlank - bBlank;
      return a.shopName.localeCompare(b.shopName);
    });
  }, [officerScopedShops, filterTab, deferredSearch, shopSearchMap]);

  const visibleShops = useMemo(
    () => filteredShops.slice(0, visibleLimit),
    [filteredShops, visibleLimit]
  );

  const tabCounts = useMemo(() => {
    const counts = {
      all: officerScopedShops.length,
      actionDue: 0,
      cleanClosed: 0,
    };
    for (const s of officerScopedShops) {
      if (s.noticeStatus === 'notice_sent' || s.noticeStatus === 'overdue' || s.noticeStatus === 'answers_received') {
        counts.actionDue++;
      } else {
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
    return [...list].sort(
      (a, b) => (DOC_ORDER_MAP.get(a.docCategory) ?? 99) - (DOC_ORDER_MAP.get(b.docCategory) ?? 99)
    );
  }, [selectedShop, filesByShop]);

  const selectedInspections = useMemo(
    () => (selectedShop ? inspectionsByShop.get(selectedShop.id) || [] : []),
    [selectedShop, inspectionsByShop]
  );

  const duplicateClusters = useMemo(() => findDuplicateShopClusters(shops), [shops]);

  function openAddShopModal() {
    setShopFormError(null);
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

  const openEditShopModal = useCallback(
    (shop: FboShop) => {
      setShopFormError(null);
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
    },
    [setAddModalOpen, setEditingShopId, setNewShop]
  );

  async function handleAddOrUpdateShop(e: React.FormEvent) {
    e.preventDefault();
    setShopFormError(null);
    if (!newShop.shopName.trim()) {
      setShopFormError('Enter Shop / Establishment Name.');
      return;
    }
    const fssaiErr = validateFssaiOptional(newShop.fssaiNo);
    if (fssaiErr) {
      setShopFormError(fssaiErr);
      return;
    }
    const phoneErr = validatePhoneOptional(newShop.phone);
    if (phoneErr) {
      setShopFormError(phoneErr);
      return;
    }
    const cleanFssai = sanitizeFssaiInput(newShop.fssaiNo);
    const cleanPhone = sanitizePhoneInput(newShop.phone);
    const now = Date.now();
    const cleanAssignee = isBlankOfficerName(shopAssigneeDraft) ? '' : shopAssigneeDraft.trim();
    try {
      if (editingShopId) {
        const prevShop = shops.find((s) => s.id === editingShopId);
        const prevOrig =
          prevShop?.assignedFsoName && !isBlankOfficerName(prevShop.assignedFsoName)
            ? prevShop.assignedFsoName.trim()
            : '';
        const nextAssigned = cleanAssignee ? prevOrig || cleanAssignee : undefined;
        const nextTagged =
          cleanAssignee && prevOrig && prevOrig.toLowerCase() !== cleanAssignee.toLowerCase()
            ? cleanAssignee
            : undefined;
        await db.transaction('rw', [db.shops, db.inspections], async () => {
          await db.shops.update(editingShopId, {
            shopName: newShop.shopName.trim(),
            ownerName: newShop.ownerName.trim(),
            fssaiNo: cleanFssai,
            phone: cleanPhone,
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
        fssaiNo: cleanFssai,
        phone: cleanPhone,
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
    } catch (err) {
      setShopFormError(err instanceof Error ? err.message : 'Failed to save Shop details.');
    }
  }

  const handleDeleteShop = useCallback(
    async (shopId: string) => {
      if (confirmDeleteShopId !== shopId) {
        armDeleteShop(shopId);
        return;
      }
      await db.transaction('rw', [db.shops, db.inspections, db.samples, db.cases, db.files], async () => {
        await db.inspections.where('shopId').equals(shopId).delete();
        await db.samples.where('shopId').equals(shopId).delete();
        await db.cases.where('shopId').equals(shopId).delete();
        await db.files.where('shopId').equals(shopId).modify({ shopId: null, linkedEntityType: 'inbox' });
        await db.shops.delete(shopId);
      });
      resetDeleteShop();
      setSelectedShopId(undefined);
      setImportStatus('Deleted shop folder and moved any attached PDFs/photos safely to Unfiled Inbox.');
    },
    [confirmDeleteShopId, armDeleteShop, resetDeleteShop, setSelectedShopId]
  );

  const handleDeleteVisit = useCallback(
    async (visitId: string) => {
      if (confirmDeleteVisitId !== visitId) {
        armDeleteVisit(visitId);
        return;
      }
      await db.transaction('rw', [db.inspections, db.shops], async () => {
        const existing = await db.inspections.get(visitId);
        await db.inspections.delete(visitId);
        if (existing?.shopId) {
          await recomputeShopStatusFromInspections(existing.shopId);
        }
      });
      resetDeleteVisit();
    },
    [confirmDeleteVisitId, armDeleteVisit, resetDeleteVisit]
  );

  async function handleBulkImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportStatus('Reading Excel/CSV file (streaming memory-safe mode)...');
    try {
      if (file.name.toLowerCase().endsWith('.xlsx')) {
        const buf = await file.arrayBuffer();
        const detected = await detectWorkbookRegisterType(file.name, buf);
        if (detected?.isRegisterMatch) {
          setImportStatus(null);
          setPendingRegisterImport({ file, fileName: file.name });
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

  const handleLogAnswersReceived = useCallback(async (ins: InspectionRecord) => {
    await markNoticeAnswersReceived(ins);
  }, []);

  async function handleMergeDuplicates() {
    const res = await mergeDuplicateShops();
    if (res.removedCount > 0) {
      setSelectedShopId(undefined);
      setImportStatus(
        `Merged ${res.clustersMerged} duplicate group(s) (${res.removedCount} duplicate shop folder removed; all PDFs & records kept safely together).`
      );
    }
  }

  const handleExportZip = useCallback(async () => {
    if (!selectedShop) return;
    setExportingZip(true);
    try {
      await exportShopCaseZip(selectedShop, selectedFiles, selectedInspections);
    } finally {
      setExportingZip(false);
    }
  }, [selectedShop, selectedFiles, selectedInspections]);

  const handleSelectShop = useCallback(
    (shopId: string) => {
      setSelectedShopId(shopId);
      setMobileDetailOpen(true);
    },
    [setSelectedShopId]
  );

  const handleAssignBlankShop = useCallback((shopId: string, name: string) => {
    return tagShopToOfficer(shopId, name, 'Assigned blank FSO shop');
  }, []);

  const hideMobileListHeader = mobileDetailOpen && Boolean(selectedShop);

  return (
    <div className="space-y-2.5 lg:h-full lg:flex lg:flex-col lg:gap-2.5 lg:space-y-0 lg:min-h-0">
      {/* Unified Mobile Sticky Header + Search & Filter Cluster */}
      <div
        className={`sticky top-[49px] z-20 md:static shrink-0 bg-canvas -mx-3 px-3 pt-0.5 pb-1.5 border-b border-line-subtle/50 md:bg-transparent md:mx-0 md:px-0 md:pt-0 md:pb-0 md:border-b-0 space-y-1.5 sm:space-y-2 ${
          hideMobileListHeader ? 'hidden lg:block' : ''
        }`}
      >
        {/* Compact Header Strip */}
        <section className="fso-card rounded-2xl px-3 py-2 sm:p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-bold text-ink truncate">
                Shop Folders ({shops.length})
              </h1>
              <p className="text-[11px] text-ink-muted hidden sm:block">
                Tap any Shop to open its PDFs, Notices, Answers, Photos &amp; Visit History.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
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
        </section>

        {/* Sticky Filter & Search Bar */}
        <section className="fso-card rounded-2xl p-2 sm:p-2.5 space-y-1.5 sm:space-y-2 bg-surface">
        <div className="flex flex-col xl:flex-row xl:items-center gap-2">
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

          <div className="grid grid-cols-3 xl:flex items-center gap-1 p-1 rounded-xl bg-surface-muted border border-line-subtle text-[11px] shrink-0">
            {(
              [
                ['all', `All (${tabCounts.all})`, filterTab === 'all'],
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
      </div>

      {(importStatus || blankOfficerShops.length > 0) && (
        <div className={`shrink-0 space-y-1.5 ${hideMobileListHeader ? 'hidden lg:block' : ''}`}>
          {importStatus && (
            <div className="p-2 rounded-xl bg-success-bg border border-success-border text-xs text-success-ink flex items-center justify-between gap-2">
              <span>{importStatus}</span>
              <button type="button" onClick={() => setImportStatus(null)} className="font-semibold hover:underline cursor-pointer shrink-0">
                OK
              </button>
            </div>
          )}

          {blankOfficerShops.length > 0 && (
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
        </div>
      )}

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
            <>
              {visibleShops.map((shop) => (
                <ShopListItem
                  key={shop.id}
                  shop={shop}
                  active={selectedShop?.id === shop.id}
                  filesCount={(filesByShop.get(shop.id) || []).length}
                  visitsCount={(inspectionsByShop.get(shop.id) || []).length}
                  effShopOfficer={getEffectiveShopOfficer(shop)}
                  myOfficerName={myOfficerName}
                  knownOfficers={knownOfficers}
                  onSelect={handleSelectShop}
                  onAssignBlankShop={handleAssignBlankShop}
                />
              ))}

              {filteredShops.length > visibleLimit && (
                <div className="flex justify-center py-1.5">
                  <button
                    type="button"
                    onClick={() => setVisibleLimit((prev) => prev + 60)}
                    className="px-4 py-1.5 rounded-xl text-xs font-semibold bg-surface-muted border border-line text-ink hover:border-brand cursor-pointer"
                  >
                    Show More ({Math.min(60, filteredShops.length - visibleLimit)} of{' '}
                    {filteredShops.length - visibleLimit} remaining)
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        <ShopDetailPanel
          shops={shops}
          filteredCount={filteredShops.length}
          selectedShop={selectedShop}
          selectedFiles={selectedFiles}
          selectedInspections={selectedInspections}
          mobileDetailOpen={mobileDetailOpen}
          uploadPanelOpen={uploadPanelOpen}
          cabinetTab={cabinetTab}
          myOfficerName={myOfficerName}
          knownOfficers={knownOfficers}
          confirmDeleteShopId={confirmDeleteShopId}
          confirmDeleteVisitId={confirmDeleteVisitId}
          exportingZip={exportingZip}
          onBackMobile={() => {
            setUploadPanelOpen(false);
            setMobileDetailOpen(false);
          }}
          onToggleUploadPanel={() => setUploadPanelOpen((v) => !v)}
          onSetUploadPanelOpen={setUploadPanelOpen}
          onSetCabinetTab={setCabinetTab}
          onEditShop={openEditShopModal}
          onDeleteShop={handleDeleteShop}
          onOpenNewVisit={() => {
            setEditingVisit(null);
            setVisitModalOpen(true);
          }}
          onEditVisit={(ins) => {
            setEditingVisit(ins);
            setVisitModalOpen(true);
          }}
          onDeleteVisit={handleDeleteVisit}
          onLogAnswersReceived={handleLogAnswersReceived}
          onExportZip={handleExportZip}
          onPreviewFile={setPreviewFile}
        />
      </div>

      {addModalOpen && (
        <ShopFormModal
          editingShopId={editingShopId}
          newShop={newShop}
          shopAssigneeDraft={shopAssigneeDraft}
          knownOfficers={knownOfficers}
          formError={shopFormError}
          onChangeNewShop={setNewShop}
          onChangeAssignee={setShopAssigneeDraft}
          onSubmit={handleAddOrUpdateShop}
          onClose={() => setAddModalOpen(false)}
        />
      )}

      {previewFile && (
        <FilePreviewModal
          file={previewFile}
          shops={shops}
          files={selectedFiles}
          onSelectFile={setPreviewFile}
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
          file={pendingRegisterImport.file}
          fileName={pendingRegisterImport.fileName}
          initialOfficerName={profile?.registerFsoName || profile?.name}
          onClose={() => setPendingRegisterImport(null)}
          onImported={(summary) => {
            setPendingRegisterImport(null);
            setOfficerFilterOverride(summary.selectedOfficer ? 'my' : 'all');
            setImportStatus(
              summary.selectedOfficer
                ? `Smart Sync complete (${summary.totalRows} rows): +${summary.createdInspections} inserted, ${summary.updatedInspections} updated under "${summary.selectedOfficer}".`
                : `Smart Sync complete (${summary.totalRows} rows): +${summary.createdInspections} inserted, ${summary.updatedInspections} updated. Blank-FSO firms are flagged to assign anytime.`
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
