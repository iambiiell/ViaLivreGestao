import { ALL_BACKUP_TABLES, DEFAULT_SYSTEM_UUID, db, getStoredSystemId } from '../services/database';
import { apiUrl } from './api';
import { triggerSafeFileDownload } from './backgroundExport';

export interface BackupBundleResult {
  snapshotId: string;
  fileName: string;
  jsonStr: string;
  blob: Blob;
  backupData: Record<string, any[]>;
  approxSize: string;
  byteSize: number;
  tablesCount: number;
  recordsCount: number;
  createdAt: string;
  source: 'server-api' | 'client-fallback';
}

const MAX_CACHED_BUNDLES = 8;
const liveBackupCache = new Map<string, BackupBundleResult>();

function cacheBackupBundle(bundle: BackupBundleResult): void {
  liveBackupCache.set(bundle.snapshotId, bundle);
  liveBackupCache.set(`file:${bundle.fileName}`, bundle);

  if (liveBackupCache.size > MAX_CACHED_BUNDLES * 2) {
    const firstKey = liveBackupCache.keys().next().value;
    if (firstKey) liveBackupCache.delete(firstKey);
  }
}

export function getCachedBackupBundle(snapshotId?: string, fileName?: string): BackupBundleResult | null {
  if (snapshotId && liveBackupCache.has(snapshotId)) {
    return liveBackupCache.get(snapshotId) || null;
  }
  if (fileName && liveBackupCache.has(`file:${fileName}`)) {
    return liveBackupCache.get(`file:${fileName}`) || null;
  }
  return null;
}

export function formatBackupByteSize(byteSize: number): string {
  if (byteSize >= 1024 * 1024) {
    return `${(byteSize / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${Math.max(0.01, byteSize / 1024).toFixed(2)} KB`;
}

async function fetchTablesWithBoundedConcurrency(concurrency = 6): Promise<Record<string, any[]>> {
  const backupData: Record<string, any[]> = {};
  let index = 0;

  const workers = Array.from({ length: Math.min(concurrency, ALL_BACKUP_TABLES.length) }, async () => {
    while (index < ALL_BACKUP_TABLES.length) {
      const tableIdx = index++;
      const table = ALL_BACKUP_TABLES[tableIdx];
      try {
        const rows = await db.fetchAll(table);
        backupData[table] = Array.isArray(rows) ? rows : [];
      } catch {
        backupData[table] = [];
      }
    }
  });

  await Promise.all(workers);
  return backupData;
}

export async function generateFullBackupBundle(
  destination: 'DOWNLOAD' | 'CLOUD' = 'DOWNLOAD',
  customFileName?: string
): Promise<BackupBundleResult> {
  const activeSystemId = db.getSystemId() || getStoredSystemId() || DEFAULT_SYSTEM_UUID;
  let backupData: Record<string, any[]> | null = null;
  let source: 'server-api' | 'client-fallback' = 'server-api';

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 35000);
    try {
      const res = await fetch(apiUrl('/api/backup/export'), {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'x-system-id': activeSystemId
        },
        signal: controller.signal
      });
      if (res.ok) {
        const json = await res.json();
        const candidate = json?.data && typeof json.data === 'object' ? json.data : json;
        if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
          backupData = candidate;
        }
      }
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // fallback handled below
  }

  if (!backupData) {
    source = 'client-fallback';
    backupData = await fetchTablesWithBoundedConcurrency(6);
  }

  const normalizedData: Record<string, any[]> = {};
  let recordsCount = 0;
  for (const [tbl, rows] of Object.entries(backupData)) {
    const arr = Array.isArray(rows) ? rows : [];
    normalizedData[tbl] = arr;
    recordsCount += arr.length;
  }

  const jsonStr = JSON.stringify(normalizedData, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
  const byteSize = blob.size;
  const approxSize = formatBackupByteSize(byteSize);
  const now = new Date();
  const datePart = now.toISOString().split('T')[0];
  const fileName =
    (customFileName && customFileName.trim()) ||
    (destination === 'CLOUD'
      ? `vialivre_cloud_backup_${datePart}.json`
      : `vialivre_backup_${datePart}.json`);

  const bundle: BackupBundleResult = {
    snapshotId: `bkp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    fileName,
    jsonStr,
    blob,
    backupData: normalizedData,
    approxSize,
    byteSize,
    tablesCount: Object.keys(normalizedData).length,
    recordsCount,
    createdAt: now.toISOString(),
    source
  };

  cacheBackupBundle(bundle);
  return bundle;
}

export async function downloadBackupNow(
  preferredFileName?: string,
  snapshotId?: string,
  destination: 'DOWNLOAD' | 'CLOUD' = 'DOWNLOAD'
): Promise<BackupBundleResult> {
  const cached = getCachedBackupBundle(snapshotId, preferredFileName);
  if (cached) {
    triggerSafeFileDownload(cached.blob, preferredFileName || cached.fileName);
    return cached;
  }

  const bundle = await generateFullBackupBundle(destination, preferredFileName);
  triggerSafeFileDownload(bundle.blob, preferredFileName || bundle.fileName);
  return bundle;
}
