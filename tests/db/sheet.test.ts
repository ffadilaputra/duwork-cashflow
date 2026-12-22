import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadCode } from '../../google-apps-script/fakeSheets';
import { checkSheet, createSheetDatabase, sheetAccount } from '../../src/db/sheet/sheetDatabase';
import { RejectionError, SignedOutError } from '../../src/db/types';
import { FULL, add, runContract } from './contract';

const login = { email: 'ani@x.id', key: 'key-ani' };
const url = 'https://script.google.com/macros/s/abc/exec';

afterEach(() => vi.unstubAllGlobals());

/** Routes the adapter's requests into the real Code.gs over a fake sheet. */
function connectToScript() {
  const { api } = loadCode();
  vi.stubGlobal('fetch', async (_address: string, init?: RequestInit) => {
    const output = api.doPost({ postData: { contents: String(init?.body) } });
    return new Response(output.getContent());
  });
}

runContract(async () => {
  connectToScript();
  await sheetAccount({ url }, 'register', login);
  return createSheetDatabase({ url }, login);
});

describe('sheet connection', () => {
  const answer = (body: unknown) => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(body)));
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  };

  it('sends the token and login in the body, never in the address', async () => {
    const fetchMock = answer({ success: true, data: {} });
    const db = createSheetDatabase({ url, token: 'a b&c' }, login);
    await db.fetchAll();
    await db.apply(add('account', FULL.accounts[0]));

    for (const [address, init] of fetchMock.mock.calls) {
      expect(address).toBe(url);
      expect(JSON.parse(String(init?.body))).toMatchObject({ token: 'a b&c', login });
    }
  });

  it('refuses a sheet still running the finance-app script', async () => {
    answer({ success: true, data: null });
    await expect(checkSheet({ url })).rejects.toThrow('older script');
  });

  it('accepts the current script', async () => {
    connectToScript();
    await expect(checkSheet({ url })).resolves.toBeUndefined();
  });

  it('asks for the login again, keeping the change, when the password was reset', async () => {
    answer({ success: false, error: 'WRONG_LOGIN' });
    const db = createSheetDatabase({ url }, login);
    await expect(db.fetchAll()).rejects.toBeInstanceOf(SignedOutError);
    await expect(db.apply(add('account', FULL.accounts[0]))).rejects.toBeInstanceOf(SignedOutError);
  });

  it('keeps a change queued when the token is wrong or the request never lands', async () => {
    const entry = add('account', FULL.accounts[0]);
    answer({ success: false, error: 'Unauthorized' });
    const unauthorized = await createSheetDatabase({ url }, login).apply(entry).catch((e) => e);
    expect(unauthorized).toBeInstanceOf(Error);
    expect(unauthorized).not.toBeInstanceOf(RejectionError);

    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(createSheetDatabase({ url }, login).apply(entry)).rejects.toBeInstanceOf(TypeError);
  });
});
