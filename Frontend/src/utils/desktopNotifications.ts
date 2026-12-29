import type { NotificationNavigationTarget } from './navigation';

export const NOTIFICATIONS_ENABLED_KEY = 'notificationsEnabled';
export const DESKTOP_NOTIFICATIONS_ENABLED_KEY = 'desktopNotificationsEnabled';
export const DESKTOP_PERMISSION_PROMPTED_KEY = 'desktopNotificationPrompted';
export const DESKTOP_DEDUP_STORAGE_KEY = 'staffly_desktop_notification_dedup';
export const DESKTOP_PREF_CHANGED_EVENT = 'staffly_desktop_notification_pref_changed';
export const DESKTOP_NOTIFICATION_NAVIGATE_EVENT = 'staffly_desktop_notification_navigate';

const DEDUP_WINDOW_MS = 60_000;
const MAX_DEDUP_ENTRIES = 60;
const recentMemoryTags = new Map<string, number>();

let swRegistrationPromise: Promise<ServiceWorkerRegistration | null> | null = null;
let cachedSwRegistration: ServiceWorkerRegistration | null = null;

export interface DesktopNotificationPayload {
  title: string;
  body?: string;
  tag?: string;
  url?: string;
  state?: NotificationNavigationTarget['state'];
  notificationId?: string;
  type?: string;
  userId?: string;
  companySlug?: string;
  /** Bypasses visibility/focus and deduplication checks (used for Settings "Test Notification"). */
  force?: boolean;
}

export interface NotificationNavigateDetail {
  url?: string;
  state?: NotificationNavigationTarget['state'];
  notificationId?: string;
  type?: string;
  userId?: string;
  companySlug?: string;
}

export function isNotificationClickInScope(
  detail: NotificationNavigateDetail | undefined,
  currentUserId?: string | number | null,
  currentCompanySlug?: string | null,
): boolean {
  if (!detail) return false;
  if (detail.userId && currentUserId && String(detail.userId) !== String(currentUserId)) {
    return false;
  }
  if (
    detail.companySlug &&
    currentCompanySlug &&
    detail.companySlug.trim().toLowerCase() !== currentCompanySlug.trim().toLowerCase()
  ) {
    return false;
  }
  return true;
}

export function isDesktopNotificationsSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getDesktopNotificationPermission(): NotificationPermission | 'unsupported' {
  if (!isDesktopNotificationsSupported()) return 'unsupported';
  return Notification.permission;
}

export function areAppNotificationsEnabled(): boolean {
  try {
    const stored = localStorage.getItem(NOTIFICATIONS_ENABLED_KEY);
    return stored === null ? true : stored === 'true';
  } catch {
    return true;
  }
}

export function isDesktopNotificationsEnabled(): boolean {
  if (!areAppNotificationsEnabled()) return false;
  try {
    const stored = localStorage.getItem(DESKTOP_NOTIFICATIONS_ENABLED_KEY);
    return stored === null ? true : stored === 'true';
  } catch {
    return true;
  }
}

export function setDesktopNotificationsEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(DESKTOP_NOTIFICATIONS_ENABLED_KEY, String(enabled));
    window.dispatchEvent(new CustomEvent(DESKTOP_PREF_CHANGED_EVENT, { detail: { enabled } }));
  } catch {
    // Ignore storage unavailability
  }
}

export function wasDesktopPermissionPrompted(): boolean {
  try {
    return localStorage.getItem(DESKTOP_PERMISSION_PROMPTED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function markDesktopPermissionPrompted(): void {
  try {
    localStorage.setItem(DESKTOP_PERMISSION_PROMPTED_KEY, 'true');
  } catch {
    // Ignore storage unavailability
  }
}

/**
 * Registers the Staffly Service Worker (`/sw.js`) once so background tabs and
 * minimized browser windows can display native OS notifications reliably.
 */
export async function registerDesktopServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }

  if (cachedSwRegistration) {
    return cachedSwRegistration;
  }

  if (!swRegistrationPromise) {
    swRegistrationPromise = navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((reg) => {
        cachedSwRegistration = reg;
        return reg;
      })
      .catch((error) => {
        swRegistrationPromise = null;
        if (import.meta.env.DEV) {
          console.warn('[desktopNotifications] Service Worker registration failed:', error);
        }
        return null;
      });
  }

  return swRegistrationPromise;
}

/**
 * Requests browser Notification permission safely without nagging repeatedly.
 * Set `force: true` when triggered explicitly from a Settings toggle or Allow button.
 */
export async function requestDesktopNotificationPermission(
  options?: { force?: boolean }
): Promise<NotificationPermission | 'unsupported'> {
  if (!isDesktopNotificationsSupported()) return 'unsupported';

  const current = Notification.permission;
  if (current === 'granted') {
    await registerDesktopServiceWorker();
    window.dispatchEvent(new CustomEvent(DESKTOP_PREF_CHANGED_EVENT));
    return 'granted';
  }

  if (current === 'denied') {
    window.dispatchEvent(new CustomEvent(DESKTOP_PREF_CHANGED_EVENT));
    return 'denied';
  }

  if (!options?.force && wasDesktopPermissionPrompted()) {
    return current;
  }

  markDesktopPermissionPrompted();
  try {
    const result = await Notification.requestPermission();
    if (result === 'granted') {
      await registerDesktopServiceWorker();
    }
    window.dispatchEvent(new CustomEvent(DESKTOP_PREF_CHANGED_EVENT));
    return result;
  } catch {
    return Notification.permission;
  }
}

/**
 * Returns true when desktop OS alerts should fire:
 * - Tab is hidden (`document.hidden`), OR
 * - Visibility is not visible, OR
 * - The browser window does not currently have focus (user working in another app like VS Code / Excel).
 */
export function isAppInBackgroundOrUnfocused(): boolean {
  if (typeof document === 'undefined') return false;
  return (
    document.hidden ||
    document.visibilityState !== 'visible' ||
    !document.hasFocus()
  );
}

/**
 * Deduplicates desktop notifications within `DEDUP_WINDOW_MS` across both the current
 * window memory and `localStorage` (prevents double notifications across open tabs).
 */
function claimNotificationTag(tag?: string): boolean {
  if (!tag) return true;

  const now = Date.now();
  const memTs = recentMemoryTags.get(tag);
  if (memTs && now - memTs < DEDUP_WINDOW_MS) {
    return false;
  }

  try {
    const raw = localStorage.getItem(DESKTOP_DEDUP_STORAGE_KEY);
    const parsed: Array<[string, number]> = raw ? JSON.parse(raw) : [];
    const activeEntries = Array.isArray(parsed)
      ? parsed.filter((entry) => Array.isArray(entry) && typeof entry[0] === 'string' && typeof entry[1] === 'number' && now - entry[1] < DEDUP_WINDOW_MS)
      : [];

    if (activeEntries.some(([existingTag]) => existingTag === tag)) {
      recentMemoryTags.set(tag, now);
      return false;
    }

    activeEntries.push([tag, now]);
    const trimmed = activeEntries.slice(-MAX_DEDUP_ENTRIES);
    localStorage.setItem(DESKTOP_DEDUP_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Fallback cleanly to memory-only deduplication if localStorage fails
  }

  // Prune stale memory tags
  recentMemoryTags.forEach((ts, key) => {
    if (now - ts >= DEDUP_WINDOW_MS) {
      recentMemoryTags.delete(key);
    }
  });
  recentMemoryTags.set(tag, now);

  return true;
}

/**
 * Displays a native OS desktop notification when enabled, permitted, and (unless `force`)
 * the Staffly window/tab is not actively focused.
 */
export async function showNativeDesktopNotification(
  payload: DesktopNotificationPayload
): Promise<boolean> {
  if (!isDesktopNotificationsSupported()) return false;
  if (!payload.force && !isDesktopNotificationsEnabled()) return false;
  if (Notification.permission !== 'granted') return false;
  if (!payload.force && !isAppInBackgroundOrUnfocused()) return false;
  if (!payload.force && !claimNotificationTag(payload.tag)) return false;

  const title = payload.title || 'Staffly Notification';
  const targetUrl = payload.url || '/';
  const notifOptions: NotificationOptions = {
    body: payload.body || '',
    icon: '/favicon.svg',
    badge: '/favicon.svg',
    tag: payload.tag,
    silent: true, // Staffly already plays its Web Audio chime when desired
    data: {
      url: targetUrl,
      state: payload.state,
      notificationId: payload.notificationId,
      type: payload.type,
      userId: payload.userId,
      companySlug: payload.companySlug,
    },
  };

  try {
    const registration = await registerDesktopServiceWorker();
    if (registration && typeof registration.showNotification === 'function') {
      await registration.showNotification(title, notifOptions);
      return true;
    }
  } catch {
    // Fall back to direct Web Notification constructor below
  }

  try {
    const n = new Notification(title, notifOptions);
    n.onclick = () => {
      try {
        window.focus();
        window.dispatchEvent(
          new CustomEvent(DESKTOP_NOTIFICATION_NAVIGATE_EVENT, {
            detail: {
              url: targetUrl,
              state: payload.state,
              notificationId: payload.notificationId,
              type: payload.type,
              userId: payload.userId,
              companySlug: payload.companySlug,
            },
          })
        );
      } finally {
        n.close();
      }
    };
    window.setTimeout(() => n.close(), 7000);
    return true;
  } catch (error) {
    if (import.meta.env.DEV) {
      console.warn('[desktopNotifications] Failed to display notification:', error);
    }
    return false;
  }
}
