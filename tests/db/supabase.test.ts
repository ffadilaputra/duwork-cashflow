// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createSupabaseDatabase, isSecretKey } from '../../src/db/supabase/supabaseDatabase';
import { RejectionError, SignedOutError } from '../../src/db/types';
import { EMPTY, FULL, add, remove, runContract, update } from './contract';
import { createProject } from './fakeSupabase';

const ANI = '00000000-0000-0000-0000-00000000000a';
const BUDI = '00000000-0000-0000-0000-00000000000b';

let project: Awaited<ReturnType<typeof createProject>>;
beforeAll(async () => {
  project = await createProject();
}, 60_000);
beforeEach(async () => {
  await project.pg.exec(
    `truncate ${Object.keys(FULL).map((table) => `public."${table}"`).join(', ')}`
  );
});

runContract(async () => createSupabaseDatabase(project.clientFor(ANI)));

describe('access', () => {
  it('keeps each user’s data out of reach of the others', async () => {
    const ani = createSupabaseDatabase(project.clientFor(ANI));
    const budi = createSupabaseDatabase(project.clientFor(BUDI));
    await ani.importBackup(FULL);

    expect(await budi.fetchAll()).toEqual(EMPTY);
    await expect(budi.apply(update('transaction', 't1', { amount: 1 }))).rejects.toBeInstanceOf(RejectionError);
    await budi.apply(remove('transaction', 't1'));
    await budi.apply(remove('debt', 'd1'));
    // The same id makes a separate row of Budi's own.
    await budi.apply(add('account', { ...FULL.accounts[0], name: 'Budi’s' }));

    expect(await ani.fetchAll()).toEqual(FULL);
  });

  it('gives a signed-out visitor nothing', async () => {
    const visitor = createSupabaseDatabase(project.clientFor(null));
    await expect(visitor.fetchAll()).rejects.toBeInstanceOf(SignedOutError);
    await expect(visitor.apply(add('account', FULL.accounts[0]))).rejects.toBeInstanceOf(SignedOutError);
    await expect(visitor.importBackup(FULL)).rejects.toBeInstanceOf(SignedOutError);
  });
});

it('shows a shared report only to someone with its id, until it is unshared', async () => {
  const ani = project.clientFor(ANI);
  const visitor = project.clientFor(null);
  const share = (net: number) =>
    ani.from('sharedReports').upsert({ period: '2026-07', data: { net } }, { onConflict: 'user_id,period' });
  const findId = async () =>
    (await project.pg.query<{ id: string }>('select id from public."sharedReports"')).rows[0].id;
  const open = async (report_id: string) =>
    (await visitor.rpc('cashflow_shared_report', { report_id })).data;

  expect((await share(1)).error).toBeNull();
  const id = await findId();
  expect(await open(id)).toEqual({ net: 1 });
  expect(await open(ANI)).toBeNull();

  // Updating keeps the link.
  await share(2);
  expect(await findId()).toBe(id);
  expect(await open(id)).toEqual({ net: 2 });

  // Nobody else can take it down, and a visitor cannot touch the table.
  await project.clientFor(BUDI).from('sharedReports').delete().eq('period', '2026-07');
  expect((await visitor.from('sharedReports').delete().eq('period', '2026-07')).error).not.toBeNull();
  expect(await open(id)).toEqual({ net: 2 });

  await ani.from('sharedReports').delete().eq('period', '2026-07');
  expect(await open(id)).toBeNull();
});

it('loads a long history in full', async () => {
  const db = createSupabaseDatabase(project.clientFor(ANI));
  const transactions = Array.from({ length: 1500 }, (_, i) => ({ ...FULL.transactions[0], id: `t${i}` }));
  await db.importBackup({ ...EMPTY, transactions });
  expect((await db.fetchAll()).transactions).toHaveLength(1500);
});

it('can be set up twice without losing data', async () => {
  const db = createSupabaseDatabase(project.clientFor(ANI));
  await db.importBackup(FULL);
  await project.pg.exec(project.schema);
  expect(await db.fetchAll()).toEqual(FULL);
});

it('keeps changes queued when the project is unavailable', async () => {
  const down = {
    from: () => ({
      upsert: async () => ({ data: null, error: { message: 'Service unavailable' }, status: 503 })
    })
  } as unknown as SupabaseClient;
  const error = await createSupabaseDatabase(down).apply(add('account', FULL.accounts[0])).catch((e) => e);
  expect(error).toBeInstanceOf(Error);
  expect(error).not.toBeInstanceOf(RejectionError);
  expect(error).not.toBeInstanceOf(SignedOutError);
});

it('recognises keys that must not be used in a browser', () => {
  const jwt = (role: string) => `x.${btoa(JSON.stringify({ role }))}.x`;
  expect(isSecretKey('sb_secret_abc')).toBe(true);
  expect(isSecretKey(jwt('service_role'))).toBe(true);
  expect(isSecretKey(jwt('anon'))).toBe(false);
  expect(isSecretKey('sb_publishable_abc')).toBe(false);
});
