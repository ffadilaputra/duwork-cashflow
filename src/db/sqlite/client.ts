import type { AccountAction, Credentials } from '../accounts';
import { RejectionError, type Database, type ImportResult, type Snapshot } from '../types';
import type { Request, Response } from './worker';

/** The storage mode allows one tab at a time. */
export class AlreadyOpenError extends Error {
  name = 'AlreadyOpenError';
}

/** Resolves with a release function, or null when another tab has the lock. */
function acquireLock(): Promise<(() => void) | null> {
  return new Promise((resolve, reject) => {
    navigator.locks
      .request('cashflow-sqlite', { ifAvailable: true }, (lock) => {
        if (!lock) {
          resolve(null);
          return undefined;
        }
        return new Promise<void>((release) => resolve(release));
      })
      .catch(reject);
  });
}

/** Starts the worker on one account's data, or with no id on the list of accounts. */
async function startWorker(accountId?: string) {
  const release = await acquireLock();
  if (!release) throw new AlreadyOpenError('Already open in another tab');

  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  const waiting = new Map<number, { resolve: (v: never) => void; reject: (e: Error) => void }>();
  let nextId = 0;

  worker.onmessage = ({ data }: MessageEvent<Response>) => {
    const call = waiting.get(data.id);
    waiting.delete(data.id);
    if (!data.error) call?.resolve(data.result as never);
    else if (data.error.name === 'RejectionError') call?.reject(new RejectionError(data.error.message));
    else call?.reject(new Error(data.error.message));
  };
  worker.onerror = (event) => {
    for (const call of waiting.values()) {
      call.reject(new Error(event.message || 'The database worker failed'));
    }
    waiting.clear();
  };

  function call<T>(method: Request['method'], arg?: unknown): Promise<T> {
    return new Promise((resolve, reject) => {
      const id = nextId++;
      waiting.set(id, { resolve, reject });
      worker.postMessage({ id, method, arg } satisfies Request);
    });
  }

  function shutDown() {
    worker.terminate();
    release?.();
  }

  try {
    await call('open', accountId);
  } catch (err) {
    shutDown();
    throw err;
  }

  return { call, close: () => call<void>('close').finally(shutDown) };
}

export async function checkSqlite(): Promise<void> {
  await (await startWorker()).close();
}

/** Returns the account's id. */
export async function sqliteAccount(action: AccountAction, credentials: Credentials): Promise<string> {
  const { call, close } = await startWorker();
  try {
    return await call<string>(action, credentials);
  } finally {
    await close();
  }
}

export async function openSqliteDatabase(accountId: string): Promise<Database> {
  const { call, close } = await startWorker(accountId);
  return {
    needsNetwork: false,
    fetchAll: () => call<Snapshot>('fetchAll'),
    apply: (entry) => call<void>('apply', entry),
    importBackup: (data) => call<ImportResult>('importBackup', data),
    close
  };
}
