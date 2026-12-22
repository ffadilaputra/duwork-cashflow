import { endSession, type LoginAccount } from '../config/account';
import type { Connection } from '../config/connection';
import type { Database } from './types';

let current: { id: string; database: Promise<Database> } | null = null;

/** Proves the database is reachable and set up, before anyone logs in to it. */
export async function checkConnection(connection: Connection): Promise<void> {
  switch (connection.kind) {
    case 'sqlite':
      return (await import('./sqlite/client')).checkSqlite();
    case 'sheet':
      return (await import('./sheet/sheetDatabase')).checkSheet(connection);
    case 'supabase':
      return (await import('./supabase/supabaseDatabase')).checkSupabase(connection);
  }
}

// Loaded on demand: nobody needs the code for the two databases they skip.
async function create(connection: Connection, account: LoginAccount): Promise<Database> {
  switch (connection.kind) {
    case 'sqlite':
      return (await import('./sqlite/client')).openSqliteDatabase(account.id);
    case 'sheet':
      return (await import('./sheet/sheetDatabase')).createSheetDatabase(connection, {
        email: account.email,
        key: account.key ?? ''
      });
    case 'supabase': {
      const { createSupabaseDatabase, supabaseClient } = await import('./supabase/supabaseDatabase');
      return createSupabaseDatabase(supabaseClient(connection, account.email));
    }
  }
}

/** Opens the database once; later calls share it. A failed open can be retried. */
export function openDatabase(connection: Connection, account: LoginAccount): Promise<Database> {
  const id = JSON.stringify([connection, account.id]);
  if (current?.id !== id) {
    const opening = { id, database: create(connection, account) };
    current = opening;
    opening.database.catch(() => {
      if (current === opening) current = null;
    });
  }
  return current!.database;
}

export async function closeDatabase(): Promise<void> {
  const closing = current;
  current = null;
  try {
    await (await closing?.database)?.close();
  } catch {
    // Never opened, or already gone. Either way there is nothing left to close.
  }
}

export async function logOut(): Promise<void> {
  await closeDatabase();
  endSession();
}
