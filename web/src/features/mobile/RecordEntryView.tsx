import { useRouteQuery, withBook } from '@/lib/routeQuery';
import { Camera, ChevronDown, List, Search, Settings2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import { localInputTimestamp } from '@/lib/timestamp';
import { useBook } from '@/contexts/BookContext';
import { useNotice } from '@/contexts/NoticeContext';
import { useAccountGroupsQuery, useAccountsQuery } from '@/hooks/useAccounts';
import { useBookSubjectsQuery } from '@/hooks/useBookSubjects';
import {
  useCategoriesQuery,
  useCategoryShortcutsQuery,
  useCreateCategoryMutation,
  useUpdateCategoryMutation,
} from '@/hooks/useCategories';
import { useCreateEntryMutation, useRecentEntriesQuery } from '@/hooks/useEntries';
import {
  fetchCategoryAccountUsage,
  type Category,
  type CategoryCreateInput,
  type CategoryUpdateInput,
  type TransferLegs,
} from '@/lib/api/ledger';
import { formatMoney } from '@/lib/money';
import { Sheet } from '@/components/ui/Sheet';
import { enabledAccountCurrencies } from '@/lib/accountCurrencies';
import { RecordAccountPicker } from './RecordAccountPicker';
import { RecordChoiceField } from './RecordChoiceField';
import { assignedAccountsFirst, recordAccountName } from './recordAccountLabels';
import { CategoryManager } from './CategoryManager';
import { categoryDirection } from './mobile-workspace-utils';
import './record-entry.css';
import './record-fields.css';
import './record-category-sheet.css';

import {
  amountToCents,
  appendAmountKey,
  buildCategoryGroups,
  buildCategoryPreferences,
  buildCategoryShortcuts,
  calculateExpression,
  categoryIcon,
  categoryParentIds,
  filterCategories,
  formatAmountInput,
  keyAriaLabel,
  keyLabel,
  toDateTimeLocalValue,
  toSafeISOString,
  type RecordType,
} from './recordEntryUtils';

type CategoryDirection = CategoryCreateInput['direction'];

export type RecordEntryInput = {
  type: string;
  accountId: string;
  destinationAccountId?: string;
  transferLegs?: TransferLegs;
  categoryId?: string;
  categoryName?: string;
  amountCents: number;
  transactionCurrency: string;
  accountCurrency: string;
  occurredAt: string;
  note?: string;
  subjectId: string;
};

const recordTypes: Array<{ id: RecordType; entryType: string }> = [
  { id: 'income', entryType: 'income' },
  { id: 'expense', entryType: 'expense' },
  { id: 'transfer', entryType: 'transfer' },
  { id: 'borrow', entryType: 'borrow' },
];

// RecordEntryView owns the mobile entry composer, fetching ledger context through hooks and
// posting entries/categories through invalidating mutations.
export function RecordEntryView() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { params, patch } = useRouteQuery();
  const categoryLocation = useLocation();
  const [categoryParams, setCategoryParams] = useSearchParams();
  const {
    books,
    selectedBook,
    selectedBookId,
    setSelectedBookId,
    bookCurrency,
    canManageCategories,
    isFoundationLoading,
  } = useBook();
  const { notifyError, notifyStatus } = useNotice();
  const allAccounts = useAccountsQuery().data;
  const accounts = useMemo(
    () => (allAccounts ?? []).filter((account) => !selectedBook || account.sharedBookIds?.includes(selectedBook.id)),
    [allAccounts, selectedBook],
  );
  const accountGroups = useAccountGroupsQuery().data;
  const preferredAccounts = assignedAccountsFirst(accounts, accountGroups);
  const displayAccount = (account: (typeof accounts)[number] | undefined) =>
    account ? recordAccountName(account, accountGroups, t) : '—';
  const activeSubjects = (useBookSubjectsQuery(selectedBook?.id).data ?? []).filter((subject) => !subject.archived);
  const categoriesQuery = useCategoriesQuery(selectedBook?.id);
  const categories = categoriesQuery.data ?? [];
  const recentEntries = useRecentEntriesQuery(selectedBook?.id).data?.entries ?? [];
  const createEntryMutation = useCreateEntryMutation();
  const createCategoryMutation = useCreateCategoryMutation();
  const updateCategoryMutation = useUpdateCategoryMutation();

  const selectedBookCurrency = bookCurrency;
  const isBusy = createEntryMutation.isPending || createCategoryMutation.isPending || updateCategoryMutation.isPending;

  // onCreateEntry posts the composed draft, seeding a fallback category when one is not chosen.
  async function onCreateEntry(input: RecordEntryInput) {
    const account = accounts.find((item) => item.id === input.accountId);
    if (!selectedBook || !account) {
      notifyError(t('mobile.error.createAccountBeforeRecording'));
      return;
    }
    try {
      const category =
        input.type === 'transfer'
          ? undefined
          : input.categoryId
            ? categories.find((item) => item.id === input.categoryId)
            : await createCategoryMutation.mutateAsync({
                bookId: selectedBook.id,
                input: { name: input.categoryName || 'General', direction: categoryDirection(input.type) },
              });
      await createEntryMutation.mutateAsync({
        bookId: selectedBook.id,
        input: {
          type: input.type,
          subjectId: input.subjectId,
          accountId: account.id,
          destinationAccountId: input.destinationAccountId,
          transferLegs: input.transferLegs,
          categoryId: category?.id,
          amountCents: input.amountCents,
          transactionCurrency: input.transactionCurrency,
          accountCurrency: input.accountCurrency,
          bookReportingCurrency: selectedBook.reportingCurrency,
          occurredAt: input.occurredAt,
          note: input.note,
        },
      });
      notifyStatus(t('common.status.entryPosted'));
      navigate(withBook('/home', selectedBook.id));
    } catch {
      notifyError(t('mobile.error.entryFailed'));
    }
  }

  // onCreateCategory adds a category to the selected book.
  async function onCreateCategory(input: CategoryCreateInput) {
    if (!selectedBook || !canManageCategories || !categoryBookReady) {
      notifyError(t('mobile.error.categoryCreateFailed'));
      return false;
    }
    try {
      await createCategoryMutation.mutateAsync({ bookId: selectedBook.id, input });
      notifyStatus(t('mobile.status.categoryCreated'));
      return true;
    } catch {
      notifyError(t('mobile.error.categoryCreateFailed'));
      return false;
    }
  }

  // onUpdateCategory patches a category in the selected book.
  async function onUpdateCategory(categoryId: string, input: CategoryUpdateInput) {
    if (!selectedBook || !canManageCategories || !categoryBookReady) {
      notifyError(t('mobile.error.categoryUpdateFailed'));
      return false;
    }
    try {
      await updateCategoryMutation.mutateAsync({ bookId: selectedBook.id, categoryId, input });
      notifyStatus(t('mobile.status.categoryUpdated'));
      return true;
    } catch {
      notifyError(t('mobile.error.categoryUpdateFailed'));
      return false;
    }
  }
  const recordType = recordTypes.find((type) => type.id === params.get('type'))?.id ?? 'expense';
  function setRecordType(type: RecordType) {
    patch({
      type,
      account: null,
      categories: null,
      categoryId: null,
      categoryBook: null,
      book: selectedBookId || null,
    });
  }
  const rankedCategories = useCategoryShortcutsQuery(
    selectedBook?.id,
    recordType === 'transfer' ? 'all' : recordType === 'expense' ? 'expense' : 'income',
  ).data;
  const [selectedCategoryId, setSelectedCategoryId] = useState('');
  const [accountId, setAccountId] = useState('');
  const [sourceBookId, setSourceBookId] = useState('');
  const [destinationBookId, setDestinationBookId] = useState('');
  const [destinationAccountId, setDestinationAccountId] = useState('');
  const [destinationAmount, setDestinationAmount] = useState('');
  const [reportingAmount, setReportingAmount] = useState('');
  const [confirmedTransferKey, setConfirmedTransferKey] = useState('');
  const [subjectSelection, setSubjectSelection] = useState({ bookId: '', subjectId: '' });
  const selectedSubjectId =
    subjectSelection.bookId === selectedBookId &&
    activeSubjects.some((subject) => subject.id === subjectSelection.subjectId)
      ? subjectSelection.subjectId
      : activeSubjects.length === 1
        ? (activeSubjects[0]?.id ?? '')
        : '';
  const [currency, setCurrency] = useState('');
  const [destinationCurrencyChoice, setDestinationCurrencyChoice] = useState('');
  const accountPickerParam = params.get('account');
  const accountPickerMode =
    accountPickerParam === 'source' || (accountPickerParam === 'destination' && recordType === 'transfer')
      ? accountPickerParam
      : null;
  const setAccountPickerMode = useCallback(
    (mode: 'source' | 'destination' | null) => {
      patch(
        mode
          ? { account: mode, categories: null, categoryId: null, categoryBook: null, book: selectedBookId || null }
          : { account: null },
      );
    },
    [patch, selectedBookId],
  );
  const closeAccountPicker = useCallback(() => setAccountPickerMode(null), [setAccountPickerMode]);
  const [amountExpression, setAmountExpression] = useState('0');
  const [note, setNote] = useState('');
  const [occurredAt, setOccurredAt] = useState(() => toDateTimeLocalValue(new Date()));
  const rawCategoryMode = categoryParams.get('categories');
  const categorySheetMode =
    rawCategoryMode === 'select' ||
    rawCategoryMode === 'manage' ||
    rawCategoryMode === 'edit' ||
    rawCategoryMode === 'create'
      ? rawCategoryMode
      : null;
  const categoryId = categoryParams.get('categoryId') ?? '';
  const categoryBookId = categoryParams.get('categoryBook') || selectedBookId;
  const categoryBook = books.find((book) => book.id === categoryBookId);
  const categoryBookReady = Boolean(categoryBook) && categoryBookId === selectedBookId;
  const categoryBookLoading =
    isFoundationLoading || (Boolean(categoryBook) && !categoryBookReady) || categoriesQuery.isLoading;

  // Restore the ledger named by a shared category-dialog URL before exposing its contents or mutations.
  useEffect(() => {
    if (categorySheetMode && categoryBook && categoryBookId !== selectedBookId)
      patch({ book: categoryBookId }, { replace: true });
  }, [categorySheetMode, categoryBook, categoryBookId, selectedBookId, patch]);

  const setCategorySheetMode = useCallback(
    (mode: 'select' | 'manage' | 'edit' | 'create' | null, id = '', replace = false) => {
      setCategoryParams(
        (current) => {
          const next = new URLSearchParams(current);
          if (mode) {
            next.set('categories', mode);
            next.delete('account');
            if (categoryBookId) {
              next.set('categoryBook', categoryBookId);
              next.set('book', categoryBookId);
            }
            if (mode === 'edit' && id) next.set('categoryId', id);
            else next.delete('categoryId');
          } else {
            next.delete('categories');
            next.delete('categoryId');
            next.delete('categoryBook');
          }
          return next;
        },
        {
          replace,
          state: {
            ...(categoryLocation.state ?? {}),
            categoryFromManage: categorySheetMode === 'manage' && (mode === 'edit' || mode === 'create'),
          },
        },
      );
    },
    [setCategoryParams, categoryBookId, categoryLocation.state, categorySheetMode],
  );
  const closeCategorySheetAction = useRef<() => void>(() => undefined);
  useEffect(() => {
    closeCategorySheetAction.current = () => setCategorySheetMode(null, '', true);
  }, [setCategorySheetMode]);
  const closeCategorySheet = useCallback(() => closeCategorySheetAction.current(), []);
  const backToCategoryManager = useCallback(() => {
    if (categoryLocation.state?.categoryFromManage) navigate(-1);
    else setCategorySheetMode('manage', '', true);
  }, [categoryLocation.state, navigate, setCategorySheetMode]);
  const managerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (categorySheetMode && categorySheetMode !== 'select' && !categoryBookLoading) {
      managerRef.current?.querySelector<HTMLInputElement>('input')?.focus();
    }
  }, [categorySheetMode, categoryId, categoryBookLoading]);

  const visibleCategories = useMemo(() => filterCategories(categories, recordType), [categories, recordType]);
  const parentCategoryIds = useMemo(() => categoryParentIds(categories), [categories]);
  const selectableCategories = useMemo(
    () => visibleCategories.filter((category) => !parentCategoryIds.has(category.id)),
    [parentCategoryIds, visibleCategories],
  );
  const shortcuts = useMemo(
    () => buildCategoryShortcuts(selectableCategories, rankedCategories ?? []),
    [rankedCategories, selectableCategories],
  );
  const categoryPrefs = useMemo(() => buildCategoryPreferences(recentEntries), [recentEntries]);
  const selectedCategory =
    selectableCategories.find((category) => category.id === selectedCategoryId) ?? shortcuts[0]?.category;
  const preference = selectedCategory ? categoryPrefs.get(selectedCategory.id) : undefined;
  const manualAccount =
    sourceBookId === selectedBookId ? accounts.find((account) => account.id === accountId) : undefined;
  const selectedAccount =
    manualAccount ?? preferredAccounts.find((account) => account.id === preference?.accountId) ?? preferredAccounts[0];
  const sourceCurrencies = enabledAccountCurrencies(selectedAccount);
  const preferredCurrency = manualAccount ? currency : preference?.currency;
  const transferCurrency =
    preferredCurrency && sourceCurrencies.includes(preferredCurrency)
      ? preferredCurrency
      : (selectedAccount?.currency ?? selectedBookCurrency ?? 'USD');
  // Same physical wallet can exchange between distinct enabled native currencies.
  const eligibleDestinations = accounts.filter(
    (account) =>
      account.id !== selectedAccount?.id || enabledAccountCurrencies(account).some((item) => item !== transferCurrency),
  );
  const manualDestination =
    destinationBookId === selectedBookId
      ? eligibleDestinations.find((account) => account.id === destinationAccountId)
      : undefined;
  const preferredDestinations = assignedAccountsFirst(eligibleDestinations, accountGroups);
  const destinationAccount =
    manualDestination ??
    preferredDestinations.find((account) => account.id !== selectedAccount?.id) ??
    preferredDestinations[0];
  const destinationCurrencies = enabledAccountCurrencies(destinationAccount).filter(
    (item) => destinationAccount?.id !== selectedAccount?.id || item !== transferCurrency,
  );
  const destinationCurrency =
    manualDestination && destinationCurrencies.includes(destinationCurrencyChoice)
      ? destinationCurrencyChoice
      : destinationCurrencies.includes(destinationAccount?.currency ?? '')
        ? destinationAccount!.currency
        : (destinationCurrencies[0] ?? '');
  const amountCents = amountToCents(calculateExpression(amountExpression));
  const isTransfer = recordType === 'transfer';
  const isFXTransfer = isTransfer && Boolean(destinationAccount && transferCurrency !== destinationCurrency);
  const parsedDestinationAmount = isFXTransfer ? parseTransferAmount(destinationAmount) : amountCents;
  const needsReportingAmount =
    isTransfer && transferCurrency !== selectedBookCurrency && destinationCurrency !== selectedBookCurrency;
  const parsedReportingAmount = needsReportingAmount
    ? parseTransferAmount(reportingAmount)
    : transferCurrency === selectedBookCurrency
      ? amountCents
      : parsedDestinationAmount;
  const transferKey = [
    selectedBookId,
    selectedAccount?.id,
    transferCurrency,
    destinationAccount?.id,
    destinationCurrency,
    amountCents,
    parsedDestinationAmount,
    selectedBookCurrency,
    parsedReportingAmount,
  ].join(':');
  const noTransferFee = confirmedTransferKey === transferKey;
  const isExplicitTransferReady =
    !isTransfer || (parsedDestinationAmount > 0 && parsedReportingAmount > 0 && (!isFXTransfer || noTransferFee));
  const canSave =
    Boolean(selectedBook && selectedSubjectId && selectedAccount && sourceCurrencies.includes(transferCurrency)) &&
    amountCents > 0 &&
    (!isTransfer || Boolean(destinationAccount && destinationCurrencies.includes(destinationCurrency))) &&
    isExplicitTransferReady;
  const usageQuery = useQuery({
    enabled: Boolean(selectedBookId && selectedCategory?.id),
    queryKey: ['books', selectedBookId, 'entries', 'categoryAccountUsage', selectedCategory?.id],
    queryFn: ({ signal }) => fetchCategoryAccountUsage(selectedBookId, selectedCategory?.id ?? '', signal),
  });
  const usage = usageQuery.data ?? [];
  const categoryCreateDirection: CategoryDirection =
    recordType === 'income' || recordType === 'borrow' ? 'income' : 'expense';

  // Preferences are derived only when the user has not selected an account in
  // this ledger. Query refetches never write into the manual currency choice.
  function applyCategoryPreference(category: Category) {
    setSelectedCategoryId(category.id);
  }

  // handleSheetCategorySelect receives a category from the expanded sheet and returns to the compact composer.
  function handleSheetCategorySelect(category: Category) {
    applyCategoryPreference(category);
    closeCategorySheet();
  }

  // handleKeyPress receives one calculator key and updates the amount expression safely.
  function handleKeyPress(key: string) {
    setConfirmedTransferKey('');
    if (key === 'backspace') {
      setAmountExpression((current) => (current.length > 1 ? current.slice(0, -1) : '0'));
      return;
    }
    if (key === 'clear') {
      setAmountExpression('0');
      return;
    }
    if (key === '=') {
      setAmountExpression(formatAmountInput(calculateExpression(amountExpression)));
      return;
    }
    setAmountExpression((current) => appendAmountKey(current, key));
  }

  // handleSave receives no parameters and posts the current entry draft.
  async function handleSave() {
    if (!canSave || !selectedAccount) {
      return;
    }
    const transferLegs: TransferLegs | undefined =
      isTransfer && destinationAccount
        ? {
            sourceAmountCents: amountCents,
            sourceCurrency: transferCurrency as TransferLegs['sourceCurrency'],
            destinationAmountCents: parsedDestinationAmount,
            destinationCurrency: destinationCurrency as TransferLegs['destinationCurrency'],
            reportingAmountCents: parsedReportingAmount,
            reportingCurrency: selectedBookCurrency as TransferLegs['reportingCurrency'],
            feeTreatment: 'none',
            valuationStatus: 'known',
          }
        : undefined;
    await onCreateEntry({
      type: recordTypes.find((type) => type.id === recordType)?.entryType ?? 'expense',
      accountId: selectedAccount.id,
      destinationAccountId: recordType === 'transfer' ? destinationAccount?.id : undefined,
      categoryId: selectedCategory?.id,
      categoryName: selectedCategory?.name ?? t('mobile.record.categoryFallback'),
      amountCents,
      transactionCurrency: transferCurrency,
      accountCurrency: transferCurrency,
      transferLegs,
      occurredAt: toSafeISOString(occurredAt),
      note,
      subjectId: selectedSubjectId,
    });
    setAmountExpression('0');
    setDestinationAmount('');
    setReportingAmount('');
    setConfirmedTransferKey('');
    setNote('');
  }

  return (
    <section className="tabPanel recordEntryPanel" aria-label={t('mobile.record.title')}>
      <div className="recordComposer">
        <div className="recordHero" aria-hidden="true" />
        <div className="recordTypeTabs" role="tablist" aria-label={t('mobile.record.typeLabel')}>
          {recordTypes.map((type) => (
            <button
              key={type.id}
              type="button"
              role="tab"
              aria-selected={recordType === type.id}
              className={recordType === type.id ? 'recordTypeActive' : ''}
              onClick={() => setRecordType(type.id)}
            >
              {t(`mobile.record.types.${type.id}`)}
            </button>
          ))}
        </div>

        <section className="selectedCategoryCard" aria-label={t('mobile.record.selectedCategory')}>
          <span>{categoryIcon(selectedCategory?.catalogKey ?? selectedCategory?.name ?? recordType)}</span>
          <strong>{selectedCategory?.name ?? t('mobile.record.categoryFallback')}</strong>
          <b>{formatMoney(amountCents, transferCurrency)}</b>
        </section>

        <div className="categoryShortcutGrid" role="group" aria-label={t('mobile.record.categoryShortcuts')}>
          <div className="categoryShortcutScroll" key={selectedBookId + recordType}>
            {shortcuts.map((shortcut) => (
              <button
                key={shortcut.category.id}
                type="button"
                className={selectedCategory?.id === shortcut.category.id ? 'categoryShortcutActive' : ''}
                title={shortcut.category.name}
                onClick={() => applyCategoryPreference(shortcut.category)}
              >
                <span>{categoryIcon(shortcut.category.catalogKey ?? shortcut.category.name)}</span>
                <b>{shortcut.category.name}</b>
              </button>
            ))}
          </div>
          <div className="categoryShortcutActions">
            <button type="button" className="categoryAllShortcut" onClick={() => setCategorySheetMode('select')}>
              <span>
                <List size={20} />
              </span>
              <b>{t('mobile.record.allCategories')}</b>
            </button>
            {canManageCategories ? (
              <button
                type="button"
                className="categoryAllShortcut categoryManageShortcut"
                onClick={() => setCategorySheetMode('manage')}
                title={t('mobile.record.manageCategories')}
              >
                <span>
                  <Settings2 size={20} aria-hidden="true" />
                </span>
                <b>{t('mobile.record.manageCategories')}</b>
              </button>
            ) : null}
          </div>
        </div>

        <label className="noteLine">
          <input
            aria-label={t('common.note')}
            value={note}
            placeholder={t('mobile.record.notePlaceholder')}
            onChange={(event) => setNote(event.target.value)}
          />
          <Camera size={24} />
        </label>

        <div className="recordFieldChips recordFields" role="group" aria-label={t('mobile.record.fields')}>
          <label className="recordField recordDateField">
            <span className="recordFieldLabel">{t('mobile.record.time')}</span>
            <input
              aria-label={t('mobile.record.time')}
              type="datetime-local"
              title={localInputTimestamp(occurredAt)}
              aria-description={localInputTimestamp(occurredAt)}
              value={occurredAt}
              onChange={(event) => setOccurredAt(event.target.value)}
            />
          </label>
          <button
            type="button"
            className="recordField recordFieldTrigger"
            aria-label={t('mobile.record.account')}
            aria-description={displayAccount(selectedAccount)}
            aria-haspopup="dialog"
            aria-expanded={accountPickerMode === 'source'}
            onClick={() => setAccountPickerMode('source')}
          >
            <span className="recordFieldLabel">{t('mobile.record.account')}</span>
            <span className="recordFieldValue">
              <span className="recordFieldText" title={displayAccount(selectedAccount)}>
                {displayAccount(selectedAccount)}
              </span>
              <ChevronDown size={16} aria-hidden="true" />
            </span>
          </button>
          <RecordChoiceField
            label={t('mobile.record.book')}
            value={selectedBookId}
            choices={books.map((book) => ({ value: book.id, label: book.name }))}
            placeholder={t('common.noBookYet')}
            onChange={setSelectedBookId}
          />
          <RecordChoiceField
            label={t('mobile.record.subject')}
            value={selectedSubjectId}
            choices={activeSubjects.map((subject) => ({ value: subject.id, label: subject.name }))}
            placeholder={t(activeSubjects.length ? 'mobile.subjects.choose' : 'mobile.subjects.empty')}
            onChange={(value) => setSubjectSelection({ bookId: selectedBookId, subjectId: value })}
          />
          <RecordChoiceField
            label={t(isTransfer ? 'mobile.record.sourceCurrency' : 'mobile.record.currency')}
            value={transferCurrency}
            choices={sourceCurrencies.map((item) => ({ value: item, label: item }))}
            onChange={(value) => {
              if (selectedAccount) setAccountId(selectedAccount.id);
              setSourceBookId(selectedBookId);
              setCurrency(value);
              setDestinationAmount('');
              setReportingAmount('');
              setConfirmedTransferKey('');
            }}
          />
          {isTransfer ? (
            <>
              <button
                type="button"
                className="recordField recordFieldTrigger"
                aria-label={t('mobile.record.destination')}
                aria-description={displayAccount(destinationAccount)}
                aria-haspopup="dialog"
                aria-expanded={accountPickerMode === 'destination'}
                onClick={() => setAccountPickerMode('destination')}
              >
                <span className="recordFieldLabel">{t('mobile.record.destination')}</span>
                <span className="recordFieldValue">
                  <span className="recordFieldText" title={displayAccount(destinationAccount)}>
                    {displayAccount(destinationAccount)}
                  </span>
                  <ChevronDown size={16} aria-hidden="true" />
                </span>
              </button>
              <RecordChoiceField
                label={t('mobile.record.destinationCurrency')}
                value={destinationCurrency}
                choices={destinationCurrencies.map((item) => ({ value: item, label: item }))}
                onChange={(value) => {
                  if (destinationAccount) setDestinationAccountId(destinationAccount.id);
                  setDestinationBookId(selectedBookId);
                  setDestinationCurrencyChoice(value);
                  setDestinationAmount('');
                  setReportingAmount('');
                  setConfirmedTransferKey('');
                }}
              />
            </>
          ) : null}
          {isFXTransfer || needsReportingAmount ? (
            <>
              {isFXTransfer ? (
                <>
                  <label className="recordField">
                    <span className="recordFieldLabel">
                      {t('mobile.record.transferSourceAmount')} ({transferCurrency})
                    </span>
                    <output>{formatMoney(amountCents, transferCurrency)}</output>
                  </label>
                  <label className="recordField">
                    <span className="recordFieldLabel">
                      {t('mobile.record.transferDestinationAmount')} ({destinationCurrency})
                    </span>
                    <input
                      aria-label={t('mobile.record.transferDestinationAmount')}
                      inputMode="decimal"
                      value={destinationAmount}
                      onChange={(event) => {
                        setDestinationAmount(event.target.value);
                        setConfirmedTransferKey('');
                      }}
                    />
                  </label>
                </>
              ) : null}
              {needsReportingAmount ? (
                <label className="recordField">
                  <span className="recordFieldLabel">
                    {t('mobile.record.transferReportingAmount')} ({selectedBookCurrency})
                  </span>
                  <input
                    aria-label={t('mobile.record.transferReportingAmount')}
                    inputMode="decimal"
                    value={reportingAmount}
                    onChange={(event) => {
                      setReportingAmount(event.target.value);
                      setConfirmedTransferKey('');
                    }}
                  />
                </label>
              ) : null}
              {isFXTransfer ? (
                <label className="recordField recordFieldCheck">
                  <input
                    type="checkbox"
                    checked={noTransferFee}
                    onChange={(event) => setConfirmedTransferKey(event.target.checked ? transferKey : '')}
                  />
                  <span className="recordFieldLabel">{t('mobile.record.transferNoFee')}</span>
                </label>
              ) : null}
            </>
          ) : null}
        </div>

        <CalculatorPad
          amountExpression={amountExpression}
          canSave={canSave && !isBusy}
          onKeyPress={handleKeyPress}
          onSave={handleSave}
        />
      </div>

      <Sheet
        open={categorySheetMode !== null}
        title={t(
          categorySheetMode === 'edit'
            ? 'mobile.categories.edit'
            : categorySheetMode === 'create'
              ? 'mobile.categories.create'
              : categorySheetMode === 'manage'
                ? 'mobile.record.manageCategories'
                : 'mobile.record.categorySheetTitle',
        )}
        closeLabel={t('mobile.record.closeCategories')}
        onClose={closeCategorySheet}
      >
        {categorySheetMode && categorySheetMode !== 'select' ? (
          <div className="recordCategoryManager" ref={managerRef}>
            <CategoryManager
              key={categoryBookId}
              canManageCategories={canManageCategories && categoryBookReady}
              categories={categoryBookReady ? categories : []}
              defaultDirection={categoryCreateDirection}
              isBusy={isBusy}
              isLoading={categoryBookLoading}
              mode={categorySheetMode}
              categoryId={categoryId}
              onBack={backToCategoryManager}
              onEdit={(id) => setCategorySheetMode('edit', id)}
              onCreate={() => setCategorySheetMode('create')}
              onCreateCategory={onCreateCategory}
              onUpdateCategory={onUpdateCategory}
            />
          </div>
        ) : categorySheetMode === 'select' && !categoryBookReady ? (
          <p className="emptyState">
            {t(
              categoryBookLoading
                ? 'mobile.categories.loading'
                : categoryBookId
                  ? 'mobile.categories.forbidden'
                  : 'common.noBookYet',
            )}
          </p>
        ) : categorySheetMode === 'select' ? (
          <CategorySheet
            canManageCategories={canManageCategories}
            categories={selectableCategories}
            selectedCategoryId={selectedCategory?.id ?? ''}
            sourceCategories={categories}
            onManage={() => setCategorySheetMode('manage')}
            onSelectCategory={handleSheetCategorySelect}
          />
        ) : null}
      </Sheet>
      <Sheet
        open={accountPickerMode !== null}
        title={t(accountPickerMode === 'destination' ? 'mobile.record.destination' : 'mobile.record.account')}
        onClose={closeAccountPicker}
        closeLabel={t('mobile.record.closeAccounts')}
      >
        {accountPickerMode ? (
          <RecordAccountPicker
            accounts={accountPickerMode === 'destination' ? eligibleDestinations : accounts}
            usage={usage}
            displayName={displayAccount}
            selectedId={accountPickerMode === 'destination' ? destinationAccount?.id : selectedAccount?.id}
            onSelect={(account) => {
              if (accountPickerMode === 'destination') {
                setDestinationBookId(selectedBookId);
                setDestinationAccountId(account.id);
                setDestinationCurrencyChoice(account.currency);
              } else {
                setSourceBookId(selectedBookId);
                setAccountId(account.id);
                setCurrency(account.currency);
              }
              setDestinationAmount('');
              setReportingAmount('');
              setConfirmedTransferKey('');
              closeAccountPicker();
            }}
          />
        ) : null}
      </Sheet>
    </section>
  );
}

// CategorySheet shows selectable categories; administration is a separate dialog mode.
function CategorySheet({
  canManageCategories,
  categories,
  onManage,
  onSelectCategory,
  selectedCategoryId,
  sourceCategories,
}: {
  canManageCategories: boolean;
  categories: Category[];
  onManage: () => void;
  onSelectCategory: (category: Category) => void;
  selectedCategoryId: string;
  sourceCategories: Category[];
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const normalizedQuery = query.trim().toLowerCase();
  const visibleCategories = normalizedQuery
    ? categories.filter((category) => category.name.toLowerCase().includes(normalizedQuery))
    : categories;
  const groups = buildCategoryGroups(visibleCategories, sourceCategories, t);

  return (
    <div className="categorySheet">
      {canManageCategories ? (
        <button type="button" className="mobileSecondaryButton categorySheetManageAction" onClick={onManage}>
          <Settings2 size={18} aria-hidden="true" />
          {t('mobile.record.manageCategories')}
        </button>
      ) : null}
      <label className="categorySheetSearch">
        <Search size={18} aria-hidden="true" />
        <input
          aria-label={t('mobile.record.searchCategories')}
          placeholder={t('mobile.record.searchCategoriesPlaceholder')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>

      <div className="categorySheetBody">
        {groups.length ? (
          groups.map((group) => (
            <details className="categorySheetGroup" key={group.id} open>
              <summary>
                <span>{categoryIcon(group.iconKey ?? group.title)}</span>
                <b>{group.title}</b>
                <ChevronDown className="categorySheetChevron" size={18} aria-hidden="true" />
              </summary>
              <div className="categorySheetList">
                {group.categories.map((category) => (
                  <button
                    key={category.id}
                    type="button"
                    className={
                      category.id === selectedCategoryId
                        ? 'categorySheetItem categorySheetItemActive'
                        : 'categorySheetItem'
                    }
                    onClick={() => onSelectCategory(category)}
                  >
                    <span>{categoryIcon(category.catalogKey ?? category.name)}</span>
                    <b>{category.name}</b>
                  </button>
                ))}
              </div>
            </details>
          ))
        ) : (
          <p className="categorySheetEmpty">{t('mobile.categories.empty')}</p>
        )}
      </div>
    </div>
  );
}

// CalculatorPad receives calculator state and returns the fixed-format keypad.
function CalculatorPad({
  amountExpression,
  canSave,
  onKeyPress,
  onSave,
}: {
  amountExpression: string;
  canSave: boolean;
  onKeyPress: (key: string) => void;
  onSave: () => void;
}) {
  const { t } = useTranslation();
  const [isCalculatorOpen, setIsCalculatorOpen] = useState(false);
  const keys = isCalculatorOpen
    ? ['1', '2', '3', 'backspace', '4', '5', '6', '+', '7', '8', '9', '-', '0', '.', '*', '/', 'clear', '=']
    : ['1', '2', '3', 'backspace', '4', '5', '6', 'calculator', '7', '8', '9', 'clear', '0', '.'];

  function handlePadPress(key: string) {
    if (key === 'calculator') {
      setIsCalculatorOpen(true);
      return;
    }
    onKeyPress(key);
  }

  return (
    <section className="calculatorPad" aria-label={t('mobile.record.calculator')}>
      <div className="calculatorDisplay">
        <output aria-label={t('common.amount')}>{amountExpression}</output>
        {isCalculatorOpen ? (
          <button
            type="button"
            aria-label={t('mobile.record.useCalculatorResult')}
            onClick={() => {
              onKeyPress('=');
              setIsCalculatorOpen(false);
            }}
          >
            {t('mobile.record.useResult')}
          </button>
        ) : null}
      </div>
      <div className={`calculatorGrid ${isCalculatorOpen ? 'calculatorGridOpen' : ''}`}>
        {keys.map((key) => (
          <button
            key={key}
            type="button"
            aria-label={keyAriaLabel(key, t)}
            className={key === 'calculator' ? 'calculatorToggleKey' : ''}
            onClick={() => handlePadPress(key)}
          >
            {keyLabel(key)}
          </button>
        ))}
        <button className="saveKey" type="button" disabled={!canSave} onClick={onSave}>
          {t('mobile.record.save')}
        </button>
      </div>
    </section>
  );
}

function parseTransferAmount(value: string): number {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value.trim())) return 0;
  const [major, minor = ''] = value.trim().split('.');
  const cents = Number(major) * 100 + Number(minor.padEnd(2, '0'));
  return Number.isSafeInteger(cents) && cents > 0 ? cents : 0;
}
