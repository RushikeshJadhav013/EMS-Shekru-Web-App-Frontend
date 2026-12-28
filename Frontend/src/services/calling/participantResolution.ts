import type { Chat } from '@/types';
import type { CallHistoryEntry } from '@/types/calling';
import { resolveSafeProfilePhotoUrl } from '@/lib/api';
import { isValidNumericEmployeeId, normalizeValidEmployeeId } from '@/utils/employeeLookup';

export const UNKNOWN_EMPLOYEE_LABEL = 'Unknown Employee';
export const UNKNOWN_GROUP_LABEL = 'Group Call';

export interface CachedEmployeeProfile {
  name: string;
  avatar?: string;
  role?: string;
  employeeCode?: string;
  isUnavailable?: boolean;
}

/**
 * Bounded, TTL-expiring cache for company-scoped employee directory lookups.
 * Prevents unbounded memory growth and stale cross-session/cross-company leakage.
 */
export class BoundedEmployeeProfileCache {
  private entries = new Map<string, { value: CachedEmployeeProfile; cachedAt: number }>();
  private readonly maxSize: number;
  private readonly ttlMs: number;
  private readonly nowFn: () => number;

  constructor(options?: { maxSize?: number; ttlMs?: number; now?: () => number }) {
    this.maxSize = Math.max(1, options?.maxSize ?? 250);
    this.ttlMs = Math.max(1_000, options?.ttlMs ?? 10 * 60_000);
    this.nowFn = options?.now ?? (() => Date.now());
  }

  private pruneExpired(now: number): void {
    this.entries.forEach((entry, key) => {
      if (now - entry.cachedAt >= this.ttlMs) {
        this.entries.delete(key);
      }
    });
  }

  set(userId: string, value: CachedEmployeeProfile): void {
    const key = String(userId).trim();
    if (!key) return;
    const now = this.nowFn();
    this.pruneExpired(now);
    if (this.entries.has(key)) {
      this.entries.delete(key);
    }
    this.entries.set(key, { value, cachedAt: now });
    while (this.entries.size > this.maxSize) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  get(userId: string): CachedEmployeeProfile | undefined {
    const key = String(userId).trim();
    if (!key) return undefined;
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (this.nowFn() - entry.cachedAt >= this.ttlMs) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.value;
  }

  has(userId: string): boolean {
    return this.get(userId) !== undefined;
  }

  delete(userId: string): boolean {
    return this.entries.delete(String(userId).trim());
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    this.pruneExpired(this.nowFn());
    return this.entries.size;
  }
}

export function isPlaceholderDisplayName(
  name?: string | null,
  rawId?: string | number | null,
): boolean {
  if (!name) return true;
  const trimmed = name.trim();
  if (!trimmed) return true;
  const lower = trimmed.toLowerCase();
  if (
    lower === 'string' ||
    lower === 'null' ||
    lower === 'undefined' ||
    lower === 'nan' ||
    lower === '[object object]' ||
    lower === 'chat user' ||
    lower === 'team member' ||
    lower === 'participant' ||
    lower === 'unknown' ||
    lower === 'unknown employee' ||
    lower === 'unknown user' ||
    lower === 'na' ||
    lower === 'n/a'
  ) {
    return true;
  }
  if (/^\d+$/.test(trimmed)) return true;
  if (/^user\s*#?\d+$/i.test(trimmed)) return true;
  if (/^member\s*#?\d+$/i.test(trimmed)) return true;
  if (/^emp[_:-]?\d+$/i.test(trimmed)) return true;
  if (/^(?:user|emp|member)[_:-][a-z0-9-]+$/i.test(trimmed)) return true;
  if (/^chat\s+(?:\d+[_-]\d+|[0-9a-f-]{8,}|\d+)$/i.test(trimmed)) return true;
  if (rawId !== undefined && rawId !== null && trimmed === String(rawId).trim()) {
    return true;
  }
  return false;
}

/**
 * Extracts a numeric user ID from LiveKit participant identity or JSON metadata.
 * Supports `"6"`, `"user_6"`, `"user-6"`, or JSON metadata `{ user_id | userId | id }`.
 */
export function extractNumericUserIdFromIdentity(
  identity?: string | null,
  metadata?: string | null,
): string | null {
  if (metadata && metadata.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(metadata) as Record<string, unknown>;
      const metaId = parsed.user_id ?? parsed.userId ?? parsed.id;
      const validMeta = normalizeValidEmployeeId(metaId);
      if (validMeta) return validMeta;
    } catch {
      // Ignore malformed LiveKit metadata JSON
    }
  }

  const trimmed = (identity || '').trim();
  if (!trimmed) return null;

  const directNumeric = normalizeValidEmployeeId(trimmed);
  if (directNumeric) return directNumeric;

  const prefixedMatch = trimmed.match(/^(?:user|emp|member)[_:-]([1-9]\d*)$/i);
  if (prefixedMatch?.[1]) {
    return prefixedMatch[1];
  }

  return null;
}

/**
 * Safely extracts the peer numeric user ID from an individual chat_id like `"1_6"`
 * when `chat.participants` is temporarily incomplete.
 */
export function derivePeerIdsFromIndividualChatId(
  chatId?: string | null,
  currentUserId?: string | number | null,
): string[] {
  const raw = (chatId || '').trim();
  if (!raw || !raw.includes('_')) return [];
  const parts = raw
    .split('_')
    .map((p) => p.trim())
    .filter((p) => isValidNumericEmployeeId(p));
  if (parts.length !== 2) return [];

  const currentStr = currentUserId !== undefined && currentUserId !== null
    ? String(currentUserId).trim()
    : '';
  const normalizedCurrent = extractNumericUserIdFromIdentity(currentStr) || currentStr;
  return parts.filter((id) => id !== normalizedCurrent);
}

export interface ParticipantDirectorySources {
  availableUsers: Array<{
    id?: string | number;
    name?: string;
    profilePhoto?: string;
    role?: string;
  }>;
  chats: Chat[];
  employeeCache: Pick<Map<string, CachedEmployeeProfile>, 'get'>;
}

export function resolveBestParticipantName(
  userId: string,
  options: {
    chatId?: string;
    preferredName?: string | null;
    livekitName?: string | null;
    existingName?: string | null;
    sources: ParticipantDirectorySources;
  },
): { name: string; avatar?: string; role?: string; isResolved: boolean } {
  const normalizedId = extractNumericUserIdFromIdentity(userId) || String(userId).trim();
  const { availableUsers, chats, employeeCache } = options.sources;

  const availMatch = availableUsers.find(
    (u) => String(u.id).trim() === normalizedId || String(u.id).trim() === String(userId).trim(),
  );
  const empMatch = employeeCache.get(normalizedId);

  const chatMatch = options.chatId
    ? chats.find((c) => String(c.id) === String(options.chatId))
    : undefined;
  const chatMemberMatch = chatMatch?.participants?.find(
    (p) => String(p.userId).trim() === normalizedId || String(p.userId).trim() === String(userId).trim(),
  );

  const candidates = [
    availMatch?.name,
    empMatch && !empMatch.isUnavailable ? empMatch.name : undefined,
    chatMemberMatch?.userName,
    options.preferredName,
    options.livekitName,
    options.existingName,
    chatMatch?.type === 'individual' ? chatMatch.name : undefined,
  ];

  const resolvedName = candidates.find(
    (c) => typeof c === 'string' && !isPlaceholderDisplayName(c, normalizedId),
  );

  const safeAvatar = resolveSafeProfilePhotoUrl(
    availMatch?.profilePhoto || empMatch?.avatar,
  );

  return {
    name: resolvedName ? resolvedName.trim() : `User ${normalizedId}`,
    avatar: safeAvatar,
    role: availMatch?.role || empMatch?.role || chatMemberMatch?.userRole,
    isResolved: Boolean(resolvedName),
  };
}

/**
 * Resolves the authoritative display name, peer user ID, and avatar for a call history entry
 * without leaking raw technical identities (`"Chat 1_6"`, `"User 6"`, `"undefined"`, `"[object Object]"`).
 */
export function resolveCallHistoryDisplayInfo(
  entry: CallHistoryEntry,
  options: {
    currentUserId?: string | number | null;
    sources: ParticipantDirectorySources;
  },
): {
  displayName: string;
  peerUserId?: string;
  peerAvatar?: string;
  isPeerResolved: boolean;
  needsEmployeeLookup: boolean;
} {
  const currentIdStr =
    options.currentUserId !== undefined && options.currentUserId !== null
      ? extractNumericUserIdFromIdentity(String(options.currentUserId)) ||
        String(options.currentUserId).trim()
      : '';
  const { chats, availableUsers, employeeCache } = options.sources;
  const matchedChat = chats.find((c) => String(c.id) === String(entry.chatId));

  if (entry.callMode === 'group') {
    const groupCandidates = [matchedChat?.name, entry.chatName];
    const resolvedGroupName = groupCandidates.find(
      (c) => typeof c === 'string' && !isPlaceholderDisplayName(c),
    );
    const nonSelfChatMembers = (matchedChat?.participants || [])
      .filter((p) => {
        const pid = extractNumericUserIdFromIdentity(String(p.userId)) || String(p.userId).trim();
        return pid && pid !== currentIdStr;
      })
      .map((p) =>
        resolveBestParticipantName(String(p.userId), {
          chatId: entry.chatId,
          preferredName: p.userName,
          sources: options.sources,
        }),
      )
      .filter((r) => r.isResolved)
      .map((r) => r.name);

    const fallbackMemberNames =
      nonSelfChatMembers.length > 0
        ? nonSelfChatMembers
        : (entry.resolvedMemberNames || []).filter((n) => !isPlaceholderDisplayName(n));

    const displayName = resolvedGroupName
      ? resolvedGroupName.trim()
      : fallbackMemberNames.length > 0
        ? fallbackMemberNames.slice(0, 3).join(', ')
        : UNKNOWN_GROUP_LABEL;

    return {
      displayName,
      peerUserId: undefined,
      peerAvatar: resolveSafeProfilePhotoUrl(entry.peerAvatar || matchedChat?.groupAvatar),
      isPeerResolved: Boolean(resolvedGroupName || fallbackMemberNames.length > 0),
      needsEmployeeLookup: false,
    };
  }

  // 1:1 call: determine the other participant (recipient on outgoing, caller on incoming)
  let rawPeerCandidate: string | undefined;
  if (entry.direction === 'incoming') {
    rawPeerCandidate = entry.callerId || entry.peerUserId;
  } else {
    rawPeerCandidate = entry.receiverId || entry.peerUserId;
  }

  let normalizedPeerId = rawPeerCandidate
    ? extractNumericUserIdFromIdentity(rawPeerCandidate) || undefined
    : undefined;

  if ((!normalizedPeerId || normalizedPeerId === currentIdStr) && matchedChat) {
    const otherMember = matchedChat.participants?.find((p) => {
      const pid = extractNumericUserIdFromIdentity(String(p.userId)) || String(p.userId).trim();
      return pid && pid !== currentIdStr;
    });
    if (otherMember) {
      normalizedPeerId =
        extractNumericUserIdFromIdentity(String(otherMember.userId)) ||
        String(otherMember.userId).trim();
    }
  }

  if (!normalizedPeerId || normalizedPeerId === currentIdStr) {
    const derivedPeers = derivePeerIdsFromIndividualChatId(entry.chatId, currentIdStr);
    if (derivedPeers.length > 0) {
      normalizedPeerId = derivedPeers[0];
    }
  }

  if (normalizedPeerId && normalizedPeerId === currentIdStr) {
    normalizedPeerId = undefined;
  }

  const currentUserNameLower = currentIdStr
    ? resolveBestParticipantName(currentIdStr, {
        chatId: entry.chatId,
        sources: options.sources,
      }).name.toLowerCase()
    : '';

  const isNotCurrentUserName = (candidate?: string | null): boolean => {
    if (!candidate || !currentUserNameLower) return true;
    const availSelf = availableUsers.find((u) => String(u.id).trim() === currentIdStr);
    const selfName = availSelf?.name?.trim().toLowerCase();
    return selfName ? candidate.trim().toLowerCase() !== selfName : true;
  };

  const preferredHistoryName =
    entry.peerName && !isPlaceholderDisplayName(entry.peerName, normalizedPeerId)
      ? entry.peerName
      : entry.chatName &&
          !isPlaceholderDisplayName(entry.chatName, normalizedPeerId) &&
          isNotCurrentUserName(entry.chatName)
        ? entry.chatName
        : undefined;

  if (normalizedPeerId) {
    const empCacheEntry = employeeCache.get(normalizedPeerId);
    const resolution = resolveBestParticipantName(normalizedPeerId, {
      chatId: entry.chatId,
      preferredName: preferredHistoryName,
      sources: options.sources,
    });

    const peerAvatar = resolveSafeProfilePhotoUrl(
      resolution.avatar ||
        (entry.peerAvatar && entry.peerAvatar.trim() ? entry.peerAvatar.trim() : undefined),
    );

    if (resolution.isResolved) {
      return {
        displayName: resolution.name,
        peerUserId: normalizedPeerId,
        peerAvatar,
        isPeerResolved: true,
        needsEmployeeLookup: false,
      };
    }

    const validNumeric = isValidNumericEmployeeId(normalizedPeerId);
    const isMarkedUnavailable = Boolean(empCacheEntry?.isUnavailable);

    return {
      displayName: UNKNOWN_EMPLOYEE_LABEL,
      peerUserId: normalizedPeerId,
      peerAvatar,
      isPeerResolved: false,
      needsEmployeeLookup: Boolean(validNumeric && !isMarkedUnavailable),
    };
  }

  if (preferredHistoryName) {
    return {
      displayName: preferredHistoryName.trim(),
      peerUserId: undefined,
      peerAvatar: entry.peerAvatar,
      isPeerResolved: true,
      needsEmployeeLookup: false,
    };
  }

  return {
    displayName: UNKNOWN_EMPLOYEE_LABEL,
    peerUserId: undefined,
    peerAvatar: resolveSafeProfilePhotoUrl(entry.peerAvatar),
    isPeerResolved: false,
    needsEmployeeLookup: false,
  };
}

export type CallHistoryFilterType =
  | 'all'
  | 'missed'
  | 'incoming'
  | 'outgoing'
  | 'audio'
  | 'video';

export const CALL_HISTORY_PAGE_SIZE = 10;

export function filterAndPaginateCallHistory(
  entries: CallHistoryEntry[],
  options: {
    filter: CallHistoryFilterType;
    searchQuery: string;
    page: number;
    pageSize?: number;
  },
): {
  filtered: CallHistoryEntry[];
  paged: CallHistoryEntry[];
  totalPages: number;
  safePage: number;
} {
  const pageSize = Math.max(1, options.pageSize ?? CALL_HISTORY_PAGE_SIZE);
  const query = options.searchQuery.trim().toLowerCase();

  const filtered = entries.filter((entry) => {
    if (options.filter === 'missed' && entry.outcome !== 'missed') return false;
    if (options.filter === 'incoming' && entry.direction !== 'incoming') return false;
    if (options.filter === 'outgoing' && entry.direction !== 'outgoing') return false;
    if (options.filter === 'audio' && entry.callType !== 'audio') return false;
    if (options.filter === 'video' && entry.callType !== 'video') return false;

    if (query) {
      const searchable = [
        entry.chatName,
        entry.peerName,
        entry.outcome,
        entry.direction,
        entry.callType,
        ...(entry.resolvedMemberNames || []),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!searchable.includes(query)) return false;
    }

    return true;
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(Math.max(1, options.page), totalPages);
  const startIdx = (safePage - 1) * pageSize;
  const paged = filtered.slice(startIdx, startIdx + pageSize);

  return {
    filtered,
    paged,
    totalPages,
    safePage,
  };
}
