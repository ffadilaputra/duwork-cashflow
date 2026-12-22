import { useState, type FormEvent } from 'react';
import { startSession } from '../config/account';
import { getConnection, type Connection } from '../config/connection';
import { authenticate } from '../db/accounts';
import { useI18n } from '../i18n/context';
import type { TranslationKey } from '../i18n/translations';
import LanguageSwitch from './LanguageSwitch';
import './ConnectScreen.css';

type Mode = 'login' | 'signup' | 'forgot' | 'newPassword';

const DATABASE: Record<Connection['kind'], TranslationKey> = {
  sqlite: 'dbSqlite',
  sheet: 'dbSheet',
  supabase: 'dbSupabase'
};

const SUBMIT: Record<Mode, TranslationKey> = {
  login: 'loginBtn',
  signup: 'signUpBtn',
  forgot: 'sendResetBtn',
  newPassword: 'savePasswordBtn'
};

interface Props {
  initialMode?: Mode;
  onChangeDatabase?: () => void;
}

/** Accounts are inside the database chosen on the connect screen. */
export default function LoginScreen({ initialMode = 'login', onChangeDatabase }: Props) {
  const { t } = useI18n();
  const [connection] = useState(getConnection);
  const [mode, setMode] = useState(initialMode);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (!connection) return null;
  const { kind } = connection;

  function changeMode(next: Mode) {
    setMode(next);
    setError(null);
    setNotice(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email') ?? '').trim();
    const password = String(form.get('password') ?? '');
    setError(null);
    setNotice(null);
    setChecking(true);
    try {
      if (mode === 'login' || mode === 'signup') {
        const action = mode === 'login' ? 'logIn' : 'register';
        const account = await authenticate(connection!, action, email, password);
        if (account) startSession(account);
        else setNotice(t('confirmEmailSent'));
      } else if (connection!.kind === 'supabase') {
        // The other two databases cannot send email.
        const supabase = await import('../db/supabase/supabaseDatabase');
        if (mode === 'forgot') {
          await supabase.sendResetEmail(connection!, email);
          setNotice(t('resetSent'));
        } else {
          await supabase.setNewPassword(connection!, password);
          changeMode('login');
          setNotice(t('passwordSaved'));
        }
      }
    } catch (err) {
      const { name, message } = err as Error;
      if (name === 'AlreadyOpenError') setError(t('errAlreadyOpen'));
      else setError(err instanceof TypeError ? t('errLoginNetwork') : message);
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="connect-screen">
      <div className="connect-card">
        <div className="lang-switch-row">
          <LanguageSwitch />
        </div>

        <h1>{t('appTitle')}</h1>
        <p className="connect-card__help">{t('accountIn', { database: t(DATABASE[kind]) })}</p>

        <form onSubmit={handleSubmit} className="connect-form">
          {mode !== 'newPassword' && (
            <label>
              {t('emailLabel')}
              <input name="email" type="email" autoComplete="username" required />
            </label>
          )}
          {mode !== 'forgot' && (
            <label>
              {t(mode === 'newPassword' ? 'newPasswordLabel' : 'passwordLabel')}
              <input
                name="password"
                type="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                minLength={mode === 'login' ? undefined : 8}
                required
              />
            </label>
          )}
          {mode === 'signup' && kind !== 'supabase' && (
            <p className="connect-card__help">
              {t(kind === 'sqlite' ? 'noResetSqlite' : 'noResetSheet')}
            </p>
          )}
          <button className="btn btn--primary" type="submit" disabled={checking}>
            {checking ? t('loadingGeneric') : t(SUBMIT[mode])}
          </button>
        </form>

        {error && (
          <p className="connect-card__error" role="alert">
            {error}
          </p>
        )}
        {notice && <p role="status">{notice}</p>}

        {mode === 'login' ? (
          <>
            <button
              className="btn btn--secondary"
              type="button"
              disabled={checking}
              onClick={() => changeMode('signup')}
            >
              {t('toSignUp')}
            </button>
            {kind === 'supabase' && (
              <button
                className="btn btn--secondary"
                type="button"
                disabled={checking}
                onClick={() => changeMode('forgot')}
              >
                {t('toForgot')}
              </button>
            )}
          </>
        ) : (
          <button
            className="btn btn--secondary"
            type="button"
            disabled={checking}
            onClick={() => changeMode('login')}
          >
            {t('toLogin')}
          </button>
        )}
        {onChangeDatabase && (
          <button
            className="btn btn--secondary"
            type="button"
            disabled={checking}
            onClick={onChangeDatabase}
          >
            {t('changeDbLabel')}
          </button>
        )}
      </div>
    </div>
  );
}
