import type { CallParticipantInfo, CallSession } from '@/types/calling';
import { isPlaceholderDisplayName } from './participantResolution';

export const DEFAULT_SPEAKER_HYSTERESIS_MS = 1500;

export type FloatingPreviewMode = 'screen_share' | 'video' | 'fallback';

export interface FloatingPreviewSelection {
  mode: FloatingPreviewMode;
  participantId: string | null;
  displayName: string;
  avatar?: string;
  initials: string;
  sourceStream: MediaStream | null;
  objectFit: 'contain' | 'cover';
  isSpeaking: boolean;
  isCameraOn: boolean;
  isMuted: boolean;
  isLocalScreenSharing: boolean;
  isRemoteScreenSharing: boolean;
  screenShareLabel: string | null;
  nextSpeakerSwitchAtMs: number;
}

export interface FloatingPreviewSelectionOptions {
  isLocalScreenSharing?: boolean;
  previousParticipantId?: string | null;
  lastSpeakerSwitchAtMs?: number;
  nowMs?: number;
  speakerHysteresisMs?: number;
}

function getInitials(name: string): string {
  return (
    name
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() || '')
      .join('') || 'U'
  );
}

/**
 * Returns the first usable live video track from a MediaStream, or null.
 */
export function extractPrimaryVideoTrack(
  stream: MediaStream | null | undefined,
): MediaStreamTrack | null {
  if (!stream || typeof stream.getVideoTracks !== 'function') {
    return null;
  }
  const tracks = stream.getVideoTracks();
  return (
    tracks.find((track) => track && track.readyState === 'live' && track.enabled !== false) ||
    null
  );
}

export function hasLiveVideoTrack(stream: MediaStream | null | undefined): boolean {
  return extractPrimaryVideoTrack(stream) !== null;
}

/**
 * Creates a video-only MediaStream wrapping the existing live video track.
 * NEVER includes microphone or screen-share audio tracks, NEVER clones tracks,
 * and callers must NEVER stop() tracks owned by the primary call renderer.
 */
export function buildMutedVideoOnlyStream(
  sourceStream: MediaStream | null | undefined,
): MediaStream | null {
  const videoTrack = extractPrimaryVideoTrack(sourceStream);
  if (!videoTrack) {
    return null;
  }
  if (typeof MediaStream === 'undefined') {
    return null;
  }
  try {
    return new MediaStream([videoTrack]);
  } catch {
    return null;
  }
}

function getParticipantVideoStream(p: CallParticipantInfo): MediaStream | null {
  return p.videoStream !== undefined ? p.videoStream : (p.stream || null);
}

function isParticipantEligibleWithVideo(p: CallParticipantInfo): boolean {
  if (p.isLocal) return false;
  if (p.connectionState === 'left' || p.connectionState === 'rejected' || p.connectionState === 'missed') {
    return false;
  }
  if (!p.isCameraOn) return false;
  return hasLiveVideoTrack(getParticipantVideoStream(p));
}

function resolveParticipantLabel(
  p: CallParticipantInfo,
  call: CallSession,
): string {
  if (
    p.name &&
    !isPlaceholderDisplayName(p.name, p.userId)
  ) {
    return p.name;
  }
  return call.chatName;
}

/**
 * Deterministic preview selection for the floating active-call window:
 * 1. Valid active remote screen-share video (object-fit: contain).
 * 2. Current eligible remote active speaker with live camera video (with hysteresis).
 * 3. Previously selected valid remote participant with live camera video.
 * 4. First other eligible remote participant with live camera video.
 * 5. Avatar/group fallback (reflecting active speaker info if available).
 *
 * Local camera is never selected as the primary conversation preview when
 * eligible remote participants exist.
 */
export function resolveFloatingPreviewSelection(
  call: CallSession,
  options: FloatingPreviewSelectionOptions = {},
): FloatingPreviewSelection {
  const isLocalScreenSharing = Boolean(options.isLocalScreenSharing);
  const previousParticipantId = options.previousParticipantId ?? null;
  const lastSpeakerSwitchAtMs = options.lastSpeakerSwitchAtMs ?? 0;
  const nowMs = options.nowMs ?? Date.now();
  const hysteresisMs = options.speakerHysteresisMs ?? DEFAULT_SPEAKER_HYSTERESIS_MS;

  const remoteParticipants = call.participants.filter(
    (p) =>
      !p.isLocal &&
      p.connectionState !== 'left' &&
      p.connectionState !== 'rejected' &&
      p.connectionState !== 'missed',
  );

  // 1. Remote screen-share priority (only if local user isn't sharing)
  if (!isLocalScreenSharing && call.remoteScreenShare?.stream) {
    const shareStream = call.remoteScreenShare.stream;
    if (hasLiveVideoTrack(shareStream)) {
      const presenterName =
        call.remoteScreenShare.presenterName ||
        call.remoteScreenPresenterName ||
        'Participant';
      return {
        mode: 'screen_share',
        participantId: call.remoteScreenShare.presenterId || call.remoteScreenPresenterId || null,
        displayName: presenterName,
        initials: getInitials(presenterName),
        sourceStream: shareStream,
        objectFit: 'contain',
        isSpeaking: false,
        isCameraOn: true,
        isMuted: false,
        isLocalScreenSharing: false,
        isRemoteScreenSharing: true,
        screenShareLabel: `${presenterName} sharing`,
        nextSpeakerSwitchAtMs: lastSpeakerSwitchAtMs,
      };
    }
  }

  const videoEligible = remoteParticipants.filter(isParticipantEligibleWithVideo);
  const activeSpeakersWithVideo = videoEligible.filter((p) => Boolean(p.isSpeaking));
  const previousValid = previousParticipantId
    ? videoEligible.find((p) => p.userId === previousParticipantId) || null
    : null;

  let chosenVideoParticipant: CallParticipantInfo | null = null;
  let nextSpeakerSwitchAtMs = lastSpeakerSwitchAtMs;

  if (activeSpeakersWithVideo.length > 0) {
    const sameSpeakerStillActive = previousValid
      ? activeSpeakersWithVideo.find((p) => p.userId === previousValid.userId)
      : undefined;

    if (sameSpeakerStillActive) {
      chosenVideoParticipant = sameSpeakerStillActive;
    } else if (
      previousValid &&
      nowMs - lastSpeakerSwitchAtMs < hysteresisMs
    ) {
      // Keep previous participant briefly to prevent flicker from short sounds
      chosenVideoParticipant = previousValid;
    } else {
      chosenVideoParticipant = activeSpeakersWithVideo[0];
      nextSpeakerSwitchAtMs = nowMs;
    }
  } else if (previousValid) {
    chosenVideoParticipant = previousValid;
  } else if (videoEligible.length > 0) {
    chosenVideoParticipant = videoEligible[0];
    nextSpeakerSwitchAtMs = nowMs;
  }

  const localScreenLabel = isLocalScreenSharing ? 'You are sharing' : null;
  const remoteScreenFallbackLabel =
    !isLocalScreenSharing && call.remoteScreenPresenterId
      ? `${call.remoteScreenPresenterName || 'Participant'} sharing`
      : null;

  if (chosenVideoParticipant) {
    const displayName = resolveParticipantLabel(chosenVideoParticipant, call);
    return {
      mode: 'video',
      participantId: chosenVideoParticipant.userId,
      displayName,
      avatar: chosenVideoParticipant.avatar,
      initials: getInitials(displayName),
      sourceStream: getParticipantVideoStream(chosenVideoParticipant),
      objectFit: 'cover',
      isSpeaking: Boolean(chosenVideoParticipant.isSpeaking),
      isCameraOn: true,
      isMuted: Boolean(chosenVideoParticipant.isMuted),
      isLocalScreenSharing,
      isRemoteScreenSharing: Boolean(remoteScreenFallbackLabel),
      screenShareLabel: localScreenLabel ?? remoteScreenFallbackLabel,
      nextSpeakerSwitchAtMs,
    };
  }

  // 5. Fallback: active speaking audio participant (group) or primary peer / group name
  const activeAudioSpeaker = remoteParticipants.find((p) => Boolean(p.isSpeaking));
  const fallbackPeer = activeAudioSpeaker || (call.callMode === 'individual' ? remoteParticipants[0] : undefined);
  const fallbackName = fallbackPeer
    ? resolveParticipantLabel(fallbackPeer, call)
    : call.chatName;

  return {
    mode: 'fallback',
    participantId: fallbackPeer?.userId ?? null,
    displayName: fallbackName,
    avatar:
      call.callMode === 'individual'
        ? (fallbackPeer?.avatar || call.callerAvatar)
        : fallbackPeer?.avatar,
    initials: getInitials(fallbackName),
    sourceStream: null,
    objectFit: 'cover',
    isSpeaking: Boolean(activeAudioSpeaker),
    isCameraOn: false,
    isMuted: Boolean(fallbackPeer?.isMuted),
    isLocalScreenSharing,
    isRemoteScreenSharing: Boolean(remoteScreenFallbackLabel),
    screenShareLabel: localScreenLabel ?? remoteScreenFallbackLabel,
    nextSpeakerSwitchAtMs,
  };
}
