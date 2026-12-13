import { addDaysISO, db, todayISO, uid } from './db';
import {
  cleanExtractedShopName,
  extractMetadataAndMatchShop,
  extractTextFromFile,
  findMatchingShop,
  isExtractedPdfTextGarbled,
  normalizeShopKey,
} from './fileExtractor';
import { processEvidencePhoto } from './photoEvidence';
import { runScanOcrOnFile } from './scanOcr';
import type { DocCategory, ExtractedMeta, FboShop, InspectionRecord, SampleRecord, SampleStatus, StoredFile } from './types';

export interface StagedDropItem {
  tempId: string;
  originalFile: File;
  blob: Blob;
  mimeType: string;
  fileExt: string;
  sizeBytes: number;
  extractedText: string;
  extractedMeta: ExtractedMeta;
  selectedShopId: string | null;
  pendingNewShopName?: string;
  pendingNewShopFssai?: string;
  selectedCategory: DocCategory;
  notes: string;
  gpsLat?: number;
  gpsLng?: number;
  sha256Hash?: string;
  capturedAt?: number;
}

export async function prepareDroppedFiles(
  files: File[],
  shops: FboShop[],
  presetShopId?: string | null
): Promise<StagedDropItem[]> {
  const results: StagedDropItem[] = [];

  for (const file of files) {
    const isImage = file.type.startsWith('image/') || /\.(jpg|jpeg|png|webp)$/i.test(file.name);

    if (isImage) {
      const processed = await processEvidencePhoto(file, { includeGps: true });
      const { meta, matchedShopId } = extractMetadataAndMatchShop('', file.name, file.type || 'image/jpeg', shops);
      results.push({
        tempId: uid('stg'),
        originalFile: file,
        blob: processed.blob,
        mimeType: 'image/jpeg',
        fileExt: 'jpg',
        sizeBytes: processed.sizeBytes,
        extractedText: '',
        extractedMeta: meta,
        selectedShopId: presetShopId !== undefined ? presetShopId : matchedShopId,
        pendingNewShopName:
          (presetShopId !== undefined ? presetShopId : matchedShopId) ? '' : meta.shopNameGuess || '',
        pendingNewShopFssai:
          (presetShopId !== undefined ? presetShopId : matchedShopId) ? '' : meta.fssaiNo || '',
        selectedCategory: meta.guessedCategory || 'photo',
        notes: '',
        gpsLat: processed.gpsLat,
        gpsLng: processed.gpsLng,
        sha256Hash: processed.sha256Hash,
        capturedAt: processed.capturedAt,
      });
      continue;
    }

    const { extractedText: rawExtractedText, fileExt } = await extractTextFromFile(file);
    let extractedText = rawExtractedText;
    if (fileExt === 'pdf' && (isExtractedPdfTextGarbled(extractedText) || extractedText.trim().length < 25)) {
      try {
        const ocr = await runScanOcrOnFile(file, file.name, file.type || 'application/pdf', shops, 'eng+mar');
        if (ocr.text.trim()) {
          extractedText = ocr.text;
        }
      } catch {
        // Offline or OCR unavailable — keep extracted PDF text cleanly without blocking upload
      }
    }
    const { meta, matchedShopId } = extractMetadataAndMatchShop(
      extractedText,
      file.name,
      file.type || 'application/octet-stream',
      shops
    );

    results.push({
      tempId: uid('stg'),
      originalFile: file,
      blob: file,
      mimeType: file.type || 'application/octet-stream',
      fileExt,
      sizeBytes: file.size,
      extractedText,
      extractedMeta: meta,
      selectedShopId: presetShopId !== undefined ? presetShopId : matchedShopId,
      pendingNewShopName:
        (presetShopId !== undefined ? presetShopId : matchedShopId) ? '' : meta.shopNameGuess || '',
      pendingNewShopFssai:
        (presetShopId !== undefined ? presetShopId : matchedShopId) ? '' : meta.fssaiNo || '',
      selectedCategory: meta.guessedCategory || 'other',
      notes: '',
    });
  }

  return results;
}

export async function saveStagedFileToVault(item: StagedDropItem): Promise<StoredFile> {
  const now = Date.now();
  const today = todayISO();
  const profile = await db.profile.get('default');
  const officerName = profile?.registerFsoName || profile?.name || undefined;
  const reinspectDays = profile?.defaultReinspectDays || 5;
  const noticeDays = profile?.defaultNoticeDays || 14;
  const detectedDate = item.extractedMeta.detectedDate || today;

  let resolvedShopId = item.selectedShopId;
  let autoCreatedShop: FboShop | null = null;
  if (!resolvedShopId && item.pendingNewShopName?.trim()) {
    const cleanName = cleanExtractedShopName(item.pendingNewShopName) || item.pendingNewShopName.trim();
    const cleanLic = (item.pendingNewShopFssai || item.extractedMeta.fssaiNo || '').replace(/\s+/g, '');

    // Prevent creating duplicate shops during multi-file drops or slight OCR variations
    const liveShops = await db.shops.toArray();
    const existingMatch = findMatchingShop(
      liveShops,
      cleanLic,
      cleanName,
      item.extractedText,
      item.originalFile.name
    );

    if (existingMatch) {
      resolvedShopId = existingMatch.id;
    } else {
      const createdId = uid('shop');
      autoCreatedShop = {
        id: createdId,
        shopName: cleanName,
        ownerName: '',
        fssaiNo: cleanLic,
        phone: '',
        address: '',
        wardArea: '',
        category: 'General',
        noticeStatus: 'none',
        lastInspectedDate: detectedDate,
        assignedFsoName: officerName,
        createdAt: now,
        updatedAt: now,
      };
      resolvedShopId = createdId;
    }
  }

  const stored: StoredFile = {
    id: uid('file'),
    shopId: resolvedShopId,
    linkedEntityType: resolvedShopId ? 'shop' : 'inbox',
    fileName: item.originalFile.name,
    mimeType: item.mimeType,
    fileExt: item.fileExt,
    sizeBytes: item.sizeBytes,
    docCategory: item.selectedCategory,
    extractedText: item.extractedText,
    extractedMeta: item.extractedMeta,
    notes: item.notes.trim() || undefined,
    gpsLat: item.gpsLat,
    gpsLng: item.gpsLng,
    sha256Hash: item.sha256Hash,
    capturedAt: item.capturedAt,
    blob: item.blob,
    createdAt: now,
  };

  await db.transaction('rw', [db.files, db.shops, db.inspections], async () => {
    if (autoCreatedShop) {
      await db.shops.put(autoCreatedShop);
    }
    await db.files.put(stored);

    if (!resolvedShopId) return;
    const shop = autoCreatedShop || (await db.shops.get(resolvedShopId));
    if (!shop) return;

    if (item.selectedCategory === 'fbo_answers') {
      // Trigger immediate Re-Inspection alert when FBO Answers arrive
      const reinspectDue = addDaysISO(today, reinspectDays);
      await db.shops.update(shop.id, {
        noticeStatus: 'answers_received',
        updatedAt: now,
      });

      const activeNotice = await db.inspections
        .where('shopId')
        .equals(shop.id)
        .filter((ins) => ins.outcome === 'notice_sec32' && !ins.reinspectionCompletedDate)
        .first();

      if (activeNotice) {
        await db.inspections.update(activeNotice.id, {
          answersReceivedDate: today,
          replyReceivedFlag: true,
          source:
            activeNotice.source === 'excel_register' || activeNotice.source === 'manual'
              ? 'combined'
              : activeNotice.source || 'pdf_upload',
          answersSummary: item.notes.trim() || `FBO Answers uploaded (${item.originalFile.name})`,
          reinspectionDueDate: reinspectDue,
          updatedAt: now,
        });
      } else {
        await db.inspections.put({
          id: uid('ins'),
          shopId: shop.id,
          visitType: 'routine',
          visitDate: detectedDate,
          notes: item.notes.trim() || `FBO Answers uploaded (${item.originalFile.name})`,
          defects: [],
          outcome: 'notice_sec32',
          source: 'pdf_upload',
          assignedFsoName: shop.taggedToFsoName || shop.assignedFsoName || officerName,
          replyReceivedFlag: true,
          answersReceivedDate: today,
          answersSummary: item.notes.trim() || 'Uploaded via Dropzone',
          reinspectionDueDate: reinspectDue,
          createdAt: now,
          updatedAt: now,
        });
      }
    } else if (item.selectedCategory === 'notice_sec32') {
      const due = addDaysISO(detectedDate, noticeDays);
      await db.shops.update(shop.id, {
        noticeStatus: 'notice_sent',
        lastInspectedDate: detectedDate,
        updatedAt: now,
      });
      const openInspections = await db.inspections
        .where('shopId')
        .equals(shop.id)
        .filter((ins) => !ins.closedOnFoscos && !ins.reinspectionCompletedDate)
        .toArray();
      const targetRef = (item.extractedMeta.refNo || '').trim().toLowerCase();
      openInspections.sort((a, b) => {
        const aRefMatch =
          targetRef &&
          ((a.noticeRefNo || '').trim().toLowerCase() === targetRef ||
            (a.foscorisRefId || '').trim().toLowerCase() === targetRef)
            ? 0
            : 1;
        const bRefMatch =
          targetRef &&
          ((b.noticeRefNo || '').trim().toLowerCase() === targetRef ||
            (b.foscorisRefId || '').trim().toLowerCase() === targetRef)
            ? 0
            : 1;
        if (aRefMatch !== bRefMatch) return aRefMatch - bRefMatch;
        const aRefDate = a.noticeOfflineDate || a.visitDate || '';
        const bRefDate = b.noticeOfflineDate || b.visitDate || '';
        const aDiff = Math.abs(new Date(aRefDate || detectedDate).getTime() - new Date(detectedDate).getTime());
        const bDiff = Math.abs(new Date(bRefDate || detectedDate).getTime() - new Date(detectedDate).getTime());
        return (Number.isFinite(aDiff) ? aDiff : 0) - (Number.isFinite(bDiff) ? bDiff : 0);
      });
      const existingOpen = openInspections[0];
      if (existingOpen) {
        await db.inspections.update(existingOpen.id, {
          foscorisRefId: item.extractedMeta.refNo || existingOpen.foscorisRefId,
          outcome: 'notice_sec32',
          source: existingOpen.source === 'excel_register' || existingOpen.source === 'manual' ? 'combined' : 'pdf_upload',
          noticeRefNo: item.extractedMeta.refNo || existingOpen.noticeRefNo,
          noticeDaysGiven: noticeDays,
          noticeDueDate: due,
          noticeOfflineDate: existingOpen.noticeOfflineDate || detectedDate,
          updatedAt: now,
        });
      } else {
        await db.inspections.put({
          id: uid('ins'),
          shopId: shop.id,
          foscorisRefId: item.extractedMeta.refNo,
          visitType: 'routine',
          visitDate: detectedDate,
          notes: item.notes.trim() || `Improvement Notice uploaded (${item.originalFile.name})`,
          defects: [],
          outcome: 'notice_sec32',
          source: 'pdf_upload',
          assignedFsoName: shop.taggedToFsoName || shop.assignedFsoName || officerName,
          noticeRefNo: item.extractedMeta.refNo,
          noticeDaysGiven: noticeDays,
          noticeDueDate: due,
          noticeOfflineDate: detectedDate,
          createdAt: now,
          updatedAt: now,
        });
      }
    } else if (item.selectedCategory === 'portal_inspection') {
      await db.shops.update(shop.id, {
        lastInspectedDate: detectedDate,
        updatedAt: now,
      });
      await db.inspections.put({
        id: uid('ins'),
        shopId: shop.id,
        foscorisRefId: item.extractedMeta.refNo,
        visitType: 'routine',
        visitDate: detectedDate,
        notes: item.notes.trim() || `Portal inspection PDF uploaded (${item.originalFile.name})`,
        defects: [],
        outcome: 'clean',
        source: 'pdf_upload',
        assignedFsoName: shop.taggedToFsoName || shop.assignedFsoName || officerName,
        createdAt: now,
        updatedAt: now,
      });
    }
  });

  return stored;
}


export async function markNoticeAnswersReceived(ins: InspectionRecord): Promise<void> {
  const profile = await db.profile.get('default');
  const officerName = profile?.registerFsoName || profile?.name || undefined;
  const reinspectDays = profile?.defaultReinspectDays || 5;
  const today = todayISO();
  const due = addDaysISO(today, reinspectDays);
  const now = Date.now();

  await db.transaction('rw', [db.inspections, db.shops], async () => {
    await db.inspections.update(ins.id, {
      answersReceivedDate: today,
      replyReceivedFlag: true,
      assignedFsoName: ins.assignedFsoName || officerName,
      reinspectionDueDate: due,
      updatedAt: now,
    });
    await db.shops.update(ins.shopId, {
      noticeStatus: 'answers_received',
      updatedAt: now,
    });
  });
}

export async function changeSampleStatus(id: string, status: SampleStatus): Promise<void> {
  const today = todayISO();
  const patch: Partial<SampleRecord> = { status, updatedAt: Date.now() };
  if (status === 'dispatched') patch.dispatchedDate = today;
  if (
    status === 'lab_received' ||
    status === 'safe' ||
    status === 'substandard' ||
    status === 'misbranded' ||
    status === 'unsafe'
  ) {
    patch.labReportDate = today;
    if (status !== 'safe' && status !== 'lab_received') {
      patch.rflAppealDueDate = addDaysISO(today, 30);
    }
  }
  await db.samples.update(id, patch);
}

/**
 * Groups duplicate shops sharing normalized core name or trailing 11-digit FSSAI license.
 * Pre-computes normalized keys in O(N) once before matching.
 */
export function findDuplicateShopClusters(shops: FboShop[]): FboShop[][] {
  if (shops.length < 2) return [];
  const prep = shops.map((shop) => {
    const key = normalizeShopKey(shop.shopName);
    const lic = shop.fssaiNo.replace(/\D/g, '');
    const tail11 = lic.length >= 12 ? lic.slice(-11) : '';
    return { shop, key, lic, tail11 };
  });

  const clusters: FboShop[][] = [];
  const visited = new Set<string>();

  for (let i = 0; i < prep.length; i++) {
    const a = prep[i];
    if (visited.has(a.shop.id)) continue;

    const group: FboShop[] = [a.shop];
    const hasKey = a.key.length >= 4;
    const hasLic = Boolean(a.tail11);
    if (!hasKey && !hasLic) {
      visited.add(a.shop.id);
      continue;
    }

    for (let j = i + 1; j < prep.length; j++) {
      const b = prep[j];
      if (visited.has(b.shop.id)) continue;

      const bothFullDistinctLic =
        a.lic.length === 14 && b.lic.length === 14 && a.lic !== b.lic;
      if (bothFullDistinctLic) continue;

      const sameKey =
        hasKey &&
        a.key.length >= 6 &&
        b.key.length >= 6 &&
        a.key === b.key;
      const sameLic =
        hasLic &&
        Boolean(b.tail11) &&
        (a.lic === b.lic || a.lic.endsWith(b.tail11) || b.lic.endsWith(a.tail11));

      if (sameKey || sameLic) {
        group.push(b.shop);
        visited.add(b.shop.id);
      }
    }

    visited.add(a.shop.id);
    if (group.length > 1) clusters.push(group);
  }
  return clusters;
}

/**
 * Safely merges duplicate shop folders into one clean primary folder and updates all linked records.
 */
export async function mergeDuplicateShops(): Promise<{ clustersMerged: number; removedCount: number }> {
  const allShops = await db.shops.toArray();
  const clusters = findDuplicateShopClusters(allShops);
  if (clusters.length === 0) return { clustersMerged: 0, removedCount: 0 };

  let removedCount = 0;
  await db.transaction(
    'rw',
    [db.shops, db.files, db.inspections, db.samples, db.cases],
    async () => {
      for (const group of clusters) {
        // Prefer the shop with a full 14-digit FSSAI license and cleanest name
        const sorted = [...group].sort((a, b) => {
          const aScore = (a.fssaiNo.replace(/\D/g, '').length === 14 ? 10 : 0) + (a.ownerName ? 2 : 0);
          const bScore = (b.fssaiNo.replace(/\D/g, '').length === 14 ? 10 : 0) + (b.ownerName ? 2 : 0);
          return bScore - aScore || a.createdAt - b.createdAt;
        });

        const primary = sorted[0];
        const cleanPrimaryName = cleanExtractedShopName(primary.shopName) || primary.shopName;
        const bestLic =
          group.map((g) => g.fssaiNo.replace(/\D/g, '')).find((l) => l.length === 14) || primary.fssaiNo;

        await db.shops.update(primary.id, {
          shopName: cleanPrimaryName,
          fssaiNo: bestLic,
          ownerName: primary.ownerName || group.find((g) => g.ownerName)?.ownerName || '',
          address: primary.address || group.find((g) => g.address)?.address || '',
          wardArea: primary.wardArea || group.find((g) => g.wardArea)?.wardArea || '',
          updatedAt: Date.now(),
        });

        for (const dup of sorted.slice(1)) {
          await db.files.where('shopId').equals(dup.id).modify({ shopId: primary.id });
          await db.inspections.where('shopId').equals(dup.id).modify({ shopId: primary.id });
          await db.samples.where('shopId').equals(dup.id).modify({ shopId: primary.id });
          await db.cases.where('shopId').equals(dup.id).modify({ shopId: primary.id });
          await db.shops.delete(dup.id);
          removedCount++;
        }
      }
    }
  );

  return { clustersMerged: clusters.length, removedCount };
}
