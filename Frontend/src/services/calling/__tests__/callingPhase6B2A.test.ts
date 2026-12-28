import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  installGlobalMocks,
  makeFakeJwt,
  resetBrowserEnvMocks,
  resetMockLiveKitBehavior,
  storageMap,
} from './testMocks';

installGlobalMocks();

import { apiService } from '@/lib/api';
import { callApiService } from '@/services/calling/callApi';
import {
  BACKEND_CALL_SOCKET_EVENTS,
  parseBackendCallSocketEvent,
} from '@/services/calling/callSignalingService';
import {
  applyScreenShareStartedEvent,
  applyScreenShareStoppedEvent,
} from '@/services/calling/callEventReducer';
import { ScreenShareLockCoordinator } from '@/services/calling/screenShareLockCoordinator';
import { SCREEN_SHARE_OCCUPIED_MESSAGE, livekitService } from '@/services/calling/livekitService';
import { mapCallErrorMessage } from '@/utils/safeUserError';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ScreenShareButton } from '@/components/chat/calling/ScreenShareButton';
import { VideoCallScreen } from '@/components/chat/calling/VideoCallScreen';
import { GroupCallScreen } from '@/components/chat/calling/GroupCallScreen';
import type { CallSession } from '@/types/calling';

interface FakeTrack {
  id: string;
  kind: 'video' | 'audio';
  readyState: 'live' | 'ended';
  stopped: boolean;
  onended: (() => void) | null;
  stop: () => void;
  addEventListener: (event: string, cb: () => void) => void;
  removeEventListener: (event: string, cb: () => void) => void;
  emitEnded: () => void;
  getSettings: () => { displaySurface: string };
}

function createFakeTrack(kind: 'video' | 'audio'): FakeTrack {
  const listeners = new Set<() => void>();
  const track: FakeTrack = {
    id: `${kind}-${Math.random().toString(36).slice(2)}`,
    kind,
    readyState: 'live',
    stopped: false,
    onended: null,
    stop() {
      track.stopped = true;
      track.readyState = 'ended';
    },
    addEventListener(event: string, cb: () => void) {
      if (event === 'ended') listeners.add(cb);
    },
    removeEventListener(event: string, cb: () => void) {
      if (event === 'ended') listeners.delete(cb);
    },
    emitEnded() {
      track.readyState = 'ended';
      listeners.forEach((cb) => cb());
    },
    getSettings() {
      return { displaySurface: 'monitor' };
    },
  };
  return track;
}

function createFakeCapture(withAudio = false) {
  const videoTrack = createFakeTrack('video');
  const audioTrack = withAudio ? createFakeTrack('audio') : null;
  const allTracks = audioTrack ? [videoTrack, audioTrack] : [videoTrack];

  const stream = {
    id: `stream-${Math.random().toString(36).slice(2)}`,
    getTracks: () => allTracks,
    getVideoTracks: () => [videoTrack],
    getAudioTracks: () => (audioTrack ? [audioTrack] : []),
  } as unknown as MediaStream;

  return {
    capture: {
      stream,
      hasAudio: Boolean(audioTrack),
      displaySurface: 'monitor',
    },
    videoTrack,
    audioTrack,
  };
}

function makeFakeCallSession(overrides: Partial<CallSession> = {}): CallSession {
  return {
    callId: '701',
    backendCallId: 701,
    roomName: 'room-701',
    chatId: 'chat-10',
    chatName: 'Engineering Sync',
    callType: 'video',
    callMode: 'group',
    direction: 'outgoing',
    status: 'connected',
    callerId: '1',
    callerName: 'Alice Host',
    startedAt: '2026-12-28T10:00:00+05:30',
    connectedAt: '2026-12-28T10:00:05+05:30',
    participants: [
      {
        userId: '1',
        name: 'Alice Host',
        isLocal: true,
        connectionState: 'connected',
      },
      {
        userId: '2',
        name: 'Bob Member',
        isLocal: false,
        connectionState: 'connected',
      },
    ],
    isTransportConnected: true,
    isRoomConnected: true,
    ...overrides,
  };
}

function createHttpError(status: number, message: string, code?: string) {
  const err = new Error(message) as Error & { status?: number; code?: string };
  err.status = status;
  if (code) err.code = code;
  return err;
}

async function run(): Promise<void> {
  let passed = 0;
  let failed = 0;

  async function runTest(id: string, description: string, fn: () => void | Promise<void>) {
    resetBrowserEnvMocks();
    resetMockLiveKitBehavior();
    storageMap.clear();
    try {
      await fn();
      passed += 1;
      console.log(`PASS [${id}] ${description}`);
    } catch (err) {
      failed += 1;
      console.error(`FAIL [${id}] ${description}:`, err);
    }
  }

  await runTest(
    '6B2A-01',
    'acquires backend presenter lock strictly after capture and before LiveKit publish',
    async () => {
      const coordinator = new ScreenShareLockCoordinator();
      const events: string[] = [];
      const fake = createFakeCapture(true);

      const outcome = await coordinator.start({
        callId: 701,
        currentUserId: 1,
        isSupported: true,
        isCallLive: true,
        isLocallySharing: false,
        isRemoteOccupied: false,
        isStale: () => false,
        captureScreen: async () => {
          events.push('capture');
          return fake.capture;
        },
        stopTracks: (s) => {
          s?.getTracks().forEach((t) => t.stop());
        },
        acquireBackendLock: async (cid) => {
          events.push(`lock:${cid}`);
          return {
            call_id: cid,
            presenter_user_id: 1,
            is_sharing: true,
            message: 'Screen share started',
          };
        },
        releaseBackendLock: async () => {
          events.push('unlock');
        },
        publishCaptured: async (cap) => {
          events.push('publish');
          return {
            active: true,
            stream: cap.stream,
            displaySurface: cap.displaySurface,
            hasAudio: cap.hasAudio,
          };
        },
        unpublishLocalScreen: async () => {
          events.push('unpublish');
        },
      });

      assert.equal(outcome.status, 'started');
      assert.deepEqual(events, ['capture', 'lock:701', 'publish']);
      assert.equal(coordinator.isLocallyOwningLock(701), true);
      assert.equal(fake.videoTrack.stopped, false);
    },
  );

  await runTest(
    '6B2A-02',
    'capture cancellation makes zero backend API calls and zero LiveKit publishes',
    async () => {
      const coordinator = new ScreenShareLockCoordinator();
      let apiStartCount = 0;
      let publishCount = 0;

      const cancelErr = new Error('Permission denied by user');
      cancelErr.name = 'NotAllowedError';

      const outcome = await coordinator.start({
        callId: 701,
        currentUserId: 1,
        isSupported: true,
        isCallLive: true,
        isLocallySharing: false,
        isRemoteOccupied: false,
        isStale: () => false,
        captureScreen: async () => {
          throw cancelErr;
        },
        stopTracks: () => {},
        acquireBackendLock: async () => {
          apiStartCount += 1;
          throw new Error('should not call');
        },
        releaseBackendLock: async () => {},
        publishCaptured: async () => {
          publishCount += 1;
          throw new Error('should not publish');
        },
        unpublishLocalScreen: async () => {},
      });

      assert.equal(outcome.status, 'cancelled');
      assert.equal(apiStartCount, 0);
      assert.equal(publishCount, 0);
      assert.equal(coordinator.isLocallyOwningLock(), false);
    },
  );

  await runTest(
    '6B2A-03',
    'backend 409 Conflict stops unused capture tracks, blocks LiveKit publish, and surfaces occupied error',
    async () => {
      const coordinator = new ScreenShareLockCoordinator();
      const fake = createFakeCapture();
      let publishCalls = 0;
      let stopApiCalls = 0;

      const outcome = await coordinator.start({
        callId: 701,
        currentUserId: 2,
        isSupported: true,
        isCallLive: true,
        isLocallySharing: false,
        isRemoteOccupied: false,
        isStale: () => false,
        captureScreen: async () => fake.capture,
        stopTracks: (s) => s?.getTracks().forEach((t) => t.stop()),
        acquireBackendLock: async () => {
          throw createHttpError(409, 'Another participant is already sharing their screen.');
        },
        releaseBackendLock: async () => {
          stopApiCalls += 1;
        },
        publishCaptured: async () => {
          publishCalls += 1;
          throw new Error('should not publish');
        },
        unpublishLocalScreen: async () => {},
      });

      assert.equal(outcome.status, 'occupied');
      if (outcome.status === 'occupied') {
        assert.equal(outcome.errorMessage, SCREEN_SHARE_OCCUPIED_MESSAGE);
      }
      assert.equal(fake.videoTrack.stopped, true);
      assert.equal(publishCalls, 0);
      assert.equal(stopApiCalls, 0);
    },
  );

  await runTest(
    '6B2A-04',
    'backend 403 Forbidden stops capture tracks, avoids LiveKit publish, and returns permission message',
    async () => {
      const coordinator = new ScreenShareLockCoordinator();
      const fake = createFakeCapture();
      let publishCalls = 0;

      const outcome = await coordinator.start({
        callId: 701,
        currentUserId: 2,
        isSupported: true,
        isCallLive: true,
        isLocallySharing: false,
        isRemoteOccupied: false,
        isStale: () => false,
        captureScreen: async () => fake.capture,
        stopTracks: (s) => s?.getTracks().forEach((t) => t.stop()),
        acquireBackendLock: async () => {
          throw createHttpError(403, 'Not permitted to share screen');
        },
        releaseBackendLock: async () => {},
        publishCaptured: async () => {
          publishCalls += 1;
          throw new Error('must not publish');
        },
        unpublishLocalScreen: async () => {},
      });

      assert.equal(outcome.status, 'forbidden');
      if (outcome.status === 'forbidden') {
        assert.match(outcome.errorMessage, /not permitted/i);
      }
      assert.equal(fake.videoTrack.stopped, true);
      assert.equal(publishCalls, 0);
    },
  );

  await runTest(
    '6B2A-05',
    'backend 404/503/network error stops capture and does NOT silently bypass lock to LiveKit',
    async () => {
      const coordinator = new ScreenShareLockCoordinator();
      let publishCalls = 0;

      for (const err of [
        createHttpError(404, 'Not found'),
        createHttpError(503, 'Service unavailable'),
        Object.assign(new Error('Failed to fetch'), { isNetworkError: true }),
      ]) {
        const fake = createFakeCapture();
        const outcome = await coordinator.start({
          callId: 701,
          currentUserId: 1,
          isSupported: true,
          isCallLive: true,
          isLocallySharing: false,
          isRemoteOccupied: false,
          isStale: () => false,
          captureScreen: async () => fake.capture,
          stopTracks: (s) => s?.getTracks().forEach((t) => t.stop()),
          acquireBackendLock: async () => {
            throw err;
          },
          releaseBackendLock: async () => {},
          publishCaptured: async () => {
            publishCalls += 1;
            throw new Error('no bypass allowed');
          },
          unpublishLocalScreen: async () => {},
        });

        assert.equal(outcome.status, 'unavailable');
        if (outcome.status === 'unavailable') {
          assert.equal(
            outcome.errorMessage,
            'Screen sharing service is temporarily unavailable. Please try again.',
          );
        }
        assert.equal(fake.videoTrack.stopped, true);
      }
      assert.equal(publishCalls, 0);
    },
  );

  await runTest(
    '6B2A-06',
    'LiveKit publish failure after lock grant stops tracks and rolls back backend lock cleanly',
    async () => {
      const coordinator = new ScreenShareLockCoordinator();
      const fake = createFakeCapture();
      let releaseCount = 0;
      let unpublishCount = 0;

      const outcome = await coordinator.start({
        callId: 701,
        currentUserId: 1,
        isSupported: true,
        isCallLive: true,
        isLocallySharing: false,
        isRemoteOccupied: false,
        isStale: () => false,
        captureScreen: async () => fake.capture,
        stopTracks: (s) => s?.getTracks().forEach((t) => t.stop()),
        acquireBackendLock: async (cid) => ({
          call_id: cid,
          presenter_user_id: 1,
          is_sharing: true,
          message: 'Locked',
        }),
        releaseBackendLock: async () => {
          releaseCount += 1;
        },
        publishCaptured: async () => {
          throw new Error('LiveKit publish failed');
        },
        unpublishLocalScreen: async () => {
          unpublishCount += 1;
        },
      });

      assert.equal(outcome.status, 'failed');
      assert.equal(fake.videoTrack.stopped, true);
      assert.equal(unpublishCount, 1);
      assert.equal(releaseCount, 1);
      assert.equal(coordinator.isLocallyOwningLock(), false);
    },
  );

  await runTest(
    '6B2A-07',
    'simultaneous start requests result in only Presenter A holding lock and Presenter B blocked by 409',
    async () => {
      let backendHolder: number | null = null;
      const publishedBy: number[] = [];

      const coordA = new ScreenShareLockCoordinator();
      const coordB = new ScreenShareLockCoordinator();
      const capA = createFakeCapture();
      const capB = createFakeCapture();

      const sharedAcquire = async (uid: number, callId: number) => {
        if (backendHolder !== null) {
          throw createHttpError(409, 'Another participant is already sharing their screen.');
        }
        backendHolder = uid;
        return { call_id: callId, presenter_user_id: uid, is_sharing: true, message: 'OK' };
      };

      const [resA, resB] = await Promise.all([
        coordA.start({
          callId: 701,
          currentUserId: 1,
          isSupported: true,
          isCallLive: true,
          isLocallySharing: false,
          isRemoteOccupied: false,
          isStale: () => false,
          captureScreen: async () => capA.capture,
          stopTracks: (s) => s?.getTracks().forEach((t) => t.stop()),
          acquireBackendLock: (cid) => sharedAcquire(1, cid),
          releaseBackendLock: async () => {
            if (backendHolder === 1) backendHolder = null;
          },
          publishCaptured: async (cap) => {
            publishedBy.push(1);
            return { active: true, stream: cap.stream, hasAudio: false };
          },
          unpublishLocalScreen: async () => {},
        }),
        coordB.start({
          callId: 701,
          currentUserId: 2,
          isSupported: true,
          isCallLive: true,
          isLocallySharing: false,
          isRemoteOccupied: false,
          isStale: () => false,
          captureScreen: async () => capB.capture,
          stopTracks: (s) => s?.getTracks().forEach((t) => t.stop()),
          acquireBackendLock: (cid) => sharedAcquire(2, cid),
          releaseBackendLock: async () => {},
          publishCaptured: async (cap) => {
            publishedBy.push(2);
            return { active: true, stream: cap.stream, hasAudio: false };
          },
          unpublishLocalScreen: async () => {},
        }),
      ]);

      assert.equal(resA.status, 'started');
      assert.equal(resB.status, 'occupied');
      assert.deepEqual(publishedBy, [1]);
      assert.equal(backendHolder, 1);
      assert.equal(capB.videoTrack.stopped, true);
      assert.equal(capA.videoTrack.stopped, false);
    },
  );

  await runTest(
    '6B2A-08',
    'duplicate rapid start click while start is in flight is rejected without duplicate API calls',
    async () => {
      const coordinator = new ScreenShareLockCoordinator();
      const fake = createFakeCapture();
      let resolveCapture!: () => void;
      let startCalls = 0;

      const p1 = coordinator.start({
        callId: 701,
        currentUserId: 1,
        isSupported: true,
        isCallLive: true,
        isLocallySharing: false,
        isRemoteOccupied: false,
        isStale: () => false,
        captureScreen: () =>
          new Promise((resolve) => {
            resolveCapture = () => resolve(fake.capture);
          }),
        stopTracks: (s) => s?.getTracks().forEach((t) => t.stop()),
        acquireBackendLock: async (cid) => {
          startCalls += 1;
          return { call_id: cid, presenter_user_id: 1, is_sharing: true, message: 'OK' };
        },
        releaseBackendLock: async () => {},
        publishCaptured: async (cap) => ({ active: true, stream: cap.stream, hasAudio: false }),
        unpublishLocalScreen: async () => {},
      });

      const p2 = coordinator.start({
        callId: 701,
        currentUserId: 1,
        isSupported: true,
        isCallLive: true,
        isLocallySharing: false,
        isRemoteOccupied: false,
        isStale: () => false,
        captureScreen: async () => fake.capture,
        stopTracks: () => {},
        acquireBackendLock: async () => {
          startCalls += 1;
          throw new Error('duplicate lock call');
        },
        releaseBackendLock: async () => {},
        publishCaptured: async () => ({ active: true, stream: fake.capture.stream, hasAudio: false }),
        unpublishLocalScreen: async () => {},
      });

      assert.equal((await p2).status, 'in_flight');
      resolveCapture();
      assert.equal((await p1).status, 'started');
      assert.equal(startCalls, 1);
    },
  );

  await runTest(
    '6B2A-09',
    'Stop Sharing unpublishes screen share and calls POST /screen-share/stop once',
    async () => {
      const coordinator = new ScreenShareLockCoordinator();
      const fake = createFakeCapture();
      let releaseCount = 0;
      let unpublishCount = 0;

      const started = await coordinator.start({
        callId: 701,
        currentUserId: 1,
        isSupported: true,
        isCallLive: true,
        isLocallySharing: false,
        isRemoteOccupied: false,
        isStale: () => false,
        captureScreen: async () => fake.capture,
        stopTracks: () => {},
        acquireBackendLock: async (cid) => ({
          call_id: cid,
          presenter_user_id: 1,
          is_sharing: true,
          message: 'OK',
        }),
        releaseBackendLock: async () => {},
        publishCaptured: async (cap) => ({ active: true, stream: cap.stream, hasAudio: false }),
        unpublishLocalScreen: async () => {},
      });
      assert.equal(started.status, 'started');

      const stopRes = await coordinator.stop({
        lockGeneration: started.status === 'started' ? started.lockGeneration : undefined,
        sendStopApi: true,
        unpublishLocalScreen: async () => {
          unpublishCount += 1;
        },
        releaseBackendLock: async () => {
          releaseCount += 1;
        },
      });

      assert.equal(stopRes.status, 'stopped');
      assert.equal(stopRes.apiCalled, true);
      assert.equal(unpublishCount, 1);
      assert.equal(releaseCount, 1);
      assert.equal(coordinator.isLocallyOwningLock(), false);
    },
  );

  await runTest(
    '6B2A-10',
    'concurrent browser-native ended and LocalTrackUnpublished events trigger POST /screen-share/stop strictly ONCE',
    async () => {
      const coordinator = new ScreenShareLockCoordinator();
      const fake = createFakeCapture();
      let stopApiCount = 0;

      const started = await coordinator.start({
        callId: 701,
        currentUserId: 1,
        isSupported: true,
        isCallLive: true,
        isLocallySharing: false,
        isRemoteOccupied: false,
        isStale: () => false,
        captureScreen: async () => fake.capture,
        stopTracks: () => {},
        acquireBackendLock: async (cid) => ({
          call_id: cid,
          presenter_user_id: 1,
          is_sharing: true,
          message: 'OK',
        }),
        releaseBackendLock: async () => {},
        publishCaptured: async (cap) => ({ active: true, stream: cap.stream, hasAudio: false }),
        unpublishLocalScreen: async () => {},
      });
      const lockGen = started.status === 'started' ? started.lockGeneration : undefined;

      const [r1, r2, r3] = await Promise.all([
        coordinator.stop({
          lockGeneration: lockGen,
          sendStopApi: true,
          unpublishLocalScreen: async () => {},
          releaseBackendLock: async () => {
            stopApiCount += 1;
          },
        }),
        coordinator.stop({
          lockGeneration: lockGen,
          sendStopApi: true,
          unpublishLocalScreen: async () => {},
          releaseBackendLock: async () => {
            stopApiCount += 1;
          },
        }),
        coordinator.stop({
          lockGeneration: lockGen,
          sendStopApi: true,
          unpublishLocalScreen: async () => {},
          releaseBackendLock: async () => {
            stopApiCount += 1;
          },
        }),
      ]);

      assert.equal(r1.status, 'stopped');
      assert.equal(r2.status, 'already_stopping');
      assert.equal(r3.status, 'already_stopping');
      assert.equal(stopApiCount, 1);
    },
  );

  await runTest(
    '6B2A-11',
    'call:screen_share_started locks remote UI immediately for non-presenters',
    () => {
      const session = makeFakeCallSession();
      const transition = applyScreenShareStartedEvent(
        session,
        {
          event: 'call:screen_share_started',
          callId: 701,
          presenterUserId: 2,
          presenterName: 'Bob Member',
        },
        '1',
      );

      assert.equal(transition.changed, true);
      assert.equal(transition.shouldStopLocalPresenter, false);
      assert.equal(transition.activeCall?.remoteScreenPresenterId, '2');
      assert.equal(transition.activeCall?.remoteScreenPresenterName, 'Bob Member');
      const bob = transition.activeCall?.participants.find((p) => p.userId === '2');
      assert.equal(bob?.isScreenSharing, true);
    },
  );

  await runTest(
    '6B2A-12',
    'call:screen_share_stopped clears remote presenter lock and re-enables Share Screen',
    () => {
      const session = makeFakeCallSession({
        remoteScreenPresenterId: '2',
        remoteScreenPresenterName: 'Bob Member',
      });
      const transition = applyScreenShareStoppedEvent(
        session,
        {
          event: 'call:screen_share_stopped',
          callId: 701,
          presenterUserId: 2,
          stoppedBy: 2,
        },
        '1',
        false,
      );

      assert.equal(transition.changed, true);
      assert.equal(transition.shouldStopLocalPresenter, false);
      assert.equal(transition.activeCall?.remoteScreenPresenterId, null);
      assert.equal(transition.activeCall?.remoteScreenPresenterName, null);
      assert.equal(transition.activeCall?.remoteScreenShare, null);
    },
  );

  await runTest(
    '6B2A-13',
    'creator-initiated remote stop of local presenter stops local tracks without redundant /screen-share/stop call',
    async () => {
      const session = makeFakeCallSession();
      const transition = applyScreenShareStoppedEvent(
        session,
        {
          event: 'call:screen_share_stopped',
          callId: 701,
          presenterUserId: 2,
          stoppedBy: 1, // Alice creator stopped Bob's screen share
        },
        '2',
        true,
      );

      assert.equal(transition.changed, true);
      assert.equal(transition.shouldStopLocalPresenter, true);
      assert.match(transition.noticeMessage || '', /host/i);

      const coordinator = new ScreenShareLockCoordinator();
      const fake = createFakeCapture();
      const started = await coordinator.start({
        callId: 701,
        currentUserId: 2,
        isSupported: true,
        isCallLive: true,
        isLocallySharing: false,
        isRemoteOccupied: false,
        isStale: () => false,
        captureScreen: async () => fake.capture,
        stopTracks: () => {},
        acquireBackendLock: async (cid) => ({
          call_id: cid,
          presenter_user_id: 2,
          is_sharing: true,
          message: 'OK',
        }),
        releaseBackendLock: async () => {},
        publishCaptured: async (cap) => ({ active: true, stream: cap.stream, hasAudio: false }),
        unpublishLocalScreen: async () => {},
      });

      let stopApiCount = 0;
      let unpublishCount = 0;
      await coordinator.stop({
        lockGeneration: started.status === 'started' ? started.lockGeneration : undefined,
        sendStopApi: false, // creator already cleared lock server-side
        unpublishLocalScreen: async () => {
          unpublishCount += 1;
        },
        releaseBackendLock: async () => {
          stopApiCount += 1;
        },
      });
      assert.equal(unpublishCount, 1);
      assert.equal(stopApiCount, 0);
    },
  );

  await runTest(
    '6B2A-14',
    'unauthorized non-creator stop 403 maps to explicit permission error message',
    () => {
      const msg = mapCallErrorMessage(
        createHttpError(403, 'Only the presenter or call creator can stop screen share'),
        'screen_share',
      );
      assert.equal(msg, 'Only the active presenter or call creator can stop this screen share.');
    },
  );

  await runTest(
    '6B2A-15',
    'presenter cleanup on leaveCall stops share once and resets lock',
    async () => {
      const coordinator = new ScreenShareLockCoordinator();
      const fake = createFakeCapture();
      let stopApiCount = 0;

      const started = await coordinator.start({
        callId: 701,
        currentUserId: 1,
        isSupported: true,
        isCallLive: true,
        isLocallySharing: false,
        isRemoteOccupied: false,
        isStale: () => false,
        captureScreen: async () => fake.capture,
        stopTracks: () => {},
        acquireBackendLock: async (cid) => ({
          call_id: cid,
          presenter_user_id: 1,
          is_sharing: true,
          message: 'OK',
        }),
        releaseBackendLock: async () => {},
        publishCaptured: async (cap) => ({ active: true, stream: cap.stream, hasAudio: false }),
        unpublishLocalScreen: async () => {},
      });
      const lockGen = started.status === 'started' ? started.lockGeneration : undefined;

      // Simulate leaveCall stopping screen share followed by room LocalTrackUnpublished event
      await coordinator.stop({
        lockGeneration: lockGen,
        sendStopApi: true,
        unpublishLocalScreen: async () => {},
        releaseBackendLock: async () => {
          stopApiCount += 1;
        },
      });
      const followUp = await coordinator.stop({
        lockGeneration: lockGen,
        sendStopApi: true,
        unpublishLocalScreen: async () => {},
        releaseBackendLock: async () => {
          stopApiCount += 1;
        },
      });

      assert.equal(stopApiCount, 1);
      assert.equal(followUp.status, 'ignored_stale');
    },
  );

  await runTest(
    '6B2A-16',
    'call termination reset() clears local lock ownership cleanly without orphan stop calls',
    async () => {
      const coordinator = new ScreenShareLockCoordinator();
      const fake = createFakeCapture();
      await coordinator.start({
        callId: 701,
        currentUserId: 1,
        isSupported: true,
        isCallLive: true,
        isLocallySharing: false,
        isRemoteOccupied: false,
        isStale: () => false,
        captureScreen: async () => fake.capture,
        stopTracks: () => {},
        acquireBackendLock: async (cid) => ({
          call_id: cid,
          presenter_user_id: 1,
          is_sharing: true,
          message: 'OK',
        }),
        releaseBackendLock: async () => {},
        publishCaptured: async (cap) => ({ active: true, stream: cap.stream, hasAudio: false }),
        unpublishLocalScreen: async () => {},
      });

      coordinator.reset();
      assert.equal(coordinator.isLocallyOwningLock(701), false);
      assert.equal(coordinator.getOwnership(), null);
    },
  );

  await runTest(
    '6B2A-17',
    'duplicate, mismatched call_id, and out-of-order screen-share socket events are ignored safely',
    () => {
      const session = makeFakeCallSession({
        remoteScreenPresenterId: '2',
        remoteScreenPresenterName: 'Bob Member',
      });

      // Wrong call_id
      const wrongCall = applyScreenShareStartedEvent(
        session,
        { event: 'call:screen_share_started', callId: 999, presenterUserId: 3, presenterName: 'Eve' },
        '1',
      );
      assert.equal(wrongCall.changed, false);

      // Duplicate started for same presenter
      const dupStart = applyScreenShareStartedEvent(
        session,
        { event: 'call:screen_share_started', callId: 701, presenterUserId: 2, presenterName: 'Bob Member' },
        '1',
      );
      assert.equal(dupStart.changed, false);

      // Stopped when already idle (out-of-order / duplicate)
      const idleSession = makeFakeCallSession();
      const dupStop = applyScreenShareStoppedEvent(
        idleSession,
        { event: 'call:screen_share_stopped', callId: 701, presenterUserId: 2 },
        '1',
        false,
      );
      assert.equal(dupStop.changed, false);
    },
  );

  await runTest(
    '6B2A-18',
    'room/call becomes stale during backend lock request -> immediately releases lock, stops capture, skips publish',
    async () => {
      const coordinator = new ScreenShareLockCoordinator();
      const fake = createFakeCapture();
      let stale = false;
      let rollbackReleaseCalls = 0;
      let publishCalls = 0;

      const outcome = await coordinator.start({
        callId: 701,
        currentUserId: 1,
        isSupported: true,
        isCallLive: true,
        isLocallySharing: false,
        isRemoteOccupied: false,
        isStale: () => stale,
        captureScreen: async () => fake.capture,
        stopTracks: (s) => s?.getTracks().forEach((t) => t.stop()),
        acquireBackendLock: async (cid) => {
          stale = true; // call ended/unmounted while API request was in flight
          return {
            call_id: cid,
            presenter_user_id: 1,
            is_sharing: true,
            message: 'Granted late',
          };
        },
        releaseBackendLock: async () => {
          rollbackReleaseCalls += 1;
        },
        publishCaptured: async () => {
          publishCalls += 1;
          throw new Error('must not publish on stale call');
        },
        unpublishLocalScreen: async () => {},
      });

      assert.equal(outcome.status, 'stale');
      assert.equal(fake.videoTrack.stopped, true);
      assert.equal(rollbackReleaseCalls, 1);
      assert.equal(publishCalls, 0);
    },
  );

  await runTest(
    '6B2A-19',
    'LiveKit publishCapturedScreenShare & disable screen share never stop mic or camera publications',
    async () => {
      const publishedSources: string[] = [];
      const unpublishedTracks: unknown[] = [];
      const fake = createFakeCapture(true);

      const micTrack = { kind: 'audio', stopCalled: false, stop() { this.stopCalled = true; }, mediaStreamTrack: createFakeTrack('audio') };
      const camTrack = { kind: 'video', stopCalled: false, stop() { this.stopCalled = true; }, mediaStreamTrack: createFakeTrack('video') };
      const pubMap = new Map<string, unknown>([
        ['mic-pub', { source: 'microphone', track: micTrack, isMuted: false }],
        ['cam-pub', { source: 'camera', track: camTrack, isMuted: false }],
      ]);

      const mockRoom = {
        state: 'connected',
        remoteParticipants: new Map(),
        localParticipant: {
          identity: '1',
          name: 'Alice',
          trackPublications: pubMap,
          getTrackPublication(source: string) {
            return Array.from(pubMap.values()).find(
              (pub) => (pub as { source?: string }).source === source,
            );
          },
          async publishTrack(track: FakeTrack, opts?: { source?: string }) {
            publishedSources.push(String(opts?.source || 'unknown'));
            const key = opts?.source === 'screen_share_audio' ? 'screen-audio-pub' : 'screen-video-pub';
            pubMap.set(key, {
              source: opts?.source,
              track: { mediaStreamTrack: track, stop: () => track.stop() },
              isMuted: false,
            });
          },
          async unpublishTrack(track: unknown) {
            unpublishedTracks.push(track);
            if (track === fake.videoTrack) pubMap.delete('screen-video-pub');
            if (track === fake.audioTrack) pubMap.delete('screen-audio-pub');
          },
          async setScreenShareEnabled(enabled: boolean) {
            if (!enabled) {
              pubMap.delete('screen-video-pub');
              pubMap.delete('screen-audio-pub');
            }
          },
        },
      };

      const svc = livekitService as unknown as {
        room: unknown;
        snapshot: unknown;
        syncSnapshot: () => void;
        publishCapturedScreenShare: typeof livekitService.publishCapturedScreenShare;
        setScreenShareEnabled: typeof livekitService.setScreenShareEnabled;
      };
      svc.room = mockRoom;
      svc.syncSnapshot();

      const pubRes = await livekitService.publishCapturedScreenShare(fake.capture);
      assert.equal(pubRes.active, true);
      assert.deepEqual(publishedSources, ['screen_share', 'screen_share_audio']);
      assert.equal(micTrack.stopCalled, false);
      assert.equal(camTrack.stopCalled, false);

      await livekitService.setScreenShareEnabled(false);
      assert.equal(micTrack.stopCalled, false);
      assert.equal(camTrack.stopCalled, false);
      assert.equal(pubMap.has('mic-pub'), true);
      assert.equal(pubMap.has('cam-pub'), true);
      svc.room = null;
      svc.syncSnapshot();
    },
  );

  await runTest(
    '6B2A-20',
    'apiService & callApiService hit company-scoped /calls/{id}/screen-share/start|stop with valid response check',
    async () => {
      storageMap.set('token', makeFakeJwt(Math.floor(Date.now() / 1000) + 3600));
      storageMap.set('company_slug', 'shekru-labs');

      const fetchCalls: Array<{ url: string; method: string }> = [];
      const origFetch = globalThis.fetch;
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method || 'GET';
        fetchCalls.push({ url, method });
        const isStart = url.endsWith('/calls/701/screen-share/start');
        const bodyObj = isStart
          ? { call_id: 701, presenter_user_id: 1, is_sharing: true, message: 'Started' }
          : { call_id: 701, presenter_user_id: 1, is_sharing: false, message: 'Stopped' };
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => bodyObj,
          text: async () => JSON.stringify(bodyObj),
        } as unknown as Response;
      }) as typeof fetch;

      try {
        const startResp = await callApiService.startScreenShare(701);
        assert.equal(startResp.call_id, 701);
        assert.equal(startResp.presenter_user_id, 1);
        assert.equal(startResp.is_sharing, true);

        const stopResp = await callApiService.stopScreenShare(701);
        assert.equal(stopResp.call_id, 701);
        assert.equal(stopResp.is_sharing, false);

        assert.equal(fetchCalls[0].method, 'POST');
        assert.match(fetchCalls[0].url, /\/shekru-labs\/calls\/701\/screen-share\/start$/);
        assert.equal(fetchCalls[1].method, 'POST');
        assert.match(fetchCalls[1].url, /\/shekru-labs\/calls\/701\/screen-share\/stop$/);
        assert.equal(typeof apiService.startScreenShare, 'function');
      } finally {
        globalThis.fetch = origFetch;
      }
    },
  );

  await runTest(
    '6B2A-21',
    'ScreenShareButton & call screens render exact single-presenter state labels and disable rules',
    () => {
      const renderBtn = (props: React.ComponentProps<typeof ScreenShareButton>) =>
        renderToStaticMarkup(
          React.createElement(TooltipProvider, null, React.createElement(ScreenShareButton, props)),
        );

      const idleHtml = renderBtn({
        isSharing: false,
        screenShareState: 'idle',
        isSupported: true,
        onStart: () => {},
        onStop: () => {},
      });
      assert.match(idleHtml, /Share Screen/);

      const startingHtml = renderBtn({
        isSharing: false,
        screenShareState: 'requesting',
        isSupported: true,
        onStart: () => {},
        onStop: () => {},
      });
      assert.match(startingHtml, /Starting Screen Share/);
      assert.match(startingHtml, /disabled/);

      const stoppingHtml = renderBtn({
        isSharing: true,
        screenShareState: 'stopping',
        isSupported: true,
        onStart: () => {},
        onStop: () => {},
      });
      assert.match(stoppingHtml, /Stopping Screen Share/);
      assert.match(stoppingHtml, /disabled/);

      const activeHtml = renderBtn({
        isSharing: true,
        screenShareState: 'active',
        isSupported: true,
        onStart: () => {},
        onStop: () => {},
      });
      assert.match(activeHtml, /Stop Sharing/);

      const occupiedHtml = renderBtn({
        isSharing: false,
        screenShareState: 'idle',
        isSupported: true,
        remotePresenterName: 'Bob Member',
        onStart: () => {},
        onStop: () => {},
      });
      assert.match(occupiedHtml, /Another participant is sharing/);
      assert.match(occupiedHtml, /disabled/);

      const unavailableHtml = renderBtn({
        isSharing: false,
        screenShareState: 'failed',
        isSupported: false,
        isUnavailable: true,
        onStart: () => {},
        onStop: () => {},
      });
      assert.match(unavailableHtml, /Screen sharing temporarily unavailable/);
      assert.match(unavailableHtml, /disabled/);

      // Creator remote stop button on GroupCallScreen when remote presenter active
      const groupHtml = renderToStaticMarkup(
        React.createElement(
          TooltipProvider,
          null,
          React.createElement(GroupCallScreen, {
            call: makeFakeCallSession({
              remoteScreenPresenterId: '2',
              remoteScreenPresenterName: 'Bob Member',
              remoteScreenShare: {
                presenterId: '2',
                presenterName: 'Bob Member',
                stream: null as unknown as MediaStream,
              },
            }),
            isMuted: false,
            isCameraOn: true,
            formattedDuration: '00:15',
            canSwitchCamera: false,
            audioOutputs: [],
            selectedAudioOutputId: '',
            isAudioOutputSupported: false,
            screenShare: {
              startScreenShare: async () => true,
              stopScreenShare: () => {},
              stopRemoteScreenShare: async () => true,
              canStopRemoteScreenShare: true,
              screenStream: null,
              screenShareState: 'idle',
              isScreenSharing: false,
              isScreenShareSupported: true,
              screenShareInfo: null,
              screenShareError: null,
              presenterName: 'Alice Host (You)',
              remotePresenterName: 'Bob Member',
            },
            onToggleMute: () => {},
            onToggleCamera: () => {},
            onSwitchCamera: () => {},
            onSelectAudioOutput: () => {},
            onLeaveCall: () => {},
            onEndCall: () => {},
            canEndForEveryone: true,
          }),
        ),
      );
      assert.match(groupHtml, /Stop Presenter/);
      assert.match(groupHtml, /Another participant is sharing/);

      // VideoCallScreen smoke check with remote screen share lock
      const videoHtml = renderToStaticMarkup(
        React.createElement(
          TooltipProvider,
          null,
          React.createElement(VideoCallScreen, {
            call: makeFakeCallSession({
              callMode: 'individual',
              remoteScreenPresenterId: '2',
              remoteScreenPresenterName: 'Bob Member',
            }),
            isMuted: false,
            isCameraOn: true,
            formattedDuration: '00:15',
            canSwitchCamera: false,
            audioOutputs: [],
            selectedAudioOutputId: '',
            isAudioOutputSupported: false,
            screenShare: {
              startScreenShare: async () => true,
              stopScreenShare: () => {},
              screenStream: null,
              screenShareState: 'idle',
              isScreenSharing: false,
              isScreenShareSupported: true,
              screenShareInfo: null,
              screenShareError: null,
              presenterName: 'Alice Host (You)',
              remotePresenterName: 'Bob Member',
            },
            onToggleMute: () => {},
            onToggleCamera: () => {},
            onSwitchCamera: () => {},
            onSelectAudioOutput: () => {},
            onEndCall: () => {},
          }),
        ),
      );
      assert.match(videoHtml, /Another participant is sharing/);
    },
  );

  await runTest(
    '6B2A-22',
    'callSignalingService parses call:screen_share_started and call:screen_share_stopped cleanly',
    () => {
      assert.ok(BACKEND_CALL_SOCKET_EVENTS.includes('call:screen_share_started'));
      assert.ok(BACKEND_CALL_SOCKET_EVENTS.includes('call:screen_share_stopped'));

      const started = parseBackendCallSocketEvent('call:screen_share_started', {
        call_id: 701,
        presenter_user_id: 42,
        presenter_name: 'Priya Sharma',
        company_slug: 'shekru-labs',
      });
      assert.deepEqual(started, {
        event: 'call:screen_share_started',
        callId: 701,
        presenterUserId: 42,
        presenterName: 'Priya Sharma',
        companySlug: 'shekru-labs',
        timestamp: undefined,
        status: undefined,
      });

      const stopped = parseBackendCallSocketEvent('call:screen_share_stopped', {
        call_id: 701,
        stopped_by: 1,
        presenter_user_id: 42,
      });
      assert.deepEqual(stopped, {
        event: 'call:screen_share_stopped',
        callId: 701,
        stoppedBy: 1,
        presenterUserId: 42,
        companySlug: undefined,
        timestamp: undefined,
        status: undefined,
      });

      assert.equal(parseBackendCallSocketEvent('call:screen_share_started', { presenter_user_id: 1 }), null);
    },
  );

  await runTest(
    '6B2A-23',
    'stale lockGeneration stop cleanup never releases a newer presentation lock',
    async () => {
      const coordinator = new ScreenShareLockCoordinator();
      const cap1 = createFakeCapture();
      const cap2 = createFakeCapture();
      let stopCalls = 0;

      const s1 = await coordinator.start({
        callId: 701,
        currentUserId: 1,
        isSupported: true,
        isCallLive: true,
        isLocallySharing: false,
        isRemoteOccupied: false,
        isStale: () => false,
        captureScreen: async () => cap1.capture,
        stopTracks: () => {},
        acquireBackendLock: async (cid) => ({ call_id: cid, presenter_user_id: 1, is_sharing: true, message: '1' }),
        releaseBackendLock: async () => {},
        publishCaptured: async (cap) => ({ active: true, stream: cap.stream, hasAudio: false }),
        unpublishLocalScreen: async () => {},
      });
      const gen1 = s1.status === 'started' ? s1.lockGeneration : -1;

      await coordinator.stop({
        lockGeneration: gen1,
        sendStopApi: true,
        unpublishLocalScreen: async () => {},
        releaseBackendLock: async () => {},
      });

      const s2 = await coordinator.start({
        callId: 701,
        currentUserId: 1,
        isSupported: true,
        isCallLive: true,
        isLocallySharing: false,
        isRemoteOccupied: false,
        isStale: () => false,
        captureScreen: async () => cap2.capture,
        stopTracks: () => {},
        acquireBackendLock: async (cid) => ({ call_id: cid, presenter_user_id: 1, is_sharing: true, message: '2' }),
        releaseBackendLock: async () => {},
        publishCaptured: async (cap) => ({ active: true, stream: cap.stream, hasAudio: false }),
        unpublishLocalScreen: async () => {},
      });
      const gen2 = s2.status === 'started' ? s2.lockGeneration : -1;
      assert.ok(gen2 > gen1);

      // Late cleanup from gen1 tries to stop -> MUST be ignored
      const staleStop = await coordinator.stop({
        lockGeneration: gen1,
        sendStopApi: true,
        unpublishLocalScreen: async () => {},
        releaseBackendLock: async () => {
          stopCalls += 1;
        },
      });
      assert.equal(staleStop.status, 'ignored_stale');
      assert.equal(stopCalls, 0);
      assert.equal(coordinator.isLocallyOwningLock(701), true);
    },
  );

  await runTest(
    '6B2A-24',
    'non-owner stop never calls POST /screen-share/stop when remote participant owns presenter lock',
    async () => {
      const coordinator = new ScreenShareLockCoordinator();
      let stopApiCount = 0;

      const res = await coordinator.stop({
        isRemoteLockedByOther: true,
        sendStopApi: true,
        unpublishLocalScreen: async () => {},
        releaseBackendLock: async () => {
          stopApiCount += 1;
        },
      });

      assert.equal(res.status, 'ignored_remote_owner');
      assert.equal(stopApiCount, 0);
    },
  );

  console.log(`\nSUMMARY Phase 6B.2A: ${passed} passed, ${failed} failed (total ${passed + failed})`);
  if (failed > 0) {
    process.exit(1);
  }
}

void run();
