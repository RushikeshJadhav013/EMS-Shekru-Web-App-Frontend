import type { Chat } from '@/types';
import { isValidNumericEmployeeId, normalizeValidEmployeeId } from '@/utils/employeeLookup';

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
    lower === 'chat user' ||
    lower === 'team member' ||
    lower === 'participant' ||
    lower === 'unknown'
  ) {
    return true;
  }
  if (/^\d+$/.test(trimmed)) return true;
  if (/^user\s*#?\d+$/i.test(trimmed)) return true;
  if (/^member\s*#?\d+$/i.test(trimmed)) return true;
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
  return parts.filter((id) => id !== currentStr);
}

export interface ParticipantDirectorySources {
  availableUsers: Array<{ id?: string | number; name?: string; profilePhoto?: string; role?: string }>;
  chats: Chat[];
  employeeCache: Map<string, { name: string; avatar?: string; role?: string }>;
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
  const normalizedId = String(userId).trim();
  const { availableUsers, chats, employeeCache } = options.sources;

  const availMatch = availableUsers.find((u) => String(u.id) === normalizedId);
  const empMatch = employeeCache.get(normalizedId);

  const chatMatch = options.chatId
    ? chats.find((c) => String(c.id) === String(options.chatId))
    : undefined;
  const chatMemberMatch = chatMatch?.participants?.find(
    (p) => String(p.userId) === normalizedId,
  );

  const candidates = [
    availMatch?.name,
    empMatch?.name,
    chatMemberMatch?.userName,
    options.preferredName,
    options.livekitName,
    options.existingName,
    chatMatch?.type === 'individual' ? chatMatch.name : undefined,
  ];

  const resolvedName = candidates.find(
    (c) => typeof c === 'string' && !isPlaceholderDisplayName(c, normalizedId),
  );

  return {
    name: resolvedName ? resolvedName.trim() : `User ${normalizedId}`,
    avatar: availMatch?.profilePhoto || empMatch?.avatar,
    role: availMatch?.role || empMatch?.role || chatMemberMatch?.userRole,
    isResolved: Boolean(resolvedName),
  };
}
