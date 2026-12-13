import JSZip from 'jszip';
import { db, ensureDefaultProfile, formatDisplayDate, todayISO } from './db';
import { shareOrDownloadFile } from './caseExporter';
import { buildChargeHandoverWorkbookBlob, buildMonthlyMisWorkbookBlob } from './excelEngine';
import type {
  ImportBatchRecord,
  RecordChangeHistoryEntry,
  RegisterColumnMappingProfile,
  RegisterRecordEntity,
} from './importEngine/types';
import type {
  CustomTemplate,
  FboShop,
  InspectionRecord,
  LegalCaseRecord,
  OfficerProfile,
  SampleRecord,
  StoredFile,
} from './types';

interface BackupFileManifestItem extends Omit<StoredFile, 'blob'> {
  zipPath: string;
}

interface BackupTemplateManifestItem extends Omit<CustomTemplate, 'blob'> {
  zipPath: string;
}

interface BackupPayload {
  schemaVersion: number;
  exportedAt: string;
  profile: OfficerProfile[];
  shops: FboShop[];
  inspections: InspectionRecord[];
  samples: SampleRecord[];
  cases: LegalCaseRecord[];
  registerRecords?: RegisterRecordEntity[];
  importBatches?: ImportBatchRecord[];
  recordChangeHistory?: RecordChangeHistoryEntry[];
  registerColumnMappings?: RegisterColumnMappingProfile[];
  fileManifest: BackupFileManifestItem[];
  templateManifest: BackupTemplateManifestItem[];
}

export interface SystematicBackupEntry {
  /** Subpath segments under `Maharashtra-FDA-FSO-Backup/` */
  folders: string[];
  fileName: string;
  mimeType: string;
  blob: Blob;
  cacheKey: string;
  signature: string;
}

export function sanitizeFolderSegment(name: string): string {
  return (name || 'Unnamed')
    .trim()
    .replace(/[\\/:*?"<>|\s]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64) || 'Unnamed';
}

export async function buildFullRestoreZipBlob(): Promise<{
  blob: Blob;
  fileName: string;
  fileCount: number;
  shopCount: number;
}> {
  const [
    profile,
    shops,
    inspections,
    samples,
    cases,
    files,
    templates,
    registerRecords,
    importBatches,
    recordChangeHistory,
    registerColumnMappings,
  ] = await Promise.all([
    db.profile.toArray(),
    db.shops.toArray(),
    db.inspections.toArray(),
    db.samples.toArray(),
    db.cases.toArray(),
    db.files.toArray(),
    db.templates.toArray(),
    db.registerRecords.toArray(),
    db.importBatches.toArray(),
    db.recordChangeHistory.toArray(),
    db.registerColumnMappings.toArray(),
  ]);

  const zip = new JSZip();
  const fileManifest: BackupFileManifestItem[] = [];
  const templateManifest: BackupTemplateManifestItem[] = [];

  for (const f of files) {
    const safe = f.fileName.replace(/[^a-zA-Z0-9._\-\u0900-\u097F]+/g, '_');
    const zipPath = `files/${f.id}__${safe}`;
    zip.file(zipPath, f.blob);
    const { blob: _ignored, ...rest } = f;
    void _ignored;
    fileManifest.push({ ...rest, zipPath });
  }

  for (const t of templates) {
    const safe = t.fileName.replace(/[^a-zA-Z0-9._\-\u0900-\u097F]+/g, '_');
    const zipPath = `templates/${t.id}__${safe}`;
    zip.file(zipPath, t.blob);
    const { blob: _ignored, ...rest } = t;
    void _ignored;
    templateManifest.push({ ...rest, zipPath });
  }

  const payload: BackupPayload = {
    schemaVersion: 2,
    exportedAt: new Date().toISOString(),
    profile,
    shops,
    inspections,
    samples,
    cases,
    registerRecords,
    importBatches,
    recordChangeHistory,
    registerColumnMappings,
    fileManifest,
    templateManifest,
  };

  zip.file('metadata.json', JSON.stringify(payload, null, 2));

  const outBlob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  const stamp = todayISO();
  return {
    blob: outBlob,
    fileName: `FSO_Mobile_Backup_${stamp}.zip`,
    fileCount: files.length,
    shopCount: shops.length,
  };
}

async function touchLastBackupAt() {
  const existing = await ensureDefaultProfile();
  await db.profile.put({ ...existing, lastBackupAt: Date.now() });
}

export async function exportFullMobileBackup(): Promise<{
  mode: 'shared' | 'downloaded';
  fileCount: number;
  shopCount: number;
}> {
  const { blob, fileName, fileCount, shopCount } = await buildFullRestoreZipBlob();
  const mode = await shareOrDownloadFile(blob, fileName, 'Maharashtra FSO Mobile Backup');
  await touchLastBackupAt();
  return { mode, fileCount, shopCount };
}

/**
 * Generates the systematic folder hierarchy used by BOTH Google Drive Auto-Sync
 * and offline structured ZIP / local directory exports:
 *   Maharashtra-FDA-FSO-Backup/
 *     00-Full-Vault-Snapshots/
 *     01-Monthly-MIS-and-Handover/
 *     02-Shop-Case-Cabinets/<ShopName__FSSAI>/
 *     03-Samples-Sec47-and-Lab/
 *     04-Legal-Cases-AO-Court/
 *     05-Unfiled-Inbox/
 */
export async function buildSystematicBackupEntries(): Promise<{
  entries: SystematicBackupEntry[];
  shopCount: number;
  fileCount: number;
}> {
  const today = todayISO();
  const monthPrefix = today.slice(0, 7);

  const [profile, shops, inspections, samples, cases, files] = await Promise.all([
    db.profile.get('default'),
    db.shops.toArray(),
    db.inspections.toArray(),
    db.samples.toArray(),
    db.cases.toArray(),
    db.files.toArray(),
  ]);

  const [fullZip, misExcel, handoverExcel] = await Promise.all([
    buildFullRestoreZipBlob(),
    buildMonthlyMisWorkbookBlob(monthPrefix),
    buildChargeHandoverWorkbookBlob(),
  ]);

  const entries: SystematicBackupEntry[] = [];

  // 00. Full Restore Snapshots (.zip)
  entries.push({
    folders: ['00-Full-Vault-Snapshots'],
    fileName: fullZip.fileName,
    mimeType: 'application/zip',
    blob: fullZip.blob,
    cacheKey: `snapshot_${fullZip.fileName}`,
    signature: `${today}_${shops.length}_${files.length}_${inspections.length}_${samples.length}_${cases.length}`,
  });

  // 01. Monthly MIS & Charge Handover (.xlsx)
  entries.push({
    folders: ['01-Monthly-MIS-and-Handover'],
    fileName: misExcel.fileName,
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    blob: misExcel.blob,
    cacheKey: `mis_${misExcel.fileName}`,
    signature: `mis_${monthPrefix}_${inspections.length}_${samples.length}_${cases.length}_${shops.length}`,
  });

  entries.push({
    folders: ['01-Monthly-MIS-and-Handover'],
    fileName: handoverExcel.fileName,
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    blob: handoverExcel.blob,
    cacheKey: `handover_${today}`,
    signature: `handover_${today}_${inspections.length}_${samples.length}_${cases.length}`,
  });

  // 02. Shop Case Cabinets (one folder per shop)
  const shopFolderMap = new Map<string, string>();
  for (const shop of shops) {
    const fssaiOrId = shop.fssaiNo?.trim() || shop.id.slice(-8);
    const folderName = `${sanitizeFolderSegment(shop.shopName)}__${sanitizeFolderSegment(fssaiOrId)}`;
    shopFolderMap.set(shop.id, folderName);

    const shopVisits = inspections.filter((i) => i.shopId === shop.id);
    const shopSamples = samples.filter((s) => s.shopId === shop.id);
    const shopCases = cases.filter((c) => c.shopId === shop.id);

    const readableSummary = [
      `MAHARASHTRA FDA - SHOP CASE CABINET`,
      `Officer: ${profile?.name || 'FSO'} (${profile?.talukaWard || ''} ${profile?.district || ''})`,
      `Synced On: ${formatDisplayDate(today)}`,
      `--------------------------------------------------`,
      `Shop Name: ${shop.shopName}`,
      `Owner / Prop: ${shop.ownerName || '—'}`,
      `FSSAI License/Reg: ${shop.fssaiNo || '—'}`,
      `Ward / Area: ${shop.wardArea || '—'}`,
      `Address: ${shop.address || '—'}`,
      `Notice Status: ${shop.noticeStatus}`,
      `Last Inspected: ${formatDisplayDate(shop.lastInspectedDate)}`,
      ``,
      `INSPECTIONS & NOTICES (${shopVisits.length}):`,
      ...(shopVisits.length > 0
        ? shopVisits.map(
            (v) =>
              `- ${formatDisplayDate(v.visitDate)} | ${v.visitType} | ${v.outcome} | Due: ${formatDisplayDate(v.noticeDueDate)} | Answers: ${formatDisplayDate(v.answersReceivedDate)} | Notes: ${v.notes || '—'}`
          )
        : ['(None)']),
      ``,
      `SAMPLES (${shopSamples.length}):`,
      ...(shopSamples.length > 0
        ? shopSamples.map(
            (s) =>
              `- ${s.sampleCode} | ${s.foodItem} (${s.sampleType}) | Status: ${s.status} | Cost: Rs.${s.retailCostRs} | Sec 77: ${formatDisplayDate(s.sec77LimitDate)}`
          )
        : ['(None)']),
      ``,
      `LEGAL CASES (${shopCases.length}):`,
      ...(shopCases.length > 0
        ? shopCases.map(
            (c) =>
              `- ${c.caseType} | #${c.caseNumber || 'Pending'} | Status: ${c.status} | Hearing: ${formatDisplayDate(c.nextHearingDate)}`
          )
        : ['(None)']),
    ].join('\n');

    entries.push({
      folders: ['02-Shop-Case-Cabinets', folderName],
      fileName: '_Shop_Case_Summary.txt',
      mimeType: 'text/plain;charset=utf-8',
      blob: new Blob([readableSummary], { type: 'text/plain;charset=utf-8' }),
      cacheKey: `shop_summary_${shop.id}`,
      signature: `${shop.updatedAt}_${shopVisits.length}_${shopSamples.length}_${shopCases.length}`,
    });
  }

  // Shop Files & Unfiled Inbox Files
  for (const f of files) {
    const safeName = sanitizeFolderSegment(f.fileName);
    const parentFolders =
      f.shopId && shopFolderMap.has(f.shopId)
        ? ['02-Shop-Case-Cabinets', shopFolderMap.get(f.shopId)!]
        : ['05-Unfiled-Inbox'];

    entries.push({
      folders: parentFolders,
      fileName: safeName,
      mimeType: f.mimeType || 'application/octet-stream',
      blob: f.blob,
      cacheKey: `file_${f.id}`,
      signature: `${f.id}_${f.sizeBytes}_${f.shopId || 'inbox'}_${f.docCategory}`,
    });
  }

  // 03. Samples Register JSON
  entries.push({
    folders: ['03-Samples-Sec47-and-Lab'],
    fileName: `Samples_Ledger_${today}.json`,
    mimeType: 'application/json',
    blob: new Blob([JSON.stringify(samples, null, 2)], { type: 'application/json' }),
    cacheKey: `samples_${today}`,
    signature: `samples_${samples.map((s) => `${s.id}:${s.updatedAt}`).join('|')}`,
  });

  // 04. Legal Cases JSON
  entries.push({
    folders: ['04-Legal-Cases-AO-Court'],
    fileName: `Legal_Cases_${today}.json`,
    mimeType: 'application/json',
    blob: new Blob([JSON.stringify(cases, null, 2)], { type: 'application/json' }),
    cacheKey: `cases_${today}`,
    signature: `cases_${cases.map((c) => `${c.id}:${c.updatedAt}`).join('|')}`,
  });

  return { entries, shopCount: shops.length, fileCount: files.length };
}

export async function exportSystematicFolderZip(): Promise<{
  mode: 'shared' | 'downloaded';
  entryCount: number;
  shopCount: number;
}> {
  const { entries, shopCount } = await buildSystematicBackupEntries();
  const zip = new JSZip();
  const root = zip.folder('Maharashtra-FDA-FSO-Backup');

  for (const item of entries) {
    if (!root) continue;
    let cursor = root;
    for (const seg of item.folders) {
      cursor = cursor.folder(seg) || cursor;
    }
    cursor.file(item.fileName, item.blob);
  }

  const outBlob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  const fileName = `Maharashtra_FSO_Drive_Folders_${todayISO()}.zip`;
  const mode = await shareOrDownloadFile(outBlob, fileName, 'Maharashtra FSO Systematic Folder Backup');
  await touchLastBackupAt();
  return { mode, entryCount: entries.length, shopCount };
}

interface FsWritable {
  write: (data: Blob) => Promise<void>;
  close: () => Promise<void>;
}
interface FsFileHandle {
  createWritable: () => Promise<FsWritable>;
}
interface FsDirectoryHandle {
  name: string;
  getDirectoryHandle: (name: string, opts?: { create?: boolean }) => Promise<FsDirectoryHandle>;
  getFileHandle: (name: string, opts?: { create?: boolean }) => Promise<FsFileHandle>;
}

export function isLocalFolderMirrorSupported(): boolean {
  return typeof window !== 'undefined' && typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function';
}

export async function exportToDeviceFolderPicker(): Promise<{
  folderName: string;
  writtenCount: number;
}> {
  const picker = (window as unknown as { showDirectoryPicker?: (opts?: { mode?: string }) => Promise<FsDirectoryHandle> })
    .showDirectoryPicker;
  if (!picker) {
    throw new Error('Direct device folder sync is not supported in this browser. Use Google Drive Auto-Sync or Structured Folder ZIP.');
  }

  const chosenDir = await picker({ mode: 'readwrite' });
  const backupRoot = await chosenDir.getDirectoryHandle('Maharashtra-FDA-FSO-Backup', { create: true });
  const { entries } = await buildSystematicBackupEntries();

  let writtenCount = 0;
  for (const item of entries) {
    let dirCursor = backupRoot;
    for (const seg of item.folders) {
      dirCursor = await dirCursor.getDirectoryHandle(seg, { create: true });
    }
    const fh = await dirCursor.getFileHandle(item.fileName, { create: true });
    const writable = await fh.createWritable();
    await writable.write(item.blob);
    await writable.close();
    writtenCount++;
  }

  await touchLastBackupAt();
  return { folderName: `${chosenDir.name}/Maharashtra-FDA-FSO-Backup`, writtenCount };
}

export class BackupPasswordError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackupPasswordError';
  }
}

interface EncryptedEnvelope {
  format: 'FSO_ENCRYPTED_BACKUP_V1';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  saltB64: string;
  ivB64: string;
  dataB64: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  if (typeof b64 !== 'string' || !b64) {
    throw new BackupPasswordError('Corrupted or incomplete .fsobackup data.');
  }
  try {
    const binary = atob(b64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    throw new BackupPasswordError('Corrupted .fsobackup encoding (invalid base64 payload).');
  }
}

async function deriveAesKey(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  const saltBuf = salt.buffer.slice(salt.byteOffset, salt.byteOffset + salt.byteLength) as ArrayBuffer;
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: saltBuf, iterations, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptBytesWithPassword(plainBytes: Uint8Array, password: string): Promise<string> {
  if (!password || password.length < 4) {
    throw new BackupPasswordError('Please enter a backup password of at least 4 characters.');
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const iterations = 120000;
  const key = await deriveAesKey(password, salt, iterations);
  const plainBuf = plainBytes.buffer.slice(plainBytes.byteOffset, plainBytes.byteOffset + plainBytes.byteLength) as ArrayBuffer;
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plainBuf);

  const env: EncryptedEnvelope = {
    format: 'FSO_ENCRYPTED_BACKUP_V1',
    kdf: 'PBKDF2-SHA256',
    iterations,
    saltB64: bytesToBase64(salt),
    ivB64: bytesToBase64(iv),
    dataB64: bytesToBase64(new Uint8Array(cipherBuf)),
  };
  return JSON.stringify(env);
}

export async function decryptBytesWithPassword(envelopeJson: string, password: string): Promise<Uint8Array> {
  let env: EncryptedEnvelope;
  try {
    env = JSON.parse(envelopeJson) as EncryptedEnvelope;
  } catch {
    throw new Error('Invalid encrypted .fsobackup file format.');
  }
  if (env?.format !== 'FSO_ENCRYPTED_BACKUP_V1') {
    throw new Error('Unsupported backup envelope format.');
  }
  if (!password) {
    throw new BackupPasswordError('This .fsobackup file is password-encrypted. Please enter your password.');
  }
  const salt = base64ToBytes(env.saltB64);
  const iv = base64ToBytes(env.ivB64);
  const cipher = base64ToBytes(env.dataB64);
  const ivBuf = iv.buffer.slice(iv.byteOffset, iv.byteOffset + iv.byteLength) as ArrayBuffer;
  const cipherBuf = cipher.buffer.slice(cipher.byteOffset, cipher.byteOffset + cipher.byteLength) as ArrayBuffer;
  const rawIterations = Number(env.iterations);
  const safeIterations = Number.isFinite(rawIterations)
    ? Math.min(1_000_000, Math.max(100_000, Math.round(rawIterations)))
    : 120000;
  const key = await deriveAesKey(password, salt, safeIterations);
  try {
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ivBuf }, key, cipherBuf);
    return new Uint8Array(plainBuf);
  } catch {
    throw new BackupPasswordError('Incorrect backup password or corrupted .fsobackup file.');
  }
}

export async function exportEncryptedFsoBackup(password: string): Promise<{
  mode: 'shared' | 'downloaded';
  fileCount: number;
  shopCount: number;
}> {
  const { blob, fileCount, shopCount } = await buildFullRestoreZipBlob();
  const zipBytes = new Uint8Array(await blob.arrayBuffer());
  const envelopeStr = await encryptBytesWithPassword(zipBytes, password);
  const encBlob = new Blob([envelopeStr], { type: 'application/octet-stream' });
  const fileName = `FSO_Vault_Locked_${todayISO()}.fsobackup`;
  const mode = await shareOrDownloadFile(encBlob, fileName, 'Encrypted Maharashtra FSO Backup');
  await touchLastBackupAt();
  return { mode, fileCount, shopCount };
}

function hasValidIdRecords<T extends { id?: unknown }>(list: unknown): T[] {
  if (!Array.isArray(list)) return [];
  return list.filter((item): item is T => Boolean(item && typeof item === 'object' && typeof item.id === 'string' && item.id.trim().length > 0));
}

export async function restoreFullMobileBackup(
  inputFile: File | Blob,
  password?: string,
  options?: { mode?: 'merge' | 'replace' }
): Promise<{
  shops: number;
  files: number;
  inspections: number;
}> {
  let buf = await inputFile.arrayBuffer();

  // Detect AES-GCM encrypted .fsobackup envelope automatically
  const prefixText = new TextDecoder().decode(new Uint8Array(buf.slice(0, 64)));
  const looksEncrypted =
    prefixText.trimStart().startsWith('{') &&
    (prefixText.includes('FSO_ENCRYPTED_BACKUP_V1') ||
      (inputFile instanceof File && inputFile.name.toLowerCase().endsWith('.fsobackup')));

  if (looksEncrypted) {
    const rawEnvelope = new TextDecoder().decode(new Uint8Array(buf));
    if (!password) {
      throw new BackupPasswordError('Password required to decrypt .fsobackup archive.');
    }
    const decryptedBytes = await decryptBytesWithPassword(rawEnvelope, password);
    buf = decryptedBytes.buffer.slice(
      decryptedBytes.byteOffset,
      decryptedBytes.byteOffset + decryptedBytes.byteLength
    ) as ArrayBuffer;
  }

  const zip = await JSZip.loadAsync(buf);
  const metaEntry = zip.file('metadata.json');
  if (!metaEntry) {
    throw new Error('Invalid backup archive: metadata.json not found.');
  }

  const rawJson = await metaEntry.async('string');
  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(rawJson);
  } catch {
    throw new Error('Invalid backup archive: metadata.json is not valid JSON.');
  }
  if (!parsedRaw || typeof parsedRaw !== 'object') {
    throw new Error('Invalid backup archive structure.');
  }
  const payload = parsedRaw as Partial<BackupPayload>;
  const profiles = hasValidIdRecords<OfficerProfile>(payload.profile);
  const shops = hasValidIdRecords<FboShop>(payload.shops);
  const inspections = hasValidIdRecords<InspectionRecord>(payload.inspections);
  const samples = hasValidIdRecords<SampleRecord>(payload.samples);
  const cases = hasValidIdRecords<LegalCaseRecord>(payload.cases);
  const registerRecords = hasValidIdRecords<RegisterRecordEntity>(payload.registerRecords);
  const importBatches = hasValidIdRecords<ImportBatchRecord>(payload.importBatches);
  const recordChangeHistory = hasValidIdRecords<RecordChangeHistoryEntry>(payload.recordChangeHistory);
  const registerColumnMappings = hasValidIdRecords<RegisterColumnMappingProfile>(
    payload.registerColumnMappings
  );
  const fileManifest = hasValidIdRecords<BackupFileManifestItem>(payload.fileManifest).filter(
    (item) => typeof item.zipPath === 'string' && typeof item.fileName === 'string'
  );
  const templateManifest = hasValidIdRecords<BackupTemplateManifestItem>(payload.templateManifest).filter(
    (item) => typeof item.zipPath === 'string' && typeof item.fileName === 'string'
  );

  const restoredFiles: StoredFile[] = [];
  for (const item of fileManifest) {
    const entry = zip.file(item.zipPath);
    if (!entry) continue;
    const blobData = await entry.async('blob');
    const typedBlob = new Blob([blobData], { type: item.mimeType || 'application/octet-stream' });
    const { zipPath: _zp, ...meta } = item;
    void _zp;
    restoredFiles.push({ ...meta, blob: typedBlob });
  }

  const restoredTemplates: CustomTemplate[] = [];
  for (const t of templateManifest) {
    const entry = zip.file(t.zipPath);
    if (!entry) continue;
    const blobData = await entry.async('blob');
    const { zipPath: _zp, ...meta } = t;
    void _zp;
    restoredTemplates.push({ ...meta, blob: blobData });
  }

  const replaceAll = options?.mode === 'replace';

  await db.transaction(
    'rw',
    [
      db.profile,
      db.shops,
      db.inspections,
      db.samples,
      db.cases,
      db.files,
      db.templates,
      db.registerRecords,
      db.importBatches,
      db.recordChangeHistory,
      db.registerColumnMappings,
    ],
    async () => {
      if (replaceAll) {
        await Promise.all([
          db.profile.clear(),
          db.shops.clear(),
          db.inspections.clear(),
          db.samples.clear(),
          db.cases.clear(),
          db.files.clear(),
          db.templates.clear(),
          db.registerRecords.clear(),
          db.importBatches.clear(),
          db.recordChangeHistory.clear(),
          db.registerColumnMappings.clear(),
        ]);
        if (profiles.length) await db.profile.bulkPut(profiles);
        if (shops.length) await db.shops.bulkPut(shops);
        if (inspections.length) await db.inspections.bulkPut(inspections);
        if (samples.length) await db.samples.bulkPut(samples);
        if (cases.length) await db.cases.bulkPut(cases);
        if (restoredFiles.length) await db.files.bulkPut(restoredFiles);
        if (restoredTemplates.length) await db.templates.bulkPut(restoredTemplates);
        if (registerRecords.length) await db.registerRecords.bulkPut(registerRecords);
        if (importBatches.length) await db.importBatches.bulkPut(importBatches);
        if (recordChangeHistory.length) await db.recordChangeHistory.bulkPut(recordChangeHistory);
        if (registerColumnMappings.length) await db.registerColumnMappings.bulkPut(registerColumnMappings);
        return;
      }

      // Smart Business-Key Merge Mode (prevents duplicates & stale overwrites across Phone <-> Laptop sync)
      const [localShops, localInspections, localRegs] = await Promise.all([
        db.shops.toArray(),
        db.inspections.toArray(),
        db.registerRecords.toArray(),
      ]);

      const localShopMap = new Map(localShops.map((s) => [s.id, s]));
      const localShopByLic = new Map<string, FboShop>();
      for (const s of localShops) {
        const lic = s.fssaiNo.replace(/\D/g, '');
        if (lic.length >= 12) localShopByLic.set(lic, s);
      }

      const incomingShopIdMap = new Map<string, string>();
      const shopsToPut: FboShop[] = [];
      for (const s of shops) {
        const cleanLic = (s.fssaiNo || '').replace(/\D/g, '');
        const existing = localShopMap.get(s.id) || (cleanLic.length >= 12 ? localShopByLic.get(cleanLic) : undefined);
        if (!existing) {
          incomingShopIdMap.set(s.id, s.id);
          shopsToPut.push(s);
        } else {
          incomingShopIdMap.set(s.id, existing.id);
          if (s.updatedAt > existing.updatedAt) {
            shopsToPut.push({ ...s, id: existing.id });
          }
        }
      }

      const localRegByKey = new Map(
        localRegs.map((r) => [`${r.registerType}::${r.businessKey}`, r])
      );
      const localInsById = new Map(localInspections.map((i) => [i.id, i]));
      const localInsByBKey = new Map<string, InspectionRecord>();
      for (const i of localInspections) {
        if (i.businessKey) {
          localInsByBKey.set(`${i.registerType || 'improvement_register'}::${i.businessKey}`, i);
        }
      }

      const incomingInsIdRemap = new Map<string, string>();
      const insToPut: InspectionRecord[] = [];
      for (const ins of inspections) {
        const remappedShopId = incomingShopIdMap.get(ins.shopId) || ins.shopId;
        const bKey = ins.businessKey
          ? `${ins.registerType || 'improvement_register'}::${ins.businessKey}`
          : '';
        const existing =
          localInsById.get(ins.id) || (bKey ? localInsByBKey.get(bKey) : undefined);
        if (!existing) {
          incomingInsIdRemap.set(ins.id, ins.id);
          insToPut.push({ ...ins, shopId: remappedShopId });
        } else {
          incomingInsIdRemap.set(ins.id, existing.id);
          const inVer = ins.version || 1;
          const exVer = existing.version || 1;
          if (inVer > exVer || (inVer === exVer && ins.updatedAt > existing.updatedAt)) {
            insToPut.push({ ...ins, id: existing.id, shopId: remappedShopId });
          }
        }
      }

      const regsToPut: RegisterRecordEntity[] = [];
      for (const rec of registerRecords) {
        const compositeKey = `${rec.registerType}::${rec.businessKey}`;
        const existing = localRegByKey.get(compositeKey);
        const mappedEntityId = incomingInsIdRemap.get(rec.entityId) || existing?.entityId || rec.entityId;
        const mappedShopId = rec.shopId
          ? incomingShopIdMap.get(rec.shopId) || existing?.shopId || rec.shopId
          : existing?.shopId;
        if (!existing) {
          regsToPut.push({ ...rec, entityId: mappedEntityId, shopId: mappedShopId });
        } else if (
          rec.version > existing.version ||
          (rec.version === existing.version && rec.updatedAt > existing.updatedAt)
        ) {
          regsToPut.push({
            ...rec,
            id: existing.id,
            entityId: mappedEntityId,
            shopId: mappedShopId,
          });
        }
      }

      if (profiles.length) await db.profile.bulkPut(profiles);
      if (shopsToPut.length) await db.shops.bulkPut(shopsToPut);
      if (insToPut.length) await db.inspections.bulkPut(insToPut);
      if (samples.length) await db.samples.bulkPut(samples);
      if (cases.length) await db.cases.bulkPut(cases);
      if (restoredFiles.length) await db.files.bulkPut(restoredFiles);
      if (restoredTemplates.length) await db.templates.bulkPut(restoredTemplates);
      if (regsToPut.length) await db.registerRecords.bulkPut(regsToPut);
      if (importBatches.length) await db.importBatches.bulkPut(importBatches);
      if (recordChangeHistory.length) await db.recordChangeHistory.bulkPut(recordChangeHistory);
      if (registerColumnMappings.length) {
        const localMappings = await db.registerColumnMappings.toArray();
        const existingSigMap = new Map(
          localMappings.map((m) => [`${m.registerType}::${m.headerSignature}`, m])
        );
        const mappingsToPut = registerColumnMappings.map((m) => {
          const hit = existingSigMap.get(`${m.registerType}::${m.headerSignature}`);
          return hit && hit.updatedAt >= m.updatedAt ? hit : hit ? { ...m, id: hit.id } : m;
        });
        await db.registerColumnMappings.bulkPut(mappingsToPut);
      }
    }
  );

  return {
    shops: shops.length,
    files: restoredFiles.length,
    inspections: inspections.length,
  };
}
