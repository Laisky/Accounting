import { useRouteQuery, withBook } from '@/lib/routeQuery';
import { useNavigate, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useBook } from '@/contexts/BookContext';
import { AccountSettingsSheet } from '@/features/mobile/AccountSettingsSheet';
import { AccountTransactionsView } from '@/features/mobile/AccountTransactionsView';
import { useAccountBalancesQuery, useAccountsQuery } from '@/hooks/useAccounts';
import { useAccountEditorRoute } from '@/hooks/useAccountEditorRoute';
import { useBookSubjectsQuery } from '@/hooks/useBookSubjects';
import { useCategoriesQuery } from '@/hooks/useCategories';
import { useQuery } from '@tanstack/react-query';
import { accountHistoryKey, fetchAccountHistory } from '@/lib/api/accountHistory';
import { enabledAccountCurrencies } from '@/lib/accountCurrencies';

// AccountTransactionsRoute resolves the routed account and its entries through the shared cache.
function AccountTransactionsRoute() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const params = useParams();
  const accountId = params.accountId ?? null;
  const { selectedBook, books } = useBook();
  const { editingId, openEditor, closeEditor } = useAccountEditorRoute(selectedBook?.id);
  const { params: queryParams, patch } = useRouteQuery();
  const accounts = useAccountsQuery().data ?? [];
  const account = accounts.find((item) => item.id === accountId);
  const historyBook = queryParams.has('book')
    ? selectedBook
    : books.find((book) => account?.sharedBookIds?.includes(book.id));
  const balances = useAccountBalancesQuery().data?.filter((item) => item.accountId === accountId) ?? [];
  const categories = useCategoriesQuery(historyBook?.id).data ?? [];
  const subjects = useBookSubjectsQuery(historyBook?.id).data ?? [];
  const requestedCurrency = queryParams.get('currency') ?? '';
  const currency = enabledAccountCurrencies(account).includes(requestedCurrency)
    ? requestedCurrency
    : (account?.currency ?? '');
  const requestedPage = Number(queryParams.get('historyMonthPage') ?? 1);
  const monthPage = Number.isInteger(requestedPage) && requestedPage >= 1 && requestedPage <= 10000 ? requestedPage : 1;
  const history = useQuery({
    enabled: Boolean(historyBook?.id && account?.id && currency),
    queryKey: accountHistoryKey(historyBook?.id ?? '', account?.id ?? '', currency, monthPage, '', 1),
    queryFn: ({ signal }) =>
      fetchAccountHistory(historyBook?.id ?? '', account?.id ?? '', currency, monthPage, '', 1, signal),
  });

  return (
    <>
      <AccountTransactionsView
        key={(selectedBook?.id ?? '') + (account?.id ?? '') + currency + monthPage}
        account={account}
        accounts={accounts}
        balances={balances}
        categories={categories}
        entries={[]}
        history={history.data}
        bookId={historyBook?.id}
        historyRestricted={Boolean(account && !historyBook)}
        historyMonthPage={monthPage}
        onHistoryMonthPageChange={(page) => patch({ historyMonthPage: String(page) })}
        error={history.isError ? t('mobile.accountDetail.error') : undefined}
        isLoading={history.isLoading}
        subjects={subjects}
        onEditAccount={account ? () => openEditor(account.id) : undefined}
        routeCurrency={queryParams.get('currency') ?? ''}
        onCurrencyChange={(currency) => patch({ currency, historyMonthPage: null, book: selectedBook?.id ?? null })}
        onOpenEntry={(entryId) => navigate(withBook(`/entries/${encodeURIComponent(entryId)}`, historyBook?.id))}
      />
      {account && account.id === editingId ? (
        <AccountSettingsSheet key={account.id} account={account} onClose={closeEditor} />
      ) : null}
    </>
  );
}

export default AccountTransactionsRoute;
