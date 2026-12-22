import { expect, it } from 'vitest';
import { todayISO } from './today';

it('uses the local calendar date, at both ends of the day', () => {
  expect(todayISO(new Date(2026, 0, 5, 0, 1))).toBe('2026-01-05');
  expect(todayISO(new Date(2026, 11, 31, 23, 59))).toBe('2026-12-31');
});
