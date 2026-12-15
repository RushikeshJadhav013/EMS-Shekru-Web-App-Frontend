import React, { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { useNotifications } from '@/contexts/NotificationContext';
import {
  DESKTOP_NOTIFICATION_NAVIGATE_EVENT,
  registerDesktopServiceWorker,
} from '@/utils/desktopNotifications';

interface NotificationNavigateDetail {
  url?: string;
  state?: { chatId?: string; senderId?: string };
  notificationId?: string;
}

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
      if (!detail) return;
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
  }, [markAsRead, navigate]);

  return null;
};
