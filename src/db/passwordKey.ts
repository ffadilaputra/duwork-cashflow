/**
 * A slow one-way key, so neither SQLite nor the sheet ever holds a password.
 * The email is the salt because it is known before the database is asked.
 */
export async function passwordKey(email: string, password: string): Promise<string> {
  const encoder = new TextEncoder();
  const secret = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, [
    'deriveBits'
  ]);
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: encoder.encode(`cashflow:${email}`),
      iterations: 600_000
    },
    secret,
    256
  );
  return Array.from(new Uint8Array(bits), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
