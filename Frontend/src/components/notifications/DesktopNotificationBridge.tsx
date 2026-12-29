import React, { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { useNotifications } from '@/contexts/NotificationContext';
import {
  DESKTOP_NOTIFICATION_NAVIGATE_EVENT,
  isNotificationClickInScope,
  NotificationNavigateDetail,
  registerDesktopServiceWorker,
} from '@/utils/desktopNotifications';

import { getActiveCompanySlug } from '@/utils/navigation';
import {
  canAccessHiringNotifications,
  isHiringRouteTarget,
} from '@/utils/hiringNotifications';

/**
 * Registers the Service Worker when authenticated and routes desktop notification
 * click events (from `/sw.js` or `Notification.onclick`) to React Router + marks
 * the clicked notification as read.
 */
export const DesktopNotificationBridge: React.FC = () => {
  const { user } = useAuth();
  const { markAsRead } = useNotifications();
  const navigate = useNavigate();

  useEffect(() => {
    if (!user) return;
    registerDesktopServiceWorker().catch(() => {
      // Service worker registration is progressive enhancement; fallback handles click
    });
  }, [user]);

  useEffect(() => {
    const handleNavigatePayload = (detail?: NotificationNavigateDetail) => {
      if (!isNotificationClickInScope(detail, user?.id, getActiveCompanySlug())) {
        return;
      }
      if (!detail) return;
      const targetsHiring =
        String(detail.type || '').toLowerCase() === 'hiring' ||
        isHiringRouteTarget(detail.url);
      if (targetsHiring && !canAccessHiringNotifications(user)) {
        return;
      }
      if (detail.notificationId) {
        markAsRead(detail.notificationId).catch(() => {
          // Non-critical read-sync failure
        });
      }
      if (detail.url) {
        navigate(detail.url, detail.state ? { state: detail.state } : undefined);
      }
    };

    const handleWindowNavigate = (event: Event) => {
      const customEvent = event as CustomEvent<NotificationNavigateDetail>;
      handleNavigatePayload(customEvent.detail);
    };

    const handleServiceWorkerMessage = (event: MessageEvent) => {
      const data = event.data;
      if (data && data.type === 'STAFFLY_NOTIFICATION_CLICK') {
        handleNavigatePayload({
          url: data.url,
          state: data.state,
          notificationId: data.notificationId,
          userId: data.userId,
          companySlug: data.companySlug,
        });
      }
    };

    window.addEventListener(DESKTOP_NOTIFICATION_NAVIGATE_EVENT, handleWindowNavigate);
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', handleServiceWorkerMessage);
    }

    return () => {
      window.removeEventListener(DESKTOP_NOTIFICATION_NAVIGATE_EVENT, handleWindowNavigate);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', handleServiceWorkerMessage);
      }
    };
  }, [markAsRead, navigate, user]);

  return null;
};
