import { FxDisplayNotice } from '@/components/FxDisplayNotice';
import { SearchSelect } from '@/components/ui/SearchSelect';
import { ChevronDown, CreditCard, Globe2, Landmark, Pencil, PiggyBank, TrendingUp } from 'lucide-react';
import { type FormEvent, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { normalizeImeNumber, useImeInput } from '@/hooks/useImeInput';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router';
import { enabledAccountCurrencies } from '@/lib/accountCurrencies';
import { useBook } from '@/contexts/BookContext';
import { useNotice } from '@/contexts/NoticeContext';
import {
  useAccountGroupsQuery,
  useAccountsQuery,
  useAccountBalancesQuery,
  useCreateAccountGroupMutation,
  useCreateAccountMutation,
  useUpdateAccountGroupMutation,
} from '@/hooks/useAccounts';
import { useCreateBookMutation, useUpdateBookMutation } from '@/hooks/useBooks';
import { usePrepareStarterAccount } from '@/hooks/usePrepareStarterAccount';
import { useAccountEditorRoute } from '@/hooks/useAccountEditorRoute';
import { withBook } from '@/lib/routeQuery';
import { type Account, type AccountGroup, type BookListItem } from '@/lib/api/ledger';
import { formatMoney, supportedCurrencies, type RateIndex } from '@/lib/money';
import { CreateBookForm, BookMembersView } from './BookManagement';
import { BookSubjectsView } from './BookSubjectsView';
import { summarizeAccountBalances, type BalanceSummary, type NativeBalance } from './account-balance-summary';
import { AccountSettingsSheet, CurrencyChoices } from './AccountSettingsSheet';
import './accounts.css';

export type AccountCreateInput = {
  name: string;
  type: string;
  currency: string;
  currencies: string[];
  openingBalanceCents: number;
};

type BalancedAccount = Account & {
  nativeBalances: NativeBalance[];
  displayName: string;
  isUnassigned: boolean;
};

type AccountSection = {
  id: string;
  label: string;
  count: number;
  summary: BalanceSummary;
  expanded: boolean;
  accounts: BalancedAccount[];
};

// AccountsView owns the account management tab, fetching book and account data through hooks
// and running create/update mutations that invalidate the shared Query cache.
export function AccountsView() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const location = useLocation();
  const section =
    params.get('section') === 'ledgers'
      ? 'ledgers'
      : params.get('section') === 'ledger'
        ? 'ledger'
        : params.get('section') === 'members'
          ? 'members'
          : params.get('section') === 'subjects'
            ? 'subjects'
            : 'accounts';
  const {
    books,
    selectedBook,
    selectedBookId,
    setSelectedBookId,
    bookCurrency,
    displayCurrency,
    displayRateIndex: rateIndex,
    fxSnapshot,
  } = useBook();
  const ledgerOnly = params.get('accountScope') === 'ledger' && Boolean(selectedBook);
  const { notifyError, notifyStatus } = useNotice();
  const accountsQuery = useAccountsQuery();
  const balanceQuery = useAccountBalancesQuery();
  const groupsQuery = useAccountGroupsQuery();
  const rawGroups = groupsQuery.data;
  const accounts = useMemo(() => {
    const balances = new Map(
      balanceQuery.data?.map((balance) => [accountBalanceKey(balance.accountId, balance.currency), balance]),
    );
    return (accountsQuery.data ?? [])
      .filter((account) => !ledgerOnly || !selectedBook || account.sharedBookIds?.includes(selectedBook.id))
      .map((account) => {
        const placeholder = rawGroups?.some(
          (group) => group.id === account.groupId && group.name === 'Wacai unresolved accounts',
        )
          ? /^Wacai Unspecified (source|destination) \([A-Z]{3}\)$/.exec(account.name)
          : null;
        return {
          ...account,
          isUnassigned: Boolean(placeholder),
          displayName: placeholder
            ? t(
                placeholder[1] === 'destination'
                  ? 'mobile.accounts.unassignedDestinationAccount'
                  : 'mobile.accounts.unassignedAccount',
                { currency: account.currency },
              )
            : account.name,
          nativeBalances: enabledAccountCurrencies(account).map((currency) => {
            const balance = balances.get(accountBalanceKey(account.id, currency));
            return {
              currency,
              unresolvedLegs: balance?.unresolvedLegs,
              balanceCents: Number.isSafeInteger(balance?.knownBalanceCents) ? balance?.knownBalanceCents : undefined,
            };
          }),
        };
      });
  }, [accountsQuery.data, selectedBook, ledgerOnly, balanceQuery.data, rawGroups, t]);
  const groups = rawGroups ?? [];
  const createBook = useCreateBookMutation();
  const createGroup = useCreateAccountGroupMutation();
  const createAccountMutation = useCreateAccountMutation();
  const updateGroup = useUpdateAccountGroupMutation();
  const updateBookMutation = useUpdateBookMutation();
  const starter = usePrepareStarterAccount();
  const bookCurrencyCode = bookCurrency;
  const displayCurrencyCode = displayCurrency;
  const isBusy =
    createBook.isPending ||
    createGroup.isPending ||
    createAccountMutation.isPending ||
    updateGroup.isPending ||
    updateBookMutation.isPending ||
    starter.isPending;

  const [accountName, setAccountName] = useState('');
  const [accountType, setAccountType] = useState('cash');
  const [accountCurrency, setAccountCurrency] = useState(bookCurrency);
  const [openingBalance, setOpeningBalance] = useState('');
  const [extraCurrencies, setExtraCurrencies] = useState<string[]>([]);
  const { editingId, openEditor, closeEditor } = useAccountEditorRoute(selectedBookId);
  const editing = accountsQuery.data?.find((account) => account.id === editingId);
  const [expandedSectionIds, setExpandedSectionIds] = useState<ReadonlySet<string>>(() => new Set(['cash']));
  const primaryGroup = groups[0];

  // onOpenAccount navigates to an account's transaction detail route.
  function onOpenAccount(accountId: string) {
    const account = accounts.find((item) => item.id === accountId);
    const book =
      selectedBook && account?.sharedBookIds?.includes(selectedBook.id)
        ? selectedBook
        : books.find((item) => account?.sharedBookIds?.includes(item.id));
    navigate(withBook(`/accounts/${encodeURIComponent(accountId)}/transactions`, book?.id));
  }

  // onPrepareAccount bootstraps a starter book, group, and cash account for an empty ledger.
  function onPrepareAccount() {
    void starter.prepare();
  }

  // onCreateAccount creates the account, seeding a book and group when the ledger is empty.
  async function onCreateAccount(input: AccountCreateInput) {
    try {
      const book = selectedBook;
      const group = groups[0] ?? (await createGroup.mutateAsync('Everyday'));
      await createAccountMutation.mutateAsync({
        groupId: group.id,
        name: input.name,
        type: input.type,
        currency: input.currency,
        currencies: input.currencies,
        sharedBookIds: book && book.role !== 'viewer' ? [book.id] : [],
        openingBalanceCents: input.openingBalanceCents,
      });
      if (book) setSelectedBookId(book.id);
      notifyStatus(t('mobile.status.accountCreated'));
    } catch (error) {
      notifyError(t('mobile.error.accountCreateFailed'));
      throw error;
    }
  }

  // onUpdateAccountGroupName renames the primary account group.
  async function onUpdateAccountGroupName(groupId: string, name: string) {
    try {
      await updateGroup.mutateAsync({ groupId, input: { name } });
      notifyStatus(t('mobile.status.accountGroupUpdated'));
    } catch {
      notifyError(t('mobile.error.accountGroupUpdateFailed'));
    }
  }

  // onUpdateBookName renames the selected book.
  async function onUpdateBookName(name: string) {
    if (!selectedBook) {
      return;
    }
    try {
      await updateBookMutation.mutateAsync({ bookId: selectedBook.id, input: { name } });
      notifyStatus(t('mobile.status.bookUpdated'));
    } catch {
      notifyError(t('mobile.error.bookUpdateFailed'));
    }
  }

  // onUpdateBookCurrency changes the selected book's reporting currency.
  async function onUpdateBookCurrency(currency: string) {
    if (!selectedBook) {
      return;
    }
    try {
      await updateBookMutation.mutateAsync({ bookId: selectedBook.id, input: { reportingCurrency: currency } });
      notifyStatus(t('mobile.status.baseCurrencyUpdated'));
    } catch {
      notifyError(t('mobile.error.baseCurrencyFailed'));
    }
  }
  const sections = useMemo(
    () => buildAccountSections(accounts, expandedSectionIds, t, displayCurrencyCode, rateIndex),
    [accounts, displayCurrencyCode, expandedSectionIds, rateIndex, t],
  );
  const net = summarizeAccountBalances(
    accounts.flatMap((account) => account.nativeBalances),
    displayCurrencyCode,
    rateIndex,
  );
  const assets = summarizeAccountBalances(
    accounts.flatMap((account) => account.nativeBalances),
    displayCurrencyCode,
    rateIndex,
    'assets',
  );
  const liabilities = summarizeAccountBalances(
    accounts.flatMap((account) => account.nativeBalances),
    displayCurrencyCode,
    rateIndex,
    'liabilities',
  );
  const balanceLoading = accountsQuery.isLoading || balanceQuery.isLoading;
  const balanceError = accountsQuery.isError || balanceQuery.isError;
  const balancesReady = !balanceLoading && !balanceError;
  const openingBalanceInput = useImeInput(openingBalance, (raw) => setOpeningBalance(normalizeImeNumber(raw)));
  const normalizedName = accountName.trim();
  const canPrepare = selectedBook?.role !== 'viewer';
  const canCreateAccount = Boolean(normalizedName) && !isBusy;

  // handleCreateSubmit receives a form event, creates an account, and resets local fields after success.
  async function handleCreateSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canCreateAccount) {
      return;
    }

    try {
      await onCreateAccount({
        name: normalizedName,
        type: accountType,
        currency: accountCurrency,
        currencies: [accountCurrency, ...extraCurrencies.filter((code) => code !== accountCurrency)],
        openingBalanceCents: parseMajorAmountToCents(openingBalance),
      });
    } catch {
      return;
    }

    setAccountName('');
    setOpeningBalance('');
    setExtraCurrencies([]);
  }

  // handleToggleSection receives a section id and toggles that account section's row visibility.
  function handleToggleSection(sectionId: string) {
    setExpandedSectionIds((current) => {
      const next = new Set(current);
      if (next.has(sectionId)) {
        next.delete(sectionId);
      } else {
        next.add(sectionId);
      }

      return next;
    });
  }

  if (section === 'members' && location.hash === '#book-subjects')
    return <Navigate replace to={withBook('/accounts?section=subjects', params.get('book') ?? selectedBookId)} />;
  return (
    <section className="tabPanel accountPanel" aria-label={t('mobile.nav.accounts')}>
      <nav className="accountSubnav" aria-label={t('mobile.accounts.sectionNavigation')}>
        {(['accounts', 'ledgers'] as const).map((item) => (
          <Link
            key={item}
            to={withBook(item === 'accounts' ? '/accounts' : '/accounts?section=' + item, selectedBookId)}
            aria-current={section === item || (item === 'ledgers' && section !== 'accounts') ? 'page' : undefined}
          >
            {t('mobile.accounts.tabs.' + item)}
          </Link>
        ))}
      </nav>
      {section === 'accounts' ? (
        <>
          <section className="accountHero" aria-label={t('mobile.accounts.netAssets')}>
            <div>
              <span>{t('mobile.accounts.netAssets')}</span>
              <strong>
                {balanceLoading
                  ? t('mobile.accounts.balanceLoading')
                  : balanceError && net.native.length === 0
                    ? '—'
                    : formatBalanceSummary(net, displayCurrencyCode, t)}
              </strong>
            </div>
            <small>{t('mobile.accounts.balanceScope')}</small>
            {balanceError ? (
              <p className="accountBalanceNote" role="alert">
                {t('mobile.accounts.balanceLoadFailed')}{' '}
                <button
                  type="button"
                  onClick={() => {
                    void accountsQuery.refetch();
                    void balanceQuery.refetch();
                  }}
                >
                  {t('mobile.accounts.retryBalance')}
                </button>
              </p>
            ) : balancesReady && net.incomplete > 0 ? (
              <small className="accountBalanceNote">
                {t('mobile.accounts.balancePartial', { count: net.incomplete })}
              </small>
            ) : balancesReady && net.converted === undefined ? (
              <small className="accountBalanceNote">{t('mobile.accounts.balanceNativeOnly')}</small>
            ) : balancesReady &&
              net.native.some((amount) => amount.currency !== displayCurrencyCode && amount.cents !== 0) ? (
              <>
                <small className="accountBalanceNote">{t('mobile.accounts.balanceEstimated')}</small>
                <FxDisplayNotice
                  sourceCurrency={
                    net.native.find((amount) => amount.currency !== displayCurrencyCode && amount.cents !== 0)
                      ?.currency ?? displayCurrencyCode
                  }
                  targetCurrency={displayCurrencyCode}
                  snapshot={fxSnapshot}
                  available={net.converted !== undefined}
                />
              </>
            ) : null}
            <footer>
              <span>
                {t('mobile.accounts.totalAssets', {
                  amount: balancesReady ? formatBalanceSummary(assets, displayCurrencyCode, t) : '—',
                })}
              </span>
              <span>
                {t('mobile.accounts.totalLiabilities', {
                  amount: balancesReady ? formatBalanceSummary(liabilities, displayCurrencyCode, t) : '—',
                })}
              </span>
            </footer>
          </section>
          <div className="accountSectionList">
            <nav className="accountSubnav" aria-label={t('mobile.accounts.accountScope')}>
              <Link to={withBook('/accounts', selectedBookId)} aria-current={!ledgerOnly ? 'page' : undefined}>
                {t('mobile.accounts.myAccounts')}
              </Link>
              {selectedBook ? (
                <Link
                  to={withBook('/accounts?accountScope=ledger', selectedBook.id)}
                  aria-current={ledgerOnly ? 'page' : undefined}
                >
                  {t('mobile.accounts.currentLedgerAccounts')}
                </Link>
              ) : null}
            </nav>
            <div className="accountListHeader">
              <h2>{t(ledgerOnly ? 'mobile.accounts.heading' : 'mobile.accounts.myAccounts')}</h2>
              <button
                className="mobilePrimaryButton accountPrepareButton"
                data-empty={accounts.length === 0}
                type="button"
                disabled={isBusy || !canPrepare}
                onClick={onPrepareAccount}
              >
                {t('mobile.accounts.prepareAccount')}
              </button>
            </div>
            <div className="accountGroupList">
              {sections.map((section) => (
                <AccountSectionView
                  key={section.id}
                  currencyCode={displayCurrencyCode}
                  balanceLoading={balanceLoading}
                  balanceError={balanceError}
                  onOpenAccount={onOpenAccount}
                  onEditAccount={(account) => openEditor(account.id)}
                  onToggle={handleToggleSection}
                  section={section}
                />
              ))}
            </div>
          </div>
          <div className="accountPrimaryColumn">
            <form
              className="accountCreateForm"
              aria-label={t('mobile.accounts.createAccount')}
              onSubmit={handleCreateSubmit}
            >
              <h2 className="accountFormTitle">{t('mobile.accounts.createAccount')}</h2>
              <label>
                <span>{t('mobile.accounts.accountName')}</span>
                <input
                  value={accountName}
                  onChange={(event) => setAccountName(event.target.value)}
                  placeholder={t('mobile.accounts.accountNamePlaceholder')}
                  maxLength={80}
                />
              </label>
              <label>
                <span>{t('mobile.accounts.type')}</span>
                <SearchSelect
                  aria-label={t('mobile.accounts.type')}
                  value={accountType}
                  onChange={(event) => setAccountType(event.target.value)}
                >
                  <option value="cash">{t('mobile.accounts.types.cash')}</option>
                  <option value="credit_card">{t('mobile.accounts.types.creditCard')}</option>
                  <option value="savings">{t('mobile.accounts.types.savings')}</option>
                  <option value="loan">{t('mobile.accounts.types.loan')}</option>
                  <option value="payment_platform">{t('mobile.accounts.types.paymentPlatform')}</option>
                  <option value="investment">{t('mobile.accounts.types.investment')}</option>
                </SearchSelect>
              </label>
              <label>
                <span>{t('mobile.accounts.currency')}</span>
                <SearchSelect
                  aria-label={t('mobile.accounts.currency')}
                  value={accountCurrency}
                  onChange={(event) => setAccountCurrency(event.target.value)}
                >
                  {supportedCurrencies.map((currency) => (
                    <option key={currency} value={currency}>
                      {currency}
                    </option>
                  ))}
                </SearchSelect>
              </label>
              <CurrencyChoices
                defaultCurrency={accountCurrency}
                selected={extraCurrencies}
                onChange={setExtraCurrencies}
              />
              <label>
                <span>
                  {t('mobile.accounts.openingBalance')} ({accountCurrency})
                </span>
                <input
                  aria-label={t('mobile.accounts.openingBalance')}
                  inputMode="decimal"
                  {...openingBalanceInput}
                  placeholder="0.00"
                />
              </label>
              <button type="submit" disabled={!canCreateAccount}>
                {t('mobile.accounts.createAccount')}
              </button>
            </form>
            <AccountGroupSettingsView
              key={primaryGroup?.id ?? 'empty-account-group-settings'}
              group={primaryGroup}
              isBusy={isBusy}
              onUpdateAccountGroupName={onUpdateAccountGroupName}
            />
          </div>
          {editing ? <AccountSettingsSheet key={editing.id} account={editing} onClose={closeEditor} /> : null}
        </>
      ) : section === 'ledgers' ? (
        <div className="accountSettingsPane">
          <article className="accountControls ledgerManagementList">
            <h2 className="accountFormTitle">{t('mobile.accounts.tabs.ledgers')}</h2>
            {books.map((book) => (
              <Link className="entityLink" key={book.id} to={withBook('/accounts?section=ledger', book.id)}>
                {book.name} · {book.reportingCurrency}
              </Link>
            ))}
            {!books.length ? <p>{t('mobile.accounts.noBook')}</p> : null}
          </article>
          <CreateBookForm defaultCurrency={displayCurrencyCode} isBusy={isBusy} createBook={createBook} />
        </div>
      ) : !selectedBook ? (
        <p>{t('mobile.accounts.noBook')}</p>
      ) : (
        <div className="accountSettingsPane ledgerWorkspace">
          <header className="ledgerWorkspaceHeader">
            <Link className="entityLink" to={withBook('/accounts?section=ledgers', selectedBook.id)}>
              {t('mobile.accounts.backToLedgers')}
            </Link>
            <h2 className="accountFormTitle">{selectedBook.name}</h2>
            <nav className="accountSubnav ledgerWorkspaceTabs" aria-label={t('mobile.accounts.ledgerNavigation')}>
              {(['ledger', 'members', 'subjects'] as const).map((item) => (
                <Link
                  key={item}
                  to={withBook('/accounts?section=' + item, selectedBook.id)}
                  aria-current={section === item ? 'page' : undefined}
                >
                  {t(item === 'ledger' ? 'mobile.accounts.bookSettings' : 'mobile.accounts.tabs.' + item)}
                </Link>
              ))}
            </nav>
          </header>
          {section === 'ledger' ? (
            <BookSettingsView
              key={selectedBook?.id ?? 'empty-book-settings'}
              books={[selectedBook]}
              currencyCode={bookCurrencyCode}
              isBusy={isBusy}
              onUpdateBookCurrency={onUpdateBookCurrency}
              onUpdateBookName={onUpdateBookName}
              selectedBook={selectedBook}
              selectedBookId={selectedBookId}
              setSelectedBookId={setSelectedBookId}
            />
          ) : section === 'members' ? (
            <BookMembersView key={selectedBook?.id ?? 'no-book'} book={selectedBook} />
          ) : (
            <BookSubjectsView key={'subjects:' + (selectedBook?.id ?? 'none')} book={selectedBook} />
          )}
        </div>
      )}
    </section>
  );
}

function accountBalanceKey(accountId: string, currency: string) {
  return accountId + ':' + currency;
}

// AccountGroupSettingsView receives the primary group and returns an editable group settings form.
function AccountGroupSettingsView({
  group,
  isBusy,
  onUpdateAccountGroupName,
}: {
  group?: AccountGroup;
  isBusy: boolean;
  onUpdateAccountGroupName: (groupId: string, name: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [groupName, setGroupName] = useState(group?.name ?? '');
  const normalizedGroupName = groupName.trim();
  const canSaveGroupName =
    Boolean(group) && Boolean(normalizedGroupName) && normalizedGroupName !== group?.name && !isBusy;

  // handleGroupNameSubmit receives a form event, updates the group name, and keeps the draft normalized.
  async function handleGroupNameSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!group || !canSaveGroupName) {
      return;
    }

    await onUpdateAccountGroupName(group.id, normalizedGroupName);
    setGroupName(normalizedGroupName);
  }

  return (
    <form className="accountControls" aria-label={t('mobile.accounts.groupSettings')} onSubmit={handleGroupNameSubmit}>
      <h2 className="accountFormTitle">{t('mobile.accounts.groupSettings')}</h2>
      <label className="bookNameField">
        <span>{t('mobile.accounts.groupName')}</span>
        <input
          value={groupName}
          onChange={(event) => setGroupName(event.target.value)}
          maxLength={120}
          disabled={!group || isBusy}
        />
      </label>
      <button type="submit" disabled={!canSaveGroupName}>
        {t('mobile.accounts.saveGroup')}
      </button>
    </form>
  );
}

// BookSettingsView receives book controls and returns the editable selected-book settings form.
function BookSettingsView({
  books,
  currencyCode,
  isBusy,
  onUpdateBookCurrency,
  onUpdateBookName,
  selectedBook,
  selectedBookId,
  setSelectedBookId,
}: {
  books: BookListItem[];
  currencyCode: string;
  isBusy: boolean;
  onUpdateBookCurrency: (currency: string) => void;
  onUpdateBookName: (name: string) => Promise<void>;
  selectedBook?: BookListItem;
  selectedBookId: string;
  setSelectedBookId: (value: string) => void;
}) {
  const { t } = useTranslation();
  const [bookName, setBookName] = useState(selectedBook?.name ?? '');
  const normalizedBookName = bookName.trim();
  const canManage = selectedBook?.role === 'owner' || selectedBook?.role === 'administrator';
  const canSaveBookName =
    canManage && Boolean(normalizedBookName) && normalizedBookName !== selectedBook?.name && !isBusy;

  // handleBookNameSubmit receives a form event, updates the selected book name, and keeps the draft in sync.
  async function handleBookNameSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSaveBookName) {
      return;
    }

    await onUpdateBookName(normalizedBookName);
    setBookName(normalizedBookName);
  }

  return (
    <form className="accountControls" aria-label={t('mobile.accounts.bookSettings')} onSubmit={handleBookNameSubmit}>
      <h2 className="accountFormTitle">{t('mobile.accounts.bookSettings')}</h2>
      <label>
        <span>{t('mobile.accounts.book')}</span>
        <SearchSelect
          aria-label={t('mobile.accounts.book')}
          value={selectedBookId}
          onChange={(event) => setSelectedBookId(event.target.value)}
          disabled={!books.length}
        >
          {books.length ? (
            books.map((book) => (
              <option key={book.id} value={book.id}>
                {book.name}
              </option>
            ))
          ) : (
            <option>{t('mobile.accounts.noBook')}</option>
          )}
        </SearchSelect>
      </label>
      <label>
        <span>{t('mobile.accounts.baseCurrency')}</span>
        <SearchSelect
          aria-label={t('mobile.accounts.baseCurrency')}
          value={currencyCode}
          onChange={(event) => onUpdateBookCurrency(event.target.value)}
          disabled={!canManage || isBusy}
        >
          {supportedCurrencies.map((currency) => (
            <option key={currency} value={currency}>
              {currency}
            </option>
          ))}
        </SearchSelect>
      </label>
      <label className="bookNameField">
        <span>{t('mobile.accounts.bookName')}</span>
        <input
          value={bookName}
          onChange={(event) => setBookName(event.target.value)}
          maxLength={120}
          disabled={!canManage || isBusy}
        />
      </label>
      <button type="submit" disabled={!canSaveBookName}>
        {t('mobile.accounts.saveBook')}
      </button>
    </form>
  );
}

// AccountSectionView receives one account section and returns its summary and expanded rows.
function AccountSectionView({
  currencyCode,
  balanceLoading,
  balanceError,
  onOpenAccount,
  onEditAccount,
  onToggle,
  section,
}: {
  currencyCode: string;
  balanceLoading: boolean;
  balanceError: boolean;
  onOpenAccount: (accountId: string) => void;
  onEditAccount?: (account: Account) => void;
  onToggle: (sectionId: string) => void;
  section: AccountSection;
}) {
  const { t } = useTranslation();
  const typeLabels: Record<string, string> = {
    cash: t('mobile.accounts.types.cash'),
    credit_card: t('mobile.accounts.types.creditCard'),
    savings: t('mobile.accounts.types.savings'),
    loan: t('mobile.accounts.types.loan'),
    payment_platform: t('mobile.accounts.types.paymentPlatform'),
    investment: t('mobile.accounts.types.investment'),
  };
  const rowListId = `account-section-${section.id}`;

  return (
    <article className={`accountSection ${section.expanded ? 'accountSectionOpen' : ''}`}>
      <header className="accountSectionHeader">
        <button
          className="accountSectionToggle"
          type="button"
          aria-controls={rowListId}
          aria-expanded={section.expanded}
          data-action-hint={t(section.expanded ? 'common.actionHints.collapse' : 'common.actionHints.expand', {
            name: section.label,
          })}
          onClick={() => onToggle(section.id)}
        >
          <span>
            {section.label} <small>({section.count})</small>
          </span>
          <strong>
            {section.count && balanceLoading
              ? t('mobile.accounts.balanceLoading')
              : section.count && balanceError && section.summary.native.length === 0
                ? '—'
                : formatBalanceSummary(section.summary, currencyCode, t)}
          </strong>
          <ChevronDown size={18} aria-hidden="true" />
        </button>
      </header>
      {section.expanded ? (
        <ul id={rowListId}>
          {section.accounts.length ? (
            section.accounts.map((account) => (
              <li key={account.id}>
                <button
                  type="button"
                  className="accountRowButton"
                  aria-label={t('mobile.accounts.openAccount', { name: account.displayName })}
                  onClick={() => onOpenAccount(account.id)}
                >
                  <span className="accountRowIcon">{accountIcon(account)}</span>
                  <div>
                    <strong>{account.displayName}</strong>
                    <small>
                      {account.isUnassigned
                        ? t('mobile.accounts.unassignedHint')
                        : (typeLabels[account.type] ?? t('mobile.accounts.type')) +
                          ' / ' +
                          enabledAccountCurrencies(account).join(', ')}
                    </small>
                  </div>
                  <span className="accountNativeBalances">
                    {account.nativeBalances.map((balance) => (
                      <b key={balance.currency}>
                        {account.nativeBalances.length > 1 ? <small>{balance.currency}</small> : null}
                        {balance.balanceCents === undefined ? '—' : formatMoney(balance.balanceCents, balance.currency)}
                        {balance.unresolvedLegs ? <small>{t('mobile.accounts.balanceKnownSubtotal')}</small> : null}
                      </b>
                    ))}
                  </span>
                </button>
                {onEditAccount && !account.isUnassigned ? (
                  <button
                    className="accountCurrenciesEdit"
                    type="button"
                    aria-label={t('mobile.accounts.editAccountNamed', { name: account.displayName })}
                    onClick={() => onEditAccount(account)}
                  >
                    <Pencil size={16} aria-hidden="true" /> {t('mobile.accounts.editAccount')}
                  </button>
                ) : null}
              </li>
            ))
          ) : (
            <li className="accountEmptyRow">{t('mobile.accounts.emptyGroup')}</li>
          )}
        </ul>
      ) : null}
    </article>
  );
}

// accountIcon receives an account and returns a category icon.
function accountIcon(account: Account) {
  const type = account.type.toLowerCase();
  if (type.includes('credit')) {
    return <CreditCard size={20} />;
  }
  if (type.includes('saving') || type.includes('debit')) {
    return <PiggyBank size={20} />;
  }
  if (type.includes('invest')) {
    return <TrendingUp size={20} />;
  }
  if (type.includes('online')) {
    return <Globe2 size={20} />;
  }

  return <Landmark size={20} />;
}

// buildAccountSections receives accounts and returns display groups matching the mobile account layout.
function buildAccountSections(
  accounts: BalancedAccount[],
  expandedSectionIds: ReadonlySet<string>,
  t: (key: string) => string,
  displayCurrencyCode: string,
  rates: RateIndex,
): AccountSection[] {
  // Exactly one group per account. Explicit placeholders are not actual cash
  // accounts, and fallback classification keeps every physical account visible.
  const partitions = new Map<string, BalancedAccount[]>();
  for (const account of accounts) {
    const id = account.isUnassigned
      ? 'unassigned'
      : account.type === 'credit_card'
        ? 'credit'
        : isStoredValueAccount(account)
          ? 'stored'
          : account.type === 'investment'
            ? 'investment'
            : account.type === 'payment_platform'
              ? 'online'
              : account.type === 'savings' || account.type === 'loan'
                ? 'savings'
                : 'cash';
    const rows = partitions.get(id) ?? [];
    rows.push(account);
    partitions.set(id, rows);
  }
  const rows = (id: string) => partitions.get(id) ?? [];

  return [
    buildSection(
      'cash',
      t('mobile.accounts.sections.cash'),
      rows('cash'),
      expandedSectionIds.has('cash'),
      displayCurrencyCode,
      rates,
    ),
    buildSection(
      'credit',
      t('mobile.accounts.sections.credit'),
      rows('credit'),
      expandedSectionIds.has('credit'),
      displayCurrencyCode,
      rates,
    ),
    buildSection(
      'savings',
      t('mobile.accounts.sections.savings'),
      rows('savings'),
      expandedSectionIds.has('savings'),
      displayCurrencyCode,
      rates,
    ),
    buildSection(
      'online',
      t('mobile.accounts.sections.online'),
      rows('online'),
      expandedSectionIds.has('online'),
      displayCurrencyCode,
      rates,
    ),
    buildSection(
      'investment',
      t('mobile.accounts.sections.investment'),
      rows('investment'),
      expandedSectionIds.has('investment'),
      displayCurrencyCode,
      rates,
    ),
    buildSection(
      'stored',
      t('mobile.accounts.sections.stored'),
      rows('stored'),
      expandedSectionIds.has('stored'),
      displayCurrencyCode,
      rates,
    ),
    ...(rows('unassigned').length
      ? [
          buildSection(
            'unassigned',
            t('mobile.accounts.unassignedGroup'),
            rows('unassigned'),
            expandedSectionIds.has('unassigned'),
            displayCurrencyCode,
            rates,
          ),
        ]
      : []),
  ];
}

// buildSection receives section parts and returns a normalized account section.
function buildSection(
  id: string,
  label: string,
  accounts: BalancedAccount[],
  expanded: boolean,
  displayCurrencyCode: string,
  rates: RateIndex,
): AccountSection {
  return {
    id,
    label,
    count: accounts.length,
    summary: summarizeAccountBalances(
      accounts.flatMap((account) => account.nativeBalances),
      displayCurrencyCode,
      rates,
    ),
    expanded,
    accounts,
  };
}

function formatBalanceSummary(summary: BalanceSummary, currency: string, t: (key: string) => string): string {
  if (summary.converted !== undefined) return formatMoney(summary.converted, currency);
  if (!summary.native.length) return '—';
  const native = summary.native.map((item) => item.currency + ' ' + formatMoney(item.cents, item.currency)).join(' · ');
  return summary.incomplete ? t('mobile.accounts.balanceKnownSubtotal') + ': ' + native : native;
}

// parseMajorAmountToCents receives a user-entered decimal amount and returns cents for API payloads.
function parseMajorAmountToCents(value: string): number {
  const normalized = value.trim();
  if (!normalized) {
    return 0;
  }

  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) {
    return 0;
  }

  return Math.round(parsed * 100);
}

// isStoredValueAccount receives an account and reports whether it belongs to stored-value cards.
function isStoredValueAccount(account: Account): boolean {
  const text = `${account.type} ${account.name}`.toLowerCase();
  return text.includes('stored') || text.includes('card');
}
