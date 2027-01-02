import { useScopedWarning } from '@/contexts/NoticeContext';
import { withBook } from '@/lib/routeQuery';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useBook } from '@/contexts/BookContext';
import { HomeView } from '@/features/mobile/HomeView';
import { useAccountsQuery } from '@/hooks/useAccounts';
import { useBookSubjectsQuery } from '@/hooks/useBookSubjects';
import { useCategoriesQuery } from '@/hooks/useCategories';
import { useBookMonthSummaryQuery, useBookSummaryQuery, useRecentEntriesQuery } from '@/hooks/useEntries';
import { convertCurrencyAmountCents, sumNativeAmounts } from '@/lib/money';
import { emptyLedgerSummary } from '@/lib/api/ledger';

// HomeRoute fetches the home transaction feed through hooks and renders the presentational HomeView.
function HomeRoute() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { selectedBook, displayCurrency, bookCurrency, rateIndex, displayRateIndex, fxSnapshot } = useBook();
  const accounts = useAccountsQuery().data ?? [];
  const subjects = useBookSubjectsQuery(selectedBook?.id).data ?? [];
  const categories = useCategoriesQuery(selectedBook?.id).data ?? [];
  const summaryQuery = useBookSummaryQuery(selectedBook?.id);
  const scopedSummary = summaryQuery.data;
  const summary = scopedSummary ?? emptyLedgerSummary;
  const summaryBalance = scopedSummary?.nativeAmounts
    ? sumNativeAmounts(
        scopedSummary.nativeAmounts.map((row) => ({
          ...row,
          amountCents: ['expense', 'lend'].includes(row.type) ? -row.amountCents : row.amountCents,
        })),
        displayCurrency,
        displayRateIndex,
      )
    : scopedSummary
      ? convertCurrencyAmountCents(
          scopedSummary.balanceCents,
          scopedSummary.currency,
          displayCurrency,
          displayRateIndex,
        )
      : null;
  useScopedWarning(
    JSON.stringify([selectedBook?.id, 'home']) + ':unvalued',
    selectedBook && summaryQuery.isSuccess ? summary.unknownValuationCount : undefined,
    t('reports.unvaluedTransfers', { value: summary.unknownValuationCount }),
    selectedBook?.name ?? '',
  );
  const feed = useRecentEntriesQuery(selectedBook?.id);
  const entries = feed.data?.entries ?? [];
  const month = useBookMonthSummaryQuery(selectedBook?.id);
  const nativeAmounts = month.data?.nativeAmounts;
  const monthlyExpense = nativeAmounts
    ? sumNativeAmounts(
        nativeAmounts
          .filter((row) => ['expense', 'lend', 'refund'].includes(row.type))
          .map((row) => ({ ...row, amountCents: row.type === 'refund' ? -row.amountCents : row.amountCents })),
        displayCurrency,
        displayRateIndex,
      )
    : month.data
      ? convertCurrencyAmountCents(month.data.netExpenseCents, month.data.currency, displayCurrency, displayRateIndex)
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
      displayRateIndex={displayRateIndex}
      bookCurrency={bookCurrency}
      fxSnapshot={fxSnapshot}
      subjects={subjects}
      summary={summary}
      summaryBalance={summaryBalance}
    />
  );
}

export default HomeRoute;
