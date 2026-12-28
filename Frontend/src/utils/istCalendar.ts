/**
 * Pure Indian Standard Time (Asia/Kolkata, UTC+05:30) calendar utilities
 * for Phase 1A modules (Leaves, Expenses, Tasks, Projects).
 *
 * Intentionally isolated from src/utils/timezone.ts so Attendance / Office
 * Check-In & Check-Out timing logic remains completely untouched.
 */

import { formatInTimeZone } from 'date-fns-tz';
import { getSyncedNowDate } from '@/services/serverTime';

export const IST_TIMEZONE = 'Asia/Kolkata';
export const IST_OFFSET = '+05:30';

const MONTH_NAME_TO_NUM: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const MONTH_NAMES_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export type TaskDueClassification = 'upcoming' | 'due_today' | 'overdue' | 'none';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Returns the exact number of days in a Gregorian calendar month (1-indexed month).
 */
export function getDaysInMonth(year: number, month1Based: number): number {
  if (!Number.isInteger(year) || !Number.isInteger(month1Based) || month1Based < 1 || month1Based > 12) {
    return 0;
  }
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
}

/**
 * Validates that (year, month1Based, day) is a real Gregorian calendar date.
 */
export function isValidCalendarYMD(year: number, month1Based: number, day: number): boolean {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month1Based) ||
    !Number.isInteger(day) ||
    year < 1900 ||
    year > 9999 ||
    month1Based < 1 ||
    month1Based > 12
  ) {
    return false;
  }
  return day >= 1 && day <= getDaysInMonth(year, month1Based);
}

/**
 * Formats integer calendar components to strict YYYY-MM-DD.
 */
export function formatYMDParts(year: number, month1Based: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${pad2(month1Based)}-${pad2(day)}`;
}

/**
 * Parses a strict YYYY-MM-DD prefix into numeric calendar components if valid.
 */
export function parseCalendarYMDParts(
  ymd: string | null | undefined,
): { year: number; month: number; day: number } | null {
  if (!ymd || typeof ymd !== 'string') return null;
  const match = ymd.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!isValidCalendarYMD(year, month, day)) return null;
  return { year, month, day };
}

/**
 * Returns the current date components in Asia/Kolkata regardless of browser/device timezone,
 * defaulting to synchronized server time.
 */
export function getISTYearMonthDay(referenceDate: Date = getSyncedNowDate()): {
  year: number;
  month: number;
  day: number;
  dayOfWeek: number;
} {
  const safeDate = Number.isNaN(referenceDate.getTime()) ? getSyncedNowDate() : referenceDate;
  const istYmd = formatInTimeZone(safeDate, IST_TIMEZONE, 'yyyy-MM-dd');
  const [yearStr, monthStr, dayStr] = istYmd.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  const dayOfWeek = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return { year, month, day, dayOfWeek };
}

/**
 * Returns today's calendar date in Asia/Kolkata as YYYY-MM-DD,
 * defaulting to synchronized server time.
 */
export function getTodayISTYMD(referenceDate: Date = getSyncedNowDate()): string {
  const safeDate = Number.isNaN(referenceDate.getTime()) ? getSyncedNowDate() : referenceDate;
  return formatInTimeZone(safeDate, IST_TIMEZONE, 'yyyy-MM-dd');
}

/**
 * Returns month bounds and display label (e.g. "Dec 2026") for the active IST month.
 */
export function getISTMonthRangeYMD(referenceDate: Date = getSyncedNowDate()): {
  year: number;
  month: number;
  yearMonth: string;
  monthLabel: string;
  startYMD: string;
  endYMD: string;
} {
  const { year, month } = getISTYearMonthDay(referenceDate);
  const lastDay = getDaysInMonth(year, month);
  const yearMonth = `${String(year).padStart(4, '0')}-${pad2(month)}`;
  return {
    year,
    month,
    yearMonth,
    monthLabel: `${MONTH_NAMES_SHORT[month - 1]} ${year}`,
    startYMD: `${yearMonth}-01`,
    endYMD: `${yearMonth}-${pad2(lastDay)}`,
  };
}

/**
 * Returns the Sunday-starting week start date (YYYY-MM-DD) in Asia/Kolkata.
 */
export function getISTWeekStartYMD(referenceDate: Date = getSyncedNowDate()): string {
  const { year, month, day, dayOfWeek } = getISTYearMonthDay(referenceDate);
  const d = new Date(Date.UTC(year, month - 1, day - dayOfWeek));
  return formatYMDParts(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

/**
 * Subtracts whole calendar months from the current IST date, clamping the day
 * cleanly to the last day of the target month (handles Mar 31 -> Feb 28/29 and Jan -> Dec).
 */
export function shiftISTMonthsYMD(monthsAgo: number, referenceDate: Date = getSyncedNowDate()): string {
  const { year, month, day } = getISTYearMonthDay(referenceDate);
  const totalMonths = year * 12 + (month - 1) - Math.trunc(monthsAgo);
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (((totalMonths % 12) + 12) % 12) + 1;
  const maxDay = getDaysInMonth(targetYear, targetMonth);
  const clampedDay = Math.min(day, maxDay);
  return formatYMDParts(targetYear, targetMonth, clampedDay);
}

/**
 * Subtracts whole calendar days from a YYYY-MM-DD calendar date using pure UTC arithmetic.
 */
export function addCalendarDaysYMD(ymd: string, deltaDays: number): string | null {
  const parts = parseCalendarYMDParts(ymd);
  if (!parts) return null;
  const dt = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + deltaDays));
  return formatYMDParts(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

/**
 * Extracts a strict YYYY-MM-DD calendar date from date-only strings, supported
 * text display dates ("24 Dec 2026", "Dec 24, 2026"), ISO datetimes with optional
 * explicit offset/Z, epoch timestamps, or valid Date instances.
 *
 * Invalid Gregorian dates (e.g. 2025-02-29, 2026-04-31) and unsupported/ambiguous
 * formats return null immediately without falling through to permissive JS Date rollover.
 */
export function extractCalendarYMD(
  input: string | Date | number | null | undefined,
): string | null {
  if (input === null || input === undefined) return null;

  if (input instanceof Date) {
    if (Number.isNaN(input.getTime())) return null;
    return formatInTimeZone(input, IST_TIMEZONE, 'yyyy-MM-dd');
  }

  if (typeof input === 'number') {
    if (!Number.isFinite(input)) return null;
    const dt = new Date(input);
    if (Number.isNaN(dt.getTime())) return null;
    return formatInTimeZone(dt, IST_TIMEZONE, 'yyyy-MM-dd');
  }

  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed || trimmed.toLowerCase() === 'null' || trimmed.toLowerCase() === 'undefined') {
    return null;
  }

  // 1. Strict date-only format: YYYY-MM-DD (reject invalid calendar dates immediately)
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const exactYmd = parseCalendarYMDParts(trimmed);
    return exactYmd ? formatYMDParts(exactYmd.year, exactYmd.month, exactYmd.day) : null;
  }

  // 2. Text display date: "DD Mon YYYY" (e.g. "24 Dec 2026")
  const dMonYMatch = trimmed.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
  if (dMonYMatch) {
    const day = Number(dMonYMatch[1]);
    const month = MONTH_NAME_TO_NUM[dMonYMatch[2].toLowerCase()];
    const year = Number(dMonYMatch[3]);
    return month && isValidCalendarYMD(year, month, day)
      ? formatYMDParts(year, month, day)
      : null;
  }

  // 3. Text display date: "Mon DD, YYYY" (e.g. "Dec 24, 2026")
  const monDYMatch = trimmed.match(/^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/);
  if (monDYMatch) {
    const month = MONTH_NAME_TO_NUM[monDYMatch[1].toLowerCase()];
    const day = Number(monDYMatch[2]);
    const year = Number(monDYMatch[3]);
    return month && isValidCalendarYMD(year, month, day)
      ? formatYMDParts(year, month, day)
      : null;
  }

  // 4. ISO datetime format: YYYY-MM-DD[T ]HH:mm[:ss[.sss]][Z | ±HH:MM | ±HHMM]
  const dateTimeMatch = trimmed.match(
    /^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(.*)$/,
  );
  if (dateTimeMatch) {
    const year = Number(dateTimeMatch[1]);
    const month = Number(dateTimeMatch[2]);
    const day = Number(dateTimeMatch[3]);
    if (!isValidCalendarYMD(year, month, day)) {
      return null;
    }

    const hour = Number(dateTimeMatch[4]);
    const minute = Number(dateTimeMatch[5]);
    const second = dateTimeMatch[6] !== undefined ? Number(dateTimeMatch[6]) : 0;
    if (
      !Number.isInteger(hour) ||
      !Number.isInteger(minute) ||
      !Number.isInteger(second) ||
      hour < 0 ||
      hour > 23 ||
      minute < 0 ||
      minute > 59 ||
      second < 0 ||
      second > 59
    ) {
      return null;
    }

    const tzPart = (dateTimeMatch[7] || '').trim();
    if (!tzPart) {
      // Timezone-less ISO datetime: return validated calendar date directly without local-TZ shift
      return formatYMDParts(year, month, day);
    }

    const offsetMatch = tzPart.match(/^(?:[zZ]|([+-])(\d{2}):?(\d{2}))$/);
    if (!offsetMatch) {
      return null;
    }

    let normalizedTz = 'Z';
    if (offsetMatch[1]) {
      const offH = Number(offsetMatch[2]);
      const offM = Number(offsetMatch[3]);
      if (offH > 14 || offM > 59 || (offH === 14 && offM > 0)) {
        return null;
      }
      normalizedTz = `${offsetMatch[1]}${offsetMatch[2]}:${offsetMatch[3]}`;
    }

    const isoInstant = `${formatYMDParts(year, month, day)}T${pad2(hour)}:${pad2(minute)}:${pad2(second)}${normalizedTz}`;
    const parsed = new Date(isoInstant);
    if (Number.isNaN(parsed.getTime())) {
      return null;
    }
    return formatInTimeZone(parsed, IST_TIMEZONE, 'yyyy-MM-dd');
  }

  return null;
}

/**
 * Formats a calendar date or timestamp into a consistent IST display string (default "dd MMM yyyy").
 * Pure YYYY-MM-DD values are anchored at noon IST so calendar days never shift by -1 day.
 */
export function formatCalendarYMD(
  input: string | Date | number | null | undefined,
  pattern: string = 'dd MMM yyyy',
  fallback: string = '-',
): string {
  const ymd = extractCalendarYMD(input);
  if (!ymd) return fallback;
  const anchor = new Date(`${ymd}T12:00:00${IST_OFFSET}`);
  if (Number.isNaN(anchor.getTime())) return fallback;
  return formatInTimeZone(anchor, IST_TIMEZONE, pattern);
}

/**
 * Builds an explicit IST ISO timestamp string for API fields expecting ISO datetimes
 * representing a calendar date (e.g. "2026-12-23T00:00:00+05:30").
 */
export function toISTStartOfDayISO(ymd: string | null | undefined, referenceDate: Date = getSyncedNowDate()): string {
  const validYmd = extractCalendarYMD(ymd) || getTodayISTYMD(referenceDate);
  return `${validYmd}T00:00:00${IST_OFFSET}`;
}

/**
 * Converts a YYYY-MM-DD (or extractable date) into a browser-local midnight Date
 * suitable ONLY for UI calendar/DatePicker components so the selected grid cell matches YYYY-MM-DD.
 */
export function parseYMDToLocalPickerDate(input: string | Date | number | null | undefined): Date | undefined {
  if (input instanceof Date) {
    if (Number.isNaN(input.getTime())) return undefined;
    return new Date(input.getFullYear(), input.getMonth(), input.getDate());
  }
  const ymd = extractCalendarYMD(input);
  if (!ymd) return undefined;
  const parts = parseCalendarYMDParts(ymd);
  if (!parts) return undefined;
  return new Date(parts.year, parts.month - 1, parts.day);
}

/**
 * Extracts YYYY-MM-DD from a UI calendar/DatePicker Date using its local calendar fields
 * (so a clicked cell stays exact regardless of timezone). Falls back to IST today if empty.
 */
export function formatLocalPickerDateToYMD(date: Date | null | undefined): string {
  if (!date || Number.isNaN(date.getTime())) {
    return getTodayISTYMD();
  }
  return formatYMDParts(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

/**
 * Returns today's IST calendar date as a local Date object for initializing DatePickers cleanly.
 */
export function getISTTodayAsLocalPickerDate(referenceDate: Date = getSyncedNowDate()): Date {
  return parseYMDToLocalPickerDate(getTodayISTYMD(referenceDate)) || getSyncedNowDate();
}

/**
 * Computes inclusive Gregorian calendar days between two dates (minimum 1) without DST drift.
 */
export function getInclusiveCalendarDays(
  start: string | Date | null | undefined,
  end: string | Date | null | undefined,
): number {
  const startYmd =
    start instanceof Date ? formatLocalPickerDateToYMD(start) : extractCalendarYMD(start);
  const endYmd =
    end instanceof Date ? formatLocalPickerDateToYMD(end) : extractCalendarYMD(end);

  const sParts = parseCalendarYMDParts(startYmd);
  const eParts = parseCalendarYMDParts(endYmd);
  if (!sParts || !eParts) return 1;

  const startUtcMs = Date.UTC(sParts.year, sParts.month - 1, sParts.day);
  const endUtcMs = Date.UTC(eParts.year, eParts.month - 1, eParts.day);
  const diffDays = Math.round((endUtcMs - startUtcMs) / 86_400_000);
  return Math.max(1, diffDays + 1);
}

/**
 * Compares a task's due date (calendar YYYY-MM-DD or ISO timestamp) against today's IST calendar date.
 * - Completed / Cancelled tasks are never overdue.
 * - dueYMD === todayIST -> 'due_today' (NOT overdue; remains active through 23:59:59 IST)
 * - dueYMD > todayIST -> 'upcoming'
 * - dueYMD < todayIST -> 'overdue'
 */
export function classifyTaskDueDateIST(
  dueDateInput: string | Date | null | undefined,
  status?: string | null,
  todayISTOverride?: string,
): TaskDueClassification {
  const normalizedStatus = (status || '').trim().toLowerCase().replace(/[-_\s]+/g, '');
  if (normalizedStatus === 'completed' || normalizedStatus === 'done' || normalizedStatus === 'cancelled' || normalizedStatus === 'canceled') {
    return 'none';
  }
  const dueYmd = extractCalendarYMD(dueDateInput);
  if (!dueYmd) return 'none';
  const todayYmd = todayISTOverride && parseCalendarYMDParts(todayISTOverride)
    ? todayISTOverride
    : getTodayISTYMD();

  if (dueYmd < todayYmd) return 'overdue';
  if (dueYmd === todayYmd) return 'due_today';
  return 'upcoming';
}

/**
 * Evaluates whether a YYYY-MM-DD string (with optional timestamp fallback) belongs to the
 * active IST calendar month.
 */
export function isYMDInISTMonth(
  ymdOrRaw: string | Date | number | null | undefined,
  referenceDate: Date = getSyncedNowDate(),
): boolean {
  const ymd = extractCalendarYMD(ymdOrRaw);
  if (!ymd) return false;
  const { yearMonth } = getISTMonthRangeYMD(referenceDate);
  return ymd.startsWith(`${yearMonth}-`);
}

/**
 * Evaluates whether a YYYY-MM-DD string (with optional timestamp fallback) falls in a given
 * month offset prior to the current IST month (e.g., 1 = previous IST month).
 */
export function isYMDInOffsetISTMonth(
  ymdOrRaw: string | Date | number | null | undefined,
  monthsAgo: number,
  referenceDate: Date = getSyncedNowDate(),
): boolean {
  const ymd = extractCalendarYMD(ymdOrRaw);
  if (!ymd) return false;
  const { year, month } = getISTYearMonthDay(referenceDate);
  const totalMonths = year * 12 + (month - 1) - Math.trunc(monthsAgo);
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (((totalMonths % 12) + 12) % 12) + 1;
  const prefix = `${String(targetYear).padStart(4, '0')}-${pad2(targetMonth)}-`;
  return ymd.startsWith(prefix);
}

/**
 * Returns first and last YYYY-MM-DD bounds for a specific 1-based Gregorian month & year.
 */
export function getCalendarMonthBoundsYMD(
  year: number,
  month1Based: number,
): { startYMD: string; endYMD: string } | null {
  if (!Number.isInteger(year) || !Number.isInteger(month1Based) || month1Based < 1 || month1Based > 12) {
    return null;
  }
  const lastDay = getDaysInMonth(year, month1Based);
  return {
    startYMD: formatYMDParts(year, month1Based, 1),
    endYMD: formatYMDParts(year, month1Based, lastDay),
  };
}

export type ISTPeriodPreset =
  | 'current_month'
  | 'last_month'
  | 'last_3_months'
  | 'last_6_months'
  | 'last_year';

/**
 * Computes inclusive YYYY-MM-DD bounds in Asia/Kolkata for common filter presets,
 * preventing JS Date month-end overflow and January/December year rollover bugs.
 */
export function getISTPeriodRangeYMD(
  preset: ISTPeriodPreset,
  referenceDate: Date = getSyncedNowDate(),
): { startYMD: string; endYMD: string } {
  const { year, month, endYMD: currentMonthEnd } = getISTMonthRangeYMD(referenceDate);

  if (preset === 'current_month') {
    return {
      startYMD: formatYMDParts(year, month, 1),
      endYMD: currentMonthEnd,
    };
  }

  if (preset === 'last_month') {
    const prevParts = parseCalendarYMDParts(shiftISTMonthsYMD(1, referenceDate));
    if (prevParts) {
      return {
        startYMD: formatYMDParts(prevParts.year, prevParts.month, 1),
        endYMD: formatYMDParts(
          prevParts.year,
          prevParts.month,
          getDaysInMonth(prevParts.year, prevParts.month),
        ),
      };
    }
  }

  const monthsBack =
    preset === 'last_3_months' ? 3 : preset === 'last_6_months' ? 6 : 12;
  const startPrefix = shiftISTMonthsYMD(monthsBack, referenceDate).slice(0, 7);
  return {
    startYMD: `${startPrefix}-01`,
    endYMD: currentMonthEnd,
  };
}

export interface ISTInstantParseOptions {
  /**
   * Enable ONLY for confirmed legacy backend fields that emit timezone-less
   * wall-clock IST datetimes (e.g. ChatSession.created_at / last_message_at).
   * Never enable globally for unverified timezone-less timestamps.
   */
  assumeNaiveIST?: boolean;
}

/**
 * Parses Unix epoch seconds (integer or fractional), Unix epoch milliseconds,
 * explicit offset/Z ISO strings, valid Date objects, or (when explicitly opted in)
 * confirmed legacy naive IST datetime strings into an exact UTC instant Date.
 *
 * Invalid/missing inputs return null without throwing or fabricating "now".
 */
export function parseISTInstant(
  input: string | number | Date | null | undefined,
  options: ISTInstantParseOptions = {},
): Date | null {
  if (input === null || input === undefined) return null;

  if (input instanceof Date) {
    return Number.isNaN(input.getTime()) ? null : new Date(input.getTime());
  }

  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input <= 0) return null;
    const ms = input < 1e11 ? Math.round(input * 1000) : Math.round(input);
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed || trimmed.toLowerCase() === 'null' || trimmed.toLowerCase() === 'undefined') {
    return null;
  }

  // Numeric string (Unix epoch seconds/fractional seconds or ms)
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    if (!Number.isFinite(num) || num <= 0) return null;
    const ms = num < 1e11 ? Math.round(num * 1000) : Math.round(num);
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  // Pure date-only YYYY-MM-DD
  const ymdParts = parseCalendarYMDParts(trimmed);
  if (ymdParts) {
    const tz = options.assumeNaiveIST ? IST_OFFSET : 'Z';
    const d = new Date(`${formatYMDParts(ymdParts.year, ymdParts.month, ymdParts.day)}T00:00:00${tz}`);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  // Normalize optional trailing UTC / GMT label
  const normalizedUtcLabel = trimmed.replace(/\s+(?:UTC|GMT)$/i, 'Z');

  // Strict ISO / SQL datetime validation: YYYY-MM-DD[T ]HH:mm[:ss[.sss]][Z | ±HH:MM | ±HHMM]
  const dtMatch = normalizedUtcLabel.match(
    /^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?(.*)$/,
  );
  if (dtMatch) {
    const year = Number(dtMatch[1]);
    const month = Number(dtMatch[2]);
    const day = Number(dtMatch[3]);
    const hour = Number(dtMatch[4]);
    const minute = Number(dtMatch[5]);
    const second = dtMatch[6] !== undefined ? Number(dtMatch[6]) : 0;
    const frac = dtMatch[7] || '';

    if (
      !isValidCalendarYMD(year, month, day) ||
      !Number.isInteger(hour) ||
      !Number.isInteger(minute) ||
      !Number.isInteger(second) ||
      hour < 0 ||
      hour > 23 ||
      minute < 0 ||
      minute > 59 ||
      second < 0 ||
      second > 59
    ) {
      return null;
    }

    const rawTz = (dtMatch[8] || '').trim();
    let tzSuffix: string;
    if (!rawTz) {
      tzSuffix = options.assumeNaiveIST ? IST_OFFSET : 'Z';
    } else {
      const offsetMatch = rawTz.match(/^(?:[zZ]|([+-])(\d{2}):?(\d{2}))$/);
      if (!offsetMatch) return null;
      if (offsetMatch[1]) {
        const offH = Number(offsetMatch[2]);
        const offM = Number(offsetMatch[3]);
        if (offH > 14 || offM > 59 || (offH === 14 && offM > 0)) {
          return null;
        }
        tzSuffix = `${offsetMatch[1]}${offsetMatch[2]}:${offsetMatch[3]}`;
      } else {
        tzSuffix = 'Z';
      }
    }

    const normalizedFrac = frac ? `.${frac.slice(1, 4).padEnd(3, '0')}` : '';
    const iso = `${formatYMDParts(year, month, day)}T${pad2(hour)}:${pad2(minute)}:${pad2(second)}${normalizedFrac}${tzSuffix}`;
    const parsed = new Date(iso);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  return null;
}

/**
 * Formats an instant into explicit IST ISO string (`YYYY-MM-DDTHH:mm:ss+05:30`,
 * preserving `.SSS` when non-zero sub-second precision exists).
 * Returns '' for missing/invalid timestamps rather than fabricating client time.
 */
export function toISTDateTimeISO(
  input: string | number | Date | null | undefined,
  options: ISTInstantParseOptions & { preserveSubSecond?: boolean } = {},
): string {
  const parsed = parseISTInstant(input, options);
  if (!parsed) return '';
  const hasSubSecond = (options.preserveSubSecond ?? true) && parsed.getUTCMilliseconds() !== 0;
  const pattern = hasSubSecond ? "yyyy-MM-dd'T'HH:mm:ss.SSS'+05:30'" : "yyyy-MM-dd'T'HH:mm:ss'+05:30'";
  return formatInTimeZone(parsed, IST_TIMEZONE, pattern);
}

/**
 * Single-pass IST formatting for any valid timestamp/instant without browser-local
 * timezone shifts or double conversion. Returns `fallback` safely on missing/invalid input.
 */
export function formatInstantInIST(
  input: string | number | Date | null | undefined,
  pattern: string = 'h:mm a',
  fallback: string = '—',
  options: ISTInstantParseOptions = {},
): string {
  const parsed = parseISTInstant(input, options);
  if (!parsed) return fallback;
  return formatInTimeZone(parsed, IST_TIMEZONE, pattern);
}

/**
 * Evaluates a timestamp's IST calendar date against Today / Yesterday in Asia/Kolkata
 * for message date separators (`Today`, `Yesterday`, or formatted date such as `December 24, 2026`).
 * Returns null for missing/invalid timestamps.
 */
export function getISTDateGroupLabel(
  input: string | number | Date | null | undefined,
  options: ISTInstantParseOptions & { referenceDate?: Date; olderPattern?: string } = {},
): string | null {
  const parsed = parseISTInstant(input, options);
  if (!parsed) return null;

  const targetYmd = formatInTimeZone(parsed, IST_TIMEZONE, 'yyyy-MM-dd');
  const todayYmd = getTodayISTYMD(options.referenceDate);
  const yesterdayYmd = addCalendarDaysYMD(todayYmd, -1);

  if (targetYmd === todayYmd) return 'Today';
  if (yesterdayYmd && targetYmd === yesterdayYmd) return 'Yesterday';

  return formatInTimeZone(parsed, IST_TIMEZONE, options.olderPattern || 'MMMM d, yyyy');
}

/**
 * WhatsApp-style compact IST timestamp for chat lists and call history:
 * - Today (IST): `h:mm a`
 * - Yesterday (IST): `Yesterday`
 * - Same IST calendar year: `MMM d`
 * - Prior years: `MM/dd/yy`
 * Avoids `timezone.ts` formatChatTimestampIST double-shift bugs completely.
 */
export function formatISTChatSummaryTimestamp(
  input: string | number | Date | null | undefined,
  options: ISTInstantParseOptions & { referenceDate?: Date; fallback?: string } = {},
): string {
  const fallback = options.fallback ?? '—';
  const parsed = parseISTInstant(input, options);
  if (!parsed) return fallback;

  const targetYmd = formatInTimeZone(parsed, IST_TIMEZONE, 'yyyy-MM-dd');
  const todayYmd = getTodayISTYMD(options.referenceDate);
  const yesterdayYmd = addCalendarDaysYMD(todayYmd, -1);

  if (targetYmd === todayYmd) {
    return formatInTimeZone(parsed, IST_TIMEZONE, 'h:mm a');
  }
  if (yesterdayYmd && targetYmd === yesterdayYmd) {
    return 'Yesterday';
  }
  if (targetYmd.slice(0, 4) === todayYmd.slice(0, 4)) {
    return formatInTimeZone(parsed, IST_TIMEZONE, 'MMM d');
  }
  return formatInTimeZone(parsed, IST_TIMEZONE, 'MM/dd/yy');
}

/**
 * Strictly parses an HTML `<input type="datetime-local">` value (`YYYY-MM-DDTHH:mm`
 * or `YYYY-MM-DDTHH:mm:ss`) as wall-clock Asia/Kolkata (+05:30) time, rejecting
 * non-4-digit years, invalid Gregorian dates, or malformed time parts.
 */
export function parseISTDateTimeLocal(value: string | null | undefined): Date | null {
  if (!value || typeof value !== 'string') return null;
  const trimmed = value.trim();
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] !== undefined ? Number(match[6]) : 0;

  if (
    !isValidCalendarYMD(year, month, day) ||
    !Number.isInteger(hour) ||
    !Number.isInteger(minute) ||
    !Number.isInteger(second) ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    return null;
  }

  const parsed = new Date(
    `${formatYMDParts(year, month, day)}T${pad2(hour)}:${pad2(minute)}:${pad2(second)}${IST_OFFSET}`,
  );
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Converts a backend timestamp into `"YYYY-MM-DDTHH:mm"` in Asia/Kolkata for
 * HTML `<input type="datetime-local">` prefilling without browser-TZ shifts.
 */
export function toISTDateTimeLocalValue(
  input: string | number | Date | null | undefined,
  options: ISTInstantParseOptions = {},
): string {
  const parsed = parseISTInstant(input, options);
  if (!parsed) return '';
  return formatInTimeZone(parsed, IST_TIMEZONE, "yyyy-MM-dd'T'HH:mm");
}

/**
 * Adds a signed duration in minutes to an IST `datetime-local` string using exact
 * instant arithmetic (handles cross-midnight, leap days, month/year rollovers).
 */
export function addMinutesISTDateTimeLocal(
  value: string | null | undefined,
  deltaMinutes: number,
): string {
  const start = parseISTDateTimeLocal(value);
  if (!start || !Number.isFinite(deltaMinutes)) return '';
  const end = new Date(start.getTime() + deltaMinutes * 60_000);
  if (Number.isNaN(end.getTime())) return '';
  return formatInTimeZone(end, IST_TIMEZONE, "yyyy-MM-dd'T'HH:mm");
}

/**
 * Computes signed duration in whole minutes between two IST `datetime-local` or
 * backend timestamp values. Returns null when either value is missing/invalid.
 */
export function getDiffMinutesIST(
  startInput: string | null | undefined,
  endInput: string | null | undefined,
  options: ISTInstantParseOptions = {},
): number | null {
  const start = parseISTDateTimeLocal(startInput) || parseISTInstant(startInput, options);
  const end = parseISTDateTimeLocal(endInput) || parseISTInstant(endInput, options);
  if (!start || !end) return null;
  return Math.round((end.getTime() - start.getTime()) / 60_000);
}