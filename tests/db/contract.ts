// The rules every database must follow. Each adapter's test file runs these.

import { beforeEach, describe, expect, it } from 'vitest';
import { RejectionError, type Database, type Snapshot } from '../../src/db/types';
import type { QueueEntry, SyncEntity } from '../../src/types';

const createdAt = '2026-08-01T00:00:00.000Z';

export const EMPTY: Snapshot = {
  transactions: [], accounts: [], transfers: [], debts: [],
  debtInstalments: [], savings: [], savingContributions: [], allocations: []
};

export const FULL: Snapshot = {
  transactions: [{ id: 't1', type: 'expense', amount: 50000, category: 'Food', date: '2026-08-01', note: 'Lunch', createdAt, accountId: 'a1' }],
  accounts: [{ id: 'a1', name: 'BCA', ownerName: 'Budi', icon: '🏦', createdAt }],
  transfers: [{ id: 'x1', fromAccountId: 'a1', toAccountId: 'a2', amount: 1000, date: '2026-08-01', note: '', createdAt }],
  debts: [{ id: 'd1', name: 'Loan', totalAmount: 1200, instalmentCount: 12, firstDueDate: '2026-09-05', note: '', createdAt }],
  debtInstalments: [{ id: 'i1', debtId: 'd1', number: 1, amount: undefined, dueDate: undefined, paidDate: '2026-09-05', transactionId: 't9', createdAt }],
  savings: [{ id: 's1', name: 'Umrah', icon: '🕌', targetAmount: 20000000, note: '', createdAt }],
  savingContributions: [{ id: 'c1', savingId: 's1', amount: 500, date: '2026-08-02', note: '', createdAt }],
  allocations: [{ id: 'e1', name: 'Food', icon: '🍜', amount: 50000, cadence: 'days', intervalDays: 3, categories: ['Food', 'Kopi, teh'], startDate: '2026-08-01', openingBalance: -200, note: '', createdAt }]
};

const ENTITY: Record<keyof Snapshot, SyncEntity> = {
  transactions: 'transaction', accounts: 'account', transfers: 'transfer', debts: 'debt',
  debtInstalments: 'debtInstalment', savings: 'saving', savingContributions: 'savingContribution',
  allocations: 'allocation'
};

export function add(entity: SyncEntity, row: { id: string }): QueueEntry {
  return { entity, type: 'add', id: row.id, payload: { createdAt, ...row } };
}
export function update(entity: SyncEntity, id: string, payload: Record<string, unknown>): QueueEntry {
  return { entity, type: 'update', id, payload };
}
export function remove(entity: SyncEntity, id: string): QueueEntry {
  return { entity, type: 'delete', id, payload: null };
}

export function runContract(open: () => Promise<Database>) {
  describe('database contract', () => {
    let db: Database;
    beforeEach(async () => {
      db = await open();
    });
    const apply = async (...entries: QueueEntry[]) => {
      for (const entry of entries) await db.apply(entry);
    };
    const account = (id: string) => add('account', { ...FULL.accounts[0], id });
    const transaction = (id: string, accountId = '') =>
      add('transaction', { ...FULL.transactions[0], id, accountId });

    it('starts empty', async () => {
      expect(await db.fetchAll()).toEqual(EMPTY);
    });

    it('returns every kind of row exactly as it was added', async () => {
      for (const key of Object.keys(FULL) as (keyof Snapshot)[]) {
        await apply(add(ENTITY[key], FULL[key][0]));
      }
      expect(await db.fetchAll()).toEqual(FULL);
    });

    it('treats a repeated add as one row, keeping the latest values', async () => {
      await apply(transaction('t1'), add('transaction', { ...FULL.transactions[0], amount: 7 }));
      const { transactions } = await db.fetchAll();
      expect(transactions).toHaveLength(1);
      expect(transactions[0].amount).toBe(7);
    });

    it('updates only the fields given', async () => {
      await apply(transaction('t1', 'a1'), update('transaction', 't1', { amount: 9, accountId: '' }));
      expect((await db.fetchAll()).transactions[0]).toEqual({
        ...FULL.transactions[0], amount: 9, accountId: ''
      });
    });

    it('updates an envelope’s categories and negative balance', async () => {
      await apply(
        add('allocation', FULL.allocations[0]),
        update('allocation', 'e1', { categories: ['Rent'], openingBalance: -5 })
      );
      expect((await db.fetchAll()).allocations[0]).toMatchObject({
        categories: ['Rent'], openingBalance: -5, name: 'Food'
      });
    });

    it('refuses to update a row that is gone', async () => {
      await expect(db.apply(update('account', 'nope', { name: 'x' }))).rejects.toBeInstanceOf(RejectionError);
    });

    it('treats deleting a row that is gone as done', async () => {
      await apply(account('a1'), remove('account', 'nope'));
      expect((await db.fetchAll()).accounts).toHaveLength(1);
    });

    it('refuses to delete an account in use by a transaction', async () => {
      await apply(account('a1'), transaction('t1', 'a1'));
      const refused = await db.apply(remove('account', 'a1')).catch((e: Error) => e);
      expect(refused).toBeInstanceOf(RejectionError);
      expect((refused as Error).message).toBe('Account still in use');
      expect((await db.fetchAll()).accounts).toHaveLength(1);

      await apply(remove('transaction', 't1'), remove('account', 'a1'));
      expect((await db.fetchAll()).accounts).toEqual([]);
    });

    it('refuses to delete an account at either end of a transfer', async () => {
      await apply(account('a1'), account('a2'), add('transfer', FULL.transfers[0]));
      await expect(db.apply(remove('account', 'a1'))).rejects.toBeInstanceOf(RejectionError);
      await expect(db.apply(remove('account', 'a2'))).rejects.toBeInstanceOf(RejectionError);
    });

    it.each([
      ['to the same account', { toAccountId: 'a1' }],
      ['with a missing end', { toAccountId: '' }],
      ['of nothing', { amount: 0 }]
    ])('refuses a transfer %s', async (_name, change) => {
      const entry = add('transfer', { ...FULL.transfers[0], ...change });
      await expect(db.apply(entry)).rejects.toBeInstanceOf(RejectionError);
      expect((await db.fetchAll()).transfers).toEqual([]);
    });

    it('deletes a debt’s instalments with it and leaves other debts alone', async () => {
      await apply(
        add('debt', FULL.debts[0]),
        add('debtInstalment', FULL.debtInstalments[0]),
        add('debt', { ...FULL.debts[0], id: 'd2' }),
        add('debtInstalment', { ...FULL.debtInstalments[0], id: 'i2', debtId: 'd2' }),
        remove('debt', 'd1')
      );
      const left = await db.fetchAll();
      expect(left.debts.map((d) => d.id)).toEqual(['d2']);
      expect(left.debtInstalments.map((i) => i.debtId)).toEqual(['d2']);
    });

    it('deletes a saving’s contributions with it and leaves others alone', async () => {
      await apply(
        add('saving', FULL.savings[0]),
        add('savingContribution', FULL.savingContributions[0]),
        add('savingContribution', { ...FULL.savingContributions[0], id: 'c2', savingId: 's2' }),
        remove('saving', 's1')
      );
      expect((await db.fetchAll()).savingContributions.map((c) => c.id)).toEqual(['c2']);
    });

    it('keeps one row per instalment, and saving again can clear a field', async () => {
      const unpaid = { ...FULL.debtInstalments[0], amount: 80, paidDate: undefined, transactionId: undefined };
      await apply(
        add('debtInstalment', FULL.debtInstalments[0]),
        update('debtInstalment', 'i1', unpaid),
        // Another device that never saw i1.
        add('debtInstalment', { ...unpaid, id: 'other', amount: 90 })
      );
      const { debtInstalments } = await db.fetchAll();
      expect(debtInstalments).toHaveLength(1);
      expect(debtInstalments[0]).toMatchObject({ number: 1, amount: 90 });
      expect(debtInstalments[0].paidDate).toBeUndefined();
      expect(debtInstalments[0].transactionId).toBeUndefined();
    });

    it('imports a backup, then skips it all the second time', async () => {
      const first = await db.importBackup(FULL);
      const second = await db.importBackup(FULL);
      for (const key of Object.keys(FULL) as (keyof Snapshot)[]) {
        expect(first[key]).toEqual({ added: 1, skipped: 0 });
        expect(second[key]).toEqual({ added: 0, skipped: 1 });
      }
      expect(await db.fetchAll()).toEqual(FULL);
    });

    it('never overwrites an existing row on import', async () => {
      await apply(add('account', { ...FULL.accounts[0], name: 'Newer' }));
      await db.importBackup({ ...EMPTY, accounts: FULL.accounts });
      expect((await db.fetchAll()).accounts[0].name).toBe('Newer');
    });

    it('imports a transaction whose account no longer exists, unchanged', async () => {
      await db.importBackup({ ...EMPTY, transactions: FULL.transactions });
      expect((await db.fetchAll()).transactions).toEqual(FULL.transactions);
    });
  });
}
