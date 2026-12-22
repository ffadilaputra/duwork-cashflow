import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { SignedOutError, type Database, type Snapshot } from '../db/types';
import { loadCachedSnapshot, saveCachedSnapshot } from '../offline/localCache';
import { discardFailed, loadFailed, loadQueue, retryFailed } from '../offline/syncQueue';
import { createFinanceStore } from '../store/financeStore';
import useOnlineStatus from './useOnlineStatus';

const SNAPSHOT = ['snapshot'];

/** Connects the data logic in store/financeStore.ts to TanStack Query. */
export default function useFinanceStore(db: Database) {
  const queryClient = useQueryClient();
  const isOnline = useOnlineStatus();
  const [error, setError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [signedOut, setSignedOut] = useState(false);
  const [pendingCount, setPendingCount] = useState(() => loadQueue().length);
  const [failedCount, setFailedCount] = useState(() => loadFailed().length);

  const countChanges = useCallback(() => {
    setPendingCount(loadQueue().length);
    setFailedCount(loadFailed().length);
  }, []);

  const store = useMemo(
    () =>
      createFinanceStore(db, {
        read: () => queryClient.getQueryData<Snapshot>(SNAPSHOT) ?? loadCachedSnapshot(),
        write: (next) => {
          queryClient.setQueryData(SNAPSHOT, next);
          saveCachedSnapshot(next);
        },
        onSyncing: setSyncing,
        onQueueChange: countChanges,
        onError: setError,
        onSignedOut: () => setSignedOut(true),
        onRefused: () => void queryClient.refetchQueries({ queryKey: SNAPSHOT })
      }),
    [db, queryClient, countChanges]
  );

  const query = useQuery({
    queryKey: SNAPSHOT,
    queryFn: async ({ signal }) => {
      const next = await store.fetchMerged(signal);
      saveCachedSnapshot(next);
      return next;
    },
    initialData: loadCachedSnapshot,
    staleTime: Infinity,
    gcTime: Infinity,
    // Shows the cache at once and always checks for changes on opening.
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
    networkMode: db.needsNetwork ? 'online' : 'always'
  });
  const { refetch } = query;

  useEffect(() => {
    store.start();
    return store.stop;
  }, [store]);

  useEffect(() => {
    void store.sync();
  }, [store, isOnline]);

  useEffect(() => {
    if (!query.error) return;
    if (query.error instanceof SignedOutError) setSignedOut(true);
    setError(query.error.message);
  }, [query.error, query.errorUpdatedAt]);

  const syncNow = useCallback(async () => {
    await store.sync();
    if (!db.needsNetwork || navigator.onLine) await refetch();
  }, [store, db, refetch]);

  const refresh = useCallback(async () => {
    await refetch();
  }, [refetch]);

  const retryFailedChanges = useCallback(() => {
    retryFailed();
    countChanges();
    void syncNow();
  }, [countChanges, syncNow]);

  const discardFailedChanges = useCallback(() => {
    discardFailed();
    countChanges();
  }, [countChanges]);

  return {
    ...store,
    ...query.data,
    /** First load with nothing cached to show yet. */
    loading: query.isFetching && !query.isFetchedAfterMount && query.data.transactions.length === 0,
    /** A fetch is in flight; cached data is already on screen. */
    refreshing: query.isFetching,
    /** Whether the database can be reached; always true for one on this device. */
    isOnline: !db.needsNetwork || isOnline,
    error,
    syncing,
    signedOut,
    pendingCount,
    failedCount,
    retryFailedChanges,
    discardFailedChanges,
    syncNow,
    refresh,
    clearError: useCallback(() => setError(null), [])
  };
}
