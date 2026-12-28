/**
 * Staffly Service Worker for Native Desktop Notifications & Push Events
 * - Enables reliable OS-level desktop notifications when tabs are backgrounded or minimized.
 * - Handles notification clicks to focus an open Staffly window and navigate to the target module.
 * - Ready for backend Web Push payloads (`push` event) if/when VAPID push subscriptions are enabled.
 */

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  if (!event.data) return;

  let payload = {};
  try {
    payload = event.data.json();
  } catch {
    payload = {
      title: 'Staffly Notification',
      body: event.data.text(),
    };
  }

  const title = payload.title || 'Staffly Notification';
  const body = payload.body || payload.message || '';
  const options = {
    body,
    icon: payload.icon || '/favicon.svg',
    badge: payload.badge || '/favicon.svg',
    tag: payload.tag || (payload.notificationId ? `staffly-${payload.notificationId}` : undefined),
    renotify: false,
    data: {
      url: payload.url || payload.actionUrl || '/',
      state: payload.state || undefined,
      notificationId: payload.notificationId || payload.id || undefined,
      type: payload.type || undefined,
    },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const data = event.notification.data || {};
  const rawTargetUrl = typeof data.url === 'string' && data.url.trim() ? data.url.trim() : '/';
  const origin = self.location.origin;
  let safeHref = `${origin}/`;
  let safeRelativeUrl = '/';
  try {
    const resolved = new URL(rawTargetUrl, origin);
    if (resolved.origin === origin) {
      safeHref = resolved.href;
      safeRelativeUrl = `${resolved.pathname}${resolved.search}${resolved.hash}` || '/';
    }
  } catch {
    safeHref = `${origin}/`;
    safeRelativeUrl = '/';
  }
  const targetState = data.state || undefined;
  const notificationId = data.notificationId || undefined;

  event.waitUntil(
    (async () => {
      const windowClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      const sameOriginClients = windowClients.filter((client) => {
        try {
          return new URL(client.url).origin === origin;
        } catch {
          return false;
        }
      });

      const targetClient = sameOriginClients.find((client) => client.focused) || sameOriginClients[0];

      if (targetClient) {
        try {
          if (typeof targetClient.focus === 'function') {
            await targetClient.focus();
          }
          targetClient.postMessage({
            type: 'STAFFLY_NOTIFICATION_CLICK',
            url: safeRelativeUrl,
            state: targetState,
            notificationId,
          });
          return;
        } catch {
          // Fall back to opening a new window if focusing/messaging fails
        }
      }

      if (self.clients.openWindow) {
        await self.clients.openWindow(safeHref);
      }
    })()
  );
});
