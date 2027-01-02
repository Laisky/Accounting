import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createEntry,
  deleteEntry,
  fetchEntry,
  fetchBookMonthSummary,
  fetchBookSummary,
  fetchEntries,
  updateEntry,
  type Entry,
  type Account,
  type EntryUpdateInput,
} from '@/lib/api/ledger';
import type { components } from '@/lib/api/generated/schema';
import { queryKeys } from './queryKeys';

type EntryCreateRequest = components['schemas']['EntryCreateRequest'];

// invalidateEntryScopes refreshes every server view that a single entry change can move:
// the book's entries (all/recent/detail), the cross-book balance summary, and reports.
function invalidateEntryScopes(queryClient: ReturnType<typeof useQueryClient>, bookId: string, entry?: Entry) {
  if (entry) {
    const accounts = queryClient.getQueryData<Account[]>(queryKeys.accounts.list());
    if (
      accounts?.some(
        (account) =>
          [entry.accountId, entry.destinationAccountId].includes(account.id) &&
          !account.sharedBookIds?.includes(bookId),
      )
    )
      void queryClient.invalidateQueries({ queryKey: queryKeys.accounts.list() });
  }
  void queryClient.invalidateQueries({ queryKey: ['books', bookId, 'entries'] });
  void queryClient.invalidateQueries({ queryKey: ['books', bookId, 'categories', 'shortcuts'] });
  void queryClient.invalidateQueries({ queryKey: ['accounts', 'balances'] });
  void queryClient.invalidateQueries({ queryKey: queryKeys.ledger.summary() });
  void queryClient.invalidateQueries({ queryKey: ['reports'] });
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

export function useBookSummaryQuery(bookId: string | undefined) {
  return useQuery({
    enabled: Boolean(bookId),
    queryKey: [...queryKeys.entries.recent(bookId ?? 'none'), 'all-summary'],
    queryFn: ({ signal }) => fetchBookSummary(bookId ?? '', signal),
  });
}

// A direct entry route fetches only its own row, independently of Home feed pagination.
export function useEntryDetail(bookId: string | undefined, entryId: string | null) {
  const query = useQuery({
    enabled: Boolean(bookId && entryId),
    queryKey: queryKeys.entries.detail(bookId ?? 'none', entryId ?? ''),
    queryFn: ({ signal }) => fetchEntry(bookId ?? '', entryId ?? '', signal),
  });
  return { entry: query.data, isError: query.isError, isLoading: query.isLoading };
}

// Record's recent defaults must stay bounded regardless of Home's scroll history.
export function useRecordRecentEntriesQuery(bookId: string | undefined) {
  return useQuery({
    enabled: Boolean(bookId),
    queryKey: [...queryKeys.entries.recent(bookId ?? 'none', 20), 'record-preferences'],
    queryFn: async ({ signal }) => (await fetchEntries(bookId ?? '', 20, undefined, signal)).entries,
  });
}

// useCreateEntryMutation records an entry and refreshes entries, summary, and reports.
export function useCreateEntryMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ bookId, input }: { bookId: string; input: EntryCreateRequest }): Promise<Entry> =>
      createEntry(bookId, input),
    onSuccess: (entry, { bookId }) => invalidateEntryScopes(queryClient, bookId, entry),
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
    onSuccess: (entry, { bookId }) => invalidateEntryScopes(queryClient, bookId, entry),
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
