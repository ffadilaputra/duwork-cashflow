import { beforeEach, expect, it, vi } from 'vitest';

beforeEach(() => localStorage.clear());

/** A fresh copy of the modules, as after the reload that follows a login. */
async function loadAs(id: string | null) {
  if (id) localStorage.setItem('cashflow:account', JSON.stringify({ id, email: `${id}@x.id` }));
  else localStorage.removeItem('cashflow:account');
  vi.resetModules();
  return {
    ...(await import('./account')),
    ...(await import('../offline/localCache'))
  };
}

it('keeps each account its own cache', async () => {
  const ani = await loadAs('ani');
  localStorage.setItem(ani.accountKey('transactions'), '[{"id":"t1"}]');

  const budi = await loadAs('budi');
  expect(budi.loadCachedSnapshot().transactions).toEqual([]);

  const aniAgain = await loadAs('ani');
  expect(aniAgain.loadCachedSnapshot().transactions).toHaveLength(1);
});

it('keeps writing under the old account until the page reloads', async () => {
  const ani = await loadAs('ani');
  localStorage.setItem('cashflow:account', '{"id":"budi","email":"b@x.id"}');
  expect(ani.accountKey('queue')).toBe('cashflow:ani:queue');
});

it.each(['{broken', '{}', '"text"', '{"id":""}'])('treats damaged storage as logged out: %s', async (raw) => {
  localStorage.setItem('cashflow:account', raw);
  vi.resetModules();
  expect((await import('./account')).account).toBeNull();
});
