// @vitest-environment node
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { expect, it } from 'vitest';
import { SqliteStore } from '../../src/db/sqlite/sqliteStore';
import { SqliteUsers } from '../../src/db/sqlite/sqliteUsers';
import type { Database } from '../../src/db/types';
import { FULL, runContract } from './contract';

const sqlite3 = await sqlite3InitModule();

runContract(async (): Promise<Database> => {
  const store = new SqliteStore(new sqlite3.oo1.DB(':memory:'));
  return {
    needsNetwork: false,
    fetchAll: async () => store.fetchAll(),
    apply: async (entry) => store.apply(entry),
    importBackup: async (data) => store.importBackup(data),
    close: async () => {}
  };
});

it('keeps the data when the same database is opened again', () => {
  const file = new sqlite3.oo1.DB(':memory:');
  new SqliteStore(file).importBackup(FULL);
  expect(new SqliteStore(file).fetchAll()).toEqual(FULL);
});

it('refuses a database written by a newer version', () => {
  const file = new sqlite3.oo1.DB(':memory:');
  file.exec('PRAGMA user_version = 99');
  expect(() => new SqliteStore(file)).toThrow('newer version');
});

it('registers and logs in accounts on this device', () => {
  const file = new sqlite3.oo1.DB(':memory:');
  const id = new SqliteUsers(file).register({ email: 'ani@x.id', key: 'right' });

  const users = new SqliteUsers(file);
  expect(users.logIn({ email: 'ani@x.id', key: 'right' })).toBe(id);
  expect(() => users.logIn({ email: 'ani@x.id', key: 'wrong' })).toThrow('WRONG_LOGIN');
  expect(() => users.logIn({ email: 'budi@x.id', key: 'right' })).toThrow('WRONG_LOGIN');
  expect(() => users.register({ email: 'ani@x.id', key: 'other' })).toThrow('EMAIL_TAKEN');
  expect(users.register({ email: 'budi@x.id', key: 'right' })).not.toBe(id);
});
