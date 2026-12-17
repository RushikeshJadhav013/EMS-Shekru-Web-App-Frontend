import { useCallback, useEffect, useRef, useState } from 'react';
import type { ScreenShareState } from '@/types/calling';
import {
  captureScreenStream,
  isScreenShareApiSupported,
  normalizeScreenShareError,
  stopMediaStreamTracks,
} from '@/services/calling/screenShareService';

export interface UseScreenShareOptions {
  presenterName?: string;
  onScreenShareStarted?: (stream: MediaStream) => void | Promise<void>;
  onScreenShareStopped?: () => void | Promise<void>;
}

/**
 * Reusable browser-native Screen Capture hook (`navigator.mediaDevices.getDisplayMedia`).
 * Guarantees explicit user-triggered capture, duplicate-session prevention,
 * automatic cleanup on track `ended` or unmount, and clear state transitions.
 */
export function useScreenShare(options: UseScreenShareOptions = {}) {
  const { presenterName = 'You', onScreenShareStarted, onScreenShareStopped } = options;

  const [screenStream, setScreenStream] = useState<MediaStream | null>(null);
  const [screenShareState, setScreenShareState] = useState<ScreenShareState>('idle');
  const [screenShareError, setScreenShareError] = useState<string | null>(null);
  const [screenShareInfo, setScreenShareInfo] = useState<string | null>(null);
  const [hasSystemAudio, setHasSystemAudio] = useState(false);
  const [displaySurface, setDisplaySurface] = useState<string | undefined>(undefined);

  const screenStreamRef = useRef<MediaStream | null>(null);
  const isRequestingRef = useRef(false);
  const callbacksRef = useRef({ onScreenShareStarted, onScreenShareStopped });

  useEffect(() => {
    callbacksRef.current = { onScreenShareStarted, onScreenShareStopped };
  }, [onScreenShareStarted, onScreenShareStopped]);

  const stopScreenShare = useCallback((nextState: 'stopped' | 'idle' = 'stopped') => {
    const activeStream = screenStreamRef.current;
    if (!activeStream) {
      setScreenShareState((prev) => (prev === 'active' || prev === 'requesting' ? nextState : prev));
      return;
    }

    screenStreamRef.current = null;
    stopMediaStreamTracks(activeStream);
    setScreenStream(null);
    setHasSystemAudio(false);
    setDisplaySurface(undefined);
    setScreenShareInfo(null);
    setScreenShareState(nextState);
    callbacksRef.current.onScreenShareStopped?.();
  }, []);

  const startScreenShare = useCallback(async (): Promise<boolean> => {
    if (isRequestingRef.current || screenStreamRef.current) {
      return Boolean(screenStreamRef.current);
    }

    if (!isScreenShareApiSupported()) {
      setScreenShareState('failed');
      setScreenShareError('Screen sharing is not supported on this browser or device.');
      return false;
    }

    isRequestingRef.current = true;
    setScreenShareState('requesting');
    setScreenShareError(null);
    setScreenShareInfo(null);

    try {
      const result = await captureScreenStream();
      const { stream, hasAudio, displaySurface: surface } = result;
      const videoTrack = stream.getVideoTracks()[0];

      if (!videoTrack) {
        stopMediaStreamTracks(stream);
        setScreenShareState('failed');
        setScreenShareError('No video track was captured for screen sharing.');
        return false;
      }

      // Listen for browser's native "Stop sharing" button or OS surface closure
      videoTrack.onended = () => {
        stopScreenShare('stopped');
      };

      screenStreamRef.current = stream;
      setScreenStream(stream);
      setHasSystemAudio(hasAudio);
      setDisplaySurface(surface);
      setScreenShareState('active');

      if (!hasAudio) {
        setScreenShareInfo(
          'Screen video is active. System/tab audio was not captured (select "Also share audio" on a supported tab/screen if needed).'
        );
      }

      await callbacksRef.current.onScreenShareStarted?.(stream);
      return true;
    } catch (error) {
      const normalized = normalizeScreenShareError(error);
      if (normalized.kind === 'cancelled') {
        setScreenShareState('idle');
        setScreenShareError(null);
      } else {
        setScreenShareState('failed');
        setScreenShareError(normalized.message);
      }
      return false;
    } finally {
      isRequestingRef.current = false;
    }
  }, [stopScreenShare]);

  useEffect(() => {
    return () => {
      if (screenStreamRef.current) {
        stopMediaStreamTracks(screenStreamRef.current);
        screenStreamRef.current = null;
      }
    };
  }, []);

  return {
    startScreenShare,
    stopScreenShare,
    screenStream,
    screenShareState,
    isScreenSharing: screenShareState === 'active' && Boolean(screenStream),
    isScreenShareSupported: isScreenShareApiSupported(),
    hasSystemAudio,
    displaySurface,
    screenShareInfo,
    screenShareError,
    presenterName,
  };
}
