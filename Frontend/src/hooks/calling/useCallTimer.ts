import { useCallback, useEffect, useRef, useState } from 'react';

export interface UseCallTimerOptions {
  callId?: string | number | null;
  isSessionActive?: boolean;
  nowMs?: () => number;
}

function defaultMonotonicNowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

function computeElapsedSeconds(anchorMs: number | null, currentMs: number): number {
  if (anchorMs === null || !Number.isFinite(anchorMs) || !Number.isFinite(currentMs)) {
    return 0;
  }
  const diffSec = Math.floor((currentMs - anchorMs) / 1000);
  return Number.isFinite(diffSec) && diffSec > 0 ? diffSec : 0;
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

/**
 * Computes elapsed connected call duration from an anchored monotonic reference
 * (performance.now()) so Chrome background throttling or delayed intervals never drift.
 */
export function useCallTimer(
  isConnected: boolean,
  options: UseCallTimerOptions = {},
) {
  const { callId, isSessionActive, nowMs = defaultMonotonicNowMs } = options;
  const normalizedCallKey = callId !== undefined && callId !== null ? String(callId) : '__default__';
  const sessionAlive = isSessionActive !== undefined ? isSessionActive : isConnected;

  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const anchorMonoMsRef = useRef<number | null>(null);
  const anchoredCallKeyRef = useRef<string | null>(null);
  const nowMsRef = useRef(nowMs);
  nowMsRef.current = nowMs;

  useEffect(() => {
    // Switching to a different call or ending the active session clears the monotonic anchor.
    if (!sessionAlive) {
      anchorMonoMsRef.current = null;
      anchoredCallKeyRef.current = null;
      setElapsedSeconds((prev) => (prev === 0 ? prev : 0));
      return;
    }

    if (anchoredCallKeyRef.current !== null && anchoredCallKeyRef.current !== normalizedCallKey) {
      anchorMonoMsRef.current = null;
      anchoredCallKeyRef.current = null;
      setElapsedSeconds((prev) => (prev === 0 ? prev : 0));
    }

    if (!isConnected) {
      // Temporary reconnect of the same active session: keep anchor intact, stop UI tick interval.
      return;
    }

    if (anchorMonoMsRef.current === null || anchoredCallKeyRef.current !== normalizedCallKey) {
      anchorMonoMsRef.current = nowMsRef.current();
      anchoredCallKeyRef.current = normalizedCallKey;
    }

    const syncElapsed = () => {
      const next = computeElapsedSeconds(anchorMonoMsRef.current, nowMsRef.current());
      setElapsedSeconds((prev) => (prev === next ? prev : next));
    };

    syncElapsed();

    const interval = window.setInterval(syncElapsed, 1000);
    const handleVisibilityOrFocus = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        syncElapsed();
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', handleVisibilityOrFocus);
    }

    return () => {
      window.clearInterval(interval);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', handleVisibilityOrFocus);
      }
    };
  }, [isConnected, sessionAlive, normalizedCallKey]);

  const resetTimer = useCallback(() => {
    anchorMonoMsRef.current = null;
    anchoredCallKeyRef.current = null;
    setElapsedSeconds((prev) => (prev === 0 ? prev : 0));
  }, []);

  return {
    elapsedSeconds,
    formattedDuration: formatCallDuration(elapsedSeconds),
    resetTimer,
  };
}
