/* eslint-disable react-refresh/only-export-components */
import React, { createContext, useContext, useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useAuth } from './AuthContext';
import { apiService, STAFFLY_SCOPE_CHANGED_EVENT } from '@/lib/api';
import { playNotificationChime, unlockAudio } from '@/utils/notificationSound';
import { useDesktopNotification } from '@/hooks/useDesktopNotification';
import {
  getActiveCompanySlug,
  getAttendanceNavigationUrl,
  getChatNavigationUrl,
  getExpenseNavigationUrl,
  getNotificationNavigationTarget,
  getRoleBasePath,
  normalizeRole,
} from '@/utils/navigation';
import {
  buildNotificationScopeKey,
  canAccessHiringNotifications,
  canMarkNotificationAsReadForUser,
  filterAccessibleNotifications,
  isHiringNotificationLike,
  isValidPositiveNotificationId,
} from '@/utils/hiringNotifications';
import {
  type RawSalaryNotificationPayload,
  isAuthorizedSalaryNotificationRecipient,
  normalizeSalaryBackendId,
  normalizeSalaryPeriodMetadata,
  parseNotificationReadFlag,
  parseValidSalaryUnreadCount,
  reconcileSalaryUnreadCount,
  sanitizeSalaryDesktopNotificationBody,
} from '@/utils/salaryNotifications';
import {
  type BackendMeetingNotificationPayload,
  normalizeMeetingNotificationRecord,
} from '@/utils/meetingNotifications';
import { canApproveOrRejectExpense, expensesService, isExpenseOwnedByUser, type ExpenseOut } from '@/services/expensesService';
import { getCategoryLabel } from '@/constants/expenseConstants';
import { toast } from '@/hooks/use-toast';
import { parseBackendDate, parseBackendTimestampMs } from '@/utils/timezone';
import { toISTDateTimeISO } from '@/utils/istCalendar';
import { getSyncedNowDate } from '@/services/serverTime';

// Background polling keeps in-app and desktop notifications active even when minimized or unfocused
const FETCH_INTERVAL_MS = 30_000;
const RETRY_DELAY_MS = 10_000; // Retry after 10 seconds on failure
const MIN_FETCH_INTERVAL_MS = 28_000; // Slightly under 30s so scheduled poll ticks are not skipped by jitter

export interface Notification {
  id: string;
  userId: string;
  title: string;
  message: string;
  type: 'leave' | 'task' | 'info' | 'warning' | 'shift' | 'wfh' | 'meeting' | 'salary' | 'project' | 'chat' | 'attendance' | 'hiring' | 'expenses';
  read: boolean;
  actionUrl?: string;
  createdAt: string;
  metadata?: {
    leaveId?: string;
    taskId?: string;
    requesterId?: string;
    requesterName?: string;
    shiftAssignmentId?: string;
    wfhId?: string;
    attendanceId?: string;
    meetingId?: string;
    projectId?: string;
    notificationType?: string;
    meetingNotificationCategory?: string;
    chatId?: string;
    msgId?: string;
    senderId?: string;
    expenseId?: string;
    salaryId?: string;
    salarySlipId?: string;
    salaryMonth?: number;
    salaryYear?: number;
    employeeId?: string;
  };
  backendId?: number | string;
  passDetails?: {
    from?: string;
    to?: string;
    note?: string;
  };
}

// Debug logging helper
const debugLog = (message: string, data?: unknown) => {
  if (import.meta.env.DEV && true) {
    console.log(`[NotificationContext] ${message}`, data !== undefined ? data : '');
  }
};

interface NotificationContextType {
  notifications: Notification[];
  unreadCount: number;
  isLoading: boolean;
  error: string | null;
  addNotification: (notification: Omit<Notification, 'id' | 'userId' | 'createdAt' | 'read'>) => void;
  markAsRead: (notificationId: string) => Promise<void>;
  markAllAsRead: () => Promise<void>;
  clearNotification: (notificationId: string) => void;
  clearAll: () => void;
  refreshNotifications: () => Promise<void>;
  unlockAudioContext: () => void;
}

const NotificationContext = createContext<NotificationContextType | undefined>(undefined);

type BackendTaskNotification = {
  notification_id: number;
  user_id: number;
  task_id: number;
  notification_type: string;
  title: string;
  message: string;
  pass_details: string | {
    from?: number;
    to?: number;
    note?: string;
  } | null;
  is_read: boolean;
  created_at: string;
};

type BackendLeaveNotification = {
  notification_id: number;
  user_id: number;
  leave_id: number;
  notification_type: string;
  title: string;
  message: string;
  is_read: boolean;
  created_at: string;
};

type BackendShiftNotification = {
  notification_id: number;
  user_id: number;
  shift_assignment_id: number;
  notification_type: string;
  title: string;
  message: string;
  is_read: boolean;
  created_at: string;
};

type BackendWFHNotification = {
  notification_id: number;
  user_id: number;
  wfh_id: number;
  notification_type: string;
  title: string;
  message: string;
  is_read: boolean;
  created_at: string;
};

type BackendMeetingNotification = BackendMeetingNotificationPayload;

type BackendSalaryNotification = RawSalaryNotificationPayload;

type BackendProjectNotification = {
  notification_id: number;
  user_id: number;
  project_id: number;
  notification_type: string;
  title: string;
  message: string;
  is_read: boolean;
  created_at: string;
};

type BackendChatNotification = {
  notification_id: number;
  user_id: number;
  chat_id: string;
  msg_id: string;
  sender_id: number;
  notification_type: string;
  title: string;
  message: string;
  is_read: boolean;
  created_at: string;
};

type BackendAttendanceNotification = {
  notification_id?: number;
  id?: number | string;
  user_id?: number | string | null;
  recipient_id?: number | string | null;
  target_user_id?: number | string | null;
  receiver_id?: number | string | null;
  attendance_id?: number | string | null;
  attendanceId?: number | string | null;
  notification_type?: unknown;
  title?: unknown;
  message?: unknown;
  is_read?: boolean;
  read?: boolean;
  created_at?: unknown;
  createdAt?: unknown;
  timestamp?: unknown;
};

type BackendHiringNotification = {
  notification_id: number;
  user_id: number;
  candidate_id?: number;
  vacancy_id?: number;
  notification_type: string;
  title: string;
  message: string;
  is_read: boolean;
  created_at: string;
};

type BackendExpenseNotification = {
  notification_id?: number | string;
  id?: number | string;
  user_id?: number | string;
  recipient_id?: number | string;
  target_user_id?: number | string;
  receiver_id?: number | string;
  expense_id?: number;
  expenseId?: number;
  requester_id?: number | string;
  employee_id?: number | string;
  requester_role?: string;
  role?: string;
  notification_type?: string;
  module?: string;
  category?: string;
  status?: string;
  title?: string;
  message?: string;
  is_read?: boolean;
  read?: boolean;
  created_at?: string;
  createdAt?: string;
};

type RawLeaveNotification = Partial<BackendLeaveNotification> & {
  id?: number | string;
  leaveId?: number | string;
  read?: boolean;
  createdAt?: string;
  timestamp?: string;
};

type CachedOrApiExpense = ExpenseOut & {
  id?: number | string;
  companySlug?: string;
  createdAt?: string;
  submittedBy?: { id?: number | string; name?: string; role?: string };
};

type NotificationLike = Partial<Notification> & {
  notification_type?: unknown;
  module?: unknown;
  category?: unknown;
  wfh_id?: unknown;
  wfhId?: unknown;
  wfh_request_id?: unknown;
  expense_id?: unknown;
  expenseId?: unknown;
};

const isExpenseNotificationLike = (n: NotificationLike): boolean => {
  const rawType = String(n?.type || n?.notification_type || n?.module || n?.category || '').toLowerCase();
  if (rawType === 'expenses' || rawType === 'expense' || rawType.includes('expense')) {
    return true;
  }
  if (n?.metadata?.expenseId || n?.expense_id || n?.expenseId) {
    return true;
  }
  const actionUrl = String(n?.actionUrl || '').toLowerCase();
  return actionUrl === '/expenses' || actionUrl.endsWith('/expenses') || actionUrl.includes('/expenses?');
};

type RawNotificationRecord = NotificationLike & Record<string, unknown>;

type RawWFHNotification = {
  notification_id?: number;
  id?: number | string;
  user_id?: number | string;
  wfh_id?: number | string;
  wfhId?: number | string;
  wfh_request_id?: number | string;
  request_id?: number | string;
  notification_type?: string;
  title?: string;
  message?: string;
  is_read?: boolean;
  read?: boolean;
  created_at?: string;
  createdAt?: string;
  requester_id?: number | string;
  requesterId?: number | string;
  sender_id?: number | string;
  employee_id?: number | string;
  requester_role?: string;
  requesterRole?: string;
  sender_role?: string;
  role?: string;
  requester_name?: string;
  requesterName?: string;
  employee_name?: string;
  user_name?: string;
};

type RawWFHRequestRecord = {
  wfh_id?: number | string;
  id?: number | string;
  user_id?: number | string;
  userId?: number | string;
  role?: string;
  user_role?: string;
  requester_role?: string;
  employee_name?: string;
  user_name?: string;
  name?: string;
  status?: string;
  wfh_type?: string;
  start_date?: string;
  end_date?: string;
  created_at?: string;
  updated_at?: string;
};

type RawEmployeeRecord = {
  user_id?: number | string;
  userId?: number | string;
  id?: number | string;
  role?: string;
  name?: string;
  first_name?: string;
  last_name?: string;
};

const isWFHNotificationLike = (n: NotificationLike): boolean => {
  const rawType = String(n?.type || n?.notification_type || n?.module || n?.category || '').toLowerCase();
  if (rawType === 'wfh' || rawType.includes('wfh') || rawType.includes('work_from_home') || rawType.includes('work from home')) {
    return true;
  }
  if (n?.metadata?.wfhId || n?.wfh_id || n?.wfhId || n?.wfh_request_id) {
    return true;
  }
  const actionUrl = String(n?.actionUrl || '').toLowerCase();
  return actionUrl.includes('tab=wfh') || actionUrl.endsWith('/wfh') || actionUrl.includes('/wfh?');
};

const normalizeWfhRole = (role?: string | null): string => {
  const clean = String(role || '').toLowerCase().trim().replace(/[\s-]+/g, '_');
  if (!clean) return '';
  if (clean === 'teamlead') return 'team_lead';
  if (clean === 'staff') return 'employee';
  if (clean === 'superadmin') return 'admin';
  return clean;
};

const formatWfhRoleLabel = (role?: string | null): string => {
  switch (normalizeWfhRole(role)) {
    case 'admin':
      return 'Admin';
    case 'hr':
      return 'HR';
    case 'manager':
      return 'Manager';
    case 'team_lead':
      return 'Team Lead';
    default:
      return 'Employee';
  }
};

/**
 * Enforces the WFH permission & notification hierarchy:
 * - Admin -> Manager and HR
 * - HR -> Team Lead, Manager and Employee
 * - Manager -> Team Lead and Employee
 * - Team Lead -> Employee
 */
const canRoleReceiveWFHRequestNotification = (viewerRole?: string | null, requesterRole?: string | null): boolean => {
  const viewer = normalizeWfhRole(viewerRole);
  const requester = normalizeWfhRole(requesterRole);
  if (!requester) return true;

  switch (viewer) {
    case 'admin':
      return requester === 'manager' || requester === 'hr';
    case 'hr':
      return requester === 'team_lead' || requester === 'manager' || requester === 'employee';
    case 'manager':
      return requester === 'team_lead' || requester === 'employee';
    case 'team_lead':
      return requester === 'employee';
    default:
      return false;
  }
};

const isSelfGeneratedNotification = (n: Notification, currentUserId?: string): boolean => {
  if (!currentUserId) return false;
  if (n.metadata?.senderId && String(n.metadata.senderId) === currentUserId) return true;
  if (n.passDetails?.from && String(n.passDetails.from) === currentUserId && String(n.passDetails.to ?? '') !== currentUserId) {
    return true;
  }
  if (n.type === 'task' && n.metadata?.requesterId && String(n.metadata.requesterId) === currentUserId) {
    return true;
  }
  return false;
};

const isClientPersistedNotificationId = (id: string): boolean =>
  id.startsWith('wfh-request-') ||
  id.startsWith('expense-req-') ||
  id.startsWith('expense-status-');

const sanitizeNotificationText = (value: unknown, fallback: string): string => {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    const lower = trimmed.toLowerCase();
    if (!trimmed || lower === 'null' || lower === 'undefined' || lower === '[object object]') {
      return fallback;
    }
    return trimmed;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return fallback;
};

const resolveNotificationTimestamp = (...candidates: Array<unknown>): string => {
  for (const candidate of candidates) {
    if (typeof candidate === 'string') {
      const trimmed = candidate.trim();
      if (trimmed && trimmed.toLowerCase() !== 'null' && trimmed.toLowerCase() !== 'undefined') {
        if (parseBackendDate(trimmed)) {
          return trimmed;
        }
      }
    } else if (typeof candidate === 'number' && Number.isFinite(candidate)) {
      const parsed = parseBackendDate(candidate);
      if (parsed) {
        return parsed.toISOString();
      }
    }
  }
  return '';
};

const getStoredReadWfhRequestIds = (userId: string): Set<string> => {
  try {
    const raw = localStorage.getItem(`read_wfh_request_notifications_${userId}`);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
};

const saveStoredReadWfhRequestIds = (userId: string, ids: Set<string>) => {
  try {
    const list = Array.from(ids).slice(-500);
    localStorage.setItem(`read_wfh_request_notifications_${userId}`, JSON.stringify(list));
  } catch {
    // ignore storage errors
  }
};

const getStoredReadExpenseNotificationIds = (userId: string): Set<string> => {
  try {
    const raw = localStorage.getItem(`read_expense_notifications_${userId}`);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
};

const saveStoredReadExpenseNotificationIds = (userId: string, ids: Set<string>) => {
  try {
    const list = Array.from(ids).slice(-500);
    localStorage.setItem(`read_expense_notifications_${userId}`, JSON.stringify(list));
  } catch {
    // ignore storage errors
  }
};

const getAuthHeader = (): Record<string, string> | null => {
  const storedToken = localStorage.getItem('token') || '';
  if (!storedToken) return null;
  const token = storedToken.startsWith('Bearer ') ? storedToken : `Bearer ${storedToken}`;

  const headers: Record<string, string> = {
    Authorization: token
  };

  const branchId = localStorage.getItem('branchId');
  const companyId = localStorage.getItem('companyId');

  if (branchId) headers['X-Branch-Id'] = branchId;
  if (companyId) headers['X-Company-Id'] = companyId;

  return headers;
};

interface EndpointPollHealth {
  blockedStatus?: 403 | 404;
  consecutiveErrors: number;
  nextRetryAt: number;
}

export const NotificationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [salaryExtraUnreadCount, setSalaryExtraUnreadCount] = useState<number>(0);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scopeRevision, setScopeRevision] = useState(0);
  const pollIntervalRef = useRef<number | null>(null);
  const pollIdleTimeoutRef = useRef<number | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const retryTimeoutRef = useRef<number | null>(null);
  const lastFetchRef = useRef<number>(0);
  const endpointPollHealthRef = useRef<Map<string, EndpointPollHealth>>(new Map());
  const endpointHealthScopeRef = useRef<string>('');
  const fetchGenerationRef = useRef<number>(0);
  const previousScopeKeyRef = useRef<string>('');
  // -1 means "baseline not yet established" — avoids sound on initial load
  const previousUnreadCountRef = useRef<number>(-1);
  const isFetchingRef = useRef<boolean>(false);
  const initialFetchDoneRef = useRef<boolean>(false);
  const seenNotificationIdsRef = useRef<Set<string>>(new Set());
  const notificationsRef = useRef<Notification[]>([]);
  // Concurrency guards so stale background polls never resurrect notifications marked read mid-flight
  const readMutationCounterRef = useRef<number>(0);
  const inFlightReadIdsRef = useRef<Set<string>>(new Set());
  const confirmedReadMutationSeqRef = useRef<Map<string, number>>(new Map());

  const activeCompanySlug = getActiveCompanySlug();
  const activeCompanyId = typeof window !== 'undefined' ? localStorage.getItem('companyId') : null;
  const activeBranchId = typeof window !== 'undefined' ? localStorage.getItem('branchId') : null;
  const activeScopeKey = useMemo(
    () =>
      buildNotificationScopeKey(user, {
        companySlug: activeCompanySlug,
        companyId: activeCompanyId,
        branchId: activeBranchId,
      }),
    // scopeRevision triggers re-evaluation when localStorage tenant/scope mutates outside React user state
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [user, activeCompanySlug, activeCompanyId, activeBranchId, scopeRevision],
  );
  const activeScopeKeyRef = useRef<string>(activeScopeKey);
  activeScopeKeyRef.current = activeScopeKey;
  const activeUserRef = useRef(user);
  activeUserRef.current = user;

  useEffect(() => {
    notificationsRef.current = notifications;
  }, [notifications]);

  const { sendDesktopNotification } = useDesktopNotification();

  const areNotificationsEnabled = () => {
    const stored = localStorage.getItem('notificationsEnabled');
    return stored === null ? true : stored === 'true';
  };

  const userId = user?.id;

  useEffect(() => {
    if (!userId) {
      setNotifications([]);
      return;
    }

    const stored = localStorage.getItem(`notifications_${userId}`);
    if (stored) {
      try {
        const parsed: Notification[] = JSON.parse(stored);
        const normalized = Array.isArray(parsed)
          ? parsed.map((n) =>
            isExpenseNotificationLike(n)
              ? { ...n, type: 'expenses' as const }
              : isWFHNotificationLike(n)
                ? { ...n, type: 'wfh' as const }
                : n
          )
          : [];
        const accessible = filterAccessibleNotifications(normalized, user);
        setNotifications(accessible);
      } catch (error) {
        console.error('Failed to parse stored notifications', error);
        localStorage.removeItem(`notifications_${userId}`);
        setNotifications([]);
      }
    } else {
      setNotifications([]);
    }
  }, [userId, user]);

  useEffect(() => {
    if (!user) return;
    const accessibleLocal = filterAccessibleNotifications(
      notifications.filter((notification) => !notification.backendId),
      user,
    );
    if (accessibleLocal.length > 0) {
      localStorage.setItem(`notifications_${user.id}`, JSON.stringify(accessibleLocal));
    } else {
      localStorage.removeItem(`notifications_${user.id}`);
    }
  }, [notifications, user]);

// Sound is handled by the notificationSound utility imported above

  const mapBackendTaskNotification = useCallback((notification: BackendTaskNotification, userRole?: string, _currentUserId?: string): Notification | null => {
    const notificationUserId = String(notification.user_id);
    const passDetails = notification.pass_details;
    let fromValue: unknown;
    let toValue: unknown;
    let noteValue: unknown;

        if (typeof passDetails === 'string') {
          try {
            const parsed = JSON.parse(passDetails) as Record<string, unknown>;
            fromValue = parsed.from;
            toValue = parsed.to;
            noteValue = parsed.note;
          } catch {
            // ignore
          }
        } else if (passDetails) {
          fromValue = passDetails.from;
          toValue = passDetails.to;
          noteValue = passDetails.note;
        }

        if (fromValue !== undefined && toValue !== undefined &&
          String(fromValue) === notificationUserId && String(toValue) === notificationUserId) {
          return null;
        }

    return {
      id: `backend-task-${notification.notification_id}`,
      backendId: notification.notification_id,
      userId: notificationUserId,
      title: notification.title,
      message: notification.message,
      type: 'task',
      read: notification.is_read,
      createdAt: resolveNotificationTimestamp(notification.created_at, (notification as any).createdAt, (notification as any).timestamp),
      actionUrl: userRole ? `${getRoleBasePath(userRole)}/tasks` : '/tasks',
      metadata: {
        taskId: String(notification.task_id),
        requesterId: fromValue !== undefined ? String(fromValue) : undefined,
      },
      passDetails: {
        from: fromValue !== undefined ? String(fromValue) : undefined,
        to: toValue !== undefined ? String(toValue) : undefined,
        note: typeof noteValue === 'string' ? noteValue : undefined,
      },
    };
  }, []);

        const mapBackendLeaveNotification = useCallback((notification: RawLeaveNotification, userRole?: string, currentUserId?: string): Notification | null => {
          if (!notification) return null;
          const normRole = (userRole || '').toLowerCase();
          const isApprover = normRole === 'admin' || normRole === 'superadmin' || normRole === 'hr' || normRole === 'manager' || normRole === 'team_lead' || normRole.includes('admin') || normRole.includes('hr') || normRole.includes('manager') || normRole.includes('lead');
          const notificationUserId = String(notification.user_id ?? '');

          // Note: Do not drop notifications returned by the user's scoped API endpoint,
          // especially for Admin/HR/Manager approvers where notification.user_id may refer to the requester.
          if (!isApprover && currentUserId && notification.user_id && notificationUserId !== currentUserId) {
            return null;
          }

          const id = notification.notification_id ?? notification.id ?? Math.floor(Math.random() * 1000000);
          const leaveId = notification.leave_id ?? notification.leaveId;
          const isRead = Boolean(notification.is_read ?? notification.read ?? false);

          return {
            id: `backend-leave-${id}`,
            backendId: typeof id === 'number' ? id : parseInt(String(id), 10) || undefined,
            userId: notificationUserId || (currentUserId || ''),
            title: notification.title || 'Leave Request',
            message: notification.message || '',
            type: 'leave',
            read: isRead,
            createdAt: resolveNotificationTimestamp(notification.created_at, notification.createdAt, notification.timestamp),
            actionUrl: normRole ? `${getRoleBasePath(normRole)}/leaves` : '/leaves',
            metadata: {
              leaveId: leaveId ? String(leaveId) : undefined,
            },
          };
        }, []);

        const mapBackendShiftNotification = useCallback((notification: BackendShiftNotification, userRole?: string, currentUserId?: string): Notification | null => {
          const notificationUserId = String(notification.user_id);
          if (currentUserId && notificationUserId !== currentUserId) return null;

          const teamRoute = (userRole === 'team_lead') ? '/team_lead/team' : '/employee/team';

          return {
            id: `backend-shift-${notification.notification_id}`,
            backendId: notification.notification_id,
            userId: notificationUserId,
            title: notification.title,
            message: notification.message,
            type: 'shift',
            read: notification.is_read,
            createdAt: resolveNotificationTimestamp(notification.created_at, (notification as any).createdAt, (notification as any).timestamp),
            actionUrl: teamRoute,
            metadata: {
              shiftAssignmentId: String(notification.shift_assignment_id),
            },
          };
        }, []);

        const mapBackendWFHNotification = useCallback((notification: RawWFHNotification, userRole?: string, currentUserId?: string, wfhMetaById?: Map<string, { requesterId?: string; requesterRole?: string; requesterName?: string }>): Notification | null => {
          if (!notification) return null;
          const normRole = normalizeWfhRole(userRole);
          const isApprover = normRole === 'admin' || normRole === 'hr' || normRole === 'manager' || normRole === 'team_lead';
          const notificationUserId = String(notification.user_id ?? '');

          if (!isApprover && currentUserId && notification.user_id && notificationUserId !== currentUserId) {
            return null;
          }

          const id = notification.notification_id ?? notification.id ?? Math.floor(Math.random() * 1000000);
          const rawWfhId = notification.wfh_id ?? notification.wfhId ?? notification.wfh_request_id ?? notification.request_id;
          const wfhId = rawWfhId !== undefined && rawWfhId !== null ? String(rawWfhId) : undefined;
          const isRead = Boolean(notification.is_read ?? notification.read ?? false);
          const matchedMeta = wfhId ? wfhMetaById?.get(wfhId) : undefined;

          const rawRequesterId = notification.requester_id ?? notification.requesterId ?? notification.sender_id ?? notification.employee_id ?? matchedMeta?.requesterId;
          const requesterId = rawRequesterId !== undefined && rawRequesterId !== null ? String(rawRequesterId) : undefined;
          const requesterRole = notification.requester_role ?? notification.requesterRole ?? notification.sender_role ?? notification.role ?? matchedMeta?.requesterRole;
          const requesterName = notification.requester_name ?? notification.requesterName ?? notification.employee_name ?? notification.user_name ?? matchedMeta?.requesterName;

          const notifTypeLower = String(notification.notification_type || '').toLowerCase();
          const titleLower = String(notification.title || '').toLowerCase();
          const isDecisionForSelf =
            (notifTypeLower.includes('approv') || notifTypeLower.includes('reject') || titleLower.includes('approved') || titleLower.includes('rejected')) &&
            (!requesterId || requesterId === currentUserId || notificationUserId === currentUserId);

          if (isApprover && !isDecisionForSelf) {
            if (requesterId && currentUserId && requesterId === currentUserId) {
              return null;
            }
            if (requesterRole && !canRoleReceiveWFHRequestNotification(normRole, requesterRole)) {
              return null;
            }
          }

          return {
            id: `backend-wfh-${id}`,
            backendId: typeof id === 'number' ? id : parseInt(String(id), 10) || undefined,
            userId: notificationUserId || (currentUserId || ''),
            title: notification.title || 'Work From Home Request',
            message: notification.message || '',
            type: 'wfh',
            read: isRead,
            createdAt: resolveNotificationTimestamp(notification.created_at, notification.createdAt, (notification as any).timestamp),
            actionUrl: getAttendanceNavigationUrl(normRole, 'wfh_requests', wfhId ? { wfhId } : undefined),
            metadata: {
              wfhId,
              requesterId,
              requesterName,
            },
          };
        }, []);

        const mapBackendMeetingNotification = useCallback((notification: BackendMeetingNotification, userRole?: string, currentUserId?: string): Notification | null => {
          const normalized = normalizeMeetingNotificationRecord(notification, currentUserId);
          if (!normalized) return null;

          const metadata: NonNullable<Notification['metadata']> = {
            ...(normalized.meetingId ? { meetingId: normalized.meetingId } : {}),
            ...(normalized.projectId ? { projectId: normalized.projectId } : {}),
            ...(normalized.notificationType ? { notificationType: normalized.notificationType } : {}),
            meetingNotificationCategory: normalized.category,
          };

          const currentSlug = getActiveCompanySlug() || undefined;
          const { url: actionUrl } = getNotificationNavigationTarget(
            { type: 'meeting', metadata },
            userRole,
            currentSlug,
          );

          return {
            id: `backend-meeting-${normalized.backendId}`,
            backendId: normalized.backendId,
            userId: normalized.userId,
            title: normalized.title,
            message: normalized.message,
            type: 'meeting',
            read: normalized.read,
            createdAt: resolveNotificationTimestamp(normalized.rawCreatedAt),
            actionUrl,
            metadata,
          };
        }, []);

        const mapBackendSalaryNotification = useCallback((notification: BackendSalaryNotification, userRole?: string, currentUserId?: string): Notification | null => {
          if (!notification || typeof notification !== 'object') return null;

          const backendId = normalizeSalaryBackendId(notification.notification_id ?? notification.id);
          if (backendId === null) return null;

          if (!isAuthorizedSalaryNotificationRecipient(notification, currentUserId)) {
            return null;
          }

          const explicitRecipientRaw =
            notification.recipient_id ?? notification.target_user_id ?? notification.receiver_id;
          const explicitRecipientId =
            explicitRecipientRaw !== undefined && explicitRecipientRaw !== null
              ? String(explicitRecipientRaw).trim()
              : '';
          const payloadUserId =
            notification.user_id !== undefined && notification.user_id !== null
              ? String(notification.user_id).trim()
              : '';

          const periodMeta = normalizeSalaryPeriodMetadata(notification);
          const currentSlug = getActiveCompanySlug() || undefined;
          const { url: actionUrl } = getNotificationNavigationTarget(
            { type: 'salary', metadata: periodMeta },
            userRole,
            currentSlug,
          );

          return {
            id: `backend-salary-${backendId}`,
            backendId,
            userId: explicitRecipientId || payloadUserId || (currentUserId || ''),
            title: sanitizeNotificationText(notification.title, 'Salary Update'),
            message: sanitizeNotificationText(notification.message, ''),
            type: 'salary',
            read: parseNotificationReadFlag(notification.is_read ?? notification.read),
            createdAt: resolveNotificationTimestamp(notification.created_at, notification.createdAt, notification.timestamp),
            actionUrl,
            ...(Object.keys(periodMeta).length > 0 ? { metadata: periodMeta } : {}),
          };
        }, []);

        const mapBackendProjectNotification = useCallback((notification: BackendProjectNotification, userRole?: string, currentUserId?: string): Notification | null => {
          const notificationUserId = String(notification.user_id);
          if (currentUserId && notificationUserId !== currentUserId) return null;

          return {
            id: `backend-project-${notification.notification_id}`,
            backendId: notification.notification_id,
            userId: notificationUserId,
            title: notification.title,
            message: notification.message,
            type: 'project',
            read: notification.is_read,
            createdAt: resolveNotificationTimestamp(notification.created_at, (notification as any).createdAt, (notification as any).timestamp),
            actionUrl: userRole ? `${getRoleBasePath(userRole)}/projects` : '/projects',
          };
        }, []);

        const mapBackendChatNotification = useCallback((notification: BackendChatNotification, userRole?: string, currentUserId?: string): Notification | null => {
          const notificationUserId = String(notification.user_id);
          if (currentUserId && notificationUserId !== currentUserId) return null;

          const chatId = notification.chat_id ? String(notification.chat_id) : '';
          const senderId = notification.sender_id ? String(notification.sender_id) : undefined;
          if (senderId && currentUserId && senderId === currentUserId) return null;
          const { url: actionUrl } = getChatNavigationUrl(userRole, chatId, senderId);

          return {
            id: `backend-chat-${notification.notification_id}`,
            backendId: notification.notification_id,
            userId: notificationUserId,
            title: notification.title,
            message: notification.message,
            type: 'chat',
            read: notification.is_read,
            createdAt: resolveNotificationTimestamp(notification.created_at, (notification as any).createdAt, (notification as any).timestamp),
            actionUrl,
            metadata: {
              chatId: chatId,
              msgId: notification.msg_id ? String(notification.msg_id) : undefined,
              senderId: senderId,
            },
          };
        }, []);

        const mapBackendAttendanceNotification = useCallback((notification: BackendAttendanceNotification, userRole?: string, currentUserId?: string): Notification | null => {
          if (!notification || typeof notification !== 'object') return null;

          const rawId = notification.notification_id ?? notification.id;
          if (!isValidPositiveNotificationId(rawId)) return null;
          const backendId = Number(rawId);

          const explicitRecipientRaw =
            notification.recipient_id ?? notification.target_user_id ?? notification.receiver_id;
          const explicitRecipientId =
            explicitRecipientRaw !== undefined && explicitRecipientRaw !== null
              ? String(explicitRecipientRaw).trim()
              : '';
          if (explicitRecipientId && currentUserId && explicitRecipientId !== currentUserId) {
            return null;
          }

          const rawUserId = notification.user_id;
          const notificationUserId =
            rawUserId !== undefined && rawUserId !== null ? String(rawUserId).trim() : '';
          const normRole = normalizeWfhRole(userRole);
          const isApprover =
            normRole === 'admin' ||
            normRole === 'hr' ||
            normRole === 'manager' ||
            normRole === 'team_lead';

          if (!isApprover && currentUserId && notificationUserId && notificationUserId !== currentUserId) {
            return null;
          }

          const rawAttId = notification.attendance_id ?? notification.attendanceId;
          const attendanceId =
            rawAttId !== undefined && rawAttId !== null && String(rawAttId).trim() !== ''
              ? String(rawAttId).trim()
              : undefined;
          const actionUrl = userRole ? `${getRoleBasePath(userRole)}/attendance` : '/attendance';

          return {
            id: `backend-attendance-${backendId}`,
            backendId,
            userId: explicitRecipientId || notificationUserId || (currentUserId || ''),
            title: sanitizeNotificationText(notification.title, 'Attendance Update'),
            message: sanitizeNotificationText(notification.message, ''),
            type: 'attendance',
            read: Boolean(notification.is_read ?? notification.read ?? false),
            createdAt: resolveNotificationTimestamp(notification.created_at, notification.createdAt, notification.timestamp),
            actionUrl,
            metadata: attendanceId ? { attendanceId } : {},
          };
        }, []);

        const mapBackendHiringNotification = useCallback((notification: BackendHiringNotification, userRole?: string, currentUserId?: string): Notification | null => {
          if (!notification || !canAccessHiringNotifications(activeUserRef.current)) {
            return null;
          }
          const notificationUserId = String(notification.user_id ?? '');
          if (currentUserId && notificationUserId && notificationUserId !== currentUserId) return null;
          if (!isValidPositiveNotificationId(notification.notification_id)) return null;

          const actionUrl = userRole ? `${getRoleBasePath(userRole)}/hiring` : '/hiring';

          return {
            id: `backend-hiring-${notification.notification_id}`,
            backendId: notification.notification_id,
            userId: notificationUserId || (currentUserId || ''),
            title: notification.title,
            message: notification.message,
            type: 'hiring',
            read: Boolean(notification.is_read),
            createdAt: resolveNotificationTimestamp(notification.created_at, (notification as any).createdAt, (notification as any).timestamp),
            actionUrl,
            metadata: {},
          };
        }, []);

        const mapBackendExpenseNotification = useCallback((notification: BackendExpenseNotification, userRole?: string, currentUserId?: string): Notification | null => {
          if (!notification) return null;
          const normRole = normalizeRole(userRole);
          const isApprover = canApproveOrRejectExpense(normRole);

          const explicitRecipientRaw = notification.recipient_id ?? notification.target_user_id ?? notification.receiver_id;
          const explicitRecipientId = explicitRecipientRaw !== undefined && explicitRecipientRaw !== null ? String(explicitRecipientRaw) : '';
          const notificationUserId = String(notification.user_id ?? '');
          const requesterRaw = notification.requester_id ?? notification.employee_id;
          const requesterIdStr = requesterRaw !== undefined && requesterRaw !== null ? String(requesterRaw) : '';

          // If backend specifies an explicit target recipient, respect it cleanly.
          if (explicitRecipientId && currentUserId && explicitRecipientId !== currentUserId) {
            return null;
          }

          // For non-approvers, allow notifications where user_id OR requester_id belongs to the logged-in user
          // (backend may set user_id to the approver/actor on approval/rejection/payment notifications).
          if (!isApprover && !explicitRecipientId && currentUserId) {
            const matchesUser = notificationUserId === currentUserId || (requesterIdStr !== '' && requesterIdStr === currentUserId);
            if (notificationUserId && !matchesUser) {
              return null;
            }
          }

          const rawId = notification.notification_id ?? notification.id;
          const backendId = typeof rawId === 'number' ? rawId : parseInt(String(rawId ?? ''), 10) || undefined;
          const expenseId = notification.expense_id ?? notification.expenseId;
          const isRead = Boolean(notification.is_read ?? notification.read ?? false);
          const notifType = String(notification.notification_type || notification.status || '').toLowerCase();
          const titleLower = String(notification.title || '').toLowerCase();
          const messageLower = String(notification.message || '').toLowerCase();

          const looksLikePendingSubmission =
            notifType.includes('submit') ||
            notifType.includes('created') ||
            notifType.includes('pending') ||
            titleLower.includes('submitted') ||
            titleLower.includes('new expense') ||
            messageLower.includes('submitted an expense');

          // Do not show a "submitted for approval" prompt back to the requester themselves,
          // and do not show HR/Admin expense submission prompts to HR (those go directly to Admin).
          const notifRequesterRoleRaw = notification.requester_role ?? notification.role;
          const notifRequesterRole = notifRequesterRoleRaw ? normalizeRole(String(notifRequesterRoleRaw)) : '';
          if (looksLikePendingSubmission) {
            if (currentUserId && requesterIdStr && requesterIdStr === currentUserId) {
              return null;
            }
            if (normRole === 'hr' && (notifRequesterRole === 'hr' || notifRequesterRole === 'admin')) {
              return null;
            }
          }

          const isPendingSubmission = isApprover && looksLikePendingSubmission;
          const fallbackIdToken = `${expenseId ?? 'exp'}-${notifType || 'info'}-${notification.created_at || notification.createdAt || ''}`;
          const stableId = rawId !== undefined && rawId !== null ? String(rawId) : fallbackIdToken;

          const actionUrl = getExpenseNavigationUrl(
            normRole,
            expenseId,
            isPendingSubmission ? { tab: 'approval' } : undefined
          );

          return {
            id: `backend-expense-${stableId}`,
            backendId,
            userId: explicitRecipientId || notificationUserId || (currentUserId || ''),
            title: notification.title || 'Expense Notification',
            message: notification.message || '',
            type: 'expenses',
            read: isRead,
            createdAt: resolveNotificationTimestamp(notification.created_at, notification.createdAt, (notification as any).timestamp),
            actionUrl,
            metadata: {
              expenseId: expenseId !== undefined && expenseId !== null ? String(expenseId) : undefined,
              requesterId: requesterIdStr || undefined,
            },
          };
        }, []);

        const stopPolling = useCallback(() => {
          if (pollIntervalRef.current) {
            window.clearInterval(pollIntervalRef.current);
            pollIntervalRef.current = null;
          }
          if (pollIdleTimeoutRef.current) {
            window.clearTimeout(pollIdleTimeoutRef.current);
            pollIdleTimeoutRef.current = null;
          }
          if (retryTimeoutRef.current) {
            window.clearTimeout(retryTimeoutRef.current);
            retryTimeoutRef.current = null;
          }
        }, []);

        const fetchBackendNotifications = useCallback(async (isManualRefresh = false, bypassThrottle = false) => {
          if (!user || !String(user.id ?? '').trim()) return;
          if (!areNotificationsEnabled()) return;
          const resolvedCompanySlug = apiService.getValidCompanySlug();
          if (!resolvedCompanySlug || !getAuthHeader()) return;

          if (isFetchingRef.current) return;
          const now = Date.now();
          if (!isManualRefresh && !bypassThrottle && (now - lastFetchRef.current) < MIN_FETCH_INTERVAL_MS) return;

          const requestGeneration = ++fetchGenerationRef.current;
          const requestScopeKey = activeScopeKeyRef.current;
          const fetchStartMutationSeq = readMutationCounterRef.current;
          isFetchingRef.current = true;
          lastFetchRef.current = now;

          if (abortControllerRef.current) abortControllerRef.current.abort();
          abortControllerRef.current = new AbortController();

          if (isManualRefresh) setIsLoading(true);
          setError(null);

          try {
              const unwrap = <T,>(result?: PromiseSettledResult<unknown>): T[] => {
                if (result && result.status === 'fulfilled' && result.value) {
                  const val = result.value;
                  if (Array.isArray(val)) return val as T[];
                  if (typeof val === 'object' && val !== null) {
                    const obj = val as Record<string, unknown>;
                    if (Array.isArray(obj.notifications)) return obj.notifications as T[];
                    if (Array.isArray(obj.data)) return obj.data as T[];
                    if (Array.isArray(obj.results)) return obj.results as T[];
                    if (Array.isArray(obj.items)) return obj.items as T[];
                    for (const key of Object.keys(obj)) {
                      const candidate = obj[key];
                      if (Array.isArray(candidate)) return candidate as T[];
                    }
                  }
                }
                return [];
              };

              const allFetchedTasks: BackendTaskNotification[] = [];
              const allFetchedLeaves: BackendLeaveNotification[] = [];
              const allFetchedShifts: BackendShiftNotification[] = [];
              const allFetchedWFH: BackendWFHNotification[] = [];
              const allFetchedMeetings: BackendMeetingNotification[] = [];
              const allFetchedSalary: BackendSalaryNotification[] = [];
              const allFetchedProjects: BackendProjectNotification[] = [];
              const allFetchedChats: BackendChatNotification[] = [];
              const allFetchedAttendance: BackendAttendanceNotification[] = [];
              const allFetchedHiring: BackendHiringNotification[] = [];
              const allFetchedExpenses: BackendExpenseNotification[] = [];

              const currentUserId = String(user.id);
              const userRole = (user.role || '').toLowerCase();
              const normUserRole = normalizeWfhRole(userRole);
              const isAdminUser = normUserRole === 'admin';
              const currentSlug = getActiveCompanySlug() || undefined;
              const isHiringAuthorized = canAccessHiringNotifications(user, {
                companySlug: currentSlug,
              });
              const activeCompanySlug = currentSlug || 'default';
              const healthScope = `${activeScopeKeyRef.current || activeCompanySlug}:${currentUserId}:${userRole || 'unknown'}`;

              if (endpointHealthScopeRef.current !== healthScope) {
                endpointHealthScopeRef.current = healthScope;
                endpointPollHealthRef.current.clear();
              }

              const pollSignal = abortControllerRef.current?.signal;
              let hiringDeniedByBackend = false;
              let salaryDeniedByBackend = false;
              const runEndpointFetch = async (
                endpointKey: string,
                fetcher: () => Promise<unknown>,
              ): Promise<unknown> => {
                const stateKey = `${healthScope}:${endpointKey}`;
                const existing = endpointPollHealthRef.current.get(stateKey);
                const attemptNow = Date.now();

                if (existing?.blockedStatus === 403 || existing?.blockedStatus === 404) {
                  // Confirmed 403 Forbidden or 404 Not Found for this user/company/role:
                  // do not hammer this endpoint on automatic polls or visibility refreshes.
                  if (endpointKey === 'hiring' && existing.blockedStatus === 403) {
                    hiringDeniedByBackend = true;
                    return [];
                  }
                  if ((endpointKey === 'salary' || endpointKey === 'salary-unread-count') && existing.blockedStatus === 403) {
                    if (endpointKey === 'salary') {
                      salaryDeniedByBackend = true;
                    }
                    return endpointKey === 'salary' ? [] : null;
                  }
                  if (!isManualRefresh || existing.blockedStatus === 404) {
                    return [];
                  }
                }

                if (!isManualRefresh && existing && existing.nextRetryAt > attemptNow) {
                  return [];
                }

                try {
                  const res = await fetcher();
                  endpointPollHealthRef.current.delete(stateKey);
                  return res;
                } catch (err: unknown) {
                  if (err && typeof err === 'object' && (err as { name?: unknown }).name === 'AbortError') {
                    throw err;
                  }
                  const status =
                    err && typeof err === 'object' && 'status' in err
                      ? Number((err as { status?: unknown }).status)
                      : undefined;
                  if (status === 403 || status === 404) {
                    if (endpointKey === 'hiring' && status === 403) {
                      hiringDeniedByBackend = true;
                    }
                    if (endpointKey === 'salary' && status === 403) {
                      salaryDeniedByBackend = true;
                    }
                    endpointPollHealthRef.current.set(stateKey, {
                      blockedStatus: status,
                      consecutiveErrors: (existing?.consecutiveErrors ?? 0) + 1,
                      nextRetryAt: Number.MAX_SAFE_INTEGER,
                    });
                  } else if (status !== 401) {
                    const nextErrors = (existing?.consecutiveErrors ?? 0) + 1;
                    const backoffMs = Math.min(
                      120_000,
                      10_000 * Math.pow(2, Math.min(nextErrors - 1, 4)),
                    );
                    endpointPollHealthRef.current.set(stateKey, {
                      consecutiveErrors: nextErrors,
                      nextRetryAt: Date.now() + backoffMs,
                    });
                  }
                  throw err;
                }
              };

              // Build named endpoint tasks so skipping unauthorized categories never shifts array indexes.
              const endpointTasks: Array<{ key: string; isCore?: boolean; run: () => Promise<unknown> }> = [
                { key: 'tasks', isCore: true, run: () => runEndpointFetch('tasks', () => apiService.getTaskNotifications(undefined, pollSignal)) },
                { key: 'leave', isCore: true, run: () => runEndpointFetch('leave', () => apiService.getLeaveNotifications(undefined, pollSignal)) },
                { key: 'shift', isCore: true, run: () => runEndpointFetch('shift', () => apiService.getShiftNotifications(undefined, pollSignal)) },
                { key: 'wfh', isCore: true, run: () => runEndpointFetch('wfh', () => apiService.getWFHNotifications(undefined, pollSignal)) },
                { key: 'meetings', isCore: true, run: () => runEndpointFetch('meetings', () => apiService.getMeetingNotifications(undefined, pollSignal)) },
                { key: 'salary', isCore: true, run: () => runEndpointFetch('salary', () => apiService.getSalaryNotifications(undefined, pollSignal)) },
                { key: 'salary-unread-count', run: () => runEndpointFetch('salary-unread-count', () => apiService.getSalaryUnreadCount(undefined, pollSignal)) },
                { key: 'projects', isCore: true, run: () => runEndpointFetch('projects', () => apiService.getProjectNotifications(undefined, pollSignal)) },
                { key: 'chats', isCore: true, run: () => runEndpointFetch('chats', () => apiService.getChatNotifications(undefined, pollSignal)) },
                { key: 'attendance', isCore: true, run: () => runEndpointFetch('attendance', () => apiService.getAttendanceNotifications(undefined, pollSignal)) },
              ];

              if (isHiringAuthorized) {
                endpointTasks.push({
                  key: 'hiring',
                  isCore: true,
                  run: () => runEndpointFetch('hiring', () => apiService.getHiringNotifications(undefined, pollSignal)),
                });
              }

              endpointTasks.push(
                { key: 'expenses', isCore: true, run: () => runEndpointFetch('expenses', () => apiService.getExpenseNotifications(undefined, pollSignal)) },
                { key: 'expenses-list', run: () => runEndpointFetch('expenses-list', () => expensesService.getExpenses({ limit: 100 })) },
              );

              if (isAdminUser) {
                endpointTasks.push(
                  { key: 'admin-wfh', run: () => runEndpointFetch('admin-wfh', () => apiService.getAllWFHRequests()) },
                  { key: 'admin-employees', run: () => runEndpointFetch('admin-employees', () => apiService.getEmployees()) },
                );
              }

              const settled = await Promise.allSettled(endpointTasks.map((task) => task.run()));

              // Discard stale response if user logged out, changed role, or switched company/branch mid-flight
              if (
                pollSignal?.aborted ||
                fetchGenerationRef.current !== requestGeneration ||
                activeScopeKeyRef.current !== requestScopeKey ||
                !activeUserRef.current
              ) {
                return;
              }

              const resultsByKey = new Map<string, PromiseSettledResult<unknown>>();
              endpointTasks.forEach((task, idx) => {
                resultsByKey.set(task.key, settled[idx]);
              });

              const getResult = (key: string) => resultsByKey.get(key);

              // Unpack every fulfilled result independently by key
              if (getResult('tasks')?.status === 'fulfilled') allFetchedTasks.push(...unwrap<BackendTaskNotification>(getResult('tasks')));
              if (getResult('leave')?.status === 'fulfilled') allFetchedLeaves.push(...unwrap<BackendLeaveNotification>(getResult('leave')));
              if (getResult('shift')?.status === 'fulfilled') allFetchedShifts.push(...unwrap<BackendShiftNotification>(getResult('shift')));
              if (getResult('wfh')?.status === 'fulfilled') allFetchedWFH.push(...unwrap<BackendWFHNotification>(getResult('wfh')));
              if (getResult('meetings')?.status === 'fulfilled') allFetchedMeetings.push(...unwrap<BackendMeetingNotification>(getResult('meetings')));
              if (getResult('salary')?.status === 'fulfilled' && !salaryDeniedByBackend) {
                allFetchedSalary.push(...unwrap<BackendSalaryNotification>(getResult('salary')));
              }
              const salaryUnreadResult = getResult('salary-unread-count');
              const backendSalaryUnreadCount = salaryDeniedByBackend
                ? 0
                : salaryUnreadResult?.status === 'fulfilled'
                  ? parseValidSalaryUnreadCount(salaryUnreadResult.value)
                  : null;
              if (getResult('projects')?.status === 'fulfilled') allFetchedProjects.push(...unwrap<BackendProjectNotification>(getResult('projects')));
              if (getResult('chats')?.status === 'fulfilled') allFetchedChats.push(...unwrap<BackendChatNotification>(getResult('chats')));
              const attendanceResult = getResult('attendance');
              if (attendanceResult?.status === 'fulfilled') {
                const rawAttendance = unwrap<RawNotificationRecord>(attendanceResult);
                rawAttendance.forEach((item) => {
                  if (isWFHNotificationLike(item)) {
                    allFetchedWFH.push(item as unknown as BackendWFHNotification);
                  } else {
                    allFetchedAttendance.push(item as unknown as BackendAttendanceNotification);
                  }
                });
              }
              const stillHiringAuthorized =
                !hiringDeniedByBackend &&
                canAccessHiringNotifications(activeUserRef.current, { companySlug: currentSlug });
              if (stillHiringAuthorized && getResult('hiring')?.status === 'fulfilled') {
                allFetchedHiring.push(...unwrap<BackendHiringNotification>(getResult('hiring')));
              }
              if (getResult('expenses')?.status === 'fulfilled') allFetchedExpenses.push(...unwrap<BackendExpenseNotification>(getResult('expenses')));

              // Only stop polling if all core notification endpoints failed with 401 (session is expired)
              const coreResults = endpointTasks
                .filter((task) => task.isCore)
                .map((task) => resultsByKey.get(task.key))
                .filter((r): r is PromiseSettledResult<unknown> => Boolean(r));
              const allRejected401 =
                coreResults.length > 0 &&
                coreResults.every(
                  (r) => r.status === 'rejected' && (r.reason as { status?: number } | undefined)?.status === 401,
                );
              if (allRejected401) {
                stopPolling();
                return;
              }

              const wfhMetaById = new Map<string, { requesterId?: string; requesterRole?: string; requesterName?: string }>();
              const adminWfhResult = getResult('admin-wfh');
              const adminEmployeesResult = getResult('admin-employees');
              const adminWfhRequests = isAdminUser && adminWfhResult ? unwrap<RawWFHRequestRecord>(adminWfhResult) : [];
              const adminEmployees = isAdminUser && adminEmployeesResult ? unwrap<RawEmployeeRecord>(adminEmployeesResult) : [];

              if (isAdminUser) {
                const userRoleMap: Record<string, string> = {};
                const userNameMap: Record<string, string> = {};
                adminEmployees.forEach((emp: RawEmployeeRecord) => {
                  const uId = String(emp.user_id || emp.userId || emp.id || '');
                  if (uId) {
                    if (emp.role) userRoleMap[uId] = emp.role;
                    if (emp.name || emp.first_name || emp.last_name) {
                      userNameMap[uId] = emp.name || `${emp.first_name || ''} ${emp.last_name || ''}`.trim();
                    }
                  }
                });

                adminWfhRequests.forEach((req: RawWFHRequestRecord) => {
                  const wfhId = req.wfh_id ?? req.id;
                  if (wfhId === undefined || wfhId === null) return;
                  const requesterId = req.user_id ?? req.userId;
                  const uIdStr = requesterId !== undefined && requesterId !== null ? String(requesterId) : '';
                  const requesterRole = (uIdStr && userRoleMap[uIdStr]) || req.role || req.user_role || req.requester_role || '';
                  const requesterName = req.employee_name || req.user_name || req.name || (uIdStr ? userNameMap[uIdStr] : '') || 'Employee';
                  wfhMetaById.set(String(wfhId), {
                    requesterId: uIdStr || undefined,
                    requesterRole: requesterRole || undefined,
                    requesterName,
                  });
                });
              }

              const mappedBackendWfh = allFetchedWFH
                .map(n => mapBackendWFHNotification(n, userRole, currentUserId, wfhMetaById))
                .filter((n): n is Notification => n !== null);

              const supplementedAdminWfh: Notification[] = [];
              if (isAdminUser && adminWfhRequests.length > 0) {
                const coveredWfhIds = new Set(
                  mappedBackendWfh
                    .map(n => n.metadata?.wfhId)
                    .filter((id): id is string => Boolean(id))
                );
                const readWfhRequestIds = getStoredReadWfhRequestIds(currentUserId);

                adminWfhRequests.forEach((req: RawWFHRequestRecord) => {
                  const wfhId = req.wfh_id ?? req.id;
                  if (wfhId === undefined || wfhId === null) return;
                  const wfhIdStr = String(wfhId);
                  if (coveredWfhIds.has(wfhIdStr)) return;

                  const statusLower = String(req.status || 'pending').toLowerCase();
                  if (statusLower !== 'pending') return;

                  const meta = wfhMetaById.get(wfhIdStr);
                  const requesterId = meta?.requesterId || (req.user_id ? String(req.user_id) : undefined);
                  if (requesterId && requesterId === currentUserId) return;

                  const requesterRole = meta?.requesterRole || req.role || req.user_role || req.requester_role;
                  if (!canRoleReceiveWFHRequestNotification('admin', requesterRole)) return;

                  const requesterName = meta?.requesterName || req.employee_name || req.user_name || req.name || 'Employee';
                  const roleLabel = formatWfhRoleLabel(requesterRole);
                  const wfhTypeLabel = String(req.wfh_type || 'Full Day').toLowerCase().includes('half') ? 'Half Day' : 'Full Day';
                  const dateRange = req.start_date && req.end_date && req.start_date !== req.end_date
                    ? `${req.start_date} to ${req.end_date}`
                    : (req.start_date || req.end_date || '');
                  const notifId = `wfh-request-${wfhIdStr}`;

                  supplementedAdminWfh.push({
                    id: notifId,
                    userId: requesterId || currentUserId,
                    title: 'New WFH Request',
                    message: `${requesterName} (${roleLabel}) submitted a ${wfhTypeLabel} WFH request${dateRange ? ` for ${dateRange}` : ''}.`,
                    type: 'wfh',
                    read: readWfhRequestIds.has(notifId),
                    createdAt: resolveNotificationTimestamp(req.created_at, (req as any).createdAt, req.updated_at),
                    actionUrl: getAttendanceNavigationUrl('admin', 'wfh_requests', { wfhId: wfhIdStr }),
                    metadata: {
                      wfhId: wfhIdStr,
                      requesterId,
                      requesterName,
                    },
                  });
                });
              }

              const mappedBackendExpenses = allFetchedExpenses
                .map(n => mapBackendExpenseNotification(n, userRole, currentUserId))
                .filter((n): n is Notification => n !== null);

              // Supplement Expense notifications from GET /{company_slug}/expenses/ (and company-scoped cache if restricted)
              // so all Staffly profiles (Admin, HR, Manager, Team Lead, Employee) reliably see expense notifications.
              const supplementedExpenseNotifications: Notification[] = [];
              const expenseListResult = getResult('expenses-list');
              const expenseApiResult = expenseListResult?.status === 'fulfilled'
                ? (expenseListResult.value as { restricted?: boolean; expenses?: ExpenseOut[] } | undefined)
                : undefined;
              let candidateExpenses: CachedOrApiExpense[] = [];
              if (expenseApiResult && !expenseApiResult.restricted && Array.isArray(expenseApiResult.expenses)) {
                candidateExpenses = expenseApiResult.expenses;
              } else {
                try {
                  const activeSlug = localStorage.getItem('company_slug');
                  const cachedRaw = localStorage.getItem('staffly_expenses_data');
                  if (cachedRaw) {
                    const parsed: unknown = JSON.parse(cachedRaw);
                    if (Array.isArray(parsed)) {
                      candidateExpenses = (parsed as CachedOrApiExpense[]).filter(
                        (item) => !item?.companySlug || !activeSlug || item.companySlug === activeSlug,
                      );
                    }
                  }
                } catch {
                  candidateExpenses = [];
                }
              }

              if (candidateExpenses.length > 0) {
                const coveredExpenseStates = new Set<string>();
                const coveredExpenseIds = new Set<string>();
                mappedBackendExpenses.forEach((n) => {
                  const expId = n.metadata?.expenseId;
                  if (!expId) return;
                  coveredExpenseIds.add(expId);
                  const text = `${n.title} ${n.message}`.toLowerCase();
                  if (text.includes('paid')) coveredExpenseStates.add(`${expId}:paid`);
                  else if (text.includes('approv')) coveredExpenseStates.add(`${expId}:approved`);
                  else if (text.includes('reject')) coveredExpenseStates.add(`${expId}:rejected`);
                  else if (text.includes('submit') || text.includes('new expense') || text.includes('pending')) coveredExpenseStates.add(`${expId}:pending`);
                });

                const employeeNameById = new Map<string, string>();
                adminEmployees.forEach((emp: RawEmployeeRecord) => {
                  const uId = String(emp.user_id || emp.userId || emp.id || '');
                  const name = emp.name || `${emp.first_name || ''} ${emp.last_name || ''}`.trim();
                  if (uId && name) employeeNameById.set(uId, name);
                });

                const readExpenseNotifIds = getStoredReadExpenseNotificationIds(currentUserId);
                const isExpenseApprover = canApproveOrRejectExpense(normUserRole);

                candidateExpenses.forEach((exp) => {
                  const rawExpId = exp.expense_id ?? exp.id;
                  if (rawExpId === undefined || rawExpId === null) return;
                  const expIdStr = String(rawExpId);
                  const statusLower = String(exp.status || 'pending').toLowerCase();
                  const paymentStatusLower = String(exp.payment_status || '').toLowerCase();
                  const isOwnedByCurrentUser = isExpenseOwnedByUser(exp, user);
                  const requesterRaw = exp.user_id ?? exp.created_by ?? exp.submitted_by ?? exp.userId ?? exp.submittedBy?.id;
                  const requesterIdStr = requesterRaw !== undefined && requesterRaw !== null ? String(requesterRaw) : undefined;
                  const requesterName =
                    exp.employee_name ||
                    exp.user_name ||
                    (typeof exp.employee === 'string' ? exp.employee : undefined) ||
                    exp.submittedBy?.name ||
                    (requesterIdStr ? employeeNameById.get(requesterIdStr) : undefined) ||
                    'Staff Member';
                  const categoryLabel = getCategoryLabel(exp.category || '') || 'Expenses';
                  const formattedAmount = Number(exp.amount || 0).toLocaleString('en-IN');

                  // 1. Approvers (Admin & HR) receive pending expense submissions from other team members
                  // Note: HR expense submissions go directly to Admin and must not appear in HR's approval notifications.
                  const expRequesterRoleRaw = exp.employee_role || exp.role || exp.submittedBy?.role;
                  const expRequesterRole = expRequesterRoleRaw ? normalizeRole(String(expRequesterRoleRaw)) : '';
                  if (isExpenseApprover && statusLower === 'pending' && !isOwnedByCurrentUser) {
                    if (normUserRole === 'hr' && (expRequesterRole === 'hr' || expRequesterRole === 'admin')) {
                      return;
                    }
                    if (coveredExpenseStates.has(`${expIdStr}:pending`) || coveredExpenseIds.has(expIdStr)) return;
                    const notifId = `expense-req-${expIdStr}`;
                    supplementedExpenseNotifications.push({
                      id: notifId,
                      userId: requesterIdStr || currentUserId,
                      title: 'New Expense Request Submitted',
                      message: `${requesterName} submitted an expense request of ₹${formattedAmount} for ${categoryLabel}.`,
                      type: 'expenses',
                      read: readExpenseNotifIds.has(notifId),
                      createdAt: resolveNotificationTimestamp(exp.created_at, exp.createdAt, exp.expense_date),
                      actionUrl: getExpenseNavigationUrl(normUserRole, expIdStr, { tab: 'approval' }),
                      metadata: {
                        expenseId: expIdStr,
                        requesterId: requesterIdStr,
                        requesterName,
                      },
                    });
                    return;
                  }

                  // 2. All roles (Admin, HR, Manager, Team Lead, Employee) receive status updates on their own expenses
                  if (isOwnedByCurrentUser) {
                    let decisionState: 'paid' | 'approved' | 'rejected' | null = null;
                    if (paymentStatusLower === 'paid' || statusLower === 'closed') {
                      decisionState = 'paid';
                    } else if (statusLower === 'approved') {
                      decisionState = 'approved';
                    } else if (statusLower === 'rejected') {
                      decisionState = 'rejected';
                    }

                    if (!decisionState) return;
                    if (coveredExpenseStates.has(`${expIdStr}:${decisionState}`) || (decisionState !== 'paid' && coveredExpenseIds.has(expIdStr))) {
                      return;
                    }

                    const notifId = `expense-status-${expIdStr}-${decisionState}`;
                    const title =
                      decisionState === 'paid'
                        ? 'Expense Reimbursement Paid'
                        : decisionState === 'approved'
                          ? 'Expense Request Approved'
                          : 'Expense Request Rejected';
                    const reasonText = exp.rejection_reason ? String(exp.rejection_reason).trim() : '';
                    const message =
                      decisionState === 'paid'
                        ? `Your expense request of ₹${formattedAmount} for ${categoryLabel} has been marked as paid.`
                        : decisionState === 'approved'
                          ? `Your expense request of ₹${formattedAmount} for ${categoryLabel} has been approved.`
                          : `Your expense request of ₹${formattedAmount} for ${categoryLabel} was rejected${reasonText ? `: ${reasonText}` : '.'}`;

                    supplementedExpenseNotifications.push({
                      id: notifId,
                      userId: currentUserId,
                      title,
                      message,
                      type: 'expenses',
                      read: readExpenseNotifIds.has(notifId),
                      createdAt: resolveNotificationTimestamp(exp.closed_at, exp.approved_at, exp.updated_at, exp.created_at, exp.createdAt),
                      actionUrl: getExpenseNavigationUrl(normUserRole, expIdStr),
                      metadata: {
                        expenseId: expIdStr,
                        requesterId: requesterIdStr,
                        requesterName,
                      },
                    });
                  }
                });
              }

              const mappedHiringNotifications = stillHiringAuthorized
                ? allFetchedHiring.map(n => mapBackendHiringNotification(n, userRole, currentUserId))
                : [];

              const rawCombinedBackendNotifications: Notification[] = [
                ...allFetchedTasks.map(n => mapBackendTaskNotification(n, userRole, currentUserId)),
                ...allFetchedLeaves.map(n => mapBackendLeaveNotification(n, userRole, currentUserId)),
                ...allFetchedShifts.map(n => mapBackendShiftNotification(n, userRole, currentUserId)),
                ...mappedBackendWfh,
                ...supplementedAdminWfh,
                ...allFetchedMeetings.map(n => mapBackendMeetingNotification(n, userRole, currentUserId)),
                ...allFetchedSalary.map(n => mapBackendSalaryNotification(n, userRole, currentUserId)),
                ...allFetchedProjects.map(n => mapBackendProjectNotification(n, userRole, currentUserId)),
                ...allFetchedChats.map(n => mapBackendChatNotification(n, userRole, currentUserId)),
                ...allFetchedAttendance.map(n => mapBackendAttendanceNotification(n, userRole, currentUserId)),
                ...mappedHiringNotifications,
                ...mappedBackendExpenses,
                ...supplementedExpenseNotifications,
              ].filter((n): n is Notification => n !== null);

              const backendNotifications = stillHiringAuthorized
                ? filterAccessibleNotifications(rawCombinedBackendNotifications, activeUserRef.current, { companySlug: currentSlug })
                : rawCombinedBackendNotifications.filter((n) => !isHiringNotificationLike(n));

              const dismissedKey = `dismissed_notifications_${user.id}`;
              const dismissedIds = new Set<string>(JSON.parse(localStorage.getItem(dismissedKey) || '[]') as string[]);

              const filteredBackendNotifications = backendNotifications.filter((n) => {
                if (salaryDeniedByBackend && n.type === 'salary') return false;
                if (dismissedIds.has(n.id)) return false;
                if (n.backendId && (dismissedIds.has(`${n.type}:${n.backendId}`) || dismissedIds.has(String(n.backendId)))) {
                  return false;
                }
                return true;
              });

              const listSalaryUnreadCount = filteredBackendNotifications.filter((n) => {
                if (n.type !== 'salary') return false;
                if (n.read) return false;
                if (inFlightReadIdsRef.current.has(n.id)) return false;
                const confirmedSeq = confirmedReadMutationSeqRef.current.get(n.id);
                if (confirmedSeq !== undefined && confirmedSeq > fetchStartMutationSeq) {
                  return false;
                }
                return true;
              }).length;
              const reconciledSalaryUnread = salaryDeniedByBackend
                ? 0
                : reconcileSalaryUnreadCount(listSalaryUnreadCount, backendSalaryUnreadCount);
              setSalaryExtraUnreadCount(Math.max(0, reconciledSalaryUnread - listSalaryUnreadCount));

              setNotifications((prev) => {
                const coveredExpenseIds = new Set(
                  filteredBackendNotifications
                    .filter(n => n.type === 'expenses' && n.metadata?.expenseId)
                    .map(n => String(n.metadata!.expenseId))
                );
                const accessiblePrev = prev.filter(
                  (n) =>
                    (!isHiringNotificationLike(n) || stillHiringAuthorized) &&
                    (!salaryDeniedByBackend || n.type !== 'salary'),
                );
                const localOnly = accessiblePrev.filter((n) => {
                  if (n.backendId || isClientPersistedNotificationId(n.id)) return false;
                  if (n.type === 'expenses' && n.metadata?.expenseId && coveredExpenseIds.has(String(n.metadata.expenseId))) {
                    return false;
                  }
                  return true;
                });
                const previousTimestampById = new Map<string, string>();
                prev.forEach((n) => {
                  if (n.id && n.createdAt) {
                    previousTimestampById.set(n.id, n.createdAt);
                  }
                });

                const combined = [...filteredBackendNotifications, ...localOnly];
                const uniqueById = new Map<string, Notification>();
                combined.forEach((n) => {
                  if (!uniqueById.has(n.id)) {
                    const preservedCreatedAt = n.createdAt || previousTimestampById.get(n.id) || '';
                    uniqueById.set(n.id, preservedCreatedAt === n.createdAt ? n : { ...n, createdAt: preservedCreatedAt });
                  }
                });

        // Reconcile against in-flight or post-fetch-start confirmed markAsRead mutations
        const reconciledNotifications = Array.from(uniqueById.values()).map((n) => {
          if (inFlightReadIdsRef.current.has(n.id)) {
            return n.read ? n : { ...n, read: true };
          }
          const confirmedSeq = confirmedReadMutationSeqRef.current.get(n.id);
          if (confirmedSeq !== undefined) {
            if (n.read) {
              confirmedReadMutationSeqRef.current.delete(n.id);
              return n;
            }
            if (confirmedSeq > fetchStartMutationSeq) {
              // Fetch started before this notification was marked read; preserve confirmed read state
              return { ...n, read: true };
            }
            confirmedReadMutationSeqRef.current.delete(n.id);
          }
          return n;
        });

        const sortedNotifications = reconciledNotifications.sort(
          (a, b) => parseBackendTimestampMs(b.createdAt) - parseBackendTimestampMs(a.createdAt)
        );

              const currentUnreadCount = sortedNotifications.filter(n => !n.read).length;

              if (previousUnreadCountRef.current === -1) {
                // ── First load: establish baseline, never play sound ──
                previousUnreadCountRef.current = currentUnreadCount;
                // Seed seenIds so we don't re-fire on next poll
                sortedNotifications.forEach(n => seenNotificationIdsRef.current.add(n.id));
              } else {
                // ── Subsequent fetches: detect truly new notifications ──
                const newOnes = sortedNotifications.filter(
                  n => !n.read && !seenNotificationIdsRef.current.has(n.id)
                );
                const notifyableNewOnes = newOnes.filter(n => !isSelfGeneratedNotification(n, currentUserId));
                if (notifyableNewOnes.length > 0) {
                  // Play chime once regardless of how many new notifications arrived
                  playNotificationChime();
                  // Fire native desktop notification for each new non-self notification
                  notifyableNewOnes.forEach(n => {
                    const target = getNotificationNavigationTarget(n, userRole);
                    const tag = n.type === 'chat' && n.metadata?.msgId
                      ? `staffly-chat-msg-${n.metadata.msgId}`
                      : `staffly-${n.id}`;
                    const desktopBody = n.type === 'salary'
                      ? sanitizeSalaryDesktopNotificationBody(n.title, n.message)
                      : n.message;
                    sendDesktopNotification(n.title, {
                      body: desktopBody,
                      tag,
                      url: target.url,
                      state: target.state,
                      notificationId: n.id,
                      type: n.type,
                    });
                  });
                }
                // Mark all new/unseen IDs as seen to prevent duplicate sounds or alerts
                sortedNotifications.forEach(n => seenNotificationIdsRef.current.add(n.id));
                previousUnreadCountRef.current = currentUnreadCount;
              }

              return sortedNotifications;
            });

        if (retryTimeoutRef.current) {
          window.clearTimeout(retryTimeoutRef.current);
          retryTimeoutRef.current = null;
        }
      } catch (error) {
        if (error instanceof Error && error.name !== 'AbortError') {
          setError('Failed to load notifications');
          if (!retryTimeoutRef.current) {
            retryTimeoutRef.current = window.setTimeout(() => {
              retryTimeoutRef.current = null;
              fetchBackendNotifications();
            }, RETRY_DELAY_MS);
          }
        }
      } finally {
        isFetchingRef.current = false;
        if (isManualRefresh) setIsLoading(false);
      }
    }, [user, mapBackendTaskNotification, mapBackendLeaveNotification, mapBackendShiftNotification, mapBackendWFHNotification, mapBackendMeetingNotification, mapBackendSalaryNotification, mapBackendProjectNotification, mapBackendChatNotification, mapBackendAttendanceNotification, mapBackendHiringNotification, mapBackendExpenseNotification, stopPolling, sendDesktopNotification]);

    useEffect(() => {
      const handleScopeChanged = () => {
        setScopeRevision((rev) => rev + 1);
      };
      const handleStorage = (event: StorageEvent) => {
        if (
          !event.key ||
          ['company_slug', 'companyId', 'branchId', 'token', 'userId', 'user'].includes(event.key)
        ) {
          setScopeRevision((rev) => rev + 1);
        }
      };

      window.addEventListener(STAFFLY_SCOPE_CHANGED_EVENT, handleScopeChanged);
      window.addEventListener('storage', handleStorage);
      return () => {
        window.removeEventListener(STAFFLY_SCOPE_CHANGED_EVENT, handleScopeChanged);
        window.removeEventListener('storage', handleStorage);
      };
    }, []);

    useEffect(() => {
      if (!user) {
        stopPolling();
        fetchGenerationRef.current += 1;
        previousScopeKeyRef.current = '';
        initialFetchDoneRef.current = false;
        isFetchingRef.current = false;
        lastFetchRef.current = 0;
        // Reset sound-gate & endpoint health state on logout
        previousUnreadCountRef.current = -1;
        seenNotificationIdsRef.current = new Set();
        readMutationCounterRef.current = 0;
        inFlightReadIdsRef.current.clear();
        confirmedReadMutationSeqRef.current.clear();
        endpointPollHealthRef.current.clear();
        endpointHealthScopeRef.current = '';
        setSalaryExtraUnreadCount(0);
        setNotifications([]);
        apiService.clearEmployeeLookupCache();
        return;
      }

      const prevScope = previousScopeKeyRef.current;
      const scopeChanged = Boolean(prevScope && prevScope !== activeScopeKey);
      if (scopeChanged) {
        const [prevSlug, prevCompId, prevBranchId, prevUid] = prevScope.split(':');
        const [nextSlug, nextCompId, nextBranchId, nextUid] = activeScopeKey.split(':');
        const tenantOrUserChanged =
          prevSlug !== nextSlug ||
          prevCompId !== nextCompId ||
          prevBranchId !== nextBranchId ||
          prevUid !== nextUid;

        fetchGenerationRef.current += 1;
        if (abortControllerRef.current) {
          abortControllerRef.current.abort();
        }
        if (retryTimeoutRef.current) {
          window.clearTimeout(retryTimeoutRef.current);
          retryTimeoutRef.current = null;
        }
        isFetchingRef.current = false;
        lastFetchRef.current = 0;
        endpointPollHealthRef.current.clear();

        if (tenantOrUserChanged) {
          previousUnreadCountRef.current = -1;
          seenNotificationIdsRef.current = new Set();
          inFlightReadIdsRef.current.clear();
          confirmedReadMutationSeqRef.current.clear();
          setSalaryExtraUnreadCount(0);
          setNotifications([]);
        } else {
          // Same user/tenant but role changed: purge inaccessible Hiring notifications immediately
          const nextCanAccessHiring = canAccessHiringNotifications(user);
          if (!nextCanAccessHiring) {
            setNotifications((prev) => {
              const filtered = filterAccessibleNotifications(prev, user);
              previousUnreadCountRef.current = filtered.filter((n) => !n.read).length;
              return filtered;
            });
          }
        }
      }

      previousScopeKeyRef.current = activeScopeKey;

      if (!initialFetchDoneRef.current || scopeChanged) {
        initialFetchDoneRef.current = true;
        fetchBackendNotifications(false, true);
      }

      // Keep background polling active so desktop notifications fire when minimized or in another app
      if (pollIntervalRef.current) {
        window.clearInterval(pollIntervalRef.current);
      }
      pollIntervalRef.current = window.setInterval(() => {
        fetchBackendNotifications(false);
      }, FETCH_INTERVAL_MS);

      const handleVisibilityChange = () => {
        if (document.visibilityState === 'visible') {
          fetchBackendNotifications(false);
        }
      };

      const handleFocus = () => {
        fetchBackendNotifications(false);
      };

      const handleOnline = () => {
        endpointPollHealthRef.current.forEach((health, key) => {
          if (health.blockedStatus !== 403 && health.blockedStatus !== 404) {
            endpointPollHealthRef.current.delete(key);
          }
        });
        fetchBackendNotifications(false, true);
      };

      const handleWfhUpdated = () => {
        fetchBackendNotifications(false, true);
      };
      const handleExpensesUpdated = () => {
        fetchBackendNotifications(false, true);
      };

      document.addEventListener('visibilitychange', handleVisibilityChange);
      window.addEventListener('focus', handleFocus);
      window.addEventListener('online', handleOnline);
      window.addEventListener('staffly_wfh_updated', handleWfhUpdated);
      window.addEventListener('staffly_expenses_updated', handleExpensesUpdated);
      return () => {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
        window.removeEventListener('focus', handleFocus);
        window.removeEventListener('online', handleOnline);
        window.removeEventListener('staffly_wfh_updated', handleWfhUpdated);
        window.removeEventListener('staffly_expenses_updated', handleExpensesUpdated);
        stopPolling();
        if (abortControllerRef.current) abortControllerRef.current.abort();
      };
    }, [activeScopeKey, fetchBackendNotifications, stopPolling, user]);

          const addNotification = useCallback((notification: Omit<Notification, 'id' | 'userId' | 'createdAt' | 'read'>) => {
            if (!user || !areNotificationsEnabled()) return;

            if (isHiringNotificationLike(notification) && !canAccessHiringNotifications(user)) {
              return;
            }

            // Self-filter logic: never notify about actions performed by the current user
            if (notification.metadata?.senderId && String(notification.metadata.senderId) === String(user.id)) {
              return;
            }
            if ((notification.type === 'task' || notification.type === 'leave' || notification.type === 'wfh' || notification.type === 'expenses') && notification.metadata?.requesterId) {
              if (String(notification.metadata.requesterId) === String(user.id)) return;
            }

            const normalizedType = isExpenseNotificationLike(notification)
              ? 'expenses'
              : isWFHNotificationLike(notification)
                ? 'wfh'
                : notification.type;
            const newNotification: Notification = {
              ...notification,
              type: normalizedType,
              id: Date.now().toString(),
              userId: user.id,
              read: false,
              createdAt: toISTDateTimeISO(getSyncedNowDate()),
            };

            const isDuplicate =
              normalizedType === 'expenses' &&
              Boolean(newNotification.metadata?.expenseId) &&
              notificationsRef.current.some(
                (n) =>
                  n.type === 'expenses' &&
                  n.metadata?.expenseId === newNotification.metadata?.expenseId &&
                  n.title === newNotification.title
              );

            if (isDuplicate) return;

            setNotifications(prev => {
              // Guard inside state updater against concurrent duplicate additions
              if (
                normalizedType === 'expenses' &&
                newNotification.metadata?.expenseId &&
                prev.some(
                  (n) =>
                    n.type === 'expenses' &&
                    n.metadata?.expenseId === newNotification.metadata?.expenseId &&
                    n.title === newNotification.title
                )
              ) {
                return prev;
              }
              return [newNotification, ...prev];
            });

            // Play sound & desktop notification for programmatic additions
            playNotificationChime();
            const target = getNotificationNavigationTarget(newNotification, user.role);
            const desktopBody = newNotification.type === 'salary'
              ? sanitizeSalaryDesktopNotificationBody(notification.title, notification.message)
              : notification.message;
            sendDesktopNotification(notification.title, {
              body: desktopBody,
              tag: `staffly-${newNotification.id}`,
              url: target.url,
              state: target.state,
              notificationId: newNotification.id,
              type: newNotification.type,
            });

        // Track as seen to avoid duplicate sound on next fetch
        seenNotificationIdsRef.current.add(newNotification.id);
      }, [sendDesktopNotification, user]);

        const markAsRead = useCallback(async (notificationId: string) => {
          const target = notificationsRef.current.find(n => n.id === notificationId);
          if (!target || target.read || inFlightReadIdsRef.current.has(notificationId)) return;

          if (!user) {
            return;
          }

          if (isHiringNotificationLike(target) && !canAccessHiringNotifications(user)) {
            setNotifications(prev => prev.filter(n => !isHiringNotificationLike(n)));
            return;
          }

          if (!canMarkNotificationAsReadForUser(target, user)) {
            return;
          }

          const callScopeKey = activeScopeKeyRef.current;
          const mutationSeq = ++readMutationCounterRef.current;
          inFlightReadIdsRef.current.add(notificationId);
          setNotifications((prev) => prev.map(n => n.id === notificationId ? { ...n, read: true } : n));

          if (target.id.startsWith('wfh-request-')) {
            const readSet = getStoredReadWfhRequestIds(String(user.id));
            readSet.add(target.id);
            saveStoredReadWfhRequestIds(String(user.id), readSet);
            inFlightReadIdsRef.current.delete(notificationId);
            confirmedReadMutationSeqRef.current.set(notificationId, mutationSeq);
            return;
          }

          if (target.id.startsWith('expense-req-') || target.id.startsWith('expense-status-')) {
            const readSet = getStoredReadExpenseNotificationIds(String(user.id));
            readSet.add(target.id);
            saveStoredReadExpenseNotificationIds(String(user.id), readSet);
            inFlightReadIdsRef.current.delete(notificationId);
            confirmedReadMutationSeqRef.current.set(notificationId, mutationSeq);
            return;
          }

          if (!target.backendId || !target.type) {
            inFlightReadIdsRef.current.delete(notificationId);
            confirmedReadMutationSeqRef.current.set(notificationId, mutationSeq);
            return;
          }

        try {
          await apiService.markNotificationAsRead(target.type, target.backendId);
          if (activeScopeKeyRef.current !== callScopeKey) {
            return;
          }
          confirmedReadMutationSeqRef.current.set(notificationId, mutationSeq);
        } catch (error) {
          console.error('Failed to mark notification as read', error);
          if (activeScopeKeyRef.current !== callScopeKey) {
            return;
          }
          confirmedReadMutationSeqRef.current.delete(notificationId);
          setNotifications(prev => prev.map(n => n.id === notificationId ? { ...n, read: false } : n));
          toast({
            title: 'Unable to mark notification as read',
            description: 'The notification could not be marked as read. Please try again.',
            variant: 'destructive',
          });
        } finally {
          inFlightReadIdsRef.current.delete(notificationId);
        }
      }, [user]);

        const markAllAsRead = useCallback(async () => {
          const toMark: { clientId: string; type: string; id: number | string }[] = [];
          const clientOnlyIds: string[] = [];
          const wfhRequestIdsToPersist: string[] = [];
          const expenseNotifIdsToPersist: string[] = [];
          let hasUnauthorizedHiring = false;

              notificationsRef.current.forEach(n => {
                if (!n.read) {
                  if (isHiringNotificationLike(n) && !canMarkNotificationAsReadForUser(n, user)) {
                    hasUnauthorizedHiring = true;
                    return;
                  }
                  if (n.id.startsWith('wfh-request-')) {
                    wfhRequestIdsToPersist.push(n.id);
                    clientOnlyIds.push(n.id);
                  } else if (n.id.startsWith('expense-req-') || n.id.startsWith('expense-status-')) {
                    expenseNotifIdsToPersist.push(n.id);
                    clientOnlyIds.push(n.id);
                  } else if (n.backendId && n.type && !inFlightReadIdsRef.current.has(n.id)) {
                    toMark.push({ clientId: n.id, type: n.type, id: n.backendId });
                  } else if (!n.backendId) {
                    clientOnlyIds.push(n.id);
                  }
            }
          });

          if (hasUnauthorizedHiring) {
            setNotifications(prev => prev.filter(n => !isHiringNotificationLike(n) || canAccessHiringNotifications(user)));
          }

          const allTargetIds = [
            ...clientOnlyIds,
            ...toMark.map((item) => item.clientId),
          ];
          if (allTargetIds.length === 0) return;

          const callScopeKey = activeScopeKeyRef.current;
          const mutationSeq = ++readMutationCounterRef.current;
          allTargetIds.forEach((id) => inFlightReadIdsRef.current.add(id));
          setNotifications(prev =>
            prev.map(n =>
              !n.read && canMarkNotificationAsReadForUser(n, user) ? { ...n, read: true } : n,
            ),
          );

          if (!user) {
            allTargetIds.forEach((id) => inFlightReadIdsRef.current.delete(id));
            return;
          }

          if (wfhRequestIdsToPersist.length > 0) {
            const readSet = getStoredReadWfhRequestIds(String(user.id));
            wfhRequestIdsToPersist.forEach(id => readSet.add(id));
            saveStoredReadWfhRequestIds(String(user.id), readSet);
          }

          if (expenseNotifIdsToPersist.length > 0) {
            const readSet = getStoredReadExpenseNotificationIds(String(user.id));
            expenseNotifIdsToPersist.forEach(id => readSet.add(id));
            saveStoredReadExpenseNotificationIds(String(user.id), readSet);
          }

          clientOnlyIds.forEach((id) => {
            inFlightReadIdsRef.current.delete(id);
            confirmedReadMutationSeqRef.current.set(id, mutationSeq);
          });

          if (toMark.length === 0) return;

            try {
              const MARK_ALL_BATCH_SIZE = 4;
              const settled: PromiseSettledResult<unknown>[] = [];
              for (let i = 0; i < toMark.length; i += MARK_ALL_BATCH_SIZE) {
                const batch = toMark.slice(i, i + MARK_ALL_BATCH_SIZE);
                const batchSettled = await Promise.allSettled(
                  batch.map(item => apiService.markNotificationAsRead(item.type, item.id)),
                );
                settled.push(...batchSettled);
              }

              if (activeScopeKeyRef.current !== callScopeKey) {
                toMark.forEach((item) => inFlightReadIdsRef.current.delete(item.clientId));
                return;
              }

              const failedIds: string[] = [];
              settled.forEach((result, idx) => {
                const clientId = toMark[idx].clientId;
                inFlightReadIdsRef.current.delete(clientId);
                if (result.status === 'fulfilled') {
                  confirmedReadMutationSeqRef.current.set(clientId, mutationSeq);
                } else {
                  confirmedReadMutationSeqRef.current.delete(clientId);
                  failedIds.push(clientId);
                }
              });

              if (failedIds.length > 0) {
                const failedSet = new Set(failedIds);
                setNotifications(prev =>
                  prev.map(n => (failedSet.has(n.id) ? { ...n, read: false } : n)),
                );
                toast({
                  title: 'Some notifications could not be marked as read',
                  description: `${failedIds.length} notification${failedIds.length === 1 ? '' : 's'} remained unread due to a server error.`,
                  variant: 'destructive',
                });
              }
      } catch (error) {
        console.error('Failed to mark all as read', error);
        const revertSet = new Set(toMark.map((item) => item.clientId));
        toMark.forEach((item) => {
          inFlightReadIdsRef.current.delete(item.clientId);
          confirmedReadMutationSeqRef.current.delete(item.clientId);
        });
        if (activeScopeKeyRef.current === callScopeKey) {
          setNotifications(prev => prev.map(n => (revertSet.has(n.id) ? { ...n, read: false } : n)));
          toast({
            title: 'Unable to mark all as read',
            description: 'Please try again.',
            variant: 'destructive',
          });
        }
      }
    }, [user]);

    const clearNotification = useCallback(async (notificationId: string) => {
      const target = notificationsRef.current.find(n => n.id === notificationId);
      setNotifications(prev => prev.filter(n => n.id !== notificationId));

      if (!user || !target) return;

          if (target.backendId || isClientPersistedNotificationId(target.id)) {
            const dismissedKey = `dismissed_notifications_${user.id}`;
            const dismissed = JSON.parse(localStorage.getItem(dismissedKey) || '[]') as string[];
            const dismissToken = target.backendId ? `${target.type}:${target.backendId}` : target.id;
            if (!dismissed.includes(dismissToken)) {
              dismissed.push(dismissToken);
              if (dismissed.length > 1000) dismissed.shift();
              localStorage.setItem(dismissedKey, JSON.stringify(dismissed));
            }
            if (target.backendId && canMarkNotificationAsReadForUser(target, user)) {
              try {
                await apiService.markNotificationAsRead(target.type, target.backendId);
              } catch (e) {
                // ignore
              }
            }
  }
    }, [user]);

  const clearAll = useCallback(() => {
    setSalaryExtraUnreadCount(0);
    setNotifications([]);
    if (user) localStorage.removeItem(`notifications_${user.id}`);
  }, [user]);

  const accessibleNotifications = useMemo(
    () => filterAccessibleNotifications(notifications, user),
    [notifications, user],
  );
  const unreadCount = useMemo(
    () => accessibleNotifications.filter(n => !n.read).length + salaryExtraUnreadCount,
    [accessibleNotifications, salaryExtraUnreadCount],
  );
  const refreshNotifications = useCallback(() => fetchBackendNotifications(true), [fetchBackendNotifications]);

const contextValue = useMemo(() => ({
  notifications: accessibleNotifications,
  unreadCount,
  isLoading,
  error,
  addNotification,
  markAsRead,
  markAllAsRead,
  clearNotification,
  clearAll,
  refreshNotifications,
  unlockAudioContext: unlockAudio,
}), [accessibleNotifications, unreadCount, isLoading, error, addNotification, markAsRead, markAllAsRead, clearNotification, clearAll, refreshNotifications]);

return (
  <NotificationContext.Provider value={contextValue}>
    {children}
  </NotificationContext.Provider>
);
};

export const useNotifications = () => {
  const context = useContext(NotificationContext);
  if (!context) throw new Error('useNotifications must be used within a NotificationProvider');
  return context;
};
