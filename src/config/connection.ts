// Which database this device uses. It is chosen before logging in, because the
// accounts are inside it.

export type Connection =
  | { kind: 'sqlite' }
  | { kind: 'sheet'; url: string; token?: string }
  /** `key` is the public key. */
  | { kind: 'supabase'; url: string; key: string };

const CONNECTION_KEY = 'cashflow:connection';

export function getSavedConnection(): Connection | null {
  try {
    const value = JSON.parse(localStorage.getItem(CONNECTION_KEY) ?? 'null') as Connection | null;
    return value && ['sqlite', 'sheet', 'supabase'].includes(value.kind) ? value : null;
  } catch {
    return null;
  }
}

/** The Supabase project built into the app from .env, if there is one. */
export function builtInConnection(): Extract<Connection, { kind: 'supabase' }> | null {
  const url = supabaseOrigin(import.meta.env.VITE_SUPABASE_URL ?? '');
  const key = import.meta.env.VITE_SUPABASE_KEY;
  return url && key ? { kind: 'supabase', url, key } : null;
}

/** A saved choice wins, so a device already using another database keeps its data. */
export function getConnection(): Connection | null {
  return getSavedConnection() ?? builtInConnection();
}

export function setConnection(connection: Connection): void {
  localStorage.setItem(CONNECTION_KEY, JSON.stringify(connection));
}

export function clearConnection(): void {
  localStorage.removeItem(CONNECTION_KEY);
}

/** Cheap client-side sanity check before we bother making a network request. */
export function isValidAppsScriptUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.origin === 'https://script.google.com' && parsed.pathname.endsWith('/exec');
  } catch {
    return false;
  }
}

/** The project's base address, or null. Plain http is only for a local project. */
export function supabaseOrigin(url: string): string | null {
  try {
    const { origin, protocol, hostname } = new URL(url);
    const local = hostname === 'localhost' || hostname === '127.0.0.1';
    return protocol === 'https:' || (protocol === 'http:' && local) ? origin : null;
  } catch {
    return null;
  }
}
