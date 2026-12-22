// OPFS file access only exists in workers, so SQLite runs here and
// client.ts talks to it by message.

import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import type { Credentials } from '../accounts';
import type { QueueEntry } from '../../types';
import type { Snapshot } from '../types';
import { SqliteStore } from './sqliteStore';
import { SqliteUsers } from './sqliteUsers';

export interface Request {
  id: number;
  method: 'open' | 'register' | 'logIn' | 'fetchAll' | 'apply' | 'importBackup' | 'close';
  arg?: unknown;
}

export interface Response {
  id: number;
  result?: unknown;
  error?: { name: string; message: string };
}

const OPEN_ATTEMPTS = 5;

const POOL_OPTIONS = {
  name: 'cashflow',
  // Never remove: by default a failed start DELETES the stored database, and
  // a start can fail just because another page still holds the files.
  preserveOnInitFailure: true,
  forceReinitIfPreviouslyFailed: true
};

/** Opens one account's data, or with no id the list of accounts. */
async function openFile(accountId?: string) {
  const sqlite3 = await sqlite3InitModule();
  for (let attempt = 1; ; attempt++) {
    try {
      const pool = await sqlite3.installOpfsSAHPoolVfs(POOL_OPTIONS);
      // Room for this file and its journals, however many accounts exist.
      await pool.reserveMinimumCapacity(Number(pool.getFileCount()) + 4);
      if (!accountId) {
        const db = new pool.OpfsSAHPoolDb('/users.sqlite3');
        return { users: new SqliteUsers(db), store: null, db, pool };
      }
      const db = new pool.OpfsSAHPoolDb(`/user-${accountId}.sqlite3`);
      return { users: null, store: new SqliteStore(db), db, pool };
    } catch (err) {
      // After a reload the old page can hold its file handles a moment longer.
      if (attempt === OPEN_ATTEMPTS) throw err;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
}

let opened: Awaited<ReturnType<typeof openFile>> | null = null;

async function handle({ method, arg }: Request): Promise<unknown> {
  if (method === 'open') {
    opened ??= await openFile(arg as string | undefined);
    return undefined;
  }
  if (!opened) throw new Error('The database is not open');
  if (method === 'close') {
    opened.db.close();
    opened.pool.pauseVfs();
    opened = null;
    return undefined;
  }
  if (method === 'register' || method === 'logIn') return opened.users![method](arg as Credentials);
  const store = opened.store!;
  switch (method) {
    case 'fetchAll':
      return store.fetchAll();
    case 'apply':
      return store.apply(arg as QueueEntry);
    case 'importBackup':
      return store.importBackup(arg as Snapshot);
  }
}

self.onmessage = async (event: MessageEvent<Request>) => {
  const response: Response = { id: event.data.id };
  try {
    response.result = await handle(event.data);
  } catch (err) {
    const { name, message } = err as Error;
    response.error = { name, message };
  }
  self.postMessage(response);
};
