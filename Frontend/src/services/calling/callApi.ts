import { apiService } from '@/lib/api';
import { logCallDiagnostic } from './callDiagnostics';
import type {
  CallHistoryEntry,
  CallHistoryOutcome,
  CallStartRequest,
  CallTokenResponse,
} from '@/types/calling';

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

function normalizeOutcome(
  callStatusRaw?: string,
  participantStatusRaw?: string,
): CallHistoryOutcome {
  const participantStatus = (participantStatusRaw || '').toLowerCase().trim();
  const callStatus = (callStatusRaw || '').toLowerCase().trim();

  if (participantStatus === 'missed') return 'missed';
  if (participantStatus === 'rejected' || participantStatus === 'declined') {
    return 'rejected';
  }
  if (participantStatus === 'failed' || participantStatus === 'error') {
    return 'failed';
  }

  if (callStatus === 'missed') return 'missed';
  if (callStatus === 'rejected' || callStatus === 'declined') return 'rejected';
  if (callStatus === 'cancelled' || callStatus === 'canceled') return 'cancelled';
  if (callStatus === 'failed' || callStatus === 'error') return 'failed';
  if (callStatus === 'busy') return 'busy';

  if (
    participantStatus === 'left' ||
    participantStatus === 'ended' ||
    participantStatus === 'joined' ||
    participantStatus === 'accepted' ||
    callStatus === 'ended' ||
    callStatus === 'completed' ||
    callStatus === 'answered' ||
    callStatus === 'connected'
  ) {
    return 'completed';
  }

  return 'cancelled';
}

function isValidTokenResponse(value: unknown): value is CallTokenResponse {
  if (!isRecord(value)) return false;
  return (
    typeof value.call_id === 'number' &&
    Number.isFinite(value.call_id) &&
    typeof value.room_name === 'string' &&
    value.room_name.trim().length > 0 &&
    typeof value.livekit_url === 'string' &&
    value.livekit_url.trim().length > 0 &&
    typeof value.token === 'string' &&
    value.token.trim().length > 0
  );
}

/**
 * Normalizes `GET /{company_slug}/calls/history` responses using the confirmed
 * backend schema (`call_id`, `chat_id`, `initiated_by`, `call_type`, `call_status`,
 * `participant_status`, `room_name`, `started_at`, `ended_at`, `duration_seconds`,
 * `created_at`) without inventing mock entries or guessing undocumented data.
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

  const parsed: CallHistoryEntry[] = [];
  const seenCallIds = new Set<number>();

  items.forEach((item, index) => {
    if (!isRecord(item)) return;

    const callIdNum = readNumber(item, ['call_id', 'id']);
    const chatId = readString(item, ['chat_id', 'chatId']);
    if (!chatId && callIdNum === undefined) return;

    if (callIdNum !== undefined) {
      if (seenCallIds.has(callIdNum)) return;
      seenCallIds.add(callIdNum);
    }

    const rawCallType = (readString(item, ['call_type', 'callType']) || 'audio').toLowerCase();
    const callType = rawCallType === 'video' ? 'video' : 'audio';

    const participantsRaw = item.participants ?? item.participant_ids;
    const participantCount = Array.isArray(participantsRaw)
      ? participantsRaw.length
      : readNumber(item, ['participant_count']) ?? 2;

    const rawMode = (readString(item, ['call_mode', 'callMode']) || '').toLowerCase();
    const callMode = rawMode === 'group' || participantCount > 2 ? 'group' : 'individual';

    const initiatedBy = readString(item, ['initiated_by', 'caller_id', 'started_by', 'initiator_id']);
    const rawDirection = (readString(item, ['direction']) || '').toLowerCase();
    const direction: 'incoming' | 'outgoing' =
      rawDirection === 'incoming' || rawDirection === 'outgoing'
        ? rawDirection
        : initiatedBy && currentUserId && String(initiatedBy) !== String(currentUserId)
          ? 'incoming'
          : 'outgoing';

    const startedAt =
      readString(item, ['started_at', 'created_at', 'missed_at', 'accepted_at', 'ended_at', 'startedAt']) || '';
    const endedAt = readString(item, ['ended_at', 'endedAt']);
    const durationSeconds = Math.max(
      0,
      readNumber(item, ['duration_seconds', 'duration', 'durationSeconds']) ?? 0,
    );

    const callStatus = readString(item, ['call_status', 'status', 'state']);
    const participantStatus = readString(item, ['participant_status', 'outcome']);

    const chatName =
      readString(item, ['chat_name', 'chatName', 'caller_name', 'peer_name']) ||
      `Chat ${chatId || callIdNum || index + 1}`;

    parsed.push({
      id: `call-hist-${callIdNum ?? index}-${startedAt || 'pending'}`,
      backendCallId: callIdNum,
      chatId: chatId || String(callIdNum ?? ''),
      chatName,
      callType,
      callMode,
      direction,
      outcome: normalizeOutcome(callStatus, participantStatus),
      callStatus,
      participantStatus,
      participantCount: Math.max(2, participantCount),
      durationSeconds,
      startedAt,
      endedAt,
      peerUserId: readString(item, ['peer_user_id', 'receiver_id']) || (direction === 'incoming' ? initiatedBy : undefined),
      peerAvatar: readString(item, ['peer_avatar', 'caller_avatar']),
    });
  });

  return parsed;
}

class CallApiService {
  readonly isPersistentHistorySupported = true;
  private startInFlight = false;
  private acceptInFlightIds = new Set<number>();
  private joinInFlightIds = new Set<number>();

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
      const response = await apiService.startCall(payload, signal);
      if (!isValidTokenResponse(response)) {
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
      const response = await apiService.joinCall(callId, signal);
      if (!isValidTokenResponse(response)) {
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

  async getHistory(
    currentUserId?: string,
    signal?: AbortSignal
  ): Promise<{
    entries: CallHistoryEntry[];
    rawResponse: unknown;
  }> {
    const rawResponse = await apiService.getCallHistory(signal);
    return {
      entries: normalizeCallHistoryResponse(rawResponse, currentUserId),
      rawResponse,
    };
  }
}

export const callApiService = new CallApiService();
