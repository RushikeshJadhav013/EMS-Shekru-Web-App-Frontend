import { apiService, resolveSafeProfilePhotoUrl } from '@/lib/api';
import { parseISTInstant, toISTDateTimeISO } from '@/utils/istCalendar';
import {
  derivePeerIdsFromIndividualChatId,
  extractNumericUserIdFromIdentity,
  isPlaceholderDisplayName,
} from './participantResolution';
import { logCallDiagnostic } from './callDiagnostics';
import {
  inspectScreenShareLockGeneration,
  parseActiveScreenShareLockGeneration,
} from './screenShareLockCoordinator';
import type {
  ActiveCallResponse,
  ActiveCallSnapshot,
  CallHistoryBulkDeleteResponse,
  CallHistoryDeleteEligibility,
  CallHistoryDeleteSingleResponse,
  CallHistoryEntry,
  CallHistoryOutcome,
  CallScreenShareResponse,
  CallSession,
  CallStartRequest,
  CallTokenResponse,
} from '@/types/calling';

export function normalizeActiveCallResponse(raw: unknown): ActiveCallResponse {
  if (!isRecord(raw)) {
    throw new Error('Malformed active call response from server.');
  }
  if (typeof raw.has_active_call !== 'boolean') {
    throw new Error('Missing boolean has_active_call in active call response.');
  }
  if (!raw.has_active_call) {
    return { has_active_call: false, call: null };
  }
  if (!isRecord(raw.call)) {
    throw new Error('Active call response reported has_active_call=true without call object.');
  }
  const c = raw.call;
  const rawCallId = c.call_id;
  if (typeof rawCallId !== 'number' || !Number.isSafeInteger(rawCallId) || rawCallId <= 0) {
    throw new Error('Invalid call_id in active call response.');
  }
  const chatId = typeof c.chat_id === 'string' && c.chat_id.trim().length > 0 ? c.chat_id.trim() : '';
  if (!chatId) {
    throw new Error('Invalid chat_id in active call response.');
  }
  if (c.call_type !== 'audio' && c.call_type !== 'video') {
    throw new Error('Invalid call_type in active call response.');
  }
  if (
    typeof c.can_rejoin !== 'boolean' ||
    typeof c.can_auto_rejoin !== 'boolean' ||
    typeof c.is_intentional_leave !== 'boolean'
  ) {
    throw new Error('Missing strict boolean eligibility fields in active call response.');
  }
  const callStatus =
    typeof c.call_status === 'string' && c.call_status.trim().length > 0
      ? c.call_status.trim().toLowerCase()
      : '';
  if (!callStatus) {
    throw new Error('Missing call_status in active call response.');
  }

  const normalizeOptionalTimestamp = (val: unknown): string | null => {
    if (typeof val !== 'string' || !val.trim()) return null;
    const parsed = parseISTInstant(val);
    if (!parsed || parsed.getTime() <= 0) return null;
    return toISTDateTimeISO(parsed) || null;
  };
  const readOptionalPositiveInt = (val: unknown): number | null =>
    typeof val === 'number' && Number.isSafeInteger(val) && val > 0 ? val : null;

  const genInspection = inspectScreenShareLockGeneration(c);
  const snapshot: ActiveCallSnapshot = {
    call_id: rawCallId,
    chat_id: chatId,
    chat_type: c.chat_type === 'private' || c.chat_type === 'group' ? c.chat_type : null,
    group_name: typeof c.group_name === 'string' && c.group_name.trim() ? c.group_name.trim() : null,
    call_type: c.call_type,
    call_status: callStatus,
    room_name: typeof c.room_name === 'string' && c.room_name.trim() ? c.room_name.trim() : null,
    initiated_by: readOptionalPositiveInt(c.initiated_by),
    initiator_name:
      typeof c.initiator_name === 'string' && c.initiator_name.trim()
        ? c.initiator_name.trim()
        : null,
    is_creator: typeof c.is_creator === 'boolean' ? c.is_creator : null,
    participant_status:
      typeof c.participant_status === 'string' && c.participant_status.trim()
        ? c.participant_status.trim().toLowerCase()
        : null,
    can_rejoin: c.can_rejoin,
    can_auto_rejoin: c.can_auto_rejoin,
    is_intentional_leave: c.is_intentional_leave,
    presenter_user_id: readOptionalPositiveInt(c.presenter_user_id),
    lock_generation: genInspection.state === 'valid' ? genInspection.value : null,
    ...(genInspection.state === 'invalid' ? { lock_generation_invalid: true } : {}),
    started_at: normalizeOptionalTimestamp(c.started_at),
    connected_at: normalizeOptionalTimestamp(c.connected_at),
    created_at: normalizeOptionalTimestamp(c.created_at),
  };

  return { has_active_call: true, call: snapshot };
}

/**
 * Backend capability specification for Call History management.
 * Supports persistent read, user/company-scoped single delete, selected delete,
 * and Clear All for backend-confirmed terminal call statuses.
 */
export const CALL_HISTORY_BACKEND_CAPABILITIES = {
  historyReadEndpoint: 'GET /{company_slug}/calls/history',
  deleteSingleSupported: true,
  bulkClearSupported: true,
  deleteSingleEndpoint: 'DELETE /{company_slug}/calls/history/{call_id}',
  bulkClearEndpoint: 'DELETE /{company_slug}/calls/history',
  proposedDeleteSingleEndpoint: 'DELETE /{company_slug}/calls/history/{call_id}',
  proposedBulkClearEndpoint: 'DELETE /{company_slug}/calls/history',
} as const;

const ALLOWED_TERMINAL_CALL_STATUSES = new Set<'ended' | 'rejected' | 'missed'>([
  'ended',
  'rejected',
  'missed',
]);

const NON_TERMINAL_ACTIVE_CALL_STATUSES = new Set<string>([
  'active',
  'ringing',
  'ongoing',
  'in_progress',
  'connecting',
  'reconnecting',
  'initiated',
  'pending',
  'requesting_media',
]);

export function parseValidBackendCallId(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0 || !Number.isSafeInteger(value)) {
    return null;
  }
  return value;
}

/**
 * Centralized call history deletion eligibility evaluator.
 * Uses authoritative backend `call_status` (only `ended`, `rejected`, `missed`),
 * never trusting `participant_status === 'left'` when the call itself is still active/ringing,
 * and protects any currently active in-memory call session.
 */
export function getCallHistoryDeletionEligibility(
  entry: CallHistoryEntry | null | undefined,
  activeCall?: CallSession | null,
): CallHistoryDeleteEligibility {
  if (!entry) {
    return {
      eligible: false,
      reason: 'Call record is unavailable.',
    };
  }

  const validCallId = parseValidBackendCallId(entry.backendCallId);
  if (validCallId === null) {
    return {
      eligible: false,
      reason: 'This call is missing a valid server call ID and cannot be deleted.',
    };
  }

  if (
    activeCall &&
    !['ended', 'rejected', 'missed', 'error'].includes(activeCall.status)
  ) {
    const activeNumericId =
      parseValidBackendCallId(activeCall.backendCallId) ??
      parseValidBackendCallId(Number(activeCall.callId));
    if (activeNumericId === validCallId) {
      return {
        eligible: false,
        reason: 'This call is currently active and cannot be deleted.',
      };
    }
  }

  const normalizedCallStatus = (entry.callStatus || '').trim().toLowerCase();
  if (!normalizedCallStatus) {
    return {
      eligible: false,
      reason: 'Call status is unknown or ambiguous and cannot be deleted.',
    };
  }

  if (NON_TERMINAL_ACTIVE_CALL_STATUSES.has(normalizedCallStatus)) {
    return {
      eligible: false,
      reason:
        normalizedCallStatus === 'ringing'
          ? 'Ringing calls cannot be deleted from history.'
          : 'Active or ongoing calls cannot be deleted from history.',
    };
  }

  if (
    normalizedCallStatus === 'ended' ||
    normalizedCallStatus === 'rejected' ||
    normalizedCallStatus === 'missed'
  ) {
    if (!ALLOWED_TERMINAL_CALL_STATUSES.has(normalizedCallStatus)) {
      return {
        eligible: false,
        reason: 'Only completed, rejected, or missed calls can be deleted.',
      };
    }
    return {
      eligible: true,
      normalizedBackendStatus: normalizedCallStatus,
    };
  }

  return {
    eligible: false,
    reason: 'Calls with unknown or unconfirmed status cannot be deleted.',
  };
}

export function isCallHistoryEntryDeletable(
  entry: CallHistoryEntry | null | undefined,
  activeCall?: CallSession | null,
): boolean {
  return getCallHistoryDeletionEligibility(entry, activeCall).eligible;
}

export interface SelectedCallIdsValidationResult {
  valid: boolean;
  ids: number[];
  reason?: string;
}

export function validateSelectedCallHistoryIds(
  callIds: unknown,
  options?: {
    entries?: CallHistoryEntry[];
    activeCall?: CallSession | null;
  },
): SelectedCallIdsValidationResult {
  if (!Array.isArray(callIds) || callIds.length === 0) {
    return {
      valid: false,
      ids: [],
      reason: 'Select at least one eligible call to delete.',
    };
  }

  const uniqueIds: number[] = [];
  const seen = new Set<number>();

  for (const candidate of callIds) {
    const validId = parseValidBackendCallId(candidate);
    if (validId === null) {
      return {
        valid: false,
        ids: [],
        reason: 'Selection contains an invalid call ID and cannot be deleted.',
      };
    }
    if (!seen.has(validId)) {
      seen.add(validId);
      uniqueIds.push(validId);
    }
  }

  if (uniqueIds.length === 0) {
    return {
      valid: false,
      ids: [],
      reason: 'Select at least one eligible call to delete.',
    };
  }

  if (options?.entries) {
    const entryByCallId = new Map<number, CallHistoryEntry[]>();
    for (const entry of options.entries) {
      const id = parseValidBackendCallId(entry.backendCallId);
      if (id !== null) {
        const list = entryByCallId.get(id) || [];
        list.push(entry);
        entryByCallId.set(id, list);
      }
    }

    for (const id of uniqueIds) {
      const matchingEntries = entryByCallId.get(id);
      if (!matchingEntries || matchingEntries.length === 0) {
        return {
          valid: false,
          ids: [],
          reason: 'One or more selected calls are no longer available in your call history.',
        };
      }
      const allEligible = matchingEntries.every(
        (entry) => getCallHistoryDeletionEligibility(entry, options.activeCall).eligible,
      );
      if (!allEligible) {
        const blocked = matchingEntries.find(
          (entry) => !getCallHistoryDeletionEligibility(entry, options.activeCall).eligible,
        );
        const eligibility = getCallHistoryDeletionEligibility(blocked, options.activeCall);
        return {
          valid: false,
          ids: [],
          reason: eligibility.reason || 'One or more selected calls are ineligible for deletion.',
        };
      }
    }
  }

  return {
    valid: true,
    ids: uniqueIds,
  };
}

export interface PendingSelectedDeleteSnapshot {
  callIds: number[];
  scopeKey: string;
}

/**
 * Returns unique valid positive integer backend call IDs for visible entries
 * that are currently eligible for deletion.
 */
export function getVisibleEligibleCallIds(
  visibleEntries: CallHistoryEntry[],
  activeCall: CallSession | null,
): number[] {
  const ids: number[] = [];
  const seen = new Set<number>();
  for (const entry of visibleEntries) {
    if (!getCallHistoryDeletionEligibility(entry, activeCall).eligible) continue;
    const id = parseValidBackendCallId(entry.backendCallId);
    if (id !== null && !seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
}

/**
 * Reconciles selected backend call IDs so hidden, filtered-out, active,
 * ringing, or removed rows are never silently kept selected.
 */
export function reconcileSelectedCallIds(
  currentSelected: ReadonlySet<number>,
  visibleEntries: CallHistoryEntry[],
  activeCall: CallSession | null,
): Set<number> {
  if (currentSelected.size === 0) return new Set();
  const visibleEligible = new Set(getVisibleEligibleCallIds(visibleEntries, activeCall));
  const next = new Set<number>();
  for (const id of currentSelected) {
    if (visibleEligible.has(id)) {
      next.add(id);
    }
  }
  return next;
}

export function toggleCallSelection(
  currentSelected: ReadonlySet<number>,
  entry: CallHistoryEntry,
  activeCall: CallSession | null,
): Set<number> {
  if (!getCallHistoryDeletionEligibility(entry, activeCall).eligible) {
    return new Set(currentSelected);
  }
  const id = parseValidBackendCallId(entry.backendCallId);
  if (id === null) {
    return new Set(currentSelected);
  }
  const next = new Set(currentSelected);
  if (next.has(id)) {
    next.delete(id);
  } else {
    next.add(id);
  }
  return next;
}

export function toggleSelectAllVisibleEligible(
  currentSelected: ReadonlySet<number>,
  visibleEntries: CallHistoryEntry[],
  activeCall: CallSession | null,
): Set<number> {
  const visibleEligibleIds = getVisibleEligibleCallIds(visibleEntries, activeCall);
  if (visibleEligibleIds.length === 0) {
    return new Set();
  }
  const allSelected = visibleEligibleIds.every((id) => currentSelected.has(id));
  if (allSelected) {
    return new Set();
  }
  return new Set(visibleEligibleIds);
}

export function createConfirmedSelectedDeleteSnapshot(
  selectedIds: ReadonlySet<number>,
  allEntries: CallHistoryEntry[],
  activeCall: CallSession | null,
  scopeKey: string,
): PendingSelectedDeleteSnapshot | null {
  const rawIds = Array.from(selectedIds);
  const validation = validateSelectedCallHistoryIds(rawIds, {
    entries: allEntries,
    activeCall,
  });
  if (!validation.valid) {
    return null;
  }
  return {
    callIds: validation.ids,
    scopeKey,
  };
}

const ZERO_DURATION_OUTCOMES = new Set<CallHistoryOutcome>([
  'missed',
  'rejected',
  'cancelled',
  'busy',
  'unavailable',
  'failed',
]);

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
      const parsed = Number(val);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return undefined;
}

interface ExtractedParticipantRecord {
  userId?: string;
  employeeCode?: string;
  name?: string;
  avatar?: string;
  participantStatus?: string;
}

function extractUserObjectFields(obj: unknown): ExtractedParticipantRecord {
  if (!isRecord(obj)) return {};
  const rawUserId = readString(obj, ['user_id', 'userId', 'id']);
  const normalizedUserId = rawUserId
    ? extractNumericUserIdFromIdentity(rawUserId) || rawUserId
    : undefined;
  const employeeCode = readString(obj, ['employee_id', 'employeeId', 'employee_code', 'emp_id']);
  const rawName = readString(obj, ['full_name', 'fullName', 'name', 'user_name', 'userName', 'display_name']);
  const name = rawName && !isPlaceholderDisplayName(rawName, normalizedUserId) ? rawName : undefined;
  const rawAvatar = readString(obj, ['profile_photo', 'profilePhoto', 'avatar', 'photo_url', 'image_url']);
  const avatar = resolveSafeProfilePhotoUrl(rawAvatar);
  const participantStatus = readString(obj, ['participant_status', 'status', 'outcome']);
  return {
    userId: normalizedUserId,
    employeeCode: employeeCode && employeeCode !== normalizedUserId ? employeeCode : undefined,
    name,
    avatar,
    participantStatus,
  };
}

const CONFIRMED_PARTICIPANT_EXITED = new Set(['left', 'ended', 'completed']);
const CONFIRMED_PARTICIPANT_JOINED = new Set(['joined', 'connected', 'accepted', 'answered']);
const GLOBAL_ACTIVE_STATUSES = new Set([
  'ongoing',
  'in_progress',
  'active',
  'ringing',
  'connecting',
  'initiated',
]);
const GLOBAL_UNANSWERED_STATUSES = new Set(['missed', 'no_answer', 'unanswered']);

export function normalizeCallHistoryOutcome(
  callStatusRaw?: string,
  participantStatusRaw?: string,
): CallHistoryOutcome {
  const participantStatus = (participantStatusRaw || '').toLowerCase().trim();
  const callStatus = (callStatusRaw || '').toLowerCase().trim();

  // 1. Explicit negative terminal participant outcomes always win for this user
  if (participantStatus === 'missed' || participantStatus === 'no_answer') return 'missed';
  if (participantStatus === 'rejected' || participantStatus === 'declined') {
    return 'rejected';
  }
  if (participantStatus === 'cancelled' || participantStatus === 'canceled') {
    return 'cancelled';
  }
  if (participantStatus === 'busy') return 'busy';
  if (participantStatus === 'failed' || participantStatus === 'error' || participantStatus === 'timeout') {
    return 'failed';
  }

  // 2. Explicit confirmed participation wins over contradictory global statuses
  //    (e.g., group global call_status="missed" when this user actually joined/left/completed)
  if (CONFIRMED_PARTICIPANT_EXITED.has(participantStatus)) {
    return 'completed';
  }
  if (CONFIRMED_PARTICIPANT_JOINED.has(participantStatus)) {
    if (GLOBAL_ACTIVE_STATUSES.has(callStatus)) {
      return 'ongoing';
    }
    return 'completed';
  }

  // 3. Fallback to global call status only when participant-specific evidence is absent/pending
  if (GLOBAL_UNANSWERED_STATUSES.has(callStatus)) {
    return 'missed';
  }
  if (callStatus === 'rejected' || callStatus === 'declined') return 'rejected';
  if (callStatus === 'cancelled' || callStatus === 'canceled') return 'cancelled';
  if (callStatus === 'failed' || callStatus === 'error' || callStatus === 'timeout') return 'failed';
  if (callStatus === 'busy') return 'busy';

  if (GLOBAL_ACTIVE_STATUSES.has(callStatus)) {
    return 'ongoing';
  }

  if (
    callStatus === 'ended' ||
    callStatus === 'completed' ||
    callStatus === 'answered' ||
    callStatus === 'connected'
  ) {
    return 'completed';
  }

  return 'cancelled';
}

export function computeSafeCallDurationSeconds(params: {
  backendDurationSeconds?: number;
  connectedAt?: string;
  acceptedAt?: string;
  endedAt?: string;
  outcome: CallHistoryOutcome;
}): number {
  if (ZERO_DURATION_OUTCOMES.has(params.outcome)) {
    return 0;
  }

  if (
    typeof params.backendDurationSeconds === 'number' &&
    Number.isFinite(params.backendDurationSeconds) &&
    params.backendDurationSeconds > 0
  ) {
    return Math.floor(params.backendDurationSeconds);
  }

  // Only calculate elapsed conversation time from confirmed connected/accepted + ended instants
  // (never include pre-answer ringing time as conversation duration).
  const startStr = params.connectedAt || params.acceptedAt;
  if (startStr && params.endedAt) {
    const startDate = parseISTInstant(startStr);
    const endDate = parseISTInstant(params.endedAt);
    if (startDate && endDate) {
      const diffSeconds = Math.floor((endDate.getTime() - startDate.getTime()) / 1000);
      return diffSeconds > 0 ? diffSeconds : 0;
    }
  }

  return 0;
}

function normalizeValidBackendIsoTimestamp(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const trimmed = raw.trim();
  // Accept explicit offset-aware ISO strings (+05:30 / -HH:MM / Z) without adding manual offsets
  if (!/(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(trimmed)) {
    return undefined;
  }
  const parsed = parseISTInstant(trimmed);
  if (!parsed) return undefined;
  return toISTDateTimeISO(parsed) || undefined;
}

function normalizeTokenResponse(value: unknown): CallTokenResponse | null {
  if (!isRecord(value)) return null;
  if (
    typeof value.call_id !== 'number' ||
    !Number.isFinite(value.call_id) ||
    typeof value.room_name !== 'string' ||
    value.room_name.trim().length === 0 ||
    typeof value.livekit_url !== 'string' ||
    value.livekit_url.trim().length === 0 ||
    typeof value.token !== 'string' ||
    value.token.trim().length === 0
  ) {
    return null;
  }

  return {
    call_id: Math.trunc(value.call_id),
    room_name: value.room_name.trim(),
    livekit_url: value.livekit_url.trim(),
    token: value.token.trim(),
    connected_at: normalizeValidBackendIsoTimestamp(value.connected_at) ?? null,
    started_at: normalizeValidBackendIsoTimestamp(value.started_at) ?? null,
  };
}

/**
 * Extracts optional pagination metadata when provided by the backend response wrapper.
 */
export function extractCallHistoryPaginationMeta(raw: unknown, itemCount: number): {
  total: number;
  hasServerPagination: boolean;
} {
  if (isRecord(raw)) {
    const total = readNumber(raw, ['total', 'total_count', 'totalCount', 'count']);
    const page = readNumber(raw, ['page', 'current_page']);
    const totalPages = readNumber(raw, ['total_pages', 'totalPages']);
    if (total !== undefined && total >= 0) {
      return {
        total,
        hasServerPagination: Boolean(page !== undefined || totalPages !== undefined || total > itemCount),
      };
    }
  }
  return {
    total: itemCount,
    hasServerPagination: false,
  };
}

/**
 * Normalizes `GET /{company_slug}/calls/history` responses using the confirmed
 * backend schema (`call_id`, `chat_id`, `initiated_by`, `call_type`, `call_status`,
 * `participant_status`, `room_name`, `started_at`, `connected_at`, `ended_at`,
 * `duration_seconds`, `created_at`) plus optional nested employee/participant objects
 * without inventing mock entries or guessing undocumented data.
 */
export function normalizeCallHistoryResponse(
  raw: unknown,
  currentUserId?: string,
): CallHistoryEntry[] {
  let items: unknown[] = [];
  if (Array.isArray(raw)) {
    items = raw;
  } else if (isRecord(raw)) {
    const candidate = raw.history ?? raw.calls ?? raw.items ?? raw.data ?? raw.results;
    if (Array.isArray(candidate)) {
      items = candidate;
    }
  }

  const normalizedCurrentUserId = currentUserId
    ? extractNumericUserIdFromIdentity(String(currentUserId)) || String(currentUserId).trim()
    : '';

  const parsed: CallHistoryEntry[] = [];
  const indexByCallId = new Map<number, number>();

  items.forEach((item, index) => {
    if (!isRecord(item)) return;

    const callIdNum = readNumber(item, ['call_id', 'id']);
    const chatId = readString(item, ['chat_id', 'chatId']);
    if (!chatId && callIdNum === undefined) return;

    const rawCallType = (readString(item, ['call_type', 'callType']) || 'audio').toLowerCase();
    const callType = rawCallType === 'video' ? 'video' : 'audio';

    const participantsRaw = item.participants ?? item.members ?? item.participant_ids;
    const extractedParticipants: ExtractedParticipantRecord[] = Array.isArray(participantsRaw)
      ? participantsRaw
          .map((p) => {
            if (isRecord(p)) return extractUserObjectFields(p);
            const idStr =
              typeof p === 'number' || typeof p === 'string'
                ? extractNumericUserIdFromIdentity(String(p)) || String(p).trim()
                : undefined;
            return idStr ? { userId: idStr } : {};
          })
          .filter((p) => Boolean(p.userId || p.name))
      : [];

    const participantCount = Array.isArray(participantsRaw)
      ? Math.max(participantsRaw.length, 2)
      : Math.max(readNumber(item, ['participant_count', 'member_count']) ?? 2, 2);

    const rawMode = (readString(item, ['call_mode', 'callMode', 'chat_type']) || '').toLowerCase();
    const callMode =
      rawMode === 'group' || participantCount > 2 || (chatId ? !chatId.includes('_') : false)
        ? 'group'
        : 'individual';

    const callerObj = extractUserObjectFields(item.caller ?? item.initiated_by_user ?? item.initiator);
    const receiverObj = extractUserObjectFields(item.receiver ?? item.callee);
    const peerObj = extractUserObjectFields(item.peer ?? item.other_user ?? item.target_user);

    const initiatedByRaw =
      callerObj.userId || readString(item, ['initiated_by', 'caller_id', 'started_by', 'initiator_id']);
    const callerId = initiatedByRaw
      ? extractNumericUserIdFromIdentity(initiatedByRaw) || initiatedByRaw
      : undefined;

    const rawDirection = (readString(item, ['direction']) || '').toLowerCase();
    const direction: 'incoming' | 'outgoing' =
      rawDirection === 'incoming' || rawDirection === 'outgoing'
        ? rawDirection
        : callerId && normalizedCurrentUserId && callerId !== normalizedCurrentUserId
          ? 'incoming'
          : 'outgoing';

    const rawReceiverId =
      receiverObj.userId ||
      peerObj.userId ||
      readString(item, ['receiver_id', 'peer_user_id', 'callee_id']);
    let receiverId = rawReceiverId
      ? extractNumericUserIdFromIdentity(rawReceiverId) || rawReceiverId
      : undefined;

    if (!receiverId && callMode === 'individual') {
      const nonSelfParticipant = extractedParticipants.find(
        (p) => p.userId && p.userId !== normalizedCurrentUserId,
      );
      if (nonSelfParticipant?.userId) {
        receiverId = nonSelfParticipant.userId;
      } else if (chatId && normalizedCurrentUserId) {
        const derived = derivePeerIdsFromIndividualChatId(chatId, normalizedCurrentUserId);
        if (derived.length > 0) receiverId = derived[0];
      }
    }

    const peerRecord =
      direction === 'incoming'
        ? callerObj
        : receiverObj.userId || receiverObj.name
          ? receiverObj
          : peerObj;

    let peerUserId =
      direction === 'incoming' ? callerId || peerObj.userId : receiverId || peerObj.userId;
    if (!peerUserId && callMode === 'individual' && chatId && normalizedCurrentUserId) {
      peerUserId = derivePeerIdsFromIndividualChatId(chatId, normalizedCurrentUserId)[0];
    }

    const currentUserParticipant = normalizedCurrentUserId
      ? extractedParticipants.find((p) => p.userId === normalizedCurrentUserId)
      : undefined;

    const startedAtRaw =
      readString(item, ['started_at', 'created_at', 'missed_at', 'accepted_at', 'ended_at', 'startedAt']) || '';
    const startedAt = normalizeValidBackendIsoTimestamp(startedAtRaw) || startedAtRaw;
    const connectedAt = normalizeValidBackendIsoTimestamp(readString(item, ['connected_at', 'connectedAt']));
    const acceptedAt = normalizeValidBackendIsoTimestamp(readString(item, ['accepted_at', 'acceptedAt']));
    const endedAt = normalizeValidBackendIsoTimestamp(readString(item, ['ended_at', 'endedAt']));

    const callStatus = readString(item, ['call_status', 'status', 'state']);
    const participantStatus =
      readString(item, ['participant_status', 'outcome']) || currentUserParticipant?.participantStatus;
    const outcome = normalizeCallHistoryOutcome(callStatus, participantStatus);
    const normalizedP = (participantStatus || '').toLowerCase().trim();
    const normalizedC = (callStatus || '').toLowerCase().trim();
    if (
      GLOBAL_UNANSWERED_STATUSES.has(normalizedC) &&
      (CONFIRMED_PARTICIPANT_JOINED.has(normalizedP) || CONFIRMED_PARTICIPANT_EXITED.has(normalizedP))
    ) {
      logCallDiagnostic({
        callId: callIdNum,
        side: 'system',
        event: 'HISTORY_STATUS_CONFLICT',
        detail: {
          globalStatus: normalizedC,
          participantOutcome: normalizedP,
          resolvedOutcome: outcome,
        },
      });
    }

    const rawDuration = readNumber(item, ['duration_seconds', 'duration', 'durationSeconds']);
    const durationSeconds = computeSafeCallDurationSeconds({
      backendDurationSeconds: rawDuration,
      connectedAt,
      acceptedAt,
      endedAt,
      outcome,
    });

    const nonSelfNames = extractedParticipants
      .filter((p) => p.userId !== normalizedCurrentUserId && p.name)
      .map((p) => p.name as string);

    const explicitPeerName =
      peerRecord.name ||
      readString(
        item,
        direction === 'incoming'
          ? ['peer_name', 'caller_name', 'initiator_name']
          : ['peer_name', 'receiver_name', 'callee_name'],
      );
    const sanitizedExplicitPeerName =
      explicitPeerName && !isPlaceholderDisplayName(explicitPeerName, peerUserId)
        ? explicitPeerName
        : undefined;

    const explicitChatName = readString(item, ['chat_name', 'chatName', 'group_name', 'groupName']);
    const chatName =
      (explicitChatName && !isPlaceholderDisplayName(explicitChatName, peerUserId)
        ? explicitChatName
        : sanitizedExplicitPeerName) ||
      (callMode === 'group' ? 'Group Call' : `Chat ${chatId || callIdNum || index + 1}`);

    const rawPeerAvatar =
      peerRecord.avatar ||
      readString(
        item,
        direction === 'incoming'
          ? ['initiator_profile_photo', 'initiator_avatar', 'caller_photo', 'caller_avatar', 'peer_avatar', 'profile_photo']
          : ['peer_avatar', 'receiver_avatar', 'callee_avatar', 'profile_photo'],
      );
    const peerAvatar = resolveSafeProfilePhotoUrl(rawPeerAvatar);

    const entry: CallHistoryEntry = {
      id: `call-hist-${callIdNum ?? index}-${startedAt || 'pending'}`,
      backendCallId: callIdNum,
      chatId: chatId || String(callIdNum ?? ''),
      chatName,
      callType,
      callMode,
      direction,
      outcome,
      callStatus,
      participantStatus,
      participantCount,
      durationSeconds,
      startedAt,
      connectedAt: connectedAt || acceptedAt,
      endedAt,
      callerId,
      receiverId,
      peerUserId,
      peerName: sanitizedExplicitPeerName,
      peerEmployeeCode:
        peerRecord.employeeCode || readString(item, ['peer_employee_id', 'employee_code']),
      peerAvatar,
      isPeerResolved: Boolean(sanitizedExplicitPeerName || (callMode === 'group' && explicitChatName)),
      resolvedMemberNames: nonSelfNames.length > 0 ? nonSelfNames : undefined,
    };

    if (callIdNum !== undefined) {
      const existingIdx = indexByCallId.get(callIdNum);
      if (existingIdx !== undefined) {
        const existing = parsed[existingIdx];
        const existingConfirmed =
          existing.outcome === 'completed' || existing.outcome === 'ongoing';
        const incomingFallbackNegative =
          entry.outcome === 'missed' || entry.outcome === 'cancelled';
        const incomingHasExplicitParticipantNegative =
          Boolean(entry.participantStatus) &&
          ['missed', 'no_answer', 'rejected', 'declined', 'cancelled', 'canceled'].includes(
            entry.participantStatus.toLowerCase().trim(),
          );
        const existingIsCompletedTerminal = existing.outcome === 'completed';
        const incomingIsStaleOngoing = entry.outcome === 'ongoing';
        const existingEndedMs = parseISTInstant(existing.endedAt)?.getTime() ?? 0;
        const incomingConnectedMs = parseISTInstant(entry.connectedAt)?.getTime() ?? 0;
        const hasNewerRejoinTimestamp =
          existingEndedMs > 0 && incomingConnectedMs > existingEndedMs;
        const preserveExistingOutcome =
          (existingConfirmed &&
            incomingFallbackNegative &&
            !incomingHasExplicitParticipantNegative) ||
          (existingIsCompletedTerminal &&
            incomingIsStaleOngoing &&
            !hasNewerRejoinTimestamp);
        logCallDiagnostic({
          callId: callIdNum,
          side: 'system',
          event: 'HISTORY_DUPLICATE_MERGED',
          detail: {
            preservedExistingOutcome: preserveExistingOutcome,
            resolvedOutcome: preserveExistingOutcome ? existing.outcome : entry.outcome,
          },
        });
        parsed[existingIdx] = {
          ...existing,
          ...entry,
          outcome: preserveExistingOutcome ? existing.outcome : entry.outcome,
          callStatus: preserveExistingOutcome ? existing.callStatus : entry.callStatus,
          participantStatus: preserveExistingOutcome
            ? existing.participantStatus
            : entry.participantStatus,
          chatName:
            !isPlaceholderDisplayName(existing.chatName, existing.peerUserId)
              ? existing.chatName
              : entry.chatName,
          peerName: existing.peerName || entry.peerName,
          peerAvatar: existing.peerAvatar || entry.peerAvatar,
          durationSeconds: Math.max(existing.durationSeconds, entry.durationSeconds),
        };
        return;
      }
      indexByCallId.set(callIdNum, parsed.length);
    }

    parsed.push(entry);
  });

  // Sort chronologically newest-first using IST-aware instant parsing with deterministic tiebreaker
  return parsed
    .map((entry, idx) => ({
      entry,
      idx,
      ts: parseISTInstant(entry.startedAt)?.getTime() ?? 0,
    }))
    .sort((a, b) => {
      if (b.ts !== a.ts) return b.ts - a.ts;
      const callDiff = (b.entry.backendCallId ?? 0) - (a.entry.backendCallId ?? 0);
      if (callDiff !== 0) return callDiff;
      return a.idx - b.idx;
    })
    .map((item) => item.entry);
}

class CallApiService {
  readonly isPersistentHistorySupported = true;
  readonly isDeleteHistorySupported = CALL_HISTORY_BACKEND_CAPABILITIES.deleteSingleSupported;
  readonly isBulkClearHistorySupported = CALL_HISTORY_BACKEND_CAPABILITIES.bulkClearSupported;
  private startInFlight = false;
  private acceptInFlightIds = new Set<number>();
  private joinInFlightIds = new Set<number>();
  private deleteSingleInFlightIds = new Set<number>();
  private bulkDeleteInFlight = false;
  private clearAllInFlight = false;

  async startCall(payload: CallStartRequest, signal?: AbortSignal): Promise<CallTokenResponse> {
    if (this.startInFlight) {
      throw new Error('Call start is already in progress.');
    }
    this.startInFlight = true;
    try {
      logCallDiagnostic({
        side: 'caller',
        event: 'API POST /calls/start',
        detail: { callType: payload.call_type, participantCount: payload.participant_ids.length },
      });
      const rawResp = await apiService.startCall(payload, signal);
      const response = normalizeTokenResponse(rawResp);
      if (!response) {
        throw new Error('Server returned an incomplete LiveKit call token response.');
      }
      logCallDiagnostic({
        callId: response.call_id,
        side: 'caller',
        event: 'API POST /calls/start 201',
      });
      return response;
    } finally {
      this.startInFlight = false;
    }
  }

  async acceptCall(callId: number, signal?: AbortSignal): Promise<unknown> {
    if (!Number.isFinite(callId) || callId <= 0) {
      throw new Error('Invalid numeric call ID for accepting call.');
    }
    if (this.acceptInFlightIds.has(callId)) {
      throw new Error('Call acceptance is already in progress.');
    }
    this.acceptInFlightIds.add(callId);
    try {
      logCallDiagnostic({ callId, side: 'receiver', event: 'API PUT /calls/{id}/accept' });
      const res = await apiService.acceptCall(callId, signal);
      logCallDiagnostic({ callId, side: 'receiver', event: 'API PUT /calls/{id}/accept OK' });
      return res;
    } finally {
      this.acceptInFlightIds.delete(callId);
    }
  }

  async rejectCall(callId: number, signal?: AbortSignal): Promise<unknown> {
    logCallDiagnostic({ callId, side: 'receiver', event: 'API PUT /calls/{id}/reject' });
    return apiService.rejectCall(callId, signal);
  }

  async joinCall(callId: number, signal?: AbortSignal): Promise<CallTokenResponse> {
    if (!Number.isFinite(callId) || callId <= 0) {
      throw new Error('Invalid numeric call ID for joining call.');
    }
    if (this.joinInFlightIds.has(callId)) {
      throw new Error('Call join request is already in progress.');
    }
    this.joinInFlightIds.add(callId);
    try {
      logCallDiagnostic({ callId, side: 'system', event: 'API POST /calls/{id}/join' });
      const rawResp = await apiService.joinCall(callId, signal);
      const response = normalizeTokenResponse(rawResp);
      if (!response) {
        throw new Error('Server returned an incomplete LiveKit join token response.');
      }
      logCallDiagnostic({ callId, side: 'system', event: 'API POST /calls/{id}/join OK' });
      return response;
    } finally {
      this.joinInFlightIds.delete(callId);
    }
  }

  async leaveCall(callId: number, signal?: AbortSignal): Promise<unknown> {
    logCallDiagnostic({ callId, side: 'system', event: 'API PUT /calls/{id}/leave' });
    return apiService.leaveCall(callId, signal);
  }

  async endCall(callId: number, signal?: AbortSignal): Promise<unknown> {
    logCallDiagnostic({ callId, side: 'system', event: 'API PUT /calls/{id}/end' });
    return apiService.endCall(callId, signal);
  }

  async markMissed(callId: number, signal?: AbortSignal): Promise<unknown> {
    logCallDiagnostic({ callId, side: 'system', event: 'API PUT /calls/{id}/missed' });
    return apiService.markCallMissed(callId, signal);
  }

  private normalizeScreenShareResponse(
    raw: unknown,
    fallbackCallId: number,
    options: { requirePresenterId: boolean; expectedIsSharing?: boolean },
  ): CallScreenShareResponse {
    if (!isRecord(raw)) {
      throw new Error('Malformed screen-share response from server.');
    }

    const parsedCallId = readNumber(raw, ['call_id', 'callId']) ?? fallbackCallId;
    if (!Number.isFinite(parsedCallId) || parsedCallId <= 0) {
      throw new Error('Invalid call_id in screen-share response.');
    }

    const rawPresenterId = readNumber(raw, ['presenter_user_id', 'presenterUserId', 'user_id', 'userId']);
    const presenter_user_id =
      rawPresenterId !== undefined && Number.isFinite(rawPresenterId) && rawPresenterId > 0
        ? Math.trunc(rawPresenterId)
        : null;

    if (options.requirePresenterId && presenter_user_id === null) {
      throw new Error('Missing valid presenter_user_id in screen-share start response.');
    }

    if (typeof raw.is_sharing !== 'boolean') {
      throw new Error('Missing is_sharing status in screen-share response.');
    }

    const rawMessage = readString(raw, ['message']);
    const stale_ignored =
      options.expectedIsSharing === false &&
      Boolean(rawMessage) &&
      /stale\s+screen\s+share\s+stop\s+ignored/i.test(rawMessage);

    const genInspection = inspectScreenShareLockGeneration(raw);
    const lock_generation =
      genInspection.state === 'valid' ? genInspection.value : undefined;
    const lock_generation_invalid = genInspection.state === 'invalid';

    if (
      !stale_ignored &&
      options.expectedIsSharing !== undefined &&
      raw.is_sharing !== options.expectedIsSharing
    ) {
      throw new Error(
        options.expectedIsSharing
          ? 'Server did not grant screen-share lock.'
          : 'Server did not release screen-share lock.',
      );
    }

    const message =
      rawMessage ||
      (raw.is_sharing ? 'Screen share lock acquired.' : 'Screen share lock released.');

    return {
      call_id: Math.trunc(parsedCallId),
      presenter_user_id,
      is_sharing: raw.is_sharing,
      message,
      ...(lock_generation !== undefined ? { lock_generation } : {}),
      ...(lock_generation_invalid ? { lock_generation_invalid: true } : {}),
      ...(stale_ignored ? { stale_ignored: true } : {}),
    };
  }

  async getActiveCall(signal?: AbortSignal): Promise<ActiveCallResponse> {
    logCallDiagnostic({ side: 'system', event: 'API GET /calls/active' });
    const raw = await apiService.getActiveCall(signal);
    return normalizeActiveCallResponse(raw);
  }

  async startScreenShare(
    callId: number,
    signal?: AbortSignal,
  ): Promise<CallScreenShareResponse> {
    if (!Number.isFinite(callId) || callId <= 0) {
      throw new Error('Invalid numeric call ID for starting screen share.');
    }
    logCallDiagnostic({ callId, side: 'system', event: 'API POST /calls/{id}/screen-share/start' });
    const raw = await apiService.startScreenShare(callId, signal);
    return this.normalizeScreenShareResponse(raw, callId, {
      requirePresenterId: true,
      expectedIsSharing: true,
    });
  }

  async stopScreenShare(
    callId: number,
    signal?: AbortSignal,
    lockGeneration?: number,
  ): Promise<CallScreenShareResponse> {
    if (!Number.isFinite(callId) || callId <= 0) {
      throw new Error('Invalid numeric call ID for stopping screen share.');
    }
    let validLockGen: number | undefined;
    if (lockGeneration !== undefined) {
      validLockGen = parseActiveScreenShareLockGeneration(lockGeneration);
      if (validLockGen === undefined) {
        throw new Error('Invalid active screen-share lock generation for stop request.');
      }
    }
    logCallDiagnostic({
      callId,
      side: 'system',
      event: 'API POST /calls/{id}/screen-share/stop',
      detail: { lockGeneration: validLockGen ?? null },
    });
    const raw = await apiService.stopScreenShare(callId, signal, validLockGen);
    return this.normalizeScreenShareResponse(raw, callId, {
      requirePresenterId: false,
      expectedIsSharing: false,
    });
  }

  private normalizeDeleteSingleResponse(
    raw: unknown,
    expectedCallId: number,
  ): CallHistoryDeleteSingleResponse {
    if (!isRecord(raw)) {
      throw new Error('Malformed call history deletion response from server.');
    }
    const respCallId = readNumber(raw, ['call_id', 'callId']);
    if (
      respCallId === undefined ||
      !Number.isInteger(respCallId) ||
      respCallId <= 0 ||
      respCallId !== expectedCallId
    ) {
      throw new Error('Server response call_id did not match the requested call history deletion.');
    }
    const message = readString(raw, ['message']) || 'Call history item deleted';
    return {
      message,
      call_id: Math.trunc(respCallId),
    };
  }

  private normalizeBulkDeleteResponse(raw: unknown): CallHistoryBulkDeleteResponse {
    if (!isRecord(raw)) {
      throw new Error('Malformed bulk call history deletion response from server.');
    }
    const deletedCount = readNumber(raw, ['deleted_count', 'deletedCount']);
    if (
      deletedCount === undefined ||
      !Number.isFinite(deletedCount) ||
      deletedCount < 0 ||
      Math.trunc(deletedCount) !== deletedCount
    ) {
      throw new Error('Server response did not include a valid deleted_count.');
    }
    const message = readString(raw, ['message']) || 'Call history deleted';
    return {
      message,
      deleted_count: Math.trunc(deletedCount),
    };
  }

  /**
   * Explicitly deletes a single terminal call history record belonging to the current user.
   * Never shares implementation with bulk/clear-all endpoints.
   */
  async deleteCallHistoryItem(
    callId: number,
    signal?: AbortSignal,
  ): Promise<CallHistoryDeleteSingleResponse> {
    const validId = parseValidBackendCallId(callId);
    if (validId === null) {
      throw new Error('Invalid numeric call ID for deleting call history item.');
    }
    if (this.deleteSingleInFlightIds.has(validId) || this.bulkDeleteInFlight || this.clearAllInFlight) {
      throw new Error('A call history deletion is already in progress.');
    }
    this.deleteSingleInFlightIds.add(validId);
    try {
      logCallDiagnostic({ callId: validId, side: 'system', event: 'API DELETE /calls/history/{id}' });
      const raw = await apiService.deleteCallHistoryItem(validId, signal);
      const normalized = this.normalizeDeleteSingleResponse(raw, validId);
      logCallDiagnostic({ callId: validId, side: 'system', event: 'API DELETE /calls/history/{id} OK' });
      return normalized;
    } finally {
      this.deleteSingleInFlightIds.delete(validId);
    }
  }

  /**
   * Explicitly deletes only the validated non-empty set of selected call IDs (`{ call_ids: [...] }`).
   * Rejects empty/malformed/partially invalid arrays before any HTTP request and never sends `{}`.
   */
  async deleteSelectedCallHistory(
    callIds: number[],
    signal?: AbortSignal,
  ): Promise<CallHistoryBulkDeleteResponse> {
    const validation = validateSelectedCallHistoryIds(callIds);
    if (!validation.valid) {
      throw new Error(validation.reason || 'Select at least one eligible call to delete.');
    }
    if (this.bulkDeleteInFlight || this.clearAllInFlight || this.deleteSingleInFlightIds.size > 0) {
      throw new Error('A call history deletion is already in progress.');
    }
    this.bulkDeleteInFlight = true;
    try {
      logCallDiagnostic({
        side: 'system',
        event: 'API DELETE /calls/history (selected)',
        detail: { count: validation.ids.length },
      });
      const raw = await apiService.deleteSelectedCallHistory(validation.ids, signal);
      const normalized = this.normalizeBulkDeleteResponse(raw);
      logCallDiagnostic({
        side: 'system',
        event: 'API DELETE /calls/history (selected) OK',
        detail: { deletedCount: normalized.deleted_count },
      });
      return normalized;
    } finally {
      this.bulkDeleteInFlight = false;
    }
  }

  /**
   * Explicitly clears all terminal call history records (`{}`) for the authenticated user
   * in the current company/branch scope after dedicated Clear All confirmation.
   */
  async clearAllCallHistory(signal?: AbortSignal): Promise<CallHistoryBulkDeleteResponse> {
    if (this.clearAllInFlight || this.bulkDeleteInFlight || this.deleteSingleInFlightIds.size > 0) {
      throw new Error('A call history deletion is already in progress.');
    }
    this.clearAllInFlight = true;
    try {
      logCallDiagnostic({
        side: 'system',
        event: 'API DELETE /calls/history (clear all)',
      });
      const raw = await apiService.clearAllCallHistory(signal);
      const normalized = this.normalizeBulkDeleteResponse(raw);
      logCallDiagnostic({
        side: 'system',
        event: 'API DELETE /calls/history (clear all) OK',
        detail: { deletedCount: normalized.deleted_count },
      });
      return normalized;
    } finally {
      this.clearAllInFlight = false;
    }
  }

  async getHistory(
    currentUserId?: string,
    signal?: AbortSignal
  ): Promise<{
    entries: CallHistoryEntry[];
    rawResponse: unknown;
    total: number;
    hasServerPagination: boolean;
  }> {
    const rawResponse = await apiService.getCallHistory(signal);
    const entries = normalizeCallHistoryResponse(rawResponse, currentUserId);
    const pagination = extractCallHistoryPaginationMeta(rawResponse, entries.length);
    return {
      entries,
      rawResponse,
      total: pagination.total,
      hasServerPagination: pagination.hasServerPagination,
    };
  }
}

export const callApiService = new CallApiService();
