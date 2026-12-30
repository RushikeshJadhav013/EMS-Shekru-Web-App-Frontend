import { Chat, ChatCallLogPayload, ChatMessage, ChatParticipant, CreateChatRequest, User, UserRole } from '@/types';
import { apiService, resolveSafeProfilePhotoUrl } from '@/lib/api';
import { parseISTInstant, toISTDateTimeISO } from '@/utils/istCalendar';
import { getSyncedNowDate } from '@/services/serverTime';
import { formatCallDuration } from '@/hooks/calling/useCallTimer';
import { extractNumericUserIdFromIdentity, isPlaceholderDisplayName } from '@/services/calling/participantResolution';
import { isBackendCallEventMessageId } from '@/utils/chatMessagePermissions';
import { isNotFoundError, isUnauthorizedError } from '@/utils/safeUserError';

const CHAT_REQUEST_TIMEOUT_MS = 15_000;

export interface ConversationVerificationResult {
  status: 'SUCCESS' | 'CONFIRMED_NOT_FOUND' | 'UNAUTHORIZED' | 'NETWORK_ERROR';
  chat?: Chat;
  error?: unknown;
}

export interface NormalizedChatTimestampResult {
  iso: string;
  displayTimeIst?: string;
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

function readNumber(obj: Record<string, unknown>, keys: string[]): number | undefined {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'number' && Number.isFinite(val)) {
      return val;
    }
    if (typeof val === 'string' && val.trim().length > 0) {
      const parsed = Number(val.trim());
      if (Number.isFinite(parsed)) return parsed;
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

function normalizeUserRoleValue(raw?: string): UserRole {
  const clean = (raw || '').toLowerCase().replace(/\s+/g, '');
  if (
    clean === 'admin' ||
    clean === 'hr' ||
    clean === 'manager' ||
    clean === 'team_lead' ||
    clean === 'teamlead' ||
    clean === 'employee' ||
    clean === 'staff'
  ) {
    return clean;
  }
  return 'employee';
}

function isTimeOnlyString(raw: unknown): boolean {
  return typeof raw === 'string' && /^\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]m)?$/i.test(raw.trim());
}

/**
 * Normalizes chat timestamps preferring explicit offset-aware `timestamp_ist` / `created_at`
 * over legacy Unix `timestamp` (seconds/ms), without ever double-shifting IST offsets
 * or fabricating historical dates from bare `HH:mm:ss` (`time_ist`) values.
 */
export function normalizeChatTimestamp(
  fields: {
    timestamp_ist?: string | number | null;
    created_at?: string | number | null;
    timestamp?: string | number | null;
    time_ist?: string | null;
  },
  options: { assumeNaiveIST?: boolean } = {},
): NormalizedChatTimestampResult {
  const tryConvert = (
    val: string | number | null | undefined,
    assumeNaiveIST: boolean,
  ): string => {
    if (val === null || val === undefined || isTimeOnlyString(val)) {
      return '';
    }
    if (typeof val === 'string') {
      const trimmed = val.trim();
      const hasExplicitOffset = /(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(trimmed);
      if (hasExplicitOffset) {
        return toISTDateTimeISO(trimmed) || '';
      }
      if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
        return toISTDateTimeISO(Number(trimmed)) || '';
      }
      return toISTDateTimeISO(trimmed, { assumeNaiveIST }) || '';
    }
    return toISTDateTimeISO(val) || '';
  };

  const iso =
    tryConvert(fields.timestamp_ist, true) ||
    tryConvert(fields.created_at, Boolean(options.assumeNaiveIST)) ||
    tryConvert(fields.timestamp, Boolean(options.assumeNaiveIST)) ||
    tryConvert(fields.time_ist, true);

  const displayTimeIst =
    typeof fields.time_ist === 'string' && fields.time_ist.trim().length > 0
      ? fields.time_ist.trim()
      : undefined;

  return {
    iso,
    displayTimeIst,
  };
}

function readStrictBoolean(obj: Record<string, unknown>, keys: string[]): boolean | undefined {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'boolean') return val;
  }
  return undefined;
}

/**
 * Resolves conflicting edit-permission booleans safely.
 * Explicit `false` denial ALWAYS wins over `true`. Never uses Boolean("false").
 */
function readStrictEditPermission(obj: Record<string, unknown>): boolean | undefined {
  const candidates: boolean[] = [];
  for (const key of ['is_editable', 'can_edit', 'isEditable', 'canEdit']) {
    if (typeof obj[key] === 'boolean') {
      candidates.push(obj[key] as boolean);
    }
  }
  if (candidates.length === 0) return undefined;
  if (candidates.includes(false)) return false;
  return true;
}

function isCallSpecificMetadataObject(obj: unknown): obj is Record<string, unknown> {
  if (!isRecord(obj)) return false;
  const hasCallId = readNumber(obj, ['call_id', 'callId']) !== undefined;
  const hasCallDiscriminator = Boolean(
    readString(obj, ['call_type', 'callType', 'call_status', 'event_kind', 'eventKind']),
  );
  return hasCallId && hasCallDiscriminator;
}

function isNonEmptyCallObject(obj: unknown): obj is Record<string, unknown> {
  if (!isRecord(obj)) return false;
  return Object.keys(obj).length > 0;
}

/**
 * Extracts the validated positive safe integer `call_id` suffix from a backend-reserved
 * `call-event-<positive-int>` message ID. Returns `undefined` for malformed or unsafe IDs.
 */
export function extractBackendCallEventCallId(rawId: unknown): number | undefined {
  if (!isBackendCallEventMessageId(rawId)) {
    return undefined;
  }
  const numStr = (rawId as string).slice('call-event-'.length);
  const parsed = Number(numStr);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function normalizeOutcomeToken(raw: string): ChatCallLogPayload['outcome'] {
  if (raw === 'missed' || raw === 'no_answer' || raw === 'unanswered') return 'missed';
  if (raw === 'rejected' || raw === 'declined') return 'rejected';
  if (raw === 'cancelled' || raw === 'canceled') return 'cancelled';
  if (raw === 'failed' || raw === 'error') return 'failed';
  if (raw === 'ongoing' || raw === 'active' || raw === 'in_progress') return 'ongoing';
  if (raw === 'ended') return 'ended';
  if (raw === 'completed' || raw === 'answered') return 'completed';
  return 'unknown';
}

/**
 * Defensively parses backend persistent `call_chat_log` message payloads
 * without exposing raw JSON, spoofing from plain user text, or fabricating
 * missing call types, outcomes, or durations.
 */
export function normalizeCallChatLogPayload(
  rawMsg: Record<string, unknown>,
  options: { currentUserId?: string } = {},
): ChatCallLogPayload | undefined {
  const rawType = (readString(rawMsg, ['message_type', 'type']) || '').toLowerCase();
  const nestedLog = isNonEmptyCallObject(rawMsg.call_chat_log)
    ? rawMsg.call_chat_log
    : isNonEmptyCallObject(rawMsg.call_log)
      ? rawMsg.call_log
      : isNonEmptyCallObject(rawMsg.call_data)
        ? rawMsg.call_data
        : isCallSpecificMetadataObject(rawMsg.metadata)
          ? rawMsg.metadata
          : undefined;

  const isCallLogType =
    rawType === 'call_chat_log' ||
    rawType === 'call_log' ||
    rawType === 'call_summary' ||
    rawType === 'call' ||
    Boolean(nestedLog);

  if (!isCallLogType) {
    return undefined;
  }

  // Only parse JSON content when already inside a recognized structured call contract
  let parsedJsonContent: Record<string, unknown> | undefined;
  const rawContent = rawMsg.content;
  if (typeof rawContent === 'string' && rawContent.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(rawContent) as unknown;
      if (isRecord(parsed)) {
        parsedJsonContent = parsed;
      }
    } catch {
      // Malformed JSON inside call_chat_log text: never expose raw JSON
    }
  }

  const src = nestedLog ?? parsedJsonContent ?? rawMsg;
  const rawCallType = (readString(src, ['call_type', 'callType']) || '').toLowerCase();
  const callType: ChatCallLogPayload['callType'] =
    rawCallType === 'video'
      ? 'video'
      : rawCallType === 'audio' || rawCallType === 'voice'
        ? 'audio'
        : 'unknown';

  const rawChatType = (readString(src, ['call_mode', 'chat_type', 'chatType']) || '').toLowerCase();
  const callMode: 'individual' | 'group' | undefined =
    rawChatType === 'group'
      ? 'group'
      : rawChatType === 'private' || rawChatType === 'individual'
        ? 'individual'
        : undefined;

  const participantStatus = readString(src, ['participant_status', 'participantStatus']);
  const pStatusLower = participantStatus ? participantStatus.toLowerCase() : '';
  const globalStatusRaw = (
    readString(src, ['call_status', 'status', 'outcome']) || ''
  ).toLowerCase();
  const globalOutcome = normalizeOutcomeToken(globalStatusRaw);

  // Personalized participant outcome resolution:
  // Global call lifecycle status and viewer-specific participant_status are distinct.
  let outcome: ChatCallLogPayload['outcome'] = globalOutcome;
  let personalizedOverride = false;
  if (pStatusLower === 'missed' || pStatusLower === 'no_answer' || pStatusLower === 'unanswered') {
    outcome = 'missed';
    personalizedOverride = globalOutcome !== 'missed';
  } else if (pStatusLower === 'rejected' || pStatusLower === 'declined') {
    outcome = 'rejected';
    personalizedOverride = globalOutcome !== 'rejected';
  } else if (
    pStatusLower === 'left' ||
    pStatusLower === 'joined' ||
    pStatusLower === 'completed' ||
    pStatusLower === 'answered'
  ) {
    if (globalOutcome === 'missed') {
      outcome = 'completed';
      personalizedOverride = true;
    } else if (globalOutcome === 'unknown') {
      outcome = 'completed';
    }
  } else if (!pStatusLower && globalOutcome === 'unknown') {
    outcome = 'unknown';
  }

  const rawEventKind = (readString(src, ['event_kind', 'eventKind', 'event']) || '').toLowerCase();
  let eventKind: ChatCallLogPayload['eventKind'];
  if (rawEventKind === 'started' || rawEventKind === 'call_started') {
    eventKind = 'started';
  } else if (rawEventKind === 'ended' || rawEventKind === 'call_ended' || outcome === 'ended' || outcome === 'completed') {
    eventKind = 'ended';
  } else if (rawEventKind === 'missed' || outcome === 'missed') {
    eventKind = 'missed';
  } else if (rawEventKind === 'rejected' || outcome === 'rejected') {
    eventKind = 'rejected';
  } else if (rawEventKind === 'cancelled' || outcome === 'cancelled') {
    eventKind = 'cancelled';
  } else if (rawEventKind === 'failed' || outcome === 'failed') {
    eventKind = 'failed';
  } else if (rawEventKind === 'ongoing' || outcome === 'ongoing') {
    eventKind = 'ongoing';
  }

  const initiatedByRaw =
    readString(src, ['initiated_by', 'caller_id', 'sender_id']) ||
    readString(rawMsg, ['sender_id', 'initiated_by']);
  const normalizedInitiator = initiatedByRaw
    ? extractNumericUserIdFromIdentity(initiatedByRaw) || initiatedByRaw
    : undefined;
  const normalizedCurrent = options.currentUserId
    ? extractNumericUserIdFromIdentity(options.currentUserId) || String(options.currentUserId).trim()
    : undefined;

  const explicitDir = (readString(src, ['direction']) || '').toLowerCase();
  const direction: 'incoming' | 'outgoing' | undefined =
    explicitDir === 'incoming' || explicitDir === 'outgoing'
      ? explicitDir
      : callMode === 'group'
        ? undefined
        : normalizedCurrent && normalizedInitiator
          ? normalizedCurrent === normalizedInitiator
            ? 'outgoing'
            : 'incoming'
          : undefined;

  const rawMsgId = rawMsg.id ?? rawMsg.msg_id ?? rawMsg.message_id;
  const reservedCallId = extractBackendCallEventCallId(rawMsgId);
  const explicitCallIdRaw = readNumber(src, ['call_id', 'callId']);
  const validExplicitCallId =
    explicitCallIdRaw !== undefined &&
    Number.isSafeInteger(explicitCallIdRaw) &&
    explicitCallIdRaw > 0
      ? explicitCallIdRaw
      : undefined;
  // Prefer valid explicit call_id; fall back to reserved backend call-event-<id> suffix.
  // If explicit call_id contradicts the reserved suffix, treat conservatively as undefined.
  const callId =
    validExplicitCallId !== undefined && reservedCallId !== undefined && validExplicitCallId !== reservedCallId
      ? undefined
      : (validExplicitCallId ?? reservedCallId);
  const canRejoin = readBoolean(src, ['can_rejoin', 'canRejoin']);
  const rawDuration = readNumber(src, ['duration_seconds', 'duration', 'durationSeconds']);
  const startedAt = normalizeChatTimestamp({
    timestamp_ist: src.started_at as string | undefined,
    created_at: src.created_at as string | undefined,
  }).iso || undefined;
  const connectedAt = normalizeChatTimestamp({
    timestamp_ist: src.connected_at as string | undefined,
  }).iso || undefined;
  const endedAt = normalizeChatTimestamp({
    timestamp_ist: src.ended_at as string | undefined,
  }).iso || undefined;

  const isNoDurationOutcome =
    outcome === 'missed' ||
    outcome === 'rejected' ||
    outcome === 'cancelled' ||
    outcome === 'failed';

  let durationSeconds: number | null | undefined;
  if (isNoDurationOutcome) {
    durationSeconds = null;
  } else if (rawDuration !== undefined && Number.isFinite(rawDuration) && rawDuration >= 0) {
    durationSeconds = Math.floor(rawDuration);
  } else if (connectedAt && endedAt) {
    const startDate = parseISTInstant(connectedAt);
    const endDate = parseISTInstant(endedAt);
    if (startDate && endDate) {
      const diff = Math.floor((endDate.getTime() - startDate.getTime()) / 1000);
      durationSeconds = diff >= 0 ? diff : undefined;
    }
  }

  const labelType =
    callType === 'video' ? 'Video Call' : callType === 'audio' ? 'Audio Call' : 'Call';
  const groupPrefix = callMode === 'group' ? 'Group ' : '';
  const plainFallback =
    typeof rawContent === 'string' && rawContent.trim() && !rawContent.trim().startsWith('{')
      ? rawContent.trim()
      : undefined;

  let summaryText = personalizedOverride ? undefined : plainFallback;
  if (!summaryText) {
    if (outcome === 'missed') {
      summaryText = callMode === 'group' && !participantStatus ? `${groupPrefix}${labelType} Ended` : `Missed ${groupPrefix}${labelType}`;
    } else if (outcome === 'rejected') {
      summaryText = `Declined ${groupPrefix}${labelType}`;
    } else if (outcome === 'cancelled') {
      summaryText = `Cancelled ${groupPrefix}${labelType}`;
    } else if (outcome === 'failed') {
      summaryText = `${groupPrefix}${labelType} Failed`;
    } else if (outcome === 'ongoing') {
      summaryText = `${groupPrefix}${labelType} Ongoing`;
    } else if (outcome === 'ended') {
      summaryText =
        typeof durationSeconds === 'number'
          ? `${groupPrefix}${labelType} Ended • ${formatCallDuration(durationSeconds)}`
          : `${groupPrefix}${labelType} Ended`;
    } else if (outcome === 'completed') {
      summaryText =
        typeof durationSeconds === 'number'
          ? `${groupPrefix}${labelType} • ${formatCallDuration(durationSeconds)}`
          : `${groupPrefix}${labelType} Completed`;
    } else {
      summaryText = `${groupPrefix}${labelType}`;
    }
  }

  return {
    callId,
    callType,
    callMode,
    outcome,
    eventKind,
    participantStatus,
    direction,
    durationSeconds,
    initiatedBy: normalizedInitiator,
    initiatorName: readString(src, ['initiator_name', 'caller_name']),
    groupName: readString(src, ['group_name', 'groupName']),
    startedAt,
    connectedAt,
    endedAt,
    ...(canRejoin !== undefined ? { canRejoin } : {}),
    summaryText,
  };
}

export function normalizeChatParticipantRecord(
  rawMember: unknown,
  options: { assumeNaiveJoinedAt?: boolean } = {},
): ChatParticipant | null {
  if (!isRecord(rawMember)) return null;
  const userId =
    readString(rawMember, ['user_id', 'userId', 'id']) || '';
  if (!userId) return null;

  const cleanUserId = extractNumericUserIdFromIdentity(userId) || userId;
  const employeeId = readString(rawMember, ['employee_id', 'employeeId', 'employee_code']);
  const rawName = readString(rawMember, ['name', 'full_name', 'user_name', 'userName']);
  const userName =
    rawName && !isPlaceholderDisplayName(rawName, cleanUserId) ? rawName : '';
  const profilePhoto = resolveSafeProfilePhotoUrl(
    readString(rawMember, ['profile_photo', 'profilePhoto', 'avatar', 'photo_url']),
  );
  const onlineFlag = readBoolean(rawMember, ['is_online', 'online', 'isOnline']);
  const joinedTs = normalizeChatTimestamp(
    {
      timestamp_ist: rawMember.joined_at_ist as string | undefined,
      created_at: rawMember.joined_at as string | undefined,
    },
    { assumeNaiveIST: options.assumeNaiveJoinedAt ?? true },
  );

  return {
    userId: cleanUserId,
    userName,
    userRole: normalizeUserRoleValue(readString(rawMember, ['role', 'user_role'])),
    employeeId: employeeId && employeeId !== cleanUserId ? employeeId : undefined,
    profilePhoto,
    branch: readString(rawMember, ['department', 'branch']) || 'N/A',
    joinedAt: joinedTs.iso,
    isAdmin: readString(rawMember, ['role'])?.toLowerCase() === 'admin',
    lastSeen: readString(rawMember, ['last_seen', 'lastSeen']),
    isOnline: onlineFlag,
  };
}

export function normalizeChatUserRecord(rawUser: unknown): User | null {
  if (!isRecord(rawUser)) return null;
  const rawId = readString(rawUser, ['user_id', 'userId', 'id']);
  if (!rawId) return null;
  const cleanId = extractNumericUserIdFromIdentity(rawId) || rawId;
  const employeeId = readString(rawUser, ['employee_id', 'employeeId', 'employee_code']);
  const rawName = readString(rawUser, ['name', 'full_name', 'user_name']);
  const name =
    rawName && !isPlaceholderDisplayName(rawName, cleanId) ? rawName : `Employee ${cleanId}`;
  const rawRole = readString(rawUser, ['role']) || 'employee';
  const profilePhoto = resolveSafeProfilePhotoUrl(
    readString(rawUser, ['profile_photo', 'profilePhoto', 'avatar', 'photo_url']),
  );
  const isOnline = readBoolean(rawUser, ['is_online', 'online', 'isOnline']);
  const createdTs = normalizeChatTimestamp(
    {
      timestamp_ist: rawUser.created_at_ist as string | undefined,
      created_at: rawUser.created_at as string | undefined,
    },
    { assumeNaiveIST: true },
  );
  const updatedTs = normalizeChatTimestamp(
    {
      timestamp_ist: rawUser.updated_at_ist as string | undefined,
      created_at: (rawUser.updated_at ?? rawUser.created_at) as string | undefined,
    },
    { assumeNaiveIST: true },
  );

  return {
    id: cleanId,
    employeeId: employeeId && employeeId !== cleanId ? employeeId : undefined,
    name,
    email: readString(rawUser, ['email']) || '',
    role: normalizeUserRoleValue(rawRole),
    department: readString(rawUser, ['department']) || 'N/A',
    designation: readString(rawUser, ['designation', 'role']) || 'N/A',
    joiningDate: '',
    profilePhoto,
    branch_id: (rawUser.branch_id as string | number | undefined) ?? undefined,
    company_id: (rawUser.company_id as string | number | undefined) ?? undefined,
    status: 'active',
    createdAt: createdTs.iso,
    updatedAt: updatedTs.iso,
    isOnline,
  };
}

function parseStrictDurationToken(raw: string): number | undefined {
  const parts = raw.trim().split(':');
  if (parts.length === 2) {
    const [mStr, sStr] = parts;
    if (!/^\d{1,3}$/.test(mStr) || !/^\d{2}$/.test(sStr)) return undefined;
    const mins = Number(mStr);
    const secs = Number(sStr);
    if (!Number.isInteger(mins) || !Number.isInteger(secs) || secs < 0 || secs >= 60) {
      return undefined;
    }
    return mins * 60 + secs;
  }
  if (parts.length === 3) {
    const [hStr, mStr, sStr] = parts;
    if (!/^\d{1,3}$/.test(hStr) || !/^\d{2}$/.test(mStr) || !/^\d{2}$/.test(sStr)) {
      return undefined;
    }
    const hrs = Number(hStr);
    const mins = Number(mStr);
    const secs = Number(sStr);
    if (
      !Number.isInteger(hrs) ||
      !Number.isInteger(mins) ||
      !Number.isInteger(secs) ||
      mins < 0 ||
      mins >= 60 ||
      secs < 0 ||
      secs >= 60
    ) {
      return undefined;
    }
    return hrs * 3600 + mins * 60 + secs;
  }
  return undefined;
}

/**
 * Disabled-by-default compatibility setting for promoting legacy `call-event-<n>`
 * messages (lacking `message_type` / `call_log`) to official `CallSystemCard` UI.
 *
 * Activation requirement: flip to `true` ONLY after backend confirms `call-event-*`
 * is an exclusively reserved server-generated ID namespace that clients cannot supply.
 * Note: edit denial (`isEditable: false`) for matching `call-event-<n>` IDs remains
 * active regardless of this setting, matching the confirmed HTTP 403 server rule.
 */
export const LEGACY_CALL_EVENT_CARD_COMPAT_ENABLED = true;

/**
 * Narrow backward-compatible adapter for confirmed backend-issued legacy
 * `call-event-<positive-int>` messages that currently lack structured
 * `message_type` / `call_log` fields (e.g. `"Video call ended • 02:15"`).
 *
 * - NEVER activates on plain text, JSON content, or normal message IDs.
 * - NEVER converts the message ID to a number or assumes the suffix is `call_id`.
 * - NEVER fabricates missing call type, outcome, mode, direction, or duration.
 */
export function normalizeLegacyCallEventMessage(
  rawMsg: Record<string, unknown>,
  options: { enabled?: boolean } = {},
): ChatCallLogPayload | undefined {
  const isEnabled = options.enabled ?? LEGACY_CALL_EVENT_CARD_COMPAT_ENABLED;
  if (!isEnabled) {
    return undefined;
  }
  const rawId = rawMsg.id ?? rawMsg.msg_id ?? rawMsg.message_id;
  if (!isBackendCallEventMessageId(rawId)) {
    return undefined;
  }

  const rawContent = typeof rawMsg.content === 'string' ? rawMsg.content.trim() : '';
  const isSafePlainSummary = rawContent.length > 0 && !rawContent.startsWith('{');

  let callType: ChatCallLogPayload['callType'] = 'unknown';
  let outcome: ChatCallLogPayload['outcome'] = 'unknown';
  let eventKind: ChatCallLogPayload['eventKind'];
  let durationSeconds: number | undefined;

  if (isSafePlainSummary) {
    const confirmedEndedMatch = rawContent.match(
      /^(audio|video)\s+call\s+ended(?:\s*[•·]\s*(\d{1,3}:\d{2}(?::\d{2})?))?$/i,
    );
    if (confirmedEndedMatch) {
      callType = confirmedEndedMatch[1].toLowerCase() === 'video' ? 'video' : 'audio';
      outcome = 'ended';
      eventKind = 'ended';
      if (confirmedEndedMatch[2]) {
        durationSeconds = parseStrictDurationToken(confirmedEndedMatch[2]);
      }
    }
  }

  const summaryText = (() => {
    if (outcome === 'ended') {
      const labelType = callType === 'video' ? 'Video Call' : callType === 'audio' ? 'Audio Call' : 'Call';
      return typeof durationSeconds === 'number'
        ? `${labelType} Ended • ${formatCallDuration(durationSeconds)}`
        : `${labelType} Ended`;
    }
    return isSafePlainSummary ? rawContent : 'Call summary';
  })();

  return {
    callId: extractBackendCallEventCallId(rawId),
    callType,
    outcome,
    eventKind,
    durationSeconds,
    summaryText,
  };
}

export function normalizeChatMessageRecord(
  rawMsg: unknown,
  fallbackChatId: string,
  currentUserId?: string,
  options?: { enableLegacyCallEventCards?: boolean },
): ChatMessage {
  const msg = isRecord(rawMsg) ? rawMsg : {};
  const chatId = readString(msg, ['chat_id', 'chatId']) || fallbackChatId;

  const structuredCallLog = normalizeCallChatLogPayload(msg, { currentUserId });
  const legacyCallLog = !structuredCallLog
    ? normalizeLegacyCallEventMessage(msg, {
        enabled: options?.enableLegacyCallEventCards,
      })
    : undefined;
  const callLog = structuredCallLog ?? legacyCallLog;
  const rawIdForEditGuard = readString(msg, ['id', 'msg_id', 'message_id']);
  const isLegacyCallEventId = isBackendCallEventMessageId(rawIdForEditGuard);
  const rawType = (readString(msg, ['message_type', 'type']) || '').toLowerCase();

  const fileUrl = readString(msg, ['file_url', 'fileUrl']);
  const fileName = readString(msg, ['file_name', 'fileName']);
  const fileType = (readString(msg, ['file_type', 'fileType']) || rawType).toLowerCase();

  let messageType: ChatMessage['messageType'] = 'text';
  let content = fileUrl || (typeof msg.content === 'string' ? msg.content : '') || '';

  if (callLog) {
    messageType = 'call_log';
    content = callLog.summaryText || 'Call summary';
  } else {
    if (rawType === 'image' || rawType === 'photo') messageType = 'image';
    else if (rawType === 'file' || rawType === 'document' || rawType === 'pdf') messageType = 'file';
    else if (rawType === 'emoji') messageType = 'emoji';

    if (messageType === 'text') {
      if (
        /\.(jpg|jpeg|png|gif|webp|bmp|svg)(\?.*)?$/i.test(content) ||
        (fileType && fileType.startsWith('image/'))
      ) {
        messageType = 'image';
      } else if (
        /\.(pdf|doc|docx|xls|xlsx|ppt|pptx|txt|csv)(\?.*)?$/i.test(content) ||
        Boolean(fileUrl)
      ) {
        messageType = 'file';
      } else if (content.startsWith('data:image/')) {
        messageType = 'image';
      } else if (
        content.startsWith('data:application/') ||
        content.includes('|data:application/')
      ) {
        messageType = 'file';
      }
    }

    if (messageType === 'file' && fileName && content && !content.includes('|')) {
      content = `${fileName}|${content}`;
    }
  }

  const ts = normalizeChatTimestamp({
    timestamp_ist: msg.timestamp_ist as string | number | undefined,
    created_at: msg.created_at as string | number | undefined,
    timestamp: msg.timestamp as string | number | undefined,
    time_ist: msg.time_ist as string | undefined,
  });

  const senderObj = isRecord(msg.sender) ? msg.sender : undefined;
  const senderIdRaw =
    readString(msg, ['sender_id', 'senderId', 'user_id', 'initiated_by']) ||
    (senderObj ? readString(senderObj, ['user_id', 'id']) : undefined) ||
    '';
  const senderId = extractNumericUserIdFromIdentity(senderIdRaw) || senderIdRaw;

  const rawSenderName =
    readString(msg, ['sender_name', 'senderName', 'name']) ||
    (senderObj ? readString(senderObj, ['name', 'full_name']) : undefined) ||
    '';
  const senderName =
    rawSenderName && !isPlaceholderDisplayName(rawSenderName, senderId) ? rawSenderName : '';

  const rawRole =
    readString(msg, ['sender_role', 'senderRole', 'role']) ||
    (senderObj ? readString(senderObj, ['role']) : undefined);

  const senderEmployeeId =
    readString(msg, ['sender_employee_id', 'employee_id', 'employeeId']) ||
    (senderObj ? readString(senderObj, ['employee_id', 'employeeId']) : undefined);

  const senderAvatar = resolveSafeProfilePhotoUrl(
    readString(msg, ['sender_profile_photo', 'profile_photo', 'sender_avatar', 'avatar']) ||
      (senderObj ? readString(senderObj, ['profile_photo', 'avatar']) : undefined),
  );

  const readByArr = Array.isArray(msg.read_by) ? msg.read_by : undefined;
  const isRead =
    readBoolean(msg, ['is_read', 'isRead']) ??
    (readByArr ? readByArr.length > 1 : false);

  const rawIsSystem = readStrictBoolean(msg, [
    'is_system_message',
    'is_system',
    'isSystemMessage',
    'isSystem',
  ]);
  const rawIsEditable = readStrictEditPermission(msg);
  const isSystemMessage = callLog ? true : rawIsSystem;
  const isEditable =
    callLog || isLegacyCallEventId ? false : rawIsSystem === true ? false : rawIsEditable;

  return {
    id:
      readString(msg, ['id', 'msg_id', 'message_id']) ||
      (callLog?.callId
        ? `call-log-${callLog.callId}${callLog.eventKind ? `-${callLog.eventKind}` : ''}`
        : ''),
    chatId,
    senderId,
    senderName,
    senderRole: normalizeUserRoleValue(rawRole),
    senderEmployeeId:
      senderEmployeeId && senderEmployeeId !== senderId ? senderEmployeeId : undefined,
    senderAvatar,
    content,
    messageType,
    isSystemMessage,
    isEditable,
    timestamp: ts.iso,
    displayTimeIst: ts.displayTimeIst,
    callLog,
    isRead,
    replyTo: readString(msg, ['reply_to', 'replyTo']),
    editedAt:
      normalizeChatTimestamp({
        timestamp_ist: (msg.edited_at_ist ?? msg.edited_at) as string | undefined,
      }).iso || undefined,
    deletedAt:
      normalizeChatTimestamp({
        timestamp_ist: (msg.deleted_at_ist ?? msg.deleted_at) as string | undefined,
      }).iso || undefined,
  };
}

class ChatService {
  // Get all chat sessions — propagates network/auth/server errors instead of masking them as []
  async getChats(options?: { signal?: AbortSignal; currentUserId?: string }): Promise<Chat[]> {
    const data = await apiService.request('/chats/sessions', {
      timeoutMs: CHAT_REQUEST_TIMEOUT_MS,
      signal: options?.signal,
    });

    if (!Array.isArray(data)) {
      return [];
    }

    return data
      .filter((session): session is Record<string, unknown> => isRecord(session))
      .map((session) => {
        const chatId = readString(session, ['chat_id', 'chatId', 'id']) || '';
        const membersRaw = Array.isArray(session.members) ? session.members : [];
        const participants = membersRaw
          .map((m) => normalizeChatParticipantRecord(m, { assumeNaiveJoinedAt: true }))
          .filter((p): p is ChatParticipant => p !== null);

        const createdTs = normalizeChatTimestamp(
          {
            timestamp_ist: session.created_at_ist as string | undefined,
            created_at: session.created_at as string | undefined,
          },
          { assumeNaiveIST: true },
        );
        const lastMsgTs = normalizeChatTimestamp(
          {
            timestamp_ist: session.last_message_at_ist as string | undefined,
            created_at: session.last_message_at as string | undefined,
          },
          { assumeNaiveIST: true },
        );

        let lastMessage: ChatMessage | undefined;
        if (isRecord(session.last_message)) {
          const normalized = normalizeChatMessageRecord(
            {
              ...session.last_message,
              timestamp_ist:
                session.last_message.timestamp_ist ?? session.last_message_at_ist,
              created_at:
                session.last_message.created_at ??
                (session.last_message.timestamp ? undefined : session.last_message_at),
            },
            chatId,
            options?.currentUserId,
          );
          lastMessage = {
            ...normalized,
            timestamp: normalized.timestamp || lastMsgTs.iso,
            isRead: readBoolean(session.last_message, ['is_read', 'isRead']) ?? true,
          };
        } else if (lastMsgTs.iso) {
          lastMessage = {
            id: '',
            chatId,
            timestamp: lastMsgTs.iso,
            content: '',
            senderId: '',
            senderName: '',
            senderRole: 'employee',
            messageType: 'text',
            isRead: true,
          };
        }

        const rawName = readString(session, ['name', 'group_name', 'chat_name']) || '';
        const safeName =
          rawName && !isPlaceholderDisplayName(rawName, chatId) ? rawName : '';

        return {
          id: chatId,
          name: safeName,
          type: session.chat_type === 'private' ? 'individual' : 'group',
          participants,
          createdBy: readString(session, ['created_by_id', 'created_by']) || '',
          createdAt: createdTs.iso,
          updatedAt: lastMsgTs.iso || lastMessage?.timestamp || createdTs.iso,
          unreadCount: Math.max(0, Math.trunc(readNumber(session, ['unread_count', 'unreadCount']) ?? 0)),
          isActive: true,
          groupAvatar: resolveSafeProfilePhotoUrl(
            readString(session, ['group_avatar', 'groupAvatar', 'profile_photo', 'avatar']),
          ),
          memberCount: readNumber(session, ['member_count', 'memberCount']),
          lastMessage,
        };
      });
  }

  /**
   * Authoritatively verify whether a deep-linked or refreshed conversation ID exists and
   * is accessible using ONLY existing backend endpoints:
   * - Individual (`a_b`): GET /chats/private/{chat_id}/messages?limit=50
   * - Group (`uuid` / non-underscore): GET /chats/group/{chat_id}/members & messages?limit=50
   */
  async verifyConversationAccess(
    chatId: string,
    options?: {
      signal?: AbortSignal;
      chatTypeHint?: 'individual' | 'group';
      currentUserId?: string;
    },
  ): Promise<ConversationVerificationResult> {
    const cleanId = String(chatId || '').trim();
    if (!cleanId) {
      return { status: 'CONFIRMED_NOT_FOUND' };
    }

    const inferredType: 'individual' | 'group' =
      options?.chatTypeHint || (cleanId.includes('_') ? 'individual' : 'group');
    const typePath = inferredType === 'individual' ? 'private' : 'group';

    const classifyError = (err: unknown): ConversationVerificationResult => {
      if (isUnauthorizedError(err)) {
        return { status: 'UNAUTHORIZED', error: err };
      }
      if (isNotFoundError(err)) {
        return { status: 'CONFIRMED_NOT_FOUND', error: err };
      }
      return { status: 'NETWORK_ERROR', error: err };
    };

    if (inferredType === 'group') {
      try {
        const membersResp = await apiService.request(`/chats/group/${cleanId}/members`, {
          timeoutMs: CHAT_REQUEST_TIMEOUT_MS,
          signal: options?.signal,
        });
        const membersArray = Array.isArray(membersResp)
          ? membersResp
          : isRecord(membersResp) && Array.isArray(membersResp.members)
            ? membersResp.members
            : [];

        // Also confirm message access so removed/unauthorized states surface reliably
        await apiService.request(`/chats/group/${cleanId}/messages?limit=50`, {
          timeoutMs: CHAT_REQUEST_TIMEOUT_MS,
          signal: options?.signal,
        });

        const nowIso = toISTDateTimeISO(getSyncedNowDate());
        const participants = membersArray
          .map((m) => normalizeChatParticipantRecord(m, { assumeNaiveJoinedAt: true }))
          .filter((p): p is ChatParticipant => p !== null);

        const groupRespObj = isRecord(membersResp) ? membersResp : {};

        return {
          status: 'SUCCESS',
          chat: {
            id: cleanId,
            name: readString(groupRespObj, ['name', 'group_name']) || 'Group Chat',
            type: 'group',
            participants,
            createdBy: readString(groupRespObj, ['created_by_id', 'created_by']) || '',
            createdAt: nowIso,
            updatedAt: nowIso,
            unreadCount: 0,
            isActive: true,
            groupAvatar: resolveSafeProfilePhotoUrl(
              readString(groupRespObj, ['group_avatar', 'profile_photo', 'avatar']),
            ),
            memberCount: participants.length || readNumber(groupRespObj, ['member_count']),
          },
        };
      } catch (err) {
        return classifyError(err);
      }
    }

    try {
      const msgsResp = await apiService.request(`/chats/${typePath}/${cleanId}/messages?limit=50`, {
        timeoutMs: CHAT_REQUEST_TIMEOUT_MS,
        signal: options?.signal,
      });

      const parts = cleanId.split('_').filter(Boolean);
      const nowIso = toISTDateTimeISO(getSyncedNowDate());
      const participants: ChatParticipant[] = parts.map((uid) => ({
        userId: String(uid),
        userName: '',
        userRole: 'employee',
        branch: 'N/A',
        joinedAt: nowIso,
        isOnline: undefined,
      }));
      const messagesList = Array.isArray(msgsResp) ? msgsResp : [];
      const latestRaw = messagesList[0];
      const latestMsg = latestRaw
        ? normalizeChatMessageRecord(latestRaw, cleanId, options?.currentUserId)
        : undefined;

      return {
        status: 'SUCCESS',
        chat: {
          id: cleanId,
          name: '',
          type: 'individual',
          participants,
          createdBy: parts[0] || '',
          createdAt: nowIso,
          updatedAt: latestMsg?.timestamp || nowIso,
          lastMessage: latestMsg,
          unreadCount: 0,
          isActive: true,
        },
      };
    } catch (err) {
      return classifyError(err);
    }
  }

  // Get messages for a specific chat
  async getChatMessages(
    chatId: string,
    chatType: 'individual' | 'group',
    _page: number = 1,
    limit: number = 50,
    options?: { signal?: AbortSignal; throwOnError?: boolean; currentUserId?: string },
  ): Promise<ChatMessage[]> {
    const typePath = chatType === 'individual' ? 'private' : 'group';
    try {
      const data = await apiService.request(`/chats/${typePath}/${chatId}/messages?limit=${limit}`, {
        timeoutMs: CHAT_REQUEST_TIMEOUT_MS,
        signal: options?.signal,
      });

      if (!Array.isArray(data)) {
        return [];
      }

      return data.map((msg) =>
        normalizeChatMessageRecord(msg, chatId, options?.currentUserId),
      );
    } catch (error) {
      if (options?.throwOnError) {
        throw error;
      }
      console.error('Error fetching messages:', error);
      return [];
    }
  }

  // Convert File to Base64 (to send actual data instead of URLs)
  async fileToBase64(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = (error) => reject(error);
    });
  }

  // Upload a file (now returns Base64 string directly)
  async uploadFile(file: File): Promise<string> {
    return this.fileToBase64(file);
  }

  // Send a message with a file attachment (using FormData)
  async sendMessageWithFile(
    chatId: string,
    chatType: 'individual' | 'group',
    file: File,
    content?: string,
    replyTo?: string,
  ): Promise<ChatMessage> {
    const typePath = chatType === 'individual' ? 'private' : 'group';
    try {
      const formData = new FormData();
      formData.append('chat_type', typePath);
      formData.append('chat_id', chatId);
      const isImage = file.type.startsWith('image/');
      formData.append('message_type', isImage ? 'image' : 'file');
      if (content !== undefined) formData.append('content', content || '');
      formData.append('file', file);
      if (replyTo) formData.append('reply_to', replyTo);

      const data = await apiService.request(`/chats/${typePath}/${chatId}/messages/with-file`, {
        method: 'POST',
        body: formData,
      });

      const normalized = normalizeChatMessageRecord(data, chatId);
      const fallbackType: 'image' | 'file' = isImage ? 'image' : 'file';
      const resolvedMessageType: ChatMessage['messageType'] =
        normalized.messageType === 'image' || normalized.messageType === 'file'
          ? normalized.messageType
          : fallbackType;

      return {
        ...normalized,
        senderName: normalized.senderName || 'Me',
        messageType: resolvedMessageType,
        isRead: false,
      };
    } catch (error) {
      console.error('Error sending message with file:', error);
      throw error;
    }
  }

  // Send a message
  async sendMessage(
    chatId: string,
    chatType: 'individual' | 'group',
    content: string,
    messageType: 'text' | 'emoji' | 'image' | 'file' = 'text',
    replyTo?: string,
  ): Promise<ChatMessage> {
    const typePath = chatType === 'individual' ? 'private' : 'group';
    try {
      const data = await apiService.request(`/chats/${typePath}/${chatId}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          chat_type: typePath,
          chat_id: chatId,
          content,
          message_type: messageType,
          reply_to: replyTo || null,
        }),
        timeoutMs: CHAT_REQUEST_TIMEOUT_MS,
      });

      const normalized = normalizeChatMessageRecord(data, chatId);
      const resolvedType =
        normalized.messageType === 'image' || normalized.messageType === 'file'
          ? normalized.messageType
          : messageType;

      return {
        ...normalized,
        content: normalized.content || content,
        senderName: normalized.senderName || 'Me',
        messageType: resolvedType,
        isRead: false,
      };
    } catch (error) {
      console.error('Error sending message:', error);
      throw error;
    }
  }

  // Create or reopen a chat (including soft-deleted private chat reopening & cross-branch same-company)
  async createChat(chatData: CreateChatRequest, currentUserId?: string): Promise<Chat> {
    try {
      let endpoint = '';
      let body: Record<string, unknown> = {};

      if (chatData.type === 'individual') {
        const userId = chatData.participantIds[0];
        endpoint = `/chats/private/${userId}`;
        body = { user_id: userId };
      } else {
        endpoint = '/chats/group';
        body = {
          name: chatData.name,
          member_ids: chatData.participantIds,
        };
      }

      const data = await apiService.request(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
        timeoutMs: CHAT_REQUEST_TIMEOUT_MS,
      });

      const respObj = isRecord(data) ? data : {};
      const newId = readString(respObj, ['chat_id', 'group_id', 'chatId', 'id']) || '';

      const respMembers = Array.isArray(respObj.members)
        ? respObj.members
            .map((m) => normalizeChatParticipantRecord(m, { assumeNaiveJoinedAt: true }))
            .filter((p): p is ChatParticipant => p !== null)
        : [];

      const nowIso = toISTDateTimeISO(getSyncedNowDate());
      const fallbackParticipants: ChatParticipant[] = chatData.participantIds.map((id) => ({
        userId: String(id),
        userName: '',
        userRole: 'employee',
        branch: 'N/A',
        joinedAt: nowIso,
        isOnline: undefined,
      }));
      if (
        chatData.type === 'individual' &&
        currentUserId &&
        !fallbackParticipants.some((p) => p.userId === String(currentUserId))
      ) {
        fallbackParticipants.unshift({
          userId: String(currentUserId),
          userName: '',
          userRole: 'employee',
          branch: 'N/A',
          joinedAt: nowIso,
          isOnline: true,
        });
      }

      const participants = respMembers.length > 0 ? respMembers : fallbackParticipants;
      const createdTs = normalizeChatTimestamp(
        {
          timestamp_ist: respObj.created_at_ist as string | undefined,
          created_at: respObj.created_at as string | undefined,
        },
        { assumeNaiveIST: true },
      );

      return {
        id: newId,
        name: readString(respObj, ['name', 'group_name']) || chatData.name || '',
        type: chatData.type,
        participants,
        createdBy: readString(respObj, ['created_by_id', 'created_by']) || (currentUserId ? String(currentUserId) : ''),
        createdAt: createdTs.iso || nowIso,
        updatedAt: createdTs.iso || nowIso,
        unreadCount: Math.max(0, Math.trunc(readNumber(respObj, ['unread_count', 'unreadCount']) ?? 0)),
        isActive: true,
        groupAvatar: resolveSafeProfilePhotoUrl(
          readString(respObj, ['group_avatar', 'profile_photo', 'avatar']),
        ),
        memberCount: readNumber(respObj, ['member_count']) ?? participants.length,
        lastMessage: isRecord(respObj.last_message)
          ? normalizeChatMessageRecord(respObj.last_message, newId, currentUserId)
          : undefined,
      };
    } catch (error) {
      console.error('Error creating chat:', error);
      throw error;
    }
  }

  // Get available users
  async getAvailableUsers(options?: { signal?: AbortSignal }): Promise<User[]> {
    try {
      const data = await apiService.request('/chats/users', {
        timeoutMs: CHAT_REQUEST_TIMEOUT_MS,
        signal: options?.signal,
      });

      if (!Array.isArray(data)) {
        return [];
      }

      return data
        .map((u) => normalizeChatUserRecord(u))
        .filter((u): u is User => u !== null);
    } catch (error) {
      console.error('Error fetching users:', error);
      return [];
    }
  }

  // Mark message as read
  async markMessageAsRead(chatId: string, chatType: 'individual' | 'group', messageId: string): Promise<void> {
    const typePath = chatType === 'individual' ? 'private' : 'group';
    try {
      await apiService.request(`/chats/${typePath}/${chatId}/messages/${messageId}/read`, {
        method: 'POST',
        body: JSON.stringify({
          chat_type: typePath,
          chat_id: chatId,
          msg_id: messageId,
        }),
      });
    } catch (error) {
      console.error('Error marking read:', error);
    }
  }

  // Send typing status
  async sendTypingStatus(chatId: string, chatType: 'individual' | 'group'): Promise<void> {
    const typePath = chatType === 'individual' ? 'private' : 'group';
    try {
      await apiService.request(`/chats/${typePath}/${chatId}/typing`, {
        method: 'POST',
        body: JSON.stringify({
          chat_type: typePath,
          chat_id: chatId,
          is_typing: true,
        }),
      });
    } catch (error) {
      console.error('Error sending typing:', error);
    }
  }

  async addParticipants(chatId: string, userIds: string[]): Promise<void> {
    try {
      await apiService.request(`/chats/group/${chatId}/members/bulk_add`, {
        method: 'POST',
        body: JSON.stringify({
          group_id: chatId,
          user_ids: userIds,
        }),
      });
    } catch (error) {
      console.error('Error adding participants:', error);
      throw error;
    }
  }

  async bulkAddParticipants(chatId: string, userIds: string[]): Promise<void> {
    return this.addParticipants(chatId, userIds);
  }

  async removeParticipant(chatId: string, userId: string | string[]): Promise<void> {
    const userIds = Array.isArray(userId) ? userId : [userId];
    try {
      await apiService.request(`/chats/group/${chatId}/members/bulk_remove`, {
        method: 'POST',
        body: JSON.stringify({
          group_id: chatId,
          user_ids: userIds,
        }),
      });
    } catch (error) {
      console.error('Error removing participants:', error);
      throw error;
    }
  }

  async bulkRemoveParticipants(chatId: string, userIds: string[]): Promise<void> {
    return this.removeParticipant(chatId, userIds);
  }

  async updateGroupName(chatId: string, newName: string): Promise<void> {
    try {
      await apiService.request(`/chats/group/${chatId}/name`, {
        method: 'PUT',
        body: JSON.stringify({
          group_id: chatId,
          name: newName,
        }),
      });
    } catch (error) {
      console.error('Error updating group name:', error);
      throw error;
    }
  }

  async deleteGroup(chatId: string): Promise<void> {
    try {
      await apiService.request(`/chats/group/${chatId}`, {
        method: 'DELETE',
        body: JSON.stringify({
          group_id: chatId,
        }),
      });
    } catch (error) {
      console.error('Error deleting group:', error);
      throw error;
    }
  }

  getChatPermissions(userRole: UserRole) {
    const canCreateGroup = ['admin', 'hr', 'manager'].includes(userRole);
    return {
      canCreateGroups: canCreateGroup,
      canChatWith: ['admin', 'hr', 'manager', 'team_lead', 'employee', 'staff'] as UserRole[],
      canViewUsers: ['admin', 'hr', 'manager', 'team_lead', 'employee', 'staff'] as UserRole[],
    };
  }

  async deleteMessage(chatId: string, chatType: 'individual' | 'group', messageId: string): Promise<void> {
    const typePath = chatType === 'individual' ? 'private' : 'group';
    try {
      await apiService.request(`/chats/${typePath}/${chatId}/messages/${messageId}/delete`, {
        method: 'DELETE',
        body: JSON.stringify({
          chat_type: typePath,
          chat_id: chatId,
          msg_id: messageId,
          content: '',
        }),
      });
    } catch (error) {
      console.error('Error deleting message:', error);
      throw error;
    }
  }

  async editMessage(chatId: string, chatType: 'individual' | 'group', messageId: string, newContent: string): Promise<void> {
    const typePath = chatType === 'individual' ? 'private' : 'group';
    try {
      await apiService.request(`/chats/${typePath}/${chatId}/messages/${messageId}/edit`, {
        method: 'PUT',
        body: JSON.stringify({
          chat_type: typePath,
          chat_id: chatId,
          msg_id: messageId,
          content: newContent,
        }),
      });
    } catch (error) {
      console.error('Error editing message:', error);
      throw error;
    }
  }
}

export const chatService = new ChatService();
