import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fetchAccountEntries,
  fetchAccountGroups,
  fetchAccounts,
  fetchBookMembers,
  fetchBooks,
  fetchBookSubjects,
  fetchEntry,
} from './ledger';
import { apiRequest } from '@/lib/apiClient';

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
  it('loads only account-scoped history when 12000 synthetic book transactions exist', async () => {
    const ids = Array.from({ length: 12000 }, (_, id) => ({ id, accountId: id % 100 === 0 ? 'chosen' : 'other' }));
    const signal = new AbortController().signal;
    call.mockImplementation(async (url) => {
      const params = new URL(url, 'http://localhost').searchParams;
      const filtered = ids.filter((e) => e.accountId === params.get('account_id'));
      const page = Number(params.get('page'));
      const size = Number(params.get('page_size'));
      return { entries: filtered.slice((page - 1) * size, page * size), total: filtered.length };
    });
    expect(await fetchAccountEntries('book', 'chosen', signal)).toHaveLength(120);
    expect(call).toHaveBeenCalledTimes(2);
    expect(call.mock.calls.every((args) => args[0].includes('account_id=chosen') && args[1]?.signal === signal)).toBe(
      true,
    );
  });
  it('rejects a partial reference response instead of silently hiding metadata', async () => {
    call.mockResolvedValueOnce({ items: [], total: 1 });
    await expect(fetchBooks()).rejects.toThrow('Incomplete reference list');
  });
});
