import { LeaveBalance } from '@/contexts/LeaveBalanceContext';
import {
  formatLocalPickerDateToYMD,
  getInclusiveCalendarDays,
  getTodayISTYMD,
} from '@/utils/istCalendar';
import { getSyncedNowDate } from '@/services/serverTime';

export interface LeaveTimingValidationOptions {
  /** Assigned login/office start time in HH:MM (or HH:MM:SS) IST format */
  officeStartTime?: string | null;
  /** Optional override for current instant (for testing) */
  now?: Date;
  /** Half-day session identifier (e.g., before_lunch / after_lunch) or unpaid subtype */
  leaveSession?: string | null;
}

export const isSupportedUnpaidHalfDaySession = (session?: string | null): boolean => {
  const normalized = (session || '').trim().toLowerCase();
  return (
    normalized === 'before_lunch' ||
    normalized === 'after_lunch' ||
    normalized === 'half_day_before_lunch' ||
    normalized === 'half_day_after_lunch'
  );
};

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
  const dateStr = formatLocalPickerDateToYMD(date);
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
  const now = options?.now ?? getSyncedNowDate();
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

    const startDateStr = formatLocalPickerDateToYMD(startDate);
    if (startDateStr < getTodayISTYMD()) {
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

/**
 * Returns the backend per-day duration unit (`1` for full day, single or multi-day).
 * Unpaid half-day requests explicitly override to `0.5` at submission time.
 */
export const calculateLeaveDays = (_startDate: Date, _endDate: Date): number => {
  return 1;
};

/**
 * Computes inclusive Gregorian calendar days between two dates for UI display.
 */
export const calculateInclusiveLeaveDays = (startDate: Date, endDate: Date): number => {
  return getInclusiveCalendarDays(startDate, endDate);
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
 * Adjusts balance exclusively when editing an existing *approved* paid leave that
 * was already deducted from the corresponding balance bucket. Pending, rejected,
 * cancelled, and unpaid leaves never restore days.
 */
export const adjustLeaveBalanceForEdit = (
  leaveBalance: LeaveBalance,
  originalLeave: {
    type: string;
    status?: string | null;
    startDate: Date;
    endDate: Date;
  },
): LeaveBalance => {
  const originalType = (originalLeave.type || '').trim().toLowerCase();
  const originalStatus = (originalLeave.status || '').trim().toLowerCase();

  if (originalStatus !== 'approved' || originalType === 'unpaid') {
    return leaveBalance;
  }

  const originalDays = calculateInclusiveLeaveDays(
    originalLeave.startDate,
    originalLeave.endDate,
  );

  const restoreBucket = (
    bucket: { allocated: number; used: number; remaining: number },
    days: number,
  ) => {
    const nextRemaining = bucket.remaining + days;
    return {
      ...bucket,
      remaining: bucket.allocated > 0 ? Math.min(bucket.allocated, nextRemaining) : nextRemaining,
    };
  };

  const adjusted: LeaveBalance = {
    ...leaveBalance,
    annual: restoreBucket(leaveBalance.annual, originalDays),
  };

  if (originalType === 'sick') {
    adjusted.sick = restoreBucket(leaveBalance.sick, originalDays);
  } else if (originalType === 'casual') {
    adjusted.casual = restoreBucket(leaveBalance.casual, originalDays);
  }

  return adjusted;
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

  if (formatLocalPickerDateToYMD(endDate) < formatLocalPickerDateToYMD(startDate)) {
    return { valid: false, error: 'End date cannot be earlier than start date' };
  }

  const trimmedReason = (reason || '').trim();
  if (!trimmedReason) {
    return { valid: false, error: 'Reason is required' };
  }
  if (trimmedReason.length > 200) {
    return { valid: false, error: 'Leave reason cannot exceed 200 characters' };
  }

  const normalizedType = leaveType.trim().toLowerCase();
  const requestedDays = calculateInclusiveLeaveDays(startDate, endDate);

  // Half-day protection: strictly single-day unpaid leave only (never auto-downgrade)
  if (isSupportedUnpaidHalfDaySession(options?.leaveSession)) {
    if (normalizedType !== 'unpaid') {
      return {
        valid: false,
        error: 'Half-day leave is only supported for Unpaid Leave.',
      };
    }
    if (requestedDays > 1) {
      return {
        valid: false,
        error: 'Half-day leave is only allowed for a single day. Please select the same start and end date.',
      };
    }
  }

  // Unpaid leave can be applied at any time without advance-notice or balance restrictions
  if (normalizedType === 'unpaid') {
    return { valid: true };
  }

  // Enforce timing rules (Sick: 2h before login/office start time; Others: 24h advance)
  const timingCheck = getLeaveTimingNotice(leaveType, startDate, options);
  if (!timingCheck.valid) {
    return { valid: false, error: timingCheck.error };
  }

  if (normalizedType === 'sick') {
    return { valid: true };
  }

  // Check reason minimum length for other leaves
  if (trimmedReason.length < 10) {
    return { valid: false, error: 'Leave reason must be at least 10 characters long' };
  }

  // Check actual multi-day requested span against remaining balance (without changing per-day API unit)
  if (normalizedType === 'casual') {
    const casualRemaining = leaveBalance?.casual?.remaining;
    if (typeof casualRemaining === 'number' && Number.isFinite(casualRemaining) && requestedDays > casualRemaining) {
      return {
        valid: false,
        error: `You need ${requestedDays} days but only have ${casualRemaining} days remaining in your Casual Leave balance.`,
      };
    }
  } else if (!['unpaid', 'sick'].includes(normalizedType)) {
    const annualRemaining = leaveBalance?.annual?.remaining;
    if (typeof annualRemaining === 'number' && Number.isFinite(annualRemaining) && requestedDays > annualRemaining) {
      return {
        valid: false,
        error: `You need ${requestedDays} days but only have ${annualRemaining} days remaining in your Total Annual Leave balance.`,
      };
    }
  }

  return { valid: true };
};
