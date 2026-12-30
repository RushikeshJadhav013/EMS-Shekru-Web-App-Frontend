import React from 'react';
import { CalendarOff } from 'lucide-react';
import { AttendanceRestrictionStatus } from '@/utils/attendanceDateRestriction';

interface AttendanceRestrictionBannerProps {
  restriction: AttendanceRestrictionStatus;
}

/**
 * Informational banner displayed near attendance controls when Check-In / Check-Out
 * is disabled due to weekends (Saturday/Sunday) or official holidays.
 */
export const AttendanceRestrictionBanner: React.FC<AttendanceRestrictionBannerProps> = ({
  restriction,
}) => {
  if (!restriction.isRestricted) return null;

  const isHoliday = restriction.reason === 'holiday';

  return (
    <div
      role="status"
      aria-live="polite"
      className={`rounded-xl border-2 px-4 py-3 flex items-start gap-3 ${
        isHoliday
          ? 'bg-indigo-50/90 border-indigo-300 text-indigo-950 dark:bg-indigo-950/30 dark:border-indigo-800 dark:text-indigo-100'
          : 'bg-amber-50/90 border-amber-300 text-amber-950 dark:bg-amber-950/30 dark:border-amber-800 dark:text-amber-100'
      }`}
    >
      <div
        className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
          isHoliday
            ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/60 dark:text-indigo-300'
            : 'bg-amber-100 text-amber-700 dark:bg-amber-900/60 dark:text-amber-300'
        }`}
      >
        <CalendarOff className="h-4 w-4" />
      </div>
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="text-sm font-bold leading-snug">
          {isHoliday && restriction.holidayName
            ? `Official Holiday: ${restriction.holidayName}`
            : `Weekend (${restriction.dayName})`}
        </p>
        <p className="text-xs font-medium opacity-90">{restriction.message}</p>
      </div>
    </div>
  );
};

export default AttendanceRestrictionBanner;
