import { isAuthorizedHiringNotificationRole } from './hiringNotifications';

/**
 * Navigation utility functions for role-based and company-scoped routing.
 * Ensures consistent routing across Admin, HR, Manager, Team Lead, and Employee.
 */

/**
 * Normalizes user roles across the application.
 * E.g., 'teamlead' -> 'team_lead', 'staff' -> 'employee'.
 */
export const normalizeRole = (role?: string | null): string => {
  if (!role) return 'employee';
  const clean = role.toLowerCase().trim();
  if (clean === 'teamlead') return 'team_lead';
  if (clean === 'staff') return 'employee';
  if (clean === 'superadmin') return 'admin';
  return clean;
};

/**
 * Retrieves the currently active company slug.
 * Checks localStorage first, and falls back to window.location pathname inspection.
 */
export const getActiveCompanySlug = (): string | null => {
  try {
    const slug = localStorage.getItem('company_slug');
    if (slug && slug.trim() && slug !== 'null' && slug !== 'undefined') {
      return slug.trim();
    }
  } catch {
    // In case localStorage is inaccessible
  }

  // Fallback: Check if the first path segment is a company slug (not a known role or root page)
  try {
    if (typeof window !== 'undefined' && window.location?.pathname) {
      const parts = window.location.pathname.split('/').filter(Boolean);
      const knownPrefixes = ['admin', 'hr', 'manager', 'team_lead', 'teamlead', 'employee', 'staff', 'login', 'salary', 'profile', 'settings', 'meetings', 'expenses'];
      if (parts.length > 0 && !knownPrefixes.includes(parts[0].toLowerCase())) {
        return parts[0];
      }
    }
  } catch {
    // Ignore fallback errors
  }

  return null;
};

/**
 * Generates the base path for a user's role, preserving company slug if present.
 * E.g., '/pvg-pvt-ltd/hr' or '/hr'.
 */
export const getRoleBasePath = (role?: string | null, customSlug?: string | null): string => {
  const effectiveRole = normalizeRole(role);
  const slug = customSlug !== undefined ? customSlug : getActiveCompanySlug();
  return slug ? `/${slug}/${effectiveRole}` : `/${effectiveRole}`;
};

/**
 * Generates the Chat module URL and route state for any role.
 * - Uses the actual chat ID as the primary path identifier.
 * - Uses senderId as a query-param fallback for individual conversations (survives page refresh).
 */
export const getChatNavigationUrl = (
  role?: string | null,
  chatId?: string | number | null,
  senderId?: string | number | null,
  customSlug?: string | null
): { url: string; state?: { senderId?: string; chatId?: string } } => {
  const base = getRoleBasePath(role, customSlug);
  const cleanChatId = chatId ? String(chatId).trim() : null;
  const cleanSenderId = senderId ? String(senderId).trim() : null;

  // Primary: Actual chat ID in the route path
  if (cleanChatId && cleanChatId !== 'null' && cleanChatId !== 'undefined') {
    return {
      url: `${base}/chat/${cleanChatId}`,
      state: {
        chatId: cleanChatId,
        senderId: cleanSenderId || undefined,
      },
    };
  }

  // Fallback: Individual conversation by senderId (query param persists on refresh)
  if (cleanSenderId && cleanSenderId !== 'null' && cleanSenderId !== 'undefined') {
    return {
      url: `${base}/chat?senderId=${encodeURIComponent(cleanSenderId)}`,
      state: {
        senderId: cleanSenderId,
      },
    };
  }

  // General chat module
  return {
    url: `${base}/chat`,
  };
};

/**
 * Generates the Attendance Management URL with specific tab and optional parameters (e.g. wfhId).
 * Preserves company slug and user role consistently for all roles.
 */
export const getAttendanceNavigationUrl = (
  role?: string | null,
  tab: string = 'wfh_requests',
  params?: Record<string, string | number | undefined | null>,
  customSlug?: string | null
): string => {
  const base = getRoleBasePath(role, customSlug);
  const searchParams = new URLSearchParams();

  if (tab) {
    searchParams.set('tab', tab);
  }

  if (params) {
    Object.entries(params).forEach(([key, val]) => {
      if (val !== undefined && val !== null && String(val).trim()) {
        searchParams.set(key, String(val).trim());
      }
    });
  }

  const query = searchParams.toString();
  return `${base}/attendance${query ? `?${query}` : ''}`;
};

/**
 * Generates the Expenses module URL for any role, preserving company slug and optional query params.
 * Matches App.tsx routes:
 *  - admin / superadmin: /{slug}/expenses
 *  - hr: /{slug}/hr/expenses
 *  - manager: /{slug}/manager/expenses
 *  - team_lead: /{slug}/team_lead/expenses
 *  - employee: /{slug}/employee/expenses
 */
export const getExpenseNavigationUrl = (
  role?: string | null,
  expenseId?: string | number | null,
  params?: Record<string, string | number | undefined | null>,
  customSlug?: string | null
): string => {
  const effectiveRole = normalizeRole(role);
  const slug = customSlug !== undefined ? customSlug : getActiveCompanySlug();
  const prefix = slug ? `/${slug}` : '';

  let path = `${prefix}/employee/expenses`;
  if (effectiveRole === 'admin' || effectiveRole === 'superadmin') {
    path = `${prefix}/expenses`;
  } else if (effectiveRole === 'hr') {
    path = `${prefix}/hr/expenses`;
  } else if (effectiveRole === 'manager') {
    path = `${prefix}/manager/expenses`;
  } else if (effectiveRole === 'team_lead') {
    path = `${prefix}/team_lead/expenses`;
  }

  const searchParams = new URLSearchParams();
  if (expenseId !== undefined && expenseId !== null && String(expenseId).trim() && String(expenseId) !== 'null' && String(expenseId) !== 'undefined') {
    searchParams.set('expenseId', String(expenseId).trim());
  }

  if (params) {
    Object.entries(params).forEach(([key, val]) => {
      if (val !== undefined && val !== null && String(val).trim()) {
        searchParams.set(key, String(val).trim());
      }
    });
  }

  const query = searchParams.toString();
  return `${path}${query ? `?${query}` : ''}`;
};

export interface NotificationNavigationTarget {
  url: string;
  state?: { chatId?: string; senderId?: string };
}

export interface NotificationRouteSource {
  type: string;
  title?: string;
  message?: string;
  actionUrl?: string;
  metadata?: {
    leaveId?: string;
    taskId?: string;
    wfhId?: string;
    attendanceId?: string;
    meetingId?: string;
    projectId?: string;
    notificationType?: string;
    meetingNotificationCategory?: string;
    chatId?: string;
    senderId?: string;
    expenseId?: string;
    salaryId?: string;
    salarySlipId?: string;
    salaryMonth?: number;
    salaryYear?: number;
    employeeId?: string;
  };
  wfh_id?: string | number;
  wfhId?: string | number;
  chat_id?: string | number;
  chatId?: string | number;
  sender_id?: string | number;
  senderId?: string | number;
  expense_id?: string | number;
  expenseId?: string | number;
}

/**
 * Resolves the role-aware target URL (and optional router state) when clicking
 * an in-app or desktop notification across all Staffly modules.
 */
export const getNotificationNavigationTarget = (
  notification: NotificationRouteSource,
  role?: string | null,
  customSlug?: string | null
): NotificationNavigationTarget => {
  const effectiveRole = normalizeRole(role);
  const roleBase = getRoleBasePath(effectiveRole, customSlug);
  const slug = customSlug !== undefined ? customSlug : getActiveCompanySlug();
  const slugPrefix = slug ? `/${slug}` : '';
  const isApprover = ['admin', 'hr', 'manager', 'team_lead'].some((r) => effectiveRole.includes(r));

  if (notification.type === 'leave') {
    const leaveId = notification.metadata?.leaveId;
    const leaveIdParam = leaveId ? `&leaveId=${encodeURIComponent(String(leaveId))}` : '';
    return {
      url: isApprover
        ? `${roleBase}/leaves?tab=approvals${leaveIdParam}`
        : `${roleBase}/leaves?tab=my-leaves${leaveIdParam}`,
    };
  }

  if (notification.type === 'wfh') {
    const wfhId = notification.metadata?.wfhId ?? notification.wfh_id ?? notification.wfhId;
    return {
      url: getAttendanceNavigationUrl(effectiveRole, 'wfh_requests', wfhId ? { wfhId } : undefined, customSlug),
    };
  }

  if (notification.type === 'chat') {
    const chatId = notification.metadata?.chatId ?? notification.chat_id ?? notification.chatId;
    const senderId = notification.metadata?.senderId ?? notification.sender_id ?? notification.senderId;
    return getChatNavigationUrl(effectiveRole, chatId, senderId, customSlug);
  }

  if (notification.type === 'expenses') {
    const expenseId = notification.metadata?.expenseId ?? notification.expense_id ?? notification.expenseId;
    const titleLower = String(notification.title || '').toLowerCase();
    const msgLower = String(notification.message || '').toLowerCase();
    const isExpenseApprover = effectiveRole === 'admin' || effectiveRole === 'hr';
    const isSubmission =
      isExpenseApprover &&
      (titleLower.includes('submitted') || titleLower.includes('new expense') || msgLower.includes('submitted'));
    return {
      url: getExpenseNavigationUrl(
        effectiveRole,
        expenseId,
        isSubmission ? { tab: 'approval' } : undefined,
        customSlug
      ),
    };
  }

  if (notification.type === 'task') {
    const taskId = notification.metadata?.taskId;
    return {
      url: taskId
        ? `${roleBase}/tasks?taskId=${encodeURIComponent(String(taskId))}`
        : `${roleBase}/tasks`,
    };
  }

  if (notification.type === 'project') {
    return { url: `${roleBase}/projects` };
  }

  if (notification.type === 'meeting') {
    const meetingId = notification.metadata?.meetingId;
    const projectId = notification.metadata?.projectId;
    const params = new URLSearchParams();
    if (meetingId && /^\d+$/.test(String(meetingId).trim()) && Number(meetingId) > 0) {
      params.set('meetingId', String(meetingId).trim());
    }
    if (projectId && /^\d+$/.test(String(projectId).trim()) && Number(projectId) > 0) {
      params.set('projectId', String(projectId).trim());
    }
    const query = params.toString();
    return { url: `${slugPrefix}/meetings${query ? `?${query}` : ''}` };
  }

  if (notification.type === 'salary') {
    const base = `${slugPrefix}/salary`;
    const params = new URLSearchParams();
    const year = Number(notification.metadata?.salaryYear);
    const month = Number(notification.metadata?.salaryMonth);
    if (Number.isInteger(year) && year >= 2000 && year <= 2100) {
      params.set('year', String(year));
    }
    if (Number.isInteger(month) && month >= 1 && month <= 12) {
      params.set('month', String(month));
    }
    const slipId = notification.metadata?.salarySlipId;
    if (slipId && String(slipId).trim()) {
      params.set('slipId', String(slipId).trim());
    }
    const query = params.toString();
    return { url: query ? `${base}?${query}` : base };
  }

  if (notification.type === 'attendance') {
    return { url: `${roleBase}/attendance` };
  }

  if (notification.type === 'hiring') {
    return {
      url: isAuthorizedHiringNotificationRole(role)
        ? `${roleBase}/hiring`
        : roleBase,
    };
  }

  if (notification.type === 'shift') {
    if (effectiveRole === 'manager') {
      return { url: `${roleBase}/shift-schedule` };
    }
    return { url: `${roleBase}/team` };
  }

  if (notification.actionUrl) {
    return { url: notification.actionUrl };
  }

  return { url: roleBase };
};

