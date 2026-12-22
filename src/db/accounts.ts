// Registering and logging in, inside whichever database was chosen.

import type { LoginAccount } from '../config/account';
import type { Connection } from '../config/connection';
import { getStoredLocale } from '../i18n/locale';
import { translate } from '../i18n/translate';
import type { TranslationKey } from '../i18n/translations';
import { passwordKey } from './passwordKey';

export type AccountAction = 'register' | 'logIn';

export interface Credentials {
  email: string;
  key: string;
}

/** What SQLite and Code.gs answer, in words for the user. */
const MESSAGES: Record<string, TranslationKey> = {
  WRONG_LOGIN: 'errWrongLogin',
  EMAIL_TAKEN: 'errEmailTaken'
};

/** Null when Supabase wants the address confirmed by email first. */
export async function authenticate(
  connection: Connection,
  action: AccountAction,
  typedEmail: string,
  password: string
): Promise<LoginAccount | null> {
  const email = typedEmail.trim().toLowerCase();
  if (connection.kind === 'supabase') {
    const supabase = await import('./supabase/supabaseDatabase');
    return supabase[action](connection, email, password);
  }

  const credentials = { email, key: await passwordKey(email, password) };
  try {
    if (connection.kind === 'sqlite') {
      const { sqliteAccount } = await import('./sqlite/client');
      return { id: await sqliteAccount(action, credentials), email };
    }
    const { sheetAccount } = await import('./sheet/sheetDatabase');
    return { id: await sheetAccount(connection, action, credentials), ...credentials };
  } catch (err) {
    const known = MESSAGES[(err as Error).message];
    throw known ? new Error(translate(getStoredLocale(), known)) : err;
  }
}
