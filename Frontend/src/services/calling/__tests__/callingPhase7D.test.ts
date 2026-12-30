import assert from 'node:assert/strict';
import {
  applyScreenShareStartedEvent,
  applyScreenShareStoppedEvent,
} from '@/services/calling/callEventReducer';
import { ScreenShareLockCoordinator } from '@/services/calling/screenShareLockCoordinator';
import type { CallSession } from '@/types/calling';

let passed = 0;

function run(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`PASS: [7D] ${name}`);
    });
}

function makeCall(overrides: Partial<CallSession> = {}): CallSession {
  return {
    callId: '600',
    backendCallId: 600,
    chatId: 'group-1',
    chatName: 'Engineering',
    callType: 'video',
    callMode: 'group',
    direction: 'outgoing',
    status: 'connected',
    callerId: '1',
    callerName: 'Host',
    startedAt: '2026-12-29T10:00:00+05:30',
    participants: [
      { userId: '1', name: 'Host', isLocal: true, connectionState: 'connected' },
      { userId: '10', name: 'Presenter A', isLocal: false, connectionState: 'connected' },
      { userId: '20', name: 'Presenter B', isLocal: false, connectionState: 'connected' },
    ],
    isTransportConnected: true,
    isAccepted: true,
    ...overrides,
  };
}

function makeFakeStream(readyState: 'live' | 'ended' = 'live') {
  const track = {
    readyState,
    addEventListener() {},
    removeEventListener() {},
    stop() {},
  };
  return {
    getVideoTracks: () => [track],
    getTracks: () => [track],
  } as unknown as MediaStream;
}

async function main() {
  // 1-6. Socket presenter race conditions
  await run('late stop for Presenter A does NOT clear Presenter B active lock', () => {
    const withB = applyScreenShareStartedEvent(
      makeCall(),
      { event: 'call:screen_share_started', callId: 600, presenterUserId: 20, presenterName: 'Presenter B' },
      '1',
      'Presenter B',
    ).activeCall;
    assert.equal(withB?.remoteScreenPresenterId, '20');

    const afterLateA = applyScreenShareStoppedEvent(
      withB,
      { event: 'call:screen_share_stopped', callId: 600, presenterUserId: 10, stoppedBy: 10 },
      '1',
      false,
    );
    assert.equal(afterLateA.changed, false);
    assert.equal(afterLateA.activeCall?.remoteScreenPresenterId, '20');
    assert.equal(afterLateA.activeCall?.remoteScreenPresenterName, 'Presenter B');
  });

  await run('local stop echo arriving while Presenter B shares does NOT clear Presenter B', () => {
    const withB = makeCall({
      remoteScreenPresenterId: '20',
      remoteScreenPresenterName: 'Presenter B',
    });
    const res = applyScreenShareStoppedEvent(
      withB,
      { event: 'call:screen_share_stopped', callId: 600, presenterUserId: 1, stoppedBy: 1 },
      '1',
      false,
    );
    assert.equal(res.changed, false);
    assert.equal(res.activeCall?.remoteScreenPresenterId, '20');
  });

  await run('matching remote presenter stop clears lock, name, and track', () => {
    const withA = makeCall({
      remoteScreenPresenterId: '10',
      remoteScreenPresenterName: 'Presenter A',
    });
    const res = applyScreenShareStoppedEvent(
      withA,
      { event: 'call:screen_share_stopped', callId: 600, presenterUserId: 10, stoppedBy: 10 },
      '1',
      false,
    );
    assert.equal(res.changed, true);
    assert.equal(res.activeCall?.remoteScreenPresenterId, null);
    assert.equal(res.activeCall?.remoteScreenPresenterName, null);
    assert.equal(res.activeCall?.remoteScreenShare, null);
  });

  await run('host remote stop instructs local presenter to unpublish cleanly', () => {
    const res = applyScreenShareStoppedEvent(
      makeCall(),
      { event: 'call:screen_share_stopped', callId: 600, presenterUserId: 1, stoppedBy: 99 },
      '1',
      true,
    );
    assert.equal(res.changed, true);
    assert.equal(res.shouldStopLocalPresenter, true);
    assert.ok(res.noticeMessage);
  });

  await run('duplicate stop event when no lock exists is a safe no-op', () => {
    const res = applyScreenShareStoppedEvent(
      makeCall(),
      { event: 'call:screen_share_stopped', callId: 600, presenterUserId: 10, stoppedBy: 10 },
      '1',
      false,
    );
    assert.equal(res.changed, false);
    assert.equal(res.shouldStopLocalPresenter, false);
  });

  await run('mismatched callId stop/start events are ignored safely', () => {
    const active = makeCall({ remoteScreenPresenterId: '10', remoteScreenPresenterName: 'Presenter A' });
    const startOther = applyScreenShareStartedEvent(
      active,
      { event: 'call:screen_share_started', callId: 999, presenterUserId: 20, presenterName: 'Presenter B' },
      '1',
    );
    const stopOther = applyScreenShareStoppedEvent(
      active,
      { event: 'call:screen_share_stopped', callId: 999, presenterUserId: 10, stoppedBy: 10 },
      '1',
      false,
    );
    assert.equal(startOther.changed, false);
    assert.equal(stopOther.changed, false);
    assert.equal(stopOther.activeCall?.remoteScreenPresenterId, '10');
  });

  // 7-14. ScreenShareLockCoordinator lifecycle & race protection
  await run('409 conflict stops unused captured tracks and skips publish', async () => {
    const coordinator = new ScreenShareLockCoordinator();
    let tracksStopped = false;
    let published = false;
    const outcome = await coordinator.start({
      callId: 600,
      currentUserId: 1,
      isSupported: true,
      isCallLive: true,
      isLocallySharing: false,
      isRemoteOccupied: false,
      isStale: () => false,
      captureScreen: async () => ({ stream: makeFakeStream(), hasAudio: false }),
      stopTracks: () => { tracksStopped = true; },
      acquireBackendLock: async () => { throw Object.assign(new Error('Conflict'), { status: 409 }); },
      releaseBackendLock: async () => {},
      publishCaptured: async () => { published = true; return { active: true, stream: makeFakeStream(), hasAudio: false }; },
      unpublishLocalScreen: async () => {},
    });
    assert.equal(outcome.status, 'occupied');
    assert.equal(tracksStopped, true);
    assert.equal(published, false);
  });

  await run('user capture cancellation calls no backend lock API', async () => {
    const coordinator = new ScreenShareLockCoordinator();
    let lockCalled = false;
    const outcome = await coordinator.start({
      callId: 600,
      currentUserId: 1,
      isSupported: true,
      isCallLive: true,
      isLocallySharing: false,
      isRemoteOccupied: false,
      isStale: () => false,
      captureScreen: async () => { throw Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' }); },
      stopTracks: () => {},
      acquireBackendLock: async () => { lockCalled = true; return { call_id: 600, is_sharing: true, presenter_user_id: 1, message: 'ok' }; },
      releaseBackendLock: async () => {},
      publishCaptured: async () => ({ active: true, stream: makeFakeStream(), hasAudio: false }),
      unpublishLocalScreen: async () => {},
    });
    assert.equal(outcome.status, 'cancelled');
    assert.equal(lockCalled, false);
  });

  await run('early-ended capture track cancels without calling backend lock API', async () => {
    const coordinator = new ScreenShareLockCoordinator();
    let lockCalled = false;
    let stopped = false;
    const outcome = await coordinator.start({
      callId: 600,
      currentUserId: 1,
      isSupported: true,
      isCallLive: true,
      isLocallySharing: false,
      isRemoteOccupied: false,
      isStale: () => false,
      captureScreen: async () => ({ stream: makeFakeStream('ended'), hasAudio: false }),
      stopTracks: () => { stopped = true; },
      acquireBackendLock: async () => { lockCalled = true; return { call_id: 600, is_sharing: true, presenter_user_id: 1, message: 'ok' }; },
      releaseBackendLock: async () => {},
      publishCaptured: async () => ({ active: true, stream: makeFakeStream(), hasAudio: false }),
      unpublishLocalScreen: async () => {},
    });
    assert.equal(outcome.status, 'cancelled');
    assert.equal(stopped, true);
    assert.equal(lockCalled, false);
  });

  await run('publish failure rolls back acquired backend lock cleanly', async () => {
    const coordinator = new ScreenShareLockCoordinator();
    let released = false;
    const outcome = await coordinator.start({
      callId: 600,
      currentUserId: 1,
      isSupported: true,
      isCallLive: true,
      isLocallySharing: false,
      isRemoteOccupied: false,
      isStale: () => false,
      captureScreen: async () => ({ stream: makeFakeStream(), hasAudio: false }),
      stopTracks: () => {},
      acquireBackendLock: async () => ({ call_id: 600, is_sharing: true, presenter_user_id: 1, message: 'ok' }),
      releaseBackendLock: async () => { released = true; },
      publishCaptured: async () => { throw new Error('Publish failed'); },
      unpublishLocalScreen: async () => {},
    });
    assert.equal(outcome.status, 'failed');
    assert.equal(released, true);
    assert.equal(coordinator.getOwnership(), null);
  });

  await run('stale lockGeneration stop never releases a newer share session lock', async () => {
    const coordinator = new ScreenShareLockCoordinator();
    const start1 = await coordinator.start({
      callId: 600,
      currentUserId: 1,
      isSupported: true,
      isCallLive: true,
      isLocallySharing: false,
      isRemoteOccupied: false,
      isStale: () => false,
      captureScreen: async () => ({ stream: makeFakeStream(), hasAudio: false }),
      stopTracks: () => {},
      acquireBackendLock: async () => ({ call_id: 600, is_sharing: true, presenter_user_id: 1, message: 'ok' }),
      releaseBackendLock: async () => {},
      publishCaptured: async () => ({ active: true, stream: makeFakeStream(), hasAudio: false }),
      unpublishLocalScreen: async () => {},
    });
    assert.equal(start1.status, 'started');
    const staleGen = start1.status === 'started' ? start1.lockGeneration : -1;

    await coordinator.stop({
      lockGeneration: staleGen,
      unpublishLocalScreen: async () => {},
      releaseBackendLock: async () => {},
    });

    const start2 = await coordinator.start({
      callId: 600,
      currentUserId: 1,
      isSupported: true,
      isCallLive: true,
      isLocallySharing: false,
      isRemoteOccupied: false,
      isStale: () => false,
      captureScreen: async () => ({ stream: makeFakeStream(), hasAudio: false }),
      stopTracks: () => {},
      acquireBackendLock: async () => ({ call_id: 600, is_sharing: true, presenter_user_id: 1, message: 'ok' }),
      releaseBackendLock: async () => {},
      publishCaptured: async () => ({ active: true, stream: makeFakeStream(), hasAudio: false }),
      unpublishLocalScreen: async () => {},
    });
    assert.equal(start2.status, 'started');

    let releaseCalled = false;
    const staleStop = await coordinator.stop({
      lockGeneration: staleGen,
      unpublishLocalScreen: async () => {},
      releaseBackendLock: async () => { releaseCalled = true; },
    });
    assert.equal(staleStop.status, 'ignored_stale');
    assert.equal(releaseCalled, false);
    assert.equal(coordinator.isLocallyOwningLock(600), true);
  });

  await run('stop API failure still unpublishes local media and returns warningMessage', async () => {
    const coordinator = new ScreenShareLockCoordinator();
    let unpublished = false;
    await coordinator.start({
      callId: 600,
      currentUserId: 1,
      isSupported: true,
      isCallLive: true,
      isLocallySharing: false,
      isRemoteOccupied: false,
      isStale: () => false,
      captureScreen: async () => ({ stream: makeFakeStream(), hasAudio: false }),
      stopTracks: () => {},
      acquireBackendLock: async () => ({ call_id: 600, is_sharing: true, presenter_user_id: 1, message: 'ok' }),
      releaseBackendLock: async () => {},
      publishCaptured: async () => ({ active: true, stream: makeFakeStream(), hasAudio: false }),
      unpublishLocalScreen: async () => {},
    });
    const stopped = await coordinator.stop({
      unpublishLocalScreen: async () => { unpublished = true; },
      releaseBackendLock: async () => { throw { status: 500, message: 'Server error' }; },
    });
    assert.equal(stopped.status, 'stopped');
    assert.equal(unpublished, true);
    assert.ok(stopped.warningMessage);
    assert.equal(coordinator.getOwnership(), null);
  });

  await run('non-owner stop never calls backend stop API', async () => {
    const coordinator = new ScreenShareLockCoordinator();
    let stopApiCalled = false;
    const res = await coordinator.stop({
      isRemoteLockedByOther: true,
      unpublishLocalScreen: async () => {},
      releaseBackendLock: async () => { stopApiCalled = true; },
    });
    assert.equal(res.status, 'ignored_remote_owner');
    assert.equal(stopApiCalled, false);
  });

  await run('duplicate concurrent stop calls backend stop only once', async () => {
    const coordinator = new ScreenShareLockCoordinator();
    let stopApiCount = 0;
    let resolveStop!: () => void;
    const stopGate = new Promise<void>((r) => { resolveStop = r; });
    await coordinator.start({
      callId: 600,
      currentUserId: 1,
      isSupported: true,
      isCallLive: true,
      isLocallySharing: false,
      isRemoteOccupied: false,
      isStale: () => false,
      captureScreen: async () => ({ stream: makeFakeStream(), hasAudio: false }),
      stopTracks: () => {},
      acquireBackendLock: async () => ({ call_id: 600, is_sharing: true, presenter_user_id: 1, message: 'ok' }),
      releaseBackendLock: async () => {},
      publishCaptured: async () => ({ active: true, stream: makeFakeStream(), hasAudio: false }),
      unpublishLocalScreen: async () => {},
    });

    const p1 = coordinator.stop({
      unpublishLocalScreen: async () => {},
      releaseBackendLock: async () => {
        stopApiCount += 1;
        await stopGate;
      },
    });
    const p2 = coordinator.stop({
      unpublishLocalScreen: async () => {},
      releaseBackendLock: async () => { stopApiCount += 1; },
    });
    resolveStop();
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(stopApiCount, 1);
    assert.equal(r1.status, 'stopped');
    assert.equal(r2.status, 'already_stopping');
  });

  // 15-17. Phase 7D.1 safe backend-arbitrated recovery for missed stop event
  await run('when no live remote track exists, backend 200 grants share safely', async () => {
    const coordinator = new ScreenShareLockCoordinator();
    let lockApiCalled = false;
    const outcome = await coordinator.start({
      callId: 600,
      currentUserId: 2,
      isSupported: true,
      isCallLive: true,
      isLocallySharing: false,
      isRemoteOccupied: false,
      isStale: () => false,
      captureScreen: async () => ({ stream: makeFakeStream(), hasAudio: false }),
      stopTracks: () => {},
      acquireBackendLock: async () => {
        lockApiCalled = true;
        return { call_id: 600, is_sharing: true, presenter_user_id: 2, message: 'ok' };
      },
      releaseBackendLock: async () => {},
      publishCaptured: async () => ({ active: true, stream: makeFakeStream(), hasAudio: false }),
      unpublishLocalScreen: async () => {},
    });
    assert.equal(lockApiCalled, true);
    assert.equal(outcome.status, 'started');
  });

  await run('when live remote track exists, coordinator blocks locally without capture or API', async () => {
    const coordinator = new ScreenShareLockCoordinator();
    let captureCalled = false;
    let lockApiCalled = false;
    const outcome = await coordinator.start({
      callId: 600,
      currentUserId: 2,
      isSupported: true,
      isCallLive: true,
      isLocallySharing: false,
      isRemoteOccupied: true,
      isStale: () => false,
      captureScreen: async () => {
        captureCalled = true;
        return { stream: makeFakeStream(), hasAudio: false };
      },
      stopTracks: () => {},
      acquireBackendLock: async () => {
        lockApiCalled = true;
        return { call_id: 600, is_sharing: true, presenter_user_id: 2, message: 'ok' };
      },
      releaseBackendLock: async () => {},
      publishCaptured: async () => ({ active: true, stream: makeFakeStream(), hasAudio: false }),
      unpublishLocalScreen: async () => {},
    });
    assert.equal(outcome.status, 'occupied');
    assert.equal(captureCalled, false);
    assert.equal(lockApiCalled, false);
  });

  await run('stop API call cannot bypass single-presenter backend 409 during arbitration', async () => {
    const coordinator = new ScreenShareLockCoordinator();
    let tracksStopped = false;
    let published = false;
    const outcome = await coordinator.start({
      callId: 600,
      currentUserId: 2,
      isSupported: true,
      isCallLive: true,
      isLocallySharing: false,
      isRemoteOccupied: false,
      isStale: () => false,
      captureScreen: async () => ({ stream: makeFakeStream(), hasAudio: false }),
      stopTracks: () => { tracksStopped = true; },
      acquireBackendLock: async () => {
        throw Object.assign(new Error('Already occupied'), { status: 409 });
      },
      releaseBackendLock: async () => {},
      publishCaptured: async () => {
        published = true;
        return { active: true, stream: makeFakeStream(), hasAudio: false };
      },
      unpublishLocalScreen: async () => {},
    });
    assert.equal(outcome.status, 'occupied');
    assert.equal(tracksStopped, true);
    assert.equal(published, false);
  });

  console.log(`\nALL ${passed} Phase 7D screen-share lock recovery tests passed.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
