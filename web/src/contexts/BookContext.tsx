import { useRouteQuery } from '@/lib/routeQuery';
import { createContext, useContext, useCallback, useMemo, type ReactNode } from 'react';
import { useExchangeRatesQuery } from '@/hooks/useAccounts';
import { useBooksQuery } from '@/hooks/useBooks';
import { useUserProfileQuery } from '@/hooks/useUserProfile';
import type { BookListItem } from '@/lib/api/ledger';
import {
  buildExactRateIndex,
  displayFxSnapshot,
  normalizeCurrencyCode,
  defaultDisplayCurrencies,
  displayCurrencies,
  type RateIndex,
  type FxSnapshot,
} from '@/lib/money';

type BookContextValue = {
  books: BookListItem[];
  selectedBookId: string;
  selectedBook: BookListItem | undefined;
  setSelectedBookId: (id: string) => void;
  bookCurrency: string;
  displayCurrency: string;
  rateIndex: RateIndex;
  displayRateIndex: RateIndex;
  fxSnapshot?: FxSnapshot;
  preferredDisplayCurrencies: string[];
  canManageCategories: boolean;
  isFoundationLoading: boolean;
};

const BookContext = createContext<BookContextValue | null>(null);

type BookProviderProps = {
  children: ReactNode;
};

// BookProvider owns the selected book plus its derived reporting/display currency and rate index.
export function BookProvider({ children }: BookProviderProps) {
  const booksQuery = useBooksQuery();
  const ratesQuery = useExchangeRatesQuery();
  const profileQuery = useUserProfileQuery();
  const { params, patch } = useRouteQuery();
  const requestedBookId = params.get('book');
  const setSelectedBookId = useCallback(
    (id: string) => {
      patch({ book: id || null, subject: null });
    },
    [patch],
  );

  const books = useMemo(() => booksQuery.data ?? [], [booksQuery.data]);

  const selectedBook = requestedBookId !== null ? books.find((book) => book.id === requestedBookId) : books[0];
  const bookCurrency = selectedBook?.reportingCurrency ?? 'USD';
  const baseCurrency = normalizeCurrencyCode(profileQuery.data?.baseCurrency || 'USD');
  const preferredDisplayCurrencies = useMemo(() => {
    const profile = profileQuery.data;
    const valid =
      profile?.preferredDisplayCurrencies?.filter((currency) => displayCurrencies.some((code) => code === currency)) ??
      [];
    return valid.length ? [...new Set(valid)] : [...defaultDisplayCurrencies];
  }, [profileQuery.data]);
  const displayCurrency = preferredDisplayCurrencies.includes(baseCurrency)
    ? baseCurrency
    : preferredDisplayCurrencies.includes('USD')
      ? 'USD'
      : (preferredDisplayCurrencies[0] ?? 'USD');
  const canManageCategories = selectedBook?.role === 'owner' || selectedBook?.role === 'administrator';
  const rateIndex = useMemo(() => buildExactRateIndex(ratesQuery.data ?? [], true), [ratesQuery.data]);
  const displayRateIndex = useMemo(() => buildExactRateIndex(ratesQuery.data ?? []), [ratesQuery.data]);
  const fxSnapshot = useMemo(() => displayFxSnapshot(ratesQuery.data ?? []), [ratesQuery.data]);

  const value = useMemo<BookContextValue>(
    () => ({
      books,
      selectedBookId: selectedBook?.id ?? '',
      selectedBook,
      setSelectedBookId,
      bookCurrency,
      displayCurrency,
      rateIndex,
      displayRateIndex,
      fxSnapshot,
      preferredDisplayCurrencies,
      canManageCategories,
      isFoundationLoading: booksQuery.isLoading,
    }),
    [
      books,
      selectedBook,
      setSelectedBookId,
      bookCurrency,
      displayCurrency,
      rateIndex,
      displayRateIndex,
      fxSnapshot,
      preferredDisplayCurrencies,
      canManageCategories,
      booksQuery.isLoading,
    ],
  );

  return <BookContext value={value}>{children}</BookContext>;
}

// useBook returns the selected book plus derived currency, rate index, and permissions.
export function useBook(): BookContextValue {
  const value = useContext(BookContext);
  if (!value) {
    throw new Error('useBook must be used within BookProvider');
  }

  return value;
}
