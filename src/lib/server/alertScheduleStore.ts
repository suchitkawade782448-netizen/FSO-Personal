import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface MaskedAlertScheduleItem {
  id: string;
  shopLabel: string;
  kind:
    | 'reinspection'
    | 'notice_overdue'
    | 'foscos_close'
    | 'notice_pending'
    | 'sample_dispatch'
    | 'sample_lab'
    | 'sample_rfl'
    | 'sec77_bar'
    | 'case_hearing';
  title: string;
  dueDate: string; // YYYY-MM-DD
  urgency: 'urgent' | 'upcoming';
  route: string;
}

export interface StoredPushSubscription {
  endpoint: string;
  expirationTime?: number | null;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export interface AlertDeviceSchedule {
  deviceId: string;
  enabled: boolean;
  telegramChatId?: string;
  telegramEnabled: boolean;
  webPushEnabled: boolean;
  pushSubscription?: StoredPushSubscription | null;
  items: MaskedAlertScheduleItem[];
  lastNotifiedDateIst?: string;
  updatedAt: number;
}

const LOCAL_STORE_PATH = path.join(os.tmpdir(), 'fso-assistant-alert-schedules-v1.json');
const REDIS_SET_KEY = 'fso:alert:deviceIds';
const REDIS_DEVICE_PREFIX = 'fso:alert:device:';

function hasUpstashConfig(): boolean {
  return Boolean(process.env.UPSTASH_REDIS_REST_URL?.trim() && process.env.UPSTASH_REDIS_REST_TOKEN?.trim());
}

export function getAlertStoreMode(): 'upstash_redis' | 'local_file' {
  return hasUpstashConfig() ? 'upstash_redis' : 'local_file';
}

async function upstashCommand<T = unknown>(command: (string | number)[]): Promise<T | null> {
  const baseUrl = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (!baseUrl || !token) return null;

  const res = await fetch(baseUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(command),
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error(`Upstash Redis error (${res.status})`);
  }
  const data = (await res.json()) as { result?: T; error?: string };
  if (data.error) throw new Error(data.error);
  return data.result ?? null;
}

async function readLocalMap(): Promise<Record<string, AlertDeviceSchedule>> {
  try {
    const raw = await fs.readFile(LOCAL_STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, AlertDeviceSchedule>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

async function writeLocalMap(map: Record<string, AlertDeviceSchedule>): Promise<void> {
  await fs.writeFile(LOCAL_STORE_PATH, JSON.stringify(map, null, 2), 'utf8');
}

export async function upsertDeviceSchedule(record: AlertDeviceSchedule): Promise<void> {
  if (hasUpstashConfig()) {
    await upstashCommand(['SET', `${REDIS_DEVICE_PREFIX}${record.deviceId}`, JSON.stringify(record)]);
    await upstashCommand(['SADD', REDIS_SET_KEY, record.deviceId]);
    return;
  }
  const map = await readLocalMap();
  map[record.deviceId] = record;
  await writeLocalMap(map);
}

export async function getDeviceSchedule(deviceId: string): Promise<AlertDeviceSchedule | null> {
  if (!deviceId) return null;
  if (hasUpstashConfig()) {
    const raw = await upstashCommand<string>(['GET', `${REDIS_DEVICE_PREFIX}${deviceId}`]);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as AlertDeviceSchedule;
    } catch {
      return null;
    }
  }
  const map = await readLocalMap();
  return map[deviceId] || null;
}

export async function deleteDeviceSchedule(deviceId: string): Promise<void> {
  if (!deviceId) return;
  if (hasUpstashConfig()) {
    await upstashCommand(['DEL', `${REDIS_DEVICE_PREFIX}${deviceId}`]);
    await upstashCommand(['SREM', REDIS_SET_KEY, deviceId]);
    return;
  }
  const map = await readLocalMap();
  if (deviceId in map) {
    delete map[deviceId];
    await writeLocalMap(map);
  }
}

export async function listAllDeviceSchedules(): Promise<AlertDeviceSchedule[]> {
  if (hasUpstashConfig()) {
    const ids = await upstashCommand<string[]>(['SMEMBERS', REDIS_SET_KEY]);
    if (!ids || ids.length === 0) return [];
    const results: AlertDeviceSchedule[] = [];
    for (const id of ids) {
      const rec = await getDeviceSchedule(id);
      if (rec) results.push(rec);
    }
    return results;
  }
  const map = await readLocalMap();
  return Object.values(map);
}
