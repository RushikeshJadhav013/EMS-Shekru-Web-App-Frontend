import { isAcceptedOrConnectedSession } from './callLifecycleController';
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

  return {
    ...activeCall,
    isAccepted: true,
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
