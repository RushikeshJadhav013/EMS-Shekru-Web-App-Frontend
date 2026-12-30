import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getServerClockStatus,
  getSyncedNowMs,
  subscribeServerTime,
} from '@/services/serverTime';
import { parseISTInstant } from '@/utils/istCalendar';

export const DEFAULT_MAX_FUTURE_ANCHOR_SKEW_MS = 60_000;

export interface UseCallTimerOptions {
  callId?: string | number | null;
  isSessionActive?: boolean;
  /** Optional authoritative or restored original connection timestamp */
  connectedAt?: string | number | null;
  /** Monotonic timer source (defaults to performance.now()) */
  nowMs?: () => number;
  /** Synchronized wall-clock source (defaults to getSyncedNowMs()) */
  syncedWallNowMs?: () => number;
  /** Explicit override indicating whether wall clock is server-synchronized */
  isServerClockSynced?: () => boolean;
  maxFutureAnchorSkewMs?: number;
}

export interface CallTimerAnchorState {
  callKey: string | null;
  localMonoAnchorMs: number | null;
  originEpochMs: number | null;
  fallbackWallAtAnchorMs: number | null;
}

function defaultMonotonicNowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

export function formatCallDuration(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) ? Math.max(0, Math.floor(totalSeconds)) : 0;
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;

  const pad = (n: number) => String(n).padStart(2, '0');
  if (hours > 0) {
    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  }
  return `${pad(minutes)}:${pad(seconds)}`;
}

export function createEmptyCallTimerState(): CallTimerAnchorState {
  return {
    callKey: null,
    localMonoAnchorMs: null,
    originEpochMs: null,
    fallbackWallAtAnchorMs: null,
  };
}

/**
 * Resolves and preserves a monotonic/server-anchored timer state for a call session:
 * - Resets completely when session ends or `callKey` changes.
 * - Preserves existing anchor during temporary reconnects (`!isConnected` while `isSessionActive`).
 * - Accepts valid historical `connectedAt` ONLY to initialize an anchor or adopt a strictly
 *   earlier original connection timestamp (never overwrites with later rejoin timestamps).
 * - Rejects malformed or far-future `connectedAt` timestamps safely.
 */
export function reconcileCallTimerAnchor(
  prev: CallTimerAnchorState,
  params: {
    callKey: string;
    isConnected: boolean;
    isSessionActive: boolean;
    connectedAt?: string | number | null;
    monoNowMs: number;
    syncedWallNowMs: number;
    isServerSynced?: boolean;
    maxFutureAnchorSkewMs?: number;
  },
): CallTimerAnchorState {
  const maxFutureSkew = params.maxFutureAnchorSkewMs ?? DEFAULT_MAX_FUTURE_ANCHOR_SKEW_MS;

  if (!params.isSessionActive) {
    return createEmptyCallTimerState();
  }

  let next = prev;
  if (prev.callKey !== null && prev.callKey !== params.callKey) {
    next = createEmptyCallTimerState();
  }

  if (!params.isConnected) {
    return next;
  }

  const parsedOrigin = params.connectedAt !== undefined && params.connectedAt !== null
    ? parseISTInstant(params.connectedAt)?.getTime() ?? null
    : null;

  const isWithinSkew =
    parsedOrigin !== null &&
    Number.isFinite(parsedOrigin) &&
    parsedOrigin > 0 &&
    parsedOrigin <= params.syncedWallNowMs + maxFutureSkew;

  const validOriginEpochMs = isWithinSkew ? parsedOrigin : null;

  if (next.callKey !== params.callKey || next.localMonoAnchorMs === null) {
    return {
      callKey: params.callKey,
      localMonoAnchorMs: params.monoNowMs,
      originEpochMs: validOriginEpochMs,
      fallbackWallAtAnchorMs: params.syncedWallNowMs,
    };
  }

  // Upgrade only if we had no valid origin epoch yet (e.g. server clock synced after connect),
  // or received a strictly earlier authoritative original connection timestamp
  if (
    validOriginEpochMs !== null &&
    (next.originEpochMs === null || validOriginEpochMs < next.originEpochMs)
  ) {
    return {
      ...next,
      originEpochMs: validOriginEpochMs,
      fallbackWallAtAnchorMs: params.syncedWallNowMs,
      localMonoAnchorMs: params.monoNowMs,
    };
  }

  return next;
}

/**
 * Computes elapsed seconds from the locked anchor:
 * - When `originEpochMs` is anchored and server clock is synced, uses monotonic
 *   `(syncedWallNowMs - originEpochMs)` (auto-correcting client skew & late server-time sync).
 * - When un-synced fallback is still running with an initial `originEpochMs`, advances
 *   monotonically via `perfNow - localMonoAnchorMs` so mid-call OS clock tampering cannot break UI.
 * - Without `originEpochMs`, measures purely from `perfNow - localMonoAnchorMs`.
 */
export function computeCallTimerElapsedSeconds(
  state: CallTimerAnchorState,
  params: {
    monoNowMs: number;
    syncedWallNowMs: number;
    isServerSynced: boolean;
  },
): number {
  if (state.callKey === null || state.localMonoAnchorMs === null) {
    return 0;
  }

  if (state.originEpochMs !== null) {
    if (params.isServerSynced) {
      const diffSec = Math.floor((params.syncedWallNowMs - state.originEpochMs) / 1000);
      return Number.isFinite(diffSec) && diffSec > 0 ? diffSec : 0;
    }

    const initialWallDeltaMs =
      state.fallbackWallAtAnchorMs !== null
        ? Math.max(0, state.fallbackWallAtAnchorMs - state.originEpochMs)
        : 0;
    const monoElapsedMs = Math.max(0, params.monoNowMs - state.localMonoAnchorMs);
    const totalSec = Math.floor((initialWallDeltaMs + monoElapsedMs) / 1000);
    return Number.isFinite(totalSec) && totalSec > 0 ? totalSec : 0;
  }

  const monoDiffSec = Math.floor((params.monoNowMs - state.localMonoAnchorMs) / 1000);
  return Number.isFinite(monoDiffSec) && monoDiffSec > 0 ? monoDiffSec : 0;
}

/**
 * Computes elapsed connected call duration from server-synchronized / monotonic anchors
 * so background throttling, clock skew, reconnects, and long (>1h) calls remain accurate.
 */
export function useCallTimer(
  isConnected: boolean,
  options: UseCallTimerOptions = {},
) {
  const {
    callId,
    isSessionActive,
    connectedAt,
    nowMs = defaultMonotonicNowMs,
    syncedWallNowMs = getSyncedNowMs,
    isServerClockSynced = () => getServerClockStatus().isSynced,
    maxFutureAnchorSkewMs = DEFAULT_MAX_FUTURE_ANCHOR_SKEW_MS,
  } = options;
  const normalizedCallKey = callId !== undefined && callId !== null ? String(callId) : '__default__';
  const sessionAlive = isSessionActive !== undefined ? isSessionActive : isConnected;

  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [serverClockRevision, setServerClockRevision] = useState(0);
  const anchorStateRef = useRef<CallTimerAnchorState>(createEmptyCallTimerState());
  const nowMsRef = useRef(nowMs);
  nowMsRef.current = nowMs;
  const syncedWallNowMsRef = useRef(syncedWallNowMs);
  syncedWallNowMsRef.current = syncedWallNowMs;
  const isServerSyncedRef = useRef(isServerClockSynced);
  isServerSyncedRef.current = isServerClockSynced;

  useEffect(() => {
    return subscribeServerTime(() => {
      setServerClockRevision((r) => r + 1);
    });
  }, []);

  useEffect(() => {
    const nextAnchor = reconcileCallTimerAnchor(anchorStateRef.current, {
      callKey: normalizedCallKey,
      isConnected,
      isSessionActive: sessionAlive,
      connectedAt,
      monoNowMs: nowMsRef.current(),
      syncedWallNowMs: syncedWallNowMsRef.current(),
      isServerSynced: isServerSyncedRef.current(),
      maxFutureAnchorSkewMs,
    });
    anchorStateRef.current = nextAnchor;

    if (!sessionAlive) {
      setElapsedSeconds((prev) => (prev === 0 ? prev : 0));
      return;
    }

    if (nextAnchor.callKey === null) {
      setElapsedSeconds((prev) => (prev === 0 ? prev : 0));
    }

    if (!isConnected) {
      // Temporary reconnect of the same active session: keep anchor intact, stop UI tick interval.
      return;
    }

    const syncElapsed = () => {
      const next = computeCallTimerElapsedSeconds(anchorStateRef.current, {
        monoNowMs: nowMsRef.current(),
        syncedWallNowMs: syncedWallNowMsRef.current(),
        isServerSynced: isServerSyncedRef.current(),
      });
      setElapsedSeconds((prev) => (prev === next ? prev : next));
    };

    syncElapsed();

    const interval = window.setInterval(syncElapsed, 1000);
    const handleVisibilityOrFocus = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        syncElapsed();
      }
    };

    const unsubServerTime = subscribeServerTime(syncElapsed);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', handleVisibilityOrFocus);
    }

    return () => {
      window.clearInterval(interval);
      unsubServerTime();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', handleVisibilityOrFocus);
      }
    };
  }, [isConnected, sessionAlive, normalizedCallKey, connectedAt, maxFutureAnchorSkewMs, serverClockRevision]);

  const resetTimer = useCallback(() => {
    anchorStateRef.current = createEmptyCallTimerState();
    setElapsedSeconds((prev) => (prev === 0 ? prev : 0));
  }, []);

  return {
    elapsedSeconds,
    formattedDuration: formatCallDuration(elapsedSeconds),
    resetTimer,
  };
}
