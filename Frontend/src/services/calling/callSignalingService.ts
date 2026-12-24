import { io, Socket } from 'socket.io-client';
import { logCallDiagnostic } from './callDiagnostics';
import type { CallSignalingEvent, CallType, SignalingCapabilities } from '@/types/calling';

type SignalingListener = (payload: CallSignalingEvent) => void;
type StatusListener = (status: SignalingCapabilities) => void;
type ReconnectListener = () => void;

export const CONFIRMED_SOCKET_PATH = '/socket.io';
export const CONFIRMED_SOCKET_NAMESPACE = '/';
export const CONFIRMED_SOCKET_TRANSPORTS: Array<'websocket' | 'polling'> = [
  'websocket',
  'polling',
];
export const DEFAULT_TESTING_SOCKET_URL = 'https://api-testing.staffly.space';

export const BACKEND_CALL_SOCKET_EVENTS = [
  'call:incoming',
  'call:accepted',
  'call:rejected',
  'call:left',
  'call:ended',
  'call:missed',
] as const;

export type BackendCallSocketEventName = (typeof BACKEND_CALL_SOCKET_EVENTS)[number];

export interface SocketIOCallAuthContext {
  userId: string;
  token?: string | null;
  companySlug?: string | null;
}

export interface SocketIOCallAdapterConfig {
  url: string;
  path: string;
  namespace: string;
  transports: Array<'websocket' | 'polling'>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function readPositiveInt(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) {
    return value;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value.trim());
    if (Number.isInteger(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return undefined;
}

function readNonEmptyString(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim().length > 0) {
    return value.trim();
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return undefined;
}

function readNumberArray(value: unknown): number[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const nums = value
    .map((entry) => readPositiveInt(entry))
    .filter((entry): entry is number => entry !== undefined);
  return nums.length > 0 ? Array.from(new Set(nums)) : undefined;
}

/**
 * Resolves the Socket.IO server URL cleanly from environment conventions.
 * Never uses Vite's relative `/api` proxy or the LiveKit media WebSocket URL.
 */
export function resolveSocketServerUrl(
  socketEnvUrl?: string,
  apiBaseEnvUrl?: string,
): string {
  const explicitSocketUrl = (socketEnvUrl || '').trim().replace(/\/+$/, '');
  if (
    explicitSocketUrl &&
    /^https?:\/\//i.test(explicitSocketUrl) &&
    !explicitSocketUrl.includes('livekit.cloud')
  ) {
    return explicitSocketUrl;
  }

  const explicitApiUrl = (apiBaseEnvUrl || '').trim().replace(/\/+$/, '');
  if (explicitApiUrl && /^https?:\/\//i.test(explicitApiUrl)) {
    try {
      return new URL(explicitApiUrl).origin;
    } catch {
      return explicitApiUrl;
    }
  }

  return DEFAULT_TESTING_SOCKET_URL;
}

/**
 * Strictly parses confirmed backend Socket.IO call payloads into typed events.
 */
export function parseBackendCallSocketEvent(
  eventName: BackendCallSocketEventName,
  rawPayload: unknown,
): CallSignalingEvent | null {
  if (!isRecord(rawPayload)) {
    return null;
  }

  const callId = readPositiveInt(rawPayload.call_id);
  if (callId === undefined) {
    return null;
  }

  const status = readNonEmptyString(rawPayload.status);

  switch (eventName) {
    case 'call:incoming': {
      const chatId = readNonEmptyString(rawPayload.chat_id);
      const initiatedBy = readPositiveInt(rawPayload.initiated_by);
      const rawType = (readNonEmptyString(rawPayload.call_type) || '').toLowerCase();
      if (!chatId || initiatedBy === undefined || (rawType !== 'audio' && rawType !== 'video')) {
        return null;
      }
      const callType: CallType = rawType;
      return {
        event: 'call:incoming',
        callId,
        chatId,
        initiatedBy,
        callType,
        roomName: readNonEmptyString(rawPayload.room_name),
        status,
      };
    }

    case 'call:accepted':
      return {
        event: 'call:accepted',
        callId,
        acceptedBy: readPositiveInt(rawPayload.accepted_by),
        status,
      };

    case 'call:rejected':
      return {
        event: 'call:rejected',
        callId,
        rejectedBy: readPositiveInt(rawPayload.rejected_by),
        status,
      };

    case 'call:left':
      return {
        event: 'call:left',
        callId,
        leftBy: readPositiveInt(rawPayload.left_by),
        status,
      };

    case 'call:ended':
      return {
        event: 'call:ended',
        callId,
        endedBy: readPositiveInt(rawPayload.ended_by),
        status,
      };

    case 'call:missed':
      return {
        event: 'call:missed',
        callId,
        missedBy: readPositiveInt(rawPayload.missed_by),
        missedUserIds: readNumberArray(rawPayload.missed_user_ids),
        status,
      };

    default:
      return null;
  }
}

/**
 * Confirmed Backend Socket.IO Call Signaling Client
 * -------------------------------------------------
 * Connects directly to the configured Staffly backend Socket.IO server
 * (`/socket.io`, default namespace `/`, websocket + polling, JWT `auth.token`).
 * Only listens for confirmed inbound events (`call:incoming`, `call:accepted`,
 * `call:rejected`, `call:left`, `call:ended`, `call:missed`) without emitting
 * undocumented outbound socket events or touching Chat/Notification systems.
 */
class CallSignalingService {
  private socket: Socket | null = null;
  private config: SocketIOCallAdapterConfig = {
    url: resolveSocketServerUrl(
      import.meta.env.VITE_SOCKET_URL,
      import.meta.env.VITE_API_BASE_URL,
    ),
    path: CONFIRMED_SOCKET_PATH,
    namespace: CONFIRMED_SOCKET_NAMESPACE,
    transports: CONFIRMED_SOCKET_TRANSPORTS,
  };
  private listeners = new Set<SignalingListener>();
  private statusListeners = new Set<StatusListener>();
  private reconnectListeners = new Set<ReconnectListener>();
  private currentUserId: string | null = null;
  private currentToken: string | null = null;
  private currentCompanySlug: string | null = null;
  private hasConnectedOnce = false;
  private capabilities: SignalingCapabilities = {
    configured: true,
    connected: false,
    reason: 'Ready to connect to call signaling after authentication.',
  };

  configure(config: Partial<SocketIOCallAdapterConfig>): void {
    const nextUrl = config.url ? resolveSocketServerUrl(config.url) : this.config.url;
    this.config = {
      url: nextUrl,
      path: config.path || CONFIRMED_SOCKET_PATH,
      namespace: config.namespace || CONFIRMED_SOCKET_NAMESPACE,
      transports: config.transports || CONFIRMED_SOCKET_TRANSPORTS,
    };

    if (this.socket && this.currentUserId && this.currentToken) {
      const uid = this.currentUserId;
      const tok = this.currentToken;
      const slug = this.currentCompanySlug;
      this.teardownSocket();
      this.connect({ userId: uid, token: tok, companySlug: slug });
    }
  }

  isConfigured(): boolean {
    return Boolean(this.config.url);
  }

  getCapabilities(): SignalingCapabilities {
    return this.capabilities;
  }

  connect(authContext: SocketIOCallAuthContext): SignalingCapabilities {
    const cleanToken = (authContext.token || '').trim();
    const cleanSlug = (authContext.companySlug || '').trim() || null;

    if (!authContext.userId || !cleanToken) {
      this.disconnect();
      this.updateCapabilities({
        configured: true,
        connected: false,
        reason: 'Waiting for authenticated JWT token to connect call signaling.',
      });
      return this.capabilities;
    }

    const sameSession =
      this.socket !== null &&
      this.currentUserId === authContext.userId &&
      this.currentToken === cleanToken &&
      this.currentCompanySlug === cleanSlug;

    if (sameSession) {
      if (!this.socket?.connected && !this.socket?.active) {
        this.socket?.connect();
      }
      return this.capabilities;
    }

    this.teardownSocket();
    this.currentUserId = authContext.userId;
    this.currentToken = cleanToken;
    this.currentCompanySlug = cleanSlug;
    this.hasConnectedOnce = false;

    try {
      const baseUrl = this.config.url.replace(/\/+$/, '');
      const ns =
        this.config.namespace && this.config.namespace !== '/'
          ? `/${this.config.namespace.replace(/^\/+/, '')}`
          : '';
      const targetUrl = `${baseUrl}${ns}`;

      const socket = io(targetUrl, {
        path: this.config.path,
        transports: this.config.transports,
        auth: {
          token: cleanToken,
        },
        autoConnect: true,
        reconnection: true,
      });

      this.socket = socket;
      this.updateCapabilities({
        configured: true,
        connected: false,
        reason: 'Connecting to Staffly real-time call signaling...',
      });

      socket.on('connect', () => {
        const isReconnect = this.hasConnectedOnce;
        this.hasConnectedOnce = true;
        logCallDiagnostic({
          side: 'system',
          event: isReconnect ? 'Socket.IO reconnected' : 'Socket.IO connected',
        });
        this.updateCapabilities({
          configured: true,
          connected: true,
        });
        if (isReconnect) {
          this.reconnectListeners.forEach((cb) => cb());
        }
      });

      socket.on('disconnect', (reason: Socket.DisconnectReason) => {
        logCallDiagnostic({
          side: 'system',
          event: 'Socket.IO disconnected',
          detail: { socketDisconnectReason: reason },
        });
        this.updateCapabilities({
          configured: true,
          connected: false,
          reason: `Call signaling disconnected (${reason}). Attempting to reconnect...`,
        });
      });

      socket.on('connect_error', (err: Error) => {
        logCallDiagnostic({
          side: 'system',
          event: 'Socket.IO connect_error',
          detail: { message: err?.message || 'unknown' },
        });
        this.updateCapabilities({
          configured: true,
          connected: false,
          reason: err?.message || 'Unable to connect to call signaling server.',
        });
      });

      BACKEND_CALL_SOCKET_EVENTS.forEach((eventName) => {
        socket.on(eventName, (rawPayload: unknown) => {
          const parsed = parseBackendCallSocketEvent(eventName, rawPayload);
          if (parsed) {
            logCallDiagnostic({
              callId: parsed.callId,
              side: 'system',
              event: `Socket.IO event: ${parsed.event}`,
              detail: { status: parsed.status },
            });
            this.listeners.forEach((cb) => cb(parsed));
          }
        });
      });
    } catch {
      this.updateCapabilities({
        configured: true,
        connected: false,
        reason: 'Failed to initialize Socket.IO call signaling client.',
      });
    }

    return this.capabilities;
  }

  disconnect(): void {
    this.currentUserId = null;
    this.currentToken = null;
    this.currentCompanySlug = null;
    this.hasConnectedOnce = false;
    this.teardownSocket();
    this.updateCapabilities({
      configured: this.isConfigured(),
      connected: false,
      reason: 'Call signaling disconnected.',
    });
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

  subscribeReconnect(listener: ReconnectListener): () => void {
    this.reconnectListeners.add(listener);
    return () => {
      this.reconnectListeners.delete(listener);
    };
  }

  getActiveUserId(): string | null {
    return this.currentUserId;
  }

  private teardownSocket(): void {
    if (this.socket) {
      this.socket.removeAllListeners();
      this.socket.disconnect();
      this.socket = null;
    }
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
