import type { CallParticipantInfo, CallSession } from '@/types/calling';
import {
  canMuteAllParticipants,
  canMuteParticipant,
  getMuteAllEligibleParticipantIds,
  type ModerationEligibilityResult,
} from '@/utils/callPermissions';

/**
 * Backend capability declaration for Host Participant Mute.
 *
 * Confirmed status: Backend moderation endpoints and Socket.IO moderation
 * events are NOT yet implemented or confirmed in this repository.
 * Keep `individualMuteSupported` and `muteAllSupported` strictly `false`
 * until the backend confirms the live server-side LiveKit mute contract.
 */
export const HOST_MODERATION_BACKEND_CAPABILITIES = {
  individualMuteSupported: false,
  muteAllSupported: false,
  remoteUnmuteSupported: false,
  socketEventConfirmed: false,
  proposedIndividualMuteEndpoint:
    'POST /{company_slug}/calls/{call_id}/participants/{target_user_id}/mute',
  proposedSocketEvent: 'call:participant_muted',
} as const;

export const HOST_MUTED_TOAST_MESSAGE = 'You were muted by the host.';

export interface HostMuteRequestContext {
  scopeKey: string;
  callId: string | number;
  targetUserId: string | number;
  currentUserId: string | number;
  call: CallSession | null | undefined;
  isEndingCall?: boolean;
  capabilities?: { individualMuteSupported: boolean };
}

export interface HostMutePendingToken {
  key: string;
  scopeKey: string;
  callId: string;
  targetUserId: string;
  generation: number;
  scopeEpoch: number;
}

export interface HostMuteBeginResult {
  allowed: boolean;
  reason?: ModerationEligibilityResult['reason'] | 'backend_unsupported' | 'invalid_scope';
  token?: HostMutePendingToken;
}

export interface HostMuteAllRequestContext {
  scopeKey: string;
  callId: string | number;
  currentUserId: string | number;
  call: CallSession | null | undefined;
  isEndingCall?: boolean;
  capabilities?: { muteAllSupported: boolean };
}

export interface HostMuteAllPendingToken {
  callKey: string;
  scopeKey: string;
  callId: string;
  eligibleUserIds: readonly string[];
  generation: number;
  scopeEpoch: number;
}

export interface HostMuteAllBeginResult {
  allowed: boolean;
  reason?:
    | ModerationEligibilityResult['reason']
    | 'backend_unsupported'
    | 'invalid_scope'
    | 'bulk_mute_pending';
  token?: HostMuteAllPendingToken;
  eligibleUserIds: string[];
}

export type BulkMuteParticipantStatus = 'muted' | 'skipped' | 'failed' | 'unresolved';

export interface BulkMuteRawEntry {
  userId: string | number;
  status?: string | null;
}

export interface NormalizedBulkMuteResult {
  outcome: 'all_muted' | 'partial' | 'all_failed' | 'no_eligible' | 'invalid';
  mutedIds: string[];
  skippedIds: string[];
  failedIds: string[];
  unresolvedIds: string[];
  rejectedDuplicateIds: string[];
  rejectedUnexpectedIds: string[];
  summaryMessage: string;
}

/**
 * Pure, backend-independent normalizer for future Mute All responses.
 * - Rejects unexpected participants outside the snapshot.
 * - Never double-counts duplicates or treats contradictory entries as success.
 * - Marks missing or unknown snapshot participant statuses as `unresolved`.
 */
export function normalizeBulkMuteResult(
  snapshotEligibleIds: ReadonlyArray<string | number> | null | undefined,
  rawEntries: ReadonlyArray<BulkMuteRawEntry> | null | undefined,
): NormalizedBulkMuteResult {
  if (!Array.isArray(snapshotEligibleIds)) {
    return {
      outcome: 'invalid',
      mutedIds: [],
      skippedIds: [],
      failedIds: [],
      unresolvedIds: [],
      rejectedDuplicateIds: [],
      rejectedUnexpectedIds: [],
      summaryMessage: 'Could not verify mute results.',
    };
  }

  const snapshotSet = new Set<string>();
  for (const rawId of snapshotEligibleIds) {
    const id = normalizeKeyPart(rawId);
    if (id) snapshotSet.add(id);
  }

  if (snapshotSet.size === 0) {
    return {
      outcome: 'no_eligible',
      mutedIds: [],
      skippedIds: [],
      failedIds: [],
      unresolvedIds: [],
      rejectedDuplicateIds: [],
      rejectedUnexpectedIds: [],
      summaryMessage: 'No participants available to mute.',
    };
  }

  const entries = Array.isArray(rawEntries) ? rawEntries : [];
  const statusById = new Map<string, BulkMuteParticipantStatus>();
  const duplicateSet = new Set<string>();
  const unexpectedSet = new Set<string>();

  const classifyStatus = (raw?: string | null): BulkMuteParticipantStatus => {
    const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    if (s === 'muted' || s === 'success') return 'muted';
    if (s === 'skipped' || s === 'already_muted' || s === 'disconnected') return 'skipped';
    if (s === 'failed' || s === 'error') return 'failed';
    return 'unresolved';
  };

  for (const entry of entries) {
    if (!entry) continue;
    const id = normalizeKeyPart(entry.userId);
    if (!id) continue;
    if (!snapshotSet.has(id)) {
      unexpectedSet.add(id);
      continue;
    }
    const nextStatus = classifyStatus(entry.status);
    if (statusById.has(id)) {
      duplicateSet.add(id);
      const prevStatus = statusById.get(id);
      if (prevStatus !== nextStatus) {
        statusById.set(id, 'unresolved');
      }
      continue;
    }
    statusById.set(id, nextStatus);
  }

  const mutedIds: string[] = [];
  const skippedIds: string[] = [];
  const failedIds: string[] = [];
  const unresolvedIds: string[] = [];

  for (const id of snapshotSet) {
    const status = statusById.get(id) ?? 'unresolved';
    if (status === 'muted') mutedIds.push(id);
    else if (status === 'skipped') skippedIds.push(id);
    else if (status === 'failed') failedIds.push(id);
    else unresolvedIds.push(id);
  }

  const notMutedCount = failedIds.length + unresolvedIds.length;
  let outcome: NormalizedBulkMuteResult['outcome'];
  let summaryMessage: string;

  if (mutedIds.length === snapshotSet.size) {
    outcome = 'all_muted';
    summaryMessage =
      mutedIds.length === 1
        ? '1 participant muted.'
        : `${mutedIds.length} participants muted.`;
  } else if (mutedIds.length > 0) {
    outcome = 'partial';
    summaryMessage =
      notMutedCount > 0
        ? `${mutedIds.length} ${mutedIds.length === 1 ? 'participant' : 'participants'} muted. ${notMutedCount} could not be muted.`
        : `${mutedIds.length} ${mutedIds.length === 1 ? 'participant' : 'participants'} muted.`;
  } else {
    outcome = 'all_failed';
    summaryMessage =
      skippedIds.length === snapshotSet.size
        ? 'No participants available to mute.'
        : 'Could not mute participants.';
  }

  return {
    outcome,
    mutedIds,
    skippedIds,
    failedIds,
    unresolvedIds,
    rejectedDuplicateIds: Array.from(duplicateSet),
    rejectedUnexpectedIds: Array.from(unexpectedSet),
    summaryMessage,
  };
}

export interface TrustedModerationEvent {
  eventId?: string | null;
  scopeKey?: string | null;
  callId: string | number;
  targetUserId: string | number;
  mutedByUserId?: string | number | null;
  source: 'host_moderation' | 'self' | 'device' | 'reconnect' | 'unknown';
  isMuted: boolean;
  sequence?: number | null;
  timestampMs: number;
}

export interface ModerationEventApplyResult {
  shouldApply: boolean;
  shouldNotifyTarget: boolean;
  reason?:
    | 'invalid'
    | 'wrong_call'
    | 'wrong_scope'
    | 'duplicate_event'
    | 'stale_sequence'
    | 'stale_timestamp'
    | 'not_host_moderation';
}

const VALID_MODERATION_SOURCES = new Set<TrustedModerationEvent['source']>([
  'host_moderation',
  'self',
  'device',
  'reconnect',
  'unknown',
]);

function normalizeKeyPart(val: string | number | null | undefined): string {
  if (val === null || val === undefined) return '';
  const clean = String(val).trim();
  if (!clean || clean === '0' || clean.toLowerCase() === 'null' || clean.toLowerCase() === 'undefined') {
    return '';
  }
  return clean;
}

/**
 * Selects strictly the single unambiguous, published microphone track SID.
 * Rejects camera, screen-share video, screen-share system audio, unpublished,
 * empty/missing SIDs, and ambiguous multiple distinct microphone publications.
 * Backend must independently resolve and validate the authoritative track.
 */
export function resolveHostMuteMicTrackSid(
  publications: ReadonlyArray<{
    source?: string | number | null;
    trackSid?: string | null;
    kind?: string | null;
    isPublished?: boolean | null;
  }> | null | undefined,
  expectedMicSource: string | number = 'microphone',
): string | null {
  if (!Array.isArray(publications) || publications.length === 0) {
    return null;
  }
  const uniqueMicSids = new Set<string>();
  for (const pub of publications) {
    if (!pub) continue;
    if (pub.isPublished === false) continue;
    const isMicSource =
      pub.source === expectedMicSource ||
      (typeof pub.source === 'string' && pub.source.toLowerCase() === 'microphone');
    if (!isMicSource) continue;
    if (pub.kind && pub.kind.toLowerCase() !== 'audio') continue;
    const sid = typeof pub.trackSid === 'string' ? pub.trackSid.trim() : '';
    if (sid) {
      uniqueMicSids.add(sid);
    }
  }
  if (uniqueMicSids.size !== 1) {
    return null;
  }
  return uniqueMicSids.values().next().value ?? null;
}

/**
 * Distinguishes trusted host moderation notifications from normal self-mute,
 * device failures, permission denials, or reconnect state syncs.
 * Requires explicit non-empty moderator identity distinct from the viewer.
 * Note: Event provenance MUST be authenticated by the backend Socket.IO event;
 * client-supplied source strings alone are never trusted for authorization.
 */
export function shouldShowHostMutedToast(
  event: Pick<TrustedModerationEvent, 'source' | 'isMuted' | 'targetUserId' | 'mutedByUserId'>,
  currentUserId: string | number | null | undefined,
): boolean {
  if (event.source !== 'host_moderation' || !event.isMuted) {
    return false;
  }
  const targetId = normalizeKeyPart(event.targetUserId);
  const viewerId = normalizeKeyPart(currentUserId);
  const moderatorId = normalizeKeyPart(event.mutedByUserId);
  if (!targetId || !viewerId || !moderatorId) {
    return false;
  }
  if (targetId !== viewerId || moderatorId === viewerId) {
    return false;
  }
  return true;
}

/**
 * Backend-independent coordinator for future creator-only Host Individual Mute.
 * Manages per-(scope, call, target) pending locks, generation-guarded async
 * completion, and duplicate/out-of-order moderation event suppression.
 *
 * Does NOT perform any network calls or fake moderation success.
 */
export class HostModerationCoordinator {
  private scopeEpoch = 0;
  private nextGeneration = 1;
  private pendingByKey = new Map<string, HostMutePendingToken>();
  private pendingBulkByCallKey = new Map<string, HostMuteAllPendingToken>();
  private seenEventIds = new Set<string>();
  private lastEventOrderByTarget = new Map<string, { sequence?: number; timestampMs: number }>();
  private maxSeenEvents: number;
  private maxOrderEntries: number;

  constructor(options: { maxSeenEvents?: number; maxOrderEntries?: number } = {}) {
    this.maxSeenEvents = Math.max(1, options.maxSeenEvents ?? 300);
    this.maxOrderEntries = Math.max(1, options.maxOrderEntries ?? 300);
  }

  private buildKey(scopeKey: string, callId: string, targetUserId: string): string {
    return JSON.stringify([scopeKey, callId, targetUserId]);
  }

  private buildCallKey(scopeKey: string, callId: string): string {
    return JSON.stringify([scopeKey, callId]);
  }

  beginMute(ctx: HostMuteRequestContext): HostMuteBeginResult {
    const supported =
      ctx.capabilities?.individualMuteSupported ??
      HOST_MODERATION_BACKEND_CAPABILITIES.individualMuteSupported;
    if (!supported) {
      return { allowed: false, reason: 'backend_unsupported' };
    }

    const scopeKey = String(ctx.scopeKey || '').trim();
    const callId = normalizeKeyPart(ctx.callId);
    const targetUserId = normalizeKeyPart(ctx.targetUserId);
    if (!scopeKey || !callId || !targetUserId) {
      return { allowed: false, reason: 'invalid_scope' };
    }

    const activeCallId = normalizeKeyPart(ctx.call?.backendCallId ?? ctx.call?.callId);
    if (ctx.call && activeCallId && activeCallId !== callId) {
      return { allowed: false, reason: 'call_not_active' };
    }

    const key = this.buildKey(scopeKey, callId, targetUserId);
    const isPendingMute = this.pendingByKey.has(key);
    const eligibility = canMuteParticipant(ctx.call, ctx.currentUserId, targetUserId, {
      isEndingCall: ctx.isEndingCall,
      isPendingMute,
    });
    if (!eligibility.allowed) {
      return { allowed: false, reason: eligibility.reason };
    }

    const token: HostMutePendingToken = {
      key,
      scopeKey,
      callId,
      targetUserId,
      generation: this.nextGeneration++,
      scopeEpoch: this.scopeEpoch,
    };
    this.pendingByKey.set(key, token);
    return { allowed: true, token };
  }

  isPending(scopeKey: string, callId: string | number, targetUserId: string | number): boolean {
    const cleanScope = String(scopeKey || '').trim();
    const cleanCall = normalizeKeyPart(callId);
    const cleanTarget = normalizeKeyPart(targetUserId);
    if (!cleanScope || !cleanCall || !cleanTarget) return false;
    return this.pendingByKey.has(this.buildKey(cleanScope, cleanCall, cleanTarget));
  }

  isTokenCurrent(
    token: HostMutePendingToken | null | undefined,
    activeContext: {
      scopeKey: string;
      call: CallSession | null | undefined;
      isEndingCall?: boolean;
      targetMustBeConnected?: boolean;
    },
  ): boolean {
    if (!token) return false;
    if (token.scopeEpoch !== this.scopeEpoch) return false;
    if (token.scopeKey !== String(activeContext.scopeKey || '').trim()) return false;
    const current = this.pendingByKey.get(token.key);
    if (!current || current.generation !== token.generation) return false;

    const call = activeContext.call;
    if (!call || activeContext.isEndingCall) return false;
    if (call.status !== 'connected' && call.status !== 'reconnecting') return false;
    const activeCallId = normalizeKeyPart(call.backendCallId ?? call.callId);
    if (!activeCallId || activeCallId !== token.callId) return false;

    if (activeContext.targetMustBeConnected) {
      const target: CallParticipantInfo | undefined = call.participants.find(
        (p) => normalizeKeyPart(p.userId) === token.targetUserId,
      );
      if (!target || target.connectionState !== 'connected') {
        return false;
      }
    }
    return true;
  }

  /**
   * Releases the pending lock ONLY if `token` is still the active generation
   * for its key, preventing stale completions from clearing newer requests.
   */
  complete(token: HostMutePendingToken | null | undefined): boolean {
    if (!token) return false;
    const current = this.pendingByKey.get(token.key);
    if (!current || current.generation !== token.generation || current.scopeEpoch !== token.scopeEpoch) {
      return false;
    }
    this.pendingByKey.delete(token.key);
    return true;
  }

  beginMuteAll(ctx: HostMuteAllRequestContext): HostMuteAllBeginResult {
    const supported =
      ctx.capabilities?.muteAllSupported ??
      HOST_MODERATION_BACKEND_CAPABILITIES.muteAllSupported;
    if (!supported) {
      return { allowed: false, reason: 'backend_unsupported', eligibleUserIds: [] };
    }

    const scopeKey = String(ctx.scopeKey || '').trim();
    const callId = normalizeKeyPart(ctx.callId);
    if (!scopeKey || !callId) {
      return { allowed: false, reason: 'invalid_scope', eligibleUserIds: [] };
    }

    const activeCallId = normalizeKeyPart(ctx.call?.backendCallId ?? ctx.call?.callId);
    if (ctx.call && activeCallId && activeCallId !== callId) {
      return { allowed: false, reason: 'call_not_active', eligibleUserIds: [] };
    }

    const callKey = this.buildCallKey(scopeKey, callId);
    if (this.pendingBulkByCallKey.has(callKey)) {
      return { allowed: false, reason: 'bulk_mute_pending', eligibleUserIds: [] };
    }

    const pendingTargetsForCall = new Set<string>();
    for (const pending of this.pendingByKey.values()) {
      if (pending.scopeKey === scopeKey && pending.callId === callId) {
        pendingTargetsForCall.add(pending.targetUserId);
      }
    }

    const check = canMuteAllParticipants(ctx.call, ctx.currentUserId, {
      isEndingCall: ctx.isEndingCall,
      pendingMuteUserIds: pendingTargetsForCall,
    });
    if (!check.allowed) {
      return { allowed: false, reason: check.reason, eligibleUserIds: [] };
    }

    const eligibleUserIds = Array.from(
      new Set(
        getMuteAllEligibleParticipantIds(ctx.call, ctx.currentUserId, {
          isEndingCall: ctx.isEndingCall,
          pendingMuteUserIds: pendingTargetsForCall,
        }),
      ),
    );
    if (eligibleUserIds.length === 0) {
      return { allowed: false, reason: 'no_eligible_participants', eligibleUserIds: [] };
    }

    const generation = this.nextGeneration++;
    const scopeEpoch = this.scopeEpoch;
    const frozenSnapshot = Object.freeze([...eligibleUserIds]);
    const bulkToken: HostMuteAllPendingToken = {
      callKey,
      scopeKey,
      callId,
      eligibleUserIds: frozenSnapshot,
      generation,
      scopeEpoch,
    };
    this.pendingBulkByCallKey.set(callKey, bulkToken);

    for (const targetUserId of frozenSnapshot) {
      const targetKey = this.buildKey(scopeKey, callId, targetUserId);
      this.pendingByKey.set(targetKey, {
        key: targetKey,
        scopeKey,
        callId,
        targetUserId,
        generation,
        scopeEpoch,
      });
    }

    return {
      allowed: true,
      token: {
        ...bulkToken,
        eligibleUserIds: Object.freeze([...frozenSnapshot]),
      },
      eligibleUserIds: [...frozenSnapshot],
    };
  }

  isBulkPending(scopeKey: string, callId: string | number): boolean {
    const cleanScope = String(scopeKey || '').trim();
    const cleanCall = normalizeKeyPart(callId);
    if (!cleanScope || !cleanCall) return false;
    return this.pendingBulkByCallKey.has(this.buildCallKey(cleanScope, cleanCall));
  }

  isBulkTokenCurrent(
    token: HostMuteAllPendingToken | null | undefined,
    activeContext: {
      scopeKey: string;
      call: CallSession | null | undefined;
      isEndingCall?: boolean;
    },
  ): boolean {
    if (!token) return false;
    if (token.scopeEpoch !== this.scopeEpoch) return false;
    if (token.scopeKey !== String(activeContext.scopeKey || '').trim()) return false;
    const current = this.pendingBulkByCallKey.get(token.callKey);
    if (!current || current.generation !== token.generation) return false;
    const call = activeContext.call;
    if (!call || activeContext.isEndingCall) return false;
    if (call.status !== 'connected' && call.status !== 'reconnecting') return false;
    const activeCallId = normalizeKeyPart(call.backendCallId ?? call.callId);
    return Boolean(activeCallId && activeCallId === token.callId);
  }

  completeBulk(token: HostMuteAllPendingToken | null | undefined): boolean {
    if (!token) return false;
    const current = this.pendingBulkByCallKey.get(token.callKey);
    if (!current || current.generation !== token.generation || current.scopeEpoch !== token.scopeEpoch) {
      return false;
    }
    this.pendingBulkByCallKey.delete(token.callKey);
    for (const targetUserId of current.eligibleUserIds) {
      const targetKey = this.buildKey(current.scopeKey, current.callId, targetUserId);
      const pendingTarget = this.pendingByKey.get(targetKey);
      if (
        pendingTarget &&
        pendingTarget.generation === current.generation &&
        pendingTarget.scopeEpoch === current.scopeEpoch
      ) {
        this.pendingByKey.delete(targetKey);
      }
    }
    return true;
  }

  evaluateIncomingEvent(
    event: TrustedModerationEvent,
    activeCallId: string | number | null | undefined,
    currentUserId: string | number | null | undefined,
    activeScopeKey?: string | null,
  ): ModerationEventApplyResult {
    const eventCallId = normalizeKeyPart(event.callId);
    const currentCall = normalizeKeyPart(activeCallId);
    const targetUserId = normalizeKeyPart(event.targetUserId);
    if (!eventCallId || !targetUserId) {
      return { shouldApply: false, shouldNotifyTarget: false, reason: 'invalid' };
    }
    if (!VALID_MODERATION_SOURCES.has(event.source) || typeof event.isMuted !== 'boolean') {
      return { shouldApply: false, shouldNotifyTarget: false, reason: 'invalid' };
    }
    if (typeof event.timestampMs !== 'number' || !Number.isFinite(event.timestampMs) || event.timestampMs < 0) {
      return { shouldApply: false, shouldNotifyTarget: false, reason: 'invalid' };
    }
    const rawSeq = event.sequence;
    const hasSeq = rawSeq !== undefined && rawSeq !== null;
    if (hasSeq && (typeof rawSeq !== 'number' || !Number.isFinite(rawSeq) || !Number.isInteger(rawSeq) || rawSeq < 0)) {
      return { shouldApply: false, shouldNotifyTarget: false, reason: 'invalid' };
    }
    if (event.scopeKey && activeScopeKey && event.scopeKey.trim() !== activeScopeKey.trim()) {
      return { shouldApply: false, shouldNotifyTarget: false, reason: 'wrong_scope' };
    }
    if (!currentCall || eventCallId !== currentCall) {
      return { shouldApply: false, shouldNotifyTarget: false, reason: 'wrong_call' };
    }

    const eventId = typeof event.eventId === 'string' ? event.eventId.trim() : '';
    const scopePart = activeScopeKey ? activeScopeKey.trim() : String(this.scopeEpoch);
    const scopedEventKey = eventId ? `${this.scopeEpoch}:${scopePart}:${eventCallId}:${eventId}` : '';
    if (scopedEventKey && this.seenEventIds.has(scopedEventKey)) {
      return { shouldApply: false, shouldNotifyTarget: false, reason: 'duplicate_event' };
    }

    const orderKey = `${eventCallId}:${targetUserId}`;
    const prevOrder = this.lastEventOrderByTarget.get(orderKey);
    if (prevOrder) {
      if (hasSeq && typeof prevOrder.sequence === 'number' && (rawSeq as number) <= prevOrder.sequence) {
        return { shouldApply: false, shouldNotifyTarget: false, reason: 'stale_sequence' };
      }
      if (!hasSeq && event.timestampMs < prevOrder.timestampMs) {
        return { shouldApply: false, shouldNotifyTarget: false, reason: 'stale_timestamp' };
      }
    }

    if (scopedEventKey) {
      this.seenEventIds.add(scopedEventKey);
      while (this.seenEventIds.size > this.maxSeenEvents) {
        const oldest = this.seenEventIds.values().next().value;
        if (oldest === undefined) break;
        this.seenEventIds.delete(oldest);
      }
    }

    if (this.lastEventOrderByTarget.has(orderKey)) {
      this.lastEventOrderByTarget.delete(orderKey);
    }
    this.lastEventOrderByTarget.set(orderKey, {
      sequence: hasSeq ? (rawSeq as number) : prevOrder?.sequence,
      timestampMs: event.timestampMs,
    });
    while (this.lastEventOrderByTarget.size > this.maxOrderEntries) {
      const oldestKey = this.lastEventOrderByTarget.keys().next().value;
      if (oldestKey === undefined) break;
      this.lastEventOrderByTarget.delete(oldestKey);
    }

    const shouldNotifyTarget = shouldShowHostMutedToast(event, currentUserId);
    return {
      shouldApply: true,
      shouldNotifyTarget,
    };
  }

  getCacheSizes(): {
    pending: number;
    pendingBulk: number;
    seenEvents: number;
    orderEntries: number;
  } {
    return {
      pending: this.pendingByKey.size,
      pendingBulk: this.pendingBulkByCallKey.size,
      seenEvents: this.seenEventIds.size,
      orderEntries: this.lastEventOrderByTarget.size,
    };
  }

  clearTarget(callId: string | number, targetUserId: string | number): void {
    const cleanCall = normalizeKeyPart(callId);
    const cleanTarget = normalizeKeyPart(targetUserId);
    if (!cleanCall || !cleanTarget) return;
    this.lastEventOrderByTarget.delete(`${cleanCall}:${cleanTarget}`);
    for (const [key, entry] of Array.from(this.pendingByKey.entries())) {
      if (entry.callId === cleanCall && entry.targetUserId === cleanTarget) {
        this.pendingByKey.delete(key);
      }
    }
  }

  clearCall(callId: string | number): void {
    const cleanCall = normalizeKeyPart(callId);
    if (!cleanCall) return;
    for (const [key, entry] of Array.from(this.pendingByKey.entries())) {
      if (entry.callId === cleanCall) {
        this.pendingByKey.delete(key);
      }
    }
    for (const [key, entry] of Array.from(this.pendingBulkByCallKey.entries())) {
      if (entry.callId === cleanCall) {
        this.pendingBulkByCallKey.delete(key);
      }
    }
    const orderPrefix = `${cleanCall}:`;
    for (const key of Array.from(this.lastEventOrderByTarget.keys())) {
      if (key.startsWith(orderPrefix)) {
        this.lastEventOrderByTarget.delete(key);
      }
    }
  }

  /**
   * Invalidates all in-flight tokens and clears seen event/order caches.
   * Call on logout, company switch, or active call teardown.
   */
  reset(): void {
    this.scopeEpoch += 1;
    this.pendingByKey.clear();
    this.pendingBulkByCallKey.clear();
    this.seenEventIds.clear();
    this.lastEventOrderByTarget.clear();
  }
}
