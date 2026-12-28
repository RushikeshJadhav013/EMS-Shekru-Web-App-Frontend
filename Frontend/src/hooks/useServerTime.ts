import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  getServerClockStatus,
  getSyncedNowDate,
  getSyncedNowMs,
  serverTimeService,
  subscribeISTDateChange,
  subscribeServerTime,
  type ServerClockStatus,
} from '@/services/serverTime';
import { getTodayISTYMD } from '@/utils/istCalendar';

/**
 * Mounts centralized server-time lifecycle synchronization once per app tree.
 * Safe under React StrictMode double invocation via ref-counting.
 */
export function useServerTimeSyncLifecycle(): void {
  useEffect(() => {
    return serverTimeService.initializeLifecycle();
  }, []);
}

export function useServerClockStatus(): ServerClockStatus {
  return useSyncExternalStore(
    subscribeServerTime,
    getServerClockStatus,
    getServerClockStatus,
  );
}

/**
 * Returns today's IST date (`YYYY-MM-DD`) backed by synchronized server time
 * and automatically updates on initial server sync or across IST midnight rollover.
 */
export function useISTTodayYMD(): string {
  const [todayYMD, setTodayYMD] = useState<string>(() => getTodayISTYMD());

  useEffect(() => {
    const refresh = () => {
      const next = getTodayISTYMD();
      setTodayYMD((prev) => (prev === next ? prev : next));
    };

    refresh();
    const unsubStatus = subscribeServerTime(refresh);
    const unsubDate = subscribeISTDateChange(refresh);
    return () => {
      unsubStatus();
      unsubDate();
    };
  }, []);

  return todayYMD;
}

/**
 * Returns a synchronized `Date` that updates on initial server sync, IST midnight
 * rollover, and minute boundaries (`:00` seconds) for lightweight header clock displays,
 * avoiding a 1-second global React re-render loop.
 */
export function useSyncedISTMinuteDate(): Date {
  const [nowDate, setNowDate] = useState<Date>(() => getSyncedNowDate());

  useEffect(() => {
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    const scheduleNextMinuteTick = () => {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }
      const currentMs = getSyncedNowMs();
      const remainderMs = ((currentMs % 60_000) + 60_000) % 60_000;
      const delayMs = Math.max(250, 60_000 - remainderMs + 50);
      timeoutId = setTimeout(() => {
        if (disposed) return;
        setNowDate(getSyncedNowDate());
        scheduleNextMinuteTick();
      }, delayMs);
    };

    const refreshNow = () => {
      if (disposed) return;
      setNowDate(getSyncedNowDate());
      scheduleNextMinuteTick();
    };

    refreshNow();
    const unsubStatus = subscribeServerTime(refreshNow);
    const unsubDate = subscribeISTDateChange(refreshNow);

    return () => {
      disposed = true;
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }
      unsubStatus();
      unsubDate();
    };
  }, []);

  return nowDate;
}
