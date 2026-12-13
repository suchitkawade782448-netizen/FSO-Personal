'use client';

import React, { useRef, useState, useSyncExternalStore } from 'react';
import {
  Cloud,
  CloudOff,
  DatabaseBackup,
  Download,
  FolderGit2,
  FolderTree,
  HardDrive,
  Lock,
  RefreshCw,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import ModalPortal from '@/components/ui/ModalPortal';
import { useFsoData } from '@/context/FsoDataContext';
import { useWorkspaceSection } from '@/context/WorkspaceContext';
import {
  BackupPasswordError,
  exportEncryptedFsoBackup,
  exportFullMobileBackup,
  exportSystematicFolderZip,
  exportToDeviceFolderPicker,
  isLocalFolderMirrorSupported,
  restoreFullMobileBackup,
} from '@/lib/backupEngine';
import { formatBytes } from '@/lib/db';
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

export default function DriveAndBackupTab({
  onStatusMsg,
}: {
  onStatusMsg: (msg: string | null) => void;
}) {
  const { profile, shops, files, inspections, totalFileBytes } = useFsoData();
  const { draft, update } = useWorkspaceSection('reports');
  const { clientIdDraft } = draft;
  const setClientIdDraft = (val: string | null) => update({ clientIdDraft: val });

  const driveState = useSyncExternalStore(subscribeDriveState, getDriveStateSnapshot, getDriveServerSnapshot);
  const localMirrorSupported = useSyncExternalStore(() => () => {}, isLocalFolderMirrorSupported, () => false);

  const [driveBusy, setDriveBusy] = useState(false);
  const [showDriveSetup, setShowDriveSetup] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [passwordModalMode, setPasswordModalMode] = useState<'export' | 'restore' | null>(null);
  const [pendingRestoreFile, setPendingRestoreFile] = useState<File | null>(null);
  const [backupPassword, setBackupPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [restoreMode, setRestoreMode] = useState<'merge' | 'replace'>('merge');

  const restoreInputRef = useRef<HTMLInputElement>(null);
  const clientIdInput = clientIdDraft !== null ? clientIdDraft : driveState.clientId;

  async function handleConnectAndSyncDrive() {
    setDriveBusy(true);
    onStatusMsg(null);
    try {
      setGoogleClientId(clientIdInput);
      const email = await connectGoogleDrive(clientIdInput);
      const res = await syncVaultToGoogleDrive();
      onStatusMsg(
        `Connected (${email}) and synced ${res.total} files systematically into "${driveState.rootFolderName}" (${res.uploaded} uploaded, ${res.skipped} unchanged).`
      );
    } catch (err) {
      onStatusMsg(err instanceof Error ? err.message : 'Google Drive connection failed.');
    } finally {
      setDriveBusy(false);
    }
  }

  async function handleSyncDriveNow(forceFull = false) {
    setDriveBusy(true);
    onStatusMsg(null);
    try {
      const res = await syncVaultToGoogleDrive({ forceFull });
      onStatusMsg(
        `Google Drive synced into "${driveState.rootFolderName}": ${res.uploaded} updated, ${res.skipped} already up-to-date.`
      );
    } catch (err) {
      onStatusMsg(err instanceof Error ? err.message : 'Google Drive sync failed.');
    } finally {
      setDriveBusy(false);
    }
  }

  async function handleExportStructuredZip() {
    setBackingUp(true);
    onStatusMsg(null);
    try {
      const res = await exportSystematicFolderZip();
      onStatusMsg(
        res.mode === 'shared'
          ? `Shared systematic folder pack (${res.entryCount} files across ${res.shopCount} shop folders).`
          : `Downloaded systematic folder pack (.zip) with ${res.entryCount} files across ${res.shopCount} shop folders.`
      );
    } catch (err) {
      onStatusMsg(err instanceof Error ? err.message : 'Structured export failed.');
    } finally {
      setBackingUp(false);
    }
  }

  async function handleMirrorDeviceFolder() {
    setBackingUp(true);
    onStatusMsg(null);
    try {
      const res = await exportToDeviceFolderPicker();
      onStatusMsg(`Mirrored ${res.writtenCount} organized files into folder "${res.folderName}".`);
    } catch (err) {
      onStatusMsg(err instanceof Error ? err.message : 'Folder mirror failed or cancelled.');
    } finally {
      setBackingUp(false);
    }
  }

  async function handleExportBackup() {
    setBackingUp(true);
    onStatusMsg(null);
    try {
      const res = await exportFullMobileBackup();
      onStatusMsg(
        res.mode === 'shared'
          ? `Backup shared (${res.shopCount} shops, ${res.fileCount} files). Save it to Google Drive / Files!`
          : `Backup downloaded (${res.shopCount} shops, ${res.fileCount} files). Keep this .zip safe!`
      );
    } catch (err) {
      onStatusMsg(err instanceof Error ? err.message : 'Backup failed.');
    } finally {
      setBackingUp(false);
    }
  }

  async function handleRestoreBackup(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setRestoring(true);
    onStatusMsg(null);
    try {
      const res = await restoreFullMobileBackup(file, undefined, { mode: restoreMode });
      onStatusMsg(
        `Restored ${res.shops} shops, ${res.files} files, and ${res.inspections} inspection records (${restoreMode === 'replace' ? 'clean replace' : 'merged'})!`
      );
    } catch (err) {
      if (err instanceof BackupPasswordError) {
        setPendingRestoreFile(file);
        setBackupPassword('');
        setPasswordError(null);
        setPasswordModalMode('restore');
      } else {
        onStatusMsg(err instanceof Error ? err.message : 'Restore failed.');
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
        onStatusMsg(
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
        const res = await restoreFullMobileBackup(pendingRestoreFile, backupPassword, { mode: restoreMode });
        setPasswordModalMode(null);
        setPendingRestoreFile(null);
        setBackupPassword('');
        onStatusMsg(
          `Decrypted & restored ${res.shops} shops, ${res.files} files, and ${res.inspections} inspection records (${restoreMode === 'replace' ? 'clean replace' : 'merged'})!`
        );
      } catch (err) {
        setPasswordError(err instanceof Error ? err.message : 'Decryption failed.');
      } finally {
        setRestoring(false);
      }
    }
  }

  return (
    <div className="space-y-3">
      {/* Mobile-Sticky Quick Backup & Sync Action Strip */}
      <div className="md:hidden sticky top-[95px] z-10 bg-canvas -mx-3 px-3 pt-1 pb-1.5 border-b border-line-subtle/50">
        <div className="fso-card bg-surface rounded-2xl border border-line-subtle p-2 space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="font-bold text-ink truncate flex items-center gap-1.5">
              <DatabaseBackup className="w-3.5 h-3.5 text-brand shrink-0" />
              Drive &amp; Vault Backup
            </span>
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border shrink-0 ${
                driveState.status === 'synced' || driveState.status === 'ready'
                  ? 'bg-success-bg text-success-ink border-success-border'
                  : driveState.status === 'syncing'
                  ? 'bg-info-bg text-info-ink border-info-border'
                  : 'bg-surface-muted text-ink-secondary border-line-subtle'
              }`}
            >
              {driveState.hasValidToken ? <Cloud className="w-3 h-3" /> : <CloudOff className="w-3 h-3" />}
              {driveState.status === 'syncing'
                ? 'Syncing...'
                : driveState.hasValidToken
                ? 'Drive Ready'
                : 'Local Vault'}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-1.5 text-[11px]">
            <button
              type="button"
              disabled={driveBusy}
              onClick={() => (driveState.hasValidToken ? handleSyncDriveNow(false) : handleConnectAndSyncDrive())}
              className="inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-xl font-semibold bg-surface-muted border border-line text-ink hover:border-brand disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              {driveState.hasValidToken ? (
                <RefreshCw className={`w-3.5 h-3.5 text-brand shrink-0 ${driveBusy ? 'animate-spin' : ''}`} />
              ) : (
                <Cloud className="w-3.5 h-3.5 text-brand shrink-0" />
              )}
              <span className="truncate">{driveBusy ? 'Syncing...' : driveState.hasValidToken ? 'Sync Drive' : 'Connect'}</span>
            </button>

            <button
              type="button"
              disabled={backingUp}
              onClick={handleExportStructuredZip}
              className="inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-xl font-semibold bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <FolderTree className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{backingUp ? 'Saving...' : 'ZIP Backup'}</span>
            </button>

            <button
              type="button"
              disabled={restoring}
              onClick={() => restoreInputRef.current?.click()}
              className="inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-xl font-semibold bg-action-dark text-action-dark-fg disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{restoring ? 'Restoring...' : 'Restore'}</span>
            </button>
          </div>
        </div>
      </div>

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
            {driveState.hasValidToken ? <Cloud className="w-3.5 h-3.5" /> : <CloudOff className="w-3.5 h-3.5" />}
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
          <div className="lg:col-span-6 min-w-0 p-3.5 rounded-xl bg-surface-muted border border-line-subtle space-y-2 text-xs">
            <div className="flex items-center gap-1.5 font-bold text-ink">
              <FolderTree className="w-4 h-4 text-brand shrink-0" />
              Systematic Folder Tree in Google Drive
            </div>
            <ul className="space-y-1 font-mono text-[11px] text-ink-secondary pl-1 overflow-x-auto no-scrollbar whitespace-nowrap">
              <li>
                📁 <strong className="text-ink">{driveState.rootFolderName}/</strong>
              </li>
              <li className="pl-4">
                ├── 📁 <strong>00-Full-Vault-Snapshots/</strong> (.zip full restore pack)
              </li>
              <li className="pl-4">
                ├── 📁 <strong>01-Monthly-MIS-and-Handover/</strong> (.xlsx registers)
              </li>
              <li className="pl-4">
                ├── 📁 <strong>02-Shop-Case-Cabinets/</strong> ({shops.length} shop folders)
              </li>
              <li className="pl-8 text-ink-muted">└── 📁 ShopName__FSSAI/ (_Shop_Case_Summary.txt + PDFs + Photos)</li>
              <li className="pl-4">
                ├── 📁 <strong>03-Samples-Sec47-and-Lab/</strong> (samples JSON)
              </li>
              <li className="pl-4">
                ├── 📁 <strong>04-Legal-Cases-AO-Court/</strong> (cases JSON)
              </li>
              <li className="pl-4">
                └── 📁 <strong>05-Unfiled-Inbox/</strong> (unlinked files)
              </li>
            </ul>
          </div>

          <div className="lg:col-span-6 min-w-0 p-3.5 rounded-xl bg-surface-muted border border-line-subtle space-y-3 text-xs">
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
                <li>
                  In Google Cloud Console &rarr; APIs &amp; Services &rarr; enable <strong>Google Drive API</strong>.
                </li>
                <li>
                  Create OAuth 2.0 Client ID (<strong>Web application</strong>) and add this app origin to Authorized
                  JavaScript Origins.
                </li>
                <li>
                  Paste the Client ID above and tap <strong>Connect &amp; Sync Google Drive</strong>.
                </li>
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
            <div className="text-base font-bold text-brand-ink">{formatBytes(totalFileBytes)}</div>
          </div>
        </div>

        <div className="text-xs text-ink-secondary">
          Last Backup:{' '}
          <strong>
            {profile?.lastBackupAt ? new Date(profile.lastBackupAt).toLocaleString('en-IN') : 'Never exported yet'}
          </strong>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-stretch sm:items-center gap-2">
          <button
            type="button"
            disabled={backingUp}
            onClick={handleExportStructuredZip}
            className="inline-flex items-center justify-center gap-1.5 px-3 sm:px-3.5 py-2.5 rounded-xl text-[11px] sm:text-xs font-semibold bg-brand text-brand-fg hover:bg-brand-hover disabled:opacity-50 cursor-pointer"
          >
            <FolderTree className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            <span className="sm:hidden truncate">{backingUp ? 'Preparing...' : 'Folders Pack (.zip)'}</span>
            <span className="hidden sm:inline">{backingUp ? 'Preparing...' : 'Systematic Folders Pack (.zip)'}</span>
          </button>

          <button
            type="button"
            disabled={backingUp}
            onClick={handleExportBackup}
            className="inline-flex items-center justify-center gap-1.5 px-3 sm:px-3.5 py-2.5 rounded-xl text-[11px] sm:text-xs font-semibold bg-surface-muted text-ink border border-line hover:opacity-85 disabled:opacity-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            <span className="sm:hidden truncate">Full Restore (.zip)</span>
            <span className="hidden sm:inline">Full Restore Pack (.zip)</span>
          </button>

          <button
            type="button"
            disabled={backingUp}
            onClick={() => {
              setBackupPassword('');
              setPasswordError(null);
              setPasswordModalMode('export');
            }}
            className="inline-flex items-center justify-center gap-1.5 px-3 sm:px-3.5 py-2.5 rounded-xl text-[11px] sm:text-xs font-semibold bg-surface-muted text-ink border border-line hover:opacity-85 disabled:opacity-50 cursor-pointer"
          >
            <Lock className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-brand shrink-0" />
            <span className="sm:hidden truncate">Encrypted Backup</span>
            <span className="hidden sm:inline">Encrypted Backup (.fsobackup)</span>
          </button>

          {localMirrorSupported && (
            <button
              type="button"
              disabled={backingUp}
              onClick={handleMirrorDeviceFolder}
              className="inline-flex items-center justify-center gap-1.5 px-3 sm:px-3.5 py-2.5 rounded-xl text-[11px] sm:text-xs font-semibold bg-surface-muted text-ink border border-line hover:opacity-85 disabled:opacity-50 cursor-pointer"
            >
              <FolderGit2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-brand shrink-0" />
              <span className="sm:hidden truncate">Mirror Folder</span>
              <span className="hidden sm:inline">Mirror to Device / Drive Folder</span>
            </button>
          )}

          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="font-semibold text-ink-secondary">Restore Mode:</span>
            <button
              type="button"
              onClick={() => setRestoreMode('merge')}
              className={`px-2.5 py-1 rounded-lg font-semibold border cursor-pointer ${
                restoreMode === 'merge'
                  ? 'bg-brand-soft text-brand-ink border-brand-border'
                  : 'bg-surface-muted text-ink-secondary border-line-subtle'
              }`}
            >
              Merge Into Existing
            </button>
            <button
              type="button"
              onClick={() => setRestoreMode('replace')}
              className={`px-2.5 py-1 rounded-lg font-semibold border cursor-pointer ${
                restoreMode === 'replace'
                  ? 'bg-danger-bg text-danger-ink border-danger-border'
                  : 'bg-surface-muted text-ink-secondary border-line-subtle'
              }`}
            >
              Clean Replace (Wipe Old First)
            </button>
          </div>

          <button
            type="button"
            disabled={restoring}
            onClick={() => restoreInputRef.current?.click()}
            className="col-span-2 sm:col-span-1 inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold bg-action-dark text-action-dark-fg hover:bg-action-dark-hover disabled:opacity-50 cursor-pointer"
          >
            <Upload className="w-4 h-4 shrink-0" />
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
    </div>
  );
}
