export interface ScreenShareCaptureResult {
  stream: MediaStream;
  hasAudio: boolean;
  displaySurface?: string;
}

export interface NormalizedScreenShareError {
  kind: 'cancelled' | 'permission_denied' | 'not_supported' | 'not_found' | 'unknown';
  message: string;
}

export function isScreenShareApiSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices) &&
    typeof navigator.mediaDevices.getDisplayMedia === 'function'
  );
}

export function normalizeScreenShareError(error: unknown): NormalizedScreenShareError {
  if (!error || typeof error !== 'object') {
    return {
      kind: 'unknown',
      message: 'Unable to start screen sharing. Please try again.',
    };
  }

  const domError = error as { name?: string; message?: string };
  const name = domError.name || '';
  const rawMessage = (domError.message || '').toLowerCase();

  if (name === 'AbortError' || (name === 'NotAllowedError' && rawMessage.includes('cancel'))) {
    return {
      kind: 'cancelled',
      message: 'Screen sharing selection was cancelled.',
    };
  }

  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
    return {
      kind: 'permission_denied',
      message: 'Screen sharing permission was denied or cancelled by the browser.',
    };
  }

  if (name === 'NotFoundError' || name === 'NotReadableError') {
    return {
      kind: 'not_found',
      message: 'No shareable screen, window, or tab source is currently available.',
    };
  }

  if (name === 'NotSupportedError' || name === 'TypeError') {
    return {
      kind: 'not_supported',
      message: 'Screen sharing is not supported in this browser or context (HTTPS required).',
    };
  }

  return {
    kind: 'unknown',
    message: domError.message || 'Screen sharing failed unexpectedly.',
  };
}

/**
 * Initiates browser-native screen capture via `navigator.mediaDevices.getDisplayMedia()`.
 * Always triggered directly by user interaction so the native OS/browser picker appears.
 */
export async function captureScreenStream(): Promise<ScreenShareCaptureResult> {
  if (!isScreenShareApiSupported()) {
    const unsupportedError = new Error('Screen sharing is not supported on this device or browser.');
    unsupportedError.name = 'NotSupportedError';
    throw unsupportedError;
  }

  const constraints: DisplayMediaStreamOptions = {
    video: {
      frameRate: { ideal: 30, max: 60 },
    },
    audio: true,
  };

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia(constraints);
  } catch (err) {
    // Some browsers reject `{ audio: true }` on certain OS targets; retry video-only unless user cancelled/denied
    const normalized = normalizeScreenShareError(err);
    if (normalized.kind === 'cancelled' || normalized.kind === 'permission_denied') {
      throw err;
    }
    stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
  }

  const videoTrack = stream.getVideoTracks()[0];
  const settings = videoTrack && typeof videoTrack.getSettings === 'function'
    ? (videoTrack.getSettings() as MediaTrackSettings & { displaySurface?: string })
    : undefined;

  return {
    stream,
    hasAudio: stream.getAudioTracks().length > 0,
    displaySurface: settings?.displaySurface,
  };
}

export function stopMediaStreamTracks(stream: MediaStream | null | undefined): void {
  if (!stream) return;
  stream.getTracks().forEach((track) => {
    try {
      track.onended = null;
      track.stop();
    } catch {
      // Ignore track teardown errors
    }
  });
}
