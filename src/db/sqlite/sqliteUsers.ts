import type { Database as SqliteDb } from '@sqlite.org/sqlite-wasm';
import type { Credentials } from '../accounts';

/** The accounts on this device. Each one's data is in a file of its own. */
export class SqliteUsers {
  constructor(private db: SqliteDb) {
    db.exec(`CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, passwordKey TEXT NOT NULL,
      createdAt TEXT NOT NULL
    )`);
  }

  register({ email, key }: Credentials): string {
    if (this.db.selectValue('SELECT 1 FROM users WHERE email = ?', [email])) {
      throw new Error('EMAIL_TAKEN');
    }
    const id = crypto.randomUUID();
    this.db.exec('INSERT INTO users VALUES (?, ?, ?, ?)', {
      bind: [id, email, key, new Date().toISOString()]
    });
    return id;
  }

  logIn({ email, key }: Credentials): string {
    const id = this.db.selectValue('SELECT id FROM users WHERE email = ? AND passwordKey = ?', [
      email,
      key
    ]);
    if (!id) throw new Error('WRONG_LOGIN');
    return String(id);
  }
}
