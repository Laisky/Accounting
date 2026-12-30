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
import { useAccountEntries } from '@/hooks/useEntries';

// AccountTransactionsRoute resolves the routed account and its entries through the shared cache.
function AccountTransactionsRoute() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const params = useParams();
  const accountId = params.accountId ?? null;
  const { selectedBook } = useBook();
  const { editingId, openEditor, closeEditor } = useAccountEditorRoute(selectedBook?.id);
  const { params: queryParams, patch } = useRouteQuery();
  const account = useAccountsQuery().data?.find((item) => item.id === accountId);
  const balances = useAccountBalancesQuery().data?.filter((item) => item.accountId === accountId) ?? [];
  const categories = useCategoriesQuery(selectedBook?.id).data ?? [];
  const subjects = useBookSubjectsQuery(selectedBook?.id).data ?? [];
  const { entries, isError, isLoading } = useAccountEntries(selectedBook?.id, accountId);

  return (
    <>
      <AccountTransactionsView
        account={account}
        balances={balances}
        categories={categories}
        entries={entries}
        error={isError ? t('mobile.accountDetail.error') : undefined}
        isLoading={isLoading}
        subjects={subjects}
        onEditAccount={account && selectedBook?.role !== 'viewer' ? () => openEditor(account.id) : undefined}
        routeCurrency={queryParams.get('currency') ?? ''}
        onCurrencyChange={(currency) => patch({ currency, book: selectedBook?.id ?? null })}
        onOpenEntry={(entryId) => navigate(withBook(`/entries/${encodeURIComponent(entryId)}`, selectedBook?.id))}
      />
      {account && selectedBook?.role !== 'viewer' && account.id === editingId ? (
        <AccountSettingsSheet key={account.id} account={account} onClose={closeEditor} />
      ) : null}
    </>
  );
}

export default AccountTransactionsRoute;
