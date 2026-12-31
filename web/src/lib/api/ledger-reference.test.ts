import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fetchAccountGroups,
  fetchAccounts,
  fetchBookMembers,
  fetchBooks,
  fetchBookSubjects,
  fetchEntry,
} from './ledger';
import { apiRequest } from '@/lib/apiClient';
import { fetchAccountHistory } from './accountHistory';

vi.mock('@/lib/apiClient', () => ({ apiRequest: vi.fn() }));
const call = vi.mocked(apiRequest);

describe('bounded Accounting data access', () => {
  beforeEach(() => call.mockReset());
  it.each([
    ['books', (signal: AbortSignal) => fetchBooks(signal)],
    ['accounts/groups', (signal: AbortSignal) => fetchAccountGroups(signal)],
    ['accounts', (signal: AbortSignal) => fetchAccounts(signal)],
    ['books/book/members', (signal: AbortSignal) => fetchBookMembers('book', signal)],
    ['books/book/subjects', (signal: AbortSignal) => fetchBookSubjects('book', signal)],
  ])('pages complete small reference data for %s and consumes cancellation', async (_name, fetchReference) => {
    const signal = new AbortController().signal;
    call
      .mockResolvedValueOnce({ items: Array.from({ length: 50 }, (_, id) => ({ id })), total: 51 })
      .mockResolvedValueOnce({ items: [{ id: 50 }], total: 51 });
    expect(await fetchReference(signal)).toHaveLength(51);
    expect(call).toHaveBeenCalledTimes(2);
    expect(call.mock.calls[1]?.[0]).toContain('page=2');
    expect(call.mock.calls.every((args) => args[1]?.signal === signal)).toBe(true);
  });
  it('reads direct entry once regardless of ledger size', async () => {
    const signal = new AbortController().signal;
    call.mockResolvedValueOnce({ id: 'old-row' });
    expect(await fetchEntry('book', 'old-row', signal)).toEqual({ id: 'old-row' });
    expect(call).toHaveBeenCalledExactlyOnceWith('/api/v1/books/book/entries/old-row', { signal });
  });
  it('requests one bounded page from a 12000-transaction account projection', async () => {
    const signal = new AbortController().signal;
    call.mockResolvedValueOnce({ rowCount: 12000, rows: Array.from({ length: 50 }, (_, id) => ({ id })), chart: [] });
    expect((await fetchAccountHistory('book', 'chosen', 'USD', 1, '2026-07', 2, signal)).rows).toHaveLength(50);
    expect(call).toHaveBeenCalledTimes(1);
    expect(call.mock.calls[0]?.[0]).toContain('account_id=chosen&currency=USD&month_page=1&row_page=2&month=2026-07');
    expect(call.mock.calls[0]?.[1]?.signal).toBe(signal);
  });
  it('rejects a partial reference response instead of silently hiding metadata', async () => {
    call.mockResolvedValueOnce({ items: [], total: 1 });
    await expect(fetchBooks()).rejects.toThrow('Incomplete reference list');
  });
});
