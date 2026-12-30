import { withBook } from '@/lib/routeQuery';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useBook } from '@/contexts/BookContext';
import { HomeView } from '@/features/mobile/HomeView';
import { useAccountsQuery, useLedgerSummaryQuery } from '@/hooks/useAccounts';
import { useBookSubjectsQuery } from '@/hooks/useBookSubjects';
import { useCategoriesQuery } from '@/hooks/useCategories';
import { useBookMonthSummaryQuery, useRecentEntriesQuery } from '@/hooks/useEntries';
import { convertCurrencyAmountCents } from '@/lib/money';
import { emptyLedgerSummary } from '@/lib/api/ledger';

// HomeRoute fetches the home transaction feed through hooks and renders the presentational HomeView.
function HomeRoute() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { selectedBook, displayCurrency, rateIndex } = useBook();
  const accounts = useAccountsQuery().data ?? [];
  const subjects = useBookSubjectsQuery(selectedBook?.id).data ?? [];
  const categories = useCategoriesQuery(selectedBook?.id).data ?? [];
  const summary = useLedgerSummaryQuery().data ?? emptyLedgerSummary;
  const feed = useRecentEntriesQuery(selectedBook?.id);
  const entries = feed.data?.entries ?? [];
  const month = useBookMonthSummaryQuery(selectedBook?.id);
  const monthlyExpense = month.data
    ? convertCurrencyAmountCents(month.data.netExpenseCents, month.data.currency, displayCurrency, rateIndex)
    : null;

  return (
    <HomeView
      accounts={accounts}
      bookName={selectedBook?.name ?? t('mobile.defaultBookName')}
      categories={categories}
      currencyCode={displayCurrency}
      entries={entries}
      monthlyExpense={monthlyExpense}
      feedLoading={feed.isPending && Boolean(selectedBook)}
      feedError={feed.isError}
      feedLoadingMore={feed.isFetching && !feed.isPending}
      feedHasMore={feed.hasNextPage}
      onLoadMore={() => {
        if (!feed.isFetching) void feed.fetchNextPage({ cancelRefetch: false });
      }}
      onRetry={() => {
        if (feed.isFetchNextPageError) void feed.fetchNextPage({ cancelRefetch: false });
        else void feed.refetch();
      }}
      onOpenEntry={(entryId) => navigate(withBook(`/entries/${encodeURIComponent(entryId)}`, selectedBook?.id))}
      onRecordEntry={() => navigate(withBook('/record', selectedBook?.id))}
      rateIndex={rateIndex}
      subjects={subjects}
      summary={summary}
    />
  );
}

export default HomeRoute;
