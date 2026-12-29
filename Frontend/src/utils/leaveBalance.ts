import {
  formatLocalPickerDateToYMD,
  getInclusiveCalendarDays,
  getISTYearMonthDay,
  parseCalendarYMDParts,
} from '@/utils/istCalendar';

export interface LeaveBalanceBucket {
  allocated: number;
  used: number;
  remaining: number;
}

export interface LeaveBalance {
  annual: LeaveBalanceBucket;
  sick: LeaveBalanceBucket;
  casual: LeaveBalanceBucket;
  unpaid: LeaveBalanceBucket;
}

export interface YearLeaveBalanceEntry {
  year: number;
  balance: LeaveBalance;
  hasData: boolean;
  isEmpty: boolean;
  error: string | null;
  isLoading: boolean;
  lastFetchedAt: number | null;
}

export interface CalendarYearValidationResult {
  provided: boolean;
  valid: boolean;
  year?: number;
  error?: string;
}

export interface NormalizedLeaveBalanceResult {
  balance: LeaveBalance;
  hasData: boolean;
  isEmpty: boolean;
  validPayload: boolean;
}

export const MIN_LEAVE_CALENDAR_YEAR = 2000;
export const MAX_LEAVE_CALENDAR_YEAR = 2100;

export function createEmptyLeaveBalance(): LeaveBalance {
  return {
    annual: { allocated: 0, used: 0, remaining: 0 },
    sick: { allocated: 0, used: 0, remaining: 0 },
    casual: { allocated: 0, used: 0, remaining: 0 },
    unpaid: { allocated: 0, used: 0, remaining: 0 },
  };
}

export function createInitialYearLeaveBalanceEntry(year: number): YearLeaveBalanceEntry {
  return {
    year,
    balance: createEmptyLeaveBalance(),
    hasData: false,
    isEmpty: false,
    error: null,
    isLoading: false,
    lastFetchedAt: null,
  };
}

/**
 * Validates an optional calendar year parameter without inventing arbitrary narrow bounds.
 * `undefined` and `null` are treated as intentionally omitted so consumers can omit `?year=`.
 */
export function validateCalendarYear(year: unknown): CalendarYearValidationResult {
  if (year === undefined || year === null) {
    return { provided: false, valid: true };
  }

  if (
    typeof year !== 'number' ||
    !Number.isFinite(year) ||
    !Number.isInteger(year) ||
    year < MIN_LEAVE_CALENDAR_YEAR ||
    year > MAX_LEAVE_CALENDAR_YEAR
  ) {
    return {
      provided: true,
      valid: false,
      error: `Invalid calendar year. Please provide a whole number between ${MIN_LEAVE_CALENDAR_YEAR} and ${MAX_LEAVE_CALENDAR_YEAR}.`,
    };
  }

  return {
    provided: true,
    valid: true,
    year,
  };
}

/**
 * Returns the current business calendar year in Asia/Kolkata from synchronized server time.
 */
export function getCurrentISTCalendarYear(referenceDate?: Date): number {
  return getISTYearMonthDay(referenceDate).year;
}

/**
 * Builds the descending list of selectable calendar years anchored to the synchronized
 * IST current year, covering prior calendar years without relying on device clocks.
 */
export function getAvailableLeaveBalanceYears(
  currentISTYear: number,
  previousYearsCount = 5,
): number[] {
  const safeCurrent =
    Number.isInteger(currentISTYear) &&
    currentISTYear >= MIN_LEAVE_CALENDAR_YEAR &&
    currentISTYear <= MAX_LEAVE_CALENDAR_YEAR
      ? currentISTYear
      : getCurrentISTCalendarYear();
  const safePrevious = Math.max(0, Math.floor(previousYearsCount));
  const years: number[] = [];
  for (let offset = 0; offset <= safePrevious; offset += 1) {
    const candidate = safeCurrent - offset;
    if (candidate >= MIN_LEAVE_CALENDAR_YEAR) {
      years.push(candidate);
    }
  }
  return years;
}

export function ensureYearInOptions(years: number[], selectedYear: number): number[] {
  const check = validateCalendarYear(selectedYear);
  if (!check.valid || !check.provided || check.year === undefined) {
    return years;
  }
  if (years.includes(check.year)) {
    return years;
  }
  return [...years, check.year].sort((a, b) => b - a);
}

/**
 * Rounds floating-point arithmetic noise to 2 decimal places while preserving
 * half-day increments (`0.5`, `1.5`, `-0.5`, etc.) and integers cleanly.
 */
export function roundLeaveDays(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function formatLeaveDaysDisplay(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return '0';
  }
  const rounded = roundLeaveDays(value);
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

function parseFiniteLeaveNumber(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw === 'boolean') return null;
  const parsed = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(parsed)) return null;
  return roundLeaveDays(parsed);
}

function extractBalancesArray(rawResponse: unknown): {
  items: unknown[] | null;
  validPayload: boolean;
} {
  if (Array.isArray(rawResponse)) {
    return { items: rawResponse, validPayload: true };
  }
  if (!rawResponse || typeof rawResponse !== 'object') {
    return { items: null, validPayload: false };
  }
  const record = rawResponse as Record<string, unknown>;
  if (Array.isArray(record.balances)) {
    return { items: record.balances, validPayload: true };
  }
  if (Array.isArray(record.data)) {
    return { items: record.data, validPayload: true };
  }
  if (record.data && typeof record.data === 'object' && Array.isArray((record.data as Record<string, unknown>).balances)) {
    return { items: (record.data as Record<string, unknown>).balances as unknown[], validPayload: true };
  }
  return { items: null, validPayload: false };
}

/**
 * Normalizes the authoritative backend `GET /{company_slug}/leave/balance` response.
 *
 * Strict guarantees:
 * - Preserves decimal precision (`0.5` half-day deductions and remaining values).
 * - Preserves explicit `0` allocated/used/remaining without replacing with defaults.
 * - Preserves negative backend remaining balances instead of clamping silently.
 * - Never applies current-year admin allocation config to historical calendar years.
 */
export function normalizeBackendLeaveBalanceResponse(
  rawResponse: unknown,
  options: {
    targetYear: number;
    currentISTYear: number;
    allocationConfig?: Record<string, unknown> | null;
  },
): NormalizedLeaveBalanceResult {
  const { items, validPayload } = extractBalancesArray(rawResponse);
  if (!validPayload || !items) {
    return {
      balance: createEmptyLeaveBalance(),
      hasData: false,
      isEmpty: false,
      validPayload: false,
    };
  }

  const defaults = createEmptyLeaveBalance();
  const hasExplicitItem: Record<'annual' | 'sick' | 'casual', boolean> = {
    annual: false,
    sick: false,
    casual: false,
  };
  const backendAllocated: Record<'annual' | 'sick' | 'casual', number | null> = {
    annual: null,
    sick: null,
    casual: null,
  };
  const backendRemaining: Record<'annual' | 'sick' | 'casual', number | null> = {
    annual: null,
    sick: null,
    casual: null,
  };

  let unpaidCount = 0;
  let recognizedCount = 0;

  items.forEach((rawItem) => {
    if (!rawItem || typeof rawItem !== 'object') return;
    const item = rawItem as Record<string, unknown>;
    const cleaned = String(item.leave_type ?? item.type ?? '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z\s]/g, ' ')
      .trim();
    let key: 'annual' | 'sick' | 'casual' | 'unpaid' | null = null;
    if (!cleaned) {
      if (parseFiniteLeaveNumber(item.allocated) !== null) {
        key = 'annual';
      } else {
        return;
      }
    } else if (cleaned.includes('sick')) key = 'sick';
    else if (cleaned.includes('casual')) key = 'casual';
    else if (cleaned.includes('annual') || cleaned.includes('privilege')) key = 'annual';
    else if (
      cleaned.includes('unpaid') ||
      cleaned.includes('loss of pay') ||
      cleaned.includes('lwp') ||
      cleaned.includes('without pay')
    ) {
      key = 'unpaid';
    }

    if (!key) return;
    recognizedCount += 1;

    const usedVal = parseFiniteLeaveNumber(item.used);
    const allocVal = parseFiniteLeaveNumber(item.allocated);
    const remVal = parseFiniteLeaveNumber(item.remaining);

    if (key === 'unpaid') {
      unpaidCount = roundLeaveDays(unpaidCount + (usedVal ?? 0));
      return;
    }

    hasExplicitItem[key] = true;
    backendAllocated[key] = allocVal;
    backendRemaining[key] = remVal;

    const resolvedAlloc = allocVal ?? 0;
    const resolvedUsed = usedVal ?? 0;
    defaults[key] = {
      allocated: resolvedAlloc,
      used: resolvedUsed,
      remaining: remVal !== null ? remVal : roundLeaveDays(resolvedAlloc - resolvedUsed),
    };
  });

  defaults.unpaid = {
    allocated: 0,
    used: Math.max(0, unpaidCount),
    remaining: 0,
  };

  const isCurrentOperationalYear = options.targetYear === options.currentISTYear;
  const config = isCurrentOperationalYear ? options.allocationConfig : null;

  let configSickAlloc: number | null = null;
  let configCasualAlloc: number | null = null;
  let configTotalAlloc: number | null = null;

  if (config && typeof config === 'object') {
    configSickAlloc = parseFiniteLeaveNumber(
      config.sick_leave_allocation ?? config.sickLeaveAllocation,
    );
    configCasualAlloc = parseFiniteLeaveNumber(
      config.casual_leave_allocation ?? config.casualLeaveAllocation,
    );
    configTotalAlloc = parseFiniteLeaveNumber(
      config.total_annual_leave ?? config.totalAnnualLeave,
    );

    if (configSickAlloc !== null && (!hasExplicitItem.sick || backendAllocated.sick === null)) {
      defaults.sick.allocated = configSickAlloc;
      defaults.sick.remaining = roundLeaveDays(configSickAlloc - defaults.sick.used);
    }

    if (configCasualAlloc !== null && (!hasExplicitItem.casual || backendAllocated.casual === null)) {
      defaults.casual.allocated = configCasualAlloc;
      defaults.casual.remaining = roundLeaveDays(configCasualAlloc - defaults.casual.used);
    }

    if (configTotalAlloc !== null && (!hasExplicitItem.annual || backendAllocated.annual === null)) {
      defaults.annual.allocated = configTotalAlloc;
    }
  }

  // Reconcile Total Annual summary without overriding authoritative backend values:
  // - If backend provided an explicit `annual` row, preserve its allocated/used/remaining directly.
  // - Otherwise derive combined paid summary from returned/configured buckets cleanly.
  if (hasExplicitItem.annual) {
    if (backendRemaining.annual !== null) {
      defaults.annual.remaining = backendRemaining.annual;
    }
  } else if (backendAllocated.sick !== null || backendAllocated.casual !== null) {
    const combinedAlloc = roundLeaveDays(defaults.sick.allocated + defaults.casual.allocated);
    const combinedUsed = roundLeaveDays(defaults.sick.used + defaults.casual.used);
    const combinedRem = roundLeaveDays(defaults.sick.remaining + defaults.casual.remaining);
    defaults.annual = {
      allocated: combinedAlloc,
      used: combinedUsed,
      remaining:
        backendRemaining.sick !== null || backendRemaining.casual !== null
          ? combinedRem
          : roundLeaveDays(combinedAlloc - combinedUsed),
    };
  } else if (isCurrentOperationalYear && configTotalAlloc !== null) {
    const combinedUsed = roundLeaveDays(defaults.sick.used + defaults.casual.used);
    defaults.annual = {
      allocated: configTotalAlloc,
      used: combinedUsed,
      remaining: roundLeaveDays(configTotalAlloc - combinedUsed),
    };
  } else if (hasExplicitItem.sick || hasExplicitItem.casual) {
    const combinedAlloc = roundLeaveDays(defaults.sick.allocated + defaults.casual.allocated);
    const combinedUsed = roundLeaveDays(defaults.sick.used + defaults.casual.used);
    defaults.annual = {
      allocated: combinedAlloc,
      used: combinedUsed,
      remaining: roundLeaveDays(combinedAlloc - combinedUsed),
    };
  }

  const hasAnyPositiveOrExplicit =
    recognizedCount > 0 ||
    (isCurrentOperationalYear && config !== null && config !== undefined);

  return {
    balance: defaults,
    hasData: hasAnyPositiveOrExplicit,
    isEmpty: items.length === 0,
    validPayload: true,
  };
}

/**
 * Extracts unique valid calendar years spanned by a leave request `[startDate, endDate]`.
 * Supports cross-year leaves (e.g. `2026-12-30` -> `2027-01-03` returns `[2026, 2027]`).
 */
export function getAffectedLeaveBalanceYears(
  startDate?: Date | string | null,
  endDate?: Date | string | null,
  fallbackYear?: number,
): number[] {
  const years = new Set<number>();

  const collectYear = (value?: Date | string | null) => {
    if (!value) return;
    if (value instanceof Date) {
      if (Number.isNaN(value.getTime())) return;
      const ymd = formatLocalPickerDateToYMD(value);
      const parsed = parseCalendarYMDParts(ymd);
      if (parsed) years.add(parsed.year);
      return;
    }
    if (typeof value === 'string') {
      const parsed = parseCalendarYMDParts(value.slice(0, 10));
      if (parsed) years.add(parsed.year);
    }
  };

  collectYear(startDate);
  collectYear(endDate);

  if (years.size === 0 && fallbackYear !== undefined) {
    const check = validateCalendarYear(fallbackYear);
    if (check.valid && check.year !== undefined) {
      years.add(check.year);
    }
  }

  return Array.from(years).sort((a, b) => a - b);
}

/**
 * Extracts calendar year from a calendar YYYY-MM-DD / ISO date string if valid.
 */
export function extractYearFromLeaveDate(value?: Date | string | null): number | null {
  if (!value) return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    const parsed = parseCalendarYMDParts(formatLocalPickerDateToYMD(value));
    return parsed ? parsed.year : null;
  }
  if (typeof value === 'string') {
    const parsed = parseCalendarYMDParts(value.slice(0, 10));
    return parsed ? parsed.year : null;
  }
  return null;
}

/**
 * Filters leave transactions to a specific calendar year (`all` returns all transactions)
 * so previous years' approved leaves do not deduct from the currently viewed year.
 */
export function filterLeaveTransactionsByYear<
  T extends { fromDate?: Date | string | null; toDate?: Date | string | null },
>(transactions: T[], selectedYear: number | string | null | undefined): T[] {
  if (selectedYear === 'all' || selectedYear === undefined || selectedYear === null) {
    return transactions;
  }
  const yearNum = typeof selectedYear === 'number' ? selectedYear : Number(selectedYear);
  const check = validateCalendarYear(yearNum);
  if (!check.valid || check.year === undefined) {
    return transactions;
  }
  const yr = check.year;
  return transactions.filter((tx) => {
    const startYr = extractYearFromLeaveDate(tx.fromDate);
    const endYr = extractYearFromLeaveDate(tx.toDate) ?? startYr;
    if (startYr === null || endYr === null) return false;
    return startYr <= yr && endYr >= yr;
  });
}

/**
 * Computes the leave deduction days overlapping a specific calendar year (`targetYear`).
 * Splits cross-year leaves by overlapping calendar dates (e.g., `2026-12-29`..`2027-01-03`
 * contributes `3` days in `2026` and `3` days in `2027`) while preserving single-day `0.5` values.
 */
export function getLeaveDaysWithinCalendarYear(
  fromDate: Date | string | null | undefined,
  toDate: Date | string | null | undefined,
  totalDays: number,
  targetYear: number,
): number {
  const check = validateCalendarYear(targetYear);
  if (!check.valid || check.year === undefined) {
    return roundLeaveDays(totalDays);
  }
  const yr = check.year;
  const toYmd = (v?: Date | string | null): string | null => {
    if (!v) return null;
    if (v instanceof Date) {
      return Number.isNaN(v.getTime()) ? null : formatLocalPickerDateToYMD(v);
    }
    if (typeof v === 'string') {
      const candidate = v.trim().slice(0, 10);
      return parseCalendarYMDParts(candidate) ? candidate : null;
    }
    return null;
  };

  const startYmd = toYmd(fromDate);
  const endYmd = toYmd(toDate) ?? startYmd;
  if (!startYmd || !endYmd) {
    return 0;
  }

  const startParts = parseCalendarYMDParts(startYmd);
  const endParts = parseCalendarYMDParts(endYmd);
  if (!startParts || !endParts) {
    return 0;
  }

  if (yr < startParts.year || yr > endParts.year) {
    return 0;
  }

  if (startParts.year === endParts.year) {
    return roundLeaveDays(totalDays);
  }

  // Single-day half-day cannot span two different years; guard defensively without inventing split rules
  if (totalDays === 0.5) {
    return startParts.year === yr ? 0.5 : 0;
  }

  const yearStart = `${String(yr).padStart(4, '0')}-01-01`;
  const yearEnd = `${String(yr).padStart(4, '0')}-12-31`;
  const overlapStart = startYmd > yearStart ? startYmd : yearStart;
  const overlapEnd = endYmd < yearEnd ? endYmd : yearEnd;
  if (overlapEnd < overlapStart) {
    return 0;
  }
  return getInclusiveCalendarDays(overlapStart, overlapEnd);
}

export function buildLeaveBalanceScopeKey(
  userId?: string | number | null,
  scope?: {
    companySlug?: string | null;
    companyId?: string | null;
    branchId?: string | null;
  },
): string {
  const slug = String(scope?.companySlug ?? '').trim() || 'default';
  const companyId = String(scope?.companyId ?? '').trim() || 'default';
  const branchId = String(scope?.branchId ?? '').trim() || 'default';
  const uid = String(userId ?? '').trim() || 'anon';
  return `${slug}:${companyId}:${branchId}:${uid}`;
}

export function buildLeaveBalanceStorageKey(scopeKey: string, year: number): string {
  return `leaveBalance:${scopeKey}:${year}`;
}

export function sanitizeLeaveBalanceErrorMessage(error: unknown, year?: number): string {
  const status =
    error && typeof error === 'object' && 'status' in error
      ? Number((error as { status?: unknown }).status)
      : undefined;
  const yearLabel = year ? ` for calendar year ${year}` : '';

  if (status === 401) {
    return 'Your session has expired. Please sign in again to view leave balance.';
  }
  if (status === 403) {
    return `You do not have permission to view leave balance${yearLabel}.`;
  }
  if (status === 404) {
    return `No leave balance records were found${yearLabel}.`;
  }
  if (status === 422) {
    return year
      ? `Calendar year ${year} is not supported by the server.`
      : 'The requested calendar year is invalid.';
  }
  if (status === 429) {
    return 'Too many leave balance requests. Please try again in a moment.';
  }
  if (status && status >= 500) {
    return `Unable to load leave balance${yearLabel} due to a server error.`;
  }

  if (error instanceof TypeError) {
    return 'Network connection error while loading leave balance. Please check your connection.';
  }
  if (error instanceof Error) {
    const msg = error.message.trim();
    if (/cannot connect|failed to fetch|networkerror|offline/i.test(msg)) {
      return 'Network connection error while loading leave balance. Please check your connection.';
    }
    if (!msg || msg === '[object Object]' || /https?:\/\//i.test(msg)) {
      return `Unable to load leave balance${yearLabel}.`;
    }
    return msg;
  }

  return `Unable to load leave balance${yearLabel}.`;
}
