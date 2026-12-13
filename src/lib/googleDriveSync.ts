import { db } from './db';
import { buildSystematicBackupEntries } from './backupEngine';

export type DriveSyncStatus = 'disconnected' | 'ready' | 'syncing' | 'synced' | 'token_expired' | 'error';

export interface DriveSyncState {
  status: DriveSyncStatus;
  clientId: string;
  autoSyncEnabled: boolean;
  connectedEmail: string | null;
  rootFolderName: string;
  lastSyncAt: number | null;
  lastSyncedFilesCount: number;
  lastUploadedCount: number;
  pendingChanges: boolean;
  lastError: string | null;
  hasValidToken: boolean;
}

interface StoredDriveMeta {
  clientId: string;
  autoSyncEnabled: boolean;
  connectedEmail: string | null;
  lastSyncAt: number | null;
  lastSyncedFilesCount: number;
  lastUploadedCount: number;
  pendingChanges: boolean;
  folderCache: Record<string, string>;
  fileCache: Record<string, { driveFileId: string; parentFolderId: string; signature: string }>;
}

const META_STORAGE_KEY = 'fso_gdrive_sync_meta_v1';
const TOKEN_STORAGE_KEY = 'fso_gdrive_token_session_v1';
const ROOT_DRIVE_FOLDER = 'Maharashtra-FDA-FSO-Backup';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file email';

interface TokenSession {
  accessToken: string;
  expiresAt: number;
}

const listeners = new Set<() => void>();
let currentStatus: DriveSyncStatus = 'disconnected';
let currentError: string | null = null;
let autoWatcherStarted = false;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let syncInFlight: Promise<{ uploaded: number; skipped: number; total: number }> | null = null;

function readMeta(): StoredDriveMeta {
  const envClientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || '';
  const defaults: StoredDriveMeta = {
    clientId: envClientId,
    autoSyncEnabled: true,
    connectedEmail: null,
    lastSyncAt: null,
    lastSyncedFilesCount: 0,
    lastUploadedCount: 0,
    pendingChanges: false,
    folderCache: {},
    fileCache: {},
  };
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = localStorage.getItem(META_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<StoredDriveMeta>;
    return {
      ...defaults,
      ...parsed,
      clientId: parsed.clientId || envClientId,
      folderCache: parsed.folderCache || {},
      fileCache: parsed.fileCache || {},
    };
  } catch {
    return defaults;
  }
}

function writeMeta(patch: Partial<StoredDriveMeta>): StoredDriveMeta {
  const next = { ...readMeta(), ...patch };
  if (typeof window !== 'undefined') {
    localStorage.setItem(META_STORAGE_KEY, JSON.stringify(next));
  }
  return next;
}

function readValidToken(): TokenSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(TOKEN_STORAGE_KEY) || localStorage.getItem(TOKEN_STORAGE_KEY);
    if (!raw) return null;
    const tok = JSON.parse(raw) as TokenSession;
    if (!tok.accessToken || !tok.expiresAt || Date.now() >= tok.expiresAt - 15000) {
      return null;
    }
    return tok;
  } catch {
    return null;
  }
}

function saveTokenSession(accessToken: string, expiresInSec: number) {
  if (typeof window === 'undefined') return;
  const session: TokenSession = {
    accessToken,
    expiresAt: Date.now() + Math.max(60, expiresInSec) * 1000,
  };
  sessionStorage.setItem(TOKEN_STORAGE_KEY, JSON.stringify(session));
  localStorage.setItem(TOKEN_STORAGE_KEY, JSON.stringify(session));
}

function clearTokenSession() {
  if (typeof window === 'undefined') return;
  sessionStorage.removeItem(TOKEN_STORAGE_KEY);
  localStorage.removeItem(TOKEN_STORAGE_KEY);
}

let cachedSnapshot: DriveSyncState | null = null;
const SERVER_SNAPSHOT: DriveSyncState = {
  status: 'disconnected',
  clientId: '',
  autoSyncEnabled: true,
  connectedEmail: null,
  rootFolderName: ROOT_DRIVE_FOLDER,
  lastSyncAt: null,
  lastSyncedFilesCount: 0,
  lastUploadedCount: 0,
  pendingChanges: false,
  lastError: null,
  hasValidToken: false,
};

function computeSnapshot(): DriveSyncState {
  const meta = readMeta();
  const tok = readValidToken();
  const hasValidToken = Boolean(tok);

  let derivedStatus = currentStatus;
  if (derivedStatus !== 'syncing' && derivedStatus !== 'error') {
    if (hasValidToken) {
      derivedStatus = meta.lastSyncAt && !meta.pendingChanges ? 'synced' : 'ready';
    } else if (meta.connectedEmail) {
      derivedStatus = 'token_expired';
    } else {
      derivedStatus = 'disconnected';
    }
  }

  return {
    status: derivedStatus,
    clientId: meta.clientId,
    autoSyncEnabled: meta.autoSyncEnabled,
    connectedEmail: meta.connectedEmail,
    rootFolderName: ROOT_DRIVE_FOLDER,
    lastSyncAt: meta.lastSyncAt,
    lastSyncedFilesCount: meta.lastSyncedFilesCount,
    lastUploadedCount: meta.lastUploadedCount,
    pendingChanges: meta.pendingChanges,
    lastError: currentError,
    hasValidToken,
  };
}

function emitChange() {
  cachedSnapshot = computeSnapshot();
  listeners.forEach((cb) => cb());
}

export function subscribeDriveState(callback: () => void): () => void {
  listeners.add(callback);
  return () => listeners.delete(callback);
}

export function getDriveStateSnapshot(): DriveSyncState {
  if (typeof window === 'undefined') return SERVER_SNAPSHOT;
  if (!cachedSnapshot) cachedSnapshot = computeSnapshot();
  return cachedSnapshot;
}

export function getDriveServerSnapshot(): DriveSyncState {
  return SERVER_SNAPSHOT;
}

export function setGoogleClientId(clientId: string) {
  writeMeta({ clientId: clientId.trim() });
  currentError = null;
  emitChange();
}

export function setDriveAutoSyncEnabled(enabled: boolean) {
  writeMeta({ autoSyncEnabled: enabled });
  emitChange();
  if (enabled) scheduleAutoDriveSync(1200);
}

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GisGlobal {
  accounts?: {
    oauth2?: {
      initTokenClient: (config: {
        client_id: string;
        scope: string;
        callback: (resp: GisTokenResponse) => void;
      }) => { requestAccessToken: (opts?: { prompt?: string }) => void };
      revoke?: (token: string, done: () => void) => void;
    };
  };
}

function loadGisScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.reject(new Error('Browser only'));
  if ((window as unknown as { google?: GisGlobal }).google?.accounts?.oauth2) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const existing = document.getElementById('google-gis-script') as HTMLScriptElement | null;
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Failed to load Google Sign-In script.')), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.id = 'google-gis-script';
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Could not load Google Sign-In script (check internet connection).'));
    document.head.appendChild(script);
  });
}

async function fetchDriveUserEmail(token: string): Promise<string | null> {
  try {
    const res = await fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { user?: { emailAddress?: string } };
    return json?.user?.emailAddress || null;
  } catch {
    return null;
  }
}

export async function connectGoogleDrive(overrideClientId?: string): Promise<string> {
  const meta = readMeta();
  const clientId = (overrideClientId ?? meta.clientId).trim();
  if (!clientId) {
    throw new Error('Please enter your Google OAuth Web Client ID first (see 3-step setup guide below).');
  }
  if (overrideClientId) writeMeta({ clientId });

  await loadGisScript();
  const oauth2 = (window as unknown as { google?: GisGlobal }).google?.accounts?.oauth2;
  if (!oauth2) {
    throw new Error('Google Identity Services did not initialize.');
  }

  const token = await new Promise<string>((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: clientId,
      scope: DRIVE_SCOPE,
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(new Error(resp.error_description || resp.error || 'Google Sign-In was cancelled.'));
          return;
        }
        saveTokenSession(resp.access_token, resp.expires_in || 3500);
        resolve(resp.access_token);
      },
    });
    client.requestAccessToken({ prompt: meta.connectedEmail ? '' : 'consent' });
  });

  const email = await fetchDriveUserEmail(token);
  writeMeta({ connectedEmail: email || 'Google Drive Connected' });
  currentStatus = 'ready';
  currentError = null;
  emitChange();
  return email || 'Connected';
}

export function disconnectGoogleDrive() {
  const tok = readValidToken();
  const oauth2 = typeof window !== 'undefined' ? (window as unknown as { google?: GisGlobal }).google?.accounts?.oauth2 : undefined;
  if (tok && oauth2?.revoke) {
    try {
      oauth2.revoke(tok.accessToken, () => {});
    } catch {
      // ignore revoke failures
    }
  }
  clearTokenSession();
  writeMeta({ connectedEmail: null, folderCache: {}, fileCache: {}, pendingChanges: false });
  currentStatus = 'disconnected';
  currentError = null;
  emitChange();
}

async function driveJsonFetch<T>(url: string, token: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.headers || {}),
    },
  });
  if (res.status === 401) {
    clearTokenSession();
    currentStatus = 'token_expired';
    emitChange();
    throw new Error('Google Drive session expired. Tap Reconnect Google Drive.');
  }
  if (!res.ok) {
    const errTxt = await res.text();
    throw new Error(`Google Drive API (${res.status}): ${errTxt.slice(0, 180)}`);
  }
  return (await res.json()) as T;
}

async function ensureDriveFolder(
  name: string,
  parentId: string | null,
  token: string,
  folderCache: Record<string, string>
): Promise<string> {
  const cacheKey = `${parentId || 'root'}::${name}`;
  if (folderCache[cacheKey]) {
    // Verify folder still exists and isn't trashed
    try {
      const check = await driveJsonFetch<{ id: string; trashed?: boolean }>(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folderCache[cacheKey])}?fields=id,trashed`,
        token
      );
      if (check?.id && !check.trashed) return check.id;
    } catch {
      delete folderCache[cacheKey];
    }
  }

  const escapedName = name.replace(/'/g, "\\'");
  const parentClause = parentId ? `'${parentId}' in parents and ` : `'root' in parents and `;
  const q = `${parentClause}name = '${escapedName}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
  const list = await driveJsonFetch<{ files?: { id: string }[] }>(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=1`,
    token
  );

  if (list.files && list.files.length > 0) {
    const existingId = list.files[0].id;
    folderCache[cacheKey] = existingId;
    return existingId;
  }

  const created = await driveJsonFetch<{ id: string }>('https://www.googleapis.com/drive/v3/files?fields=id', token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name,
      mimeType: 'application/vnd.google-apps.folder',
      ...(parentId ? { parents: [parentId] } : {}),
    }),
  });

  folderCache[cacheKey] = created.id;
  return created.id;
}

async function uploadOrUpdateDriveFile(params: {
  name: string;
  parentId: string;
  mimeType: string;
  blob: Blob;
  token: string;
  existingFileId?: string;
  previousParentId?: string;
}): Promise<string> {
  const boundary = `fso_drive_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  const metadata: Record<string, unknown> = {
    name: params.name,
    mimeType: params.mimeType,
  };
  if (!params.existingFileId) {
    metadata.parents = [params.parentId];
  }

  const headerPart =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${params.mimeType || 'application/octet-stream'}\r\n\r\n`;

  const bodyBlob = new Blob([headerPart, params.blob, `\r\n--${boundary}--`]);

  let url = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id';
  let method: 'POST' | 'PATCH' = 'POST';

  if (params.existingFileId) {
    method = 'PATCH';
    const moveQuery =
      params.previousParentId && params.previousParentId !== params.parentId
        ? `&addParents=${encodeURIComponent(params.parentId)}&removeParents=${encodeURIComponent(params.previousParentId)}`
        : '';
    url = `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(params.existingFileId)}?uploadType=multipart&fields=id${moveQuery}`;
  }

  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${params.token}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body: bodyBlob,
  });

  if (res.status === 401) {
    clearTokenSession();
    currentStatus = 'token_expired';
    emitChange();
    throw new Error('Google Drive token expired. Tap Reconnect Google Drive.');
  }

  if (res.status === 404 && params.existingFileId) {
    // Recreate cleanly if user deleted file on Drive
    return uploadOrUpdateDriveFile({ ...params, existingFileId: undefined, previousParentId: undefined });
  }

  if (!res.ok) {
    const errTxt = await res.text();
    throw new Error(`Drive upload error (${res.status}): ${errTxt.slice(0, 180)}`);
  }

  const json = (await res.json()) as { id: string };
  return json.id;
}

export async function syncVaultToGoogleDrive(options?: {
  forceFull?: boolean;
}): Promise<{ uploaded: number; skipped: number; total: number }> {
  if (syncInFlight) return syncInFlight;

  const task = (async () => {
    const tok = readValidToken();
    if (!tok) {
      currentStatus = readMeta().connectedEmail ? 'token_expired' : 'disconnected';
      emitChange();
      throw new Error('Google Drive is not signed in right now. Connect Google Drive first.');
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      writeMeta({ pendingChanges: true });
      currentError = 'Offline — changes queued for automatic Google Drive sync when online.';
      emitChange();
      throw new Error(currentError);
    }

    currentStatus = 'syncing';
    currentError = null;
    emitChange();

    const meta = readMeta();
    const folderCache = { ...meta.folderCache };
    const fileCache = { ...meta.fileCache };

    const rootId = await ensureDriveFolder(ROOT_DRIVE_FOLDER, null, tok.accessToken, folderCache);
    const { entries } = await buildSystematicBackupEntries();

    let uploaded = 0;
    let skipped = 0;

    for (const item of entries) {
      let parentId = rootId;
      for (const seg of item.folders) {
        parentId = await ensureDriveFolder(seg, parentId, tok.accessToken, folderCache);
      }

      const cached = fileCache[item.cacheKey];
      if (!options?.forceFull && cached && cached.signature === item.signature && cached.parentFolderId === parentId) {
        skipped++;
        continue;
      }

      const newDriveId = await uploadOrUpdateDriveFile({
        name: item.fileName,
        parentId,
        mimeType: item.mimeType,
        blob: item.blob,
        token: tok.accessToken,
        existingFileId: cached?.driveFileId,
        previousParentId: cached?.parentFolderId,
      });

      fileCache[item.cacheKey] = {
        driveFileId: newDriveId,
        parentFolderId: parentId,
        signature: item.signature,
      };
      uploaded++;
    }

    const now = Date.now();
    writeMeta({
      lastSyncAt: now,
      lastSyncedFilesCount: entries.length,
      lastUploadedCount: uploaded,
      pendingChanges: false,
      folderCache,
      fileCache,
    });
    await db.profile.update('default', { lastBackupAt: now }).catch(() => {});

    currentStatus = 'synced';
    currentError = null;
    emitChange();
    return { uploaded, skipped, total: entries.length };
  })();

  syncInFlight = task.finally(() => {
    syncInFlight = null;
  });

  try {
    return await syncInFlight;
  } catch (err) {
    currentStatus = readValidToken() ? 'error' : readMeta().connectedEmail ? 'token_expired' : 'disconnected';
    currentError = err instanceof Error ? err.message : 'Google Drive sync failed.';
    emitChange();
    throw err;
  }
}

export function scheduleAutoDriveSync(delayMs = 5000) {
  if (typeof window === 'undefined') return;
  const meta = readMeta();
  writeMeta({ pendingChanges: true });
  emitChange();

  if (!meta.autoSyncEnabled || !readValidToken() || !navigator.onLine) return;

  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    const latestMeta = readMeta();
    if (!latestMeta.autoSyncEnabled || !readValidToken() || !navigator.onLine) return;
    syncVaultToGoogleDrive().catch(() => {
      // error status is stored on DriveSyncState for UI visibility
    });
  }, delayMs);
}

/**
 * Attaches Dexie mutation hooks + online listener once so every added PDF, Photo,
 * Shop, Inspection, Sample, or Case automatically syncs to Google Drive folders.
 */
export function initAutoDriveSyncWatcher() {
  if (typeof window === 'undefined' || autoWatcherStarted) return;
  autoWatcherStarted = true;

  const tables = [db.shops, db.files, db.inspections, db.samples, db.cases];
  for (const tbl of tables) {
    tbl.hook('creating', () => {
      queueMicrotask(() => scheduleAutoDriveSync(5500));
    });
    tbl.hook('updating', () => {
      queueMicrotask(() => scheduleAutoDriveSync(5500));
    });
    tbl.hook('deleting', () => {
      queueMicrotask(() => scheduleAutoDriveSync(5500));
    });
  }

  window.addEventListener('online', () => {
    const meta = readMeta();
    if (meta.autoSyncEnabled && meta.pendingChanges && readValidToken()) {
      scheduleAutoDriveSync(2500);
    } else {
      emitChange();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      emitChange();
    }
  });
}
