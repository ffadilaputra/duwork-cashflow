// The last snapshot seen, kept in localStorage so the app opens instantly and
// with no connection. The pending-change queue lives in syncQueue.ts.

import { purge, readFromDisk, scheduleWrite } from './storage';
import { clearQueues } from './syncQueue';
import { accountKey } from '../config/account';
import { COLLECTION_KEYS } from '../db/rows';
import type { Snapshot } from '../db/types';

let saved: Snapshot | null = null;

export function loadCachedSnapshot(): Snapshot {
  saved ??= Object.fromEntries(
    COLLECTION_KEYS.map((key) => [key, readFromDisk<unknown[]>(accountKey(key), [])])
  ) as unknown as Snapshot;
  return saved;
}

/** Writes only the collections that changed since the last save. */
export function saveCachedSnapshot(next: Snapshot): void {
  const previous = loadCachedSnapshot();
  saved = next;
  for (const key of COLLECTION_KEYS) {
    if (next[key] !== previous[key]) scheduleWrite(accountKey(key), next[key]);
  }
}

/** Wipes the cache and the sync queue - used when changing database. */
export function clearCache(): void {
  purge(COLLECTION_KEYS.map(accountKey));
  saved = null;
  clearQueues();
}
