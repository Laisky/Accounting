import { useMemo } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { accountEntries } from '@/features/mobile/account-transaction-utils';
import {
  createEntry,
  deleteEntry,
  fetchAllEntries,
  fetchBookMonthSummary,
  fetchEntries,
  fetchPeriodEntries,
  updateEntry,
  type Entry,
  type EntryUpdateInput,
} from '@/lib/api/ledger';
import type { components } from '@/lib/api/generated/schema';
import { queryKeys } from './queryKeys';

type EntryCreateRequest = components['schemas']['EntryCreateRequest'];

// invalidateEntryScopes refreshes every server view that a single entry change can move:
// the book's entries (all/recent/detail), the cross-book balance summary, and reports.
function invalidateEntryScopes(queryClient: ReturnType<typeof useQueryClient>, bookId: string) {
  void queryClient.invalidateQueries({ queryKey: ['books', bookId, 'entries'] });
  void queryClient.invalidateQueries({ queryKey: ['books', bookId, 'categories', 'shortcuts'] });
  void queryClient.invalidateQueries({ queryKey: ['accounts', 'balances'] });
  void queryClient.invalidateQueries({ queryKey: queryKeys.ledger.summary() });
  void queryClient.invalidateQueries({ queryKey: ['reports'] });
}

// useAllEntriesQuery is the single canonical full-ledger query for a book. Search,
// account-detail, entry-detail, and reports all read from this one cache entry, so a
// book never triggers more than one full-ledger download.
export function useAllEntriesQuery(bookId: string | undefined, enabled = true) {
  return useQuery({
    enabled: Boolean(bookId) && enabled,
    queryFn: ({ signal }) => fetchAllEntries(bookId ?? '', signal),
    queryKey: queryKeys.entries.all(bookId ?? 'none'),
  });
}

// Report reads only the selected half-open period and cancels obsolete requests on period switches.
export function usePeriodEntriesQuery(bookId: string | undefined, from: string, before: string) {
  return useQuery({
    enabled: Boolean(bookId),
    queryKey: queryKeys.entries.period(bookId ?? 'none', from, before),
    queryFn: ({ signal }) => fetchPeriodEntries(bookId ?? '', from, before, signal),
    staleTime: 60_000,
  });
}

// Latest-period navigation needs at most one entry, not an infinite-feed observer.
export function useLatestEntryQuery(bookId: string | undefined) {
  return useQuery({
    enabled: Boolean(bookId),
    queryKey: [...queryKeys.entries.recent(bookId ?? 'none', 1), 'latest'],
    queryFn: async ({ signal }) => (await fetchEntries(bookId ?? '', 1, undefined, signal)).entries[0] ?? null,
    staleTime: 60_000,
  });
}

// useRecentEntriesQuery shares one incremental, newest-first feed between Home and entry tools.
export function useRecentEntriesQuery(bookId: string | undefined, pageSize = 20) {
  return useInfiniteQuery({
    enabled: Boolean(bookId),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => fetchEntries(bookId ?? '', pageSize, pageParam, signal),
    getNextPageParam: (page) => page.nextCursor || undefined,
    queryKey: queryKeys.entries.recent(bookId ?? 'none', pageSize),
    select: (data) => ({
      ...data,
      entries: [...new Map(data.pages.flatMap((page) => page.entries).map((entry) => [entry.id, entry])).values()],
    }),
  });
}

// Use a single month-wide summary rather than treating partially loaded rows as a budget.
export function useBookMonthSummaryQuery(bookId: string | undefined) {
  const now = new Date();
  const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10);
  const last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
  return useQuery({
    enabled: Boolean(bookId),
    queryKey: [...queryKeys.entries.recent(bookId ?? 'none'), 'month-summary', first],
    queryFn: ({ signal }) => fetchBookMonthSummary(bookId ?? '', first, last, signal),
  });
}

// useAccountEntries derives an account's entries from the shared full-ledger query.
export function useAccountEntries(bookId: string | undefined, accountId: string | null) {
  const query = useAllEntriesQuery(bookId, Boolean(accountId));
  const entries = useMemo(
    () => (accountId ? accountEntries(accountId, query.data ?? []) : []),
    [accountId, query.data],
  );

  return { entries, isError: query.isError, isLoading: query.isLoading };
}

// useEntryDetail resolves one entry from route-provided data or the shared full-ledger query.
export function useEntryDetail(bookId: string | undefined, entryId: string | null, initialEntry?: Entry) {
  const query = useAllEntriesQuery(bookId, Boolean(entryId) && !initialEntry);
  const resolved = useMemo(
    () => initialEntry ?? query.data?.find((entry) => entry.id === entryId),
    [entryId, initialEntry, query.data],
  );

  return { entry: resolved, isError: query.isError, isLoading: query.isLoading && !resolved };
}

// useCreateEntryMutation records an entry and refreshes entries, summary, and reports.
export function useCreateEntryMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ bookId, input }: { bookId: string; input: EntryCreateRequest }): Promise<Entry> =>
      createEntry(bookId, input),
    onSuccess: (_entry, { bookId }) => invalidateEntryScopes(queryClient, bookId),
  });
}

// useUpdateEntryMutation patches an entry and refreshes entries, summary, and reports.
export function useUpdateEntryMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      bookId,
      entryId,
      input,
    }: {
      bookId: string;
      entryId: string;
      input: EntryUpdateInput;
    }): Promise<Entry> => updateEntry(bookId, entryId, input),
    onSuccess: (_entry, { bookId }) => invalidateEntryScopes(queryClient, bookId),
  });
}

// useDeleteEntryMutation removes an entry and refreshes entries, summary, and reports.
export function useDeleteEntryMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ bookId, entryId }: { bookId: string; entryId: string }): Promise<void> =>
      deleteEntry(bookId, entryId),
    onSuccess: (_result, { bookId }) => invalidateEntryScopes(queryClient, bookId),
  });
}
