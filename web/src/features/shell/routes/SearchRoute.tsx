import { useRouteQuery, withBook } from '@/lib/routeQuery';
import { useLocation, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useBook } from '@/contexts/BookContext';
import { TransactionSearchView } from '@/features/mobile/TransactionSearchView';
import { useAccountsQuery } from '@/hooks/useAccounts';
import { useBookSubjectsQuery } from '@/hooks/useBookSubjects';
import { useCategoriesQuery } from '@/hooks/useCategories';
import { useQuery } from '@tanstack/react-query';
import { searchEntries } from '@/lib/api/ledger';
import { queryKeys } from '@/hooks/queryKeys';

// SearchRoute reads the URL query and searches the shared full-ledger cache for the book.
function SearchRoute() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const { params: searchParams, patch } = useRouteQuery();
  const query = searchParams.get('query') ?? '';
  const filters = {
    categoryId: searchParams.get('category_id') || undefined,
    subjectId: searchParams.get('subject_id') || undefined,
    merchant: searchParams.get('merchant') || undefined,
    tag: searchParams.get('tag') || undefined,
  };
  const hasFilter = Object.values(filters).some(Boolean);
  const { selectedBook } = useBook();
  const accounts = useAccountsQuery().data ?? [];
  const categories = useCategoriesQuery(selectedBook?.id).data ?? [];
  const subjectsQuery = useBookSubjectsQuery(selectedBook?.id);
  const page = Math.max(1, Number(searchParams.get('page')) || 1);
  const entriesQuery = useQuery({
    queryKey: queryKeys.entries.list(selectedBook?.id ?? 'none', { query, page, pageSize: 50, ...filters }),
    enabled: Boolean(selectedBook?.id && (query.trim() || hasFilter)),
    queryFn: ({ signal }) => searchEntries(selectedBook?.id ?? '', query, page, signal, undefined, filters),
  });

  // handleClose returns to the page that opened search, defaulting to home.
  function handleClose() {
    navigate(returnToPath(location.state) ?? withBook('/home', selectedBook?.id));
  }

  // handleQueryChange keeps the search text in the URL so results are shareable and refresh-safe.
  function handleQueryChange(next: string) {
    patch({ query: next || null, page: null, book: selectedBook?.id ?? null });
  }

  return (
    <TransactionSearchView
      key={(selectedBook?.id ?? 'none') + ':' + query + JSON.stringify(filters)}
      filterLabels={[
        filters.categoryId && (categories.find((c) => c.id === filters.categoryId)?.name || filters.categoryId),
        filters.subjectId && (subjectsQuery.data?.find((s) => s.id === filters.subjectId)?.name || filters.subjectId),
        filters.merchant,
        filters.tag,
      ].filter((name): name is string => Boolean(name))}
      onClearFilters={() => patch({ category_id: null, subject_id: null, merchant: null, tag: null, page: null })}
      hasPrevious={page > 1}
      onPrevious={() => patch({ page: page > 2 ? String(page - 1) : null })}
      hasMore={Boolean(entriesQuery.data && page * 50 < entriesQuery.data.total)}
      onMore={() => patch({ page: String(page + 1) })}
      accounts={accounts}
      categories={categories}
      entries={entriesQuery.data?.entries ?? []}
      error={entriesQuery.isError ? t('mobile.search.error') : ''}
      isLoading={entriesQuery.isFetching || subjectsQuery.isLoading}
      subjects={subjectsQuery.data ?? []}
      onClose={handleClose}
      onOpenEntry={(entryId) => navigate(withBook(`/entries/${encodeURIComponent(entryId)}`, selectedBook?.id))}
      onQueryChange={handleQueryChange}
      query={query}
    />
  );
}

// returnToPath extracts a safe non-search return path from router navigation state.
function returnToPath(state: unknown): string | null {
  if (!state || typeof state !== 'object' || !('returnTo' in state)) {
    return null;
  }
  const returnTo = (state as { returnTo?: unknown }).returnTo;
  return typeof returnTo === 'string' &&
    returnTo.startsWith('/') &&
    !returnTo.startsWith('//') &&
    !returnTo.startsWith('/search')
    ? returnTo
    : null;
}

export default SearchRoute;
