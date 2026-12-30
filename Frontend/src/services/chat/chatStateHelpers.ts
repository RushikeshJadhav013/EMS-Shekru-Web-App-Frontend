import { parseISTInstant } from '@/utils/istCalendar';
import { formatCallDuration } from '@/hooks/calling/useCallTimer';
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

  /**
   * Non-mutating lookup safe for use inside pure React state updaters.
   * Never deletes expired entries or mutates internal map state.
   */
  hasReadOnly(key: string, nowMs: number = Date.now()): boolean {
    const ts = this.entries.get(key);
    if (ts === undefined) return false;
    return nowMs - ts < this.ttlMs;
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
  const resolvedOutcome = keepPrevOutcome
    ? prev.outcome
    : incoming.outcome !== 'unknown'
      ? incoming.outcome
      : prev.outcome;
  const incomingIsNegativePersonalized =
    incoming.outcome === 'missed' || incoming.outcome === 'rejected';
  const resolvedDuration = prevIsNegativePersonalized
    ? prev.durationSeconds
    : incomingIsNegativePersonalized
      ? null
      : incoming.durationSeconds !== undefined && incoming.durationSeconds !== null
        ? incoming.durationSeconds
        : prev.durationSeconds;
  const gainedValidDuration =
    !prevIsNegativePersonalized &&
    (prev.durationSeconds === undefined || prev.durationSeconds === null) &&
    typeof resolvedDuration === 'number' &&
    Number.isFinite(resolvedDuration) &&
    resolvedDuration >= 0;
  let resolvedSummaryText = keepPrevOutcome
    ? (prev.summaryText || incoming.summaryText)
    : (incoming.summaryText || prev.summaryText);
  if (
    gainedValidDuration &&
    resolvedSummaryText &&
    !/\b\d{1,3}:\d{2}(?::\d{2})?\b/.test(resolvedSummaryText) &&
    (resolvedOutcome === 'ended' || resolvedOutcome === 'completed')
  ) {
    resolvedSummaryText = `${resolvedSummaryText} • ${formatCallDuration(resolvedDuration)}`;
  }
  return {
    ...prev,
    ...incoming,
    callId: incoming.callId ?? prev.callId,
    callType: incoming.callType !== 'unknown' ? incoming.callType : prev.callType,
    callMode: incoming.callMode ?? prev.callMode,
    outcome: resolvedOutcome,
    eventKind: keepPrevOutcome ? prev.eventKind : incoming.eventKind ?? prev.eventKind,
    participantStatus: incoming.participantStatus ?? prev.participantStatus,
    direction: incoming.direction ?? prev.direction,
    durationSeconds: resolvedDuration,
    initiatedBy: incoming.initiatedBy ?? prev.initiatedBy,
    initiatorName: incoming.initiatorName ?? prev.initiatorName,
    groupName: incoming.groupName ?? prev.groupName,
    startedAt: incoming.startedAt ?? prev.startedAt,
    connectedAt: incoming.connectedAt ?? prev.connectedAt,
    endedAt: incoming.endedAt ?? prev.endedAt,
    canRejoin: incoming.canRejoin ?? prev.canRejoin,
    summaryText: resolvedSummaryText,
  };
}

/**
 * Builds a scope- and chat-type-isolated deduplication key so identical chat or message
 * IDs across companies, employees, or private/group chat types cannot collide.
 */
export function buildScopedChatMessageKey(
  scopeKey: string,
  chatId: string,
  msgId: string,
  chatType?: 'individual' | 'group',
): string {
  const cleanScope = String(scopeKey || '').trim();
  const cleanChat = String(chatId || '').trim();
  const cleanMsg = String(msgId || '').trim();
  if (!cleanScope || !cleanChat || !cleanMsg) return '';
  return chatType ? `${cleanScope}:${chatType}:${cleanChat}:${cleanMsg}` : `${cleanScope}:${cleanChat}:${cleanMsg}`;
}

/**
 * Non-mutating scope- and chat-type-isolated lookup across typed and legacy keys.
 */
export function hasScopedChatMessageKey(
  cache: BoundedChatKeyCache | undefined,
  scopeKey: string,
  chatId: string,
  msgId: string,
  chatType?: 'individual' | 'group',
  nowMs?: number,
): boolean {
  if (!cache || !scopeKey || !chatId || !msgId) return false;
  const typedKey = buildScopedChatMessageKey(scopeKey, chatId, msgId, chatType);
  if (typedKey && cache.hasReadOnly(typedKey, nowMs)) return true;
  if (chatType) {
    const legacyKey = buildScopedChatMessageKey(scopeKey, chatId, msgId);
    if (legacyKey && cache.hasReadOnly(legacyKey, nowMs)) return true;
  }
  return false;
}

/**
 * Pure production guard determining whether an asynchronously resolved
 * `loadMessages()` response is still valid for the active session and chat.
 */
export function shouldApplyLoadedMessagesResponse(params: {
  expectedRequestGen: number;
  currentRequestGen: number | undefined;
  expectedScopeKey: string;
  currentScopeKey: string;
  expectedChatId: string;
  expectedChatType?: 'individual' | 'group';
  activeChat: Pick<Chat, 'id' | 'type'> | null | undefined;
  expectedScopeGen?: number;
  currentScopeGen?: number;
}): boolean {
  const {
    expectedRequestGen,
    currentRequestGen,
    expectedScopeKey,
    currentScopeKey,
    expectedChatId,
    expectedChatType,
    activeChat,
    expectedScopeGen,
    currentScopeGen,
  } = params;
  if (
    expectedScopeGen !== undefined &&
    currentScopeGen !== undefined &&
    currentScopeGen !== expectedScopeGen
  ) {
    return false;
  }
  if (!expectedScopeKey || currentScopeKey !== expectedScopeKey) {
    return false;
  }
  if (currentRequestGen !== expectedRequestGen) {
    return false;
  }
  if (!activeChat || String(activeChat.id) !== String(expectedChatId)) {
    return false;
  }
  if (expectedChatType && activeChat.type !== expectedChatType) {
    return false;
  }
  return true;
}

/**
 * Coalesces concurrent silent refresh requests per scope while allowing
 * retries after failure and preventing stale completions from clearing a
 * newer flight.
 */
export class SilentRefreshFlightCoordinator {
  private current: { scopeKey: string; promise: Promise<void> } | null = null;

  getActive(scopeKey: string): Promise<void> | null {
    return this.current && this.current.scopeKey === scopeKey ? this.current.promise : null;
  }

  run(scopeKey: string, silent: boolean, task: () => Promise<void>): Promise<void> {
    if (silent && this.current?.scopeKey === scopeKey) {
      return this.current.promise;
    }
    let inner: Promise<void>;
    try {
      inner = task();
    } catch (err) {
      inner = Promise.reject(err);
    }
    const flight = inner.finally(() => {
      if (this.current?.promise === flight) {
        this.current = null;
      }
    });
    this.current = { scopeKey, promise: flight };
    return flight;
  }

  reset(): void {
    this.current = null;
  }
}

/**
 * Executes the evaluated notification decision against injected side-effect
 * callbacks so unit tests can assert real callback invocations directly.
 */
export function executeIncomingChatNotificationEffects(params: {
  decision: IncomingNotificationDecision;
  playSound: () => void;
  showDesktop: () => void | Promise<unknown>;
}): { soundInvoked: boolean; desktopInvoked: boolean } {
  const { decision, playSound, showDesktop } = params;
  if (!decision.shouldNotify) {
    return { soundInvoked: false, desktopInvoked: false };
  }
  let soundInvoked = false;
  let desktopInvoked = false;
  if (decision.shouldPlaySound) {
    playSound();
    soundInvoked = true;
  }
  if (decision.shouldShowDesktop) {
    void showDesktop();
    desktopInvoked = true;
  }
  return { soundInvoked, desktopInvoked };
}

/**
 * Single authoritative recency sort used by both state helpers and `ChatList.tsx`.
 * Sorts by `updatedAt || createdAt` descending; invalid timestamps fall back to `0`
 * and preserve original relative order (ES2019+ stable sort).
 */
export function sortChatsByRecency(chats: Chat[]): Chat[] {
  return [...chats].sort((a, b) => {
    const dateA = getTimestampMsSafe(a.updatedAt || a.createdAt) ?? 0;
    const dateB = getTimestampMsSafe(b.updatedAt || b.createdAt) ?? 0;
    return dateB - dateA;
  });
}

export interface IncomingNotificationDecision {
  dedupKey: string;
  isDuplicateMessage: boolean;
  shouldRecordSeen: boolean;
  shouldNotify: boolean;
  shouldPlaySound: boolean;
  shouldShowDesktop: boolean;
  suppressedReason?:
    | 'invalid'
    | 'duplicate'
    | 'notifications_disabled'
    | 'already_read'
    | 'deleted'
    | 'own_message'
    | 'focused_chat';
}

/**
 * Evaluates duplicate classification and user-visible notification side effects
 * using the actual bounded caches before any downstream helper or alert runs.
 */
export function evaluateIncomingChatNotificationDecision(params: {
  scopeKey: string;
  chatId?: string | null;
  chatType?: 'individual' | 'group';
  msg?: Pick<ChatMessage, 'id' | 'chatId' | 'senderId' | 'isRead' | 'deletedAt'> | null;
  currentUserId?: string | number | null;
  isSameChatFocused: boolean;
  notificationsEnabled: boolean;
  isRingingActive: boolean;
  seenCache: BoundedChatKeyCache;
  recentlyReadCache?: BoundedChatKeyCache;
  recentlyDeletedCache?: BoundedChatKeyCache;
  commitSeen?: boolean;
}): IncomingNotificationDecision {
  const {
    scopeKey,
    msg,
    currentUserId,
    isSameChatFocused,
    notificationsEnabled,
    isRingingActive,
    seenCache,
    recentlyReadCache,
    recentlyDeletedCache,
    commitSeen = true,
  } = params;
  const chatId = String(params.chatId || msg?.chatId || '').trim();
  const msgId = String(msg?.id || '').trim();
  const dedupKey = buildScopedChatMessageKey(scopeKey, chatId, msgId, params.chatType);
  const legacyKey = params.chatType
    ? buildScopedChatMessageKey(scopeKey, chatId, msgId)
    : '';

  if (!currentUserId || !msg || !dedupKey) {
    return {
      dedupKey,
      isDuplicateMessage: false,
      shouldRecordSeen: false,
      shouldNotify: false,
      shouldPlaySound: false,
      shouldShowDesktop: false,
      suppressedReason: 'invalid',
    };
  }

  const isDuplicate =
    seenCache.has(dedupKey) || (legacyKey ? seenCache.has(legacyKey) : false);
  if (isDuplicate) {
    return {
      dedupKey,
      isDuplicateMessage: true,
      shouldRecordSeen: false,
      shouldNotify: false,
      shouldPlaySound: false,
      shouldShowDesktop: false,
      suppressedReason: 'duplicate',
    };
  }

  if (commitSeen) {
    seenCache.add(dedupKey);
  }

  if (!notificationsEnabled) {
    return {
      dedupKey,
      isDuplicateMessage: false,
      shouldRecordSeen: true,
      shouldNotify: false,
      shouldPlaySound: false,
      shouldShowDesktop: false,
      suppressedReason: 'notifications_disabled',
    };
  }

  const isDeleted = Boolean(
    msg.deletedAt ||
      recentlyDeletedCache?.has(dedupKey) ||
      (legacyKey && recentlyDeletedCache?.has(legacyKey)),
  );
  if (isDeleted) {
    return {
      dedupKey,
      isDuplicateMessage: false,
      shouldRecordSeen: true,
      shouldNotify: false,
      shouldPlaySound: false,
      shouldShowDesktop: false,
      suppressedReason: 'deleted',
    };
  }

  const isAlreadyRead = Boolean(
    msg.isRead ||
      recentlyReadCache?.has(dedupKey) ||
      (legacyKey && recentlyReadCache?.has(legacyKey)),
  );
  if (isAlreadyRead) {
    return {
      dedupKey,
      isDuplicateMessage: false,
      shouldRecordSeen: true,
      shouldNotify: false,
      shouldPlaySound: false,
      shouldShowDesktop: false,
      suppressedReason: 'already_read',
    };
  }

  const isOwn =
    Boolean(msg.senderId) &&
    normalizePresenceUserId(msg.senderId) === normalizePresenceUserId(currentUserId);
  if (isOwn) {
    return {
      dedupKey,
      isDuplicateMessage: false,
      shouldRecordSeen: true,
      shouldNotify: false,
      shouldPlaySound: false,
      shouldShowDesktop: false,
      suppressedReason: 'own_message',
    };
  }

  if (isSameChatFocused) {
    return {
      dedupKey,
      isDuplicateMessage: false,
      shouldRecordSeen: true,
      shouldNotify: false,
      shouldPlaySound: false,
      shouldShowDesktop: false,
      suppressedReason: 'focused_chat',
    };
  }

  return {
    dedupKey,
    isDuplicateMessage: false,
    shouldRecordSeen: true,
    shouldNotify: true,
    shouldPlaySound: !isRingingActive,
    shouldShowDesktop: true,
  };
}

/**
 * Reconciles REST-fetched message history with existing local state while:
 * - Preserving stronger personalized `callLog` metadata (e.g. `missed`/`rejected`/`left`).
 * - Never resurrecting messages explicitly deleted locally while REST was in flight.
 * - Retaining unsent optimistic messages and recent socket messages not yet reflected in REST.
 * - Preserving local read-state guards against stale REST polls.
 */
export function reconcileLoadedMessagesWithLocal(params: {
  existingMessages: ChatMessage[];
  serverMessages: ChatMessage[];
  chatId: string;
  chatType?: 'individual' | 'group';
  scopeKey: string;
  nowMs: number;
  recentlyReadCache?: BoundedChatKeyCache;
  recentlyDeletedCache?: BoundedChatKeyCache;
}): ChatMessage[] {
  const {
    existingMessages,
    serverMessages,
    chatId,
    chatType,
    scopeKey,
    nowMs,
    recentlyReadCache,
    recentlyDeletedCache,
  } = params;
  const cleanChatId = String(chatId || '').trim();
  const sameChatPrev = existingMessages.filter((m) => String(m.chatId) === cleanChatId);

  const isRecentlyDeleted = (msgId: string): boolean =>
    hasScopedChatMessageKey(recentlyDeletedCache, scopeKey, cleanChatId, msgId, chatType, nowMs);

  const isRecentlyRead = (msgId: string): boolean =>
    hasScopedChatMessageKey(recentlyReadCache, scopeKey, cleanChatId, msgId, chatType, nowMs);

  let mergedList: ChatMessage[] = serverMessages
    .filter((sm) => !isRecentlyDeleted(String(sm.id || '').trim()))
    .map((sm) => {
      const localMatch = sameChatPrev.find((pm) => String(pm.id) === String(sm.id));
      let base: ChatMessage = sm;
      if (localMatch) {
        const mergedWithCallLog =
          localMatch.messageType === 'call_log' || sm.messageType === 'call_log'
            ? (mergeOrDeduplicateMessages([localMatch], sm)[0] ?? sm)
            : sm;
        base =
          localMatch.content.length > mergedWithCallLog.content.length &&
          mergedWithCallLog.messageType !== 'call_log'
            ? {
                ...mergedWithCallLog,
                content: localMatch.content,
                messageType: localMatch.messageType,
              }
            : mergedWithCallLog;
      }
      return isRecentlyRead(String(sm.id || '').trim()) && !base.isRead
        ? { ...base, isRead: true }
        : base;
    });

  const localAndRecent = sameChatPrev.filter((m) => {
    const idStr = String(m.id || '').trim();
    if (isRecentlyDeleted(idStr)) return false;
    if (typeof m.id === 'string' && m.id.startsWith('local_')) {
      const lmMs = getTimestampMsSafe(m.timestamp) ?? 0;
      return !mergedList.some((sm) => {
        if (sm.senderId !== m.senderId || sm.messageType !== m.messageType) return false;
        const sameContent = m.messageType === 'text' ? sm.content === m.content : true;
        if (!sameContent) return false;
        const smMs = getTimestampMsSafe(sm.timestamp);
        return smMs !== null ? Math.abs(smMs - lmMs) < 120_000 : true;
      });
    }
    if (idStr && !mergedList.some((sm) => String(sm.id) === idStr)) {
      const msgMs = getTimestampMsSafe(m.timestamp);
      return msgMs !== null && Math.abs(nowMs - msgMs) < 30_000;
    }
    return false;
  });

  for (const extra of localAndRecent) {
    mergedList = mergeOrDeduplicateMessages(mergedList, extra);
  }

  return mergedList;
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
    recentlyDeletedChatMsgs?: BoundedChatKeyCache;
    scopeKey?: string;
    activeVisibleChatId?: string | null;
    nowMs?: number;
  } = {},
): Chat[] {
  return fetchedChats.map((fc) => {
    const localMatch = prevChats.find((p) => String(p.id) === String(fc.id) && p.type === fc.type);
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

    const rawEffectiveLastMsg = keepLocalMsg ? localMatch.lastMessage : fc.lastMessage;
    const isEffectiveDeleted = Boolean(
      rawEffectiveLastMsg?.id &&
        options.recentlyDeletedChatMsgs &&
        options.scopeKey &&
        hasScopedChatMessageKey(
          options.recentlyDeletedChatMsgs,
          options.scopeKey,
          fc.id,
          rawEffectiveLastMsg.id,
          fc.type,
          options.nowMs,
        ),
    );
    const effectiveLastMsg = isEffectiveDeleted ? undefined : rawEffectiveLastMsg;
    const isLocallyMarkedRead = Boolean(
      effectiveLastMsg?.id &&
        options.recentlyReadChatMsgs &&
        options.scopeKey &&
        hasScopedChatMessageKey(
          options.recentlyReadChatMsgs,
          options.scopeKey,
          fc.id,
          effectiveLastMsg.id,
          fc.type,
          options.nowMs,
        ),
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
  const next = [...chats];
  next[existingIdx] = updatedChat;
  return sortChatsByRecency(next);
}

/**
 * Reconciles a shared room `chat:new_message` call log event into the chat sidebar
 * without incrementing unread counts, triggering notifications, or downgrading an
 * existing personalized `missed`/`rejected` preview.
 * Moves the chat to its chronological recency position when a genuinely newer
 * call log advances `updatedAt`, and updates in place for same-ID enrichment.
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
  return isSameLastMessage ? next : sortChatsByRecency(next);
}
