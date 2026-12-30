import {
  ConnectionState,
  DisconnectReason,
  Participant,
  RemoteParticipant,
  Room,
  RoomEvent,
  Track,
} from 'livekit-client';
import {
  CAMERA_UNAVAILABLE_FALLBACK_MESSAGE,
  normalizeMediaError,
  stopMediaStreamTracks,
} from '@/services/calling/callMediaService';
import {
  normalizeScreenShareError,
  isLiveKitScreenSharePublishDenied,
  type ScreenShareCaptureResult,
} from '@/services/calling/screenShareService';
import { logCallDiagnostic } from '@/services/calling/callDiagnostics';
import type { CallType, RemoteScreenShareInfo } from '@/types/calling';

export class StaleCallSessionError extends Error {
  readonly isAborted = true;

  constructor(message = 'Call session was replaced or ended before LiveKit connection completed.') {
    super(message);
    this.name = 'StaleCallSessionError';
  }
}

export interface LiveKitRemoteParticipantSnapshot {
  identity: string;
  name?: string;
  metadata?: string;
  isMuted: boolean;
  isCameraOn: boolean;
  isScreenSharing: boolean;
  isSpeaking: boolean;
  stream: MediaStream | null;
  videoStream: MediaStream | null;
  audioStream: MediaStream | null;
}

export interface LiveKitRoomSnapshot {
  connectionState: ConnectionState;
  isRoomConnected: boolean;
  hasRemoteParticipants: boolean;
  localStream: MediaStream | null;
  localVideoStream: MediaStream | null;
  localAudioStream: MediaStream | null;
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

export const SCREEN_SHARE_OCCUPIED_MESSAGE =
  'Another participant is already sharing their screen.';

type SnapshotListener = (snapshot: LiveKitRoomSnapshot) => void;
type ScreenShareEndedListener = () => void;

interface CachedMediaStream {
  trackIdsKey: string;
  stream: MediaStream;
}

const EMPTY_SNAPSHOT: LiveKitRoomSnapshot = {
  connectionState: ConnectionState.Disconnected,
  isRoomConnected: false,
  hasRemoteParticipants: false,
  localStream: null,
  localVideoStream: null,
  localAudioStream: null,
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

function getStableMediaStream(
  cache: Map<string, CachedMediaStream>,
  cacheKey: string,
  tracks: MediaStreamTrack[],
): MediaStream | null {
  if (tracks.length === 0) {
    cache.delete(cacheKey);
    return null;
  }

  const trackIdsKey = tracks
    .map((t) => `${t.kind}:${t.id}`)
    .sort()
    .join('|');
  const existing = cache.get(cacheKey);
  if (existing && existing.trackIdsKey === trackIdsKey) {
    return existing.stream;
  }

  const nextStream = new MediaStream(tracks);
  cache.set(cacheKey, { trackIdsKey, stream: nextStream });
  return nextStream;
}

/**
 * Derives microphone muted state from a LiveKit `Track.Source.Microphone` publication.
 *
 * - For the **local** participant, stays conservative: `!micPub || micPub.isMuted || !micPub.track`
 *   so we never claim the local mic is live without an active local track.
 * - For **remote** participants, prefers the authoritative publication `micPub.isMuted` flag
 *   when boolean so an unsubscribed or temporarily missing local `track` is NOT falsely
 *   reported as the remote user muting their microphone.
 */
export function resolveMicrophoneMutedState(
  micPub: { isMuted?: boolean; track?: unknown } | null | undefined,
  options: { isLocal: boolean },
): boolean {
  if (!micPub) {
    return true;
  }
  if (options.isLocal) {
    return Boolean(micPub.isMuted || !micPub.track);
  }
  if (typeof micPub.isMuted === 'boolean') {
    return micPub.isMuted;
  }
  return !micPub.track;
}

function buildParticipantAVState(
  participant: Participant,
  cacheKey: string,
  avStreamCache: Map<string, CachedMediaStream>,
  screenStreamCache: Map<string, CachedMediaStream>,
  isLocal: boolean,
): {
  avStream: MediaStream | null;
  videoStream: MediaStream | null;
  audioStream: MediaStream | null;
  isMuted: boolean;
  isCameraOn: boolean;
  isScreenSharing: boolean;
  screenStream: MediaStream | null;
  screenDisplaySurface?: string;
  hasScreenAudio: boolean;
} {
  const audioTracks: MediaStreamTrack[] = [];
  const videoTracks: MediaStreamTrack[] = [];
  const screenTracks: MediaStreamTrack[] = [];

  const micPub = participant.getTrackPublication(Track.Source.Microphone);
  const camPub = participant.getTrackPublication(Track.Source.Camera);
  const screenPub = participant.getTrackPublication(Track.Source.ScreenShare);
  const screenAudioPub = participant.getTrackPublication(Track.Source.ScreenShareAudio);

  if (micPub?.track?.mediaStreamTrack && !micPub.isMuted) {
    audioTracks.push(micPub.track.mediaStreamTrack);
  }
  if (camPub?.track?.mediaStreamTrack && !camPub.isMuted) {
    videoTracks.push(camPub.track.mediaStreamTrack);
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

  const videoStream = getStableMediaStream(avStreamCache, `${cacheKey}:video`, videoTracks);
  const audioStream = getStableMediaStream(avStreamCache, `${cacheKey}:audio`, audioTracks);

  return {
    avStream: getStableMediaStream(avStreamCache, cacheKey, [...audioTracks, ...videoTracks]),
    videoStream,
    audioStream,
    isMuted: resolveMicrophoneMutedState(micPub, { isLocal }),
    isCameraOn: Boolean(camPub?.track && !camPub.isMuted),
    isScreenSharing: Boolean(screenPub?.track && !screenPub.isMuted),
    screenStream: getStableMediaStream(screenStreamCache, `${cacheKey}:screen`, screenTracks),
    screenDisplaySurface,
    hasScreenAudio: screenTracks.some((t) => t.kind === 'audio'),
  };
}

/**
 * LiveKit Room Transport Service
 * ------------------------------
 * Connects exclusively using backend-provided `livekit_url` and short-lived room tokens.
 * Disables AdaptiveStream background pausing and stabilizes MediaStream object references
 * across snapshots so minimizing Chrome, switching tabs, and active-speaker updates do not
 * reset `<video>` / `<audio>` decoders or prematurely drop active calls.
 */
function stopRoomLocalTracks(room: Room | null | undefined): void {
  if (!room?.localParticipant) return;
  try {
    room.localParticipant.trackPublications.forEach((pub) => {
      try {
        pub.track?.stop();
      } catch {
        // Ignore individual track stop failures
      }
      if (pub.track?.mediaStreamTrack) {
        try {
          pub.track.mediaStreamTrack.stop();
        } catch {
          // Ignore MediaStreamTrack stop failures
        }
      }
    });
  } catch {
    // Ignore track iteration errors on partially initialized rooms
  }
}

class LiveKitRoomService {
  private room: Room | null = null;
  private sessionGeneration = 0;
  private snapshot: LiveKitRoomSnapshot = EMPTY_SNAPSHOT;
  private listeners = new Set<SnapshotListener>();
  private screenShareEndedListeners = new Set<ScreenShareEndedListener>();
  private activeSpeakers = new Set<string>();
  private lastDisconnectReason: DisconnectReason | undefined = undefined;
  private currentVideoDeviceId: string | undefined = undefined;
  private currentAudioInputDeviceId: string | undefined = undefined;
  private avStreamCache = new Map<string, CachedMediaStream>();
  private screenStreamCache = new Map<string, CachedMediaStream>();
  private micDesiredIntent: boolean | null = null;
  private micInFlightIntent: boolean | null = null;
  private micToggleQueuePromise: Promise<boolean> | null = null;
  private micToggleRoom: Room | null = null;
  private camDesiredIntent: boolean | null = null;
  private camInFlightIntent: boolean | null = null;
  private camToggleQueuePromise: Promise<boolean> | null = null;
  private camToggleRoom: Room | null = null;
  private screenShareRequestInFlight = false;
  private observedEndedTracks = new WeakSet<MediaStreamTrack>();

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

  getSessionGeneration(): number {
    return this.sessionGeneration;
  }

  private async teardownObsoleteRoom(room: Room | null | undefined): Promise<void> {
    if (!room) return;
    room.removeAllListeners();
    stopRoomLocalTracks(room);
    try {
      await room.disconnect(true);
    } catch {
      // Ignore disconnect errors on obsolete rooms
    }
  }

  /**
   * Races an async media/LiveKit operation against the attempt abort signal and
   * tears down any late-acquired local tracks or room if the attempt was already cancelled.
   */
  private async raceWithAbort<T>(
    promise: Promise<T>,
    abortPromise: Promise<never>,
    room: Room,
    isCurrentAttempt: () => boolean,
  ): Promise<T> {
    promise.then(
      () => {
        if (!isCurrentAttempt()) {
          void this.teardownObsoleteRoom(room);
        }
      },
      () => {
        // Late rejection after cancellation is intentionally ignored
      },
    );
    return Promise.race([promise, abortPromise]);
  }

  getDesiredMicEnabled(): boolean {
    if (this.micDesiredIntent !== null) return this.micDesiredIntent;
    if (this.micInFlightIntent !== null) return this.micInFlightIntent;
    return !this.snapshot.isMuted;
  }

  getDesiredCameraEnabled(): boolean {
    if (this.camDesiredIntent !== null) return this.camDesiredIntent;
    if (this.camInFlightIntent !== null) return this.camInFlightIntent;
    return this.snapshot.isCameraOn;
  }

  getActiveRemoteScreenShare(): RemoteScreenShareInfo | null {
    const room = this.room;
    if (!room || typeof room.remoteParticipants?.forEach !== 'function') return null;

    let occupied: RemoteScreenShareInfo | null = null;
    room.remoteParticipants.forEach((remote: RemoteParticipant) => {
      if (occupied) return;
      const screenPub = remote.getTrackPublication?.(Track.Source.ScreenShare);
      if (screenPub?.track && !screenPub.isMuted) {
        const cleanRemoteName =
          remote.name && remote.name.trim() && remote.name.trim() !== remote.identity
            ? remote.name.trim()
            : undefined;
        const cachedScreen =
          this.screenStreamCache.get(`remote:${remote.identity}:screen`)?.stream ||
          new MediaStream(
            screenPub.track.mediaStreamTrack ? [screenPub.track.mediaStreamTrack] : [],
          );
        occupied = {
          presenterId: remote.identity,
          presenterName: cleanRemoteName || remote.identity,
          stream: cachedScreen,
        };
      }
    });

    return occupied;
  }

  private resetMediaControlQueues(): void {
    this.micDesiredIntent = null;
    this.micInFlightIntent = null;
    this.micToggleQueuePromise = null;
    this.micToggleRoom = null;
    this.camDesiredIntent = null;
    this.camInFlightIntent = null;
    this.camToggleQueuePromise = null;
    this.camToggleRoom = null;
    this.screenShareRequestInFlight = false;
  }

  async connect(
    livekitUrl: string,
    token: string,
    options: {
      callType: CallType;
      callId?: string | number;
      audioDeviceId?: string;
      videoDeviceId?: string;
      initialMicEnabled?: boolean;
      initialCameraEnabled?: boolean;
      signal?: AbortSignal;
    },
  ): Promise<{ mediaWarnings: string[]; cameraUnavailableMessage: string | null }> {
    if (!livekitUrl || !token) {
      throw new Error('LiveKit URL and participant token are required.');
    }

    if (options.signal?.aborted) {
      throw new StaleCallSessionError();
    }

    const connectGeneration = ++this.sessionGeneration;
    await this.teardownCurrentRoomOnly(false);

    if (options.signal?.aborted || this.sessionGeneration !== connectGeneration) {
      throw new StaleCallSessionError();
    }

    // adaptiveStream defaults to pauseVideoInBackground=true and requires track.attach(),
    // so disabling it keeps srcObject streams active across tab switches and Chrome minimize.
    const room = new Room({
      adaptiveStream: false,
      dynacast: false,
      stopLocalTrackOnUnpublish: true,
      disconnectOnPageLeave: true,
    });

    this.room = room;
    this.lastDisconnectReason = undefined;
    this.activeSpeakers.clear();
    this.resetMediaControlQueues();
    this.currentAudioInputDeviceId = options.audioDeviceId;
    this.currentVideoDeviceId = options.videoDeviceId;

    const isCurrentAttempt = (): boolean =>
      !options.signal?.aborted &&
      this.room === room &&
      this.sessionGeneration === connectGeneration;

    let rejectPendingConnect: ((err: Error) => void) | null = null;
    const abortDuringConnectPromise = new Promise<never>((_resolve, reject) => {
      rejectPendingConnect = reject;
    });
    // Prevent unhandled rejection if race settles normally before abort
    abortDuringConnectPromise.catch(() => { });

    const onAbort = () => {
      if (this.room === room && this.sessionGeneration === connectGeneration) {
        this.sessionGeneration += 1;
        this.room = null;
        void this.teardownObsoleteRoom(room);
        this.snapshot = {
          ...EMPTY_SNAPSHOT,
          disconnectReason: DisconnectReason.CLIENT_INITIATED,
        };
        this.emitSnapshot();
      }
      rejectPendingConnect?.(new StaleCallSessionError());
    };
    options.signal?.addEventListener('abort', onAbort, { once: true });

    this.attachRoomListeners(room, connectGeneration);

    try {
      logCallDiagnostic({
        callId: options.callId,
        side: 'system',
        event: 'LiveKit connection started',
        detail: { callType: options.callType, generation: connectGeneration },
      });

      const connectPromise = room.connect(livekitUrl, token, {
        autoSubscribe: true,
        maxRetries: 3,
      });
      connectPromise.catch(() => { });

      await Promise.race([connectPromise, abortDuringConnectPromise]);

      if (!isCurrentAttempt()) {
        await this.teardownObsoleteRoom(room);
        throw new StaleCallSessionError();
      }

      this.syncSnapshot();

      const mediaWarnings: string[] = [];
      let cameraUnavailableMessage: string | null = null;

      // Enable microphone unless explicitly preserved muted (e.g. during recovery of a muted call)
      if (options.initialMicEnabled !== false) {
        try {
          await this.raceWithAbort(
            room.localParticipant.setMicrophoneEnabled(true),
            abortDuringConnectPromise,
            room,
            isCurrentAttempt,
          );
          if (!isCurrentAttempt()) {
            await this.teardownObsoleteRoom(room);
            throw new StaleCallSessionError();
          }
          logCallDiagnostic({
            callId: options.callId,
            side: 'system',
            event: 'Local audio publication succeeded',
          });
        } catch (err) {
          if (err instanceof StaleCallSessionError) {
            throw err;
          }
          if (!isCurrentAttempt()) {
            await this.teardownObsoleteRoom(room);
            throw new StaleCallSessionError();
          }
          const normalized = normalizeMediaError(err, 'audio');
          if (normalized.code === 'DEVICE_NOT_FOUND') {
            mediaWarnings.push('No microphone found — joined in listen-only mode.');
          } else {
            await this.teardownObsoleteRoom(room);
            if (this.room === room) {
              this.room = null;
              this.snapshot = EMPTY_SNAPSHOT;
              this.emitSnapshot();
            }
            throw new Error(normalized.message);
          }
        }
      }

      // Enable camera for video calls: ANY camera failure degrades gracefully to audio-only
      // instead of terminating the connected call.
      if (options.callType === 'video' && options.initialCameraEnabled !== false) {
        try {
          await this.raceWithAbort(
            room.localParticipant.setCameraEnabled(
              true,
              this.currentVideoDeviceId ? { deviceId: this.currentVideoDeviceId } : undefined,
            ),
            abortDuringConnectPromise,
            room,
            isCurrentAttempt,
          );
          if (!isCurrentAttempt()) {
            await this.teardownObsoleteRoom(room);
            throw new StaleCallSessionError();
          }
          logCallDiagnostic({
            callId: options.callId,
            side: 'system',
            event: 'Local video publication succeeded',
          });
        } catch (err) {
          if (err instanceof StaleCallSessionError) {
            throw err;
          }
          if (!isCurrentAttempt()) {
            await this.teardownObsoleteRoom(room);
            throw new StaleCallSessionError();
          }
          const normalized = normalizeMediaError(err, 'video');
          cameraUnavailableMessage = CAMERA_UNAVAILABLE_FALLBACK_MESSAGE;
          mediaWarnings.push(cameraUnavailableMessage);
          logCallDiagnostic({
            callId: options.callId,
            side: 'system',
            event: 'Camera fallback',
            detail: { cameraErrorCode: normalized.code },
          });
        }
      }

      if (!isCurrentAttempt()) {
        await this.teardownObsoleteRoom(room);
        throw new StaleCallSessionError();
      }

      this.syncSnapshot();
      return { mediaWarnings, cameraUnavailableMessage };
    } finally {
      options.signal?.removeEventListener('abort', onAbort);
    }
  }

  private async teardownCurrentRoomOnly(emitDisconnected: boolean): Promise<void> {
    const existing = this.room;
    this.room = null;
    this.activeSpeakers.clear();
    this.resetMediaControlQueues();
    this.avStreamCache.clear();
    this.screenStreamCache.clear();

    if (existing) {
      await this.teardownObsoleteRoom(existing);
      logCallDiagnostic({
        side: 'system',
        event: 'LiveKit client-initiated disconnect completed',
      });
    }

    this.lastDisconnectReason = DisconnectReason.CLIENT_INITIATED;
    stopMediaStreamTracks(this.snapshot.localStream);
    stopMediaStreamTracks(this.snapshot.localVideoStream);
    stopMediaStreamTracks(this.snapshot.localAudioStream);
    stopMediaStreamTracks(this.snapshot.screenStream);
    this.snapshot = {
      ...EMPTY_SNAPSHOT,
      disconnectReason: DisconnectReason.CLIENT_INITIATED,
    };
    if (emitDisconnected) {
      this.emitSnapshot();
    }
  }

  async resumePlaybackAndSync(): Promise<void> {
    const room = this.room;
    if (!room) return;
    try {
      if (!room.canPlaybackAudio) {
        await room.startAudio();
      }
    } catch {
      // Browser may require user gesture if autoplay blocked
    }
    try {
      if (!room.canPlaybackVideo) {
        await room.startVideo();
      }
    } catch {
      // Ignore video playback resume errors
    }
    this.syncSnapshot();
  }

  async disconnect(): Promise<void> {
    this.sessionGeneration += 1;
    await this.teardownCurrentRoomOnly(true);
  }

  async setMicrophoneEnabled(enabled: boolean): Promise<boolean> {
    const targetRoom = this.room;
    if (!targetRoom) return false;

    this.micDesiredIntent = enabled;
    if (this.micToggleQueuePromise && this.micToggleRoom === targetRoom) {
      return this.micToggleQueuePromise;
    }

    this.micToggleRoom = targetRoom;
    const run = (async (): Promise<boolean> => {
      try {
        while (this.micDesiredIntent !== null) {
          const nextEnabled = this.micDesiredIntent;
          this.micDesiredIntent = null;
          this.micInFlightIntent = nextEnabled;
          if (this.room !== targetRoom) return false;

          if (nextEnabled && this.currentAudioInputDeviceId) {
            await targetRoom.localParticipant.setMicrophoneEnabled(nextEnabled, {
              deviceId: this.currentAudioInputDeviceId,
            });
          } else {
            await targetRoom.localParticipant.setMicrophoneEnabled(nextEnabled);
          }

          if (this.room === targetRoom) {
            this.syncSnapshot();
          }
        }
        return this.room === targetRoom ? !this.snapshot.isMuted : false;
      } catch (err) {
        this.micDesiredIntent = null;
        this.micInFlightIntent = null;
        if (this.room === targetRoom) {
          this.syncSnapshot();
        }
        const normalized = normalizeMediaError(err, 'audio');
        throw new Error(normalized.message);
      } finally {
        this.micInFlightIntent = null;
        if (this.micToggleQueuePromise === run) {
          this.micToggleQueuePromise = null;
          this.micToggleRoom = null;
        }
      }
    })();

    this.micToggleQueuePromise = run;
    return run;
  }

  async setCameraEnabled(enabled: boolean): Promise<boolean> {
    const targetRoom = this.room;
    if (!targetRoom) return false;

    this.camDesiredIntent = enabled;
    if (this.camToggleQueuePromise && this.camToggleRoom === targetRoom) {
      return this.camToggleQueuePromise;
    }

    this.camToggleRoom = targetRoom;
    const run = (async (): Promise<boolean> => {
      try {
        while (this.camDesiredIntent !== null) {
          const nextEnabled = this.camDesiredIntent;
          this.camDesiredIntent = null;
          this.camInFlightIntent = nextEnabled;
          if (this.room !== targetRoom) return false;

          await targetRoom.localParticipant.setCameraEnabled(
            nextEnabled,
            nextEnabled && this.currentVideoDeviceId ? { deviceId: this.currentVideoDeviceId } : undefined,
          );
          if (this.room === targetRoom) {
            this.syncSnapshot();
          }
        }
        return this.room === targetRoom ? this.snapshot.isCameraOn : false;
      } catch (err) {
        this.camDesiredIntent = null;
        this.camInFlightIntent = null;
        if (this.room === targetRoom) {
          this.syncSnapshot();
        }
        const normalized = normalizeMediaError(err, 'video');
        logCallDiagnostic({
          side: 'system',
          event: 'Camera toggle failed',
          detail: { cameraErrorCode: normalized.code, enabled },
        });
        throw new Error(CAMERA_UNAVAILABLE_FALLBACK_MESSAGE);
      } finally {
        this.camInFlightIntent = null;
        if (this.camToggleQueuePromise === run) {
          this.camToggleQueuePromise = null;
          this.camToggleRoom = null;
        }
      }
    })();

    this.camToggleQueuePromise = run;
    return run;
  }

  async switchAudioInputDevice(deviceId: string): Promise<void> {
    const targetRoom = this.room;
    if (!targetRoom || !deviceId) return;
    const wasMuted = this.snapshot.isMuted;
    const previousDeviceId = this.currentAudioInputDeviceId;

    try {
      await targetRoom.switchActiveDevice('audioinput', deviceId);
      if (this.room !== targetRoom) return;
      this.currentAudioInputDeviceId = deviceId;
      // Preserve explicit mute state if browser/SDK re-enabled mic during input switch
      if (wasMuted) {
        const micPub = targetRoom.localParticipant.getTrackPublication(Track.Source.Microphone);
        if (micPub && !micPub.isMuted) {
          await targetRoom.localParticipant.setMicrophoneEnabled(false).catch(() => { });
        }
      }
      this.syncSnapshot();
    } catch (err) {
      this.currentAudioInputDeviceId = previousDeviceId;
      if (this.room === targetRoom) {
        this.syncSnapshot();
      }
      const normalized = normalizeMediaError(err, 'audio');
      throw new Error(normalized.message);
    }
  }

  async switchVideoInputDevice(deviceId: string): Promise<void> {
    const targetRoom = this.room;
    if (!targetRoom || !deviceId) return;
    const previousDeviceId = this.currentVideoDeviceId;

    try {
      await targetRoom.switchActiveDevice('videoinput', deviceId);
      if (this.room !== targetRoom) return;
      this.currentVideoDeviceId = deviceId;
      this.syncSnapshot();
    } catch (err) {
      this.currentVideoDeviceId = previousDeviceId;
      if (this.room === targetRoom) {
        this.syncSnapshot();
      }
      const normalized = normalizeMediaError(err, 'video');
      throw new Error(normalized.message);
    }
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
    cancelled?: boolean;
    stream: MediaStream | null;
    displaySurface?: string;
    hasAudio: boolean;
  }> {
    const targetRoom = this.room;
    if (!targetRoom) {
      throw new Error('Cannot toggle screen sharing when not connected to a call room.');
    }

    if (!enabled) {
      await targetRoom.localParticipant.setScreenShareEnabled(false);
      // Also unpublish any manually published screen-share tracks (publishCapturedScreenShare)
      const publicationsToUnpublish: Array<MediaStreamTrack | undefined> = [];
      targetRoom.localParticipant.trackPublications?.forEach((pub) => {
        if (
          pub.source === Track.Source.ScreenShare ||
          pub.source === Track.Source.ScreenShareAudio
        ) {
          publicationsToUnpublish.push(pub.track?.mediaStreamTrack);
          try {
            pub.track?.stop();
          } catch {
            // ignore track stop failure
          }
          try {
            pub.track?.mediaStreamTrack?.stop();
          } catch {
            // ignore mediaStreamTrack stop failure
          }
        }
      });
      if (typeof targetRoom.localParticipant.unpublishTrack === 'function') {
        for (const mediaTrack of publicationsToUnpublish) {
          if (mediaTrack) {
            await targetRoom.localParticipant.unpublishTrack(mediaTrack, true).catch(() => { });
          }
        }
      }
      if (this.room === targetRoom) {
        this.syncSnapshot();
      }
      return {
        active: false,
        cancelled: false,
        stream: null,
        displaySurface: undefined,
        hasAudio: false,
      };
    }

    const cancelledResult = {
      active: false,
      cancelled: true,
      stream: null,
      displaySurface: undefined,
      hasAudio: false,
    };

    const existingRemoteShare = this.getActiveRemoteScreenShare();
    if (existingRemoteShare) {
      const occupiedErr = new Error(SCREEN_SHARE_OCCUPIED_MESSAGE) as Error & {
        code?: string;
        presenterName?: string;
      };
      occupiedErr.code = 'SCREEN_SHARE_OCCUPIED';
      occupiedErr.presenterName = existingRemoteShare.presenterName;
      throw occupiedErr;
    }

    if (this.screenShareRequestInFlight) {
      return this.snapshot.isScreenSharing
        ? {
            active: true,
            cancelled: false,
            stream: this.snapshot.screenStream,
            displaySurface: this.snapshot.screenDisplaySurface,
            hasAudio: this.snapshot.hasScreenSystemAudio,
          }
        : cancelledResult;
    }

    this.screenShareRequestInFlight = true;
    try {
      try {
        await targetRoom.localParticipant.setScreenShareEnabled(true, { audio: true });
      } catch (err) {
        if (this.room !== targetRoom) {
          try {
            await targetRoom.localParticipant.setScreenShareEnabled(false);
          } catch {
            // ignore cleanup failure on stale room
          }
          return cancelledResult;
        }

        if (isLiveKitScreenSharePublishDenied(err)) {
          throw new Error('Screen sharing is not permitted for your role or token in this call.');
        }

        const normalized = normalizeScreenShareError(err);
        if (normalized.kind === 'cancelled') {
          return cancelledResult;
        }
        if (normalized.kind === 'permission_denied') {
          throw new Error(normalized.message);
        }

        // Retry video-only screen capture only for non-cancellation, non-policy audio-capture failures
        try {
          await targetRoom.localParticipant.setScreenShareEnabled(true, { audio: false });
        } catch (retryErr) {
          if (this.room !== targetRoom) {
            try {
              await targetRoom.localParticipant.setScreenShareEnabled(false);
            } catch {
              // ignore cleanup failure on stale room
            }
            return cancelledResult;
          }

          if (isLiveKitScreenSharePublishDenied(retryErr)) {
            throw new Error('Screen sharing is not permitted for your role or token in this call.');
          }

          const retryNorm = normalizeScreenShareError(retryErr);
          if (retryNorm.kind === 'cancelled') {
            return cancelledResult;
          }
          throw new Error(retryNorm.message);
        }
      }

      // If the call ended or room detached while the browser picker was open,
      // immediately unpublish and stop the newly acquired capture tracks.
      if (this.room !== targetRoom) {
        try {
          await targetRoom.localParticipant.setScreenShareEnabled(false);
        } catch {
          // ignore cleanup error on detached room
        }
        return cancelledResult;
      }

      // Close race window where another participant started sharing while picker was open
      const concurrentRemoteShare = this.getActiveRemoteScreenShare();
      if (concurrentRemoteShare) {
        try {
          await targetRoom.localParticipant.setScreenShareEnabled(false);
        } catch {
          // ignore cleanup failure on occupied screen share
        }
        this.syncSnapshot();
        const occupiedErr = new Error(SCREEN_SHARE_OCCUPIED_MESSAGE) as Error & {
          code?: string;
          presenterName?: string;
        };
        occupiedErr.code = 'SCREEN_SHARE_OCCUPIED';
        occupiedErr.presenterName = concurrentRemoteShare.presenterName;
        throw occupiedErr;
      }

      this.syncSnapshot();
      return {
        active: this.snapshot.isScreenSharing,
        cancelled: false,
        stream: this.snapshot.screenStream,
        displaySurface: this.snapshot.screenDisplaySurface,
        hasAudio: this.snapshot.hasScreenSystemAudio,
      };
    } finally {
      this.screenShareRequestInFlight = false;
    }
  }

  /**
   * Publishes a previously captured screen-share MediaStream (obtained via `captureScreenStream()`)
   * ONLY AFTER the backend `/calls/{call_id}/screen-share/start` presenter lock has succeeded.
   * Stops all captured tracks if publishing fails or another participant took over before publish.
   */
  async publishCapturedScreenShare(capture: ScreenShareCaptureResult): Promise<{
    active: boolean;
    stream: MediaStream | null;
    displaySurface?: string;
    hasAudio: boolean;
  }> {
    const targetRoom = this.room;
    if (!targetRoom) {
      stopMediaStreamTracks(capture.stream);
      throw new StaleCallSessionError('Cannot publish screen share when not connected to a call room.');
    }

    const existingRemoteShare = this.getActiveRemoteScreenShare();
    if (existingRemoteShare) {
      stopMediaStreamTracks(capture.stream);
      const occupiedErr = new Error(SCREEN_SHARE_OCCUPIED_MESSAGE) as Error & {
        code?: string;
        presenterName?: string;
      };
      occupiedErr.code = 'SCREEN_SHARE_OCCUPIED';
      occupiedErr.presenterName = existingRemoteShare.presenterName;
      throw occupiedErr;
    }

    const videoTrack = capture.stream.getVideoTracks()[0];
    const audioTrack = capture.stream.getAudioTracks()[0];
    if (!videoTrack || videoTrack.readyState === 'ended') {
      stopMediaStreamTracks(capture.stream);
      throw new Error('Screen share track is no longer active.');
    }

    this.screenShareRequestInFlight = true;
    let publishedVideo = false;
    let publishedAudio = false;

    try {
      if (typeof targetRoom.localParticipant.publishTrack !== 'function') {
        await targetRoom.localParticipant.setScreenShareEnabled(true, {
          audio: capture.hasAudio,
        });
      } else {
        await targetRoom.localParticipant.publishTrack(videoTrack, {
          name: 'screen-share',
          source: Track.Source.ScreenShare,
        });
        publishedVideo = true;

        if (audioTrack && audioTrack.readyState !== 'ended') {
          try {
            await targetRoom.localParticipant.publishTrack(audioTrack, {
              name: 'screen-share-audio',
              source: Track.Source.ScreenShareAudio,
            });
            publishedAudio = true;
          } catch {
            try {
              audioTrack.stop();
            } catch {
              // ignore audio track stop error
            }
          }
        }
      }

      if (this.room !== targetRoom) {
        if (publishedVideo && typeof targetRoom.localParticipant.unpublishTrack === 'function') {
          await targetRoom.localParticipant.unpublishTrack(videoTrack, true).catch(() => { });
        }
        if (publishedAudio && audioTrack && typeof targetRoom.localParticipant.unpublishTrack === 'function') {
          await targetRoom.localParticipant.unpublishTrack(audioTrack, true).catch(() => { });
        }
        stopMediaStreamTracks(capture.stream);
        throw new StaleCallSessionError('Call room changed while publishing screen share.');
      }

      const concurrentRemoteShare = this.getActiveRemoteScreenShare();
      if (concurrentRemoteShare) {
        if (typeof targetRoom.localParticipant.unpublishTrack === 'function') {
          if (publishedVideo) {
            await targetRoom.localParticipant.unpublishTrack(videoTrack, true).catch(() => { });
          }
          if (publishedAudio && audioTrack) {
            await targetRoom.localParticipant.unpublishTrack(audioTrack, true).catch(() => { });
          }
        }
        await targetRoom.localParticipant.setScreenShareEnabled(false).catch(() => { });
        stopMediaStreamTracks(capture.stream);
        this.syncSnapshot();
        const occupiedErr = new Error(SCREEN_SHARE_OCCUPIED_MESSAGE) as Error & {
          code?: string;
          presenterName?: string;
        };
        occupiedErr.code = 'SCREEN_SHARE_OCCUPIED';
        occupiedErr.presenterName = concurrentRemoteShare.presenterName;
        throw occupiedErr;
      }

      this.syncSnapshot();
      return {
        active: this.snapshot.isScreenSharing || publishedVideo,
        stream: this.snapshot.screenStream ?? capture.stream,
        displaySurface: this.snapshot.screenDisplaySurface ?? capture.displaySurface,
        hasAudio: this.snapshot.hasScreenSystemAudio || publishedAudio,
      };
    } catch (err) {
      if (publishedVideo && typeof targetRoom.localParticipant.unpublishTrack === 'function') {
        await targetRoom.localParticipant.unpublishTrack(videoTrack, true).catch(() => { });
      }
      if (publishedAudio && audioTrack && typeof targetRoom.localParticipant.unpublishTrack === 'function') {
        await targetRoom.localParticipant.unpublishTrack(audioTrack, true).catch(() => { });
      }
      stopMediaStreamTracks(capture.stream);
      if (this.room === targetRoom) {
        this.syncSnapshot();
      }
      throw err;
    } finally {
      this.screenShareRequestInFlight = false;
    }
  }

  private attachRoomListeners(room: Room, connectGeneration: number): void {
    const sync = () => {
      if (this.room !== room || this.sessionGeneration !== connectGeneration) return;
      this.syncSnapshot();
    };

    room.on(RoomEvent.ConnectionStateChanged, (state) => {
      if (this.room !== room || this.sessionGeneration !== connectGeneration) return;
      logCallDiagnostic({
        side: 'system',
        event: 'LiveKit ConnectionStateChanged',
        nextState: state,
      });
      sync();
    });
    room.on(RoomEvent.Reconnecting, () => {
      if (this.room !== room || this.sessionGeneration !== connectGeneration) return;
      logCallDiagnostic({
        side: 'system',
        event: 'LiveKit Reconnecting',
      });
      sync();
    });
    room.on(RoomEvent.Reconnected, () => {
      if (this.room !== room || this.sessionGeneration !== connectGeneration) return;
      logCallDiagnostic({
        side: 'system',
        event: 'LiveKit Reconnected',
      });
      sync();
    });
    room.on(RoomEvent.SignalReconnecting, () => {
      if (this.room !== room || this.sessionGeneration !== connectGeneration) return;
      logCallDiagnostic({
        side: 'system',
        event: 'LiveKit SignalReconnecting',
      });
      sync();
    });
    room.on(RoomEvent.ParticipantConnected, (remote) => {
      if (this.room !== room || this.sessionGeneration !== connectGeneration) return;
      logCallDiagnostic({
        side: 'system',
        event: 'LiveKit ParticipantConnected',
        detail: { remoteCount: room.remoteParticipants.size, remoteId: remote.identity },
      });
      sync();
    });
    room.on(RoomEvent.ParticipantDisconnected, (remote) => {
      if (this.room !== room || this.sessionGeneration !== connectGeneration) return;
      logCallDiagnostic({
        side: 'system',
        event: 'LiveKit ParticipantDisconnected',
        detail: { remoteCount: room.remoteParticipants.size, remoteId: remote.identity },
      });
      this.avStreamCache.delete(`remote:${remote.identity}`);
      this.screenStreamCache.delete(`remote:${remote.identity}:screen`);
      sync();
    });
    room.on(RoomEvent.TrackSubscribed, (_track, publication, remote) => {
      if (this.room !== room || this.sessionGeneration !== connectGeneration) return;
      logCallDiagnostic({
        side: 'system',
        event: 'Remote track subscribed',
        detail: { remoteId: remote.identity, kind: publication.kind },
      });
      sync();
    });
    room.on(RoomEvent.TrackUnsubscribed, sync);
    room.on(RoomEvent.TrackPublished, sync);
    room.on(RoomEvent.TrackUnpublished, sync);
    room.on(RoomEvent.TrackMuted, sync);
    room.on(RoomEvent.TrackUnmuted, sync);
    room.on(RoomEvent.LocalTrackPublished, (publication) => {
      if (this.room !== room || this.sessionGeneration !== connectGeneration) return;
      const mediaTrack = publication?.track?.mediaStreamTrack;
      if (
        mediaTrack &&
        typeof mediaTrack.addEventListener === 'function' &&
        !this.observedEndedTracks.has(mediaTrack)
      ) {
        this.observedEndedTracks.add(mediaTrack);
        mediaTrack.addEventListener(
          'ended',
          () => {
            if (this.room !== room || this.sessionGeneration !== connectGeneration) return;
            if (publication.source === Track.Source.ScreenShare) {
              this.screenShareEndedListeners.forEach((cb) => cb());
            }
            this.syncSnapshot();
          },
          { once: true },
        );
      }
      sync();
    });
    room.on(RoomEvent.LocalTrackUnpublished, (publication) => {
      if (this.room !== room || this.sessionGeneration !== connectGeneration) return;
      if (publication.source === Track.Source.ScreenShare) {
        this.screenShareEndedListeners.forEach((cb) => cb());
      }
      sync();
    });
    room.on(RoomEvent.ActiveSpeakersChanged, (speakers: Participant[]) => {
      if (this.room !== room || this.sessionGeneration !== connectGeneration) return;
      this.activeSpeakers = new Set(speakers.map((s) => s.identity));
      sync();
    });
    room.on(RoomEvent.Disconnected, (reason?: DisconnectReason) => {
      if (this.room !== room || this.sessionGeneration !== connectGeneration) return;
      this.lastDisconnectReason = reason;
      logCallDiagnostic({
        side: 'system',
        event: 'LiveKit RoomEvent.Disconnected',
        detail: {
          disconnectReasonCode: reason,
          disconnectReasonName:
            reason !== undefined ? DisconnectReason[reason] : 'UNKNOWN',
        },
      });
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

    const localMedia = buildParticipantAVState(
      room.localParticipant,
      'local',
      this.avStreamCache,
      this.screenStreamCache,
      true,
    );
    const remoteParticipants: LiveKitRemoteParticipantSnapshot[] = [];
    let remoteScreenShare: RemoteScreenShareInfo | null = null;

    room.remoteParticipants.forEach((remote: RemoteParticipant) => {
      const media = buildParticipantAVState(
        remote,
        `remote:${remote.identity}`,
        this.avStreamCache,
        this.screenStreamCache,
        false,
      );
      const cleanRemoteName =
        remote.name && remote.name.trim() && remote.name.trim() !== remote.identity
          ? remote.name.trim()
          : undefined;

      remoteParticipants.push({
        identity: remote.identity,
        name: cleanRemoteName,
        metadata: remote.metadata,
        isMuted: media.isMuted,
        isCameraOn: media.isCameraOn,
        isScreenSharing: media.isScreenSharing,
        isSpeaking: this.activeSpeakers.has(remote.identity),
        stream: media.avStream,
        videoStream: media.videoStream,
        audioStream: media.audioStream,
      });

      if (!remoteScreenShare && media.isScreenSharing && media.screenStream) {
        remoteScreenShare = {
          presenterId: remote.identity,
          presenterName: cleanRemoteName || remote.identity,
          stream: media.screenStream,
        };
      }
    });

    const isConnectedOrRecovering =
      room.state === ConnectionState.Connected ||
      room.state === ConnectionState.SignalReconnecting;

    this.snapshot = {
      connectionState: room.state,
      isRoomConnected: isConnectedOrRecovering,
      hasRemoteParticipants: remoteParticipants.length > 0,
      localStream: localMedia.avStream,
      localVideoStream: localMedia.videoStream,
      localAudioStream: localMedia.audioStream,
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
