import { useRouteQuery, withBook } from '@/lib/routeQuery';
import { ArrowDown, ArrowLeftRight, FileText, Users } from 'lucide-react';
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate, useSearchParams, useBlocker, UNSAFE_DataRouterContext } from 'react-router';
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
import { useCreateEntryMutation, useRecordRecentEntriesQuery } from '@/hooks/useEntries';
import { normalizeImeNumber, useImeInput } from '@/hooks/useImeInput';
import {
  fetchCategoryAccountUsage,
  type Entry,
  type EntryUpdateInput,
  type Category,
  type CategoryCreateInput,
  type CategoryUpdateInput,
  type TransferLegs,
} from '@/lib/api/ledger';
import { Sheet } from '@/components/ui/Sheet';
import { ConfirmDialog } from '@/components/ui';
import { localInputTimestamp, utcTimestamp } from '@/lib/timestamp';
import { enabledAccountCurrencies } from '@/lib/accountCurrencies';
import { RecordAccountPicker } from './RecordAccountPicker';
import { RecordChoiceField } from './RecordChoiceField';
import { RecordAmountPad } from './RecordAmountPad';
import { RecordAccountControl, RecordTopBar } from './RecordTopBar';
import { RecordCategoryBrowser } from './RecordCategoryChooser';
import { assignedAccountsFirst, recordAccountName } from './recordAccountLabels';
import { CategoryManager } from './CategoryManager';
import { categoryDirection } from './mobile-workspace-utils';
import './record-legacy.css';
import './record-entry.css';
import './record-fields.css';
import './record-category-sheet.css';
import './record-layout.css';

import {
  appendRecordAmountKey,
  buildCategoryPreferences,
  buildCategoryShortcuts,
  categoryIcon,
  categoryParentIds,
  filterCategories,
  isRecordAmountInput,
  parseRecordAmount,
  toDateTimeLocalValue,
  toSafeISOString,
  type RecordType,
} from './recordEntryUtils';

type CategoryDirection = CategoryCreateInput['direction'];
type AmountTarget = 'source' | 'destination' | 'reporting';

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
  { id: 'expense', entryType: 'expense' },
  { id: 'income', entryType: 'income' },
  { id: 'transfer', entryType: 'transfer' },
  { id: 'borrow', entryType: 'borrow' },
];

// Keep IME candidate text editable without passing it to the amount validator.
function RecordAmountInput({
  className,
  label,
  value,
  disabled,
  onActivate,
  onCommit,
}: {
  className: string;
  label: string;
  value: string;
  disabled?: boolean;
  onActivate: () => void;
  onCommit: (value: string) => void;
}) {
  const input = useImeInput(value, (next) => onCommit(normalizeImeNumber(next)));
  return (
    <input
      className={className}
      aria-label={label}
      disabled={disabled}
      type="text"
      inputMode="none"
      autoComplete="off"
      {...input}
      placeholder="0.00"
      maxLength={16}
      onFocus={onActivate}
      onClick={onActivate}
    />
  );
}

// RecordEntryView owns the mobile entry composer, fetching ledger context through hooks and
// posting entries/categories through invalidating mutations.
function EditNavigationGuard({
  dirty,
  allowExit,
  bookId,
}: {
  dirty: boolean;
  allowExit: React.RefObject<boolean>;
  bookId: string;
}) {
  const { t } = useTranslation();
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty &&
      !allowExit.current &&
      (currentLocation.pathname !== nextLocation.pathname ||
        (new URLSearchParams(currentLocation.search).get('book') ?? bookId) !==
          (new URLSearchParams(nextLocation.search).get('book') ?? bookId)),
  );
  return (
    <ConfirmDialog
      open={blocker.state === 'blocked'}
      title={t('mobile.transactions.discardEdit')}
      description={t('mobile.transactions.discardEditBody')}
      confirmLabel={t('mobile.transactions.discardEdit')}
      cancelLabel={t('common.cancel')}
      onCancel={() => {
        if (blocker.state === 'blocked') blocker.reset();
      }}
      onConfirm={() => {
        if (blocker.state === 'blocked') blocker.proceed();
      }}
    />
  );
}

type EditConfig = {
  entry: Entry;
  busy: boolean;
  onSave: (patch: EntryUpdateInput) => Promise<boolean>;
  onCancel: () => void;
  registerExit?: (exit: (() => void) | null) => void;
};
export function RecordEntryView({ edit }: { edit?: EditConfig } = {}) {
  const dataRouter = useContext(UNSAFE_DataRouterContext);
  const allowExit = useRef(false);
  const initial = edit?.entry;
  const legs = initial?.transferLegs;
  const moneyInput = (cents?: number | null) => (cents === undefined || cents === null ? '' : String(cents / 100));
  const { t, i18n } = useTranslation();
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
    canManageCategories: mayManageCategories,
    isFoundationLoading,
  } = useBook();
  const canManageCategories = mayManageCategories && !edit;
  const { notifyError, notifyStatus } = useNotice();
  const allAccounts = useAccountsQuery().data;
  const accounts = useMemo(
    () =>
      (allAccounts ?? []).filter(
        (account) =>
          !selectedBook ||
          account.sharedBookIds?.includes(selectedBook.id) ||
          (initial && [initial.accountId, initial.destinationAccountId].includes(account.id)),
      ),
    [allAccounts, selectedBook, initial],
  );
  const originalDestinationCurrency =
    legs?.destinationCurrency ?? accounts.find((account) => account.id === initial?.destinationAccountId)?.currency;
  const legacyTransferKnown = Boolean(
    initial?.type === 'transfer' &&
    !legs &&
    initial.transactionCurrency === initial.accountCurrency &&
    originalDestinationCurrency === initial.accountCurrency,
  );
  const originalDestinationAmount =
    legs?.destinationAmountCents ?? (legacyTransferKnown ? initial?.amountCents : undefined);
  const historicalLocked = Boolean(
    initial &&
    (initial.informational ||
      legs?.valuationStatus === 'unknown' ||
      legs?.feeTreatment === 'unclassified' ||
      (initial.type === 'transfer' && !legs && !legacyTransferKnown)),
  );
  const accountGroups = useAccountGroupsQuery().data;
  const preferredAccounts = assignedAccountsFirst(accounts, accountGroups);
  const displayAccount = (account: (typeof accounts)[number] | undefined) =>
    account ? recordAccountName(account, accountGroups, t) : '—';
  const activeSubjects = (useBookSubjectsQuery(selectedBook?.id).data ?? []).filter(
    (subject) => !subject.archived || subject.id === initial?.subjectId,
  );
  const categoriesQuery = useCategoriesQuery(selectedBook?.id);
  const categories = useMemo(() => categoriesQuery.data ?? [], [categoriesQuery.data]);
  const recentEntriesQuery = useRecordRecentEntriesQuery(
    !edit || initial?.type === 'transfer' ? selectedBook?.id : undefined,
  );
  const recentEntries = useMemo(() => recentEntriesQuery.data ?? [], [recentEntriesQuery.data]);
  const createEntryMutation = useCreateEntryMutation();
  const createCategoryMutation = useCreateCategoryMutation();
  const updateCategoryMutation = useUpdateCategoryMutation();

  const selectedBookCurrency = bookCurrency;
  const isBusy =
    Boolean(edit?.busy) ||
    createEntryMutation.isPending ||
    createCategoryMutation.isPending ||
    updateCategoryMutation.isPending;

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
  const recordType: RecordType = initial
    ? initial.type === 'transfer'
      ? 'transfer'
      : ['income', 'borrow', 'reimbursement', 'repayment'].includes(initial.type)
        ? 'income'
        : 'expense'
    : (recordTypes.find((type) => type.id === params.get('type'))?.id ?? 'expense');
  function setRecordType(type: RecordType) {
    setActiveAmount('source');
    patch({
      type,
      account: null,
      categories: null,
      categoryId: null,
      categoryBook: null,
      categoryDirection: null,
      book: selectedBookId || null,
    });
  }
  const rankedCategories = useCategoryShortcutsQuery(
    selectedBook?.id,
    recordType === 'transfer' ? 'all' : recordType === 'expense' ? 'expense' : 'income',
  ).data;
  const [selectedCategoryId, setSelectedCategoryId] = useState(initial?.categoryId ?? '');
  const [accountId, setAccountId] = useState(initial?.accountId ?? '');
  const [sourceBookId, setSourceBookId] = useState(initial?.bookId ?? '');
  const [destinationBookId, setDestinationBookId] = useState(initial?.bookId ?? '');
  const [destinationAccountId, setDestinationAccountId] = useState(initial?.destinationAccountId ?? '');
  const [destinationAmount, setDestinationAmount] = useState(moneyInput(originalDestinationAmount));
  const [reportingAmount, setReportingAmount] = useState(moneyInput(legs?.reportingAmountCents));
  const [confirmedTransferKey, setConfirmedTransferKey] = useState('');
  const [subjectSelection, setSubjectSelection] = useState({
    bookId: initial?.bookId ?? '',
    subjectId: initial?.subjectId ?? '',
  });
  const selectedSubjectId =
    subjectSelection.bookId === selectedBookId &&
    activeSubjects.some((subject) => subject.id === subjectSelection.subjectId)
      ? subjectSelection.subjectId
      : initial && subjectSelection.subjectId === initial.subjectId
        ? initial.subjectId
        : activeSubjects.length === 1
          ? (activeSubjects[0]?.id ?? '')
          : '';
  const [currency, setCurrency] = useState(legs?.sourceCurrency ?? initial?.transactionCurrency ?? '');
  const [destinationCurrencyChoice, setDestinationCurrencyChoice] = useState(originalDestinationCurrency ?? '');
  const accountPickerParam = params.get('account');
  const accountPickerMode =
    !historicalLocked &&
    (accountPickerParam === 'source' || (accountPickerParam === 'destination' && recordType === 'transfer'))
      ? accountPickerParam
      : null;
  const setAccountPickerMode = useCallback(
    (mode: 'source' | 'destination' | null) => {
      patch(
        mode
          ? {
              account: mode,
              categories: null,
              categoryId: null,
              categoryBook: null,
              categoryDirection: null,
              book: selectedBookId || null,
            }
          : { account: null },
      );
    },
    [patch, selectedBookId],
  );
  const closeAccountPicker = useCallback(() => setAccountPickerMode(null), [setAccountPickerMode]);
  const [amountExpression, setAmountExpression] = useState(
    initial ? moneyInput(legs?.sourceAmountCents ?? initial.amountCents) : '0',
  );
  const [activeAmount, setActiveAmount] = useState<AmountTarget>('source');
  const [note, setNote] = useState(initial?.note ?? '');
  const [merchant, setMerchant] = useState(initial?.merchant ?? '');
  const [tags, setTags] = useState(initial?.tags?.join(', ') ?? '');
  const merchantInput = useImeInput(merchant, setMerchant);
  const tagsInput = useImeInput(tags, setTags);
  const noteInput = useImeInput(note, setNote);
  const [occurredAt, setOccurredAt] = useState(() =>
    toDateTimeLocalValue(initial ? new Date(initial.occurredAt) : new Date()),
  );
  const originalTime = initial ? toDateTimeLocalValue(new Date(initial.occurredAt)) : '';
  const rawCategoryMode = categoryParams.get('categories');
  const categorySheetMode =
    rawCategoryMode === 'select' ||
    (!edit && (rawCategoryMode === 'manage' || rawCategoryMode === 'edit' || rawCategoryMode === 'create'))
      ? rawCategoryMode
      : null;
  const categoryId = categoryParams.get('categoryId') ?? '';
  const categoryDirectionParam = categoryParams.get('categoryDirection');
  const categoryCreateDirection: CategoryDirection =
    categoryDirectionParam === 'income' || categoryDirectionParam === 'expense'
      ? categoryDirectionParam
      : recordType === 'income' || recordType === 'borrow'
        ? 'income'
        : 'expense';
  function setCategoryDirection(direction: CategoryDirection) {
    patch({ categoryDirection: direction });
  }
  const categoryBookId = initial?.bookId ?? (categoryParams.get('categoryBook') || selectedBookId);
  const categoryBook = books.find((book) => book.id === categoryBookId);
  const categoryBookReady = Boolean(categoryBook) && categoryBookId === selectedBookId;
  const categoryBookLoading =
    isFoundationLoading || (Boolean(categoryBook) && !categoryBookReady) || categoriesQuery.isLoading;

  // Restore the ledger named by a shared category-dialog URL before exposing its contents or mutations.
  useEffect(() => {
    if (!edit && categorySheetMode && categoryBook && categoryBookId !== selectedBookId)
      patch({ book: categoryBookId }, { replace: true });
  }, [edit, categorySheetMode, categoryBook, categoryBookId, selectedBookId, patch]);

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
            if (mode === 'select') next.delete('categoryDirection');
            else next.set('categoryDirection', categoryCreateDirection);
            if (mode === 'edit' && id) next.set('categoryId', id);
            else next.delete('categoryId');
          } else {
            next.delete('categories');
            next.delete('categoryId');
            next.delete('categoryBook');
            next.delete('categoryDirection');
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
    [setCategoryParams, categoryBookId, categoryLocation.state, categorySheetMode, categoryCreateDirection],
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
    recordType === 'transfer'
      ? undefined
      : initial
        ? categories.find((category) => category.id === selectedCategoryId)
        : (selectableCategories.find((category) => category.id === selectedCategoryId) ?? shortcuts[0]?.category);
  const preference = selectedCategory ? categoryPrefs.get(selectedCategory.id) : undefined;
  const manualAccount =
    sourceBookId === selectedBookId ? accounts.find((account) => account.id === accountId) : undefined;
  const selectedAccount = initial
    ? manualAccount
    : (manualAccount ??
      preferredAccounts.find((account) => account.id === preference?.accountId) ??
      preferredAccounts[0]);
  const sourceCurrencies = enabledAccountCurrencies(selectedAccount);
  const preferredCurrency = manualAccount ? currency : preference?.currency;
  const transferCurrency =
    initial && currency
      ? currency
      : preferredCurrency && sourceCurrencies.includes(preferredCurrency)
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
  const destinationAccount = initial
    ? manualDestination
    : (manualDestination ??
      preferredDestinations.find((account) => account.id !== selectedAccount?.id) ??
      preferredDestinations[0]);
  const destinationCurrencies = enabledAccountCurrencies(destinationAccount).filter(
    (item) => destinationAccount?.id !== selectedAccount?.id || item !== transferCurrency,
  );
  const destinationCurrency =
    initial && destinationCurrencyChoice
      ? destinationCurrencyChoice
      : manualDestination && destinationCurrencies.includes(destinationCurrencyChoice)
        ? destinationCurrencyChoice
        : destinationCurrencies.includes(destinationAccount?.currency ?? '')
          ? destinationAccount!.currency
          : (destinationCurrencies[0] ?? '');
  const amountCents = parseRecordAmount(amountExpression);
  const isTransfer = recordType === 'transfer';
  const isFXTransfer = isTransfer && Boolean(destinationAccount && transferCurrency !== destinationCurrency);
  const parsedDestinationAmount = isFXTransfer ? parseRecordAmount(destinationAmount) : amountCents;
  const needsReportingAmount =
    isTransfer && transferCurrency !== selectedBookCurrency && destinationCurrency !== selectedBookCurrency;
  const parsedReportingAmount = needsReportingAmount
    ? parseRecordAmount(reportingAmount)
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
  const monetaryChanged = Boolean(
    initial &&
    !historicalLocked &&
    (accountId !== (initial.accountId ?? '') ||
      amountCents !== (legs?.sourceAmountCents ?? initial.amountCents) ||
      transferCurrency !== (legs?.sourceCurrency ?? initial.transactionCurrency) ||
      (isTransfer &&
        (destinationAccountId !== (initial.destinationAccountId ?? '') ||
          destinationCurrency !== originalDestinationCurrency ||
          parsedDestinationAmount !== originalDestinationAmount ||
          reportingAmount !== moneyInput(legs?.reportingAmountCents)))),
  );
  const noTransferFee =
    confirmedTransferKey === transferKey || Boolean(initial && !monetaryChanged && legs?.feeTreatment === 'none');
  const isExplicitTransferReady =
    !isTransfer || (parsedDestinationAmount > 0 && parsedReportingAmount > 0 && (!isFXTransfer || noTransferFee));
  const validMoney =
    Boolean(selectedBook && selectedSubjectId && selectedAccount && sourceCurrencies.includes(transferCurrency)) &&
    amountCents > 0 &&
    (!isTransfer || Boolean(destinationAccount && destinationCurrencies.includes(destinationCurrency))) &&
    isExplicitTransferReady;
  const normalizedTags = tags
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  const metadataChanged = Boolean(
    initial &&
    (selectedCategoryId !== (initial.categoryId ?? '') ||
      selectedSubjectId !== initial.subjectId ||
      occurredAt !== originalTime ||
      note !== (initial.note ?? '') ||
      merchant !== (initial.merchant ?? '') ||
      tags !== (initial.tags?.join(', ') ?? '')),
  );
  const dirty = monetaryChanged || metadataChanged;
  const canSave = initial
    ? dirty && Boolean(occurredAt && selectedSubjectId) && (!monetaryChanged || validMoney)
    : validMoney;
  const [discardOpen, setDiscardOpen] = useState(false);
  const cancelEdit = edit?.onCancel;
  const registerExit = edit?.registerExit;
  const requestCancel = useCallback(() => {
    if (!cancelEdit) return;
    if (dirty) setDiscardOpen(true);
    else {
      allowExit.current = true;
      cancelEdit();
    }
  }, [cancelEdit, dirty, setDiscardOpen]);
  useEffect(() => {
    if (!registerExit) return;
    registerExit(requestCancel);
    return () => registerExit(null);
  }, [registerExit, requestCancel]);
  useEffect(() => {
    if (!edit || !dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [edit, dirty]);
  const usageQuery = useQuery({
    enabled: Boolean(selectedBookId && selectedCategory?.id),
    queryKey: ['books', selectedBookId, 'entries', 'categoryAccountUsage', selectedCategory?.id],
    queryFn: ({ signal }) => fetchCategoryAccountUsage(selectedBookId, selectedCategory?.id ?? '', signal),
  });
  const usage = usageQuery.data ?? [];
  const transferAccountUsage = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of recentEntries) {
      const id = accountPickerMode === 'destination' ? entry.destinationAccountId : entry.accountId;
      if (id && (accountPickerMode !== 'destination' || entry.type === 'transfer'))
        counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return [...counts]
      .map(([accountId, count]) => ({ accountId, count }))
      .sort((a, b) => b.count - a.count || a.accountId.localeCompare(b.accountId));
  }, [recentEntries, accountPickerMode]);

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

  const amountTarget: AmountTarget =
    !isTransfer || (activeAmount === 'reporting' && !needsReportingAmount) ? 'source' : activeAmount;
  const amountTargetCurrency =
    amountTarget === 'destination'
      ? destinationCurrency
      : amountTarget === 'reporting'
        ? selectedBookCurrency
        : transferCurrency;
  function readAmount(target: AmountTarget) {
    return target === 'reporting'
      ? reportingAmount
      : target === 'destination' && isFXTransfer
        ? destinationAmount
        : amountExpression;
  }
  function writeAmount(target: AmountTarget, value: string) {
    if (historicalLocked || !isRecordAmountInput(value)) return;
    setConfirmedTransferKey('');
    if (target === 'reporting') setReportingAmount(value);
    else if (target === 'destination' && isFXTransfer) setDestinationAmount(value);
    else setAmountExpression(value);
  }
  function handleKeyPress(key: string) {
    writeAmount(amountTarget, appendRecordAmountKey(readAmount(amountTarget), key));
  }
  function swapTransfer() {
    if (historicalLocked || !selectedAccount || !destinationAccount || !destinationCurrency) return;
    setSourceBookId(selectedBookId);
    setDestinationBookId(selectedBookId);
    setAccountId(destinationAccount.id);
    setDestinationAccountId(selectedAccount.id);
    setCurrency(destinationCurrency);
    setDestinationCurrencyChoice(transferCurrency);
    setAmountExpression(isFXTransfer ? destinationAmount || '0' : amountExpression);
    setDestinationAmount(amountExpression);
    setConfirmedTransferKey('');
    setActiveAmount((current) =>
      current === 'source' ? 'destination' : current === 'destination' ? 'source' : current,
    );
  }

  // handleSave receives no parameters and posts the current entry draft.
  async function handleSave() {
    if (!canSave || (!initial && !selectedAccount)) {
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
    if (initial && edit) {
      const patch: EntryUpdateInput = {
        ...(monetaryChanged
          ? {
              accountId: accountId,
              amountCents,
              transactionCurrency: transferCurrency,
              accountCurrency: transferCurrency,
              exchangeRate: '',
              ...(isTransfer ? { destinationAccountId, transferLegs } : {}),
            }
          : {}),
        ...(selectedSubjectId !== initial.subjectId ? { subjectId: selectedSubjectId } : {}),
        ...(selectedCategoryId !== (initial.categoryId ?? '') ? { categoryId: selectedCategoryId } : {}),
        ...(occurredAt !== originalTime ? { occurredAt: toSafeISOString(occurredAt) } : {}),
        ...(note !== (initial.note ?? '') ? { note } : {}),
        ...(merchant !== (initial.merchant ?? '') ? { merchant } : {}),
        ...(tags !== (initial.tags?.join(', ') ?? '') ? { tags: normalizedTags } : {}),
      };
      allowExit.current = true;
      if (!(await edit.onSave(patch))) allowExit.current = false;
      return;
    }
    if (!selectedAccount) return;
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

  const sourceCurrencyControl = (
    <RecordChoiceField
      variant="currency"
      label={t(isTransfer ? 'mobile.record.sourceCurrency' : 'mobile.record.currency')}
      value={transferCurrency}
      choices={(historicalLocked ? [transferCurrency] : sourceCurrencies).map((item) => ({ value: item, label: item }))}
      onChange={(value) => {
        if (selectedAccount) setAccountId(selectedAccount.id);
        setSourceBookId(selectedBookId);
        setCurrency(value);
        setReportingAmount('');
        setConfirmedTransferKey('');
      }}
    />
  );
  const destinationCurrencyControl = (
    <RecordChoiceField
      variant="currency"
      label={t('mobile.record.destinationCurrency')}
      value={destinationCurrency}
      choices={(historicalLocked ? [destinationCurrency] : destinationCurrencies).map((item) => ({
        value: item,
        label: item,
      }))}
      onChange={(value) => {
        if (destinationAccount) setDestinationAccountId(destinationAccount.id);
        setDestinationBookId(selectedBookId);
        setDestinationCurrencyChoice(value);
        setDestinationAmount('');
        setReportingAmount('');
        setConfirmedTransferKey('');
      }}
    />
  );
  const accountControl = (side: 'source' | 'destination') => (
    <RecordAccountControl
      name={displayAccount(side === 'source' ? selectedAccount : destinationAccount)}
      label={t(side === 'source' ? 'mobile.record.account' : 'mobile.record.destination')}
      disabled={historicalLocked}
      expanded={accountPickerMode === side}
      onClick={() => setAccountPickerMode(side)}
    />
  );
  const subjectControl = (
    <RecordChoiceField
      icon={<Users size={18} />}
      label={t('mobile.record.subject')}
      value={selectedSubjectId}
      choices={activeSubjects.map((subject) => ({ value: subject.id, label: subject.name }))}
      placeholder={t(activeSubjects.length ? 'mobile.subjects.choose' : 'mobile.subjects.empty')}
      onChange={(value) => setSubjectSelection({ bookId: selectedBookId, subjectId: value })}
    />
  );
  const noteField = (
    <label className="noteLine">
      <FileText size={18} aria-hidden="true" />
      <input aria-label={t('common.note')} {...noteInput} placeholder={t('mobile.record.notePlaceholder')} />
    </label>
  );
  const noteControl = edit ? (
    <div className="recordEditMeta">
      {noteField}
      <label className="noteLine">
        <span>{t('mobile.entryDetail.merchant')}</span>
        <input aria-label={t('mobile.entryDetail.merchant')} {...merchantInput} />
      </label>
      <label className="noteLine">
        <span>{t('mobile.transactions.tags')}</span>
        <input aria-label={t('mobile.transactions.tags')} {...tagsInput} />
      </label>
    </div>
  ) : (
    noteField
  );
  const amountControl = (target: AmountTarget, label: string) => (
    <RecordAmountInput
      className={'recordAmountInput' + (amountTarget === target ? ' recordAmountActive' : '')}
      label={label}
      disabled={historicalLocked}
      value={readAmount(target)}
      onActivate={() => setActiveAmount(target)}
      onCommit={(value) => writeAmount(target, value)}
    />
  );
  const rate =
    amountCents > 0 && parsedDestinationAmount > 0
      ? new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 6, maximumSignificantDigits: 6 }).format(
          parsedDestinationAmount / amountCents,
        )
      : '';
  const targetLabel =
    amountTarget === 'reporting'
      ? t('mobile.record.transferReportingAmount')
      : isTransfer
        ? t(amountTarget === 'source' ? 'mobile.record.from' : 'mobile.record.to')
        : t('common.amount');

  return (
    <section
      className={'tabPanel recordEntryPanel' + (edit ? ' recordEditPanel' : '')}
      aria-label={t(edit ? 'mobile.transactions.editDetails' : 'mobile.record.title')}
    >
      <div className="recordComposer">
        <div className="recordFields" role="group" aria-label={t('mobile.record.fields')}>
          <RecordTopBar
            books={edit ? books.filter((book) => book.id === initial?.bookId) : books}
            bookId={selectedBookId}
            occurredAt={occurredAt}
            timestamp={
              initial && occurredAt === originalTime
                ? utcTimestamp(initial.occurredAt)
                : localInputTimestamp(occurredAt)
            }
            onBookChange={(value) => {
              setActiveAmount('source');
              setSelectedBookId(value);
            }}
            onDateChange={setOccurredAt}
          />
          {edit ? (
            <div className="recordEditHeader">
              <strong>{t('mobile.transactions.types.' + initial?.type)}</strong>
              <button type="button" className="mobileSecondaryButton" onClick={requestCancel}>
                {t('common.cancel')}
              </button>
            </div>
          ) : (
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
                  {t('mobile.record.types.' + type.id)}
                </button>
              ))}
            </div>
          )}
          {historicalLocked ? <p className="mobileSearchMessage">{t('mobile.transactions.historicalLocked')}</p> : null}
          <div className={'recordGrid' + (isTransfer ? ' recordGridTransfer' : '')}>
            {isTransfer ? (
              <section className="recordTransferEntry">
                <div className={'recordTransferLeg' + (amountTarget === 'source' ? ' recordLegActive' : '')}>
                  <div className="recordLegContext">
                    <strong>{t('mobile.record.from')}</strong>
                    {accountControl('source')}
                  </div>
                  <div className="recordMoneyLine">
                    {sourceCurrencyControl}
                    {amountControl('source', t('mobile.record.transferSourceAmount'))}
                  </div>
                </div>
                <div className="recordTransferFlow">
                  <ArrowDown size={17} aria-hidden="true" />
                  <span>
                    {isFXTransfer
                      ? rate
                        ? t('mobile.record.impliedRate', {
                            source: transferCurrency,
                            rate,
                            destination: destinationCurrency,
                          })
                        : t('mobile.record.enterBothAmounts')
                      : t('mobile.record.sameCurrency')}
                  </span>
                  <button
                    className="recordSwap"
                    type="button"
                    disabled={historicalLocked || !selectedAccount || !destinationAccount}
                    aria-label={t('mobile.record.swap')}
                    onClick={swapTransfer}
                  >
                    <ArrowLeftRight size={17} aria-hidden="true" />
                    {t('mobile.record.swap')}
                  </button>
                </div>
                <div className={'recordTransferLeg' + (amountTarget === 'destination' ? ' recordLegActive' : '')}>
                  <div className="recordLegContext">
                    <strong>{t('mobile.record.to')}</strong>
                    {accountControl('destination')}
                  </div>
                  <div className="recordMoneyLine">
                    {destinationCurrencyControl}
                    {amountControl('destination', t('mobile.record.transferDestinationAmount'))}
                  </div>
                </div>
                {needsReportingAmount ? (
                  <label className="recordReportingAmount">
                    <span>
                      {t('mobile.record.transferReportingAmount')} · {selectedBookCurrency}
                    </span>
                    {amountControl('reporting', t('mobile.record.transferReportingAmount'))}
                  </label>
                ) : null}
                {isFXTransfer && !historicalLocked ? (
                  <label className="recordFeeCheck">
                    <input
                      type="checkbox"
                      checked={noTransferFee}
                      onChange={(event) => setConfirmedTransferKey(event.target.checked ? transferKey : '')}
                    />
                    <span>{t('mobile.record.transferNoFee')}</span>
                  </label>
                ) : null}
                <div className="recordTransferSubject">{subjectControl}</div>
                {noteControl}
              </section>
            ) : (
              <>
                <section className="selectedCategoryCard" aria-label={t('mobile.record.selectedCategory')}>
                  <div className="recordSelectedCategory">
                    <span>{categoryIcon(selectedCategory?.catalogKey ?? selectedCategory?.name ?? recordType)}</span>
                    <strong title={selectedCategory?.name}>
                      {selectedCategory?.name ?? t('mobile.record.categoryFallback')}
                    </strong>
                  </div>
                  <div className="recordMoneyLine">
                    {sourceCurrencyControl}
                    {amountControl('source', t('common.amount'))}
                  </div>
                </section>
                <RecordCategoryBrowser
                  shortcuts={shortcuts}
                  selectedId={selectedCategory?.id}
                  canManage={canManageCategories}
                  key={selectedBookId + recordType}
                  categories={selectableCategories}
                  sourceCategories={categories}
                  onSelect={applyCategoryPreference}
                  onManage={() => setCategorySheetMode('manage')}
                />
                <div className="recordContext">
                  <div className="recordContextChips">
                    {accountControl('source')}
                    {subjectControl}
                  </div>
                  {noteControl}
                </div>
              </>
            )}
            {historicalLocked ? (
              <button type="button" className="recordSaveKey" disabled={!canSave || isBusy} onClick={handleSave}>
                {t('mobile.transactions.saveDetails')}
              </button>
            ) : (
              <RecordAmountPad
                key={[
                  selectedBookId,
                  recordType,
                  amountTarget,
                  selectedAccount?.id,
                  transferCurrency,
                  destinationAccount?.id,
                  destinationCurrency,
                ].join(':')}
                value={readAmount(amountTarget)}
                target={targetLabel}
                currency={amountTargetCurrency}
                canSave={canSave && !isBusy}
                onKeyPress={handleKeyPress}
                onApply={(value) => writeAmount(amountTarget, value)}
                onSave={handleSave}
                saveLabel={edit ? t('mobile.transactions.saveDetails') : undefined}
              />
            )}
          </div>
        </div>
      </div>

      {edit && dataRouter ? (
        <EditNavigationGuard dirty={dirty} allowExit={allowExit} bookId={initial?.bookId ?? selectedBookId} />
      ) : null}
      {edit ? (
        <ConfirmDialog
          open={discardOpen}
          title={t('mobile.transactions.discardEdit')}
          description={t('mobile.transactions.discardEditBody')}
          confirmLabel={t('mobile.transactions.discardEdit')}
          cancelLabel={t('common.cancel')}
          onCancel={() => setDiscardOpen(false)}
          onConfirm={() => {
            allowExit.current = true;
            edit.onCancel();
          }}
        />
      ) : null}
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
              onDirectionChange={setCategoryDirection}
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
          <RecordCategoryBrowser
            canManage={canManageCategories}
            categories={selectableCategories}
            selectedId={selectedCategory?.id ?? ''}
            sourceCategories={categories}
            shortcuts={shortcuts}
            onManage={() => setCategorySheetMode('manage')}
            onSelect={handleSheetCategorySelect}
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
            usage={isTransfer ? transferAccountUsage : usage}
            displayName={displayAccount}
            selectedId={accountPickerMode === 'destination' ? destinationAccount?.id : selectedAccount?.id}
            onSelect={(account) => {
              if (accountPickerMode === 'destination') {
                setDestinationBookId(selectedBookId);
                setDestinationAccountId(account.id);
                setDestinationCurrencyChoice(account.currency);
                setDestinationAmount('');
              } else {
                setSourceBookId(selectedBookId);
                setAccountId(account.id);
                setCurrency(account.currency);
              }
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
