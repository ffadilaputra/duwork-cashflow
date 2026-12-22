import { COLLECTION_OF, type Row } from '../db/rows';
import type { Snapshot } from '../db/types';
import type { QueueEntry, SyncEntity } from '../types';

/** Rows that go when their parent is deleted, as every database also does. */
const CHILDREN: Partial<Record<SyncEntity, { entity: SyncEntity; parentKey: string }>> = {
  debt: { entity: 'debtInstalment', parentKey: 'debtId' },
  saving: { entity: 'savingContribution', parentKey: 'savingId' }
};

/** Whether deleting `parent` also removes the row this queued entry is about. */
export function isChildOf(entry: QueueEntry, parent: QueueEntry): boolean {
  const child = CHILDREN[parent.entity];
  return child?.entity === entry.entity && entry.payload?.[child.parentKey] === parent.id;
}

/**
 * The snapshot as it will be once these changes are saved. Used both to show a
 * change immediately and to keep unsaved ones on screen after a refresh.
 */
export function overlay(snapshot: Snapshot, entries: QueueEntry[]): Snapshot {
  const next = { ...snapshot } as unknown as Record<string, Row[]>;

  for (const entry of entries) {
    const key = COLLECTION_OF[entry.entity];

    if (entry.type === 'delete') {
      next[key] = next[key].filter((row) => row.id !== entry.id);
      const child = CHILDREN[entry.entity];
      if (child) {
        const childKey = COLLECTION_OF[child.entity];
        next[childKey] = next[childKey].filter((row) => row[child.parentKey] !== entry.id);
      }
      continue;
    }

    const payload = entry.payload ?? {};
    const isInstalment = entry.entity === 'debtInstalment';
    const index = next[key].findIndex(
      (row) =>
        row.id === entry.id ||
        (isInstalment && row.debtId === payload.debtId && row.number === payload.number)
    );
    if (index === -1 && entry.type === 'update' && !isInstalment) continue;

    // An instalment save is a whole row: a field it leaves out has been
    // cleared, so the old value must not show through.
    const base = isInstalment ? {} : next[key][index];
    const row = { ...base, ...payload, id: entry.id, _pending: true };
    next[key] =
      index === -1 ? [...next[key], row] : next[key].map((old, i) => (i === index ? row : old));
  }

  return next as unknown as Snapshot;
}
