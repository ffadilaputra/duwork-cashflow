import { useState, type FormEvent } from 'react';
import { account, startSession } from '../config/account';
import { getConnection } from '../config/connection';
import { authenticate } from '../db/accounts';
import { useI18n } from '../i18n/context';
import './ConnectScreen.css';

/**
 * Shown when the database no longer accepts this login. The email cannot be changed here:
 * changes still waiting on this device would go to the other person's data.
 */
export default function SignInPanel() {
  const { t } = useI18n();
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const connection = getConnection();
  const email = account?.email ?? '';
  if (!connection || !account) return null;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const password = String(new FormData(event.currentTarget).get('password') ?? '');
    setChecking(true);
    setError(null);
    try {
      const next = await authenticate(connection, 'logIn', email, password);
      // Reloads the page, which then sends the changes still waiting.
      if (next) startSession(next);
    } catch (err) {
      setError((err as Error).message);
      setChecking(false);
    }
  };

  return (
    <form className="connect-form" onSubmit={handleSubmit}>
      <label>
        {t('emailLabel')}
        <input type="email" autoComplete="username" value={email} readOnly />
      </label>
      <label>
        {t('passwordLabel')}
        <input name="password" type="password" autoComplete="current-password" required autoFocus />
      </label>
      {error && (
        <p className="connect-card__error" role="alert">
          {error}
        </p>
      )}
      <button className="btn btn--primary" type="submit" disabled={checking}>
        {checking ? t('connecting') : t('signInBtn')}
      </button>
    </form>
  );
}
