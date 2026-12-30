/**
 * Centralized Server Time Synchronization Service
 * ----------------------------------------------
 * Fetches authoritative IST time from public `GET /server-time` without
 * authentication headers, company slugs, token refresh side effects, or HTTP/storage caching.
 *
 * Uses NTP-style midpoint latency estimation and monotonic `performance.now()` anchoring
 * to isolate business current-time calculations from device clock drift and manual wall-clock edits.
 */

export const IST_FIXED_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 86_400_000;

export const DEFAULT_SERVER_TIME_PATH = '/server-time';
export const DEFAULT_SYNC_TIMEOUT_MS = 8_000;
export const DEFAULT_MAX_ACCEPTABLE_RTT_MS = 10_000;
export const DEFAULT_STALE_RESYNC_THRESHOLD_MS = 5 * 60_000;
export const DEFAULT_CLOCK_DISCONTINUITY_THRESHOLD_MS = 15_000;
export const DEFAULT_RETRY_DELAYS_MS = [10_000, 20_000, 40_000] as const;

export type ServerClockSyncState = 'idle' | 'syncing' | 'synced' | 'fallback';

export interface ServerClockStatus {
  state: ServerClockSyncState;
  isSynced: boolean;
  offsetMs: number;
  rttMs: number | null;
  lastSyncedServerIso: string | null;
  lastError: string | null;
  failureCount: number;
  discontinuityDetected: boolean;
}

export interface ServerTimePayload {
  server_time: string;
  timezone?: string;
  offset?: string;
}

export interface SyncServerTimeOptions {
  force?: boolean;
  reason?: 'startup' | 'online' | 'visibility' | 'discontinuity' | 'retry' | 'manual';
  signal?: AbortSignal;
}

export interface ServerTimeServiceDeps {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  wallNowMs?: () => number;
  perfNowMs?: () => number;
  setTimeoutFn?: (cb: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeoutFn?: (id: ReturnType<typeof setTimeout>) => void;
  syncTimeoutMs?: number;
  maxAcceptableRttMs?: number;
  staleResyncThresholdMs?: number;
  clockDiscontinuityThresholdMs?: number;
  retryDelaysMs?: readonly number[];
  discontinuityCooldownMs?: number;
}

interface SyncedAnchor {
  serverEpochAtSyncMs: number;
  anchorPerfMs: number;
  anchorWallMs: number;
  offsetFromWallMs: number;
  rttMs: number;
  serverIso: string;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isValidGregorianYMD(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 1900 || year > 9999 || month < 1 || month > 12) return false;
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day >= 1 && day <= maxDay;
}

/**
 * Parses `GET /server-time` payload strictly, enforcing explicit offset ISO timestamp
 * and validating optional `timezone` ("Asia/Kolkata") and `offset` ("+05:30") metadata.
 */
export function parseServerTimeResponse(raw: unknown): { serverEpochMs: number; serverIso: string } | null {
  if (!isPlainRecord(raw)) {
    return null;
  }

  if (typeof raw.server_time !== 'string') {
    return null;
  }

  if (raw.timezone !== undefined && raw.timezone !== 'Asia/Kolkata') {
    return null;
  }

  if (raw.offset !== undefined && raw.offset !== '+05:30') {
    return null;
  }

  const trimmed = raw.server_time.trim();
  const match = trimmed.match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d+)?(?:([zZ])|([+-])(\d{2}):?(\d{2}))$/,
  );
  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (
    !isValidGregorianYMD(year, month, day) ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    return null;
  }

  let tz = 'Z';
  if (match[9]) {
    const offH = Number(match[10]);
    const offM = Number(match[11]);
    if (offH > 14 || offM > 59 || (offH === 14 && offM > 0)) {
      return null;
    }
    tz = `${match[9]}${match[10]}:${match[11]}`;
  }

  const frac = match[7] ? `.${match[7].slice(1, 4).padEnd(3, '0')}` : '';
  const canonicalIso = `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}${frac}${tz}`;
  const parsedMs = new Date(canonicalIso).getTime();
  if (!Number.isFinite(parsedMs) || parsedMs <= 0) {
    return null;
  }

  return { serverEpochMs: parsedMs, serverIso: trimmed };
}

/**
 * Resolves `<API_BASE_URL>/server-time` cleanly without appending company_slug.
 */
export function resolveServerTimeEndpoint(baseUrl?: string): string {
  const configuredBase = (
    baseUrl ??
    (typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE_URL
      ? String(import.meta.env.VITE_API_BASE_URL)
      : 'https://api-testing.staffly.space')
  )
    .trim()
    .replace(/\/+$/, '');

  if (!configuredBase) {
    return DEFAULT_SERVER_TIME_PATH;
  }
  if (configuredBase.endsWith(DEFAULT_SERVER_TIME_PATH)) {
    return configuredBase;
  }
  return `${configuredBase}${DEFAULT_SERVER_TIME_PATH}`;
}

export function getISTYMDFromEpochMs(epochMs: number): string {
  const shifted = new Date(epochMs + IST_FIXED_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getMsUntilNextISTMidnight(epochMs: number): number {
  const positiveMod = (((epochMs + IST_FIXED_OFFSET_MS) % DAY_MS) + DAY_MS) % DAY_MS;
  return DAY_MS - positiveMod;
}

export class ServerTimeService {
  private baseUrl?: string;
  private fetchFn?: typeof fetch;
  private wallNowFn: () => number;
  private perfNowFn: () => number;
  private setTimerFn: (cb: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private clearTimerFn: (id: ReturnType<typeof setTimeout>) => void;
  private syncTimeoutMs: number;
  private maxAcceptableRttMs: number;
  private staleResyncThresholdMs: number;
  private clockDiscontinuityThresholdMs: number;
  private retryDelaysMs: readonly number[];
  private discontinuityCooldownMs: number;

  private anchor: SyncedAnchor | null = null;
  private state: ServerClockSyncState = 'idle';
  private lastError: string | null = null;
  private failureCount = 0;
  private discontinuityDetected = false;
  private latestRequestSeq = 0;
  private lastAcceptedSeq = 0;
  private inFlightSync: Promise<ServerClockStatus> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private midnightTimer: ReturnType<typeof setTimeout> | null = null;
  private lastKnownISTYMD: string | null = null;
  private lastDiscontinuityResyncPerfMs = -Infinity;
  private lifecycleRefCount = 0;
  private lifecycleCleanup: (() => void) | null = null;

  private statusListeners = new Set<(status: ServerClockStatus) => void>();
  private dateListeners = new Set<(todayYMD: string) => void>();
  private cachedStatus: ServerClockStatus;

  constructor(deps: ServerTimeServiceDeps = {}) {
    this.baseUrl = deps.baseUrl;
    this.fetchFn = deps.fetchImpl;
    this.wallNowFn = deps.wallNowMs ?? (() => Date.now());
    this.perfNowFn =
      deps.perfNowMs ??
      (() => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now()));
    this.setTimerFn =
      deps.setTimeoutFn ?? ((cb, ms) => setTimeout(cb, ms));
    this.clearTimerFn =
      deps.clearTimeoutFn ?? ((id) => clearTimeout(id));
    this.syncTimeoutMs = deps.syncTimeoutMs ?? DEFAULT_SYNC_TIMEOUT_MS;
    this.maxAcceptableRttMs = deps.maxAcceptableRttMs ?? DEFAULT_MAX_ACCEPTABLE_RTT_MS;
    this.staleResyncThresholdMs = deps.staleResyncThresholdMs ?? DEFAULT_STALE_RESYNC_THRESHOLD_MS;
    this.clockDiscontinuityThresholdMs =
      deps.clockDiscontinuityThresholdMs ?? DEFAULT_CLOCK_DISCONTINUITY_THRESHOLD_MS;
    this.retryDelaysMs = deps.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
    this.discontinuityCooldownMs = deps.discontinuityCooldownMs ?? 5_000;
    this.cachedStatus = this.buildStatusSnapshot();
  }

  /**
   * Resets internal clock anchors, listeners, and timers cleanly (primarily for unit tests).
   */
  resetForTest(deps: ServerTimeServiceDeps = {}): void {
    if (this.lifecycleCleanup) {
      this.lifecycleCleanup();
      this.lifecycleCleanup = null;
    }
    this.lifecycleRefCount = 0;
    this.clearRetryTimer();
    this.clearMidnightTimer();
    this.statusListeners.clear();
    this.dateListeners.clear();
    this.anchor = null;
    this.state = 'idle';
    this.lastError = null;
    this.failureCount = 0;
    this.discontinuityDetected = false;
    this.latestRequestSeq = 0;
    this.lastAcceptedSeq = 0;
    this.inFlightSync = null;
    this.lastKnownISTYMD = null;
    this.lastDiscontinuityResyncPerfMs = -Infinity;

    this.baseUrl = deps.baseUrl;
    this.fetchFn = deps.fetchImpl;
    this.wallNowFn = deps.wallNowMs ?? (() => Date.now());
    this.perfNowFn =
      deps.perfNowMs ??
      (() => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now()));
    this.setTimerFn = deps.setTimeoutFn ?? ((cb, ms) => setTimeout(cb, ms));
    this.clearTimerFn = deps.clearTimeoutFn ?? ((id) => clearTimeout(id));
    this.syncTimeoutMs = deps.syncTimeoutMs ?? DEFAULT_SYNC_TIMEOUT_MS;
    this.maxAcceptableRttMs = deps.maxAcceptableRttMs ?? DEFAULT_MAX_ACCEPTABLE_RTT_MS;
    this.staleResyncThresholdMs = deps.staleResyncThresholdMs ?? DEFAULT_STALE_RESYNC_THRESHOLD_MS;
    this.clockDiscontinuityThresholdMs =
      deps.clockDiscontinuityThresholdMs ?? DEFAULT_CLOCK_DISCONTINUITY_THRESHOLD_MS;
    this.retryDelaysMs = deps.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
    this.discontinuityCooldownMs = deps.discontinuityCooldownMs ?? 5_000;
    this.cachedStatus = this.buildStatusSnapshot();
  }

  private getFetchImpl(): typeof fetch | null {
    if (this.fetchFn) return this.fetchFn;
    if (typeof fetch === 'function') return fetch;
    return null;
  }

  private buildStatusSnapshot(): ServerClockStatus {
    return {
      state: this.state,
      isSynced: this.anchor !== null,
      offsetMs: this.getServerTimeOffsetMs(),
      rttMs: this.anchor ? this.anchor.rttMs : null,
      lastSyncedServerIso: this.anchor ? this.anchor.serverIso : null,
      lastError: this.lastError,
      failureCount: this.failureCount,
      discontinuityDetected: this.discontinuityDetected,
    };
  }

  private emitStatusIfChanged(forceNotify = false): void {
    const next = this.buildStatusSnapshot();
    const prev = this.cachedStatus;
    const changed =
      forceNotify ||
      prev.state !== next.state ||
      prev.isSynced !== next.isSynced ||
      prev.offsetMs !== next.offsetMs ||
      prev.rttMs !== next.rttMs ||
      prev.lastSyncedServerIso !== next.lastSyncedServerIso ||
      prev.lastError !== next.lastError ||
      prev.failureCount !== next.failureCount ||
      prev.discontinuityDetected !== next.discontinuityDetected;

    if (!changed) return;
    this.cachedStatus = next;
    this.statusListeners.forEach((cb) => {
      try {
        cb(next);
      } catch {
        // Isolate subscriber errors
      }
    });
  }

  private notifyDateChangeIfNeeded(): void {
    const currentYMD = getISTYMDFromEpochMs(this.getSyncedNowMs());
    if (this.lastKnownISTYMD !== currentYMD) {
      this.lastKnownISTYMD = currentYMD;
      this.dateListeners.forEach((cb) => {
        try {
          cb(currentYMD);
        } catch {
          // Isolate date subscriber errors
        }
      });
    }
  }

  private clearRetryTimer(): void {
    if (this.retryTimer !== null) {
      this.clearTimerFn(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private clearMidnightTimer(): void {
    if (this.midnightTimer !== null) {
      this.clearTimerFn(this.midnightTimer);
      this.midnightTimer = null;
    }
  }

  private scheduleMidnightTimer(): void {
    this.clearMidnightTimer();
    if (this.lifecycleRefCount <= 0 && this.dateListeners.size === 0) {
      return;
    }

    const nowMs = this.getSyncedNowMs();
    const delayMs = Math.max(50, Math.min(DAY_MS, getMsUntilNextISTMidnight(nowMs) + 50));
    this.midnightTimer = this.setTimerFn(() => {
      this.midnightTimer = null;
      this.notifyDateChangeIfNeeded();
      this.scheduleMidnightTimer();
    }, delayMs);
  }

  private scheduleBoundedRetry(): void {
    this.clearRetryTimer();
    if (this.lifecycleRefCount <= 0 && !this.statusListeners.size) {
      return;
    }
    const attemptIdx = this.failureCount - 1;
    if (attemptIdx < 0 || attemptIdx >= this.retryDelaysMs.length) {
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return;
    }

    const delayMs = this.retryDelaysMs[attemptIdx];
    this.retryTimer = this.setTimerFn(() => {
      this.retryTimer = null;
      void this.syncServerTime({ reason: 'retry' });
    }, delayMs);
  }

  getServerClockStatus = (): ServerClockStatus => {
    return this.cachedStatus;
  };

  getServerTimeOffsetMs(): number {
    if (!this.anchor) return 0;
    return Math.round(this.anchor.offsetFromWallMs);
  }

  hasClockDiscontinuity(): boolean {
    if (!this.anchor) return false;
    const perfElapsed = this.perfNowFn() - this.anchor.anchorPerfMs;
    const wallElapsed = this.wallNowFn() - this.anchor.anchorWallMs;
    if (perfElapsed < 0) return true;
    return Math.abs(wallElapsed - perfElapsed) > this.clockDiscontinuityThresholdMs;
  }

  isAnchorStale(nowPerfMs: number = this.perfNowFn()): boolean {
    if (!this.anchor) return true;
    const age = nowPerfMs - this.anchor.anchorPerfMs;
    return age < 0 || age >= this.staleResyncThresholdMs;
  }

  /**
   * Returns synchronized epoch milliseconds compensated for client clock skew.
   * Uses `anchorServerEpoch + (perfNow - anchorPerf)` after sync so manual OS clock changes
   * cannot corrupt active calculations. Falls back to `wallNow()` before initial sync.
   */
  getSyncedNowMs(): number {
    const perfNow = this.perfNowFn();
    const wallNow = this.wallNowFn();

    if (!this.anchor) {
      return wallNow;
    }

    const perfElapsed = perfNow - this.anchor.anchorPerfMs;
    const wallElapsed = wallNow - this.anchor.anchorWallMs;

    if (perfElapsed < 0) {
      return wallNow + this.anchor.offsetFromWallMs;
    }

    // Check for clock discontinuity or sleep drift lazily without blocking callers
    if (Math.abs(wallElapsed - perfElapsed) > this.clockDiscontinuityThresholdMs) {
      if (!this.discontinuityDetected) {
        this.discontinuityDetected = true;
      }
      if (
        this.lifecycleRefCount > 0 &&
        perfNow - this.lastDiscontinuityResyncPerfMs >= this.discontinuityCooldownMs &&
        !this.inFlightSync
      ) {
        this.lastDiscontinuityResyncPerfMs = perfNow;
        void this.syncServerTime({ reason: 'discontinuity' });
      }
    }

    return Math.round(this.anchor.serverEpochAtSyncMs + perfElapsed);
  }

  getSyncedNowDate(): Date {
    return new Date(this.getSyncedNowMs());
  }

  async syncServerTime(options: SyncServerTimeOptions = {}): Promise<ServerClockStatus> {
    if (this.inFlightSync && !options.force) {
      return this.inFlightSync;
    }

    const fetchImpl = this.getFetchImpl();
    if (!fetchImpl) {
      this.state = this.anchor ? 'synced' : 'fallback';
      this.lastError = 'Fetch API unavailable';
      this.emitStatusIfChanged();
      return this.cachedStatus;
    }

    const requestSeq = ++this.latestRequestSeq;
    if (!this.anchor) {
      this.state = 'syncing';
      this.emitStatusIfChanged();
    }

    const runSync = async (): Promise<ServerClockStatus> => {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      let timedOut = false;
      let timeoutHandle: ReturnType<typeof setTimeout> | null = null;

      const onExternalAbort = () => controller?.abort();
      if (options.signal && controller) {
        if (options.signal.aborted) {
          controller.abort();
        } else {
          options.signal.addEventListener('abort', onExternalAbort, { once: true });
        }
      }

      if (controller && this.syncTimeoutMs > 0) {
        timeoutHandle = this.setTimerFn(() => {
          timedOut = true;
          controller.abort();
        }, this.syncTimeoutMs);
      }

      try {
        const endpoint = resolveServerTimeEndpoint(this.baseUrl);
        const t0Perf = this.perfNowFn();

        const response = await fetchImpl(endpoint, {
          method: 'GET',
          cache: 'no-store',
          signal: controller?.signal,
        });

        if (!response.ok) {
          throw new Error(`Server time endpoint returned HTTP ${response.status}`);
        }

        const rawJson: unknown = await response.json();
        const t1Perf = this.perfNowFn();
        const t1Wall = this.wallNowFn();
        const rttMs = Math.max(0, t1Perf - t0Perf);

        // Ignore stale asynchronous response if a newer request already completed cleanly
        if (requestSeq < this.lastAcceptedSeq) {
          return this.cachedStatus;
        }

        if (rttMs > this.maxAcceptableRttMs) {
          throw new Error(`Server time sample delayed beyond acceptable threshold (${Math.round(rttMs)}ms)`);
        }

        const parsed = parseServerTimeResponse(rawJson);
        if (!parsed) {
          throw new Error('Malformed /server-time payload');
        }

        const estimatedServerAtT1Ms = parsed.serverEpochMs + rttMs / 2;
        this.anchor = {
          serverEpochAtSyncMs: estimatedServerAtT1Ms,
          anchorPerfMs: t1Perf,
          anchorWallMs: t1Wall,
          offsetFromWallMs: estimatedServerAtT1Ms - t1Wall,
          rttMs: Math.round(rttMs),
          serverIso: parsed.serverIso,
        };
        this.lastAcceptedSeq = requestSeq;
        this.state = 'synced';
        this.lastError = null;
        this.failureCount = 0;
        this.discontinuityDetected = false;
        this.clearRetryTimer();
        this.emitStatusIfChanged(true);
        this.notifyDateChangeIfNeeded();
        this.scheduleMidnightTimer();
        return this.cachedStatus;
      } catch (err: unknown) {
        if (requestSeq < this.lastAcceptedSeq) {
          return this.cachedStatus;
        }

        const message = timedOut
          ? 'Server time request timed out'
          : err instanceof Error
            ? err.message
            : 'Unable to synchronize server time';

        this.failureCount += 1;
        this.lastError = message;
        // Preserve last-known-good synchronized anchor when a later refresh fails
        this.state = this.anchor ? 'synced' : 'fallback';
        this.emitStatusIfChanged(true);
        this.scheduleBoundedRetry();
        return this.cachedStatus;
      } finally {
        if (timeoutHandle !== null) {
          this.clearTimerFn(timeoutHandle);
        }
        if (options.signal) {
          options.signal.removeEventListener('abort', onExternalAbort);
        }
        if (this.inFlightSync === activePromise) {
          this.inFlightSync = null;
        }
      }
    };

    const activePromise = runSync();
    this.inFlightSync = activePromise;
    return activePromise;
  }

  subscribe(listener: (status: ServerClockStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  subscribeISTDateChange(listener: (todayYMD: string) => void): () => void {
    this.dateListeners.add(listener);
    if (this.lastKnownISTYMD === null) {
      this.lastKnownISTYMD = getISTYMDFromEpochMs(this.getSyncedNowMs());
    }
    this.scheduleMidnightTimer();
    return () => {
      this.dateListeners.delete(listener);
      if (this.dateListeners.size === 0 && this.lifecycleRefCount <= 0) {
        this.clearMidnightTimer();
      }
    };
  }

  /**
   * Central ref-counted browser lifecycle manager (StrictMode-safe):
   * syncs on startup, reconnect (`online`), prolonged background resume, and clock discontinuity.
   */
  initializeLifecycle(): () => void {
    this.lifecycleRefCount += 1;
    if (this.lastKnownISTYMD === null) {
      this.lastKnownISTYMD = getISTYMDFromEpochMs(this.getSyncedNowMs());
    }

    if (this.lifecycleRefCount === 1 && !this.lifecycleCleanup) {
      this.scheduleMidnightTimer();
      void this.syncServerTime({ reason: 'startup' });

      const onOnline = () => {
        this.failureCount = 0;
        void this.syncServerTime({ reason: 'online' });
      };

      const onVisibilityOrResume = () => {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
          return;
        }
        if (this.hasClockDiscontinuity() || this.isAnchorStale()) {
          void this.syncServerTime({
            reason: this.hasClockDiscontinuity() ? 'discontinuity' : 'visibility',
          });
        } else {
          this.notifyDateChangeIfNeeded();
          this.scheduleMidnightTimer();
        }
      };

      const hasWindow = typeof window !== 'undefined' && typeof window.addEventListener === 'function';
      const hasDocument =
        typeof document !== 'undefined' && typeof document.addEventListener === 'function';

      if (hasWindow) {
        window.addEventListener('online', onOnline);
        window.addEventListener('pageshow', onVisibilityOrResume);
      }
      if (hasDocument) {
        document.addEventListener('visibilitychange', onVisibilityOrResume);
      }

      this.lifecycleCleanup = () => {
        if (hasWindow) {
          window.removeEventListener('online', onOnline);
          window.removeEventListener('pageshow', onVisibilityOrResume);
        }
        if (hasDocument) {
          document.removeEventListener('visibilitychange', onVisibilityOrResume);
        }
        this.clearRetryTimer();
        if (this.dateListeners.size === 0) {
          this.clearMidnightTimer();
        }
      };
    }

    let cleanedUp = false;
    return () => {
      if (cleanedUp) return;
      cleanedUp = true;
      this.lifecycleRefCount = Math.max(0, this.lifecycleRefCount - 1);
      if (this.lifecycleRefCount === 0 && this.lifecycleCleanup) {
        this.lifecycleCleanup();
        this.lifecycleCleanup = null;
      }
    };
  }
}

export const serverTimeService = new ServerTimeService();

export const syncServerTime = (options?: SyncServerTimeOptions) =>
  serverTimeService.syncServerTime(options);
export const getSyncedNowMs = () => serverTimeService.getSyncedNowMs();
export const getSyncedNowDate = () => serverTimeService.getSyncedNowDate();
export const getServerClockStatus = () => serverTimeService.getServerClockStatus();
export const getServerTimeOffsetMs = () => serverTimeService.getServerTimeOffsetMs();
export const subscribeServerTime = (listener: (status: ServerClockStatus) => void) =>
  serverTimeService.subscribe(listener);
export const subscribeISTDateChange = (listener: (todayYMD: string) => void) =>
  serverTimeService.subscribeISTDateChange(listener);
