import {
  isAcceptedOrConnectedSession,
  pickPreservedConnectedAt,
} from './callLifecycleController';
import type {
  CallHistoryEntry,
  CallParticipantInfo,
  CallSession,
  CallSignalingEvent,
} from '@/types/calling';

const TERMINAL_HISTORY_STATUSES = new Set([
  'ended',
  'missed',
  'rejected',
  'declined',
  'cancelled',
  'canceled',
  'left',
  'completed',
]);

export interface MissedEventResult {
  dismissIncoming: boolean;
  updateActiveCall: CallSession | null;
  scheduleAutoClose: boolean;
}

export interface RejectedEventResult {
  dismissIncoming: boolean;
  updateActiveCall: CallSession | null;
  scheduleAutoClose: boolean;
}

function hasAnyPendingOrConnectedRemote(participants: CallParticipantInfo[]): boolean {
  return participants.some(
    (p) =>
      !p.isLocal &&
      (p.connectionState === 'connected' ||
        p.connectionState === 'connecting' ||
        p.connectionState === 'ringing' ||
        p.connectionState === 'invited' ||
        p.connectionState === 'reconnecting'),
  );
}

export function applyCallAcceptedEvent(
  activeCall: CallSession | null,
  event: Extract<CallSignalingEvent, { event: 'call:accepted' }>,
): CallSession | null {
  if (!activeCall || activeCall.backendCallId !== event.callId) {
    return activeCall;
  }

  const acceptedId = event.acceptedBy !== undefined ? String(event.acceptedBy) : undefined;
  const participants = acceptedId
    ? activeCall.participants.map((p) =>
        p.userId === acceptedId && p.connectionState !== 'connected'
          ? { ...p, connectionState: 'connecting' as const }
          : p,
      )
    : activeCall.participants;

  const alreadyConnected =
    activeCall.isTransportConnected ||
    activeCall.status === 'connected' ||
    Boolean(activeCall.connectedAt);

  const preservedConnectedAt = pickPreservedConnectedAt(
    activeCall.connectedAt,
    event.connectedAt,
  );

  return {
    ...activeCall,
    isAccepted: true,
    connectedAt: preservedConnectedAt,
    participants,
    status: alreadyConnected
      ? 'connected'
      : activeCall.status === 'reconnecting'
        ? 'reconnecting'
        : 'connecting',
    statusMessage: alreadyConnected
      ? undefined
      : activeCall.status === 'reconnecting'
        ? activeCall.statusMessage
        : 'Call accepted. Connecting media tracks...',
  };
}

export interface JoinedEventResult {
  updateActiveCall: CallSession | null;
  changed: boolean;
  joinedUserId?: string;
}

/**
 * Applies `call:joined` Socket.IO signaling safely:
 * - Ignores unrelated call_ids and already-terminated sessions.
 * - Updates only the matching participant's signaling status (`invited`/`ringing` -> `connecting`).
 * - Never fabricates `isTransportConnected` (LiveKit media tracks govern actual media transport).
 * - Never overwrites an already-established earlier `connectedAt` timer anchor.
 */
export function applyCallJoinedEvent(
  activeCall: CallSession | null,
  event: Extract<CallSignalingEvent, { event: 'call:joined' }>,
): JoinedEventResult {
  if (!activeCall || activeCall.backendCallId !== event.callId) {
    return { updateActiveCall: activeCall, changed: false };
  }

  if (
    activeCall.status === 'ended' ||
    activeCall.status === 'rejected' ||
    activeCall.status === 'missed'
  ) {
    return { updateActiveCall: activeCall, changed: false };
  }

  const rawJoinedId = event.userId ?? event.participantId;
  const joinedUserId = rawJoinedId !== undefined ? String(rawJoinedId) : undefined;
  if (!joinedUserId) {
    return { updateActiveCall: activeCall, changed: false };
  }

  let participantChanged = false;
  const participants = activeCall.participants.map((p) => {
    if (p.userId !== joinedUserId) return p;
    if (p.connectionState === 'connected' || p.connectionState === 'connecting') {
      return p;
    }
    participantChanged = true;
    return {
      ...p,
      connectionState: 'connecting' as const,
    };
  });

  // Preserve any existing valid connectedAt; do not set/overwrite timer anchor if not yet connected
  const preservedConnectedAt = activeCall.connectedAt
    ? pickPreservedConnectedAt(activeCall.connectedAt, event.connectedAt)
    : undefined;

  if (!participantChanged && activeCall.isAccepted && preservedConnectedAt === activeCall.connectedAt) {
    return { updateActiveCall: activeCall, changed: false, joinedUserId };
  }

  return {
    updateActiveCall: {
      ...activeCall,
      isAccepted: true,
      connectedAt: preservedConnectedAt,
      participants,
    },
    changed: true,
    joinedUserId,
  };
}

export function applyCallRejectedEvent(
  incomingCall: CallSession | null,
  activeCall: CallSession | null,
  currentUserId: string,
  event: Extract<CallSignalingEvent, { event: 'call:rejected' }>,
): RejectedEventResult {
  const rejectedId = event.rejectedBy !== undefined ? String(event.rejectedBy) : undefined;

  const dismissIncoming = Boolean(
    incomingCall &&
      incomingCall.backendCallId === event.callId &&
      (!rejectedId || rejectedId === currentUserId),
  );

  if (!activeCall || activeCall.backendCallId !== event.callId) {
    return {
      dismissIncoming,
      updateActiveCall: activeCall,
      scheduleAutoClose: false,
    };
  }

  // Already handling terminal state
  if (
    activeCall.status === 'rejected' ||
    activeCall.status === 'missed' ||
    activeCall.status === 'ended'
  ) {
    return {
      dismissIncoming,
      updateActiveCall: activeCall,
      scheduleAutoClose: false,
    };
  }

  if (activeCall.callMode === 'group') {
    const updatedParticipants = rejectedId
      ? activeCall.participants.map((p) =>
          p.userId === rejectedId
            ? {
                ...p,
                stream: null,
                isCameraOn: false,
                isScreenSharing: false,
                isSpeaking: false,
                connectionState: 'rejected' as const,
              }
            : p,
        )
      : activeCall.participants;

    const anyRemainingRemote = hasAnyPendingOrConnectedRemote(updatedParticipants);
    if (activeCall.isTransportConnected || anyRemainingRemote) {
      return {
        dismissIncoming,
        updateActiveCall: {
          ...activeCall,
          participants: updatedParticipants,
        },
        scheduleAutoClose: false,
      };
    }

    return {
      dismissIncoming,
      updateActiveCall: {
        ...activeCall,
        participants: updatedParticipants,
        status: 'rejected',
        statusMessage: 'All invitees declined the group call.',
        isTransportConnected: false,
      },
      scheduleAutoClose: true,
    };
  }

  // One-to-one rejection: never let a delayed/stale reject terminate an accepted or connected call
  if (isAcceptedOrConnectedSession(activeCall)) {
    return {
      dismissIncoming,
      updateActiveCall: activeCall,
      scheduleAutoClose: false,
    };
  }

  // One-to-one rejection (backend may keep status as "ringing" on reject payload)
  const updatedParticipants = rejectedId
    ? activeCall.participants.map((p) =>
        p.userId === rejectedId
          ? { ...p, connectionState: 'rejected' as const }
          : p,
      )
    : activeCall.participants;

  return {
    dismissIncoming,
    updateActiveCall: {
      ...activeCall,
      participants: updatedParticipants,
      status: 'rejected',
      statusMessage: 'Call was declined.',
      isTransportConnected: false,
    },
    scheduleAutoClose: true,
  };
}

export function applyCallLeftEvent(
  activeCall: CallSession | null,
  event: Extract<CallSignalingEvent, { event: 'call:left' }>,
): CallSession | null {
  if (!activeCall || activeCall.backendCallId !== event.callId) {
    return activeCall;
  }

  const leftId = event.leftBy !== undefined ? String(event.leftBy) : undefined;
  if (!leftId) {
    return activeCall;
  }

  return {
    ...activeCall,
    participants: activeCall.participants.map((p) =>
      p.userId === leftId
        ? {
            ...p,
            stream: null,
            isCameraOn: false,
            isScreenSharing: false,
            isSpeaking: false,
            connectionState: 'left' as const,
          }
        : p,
    ),
  };
}

export function applyCallMissedEvent(
  incomingCall: CallSession | null,
  activeCall: CallSession | null,
  currentUserId: string,
  event: Extract<CallSignalingEvent, { event: 'call:missed' }>,
): MissedEventResult {
  const affectedIdSet = new Set<string>();
  if (event.missedBy !== undefined) {
    affectedIdSet.add(String(event.missedBy));
  }
  if (Array.isArray(event.missedUserIds)) {
    event.missedUserIds.forEach((id) => affectedIdSet.add(String(id)));
  }

  const isCurrentUserAffected =
    affectedIdSet.size > 0
      ? affectedIdSet.has(currentUserId)
      : event.status?.toLowerCase() === 'missed';

  const dismissIncoming = Boolean(
    incomingCall &&
      incomingCall.backendCallId === event.callId &&
      isCurrentUserAffected,
  );

  if (!activeCall || activeCall.backendCallId !== event.callId) {
    return {
      dismissIncoming,
      updateActiveCall: activeCall,
      scheduleAutoClose: false,
    };
  }

  // Never overwrite an already missed/rejected/ended terminal screen
  if (
    activeCall.status === 'missed' ||
    activeCall.status === 'rejected' ||
    activeCall.status === 'ended'
  ) {
    return {
      dismissIncoming,
      updateActiveCall: activeCall,
      scheduleAutoClose: false,
    };
  }

  const updatedParticipants =
    affectedIdSet.size > 0
      ? activeCall.participants.map((p) =>
          !p.isLocal &&
          affectedIdSet.has(p.userId) &&
          p.connectionState !== 'connected'
            ? { ...p, connectionState: 'missed' as const }
            : p,
        )
      : activeCall.participants;

  // Never terminate an already accepted, connecting (after accept), connected, or reconnecting call
  if (isAcceptedOrConnectedSession(activeCall)) {
    return {
      dismissIncoming,
      updateActiveCall: {
        ...activeCall,
        participants: updatedParticipants,
      },
      scheduleAutoClose: false,
    };
  }

  if (activeCall.callMode === 'group') {
    const anyRemainingRemote = hasAnyPendingOrConnectedRemote(updatedParticipants);
    if (anyRemainingRemote) {
      return {
        dismissIncoming,
        updateActiveCall: {
          ...activeCall,
          participants: updatedParticipants,
        },
        scheduleAutoClose: false,
      };
    }
  }

  return {
    dismissIncoming,
    updateActiveCall: {
      ...activeCall,
      participants: updatedParticipants,
      status: 'missed',
      statusMessage: 'No answer (Missed call).',
      isTransportConnected: false,
    },
    scheduleAutoClose: true,
  };
}

export function reconcileRingingWithHistory(
  incomingCall: CallSession | null,
  activeCall: CallSession | null,
  historyEntries: CallHistoryEntry[],
): { clearIncoming: boolean; clearActiveRinging: boolean } {
  let clearIncoming = false;
  let clearActiveRinging = false;

  if (incomingCall?.backendCallId) {
    const match = historyEntries.find(
      (entry) => entry.backendCallId === incomingCall.backendCallId,
    );
    if (match) {
      const pStatus = (match.participantStatus || '').toLowerCase();
      const cStatus = (match.callStatus || '').toLowerCase();
      if (
        TERMINAL_HISTORY_STATUSES.has(pStatus) ||
        TERMINAL_HISTORY_STATUSES.has(cStatus)
      ) {
        clearIncoming = true;
      }
    }
  }

  if (
    activeCall?.backendCallId &&
    activeCall.status === 'ringing' &&
    !isAcceptedOrConnectedSession(activeCall)
  ) {
    const match = historyEntries.find(
      (entry) => entry.backendCallId === activeCall.backendCallId,
    );
    if (match) {
      const cStatus = (match.callStatus || '').toLowerCase();
      if (TERMINAL_HISTORY_STATUSES.has(cStatus)) {
        clearActiveRinging = true;
      }
    }
  }

  return { clearIncoming, clearActiveRinging };
}

export type IncomingCallDisposition =
  | { kind: 'ignore'; reason: string }
  | { kind: 'busy'; isDesignatedHandler: boolean; remoteCallId?: number }
  | { kind: 'accept_modal' };

const LIVE_ACTIVE_EXCLUSION_STATUSES = new Set(['error', 'ended', 'rejected', 'missed']);

/**
 * Shared disposition evaluator for `call:incoming` across tabs so secondary tabs
 * suppress modals, ringtone, and duplicate busy requests whenever the user already
 * holds a live call locally OR in another browser tab.
 */
export function evaluateIncomingCallDisposition(params: {
  payloadCallId: number;
  initiatedBy: string;
  currentUserId: string;
  incomingStatus?: string;
  isTokenValid: boolean;
  isTerminated: boolean;
  isHandledElsewhere: boolean;
  hasRemoteOwnerForThisCall: boolean;
  remoteActiveOwnerCallId?: number;
  hasAnyRemoteActiveOwner: boolean;
  localActiveCall: CallSession | null;
  localIncomingCall: CallSession | null;
}): IncomingCallDisposition {
  if (params.initiatedBy === params.currentUserId) {
    return { kind: 'ignore', reason: 'self_initiated' };
  }
  if (!params.isTokenValid) {
    return { kind: 'ignore', reason: 'invalid_auth_token' };
  }
  if (
    ['ended', 'missed', 'rejected', 'cancelled', 'canceled'].includes(
      (params.incomingStatus || '').toLowerCase(),
    )
  ) {
    return { kind: 'ignore', reason: 'terminal_incoming_status' };
  }
  if (params.isTerminated) {
    return { kind: 'ignore', reason: 'already_terminated_locally' };
  }

  if (params.isHandledElsewhere) {
    return { kind: 'ignore', reason: 'handled_in_other_tab' };
  }
  if (params.hasRemoteOwnerForThisCall) {
    return { kind: 'ignore', reason: 'owned_in_other_tab' };
  }

  if (
    params.localIncomingCall?.backendCallId === params.payloadCallId ||
    params.localActiveCall?.backendCallId === params.payloadCallId
  ) {
    return { kind: 'ignore', reason: 'duplicate_incoming_or_active' };
  }

  const hasLocalLiveActive = Boolean(
    params.localActiveCall && !LIVE_ACTIVE_EXCLUSION_STATUSES.has(params.localActiveCall.status),
  );

  if (hasLocalLiveActive || params.localIncomingCall) {
    return {
      kind: 'busy',
      isDesignatedHandler: Boolean(hasLocalLiveActive || params.localIncomingCall),
    };
  }

  if (params.hasAnyRemoteActiveOwner) {
    // Another tab owns the active call: secondary tab must NOT display IncomingCallModal,
    // must NOT start ringing, and must NOT send duplicate busy/reject/missed API requests.
    return {
      kind: 'busy',
      isDesignatedHandler: false,
      remoteCallId: params.remoteActiveOwnerCallId,
    };
  }

  return { kind: 'accept_modal' };
}

export interface ScreenShareSocketTransition {
  activeCall: CallSession | null;
  changed: boolean;
  shouldStopLocalPresenter: boolean;
  noticeMessage?: string;
  ignoredReason?: string;
  terminalGenerationRecorded?: number;
}

/**
 * Applies `call:screen_share_started` to the active call session with call_id matching,
 * monotonic backend `lock_generation` ordering, terminal high-water mark protection,
 * and duplicate suppression so non-presenters immediately see presenter lock UI.
 */
export function applyScreenShareStartedEvent(
  activeCall: CallSession | null,
  event: Extract<CallSignalingEvent, { event: 'call:screen_share_started' }>,
  currentUserId: string,
  resolvedPresenterName?: string,
): ScreenShareSocketTransition {
  if (!activeCall || activeCall.backendCallId !== event.callId) {
    return { activeCall, changed: false, shouldStopLocalPresenter: false };
  }

  if (event.lockGenerationInvalid) {
    return {
      activeCall,
      changed: false,
      shouldStopLocalPresenter: false,
      ignoredReason: 'invalid_generation',
    };
  }

  const incomingGen = event.lockGeneration;
  if (incomingGen === 0) {
    return {
      activeCall,
      changed: false,
      shouldStopLocalPresenter: false,
      ignoredReason: 'zero_not_active_generation',
    };
  }
  const currentGen =
    typeof activeCall.remoteScreenLockGeneration === 'number'
      ? activeCall.remoteScreenLockGeneration
      : undefined;
  const highestStopped =
    typeof activeCall.highestStoppedScreenLockGeneration === 'number'
      ? activeCall.highestStoppedScreenLockGeneration
      : undefined;

  if (incomingGen !== undefined) {
    // Reject delayed start for any generation already marked stopped/terminal
    if (highestStopped !== undefined && incomingGen <= highestStopped) {
      return {
        activeCall,
        changed: false,
        shouldStopLocalPresenter: false,
        ignoredReason: 'stale_or_terminal_generation',
      };
    }
    // Reject out-of-order start from an older generation
    if (currentGen !== undefined && incomingGen < currentGen) {
      return {
        activeCall,
        changed: false,
        shouldStopLocalPresenter: false,
        ignoredReason: 'older_generation',
      };
    }
  } else if (
    (currentGen !== undefined && currentGen > 0 && activeCall.remoteScreenPresenterId) ||
    highestStopped !== undefined
  ) {
    // Never let an unversioned legacy start event overwrite or resurrect a versioned lock
    return {
      activeCall,
      changed: false,
      shouldStopLocalPresenter: false,
      ignoredReason: 'unversioned_start_ignored',
    };
  }

  const presenterId =
    event.presenterUserId !== undefined ? String(event.presenterUserId) : undefined;
  const isLocalEvent = presenterId !== undefined && presenterId === String(currentUserId);

  if (isLocalEvent) {
    const nextGen =
      incomingGen !== undefined ? incomingGen : activeCall.remoteScreenLockGeneration ?? null;
    const genChanged =
      incomingGen !== undefined && activeCall.remoteScreenLockGeneration !== incomingGen;
    const hadRemote =
      Boolean(activeCall.remoteScreenPresenterId) ||
      Boolean(activeCall.remoteScreenPresenterName);
    if (!hadRemote && !genChanged) {
      return { activeCall, changed: false, shouldStopLocalPresenter: false };
    }
    return {
      activeCall: {
        ...activeCall,
        remoteScreenPresenterId: null,
        remoteScreenPresenterName: null,
        remoteScreenLockGeneration: nextGen,
      },
      changed: hadRemote || genChanged,
      shouldStopLocalPresenter: false,
    };
  }

  const nextName =
    resolvedPresenterName ||
    event.presenterName ||
    activeCall.participants.find((p) => presenterId && p.userId === presenterId)?.name ||
    'Another participant';

  const sameGeneration = incomingGen === undefined || currentGen === incomingGen;
  if (
    sameGeneration &&
    presenterId &&
    activeCall.remoteScreenPresenterId === presenterId &&
    activeCall.remoteScreenPresenterName === nextName
  ) {
    return { activeCall, changed: false, shouldStopLocalPresenter: false };
  }

  const presenterChanged =
    Boolean(activeCall.remoteScreenPresenterId) &&
    Boolean(presenterId) &&
    activeCall.remoteScreenPresenterId !== presenterId;

  // Reject conflicting presenter claim at the exact same backend generation
  if (
    incomingGen !== undefined &&
    currentGen !== undefined &&
    incomingGen === currentGen &&
    presenterChanged
  ) {
    return {
      activeCall,
      changed: false,
      shouldStopLocalPresenter: false,
      ignoredReason: 'conflicting_same_generation',
    };
  }

  const updatedParticipants = presenterId
    ? activeCall.participants.map((p) =>
        p.userId === presenterId ? { ...p, isScreenSharing: true } : { ...p, isScreenSharing: false },
      )
    : activeCall.participants;

  return {
    activeCall: {
      ...activeCall,
      participants: updatedParticipants,
      remoteScreenPresenterId: presenterId ?? activeCall.remoteScreenPresenterId ?? 'remote',
      remoteScreenPresenterName: nextName,
      remoteScreenShare: presenterChanged ? null : activeCall.remoteScreenShare,
      remoteScreenLockGeneration:
        incomingGen !== undefined ? incomingGen : activeCall.remoteScreenLockGeneration ?? null,
    },
    changed: true,
    shouldStopLocalPresenter: false,
  };
}

/**
 * Applies `call:screen_share_stopped` to clear remote presenter lock or instruct a
 * currently-presenting local user to unpublish cleanly when stopped remotely by host/creator.
 * Enforces monotonic backend `lock_generation` and records terminal high-water marks so
 * delayed start/stop events from superseded generations cannot corrupt active state.
 */
export function applyScreenShareStoppedEvent(
  activeCall: CallSession | null,
  event: Extract<CallSignalingEvent, { event: 'call:screen_share_stopped' }>,
  currentUserId: string,
  isLocallyPresenting: boolean,
): ScreenShareSocketTransition {
  if (!activeCall || activeCall.backendCallId !== event.callId) {
    return { activeCall, changed: false, shouldStopLocalPresenter: false };
  }

  const curUid = String(currentUserId);
  const eventPresenterId =
    event.presenterUserId !== undefined ? String(event.presenterUserId) : undefined;
  const stoppedById = event.stoppedBy !== undefined ? String(event.stoppedBy) : undefined;

  if (event.lockGenerationInvalid) {
    return {
      activeCall,
      changed: false,
      shouldStopLocalPresenter: false,
      ignoredReason: 'invalid_generation',
    };
  }

  const incomingGen = event.lockGeneration;
  if (incomingGen === 0) {
    return {
      activeCall,
      changed: false,
      shouldStopLocalPresenter: false,
      ignoredReason: 'zero_not_active_generation',
    };
  }
  const currentGen =
    typeof activeCall.remoteScreenLockGeneration === 'number'
      ? activeCall.remoteScreenLockGeneration
      : undefined;
  const highestStopped =
    typeof activeCall.highestStoppedScreenLockGeneration === 'number'
      ? activeCall.highestStoppedScreenLockGeneration
      : undefined;

  const hasRemoteLock = Boolean(
    activeCall.remoteScreenPresenterId ||
      activeCall.remoteScreenPresenterName ||
      activeCall.remoteScreenShare,
  );

  // Versioned stop handling (Phase 8G.2B)
  if (incomingGen !== undefined) {
    if (highestStopped !== undefined && incomingGen <= highestStopped) {
      return {
        activeCall,
        changed: false,
        shouldStopLocalPresenter: false,
        ignoredReason: 'already_stopped_generation',
      };
    }
    if (currentGen !== undefined && incomingGen < currentGen) {
      return {
        activeCall,
        changed: false,
        shouldStopLocalPresenter: false,
        ignoredReason: 'older_generation',
      };
    }

    const nextHighestStopped =
      highestStopped !== undefined ? Math.max(highestStopped, incomingGen) : incomingGen;

    const isLocalStopTriggeredRemotely =
      isLocallyPresenting &&
      (eventPresenterId === undefined || eventPresenterId === curUid) &&
      stoppedById !== undefined &&
      stoppedById !== curUid;

    const updatedParticipants = activeCall.participants.map((p) =>
      p.isLocal ? p : { ...p, isScreenSharing: false },
    );

    return {
      activeCall: {
        ...activeCall,
        participants: updatedParticipants,
        remoteScreenPresenterId: null,
        remoteScreenPresenterName: null,
        remoteScreenShare: null,
        remoteScreenLockGeneration: incomingGen,
        highestStoppedScreenLockGeneration: nextHighestStopped,
      },
      changed: true,
      shouldStopLocalPresenter: isLocalStopTriggeredRemotely,
      noticeMessage: isLocalStopTriggeredRemotely
        ? 'Screen sharing was stopped by the call host.'
        : undefined,
      terminalGenerationRecorded: nextHighestStopped,
    };
  }

  // Legacy unversioned stop handling (backward compatibility with Phase 7D)
  if (currentGen !== undefined && currentGen > 0 && hasRemoteLock) {
    return {
      activeCall,
      changed: false,
      shouldStopLocalPresenter: false,
      ignoredReason: 'unversioned_stop_ignored',
    };
  }

  const isLocalStopTriggeredRemotely =
    isLocallyPresenting &&
    (eventPresenterId === undefined || eventPresenterId === curUid) &&
    stoppedById !== undefined &&
    stoppedById !== curUid;

  const activeRemotePresenterId = activeCall.remoteScreenPresenterId
    ? String(activeCall.remoteScreenPresenterId)
    : undefined;
  const isMismatchedRemotePresenterStop =
    Boolean(eventPresenterId) &&
    Boolean(activeRemotePresenterId) &&
    activeRemotePresenterId !== 'remote' &&
    eventPresenterId !== activeRemotePresenterId;

  // Never let a delayed stop event for Presenter A (or a local stop echo) clear Presenter B's active lock.
  if (isMismatchedRemotePresenterStop && !isLocalStopTriggeredRemotely) {
    return { activeCall, changed: false, shouldStopLocalPresenter: false };
  }

  // If no presenter state needs clearing and local is not being remotely stopped, treat as duplicate/noop
  if (!hasRemoteLock && !isLocalStopTriggeredRemotely) {
    return { activeCall, changed: false, shouldStopLocalPresenter: false };
  }

  const updatedParticipants = activeCall.participants.map((p) =>
    p.isLocal ? p : { ...p, isScreenSharing: false },
  );

  return {
    activeCall: {
      ...activeCall,
      participants: updatedParticipants,
      remoteScreenPresenterId: isMismatchedRemotePresenterStop
        ? activeCall.remoteScreenPresenterId
        : null,
      remoteScreenPresenterName: isMismatchedRemotePresenterStop
        ? activeCall.remoteScreenPresenterName
        : null,
      remoteScreenShare: isMismatchedRemotePresenterStop
        ? activeCall.remoteScreenShare
        : null,
    },
    changed: true,
    shouldStopLocalPresenter: isLocalStopTriggeredRemotely,
    noticeMessage: isLocalStopTriggeredRemotely
      ? 'Screen sharing was stopped by the call host.'
      : undefined,
  };
}
