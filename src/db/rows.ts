// Translation between the app's objects and database rows, shared by the
// SQLite and Supabase adapters. Google Sheets does its own in Code.gs.

import {
  normalizeAccount,
  normalizeAllocation,
  normalizeContribution,
  normalizeDebt,
  normalizeInstalment,
  normalizeSaving,
  normalizeTransaction,
  normalizeTransfer
} from '../utils/normalize';
import type { QueueEntry, SyncEntity } from '../types';
import { RejectionError, type CollectionKey, type Snapshot } from './types';

export type Row = Record<string, unknown>;

export const COLLECTION_OF: Record<SyncEntity, CollectionKey> = {
  transaction: 'transactions',
  account: 'accounts',
  transfer: 'transfers',
  debt: 'debts',
  debtInstalment: 'debtInstalments',
  saving: 'savings',
  savingContribution: 'savingContributions',
  allocation: 'allocations'
};

/** Table and column names match the TypeScript types, so nothing is renamed. */
export const COLUMNS: Record<CollectionKey, readonly string[]> = {
  transactions: ['id', 'type', 'amount', 'category', 'date', 'note', 'createdAt', 'accountId'],
  accounts: ['id', 'name', 'ownerName', 'icon', 'createdAt'],
  transfers: ['id', 'fromAccountId', 'toAccountId', 'amount', 'date', 'note', 'createdAt'],
  debts: ['id', 'name', 'totalAmount', 'instalmentCount', 'firstDueDate', 'note', 'createdAt'],
  debtInstalments: [
    'id', 'debtId', 'number', 'amount', 'dueDate', 'paidDate', 'transactionId', 'createdAt'
  ],
  savings: ['id', 'name', 'icon', 'targetAmount', 'note', 'createdAt'],
  savingContributions: ['id', 'savingId', 'amount', 'date', 'note', 'createdAt'],
  allocations: [
    'id', 'name', 'icon', 'amount', 'cadence', 'intervalDays',
    'categories', 'startDate', 'openingBalance', 'note', 'createdAt'
  ]
};

export const COLLECTION_KEYS = Object.keys(COLUMNS) as CollectionKey[];

const NORMALIZE = {
  transactions: normalizeTransaction,
  accounts: normalizeAccount,
  transfers: normalizeTransfer,
  debts: normalizeDebt,
  debtInstalments: normalizeInstalment,
  savings: normalizeSaving,
  savingContributions: normalizeContribution,
  allocations: normalizeAllocation
} as unknown as Record<CollectionKey, (raw: Row) => Row>;

export function normalizeSnapshot(raw: Partial<Record<CollectionKey, unknown[]>>): Snapshot {
  return Object.fromEntries(
    COLLECTION_KEYS.map((key) => [key, (raw[key] ?? []).map((row) => NORMALIZE[key](row as Row))])
  ) as unknown as Snapshot;
}

/** Money and counts are whole numbers; undefined would be dropped by JSON. */
function cell(value: unknown): unknown {
  if (value === undefined) return null;
  return typeof value === 'number' ? Math.round(value) : value;
}

/** A complete row. Anything the payload leaves out is stored as blank. */
export function toRow(key: CollectionKey, payload: Row): Row {
  const clean = NORMALIZE[key](payload);
  return Object.fromEntries(COLUMNS[key].map((column) => [column, cell(clean[column])]));
}

/** Only the fields the payload sets. An id or creation time is never changed. */
export function toPatch(key: CollectionKey, payload: Row): Row {
  const row = toRow(key, payload);
  return Object.fromEntries(
    Object.entries(row).filter(
      ([column]) => column !== 'id' && column !== 'createdAt' && payload[column] != null
    )
  );
}

/**
 * Rules about a single new row. Checked here and not by a database constraint,
 * because a constraint would also hit rows restored from an old backup.
 */
export function assertAllowed(entry: QueueEntry): void {
  if (entry.entity !== 'transfer' || entry.type !== 'add') return;
  const row = toRow('transfers', entry.payload ?? {});
  if (!row.fromAccountId || !row.toAccountId) throw new RejectionError('Both accounts are required');
  if (row.fromAccountId === row.toAccountId) {
    throw new RejectionError('Cannot transfer to the same account');
  }
  if ((row.amount as number) <= 0) throw new RejectionError('Amount must be greater than zero');
}
