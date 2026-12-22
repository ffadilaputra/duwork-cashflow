// The SQLite rules and queries, kept apart from the worker so tests can run
// them against an in-memory database.

import type { Database as SqliteDb, SqlValue } from '@sqlite.org/sqlite-wasm';
import type { QueueEntry } from '../../types';
import {
  assertAllowed,
  COLLECTION_KEYS,
  COLLECTION_OF,
  COLUMNS,
  normalizeSnapshot,
  toPatch,
  toRow,
  type Row
} from '../rows';
import { RejectionError, type CollectionKey, type ImportResult, type Snapshot } from '../types';

const SCHEMA_VERSION = 1;

const SCHEMA = `
CREATE TABLE transactions (
  id TEXT PRIMARY KEY, type TEXT NOT NULL, amount INTEGER NOT NULL, category TEXT NOT NULL,
  date TEXT NOT NULL, note TEXT NOT NULL, createdAt TEXT NOT NULL, accountId TEXT NOT NULL
);
CREATE INDEX transactions_account ON transactions (accountId);
CREATE TABLE accounts (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, ownerName TEXT NOT NULL, icon TEXT NOT NULL,
  createdAt TEXT NOT NULL
);
CREATE TABLE transfers (
  id TEXT PRIMARY KEY, fromAccountId TEXT NOT NULL, toAccountId TEXT NOT NULL,
  amount INTEGER NOT NULL, date TEXT NOT NULL, note TEXT NOT NULL, createdAt TEXT NOT NULL
);
CREATE TABLE debts (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, totalAmount INTEGER NOT NULL,
  instalmentCount INTEGER NOT NULL, firstDueDate TEXT NOT NULL, note TEXT NOT NULL,
  createdAt TEXT NOT NULL
);
CREATE TABLE debtInstalments (
  id TEXT PRIMARY KEY, debtId TEXT NOT NULL, number INTEGER NOT NULL, amount INTEGER,
  dueDate TEXT, paidDate TEXT, transactionId TEXT, createdAt TEXT NOT NULL,
  UNIQUE (debtId, number)
);
CREATE TABLE savings (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, icon TEXT NOT NULL, targetAmount INTEGER NOT NULL,
  note TEXT NOT NULL, createdAt TEXT NOT NULL
);
CREATE TABLE savingContributions (
  id TEXT PRIMARY KEY, savingId TEXT NOT NULL, amount INTEGER NOT NULL, date TEXT NOT NULL,
  note TEXT NOT NULL, createdAt TEXT NOT NULL
);
CREATE TABLE allocations (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, icon TEXT NOT NULL, amount INTEGER NOT NULL,
  cadence TEXT NOT NULL, intervalDays INTEGER NOT NULL, categories TEXT NOT NULL,
  startDate TEXT NOT NULL, openingBalance INTEGER NOT NULL, note TEXT NOT NULL,
  createdAt TEXT NOT NULL
);
CREATE TRIGGER accounts_in_use BEFORE DELETE ON accounts
WHEN EXISTS (SELECT 1 FROM transactions WHERE accountId = OLD.id)
  OR EXISTS (SELECT 1 FROM transfers WHERE OLD.id IN (fromAccountId, toAccountId))
BEGIN SELECT RAISE(ABORT, 'Account still in use'); END;
CREATE TRIGGER debts_cascade AFTER DELETE ON debts
BEGIN DELETE FROM debtInstalments WHERE debtId = OLD.id; END;
CREATE TRIGGER savings_cascade AFTER DELETE ON savings
BEGIN DELETE FROM savingContributions WHERE savingId = OLD.id; END;
`;

const SQLITE_CONSTRAINT = 19;

/** `categories` is the one list; it is stored as JSON and normalize reads it back. */
function bindable(row: Row): SqlValue[] {
  return Object.values(row).map((v) => (Array.isArray(v) ? JSON.stringify(v) : v)) as SqlValue[];
}

function insertSql(key: CollectionKey): string {
  const columns = COLUMNS[key];
  return `INSERT INTO ${key} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`;
}

export class SqliteStore {
  constructor(private db: SqliteDb) {
    const version = Number(db.selectValue('PRAGMA user_version'));
    if (version > SCHEMA_VERSION) throw new Error('This data was saved by a newer version of the app.');
    if (version === 0) {
      db.transaction(() => {
        db.exec(SCHEMA);
        db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
      });
    }
  }

  fetchAll(): Snapshot {
    return normalizeSnapshot(
      Object.fromEntries(
        COLLECTION_KEYS.map((key) => [key, this.db.selectObjects(`SELECT * FROM ${key} ORDER BY rowid`)])
      )
    );
  }

  apply(entry: QueueEntry): void {
    assertAllowed(entry);
    try {
      this.write(entry);
    } catch (err) {
      // The low byte is the primary code; the rest says which constraint.
      const code = (err as { resultCode?: number }).resultCode ?? 0;
      if ((code & 0xff) === SQLITE_CONSTRAINT) {
        throw new RejectionError((err as Error).message.replace(/^.*?sqlite3 result code \d+: /, ''));
      }
      throw err;
    }
  }

  private write(entry: QueueEntry): void {
    const key = COLLECTION_OF[entry.entity];
    const payload = { ...entry.payload, id: entry.id };

    if (entry.type === 'delete') {
      this.db.exec(`DELETE FROM ${key} WHERE id = ?`, { bind: [entry.id] });
      return;
    }

    // An instalment save is always a whole row, whether or not one exists yet.
    if (entry.type === 'add' || key === 'debtInstalments') {
      const set = COLUMNS[key]
        .filter((c) => c !== 'id' && c !== 'createdAt')
        .map((c) => `${c} = excluded.${c}`)
        .join(', ');
      const targets = key === 'debtInstalments' ? ['debtId, number', 'id'] : ['id'];
      const onConflict = targets.map((t) => `ON CONFLICT (${t}) DO UPDATE SET ${set}`).join(' ');
      this.db.exec(`${insertSql(key)} ${onConflict}`, { bind: bindable(toRow(key, payload)) });
      return;
    }

    const patch = toPatch(key, payload);
    if (!this.db.selectValue(`SELECT 1 FROM ${key} WHERE id = ?`, [entry.id])) {
      throw new RejectionError('Row not found');
    }
    if (Object.keys(patch).length === 0) return;
    this.db.exec(
      `UPDATE ${key} SET ${Object.keys(patch).map((c) => `${c} = ?`).join(', ')} WHERE id = ?`,
      { bind: [...bindable(patch), entry.id] }
    );
  }

  importBackup(data: Snapshot): ImportResult {
    return this.db.transaction(() =>
      Object.fromEntries(
        COLLECTION_KEYS.map((key) => {
          let added = 0;
          for (const row of data[key]) {
            this.db.exec(`${insertSql(key)} ON CONFLICT DO NOTHING`, {
              bind: bindable(toRow(key, row as unknown as Row))
            });
            added += Number(this.db.changes());
          }
          return [key, { added, skipped: data[key].length - added }];
        })
      )
    ) as ImportResult;
  }
}
