import { APP_TIMEZONE, formatDateIST } from '@/utils/timezone';

export const WEEKEND_RESTRICTION_MESSAGE =
  'Attendance marking is unavailable on weekends (Saturday & Sunday).';

export const HOLIDAY_RESTRICTION_MESSAGE =
  'Attendance marking is unavailable today due to an official holiday.';

export type AttendanceRestrictionReason = 'weekend' | 'holiday';

export interface HolidayLike {
  id?: number;
  date: Date | string;
  name: string;
  is_recurring?: boolean;
}

export interface AttendanceRestrictionStatus {
  isRestricted: boolean;
  reason: AttendanceRestrictionReason | null;
  dayName: string;
  holidayName?: string;
  dateKey: string;
  message: string;
}

const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Normalizes a Holiday date value (ISO date-only string, timestamp string, or Date)
 * to an IST calendar key (`yyyy-MM-dd`) so comparisons match Asia/Kolkata timezone.
 */
export function extractHolidayDateKey(dateValue: Date | string): string {
  if (typeof dateValue === 'string') {
    const trimmed = dateValue.trim();
    if (!trimmed) return '';
    if (DATE_ONLY_REGEX.test(trimmed)) {
      return trimmed;
    }
    const parsed = new Date(trimmed);
    if (isNaN(parsed.getTime())) return '';
    return formatDateIST(parsed, 'yyyy-MM-dd');
  }

  if (dateValue instanceof Date && !isNaN(dateValue.getTime())) {
    return formatDateIST(dateValue, 'yyyy-MM-dd');
  }

  return '';
}

/**
 * Returns the weekday name in Asia/Kolkata (IST), independent of client OS timezone.
 */
export function getISTWeekdayName(referenceDate: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: APP_TIMEZONE,
    weekday: 'long',
  }).format(referenceDate);
}

/**
 * Checks whether the given date (in IST) falls on a Saturday or Sunday.
 */
export function isISTWeekend(referenceDate: Date = new Date()): boolean {
  const dayName = getISTWeekdayName(referenceDate);
  return dayName === 'Saturday' || dayName === 'Sunday';
}

/**
 * Finds an official holiday matching the given reference date in IST,
 * supporting both exact dates and annual recurring holidays.
 */
export function findMatchingHoliday<T extends HolidayLike>(
  holidays: T[],
  referenceDate: Date = new Date(),
): T | undefined {
  if (!Array.isArray(holidays) || holidays.length === 0) return undefined;

  const targetDateKey = formatDateIST(referenceDate, 'yyyy-MM-dd');
  const targetMonthDay = targetDateKey.slice(5);

  return holidays.find((holiday) => {
    const holidayKey = extractHolidayDateKey(holiday.date);
    if (!holidayKey) return false;
    if (holidayKey === targetDateKey) return true;
    if (holiday.is_recurring) {
      return holidayKey.slice(5) === targetMonthDay;
    }
    return false;
  });
}

/**
 * Evaluates whether attendance actions (Check-In / Check-Out) are restricted
 * for the given reference timestamp in IST.
 */
export function getAttendanceRestrictionStatus(
  holidays: HolidayLike[],
  referenceDate: Date = new Date(),
): AttendanceRestrictionStatus {
  const dateKey = formatDateIST(referenceDate, 'yyyy-MM-dd');
  const dayName = getISTWeekdayName(referenceDate);
  const matchedHoliday = findMatchingHoliday(holidays, referenceDate);

  if (matchedHoliday) {
    return {
      isRestricted: true,
      reason: 'holiday',
      dayName,
      holidayName: matchedHoliday.name,
      dateKey,
      message: HOLIDAY_RESTRICTION_MESSAGE,
    };
  }

  if (dayName === 'Saturday' || dayName === 'Sunday') {
    return {
      isRestricted: true,
      reason: 'weekend',
      dayName,
      dateKey,
      message: WEEKEND_RESTRICTION_MESSAGE,
    };
  }

  return {
    isRestricted: false,
    reason: null,
    dayName,
    dateKey,
    message: '',
  };
}
