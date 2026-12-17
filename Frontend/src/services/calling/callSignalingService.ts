import type { SignalingCapabilities, SignalingPayload } from '@/types/calling';

type SignalingListener = (payload: SignalingPayload) => void;
type StatusListener = (status: SignalingCapabilities) => void;

/**
 * Call Signaling Adapter
 * ----------------------
 * Staffly's backend currently communicates via REST endpoints without a Socket.IO
 * or WebRTC signaling server. This service isolates signaling transport so that
 * when a WebSocket signaling URL (`VITE_CALL_WS_URL`) or Socket.IO backend is added,
 * real remote call invites, SDP offers/answers, ICE candidates, and screen-share
 * track announcements connect cleanly without changing UI components.
 */
class CallSignalingService {
  private socket: WebSocket | null = null;
  private listeners = new Set<SignalingListener>();
  private statusListeners = new Set<StatusListener>();
  private currentUserId: string | null = null;
  private capabilities: SignalingCapabilities = {
    configured: false,
    connected: false,
    reason: 'Backend WebRTC signaling server is not configured on this environment.',
  };

  getConfiguredWsUrl(): string | null {
    const url = import.meta.env.VITE_CALL_WS_URL;
    if (typeof url === 'string' && url.trim().length > 0) {
      return url.trim();
    }
    return null;
  }

  getCapabilities(): SignalingCapabilities {
    return this.capabilities;
  }

  connect(userId: string): SignalingCapabilities {
    this.currentUserId = userId;
    const wsUrl = this.getConfiguredWsUrl();

    if (!wsUrl) {
      this.updateCapabilities({
        configured: false,
        connected: false,
        reason: 'Backend call signaling (Socket.IO/WebSocket) is required to reach remote participants.',
      });
      return this.capabilities;
    }

    if (this.socket && (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING)) {
      return this.capabilities;
    }

    try {
      const separator = wsUrl.includes('?') ? '&' : '?';
      const socket = new WebSocket(`${wsUrl}${separator}userId=${encodeURIComponent(userId)}`);
      this.socket = socket;

      this.updateCapabilities({
        configured: true,
        connected: false,
        reason: 'Connecting to signaling server...',
      });

      socket.onopen = () => {
        this.updateCapabilities({ configured: true, connected: true });
      };

      socket.onmessage = (event) => {
        try {
          const payload = JSON.parse(String(event.data)) as SignalingPayload;
          if (payload && typeof payload.event === 'string') {
            this.listeners.forEach((cb) => cb(payload));
          }
        } catch {
          // Ignore malformed signaling messages
        }
      };

      socket.onclose = () => {
        this.socket = null;
        this.updateCapabilities({
          configured: true,
          connected: false,
          reason: 'Disconnected from call signaling server.',
        });
      };

      socket.onerror = () => {
        this.updateCapabilities({
          configured: true,
          connected: false,
          reason: 'Unable to reach the configured call signaling server.',
        });
      };
    } catch {
      this.updateCapabilities({
        configured: true,
        connected: false,
        reason: 'Failed to initialize WebSocket signaling connection.',
      });
    }

    return this.capabilities;
  }

  disconnect(): void {
    this.currentUserId = null;
    if (this.socket) {
      this.socket.onopen = null;
      this.socket.onmessage = null;
      this.socket.onclose = null;
      this.socket.onerror = null;
      this.socket.close();
      this.socket = null;
    }
    this.updateCapabilities({
      configured: Boolean(this.getConfiguredWsUrl()),
      connected: false,
      reason: this.getConfiguredWsUrl()
        ? 'Signaling disconnected.'
        : 'Backend call signaling (Socket.IO/WebSocket) is required to reach remote participants.',
    });
  }

  send(payload: SignalingPayload): { sent: boolean; reason?: string } {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return {
        sent: false,
        reason: this.capabilities.reason || 'Signaling transport is not connected.',
      };
    }

    try {
      this.socket.send(JSON.stringify(payload));
      return { sent: true };
    } catch {
      return { sent: false, reason: 'Failed to send signaling message.' };
    }
  }

  subscribe(listener: SignalingListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  subscribeStatus(listener: StatusListener): () => void {
    this.statusListeners.add(listener);
    listener(this.capabilities);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  getActiveUserId(): string | null {
    return this.currentUserId;
  }

  private updateCapabilities(next: SignalingCapabilities): void {
    if (
      this.capabilities.configured === next.configured &&
      this.capabilities.connected === next.connected &&
      this.capabilities.reason === next.reason
    ) {
      return;
    }
    this.capabilities = next;
    this.statusListeners.forEach((cb) => cb(next));
  }
}

export const callSignalingService = new CallSignalingService();
