import { NotificationCenter } from '@/components/NotificationCenter';
import { SearchSelect } from '@/components/ui/SearchSelect';
import { ChevronLeft, Coins, Laptop, Moon, MoreHorizontal, Pencil, Plus, Search, Sun } from 'lucide-react';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { LanguageSelector } from '@/components/LanguageSelector';
import { IconChoiceMenu } from '@/components/IconChoiceMenu';
import { CalendarPeriod } from '@/components/Timestamp';
import { useBook } from '@/contexts/BookContext';
import { useThemeContext } from '@/contexts/ThemeContext';
import { useShellChrome } from '@/features/shell/useShellChrome';
import { useNotice } from '@/contexts/NoticeContext';
import { useUpdateUserProfileMutation } from '@/hooks/useUserProfile';
import { useDismiss } from '@/hooks/useDismiss';
import { type BookListItem } from '@/lib/api/ledger';
import { formatShortDate, type ThemeMode } from './mobile-workspace-utils';

type MobileWorkspaceHeaderProps = {
  accountName?: string;
  canEditContext: boolean;
  editTargetLabel: string;
  entryTitle: string;
  isWorkspaceMenuOpen: boolean;
  onBackAccount: () => void;
  onBackEntry: () => void;
  onCloseWorkspaceMenu: () => void;
  onEditContext: () => void;
  onOpenAccounts: () => void;
  onOpenSearch: () => void;
  onPrepareAccount: () => void;
  onToggleWorkspaceMenu: () => void;
};

// MobileWorkspaceHeader reads route chrome, book, and theme from context and returns the contextual top bar.
export function MobileWorkspaceHeader({
  accountName,
  canEditContext,
  editTargetLabel,
  entryTitle,
  isWorkspaceMenuOpen,
  onBackAccount,
  onBackEntry,
  onCloseWorkspaceMenu,
  onEditContext,
  onOpenSearch,
  onPrepareAccount,
  onToggleWorkspaceMenu,
}: MobileWorkspaceHeaderProps) {
  const { t } = useTranslation();
  const { accountDetailId, activeTab, entryDetailId, entryEditMode, isSearchOpen } = useShellChrome();
  const { books, selectedBook, setSelectedBookId } = useBook();
  const { setThemeMode, themeMode } = useThemeContext();
  const workspaceMenu = (
    <WorkspaceMenu
      canEditContext={canEditContext}
      editTargetLabel={editTargetLabel}
      isOpen={isWorkspaceMenuOpen}
      onClose={onCloseWorkspaceMenu}
      onEditContext={onEditContext}
      onThemeModeChange={setThemeMode}
      onToggle={onToggleWorkspaceMenu}
      themeMode={themeMode}
    />
  );

  if (entryDetailId) {
    return (
      <header className="mobileHeader accountHeader">
        <button
          type="button"
          aria-label={t(entryEditMode ? 'common.cancel' : 'mobile.entryDetail.back')}
          onClick={onBackEntry}
        >
          <ChevronLeft size={25} />
        </button>
        <h1>{entryEditMode ? t('mobile.transactions.editDetails') : entryTitle}</h1>
        {!entryEditMode ? (
          <div className="headerActions" aria-label={t('mobile.a11y.workspaceTools')}>
            <button
              type="button"
              aria-label={t('mobile.a11y.searchTransactions')}
              aria-expanded={isSearchOpen}
              onClick={onOpenSearch}
            >
              <Search size={22} />
            </button>
            <NotificationCenter />
            {workspaceMenu}
          </div>
        ) : (
          <NotificationCenter />
        )}
      </header>
    );
  }

  if (activeTab === 'accounts') {
    return (
      <header className="mobileHeader accountHeader">
        {accountDetailId ? (
          <button type="button" aria-label={t('mobile.accountDetail.back')} onClick={onBackAccount}>
            <ChevronLeft size={25} />
          </button>
        ) : (
          <button
            type="button"
            aria-label={t('mobile.a11y.searchTransactions')}
            aria-expanded={isSearchOpen}
            onClick={onOpenSearch}
          >
            <Search size={22} />
          </button>
        )}
        <h1>{accountName ?? t('mobile.nav.accounts')}</h1>
        <div className="headerActions" aria-label={t('mobile.a11y.workspaceTools')}>
          {accountDetailId ? (
            <button
              type="button"
              aria-label={t('mobile.accountDetail.searchAccount')}
              aria-expanded={isSearchOpen}
              onClick={onOpenSearch}
            >
              <Search size={22} />
            </button>
          ) : (
            <button
              type="button"
              aria-label={t('mobile.accounts.prepareAccount')}
              onClick={onPrepareAccount}
              disabled={selectedBook?.role === 'viewer'}
            >
              <Plus size={25} />
            </button>
          )}
          <NotificationCenter />
          {workspaceMenu}
        </div>
      </header>
    );
  }

  const today = new Date();
  return (
    <header className="mobileHeader">
      <div>
        {activeTab === 'record' ? (
          <h2 className="recordChromeTitle">{t('mobile.nav.record')}</h2>
        ) : (
          <>
            <BookSwitcher books={books} onSelectBook={setSelectedBookId} selectedBook={selectedBook} />
            <p>
              <CalendarPeriod value={today.toISOString().slice(0, 10)}>{formatShortDate(today)}</CalendarPeriod>
            </p>
          </>
        )}
      </div>
      <div className="headerActions" aria-label={t('mobile.a11y.workspaceTools')}>
        <button
          type="button"
          aria-label={t('mobile.a11y.searchTransactions')}
          aria-expanded={isSearchOpen}
          onClick={onOpenSearch}
        >
          <Search size={24} />
        </button>
        <NotificationCenter />
        {workspaceMenu}
      </div>
    </header>
  );
}

// BookSwitcher receives visible books and returns the header ledger selector.
function BookSwitcher({
  books,
  onSelectBook,
  selectedBook,
}: {
  books: BookListItem[];
  onSelectBook: (bookId: string) => void;
  selectedBook?: BookListItem;
}) {
  const { t } = useTranslation();
  return (
    <label className="bookSwitcher">
      <SearchSelect
        className="bookButton"
        aria-label={t('mobile.a11y.switchBook')}
        value={selectedBook?.id ?? ''}
        disabled={!books.length}
        onChange={(event) => onSelectBook(event.target.value)}
      >
        {books.length ? (
          books.map((book) => (
            <option key={book.id} value={book.id}>
              {book.name}
            </option>
          ))
        ) : (
          <option value="">{t('common.noBookYet')}</option>
        )}
      </SearchSelect>
    </label>
  );
}

// WorkspaceMenu receives workspace tools state and returns the right-header action menu.
function WorkspaceMenu({
  canEditContext,
  editTargetLabel,
  isOpen,
  onClose,
  onEditContext,
  onThemeModeChange,
  onToggle,
  themeMode,
}: {
  canEditContext: boolean;
  editTargetLabel: string;
  isOpen: boolean;
  onClose: () => void;
  onEditContext: () => void;
  onThemeModeChange: (mode: ThemeMode) => void;
  onToggle: () => void;
  themeMode: ThemeMode;
}) {
  const { t } = useTranslation();
  const rootRef = useRef<HTMLDivElement>(null);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const { displayCurrency, preferredDisplayCurrencies } = useBook();
  const { notifyStatus, notifyError } = useNotice();
  const updateProfile = useUpdateUserProfileMutation();
  async function changeCurrency(currency: string) {
    if (currency === displayCurrency) {
      onClose();
      menuTriggerRef.current?.focus();
      return;
    }
    try {
      await updateProfile.mutateAsync({ baseCurrency: currency });
      onClose();
      menuTriggerRef.current?.focus();
      notifyStatus(t('mobile.status.profileCurrencyUpdated'));
    } catch {
      notifyError(t('mobile.error.profileCurrencyFailed'));
    }
  }
  // Close when the user points outside the menu or presses Escape, matching common popover UX.
  useDismiss(isOpen, rootRef, onClose);
  return (
    <div className="workspaceMenuRoot" ref={rootRef}>
      <button
        type="button"
        ref={menuTriggerRef}
        aria-controls="workspace-menu"
        aria-expanded={isOpen}
        aria-haspopup="true"
        aria-label={t('mobile.a11y.moreOptions')}
        onClick={onToggle}
      >
        <MoreHorizontal size={25} />
      </button>
      {isOpen ? (
        <div className="workspaceMenu" id="workspace-menu" aria-label={t('mobile.menu.label')}>
          <button className="workspaceMenuAction" type="button" disabled={!canEditContext} onClick={onEditContext}>
            <Pencil size={17} />
            <span>{editTargetLabel}</span>
          </button>
          <LanguageSelector className="workspaceMenuLanguage" compact />
          <IconChoiceMenu
            className="workspaceMenuTheme"
            label={t('mobile.menu.theme')}
            icon={{ system: Laptop, light: Sun, dark: Moon }[themeMode]}
            value={themeMode}
            choices={[
              { value: 'system', label: t('mobile.menu.themeSystem'), icon: Laptop },
              { value: 'light', label: t('mobile.menu.themeLight'), icon: Sun },
              { value: 'dark', label: t('mobile.menu.themeDark'), icon: Moon },
            ]}
            onChange={onThemeModeChange}
          />
          <IconChoiceMenu
            className="workspaceMenuCurrency"
            label={t('mobile.fx.displayCurrency') + ': ' + displayCurrency}
            icon={Coins}
            triggerText={displayCurrency}
            value={displayCurrency}
            disabled={updateProfile.isPending}
            choices={preferredDisplayCurrencies.map((currency) => ({ value: currency, label: currency, icon: Coins }))}
            onChange={(currency) => void changeCurrency(currency)}
          />
        </div>
      ) : null}
    </div>
  );
}
