// All data logic, with no React in it. useFinanceStore.ts connects it to
// TanStack Query and the screens.
//
// Every change is shown at once, added to the queue, then sent. The queue is
// the only path to the database, so all three databases behave the same.

import { COLLECTION_OF } from '../db/rows';
import {
  RejectionError,
  SignedOutError,
  type AccountFormData,
  type AllocationFormData,
  type ContributionFormData,
  type Database,
  type DebtFormData,
  type InstalmentSaveData,
  type SavingFormData,
  type Snapshot,
  type TransferFormData
} from '../db/types';
import { getStoredLocale } from '../i18n/locale';
import { translate } from '../i18n/translate';
import { drainQueue, loadQueue, saveQueue } from '../offline/syncQueue';
import type { Debt, DebtInstalment, QueueEntry, SyncEntity, TransactionFormData } from '../types';
import { isChildOf, overlay } from './overlay';

export interface PayInstalmentInput {
  debt: Debt;
  number: number;
  amount: number;
  date: string;
  accountId: string;
  /** The stored row for this instalment, when one already exists. */
  existing?: DebtInstalment;
}

interface Hooks {
  read: () => Snapshot;
  write: (next: Snapshot) => void;
  onSyncing: (syncing: boolean) => void;
  /** The number of queued or refused changes may have changed. */
  onQueueChange: () => void;
  onError: (message: string) => void;
  onSignedOut: () => void;
  /** The database refused a change, so the screen no longer matches it. */
  onRefused: () => void;
}

const now = () => new Date().toISOString();

export function createFinanceStore(db: Database, hooks: Hooks) {
  let active = true;
  let syncing = false;
  /** Counts saved changes, so a fetch can tell that one landed while it ran. */
  let applied = 0;

  const canReach = () => !db.needsNetwork || navigator.onLine;

  async function send(entry: QueueEntry): Promise<void> {
    // After a change of database the queue belongs to the next one.
    if (!active) throw new Error('Database closed');
    await db.apply(entry);
    applied++;
    if (!active || entry.type === 'delete') return;

    const stillQueued = loadQueue().some(
      (e) => e !== entry && e.entity === entry.entity && e.id === entry.id
    );
    if (stillQueued) return;
    const key = COLLECTION_OF[entry.entity];
    const snapshot = hooks.read();
    hooks.write({
      ...snapshot,
      [key]: snapshot[key].map((row) => (row.id === entry.id ? { ...row, _pending: false } : row))
    });
  }

  async function sync(): Promise<void> {
    if (syncing || !active || !canReach()) return;
    syncing = true;
    hooks.onSyncing(true);
    try {
      const result = await drainQueue(send, (err) => err instanceof RejectionError);
      if (!active) return;
      if (result.transportError instanceof SignedOutError) hooks.onSignedOut();

      // Being offline is normal and stays silent; the pending count shows it.
      if (result.deadLettered.length > 0) {
        hooks.onError(
          translate(getStoredLocale(), 'errSyncRejected', { reason: result.deadLettered[0].reason })
        );
        hooks.onRefused();
      } else if (result.transportError && canReach()) {
        hooks.onError(
          translate(getStoredLocale(), 'errSyncFailed', { reason: result.transportError.message })
        );
      }
    } finally {
      syncing = false;
      hooks.onSyncing(false);
      hooks.onQueueChange();
    }
  }

  /** Shows the changes, queues them, and starts sending. */
  function commit(...entries: QueueEntry[]): void {
    let queue = loadQueue();
    for (const entry of entries) {
      if (entry.type === 'delete') {
        // The delete itself is always sent, even for a row never sent before:
        // its add may be on the way right now.
        queue = queue.filter(
          (e) => !(e.entity === entry.entity && e.id === entry.id) && !isChildOf(e, entry)
        );
      }
      queue = [...queue, entry];
    }
    saveQueue(queue);
    hooks.write(overlay(hooks.read(), entries));
    hooks.onQueueChange();
    void sync();
  }

  function add(entity: SyncEntity, form: object, id: string = crypto.randomUUID()): QueueEntry {
    return { entity, type: 'add', id, payload: { ...form, id, createdAt: now() } };
  }
  function update(entity: SyncEntity, id: string, form: object): QueueEntry {
    return { entity, type: 'update', id, payload: { ...form } };
  }
  function remove(entity: SyncEntity, id: string): QueueEntry {
    return { entity, type: 'delete', id, payload: null };
  }

  /** One row per (debtId, number), so an existing one keeps its identity. */
  function instalment(row: InstalmentSaveData): QueueEntry {
    const existing = hooks
      .read()
      .debtInstalments.find((i) => i.debtId === row.debtId && i.number === row.number);
    const id = existing?.id || row.id || crypto.randomUUID();
    return {
      entity: 'debtInstalment',
      type: existing ? 'update' : 'add',
      id,
      payload: { ...row, id, createdAt: existing?.createdAt ?? now() }
    };
  }

  return {
    sync,

    /**
     * Everything in the database plus changes still queued. A change saved
     * while the fetch was running may be in neither, so then it fetches again.
     */
    async fetchMerged(signal?: AbortSignal): Promise<Snapshot> {
      for (;;) {
        const before = applied;
        const remote = await db.fetchAll();
        if (signal?.aborted) throw new Error('Fetch cancelled');
        if (before === applied) return overlay(remote, loadQueue());
      }
    },

    start: () => {
      active = true;
    },
    stop: () => {
      active = false;
    },

    addTransaction: async (form: TransactionFormData) => commit(add('transaction', form)),
    updateTransaction: async (id: string, form: Partial<TransactionFormData>) =>
      commit(update('transaction', id, form)),
    deleteTransaction: async (id: string) => commit(remove('transaction', id)),

    addAccount: async (form: AccountFormData) => commit(add('account', form)),
    updateAccount: async (id: string, form: Partial<AccountFormData>) =>
      commit(update('account', id, form)),
    deleteAccount: async (id: string) => commit(remove('account', id)),

    addTransfer: async (form: TransferFormData) => commit(add('transfer', form)),
    deleteTransfer: async (id: string) => commit(remove('transfer', id)),

    addDebt: async (form: DebtFormData) => commit(add('debt', form)),
    updateDebt: async (id: string, form: Partial<DebtFormData>) => commit(update('debt', id, form)),
    /** Its payments were real expenses in the ledger, so those go too. */
    deleteDebt: async (id: string) => {
      const expenses = hooks
        .read()
        .debtInstalments.filter((i) => i.debtId === id && i.transactionId)
        .map((i) => remove('transaction', i.transactionId as string));
      commit(...expenses, remove('debt', id));
    },

    saveInstalment: async (row: InstalmentSaveData) => commit(instalment(row)),
    /** Records the expense and marks the instalment as paid by it. */
    payInstalment: async ({ debt, number, amount, date, accountId, existing }: PayInstalmentInput) => {
      const expense = add('transaction', {
        type: 'expense',
        amount,
        category: debt.name,
        date,
        note: `Instalment ${number} of ${debt.instalmentCount}`,
        accountId
      });
      commit(
        expense,
        instalment({
          id: existing?.id ?? '',
          debtId: debt.id,
          number,
          amount: existing?.amount,
          dueDate: existing?.dueDate,
          paidDate: date,
          transactionId: expense.id
        })
      );
    },
    unpayInstalment: async (row: DebtInstalment) => {
      const cleared = instalment({
        id: row.id,
        debtId: row.debtId,
        number: row.number,
        amount: row.amount,
        dueDate: row.dueDate
      });
      if (row.transactionId) commit(remove('transaction', row.transactionId), cleared);
      else commit(cleared);
    },

    addSaving: async (form: SavingFormData) => commit(add('saving', form)),
    updateSaving: async (id: string, form: Partial<SavingFormData>) =>
      commit(update('saving', id, form)),
    deleteSaving: async (id: string) => commit(remove('saving', id)),
    addContribution: async (form: ContributionFormData) => commit(add('savingContribution', form)),
    deleteContribution: async (id: string) => commit(remove('savingContribution', id)),

    addAllocation: async (form: AllocationFormData) => commit(add('allocation', form)),
    updateAllocation: async (id: string, form: Partial<AllocationFormData>) =>
      commit(update('allocation', id, form)),
    deleteAllocation: async (id: string) => commit(remove('allocation', id))
  };
}
