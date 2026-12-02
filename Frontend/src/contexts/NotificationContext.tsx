/* eslint-disable react-refresh/only-export-components */
import React, { createContext, useContext, useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useAuth } from './AuthContext';
import { apiService } from '@/lib/api';
import { playNotificationChime, unlockAudio } from '@/utils/notificationSound';
import { useDesktopNotification } from '@/hooks/useDesktopNotification';
import { getChatNavigationUrl, getExpenseNavigationUrl, getRoleBasePath } from '@/utils/navigation';

// Polling disabled - only fetch on app init/auth
const FETCH_INTERVAL_MS = 0; // Disabled
const POLLING_IDLE_TIMEOUT_MS = 10 * 60_000; // 10 minutes idle timeout
const RETRY_DELAY_MS = 10_000; // Retry after 10 seconds on failure
const MIN_FETCH_INTERVAL_MS = 30_000; // Minimum 30 seconds between fetches (except manual refresh)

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
    meetingId?: string;
    chatId?: string;
    expenseId?: string;
  };
  backendId?: number;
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

type BackendMeetingNotification = {
  notification_id: number;
  user_id: number;
  meeting_id: number;
  notification_type: string;
  title: string;
  message: string;
  is_read: boolean;
  created_at: string;
};

type BackendSalaryNotification = {
  notification_id: number;
  user_id: number;
  notification_type: string;
  title: string;
  message: string;
  is_read: boolean;
  created_at: string;
};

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
  notification_id: number;
  user_id: number;
  attendance_id: number;
  notification_type: string;
  title: string;
  message: string;
  is_read: boolean;
  created_at: string;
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
  notification_id?: number;
  id?: number;
  user_id: number;
  expense_id?: number;
  expenseId?: number;
  requester_id?: number;
  notification_type?: string;
  module?: string;
  category?: string;
  status?: string;
  title: string;
  message: string;
  is_read?: boolean;
  read?: boolean;
  created_at?: string;
  createdAt?: string;
};

const isExpenseNotificationLike = (n: Partial<Notification> & Record<string, any>): boolean => {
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

export const NotificationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pollIntervalRef = useRef<number | null>(null);
  const pollIdleTimeoutRef = useRef<number | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const retryTimeoutRef = useRef<number | null>(null);
  const lastFetchRef = useRef<number>(0);
  // -1 means "baseline not yet established" — avoids sound on initial load
  const previousUnreadCountRef = useRef<number>(-1);
  const isFetchingRef = useRef<boolean>(false);
  const initialFetchDoneRef = useRef<boolean>(false);
  const seenNotificationIdsRef = useRef<Set<string>>(new Set());

  const { sendDesktopNotification } = useDesktopNotification();

  const areNotificationsEnabled = () => {
    const stored = localStorage.getItem('notificationsEnabled');
    return stored === null ? true : stored === 'true';
  };

  useEffect(() => {
    if (!user) {
      setNotifications([]);
      return;
    }

    const stored = localStorage.getItem(`notifications_${user.id}`);
    if (stored) {
      try {
        const parsed: Notification[] = JSON.parse(stored);
        const normalized = Array.isArray(parsed)
          ? parsed.map((n) => (isExpenseNotificationLike(n) ? { ...n, type: 'expenses' as const } : n))
          : [];
        setNotifications(normalized);
      } catch (error) {
        console.error('Failed to parse stored notifications', error);
        localStorage.removeItem(`notifications_${user.id}`);
        setNotifications([]);
      }
    } else {
      setNotifications([]);
    }
  }, [user?.id]);

  useEffect(() => {
    if (!user) return;
    const localNotifications = notifications.filter((notification) => !notification.backendId);
    if (localNotifications.length > 0) {
      localStorage.setItem(`notifications_${user.id}`, JSON.stringify(localNotifications));
    } else {
      localStorage.removeItem(`notifications_${user.id}`);
    }
  }, [notifications, user]);

  // Sound is handled by the notificationSound utility imported above

  const mapBackendTaskNotification = useCallback((notification: BackendTaskNotification, userRole?: string, currentUserId?: string): Notification | null => {
    const notificationUserId = String(notification.user_id);
    const passDetails = notification.pass_details;
    let fromValue: any, toValue: any, noteValue: any;

    if (typeof passDetails === 'string') {
      try {
        const parsed = JSON.parse(passDetails);
        fromValue = parsed.from;
        toValue = parsed.to;
        noteValue = parsed.note;
      } catch (e) {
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
      createdAt: notification.created_at,
      actionUrl: userRole ? `/${userRole}/tasks` : '/tasks',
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

  const mapBackendLeaveNotification = useCallback((notification: any, userRole?: string, currentUserId?: string): Notification | null => {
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
      createdAt: notification.created_at || notification.createdAt || new Date().toISOString(),
      actionUrl: normRole ? `/${normRole}/leaves` : '/leaves',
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
      createdAt: notification.created_at,
      actionUrl: teamRoute,
      metadata: {
        shiftAssignmentId: String(notification.shift_assignment_id),
      },
    };
  }, []);

  const mapBackendWFHNotification = useCallback((notification: any, userRole?: string, currentUserId?: string): Notification | null => {
    if (!notification) return null;
    const normRole = (userRole || '').toLowerCase();
    const isApprover = normRole === 'admin' || normRole === 'superadmin' || normRole === 'hr' || normRole === 'manager' || normRole === 'team_lead' || normRole.includes('admin') || normRole.includes('hr') || normRole.includes('manager') || normRole.includes('lead');
    const notificationUserId = String(notification.user_id ?? '');

    if (!isApprover && currentUserId && notification.user_id && notificationUserId !== currentUserId) {
      return null;
    }

    const id = notification.notification_id ?? notification.id ?? Math.floor(Math.random() * 1000000);
    const wfhId = notification.wfh_id ?? notification.wfhId;
    const isRead = Boolean(notification.is_read ?? notification.read ?? false);

    return {
      id: `backend-wfh-${id}`,
      backendId: typeof id === 'number' ? id : parseInt(String(id), 10) || undefined,
      userId: notificationUserId || (currentUserId || ''),
      title: notification.title || 'Work From Home Request',
      message: notification.message || '',
      type: 'wfh',
      read: isRead,
      createdAt: notification.created_at || notification.createdAt || new Date().toISOString(),
      actionUrl: normRole ? `/${normRole === 'teamlead' ? 'team_lead' : normRole}/attendance?tab=wfh_requests` : '/attendance?tab=wfh_requests',
      metadata: {
        wfhId: wfhId ? String(wfhId) : undefined,
      },
    };
  }, []);

  const mapBackendMeetingNotification = useCallback((notification: BackendMeetingNotification, userRole?: string, currentUserId?: string): Notification | null => {
    const notificationUserId = String(notification.user_id);
    if (currentUserId && notificationUserId !== currentUserId) return null;

    return {
      id: `backend-meeting-${notification.notification_id}`,
      backendId: notification.notification_id,
      userId: notificationUserId,
      title: notification.title,
      message: notification.message,
      type: 'meeting',
      read: notification.is_read,
      createdAt: notification.created_at,
      actionUrl: '/meetings',
      metadata: {
        meetingId: String(notification.meeting_id),
      },
    };
  }, []);

  const mapBackendSalaryNotification = useCallback((notification: BackendSalaryNotification, userRole?: string, currentUserId?: string): Notification | null => {
    const notificationUserId = String(notification.user_id);
    if (currentUserId && notificationUserId !== currentUserId) return null;

    return {
      id: `backend-salary-${notification.notification_id}`,
      backendId: notification.notification_id,
      userId: notificationUserId,
      title: notification.title,
      message: notification.message,
      type: 'salary',
      read: notification.is_read,
      createdAt: notification.created_at,
      actionUrl: '/salary',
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
      createdAt: notification.created_at,
      actionUrl: '/projects',
    };
  }, []);

  const mapBackendChatNotification = useCallback((notification: BackendChatNotification, userRole?: string, currentUserId?: string): Notification | null => {
    const notificationUserId = String(notification.user_id);
    if (currentUserId && notificationUserId !== currentUserId) return null;

    const chatId = notification.chat_id ? String(notification.chat_id) : '';
    const senderId = notification.sender_id ? String(notification.sender_id) : undefined;
    const { url: actionUrl } = getChatNavigationUrl(userRole, chatId, senderId);

    return {
      id: `backend-chat-${notification.notification_id}`,
      backendId: notification.notification_id,
      userId: notificationUserId,
      title: notification.title,
      message: notification.message,
      type: 'chat',
      read: notification.is_read,
      createdAt: notification.created_at,
      actionUrl,
      metadata: {
        chatId: chatId,
        msgId: notification.msg_id ? String(notification.msg_id) : undefined,
        senderId: senderId,
      },
    };
  }, []);

  const mapBackendAttendanceNotification = useCallback((notification: BackendAttendanceNotification, userRole?: string, currentUserId?: string): Notification | null => {
    const notificationUserId = String(notification.user_id);
    if (currentUserId && notificationUserId !== currentUserId) return null;

    const actionUrl = userRole ? `${getRoleBasePath(userRole)}/attendance` : '/attendance';

    return {
      id: `backend-attendance-${notification.notification_id}`,
      backendId: notification.notification_id,
      userId: notificationUserId,
      title: notification.title,
      message: notification.message,
      type: 'attendance',
      read: notification.is_read,
      createdAt: notification.created_at,
      actionUrl,
      metadata: {},
    };
  }, []);

  const mapBackendHiringNotification = useCallback((notification: BackendHiringNotification, userRole?: string, currentUserId?: string): Notification | null => {
    const notificationUserId = String(notification.user_id);
    if (currentUserId && notificationUserId !== currentUserId) return null;

    const actionUrl = userRole ? `${getRoleBasePath(userRole)}/hiring` : '/hiring';

    return {
      id: `backend-hiring-${notification.notification_id}`,
      backendId: notification.notification_id,
      userId: notificationUserId,
      title: notification.title,
      message: notification.message,
      type: 'hiring',
      read: notification.is_read,
      createdAt: notification.created_at,
      actionUrl,
      metadata: {},
    };
  }, []);

  const mapBackendExpenseNotification = useCallback((notification: BackendExpenseNotification, userRole?: string, currentUserId?: string): Notification | null => {
    if (!notification) return null;
    const normRole = (userRole || '').toLowerCase();
    const isAdminApprover = normRole === 'admin' || normRole === 'superadmin';
    const notificationUserId = String(notification.user_id ?? '');

    // For non-admin roles, ensure only notifications belonging to the logged-in user are shown.
    // For Admin approvers, allow notifications returned by the scoped endpoint even if user_id is the requester.
    if (!isAdminApprover && currentUserId && notification.user_id && notificationUserId !== currentUserId) {
      return null;
    }

    const rawId = notification.notification_id ?? notification.id;
    const backendId = typeof rawId === 'number' ? rawId : parseInt(String(rawId ?? ''), 10) || undefined;
    const expenseId = notification.expense_id ?? notification.expenseId;
    const isRead = Boolean(notification.is_read ?? notification.read ?? false);
    const notifType = String(notification.notification_type || notification.status || '').toLowerCase();
    const titleLower = String(notification.title || '').toLowerCase();
    const isPendingSubmission =
      isAdminApprover &&
      (notifType.includes('submit') ||
        notifType.includes('created') ||
        notifType.includes('pending') ||
        titleLower.includes('submitted') ||
        titleLower.includes('new expense'));

    const actionUrl = getExpenseNavigationUrl(
      userRole,
      expenseId,
      isPendingSubmission ? { tab: 'approval' } : undefined
    );

    return {
      id: `backend-expense-${backendId ?? Math.floor(Math.random() * 1000000)}`,
      backendId,
      userId: notificationUserId || (currentUserId || ''),
      title: notification.title || 'Expense Notification',
      message: notification.message || '',
      type: 'expenses',
      read: isRead,
      createdAt: notification.created_at || notification.createdAt || new Date().toISOString(),
      actionUrl,
      metadata: {
        expenseId: expenseId !== undefined && expenseId !== null ? String(expenseId) : undefined,
        requesterId: notification.requester_id !== undefined && notification.requester_id !== null
          ? String(notification.requester_id)
          : undefined,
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

  const fetchBackendNotifications = useCallback(async (isManualRefresh = false) => {
    if (!user) return;
    if (!areNotificationsEnabled()) return;

    if (isFetchingRef.current) return;
    const now = Date.now();
    if (!isManualRefresh && (now - lastFetchRef.current) < MIN_FETCH_INTERVAL_MS) return;

    isFetchingRef.current = true;
    lastFetchRef.current = now;

    if (abortControllerRef.current) abortControllerRef.current.abort();
    abortControllerRef.current = new AbortController();

    if (isManualRefresh) setIsLoading(true);
    setError(null);

    try {
      const unwrap = <T,>(result: PromiseSettledResult<any>): T[] => {
        if (result.status === 'fulfilled' && result.value) {
          const val = result.value;
          if (Array.isArray(val)) return val;
          if (typeof val === 'object' && val !== null) {
            if (Array.isArray(val.notifications)) return val.notifications;
            if (Array.isArray(val.data)) return val.data;
            if (Array.isArray(val.results)) return val.results;
            if (Array.isArray(val.items)) return val.items;
            for (const key of Object.keys(val)) {
              if (Array.isArray(val[key])) return val[key];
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

      // ✅ FIX: Do NOT pass slug to apiService methods.
      // apiService.request() already auto-injects company_slug from localStorage.
      // Passing slug explicitly caused DOUBLE-SLUG in URL:
      //   e.g. baseURL/pvg-pvt-ltd/pvg-pvt-ltd/tasks/notifications → 404 / empty
      // We call with no arguments so the API client injects the slug exactly once.
      const results = await Promise.allSettled([
        apiService.getTaskNotifications(),
        apiService.getLeaveNotifications(),
        apiService.getShiftNotifications(),
        apiService.getWFHNotifications(),
        apiService.getMeetingNotifications(),
        apiService.getSalaryNotifications(),
        apiService.getProjectNotifications(),
        apiService.getChatNotifications(),
        apiService.getAttendanceNotifications(),
        apiService.getHiringNotifications(),
        apiService.getExpenseNotifications(),
      ]);

      // Unpack every fulfilled result independently so a 403 on shifts or salary never blocks leaves or WFH!
      if (results[0].status === 'fulfilled') allFetchedTasks.push(...unwrap<BackendTaskNotification>(results[0]));
      if (results[1].status === 'fulfilled') allFetchedLeaves.push(...unwrap<BackendLeaveNotification>(results[1]));
      if (results[2].status === 'fulfilled') allFetchedShifts.push(...unwrap<BackendShiftNotification>(results[2]));
      if (results[3].status === 'fulfilled') allFetchedWFH.push(...unwrap<BackendWFHNotification>(results[3]));
      if (results[4].status === 'fulfilled') allFetchedMeetings.push(...unwrap<BackendMeetingNotification>(results[4]));
      if (results[5].status === 'fulfilled') allFetchedSalary.push(...unwrap<BackendSalaryNotification>(results[5]));
      if (results[6].status === 'fulfilled') allFetchedProjects.push(...unwrap<BackendProjectNotification>(results[6]));
      if (results[7].status === 'fulfilled') allFetchedChats.push(...unwrap<BackendChatNotification>(results[7]));
      if (results[8].status === 'fulfilled') allFetchedAttendance.push(...unwrap<BackendAttendanceNotification>(results[8]));
      if (results[9].status === 'fulfilled') allFetchedHiring.push(...unwrap<BackendHiringNotification>(results[9]));
      if (results[10].status === 'fulfilled') allFetchedExpenses.push(...unwrap<BackendExpenseNotification>(results[10]));

      // Only stop polling if all endpoints failed with 401 (session is expired)
      const allRejected401 = results.every(r => r.status === 'rejected' && r.reason?.status === 401);
      if (allRejected401) {
        stopPolling();
        return;
      }

      const currentUserId = String(user.id);
      const userRole = (user.role || '').toLowerCase();

      const backendNotifications: Notification[] = [
        ...allFetchedTasks.map(n => mapBackendTaskNotification(n, userRole, currentUserId)),
        ...allFetchedLeaves.map(n => mapBackendLeaveNotification(n, userRole, currentUserId)),
        ...allFetchedShifts.map(n => mapBackendShiftNotification(n, userRole, currentUserId)),
        ...allFetchedWFH.map(n => mapBackendWFHNotification(n, userRole, currentUserId)),
        ...allFetchedMeetings.map(n => mapBackendMeetingNotification(n, userRole, currentUserId)),
        ...allFetchedSalary.map(n => mapBackendSalaryNotification(n, userRole, currentUserId)),
        ...allFetchedProjects.map(n => mapBackendProjectNotification(n, userRole, currentUserId)),
        ...allFetchedChats.map(n => mapBackendChatNotification(n, userRole, currentUserId)),
        ...allFetchedAttendance.map(n => mapBackendAttendanceNotification(n, userRole, currentUserId)),
        ...allFetchedHiring.map(n => mapBackendHiringNotification(n, userRole, currentUserId)),
        ...allFetchedExpenses.map(n => mapBackendExpenseNotification(n, userRole, currentUserId)),
      ].filter((n): n is Notification => n !== null);

      const dismissedKey = `dismissed_notifications_${user.id}`;
      const dismissedIds = new Set<string>(JSON.parse(localStorage.getItem(dismissedKey) || '[]') as string[]);

      const filteredBackendNotifications = backendNotifications.filter((n) => !n.backendId || !dismissedIds.has(String(n.backendId)));

      setNotifications((prev) => {
        const localOnly = prev.filter((n) => !n.backendId);
        const combined = [...filteredBackendNotifications, ...localOnly];
        const uniqueById = new Map<string, Notification>();
        combined.forEach((n) => { if (!uniqueById.has(n.id)) uniqueById.set(n.id, n); });

        const sortedNotifications = Array.from(uniqueById.values()).sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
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
          if (newOnes.length > 0) {
            // Play chime once regardless of how many new notifications arrived
            playNotificationChime();
            // Fire desktop notification for each new one
            newOnes.forEach(n => {
              sendDesktopNotification(n.title, { body: n.message });
            });
            // Mark them as seen to prevent duplicate sounds
            newOnes.forEach(n => seenNotificationIdsRef.current.add(n.id));
          } else {
            // Seed any remaining unseen IDs (e.g. read ones)
            sortedNotifications.forEach(n => seenNotificationIdsRef.current.add(n.id));
          }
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

  const schedulePollingStop = useCallback(() => {
    if (pollIdleTimeoutRef.current) window.clearTimeout(pollIdleTimeoutRef.current);
    pollIdleTimeoutRef.current = window.setTimeout(() => stopPolling(), POLLING_IDLE_TIMEOUT_MS);
  }, [stopPolling]);

  useEffect(() => {
    if (!user) {
      stopPolling();
      initialFetchDoneRef.current = false;
      isFetchingRef.current = false;
      // Reset sound-gate state so next login doesn't re-play for old notifications
      previousUnreadCountRef.current = -1;
      seenNotificationIdsRef.current = new Set();
      return;
    }

    if (!initialFetchDoneRef.current) {
      initialFetchDoneRef.current = true;
      fetchBackendNotifications(true);
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') fetchBackendNotifications(false);
      else stopPolling();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      stopPolling();
      if (abortControllerRef.current) abortControllerRef.current.abort();
    };
  }, [fetchBackendNotifications, stopPolling, user]);

  const addNotification = (notification: Omit<Notification, 'id' | 'userId' | 'createdAt' | 'read'>) => {
    if (!user || !areNotificationsEnabled()) return;

    // Self-filter logic
    if ((notification.type === 'task' || notification.type === 'leave' || notification.type === 'expenses') && notification.metadata?.requesterId) {
      if (String(notification.metadata.requesterId) === String(user.id)) return;
    }

    const normalizedType = isExpenseNotificationLike(notification) ? 'expenses' : notification.type;
    const newNotification: Notification = {
      ...notification,
      type: normalizedType,
      id: Date.now().toString(),
      userId: user.id,
      read: false,
      createdAt: new Date().toISOString(),
    };

    const isDuplicate =
      normalizedType === 'expenses' &&
      Boolean(newNotification.metadata?.expenseId) &&
      notifications.some(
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
    sendDesktopNotification(notification.title, { body: notification.message });

    // Track as seen to avoid duplicate sound on next fetch
    seenNotificationIdsRef.current.add(newNotification.id);
  };

  const markAsRead = useCallback(async (notificationId: string) => {
    let target: Notification | undefined;
    setNotifications((prev) => {
      target = prev.find(n => n.id === notificationId);
      return prev.map(n => n.id === notificationId ? { ...n, read: true } : n);
    });

    if (!user || !target?.backendId || !target.type) return;

    try {
      await apiService.markNotificationAsRead(target.type, target.backendId);
    } catch (error) {
      console.error('Failed to mark notification as read', error);
      setNotifications(prev => prev.map(n => n.id === notificationId ? { ...n, read: false } : n));
    }
  }, [user]);

  const markAllAsRead = useCallback(async () => {
    const toMark: { type: string, id: number }[] = [];
    const idsToRevert: string[] = [];

    setNotifications(prev => prev.map(n => {
      if (!n.read) {
        idsToRevert.push(n.id);
        if (n.backendId) toMark.push({ type: n.type, id: n.backendId });
        return { ...n, read: true };
      }
      return n;
    }));

    if (!user || toMark.length === 0) return;

    try {
      await Promise.allSettled(toMark.map(item => apiService.markNotificationAsRead(item.type, item.id)));
    } catch (error) {
      console.error('Failed to mark all as read', error);
      setNotifications(prev => prev.map(n => idsToRevert.includes(n.id) ? { ...n, read: false } : n));
    }
  }, [user]);

  const clearNotification = useCallback(async (notificationId: string) => {
    let target: Notification | undefined;
    setNotifications(prev => {
      target = prev.find(n => n.id === notificationId);
      return prev.filter(n => n.id !== notificationId);
    });

    if (user && target?.backendId) {
      const dismissedKey = `dismissed_notifications_${user.id}`;
      const dismissed = JSON.parse(localStorage.getItem(dismissedKey) || '[]') as string[];
      if (!dismissed.includes(String(target.backendId))) {
        dismissed.push(String(target.backendId));
        if (dismissed.length > 1000) dismissed.shift();
        localStorage.setItem(dismissedKey, JSON.stringify(dismissed));
      }
      try {
        await apiService.markNotificationAsRead(target.type, target.backendId);
      } catch (e) {
        // ignore
      }
    }
  }, [user]);

  const clearAll = () => {
    setNotifications([]);
    if (user) localStorage.removeItem(`notifications_${user.id}`);
  };

  const unreadCount = notifications.filter(n => !n.read).length;
  const refreshNotifications = useCallback(() => fetchBackendNotifications(true), [fetchBackendNotifications]);

  const contextValue = useMemo(() => ({
    notifications,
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
  }), [notifications, unreadCount, isLoading, error, markAsRead, markAllAsRead, clearNotification, refreshNotifications]);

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
