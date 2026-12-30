import { io, Socket } from 'socket.io-client';
import { resolveSafeProfilePhotoUrl } from '@/lib/api';
import { isTokenValid } from '@/utils/jwt';
import { logCallDiagnostic } from './callDiagnostics';
import { inspectScreenShareLockGeneration } from './screenShareLockCoordinator';
import type { CallSignalingEvent, CallType, SignalingCapabilities } from '@/types/calling';

export interface SignalingEventMeta {
  userId: string | null;
  scopeKey: string | null;
  socketGeneration: number;
}

type SignalingListener = (payload: CallSignalingEvent, meta: SignalingEventMeta) => void;
type StatusListener = (status: SignalingCapabilities) => void;
type ReconnectListener = (meta: SignalingEventMeta) => void;
export type RawSocketEventListener = (
  eventName: string,
  payload: unknown,
  meta: SignalingEventMeta,
) => void;

export const CONFIRMED_SOCKET_PATH = '/socket.io';
export const CONFIRMED_SOCKET_NAMESPACE = '/';
export const CONFIRMED_SOCKET_TRANSPORTS: Array<'websocket' | 'polling'> = [
  'websocket',
  'polling',
];
export const DEFAULT_TESTING_SOCKET_URL = 'https://api-testing.staffly.space';
export const SOCKET_RECONNECTION_ATTEMPTS = 10;

export const BACKEND_CALL_SOCKET_EVENTS = [
  'call:incoming',
  'call:accepted',
  'call:joined',
  'call:rejected',
  'call:left',
  'call:ended',
  'call:missed',
  'call:screen_share_started',
  'call:screen_share_stopped',
] as const;

export type BackendCallSocketEventName = (typeof BACKEND_CALL_SOCKET_EVENTS)[number];

export interface SocketIOCallAuthContext {
  userId: string;
  token?: string | null;
  companySlug?: string | null;
  companyId?: string | null;
  branchId?: string | null;
  scopeKey?: string | null;
  tokenResolver?: () => string | null;
}

export interface SocketIOCallAdapterConfig {
  url: string;
  path: string;
  namespace: string;
  transports: Array<'websocket' | 'polling'>;
}

export function isSocketAuthError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as {
    message?: unknown;
    status?: unknown;
    code?: unknown;
    data?: { message?: unknown; status?: unknown; code?: unknown };
  };
  const status = Number(candidate.status ?? candidate.data?.status ?? 0);
  if (status === 401 || status === 403) return true;

  const combinedMsg = [
    candidate.message,
    candidate.code,
    candidate.data?.message,
    candidate.data?.code,
  ]
    .filter((v) => typeof v === 'string')
    .join(' ')
    .toLowerCase();

  return (
    combinedMsg.includes('unauthorized') ||
    combinedMsg.includes('forbidden') ||
    combinedMsg.includes('jwt') ||
    combinedMsg.includes('token') ||
    combinedMsg.includes('expired') ||
    combinedMsg.includes('invalid signature') ||
    combinedMsg.includes('authentication') ||
    combinedMsg.includes('auth error') ||
    /\b401\b|\b403\b/.test(combinedMsg)
  );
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
      const rawPhoto = readNonEmptyString(
        rawPayload.initiator_profile_photo ??
          rawPayload.caller_photo ??
          rawPayload.caller_avatar ??
          rawPayload.profile_photo,
      );
      return {
        event: 'call:incoming',
        callId,
        chatId,
        initiatedBy,
        callType,
        roomName: readNonEmptyString(rawPayload.room_name),
        status,
        initiatorName: readNonEmptyString(
          rawPayload.initiator_name ?? rawPayload.caller_name,
        ),
        initiatorProfilePhoto: resolveSafeProfilePhotoUrl(rawPhoto),
        timestamp: readNonEmptyString(rawPayload.timestamp),
      };
    }

    case 'call:accepted':
      return {
        event: 'call:accepted',
        callId,
        acceptedBy: readPositiveInt(rawPayload.accepted_by),
        status,
        connectedAt: readNonEmptyString(rawPayload.connected_at),
        timestamp: readNonEmptyString(rawPayload.timestamp),
      };

    case 'call:joined':
      return {
        event: 'call:joined',
        callId,
        userId: readPositiveInt(rawPayload.user_id ?? rawPayload.joined_by),
        participantId: readPositiveInt(rawPayload.participant_id),
        connectedAt: readNonEmptyString(rawPayload.connected_at),
        timestamp: readNonEmptyString(rawPayload.timestamp),
        companySlug: readNonEmptyString(rawPayload.company_slug ?? rawPayload.companySlug),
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

    case 'call:screen_share_started': {
      const presenterUserId = readPositiveInt(
        rawPayload.presenter_user_id ?? rawPayload.user_id ?? rawPayload.initiated_by,
      );
      const genInspection = inspectScreenShareLockGeneration(rawPayload);
      return {
        event: 'call:screen_share_started',
        callId,
        presenterUserId,
        presenterName: readNonEmptyString(
          rawPayload.presenter_name ??
            rawPayload.presenterName ??
            rawPayload.user_name ??
            rawPayload.name,
        ),
        ...(genInspection.state === 'valid' ? { lockGeneration: genInspection.value } : {}),
        ...(genInspection.state === 'invalid' ? { lockGenerationInvalid: true } : {}),
        companySlug: readNonEmptyString(rawPayload.company_slug ?? rawPayload.companySlug),
        timestamp: readNonEmptyString(rawPayload.timestamp),
        status,
      };
    }

    case 'call:screen_share_stopped': {
      const genInspection = inspectScreenShareLockGeneration(rawPayload);
      return {
        event: 'call:screen_share_stopped',
        callId,
        stoppedBy: readPositiveInt(
          rawPayload.stopped_by ?? rawPayload.stoppedBy ?? rawPayload.user_id,
        ),
        presenterUserId: readPositiveInt(
          rawPayload.presenter_user_id ?? rawPayload.presenterUserId ?? rawPayload.user_id,
        ),
        ...(genInspection.state === 'valid' ? { lockGeneration: genInspection.value } : {}),
        ...(genInspection.state === 'invalid' ? { lockGenerationInvalid: true } : {}),
        companySlug: readNonEmptyString(rawPayload.company_slug ?? rawPayload.companySlug),
        timestamp: readNonEmptyString(rawPayload.timestamp),
        status,
      };
    }

    default:
      return null;
  }
}

/**
 * Confirmed Backend Socket.IO Call Signaling Client
 * -------------------------------------------------
 * Connects directly to the configured Staffly backend Socket.IO server
 * (`/socket.io`, default namespace `/`, websocket + polling, JWT `auth.token`).
 * Listens for confirmed inbound call & screen-share events without emitting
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
  private customEventListeners = new Map<string, Set<RawSocketEventListener>>();
  private boundCustomHandlers = new Map<string, (rawPayload: unknown) => void>();
  private currentUserId: string | null = null;
  private currentToken: string | null = null;
  private currentCompanySlug: string | null = null;
  private currentScopeKey: string | null = null;
  private tokenResolver: (() => string | null) | null = null;
  private socketGeneration = 0;
  private hasConnectedOnce = false;
  private isBrowserOnline =
    typeof navigator === 'undefined' ? true : navigator.onLine !== false;
  private authFailureHalted = false;
  private serverKickRetryCount = 0;
  private capabilities: SignalingCapabilities = {
    configured: true,
    connected: false,
    reason: 'Ready to connect to call signaling after authentication.',
    errorCategory: null,
  };

  private resolveLatestValidToken(explicitToken?: string | null): string | null {
    const resolvedFromFn = this.tokenResolver ? this.tokenResolver() : null;
    const resolvedFromStorage =
      typeof localStorage !== 'undefined' ? localStorage.getItem('token') : null;
    const candidate = (resolvedFromFn ?? explicitToken ?? resolvedFromStorage ?? '').trim();
    if (!candidate || !isTokenValid(candidate)) {
      return null;
    }
    return candidate;
  }

  private normalizeScopeKey(authContext: SocketIOCallAuthContext): string {
    if (authContext.scopeKey && authContext.scopeKey.trim()) {
      return authContext.scopeKey.trim();
    }
    const slug = (authContext.companySlug || '').trim();
    const cid = (authContext.companyId || '').trim() || 'c-none';
    const bid = (authContext.branchId || '').trim() || 'b-none';
    return `${slug}:${cid}:${bid}`;
  }

  configure(config: Partial<SocketIOCallAdapterConfig>): void {
    const nextUrl = config.url ? resolveSocketServerUrl(config.url) : this.config.url;
    this.config = {
      url: nextUrl,
      path: config.path || CONFIRMED_SOCKET_PATH,
      namespace: config.namespace || CONFIRMED_SOCKET_NAMESPACE,
      transports: config.transports || CONFIRMED_SOCKET_TRANSPORTS,
    };

    if (this.socket && this.currentUserId) {
      const uid = this.currentUserId;
      const slug = this.currentCompanySlug;
      const scopeKey = this.currentScopeKey;
      const resolver = this.tokenResolver;
      const tok = this.resolveLatestValidToken(this.currentToken);
      this.teardownSocket();
      if (tok) {
        this.connect({
          userId: uid,
          token: tok,
          companySlug: slug,
          scopeKey,
          tokenResolver: resolver || undefined,
        });
      }
    }
  }

  isConfigured(): boolean {
    return Boolean(this.config.url);
  }

  getCapabilities(): SignalingCapabilities {
    return this.capabilities;
  }

  getSocketGeneration(): number {
    return this.socketGeneration;
  }

  getActiveScopeKey(): string | null {
    return this.currentScopeKey;
  }

  setNetworkOnline(online: boolean): void {
    if (this.isBrowserOnline === online) return;
    this.isBrowserOnline = online;

    if (!online) {
      logCallDiagnostic({
        side: 'system',
        event: 'Browser offline',
        detail: { hadSocket: Boolean(this.socket) },
      });
      if (this.socket && !this.socket.connected) {
        // Pause retry loops while browser has no network interface
        this.socket.disconnect();
      }
      this.updateCapabilities({
        configured: true,
        connected: Boolean(this.socket?.connected),
        reason: 'Offline. Waiting for internet connection...',
        errorCategory: 'offline',
      });
      return;
    }

    logCallDiagnostic({
      side: 'system',
      event: 'Browser online',
      detail: {
        hasUser: Boolean(this.currentUserId),
        authHalted: this.authFailureHalted,
      },
    });

    if (!this.currentUserId || !this.currentScopeKey || this.authFailureHalted) {
      return;
    }

    const validToken = this.resolveLatestValidToken(this.currentToken);
    if (!validToken) {
      this.teardownSocket();
      this.updateCapabilities({
        configured: true,
        connected: false,
        reason: 'Session expired. Please sign in again.',
        errorCategory: 'auth',
      });
      return;
    }

    this.currentToken = validToken;
    if (this.socket) {
      if (!this.socket.connected && !this.socket.active) {
        this.socket.connect();
      }
    } else {
      this.connect({
        userId: this.currentUserId,
        token: validToken,
        companySlug: this.currentCompanySlug,
        scopeKey: this.currentScopeKey,
        tokenResolver: this.tokenResolver || undefined,
      });
    }
  }

  connect(authContext: SocketIOCallAuthContext): SignalingCapabilities {
    if (authContext.tokenResolver) {
      this.tokenResolver = authContext.tokenResolver;
    }
    const cleanSlug = (authContext.companySlug || '').trim() || null;
    const cleanScopeKey = this.normalizeScopeKey(authContext);
    const validToken = this.resolveLatestValidToken(authContext.token);

    if (!authContext.userId || !validToken) {
      const hadActive = Boolean(this.socket || this.currentUserId);
      if (hadActive) {
        logCallDiagnostic({
          side: 'system',
          event: 'Authentication refresh',
          detail: { outcome: 'missing_or_expired_credentials' },
        });
      }
      this.disconnect();
      this.updateCapabilities({
        configured: true,
        connected: false,
        reason: authContext.userId
          ? 'Authentication token is missing or expired for call signaling.'
          : 'Waiting for authenticated JWT token to connect call signaling.',
        errorCategory: authContext.userId ? 'auth' : null,
      });
      return this.capabilities;
    }

    const sameIdentityAndScope =
      this.socket !== null &&
      this.currentUserId === authContext.userId &&
      this.currentScopeKey === cleanScopeKey;

    if (sameIdentityAndScope) {
      const tokenRefreshed = this.currentToken !== validToken;
      if (tokenRefreshed) {
        this.currentToken = validToken;
        this.authFailureHalted = false;
        this.serverKickRetryCount = 0;
        logCallDiagnostic({
          side: 'system',
          event: 'Authentication refresh',
          detail: { outcome: 'token_updated_in_session', wasConnected: Boolean(this.socket?.connected) },
        });
      }
      if (!this.socket?.connected && !this.socket?.active && this.isBrowserOnline && !this.authFailureHalted) {
        this.socket?.connect();
      }
      return this.capabilities;
    }

    if (
      this.currentUserId &&
      (this.currentUserId !== authContext.userId || this.currentScopeKey !== cleanScopeKey)
    ) {
      logCallDiagnostic({
        side: 'system',
        event: 'Scope change',
        detail: {
          userChanged: this.currentUserId !== authContext.userId,
          scopeChanged: this.currentScopeKey !== cleanScopeKey,
        },
      });
    }

    this.teardownSocket();
    const myGen = ++this.socketGeneration;
    this.currentUserId = authContext.userId;
    this.currentToken = validToken;
    this.currentCompanySlug = cleanSlug;
    this.currentScopeKey = cleanScopeKey;
    this.hasConnectedOnce = false;
    this.authFailureHalted = false;
    this.serverKickRetryCount = 0;

    if (!this.isBrowserOnline) {
      this.updateCapabilities({
        configured: true,
        connected: false,
        reason: 'Offline. Waiting for internet connection...',
        errorCategory: 'offline',
      });
      return this.capabilities;
    }

    try {
      const baseUrl = this.config.url.replace(/\/+$/, '');
      const ns =
        this.config.namespace && this.config.namespace !== '/'
          ? `/${this.config.namespace.replace(/^\/+/, '')}`
          : '';
      const targetUrl = `${baseUrl}${ns}`;

      logCallDiagnostic({
        side: 'system',
        event: 'Signaling connection start',
        detail: { generation: myGen },
      });

      const socket = io(targetUrl, {
        path: this.config.path,
        transports: this.config.transports,
        // Dynamic auth callback resolves the latest valid JWT on every connect & reconnect
        auth: (cb) => {
          const freshToken = this.resolveLatestValidToken(this.currentToken);
          if (!freshToken) {
            cb({});
            queueMicrotask(() => {
              if (this.socket === socket && this.socketGeneration === myGen) {
                this.authFailureHalted = true;
                this.teardownSocket();
                this.updateCapabilities({
                  configured: true,
                  connected: false,
                  reason: 'Session expired. Please sign in again.',
                  errorCategory: 'auth',
                });
              }
            });
            return;
          }
          this.currentToken = freshToken;
          cb({ token: freshToken });
        },
        autoConnect: true,
        reconnection: true,
        reconnectionAttempts: SOCKET_RECONNECTION_ATTEMPTS,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 10000,
      });

      this.socket = socket;
      this.updateCapabilities({
        configured: true,
        connected: false,
        reason: 'Connecting to Staffly real-time call signaling...',
        errorCategory: null,
      });

      const isCurrentSocket = (): boolean =>
        this.socket === socket && this.socketGeneration === myGen;

      socket.on('connect', () => {
        if (!isCurrentSocket()) return;
        const isReconnect = this.hasConnectedOnce;
        this.hasConnectedOnce = true;
        this.authFailureHalted = false;
        this.serverKickRetryCount = 0;

        logCallDiagnostic({
          side: 'system',
          event: isReconnect ? 'Reconnection success' : 'Socket connected',
          detail: { generation: myGen },
        });
        this.updateCapabilities({
          configured: true,
          connected: true,
          errorCategory: null,
        });
        if (isReconnect) {
          const meta: SignalingEventMeta = {
            userId: this.currentUserId,
            scopeKey: this.currentScopeKey,
            socketGeneration: myGen,
          };
          this.reconnectListeners.forEach((cb) => cb(meta));
        }
      });

      socket.on('disconnect', (reason: Socket.DisconnectReason) => {
        if (!isCurrentSocket()) return;
        logCallDiagnostic({
          side: 'system',
          event: 'Socket disconnected',
          detail: { socketDisconnectReason: reason, generation: myGen },
        });
        logCallDiagnostic({
          side: 'system',
          event: 'Disconnect reason',
          detail: { reason, generation: myGen },
        });

        if (reason === 'io client disconnect') {
          this.updateCapabilities({
            configured: true,
            connected: false,
            reason: this.isBrowserOnline
              ? 'Call signaling disconnected.'
              : 'Offline. Waiting for internet connection...',
            errorCategory: this.isBrowserOnline ? null : 'offline',
          });
          return;
        }

        if (reason === 'io server disconnect') {
          // Server explicitly closed the socket; perform at most 1 controlled retry if still authorized & online
          const freshToken = this.resolveLatestValidToken(this.currentToken);
          if (
            freshToken &&
            this.isBrowserOnline &&
            !this.authFailureHalted &&
            this.serverKickRetryCount < 1
          ) {
            this.serverKickRetryCount += 1;
            this.updateCapabilities({
              configured: true,
              connected: false,
              reason: 'Reconnecting call signaling...',
              errorCategory: 'transport',
            });
            socket.connect();
            return;
          }
        }

        this.updateCapabilities({
          configured: true,
          connected: false,
          reason: this.isBrowserOnline
            ? `Call signaling disconnected (${reason}). Attempting to reconnect...`
            : 'Offline. Waiting for internet connection...',
          errorCategory: this.isBrowserOnline ? 'transport' : 'offline',
        });
      });

      socket.on('connect_error', (err: Error) => {
        if (!isCurrentSocket()) return;
        const authError = isSocketAuthError(err);
        logCallDiagnostic({
          side: 'system',
          event: 'Connection error category',
          detail: {
            category: authError ? 'auth' : 'transport',
            generation: myGen,
          },
        });

        if (authError) {
          this.authFailureHalted = true;
          this.teardownSocket();
          this.updateCapabilities({
            configured: true,
            connected: false,
            reason: 'Call signaling authentication expired. Please sign in again.',
            errorCategory: 'auth',
          });
          return;
        }

        this.updateCapabilities({
          configured: true,
          connected: false,
          reason: this.isBrowserOnline
            ? 'Unable to connect to call signaling server.'
            : 'Offline. Waiting for internet connection...',
          errorCategory: this.isBrowserOnline ? 'transport' : 'offline',
        });
      });

      socket.io.on('reconnect_attempt', (attempt: number) => {
        if (!isCurrentSocket()) return;
        if (!this.isBrowserOnline || this.authFailureHalted) {
          socket.disconnect();
          return;
        }
        const freshToken = this.resolveLatestValidToken(this.currentToken);
        if (!freshToken) {
          this.authFailureHalted = true;
          this.teardownSocket();
          this.updateCapabilities({
            configured: true,
            connected: false,
            reason: 'Session expired. Please sign in again.',
            errorCategory: 'auth',
          });
          return;
        }
        this.currentToken = freshToken;
        logCallDiagnostic({
          side: 'system',
          event: 'Reconnection attempt',
          detail: { attempt, generation: myGen },
        });
      });

      socket.io.on('reconnect_error', () => {
        if (!isCurrentSocket()) return;
        logCallDiagnostic({
          side: 'system',
          event: 'Reconnection failure',
          detail: { stage: 'reconnect_error', generation: myGen },
        });
      });

      socket.io.on('reconnect_failed', () => {
        if (!isCurrentSocket()) return;
        logCallDiagnostic({
          side: 'system',
          event: 'Reconnection failure',
          detail: { stage: 'reconnect_failed', generation: myGen },
        });
        this.updateCapabilities({
          configured: true,
          connected: false,
          reason: 'Call signaling reconnection failed. Check your network connection.',
          errorCategory: 'transport',
        });
      });

      BACKEND_CALL_SOCKET_EVENTS.forEach((eventName) => {
        socket.on(eventName, (rawPayload: unknown) => {
          if (!isCurrentSocket()) return;
          const parsed = parseBackendCallSocketEvent(eventName, rawPayload);
          if (parsed) {
            logCallDiagnostic({
              callId: parsed.callId,
              side: 'system',
              event: `Incoming event received: ${parsed.event}`,
              detail: { status: parsed.status, generation: myGen },
            });
            const meta: SignalingEventMeta = {
              userId: this.currentUserId,
              scopeKey: this.currentScopeKey,
              socketGeneration: myGen,
            };
            this.listeners.forEach((cb) => cb(parsed, meta));
          }
        });
      });

      this.customEventListeners.forEach((_listeners, eventName) => {
        this.attachCustomEventToSocket(eventName, socket, myGen);
      });
    } catch {
      this.updateCapabilities({
        configured: true,
        connected: false,
        reason: 'Failed to initialize Socket.IO call signaling client.',
        errorCategory: 'transport',
      });
    }

    return this.capabilities;
  }

  disconnect(): void {
    this.socketGeneration += 1;
    this.currentUserId = null;
    this.currentToken = null;
    this.currentCompanySlug = null;
    this.currentScopeKey = null;
    this.hasConnectedOnce = false;
    this.authFailureHalted = false;
    this.serverKickRetryCount = 0;
    this.teardownSocket();
    this.updateCapabilities({
      configured: this.isConfigured(),
      connected: false,
      reason: 'Call signaling disconnected.',
      errorCategory: null,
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

  getActiveSessionMeta(): SignalingEventMeta {
    return {
      userId: this.currentUserId,
      scopeKey: this.currentScopeKey,
      socketGeneration: this.socketGeneration,
    };
  }

  /**
   * Registers a scoped raw event listener on the shared authenticated Socket.IO client
   * (used by non-calling modules like Chat without opening duplicate sockets or
   * disturbing calling event listeners).
   */
  subscribeEvent(eventName: string, listener: RawSocketEventListener): () => void {
    const cleanEvent = (eventName || '').trim();
    if (!cleanEvent) {
      return () => {};
    }
    let set = this.customEventListeners.get(cleanEvent);
    if (!set) {
      set = new Set();
      this.customEventListeners.set(cleanEvent, set);
    }
    set.add(listener);

    if (this.socket && !this.boundCustomHandlers.has(cleanEvent)) {
      this.attachCustomEventToSocket(cleanEvent, this.socket, this.socketGeneration);
    }

    return () => {
      const targetSet = this.customEventListeners.get(cleanEvent);
      if (!targetSet) return;
      targetSet.delete(listener);
      if (targetSet.size === 0) {
        this.customEventListeners.delete(cleanEvent);
        const handler = this.boundCustomHandlers.get(cleanEvent);
        if (handler && this.socket) {
          this.socket.off(cleanEvent, handler);
        }
        this.boundCustomHandlers.delete(cleanEvent);
      }
    };
  }

  private attachCustomEventToSocket(eventName: string, socket: Socket, myGen: number): void {
    const existing = this.boundCustomHandlers.get(eventName);
    if (existing) {
      socket.off(eventName, existing);
    }
    const handler = (rawPayload: unknown) => {
      if (this.socket !== socket || this.socketGeneration !== myGen) return;
      const set = this.customEventListeners.get(eventName);
      if (!set || set.size === 0) return;
      const meta: SignalingEventMeta = {
        userId: this.currentUserId,
        scopeKey: this.currentScopeKey,
        socketGeneration: myGen,
      };
      set.forEach((cb) => cb(eventName, rawPayload, meta));
    };
    this.boundCustomHandlers.set(eventName, handler);
    socket.on(eventName, handler);
  }

  private teardownSocket(): void {
    this.boundCustomHandlers.clear();
    if (this.socket) {
      this.socket.io?.removeAllListeners();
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
