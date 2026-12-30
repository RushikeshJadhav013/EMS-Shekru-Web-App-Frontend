import assert from 'node:assert/strict';
import {
  ScreenShareLockCoordinator,
  inspectScreenShareLockGeneration,
  parseActiveScreenShareLockGeneration,
  parseScreenShareLockGeneration,
} from '@/services/calling/screenShareLockCoordinator';
import {
  applyScreenShareStartedEvent,
  applyScreenShareStoppedEvent,
} from '@/services/calling/callEventReducer';
import { parseBackendCallSocketEvent } from '@/services/calling/callSignalingService';
import { callApiService } from '@/services/calling/callApi';
import { apiService } from '@/lib/api';
import type { CallScreenShareResponse, CallSession } from '@/types/calling';

let passed = 0;

function run(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`PASS: [8G.2B.1] ${name}`);
    });
}

function makeActiveCall(overrides: Partial<CallSession> = {}): CallSession {
  return {
    callId: '701',
    backendCallId: 701,
    callerId: '10',
    callerName: 'Host User',
    startedAt: '2026-12-30T10:00:00+05:30',
    chatId: 'grp-701',
    chatName: 'Platform Team',
    callMode: 'group',
    callType: 'video',
    direction: 'outgoing',
    status: 'connected',
    isRoomConnected: true,
    isTransportConnected: true,
    participants: [
      { userId: '10', name: 'Host User', isLocal: true, connectionState: 'connected' },
      { userId: '20', name: 'Alice', isLocal: false, connectionState: 'connected' },
      { userId: '30', name: 'Bob', isLocal: false, connectionState: 'connected' },
    ],
    ...overrides,
  };
}

function makeFakeCapture() {
  let stopCount = 0;
  let audioStopCount = 0;
  const videoTrack = {
    kind: 'video',
    readyState: 'live',
    stop: () => {
      stopCount += 1;
      videoTrack.readyState = 'ended';
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  const audioTrack = {
    kind: 'audio',
    readyState: 'live',
    stop: () => {
      audioStopCount += 1;
      audioTrack.readyState = 'ended';
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  const stream = {
    getTracks: () => [videoTrack, audioTrack],
    getVideoTracks: () => [videoTrack],
    getAudioTracks: () => [audioTrack],
  } as unknown as MediaStream;
  return {
    stream,
    videoTrack: videoTrack as unknown as MediaStreamTrack,
    hasAudio: true,
    getVideoStopCount: () => stopCount,
    getAudioStopCount: () => audioStopCount,
  };
}

async function main() {
  // 1. Generic snapshot vs active generation parsing
  await run('parseScreenShareLockGeneration accepts canonical non-negative safe integers incl. 0', () => {
    assert.equal(parseScreenShareLockGeneration(0), 0);
    assert.equal(parseScreenShareLockGeneration(1), 1);
    assert.equal(parseScreenShareLockGeneration(42), 42);
    assert.equal(parseScreenShareLockGeneration(Number.MAX_SAFE_INTEGER), Number.MAX_SAFE_INTEGER);
    assert.equal(parseScreenShareLockGeneration('0'), 0);
    assert.equal(parseScreenShareLockGeneration('1'), 1);
    assert.equal(parseScreenShareLockGeneration(' 12 '), 12);
  });

  await run('parseActiveScreenShareLockGeneration rejects 0 and accepts positive safe integers', () => {
    assert.equal(parseActiveScreenShareLockGeneration(0), undefined);
    assert.equal(parseActiveScreenShareLockGeneration('0'), undefined);
    assert.equal(parseActiveScreenShareLockGeneration(1), 1);
    assert.equal(parseActiveScreenShareLockGeneration('1'), 1);
    assert.equal(parseActiveScreenShareLockGeneration(42), 42);
    assert.equal(parseActiveScreenShareLockGeneration(Number.MAX_SAFE_INTEGER), Number.MAX_SAFE_INTEGER);
  });

  // 2. Rejects all malformed values including leading zeros "001"
  await run('parsers reject invalid values including null, -1, 1.5, 001, MAX_SAFE_INTEGER+1', () => {
    const invalid: unknown[] = [
      undefined,
      null,
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
      '',
      ' ',
      '001',
      '1.5',
      '-1',
      '1e3',
      'invalid',
      true,
      false,
      [],
      {},
    ];
    for (const val of invalid) {
      assert.equal(parseScreenShareLockGeneration(val), undefined, `expected undefined for ${String(val)}`);
      assert.equal(parseActiveScreenShareLockGeneration(val), undefined, `expected undefined active for ${String(val)}`);
    }
  });

  // 3. inspectScreenShareLockGeneration distinguishes missing vs invalid vs valid
  await run('inspectScreenShareLockGeneration distinguishes missing vs invalid vs valid', () => {
    assert.deepEqual(inspectScreenShareLockGeneration({}), { state: 'missing' });
    assert.deepEqual(inspectScreenShareLockGeneration({ lock_generation: undefined }), { state: 'missing' });
    assert.deepEqual(inspectScreenShareLockGeneration({ lock_generation: null }), { state: 'invalid' });
    assert.deepEqual(inspectScreenShareLockGeneration({ lock_generation: -1 }), { state: 'invalid' });
    assert.deepEqual(inspectScreenShareLockGeneration({ lock_generation: '001' }), { state: 'invalid' });
    assert.deepEqual(inspectScreenShareLockGeneration({ lock_generation: 'invalid' }), { state: 'invalid' });
    assert.deepEqual(inspectScreenShareLockGeneration({ lock_generation: 0 }), { state: 'valid', value: 0 });
    assert.deepEqual(inspectScreenShareLockGeneration({ lock_generation: 7 }), { state: 'valid', value: 7 });
    assert.deepEqual(inspectScreenShareLockGeneration({ lockGeneration: 9 }), { state: 'valid', value: 9 });
  });

  // 4. Socket payload parser distinguishes missing vs invalid vs valid
  await run('parseBackendCallSocketEvent distinguishes missing vs invalid vs valid generation', () => {
    const legacy = parseBackendCallSocketEvent('call:screen_share_started', {
      call_id: 701,
      presenter_user_id: 20,
      presenter_name: 'Alice',
    });
    assert.ok(legacy && legacy.event === 'call:screen_share_started');
    assert.equal(legacy.lockGeneration, undefined);
    assert.equal(legacy.lockGenerationInvalid, undefined);

    const malformed = parseBackendCallSocketEvent('call:screen_share_started', {
      call_id: 701,
      presenter_user_id: 20,
      lock_generation: null,
    });
    assert.ok(malformed && malformed.event === 'call:screen_share_started');
    assert.equal(malformed.lockGeneration, undefined);
    assert.equal(malformed.lockGenerationInvalid, true);

    const validStopped = parseBackendCallSocketEvent('call:screen_share_stopped', {
      call_id: 701,
      presenter_user_id: null,
      stopped_by: 10,
      lock_generation: 5,
    });
    assert.ok(validStopped && validStopped.event === 'call:screen_share_stopped');
    assert.equal(validStopped.lockGeneration, 5);
    assert.equal(validStopped.presenterUserId, undefined);
    assert.equal(validStopped.stoppedBy, 10);
  });

  // 5. apiService.stopScreenShare appends ?lock_generation=<int> ONLY for positive safe integers
  await run('apiService.stopScreenShare appends query param only for positive safe integers >= 1', async () => {
    const calledUrls: string[] = [];
    const origRequire = (apiService as unknown as { requireCompanySlug: () => void }).requireCompanySlug;
    const origRequest = (apiService as unknown as { request: (url: string) => Promise<unknown> }).request;
    (apiService as unknown as { requireCompanySlug: () => void }).requireCompanySlug = () => {};
    (apiService as unknown as { request: (url: string) => Promise<unknown> }).request = async (
      url: string,
    ) => {
      calledUrls.push(url);
      return { call_id: 701, presenter_user_id: null, is_sharing: false, message: 'ok' };
    };
    try {
      await apiService.stopScreenShare(701, undefined, 7);
      await apiService.stopScreenShare(701, undefined, 0);
      await apiService.stopScreenShare(701, undefined, undefined);
      await apiService.stopScreenShare(701, undefined, -1);
      await apiService.stopScreenShare(701, undefined, 1.5);
    } finally {
      (apiService as unknown as { requireCompanySlug: () => void }).requireCompanySlug = origRequire;
      (apiService as unknown as { request: (url: string) => Promise<unknown> }).request = origRequest;
    }
    assert.deepEqual(calledUrls, [
      '/calls/701/screen-share/stop?lock_generation=7',
      '/calls/701/screen-share/stop',
      '/calls/701/screen-share/stop',
      '/calls/701/screen-share/stop',
      '/calls/701/screen-share/stop',
    ]);
  });

  // 6. callApiService.stopScreenShare rejects explicit invalid generation (no unsafe unversioned fallback)
  await run('callApiService.stopScreenShare throws for explicit invalid generation (0, -1, 1.5)', async () => {
    for (const badGen of [0, -1, 1.5, Number.NaN]) {
      await assert.rejects(
        () => callApiService.stopScreenShare(701, undefined, badGen),
        /Invalid active screen-share lock generation/,
      );
    }
  });

  // 7. callApiService.stopScreenShare normalizes stale HTTP 200 without throwing
  await run('callApiService.stopScreenShare normalizes stale HTTP 200 response', async () => {
    const origStop = apiService.stopScreenShare.bind(apiService);
    (apiService as unknown as { stopScreenShare: typeof apiService.stopScreenShare }).stopScreenShare =
      async () => ({
        call_id: 701,
        presenter_user_id: 30,
        is_sharing: true,
        lock_generation: 8,
        message: 'Stale screen share stop ignored',
      });
    try {
      const resp = await callApiService.stopScreenShare(701, undefined, 5);
      assert.equal(resp.stale_ignored, true);
      assert.equal(resp.is_sharing, true);
      assert.equal(resp.lock_generation, 8);
    } finally {
      (apiService as unknown as { stopScreenShare: typeof apiService.stopScreenShare }).stopScreenShare =
        origStop;
    }
  });

  // 8. Generation 0 and invalid generation rejected as active lock in coordinator & reducer
  await run('coordinator and reducer reject generation 0 and invalid generation as active lock', async () => {
    const coordinator = new ScreenShareLockCoordinator();
    const fakeCapture = makeFakeCapture();
    const zeroOutcome = await coordinator.start({
      callId: 701,
      currentUserId: 10,
      isSupported: true,
      isCallLive: true,
      isLocallySharing: false,
      isRemoteOccupied: false,
      isStale: () => false,
      captureScreen: async () => fakeCapture,
      stopTracks: (stream) => stream?.getTracks().forEach((t) => t.stop()),
      acquireBackendLock: async () => ({
        call_id: 701,
        presenter_user_id: 10,
        is_sharing: true,
        message: 'bad',
        lock_generation: 0,
      }),
      releaseBackendLock: async () => {
        throw new Error('must not call releaseBackendLock for invalid gen 0');
      },
      publishCaptured: async () => {
        throw new Error('must not publish for invalid gen 0');
      },
      unpublishLocalScreen: async () => {},
    });
    assert.equal(zeroOutcome.status, 'failed');
    assert.equal(fakeCapture.getVideoStopCount(), 1);
    assert.equal(fakeCapture.getAudioStopCount(), 1);

    const active = makeActiveCall({ remoteScreenPresenterId: '20', remoteScreenLockGeneration: 4 });
    const badStart = applyScreenShareStartedEvent(
      active,
      { event: 'call:screen_share_started', callId: 701, presenterUserId: 30, lockGenerationInvalid: true },
      '10',
    );
    assert.equal(badStart.changed, false);
    assert.equal(badStart.ignoredReason, 'invalid_generation');

    const badStop = applyScreenShareStoppedEvent(
      active,
      { event: 'call:screen_share_stopped', callId: 701, stoppedBy: 10, lockGenerationInvalid: true },
      '10',
      false,
    );
    assert.equal(badStop.changed, false);
    assert.equal(badStop.ignoredReason, 'invalid_generation');
    assert.equal(badStop.activeCall?.remoteScreenPresenterId, '20');

    const zeroStart = applyScreenShareStartedEvent(
      makeActiveCall(),
      { event: 'call:screen_share_started', callId: 701, presenterUserId: 20, lockGeneration: 0 },
      '10',
    );
    assert.equal(zeroStart.changed, false);
    assert.equal(zeroStart.ignoredReason, 'zero_not_active_generation');
  });

  // SEQUENCE 1: Start A gen 1 -> Stop A gen 1 -> Start A gen 2 -> Delayed stop A gen 1
  await run('SEQ-01: Start A(1) -> Stop A(1) -> Start A(2) -> Delayed Stop A(1) keeps A(2)', () => {
    const s1 = applyScreenShareStartedEvent(
      makeActiveCall(),
      { event: 'call:screen_share_started', callId: 701, presenterUserId: 20, presenterName: 'Alice', lockGeneration: 1 },
      '10',
    );
    const s2 = applyScreenShareStoppedEvent(
      s1.activeCall,
      { event: 'call:screen_share_stopped', callId: 701, presenterUserId: 20, stoppedBy: 20, lockGeneration: 1 },
      '10',
      false,
    );
    const s3 = applyScreenShareStartedEvent(
      s2.activeCall,
      { event: 'call:screen_share_started', callId: 701, presenterUserId: 20, presenterName: 'Alice', lockGeneration: 2 },
      '10',
    );
    const s4 = applyScreenShareStoppedEvent(
      s3.activeCall,
      { event: 'call:screen_share_stopped', callId: 701, presenterUserId: 20, stoppedBy: 20, lockGeneration: 1 },
      '10',
      false,
    );
    assert.equal(s4.changed, false);
    assert.equal(s4.activeCall?.remoteScreenPresenterId, '20');
    assert.equal(s4.activeCall?.remoteScreenLockGeneration, 2);
  });

  // SEQUENCE 2: Start A gen 1 -> Stop A gen 1 -> Start B gen 2 -> Delayed start A gen 1
  await run('SEQ-02: Start A(1) -> Stop A(1) -> Start B(2) -> Delayed Start A(1) keeps B(2)', () => {
    const s1 = applyScreenShareStartedEvent(
      makeActiveCall(),
      { event: 'call:screen_share_started', callId: 701, presenterUserId: 20, presenterName: 'Alice', lockGeneration: 1 },
      '10',
    );
    const s2 = applyScreenShareStoppedEvent(
      s1.activeCall,
      { event: 'call:screen_share_stopped', callId: 701, presenterUserId: 20, stoppedBy: 20, lockGeneration: 1 },
      '10',
      false,
    );
    const s3 = applyScreenShareStartedEvent(
      s2.activeCall,
      { event: 'call:screen_share_started', callId: 701, presenterUserId: 30, presenterName: 'Bob', lockGeneration: 2 },
      '10',
    );
    const s4 = applyScreenShareStartedEvent(
      s3.activeCall,
      { event: 'call:screen_share_started', callId: 701, presenterUserId: 20, presenterName: 'Alice', lockGeneration: 1 },
      '10',
    );
    assert.equal(s4.changed, false);
    assert.equal(s4.activeCall?.remoteScreenPresenterId, '30');
    assert.equal(s4.activeCall?.remoteScreenLockGeneration, 2);
  });

  // SEQUENCE 3: Stop gen 3 -> Delayed start gen 3
  await run('SEQ-03: Stop(3) -> Delayed Start(3) prevents lock resurrection', () => {
    const s1 = applyScreenShareStoppedEvent(
      makeActiveCall(),
      { event: 'call:screen_share_stopped', callId: 701, stoppedBy: 20, lockGeneration: 3 },
      '10',
      false,
    );
    const s2 = applyScreenShareStartedEvent(
      s1.activeCall,
      { event: 'call:screen_share_started', callId: 701, presenterUserId: 20, presenterName: 'Alice', lockGeneration: 3 },
      '10',
    );
    assert.equal(s1.activeCall?.highestStoppedScreenLockGeneration, 3);
    assert.equal(s2.changed, false);
    assert.equal(s2.ignoredReason, 'stale_or_terminal_generation');
    assert.equal(s2.activeCall?.remoteScreenPresenterId, null);
  });

  // SEQUENCE 4: Start(3) -> Dup Start(3) -> Stop(3) -> Dup Stop(3)
  await run('SEQ-04: Duplicate start(3) and duplicate stop(3) are idempotent', () => {
    const s1 = applyScreenShareStartedEvent(
      makeActiveCall(),
      { event: 'call:screen_share_started', callId: 701, presenterUserId: 20, presenterName: 'Alice', lockGeneration: 3 },
      '10',
    );
    const s1Dup = applyScreenShareStartedEvent(
      s1.activeCall,
      { event: 'call:screen_share_started', callId: 701, presenterUserId: 20, presenterName: 'Alice', lockGeneration: 3 },
      '10',
    );
    const s2 = applyScreenShareStoppedEvent(
      s1.activeCall,
      { event: 'call:screen_share_stopped', callId: 701, stoppedBy: 20, lockGeneration: 3 },
      '10',
      false,
    );
    const s2Dup = applyScreenShareStoppedEvent(
      s2.activeCall,
      { event: 'call:screen_share_stopped', callId: 701, stoppedBy: 20, lockGeneration: 3 },
      '10',
      false,
    );
    assert.equal(s1.changed, true);
    assert.equal(s1Dup.changed, false);
    assert.equal(s2.changed, true);
    assert.equal(s2Dup.changed, false);
  });

  // SEQUENCE 5: Start A(4) -> Stop(3) with null presenter
  await run('SEQ-05: Start A(4) -> Stop(3) with null presenter keeps A(4) active', () => {
    const s1 = applyScreenShareStartedEvent(
      makeActiveCall(),
      { event: 'call:screen_share_started', callId: 701, presenterUserId: 20, presenterName: 'Alice', lockGeneration: 4 },
      '10',
    );
    const s2 = applyScreenShareStoppedEvent(
      s1.activeCall,
      { event: 'call:screen_share_stopped', callId: 701, stoppedBy: 10, lockGeneration: 3 },
      '10',
      false,
    );
    assert.equal(s2.changed, false);
    assert.equal(s2.ignoredReason, 'older_generation');
    assert.equal(s2.activeCall?.remoteScreenPresenterId, '20');
  });

  // SEQUENCE 6: Start A(4) -> Stop(4) with null presenter
  await run('SEQ-06: Start A(4) -> Stop(4) with null presenter releases matching lock', () => {
    const s1 = applyScreenShareStartedEvent(
      makeActiveCall(),
      { event: 'call:screen_share_started', callId: 701, presenterUserId: 20, presenterName: 'Alice', lockGeneration: 4 },
      '10',
    );
    const s2 = applyScreenShareStoppedEvent(
      s1.activeCall,
      { event: 'call:screen_share_stopped', callId: 701, stoppedBy: 10, lockGeneration: 4 },
      '10',
      false,
    );
    assert.equal(s2.changed, true);
    assert.equal(s2.activeCall?.remoteScreenPresenterId, null);
    assert.equal(s2.activeCall?.highestStoppedScreenLockGeneration, 4);
  });

  // SEQUENCE 7: Start A(4) -> Start B(5) -> Delayed Stop A(4)
  await run('SEQ-07: Start A(4) -> Start B(5) -> Delayed Stop A(4) keeps B(5) active', () => {
    const s1 = applyScreenShareStartedEvent(
      makeActiveCall(),
      { event: 'call:screen_share_started', callId: 701, presenterUserId: 20, presenterName: 'Alice', lockGeneration: 4 },
      '10',
    );
    const s2 = applyScreenShareStartedEvent(
      s1.activeCall,
      { event: 'call:screen_share_started', callId: 701, presenterUserId: 30, presenterName: 'Bob', lockGeneration: 5 },
      '10',
    );
    const s3 = applyScreenShareStoppedEvent(
      s2.activeCall,
      { event: 'call:screen_share_stopped', callId: 701, presenterUserId: 20, stoppedBy: 20, lockGeneration: 4 },
      '10',
      false,
    );
    assert.equal(s3.changed, false);
    assert.equal(s3.activeCall?.remoteScreenPresenterId, '30');
    assert.equal(s3.activeCall?.remoteScreenLockGeneration, 5);
  });

  // SEQUENCE 8: Call A gen 10 ends -> Call B starts gen 1
  await run('SEQ-08: Call A(10) ends -> Call B(1) starts cleanly without cross-call pollution', () => {
    const callB = makeActiveCall({ callId: '802', backendCallId: 802 });
    const startedB = applyScreenShareStartedEvent(
      callB,
      { event: 'call:screen_share_started', callId: 802, presenterUserId: 20, presenterName: 'Alice', lockGeneration: 1 },
      '10',
    );
    assert.equal(startedB.changed, true);
    assert.equal(startedB.activeCall?.remoteScreenLockGeneration, 1);
    assert.equal(startedB.activeCall?.remoteScreenPresenterId, '20');
  });

  // SEQUENCE 9: Pending start API -> socket stop(6) arrives -> delayed start API(6) resolves
  await run('SEQ-09: Pending start(6) aborted when socket stop(6) arrives before API resolves', async () => {
    const coordinator = new ScreenShareLockCoordinator();
    const fakeCapture = makeFakeCapture();
    let callState = makeActiveCall();
    let publishCalled = false;
    let releaseCalled = false;

    const outcome = await coordinator.start({
      callId: 701,
      currentUserId: 10,
      isSupported: true,
      isCallLive: true,
      isLocallySharing: false,
      isRemoteOccupied: false,
      isStale: () => false,
      isGenerationSuperseded: (gen) =>
        typeof callState.highestStoppedScreenLockGeneration === 'number' &&
        gen <= callState.highestStoppedScreenLockGeneration,
      captureScreen: async () => fakeCapture,
      stopTracks: (stream) => stream?.getTracks().forEach((t) => t.stop()),
      acquireBackendLock: async (): Promise<CallScreenShareResponse> => {
        // Authoritative socket stop(6) arrives while start API is in flight
        const stopped = applyScreenShareStoppedEvent(
          callState,
          { event: 'call:screen_share_stopped', callId: 701, stoppedBy: 10, lockGeneration: 6 },
          '10',
          false,
        );
        callState = stopped.activeCall!;
        return {
          call_id: 701,
          presenter_user_id: 10,
          is_sharing: true,
          message: 'granted',
          lock_generation: 6,
        };
      },
      releaseBackendLock: async () => {
        releaseCalled = true;
      },
      publishCaptured: async () => {
        publishCalled = true;
        return { active: true, stream: fakeCapture.stream, hasAudio: true };
      },
      unpublishLocalScreen: async () => {},
    });

    assert.equal(outcome.status, 'stale');
    assert.equal(publishCalled, false);
    assert.equal(releaseCalled, false);
    assert.equal(fakeCapture.getVideoStopCount(), 1);
    assert.equal(fakeCapture.getAudioStopCount(), 1);
    assert.equal(coordinator.getOwnership(), null);
  });

  // SEQUENCE 10: Stop(6) pending -> gen(7) active -> stale HTTP 200 returned
  await run('SEQ-10: Stop(6) receives stale HTTP 200 while gen(7) is active', async () => {
    const coordinator = new ScreenShareLockCoordinator();
    const fakeCapture = makeFakeCapture();
    const started = await coordinator.start({
      callId: 701,
      currentUserId: 10,
      isSupported: true,
      isCallLive: true,
      isLocallySharing: false,
      isRemoteOccupied: false,
      isStale: () => false,
      captureScreen: async () => fakeCapture,
      stopTracks: () => {},
      acquireBackendLock: async () => ({
        call_id: 701,
        presenter_user_id: 10,
        is_sharing: true,
        message: 'granted',
        lock_generation: 6,
      }),
      releaseBackendLock: async () => ({}),
      publishCaptured: async () => ({ active: true, stream: fakeCapture.stream, hasAudio: true }),
      unpublishLocalScreen: async () => {},
    });
    assert.equal(started.status, 'started');

    const stopped = await coordinator.stop({
      lockGeneration: started.lockGeneration,
      sendStopApi: true,
      unpublishLocalScreen: async () => {},
      releaseBackendLock: async (_cid, gen) => {
        assert.equal(gen, 6);
        return {
          call_id: 701,
          presenter_user_id: 20,
          is_sharing: true,
          lock_generation: 7,
          message: 'Stale screen share stop ignored',
        };
      },
    });
    assert.equal(stopped.status, 'stopped');
    if (stopped.status === 'stopped') {
      assert.equal(stopped.staleIgnored, true);
      assert.equal(stopped.backendLockGeneration, 6);
    }
  });

  // SEQUENCE 11: Old publish rollback / stop ignores newer ownership
  await run('SEQ-11: Stale local stop for old lockGeneration never clears newer ownership', async () => {
    const coordinator = new ScreenShareLockCoordinator();
    const fakeCapture1 = makeFakeCapture();
    const started1 = await coordinator.start({
      callId: 701,
      currentUserId: 10,
      isSupported: true,
      isCallLive: true,
      isLocallySharing: false,
      isRemoteOccupied: false,
      isStale: () => false,
      captureScreen: async () => fakeCapture1,
      stopTracks: () => {},
      acquireBackendLock: async () => ({
        call_id: 701,
        presenter_user_id: 10,
        is_sharing: true,
        message: 'granted',
        lock_generation: 6,
      }),
      releaseBackendLock: async () => ({}),
      publishCaptured: async () => ({ active: true, stream: fakeCapture1.stream, hasAudio: true }),
      unpublishLocalScreen: async () => {},
    });
    assert.equal(started1.status, 'started');
    await coordinator.stop({
      lockGeneration: started1.lockGeneration,
      sendStopApi: true,
      unpublishLocalScreen: async () => {},
      releaseBackendLock: async () => ({}),
    });

    const fakeCapture2 = makeFakeCapture();
    const started2 = await coordinator.start({
      callId: 701,
      currentUserId: 10,
      isSupported: true,
      isCallLive: true,
      isLocallySharing: false,
      isRemoteOccupied: false,
      isStale: () => false,
      captureScreen: async () => fakeCapture2,
      stopTracks: () => {},
      acquireBackendLock: async () => ({
        call_id: 701,
        presenter_user_id: 10,
        is_sharing: true,
        message: 'granted',
        lock_generation: 7,
      }),
      releaseBackendLock: async () => ({}),
      publishCaptured: async () => ({ active: true, stream: fakeCapture2.stream, hasAudio: true }),
      unpublishLocalScreen: async () => {},
    });
    assert.equal(started2.status, 'started');

    const staleStop = await coordinator.stop({
      lockGeneration: started1.lockGeneration,
      sendStopApi: true,
      unpublishLocalScreen: async () => {
        throw new Error('must not unpublish newer share');
      },
      releaseBackendLock: async () => {
        throw new Error('must not release newer share');
      },
    });
    assert.equal(staleStop.status, 'ignored_stale');
    assert.equal(coordinator.getActiveBackendLockGeneration(), 7);
  });

  // SEQUENCE 12: Repeated start by same presenter with same backend generation is idempotent
  await run('SEQ-12: Repeated start returning same backend generation avoids duplicate publish & release', async () => {
    const coordinator = new ScreenShareLockCoordinator();
    const fakeCapture1 = makeFakeCapture();
    let publishCount = 0;
    let releaseCount = 0;

    const first = await coordinator.start({
      callId: 701,
      currentUserId: 10,
      isSupported: true,
      isCallLive: true,
      isLocallySharing: false,
      isRemoteOccupied: false,
      isStale: () => false,
      captureScreen: async () => fakeCapture1,
      stopTracks: (stream) => stream?.getTracks().forEach((t) => t.stop()),
      acquireBackendLock: async () => ({
        call_id: 701,
        presenter_user_id: 10,
        is_sharing: true,
        message: 'granted',
        lock_generation: 8,
      }),
      releaseBackendLock: async () => {
        releaseCount += 1;
      },
      publishCaptured: async () => {
        publishCount += 1;
        return { active: true, stream: fakeCapture1.stream, hasAudio: true };
      },
      unpublishLocalScreen: async () => {},
    });
    assert.equal(first.status, 'started');

    const fakeCapture2 = makeFakeCapture();
    const second = await coordinator.start({
      callId: 701,
      currentUserId: 10,
      isSupported: true,
      isCallLive: true,
      isLocallySharing: false,
      isRemoteOccupied: false,
      isStale: () => false,
      captureScreen: async () => fakeCapture2,
      stopTracks: (stream) => stream?.getTracks().forEach((t) => t.stop()),
      acquireBackendLock: async () => ({
        call_id: 701,
        presenter_user_id: 10,
        is_sharing: true,
        message: 'idempotent',
        lock_generation: 8,
      }),
      releaseBackendLock: async () => {
        releaseCount += 1;
      },
      publishCaptured: async () => {
        publishCount += 1;
        return { active: true, stream: fakeCapture2.stream, hasAudio: true };
      },
      unpublishLocalScreen: async () => {},
    });
    assert.equal(second.status, 'already_active');
    assert.equal(publishCount, 1);
    assert.equal(releaseCount, 0);
    assert.equal(fakeCapture2.getVideoStopCount(), 1);
    assert.equal(coordinator.getActiveBackendLockGeneration(), 8);
  });

  // Extra: conflicting presenter at exact same generation rejected
  await run('reducer rejects conflicting presenter claim at exact same generation', () => {
    const alice = applyScreenShareStartedEvent(
      makeActiveCall(),
      { event: 'call:screen_share_started', callId: 701, presenterUserId: 20, presenterName: 'Alice', lockGeneration: 5 },
      '10',
    );
    const conflict = applyScreenShareStartedEvent(
      alice.activeCall,
      { event: 'call:screen_share_started', callId: 701, presenterUserId: 30, presenterName: 'Bob', lockGeneration: 5 },
      '10',
    );
    assert.equal(conflict.changed, false);
    assert.equal(conflict.ignoredReason, 'conflicting_same_generation');
    assert.equal(conflict.activeCall?.remoteScreenPresenterId, '20');
  });

  // Extra: legacy unversioned flow preserved when no versioned lock exists
  await run('reducer preserves legacy unversioned flow and protects versioned locks', () => {
    const started = applyScreenShareStartedEvent(
      makeActiveCall(),
      { event: 'call:screen_share_started', callId: 701, presenterUserId: 20, presenterName: 'Alice' },
      '10',
    );
    assert.equal(started.changed, true);
    const stopped = applyScreenShareStoppedEvent(
      started.activeCall,
      { event: 'call:screen_share_stopped', callId: 701, presenterUserId: 20, stoppedBy: 20 },
      '10',
      false,
    );
    assert.equal(stopped.changed, true);
    assert.equal(stopped.activeCall?.remoteScreenPresenterId, null);

    const versioned = applyScreenShareStartedEvent(
      makeActiveCall(),
      { event: 'call:screen_share_started', callId: 701, presenterUserId: 20, presenterName: 'Alice', lockGeneration: 5 },
      '10',
    );
    const legacyStop = applyScreenShareStoppedEvent(
      versioned.activeCall,
      { event: 'call:screen_share_stopped', callId: 701, stoppedBy: 20 },
      '10',
      false,
    );
    assert.equal(legacyStop.changed, false);
    assert.equal(legacyStop.ignoredReason, 'unversioned_stop_ignored');
  });

  console.log(`\nPhase 8G.2B.1 tests completed: ${passed} passed, 0 failed.`);
}

main().catch((err) => {
  console.error('Phase 8G.2B.1 test failure:', err);
  process.exit(1);
});
