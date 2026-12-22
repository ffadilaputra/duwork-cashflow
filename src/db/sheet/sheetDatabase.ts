// Talks to the user's own Apps Script deployment (google-apps-script/Code.gs).

import { getStoredLocale } from '../../i18n/locale';
import { translate } from '../../i18n/translate';
import type { AccountAction, Credentials } from '../accounts';
import type { QueueEntry, SyncEntity, SyncOperation } from '../../types';
import { COLLECTION_KEYS, normalizeSnapshot } from '../rows';
import {
  RejectionError,
  SignedOutError,
  type CollectionKey,
  type Database,
  type ImportResult,
  type Snapshot
} from '../types';

/** The API_VERSION in Code.gs this app needs. */
const REQUIRED_VERSION = 3;

const ACTIONS: Record<SyncEntity, Partial<Record<SyncOperation, string>>> = {
  transaction: { add: 'add', update: 'update', delete: 'delete' },
  account: { add: 'addAccount', update: 'updateAccount', delete: 'deleteAccount' },
  transfer: { add: 'addTransfer', delete: 'deleteTransfer' },
  debt: { add: 'addDebt', update: 'updateDebt', delete: 'deleteDebt' },
  debtInstalment: { add: 'saveInstalment', update: 'saveInstalment', delete: 'deleteInstalment' },
  saving: { add: 'addSaving', update: 'updateSaving', delete: 'deleteSaving' },
  savingContribution: { add: 'addContribution', delete: 'deleteContribution' },
  allocation: { add: 'addAllocation', update: 'updateAllocation', delete: 'deleteAllocation' }
};

interface Envelope<T> {
  success: boolean;
  data?: T;
  error?: string;
}

type RawSnapshot = Partial<Record<CollectionKey, unknown[]>>;

interface Sheet {
  url: string;
  token?: string;
}

// Always POST: a login must not end up in a URL, which gets logged.
async function send<T>(
  { url, token }: Sheet,
  action: string,
  data?: unknown,
  login?: Credentials
): Promise<Envelope<T>> {
  // text/plain avoids a CORS preflight, which Apps Script cannot answer.
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action, data, token, login })
  });
  return (await res.json()) as Envelope<T>;
}

export async function checkSheet(sheet: Sheet): Promise<void> {
  const json = await send<{ version?: number } | null>(sheet, 'ping');
  if (json.error === 'Unauthorized') throw new Error(json.error);
  // finance-app's script answers a ping without a version, or not at all.
  if ((json.data?.version ?? 1) < REQUIRED_VERSION) {
    throw new Error(translate(getStoredLocale(), 'errSheetScriptOld'));
  }
}

/** Returns the account's id. */
export async function sheetAccount(
  sheet: Sheet,
  action: AccountAction,
  login: Credentials
): Promise<string> {
  const json = await send<{ id: string }>(sheet, action, undefined, login);
  if (!json.success || !json.data) {
    throw new Error(json.error ?? translate(getStoredLocale(), 'errFetchFailed'));
  }
  return json.data.id;
}

function throwIfSignedOut({ error }: Envelope<unknown>): void {
  if (error === 'WRONG_LOGIN') {
    throw new SignedOutError(translate(getStoredLocale(), 'errSignedOut'));
  }
}

export function createSheetDatabase(sheet: Sheet, login: Credentials): Database {
  async function post<T>(action: string, data: unknown): Promise<T> {
    const json = await send<T>(sheet, action, data, login);
    throwIfSignedOut(json);
    if (!json.success) {
      const reason = json.error ?? translate(getStoredLocale(), 'errActionFailed', { action });
      // A wrong token is not a verdict on this change, so it stays queued.
      if (reason === 'Unauthorized') throw new Error(reason);
      throw new RejectionError(reason);
    }
    return json.data as T;
  }

  return {
    needsNetwork: true,

    async fetchAll(): Promise<Snapshot> {
      const json = await send<RawSnapshot>(sheet, 'list', undefined, login);
      throwIfSignedOut(json);
      if (!json.success || !json.data) {
        throw new Error(json.error ?? translate(getStoredLocale(), 'errFetchFailed'));
      }
      return normalizeSnapshot(json.data);
    },

    async apply(entry: QueueEntry): Promise<void> {
      const action = ACTIONS[entry.entity][entry.type];
      if (!action) throw new RejectionError(`Cannot ${entry.type} a ${entry.entity}`);
      await post(action, { ...entry.payload, id: entry.id });
    },

    async importBackup(data: Snapshot): Promise<ImportResult> {
      const body = Object.fromEntries(COLLECTION_KEYS.map((key) => [key, data[key]]));
      return post<ImportResult>('import', body);
    },

    async close() {}
  };
}
