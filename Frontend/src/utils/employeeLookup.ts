/**
 * Shared validation and cache-scoping helpers for employee ID lookups.
 * Prevents non-ID strings (e.g. task statuses like "Pending", "Overdue")
 * from ever reaching `/employees/{id}` endpoints.
 */

const NUMERIC_USER_ID_PATTERN = /^[1-9]\d*$/;

const TRANSFER_USER_HISTORY_ACTIONS = new Set([
  'passed',
  'reassigned',
  'assigned',
  'assignee_changed',
  'delegated',
]);

export function isValidNumericEmployeeId(value: unknown): value is string | number {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return false;
    if (!NUMERIC_USER_ID_PATTERN.test(trimmed)) return false;
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) && parsed > 0;
  }
  return false;
}

export function normalizeValidEmployeeId(value: unknown): string | null {
  if (!isValidNumericEmployeeId(value)) return null;
  return String(typeof value === 'string' ? value.trim() : value);
}

/**
 * Determines whether a task history entry field legitimately contains a user ID
 * rather than a status, priority, or descriptive label.
 */
export function shouldResolveHistoryUserField(
  action: unknown,
  field: 'actor' | 'from' | 'to',
  value: unknown,
): boolean {
  if (!isValidNumericEmployeeId(value)) {
    return false;
  }
  if (field === 'actor') {
    return true;
  }
  const normalizedAction =
    typeof action === 'string' ? action.trim().toLowerCase() : '';
  return TRANSFER_USER_HISTORY_ACTIONS.has(normalizedAction);
}

export function getEmployeeLookupScopeKey(
  companySlug?: string | null,
  authUserId?: string | number | null,
): string {
  const safeSlug = (companySlug || '').trim() || 'no-company';
  const safeUser =
    authUserId !== undefined && authUserId !== null && String(authUserId).trim()
      ? String(authUserId).trim()
      : 'anon';
  return `${safeSlug}:${safeUser}`;
}
