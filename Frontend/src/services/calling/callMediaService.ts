import type { CallMediaError, CallType, MediaDeviceOption } from '@/types/calling';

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

export const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
];

export interface PeerConnectionCallbacks {
  onIceCandidate: (peerUserId: string, candidate: RTCIceCandidateInit) => void;
  onRemoteTrack: (peerUserId: string, stream: MediaStream) => void;
  onConnectionStateChange: (peerUserId: string, state: RTCPeerConnectionState) => void;
}

/**
 * Manages real WebRTC RTCPeerConnection instances per remote participant and
 * supports track replacement (`RTCRtpSender.replaceTrack`) for seamless camera <-> screen sharing.
 */
export class PeerMediaManager {
  private peers = new Map<string, RTCPeerConnection>();
  private remoteStreams = new Map<string, MediaStream>();
  private callbacks: PeerConnectionCallbacks;

  constructor(callbacks: PeerConnectionCallbacks) {
    this.callbacks = callbacks;
  }

  getOrCreatePeer(peerUserId: string, localStream: MediaStream | null): RTCPeerConnection | null {
    if (typeof RTCPeerConnection === 'undefined') return null;

    const existing = this.peers.get(peerUserId);
    if (existing) return existing;

    const pc = new RTCPeerConnection({ iceServers: DEFAULT_ICE_SERVERS });

    if (localStream) {
      localStream.getTracks().forEach((track) => {
        pc.addTrack(track, localStream);
      });
    }

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.callbacks.onIceCandidate(peerUserId, event.candidate.toJSON());
      }
    };

    pc.ontrack = (event) => {
      const [firstStream] = event.streams;
      const stream = firstStream || this.remoteStreams.get(peerUserId) || new MediaStream();
      if (!firstStream && event.track) {
        stream.addTrack(event.track);
      }
      this.remoteStreams.set(peerUserId, stream);
      this.callbacks.onRemoteTrack(peerUserId, stream);
    };

    pc.onconnectionstatechange = () => {
      this.callbacks.onConnectionStateChange(peerUserId, pc.connectionState);
    };

    this.peers.set(peerUserId, pc);
    return pc;
  }

  hasConnectedPeer(): boolean {
    for (const pc of this.peers.values()) {
      if (pc.connectionState === 'connected') return true;
    }
    return false;
  }

  async replaceVideoTrack(newTrack: MediaStreamTrack | null): Promise<void> {
    const tasks: Promise<void>[] = [];
    this.peers.forEach((pc) => {
      const videoSender = pc.getSenders().find((sender) => sender.track?.kind === 'video');
      if (videoSender) {
        tasks.push(videoSender.replaceTrack(newTrack));
      }
    });
    await Promise.allSettled(tasks);
  }

  async replaceAudioTrack(newTrack: MediaStreamTrack | null): Promise<void> {
    const tasks: Promise<void>[] = [];
    this.peers.forEach((pc) => {
      const audioSender = pc.getSenders().find((sender) => sender.track?.kind === 'audio');
      if (audioSender) {
        tasks.push(audioSender.replaceTrack(newTrack));
      }
    });
    await Promise.allSettled(tasks);
  }

  closePeer(peerUserId: string): void {
    const pc = this.peers.get(peerUserId);
    if (pc) {
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.onconnectionstatechange = null;
      pc.close();
      this.peers.delete(peerUserId);
    }
    this.remoteStreams.delete(peerUserId);
  }

  closeAll(): void {
    Array.from(this.peers.keys()).forEach((peerId) => this.closePeer(peerId));
  }
}
