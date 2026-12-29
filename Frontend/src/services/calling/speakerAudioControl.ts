/**
 * Pure, strictly local remote audio output helpers for Phase 8A.
 * Never touches local microphone/camera publication, backend APIs, Socket.IO,
 * ringtones, chat notification chimes, or document-wide media selectors.
 */

export interface MutableMediaElementLike {
  muted: boolean;
}

/**
 * Computes whether a call media element's local playback should be muted.
 * - Local previews (`isLocal === true`) are always muted to prevent echo.
 * - Remote media playback mirrors `isSpeakerMuted`.
 */
export function resolveRemoteMediaMuted(
  isLocal: boolean | undefined,
  isSpeakerMuted: boolean,
): boolean {
  return Boolean(isLocal) || Boolean(isSpeakerMuted);
}

/**
 * Synchronously applies the current local speaker preference to an attached
 * call media element so newly joined/replaced tracks never emit a brief burst
 * of sound while speaker mute is active.
 */
export function applySpeakerMuteToMediaElement(
  element: MutableMediaElementLike | null | undefined,
  isLocal: boolean | undefined,
  isSpeakerMuted: boolean,
): boolean {
  if (!element) return false;
  const targetMuted = resolveRemoteMediaMuted(isLocal, isSpeakerMuted);
  if (element.muted !== targetMuted) {
    element.muted = targetMuted;
    return true;
  }
  return false;
}
