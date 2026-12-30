import { format } from 'date-fns';
import { LeaveBalance } from '@/contexts/LeaveBalanceContext';
import { todayIST } from '@/utils/timezone';

export interface LeaveTimingValidationOptions {
  /** Assigned login/office start time in HH:MM (or HH:MM:SS) IST format */
  officeStartTime?: string | null;
  /** Optional override for current instant (for testing) */
  now?: Date;
}

export const parseTimeToHoursMinutes = (
  timeStr?: string | null
): { hours: number; minutes: number } | null => {
  if (!timeStr || typeof timeStr !== 'string') return null;
  const match = timeStr.trim().match(/^([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/);
  if (!match) return null;
  return {
    hours: Number(match[1]),
    minutes: Number(match[2]),
  };
};

export const formatTimeHHMM12h = (timeStr?: string | null): string => {
  const parsed = parseTimeToHoursMinutes(timeStr);
  if (!parsed) return timeStr || '';
  const suffix = parsed.hours >= 12 ? 'PM' : 'AM';
  const hour12 = parsed.hours % 12 || 12;
  return `${String(hour12).padStart(2, '0')}:${String(parsed.minutes).padStart(2, '0')} ${suffix}`;
};

const buildISTDateTime = (date: Date, hours: number, minutes: number): Date => {
  const dateStr = format(date, 'yyyy-MM-dd');
  const hh = String(hours).padStart(2, '0');
  const mm = String(minutes).padStart(2, '0');
  return new Date(`${dateStr}T${hh}:${mm}:00+05:30`);
};

/**
 * Validate advance-notice / cutoff rules in IST:
 * - Unpaid Leave: allowed at any time
 * - Sick Leave: allowed up to 2 hours before assigned login/office start time
 * - Other Leave Types: must be applied at least 24 hours in advance
 */
export const getLeaveTimingNotice = (
  leaveType: string,
  startDate: Date,
  options?: LeaveTimingValidationOptions
): { valid: boolean; error?: string; noticeText?: string } => {
  if (!startDate || isNaN(startDate.getTime())) {
    return { valid: false, error: 'Duration is required' };
  }

  const normalizedType = (leaveType || '').trim().toLowerCase();
  const now = options?.now ?? new Date();
  const parsedStart = parseTimeToHoursMinutes(options?.officeStartTime);

  if (normalizedType === 'unpaid') {
    return {
      valid: true,
      noticeText: 'Unpaid leave can be applied at any time.',
    };
  }

  if (normalizedType === 'sick') {
    if (parsedStart) {
      const loginStartUtc = buildISTDateTime(startDate, parsedStart.hours, parsedStart.minutes);
      const cutoffMs = loginStartUtc.getTime() - 2 * 60 * 60 * 1000;
      const formattedLogin = formatTimeHHMM12h(options?.officeStartTime);

      if (now.getTime() > cutoffMs) {
        return {
          valid: false,
          error: `Sick Leave must be applied at least 2 hours before your login start time (${formattedLogin} IST).`,
        };
      }

      return {
        valid: true,
        noticeText: `Valid sick leave request (must be applied at least 2 hours before ${formattedLogin} IST).`,
      };
    }

    const startDateStr = format(startDate, 'yyyy-MM-dd');
    if (startDateStr < todayIST()) {
      return {
        valid: false,
        error: 'Sick Leave cannot be applied for a past date.',
      };
    }

    return {
      valid: true,
      noticeText: 'Sick leave must be applied at least 2 hours before your office start time.',
    };
  }

  // Other leave types require at least 24 hours advance notice
  const referenceStartUtc = parsedStart
    ? buildISTDateTime(startDate, parsedStart.hours, parsedStart.minutes)
    : buildISTDateTime(startDate, 0, 0);
  const hoursNotice = (referenceStartUtc.getTime() - now.getTime()) / (1000 * 60 * 60);

  if (hoursNotice < 24) {
    if (hoursNotice < 0) {
      return {
        valid: false,
        error: 'Other leaves must be applied at least 24 hours in advance. Past dates are not allowed.',
      };
    }
    const hoursRemaining = Math.ceil(24 - hoursNotice);
    return {
      valid: false,
      error: `Other leaves must be applied at least 24 hours in advance. Please select a date at least ${hoursRemaining} hours from now.`,
    };
  }

  return {
    valid: true,
    noticeText: `Valid leave request with ${Math.floor(hoursNotice)} hours advance notice.`,
  };
};

export type UnpaidLeaveSubType =
  | "full_day"
  | "half_day_before_lunch"
  | "half_day_after_lunch";

export type LeaveSessionType = "before_lunch" | "after_lunch";

const normalizeCalendarDate = (date: Date): Date =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate());

export const isSameCalendarDate = (startDate: Date, endDate: Date): boolean => {
  const start = normalizeCalendarDate(startDate);
  const end = normalizeCalendarDate(endDate);
  return start.getTime() === end.getTime();
};

export const normalizeLeaveSession = (
  leaveType?: string | null,
  leaveSession?: string | null,
  unpaidSubType?: UnpaidLeaveSubType,
): LeaveSessionType | null => {
  const normalizedType = String(leaveType || "").trim().toLowerCase();
  if (normalizedType !== "unpaid") {
    return null;
  }

  if (unpaidSubType === "half_day_before_lunch") return "before_lunch";
  if (unpaidSubType === "half_day_after_lunch") return "after_lunch";
  if (unpaidSubType === "full_day") return null;

  const normalizedSession = String(leaveSession || "").trim().toLowerCase();
  if (normalizedSession === "before_lunch") return "before_lunch";
  if (normalizedSession === "after_lunch") return "after_lunch";
  return null;
};

/**
 * Calculate the number of leave days between two dates (inclusive)
 */
export const calculateLeaveDays = (startDate: Date, endDate: Date): number => {
  const start = normalizeCalendarDate(startDate);
  const end = normalizeCalendarDate(endDate);
  const diffDays =
    Math.round((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)) + 1;
  return Math.max(1, diffDays);
};

export interface LeaveDurationResolution {
  durationDays: number;
  leaveSession: LeaveSessionType | null;
  isHalfDay: boolean;
  isSingleDay: boolean;
  validationError: string | null;
}

/**
 * Resolve canonical duration_days and leave_session for Leave requests/updates/displays.
 * Single source of truth across creation, editing, listing, and approvals.
 */
export const resolveLeaveDuration = ({
  leaveType,
  unpaidSubType,
  startDate,
  endDate,
  leaveSession,
  durationDays,
}: {
  leaveType?: string | null;
  unpaidSubType?: UnpaidLeaveSubType;
  startDate: Date;
  endDate: Date;
  leaveSession?: string | null;
  durationDays?: number | null;
}): LeaveDurationResolution => {
  const normalizedType = String(leaveType || "").trim().toLowerCase();
  const resolvedSession = normalizeLeaveSession(
    normalizedType,
    leaveSession,
    unpaidSubType,
  );
  const isSingleDay = isSameCalendarDate(startDate, endDate);
  const calendarDays = calculateLeaveDays(startDate, endDate);

  // Explicit or session-indicated unpaid half-day leave
  const explicitHalfDay =
    normalizedType === "unpaid" &&
    unpaidSubType !== "full_day" &&
    (resolvedSession !== null || Number(durationDays) === 0.5);

  if (explicitHalfDay) {
    if (resolvedSession === null) {
      return {
        durationDays: 0.5,
        leaveSession: null,
        isHalfDay: true,
        isSingleDay,
        validationError:
          "Half-day unpaid leave requires choosing Before Lunch or After Lunch.",
      };
    }

    return {
      durationDays: 0.5,
      leaveSession: resolvedSession,
      isHalfDay: true,
      isSingleDay,
      validationError: isSingleDay
        ? null
        : "Half-day unpaid leave must have the same start and end date.",
    };
  }

  // Non-unpaid or full-day unpaid leave
  const resolvedDays =
    unpaidSubType === undefined &&
    durationDays !== undefined &&
    durationDays !== null &&
    Number(durationDays) > 0 &&
    !Number.isNaN(Number(durationDays))
      ? Number(durationDays)
      : calendarDays;

  return {
    durationDays: resolvedDays,
    leaveSession: null,
    isHalfDay: false,
    isSingleDay,
    validationError: null,
  };
};

export const formatLeaveDaysLabel = (days: number): string => {
  const formatted = Number.isInteger(days)
    ? String(days)
    : Number(days.toFixed(1)).toString();
  return `${formatted} ${days === 1 ? "day" : "days"}`;
};

export const formatLeaveSessionLabel = (
  leaveSession?: string | null,
): string | null => {
  const normalized = String(leaveSession || "").trim().toLowerCase();
  if (normalized === "before_lunch") return "Half Day Before Lunch";
  if (normalized === "after_lunch") return "Half Day After Lunch";
  return null;
};

/**
 * Determine which leave types should be deducted based on the applied leave type
 */
export const getLeaveDeductionTypes = (
  appliedType: 'annual' | 'sick' | 'casual' | 'maternity' | 'paternity' | 'unpaid'
): ('annual' | 'sick' | 'casual' | 'unpaid')[] => {
  switch (appliedType) {
    case 'annual':
      return ['annual'];
    case 'sick':
      return ['sick', 'annual'];
    case 'casual':
      return ['casual', 'annual'];
    case 'unpaid':
      return ['unpaid'];
    case 'maternity':
    case 'paternity':
      return ['annual'];
    default:
      return ['annual'];
  }
};

/**
 * Check if a leave type option should be disabled based on current balance
 */
export const isLeaveTypeDisabled = (
  leaveType: string,
  leaveBalance: LeaveBalance
): boolean => {
  switch (leaveType) {
    case 'annual':
      return leaveBalance.annual.remaining <= 0;
    case 'sick':
    case 'unpaid':
      return false; // Sick and Unpaid leaves are always available as per user request
    case 'casual':
      return leaveBalance.casual.remaining <= 0;
    default:
      return false;
  }
};

/**
 * Get available leave type options based on current balance
 */
export const getAvailableLeaveTypes = (leaveBalance: LeaveBalance) => {
  const allTypes = [
    { value: 'annual', label: 'Annual Leave' },
    { value: 'sick', label: 'Sick Leave' },
    { value: 'casual', label: 'Casual Leave' },
    { value: 'unpaid', label: 'Unpaid Leave' },
  ];

  // Filter based on availability
  return allTypes.filter(type => !isLeaveTypeDisabled(type.value, leaveBalance));
};

/**
 * Get the reason why a leave type is disabled
 */
export const getDisabledReason = (
  leaveType: string,
  leaveBalance: LeaveBalance
): string => {
  switch (leaveType) {
    case 'annual':
      return 'No Annual Leave balance remaining';
    case 'sick':
      return 'No Sick Leave balance remaining';
    case 'casual':
      return 'No Casual Leave balance remaining';
    default:
      return 'This leave type is not available';
  }
};

/**
 * Validate if a leave request can be made
 */
export const validateLeaveRequest = (
  leaveType: string,
  startDate: Date,
  endDate: Date,
  leaveBalance: LeaveBalance,
  reason: string,
  options?: LeaveTimingValidationOptions
): { valid: boolean; error?: string } => {
  if (!leaveType || !leaveType.trim()) {
    return { valid: false, error: 'Leave Type is required' };
  }
  if (!startDate || !endDate || isNaN(startDate.getTime()) || isNaN(endDate.getTime())) {
    return { valid: false, error: 'Duration is required' };
  }

  const normalizedStart = new Date(startDate);
  normalizedStart.setHours(0, 0, 0, 0);
  const normalizedEnd = new Date(endDate);
  normalizedEnd.setHours(0, 0, 0, 0);
  if (normalizedEnd < normalizedStart) {
    return { valid: false, error: 'End date cannot be earlier than start date' };
  }

  const trimmedReason = (reason || '').trim();
  if (!trimmedReason) {
    return { valid: false, error: 'Reason is required' };
  }
  if (trimmedReason.length > 200) {
    return { valid: false, error: 'Leave reason cannot exceed 200 characters' };
  }

  // Unpaid leave can be applied at any time without advance-notice or balance restrictions
  if (leaveType === 'unpaid') {
    return { valid: true };
  }

  // Enforce timing rules (Sick: 2h before login/office start time; Others: 24h advance)
  const timingCheck = getLeaveTimingNotice(leaveType, startDate, options);
  if (!timingCheck.valid) {
    return { valid: false, error: timingCheck.error };
  }

  if (leaveType === 'sick') {
    return { valid: true };
  }

  // Check reason minimum length for other leaves
  if (trimmedReason.length < 10) {
    return { valid: false, error: 'Leave reason must be at least 10 characters long' };
  }

  const leaveDays = calculateLeaveDays(startDate, endDate);

  // Check balance for specific leave types
  if (leaveType === 'casual') {
    if (leaveDays > leaveBalance.casual.remaining) {
      return {
        valid: false,
        error: `You need ${leaveDays} days but only have ${leaveBalance.casual.remaining} days remaining in your Casual Leave balance.`,
      };
    }
  } else if (!['unpaid', 'sick'].includes(leaveType)) {
    // For other types like Annual (if applicable) or fallbacks, check annual balance
    if (leaveDays > leaveBalance.annual.remaining) {
      return {
        valid: false,
        error: `You need ${leaveDays} days but only have ${leaveBalance.annual.remaining} days remaining in your Total Annual Leave balance.`,
      };
    }
  }

  return { valid: true };
};
