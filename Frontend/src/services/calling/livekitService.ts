import {
  ConnectionState,
  DisconnectReason,
  Participant,
  RemoteParticipant,
  Room,
  RoomEvent,
  Track,
} from 'livekit-client';
import { normalizeMediaError } from '@/services/calling/callMediaService';
import { normalizeScreenShareError } from '@/services/calling/screenShareService';
import type { CallType, RemoteScreenShareInfo } from '@/types/calling';

export interface LiveKitRemoteParticipantSnapshot {
  identity: string;
  name: string;
  isMuted: boolean;
  isCameraOn: boolean;
  isScreenSharing: boolean;
  isSpeaking: boolean;
  stream: MediaStream | null;
}

export interface LiveKitRoomSnapshot {
  connectionState: ConnectionState;
  isRoomConnected: boolean;
  hasRemoteParticipants: boolean;
  localStream: MediaStream | null;
  isMuted: boolean;
  isCameraOn: boolean;
  isScreenSharing: boolean;
  screenStream: MediaStream | null;
  screenDisplaySurface?: string;
  hasScreenSystemAudio: boolean;
  remoteParticipants: LiveKitRemoteParticipantSnapshot[];
  remoteScreenShare: RemoteScreenShareInfo | null;
  disconnectReason?: DisconnectReason;
}

type SnapshotListener = (snapshot: LiveKitRoomSnapshot) => void;
type ScreenShareEndedListener = () => void;

const EMPTY_SNAPSHOT: LiveKitRoomSnapshot = {
  connectionState: ConnectionState.Disconnected,
  isRoomConnected: false,
  hasRemoteParticipants: false,
  localStream: null,
  isMuted: false,
  isCameraOn: false,
  isScreenSharing: false,
  screenStream: null,
  screenDisplaySurface: undefined,
  hasScreenSystemAudio: false,
  remoteParticipants: [],
  remoteScreenShare: null,
  disconnectReason: undefined,
};

function buildParticipantAVStream(participant: Participant): {
  avStream: MediaStream | null;
  isMuted: boolean;
  isCameraOn: boolean;
  isScreenSharing: boolean;
  screenStream: MediaStream | null;
  screenDisplaySurface?: string;
  hasScreenAudio: boolean;
} {
  const avTracks: MediaStreamTrack[] = [];
  const screenTracks: MediaStreamTrack[] = [];

  const micPub = participant.getTrackPublication(Track.Source.Microphone);
  const camPub = participant.getTrackPublication(Track.Source.Camera);
  const screenPub = participant.getTrackPublication(Track.Source.ScreenShare);
  const screenAudioPub = participant.getTrackPublication(Track.Source.ScreenShareAudio);

  if (micPub?.track?.mediaStreamTrack && !micPub.isMuted) {
    avTracks.push(micPub.track.mediaStreamTrack);
  }
  if (camPub?.track?.mediaStreamTrack && !camPub.isMuted) {
    avTracks.push(camPub.track.mediaStreamTrack);
  }

  if (screenPub?.track?.mediaStreamTrack && !screenPub.isMuted) {
    screenTracks.push(screenPub.track.mediaStreamTrack);
  }
  if (screenAudioPub?.track?.mediaStreamTrack && !screenAudioPub.isMuted) {
    screenTracks.push(screenAudioPub.track.mediaStreamTrack);
  }

  let screenDisplaySurface: string | undefined;
  const screenVideoTrack = screenTracks.find((t) => t.kind === 'video');
  if (screenVideoTrack && typeof screenVideoTrack.getSettings === 'function') {
    const settings = screenVideoTrack.getSettings() as MediaTrackSettings & {
      displaySurface?: string;
    };
    screenDisplaySurface = settings.displaySurface;
  }

  return {
    avStream: avTracks.length > 0 ? new MediaStream(avTracks) : null,
    isMuted: !micPub || micPub.isMuted || !micPub.track,
    isCameraOn: Boolean(camPub?.track && !camPub.isMuted),
    isScreenSharing: Boolean(screenPub?.track && !screenPub.isMuted),
    screenStream: screenTracks.length > 0 ? new MediaStream(screenTracks) : null,
    screenDisplaySurface,
    hasScreenAudio: screenTracks.some((t) => t.kind === 'audio'),
  };
}

/**
 * LiveKit Room Transport Service
 * ------------------------------
 * Replaces native RTCPeerConnection SDP/ICE transport with `livekit-client`.
 * Connects exclusively using backend-provided `livekit_url` and short-lived room tokens.
 */
class LiveKitRoomService {
  private room: Room | null = null;
  private snapshot: LiveKitRoomSnapshot = EMPTY_SNAPSHOT;
  private listeners = new Set<SnapshotListener>();
  private screenShareEndedListeners = new Set<ScreenShareEndedListener>();
  private activeSpeakers = new Set<string>();
  private lastDisconnectReason: DisconnectReason | undefined = undefined;
  private currentVideoDeviceId: string | undefined = undefined;

  subscribe(listener: SnapshotListener): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => {
      this.listeners.delete(listener);
    };
  }

  subscribeScreenShareEnded(listener: ScreenShareEndedListener): () => void {
    this.screenShareEndedListeners.add(listener);
    return () => {
      this.screenShareEndedListeners.delete(listener);
    };
  }

  getSnapshot(): LiveKitRoomSnapshot {
    return this.snapshot;
  }

  getRoom(): Room | null {
    return this.room;
  }

  async connect(
    livekitUrl: string,
    token: string,
    options: { callType: CallType; videoDeviceId?: string },
  ): Promise<void> {
    if (!livekitUrl || !token) {
      throw new Error('LiveKit URL and participant token are required.');
    }

    await this.disconnect();

    const room = new Room({
      adaptiveStream: true,
      dynacast: true,
      stopLocalTrackOnUnpublish: true,
    });

    this.room = room;
    this.lastDisconnectReason = undefined;
    this.activeSpeakers.clear();
    this.currentVideoDeviceId = options.videoDeviceId;

    this.attachRoomListeners(room);

    await room.connect(livekitUrl, token);
    this.syncSnapshot();

    // Enable microphone (required for both audio & video calls)
    try {
      await room.localParticipant.setMicrophoneEnabled(true);
    } catch (err) {
      const normalized = normalizeMediaError(err, options.callType);
      throw new Error(normalized.message);
    }

    // Enable camera for video calls (degrade gracefully to audio-only if camera hardware missing)
    if (options.callType === 'video') {
      try {
        await room.localParticipant.setCameraEnabled(
          true,
          this.currentVideoDeviceId ? { deviceId: this.currentVideoDeviceId } : undefined,
        );
      } catch (err) {
        const normalized = normalizeMediaError(err, 'video');
        if (normalized.code !== 'DEVICE_NOT_FOUND' && normalized.code !== 'OVERCONSTRAINED') {
          throw new Error(normalized.message);
        }
      }
    }

    this.syncSnapshot();
  }

  async disconnect(): Promise<void> {
    const existing = this.room;
    this.room = null;
    this.activeSpeakers.clear();
    this.lastDisconnectReason = undefined;

    if (existing) {
      existing.removeAllListeners();
      try {
        await existing.disconnect(true);
      } catch {
        // Ignore teardown errors during disconnect
      }
    }

    this.snapshot = EMPTY_SNAPSHOT;
    this.emitSnapshot();
  }

  async setMicrophoneEnabled(enabled: boolean): Promise<boolean> {
    if (!this.room) return false;
    await this.room.localParticipant.setMicrophoneEnabled(enabled);
    this.syncSnapshot();
    return !this.snapshot.isMuted;
  }

  async setCameraEnabled(enabled: boolean): Promise<boolean> {
    if (!this.room) return false;
    try {
      await this.room.localParticipant.setCameraEnabled(
        enabled,
        enabled && this.currentVideoDeviceId ? { deviceId: this.currentVideoDeviceId } : undefined,
      );
      this.syncSnapshot();
      return this.snapshot.isCameraOn;
    } catch (err) {
      const normalized = normalizeMediaError(err, 'video');
      throw new Error(normalized.message);
    }
  }

  async switchVideoInputDevice(deviceId: string): Promise<void> {
    if (!this.room || !deviceId) return;
    this.currentVideoDeviceId = deviceId;
    await this.room.switchActiveDevice('videoinput', deviceId);
    this.syncSnapshot();
  }

  async switchAudioOutputDevice(deviceId: string): Promise<void> {
    if (!this.room || !deviceId) return;
    try {
      await this.room.switchActiveDevice('audiooutput', deviceId);
    } catch {
      // Browser may rely on element.setSinkId fallback in CallParticipant/AudioCallScreen
    }
  }

  async setScreenShareEnabled(enabled: boolean): Promise<{
    active: boolean;
    stream: MediaStream | null;
    displaySurface?: string;
    hasAudio: boolean;
  }> {
    if (!this.room) {
      throw new Error('Cannot toggle screen sharing when not connected to a call room.');
    }

    if (!enabled) {
      await this.room.localParticipant.setScreenShareEnabled(false);
      this.syncSnapshot();
      return {
        active: false,
        stream: null,
        displaySurface: undefined,
        hasAudio: false,
      };
    }

    try {
      await this.room.localParticipant.setScreenShareEnabled(true, { audio: true });
    } catch (err) {
      const normalized = normalizeScreenShareError(err);
      if (normalized.kind === 'cancelled') {
        return {
          active: false,
          stream: null,
          displaySurface: undefined,
          hasAudio: false,
        };
      }
      // Retry video-only screen capture if system audio selection is rejected
      try {
        await this.room.localParticipant.setScreenShareEnabled(true, { audio: false });
      } catch (retryErr) {
        const retryNorm = normalizeScreenShareError(retryErr);
        if (retryNorm.kind === 'cancelled') {
          return {
            active: false,
            stream: null,
            displaySurface: undefined,
            hasAudio: false,
          };
        }
        const rawMsg = retryErr instanceof Error ? retryErr.message : '';
        if (/permission|insufficient|forbidden|not allowed to publish/i.test(rawMsg)) {
          throw new Error('Screen sharing is not permitted for your role or token in this call.');
        }
        throw new Error(retryNorm.message);
      }
    }

    this.syncSnapshot();
    return {
      active: this.snapshot.isScreenSharing,
      stream: this.snapshot.screenStream,
      displaySurface: this.snapshot.screenDisplaySurface,
      hasAudio: this.snapshot.hasScreenSystemAudio,
    };
  }

  private attachRoomListeners(room: Room): void {
    const sync = () => this.syncSnapshot();

    room.on(RoomEvent.ConnectionStateChanged, sync);
    room.on(RoomEvent.ParticipantConnected, sync);
    room.on(RoomEvent.ParticipantDisconnected, sync);
    room.on(RoomEvent.TrackSubscribed, sync);
    room.on(RoomEvent.TrackUnsubscribed, sync);
    room.on(RoomEvent.TrackPublished, sync);
    room.on(RoomEvent.TrackUnpublished, sync);
    room.on(RoomEvent.TrackMuted, sync);
    room.on(RoomEvent.TrackUnmuted, sync);
    room.on(RoomEvent.LocalTrackPublished, sync);
    room.on(RoomEvent.LocalTrackUnpublished, (publication) => {
      if (publication.source === Track.Source.ScreenShare) {
        this.screenShareEndedListeners.forEach((cb) => cb());
      }
      sync();
    });
    room.on(RoomEvent.ActiveSpeakersChanged, (speakers: Participant[]) => {
      this.activeSpeakers = new Set(speakers.map((s) => s.identity));
      sync();
    });
    room.on(RoomEvent.Disconnected, (reason?: DisconnectReason) => {
      this.lastDisconnectReason = reason;
      sync();
    });
  }

  private syncSnapshot(): void {
    const room = this.room;
    if (!room) {
      this.snapshot = EMPTY_SNAPSHOT;
      this.emitSnapshot();
      return;
    }

    const localMedia = buildParticipantAVStream(room.localParticipant);
    const remoteParticipants: LiveKitRemoteParticipantSnapshot[] = [];
    let remoteScreenShare: RemoteScreenShareInfo | null = null;

    room.remoteParticipants.forEach((remote: RemoteParticipant) => {
      const media = buildParticipantAVStream(remote);
      remoteParticipants.push({
        identity: remote.identity,
        name: remote.name || remote.identity,
        isMuted: media.isMuted,
        isCameraOn: media.isCameraOn,
        isScreenSharing: media.isScreenSharing,
        isSpeaking: this.activeSpeakers.has(remote.identity),
        stream: media.avStream,
      });

      if (!remoteScreenShare && media.isScreenSharing && media.screenStream) {
        remoteScreenShare = {
          presenterId: remote.identity,
          presenterName: remote.name || remote.identity,
          stream: media.screenStream,
        };
      }
    });

    this.snapshot = {
      connectionState: room.state,
      isRoomConnected: room.state === ConnectionState.Connected,
      hasRemoteParticipants: remoteParticipants.length > 0,
      localStream: localMedia.avStream,
      isMuted: localMedia.isMuted,
      isCameraOn: localMedia.isCameraOn,
      isScreenSharing: localMedia.isScreenSharing,
      screenStream: localMedia.screenStream,
      screenDisplaySurface: localMedia.screenDisplaySurface,
      hasScreenSystemAudio: localMedia.hasScreenAudio,
      remoteParticipants,
      remoteScreenShare,
      disconnectReason: this.lastDisconnectReason,
    };

    this.emitSnapshot();
  }

  private emitSnapshot(): void {
    this.listeners.forEach((cb) => cb(this.snapshot));
  }
}

export const livekitService = new LiveKitRoomService();
