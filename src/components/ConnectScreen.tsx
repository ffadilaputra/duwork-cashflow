import { useState, type FormEvent } from 'react';
import {
  isValidAppsScriptUrl,
  setConnection,
  supabaseOrigin,
  type Connection
} from '../config/connection';
import { checkConnection } from '../db/open';
import { useI18n } from '../i18n/context';
import type { TranslationKey } from '../i18n/translations';
import LanguageSwitch from './LanguageSwitch';
import './ConnectScreen.css';

const KINDS: { kind: Connection['kind']; title: TranslationKey; help: TranslationKey }[] = [
  { kind: 'sqlite', title: 'dbSqlite', help: 'dbSqliteHelp' },
  { kind: 'sheet', title: 'dbSheet', help: 'dbSheetHelp' },
  { kind: 'supabase', title: 'dbSupabase', help: 'dbSupabaseHelp' }
];

const STEPS: Record<'sheet' | 'supabase', TranslationKey[]> = {
  sheet: ['helpStep1', 'helpStep2', 'helpStep3', 'helpStep4'],
  supabase: ['supabaseStep1', 'supabaseStep2', 'supabaseStep3', 'supabaseStep4']
};

export default function ConnectScreen({ onConnected }: { onConnected: () => void }) {
  const { t } = useI18n();
  const [kind, setKind] = useState<Connection['kind']>('sqlite');
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Turns the form into a connection, or throws a message for the user. */
  async function readConnection(form: FormData): Promise<Connection> {
    const field = (name: string) => String(form.get(name) ?? '').trim();
    if (kind === 'sqlite') return { kind };

    if (kind === 'sheet') {
      const url = field('url');
      if (!isValidAppsScriptUrl(url)) throw new Error(t('invalidUrlError'));
      return { kind, url, token: field('token') || undefined };
    }

    const { isSecretKey } = await import('../db/supabase/supabaseDatabase');
    const url = supabaseOrigin(field('url'));
    if (!url) throw new Error(t('supabaseUrlError'));
    const key = field('key');
    if (isSecretKey(key)) throw new Error(t('supabaseSecretKeyError'));
    return { kind, url, key };
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError(null);
    setChecking(true);
    try {
      const connection = await readConnection(form);
      await checkConnection(connection);
      if (kind === 'sqlite') await navigator.storage?.persist?.();
      setConnection(connection);
      onConnected();
    } catch (err) {
      const { name, message } = err as Error;
      if (name === 'AlreadyOpenError') setError(t('errAlreadyOpen'));
      else if (kind === 'sqlite') setError(t('errSqliteOpen', { reason: message }));
      else if (err instanceof TypeError) setError(t('errVerifyNetwork'));
      else setError(message);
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

        <form onSubmit={handleSubmit} className="connect-form">
          <fieldset className="connect-choices" disabled={checking}>
            <legend>{t('connectQuestion')}</legend>
            {KINDS.map((option) => (
              <label key={option.kind} className="connect-choice">
                <input
                  type="radio"
                  name="kind"
                  value={option.kind}
                  checked={kind === option.kind}
                  onChange={() => {
                    setKind(option.kind);
                    setError(null);
                  }}
                />
                <span>
                  <strong>{t(option.title)}</strong>
                  <small>{t(option.help)}</small>
                </span>
              </label>
            ))}
          </fieldset>

          {kind === 'sheet' && (
            <>
              <label key="sheet-url">
                {t('webAppUrlLabel')}
                <input
                  name="url"
                  type="url"
                  placeholder="https://script.google.com/macros/s/xxxxxxxx/exec"
                  required
                />
              </label>
              <label>
                {t('sheetTokenLabel')}
                <input name="token" type="password" autoComplete="off" />
              </label>
            </>
          )}

          {kind === 'supabase' && (
            <>
              <label key="supabase-url">
                {t('supabaseUrlLabel')}
                <input name="url" type="url" placeholder="https://xxxxxxxx.supabase.co" required />
              </label>
              <label>
                {t('supabaseKeyLabel')}
                <input name="key" autoComplete="off" autoCapitalize="none" spellCheck={false} required />
              </label>
            </>
          )}

          <button className="btn btn--primary" type="submit" disabled={checking}>
            {checking ? t('connecting') : t('connectBtn')}
          </button>
        </form>

        {error && (
          <p className="connect-card__error" role="alert">
            {error}
          </p>
        )}

        {kind !== 'sqlite' && (
          <details className="connect-card__help">
            <summary>{t('helpSummary')}</summary>
            <ol>
              {STEPS[kind].map((step) => (
                <li key={step}>{t(step, { origin: window.location.origin })}</li>
              ))}
            </ol>
          </details>
        )}
      </div>
    </div>
  );
}
