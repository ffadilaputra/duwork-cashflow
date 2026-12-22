import { beforeEach, expect, it, vi } from 'vitest';
import {
  clearConnection,
  getConnection,
  isValidAppsScriptUrl,
  setConnection,
  supabaseOrigin
} from './connection';

beforeEach(() => {
  localStorage.clear();
  // Vitest loads the real .env.
  vi.stubEnv('VITE_SUPABASE_URL', '');
  vi.stubEnv('VITE_SUPABASE_KEY', '');
});

it('remembers and forgets the chosen database', () => {
  expect(getConnection()).toBeNull();
  setConnection({ kind: 'sqlite' });
  expect(getConnection()).toEqual({ kind: 'sqlite' });
  clearConnection();
  expect(getConnection()).toBeNull();
});

it('uses the project from .env unless this device chose another database', () => {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://abc.supabase.co');
  expect(getConnection()).toBeNull();
  vi.stubEnv('VITE_SUPABASE_KEY', 'sb_publishable_x');
  const builtIn = { kind: 'supabase', url: 'https://abc.supabase.co', key: 'sb_publishable_x' };
  expect(getConnection()).toEqual(builtIn);
  setConnection({ kind: 'sqlite' });
  expect(getConnection()).toEqual({ kind: 'sqlite' });
  clearConnection();
  expect(getConnection()).toEqual(builtIn);
});

it.each(['{broken', '"text"', '{"kind":"oracle"}', '{}'])('ignores damaged storage: %s', (raw) => {
  localStorage.setItem('cashflow:connection', raw);
  expect(getConnection()).toBeNull();
});

it('accepts only Apps Script web app addresses', () => {
  expect(isValidAppsScriptUrl('https://script.google.com/macros/s/abc/exec')).toBe(true);
  expect(isValidAppsScriptUrl('https://script.google.com/macros/s/abc/dev')).toBe(false);
  expect(isValidAppsScriptUrl('http://script.google.com/macros/s/abc/exec')).toBe(false);
});

it('accepts https projects, and http only on this computer', () => {
  expect(supabaseOrigin('https://abc.supabase.co/rest/v1/')).toBe('https://abc.supabase.co');
  expect(supabaseOrigin('http://localhost:54321')).toBe('http://localhost:54321');
  expect(supabaseOrigin('http://abc.supabase.co')).toBeNull();
  expect(supabaseOrigin('abc')).toBeNull();
});
