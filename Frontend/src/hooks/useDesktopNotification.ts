/**
 * useDesktopNotification — React hook
 * ─────────────────────────────────────
 * Abstracts Browser Web Notifications + Service Worker delivery and
 * reactive user preference / permission state for Staffly.
 */

import { useCallback, useEffect, useState } from 'react';
import {
  DESKTOP_PREF_CHANGED_EVENT,
  DesktopNotificationPayload,
  getDesktopNotificationPermission,
  isDesktopNotificationsEnabled,
  isDesktopNotificationsSupported,
  requestDesktopNotificationPermission,
  setDesktopNotificationsEnabled,
  showNativeDesktopNotification,
} from '@/utils/desktopNotifications';

export interface SendDesktopNotificationOptions extends NotificationOptions {
  url?: string;
  state?: { chatId?: string; senderId?: string };
  notificationId?: string;
  type?: string;
  force?: boolean;
}

export function useDesktopNotification() {
  const [supported] = useState<boolean>(() => isDesktopNotificationsSupported());
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    getDesktopNotificationPermission()
  );
  const [desktopEnabled, setDesktopEnabledState] = useState<boolean>(() =>
    isDesktopNotificationsEnabled()
  );

  useEffect(() => {
    const syncState = () => {
      setPermission(getDesktopNotificationPermission());
      setDesktopEnabledState(isDesktopNotificationsEnabled());
    };

    window.addEventListener(DESKTOP_PREF_CHANGED_EVENT, syncState);
    window.addEventListener('storage', syncState);
    window.addEventListener('focus', syncState);
    document.addEventListener('visibilitychange', syncState);

    return () => {
      window.removeEventListener(DESKTOP_PREF_CHANGED_EVENT, syncState);
      window.removeEventListener('storage', syncState);
      window.removeEventListener('focus', syncState);
      document.removeEventListener('visibilitychange', syncState);
    };
  }, []);

  /** Requests Notification permission cleanly without nagging on dismissed states unless `force` is true. */
  const requestPermission = useCallback(
    async (options?: { force?: boolean }): Promise<NotificationPermission | 'unsupported'> => {
      const result = await requestDesktopNotificationPermission(options);
      setPermission(result);
      return result;
    },
    []
  );

  /** Updates desktop notification preference and requests browser permission when enabling. */
  const setDesktopEnabled = useCallback(
    async (enabled: boolean): Promise<{ enabled: boolean; permission: NotificationPermission | 'unsupported' }> => {
      setDesktopNotificationsEnabled(enabled);
      setDesktopEnabledState(isDesktopNotificationsEnabled());
      if (enabled) {
        const perm = await requestPermission({ force: true });
        return { enabled: true, permission: perm };
      }
      return { enabled: false, permission: getDesktopNotificationPermission() };
    },
    [requestPermission]
  );

  /**
   * Shows a desktop notification if enabled, permission is granted, and Staffly
   * is running in a background tab, minimized browser window, or unfocused window.
   */
  const sendDesktopNotification = useCallback(
    async (title: string, options?: SendDesktopNotificationOptions): Promise<boolean> => {
      const payload: DesktopNotificationPayload = {
        title,
        body: options?.body,
        tag: options?.tag,
        url: options?.url,
        state: options?.state,
        notificationId: options?.notificationId,
        type: options?.type,
        force: options?.force,
      };
      return showNativeDesktopNotification(payload);
    },
    []
  );

  return {
    supported,
    permission,
    desktopEnabled,
    setDesktopEnabled,
    sendDesktopNotification,
    requestPermission,
  };
}
