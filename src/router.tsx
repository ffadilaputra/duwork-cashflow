import { lazy, Suspense, useState, type ReactElement } from 'react';
import { QueryClient, useQuery } from '@tanstack/react-query';
import {
  createRootRoute,
  createRoute,
  createRouter,
  Navigate,
  Outlet,
  redirect,
  useNavigate
} from '@tanstack/react-router';
import AppShell from './AppShell';
import ConnectScreen from './components/ConnectScreen';
import InstallPrompt from './components/InstallPrompt';
import LoadingSkeleton from './components/LoadingSkeleton';
import LoginScreen from './components/LoginScreen';
import { account, endSession } from './config/account';
import { clearConnection, getConnection, getSavedConnection } from './config/connection';
import { closeDatabase, logOut, openDatabase } from './db/open';
import { useI18n } from './i18n/context';
import { clearCache } from './offline/localCache';
import { loadFailed, loadQueue } from './offline/syncQueue';

const SharedReportPage = lazy(() => import('./features/report/SharedReportPage'));

export const queryClient = new QueryClient();

// Lets /connect open while a built-in database would otherwise redirect away
// from it. Never reset: changing database ends by reloading the page.
let changingDatabase = false;

/** Undefined when the database is built in: there is no choice to change. */
function useChangeDatabase() {
  const { t } = useI18n();
  const navigate = useNavigate();
  if (!getSavedConnection()) return undefined;
  return async () => {
    const unsaved = loadQueue().length + loadFailed().length;
    const question =
      unsaved > 0 ? t('changeDbUnsaved', { count: unsaved }) : t('changeDbConfirm');
    if (!confirm(question)) return;
    await queryClient.cancelQueries();
    await closeDatabase();
    clearConnection();
    changingDatabase = true;
    // Leave first: the screens must be gone before their data is.
    await navigate({ to: '/connect' });
    queryClient.clear();
    clearCache();
    // The account was inside that database, so it goes too.
    endSession();
  };
}

/** Opens the chosen database, then shows the app on top of it. */
function DatabaseGate() {
  const { t } = useI18n();
  const changeDatabase = useChangeDatabase();
  const [connection] = useState(getConnection);
  const opening = useQuery({
    queryKey: ['database', connection],
    queryFn: () => openDatabase(connection!, account!),
    enabled: connection !== null,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    networkMode: 'always',
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    structuralSharing: false
  });

  if (opening.data) return <AppShell db={opening.data} onChangeDatabase={changeDatabase} />;
  if (!opening.error) return <LoadingSkeleton />;
  return (
    <div className="connect-screen">
      <div className="connect-card" role="alert">
        <p>
          {opening.error.name === 'AlreadyOpenError'
            ? t('errAlreadyOpen')
            : t('errSqliteOpen', { reason: opening.error.message })}
        </p>
        <button
          className="btn btn--primary"
          type="button"
          disabled={opening.isFetching}
          onClick={() => void opening.refetch()}
        >
          {t('failedRetry')}
        </button>
        {changeDatabase && (
          <button className="btn btn--secondary" type="button" onClick={changeDatabase}>
            {t('changeDbLabel')}
          </button>
        )}
        <button className="btn btn--secondary" type="button" onClick={() => void logOut()}>
          {t('logOut')}
        </button>
      </div>
    </div>
  );
}

const rootRoute = createRootRoute({
  component: () => (
    <>
      <InstallPrompt />
      <Outlet />
    </>
  ),
  notFoundComponent: () => <Navigate to="/" />
});

/** Nobody is logged in here, so there is no cache or queue to give up. */
function Login({ initialMode }: { initialMode?: 'newPassword' }) {
  const navigate = useNavigate();
  return (
    <LoginScreen
      initialMode={initialMode}
      onChangeDatabase={
        getSavedConnection()
          ? () => {
              clearConnection();
              // Falls back to the built-in database, on this same page.
              if (getConnection()) window.location.reload();
              else void navigate({ to: '/connect' });
            }
          : undefined
      }
    />
  );
}

// Connect a database, then register or log in to it, then the app. Each step
// sends you back to the first one that is missing.
const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  beforeLoad: () => {
    if (!getConnection()) throw redirect({ to: '/connect' });
    if (account) throw redirect({ to: '/' });
  },
  component: () => <Login />
});

/** Opened from the Supabase reset email. */
const resetPasswordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/reset-password',
  beforeLoad: () => {
    if (getConnection()?.kind !== 'supabase') throw redirect({ to: '/connect' });
    if (account) throw redirect({ to: '/' });
  },
  component: () => <Login initialMode="newPassword" />
});

const connectRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/connect',
  beforeLoad: () => {
    if (getConnection() && !changingDatabase) throw redirect({ to: '/' });
  },
  component: function Connect() {
    // Only passing through, on the way to the built-in database.
    if (getConnection()) return null;
    // Clears any login left from another database, and goes on to the login page.
    return <ConnectScreen onConnected={endSession} />;
  }
});

/** A public link: open to anyone, logged in or not. */
const sharedRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/shared/$id',
  component: function Shared(): ReactElement {
    const { id } = sharedRoute.useParams();
    return (
      <Suspense fallback={<LoadingSkeleton />}>
        <SharedReportPage id={id} />
      </Suspense>
    );
  }
});

const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'app',
  beforeLoad: () => {
    if (!getConnection()) throw redirect({ to: '/connect' });
    if (!account) throw redirect({ to: '/login' });
  },
  component: DatabaseGate
});

// The app shell stays mounted across these and picks the screen from the
// address, so switching tabs never reopens the database.
const inApp = { getParentRoute: () => appRoute };

const routeTree = rootRoute.addChildren([
  loginRoute,
  resetPasswordRoute,
  connectRoute,
  sharedRoute,
  appRoute.addChildren([
    createRoute({ ...inApp, path: '/' }),
    createRoute({ ...inApp, path: '/accounts' }),
    createRoute({ ...inApp, path: '/debts' }),
    createRoute({ ...inApp, path: '/savings' }),
    createRoute({ ...inApp, path: '/report' })
  ])
]);

export const router = createRouter({ routeTree });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
