import { describe, expect, it } from 'vitest';
import { localInputTimestamp, utcTimestamp } from './timestamp';

describe('UTC RFC 3339 timestamps', () => {
  it.each([
    ['2026-12-29T09:20:33Z', '2026-12-29T09:20:33Z'],
    ['2026-12-29T09:20:33.123456789+05:30', '2026-12-29T03:50:33.123456789Z'],
    ['2026-12-29T23:59:59.001-05:00', '2026-12-30T04:59:59.001Z'],
    ['2026-01-01T01:00:00.010+02:00', '2025-12-31T23:00:00.010Z'],
    ['2026-12-29t09:20:33z', '2026-12-29T09:20:33Z'],
  ])('preserves precision and offsets for %s', (input, expected) => {
    expect(utcTimestamp(input)).toBe(expected);
  });
  it.each([
    '2026-12-29',
    '2026-12',
    '2026-12-29T10:00:00',
    '2026-02-30T10:00:00Z',
    '2026-12-29T25:00:00Z',
    '2026-12-29T10:00:00+25:00',
    'not a timestamp',
  ])('does not invent an instant for %s', (value) => {
    expect(utcTimestamp(value)).toBeUndefined();
  });
  it('shows the actual local-input interpretation without inventing an instant for invalid input', () => {
    const local = '2026-12-29T12:03';
    expect(localInputTimestamp(local)).toBe(new Date(local).toISOString());
    expect(localInputTimestamp('')).toBeUndefined();
    expect(localInputTimestamp('2026-12-29')).toBeUndefined();
  });
});
