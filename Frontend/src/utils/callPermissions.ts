import type { CallMode, CallParticipantInfo, CallSession } from '@/types/calling';

export interface CallPermissionSubject {
  callMode?: CallMode | string | null;
  callerId?: string | number | null;
}

/**
 * Authoritative creator check for group calls.
 * Strictly compares the authenticated user's ID against the call's `callerId`.
 * Returns `false` whenever either `callerId` or `currentUserId` is missing/empty,
 * or when `call` is not provided, preventing privilege leaks or false creator UI.
 */
export function isGroupCallCreator(
  call: CallPermissionSubject | CallSession | null | undefined,
  currentUserId: string | number | null | undefined
): boolean {
  if (!call || currentUserId === null || currentUserId === undefined) {
    return false;
  }

  const normalizedCallerId =
    call.callerId === null || call.callerId === undefined ? '' : String(call.callerId).trim();
  const normalizedUserId = String(currentUserId).trim();

  if (
    !normalizedCallerId ||
    !normalizedUserId ||
    normalizedCallerId === '0' ||
    normalizedUserId === '0'
  ) {
    return false;
  }

  return normalizedCallerId === normalizedUserId;
}

/**
 * Determines whether the current user is allowed to invoke `End Call` ("End for Everyone").
 * - For 1:1 calls, both participants can end the call.
 * - For group calls, ONLY the creator (`isGroupCallCreator`) can end the call for everyone;
 *   all other participants (and unknown creator states) may only leave the call.
 */
export function canEndCallForEveryone(
  call: CallPermissionSubject | CallSession | null | undefined,
  currentUserId: string | number | null | undefined
): boolean {
  if (!call) {
    return false;
  }
  if (call.callMode === 'group') {
    return isGroupCallCreator(call, currentUserId);
  }
  return true;
}

export type ModerationDenyReason =
  | 'invalid_call'
  | 'not_group_call'
  | 'call_not_active'
  | 'call_ending'
  | 'not_creator'
  | 'invalid_target'
  | 'self_target'
  | 'target_not_in_call'
  | 'target_disconnected'
  | 'target_already_muted'
  | 'mute_pending'
  | 'no_eligible_participants';

export interface ModerationEligibilityResult {
  allowed: boolean;
  reason?: ModerationDenyReason;
}

export interface MuteParticipantOptions {
  isEndingCall?: boolean;
  isPendingMute?: boolean;
}

export interface MuteAllOptions {
  isEndingCall?: boolean;
  pendingMuteUserIds?: ReadonlySet<string>;
}

const ACTIVE_MODERATION_CALL_STATUSES = new Set(['connected', 'reconnecting']);

function normalizeIdentityId(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const clean = String(value).trim();
  if (!clean || clean === '0' || clean.toLowerCase() === 'null' || clean.toLowerCase() === 'undefined') {
    return '';
  }
  return clean;
}

/**
 * PROVISIONAL frontend-only eligibility check for future creator-only Host Mute.
 * Does NOT call any API and is NOT a replacement for server-side authorization.
 * Never grants moderation privileges based on Admin/HR/TL role alone.
 */
export function canMuteParticipant(
  call: CallSession | null | undefined,
  currentUserId: string | number | null | undefined,
  targetUserId: string | number | null | undefined,
  options: MuteParticipantOptions = {},
): ModerationEligibilityResult {
  if (!call) {
    return { allowed: false, reason: 'invalid_call' };
  }
  if (call.callMode !== 'group') {
    return { allowed: false, reason: 'not_group_call' };
  }
  if (options.isEndingCall) {
    return { allowed: false, reason: 'call_ending' };
  }
  if (!ACTIVE_MODERATION_CALL_STATUSES.has(call.status)) {
    return { allowed: false, reason: 'call_not_active' };
  }
  if (!isGroupCallCreator(call, currentUserId)) {
    return { allowed: false, reason: 'not_creator' };
  }

  const normalizedCurrent = normalizeIdentityId(currentUserId);
  const normalizedTarget = normalizeIdentityId(targetUserId);
  if (!normalizedTarget) {
    return { allowed: false, reason: 'invalid_target' };
  }
  if (normalizedTarget === normalizedCurrent) {
    return { allowed: false, reason: 'self_target' };
  }
  if (options.isPendingMute) {
    return { allowed: false, reason: 'mute_pending' };
  }

  const participant: CallParticipantInfo | undefined = call.participants.find(
    (p) => normalizeIdentityId(p.userId) === normalizedTarget,
  );
  if (!participant) {
    return { allowed: false, reason: 'target_not_in_call' };
  }
  if (participant.isLocal) {
    return { allowed: false, reason: 'self_target' };
  }
  if (participant.connectionState !== 'connected') {
    return { allowed: false, reason: 'target_disconnected' };
  }
  if (participant.isMuted === true) {
    return { allowed: false, reason: 'target_already_muted' };
  }

  return { allowed: true };
}

/**
 * Returns the IDs of all remote connected, unmuted participants eligible for
 * a future server-managed group Mute All request (always excluding the host).
 */
export function getMuteAllEligibleParticipantIds(
  call: CallSession | null | undefined,
  currentUserId: string | number | null | undefined,
  options: MuteAllOptions = {},
): string[] {
  if (!call || call.callMode !== 'group' || options.isEndingCall) {
    return [];
  }
  if (!ACTIVE_MODERATION_CALL_STATUSES.has(call.status)) {
    return [];
  }
  if (!isGroupCallCreator(call, currentUserId)) {
    return [];
  }

  const eligible: string[] = [];
  for (const participant of call.participants) {
    const uid = normalizeIdentityId(participant.userId);
    if (!uid) continue;
    const isPending = Boolean(options.pendingMuteUserIds?.has(uid));
    if (
      canMuteParticipant(call, currentUserId, uid, {
        isEndingCall: options.isEndingCall,
        isPendingMute: isPending,
      }).allowed
    ) {
      eligible.push(uid);
    }
  }
  return eligible;
}

/**
 * PROVISIONAL frontend-only eligibility check for future group Mute All.
 * Requires creator identity, active group call, and at least one eligible
 * remote unmuted participant.
 */
export function canMuteAllParticipants(
  call: CallSession | null | undefined,
  currentUserId: string | number | null | undefined,
  options: MuteAllOptions = {},
): ModerationEligibilityResult & { eligibleUserIds: string[] } {
  if (!call) {
    return { allowed: false, reason: 'invalid_call', eligibleUserIds: [] };
  }
  if (call.callMode !== 'group') {
    return { allowed: false, reason: 'not_group_call', eligibleUserIds: [] };
  }
  if (options.isEndingCall) {
    return { allowed: false, reason: 'call_ending', eligibleUserIds: [] };
  }
  if (!ACTIVE_MODERATION_CALL_STATUSES.has(call.status)) {
    return { allowed: false, reason: 'call_not_active', eligibleUserIds: [] };
  }
  if (!isGroupCallCreator(call, currentUserId)) {
    return { allowed: false, reason: 'not_creator', eligibleUserIds: [] };
  }

  const eligibleUserIds = getMuteAllEligibleParticipantIds(call, currentUserId, options);
  if (eligibleUserIds.length === 0) {
    return { allowed: false, reason: 'no_eligible_participants', eligibleUserIds: [] };
  }

  return { allowed: true, eligibleUserIds };
}
