import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useAuth } from './AuthContext';
import { apiService, STAFFLY_SCOPE_CHANGED_EVENT } from '@/lib/api';
import { getActiveCompanySlug } from '@/utils/navigation';
import {
  subscribeISTDateChange,
  subscribeServerTime,
} from '@/services/serverTime';
import {
  buildLeaveBalanceScopeKey,
  buildLeaveBalanceStorageKey,
  createEmptyLeaveBalance,
  createInitialYearLeaveBalanceEntry,
  getAvailableLeaveBalanceYears,
  getCurrentISTCalendarYear,
  normalizeBackendLeaveBalanceResponse,
  sanitizeLeaveBalanceErrorMessage,
  validateCalendarYear,
  type LeaveBalance,
  type YearLeaveBalanceEntry,
} from '@/utils/leaveBalance';

export type { LeaveBalance, LeaveBalanceBucket, YearLeaveBalanceEntry } from '@/utils/leaveBalance';

export interface LoadLeaveBalanceOptions {
  year?: number;
  force?: boolean;
  signal?: AbortSignal;
}

interface LeaveBalanceContextType {
  leaveBalance: LeaveBalance;
  currentISTYear: number;
  availableYears: number[];
  balancesByYear: Record<number, YearLeaveBalanceEntry>;
  isLoading: boolean;
  error: string | null;
  getBalanceEntryForYear: (year: number) => YearLeaveBalanceEntry;
  loadLeaveBalance: (
    yearOrOptions?: number | LoadLeaveBalanceOptions,
  ) => Promise<void>;
  fetchLeaveBalanceForYear: (
    year: number,
    options?: { force?: boolean; signal?: AbortSignal },
  ) => Promise<YearLeaveBalanceEntry>;
  refreshLeaveBalance: (year?: number) => Promise<void>;
  invalidateLeaveBalanceYears: (years?: number[]) => void;
}

const MAX_CACHED_YEARS_IN_MEMORY = 10;
const MAX_CACHED_YEARS_IN_STORAGE = 6;
const LEGACY_STORAGE_KEY = 'leaveBalance';

const LeaveBalanceContext = createContext<LeaveBalanceContextType | undefined>(undefined);

const initialBalance: LeaveBalance = createEmptyLeaveBalance();

function readScopedBalanceFromStorage(scopeKey: string, year: number): YearLeaveBalanceEntry | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(buildLeaveBalanceStorageKey(scopeKey, year));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<YearLeaveBalanceEntry>;
    if (!parsed || typeof parsed !== 'object' || parsed.year !== year || !parsed.balance) {
      return null;
    }
    return {
      year,
      balance: parsed.balance,
      hasData: Boolean(parsed.hasData),
      isEmpty: Boolean(parsed.isEmpty),
      error: null,
      isLoading: false,
      lastFetchedAt: typeof parsed.lastFetchedAt === 'number' ? parsed.lastFetchedAt : null,
    };
  } catch {
    return null;
  }
}

function writeScopedBalanceToStorage(scopeKey: string, entry: YearLeaveBalanceEntry): void {
  if (typeof window === 'undefined') return;
  try {
    const key = buildLeaveBalanceStorageKey(scopeKey, entry.year);
    localStorage.setItem(key, JSON.stringify({
      year: entry.year,
      balance: entry.balance,
      hasData: entry.hasData,
      isEmpty: entry.isEmpty,
      lastFetchedAt: entry.lastFetchedAt,
    }));

    // Keep storage bounded per scope
    const prefix = `leaveBalance:${scopeKey}:`;
    const matchingKeys: Array<{ key: string; fetchedAt: number }> = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith(prefix)) {
        let fetchedAt = 0;
        try {
          const item = JSON.parse(localStorage.getItem(k) || '{}') as { lastFetchedAt?: number };
          fetchedAt = typeof item.lastFetchedAt === 'number' ? item.lastFetchedAt : 0;
        } catch {
          fetchedAt = 0;
        }
        matchingKeys.push({ key: k, fetchedAt });
      }
    }
    if (matchingKeys.length > MAX_CACHED_YEARS_IN_STORAGE) {
      matchingKeys
        .sort((a, b) => b.fetchedAt - a.fetchedAt)
        .slice(MAX_CACHED_YEARS_IN_STORAGE)
        .forEach((old) => localStorage.removeItem(old.key));
    }
  } catch {
    // Ignore quota or storage errors
  }
}

function pruneYearEntries(
  map: Record<number, YearLeaveBalanceEntry>,
  pinnedYear: number,
): Record<number, YearLeaveBalanceEntry> {
  const keys = Object.keys(map).map(Number);
  if (keys.length <= MAX_CACHED_YEARS_IN_MEMORY) {
    return map;
  }
  const sorted = keys
    .filter((y) => y !== pinnedYear)
    .sort((a, b) => (map[b]?.lastFetchedAt ?? 0) - (map[a]?.lastFetchedAt ?? 0))
    .slice(0, MAX_CACHED_YEARS_IN_MEMORY - 1);

  const next: Record<number, YearLeaveBalanceEntry> = {};
  if (map[pinnedYear]) {
    next[pinnedYear] = map[pinnedYear];
  }
  sorted.forEach((y) => {
    if (map[y]) next[y] = map[y];
  });
  return next;
}

export const LeaveBalanceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const mountedRef = useRef(true);
  const [scopeRevision, setScopeRevision] = useState(0);
  const [currentISTYear, setCurrentISTYear] = useState<number>(() => getCurrentISTCalendarYear());

  const activeCompanySlug = getActiveCompanySlug();
  const activeCompanyId = typeof window !== 'undefined' ? localStorage.getItem('companyId') : null;
  const activeBranchId = typeof window !== 'undefined' ? localStorage.getItem('branchId') : null;

  const scopeKey = useMemo(
    () =>
      buildLeaveBalanceScopeKey(user?.id, {
        companySlug: activeCompanySlug,
        companyId: activeCompanyId,
        branchId: activeBranchId,
      }),
    // scopeRevision refreshes snapshot when tenant localStorage mutates externally
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [user?.id, activeCompanySlug, activeCompanyId, activeBranchId, scopeRevision],
  );

  const [balancesByYear, setBalancesByYear] = useState<Record<number, YearLeaveBalanceEntry>>(() => {
    if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem(LEGACY_STORAGE_KEY);
      } catch {
        // ignore
      }
      if (user?.id) {
        const cached = readScopedBalanceFromStorage(
          buildLeaveBalanceScopeKey(user.id, {
            companySlug: activeCompanySlug,
            companyId: activeCompanyId,
            branchId: activeBranchId,
          }),
          getCurrentISTCalendarYear(),
        );
        if (cached) {
          return { [cached.year]: cached };
        }
      }
    }
    return {};
  });

  const scopeGenerationRef = useRef<number>(0);
  const activeScopeKeyRef = useRef<string>(scopeKey);
  activeScopeKeyRef.current = scopeKey;
  const currentISTYearRef = useRef<number>(currentISTYear);
  currentISTYearRef.current = currentISTYear;
  const activeUserRef = useRef(user);
  activeUserRef.current = user;

  // Deduplicate concurrent identical fetches per (scopeKey, year)
  const inFlightRequestsRef = useRef<
    Map<string, { generation: number; promise: Promise<YearLeaveBalanceEntry>; controller: AbortController }>
  >(new Map());
  // Latest request sequence per (scopeKey, year) so delayed stale responses never overwrite newer ones
  const requestSeqByYearRef = useRef<Map<string, number>>(new Map());
  const balancesByYearRef = useRef(balancesByYear);
  balancesByYearRef.current = balancesByYear;

  useEffect(() => {
    mountedRef.current = true;
    const inFlightMap = inFlightRequestsRef.current;
    return () => {
      mountedRef.current = false;
      // Defer teardown abort by one microtask so React StrictMode synchronous
      // unmount->remount preserves and deduplicates the active initial request.
      queueMicrotask(() => {
        if (!mountedRef.current) {
          inFlightMap.forEach((entry) => entry.controller.abort());
          inFlightMap.clear();
        }
      });
    };
  }, []);

  // Listen for synchronized server-time updates and IST midnight/year-end rollover
  useEffect(() => {
    const syncYearFromServerClock = () => {
      const nextISTYear = getCurrentISTCalendarYear();
      setCurrentISTYear((prev) => (prev === nextISTYear ? prev : nextISTYear));
    };
    syncYearFromServerClock();
    const unsubServer = subscribeServerTime(syncYearFromServerClock);
    const unsubDate = subscribeISTDateChange(syncYearFromServerClock);
    return () => {
      unsubServer();
      unsubDate();
    };
  }, []);

  // Watch company/branch/auth scope changes across app and tabs
  useEffect(() => {
    const handleScopeChanged = () => setScopeRevision((r) => r + 1);
    const handleStorage = (event: StorageEvent) => {
      if (
        !event.key ||
        ['company_slug', 'companyId', 'branchId', 'token', 'userId', 'user'].includes(event.key)
      ) {
        setScopeRevision((r) => r + 1);
      }
    };
    window.addEventListener(STAFFLY_SCOPE_CHANGED_EVENT, handleScopeChanged);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(STAFFLY_SCOPE_CHANGED_EVENT, handleScopeChanged);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const fetchLeaveBalanceForYear = useCallback(
    async (
      rawYear: number,
      options?: { force?: boolean; signal?: AbortSignal },
    ): Promise<YearLeaveBalanceEntry> => {
      const currentUser = activeUserRef.current;
      const yearCheck = validateCalendarYear(rawYear);
      if (!yearCheck.valid || yearCheck.year === undefined) {
        const fallbackYear = currentISTYearRef.current;
        const entry: YearLeaveBalanceEntry = {
          year: typeof rawYear === 'number' && Number.isFinite(rawYear) ? rawYear : fallbackYear,
          balance: createEmptyLeaveBalance(),
          hasData: false,
          isEmpty: false,
          error: yearCheck.error || 'Invalid calendar year.',
          isLoading: false,
          lastFetchedAt: null,
        };
        return entry;
      }

      const targetYear = yearCheck.year;
      if (!currentUser) {
        return createInitialYearLeaveBalanceEntry(targetYear);
      }

      const requestScope = activeScopeKeyRef.current;
      const requestScopeGen = scopeGenerationRef.current;
      const dedupeKey = `${requestScope}:${targetYear}`;

      const existingInFlight = inFlightRequestsRef.current.get(dedupeKey);
      if (
        existingInFlight &&
        existingInFlight.generation === requestScopeGen &&
        !options?.force
      ) {
        return existingInFlight.promise;
      }

      if (existingInFlight && options?.force) {
        existingInFlight.controller.abort();
        inFlightRequestsRef.current.delete(dedupeKey);
      }

      const controller = new AbortController();
      const seq = (requestSeqByYearRef.current.get(dedupeKey) ?? 0) + 1;
      requestSeqByYearRef.current.set(dedupeKey, seq);

      // Link optional external AbortSignal cleanly
      let removeAbortListener: (() => void) | null = null;
      if (options?.signal) {
        if (options.signal.aborted) {
          controller.abort();
        } else {
          const onExternalAbort = () => controller.abort();
          options.signal.addEventListener('abort', onExternalAbort, { once: true });
          removeAbortListener = () =>
            options.signal?.removeEventListener('abort', onExternalAbort);
        }
      }

      if (mountedRef.current && scopeGenerationRef.current === requestScopeGen) {
        setBalancesByYear((prev) => {
          const existingEntry = prev[targetYear] ?? createInitialYearLeaveBalanceEntry(targetYear);
          return pruneYearEntries(
            {
              ...prev,
              [targetYear]: {
                ...existingEntry,
                year: targetYear,
                isLoading: true,
                error: null,
              },
            },
            currentISTYearRef.current,
          );
        });
      }

      const requestPromise = (async (): Promise<YearLeaveBalanceEntry> => {
        try {
          const operationalYearAtStart = currentISTYearRef.current;
          const balancePromise = apiService.getLeaveBalance(targetYear, {
            signal: controller.signal,
          });

          // Only fetch admin allocation config for the current operational IST year
          const configPromise =
            targetYear === operationalYearAtStart
              ? Promise.all([
                  apiService.getCurrentLeaveAllocation().catch(() => null),
                  apiService.getLeaveAllocationConfig().catch(() => null),
                ])
              : Promise.resolve([null, null] as const);

          const [balanceResponse, [currentConfig, genericConfig]] = await Promise.all([
            balancePromise,
            configPromise,
          ]);

          const isStale =
            !mountedRef.current ||
            controller.signal.aborted ||
            !activeUserRef.current ||
            scopeGenerationRef.current !== requestScopeGen ||
            activeScopeKeyRef.current !== requestScope ||
            requestSeqByYearRef.current.get(dedupeKey) !== seq;

          if (isStale) {
            return balancesByYearRef.current[targetYear] ?? createInitialYearLeaveBalanceEntry(targetYear);
          }

          let allocationConfig = currentConfig || genericConfig;
          if (Array.isArray(allocationConfig)) {
            allocationConfig = allocationConfig[0];
          }

          const normalized = normalizeBackendLeaveBalanceResponse(balanceResponse, {
            targetYear,
            currentISTYear: currentISTYearRef.current,
            allocationConfig:
              allocationConfig && typeof allocationConfig === 'object'
                ? (allocationConfig as unknown as Record<string, unknown>)
                : null,
          });

          if (!normalized.validPayload) {
            const invalidEntry: YearLeaveBalanceEntry = {
              year: targetYear,
              balance: createEmptyLeaveBalance(),
              hasData: false,
              isEmpty: false,
              error: `Received malformed leave balance data for ${targetYear}.`,
              isLoading: false,
              lastFetchedAt: null,
            };
            setBalancesByYear((prev) =>
              pruneYearEntries({ ...prev, [targetYear]: invalidEntry }, currentISTYearRef.current),
            );
            return invalidEntry;
          }

          const nextEntry: YearLeaveBalanceEntry = {
            year: targetYear,
            balance: normalized.balance,
            hasData: normalized.hasData,
            isEmpty: normalized.isEmpty,
            error: null,
            isLoading: false,
            lastFetchedAt: Date.now(),
          };

          writeScopedBalanceToStorage(requestScope, nextEntry);
          setBalancesByYear((prev) =>
            pruneYearEntries({ ...prev, [targetYear]: nextEntry }, currentISTYearRef.current),
          );
          return nextEntry;
        } catch (err) {
          const isCancelledOrStale =
            !mountedRef.current ||
            controller.signal.aborted ||
            (err && typeof err === 'object' && (err as { name?: unknown }).name === 'AbortError') ||
            !activeUserRef.current ||
            scopeGenerationRef.current !== requestScopeGen ||
            activeScopeKeyRef.current !== requestScope ||
            requestSeqByYearRef.current.get(dedupeKey) !== seq;

          if (isCancelledOrStale) {
            return balancesByYearRef.current[targetYear] ?? createInitialYearLeaveBalanceEntry(targetYear);
          }

          const errorEntry: YearLeaveBalanceEntry = {
            year: targetYear,
            balance: createEmptyLeaveBalance(),
            hasData: false,
            isEmpty: false,
            error: sanitizeLeaveBalanceErrorMessage(err, targetYear),
            isLoading: false,
            lastFetchedAt: null,
          };
          setBalancesByYear((prev) =>
            pruneYearEntries({ ...prev, [targetYear]: errorEntry }, currentISTYearRef.current),
          );
          return errorEntry;
        } finally {
          removeAbortListener?.();
          const currentTracked = inFlightRequestsRef.current.get(dedupeKey);
          if (currentTracked && currentTracked.controller === controller) {
            inFlightRequestsRef.current.delete(dedupeKey);
          }
        }
      })();

      inFlightRequestsRef.current.set(dedupeKey, {
        generation: requestScopeGen,
        promise: requestPromise,
        controller,
      });

      return requestPromise;
    },
    [],
  );

  const loadLeaveBalance = useCallback(
    async (yearOrOptions?: number | LoadLeaveBalanceOptions): Promise<void> => {
      if (typeof yearOrOptions === 'number') {
        await fetchLeaveBalanceForYear(yearOrOptions, { force: false });
        return;
      }
      const targetYear = yearOrOptions?.year ?? currentISTYearRef.current;
      await fetchLeaveBalanceForYear(targetYear, {
        force: yearOrOptions?.force ?? false,
        signal: yearOrOptions?.signal,
      });
    },
    [fetchLeaveBalanceForYear],
  );

  const refreshLeaveBalance = useCallback(
    async (year?: number): Promise<void> => {
      const targetYear = year ?? currentISTYearRef.current;
      await fetchLeaveBalanceForYear(targetYear, { force: true });
    },
    [fetchLeaveBalanceForYear],
  );

  const invalidateLeaveBalanceYears = useCallback(
    (years?: number[]) => {
      const targets =
        Array.isArray(years) && years.length > 0
          ? years
          : [currentISTYearRef.current];
      const scope = activeScopeKeyRef.current;

      setBalancesByYear((prev) => {
        const next = { ...prev };
        targets.forEach((y) => {
          const check = validateCalendarYear(y);
          if (check.valid && check.year !== undefined) {
            delete next[check.year];
            if (typeof window !== 'undefined') {
              try {
                localStorage.removeItem(buildLeaveBalanceStorageKey(scope, check.year));
              } catch {
                // ignore
              }
            }
          }
        });
        return next;
      });
    },
    [],
  );

  // Reset in-flight requests and cached state cleanly on logout or tenant/user scope change;
  // Load current IST calendar year automatically whenever user, scope, or IST year rolls over.
  const previousScopeRef = useRef<string>('');
  useEffect(() => {
    const scopeChanged = Boolean(previousScopeRef.current && previousScopeRef.current !== scopeKey);
    if (!user || scopeChanged) {
      scopeGenerationRef.current += 1;
      inFlightRequestsRef.current.forEach((entry) => entry.controller.abort());
      inFlightRequestsRef.current.clear();
      requestSeqByYearRef.current.clear();

      if (!user) {
        previousScopeRef.current = '';
        setBalancesByYear({});
        try {
          localStorage.removeItem(LEGACY_STORAGE_KEY);
        } catch {
          // ignore
        }
        return;
      }

      const cached = readScopedBalanceFromStorage(scopeKey, currentISTYear);
      setBalancesByYear(cached ? { [cached.year]: cached } : {});
    }

    previousScopeRef.current = scopeKey;
    void fetchLeaveBalanceForYear(currentISTYear);
  }, [user, scopeKey, currentISTYear, fetchLeaveBalanceForYear]);

  // Refetch current IST balance on network reconnect recovery
  useEffect(() => {
    const handleOnline = () => {
      if (activeUserRef.current) {
        void fetchLeaveBalanceForYear(currentISTYearRef.current, { force: true });
      }
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [fetchLeaveBalanceForYear]);

  const currentYearEntry = balancesByYear[currentISTYear];
  const leaveBalance = useMemo(
    () => currentYearEntry?.balance ?? initialBalance,
    [currentYearEntry?.balance],
  );
  const isLoading = currentYearEntry?.isLoading ?? false;
  const error = currentYearEntry?.error ?? null;

  const availableYears = useMemo(
    () => getAvailableLeaveBalanceYears(currentISTYear, 5),
    [currentISTYear],
  );

  const getBalanceEntryForYear = useCallback(
    (year: number): YearLeaveBalanceEntry =>
      balancesByYear[year] ?? createInitialYearLeaveBalanceEntry(year),
    [balancesByYear],
  );

  const contextValue = useMemo<LeaveBalanceContextType>(
    () => ({
      leaveBalance,
      currentISTYear,
      availableYears,
      balancesByYear,
      isLoading,
      error,
      getBalanceEntryForYear,
      loadLeaveBalance,
      fetchLeaveBalanceForYear,
      refreshLeaveBalance,
      invalidateLeaveBalanceYears,
    }),
    [
      leaveBalance,
      currentISTYear,
      availableYears,
      balancesByYear,
      isLoading,
      error,
      getBalanceEntryForYear,
      loadLeaveBalance,
      fetchLeaveBalanceForYear,
      refreshLeaveBalance,
      invalidateLeaveBalanceYears,
    ],
  );

  return (
    <LeaveBalanceContext.Provider value={contextValue}>
      {children}
    </LeaveBalanceContext.Provider>
  );
};

export const useLeaveBalance = () => {
  const context = useContext(LeaveBalanceContext);
  if (!context) {
    throw new Error('useLeaveBalance must be used within LeaveBalanceProvider');
  }
  return context;
};
