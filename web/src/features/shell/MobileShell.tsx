import { useRouteQuery, withBook } from '@/lib/routeQuery';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Outlet, useLocation, useNavigate } from 'react-router';
import { AppErrorBoundary } from '@/components/AppErrorBoundary';
import { LoadingOverlay } from '@/components/LoadingOverlay';
import { Sheet } from '@/components/ui';
import { Notification } from '@/components/ui/Notification';
import { BookProvider, useBook } from '@/contexts/BookContext';
import { NoticeProvider, useNotice } from '@/contexts/NoticeContext';
import { SessionProvider, useSession } from '@/contexts/SessionContext';
import { useThemeContext } from '@/contexts/ThemeContext';
import { canMutateEntry, entryDetailTitle } from '@/features/mobile/entry-detail-utils';
import { MobileBottomNav } from '@/features/mobile/MobileBottomNav';
import { MobileWorkspaceHeader } from '@/features/mobile/MobileWorkspaceHeader';
import { mobileRoutes, type MobileTab } from '@/features/mobile/mobile-workspace-utils';
import { useAccountsQuery } from '@/hooks/useAccounts';
import { useEntryDetail } from '@/hooks/useEntries';
import { useGlobalShortcuts } from '@/hooks/useGlobalShortcuts';
import { usePrepareStarterAccount } from '@/hooks/usePrepareStarterAccount';
import type { AuthActor } from '@/lib/api/auth';
import type { RuntimeConfig } from '@/lib/api/runtimeConfig';
import '@/features/mobile/mobile-shell.css';
import '@/features/mobile/mobile-navigation.css';
import '@/features/mobile/mobile-account.css';
import '@/features/mobile/mobile-home.css';
import type { ShellOutletContext } from './shellOutlet';
import { useShellChrome } from './useShellChrome';

type MobileShellProps = {
  actor: AuthActor;
  onLogout: () => Promise<void>;
  runtimeConfig: RuntimeConfig | null;
};

// MobileShell composes the authenticated providers and renders the mobile workspace frame.
export function MobileShell({ actor, onLogout, runtimeConfig }: MobileShellProps) {
  return (
    <SessionProvider actor={actor} runtimeConfig={runtimeConfig} onLogout={onLogout}>
      <BookProvider>
        <NoticeProvider>
          <ShellFrame />
        </NoticeProvider>
      </BookProvider>
    </SessionProvider>
  );
}

// ShellFrame renders the contextual header, notices, routed body, and bottom navigation.
function ShellFrame() {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const { themeMode } = useThemeContext();
  const { selectedBook } = useBook();
  const { actor } = useSession();
  const { error, status, undo, runUndo, clearNotice } = useNotice();
  const chrome = useShellChrome();
  const { accountDetailId, activeTab, entryDetailId, entryEditMode, isSearchOpen, searchQuery } = chrome;
  const { prepare: prepareAccount } = usePrepareStarterAccount();

  const accountsQuery = useAccountsQuery();
  const accountName = accountDetailId
    ? accountsQuery.data?.find((account) => account.id === accountDetailId)?.name
    : undefined;

  // Header and routed detail share one exact row; ordinary routes never fetch a feed.
  const { entry: titleEntry } = useEntryDetail(selectedBook?.id, entryDetailId ?? null);
  const entryTitle = entryDetailTitle(titleEntry, t('mobile.entryDetail.title'), t);

  const [isWorkspaceMenuOpen, setWorkspaceMenuOpen] = useState(false);
  const { params, patch } = useRouteQuery();
  const [processingLabel, setProcessingLabel] = useState('');
  const isShortcutsOpen = params.get('shortcuts') === '1';
  function setShortcutsOpen(open: boolean) {
    patch({ shortcuts: open ? '1' : null, book: selectedBook?.id ?? null });
  }
  const contentRef = useRef<HTMLDivElement>(null);

  useGlobalShortcuts({
    onNewEntry: () => {
      closeMenu();
      if (!entryEditMode) navigate(withBook('/record', selectedBook?.id));
    },
    onSearch: () => {
      if (!entryEditMode) handleOpenSearch();
    },
    onShowHelp: () => setShortcutsOpen(true),
  });

  useEffect(() => {
    if (contentRef.current) {
      contentRef.current.scrollTop = 0;
    }
  }, [location.pathname]);

  const editExitRef = useRef<(() => void) | null>(null);
  const registerEditExit = useCallback((exit: (() => void) | null) => {
    editExitRef.current = exit;
  }, []);
  const isRecordEntryMode =
    entryEditMode || (!isSearchOpen && activeTab === 'record' && !accountDetailId && !entryDetailId);
  const shellThemeClass = themeMode === 'system' ? '' : `mobileShellTheme${themeMode === 'dark' ? 'Dark' : 'Light'}`;
  const canEditContext = entryDetailId
    ? canMutateEntry(selectedBook?.role, actor.userId, titleEntry)
    : Boolean(selectedBook && selectedBook.role !== 'viewer');
  const editTargetLabel = entryDetailId ? t('mobile.menu.editEntry') : t('mobile.menu.editBook');

  function closeMenu() {
    setWorkspaceMenuOpen(false);
  }

  function openTab(tab: MobileTab) {
    closeMenu();
    navigate(withBook(mobileRoutes[tab], selectedBook?.id));
  }

  function handleOpenSearch() {
    closeMenu();
    const search = searchQuery ? `?${new URLSearchParams({ query: searchQuery }).toString()}` : '';
    const returnTo =
      location.pathname === '/search' ? searchReturnTo(location.state) : location.pathname + location.search;
    navigate(withBook('/search' + search, selectedBook?.id), { state: returnTo ? { returnTo } : undefined });
  }

  function handleEditContext() {
    closeMenu();
    if (entryDetailId) {
      navigate(withBook('/entries/' + encodeURIComponent(entryDetailId) + '/edit', selectedBook?.id));
      return;
    }

    navigate(withBook('/accounts?section=ledgers', selectedBook?.id));
  }

  const outletContext: ShellOutletContext = { setProcessing: setProcessingLabel, registerEditExit };

  return (
    <main className={`mobileShell ${shellThemeClass}`.trim()}>
      <section
        className={`phoneFrame ${isRecordEntryMode ? 'phoneFrameRecord' : ''}${entryEditMode ? ' phoneFrameEdit' : ''}`}
        aria-label={t('mobile.a11y.workspace')}
      >
        <MobileWorkspaceHeader
          accountName={accountName}
          canEditContext={canEditContext}
          editTargetLabel={editTargetLabel}
          entryTitle={entryTitle}
          isWorkspaceMenuOpen={isWorkspaceMenuOpen}
          onBackAccount={() => {
            closeMenu();
            navigate(withBook('/accounts', selectedBook?.id));
          }}
          onBackEntry={() => {
            closeMenu();
            if (entryEditMode) {
              if (editExitRef.current) editExitRef.current();
              else navigate(withBook('/entries/' + encodeURIComponent(entryDetailId ?? ''), selectedBook?.id));
              return;
            }
            navigate(withBook('/home', selectedBook?.id));
          }}
          onCloseWorkspaceMenu={closeMenu}
          onEditContext={handleEditContext}
          onOpenAccounts={() => openTab('accounts')}
          onOpenSearch={handleOpenSearch}
          onPrepareAccount={() => {
            closeMenu();
            void prepareAccount();
          }}
          onToggleWorkspaceMenu={() => setWorkspaceMenuOpen((current) => !current)}
        />

        {error || status ? (
          <Notification
            message={error || status}
            tone={error ? 'error' : 'success'}
            className={error ? 'mobileNotice mobileNoticeError' : 'mobileNotice'}
            onDismiss={clearNotice}
            onUndo={undo ? runUndo : undefined}
          />
        ) : null}

        <div className={`mobileContent ${isRecordEntryMode ? 'mobileContentRecord' : ''}`} ref={contentRef}>
          <AppErrorBoundary label="route">
            <Suspense fallback={<p className="mobileSearchMessage">{t('common.processing')}</p>}>
              <Outlet context={outletContext} />
            </Suspense>
          </AppErrorBoundary>
        </div>

        {!entryEditMode ? <MobileBottomNav activeTab={activeTab} onOpenTab={openTab} /> : null}

        <LoadingOverlay active={Boolean(processingLabel)} label={processingLabel} />

        <Sheet open={isShortcutsOpen} title={t('mobile.shortcuts.title')} onClose={() => setShortcutsOpen(false)}>
          <dl className="shortcutList">
            <div>
              <dt>
                <kbd>n</kbd>
              </dt>
              <dd>{t('mobile.shortcuts.newEntry')}</dd>
            </div>
            <div>
              <dt>
                <kbd>/</kbd>
              </dt>
              <dd>{t('mobile.shortcuts.search')}</dd>
            </div>
            <div>
              <dt>
                <kbd>?</kbd>
              </dt>
              <dd>{t('mobile.shortcuts.help')}</dd>
            </div>
            <div>
              <dt>
                <kbd>Esc</kbd>
              </dt>
              <dd>{t('mobile.shortcuts.close')}</dd>
            </div>
          </dl>
        </Sheet>
      </section>
    </main>
  );
}

// searchReturnTo extracts a safe return path from router navigation state.
function searchReturnTo(state: unknown): string | null {
  if (!state || typeof state !== 'object' || !('returnTo' in state)) {
    return null;
  }

  const returnTo = (state as { returnTo?: unknown }).returnTo;
  return typeof returnTo === 'string' && returnTo.startsWith('/') && !returnTo.startsWith('/search') ? returnTo : null;
}
