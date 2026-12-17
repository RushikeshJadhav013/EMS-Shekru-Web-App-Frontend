import { useCallback, useEffect, useRef, useState } from 'react';
import type { CallMediaError, CallType, MediaDeviceOption } from '@/types/calling';
import {
  acquireLocalCallMedia,
  isAudioOutputSelectionSupported,
  listAvailableMediaDevices,
  normalizeMediaError,
} from '@/services/calling/callMediaService';
import { stopMediaStreamTracks } from '@/services/calling/screenShareService';

export function useCallMedia() {
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [isCameraOn, setIsCameraOn] = useState(false);
  const [mediaError, setMediaError] = useState<CallMediaError | null>(null);
  const [audioInputs, setAudioInputs] = useState<MediaDeviceOption[]>([]);
  const [videoInputs, setVideoInputs] = useState<MediaDeviceOption[]>([]);
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceOption[]>([]);
  const [selectedVideoDeviceId, setSelectedVideoDeviceId] = useState<string>('');
  const [selectedAudioOutputId, setSelectedAudioOutputId] = useState<string>('');

  const localStreamRef = useRef<MediaStream | null>(null);

  const refreshDevices = useCallback(async () => {
    const devices = await listAvailableMediaDevices();
    setAudioInputs(devices.audioInputs);
    setVideoInputs(devices.videoInputs);
    setAudioOutputs(devices.audioOutputs);
  }, []);

  const stopAllMedia = useCallback(() => {
    stopMediaStreamTracks(localStreamRef.current);
    localStreamRef.current = null;
    setLocalStream((prev) => (prev === null ? prev : null));
    setIsMuted((prev) => (prev === false ? prev : false));
    setIsCameraOn((prev) => (prev === false ? prev : false));
    setMediaError((prev) => (prev === null ? prev : null));
  }, []);

  const startMedia = useCallback(
    async (callType: CallType): Promise<{ stream: MediaStream | null; error: CallMediaError | null }> => {
      stopMediaStreamTracks(localStreamRef.current);
      localStreamRef.current = null;
      setMediaError(null);

      try {
        const stream = await acquireLocalCallMedia(callType, {
          videoDeviceId: selectedVideoDeviceId || undefined,
        });

        localStreamRef.current = stream;
        setLocalStream(stream);

        const audioTracks = stream.getAudioTracks();
        const videoTracks = stream.getVideoTracks();
        setIsMuted(audioTracks.length === 0 ? true : !audioTracks[0].enabled);
        setIsCameraOn(callType === 'video' && videoTracks.length > 0 && videoTracks[0].enabled);

        if (videoTracks[0]?.getSettings) {
          const devId = videoTracks[0].getSettings().deviceId;
          if (devId) setSelectedVideoDeviceId(devId);
        }

        await refreshDevices();
        return { stream, error: null };
      } catch (error) {
        const normalized = normalizeMediaError(error, callType);
        setMediaError(normalized);
        setLocalStream(null);
        setIsCameraOn(false);
        return { stream: null, error: normalized };
      }
    },
    [refreshDevices, selectedVideoDeviceId]
  );

  const toggleMute = useCallback((): boolean => {
    const stream = localStreamRef.current;
    if (!stream) return isMuted;

    const audioTracks = stream.getAudioTracks();
    if (audioTracks.length === 0) return isMuted;

    const nextMuted = !audioTracks[0].enabled ? false : true;
    audioTracks.forEach((track) => {
      track.enabled = !nextMuted;
    });
    setIsMuted(nextMuted);
    return nextMuted;
  }, [isMuted]);

  const toggleCamera = useCallback(
    async (): Promise<boolean> => {
      const stream = localStreamRef.current;
      if (!stream) return false;

      const existingVideoTracks = stream.getVideoTracks();
      if (existingVideoTracks.length > 0) {
        const nextCameraOn = !existingVideoTracks[0].enabled;
        existingVideoTracks.forEach((track) => {
          track.enabled = nextCameraOn;
        });
        setIsCameraOn(nextCameraOn);
        return nextCameraOn;
      }

      // If starting from audio-only or camera missing earlier, attempt acquiring a video track on demand
      try {
        const camStream = await navigator.mediaDevices.getUserMedia({
          video: selectedVideoDeviceId
            ? { deviceId: { exact: selectedVideoDeviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
            : { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        const newVideoTrack = camStream.getVideoTracks()[0];
        if (!newVideoTrack) return false;

        stream.addTrack(newVideoTrack);
        setLocalStream(new MediaStream(stream.getTracks()));
        setIsCameraOn(true);
        await refreshDevices();
        return true;
      } catch (err) {
        setMediaError(normalizeMediaError(err, 'video'));
        return false;
      }
    },
    [refreshDevices, selectedVideoDeviceId]
  );

  const switchCamera = useCallback(
    async (targetDeviceId?: string): Promise<MediaStreamTrack | null> => {
      const stream = localStreamRef.current;
      if (!stream || videoInputs.length < 2) return null;

      const currentIdx = videoInputs.findIndex((d) => d.deviceId === selectedVideoDeviceId);
      const nextDevice = targetDeviceId
        ? videoInputs.find((d) => d.deviceId === targetDeviceId)
        : videoInputs[(currentIdx + 1) % videoInputs.length];

      if (!nextDevice) return null;

      try {
        const newCamStream = await navigator.mediaDevices.getUserMedia({
          video: { deviceId: { exact: nextDevice.deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        const newTrack = newCamStream.getVideoTracks()[0];
        if (!newTrack) return null;

        stream.getVideoTracks().forEach((oldTrack) => {
          stream.removeTrack(oldTrack);
          oldTrack.stop();
        });
        stream.addTrack(newTrack);
        setLocalStream(new MediaStream(stream.getTracks()));
        setSelectedVideoDeviceId(nextDevice.deviceId);
        setIsCameraOn(true);
        return newTrack;
      } catch (err) {
        setMediaError(normalizeMediaError(err, 'video'));
        return null;
      }
    },
    [selectedVideoDeviceId, videoInputs]
  );

  useEffect(() => {
    return () => {
      stopMediaStreamTracks(localStreamRef.current);
      localStreamRef.current = null;
    };
  }, []);

  return {
    localStream,
    isMuted,
    isCameraOn,
    mediaError,
    audioInputs,
    videoInputs,
    audioOutputs,
    selectedVideoDeviceId,
    selectedAudioOutputId,
    setSelectedAudioOutputId,
    isAudioOutputSupported: isAudioOutputSelectionSupported(),
    startMedia,
    stopAllMedia,
    toggleMute,
    toggleCamera,
    switchCamera,
    refreshDevices,
  };
}
