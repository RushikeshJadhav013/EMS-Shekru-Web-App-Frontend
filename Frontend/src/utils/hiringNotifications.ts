import { formatBackendDateIST } from './timezone';

import { normalizeSalaryBackendId } from './salaryNotifications';

export type CanonicalHiringPermissionRole =
  | 'admin'
  | 'hr'
  | 'manager'
  | 'team_lead'
  | 'employee';

export interface HiringAccessSubject {
  id?: string | number | null;
  role?: unknown;
  company_id?: string | number | null;
  companyId?: string | number | null;
  branch_id?: string | number | null;
  branchId?: string | number | null;
}

export interface HiringAccessOptions {
  companySlug?: string | null;
  requireCompanySlug?: boolean;
  branchId?: string | number | null;
  requireBranchId?: boolean;
  authToken?: string | null;
  requireAuthToken?: boolean;
}

export interface HiringNotificationCandidate {
  id?: unknown;
  backendId?: unknown;
  type?: unknown;
  notification_type?: unknown;
  module?: unknown;
  category?: unknown;
  actionUrl?: unknown;
  candidate_id?: unknown;
  vacancy_id?: unknown;
  metadata?: {
    candidateId?: unknown;
    vacancyId?: unknown;
    [key: string]: unknown;
  } | null;
}

export const AUTHORIZED_HIRING_NOTIFICATION_ROLES: ReadonlySet<CanonicalHiringPermissionRole> =
  new Set(['admin', 'hr']);

const CANONICAL_ROLE_ALIASES: Readonly<Record<string, CanonicalHiringPermissionRole>> = {
  admin: 'admin',
  hr: 'hr',
  manager: 'manager',
  team_lead: 'team_lead',
  teamlead: 'team_lead',
  employee: 'employee',
  staff: 'employee',
};

function normalizeScopeToken(value: unknown): string {
  if (value === undefined || value === null) return '';
  const trimmed = String(value).trim();
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();
  if (lower === 'null' || lower === 'undefined' || lower === 'nan') {
    return '';
  }
  return trimmed;
}

/**
 * Strictly normalizes user roles without defaulting unresolved/malformed roles or
 * elevating `superadmin`/compound roles (no substring matching).
 */
export function normalizeStrictNotificationRole(
  role: unknown,
): CanonicalHiringPermissionRole | null {
  if (typeof role !== 'string') {
    return null;
  }
  const normalized = role.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!normalized) {
    return null;
  }
  return CANONICAL_ROLE_ALIASES[normalized] ?? null;
}

/**
 * Returns true strictly for documented backend-authorized Hiring Notification roles:
 * Admin and HR. Denies Manager, Team Lead, Employee, SuperAdmin, unknown, and malformed roles.
 */
export function isAuthorizedHiringNotificationRole(role: unknown): boolean {
  const canonical = normalizeStrictNotificationRole(role);
  return canonical !== null && AUTHORIZED_HIRING_NOTIFICATION_ROLES.has(canonical);
}

/**
 * Centralized frontend permission gate for Hiring Notifications (`GET` & `PUT .../read`).
 * Backend authorization remains authoritative.
 */
export function canAccessHiringNotifications(
  user: HiringAccessSubject | null | undefined,
  options?: HiringAccessOptions,
): boolean {
  if (!user || typeof user !== 'object') {
    return false;
  }

  const normalizedUserId = normalizeScopeToken(user.id);
  if (!normalizedUserId) {
    return false;
  }

  if (!isAuthorizedHiringNotificationRole(user.role)) {
    return false;
  }

  if (options?.requireAuthToken && !normalizeScopeToken(options.authToken)) {
    return false;
  }

  if (options?.requireCompanySlug) {
    if (!normalizeScopeToken(options.companySlug)) {
      return false;
    }
  } else if (options && 'companySlug' in options && options.companySlug !== undefined) {
    // When companySlug is explicitly supplied as empty/invalid string while non-nullish check applies,
    // allow null/undefined only if optional, otherwise require non-empty valid token.
    if (typeof options.companySlug === 'string' && !normalizeScopeToken(options.companySlug)) {
      return false;
    }
  }

  if (options?.requireBranchId && !normalizeScopeToken(options.branchId)) {
    return false;
  }

  return true;
}

/**
 * Checks whether a notification payload or route targets Hiring Notifications.
 */
export function isHiringNotificationLike(
  notification: HiringNotificationCandidate | null | undefined,
): boolean {
  if (!notification || typeof notification !== 'object') {
    return false;
  }

  const fields = [
    notification.type,
    notification.notification_type,
    notification.module,
    notification.category,
  ];

  for (const field of fields) {
    const token = normalizeScopeToken(field).toLowerCase();
    if (!token) continue;
    if (
      token === 'hiring' ||
      token === 'hiring_notification' ||
      token.startsWith('hiring_') ||
      token.startsWith('hiring-')
    ) {
      return true;
    }
  }

  const idToken = normalizeScopeToken(notification.id).toLowerCase();
  if (idToken.startsWith('backend-hiring-')) {
    return true;
  }

  const actionUrl = normalizeScopeToken(notification.actionUrl).toLowerCase();
  if (isHiringRouteTarget(actionUrl)) {
    return true;
  }

  return false;
}

export function isHiringRouteTarget(url: unknown): boolean {
  if (typeof url !== 'string') return false;
  const cleanPath = url.trim().toLowerCase().split(/[?#]/)[0].replace(/\/+$/, '');
  return cleanPath === '/hiring' || cleanPath.endsWith('/hiring');
}

export function isValidPositiveNotificationId(value: unknown): value is number {
  if (typeof value === 'number') {
    return Number.isInteger(value) && value > 0;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) return false;
    const parsed = Number(trimmed);
    return Number.isInteger(parsed) && parsed > 0;
  }
  return false;
}

export function isNotificationAccessibleForUser(
  notification: HiringNotificationCandidate | null | undefined,
  user: HiringAccessSubject | null | undefined,
  options?: HiringAccessOptions,
): boolean {
  if (!notification || typeof notification !== 'object') {
    return false;
  }
  if (isHiringNotificationLike(notification)) {
    return canAccessHiringNotifications(user, options);
  }
  return Boolean(normalizeScopeToken(user?.id));
}

export function filterAccessibleNotifications<T extends HiringNotificationCandidate>(
  notifications: ReadonlyArray<T>,
  user: HiringAccessSubject | null | undefined,
  options?: HiringAccessOptions,
): T[] {
  if (!Array.isArray(notifications) || !normalizeScopeToken(user?.id)) {
    return [];
  }
  return notifications.filter((item) =>
    isNotificationAccessibleForUser(item, user, options),
  );
}

export function canMarkNotificationAsReadForUser(
  notification: HiringNotificationCandidate | null | undefined,
  user: HiringAccessSubject | null | undefined,
  options?: HiringAccessOptions,
): boolean {
  if (!notification || !normalizeScopeToken(user?.id)) {
    return false;
  }
  const hasExplicitBackendPrefix =
    typeof notification.id === 'string' &&
    notification.id.trim().toLowerCase().startsWith('backend-');
  const hasBackendIdField =
    notification.backendId !== undefined && notification.backendId !== null;

  if (!isHiringNotificationLike(notification)) {
    const isSalaryType =
      String(notification.type ?? '').trim().toLowerCase() === 'salary';
    if (isSalaryType && (hasExplicitBackendPrefix || hasBackendIdField)) {
      return normalizeSalaryBackendId(notification.backendId) !== null;
    }
    if (hasExplicitBackendPrefix || hasBackendIdField) {
      return isValidPositiveNotificationId(notification.backendId);
    }
    return true;
  }
  if (!canAccessHiringNotifications(user, options)) {
    return false;
  }
  return isValidPositiveNotificationId(notification.backendId);
}

export function buildNotificationScopeKey(
  user: HiringAccessSubject | null | undefined,
  scope?: {
    companySlug?: string | null;
    companyId?: string | number | null;
    branchId?: string | number | null;
  },
): string {
  const userId = normalizeScopeToken(user?.id) || 'anon';
  const role = normalizeStrictNotificationRole(user?.role) || 'unresolved';
  const slug = normalizeScopeToken(scope?.companySlug) || 'slug-none';
  const companyId = normalizeScopeToken(scope?.companyId ?? user?.company_id ?? user?.companyId) || 'company-none';
  const branchId = normalizeScopeToken(scope?.branchId ?? user?.branch_id ?? user?.branchId) || 'branch-none';
  return `${slug}:${companyId}:${branchId}:${userId}:${role}`;
}

export function formatHiringNotificationTimestampIST(
  createdAt: string | Date | number | null | undefined,
  pattern = 'MMM dd, yyyy HH:mm',
): string {
  return formatBackendDateIST(createdAt, pattern, 'N/A');
}
