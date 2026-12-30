import { ConnectionState, DisconnectReason } from 'livekit-client';
import type { ActiveCallResponse, CallHistoryEntry, CallSession } from '@/types/calling';
import { resolveSafeProfilePhotoUrl } from '@/lib/api';
import { parseISTInstant, toISTDateTimeISO } from '@/utils/istCalendar';
import { getSyncedNowMs } from '@/services/serverTime';
import {
  buildCallOwnershipScope,
  type CallOwnershipRecord,
  type RefreshCallRecoveryCandidate,
} from './callTabLock';

/**
 * Matches the backend specification (`Staffly_LiveKit_Frontend_Implementation_Handoff.pdf`, Section 7):
 * unanswered ringing calls time out at 90 seconds. Once accepted or connected, calls have NO timeout.
 */
export const UNANSWERED_RINGING_TIMEOUT_MS = 90_000;

/**
 * Safety guard only for stalled pre-connection room handshakes (never active after connection).
 */
export const CONNECTING_HANDSHAKE_TIMEOUT_MS = 45_000;

/**
 * UI auto-dismiss delay for terminal feedback screens (rejected / missed / busy).
 */
export const TERMINAL_MODAL_AUTOCLOSE_MS = 1_800;

export type CallTimerKind = 'ringing' | 'connecting' | 'terminal';

export interface TimerScheduler {
  setTimeout: (cb: () => void, ms: number) => number;
  clearTimeout: (handle: number) => void;
}

const DEFAULT_SCHEDULER: TimerScheduler = {
  setTimeout: (cb, ms) => window.setTimeout(cb, ms),
  clearTimeout: (handle) => window.clearTimeout(handle),
};

export interface OutgoingCallStartGuardInput {
  activeCall: CallSession | null | undefined;
  incomingCall: CallSession | null | undefined;
  startInFlight: boolean;
  acceptInFlight: boolean;
  recoveryInFlight: boolean;
  endInFlight: boolean;
  isLoggingOut: boolean;
}

export type OutgoingCallStartGuardReason =
  | 'logging_out'
  | 'active_call'
  | 'start_in_flight'
  | 'incoming_ringing'
  | 'accept_in_flight'
  | 'recovery_in_flight'
  | 'end_in_flight';

export interface OutgoingCallStartGuardResult {
  allowed: boolean;
  reason?: OutgoingCallStartGuardReason;
  hasBlockingActiveCall: boolean;
}

const TERMINAL_CALL_STATUSES = new Set(['error', 'ended', 'rejected', 'missed']);

/**
 * Synchronous centralized guard evaluated before any async work or
 * `POST /{company_slug}/calls/start` request. Prevents duplicate outgoing calls
 * from automatically transitioning an active/ringing/recovering/ending
 * backend participation to `left`.
 */
export function evaluateOutgoingCallStartGuard(
  input: OutgoingCallStartGuardInput,
): OutgoingCallStartGuardResult {
  const hasBlockingActiveCall = Boolean(
    input.activeCall && !TERMINAL_CALL_STATUSES.has(input.activeCall.status),
  );

  if (input.isLoggingOut) {
    return { allowed: false, reason: 'logging_out', hasBlockingActiveCall };
  }
  if (hasBlockingActiveCall) {
    return { allowed: false, reason: 'active_call', hasBlockingActiveCall };
  }
  if (input.startInFlight) {
    return { allowed: false, reason: 'start_in_flight', hasBlockingActiveCall };
  }
  if (input.incomingCall) {
    return { allowed: false, reason: 'incoming_ringing', hasBlockingActiveCall };
  }
  if (input.acceptInFlight) {
    return { allowed: false, reason: 'accept_in_flight', hasBlockingActiveCall };
  }
  if (input.recoveryInFlight) {
    return { allowed: false, reason: 'recovery_in_flight', hasBlockingActiveCall };
  }
  if (input.endInFlight) {
    return { allowed: false, reason: 'end_in_flight', hasBlockingActiveCall };
  }

  return { allowed: true, hasBlockingActiveCall: false };
}

export interface EndCallErrorClassification {
  action: 'preserve_active' | 'finalize_already_ended';
  category:
    | 'forbidden'
    | 'unauthorized'
    | 'already_ended'
    | 'not_found'
    | 'conflict'
    | 'timeout'
    | 'network_error'
    | 'server_error'
    | 'unknown';
  httpStatus?: number;
  userMessage: string;
}

/**
 * Classifies `PUT /{company_slug}/calls/{call_id}/end` failures deterministically.
 * - Never converts a failed End-for-Everyone into a silent local Leave.
 * - Only treats 404/409 as `finalize_already_ended` when error metadata explicitly
 *   confirms the call is already ended/terminated.
 */
export function classifyEndCallApiError(err: unknown): EndCallErrorClassification {
  const rawObj = err && typeof err === 'object' ? (err as Record<string, unknown>) : null;
  const status =
    rawObj && 'status' in rawObj && Number.isFinite(Number(rawObj.status))
      ? Number(rawObj.status)
      : undefined;
  const rawMsg = [
    rawObj?.message,
    rawObj?.detail,
    rawObj?.code,
    rawObj?.name,
  ]
    .filter((v) => typeof v === 'string')
    .join(' ')
    .toLowerCase();

  const hasNegatedTerminationPhrase =
    /(has\s+not\s+ended|not\s+ended|unable\s+to\s+end|termination\s+failed|cannot\s+end|could\s+not\s+end)/.test(
      rawMsg,
    );

  const explicitlyAlreadyEnded =
    !hasNegatedTerminationPhrase &&
    /(already\s+ended|already\s+terminated|already\s+closed|call\s+not\s+active|no\s+longer\s+active|call_ended|call_already_ended)/.test(
      rawMsg,
    );

  if (status === 403) {
    return {
      action: 'preserve_active',
      category: 'forbidden',
      httpStatus: 403,
      userMessage: 'You do not have permission to end this call for everyone.',
    };
  }
  if (status === 401) {
    return {
      action: 'preserve_active',
      category: 'unauthorized',
      httpStatus: 401,
      userMessage: 'Your session has expired. Please sign in again.',
    };
  }
  if (
    (status === 404 || status === 409 || status === 410) &&
    explicitlyAlreadyEnded
  ) {
    return {
      action: 'finalize_already_ended',
      category: 'already_ended',
      httpStatus: status,
      userMessage: 'This call has already ended.',
    };
  }
  if (status === 410) {
    return {
      action: 'preserve_active',
      category: 'conflict',
      httpStatus: 410,
      userMessage: 'Unable to confirm call termination. Please try again.',
    };
  }
  if (status === 404) {
    return {
      action: 'preserve_active',
      category: 'not_found',
      httpStatus: 404,
      userMessage: 'Unable to confirm call termination. Please try again.',
    };
  }
  if (status === 409) {
    return {
      action: 'preserve_active',
      category: 'conflict',
      httpStatus: 409,
      userMessage: 'Unable to confirm call termination. Please try again.',
    };
  }
  if (rawMsg.includes('timeout') || rawMsg.includes('aborted') || rawObj?.name === 'AbortError') {
    return {
      action: 'preserve_active',
      category: 'timeout',
      httpStatus: status,
      userMessage: 'Unable to confirm call termination. Please check your connection.',
    };
  }
  if (status !== undefined && status >= 500) {
    return {
      action: 'preserve_active',
      category: 'server_error',
      httpStatus: status,
      userMessage: 'Unable to end the call for everyone. Please try again.',
    };
  }
  if (rawMsg.includes('failed to fetch') || rawMsg.includes('network')) {
    return {
      action: 'preserve_active',
      category: 'network_error',
      httpStatus: status,
      userMessage: 'Unable to confirm call termination. Please check your connection.',
    };
  }
  return {
    action: 'preserve_active',
    category: 'unknown',
    httpStatus: status,
    userMessage: 'Unable to end the call for everyone. Please try again.',
  };
}

/**
 * Returns true if a session has already been accepted, established LiveKit connection,
 * or reached active/reconnecting media state and MUST NEVER be terminated as missed/rejected/timed out.
 */
export function isAcceptedOrConnectedSession(session: CallSession | null | undefined): boolean {
  if (!session) return false;
  if (session.isAccepted) return true;
  if (session.isTransportConnected) return true;
  if (session.connectedAt) return true;
  if (session.status === 'connected' || session.status === 'reconnecting') return true;
  if (session.direction === 'incoming' && session.status === 'connecting') return true;
  return false;
}

/**
 * Session-scoped timer coordinator ensuring:
 * 1. Only one timer per kind exists at a time.
 * 2. Acceptance or LiveKit connection immediately cancels ringing & connecting timers.
 * 3. Stale callbacks from previous calls/generations are ignored safely.
 */
export class CallLifecycleTimerManager {
  private handles = new Map<CallTimerKind, number>();
  private tokenByKind = new Map<CallTimerKind, string>();
  private generation = 0;
  private scheduler: TimerScheduler;

  constructor(scheduler: TimerScheduler = DEFAULT_SCHEDULER) {
    this.scheduler = scheduler;
  }

  hasActiveTimer(kind: CallTimerKind): boolean {
    return this.handles.has(kind);
  }

  getGeneration(): number {
    return this.generation;
  }

  bumpGeneration(): number {
    this.generation += 1;
    return this.generation;
  }

  clearTimer(kind: CallTimerKind): boolean {
    const handle = this.handles.get(kind);
    this.tokenByKind.delete(kind);
    if (handle !== undefined) {
      this.scheduler.clearTimeout(handle);
      this.handles.delete(kind);
      return true;
    }
    return false;
  }

  clearAllTimers(): void {
    (['ringing', 'connecting', 'terminal'] as CallTimerKind[]).forEach((kind) => {
      this.clearTimer(kind);
    });
  }

  /**
   * Cancels all pre-connection setup timers (ringing & initial connecting handshake)
   * while leaving terminal feedback auto-close untouched if any.
   */
  clearSetupTimers(): { clearedRinging: boolean; clearedConnecting: boolean } {
    return {
      clearedRinging: this.clearTimer('ringing'),
      clearedConnecting: this.clearTimer('connecting'),
    };
  }

  /**
   * Schedules the unanswered outgoing ringing timeout ONLY when the call is currently
   * unaccepted and in `'ringing'` state. Re-verifies session identity and acceptance
   * right before executing `onTimeout`.
   */
  scheduleRingingTimeout(params: {
    sessionCallId: string;
    backendCallId?: number;
    getCurrentCall: () => CallSession | null;
    onTimeout: (timedOutCall: CallSession) => void;
    timeoutMs?: number;
  }): boolean {
    this.clearTimer('ringing');
    const current = params.getCurrentCall();
    if (
      !current ||
      current.callId !== params.sessionCallId ||
      current.status !== 'ringing' ||
      isAcceptedOrConnectedSession(current)
    ) {
      return false;
    }

    const scheduledGeneration = this.generation;
    const token = `${scheduledGeneration}:${params.sessionCallId}:${params.backendCallId ?? 'pending'}`;
    this.tokenByKind.set('ringing', token);

    const handle = this.scheduler.setTimeout(() => {
      this.handles.delete('ringing');
      if (this.tokenByKind.get('ringing') !== token) return;
      this.tokenByKind.delete('ringing');
      if (this.generation !== scheduledGeneration) return;

      const latest = params.getCurrentCall();
      if (!latest) return;
      const matchesSession =
        latest.callId === params.sessionCallId ||
        (params.backendCallId !== undefined && latest.backendCallId === params.backendCallId);
      if (!matchesSession) return;
      if (latest.status !== 'ringing' || isAcceptedOrConnectedSession(latest)) return;

      params.onTimeout(latest);
    }, params.timeoutMs ?? UNANSWERED_RINGING_TIMEOUT_MS);

    this.handles.set('ringing', handle);
    return true;
  }

  /**
   * Schedules a safety timeout while the initial pre-connection handshake is stalled.
   * Cancelled immediately once Room/Transport connects or session state leaves allowed statuses.
   */
  scheduleConnectingTimeout(params: {
    sessionCallId: string;
    backendCallId?: number;
    getCurrentCall: () => CallSession | null;
    onTimeout: (timedOutCall: CallSession) => void;
    timeoutMs?: number;
    allowedStatuses?: ReadonlyArray<CallSession['status']>;
  }): boolean {
    this.clearTimer('connecting');
    const allowedStatuses = params.allowedStatuses ?? ['connecting'];
    const current = params.getCurrentCall();
    if (
      !current ||
      !allowedStatuses.includes(current.status) ||
      current.isTransportConnected ||
      Boolean(current.connectedAt)
    ) {
      return false;
    }

    const scheduledGeneration = this.generation;
    const token = `${scheduledGeneration}:${params.sessionCallId}:${params.backendCallId ?? 'pending'}`;
    this.tokenByKind.set('connecting', token);

    const handle = this.scheduler.setTimeout(() => {
      this.handles.delete('connecting');
      if (this.tokenByKind.get('connecting') !== token) return;
      this.tokenByKind.delete('connecting');
      if (this.generation !== scheduledGeneration) return;

      const latest = params.getCurrentCall();
      if (!latest) return;
      const matchesSession =
        latest.callId === params.sessionCallId ||
        (params.backendCallId !== undefined && latest.backendCallId === params.backendCallId);
      if (!matchesSession) return;
      if (
        !allowedStatuses.includes(latest.status) ||
        latest.isTransportConnected ||
        Boolean(latest.connectedAt)
      ) {
        return;
      }

      params.onTimeout(latest);
    }, params.timeoutMs ?? CONNECTING_HANDSHAKE_TIMEOUT_MS);

    this.handles.set('connecting', handle);
    return true;
  }

  scheduleTerminalAutoClose(params: {
    backendCallId: number;
    getCurrentCall: () => CallSession | null;
    onClose: (callIdNum: number) => void;
    timeoutMs?: number;
  }): void {
    this.clearTimer('terminal');
    const scheduledGeneration = this.generation;
    const token = `${scheduledGeneration}:terminal:${params.backendCallId}`;
    this.tokenByKind.set('terminal', token);

    const handle = this.scheduler.setTimeout(() => {
      this.handles.delete('terminal');
      if (this.tokenByKind.get('terminal') !== token) return;
      this.tokenByKind.delete('terminal');
      if (this.generation !== scheduledGeneration) return;

      const latest = params.getCurrentCall();
      if (!latest || latest.backendCallId !== params.backendCallId) return;
      if (isAcceptedOrConnectedSession(latest)) return;

      params.onClose(params.backendCallId);
    }, params.timeoutMs ?? TERMINAL_MODAL_AUTOCLOSE_MS);

    this.handles.set('terminal', handle);
  }
}

export interface RecoveryEligibilityInput {
  call: CallSession | null | undefined;
  connectionState: ConnectionState;
  disconnectReason?: DisconnectReason;
  recoveryInFlight: boolean;
  isLoggingOut: boolean;
  intentionalTermination: boolean;
  lastJoinedCallId?: number;
  recoveryAttempts: number;
  maxAttempts?: number;
  hasTabOwnership?: boolean;
}

const NON_RECOVERABLE_CALL_STATUSES = new Set([
  'idle',
  'requesting_media',
  'initiating',
  'ended',
  'rejected',
  'missed',
  'busy',
  'error',
]);

const NON_RECOVERABLE_DISCONNECT_REASONS = new Set<DisconnectReason>([
  DisconnectReason.CLIENT_INITIATED,
  DisconnectReason.DUPLICATE_IDENTITY,
  DisconnectReason.PARTICIPANT_REMOVED,
  DisconnectReason.ROOM_DELETED,
]);

/**
 * Determines whether application-level Join/Connect recovery is permitted.
 * Never competes with active LiveKit SDK reconnection, never restarts ended/rejected/
 * left/logged-out calls, and strictly caps retries.
 */
export function canAttemptCallRecovery(input: RecoveryEligibilityInput): boolean {
  const {
    call,
    connectionState,
    disconnectReason,
    recoveryInFlight,
    isLoggingOut,
    intentionalTermination,
    lastJoinedCallId,
    recoveryAttempts,
    maxAttempts = 2,
    hasTabOwnership = true,
  } = input;

  if (!call || !hasTabOwnership || recoveryInFlight || isLoggingOut || intentionalTermination) {
    return false;
  }
  if (NON_RECOVERABLE_CALL_STATUSES.has(call.status)) {
    return false;
  }
  if (connectionState !== ConnectionState.Disconnected) {
    // Do not compete with LiveKit SDK internal Reconnecting / SignalReconnecting states
    return false;
  }
  if (disconnectReason !== undefined && NON_RECOVERABLE_DISCONNECT_REASONS.has(disconnectReason)) {
    return false;
  }
  if (!call.backendCallId || lastJoinedCallId !== call.backendCallId) {
    return false;
  }
  return recoveryAttempts < maxAttempts;
}

const TERMINAL_REFRESH_HISTORY_OUTCOMES = new Set([
  'completed',
  'missed',
  'rejected',
  'cancelled',
  'failed',
  'busy',
  'unavailable',
]);

const TERMINAL_REFRESH_RAW_STATUSES = new Set([
  'ended',
  'missed',
  'rejected',
  'declined',
  'cancelled',
  'canceled',
  'left',
  'completed',
  'failed',
]);

/**
 * Reconciles an interrupted-call refresh candidate with backend call history so refreshed
 * tabs never offer resuming an ended/missed/rejected call and never store tokens.
 */
export function reconcileInterruptedCallWithHistory(
  candidate: RefreshCallRecoveryCandidate | null,
  historyEntries: CallHistoryEntry[],
): RefreshCallRecoveryCandidate | null {
  if (!candidate) {
    return null;
  }
  const match = historyEntries.find(
    (entry) => entry.backendCallId === candidate.backendCallId,
  );
  if (!match) {
    return candidate;
  }
  const cStatus = (match.callStatus || '').toLowerCase();
  const pStatus = (match.participantStatus || '').toLowerCase();
  if (
    TERMINAL_REFRESH_RAW_STATUSES.has(cStatus) ||
    TERMINAL_REFRESH_RAW_STATUSES.has(pStatus) ||
    (match.outcome && TERMINAL_REFRESH_HISTORY_OUTCOMES.has(match.outcome) && cStatus !== 'ongoing' && cStatus !== 'active')
  ) {
    return null;
  }
  return candidate;
}

/**
 * Safely selects and preserves an authoritative original connection timestamp:
 * - Rejects missing, malformed, or far-future timestamps (> now + maxFutureSkewMs).
 * - Never overwrites an existing valid timestamp with a later participant rejoin timestamp.
 * - Accepts a strictly earlier valid timestamp (e.g., recovered from backend history/session).
 */
export function pickPreservedConnectedAt(
  existingConnectedAt: string | undefined | null,
  incomingConnectedAt: string | undefined | null,
  referenceNowMs: number = getSyncedNowMs(),
  maxFutureSkewMs: number = 60_000,
): string | undefined {
  const existingParsed = existingConnectedAt ? parseISTInstant(existingConnectedAt) : null;
  const validExisting =
    existingParsed &&
    existingParsed.getTime() > 0 &&
    existingParsed.getTime() <= referenceNowMs + maxFutureSkewMs
      ? toISTDateTimeISO(existingParsed) || existingConnectedAt || undefined
      : undefined;

  const incomingParsed = incomingConnectedAt ? parseISTInstant(incomingConnectedAt) : null;
  const validIncoming =
    incomingParsed &&
    incomingParsed.getTime() > 0 &&
    incomingParsed.getTime() <= referenceNowMs + maxFutureSkewMs
      ? toISTDateTimeISO(incomingParsed) || incomingConnectedAt || undefined
      : undefined;

  if (!validIncoming) {
    return validExisting;
  }
  if (!validExisting) {
    return validIncoming;
  }

  const existingMs = parseISTInstant(validExisting)?.getTime() ?? Infinity;
  const incomingMs = parseISTInstant(validIncoming)?.getTime() ?? Infinity;
  return incomingMs < existingMs ? validIncoming : validExisting;
}

/**
 * Only persist a refresh-recovery candidate once the call has been accepted or
 * entered media connection/active states; unaccepted outgoing ringing calls are
 * intentionally excluded so reload never offers an invalid Retry Join screen.
 */
export function shouldSaveRefreshRecoveryCandidate(
  session: CallSession | null | undefined,
): boolean {
  if (!session || !session.backendCallId || !Number.isFinite(session.backendCallId)) {
    return false;
  }
  if (!session.isAccepted && !session.isTransportConnected) {
    return false;
  }
  return ['connecting', 'connected', 'reconnecting'].includes(session.status);
}

/**
 * Builds a manual-only post-refresh Retry Join session strictly for validated,
 * already-accepted, non-terminal sessions owned by the current user/company
 * without storing tokens or auto-enabling camera/microphone.
 */
export function buildRestoredRefreshSession(params: {
  candidate: RefreshCallRecoveryCandidate | null;
  historyEntries: CallHistoryEntry[];
  remoteOwner: CallOwnershipRecord | null;
  userId: string;
  userName?: string;
  userAvatar?: string;
  companySlug?: string | null;
  companyId?: string | number | null;
  branchId?: string | number | null;
}): CallSession | null {
  const { candidate } = params;
  if (!candidate || !candidate.isAccepted) {
    return null;
  }
  if (params.remoteOwner) {
    return null;
  }
  const scope = buildCallOwnershipScope({
    userId: params.userId,
    companySlug: params.companySlug,
    companyId: params.companyId,
    branchId: params.branchId,
  });
  if (!scope || candidate.ownershipKey !== scope.ownershipKey) {
    return null;
  }

  const reconciled = reconcileInterruptedCallWithHistory(candidate, params.historyEntries);
  if (!reconciled || !reconciled.isAccepted) {
    return null;
  }

  const historyMatch = params.historyEntries.find(
    (entry) => entry.backendCallId === reconciled.backendCallId,
  );
  const restoredConnectedAt = pickPreservedConnectedAt(
    reconciled.connectedAt,
    historyMatch && historyMatch.outcome === 'ongoing' ? historyMatch.connectedAt : undefined,
  );

  return {
    callId: reconciled.callId,
    backendCallId: reconciled.backendCallId,
    chatId: reconciled.chatId,
    chatName: reconciled.chatName,
    callType: reconciled.callType,
    callMode: reconciled.callMode,
    direction: reconciled.direction,
    status: 'error',
    isAccepted: true,
    errorMessage: 'Previous call session was interrupted by page reload. Click Retry Join to reconnect.',
    statusMessage: 'Previous call session was interrupted by page reload. Click Retry Join to reconnect.',
    callerId: reconciled.callerId,
    callerName: reconciled.callerName,
    callerAvatar: resolveSafeProfilePhotoUrl(reconciled.callerAvatar),
    startedAt: reconciled.startedAt,
    connectedAt: restoredConnectedAt,
    participants: [
      {
        userId: String(params.userId),
        name: params.userName || 'You',
        avatar: resolveSafeProfilePhotoUrl(params.userAvatar),
        isLocal: true,
        connectionState: 'left',
      },
    ],
    isTransportConnected: false,
    isRoomConnected: false,
  };
}

export const AUTO_RECOVERY_FALLBACK_MESSAGE =
  "We couldn't reconnect automatically. Please try joining again.";

export type ActiveCallRecoveryAction =
  | 'none'
  | 'auto_rejoin'
  | 'manual_rejoin'
  | 'suppress_clear'
  | 'suppress_keep';

export interface ActiveCallRecoveryDecision {
  action: ActiveCallRecoveryAction;
  reason: string;
  message?: string;
}

const RECOVERABLE_BACKEND_CALL_STATUSES = new Set(['active', 'connected', 'ongoing', 'in_progress']);
const ALLOWED_AUTO_REJOIN_PARTICIPANT_STATUSES = new Set([
  'left',
  'joined',
  'connected',
  'accepted',
  'disconnected',
]);

/**
 * Deterministic Phase 8G.2C recovery eligibility evaluator combining local
 * candidate safety, scope/auth/TTL checks, cross-tab ownership, and backend
 * GET /calls/active response semantics.
 */
export function evaluateActiveCallRecovery(params: {
  candidate: RefreshCallRecoveryCandidate | null;
  activeCallResponse: ActiveCallResponse | null;
  activeCallErrorStatus?: number | null;
  activeCallError?: boolean;
  remoteOwner: CallOwnershipRecord | null;
  userId: string;
  companySlug?: string | null;
  companyId?: string | number | null;
  branchId?: string | number | null;
  authReady: boolean;
  tokenValid: boolean;
  hasActiveLocalCall: boolean;
  hasIncomingCall: boolean;
  isLifecycleInFlight: boolean;
  isLocallyTerminated: boolean;
  isCancelledOrSuperseded: boolean;
  nowMs?: number;
  maxAgeMs?: number;
  maxFutureSkewMs?: number;
}): ActiveCallRecoveryDecision {
  const { candidate } = params;
  if (!candidate) {
    return { action: 'none', reason: 'no_local_candidate' };
  }
  if (!candidate.isAccepted || !Number.isSafeInteger(candidate.backendCallId) || candidate.backendCallId <= 0) {
    return { action: 'suppress_clear', reason: 'invalid_or_unaccepted_candidate' };
  }
  if (!params.authReady) {
    return { action: 'suppress_keep', reason: 'auth_not_ready' };
  }
  if (!params.tokenValid) {
    return { action: 'suppress_keep', reason: 'token_invalid' };
  }
  if (params.isCancelledOrSuperseded) {
    return { action: 'suppress_keep', reason: 'operation_cancelled_or_superseded' };
  }
  if (params.isLocallyTerminated) {
    return { action: 'suppress_clear', reason: 'locally_terminated' };
  }

  const nowMs = params.nowMs ?? getSyncedNowMs();
  const maxAgeMs = params.maxAgeMs ?? 120_000;
  const maxFutureSkewMs = params.maxFutureSkewMs ?? 60_000;
  if (
    typeof candidate.savedAt !== 'number' ||
    !Number.isFinite(candidate.savedAt) ||
    candidate.savedAt > nowMs + maxFutureSkewMs ||
    nowMs - candidate.savedAt > maxAgeMs
  ) {
    return { action: 'suppress_clear', reason: 'candidate_expired_or_future' };
  }

  const scope = buildCallOwnershipScope({
    userId: params.userId,
    companySlug: params.companySlug,
    companyId: params.companyId,
    branchId: params.branchId,
  });
  if (!scope || candidate.ownershipKey !== scope.ownershipKey) {
    return { action: 'suppress_clear', reason: 'scope_mismatch' };
  }

  if (params.remoteOwner) {
    return { action: 'suppress_keep', reason: 'owned_by_other_tab' };
  }
  if (params.hasActiveLocalCall) {
    return { action: 'suppress_keep', reason: 'conflicting_active_local_call' };
  }
  if (params.hasIncomingCall) {
    return { action: 'suppress_keep', reason: 'conflicting_incoming_call' };
  }
  if (params.isLifecycleInFlight) {
    return { action: 'suppress_keep', reason: 'lifecycle_in_flight' };
  }

  // Handle GET /calls/active errors separately from authoritative payloads
  if (params.activeCallError || !params.activeCallResponse) {
    const status = params.activeCallErrorStatus ?? null;
    // Preserve candidate on temporary 401 while app auth refresh/logout resolves
    if (status === 401) {
      return { action: 'suppress_keep', reason: 'auth_expired_401' };
    }
    if (status === 403) {
      return { action: 'suppress_clear', reason: 'auth_or_forbidden_403' };
    }
    return {
      action: 'manual_rejoin',
      reason: status ? `active_check_error_${status}` : 'active_check_unavailable',
      message: AUTO_RECOVERY_FALLBACK_MESSAGE,
    };
  }

  const resp = params.activeCallResponse;
  if (!resp.has_active_call || !resp.call) {
    return { action: 'suppress_clear', reason: 'no_active_call_on_server' };
  }

  const serverCall = resp.call;
  if (serverCall.call_id !== candidate.backendCallId) {
    return { action: 'suppress_clear', reason: 'backend_call_id_mismatch' };
  }
  if (serverCall.chat_id && candidate.chatId && serverCall.chat_id !== candidate.chatId) {
    return { action: 'suppress_clear', reason: 'chat_id_mismatch' };
  }
  if (serverCall.call_type !== candidate.callType) {
    return { action: 'suppress_clear', reason: 'call_type_mismatch' };
  }
  if (!RECOVERABLE_BACKEND_CALL_STATUSES.has(serverCall.call_status)) {
    return { action: 'suppress_clear', reason: `non_recoverable_status_${serverCall.call_status}` };
  }
  if (serverCall.is_intentional_leave) {
    return { action: 'suppress_clear', reason: 'intentional_leave' };
  }
  if (!serverCall.participant_status) {
    return {
      action: 'suppress_clear',
      reason: 'missing_participant_status',
    };
  }
  if (!ALLOWED_AUTO_REJOIN_PARTICIPANT_STATUSES.has(serverCall.participant_status)) {
    return {
      action: 'suppress_clear',
      reason: `unconfirmed_participant_status_${serverCall.participant_status}`,
    };
  }
  if (!serverCall.can_rejoin) {
    return { action: 'suppress_clear', reason: 'can_rejoin_false' };
  }
  if (!serverCall.can_auto_rejoin) {
    return {
      action: 'manual_rejoin',
      reason: 'manual_rejoin_only',
      message: AUTO_RECOVERY_FALLBACK_MESSAGE,
    };
  }

  return { action: 'auto_rejoin', reason: 'eligible_auto_rejoin' };
}

/**
 * Builds the non-disruptive reconnecting CallSession used during automatic browser
 * refresh recovery, preserving original identity, connectedAt, and safe Phase 8G.2B
 * screen-share generation state without fabricating creator permissions or media.
 */
export function buildAutoRejoinSession(params: {
  candidate: RefreshCallRecoveryCandidate;
  activeCallResponse: ActiveCallResponse;
  userId: string;
  userName?: string;
  userAvatar?: string;
}): CallSession {
  const { candidate, activeCallResponse } = params;
  const serverCall = activeCallResponse.call!;
  const restoredConnectedAt = pickPreservedConnectedAt(
    candidate.connectedAt,
    serverCall.connected_at,
  );
  // Security: NEVER fall back to locally stored candidate.callerId for creator permissions.
  // If authoritative backend initiated_by is missing, use empty string (non-privileged).
  const callerId = serverCall.initiated_by !== null ? String(serverCall.initiated_by) : '';
  const remotePresenterId =
    serverCall.presenter_user_id !== null &&
    String(serverCall.presenter_user_id) !== String(params.userId) &&
    typeof serverCall.lock_generation === 'number' &&
    serverCall.lock_generation >= 1 &&
    !serverCall.lock_generation_invalid
      ? String(serverCall.presenter_user_id)
      : null;

  const stoppedSnapshotGeneration =
    serverCall.presenter_user_id === null &&
    typeof serverCall.lock_generation === 'number' &&
    serverCall.lock_generation >= 1 &&
    !serverCall.lock_generation_invalid
      ? serverCall.lock_generation
      : null;

  return {
    callId: String(serverCall.call_id),
    backendCallId: serverCall.call_id,
    roomName: serverCall.room_name ?? undefined,
    chatId: serverCall.chat_id || candidate.chatId,
    chatName: serverCall.group_name || candidate.chatName,
    callType: serverCall.call_type,
    callMode: serverCall.chat_type === 'group' ? 'group' : candidate.callMode,
    direction: candidate.direction,
    status: 'reconnecting',
    isAccepted: true,
    statusMessage: 'Reconnecting to your call...',
    callerId,
    callerName: serverCall.initiator_name || candidate.callerName,
    callerAvatar: resolveSafeProfilePhotoUrl(candidate.callerAvatar),
    startedAt: serverCall.started_at || candidate.startedAt,
    connectedAt: restoredConnectedAt,
    remoteScreenPresenterId: remotePresenterId,
    remoteScreenLockGeneration:
      typeof serverCall.lock_generation === 'number' && !serverCall.lock_generation_invalid
        ? serverCall.lock_generation
        : null,
    highestStoppedScreenLockGeneration: stoppedSnapshotGeneration,
    participants: [
      {
        userId: String(params.userId),
        name: params.userName || 'You',
        avatar: resolveSafeProfilePhotoUrl(params.userAvatar),
        isLocal: true,
        isMuted: true,
        isCameraOn: false,
        connectionState: 'reconnecting',
      },
    ],
    isTransportConnected: false,
    isRoomConnected: false,
  };
}

/**
 * Shared terminal recovery-stop transition so LiveKit snapshot recovery and
 * resume reconciliation consistently surface the same error/Retry UI state.
 */
export function buildRecoveryStopErrorSession(
  call: CallSession,
  message: string,
): CallSession {
  return {
    ...call,
    status: 'error',
    errorMessage: message,
    statusMessage: message,
    isRoomConnected: false,
    isTransportConnected: false,
  };
}

/**
 * Bounded retention collection preventing unbounded memory growth across long-lived
 * sessions while automatically expiring entries older than `ttlMs`.
 */
export class BoundedIdCollection<T> {
  private entries = new Map<T, number>();
  private readonly maxSize: number;
  private readonly ttlMs: number;
  private readonly nowFn: () => number;

  constructor(options?: { maxSize?: number; ttlMs?: number; now?: () => number }) {
    this.maxSize = Math.max(1, options?.maxSize ?? 100);
    this.ttlMs = Math.max(1_000, options?.ttlMs ?? 30 * 60_000);
    this.nowFn = options?.now ?? (() => Date.now());
  }

  private pruneExpired(now: number): void {
    this.entries.forEach((ts, key) => {
      if (now - ts >= this.ttlMs) {
        this.entries.delete(key);
      }
    });
  }

  add(id: T): void {
    const now = this.nowFn();
    this.pruneExpired(now);
    if (this.entries.has(id)) {
      this.entries.delete(id);
    }
    this.entries.set(id, now);
    while (this.entries.size > this.maxSize) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  has(id: T): boolean {
    const ts = this.entries.get(id);
    if (ts === undefined) return false;
    if (this.nowFn() - ts >= this.ttlMs) {
      this.entries.delete(id);
      return false;
    }
    return true;
  }

  delete(id: T): boolean {
    return this.entries.delete(id);
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    this.pruneExpired(this.nowFn());
    return this.entries.size;
  }
}

/**
 * Determines which setup timers should be cleared on a LiveKit snapshot update:
 * - Once both local room and remote peer(s) are connected (`isRoomConnected && hasRemoteParticipants`),
 *   all pre-connection setup timers (`ringing` & `connecting`) are cleared.
 * - On outgoing accepted calls still waiting for the remote peer to join LiveKit, keep
 *   `connecting` armed so the caller cannot hang indefinitely after `call:accepted`.
 */
export function shouldClearSetupTimersOnSnapshot(params: {
  call: CallSession | null | undefined;
  isRoomConnected: boolean;
  hasRemoteParticipants: boolean;
}): { clearRinging: boolean; clearConnecting: boolean } {
  const { call, isRoomConnected, hasRemoteParticipants } = params;
  if (!call) {
    return { clearRinging: false, clearConnecting: false };
  }
  const isPeerConnected = isRoomConnected && hasRemoteParticipants;
  if (isPeerConnected) {
    return { clearRinging: true, clearConnecting: true };
  }
  if (!isRoomConnected) {
    return { clearRinging: false, clearConnecting: false };
  }
  const clearRinging =
    call.direction === 'incoming' || isAcceptedOrConnectedSession(call);
  const waitingForAcceptedPeerOnOutgoing =
    call.direction === 'outgoing' && isAcceptedOrConnectedSession(call);
  return {
    clearRinging,
    clearConnecting: !waitingForAcceptedPeerOnOutgoing,
  };
}

/**
 * Synchronous guard deciding whether an incoming call action (Accept / Decline / Missed)
 * may begin without racing against an already in-flight Accept or Reject transition.
 */
export function canStartIncomingCallAction(params: {
  incomingCall: CallSession | null | undefined;
  isAcceptInFlight: boolean;
  isRejectInFlight: boolean;
  isLoggingOut: boolean;
  hasActiveCall?: boolean;
}): boolean {
  if (!params.incomingCall) return false;
  if (params.isLoggingOut) return false;
  if (params.isAcceptInFlight || params.isRejectInFlight) return false;
  if (params.hasActiveCall) return false;
  return true;
}

/**
 * Restores a transient-failed incoming call card ONLY if the call has not already
 * terminated, been handled in another tab, been superseded by an active call, or begun logout.
 */
export function shouldRestoreIncomingCallAfterRejectFailure(params: {
  failedCall: CallSession;
  currentIncomingCall: CallSession | null | undefined;
  currentActiveCall: CallSession | null | undefined;
  isTerminatedCall: boolean;
  isHandledElsewhere: boolean;
  isLoggingOut: boolean;
}): boolean {
  if (params.isLoggingOut || params.isTerminatedCall || params.isHandledElsewhere) {
    return false;
  }
  if (params.currentActiveCall) {
    return false;
  }
  if (
    params.currentIncomingCall &&
    params.currentIncomingCall.callId !== params.failedCall.callId
  ) {
    return false;
  }
  return true;
}

/**
 * Only release call/ringtone tab ownership on confirmed non-persisted page departure (`pagehide`
 * with `!event.persisted`), never speculatively on `beforeunload` (which fires before reload/leave confirmation).
 */
export function shouldReleaseCallOwnershipOnLifecycleEvent(
  eventName: 'pagehide' | 'beforeunload',
  persisted?: boolean,
): boolean {
  return eventName === 'pagehide' && persisted === false;
}
