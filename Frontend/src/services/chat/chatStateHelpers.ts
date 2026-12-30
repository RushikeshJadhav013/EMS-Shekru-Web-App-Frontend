import { parseISTInstant } from '@/utils/istCalendar';
import { normalizePresenceUserId } from '@/services/chat/chatRealtimeService';
import type { ParsedChatNotificationEvent, ParsedPresenceListEvent } from '@/services/chat/chatRealtimeService';
import type { Chat, ChatMessage, ChatParticipant, User } from '@/types';

/**
 * Bounded insertion-ordered key/value cache for chat deduplication and read-state guards.
 * Prevents unbounded heap growth across long-lived browser sessions.
 */
export class BoundedChatKeyCache {
  private entries = new Map<string, number>();
  private maxSize: number;
  private ttlMs: number;

  constructor(options: { maxSize?: number; ttlMs?: number } = {}) {
    this.maxSize = Math.max(1, options.maxSize ?? 600);
    this.ttlMs = Math.max(1_000, options.ttlMs ?? 15 * 60_000);
  }

  private prune(nowMs: number): void {
    for (const [key, ts] of this.entries) {
      if (nowMs - ts >= this.ttlMs) {
        this.entries.delete(key);
      }
    }
    while (this.entries.size > this.maxSize) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  has(key: string, nowMs: number = Date.now()): boolean {
    const ts = this.entries.get(key);
    if (ts === undefined) return false;
    if (nowMs - ts >= this.ttlMs) {
      this.entries.delete(key);
      return false;
    }
    return true;
  }

  add(key: string, nowMs: number = Date.now()): void {
    if (!key) return;
    if (this.entries.has(key)) {
      this.entries.delete(key);
    }
    this.entries.set(key, nowMs);
    this.prune(nowMs);
  }

  clear(): void {
    this.entries.clear();
  }

  size(): number {
    return this.entries.size;
  }
}

export function getTimestampMsSafe(ts?: string | null): number | null {
  const parsed = parseISTInstant(ts);
  return parsed ? parsed.getTime() : null;
}

const TERMINAL_CALL_OUTCOMES = new Set([
  'completed',
  'ended',
  'missed',
  'rejected',
  'cancelled',
  'failed',
]);

function isRichStructuredCallLog(log: ChatMessage['callLog']): boolean {
  if (!log) return false;
  return (
    log.callMode !== undefined ||
    log.initiatedBy !== undefined ||
    log.participantStatus !== undefined ||
    log.startedAt !== undefined ||
    log.connectedAt !== undefined ||
    log.endedAt !== undefined
  );
}

function mergeCallLogMetadata(
  prev: ChatMessage['callLog'],
  incoming: ChatMessage['callLog'],
): ChatMessage['callLog'] {
  if (!prev) return incoming;
  if (!incoming) return prev;
  const prevIsRich = isRichStructuredCallLog(prev);
  const incomingIsRich = isRichStructuredCallLog(incoming);
  // A weaker legacy call-event-* record must NEVER overwrite authoritative
  // rich structured fields in either arrival order (REST->Socket or Socket->REST).
  if (prevIsRich && !incomingIsRich) {
    return {
      ...incoming,
      ...prev,
      callId: prev.callId ?? incoming.callId,
      callType: prev.callType !== 'unknown' ? prev.callType : incoming.callType,
      callMode: prev.callMode ?? incoming.callMode,
      outcome: prev.outcome !== 'unknown' ? prev.outcome : incoming.outcome,
      eventKind: prev.eventKind ?? incoming.eventKind,
      durationSeconds:
        prev.durationSeconds !== undefined ? prev.durationSeconds : incoming.durationSeconds,
      summaryText: prev.summaryText || incoming.summaryText,
    };
  }
  if (!prevIsRich && incomingIsRich) {
    return {
      ...prev,
      ...incoming,
      callId: incoming.callId ?? prev.callId,
      callType: incoming.callType !== 'unknown' ? incoming.callType : prev.callType,
      callMode: incoming.callMode ?? prev.callMode,
      outcome: incoming.outcome !== 'unknown' ? incoming.outcome : prev.outcome,
      eventKind: incoming.eventKind ?? prev.eventKind,
      durationSeconds:
        incoming.durationSeconds !== undefined ? incoming.durationSeconds : prev.durationSeconds,
      summaryText: incoming.summaryText || prev.summaryText,
    };
  }
  const prevIsTerminal = TERMINAL_CALL_OUTCOMES.has(prev.outcome);
  const incomingIsNonTerminal = incoming.outcome === 'ongoing' || incoming.outcome === 'unknown';
  const keepPrevPersonalized = Boolean(prev.participantStatus) && !incoming.participantStatus;
  const prevIsNegativePersonalized =
    keepPrevPersonalized && (prev.outcome === 'missed' || prev.outcome === 'rejected');
  const keepPrevOutcome = (prevIsTerminal && incomingIsNonTerminal) || keepPrevPersonalized;
  return {
    ...prev,
    ...incoming,
    callId: incoming.callId ?? prev.callId,
    callType: incoming.callType !== 'unknown' ? incoming.callType : prev.callType,
    callMode: incoming.callMode ?? prev.callMode,
    outcome: keepPrevOutcome ? prev.outcome : incoming.outcome !== 'unknown' ? incoming.outcome : prev.outcome,
    eventKind: keepPrevOutcome ? prev.eventKind : incoming.eventKind ?? prev.eventKind,
    participantStatus: incoming.participantStatus ?? prev.participantStatus,
    direction: incoming.direction ?? prev.direction,
    durationSeconds: prevIsNegativePersonalized
      ? prev.durationSeconds
      : incoming.durationSeconds !== undefined
        ? incoming.durationSeconds
        : prev.durationSeconds,
    initiatedBy: incoming.initiatedBy ?? prev.initiatedBy,
    initiatorName: incoming.initiatorName ?? prev.initiatorName,
    groupName: incoming.groupName ?? prev.groupName,
    startedAt: incoming.startedAt ?? prev.startedAt,
    connectedAt: incoming.connectedAt ?? prev.connectedAt,
    endedAt: incoming.endedAt ?? prev.endedAt,
    canRejoin: incoming.canRejoin ?? prev.canRejoin,
    summaryText: keepPrevOutcome ? (prev.summaryText || incoming.summaryText) : (incoming.summaryText || prev.summaryText),
  };
}

/**
 * Deduplicates and chronologically merges an incoming `ChatMessage` into existing
 * messages for a conversation:
 * - Same backend `id` enriches in-place rather than duplicating.
 * - Reconciles optimistic `local_*` message matching sender, type, and content within 120s.
 * - Never collapses distinct legitimate messages that merely share identical text.
 */
export function mergeOrDeduplicateMessages(
  existing: ChatMessage[],
  incoming: ChatMessage,
): ChatMessage[] {
  if (!incoming || !incoming.chatId) return existing;

  const incomingIdStr = String(incoming.id || '').trim();
  const sameChatIdxById = incomingIdStr
    ? existing.findIndex(
        (m) => String(m.chatId) === String(incoming.chatId) && String(m.id) === incomingIdStr,
      )
    : -1;

  if (sameChatIdxById >= 0) {
    const prev = existing[sameChatIdxById];
    const preservedSystem =
      prev.isSystemMessage === true || incoming.isSystemMessage === true
        ? true
        : incoming.isSystemMessage;
    const preservedEditable =
      prev.isEditable === false || incoming.isEditable === false || preservedSystem === true
        ? false
        : incoming.isEditable ?? prev.isEditable;
    const merged: ChatMessage = {
      ...prev,
      ...incoming,
      senderName: incoming.senderName || prev.senderName,
      senderAvatar: incoming.senderAvatar || prev.senderAvatar,
      senderEmployeeId: incoming.senderEmployeeId || prev.senderEmployeeId,
      callLog: mergeCallLogMetadata(prev.callLog, incoming.callLog),
      isSystemMessage: preservedSystem,
      isEditable: preservedEditable,
      deletedAt: prev.deletedAt || incoming.deletedAt,
      timestamp: incoming.timestamp || prev.timestamp,
      isRead: Boolean(prev.isRead || incoming.isRead),
    };
    const next = [...existing];
    next[sameChatIdxById] = merged;
    return sortMessagesChronologically(next);
  }

  // Conservative call-log reconciliation:
  // Never collapse two distinct stable backend message IDs solely because they share callId
  // (a single call may emit separate started and ended messages).
  // Only fall back to (chatId, callId, eventKind) when stable backend identity is absent
  // and eventKind is explicitly present.
  const isSyntheticOrMissingId = (id: string) => !id || id.startsWith('call-log-') || id.startsWith('local_');
  if (
    incoming.messageType === 'call_log' &&
    incoming.callLog?.callId &&
    incoming.callLog?.eventKind &&
    isSyntheticOrMissingId(incomingIdStr)
  ) {
    const callIdx = existing.findIndex(
      (m) =>
        String(m.chatId) === String(incoming.chatId) &&
        m.messageType === 'call_log' &&
        m.callLog?.callId === incoming.callLog?.callId &&
        m.callLog?.eventKind === incoming.callLog?.eventKind &&
        isSyntheticOrMissingId(String(m.id || '').trim()),
    );
    if (callIdx >= 0) {
      const prev = existing[callIdx];
      const next = [...existing];
      next[callIdx] = {
        ...prev,
        ...incoming,
        id: incoming.id || prev.id,
        isSystemMessage: true,
        isEditable: false,
        callLog: incoming.callLog || prev.callLog,
      };
      return sortMessagesChronologically(next);
    }
  }

  // Reconcile matching optimistic `local_*` message
  const incomingMs = getTimestampMsSafe(incoming.timestamp);
  const optimisticIdx = existing.findIndex((m) => {
    if (String(m.chatId) !== String(incoming.chatId)) return false;
    if (typeof m.id !== 'string' || !m.id.startsWith('local_')) return false;
    if (String(m.senderId) !== String(incoming.senderId)) return false;
    if (m.messageType !== incoming.messageType) return false;
    if (m.messageType === 'text' && m.content !== incoming.content) return false;
    const optMs = getTimestampMsSafe(m.timestamp);
    return optMs !== null && incomingMs !== null ? Math.abs(incomingMs - optMs) < 120_000 : true;
  });

  const nextList =
    optimisticIdx >= 0
      ? existing.map((m, idx) => (idx === optimisticIdx ? incoming : m))
      : [...existing, incoming];

  return sortMessagesChronologically(nextList);
}

export function sortMessagesChronologically(messages: ChatMessage[]): ChatMessage[] {
  return [...messages].sort((a, b) => {
    const tsA = getTimestampMsSafe(a.timestamp);
    const tsB = getTimestampMsSafe(b.timestamp);
    if (tsA !== null && tsB !== null && tsA !== tsB) {
      return tsA - tsB;
    }
    return 0;
  });
}

export function applyPresenceTransitionToMap(
  currentMap: Record<string, boolean>,
  rawUserId: unknown,
  isOnline: boolean,
): Record<string, boolean> {
  const uid = normalizePresenceUserId(rawUserId);
  if (!uid) return currentMap;
  if (currentMap[uid] === isOnline) return currentMap;
  return {
    ...currentMap,
    [uid]: isOnline,
  };
}

export function applyPresenceListToMap(
  currentMap: Record<string, boolean>,
  event: ParsedPresenceListEvent,
): Record<string, boolean> {
  const next: Record<string, boolean> = event.isAuthoritativeSnapshot ? {} : { ...currentMap };
  let changed = event.isAuthoritativeSnapshot && Object.keys(currentMap).length !== event.updates.length;

  for (const item of event.updates) {
    const uid = normalizePresenceUserId(item.userId);
    if (!uid) continue;
    if (next[uid] !== item.isOnline) {
      changed = true;
    }
    next[uid] = item.isOnline;
  }

  return changed ? next : currentMap;
}

export function resolveUserOnlineStatus(
  userId: string | number | undefined | null,
  options: {
    presenceByUserId?: Record<string, boolean>;
    userRecord?: User | null;
    participantRecord?: ChatParticipant | null;
  } = {},
): boolean | undefined {
  const uid = normalizePresenceUserId(userId);
  if (uid && options.presenceByUserId && Object.prototype.hasOwnProperty.call(options.presenceByUserId, uid)) {
    return options.presenceByUserId[uid];
  }
  if (typeof options.participantRecord?.isOnline === 'boolean') {
    return options.participantRecord.isOnline;
  }
  if (typeof options.userRecord?.isOnline === 'boolean') {
    return options.userRecord.isOnline;
  }
  return undefined;
}

export function upsertChatSession(prevChats: Chat[], targetChat: Chat): Chat[] {
  const cleanId = String(targetChat.id || '').trim();
  if (!cleanId) return prevChats;
  const idx = prevChats.findIndex((c) => String(c.id) === cleanId);
  if (idx === -1) {
    return [targetChat, ...prevChats];
  }
  const existing = prevChats[idx];
  const merged: Chat = {
    ...existing,
    ...targetChat,
    name: targetChat.name || existing.name,
    groupAvatar: targetChat.groupAvatar || existing.groupAvatar,
    participants:
      targetChat.participants && targetChat.participants.length > 0
        ? targetChat.participants
        : existing.participants,
    lastMessage: targetChat.lastMessage || existing.lastMessage,
    updatedAt: targetChat.updatedAt || existing.updatedAt,
  };
  const rest = prevChats.filter((_, i) => i !== idx);
  return [merged, ...rest];
}

export function mergeChatsPreservingFreshState(
  prevChats: Chat[],
  fetchedChats: Chat[],
  options: {
    recentlyReadChatMsgs?: BoundedChatKeyCache;
    scopeKey?: string;
    activeVisibleChatId?: string | null;
  } = {},
): Chat[] {
  return fetchedChats.map((fc) => {
    const localMatch = prevChats.find((p) => String(p.id) === String(fc.id));
    if (!localMatch) return fc;

    const mergedParticipants =
      fc.participants.length > 0
        ? fc.participants.map((fp) => {
            const lp = localMatch.participants?.find((p) => String(p.userId) === String(fp.userId));
            if (!lp) return fp;
            return {
              ...fp,
              userName: fp.userName || lp.userName,
              employeeId: fp.employeeId || lp.employeeId,
              profilePhoto: fp.profilePhoto || lp.profilePhoto,
              isOnline: typeof fp.isOnline === 'boolean' ? fp.isOnline : lp.isOnline,
            };
          })
        : localMatch.participants;

    const localTime = getTimestampMsSafe(localMatch.lastMessage?.timestamp) ?? 0;
    const fetchedTime = getTimestampMsSafe(fc.lastMessage?.timestamp) ?? 0;
    const keepLocalMsg = Boolean(localMatch.lastMessage && localTime > fetchedTime);

    const effectiveLastMsg = keepLocalMsg ? localMatch.lastMessage : fc.lastMessage;
    const isLocallyMarkedRead = Boolean(
      effectiveLastMsg?.id &&
        options.recentlyReadChatMsgs &&
        options.scopeKey &&
        options.recentlyReadChatMsgs.has(`${options.scopeKey}:${fc.id}:${effectiveLastMsg.id}`),
    );
    const isActivelyOpenAndVisible = Boolean(
      options.activeVisibleChatId && String(options.activeVisibleChatId) === String(fc.id),
    );

    return {
      ...fc,
      name: fc.name || localMatch.name,
      groupAvatar: fc.groupAvatar || localMatch.groupAvatar,
      participants: mergedParticipants,
      lastMessage: effectiveLastMsg,
      updatedAt: keepLocalMsg
        ? localMatch.updatedAt || localMatch.lastMessage?.timestamp || fc.updatedAt
        : fc.updatedAt,
      unreadCount: isLocallyMarkedRead || isActivelyOpenAndVisible ? 0 : fc.unreadCount,
    };
  });
}

export function applyIncomingChatNotificationToChats(params: {
  chats: Chat[];
  event: ParsedChatNotificationEvent;
  currentUserId: string;
  isSameChatFocused: boolean;
  isDuplicateMessage: boolean;
}): Chat[] {
  const { chats, event, currentUserId, isSameChatFocused, isDuplicateMessage } = params;
  const chatId = event.chatId || event.message?.chatId;
  if (!chatId || !event.message) return chats;

  const isOwn =
    Boolean(event.senderId) &&
    normalizePresenceUserId(event.senderId) === normalizePresenceUserId(currentUserId);
  const existingIdx = chats.findIndex(
    (c) =>
      String(c.id) === String(chatId) &&
      (!event.chatType || c.type === event.chatType),
  );

  if (existingIdx === -1) {
    return chats;
  }

  const target = chats[existingIdx];
  const prevLastMs = getTimestampMsSafe(target.lastMessage?.timestamp) ?? 0;
  const nextMs = getTimestampMsSafe(event.message.timestamp) ?? 0;
  const isSameLastMessage =
    Boolean(target.lastMessage?.id) &&
    String(target.lastMessage!.id) === String(event.message.id);
  const shouldUpdateLastMessage =
    !target.lastMessage || isSameLastMessage || nextMs >= prevLastMs || !target.lastMessage.id;
  const nextLastMessage = isSameLastMessage
    ? mergeOrDeduplicateMessages([target.lastMessage!], event.message)[0] ?? event.message
    : event.message;

  const shouldIncrementUnread =
    !isDuplicateMessage && !isOwn && !isSameChatFocused && !event.message.isRead;
  const shouldMoveToTop =
    shouldUpdateLastMessage && !isSameLastMessage && !isDuplicateMessage;

  const updatedChat: Chat = {
    ...target,
    name: target.name || event.groupName || '',
    groupAvatar: target.groupAvatar || event.groupAvatar,
    lastMessage: shouldUpdateLastMessage ? nextLastMessage : target.lastMessage,
    updatedAt:
      shouldMoveToTop && event.message.timestamp
        ? event.message.timestamp
        : target.updatedAt,
    unreadCount: isSameChatFocused
      ? 0
      : shouldIncrementUnread
        ? (target.unreadCount || 0) + 1
        : target.unreadCount || 0,
  };

  if (!shouldMoveToTop) {
    const inPlace = [...chats];
    inPlace[existingIdx] = updatedChat;
    return inPlace;
  }
  const remaining = chats.filter((_, idx) => idx !== existingIdx);
  return [updatedChat, ...remaining];
}

/**
 * Reconciles a shared room `chat:new_message` call log event into the chat sidebar
 * without incrementing unread counts, triggering notifications, or downgrading an
 * existing personalized `missed`/`rejected` preview.
 */
export function applyIncomingCallLogToChats(params: {
  chats: Chat[];
  chatId: string;
  chatType?: 'individual' | 'group';
  message: ChatMessage;
}): Chat[] {
  const { chats, chatId, chatType, message } = params;
  const existingIdx = chats.findIndex(
    (c) => String(c.id) === String(chatId) && (!chatType || c.type === chatType),
  );
  if (existingIdx === -1) {
    return chats;
  }
  const target = chats[existingIdx];
  const isSameLastMessage =
    Boolean(target.lastMessage?.id) &&
    String(target.lastMessage!.id) === String(message.id);
  const prevLastMs = getTimestampMsSafe(target.lastMessage?.timestamp) ?? 0;
  const nextMs = getTimestampMsSafe(message.timestamp) ?? 0;
  if (!isSameLastMessage && target.lastMessage && target.lastMessage.id && nextMs < prevLastMs) {
    return chats;
  }
  const nextLastMessage = isSameLastMessage
    ? mergeOrDeduplicateMessages([target.lastMessage!], message)[0] ?? message
    : message;
  const updatedChat: Chat = {
    ...target,
    lastMessage: nextLastMessage,
    updatedAt:
      !isSameLastMessage && message.timestamp ? message.timestamp : target.updatedAt,
  };
  const next = [...chats];
  next[existingIdx] = updatedChat;
  return next;
}
