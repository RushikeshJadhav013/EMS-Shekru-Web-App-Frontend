export interface RawSalaryNotificationPayload {
  notification_id?: unknown;
  id?: unknown;
  user_id?: unknown;
  recipient_id?: unknown;
  target_user_id?: unknown;
  receiver_id?: unknown;
  employee_id?: unknown;
  employeeId?: unknown;
  salary_id?: unknown;
  salaryId?: unknown;
  salary_slip_id?: unknown;
  salarySlipId?: unknown;
  slip_id?: unknown;
  slipId?: unknown;
  salary_month?: unknown;
  salaryMonth?: unknown;
  month?: unknown;
  salary_year?: unknown;
  salaryYear?: unknown;
  year?: unknown;
  notification_type?: unknown;
  title?: unknown;
  message?: unknown;
  is_read?: unknown;
  read?: unknown;
  created_at?: unknown;
  createdAt?: unknown;
  timestamp?: unknown;
}

export interface SalaryNotificationPeriodMetadata {
  salaryId?: string;
  salarySlipId?: string;
  salaryMonth?: number;
  salaryYear?: number;
  employeeId?: string;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function normalizeNonEmptyToken(value: unknown): string {
  if (value === undefined || value === null) return '';
  const trimmed = String(value).trim();
  const lower = trimmed.toLowerCase();
  if (!trimmed || lower === 'null' || lower === 'undefined' || lower === 'nan') {
    return '';
  }
  return trimmed;
}

/**
 * Parses backend boolean `is_read` / `read` values strictly without coercing
 * `"false"` to `true` via `Boolean("false")`.
 */
export function parseNotificationReadFlag(raw: unknown): boolean {
  if (typeof raw === 'boolean') {
    return raw;
  }
  if (typeof raw === 'number') {
    return raw === 1;
  }
  if (typeof raw === 'string') {
    const clean = raw.trim().toLowerCase();
    if (clean === 'true' || clean === '1') return true;
    if (clean === 'false' || clean === '0' || clean === '') return false;
  }
  return false;
}

/**
 * Validates and normalizes a backend Salary Notification identifier.
 * Accepts positive integers (number or digit string) as well as documented UUIDs.
 */
export function normalizeSalaryBackendId(
  rawId: unknown,
): number | string | null {
  if (typeof rawId === 'number') {
    return Number.isInteger(rawId) && rawId > 0 ? rawId : null;
  }
  if (typeof rawId === 'string') {
    const trimmed = rawId.trim();
    if (/^\d+$/.test(trimmed)) {
      const parsed = Number(trimmed);
      return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
    }
    if (UUID_REGEX.test(trimmed)) {
      return trimmed;
    }
  }
  return null;
}

/**
 * Validates a Salary unread count payload (`{ unread_count: number }`), preserving
 * explicit `0` distinctly from `null`, missing, negative, or non-integer values.
 */
export function parseValidSalaryUnreadCount(payload: unknown): number | null {
  let candidate: unknown = payload;
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    const obj = payload as Record<string, unknown>;
    candidate = obj.unread_count ?? obj.unreadCount ?? obj.count;
  }

  if (typeof candidate !== 'number' || !Number.isInteger(candidate) || candidate < 0) {
    return null;
  }
  return candidate;
}

/**
 * Reconciles unread count reported by the Salary list endpoint against the
 * dedicated `unread/count` endpoint without double counting or overriding explicit `0`
 * with stale cached values.
 */
export function reconcileSalaryUnreadCount(
  listUnreadCount: number,
  backendUnreadCount: number | null,
): number {
  const safeListCount =
    Number.isInteger(listUnreadCount) && listUnreadCount >= 0 ? listUnreadCount : 0;
  if (backendUnreadCount === null) {
    return safeListCount;
  }
  if (backendUnreadCount === 0 && safeListCount === 0) {
    return 0;
  }
  return Math.max(safeListCount, backendUnreadCount);
}

/**
 * Extracts explicit optional Salary period and record metadata cleanly without
 * deriving salary period from notification creation timestamps.
 */
export function normalizeSalaryPeriodMetadata(
  notification: RawSalaryNotificationPayload | null | undefined,
): SalaryNotificationPeriodMetadata {
  if (!notification || typeof notification !== 'object') {
    return {};
  }

  const rawMonth =
    notification.salary_month ?? notification.salaryMonth ?? notification.month;
  const rawYear =
    notification.salary_year ?? notification.salaryYear ?? notification.year;

  let salaryMonth: number | undefined;
  if (rawMonth !== undefined && rawMonth !== null && rawMonth !== '') {
    const parsedMonth = Number(rawMonth);
    if (Number.isInteger(parsedMonth) && parsedMonth >= 1 && parsedMonth <= 12) {
      salaryMonth = parsedMonth;
    }
  }

  let salaryYear: number | undefined;
  if (rawYear !== undefined && rawYear !== null && rawYear !== '') {
    const parsedYear = Number(rawYear);
    if (Number.isInteger(parsedYear) && parsedYear >= 2000 && parsedYear <= 2100) {
      salaryYear = parsedYear;
    }
  }

  const salaryId = normalizeNonEmptyToken(
    notification.salary_id ?? notification.salaryId,
  );
  const salarySlipId = normalizeNonEmptyToken(
    notification.salary_slip_id ??
      notification.salarySlipId ??
      notification.slip_id ??
      notification.slipId,
  );
  const employeeId = normalizeNonEmptyToken(
    notification.employee_id ?? notification.employeeId,
  );

  return {
    ...(salaryId ? { salaryId } : {}),
    ...(salarySlipId ? { salarySlipId } : {}),
    ...(salaryMonth !== undefined ? { salaryMonth } : {}),
    ...(salaryYear !== undefined ? { salaryYear } : {}),
    ...(employeeId ? { employeeId } : {}),
  };
}

/**
 * Enforces Salary recipient privacy strictly using user recipient identifiers.
 * Never treats `employee_id` as interchangeable with `user_id`.
 */
export function isAuthorizedSalaryNotificationRecipient(
  notification: RawSalaryNotificationPayload | null | undefined,
  currentUserId: string | number | null | undefined,
): boolean {
  if (!notification || typeof notification !== 'object') {
    return false;
  }

  const activeUid = normalizeNonEmptyToken(currentUserId);
  if (!activeUid) {
    return false;
  }

  const explicitRecipientId = normalizeNonEmptyToken(
    notification.recipient_id ??
      notification.target_user_id ??
      notification.receiver_id,
  );
  if (explicitRecipientId && explicitRecipientId !== activeUid) {
    return false;
  }

  const payloadUserId = normalizeNonEmptyToken(notification.user_id);
  if (payloadUserId && payloadUserId !== activeUid) {
    return false;
  }

  return true;
}

const SENSITIVE_SALARY_CONTENT_PATTERN =
  /[₹$€£]|(?:\b(?:rs\.?|inr|ctc|gross|net\s+salary|deductions?|in-hand|in\s*hand|bank\s*account|ifsc|pan|uan|pf\s*no|account\s*no)\b)|\b\d{4,}(?:[.,]\d+)?\b/i;

/**
 * Redacts confidential salary figures, deductions, or bank identifiers before
 * displaying native OS desktop notification bodies.
 */
export function sanitizeSalaryDesktopNotificationBody(
  title: string | null | undefined,
  message: string | null | undefined,
): string {
  const cleanTitle = normalizeNonEmptyToken(title);
  const cleanMsg = normalizeNonEmptyToken(message);
  if (!cleanMsg) {
    return cleanTitle
      ? 'Open Staffly to view your salary update.'
      : 'Salary notification available in Staffly.';
  }
  if (SENSITIVE_SALARY_CONTENT_PATTERN.test(cleanMsg)) {
    return 'Open Staffly to view your salary update.';
  }
  return cleanMsg;
}

/**
 * Parses explicit year/month/slipId query parameters when opening SalaryDetails
 * from a Salary notification click.
 */
export function parseSalaryPeriodQueryParams(search: string): {
  year?: number;
  month?: number;
  slipId?: string;
} {
  const params = new URLSearchParams(search || '');
  const rawY = params.get('year');
  const rawM = params.get('month');
  const rawSlipId = params.get('slipId');

  const result: { year?: number; month?: number; slipId?: string } = {};
  if (rawY !== null && rawY !== '') {
    const y = Number(rawY);
    if (Number.isInteger(y) && y >= 2000 && y <= 2100) {
      result.year = y;
    }
  }
  if (rawM !== null && rawM !== '') {
    const m = Number(rawM);
    if (Number.isInteger(m) && m >= 1 && m <= 12) {
      result.month = m;
    }
  }
  const cleanSlip = normalizeNonEmptyToken(rawSlipId);
  if (cleanSlip) {
    result.slipId = cleanSlip;
  }
  return result;
}
