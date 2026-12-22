// Who is logged in. Accounts belong to the chosen database. What this device
// saves is filed under their id, so people sharing a browser stay apart.

export interface LoginAccount {
  id: string;
  email: string;
  /** Google Sheets only: derived from the password and sent with each request. */
  key?: string;
}

export const ACCOUNT_KEY = 'cashflow:account';

function readAccount(): LoginAccount | null {
  try {
    const value = JSON.parse(localStorage.getItem(ACCOUNT_KEY) ?? 'null') as LoginAccount | null;
    return typeof value?.id === 'string' && value.id ? value : null;
  } catch {
    return null;
  }
}

/**
 * Read once per page load. If another tab changes account, this page must keep
 * writing under the old id until it reloads, never mix the two.
 */
export const account = readAccount();

export const accountKey = (name: string) => `cashflow:${account?.id}:${name}`;

// Both reload the page, which drops everything held in memory for the last account.
export function startSession(next: LoginAccount): void {
  localStorage.setItem(ACCOUNT_KEY, JSON.stringify(next));
  window.location.replace('/');
}

/** Keeps the cache and unsent changes for the next login. */
export function endSession(): void {
  localStorage.removeItem(ACCOUNT_KEY);
  window.location.replace('/login');
}
