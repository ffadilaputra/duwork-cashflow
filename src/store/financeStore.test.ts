import { beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeSnapshot } from '../db/rows';
import { RejectionError, SignedOutError, type Database, type Snapshot } from '../db/types';
import { clearQueues, loadFailed, loadQueue } from '../offline/syncQueue';
import type { QueueEntry } from '../types';
import { createFinanceStore } from './financeStore';

const expense = {
  type: 'expense' as const, amount: 5, category: 'Food', date: '2026-08-01', note: '', accountId: ''
};
const debt = {
  id: 'd1', name: 'Loan', totalAmount: 100, instalmentCount: 2, firstDueDate: '2026-09-01', createdAt: ''
};

function setup(apply: Database['apply'] = async () => {}, remote: Partial<Snapshot> = {}) {
  let snapshot = normalizeSnapshot(remote as never);
  const db: Database = {
    needsNetwork: true,
    fetchAll: async () => normalizeSnapshot(remote as never),
    apply: vi.fn(apply),
    importBackup: async () => ({}) as never,
    close: async () => {}
  };
  const hooks = {
    read: () => snapshot,
    write: (next: Snapshot) => {
      snapshot = next;
    },
    onSyncing: vi.fn(), onQueueChange: vi.fn(), onError: vi.fn(), onSignedOut: vi.fn(), onRefused: vi.fn()
  };
  const sent = () => vi.mocked(db.apply).mock.calls.map(([entry]) => entry);
  return { store: createFinanceStore(db, hooks), db, hooks, sent, now: () => snapshot };
}

const settled = () => vi.waitFor(() => expect(loadQueue()).toEqual([]));
let online = true;
Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online });

beforeEach(() => {
  online = true;
  localStorage.clear();
  clearQueues();
});

describe('ids', () => {
  it('keeps an account’s id when it is created and used offline, then synced', async () => {
    online = false;
    const { store, sent, now } = setup();
    await store.addAccount({ name: 'BCA' });
    const { id } = now().accounts[0];
    await store.addTransaction({ ...expense, accountId: id });
    expect(sent()).toEqual([]);

    online = true;
    await store.sync();
    expect(sent().map((e) => e.entity)).toEqual(['account', 'transaction']);
    expect(sent()[0].id).toBe(id);
    expect(sent()[1].payload?.accountId).toBe(id);
    expect(now().accounts[0]).toMatchObject({ id, _pending: false });
  });
});

describe('sending changes', () => {
  it('delivers an edit made while the add is still on its way', async () => {
    let finishAdd = () => {};
    const { store, sent, now } = setup((entry) =>
      entry.type === 'add' ? new Promise<void>((resolve) => (finishAdd = resolve)) : Promise.resolve()
    );
    await store.addTransaction(expense);
    const { id } = now().transactions[0];
    await store.updateTransaction(id, { amount: 99 });
    finishAdd();
    await settled();

    expect(sent().map((e) => e.type)).toEqual(['add', 'update']);
    expect(now().transactions[0]).toMatchObject({ amount: 99, _pending: false });
  });

  it('delivers a delete made while the add is still on its way', async () => {
    let finishAdd = () => {};
    const { store, sent, now } = setup((entry) =>
      entry.type === 'add' ? new Promise<void>((resolve) => (finishAdd = resolve)) : Promise.resolve()
    );
    await store.addTransaction(expense);
    await store.deleteTransaction(now().transactions[0].id);
    finishAdd();
    await settled();

    expect(sent().map((e) => e.type)).toEqual(['add', 'delete']);
    expect(now().transactions).toEqual([]);
  });

  it('keeps everything queued when the session has ended', async () => {
    const { store, hooks } = setup(async () => {
      throw new SignedOutError('Sign in again');
    });
    await store.addTransaction(expense);
    await vi.waitFor(() => expect(hooks.onSignedOut).toHaveBeenCalled());
    expect(loadQueue()).toHaveLength(1);
    expect(loadFailed()).toEqual([]);
  });

  it('sets a refused change aside and reloads what the database really has', async () => {
    const { store, hooks } = setup(async () => {
      throw new RejectionError('Account still in use');
    }, { accounts: [{ id: 'a1', name: 'BCA', createdAt: '' }] });
    await store.deleteAccount('a1');
    await vi.waitFor(() => expect(hooks.onRefused).toHaveBeenCalled());
    expect(loadFailed()[0]).toMatchObject({ id: 'a1', reason: 'Account still in use' });
  });

  it('sends nothing more once its database has been closed', async () => {
    online = false;
    const { store, sent } = setup();
    await store.addTransaction(expense);
    online = true;
    store.stop();
    await store.sync();
    expect(sent()).toEqual([]);
    expect(loadQueue()).toHaveLength(1);
  });
});

describe('fetchMerged', () => {
  it('shows queued changes on top of what the database returned', async () => {
    online = false;
    const { store } = setup(undefined, {
      transactions: [{ ...expense, id: 't1', createdAt: '' }, { ...expense, id: 't2', createdAt: '' }]
    });
    await store.updateTransaction('t1', { amount: 42 });
    await store.deleteTransaction('t2');
    const { transactions } = await store.fetchMerged();
    expect(transactions).toHaveLength(1);
    expect(transactions[0]).toMatchObject({ id: 't1', amount: 42, _pending: true });
  });

  it('does not lose a change saved while the fetch was running', async () => {
    const saved: QueueEntry[] = [];
    const { store, db, now } = setup(async (entry) => {
      saved.push(entry);
    });
    let release = () => {};
    const stale = new Promise<Snapshot>((resolve) => {
      release = () => resolve(normalizeSnapshot({}));
    });
    let calls = 0;
    db.fetchAll = () =>
      calls++ === 0
        ? stale
        : Promise.resolve(normalizeSnapshot({ transactions: saved.map((e) => e.payload) }));

    const fetching = store.fetchMerged();
    await store.addTransaction(expense);
    await settled();
    release();

    expect((await fetching).transactions.map((t) => t.id)).toEqual([now().transactions[0].id]);
  });
});

describe('debts', () => {
  it('records a payment, then undoing it deletes the expense for real', async () => {
    const { store, sent, now } = setup(undefined, { debts: [debt] });
    await store.payInstalment({ debt, number: 1, amount: 50, date: '2026-09-01', accountId: '' });
    await settled();
    const paid = now().debtInstalments[0];
    expect(paid.transactionId).toBe(now().transactions[0].id);

    await store.unpayInstalment(paid);
    await settled();
    expect(sent()).toContainEqual({
      entity: 'transaction', type: 'delete', id: paid.transactionId, payload: null
    });
    expect(now().transactions).toEqual([]);
    expect(now().debtInstalments[0].paidDate).toBeUndefined();
  });

  it('deletes the expenses of a debt before the debt itself', async () => {
    const { store, sent, now } = setup(undefined, {
      debts: [debt],
      transactions: [{ ...expense, id: 'paid', createdAt: '' }, { ...expense, id: 'other', createdAt: '' }],
      debtInstalments: [{ id: 'i1', debtId: 'd1', number: 1, transactionId: 'paid', createdAt: '' }]
    });
    await store.deleteDebt('d1');
    await settled();
    expect(sent().map((e) => e.id)).toEqual(['paid', 'd1']);
    expect(now().transactions.map((t) => t.id)).toEqual(['other']);
    expect(now().debtInstalments).toEqual([]);
  });

  it('gives a new override a real id when the screen passes a blank one', async () => {
    const { store, now } = setup();
    await store.saveInstalment({ id: '', debtId: 'd1', number: 1, amount: 60 });
    expect(now().debtInstalments[0].id).not.toBe('');
  });
});
