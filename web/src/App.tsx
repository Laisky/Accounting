import { lazy, useEffect, useState } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createQueryClient } from './lib/queryClient';
import { useTranslation } from 'react-i18next';
import { Navigate, Route, Routes, useLocation } from 'react-router';
import { ThemeProvider } from './contexts/ThemeContext';
import { AuthWorkspace } from './features/auth/AuthWorkspace';
import { LandingPage } from './features/landing/LandingPage';
import { reportTabPath } from './features/reports/reportWorkspaceModel';
import { MobileShell } from './features/shell/MobileShell';
import { RequireAuth } from './features/shell/RequireAuth';
import { useRuntimeConfigQuery } from './hooks/useRuntimeConfig';
import { useImeKeyboardGuard } from './hooks/useImeKeyboardGuard';
import { useSessionQuery } from './hooks/useSession';
import { logout, type AuthActor } from './lib/api/auth';
import { emptyRuntimeConfig, type RuntimeConfig } from './lib/api/runtimeConfig';

// authPaths enumerates every unauthenticated screen. AuthWorkspace derives its mode
// and step from the current one; anything else lands the visitor back on /login.
const authPaths = ['/login', '/login/totp', '/register', '/register/verify', '/recover', '/recover/confirm'];

// Route bodies are code-split so the authenticated shell bundle stays small.
const AccountsView = lazy(async () => ({ default: (await import('./features/mobile/AccountsView')).AccountsView }));
const RecordEntryView = lazy(async () => ({
  default: (await import('./features/mobile/RecordEntryView')).RecordEntryView,
}));
const HomeRoute = lazy(() => import('./features/shell/routes/HomeRoute'));
const AccountTransactionsRoute = lazy(() => import('./features/shell/routes/AccountTransactionsRoute'));
const EntryDetailRoute = lazy(() => import('./features/shell/routes/EntryDetailRoute'));
const SearchRoute = lazy(() => import('./features/shell/routes/SearchRoute'));
const MeRoute = lazy(() => import('./features/shell/routes/MeRoute'));
const ImportsRoute = lazy(() => import('./features/shell/routes/ImportsRoute'));
const SubjectRoute = lazy(() => import('./features/shell/routes/SubjectRoute'));
const ReportsRoute = lazy(() => import('./features/shell/routes/ReportsRoute'));

// App resolves the session then gates between the auth and authenticated route trees.
export function App() {
  useImeKeyboardGuard();
  return (
    <ThemeProvider>
      <AppRoutes />
    </ThemeProvider>
  );
}

function AppRoutes() {
  const { t } = useTranslation();
  const location = useLocation();
  const runtimeConfigQuery = useRuntimeConfigQuery();
  const sessionQuery = useSessionQuery();
  const runtimeConfig = runtimeConfigQuery.data ?? emptyRuntimeConfig;
  const [actorOverride, setActorOverride] = useState<AuthActor | null>();
  const [skipAuthReturn, setSkipAuthReturn] = useState(false);
  const activeActor = skipAuthReturn ? null : (actorOverride ?? sessionQuery.data?.actor ?? null);

  // handleLogout receives no parameters, clears the active session, and returns no value.
  async function handleLogout() {
    await logout();
    setSkipAuthReturn(true);
    setActorOverride(null);
  }

  // handleAuthenticated receives the signed-in actor and clears any logout-only redirect state.
  function handleAuthenticated(nextActor: AuthActor) {
    setSkipAuthReturn(false);
    setActorOverride(nextActor);
  }

  // Hold on the splash until the session resolves so an authenticated deep link
  // lands directly on its page instead of flashing the login form first.
  if (!sessionQuery.isFetched || !runtimeConfigQuery.isFetched) {
    return (
      <main className="shell authShell">
        <section className="authLayout" aria-label={t('common.loadingSessionLabel')}>
          <div className="authBrief">
            <p className="eyebrow">{t('common.accessEyebrow')}</p>
            <h1>{t('common.checkingSession')}</h1>
          </div>
        </section>
      </main>
    );
  }

  return (
    <Routes>
      <Route
        path="/"
        element={activeActor ? <Navigate to="/home" replace /> : <LandingPage runtimeConfig={runtimeConfig} />}
      />
      {authPaths.map((path) => (
        <Route
          key={path}
          path={path}
          element={
            activeActor ? (
              <Navigate to={authReturnPath(location.state) ?? '/home'} replace />
            ) : isCentralSSOOnly(runtimeConfig) ? (
              <CentralSSORedirect />
            ) : (
              <AuthWorkspace runtimeConfig={runtimeConfig} onAuthenticated={handleAuthenticated} />
            )
          }
        />
      ))}
      <Route
        element={
          <ProtectedShell
            actor={activeActor}
            onLogout={handleLogout}
            runtimeConfig={runtimeConfig}
            skipAuthReturn={skipAuthReturn}
          />
        }
      >
        <Route path="/home" element={<HomeRoute />} />
        <Route path="/accounts" element={<AccountsView />} />
        <Route path="/accounts/:accountId/transactions" element={<AccountTransactionsRoute />} />
        <Route path="/record" element={<RecordEntryView />} />
        <Route path="/reports" element={<Navigate to={reportTabPath('category') + location.search} replace />} />
        <Route path="/reports/:dimension" element={<ReportsRoute />} />
        <Route path="/imports" element={<ImportsRoute />} />
        <Route path="/me" element={<MeRoute />} />
        <Route path="/me/profile" element={<MeRoute />} />
        <Route path="/me/security" element={<MeRoute />} />
        <Route path="/search" element={<SearchRoute />} />
        <Route path="/subjects/:subjectId" element={<SubjectRoute />} />
        <Route path="/subjects/:subjectId/edit" element={<SubjectRoute editing />} />
        <Route path="/entries/:entryId" element={<EntryDetailRoute />} />
        <Route path="/entries/:entryId/edit" element={<EntryDetailRoute editing />} />
      </Route>
      <Route
        path="*"
        element={
          activeActor ? (
            <Navigate to="/home" replace />
          ) : (
            <RequireAuth actor={activeActor} skipAuthReturn={skipAuthReturn}>
              <></>
            </RequireAuth>
          )
        }
      />
    </Routes>
  );
}

function isCentralSSOOnly(config: RuntimeConfig): boolean {
  return (
    !config.auth.emailLoginEnabled &&
    !config.auth.emailRegisterEnabled &&
    !config.features.passkeyEnabled &&
    config.features.externalSsoEnabled &&
    config.sso.startPath === '/api/v1/auth/sso/start'
  );
}

function CentralSSORedirect() {
  const { t } = useTranslation();
  useEffect(() => {
    window.location.replace('/api/v1/auth/sso/start');
  }, []);
  return (
    <main className="shell authShell">
      <section className="authLayout" aria-label={t('auth.a11y.authentication')}>
        <div className="authBrief">
          <h1>{t('auth.methods.externalSso')}</h1>
          <a href="/api/v1/auth/sso/start">{t('auth.tabs.signIn')}</a>
        </div>
      </section>
    </main>
  );
}

type ProtectedShellProps = {
  actor: AuthActor | null;
  onLogout: () => Promise<void>;
  runtimeConfig: RuntimeConfig | null;
  skipAuthReturn: boolean;
};

// ProtectedShell gates the authenticated layout route and mounts the mobile workspace shell.
function ProtectedShell({ actor, onLogout, runtimeConfig, skipAuthReturn }: ProtectedShellProps) {
  return (
    <RequireAuth actor={actor} skipAuthReturn={skipAuthReturn}>
      {actor ? (
        <ActorWorkspace key={actor.userId} actor={actor} onLogout={onLogout} runtimeConfig={runtimeConfig} />
      ) : null}
    </RequireAuth>
  );
}

// A fresh private cache per authenticated actor isolates all book/reference/transaction
// queries, including late mutation responses from a previous workspace.
function ActorWorkspace({
  actor,
  onLogout,
  runtimeConfig,
}: Omit<ProtectedShellProps, 'skipAuthReturn' | 'actor'> & { actor: AuthActor }) {
  const [client] = useState(createQueryClient);
  return (
    <QueryClientProvider client={client}>
      <MobileShell actor={actor} onLogout={onLogout} runtimeConfig={runtimeConfig} />
    </QueryClientProvider>
  );
}

function authReturnPath(state: unknown): string | null {
  if (!state || typeof state !== 'object' || !('returnTo' in state)) {
    return null;
  }
  const returnTo = (state as { returnTo?: unknown }).returnTo;
  const returnToPath = typeof returnTo === 'string' ? returnTo.split('?')[0] : undefined;
  if (
    typeof returnTo !== 'string' ||
    !returnTo.startsWith('/') ||
    returnTo.startsWith('//') ||
    !returnToPath ||
    authPaths.includes(returnToPath)
  ) {
    return null;
  }
  return returnTo;
}
