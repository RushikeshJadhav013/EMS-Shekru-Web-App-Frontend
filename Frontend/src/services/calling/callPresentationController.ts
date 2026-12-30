import type { CallSession } from '@/types/calling';
import { isPlaceholderDisplayName } from './participantResolution';

/**
 * Presentation mode for the active call UI.
 * Kept strictly separate from call lifecycle, LiveKit room connection,
 * recovery eligibility, and backend state.
 */
export type CallPresentationMode = 'expanded' | 'minimized' | 'document_pip' | 'video_pip';

export const DEFAULT_CALL_PRESENTATION_MODE: CallPresentationMode = 'expanded';

const NON_MINIMIZABLE_STATUSES = new Set<CallSession['status']>([
  'idle',
  'requesting_media',
  'ringing',
  'rejected',
  'busy',
  'missed',
  'error',
  'ended',
]);

/**
 * Determines whether the given call session is in an active live stage
 * that supports minimizing or popping out to Picture-in-Picture.
 */
export function isCallPresentationMinimizable(
  call: Pick<CallSession, 'status'> | null | undefined,
): boolean {
  if (!call) {
    return false;
  }
  return !NON_MINIMIZABLE_STATUSES.has(call.status);
}

export interface CallPresentationTransitionContext {
  activeCall: Pick<CallSession, 'callId' | 'status'> | null | undefined;
  activeSessionGen: number;
  expectedCallId?: string;
  expectedSessionGen?: number;
}

export interface CallPresentationTransitionResult {
  nextMode: CallPresentationMode;
  changed: boolean;
  ignoredStale: boolean;
  reason:
    | 'minimized'
    | 'restored'
    | 'reset'
    | 'document_pip'
    | 'video_pip'
    | 'already_minimized'
    | 'already_expanded'
    | 'already_pip'
    | 'stale_call_id'
    | 'stale_session_gen'
    | 'not_minimizable';
}

/**
 * Pure presentation mode transition reducer with idempotency and
 * stale-callback protection so an obsolete async callback can never
 * minimize, pop out, or restore a newer call session.
 */
export function transitionCallPresentationMode(
  current: CallPresentationMode,
  action: 'minimize' | 'restore' | 'reset' | 'enter_document_pip' | 'enter_video_pip',
  context: CallPresentationTransitionContext,
): CallPresentationTransitionResult {
  if (action === 'reset') {
    return {
      nextMode: DEFAULT_CALL_PRESENTATION_MODE,
      changed: current !== DEFAULT_CALL_PRESENTATION_MODE,
      ignoredStale: false,
      reason: 'reset',
    };
  }

  const activeCall = context.activeCall;
  if (
    context.expectedSessionGen !== undefined &&
    context.expectedSessionGen !== context.activeSessionGen
  ) {
    return {
      nextMode: current,
      changed: false,
      ignoredStale: true,
      reason: 'stale_session_gen',
    };
  }

  if (
    context.expectedCallId !== undefined &&
    (!activeCall || context.expectedCallId !== activeCall.callId)
  ) {
    return {
      nextMode: current,
      changed: false,
      ignoredStale: true,
      reason: 'stale_call_id',
    };
  }

  if (action === 'enter_document_pip' || action === 'enter_video_pip') {
    const targetMode: CallPresentationMode =
      action === 'enter_document_pip' ? 'document_pip' : 'video_pip';
    if (!isCallPresentationMinimizable(activeCall)) {
      return {
        nextMode: DEFAULT_CALL_PRESENTATION_MODE,
        changed: current !== DEFAULT_CALL_PRESENTATION_MODE,
        ignoredStale: false,
        reason: 'not_minimizable',
      };
    }
    if (current === targetMode) {
      return {
        nextMode: targetMode,
        changed: false,
        ignoredStale: false,
        reason: 'already_pip',
      };
    }
    return {
      nextMode: targetMode,
      changed: true,
      ignoredStale: false,
      reason: targetMode,
    };
  }

  if (action === 'minimize') {
    if (!isCallPresentationMinimizable(activeCall)) {
      return {
        nextMode: DEFAULT_CALL_PRESENTATION_MODE,
        changed: current !== DEFAULT_CALL_PRESENTATION_MODE,
        ignoredStale: false,
        reason: 'not_minimizable',
      };
    }
    if (current === 'minimized') {
      return {
        nextMode: 'minimized',
        changed: false,
        ignoredStale: false,
        reason: 'already_minimized',
      };
    }
    return {
      nextMode: 'minimized',
      changed: true,
      ignoredStale: false,
      reason: 'minimized',
    };
  }

  // action === 'restore'
  if (current === 'expanded') {
    return {
      nextMode: 'expanded',
      changed: false,
      ignoredStale: false,
      reason: 'already_expanded',
    };
  }
  return {
    nextMode: 'expanded',
    changed: true,
    ignoredStale: false,
    reason: 'restored',
  };
}

export interface FloatingCallDisplayInfo {
  displayName: string;
  initials: string;
  avatar?: string;
  isGroup: boolean;
  isVideo: boolean;
  totalParticipants: number;
  connectedParticipants: number;
  statusLabel: string;
  isReconnecting: boolean;
  isScreenSharingActive: boolean;
  screenShareLabel: string | null;
}

/**
 * Computes compact presentation metadata for the floating active-call panel.
 */
export function resolveFloatingCallDisplayInfo(
  call: CallSession,
  formattedDuration: string,
  isLocalScreenSharing: boolean,
): FloatingCallDisplayInfo {
  const remoteParticipants = call.participants.filter((p) => !p.isLocal);
  const primaryPeer = remoteParticipants[0];
  const displayName =
    call.callMode === 'individual' &&
    primaryPeer?.name &&
    !isPlaceholderDisplayName(primaryPeer.name, primaryPeer.userId)
      ? primaryPeer.name
      : call.chatName;

  const initials =
    displayName
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() || '')
      .join('') || 'C';

  const isReconnecting = call.status === 'reconnecting';
  const statusLabel = (() => {
    if (call.isTransportConnected && call.status === 'connected') return formattedDuration;
    if (isReconnecting) return 'Reconnecting...';
    if (call.status === 'connecting') return 'Connecting...';
    if (call.isRoomConnected) {
      return call.callMode === 'group' ? 'Waiting for participants...' : 'Waiting...';
    }
    return 'Connecting...';
  })();

  const remotePresenterName =
    !isLocalScreenSharing
      ? (call.remoteScreenShare?.presenterName ?? call.remoteScreenPresenterName ?? null)
      : null;
  const isScreenSharingActive =
    isLocalScreenSharing || Boolean(call.remoteScreenShare || call.remoteScreenPresenterId);
  const screenShareLabel = isLocalScreenSharing
    ? 'Sharing screen'
    : remotePresenterName
      ? `${remotePresenterName} sharing`
      : isScreenSharingActive
        ? 'Screen shared'
        : null;

  const connectedParticipants = call.participants.filter(
    (p) => p.connectionState === 'connected',
  ).length;

  return {
    displayName,
    initials,
    avatar: call.callMode === 'individual' ? (primaryPeer?.avatar || call.callerAvatar) : undefined,
    isGroup: call.callMode === 'group',
    isVideo: call.callType === 'video',
    totalParticipants: call.participants.length,
    connectedParticipants,
    statusLabel,
    isReconnecting,
    isScreenSharingActive,
    screenShareLabel,
  };
}
