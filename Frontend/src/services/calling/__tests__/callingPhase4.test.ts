import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Room, RoomEvent, Track, RemoteParticipant } from 'livekit-client';
import {
  installGlobalMocks,
  mockBehavior,
  resetBrowserEnvMocks,
  resetMockLiveKitBehavior,
} from './testMocks';
import {
  livekitService,
  SCREEN_SHARE_OCCUPIED_MESSAGE,
} from '../livekitService';
import {
  listAvailableMediaDevices,
  reconcileSelectedMediaDevice,
} from '../callMediaService';
import {
  derivePeerIdsFromIndividualChatId,
  extractNumericUserIdFromIdentity,
  isPlaceholderDisplayName,
  resolveBestParticipantName,
} from '../participantResolution';
import { canEndCallForEveryone } from '@/utils/callPermissions';
import { formatCallDuration } from '@/hooks/calling/useCallTimer';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ScreenShareButton } from '@/components/chat/calling/ScreenShareButton';
import { CallControls } from '@/components/chat/calling/CallControls';
import { CallParticipant } from '@/components/chat/calling/CallParticipant';
import { VideoCallScreen } from '@/components/chat/calling/VideoCallScreen';
import { GroupCallScreen } from '@/components/chat/calling/GroupCallScreen';
import type { CallParticipantInfo, CallSession, MediaDeviceOption } from '@/types/calling';

interface TestRoomExtension {
  _setTrack: (source: string, enabled: boolean) => void;
  emit: (event: string, ...args: unknown[]) => void;
  switchActiveDeviceCalls?: Array<{ kind: string; deviceId: string }>;
}

function asMockRoom(room: Room | null): Room & TestRoomExtension {
  assert.ok(room, 'Expected active LiveKit mock room');
  return room as Room & TestRoomExtension;
}

class LiveFakeTrack {
  stopped = false;
  mediaStreamTrack: {
    kind: string;
    id: string;
    readyState: 'live' | 'ended';
    stopped: boolean;
    endedCallbacks: Set<() => void>;
    addEventListener: (type: string, cb: () => void) => void;
    stop: () => void;
    getSettings?: () => { displaySurface?: string };
  };

  constructor(kind: string, id: string, displaySurface?: string) {
    const callbacks = new Set<() => void>();
    this.mediaStreamTrack = {
      kind,
      id,
      readyState: 'live',
      stopped: false,
      endedCallbacks: callbacks,
      addEventListener: (type: string, cb: () => void) => {
        if (type === 'ended') callbacks.add(cb);
      },
      stop: () => {
        this.stopped = true;
        this.mediaStreamTrack.stopped = true;
        this.mediaStreamTrack.readyState = 'ended';
      },
      getSettings: displaySurface ? () => ({ displaySurface }) : undefined,
    };
  }

  triggerEnded(): void {
    this.mediaStreamTrack.readyState = 'ended';
    this.mediaStreamTrack.endedCallbacks.forEach((cb) => cb());
  }

  stop(): void {
    this.mediaStreamTrack.stop();
  }
}

interface MockRemoteParticipantWithTracks {
  participant: RemoteParticipant;
  trackPublications: Map<
    string,
    { source: string; isMuted: boolean; track: LiveFakeTrack | null }
  >;
}

function createRemoteParticipant(
  identity: string,
  name?: string,
  options: { micMuted?: boolean; camMuted?: boolean; screenShare?: boolean } = {},
): MockRemoteParticipantWithTracks {
  const trackPublications = new Map<
    string,
    { source: string; isMuted: boolean; track: LiveFakeTrack | null }
  >();
  if (!options.micMuted) {
    trackPublications.set(Track.Source.Microphone, {
      source: Track.Source.Microphone,
      isMuted: false,
      track: new LiveFakeTrack('audio', `remote-mic-${identity}`),
    });
  }
  if (!options.camMuted) {
    trackPublications.set(Track.Source.Camera, {
      source: Track.Source.Camera,
      isMuted: false,
      track: new LiveFakeTrack('video', `remote-cam-${identity}`),
    });
  }
  if (options.screenShare) {
    trackPublications.set(Track.Source.ScreenShare, {
      source: Track.Source.ScreenShare,
      isMuted: false,
      track: new LiveFakeTrack('video', `remote-screen-${identity}`, 'monitor'),
    });
  }
  const rp = {
    identity,
    name,
    trackPublications,
    getTrackPublication: (source: string) => trackPublications.get(source),
  } as unknown as RemoteParticipant;
  return { participant: rp, trackPublications };
}

function createTestCallSession(overrides: Partial<CallSession> = {}): CallSession {
  return {
    callId: '101',
    backendCallId: 101,
    roomName: 'room-101',
    livekitUrl: 'wss://livekit.example.com',
    chatId: 'chat-group-1',
    chatName: 'Engineering Team',
    callType: 'video',
    callMode: 'group',
    direction: 'outgoing',
    status: 'connected',
    callerId: '1',
    callerName: 'Alice',
    startedAt: '2026-12-28T10:00:00+05:30',
    connectedAt: '2026-12-28T10:00:05+05:30',
    isTransportConnected: true,
    isRoomConnected: true,
    isAccepted: true,
    participants: [
      {
        userId: '1',
        name: 'Alice',
        isLocal: true,
        isMuted: false,
        isCameraOn: true,
        connectionState: 'connected',
      },
      {
        userId: '6',
        name: 'Bob',
        isLocal: false,
        isMuted: false,
        isCameraOn: true,
        connectionState: 'connected',
      },
    ],
    remoteScreenShare: null,
    ...overrides,
  };
}

function renderWithTooltip(element: React.ReactElement): string {
  return renderToStaticMarkup(React.createElement(TooltipProvider, null, element));
}

async function runPhase4Tests(): Promise<void> {
  let passed = 0;
  async function test(name: string, fn: () => Promise<void> | void): Promise<void> {
    installGlobalMocks();
    resetBrowserEnvMocks();
    resetMockLiveKitBehavior();
    await livekitService.disconnect().catch(() => {});
    try {
      await fn();
      passed += 1;
      console.log(`  PASS: ${name}`);
    } catch (err) {
      console.error(`  FAIL: ${name}`);
      throw err;
    } finally {
      await livekitService.disconnect().catch(() => {});
    }
  }

  console.log('Running Calling Phase 4 Verification Suite...');

  // ── 1. Separated Audio/Video Streams & Zero Flicker (6 tests) ─────────
  await test('01. Mic mute/unmute preserves exact localVideoStream identity', async () => {
    await livekitService.connect('wss://lk.test', 'tok', {
      callType: 'video',
      initialMicEnabled: true,
      initialCameraEnabled: true,
    });
    const before = livekitService.getSnapshot();
    assert.ok(before.localVideoStream, 'Expected localVideoStream when camera on');
    assert.ok(before.localAudioStream, 'Expected localAudioStream when mic on');

    await livekitService.setMicrophoneEnabled(false);
    const mutedSnap = livekitService.getSnapshot();
    assert.equal(mutedSnap.isMuted, true);
    assert.equal(mutedSnap.localAudioStream, null);
    assert.strictEqual(
      mutedSnap.localVideoStream,
      before.localVideoStream,
      'Muting mic must not recreate localVideoStream',
    );

    await livekitService.setMicrophoneEnabled(true);
    const unmutedSnap = livekitService.getSnapshot();
    assert.equal(unmutedSnap.isMuted, false);
    assert.ok(unmutedSnap.localAudioStream);
    assert.strictEqual(
      unmutedSnap.localVideoStream,
      before.localVideoStream,
      'Unmuting mic must not recreate localVideoStream',
    );
  });

  await test('02. Remote mic mute/unmute preserves exact remote videoStream reference', async () => {
    await livekitService.connect('wss://lk.test', 'tok', { callType: 'video' });
    const room = asMockRoom(livekitService.getRoom());
    const { participant, trackPublications } = createRemoteParticipant('user_6', 'Bob');
    room.remoteParticipants.set('user_6', participant);
    room.emit(RoomEvent.ParticipantConnected, participant);

    const initialRemote = livekitService.getSnapshot().remoteParticipants[0];
    assert.ok(initialRemote.videoStream);
    const originalVideoStream = initialRemote.videoStream;

    const micPub = trackPublications.get(Track.Source.Microphone);
    assert.ok(micPub);
    micPub.isMuted = true;
    room.emit(RoomEvent.TrackMuted, micPub, participant);

    const afterMute = livekitService.getSnapshot().remoteParticipants[0];
    assert.equal(afterMute.isMuted, true);
    assert.equal(afterMute.audioStream, null);
    assert.strictEqual(
      afterMute.videoStream,
      originalVideoStream,
      'Remote mic mute must not recreate remote videoStream',
    );
  });

  await test('03. ActiveSpeakersChanged keeps local & remote videoStream references identical', async () => {
    await livekitService.connect('wss://lk.test', 'tok', { callType: 'video' });
    const room = asMockRoom(livekitService.getRoom());
    const { participant } = createRemoteParticipant('6', 'Bob');
    room.remoteParticipants.set('6', participant);
    room.emit(RoomEvent.ParticipantConnected, participant);

    const snapBefore = livekitService.getSnapshot();
    room.emit(RoomEvent.ActiveSpeakersChanged, [participant]);
    const snapAfter = livekitService.getSnapshot();

    assert.equal(snapAfter.remoteParticipants[0].isSpeaking, true);
    assert.strictEqual(snapAfter.localVideoStream, snapBefore.localVideoStream);
    assert.strictEqual(
      snapAfter.remoteParticipants[0].videoStream,
      snapBefore.remoteParticipants[0].videoStream,
    );
  });

  await test('04. Camera off clears videoStream while keeping localAudioStream untouched', async () => {
    await livekitService.connect('wss://lk.test', 'tok', { callType: 'video' });
    const before = livekitService.getSnapshot();
    const originalAudio = before.localAudioStream;
    assert.ok(originalAudio);

    await livekitService.setCameraEnabled(false);
    const afterCamOff = livekitService.getSnapshot();
    assert.equal(afterCamOff.isCameraOn, false);
    assert.equal(afterCamOff.localVideoStream, null);
    assert.strictEqual(afterCamOff.localAudioStream, originalAudio);
  });

  await test('05. CallParticipant renders <video> only when camera live and separates audio sink', () => {
    const videoStream = new MediaStream([
      new LiveFakeTrack('video', 'v1').mediaStreamTrack as unknown as MediaStreamTrack,
    ]);
    const audioStream = new MediaStream([
      new LiveFakeTrack('audio', 'a1').mediaStreamTrack as unknown as MediaStreamTrack,
    ]);
    const participantWithCam: CallParticipantInfo = {
      userId: '6',
      name: 'Bob',
      isLocal: false,
      isMuted: false,
      isCameraOn: true,
      connectionState: 'connected',
      videoStream,
      audioStream,
    };
    const htmlWithCam = renderToStaticMarkup(
      React.createElement(CallParticipant, { participant: participantWithCam }),
    );
    assert.match(htmlWithCam, /<video/);
    assert.match(htmlWithCam, /<audio/);

    const htmlCamOff = renderToStaticMarkup(
      React.createElement(CallParticipant, {
        participant: { ...participantWithCam, isCameraOn: false, videoStream: null },
      }),
    );
    assert.doesNotMatch(htmlCamOff, /<video/);
    assert.match(htmlCamOff, /Camera off/);
  });

  await test('06. Native track ended listener syncs snapshot without dropping active room', async () => {
    const liveTrack = new LiveFakeTrack('video', 'cam-live');
    mockBehavior.cameraHandler = async (room, enabled) => {
      const lp = room.localParticipant as unknown as {
        trackPublications: Map<string, { source: string; isMuted: boolean; track: LiveFakeTrack | null }>;
      };
      if (enabled) {
        const pub = { source: Track.Source.Camera, isMuted: false, track: liveTrack };
        lp.trackPublications.set(Track.Source.Camera, pub);
        room.emit(RoomEvent.LocalTrackPublished, pub, room.localParticipant);
      } else {
        lp.trackPublications.delete(Track.Source.Camera);
      }
    };

    await livekitService.connect('wss://lk.test', 'tok', { callType: 'video' });
    assert.equal(livekitService.getSnapshot().isCameraOn, true);

    liveTrack.stop();
    const lp = asMockRoom(livekitService.getRoom()).localParticipant as unknown as {
      trackPublications: Map<string, { source: string; isMuted: boolean; track: LiveFakeTrack | null }>;
    };
    lp.trackPublications.delete(Track.Source.Camera);
    liveTrack.triggerEnded();

    const snap = livekitService.getSnapshot();
    assert.equal(snap.isRoomConnected, true);
    assert.equal(snap.isCameraOn, false);
  });

  // ── 2. Rapid Concurrent Toggle & Race Serialization Tests (5 tests) ─────
  await test('07. Rapid concurrent mic toggles serialize to last desired intent', async () => {
    await livekitService.connect('wss://lk.test', 'tok', { callType: 'audio' });
    const callOrder: boolean[] = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((r) => {
      releaseFirst = r;
    });

    mockBehavior.micHandler = async (room, enabled) => {
      callOrder.push(enabled);
      if (callOrder.length === 1) {
        await firstGate;
      }
      room._setTrack(Track.Source.Microphone, enabled);
    };

    const p1 = livekitService.setMicrophoneEnabled(false);
    const p2 = livekitService.setMicrophoneEnabled(true);
    const p3 = livekitService.setMicrophoneEnabled(false);
    releaseFirst();

    await Promise.all([p1, p2, p3]);
    assert.equal(livekitService.getSnapshot().isMuted, true);
    assert.equal(callOrder[0], false);
    assert.equal(callOrder[callOrder.length - 1], false);
  });

  await test('08. getDesiredMicEnabled and getDesiredCameraEnabled reflect latest queued intent immediately', async () => {
    await livekitService.connect('wss://lk.test', 'tok', { callType: 'video' });
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    mockBehavior.micHandler = async (room, enabled) => {
      await gate;
      room._setTrack(Track.Source.Microphone, enabled);
    };
    mockBehavior.cameraHandler = async (room, enabled) => {
      await gate;
      room._setTrack(Track.Source.Camera, enabled);
    };

    const micPromise = livekitService.setMicrophoneEnabled(false);
    const camPromise = livekitService.setCameraEnabled(false);
    assert.equal(livekitService.getDesiredMicEnabled(), false);
    assert.equal(livekitService.getDesiredCameraEnabled(), false);

    release();
    await Promise.all([micPromise, camPromise]);
  });

  await test('09. Rapid camera toggles serialize safely and end with camera enabled', async () => {
    await livekitService.connect('wss://lk.test', 'tok', { callType: 'video' });
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    mockBehavior.cameraHandler = async (room, enabled) => {
      if (!enabled) await gate;
      room._setTrack(Track.Source.Camera, enabled);
    };

    const p1 = livekitService.setCameraEnabled(false);
    const p2 = livekitService.setCameraEnabled(true);
    release();
    const res = await Promise.all([p1, p2]);
    assert.equal(res[1], true);
    assert.equal(livekitService.getSnapshot().isCameraOn, true);
  });

  await test('10. Failing camera toggle does not disconnect active call or block mic toggling', async () => {
    await livekitService.connect('wss://lk.test', 'tok', { callType: 'video' });
    mockBehavior.cameraHandler = async () => {
      const err = new Error('Camera busy');
      err.name = 'NotReadableError';
      throw err;
    };

    await assert.rejects(() => livekitService.setCameraEnabled(false));
    assert.equal(livekitService.getSnapshot().isRoomConnected, true);

    await livekitService.setMicrophoneEnabled(false);
    assert.equal(livekitService.getSnapshot().isMuted, true);
  });

  await test('11. Disconnect clears queued media intents safely', async () => {
    await livekitService.connect('wss://lk.test', 'tok', { callType: 'video' });
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    mockBehavior.micHandler = async (room, enabled) => {
      await gate;
      room._setTrack(Track.Source.Microphone, enabled);
    };

    const pendingMic = livekitService.setMicrophoneEnabled(false);
    const disconnectPromise = livekitService.disconnect();
    release();
    const result = await pendingMic;
    await disconnectPromise;

    assert.equal(result, false);
    assert.equal(livekitService.getRoom(), null);
  });

  // ── 3. Single-Presenter Screen Share Enforcement Tests (7 tests) ────────
  await test('12. Remote active screen share populates remoteScreenShare and getActiveRemoteScreenShare', async () => {
    await livekitService.connect('wss://lk.test', 'tok', { callType: 'video' });
    const room = asMockRoom(livekitService.getRoom());
    const { participant } = createRemoteParticipant('9', 'Riya', { screenShare: true });
    room.remoteParticipants.set('9', participant);
    room.emit(RoomEvent.ParticipantConnected, participant);

    const activeRemote = livekitService.getActiveRemoteScreenShare();
    assert.ok(activeRemote);
    assert.equal(activeRemote.presenterId, '9');
    assert.equal(activeRemote.presenterName, 'Riya');
    assert.equal(livekitService.getSnapshot().remoteScreenShare?.presenterName, 'Riya');
  });

  await test('13. Starting local screen share fails with SCREEN_SHARE_OCCUPIED while remote presents', async () => {
    await livekitService.connect('wss://lk.test', 'tok', { callType: 'video' });
    const room = asMockRoom(livekitService.getRoom());
    const { participant } = createRemoteParticipant('9', 'Riya', { screenShare: true });
    room.remoteParticipants.set('9', participant);
    room.emit(RoomEvent.ParticipantConnected, participant);

    let captureInvoked = false;
    mockBehavior.screenHandler = async () => {
      captureInvoked = true;
    };

    await assert.rejects(
      () => livekitService.setScreenShareEnabled(true),
      (err: Error & { code?: string }) => {
        assert.equal(err.code, 'SCREEN_SHARE_OCCUPIED');
        assert.equal(err.message, SCREEN_SHARE_OCCUPIED_MESSAGE);
        return true;
      },
    );
    assert.equal(captureInvoked, false, 'Capture must never be invoked while remote presenter active');
  });

  await test('14. Concurrent race: remote starts screen share during local picker unpublishes local immediately', async () => {
    await livekitService.connect('wss://lk.test', 'tok', { callType: 'video' });
    const room = asMockRoom(livekitService.getRoom());
    const remote = createRemoteParticipant('12', 'Neha', { screenShare: false });
    room.remoteParticipants.set('12', remote.participant);

    const screenCalls: boolean[] = [];
    mockBehavior.screenHandler = async (r, enabled) => {
      screenCalls.push(enabled);
      r._setTrack(Track.Source.ScreenShare, enabled);
      if (enabled) {
        remote.trackPublications.set(Track.Source.ScreenShare, {
          source: Track.Source.ScreenShare,
          isMuted: false,
          track: new LiveFakeTrack('video', 'remote-race-screen', 'monitor'),
        });
      }
    };

    await assert.rejects(
      () => livekitService.setScreenShareEnabled(true),
      (err: Error & { code?: string }) => err.code === 'SCREEN_SHARE_OCCUPIED',
    );
    assert.deepEqual(screenCalls, [true, false]);
    assert.equal(livekitService.getSnapshot().isScreenSharing, false);
  });

  await test('15. Local screen share succeeds immediately after remote presenter stops sharing', async () => {
    await livekitService.connect('wss://lk.test', 'tok', { callType: 'video' });
    const room = asMockRoom(livekitService.getRoom());
    const { participant, trackPublications } = createRemoteParticipant('9', 'Riya', {
      screenShare: true,
    });
    room.remoteParticipants.set('9', participant);
    room.emit(RoomEvent.ParticipantConnected, participant);
    assert.ok(livekitService.getActiveRemoteScreenShare());

    trackPublications.delete(Track.Source.ScreenShare);
    room.emit(RoomEvent.TrackUnpublished);
    assert.equal(livekitService.getActiveRemoteScreenShare(), null);

    const res = await livekitService.setScreenShareEnabled(true);
    assert.equal(res.active, true);
    assert.equal(livekitService.getSnapshot().isScreenSharing, true);
  });

  await test('16. Duplicate concurrent setScreenShareEnabled(true) is guarded while picker open', async () => {
    await livekitService.connect('wss://lk.test', 'tok', { callType: 'video' });
    let releasePicker!: () => void;
    const gate = new Promise<void>((r) => {
      releasePicker = r;
    });
    let captureCount = 0;
    mockBehavior.screenHandler = async (room, enabled) => {
      captureCount += 1;
      await gate;
      room._setTrack(Track.Source.ScreenShare, enabled);
    };

    const first = livekitService.setScreenShareEnabled(true);
    const duplicate = await livekitService.setScreenShareEnabled(true);
    assert.equal(duplicate.cancelled, true);

    releasePicker();
    const firstResult = await first;
    assert.equal(firstResult.active, true);
    assert.equal(captureCount, 1);
  });

  await test('17. LocalTrackUnpublished on ScreenShare notifies screenShareEnded subscribers', async () => {
    await livekitService.connect('wss://lk.test', 'tok', { callType: 'video' });
    let endedEvents = 0;
    const unsub = livekitService.subscribeScreenShareEnded(() => {
      endedEvents += 1;
    });

    await livekitService.setScreenShareEnabled(true);
    const room = asMockRoom(livekitService.getRoom());
    room._setTrack(Track.Source.ScreenShare, false);
    room.emit(RoomEvent.LocalTrackUnpublished, { source: Track.Source.ScreenShare });
    unsub();

    assert.equal(endedEvents, 1);
    assert.equal(livekitService.getSnapshot().isScreenSharing, false);
  });

  await test('18. ScreenShareButton, VideoCallScreen, and GroupCallScreen block Share while remote presents', () => {
    const blockedButtonHtml = renderWithTooltip(
      React.createElement(ScreenShareButton, {
        isSharing: false,
        screenShareState: 'idle',
        isSupported: true,
        remotePresenterName: 'Riya',
        onStart: () => {},
        onStop: () => {},
      }),
    );
    assert.match(blockedButtonHtml, /disabled=""/);
    assert.match(blockedButtonHtml, /Another participant is already sharing their screen\./);

    const activeStopButtonHtml = renderWithTooltip(
      React.createElement(ScreenShareButton, {
        isSharing: true,
        screenShareState: 'active',
        isSupported: true,
        remotePresenterName: 'Riya',
        onStart: () => {},
        onStop: () => {},
      }),
    );
    assert.doesNotMatch(activeStopButtonHtml, /disabled=""/);
    assert.match(activeStopButtonHtml, /Stop Sharing/);

    const remoteShareSession = createTestCallSession({
      callMode: 'individual',
      remoteScreenShare: {
        presenterId: '6',
        presenterName: 'Bob',
        stream: new MediaStream(),
      },
    });
    const videoHtml = renderWithTooltip(
      React.createElement(VideoCallScreen, {
        call: remoteShareSession,
        isMuted: false,
        isCameraOn: true,
        formattedDuration: '00:10',
        canSwitchCamera: false,
        audioOutputs: [],
        selectedAudioOutputId: '',
        isAudioOutputSupported: false,
        screenShare: {
          startScreenShare: async () => false,
          stopScreenShare: () => {},
          screenStream: null,
          screenShareState: 'idle',
          isScreenSharing: false,
          isScreenShareSupported: true,
          screenShareInfo: null,
          screenShareError: null,
          presenterName: 'Alice (You)',
        },
        onToggleMute: () => {},
        onToggleCamera: () => {},
        onSwitchCamera: () => {},
        onSelectAudioOutput: () => {},
        onEndCall: () => {},
      }),
    );
    assert.match(videoHtml, /Bob is sharing their screen/);
    assert.match(videoHtml, /Another participant is already sharing their screen\./);

    const groupHtml = renderWithTooltip(
      React.createElement(GroupCallScreen, {
        call: createTestCallSession({
          callMode: 'group',
          remoteScreenShare: {
            presenterId: '6',
            presenterName: 'Bob',
            stream: new MediaStream(),
          },
        }),
        isMuted: false,
        isCameraOn: true,
        formattedDuration: '00:10',
        canSwitchCamera: false,
        audioOutputs: [],
        selectedAudioOutputId: '',
        isAudioOutputSupported: false,
        screenShare: {
          startScreenShare: async () => false,
          stopScreenShare: () => {},
          screenStream: null,
          screenShareState: 'idle',
          isScreenSharing: false,
          isScreenShareSupported: true,
          screenShareInfo: null,
          screenShareError: null,
          presenterName: 'Alice (You)',
        },
        onToggleMute: () => {},
        onToggleCamera: () => {},
        onSwitchCamera: () => {},
        onSelectAudioOutput: () => {},
        onLeaveCall: () => {},
        onEndCall: () => {},
        canEndForEveryone: true,
      }),
    );
    assert.match(groupHtml, /Another participant is already sharing their screen\./);
  });

  // ── 4. Device Enumeration, Switching & Fallback Tests (7 tests) ─────────
  await test('19. listAvailableMediaDevices classifies devices with readable fallback labels', async () => {
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        onLine: true,
        mediaDevices: {
          enumerateDevices: async () => [
            { kind: 'audioinput', deviceId: 'mic-1', label: '' },
            { kind: 'videoinput', deviceId: 'cam-1', label: 'HD Webcam' },
            { kind: 'audiooutput', deviceId: 'spk-1', label: '' },
            { kind: 'audioinput', deviceId: '', label: 'Empty ID ignored' },
          ],
        },
      },
    });

    const devices = await listAvailableMediaDevices();
    assert.deepEqual(devices.audioInputs, [
      { deviceId: 'mic-1', label: 'Microphone 1', kind: 'audioinput' },
    ]);
    assert.deepEqual(devices.videoInputs, [
      { deviceId: 'cam-1', label: 'HD Webcam', kind: 'videoinput' },
    ]);
    assert.deepEqual(devices.audioOutputs, [
      { deviceId: 'spk-1', label: 'Speaker 1', kind: 'audiooutput' },
    ]);
  });

  await test('20. reconcileSelectedMediaDevice keeps valid device ID', () => {
    const options: MediaDeviceOption[] = [
      { deviceId: 'a1', label: 'Mic 1', kind: 'audioinput' },
      { deviceId: 'a2', label: 'Mic 2', kind: 'audioinput' },
    ];
    assert.equal(reconcileSelectedMediaDevice('a2', options), 'a2');
    assert.equal(reconcileSelectedMediaDevice('', options), '');
  });

  await test('21. reconcileSelectedMediaDevice falls back gracefully when selected device disappears', () => {
    const options: MediaDeviceOption[] = [
      { deviceId: 'a1', label: 'Default Mic', kind: 'audioinput' },
    ];
    assert.equal(reconcileSelectedMediaDevice('bluetooth-removed', options), 'a1');
    assert.equal(reconcileSelectedMediaDevice('bluetooth-removed', []), '');
  });

  await test('22. switchAudioInputDevice switches active device while preserving mute state', async () => {
    await livekitService.connect('wss://lk.test', 'tok', { callType: 'audio' });
    await livekitService.setMicrophoneEnabled(false);
    assert.equal(livekitService.getSnapshot().isMuted, true);

    const room = asMockRoom(livekitService.getRoom());
    const switchCalls: Array<{ kind: string; id: string }> = [];
    (room as unknown as { switchActiveDevice: (kind: string, id: string) => Promise<void> }).switchActiveDevice =
      async (kind: string, id: string) => {
        switchCalls.push({ kind, id });
        // Simulate SDK transiently unmuting on switch
        room._setTrack(Track.Source.Microphone, true);
      };

    await livekitService.switchAudioInputDevice('headset-mic-2');
    assert.deepEqual(switchCalls, [{ kind: 'audioinput', id: 'headset-mic-2' }]);
    assert.equal(
      livekitService.getSnapshot().isMuted,
      true,
      'Muted user must remain muted after audio input device switch',
    );
  });

  await test('23. Failed audio input switch throws user-safe error without dropping active call', async () => {
    await livekitService.connect('wss://lk.test', 'tok', { callType: 'audio' });
    const room = asMockRoom(livekitService.getRoom());
    (room as unknown as { switchActiveDevice: () => Promise<void> }).switchActiveDevice = async () => {
      const err = new Error('Device unplugged');
      err.name = 'NotFoundError';
      throw err;
    };

    await assert.rejects(() => livekitService.switchAudioInputDevice('missing-mic'));
    assert.equal(livekitService.getSnapshot().isRoomConnected, true);
  });

  await test('24. Failed camera switch keeps active call alive without corrupting state', async () => {
    await livekitService.connect('wss://lk.test', 'tok', {
      callType: 'video',
      videoDeviceId: 'cam-front',
    });
    const room = asMockRoom(livekitService.getRoom());
    (room as unknown as { switchActiveDevice: () => Promise<void> }).switchActiveDevice = async () => {
      const err = new Error('Camera busy');
      err.name = 'NotReadableError';
      throw err;
    };

    await assert.rejects(() => livekitService.switchVideoInputDevice('cam-rear'));
    assert.equal(livekitService.getSnapshot().isRoomConnected, true);
  });

  await test('25. switchAudioOutputDevice ignores unsupported sink errors cleanly', async () => {
    await livekitService.connect('wss://lk.test', 'tok', { callType: 'audio' });
    const room = asMockRoom(livekitService.getRoom());
    (room as unknown as { switchActiveDevice: () => Promise<void> }).switchActiveDevice = async () => {
      throw new Error('NotSupportedError');
    };

    await assert.doesNotReject(() => livekitService.switchAudioOutputDevice('spk-2'));
    assert.equal(livekitService.getSnapshot().isRoomConnected, true);
  });

  // ── 5. Participant Identity & Synchronization Tests (5 tests) ───────────
  await test('26. Participant identity parsing handles user_6, emp:6, and numeric IDs safely', () => {
    assert.equal(extractNumericUserIdFromIdentity('user_6'), '6');
    assert.equal(extractNumericUserIdFromIdentity('emp:42'), '42');
    assert.equal(extractNumericUserIdFromIdentity('6'), '6');
    assert.deepEqual(derivePeerIdsFromIndividualChatId('1_6', '1'), ['6']);
    assert.equal(isPlaceholderDisplayName('User 6', '6'), true);
    assert.equal(isPlaceholderDisplayName('Rohan Kale', '6'), false);
  });

  await test('27. resolveBestParticipantName prefers directory name and ignores placeholder overwrite', () => {
    const cache = new Map([['6', { name: 'Rohan Kale', role: 'Engineer' }]]);
    const resolved = resolveBestParticipantName('6', {
      livekitName: 'User 6',
      existingName: '6',
      sources: { availableUsers: [], chats: [], employeeCache: cache },
    });
    assert.equal(resolved.isResolved, true);
    assert.equal(resolved.name, 'Rohan Kale');
  });

  await test('28. Remote disconnect clears remoteScreenShare and remote participant cleanly', async () => {
    await livekitService.connect('wss://lk.test', 'tok', { callType: 'video' });
    const room = asMockRoom(livekitService.getRoom());
    const { participant } = createRemoteParticipant('6', 'Bob', { screenShare: true });
    room.remoteParticipants.set('6', participant);
    room.emit(RoomEvent.ParticipantConnected, participant);
    assert.ok(livekitService.getSnapshot().remoteScreenShare);

    room.remoteParticipants.delete('6');
    room.emit(RoomEvent.ParticipantDisconnected, participant);
    const snap = livekitService.getSnapshot();
    assert.equal(snap.remoteParticipants.length, 0);
    assert.equal(snap.remoteScreenShare, null);
  });

  await test('29. Multiple remote participants normalize cleanly without collapsing distinct identities', async () => {
    await livekitService.connect('wss://lk.test', 'tok', { callType: 'video' });
    const room = asMockRoom(livekitService.getRoom());
    const r1 = createRemoteParticipant('user_6', 'Bob');
    const r2 = createRemoteParticipant('user_7', 'Charlie');
    room.remoteParticipants.set('user_6', r1.participant);
    room.remoteParticipants.set('user_7', r2.participant);
    room.emit(RoomEvent.ParticipantConnected, r1.participant);
    room.emit(RoomEvent.ParticipantConnected, r2.participant);

    const snap = livekitService.getSnapshot();
    assert.equal(snap.remoteParticipants.length, 2);
    assert.deepEqual(
      snap.remoteParticipants.map((p) => p.name),
      ['Bob', 'Charlie'],
    );
  });

  await test('30. Snapshot order remains deterministic across track mute/unmute updates', async () => {
    await livekitService.connect('wss://lk.test', 'tok', { callType: 'video' });
    const room = asMockRoom(livekitService.getRoom());
    const r1 = createRemoteParticipant('6', 'Bob');
    const r2 = createRemoteParticipant('7', 'Charlie');
    room.remoteParticipants.set('6', r1.participant);
    room.remoteParticipants.set('7', r2.participant);
    room.emit(RoomEvent.TrackSubscribed, null, { kind: 'video' }, r2.participant);

    const idsBefore = livekitService.getSnapshot().remoteParticipants.map((p) => p.identity);
    room.emit(RoomEvent.TrackUnmuted);
    const idsAfter = livekitService.getSnapshot().remoteParticipants.map((p) => p.identity);
    assert.deepEqual(idsBefore, idsAfter);
  });

  // ── 6. Creator Permissions, UI Action Safety & Timer/Cleanup Tests (6 tests) ──
  await test('31. canEndCallForEveryone enforces fail-closed creator checks on group calls', () => {
    assert.equal(
      canEndCallForEveryone(createTestCallSession({ callMode: 'group', callerId: '1' }), '1'),
      true,
    );
    assert.equal(
      canEndCallForEveryone(createTestCallSession({ callMode: 'group', callerId: '1' }), '6'),
      false,
    );
    assert.equal(
      canEndCallForEveryone(createTestCallSession({ callMode: 'group', callerId: '' }), '1'),
      false,
    );
    assert.equal(
      canEndCallForEveryone(createTestCallSession({ callMode: 'group', callerId: '0' }), '0'),
      false,
    );
    assert.equal(
      canEndCallForEveryone(createTestCallSession({ callMode: 'individual', callerId: '1' }), '6'),
      true,
    );
  });

  await test('32. GroupCallScreen hides End for Everyone for non-creator while keeping Leave Call active', () => {
    const html = renderWithTooltip(
      React.createElement(GroupCallScreen, {
        call: createTestCallSession({ callMode: 'group', callerId: '1' }),
        isMuted: false,
        isCameraOn: true,
        formattedDuration: '01:02',
        canSwitchCamera: false,
        audioOutputs: [],
        selectedAudioOutputId: '',
        isAudioOutputSupported: false,
        screenShare: {
          startScreenShare: async () => false,
          stopScreenShare: () => {},
          screenStream: null,
          screenShareState: 'idle',
          isScreenSharing: false,
          isScreenShareSupported: true,
          screenShareInfo: null,
          screenShareError: null,
          presenterName: 'Bob (You)',
        },
        onToggleMute: () => {},
        onToggleCamera: () => {},
        onSwitchCamera: () => {},
        onSelectAudioOutput: () => {},
        onLeaveCall: () => {},
        onEndCall: undefined,
        canEndForEveryone: false,
      }),
    );
    assert.match(html, /Leave Call/);
    assert.doesNotMatch(html, /End for Everyone/);
  });

  await test('33. GroupCallScreen displays both Leave Call and End for Everyone for creator', () => {
    const html = renderWithTooltip(
      React.createElement(GroupCallScreen, {
        call: createTestCallSession({ callMode: 'group', callerId: '1' }),
        isMuted: false,
        isCameraOn: true,
        formattedDuration: '01:02',
        canSwitchCamera: false,
        audioOutputs: [],
        selectedAudioOutputId: '',
        isAudioOutputSupported: false,
        screenShare: {
          startScreenShare: async () => false,
          stopScreenShare: () => {},
          screenStream: null,
          screenShareState: 'idle',
          isScreenSharing: false,
          isScreenShareSupported: true,
          screenShareInfo: null,
          screenShareError: null,
          presenterName: 'Alice (You)',
        },
        onToggleMute: () => {},
        onToggleCamera: () => {},
        onSwitchCamera: () => {},
        onSelectAudioOutput: () => {},
        onLeaveCall: () => {},
        onEndCall: () => {},
        canEndForEveryone: true,
      }),
    );
    assert.match(html, /Leave Call/);
    assert.match(html, /End for Everyone/);
  });

  await test('34. CallControls disables Leave and End buttons while call termination is in flight', () => {
    const html = renderWithTooltip(
      React.createElement(CallControls, {
        callType: 'video',
        callMode: 'group',
        isMuted: false,
        isCameraOn: true,
        isScreenSharing: false,
        screenShareState: 'idle',
        isScreenShareSupported: true,
        isEndingCall: true,
        onToggleMute: () => {},
        onToggleCamera: () => {},
        onStartScreenShare: () => {},
        onStopScreenShare: () => {},
        onLeaveCall: () => {},
        onEndCall: () => {},
        canEndForEveryone: true,
      }),
    );
    const leaveBtn = html.match(/<button[^>]*aria-label="Leave Call"[^>]*>/);
    const endBtn = html.match(/<button[^>]*aria-label="End Call for Everyone"[^>]*>/);
    assert.ok(leaveBtn?.[0]?.includes('disabled=""'), 'Leave button must be disabled while ending');
    assert.ok(endBtn?.[0]?.includes('disabled=""'), 'End button must be disabled while ending');
  });

  await test('35. formatCallDuration formats mm:ss and hh:mm:ss cleanly across timer ticks', () => {
    assert.equal(formatCallDuration(0), '00:00');
    assert.equal(formatCallDuration(65), '01:05');
    assert.equal(formatCallDuration(3661), '01:01:01');
  });

  await test('36. Repeated disconnect and reconnect cleans up all tracks and resets stream caches', async () => {
    await livekitService.connect('wss://lk.test', 'tok-1', { callType: 'video' });
    const firstRoom = asMockRoom(livekitService.getRoom());
    const firstSnap = livekitService.getSnapshot();
    assert.ok(firstSnap.localVideoStream);

    await livekitService.disconnect();
    assert.equal((firstRoom as unknown as { listenersRemoved: boolean }).listenersRemoved, true);
    assert.equal((firstRoom as unknown as { disconnected: boolean }).disconnected, true);

    await livekitService.connect('wss://lk.test', 'tok-2', { callType: 'video' });
    const secondSnap = livekitService.getSnapshot();
    assert.ok(secondSnap.localVideoStream);
    assert.notStrictEqual(secondSnap.localVideoStream, firstSnap.localVideoStream);
  });

  console.log(`\nCalling Phase 4 Test Suite: ${passed}/36 tests passed.`);
}

runPhase4Tests().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
