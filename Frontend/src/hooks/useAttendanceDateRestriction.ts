import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useHolidays } from '@/contexts/HolidayContext';
import { todayIST } from '@/utils/timezone';
import {
  getAttendanceRestrictionStatus,
  AttendanceRestrictionStatus,
} from '@/utils/attendanceDateRestriction';

/**
 * React hook that tracks the current IST calendar date in real time (midnight rollover
 * and tab focus) alongside live HolidayContext records so attendance restrictions always
 * reflect today's actual date and newly added/updated holidays.
 */
export function useAttendanceDateRestriction() {
  const { holidays, isLoading: isHolidaysLoading, refreshHolidays } = useHolidays();
  const [currentDateKey, setCurrentDateKey] = useState<string>(() => todayIST('yyyy-MM-dd'));
  const lastRefreshAtRef = useRef<number>(0);

  useEffect(() => {
    lastRefreshAtRef.current = Date.now();
    refreshHolidays();
  }, [refreshHolidays]);

  useEffect(() => {
    const syncCurrentDateAndHolidays = () => {
      const latestKey = todayIST('yyyy-MM-dd');
      const nowMs = Date.now();
      const dateChanged = latestKey !== currentDateKey;

      if (dateChanged) {
        setCurrentDateKey(latestKey);
      }

      if (dateChanged || nowMs - lastRefreshAtRef.current > 15000) {
        lastRefreshAtRef.current = nowMs;
        refreshHolidays();
      }
    };

    const intervalId = window.setInterval(() => {
      const latestKey = todayIST('yyyy-MM-dd');
      if (latestKey !== currentDateKey) {
        setCurrentDateKey(latestKey);
        lastRefreshAtRef.current = Date.now();
        refreshHolidays();
      }
    }, 30000);

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        syncCurrentDateAndHolidays();
      }
    };

    window.addEventListener('focus', syncCurrentDateAndHolidays);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', syncCurrentDateAndHolidays);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [currentDateKey, refreshHolidays]);

  const status: AttendanceRestrictionStatus = useMemo(
    () => getAttendanceRestrictionStatus(holidays, new Date()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [holidays, currentDateKey],
  );

  const evaluateNow = useCallback(
    () => getAttendanceRestrictionStatus(holidays, new Date()),
    [holidays],
  );

  return {
    ...status,
    isHolidaysLoading,
    holidays,
    refreshHolidays,
    evaluateNow,
  };
}
