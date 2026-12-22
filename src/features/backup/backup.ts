import { COLLECTION_KEYS, normalizeSnapshot } from '../../db/rows';
import type { CollectionKey, Snapshot } from '../../db/types';

/** Unchanged from finance-app, so its version 1 files restore here. */
export const BACKUP_FORMAT = 'uang-backup';
/** 1: transactions, accounts and transfers. 2: everything. */
export const BACKUP_VERSION = 2;

export type BackupFile = Snapshot & {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
};

export type ParseResult = { ok: true; data: Snapshot } | { ok: false; error: string };

/** Normalizing also drops `_pending`, which is about this device, not the data. */
export function buildBackup(snapshot: Snapshot): BackupFile {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    ...normalizeSnapshot(snapshot)
  };
}

export function parseBackup(text: string): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'notJson' };
  }

  if (typeof raw !== 'object' || raw === null) return { ok: false, error: 'notBackup' };
  const file = raw as Record<string, unknown>;

  if (file.format !== BACKUP_FORMAT) return { ok: false, error: 'notBackup' };

  const version = Number(file.version);
  if (!Number.isFinite(version) || version < 1) return { ok: false, error: 'notBackup' };
  if (version > BACKUP_VERSION) return { ok: false, error: 'tooNew' };

  // A missing collection is fine - older files have fewer. One that is present
  // but is not a list of rows means the file is broken.
  const isRow = (row: unknown) => typeof row === 'object' && row !== null;
  for (const key of COLLECTION_KEYS) {
    const rows = file[key] ?? [];
    if (!Array.isArray(rows) || !rows.every(isRow)) return { ok: false, error: 'malformed' };
  }

  const data = normalizeSnapshot(file as Partial<Record<CollectionKey, unknown[]>>);
  // A row with no id cannot be merged, deduplicated or later edited.
  const withId = Object.fromEntries(
    COLLECTION_KEYS.map((key) => [key, (data[key] as { id: string }[]).filter((r) => r.id !== '')])
  );
  return { ok: true, data: withId as unknown as Snapshot };
}

/**
 * What a restore would do, without doing it. Ids repeated within the incoming
 * file count once as added and the rest as skipped, matching the databases.
 */
export function summarizeRestore(
  local: { id: string }[],
  incoming: { id: string }[]
): { added: number; skipped: number } {
  const seen = new Set(local.map((r) => r.id));
  let added = 0;
  for (const row of incoming) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    added++;
  }
  return { added, skipped: incoming.length - added };
}
