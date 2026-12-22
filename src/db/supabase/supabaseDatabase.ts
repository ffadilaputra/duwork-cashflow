// Talks to the user's own Supabase project, set up with supabase/schema.sql.
// Row-level security there is what keeps one user's rows from another.

import { createClient, type AuthError, type SupabaseClient } from '@supabase/supabase-js';
import type { LoginAccount } from '../../config/account';
import { getStoredLocale } from '../../i18n/locale';
import { translate } from '../../i18n/translate';
import type { QueueEntry } from '../../types';
import {
  assertAllowed,
  COLLECTION_KEYS,
  COLLECTION_OF,
  normalizeSnapshot,
  toPatch,
  toRow,
  type Row
} from '../rows';
import {
  RejectionError,
  SignedOutError,
  type CollectionKey,
  type Database,
  type ImportResult,
  type Snapshot
} from '../types';

interface Result<T> {
  data: T | null;
  error: { code?: string; message: string } | null;
  status: number;
}

/**
 * Only errors that are a verdict on the data itself count as a refusal: bad
 * values (class 22), broken constraints (23) and our own triggers (P0001).
 * Anything else - offline, paused project, rate limit, tables missing - keeps
 * the change queued.
 */
export function unwrap<T>({ data, error, status }: Result<T>): T {
  if (!error) return data as T;
  const code = error.code ?? '';
  if (status === 401) throw new SignedOutError(translate(getStoredLocale(), 'errSignedOut'));
  if (code === 'P0001' || /^2[23]...$/.test(code)) throw new RejectionError(error.message);
  if (code === 'PGRST202' || code === 'PGRST205') {
    throw new Error(translate(getStoredLocale(), 'errSupabaseSchema'));
  }
  throw new Error(error.message);
}

export function createSupabaseDatabase(client: SupabaseClient): Database {
  return {
    needsNetwork: true,

    async fetchAll(): Promise<Snapshot> {
      const raw = unwrap<Partial<Record<CollectionKey, unknown[]>>>(
        await client.rpc('cashflow_snapshot')
      );
      return normalizeSnapshot(raw);
    },

    async apply(entry: QueueEntry): Promise<void> {
      assertAllowed(entry);
      const key = COLLECTION_OF[entry.entity];
      const payload: Row = { ...entry.payload, id: entry.id };

      if (entry.type === 'delete') {
        unwrap(await client.from(key).delete().eq('id', entry.id));
        return;
      }
      if (entry.type === 'add' || key === 'debtInstalments') {
        const onConflict = key === 'debtInstalments' ? 'user_id,debtId,number' : 'user_id,id';
        unwrap(await client.from(key).upsert(toRow(key, payload), { onConflict }));
        return;
      }
      const patch = toPatch(key, payload);
      if (Object.keys(patch).length === 0) return;
      const updated = unwrap<unknown[]>(
        await client.from(key).update(patch).eq('id', entry.id).select('id')
      );
      if (updated.length === 0) throw new RejectionError('Row not found');
    },

    async importBackup(data: Snapshot): Promise<ImportResult> {
      const rows = Object.fromEntries(
        COLLECTION_KEYS.map((key) => [key, data[key].map((r) => toRow(key, r as unknown as Row))])
      );
      const added = unwrap<Record<CollectionKey, number>>(
        await client.rpc('cashflow_import', { data: rows })
      );
      return Object.fromEntries(
        COLLECTION_KEYS.map((key) => [
          key,
          { added: added[key], skipped: data[key].length - added[key] }
        ])
      ) as ImportResult;
    },

    async close() {
      // 'local' signs out this device only, and works offline.
      await client.auth.signOut({ scope: 'local' });
    }
  };
}

/** Keys that bypass row-level security and must never be put in a browser. */
export function isSecretKey(key: string): boolean {
  if (key.startsWith('sb_secret_')) return true;
  try {
    const body = key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return (JSON.parse(atob(body)) as { role?: string }).role === 'service_role';
  } catch {
    return false;
  }
}

interface Project {
  url: string;
  key: string;
}

let shared: { id: string; client: SupabaseClient } | null = null;

/** One client per login. Each keeps its session apart from other people's. */
export function supabaseClient({ url, key }: Project, email: string): SupabaseClient {
  const id = `${url} ${key} ${email}`;
  if (shared?.id !== id) {
    const options = { auth: { storageKey: `cashflow:supabase:${email}` } };
    shared = { id, client: createClient(url, key, options) };
  }
  return shared.client;
}

/** For requests made while nobody is logged in; its session is never saved. */
export function visitorClient({ url, key }: Project): SupabaseClient {
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export async function checkSupabase(project: Project): Promise<void> {
  const { error, status } = await visitorClient(project).rpc('cashflow_snapshot');
  // Being refused as a visitor is right: it shows schema.sql has been run.
  if (!error || error.code === '42501') return;
  if (status === 0) throw new Error(translate(getStoredLocale(), 'errVerifyNetwork'));
  if (error.code === 'PGRST202') throw new Error(translate(getStoredLocale(), 'errSupabaseSchema'));
  throw new Error(error.message);
}

function check(error: AuthError | null): void {
  if (!error) return;
  if (error.name === 'AuthRetryableFetchError') {
    throw new Error(translate(getStoredLocale(), 'errLoginNetwork'));
  }
  if (error.name === 'AuthSessionMissingError') {
    throw new Error(translate(getStoredLocale(), 'errResetLink'));
  }
  throw new Error(error.message);
}

export async function logIn(project: Project, email: string, password: string): Promise<LoginAccount> {
  const { data, error } = await supabaseClient(project, email).auth.signInWithPassword({
    email,
    password
  });
  check(error);
  return { id: data.user!.id, email };
}

/** Null when the address has to be confirmed by email first. */
export async function register(
  project: Project,
  email: string,
  password: string
): Promise<LoginAccount | null> {
  const { data, error } = await supabaseClient(project, email).auth.signUp({
    email,
    password,
    options: { emailRedirectTo: `${window.location.origin}/login` }
  });
  check(error);
  return data.session && { id: data.session.user.id, email };
}

export async function sendResetEmail(project: Project, email: string): Promise<void> {
  const { error } = await visitorClient(project).auth.resetPasswordForEmail(email, {
    redirectTo: `${window.location.origin}/reset-password`
  });
  check(error);
}

let resetClient: SupabaseClient | null = null;

/** Works only on the page the reset email opens; the link carries the session. */
export async function setNewPassword(project: Project, password: string): Promise<void> {
  // Reading the link uses it up, so a second try needs the same client.
  resetClient ??= visitorClient(project);
  const { error } = await resetClient.auth.updateUser({ password });
  check(error);
}
