import { resolveSafeProfilePhotoUrl } from '@/lib/api';
import {
  normalizeChatMessageRecord,
  normalizeChatTimestamp,
} from '@/services/chatService';
import {
  callSignalingService,
  type RawSocketEventListener,
  type SignalingEventMeta,
} from '@/services/calling/callSignalingService';
import { extractNumericUserIdFromIdentity } from '@/services/calling/participantResolution';
import type { ChatMessage, UserRole } from '@/types';
import type { SignalingCapabilities } from '@/types/calling';

export const BACKEND_CHAT_SOCKET_EVENTS = [
  'chat:notification',
  'chat:new_message',
  'user:online',
  'user:offline',
  'presence:list',
] as const;

export type BackendChatSocketEventName = (typeof BACKEND_CHAT_SOCKET_EVENTS)[number];

export interface ParsedChatNewMessageEvent {
  type: 'chat:new_message';
  chatId?: string;
  chatType?: 'individual' | 'group';
  companySlug?: string;
  timestampIst?: string;
  message?: ChatMessage;
  isCallLog: boolean;
}

export interface ParsedChatNotificationEvent {
  type: 'chat:notification';
  chatId?: string;
  chatType?: 'individual' | 'group';
  senderId?: string;
  senderName?: string;
  senderRole?: UserRole;
  senderEmployeeId?: string;
  senderAvatar?: string;
  recipientUserId?: string;
  companySlug?: string;
  groupName?: string;
  groupAvatar?: string;
  timestampIst?: string;
  message?: ChatMessage;
  needsReconciliation: boolean;
}

export interface ParsedPresenceTransitionEvent {
  type: 'user:online' | 'user:offline';
  userId: string;
  employeeId?: string;
  isOnline: boolean;
  companySlug?: string;
  timestampIst?: string;
}

export interface ParsedPresenceListEvent {
  type: 'presence:list';
  updates: Array<{
    userId: string;
    employeeId?: string;
    isOnline: boolean;
  }>;
  isAuthoritativeSnapshot: boolean;
  companySlug?: string;
  timestampIst?: string;
}

export type ParsedChatRealtimeEvent =
  | ParsedChatNotificationEvent
  | ParsedChatNewMessageEvent
  | ParsedPresenceTransitionEvent
  | ParsedPresenceListEvent;

export interface ChatRealtimeTransport {
  subscribeEvent: (eventName: string, listener: RawSocketEventListener) => () => void;
  subscribeStatus: (listener: (status: SignalingCapabilities) => void) => () => void;
  subscribeReconnect: (listener: (meta: SignalingEventMeta) => void) => () => void;
  getCapabilities: () => SignalingCapabilities;
  getActiveSessionMeta: () => SignalingEventMeta;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function readString(obj: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
    if (typeof val === 'number' && Number.isFinite(val)) {
      return String(val);
    }
  }
  return undefined;
}

function readBoolean(obj: Record<string, unknown>, keys: string[]): boolean | undefined {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'boolean') return val;
  }
  return undefined;
}

/**
 * Normalizes a numeric or identity-prefixed backend user ID (`user_6`, `6`)
 * without ever treating employee codes (e.g. `EMP042`) as presence keys when
 * a true `user_id` exists.
 */
export function normalizePresenceUserId(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return null;
    return String(Math.trunc(raw));
  }
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toLowerCase() === 'null' || trimmed.toLowerCase() === 'undefined') {
    return null;
  }
  const numeric = extractNumericUserIdFromIdentity(trimmed);
  if (numeric) return numeric;
  return trimmed;
}

function normalizeCompanySlugValue(raw?: string): string | undefined {
  if (!raw) return undefined;
  const clean = raw.trim().toLowerCase();
  return clean || undefined;
}

function inferChatType(rawType?: string, chatId?: string): 'individual' | 'group' | undefined {
  const lowered = (rawType || '').toLowerCase().trim();
  if (lowered === 'private' || lowered === 'individual' || lowered === 'dm' || lowered === 'direct') {
    return 'individual';
  }
  if (lowered === 'group') {
    return 'group';
  }
  if (chatId) {
    return chatId.includes('_') ? 'individual' : 'group';
  }
  return undefined;
}

export function parseBackendChatSocketEvent(
  eventName: BackendChatSocketEventName,
  rawPayload: unknown,
  currentUserId?: string,
): ParsedChatRealtimeEvent | null {
  if (eventName === 'user:online' || eventName === 'user:offline') {
    if (!isRecord(rawPayload)) return null;
    const rawUid = rawPayload.user_id ?? rawPayload.userId ?? rawPayload.id;
    const userId = normalizePresenceUserId(rawUid);
    if (!userId) return null;
    const employeeId = readString(rawPayload, ['employee_id', 'employeeId', 'employee_code']);
    const ts = normalizeChatTimestamp({
      timestamp_ist: rawPayload.timestamp_ist as string | undefined,
      created_at: rawPayload.created_at as string | undefined,
      timestamp: (rawPayload.timestamp as string | number | undefined) ?? undefined,
    });
    return {
      type: eventName,
      userId,
      employeeId,
      isOnline: eventName === 'user:online',
      companySlug: normalizeCompanySlugValue(
        readString(rawPayload, ['company_slug', 'companySlug', 'tenant_slug']),
      ),
      timestampIst: ts.iso || undefined,
    };
  }

  if (eventName === 'presence:list') {
    const updates = new Map<string, { userId: string; employeeId?: string; isOnline: boolean }>();
    let companySlug: string | undefined;
    let isAuthoritativeSnapshot = false;
    let timestampIst: string | undefined;

    const addEntry = (item: unknown, defaultOnline = true) => {
      if (typeof item === 'number' || typeof item === 'string') {
        const uid = normalizePresenceUserId(item);
        if (uid) {
          updates.set(uid, { userId: uid, isOnline: defaultOnline });
        }
        return;
      }
      if (!isRecord(item)) return;
      const uid = normalizePresenceUserId(item.user_id ?? item.userId ?? item.id);
      if (!uid) return;
      const employeeId = readString(item, ['employee_id', 'employeeId']);
      const explicitBool = readBoolean(item, ['is_online', 'online', 'isOnline']);
      const statusStr = (readString(item, ['status']) || '').toLowerCase();
      const isOnline =
        explicitBool !== undefined
          ? explicitBool
          : statusStr === 'offline'
            ? false
            : statusStr === 'online'
              ? true
              : defaultOnline;
      updates.set(uid, { userId: uid, employeeId, isOnline });
    };

    if (Array.isArray(rawPayload)) {
      rawPayload.forEach((item) => addEntry(item, true));
    } else if (isRecord(rawPayload)) {
      companySlug = normalizeCompanySlugValue(
        readString(rawPayload, ['company_slug', 'companySlug', 'tenant_slug']),
      );
      isAuthoritativeSnapshot = Boolean(
        readBoolean(rawPayload, ['full_sync', 'fullSync', 'replace', 'is_full', 'snapshot']),
      );
      const ts = normalizeChatTimestamp({
        timestamp_ist: rawPayload.timestamp_ist as string | undefined,
        created_at: rawPayload.created_at as string | undefined,
        timestamp: (rawPayload.timestamp as string | number | undefined) ?? undefined,
      });
      timestampIst = ts.iso || undefined;

      const listCandidate =
        rawPayload.users ??
        rawPayload.presence ??
        rawPayload.online_users ??
        rawPayload.online_user_ids ??
        rawPayload.onlineIds ??
        rawPayload.items;

      if (Array.isArray(listCandidate)) {
        listCandidate.forEach((item) => addEntry(item, true));
      } else if (isRecord(rawPayload.presence_map)) {
        Object.entries(rawPayload.presence_map).forEach(([k, v]) => {
          const uid = normalizePresenceUserId(k);
          if (uid && typeof v === 'boolean') {
            updates.set(uid, { userId: uid, isOnline: v });
          }
        });
      }

      if (Array.isArray(rawPayload.offline_user_ids)) {
        rawPayload.offline_user_ids.forEach((item) => addEntry(item, false));
      }

      if (!listCandidate && !rawPayload.presence_map && !rawPayload.offline_user_ids) {
        Object.entries(rawPayload).forEach(([k, v]) => {
          if (typeof v === 'boolean' && /^\d+$/.test(k)) {
            const uid = normalizePresenceUserId(k);
            if (uid) updates.set(uid, { userId: uid, isOnline: v });
          }
        });
      }
    } else {
      return null;
    }

    return {
      type: 'presence:list',
      updates: Array.from(updates.values()),
      isAuthoritativeSnapshot,
      companySlug,
      timestampIst,
    };
  }

  if (eventName === 'chat:new_message') {
    if (!isRecord(rawPayload)) return null;
    const chatId = readString(rawPayload, ['chat_id', 'chatId']);
    if (!chatId) return null;
    const rawChatType = readString(rawPayload, ['chat_type', 'chatType']);
    const chatType = inferChatType(rawChatType, chatId);
    const companySlug = normalizeCompanySlugValue(
      readString(rawPayload, ['company_slug', 'companySlug', 'tenant_slug']),
    );
    const idVals = ['id', 'msg_id', 'message_id']
      .map((k) => readString(rawPayload, [k]))
      .filter((v): v is string => Boolean(v));
    if (idVals.length === 0 || new Set(idVals).size > 1) {
      return null;
    }
    const msgId = idVals[0];
    const parsedMessage = normalizeChatMessageRecord(rawPayload, chatId, currentUserId);
    const isCallLog = parsedMessage.messageType === 'call_log' || Boolean(parsedMessage.callLog);
    return {
      type: 'chat:new_message',
      chatId,
      chatType,
      companySlug,
      timestampIst: parsedMessage.timestamp || undefined,
      message: parsedMessage,
      isCallLog,
    };
  }

  if (eventName === 'chat:notification') {
    if (!isRecord(rawPayload)) return null;

    const msgData = isRecord(rawPayload.message_data)
      ? rawPayload.message_data
      : isRecord(rawPayload.message)
        ? rawPayload.message
        : rawPayload;

    const outerChatId = readString(rawPayload, ['chat_id', 'chatId']);
    const innerChatId = msgData !== rawPayload ? readString(msgData, ['chat_id', 'chatId']) : undefined;
    if (outerChatId && innerChatId && outerChatId !== innerChatId) {
      return null;
    }
    const chatId = outerChatId || innerChatId;

    const outerChatTypeRaw = readString(rawPayload, ['chat_type', 'chatType']);
    const innerChatTypeRaw = msgData !== rawPayload ? readString(msgData, ['chat_type', 'chatType']) : undefined;
    const outerChatType = outerChatTypeRaw ? inferChatType(outerChatTypeRaw, chatId) : undefined;
    const innerChatType = innerChatTypeRaw ? inferChatType(innerChatTypeRaw, chatId) : undefined;
    if (outerChatType && innerChatType && outerChatType !== innerChatType) {
      return null;
    }
    const rawChatType = outerChatTypeRaw || innerChatTypeRaw;
    const chatType = inferChatType(rawChatType, chatId);

    const companySlug = normalizeCompanySlugValue(
      readString(rawPayload, ['company_slug', 'companySlug', 'tenant_slug']) ||
        readString(msgData, ['company_slug', 'companySlug']),
    );
    const recipientUserId = normalizePresenceUserId(
      rawPayload.recipient_id ??
        rawPayload.recipient_user_id ??
        rawPayload.target_user_id ??
        msgData.recipient_id,
    ) || undefined;

    const senderId =
      normalizePresenceUserId(
        rawPayload.sender_id ??
          msgData.sender_id ??
          msgData.user_id ??
          (isRecord(msgData.sender) ? msgData.sender.user_id ?? msgData.sender.id : undefined),
      ) || undefined;

    const senderName =
      readString(msgData, ['sender_name', 'name']) ||
      readString(rawPayload, ['sender_name', 'name']) ||
      (isRecord(msgData.sender) ? readString(msgData.sender, ['name', 'full_name']) : undefined);

    const rawRole = (
      readString(msgData, ['sender_role', 'role']) ||
      readString(rawPayload, ['sender_role', 'role']) ||
      (isRecord(msgData.sender) ? readString(msgData.sender, ['role']) : undefined) ||
      'employee'
    )
      .toLowerCase()
      .replace(' ', '') as UserRole;

    const senderEmployeeId =
      readString(msgData, ['sender_employee_id', 'employee_id']) ||
      readString(rawPayload, ['sender_employee_id', 'employee_id']);

    const senderAvatar = resolveSafeProfilePhotoUrl(
      readString(msgData, ['sender_profile_photo', 'profile_photo', 'sender_avatar', 'avatar']) ||
        readString(rawPayload, ['sender_profile_photo', 'profile_photo', 'sender_avatar', 'avatar']) ||
        (isRecord(msgData.sender)
          ? readString(msgData.sender, ['profile_photo', 'avatar'])
          : undefined),
    );

    const groupName = readString(rawPayload, ['group_name', 'groupName', 'chat_name', 'chatName']);
    const groupAvatar = resolveSafeProfilePhotoUrl(
      readString(rawPayload, ['group_avatar', 'groupAvatar', 'chat_avatar']),
    );

    const ts = normalizeChatTimestamp({
      timestamp_ist: (msgData.timestamp_ist ?? rawPayload.timestamp_ist) as string | undefined,
      created_at: (msgData.created_at ?? rawPayload.created_at) as string | undefined,
      timestamp: (msgData.timestamp ?? rawPayload.timestamp) as string | number | undefined,
      time_ist: (msgData.time_ist ?? rawPayload.time_ist) as string | undefined,
    });

    const outerAliasVals = ['msg_id', 'message_id']
      .map((k) => readString(rawPayload, [k]))
      .filter((v): v is string => Boolean(v));
    if (new Set(outerAliasVals).size > 1) {
      return null;
    }
    const innerAliasVals =
      msgData !== rawPayload
        ? ['id', 'msg_id', 'message_id']
            .map((k) => readString(msgData, [k]))
            .filter((v): v is string => Boolean(v))
        : [];
    if (new Set(innerAliasVals).size > 1) {
      return null;
    }
    const outerMsgId = outerAliasVals[0];
    const innerMsgId = innerAliasVals[0];
    if (outerMsgId && innerMsgId && outerMsgId !== innerMsgId) {
      return null;
    }
    const msgId = innerMsgId || outerMsgId || readString(rawPayload, ['id']);
    const hasEmbeddedMessage = Boolean(
      msgId &&
        chatId &&
        (msgData.content !== undefined ||
          msgData.file_url !== undefined ||
          msgData.call_chat_log !== undefined ||
          msgData.message_type !== undefined),
    );

    let parsedMessage: ChatMessage | undefined;
    if (hasEmbeddedMessage && chatId) {
      const mergedRawMsg: Record<string, unknown> = {
        ...msgData,
        id: msgId,
        chat_id: chatId,
        sender_id: msgData.sender_id ?? senderId,
        sender_name: msgData.sender_name ?? senderName,
        sender_role: msgData.sender_role ?? rawRole,
        sender_employee_id: msgData.sender_employee_id ?? senderEmployeeId,
        sender_profile_photo: msgData.sender_profile_photo ?? senderAvatar,
        timestamp_ist: msgData.timestamp_ist ?? rawPayload.timestamp_ist,
        created_at: msgData.created_at ?? rawPayload.created_at,
        timestamp: msgData.timestamp ?? rawPayload.timestamp,
        time_ist: msgData.time_ist ?? rawPayload.time_ist,
      };
      parsedMessage = normalizeChatMessageRecord(mergedRawMsg, chatId, currentUserId);
    }

    if (!chatId && !parsedMessage) {
      return null;
    }

    return {
      type: 'chat:notification',
      chatId,
      chatType,
      senderId,
      senderName,
      senderRole: rawRole,
      senderEmployeeId,
      senderAvatar,
      recipientUserId,
      companySlug,
      groupName,
      groupAvatar,
      timestampIst: ts.iso || undefined,
      message: parsedMessage,
      needsReconciliation: !parsedMessage || !chatId,
    };
  }

  return null;
}

export interface ChatRealtimeSubscriptionScope {
  userId: string;
  companySlug: string;
  scopeKey: string;
  onEvent: (event: ParsedChatRealtimeEvent, meta: SignalingEventMeta) => void;
  onReconnect?: (meta: SignalingEventMeta) => void;
  onStatusChange?: (status: SignalingCapabilities) => void;
}

/**
 * Lightweight chat Socket.IO subscription adapter layered over the shared
 * authenticated CallSignalingService transport.
 *
 * Architectural guarantee:
 * - Zero parallel Socket.IO clients when `CallSignalingService` is active.
 * - Unsubscribing Chat listeners removes ONLY Chat's registered callbacks and NEVER
 *   disconnects the shared socket or interrupts active/incoming call signaling.
 */
export class ChatRealtimeService {
  private transport: ChatRealtimeTransport;

  constructor(transport?: ChatRealtimeTransport) {
    this.transport = transport ?? {
      subscribeEvent: (eventName, listener) =>
        callSignalingService.subscribeEvent(eventName, listener),
      subscribeStatus: (listener) => callSignalingService.subscribeStatus(listener),
      subscribeReconnect: (listener) => callSignalingService.subscribeReconnect(listener),
      getCapabilities: () => callSignalingService.getCapabilities(),
      getActiveSessionMeta: () => callSignalingService.getActiveSessionMeta(),
    };
  }

  getCapabilities(): SignalingCapabilities {
    return this.transport.getCapabilities();
  }

  subscribeScoped(scope: ChatRealtimeSubscriptionScope): () => void {
    const cleanUserId = normalizePresenceUserId(scope.userId) || scope.userId.trim();
    const cleanCompanySlug = (scope.companySlug || '').trim().toLowerCase();
    const cleanScopeKey = scope.scopeKey.trim();
    let active = true;

    const isMetaInScope = (meta: SignalingEventMeta, eventCompanySlug?: string): boolean => {
      if (!active) return false;
      const metaUid = meta.userId ? normalizePresenceUserId(meta.userId) || meta.userId.trim() : '';
      if (metaUid && metaUid !== cleanUserId) {
        return false;
      }
      if (meta.scopeKey && cleanScopeKey && meta.scopeKey !== cleanScopeKey) {
        return false;
      }
      if (eventCompanySlug && cleanCompanySlug && eventCompanySlug !== cleanCompanySlug) {
        return false;
      }
      return true;
    };

    const unsubs: Array<() => void> = [];

    for (const eventName of BACKEND_CHAT_SOCKET_EVENTS) {
      unsubs.push(
        this.transport.subscribeEvent(eventName, (_evt, rawPayload, meta) => {
          if (!active) return;
          const parsed = parseBackendChatSocketEvent(eventName, rawPayload, cleanUserId);
          if (!parsed) return;
          if (!isMetaInScope(meta, parsed.companySlug)) return;
          if (
            parsed.type === 'chat:notification' &&
            parsed.recipientUserId &&
            parsed.recipientUserId !== cleanUserId
          ) {
            return;
          }
          scope.onEvent(parsed, meta);
        }),
      );
    }

    if (scope.onReconnect) {
      const reconnectCb = scope.onReconnect;
      unsubs.push(
        this.transport.subscribeReconnect((meta) => {
          if (!isMetaInScope(meta)) return;
          reconnectCb(meta);
        }),
      );
    }

    if (scope.onStatusChange) {
      const statusCb = scope.onStatusChange;
      unsubs.push(
        this.transport.subscribeStatus((status) => {
          if (!active) return;
          statusCb(status);
        }),
      );
    }

    return () => {
      active = false;
      unsubs.forEach((unsub) => unsub());
    };
  }
}

export const chatRealtimeService = new ChatRealtimeService();
