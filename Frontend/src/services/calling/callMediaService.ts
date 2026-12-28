import type { CallMediaError, CallType, MediaDeviceOption } from '@/types/calling';

export const CAMERA_UNAVAILABLE_FALLBACK_MESSAGE =
  'Camera unavailable. You can continue with audio.';

export function stopMediaStreamTracks(stream: MediaStream | null | undefined): void {
  if (!stream) return;
  try {
    stream.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch {
        // Ignore individual track stop errors
      }
    });
  } catch {
    // Ignore cleanup errors
  }
}

export function isUserMediaSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices) &&
    typeof navigator.mediaDevices.getUserMedia === 'function'
  );
}

export function normalizeMediaError(error: unknown, callType: CallType): CallMediaError {
  const err = (error || {}) as { name?: string; message?: string };
  const name = err.name || '';

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return {
      code: 'PERMISSION_DENIED',
      message:
        callType === 'video'
          ? 'Camera or microphone permission denied. Please allow access in your browser settings.'
          : 'Microphone permission denied. Please allow microphone access in your browser settings.',
    };
  }

  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return {
      code: 'DEVICE_NOT_FOUND',
      message:
        callType === 'video'
          ? 'No camera or microphone was detected on this device.'
          : 'No microphone was detected on this device.',
    };
  }

  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return {
      code: 'IN_USE',
      message: 'Your camera or microphone is currently in use by another application.',
    };
  }

  if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
    return {
      code: 'OVERCONSTRAINED',
      message: 'Selected media device settings are not supported on this device.',
    };
  }

  if (name === 'NotSupportedError') {
    return {
      code: 'NOT_SUPPORTED',
      message: 'Audio/video capture requires a secure browser context (HTTPS or localhost).',
    };
  }

  return {
    code: 'UNKNOWN',
    message: err.message || 'Unable to access media devices.',
  };
}

export async function acquireLocalCallMedia(
  callType: CallType,
  options?: { audioDeviceId?: string; videoDeviceId?: string }
): Promise<MediaStream> {
  if (!isUserMediaSupported()) {
    const unsupported = new Error('Media devices API unavailable in this browser.');
    unsupported.name = 'NotSupportedError';
    throw unsupported;
  }

  const audioConstraint: boolean | MediaTrackConstraints = options?.audioDeviceId
    ? { deviceId: { exact: options.audioDeviceId }, echoCancellation: true, noiseSuppression: true }
    : { echoCancellation: true, noiseSuppression: true };

  if (callType === 'audio') {
    return navigator.mediaDevices.getUserMedia({ audio: audioConstraint, video: false });
  }

  const videoConstraint: boolean | MediaTrackConstraints = options?.videoDeviceId
    ? { deviceId: { exact: options.videoDeviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
    : { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } };

  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: audioConstraint,
      video: videoConstraint,
    });
  } catch (err) {
    // Allow video calls to gracefully degrade to audio-only if camera fails while mic works
    const normalized = normalizeMediaError(err, 'video');
    if (normalized.code === 'DEVICE_NOT_FOUND' || normalized.code === 'OVERCONSTRAINED') {
      return navigator.mediaDevices.getUserMedia({ audio: audioConstraint, video: false });
    }
    throw err;
  }
}

export async function listAvailableMediaDevices(): Promise<{
  audioInputs: MediaDeviceOption[];
  videoInputs: MediaDeviceOption[];
  audioOutputs: MediaDeviceOption[];
}> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
    return { audioInputs: [], videoInputs: [], audioOutputs: [] };
  }

  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const toOption = (d: MediaDeviceInfo, index: number, fallbackPrefix: string): MediaDeviceOption => ({
      deviceId: d.deviceId,
      label: d.label || `${fallbackPrefix} ${index + 1}`,
      kind: d.kind,
    });

    const audioInputs = devices
      .filter((d) => d.kind === 'audioinput' && Boolean(d.deviceId))
      .map((d, idx) => toOption(d, idx, 'Microphone'));
    const videoInputs = devices
      .filter((d) => d.kind === 'videoinput' && Boolean(d.deviceId))
      .map((d, idx) => toOption(d, idx, 'Camera'));
    const audioOutputs = devices
      .filter((d) => d.kind === 'audiooutput' && Boolean(d.deviceId))
      .map((d, idx) => toOption(d, idx, 'Speaker'));

    return { audioInputs, videoInputs, audioOutputs };
  } catch {
    return { audioInputs: [], videoInputs: [], audioOutputs: [] };
  }
}

export function isAudioOutputSelectionSupported(): boolean {
  if (typeof HTMLMediaElement === 'undefined') return false;
  return typeof (HTMLMediaElement.prototype as HTMLMediaElement & { setSinkId?: (id: string) => Promise<void> }).setSinkId === 'function';
}

export async function applyAudioOutputDevice(
  element: HTMLMediaElement | null,
  deviceId: string
): Promise<boolean> {
  if (!element || !deviceId) return false;
  const mediaEl = element as HTMLMediaElement & { setSinkId?: (id: string) => Promise<void> };
  if (typeof mediaEl.setSinkId !== 'function') return false;

  try {
    await mediaEl.setSinkId(deviceId);
    return true;
  } catch {
    return false;
  }
}

export function reconcileSelectedMediaDevice(
  selectedDeviceId: string,
  availableDevices: MediaDeviceOption[],
): string {
  if (!selectedDeviceId) {
    return '';
  }
  const stillPresent = availableDevices.some((d) => d.deviceId === selectedDeviceId);
  if (stillPresent) {
    return selectedDeviceId;
  }
  return availableDevices[0]?.deviceId || '';
}
