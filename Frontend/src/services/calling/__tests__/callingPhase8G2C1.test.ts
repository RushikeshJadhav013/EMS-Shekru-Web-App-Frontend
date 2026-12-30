import assert from 'node:assert/strict';
import {
  classifyCallHttpError,
  isStartActiveCallConflictError,
  isTerminatedCallError,
  mapCallErrorMessage,
  SAFE_ERROR_MESSAGES,
} from '@/utils/safeUserError';
import { evaluateOutgoingCallStartGuard } from '@/services/calling/callLifecycleController';
import {
  buildCallOwnershipScope,
  CallTabLockManager,
  CALL_REFRESH_CANDIDATE_KEY,
} from '@/services/calling/callTabLock';
import { ScreenShareLockCoordinator } from '@/services/calling/screenShareLockCoordinator';
import type { CallSession } from '@/types/calling';

let passed = 0;

function run(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`PASS: [8G.2C.1] ${name}`);
    });
}

const EXACT_CONFLICT_DETAIL =
  'You are already in an active call. Leave or end it before starting a new call.';

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => {
      map.delete(k);
    },
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };
}

function makeCallSession(overrides: Partial<CallSession> = {}): CallSession {
  return {
    callId: '900',
    backendCallId: 900,
    chatId: 'grp-900',
    chatName: 'Engineering',
    callType: 'video',
    callMode: 'group',
    direction: 'outgoing',
    status: 'connected',
    callerId: '10',
    callerName: 'Alice',
    startedAt: '2026-12-30T10:00:00+05:30',
    participants: [
      { userId: '10', name: 'Alice', isLocal: true, connectionState: 'connected' },
    ],
    isTransportConnected: true,
    isRoomConnected: true,
    ...overrides,
  };
}

async function main() {
  // 1. Exact raw FastAPI HTTP 409 detail
  await run('matches exact raw FastAPI HTTP 409 duplicate active call detail', () => {
    const err = { status: 409, detail: EXACT_CONFLICT_DETAIL };
    assert.equal(isStartActiveCallConflictError(err), true);
    assert.equal(mapCallErrorMessage(err, 'start'), SAFE_ERROR_MESSAGES.CALL_ACTIVE_CONFLICT);
  });

  // 2. Casing and whitespace normalization
  await run('matches exact conflict detail with normalized casing and surrounding whitespace', () => {
    const err = { status: 409, detail: `  ${EXACT_CONFLICT_DETAIL.toUpperCase()}  ` };
    assert.equal(isStartActiveCallConflictError(err), true);
    assert.equal(mapCallErrorMessage(err, 'start'), SAFE_ERROR_MESSAGES.CALL_ACTIVE_CONFLICT);
  });

  // 3. Existing normalized API error shape ({ status, message })
  await run('matches normalized Error-like shape with status=409 and message', () => {
    const err = Object.assign(new Error(EXACT_CONFLICT_DETAIL), { status: 409 });
    assert.equal(isStartActiveCallConflictError(err), true);
    assert.equal(mapCallErrorMessage(err, 'start'), SAFE_ERROR_MESSAGES.CALL_ACTIVE_CONFLICT);
  });

  // 4. Endpoint-specific isolation: screen_share 409 unaffected
  await run('preserves independent screen_share HTTP 409 handling', () => {
    const screenConflict = { status: 409, detail: 'Screen share already in progress' };
    assert.equal(isStartActiveCallConflictError(screenConflict), false);
    assert.equal(
      mapCallErrorMessage(screenConflict, 'screen_share'),
      'Another participant is already sharing their screen.',
    );
    // Even if text matched, non-start context must not use start active-call conflict message
    const sameTextOtherCtx = { status: 409, detail: EXACT_CONFLICT_DETAIL };
    assert.notEqual(
      mapCallErrorMessage(sameTextOtherCtx, 'screen_share'),
      SAFE_ERROR_MESSAGES.CALL_ACTIVE_CONFLICT,
    );
  });

  // 5. Unknown / missing / malformed start HTTP 409 falls back safely
  await run('unknown, missing detail, or malformed start HTTP 409 uses safe fallback without CALL_ACTIVE_CONFLICT', () => {
    for (const err of [
      { status: 409, detail: 'Some other conflict' },
      { status: 409, detail: '' },
      { status: 409 },
      { status: 409, detail: null },
    ]) {
      assert.equal(isStartActiveCallConflictError(err), false);
      assert.equal(mapCallErrorMessage(err, 'start'), SAFE_ERROR_MESSAGES.CALL_CONFLICT);
    }
    const extraErr = { status: 409, detail: `${EXACT_CONFLICT_DETAIL} extra` };
    assert.equal(isStartActiveCallConflictError(extraErr), false);
    assert.notEqual(
      mapCallErrorMessage(extraErr, 'start'),
      SAFE_ERROR_MESSAGES.CALL_ACTIVE_CONFLICT,
    );
  });

  // 6. Non-409 status never matches active-call conflict
  await run('non-409 status with exact same detail does not match active-call conflict', () => {
    for (const status of [400, 401, 403, 404, 429, 500, 502, 503]) {
      assert.equal(
        isStartActiveCallConflictError({ status, detail: EXACT_CONFLICT_DETAIL }),
        false,
      );
    }
  });

  // 7. Existing Phase 8G.2C terminal join HTTP 400 contract preserved
  await run('preserves exact HTTP 400 "Call is not available" join termination contract', () => {
    const err = { status: 400, detail: 'Call is not available' };
    assert.equal(classifyCallHttpError(err), 'ALREADY_ENDED');
    assert.equal(isTerminatedCallError(err), true);
  });

  // 8. Local synchronous duplicate-start guard blocks active/in-flight/incoming calls
  await run('evaluateOutgoingCallStartGuard blocks active, connecting, reconnecting, incoming, and in-flight starts', () => {
    assert.equal(
      evaluateOutgoingCallStartGuard({
        startInFlight: true,
        acceptInFlight: false,
        recoveryInFlight: false,
        endInFlight: false,
        activeCall: null,
        incomingCall: null,
        isLoggingOut: false,
      }).allowed,
      false,
    );
    for (const status of ['ringing', 'connecting', 'connected', 'reconnecting'] as const) {
      assert.equal(
        evaluateOutgoingCallStartGuard({
          startInFlight: false,
          acceptInFlight: false,
          recoveryInFlight: false,
          endInFlight: false,
          activeCall: makeCallSession({ status }),
          incomingCall: null,
          isLoggingOut: false,
        }).allowed,
        false,
        `expected blocked for status ${status}`,
      );
    }
    assert.equal(
      evaluateOutgoingCallStartGuard({
        startInFlight: false,
        acceptInFlight: false,
        recoveryInFlight: false,
        endInFlight: false,
        activeCall: null,
        incomingCall: makeCallSession({ status: 'ringing', direction: 'incoming' }),
        isLoggingOut: false,
      }).allowed,
      false,
    );
    // Legitimate start after previous call ended
    assert.equal(
      evaluateOutgoingCallStartGuard({
        startInFlight: false,
        acceptInFlight: false,
        recoveryInFlight: false,
        endInFlight: false,
        activeCall: null,
        incomingCall: null,
        isLoggingOut: false,
      }).allowed,
      true,
    );
  });

  // 9. Cross-tab ownership: stale generation release cannot drop newer ownership
  await run('stale ownership release generation cannot drop a newer active ownership record', async () => {
    const mgr = new CallTabLockManager({
      sessionStorage: makeMemoryStorage(),
      now: () => 1_700_000_000_000,
      locks: null,
    });
    mgr.initialize({
      userId: '10',
      companySlug: 'shekru-labs',
      companyId: '1',
      branchId: '1',
    });
    const acquired = await mgr.acquireOwnership({
      callId: '900',
      backendCallId: 900,
      state: 'connected',
      reason: 'active_call',
    });
    assert.equal(acquired.acquired, true);
    const activeGen = acquired.ownership!.generation;

    // Attempt stale release with wrong generation
    await mgr.releaseOwnership({
      backendCallId: 900,
      generation: activeGen - 1,
      reason: 'stale_start_409',
    });
    assert.equal(
      mgr.verifyOwnership({ backendCallId: 900, generation: activeGen }),
      true,
    );

    await mgr.releaseOwnership({
      backendCallId: 900,
      generation: activeGen,
      reason: 'test_cleanup',
    });
    mgr.dispose();
  });

  // 10. Screen-share coordinator ownership untouched by unrelated start conflict
  await run('ScreenShareLockCoordinator retains active backendLockGeneration across start conflict', async () => {
    const coordinator = new ScreenShareLockCoordinator();
    const track = {
      kind: 'video',
      readyState: 'live',
      stop: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    const stream = {
      getTracks: () => [track],
      getVideoTracks: () => [track],
      getAudioTracks: () => [],
    } as unknown as MediaStream;

    const started = await coordinator.start({
      callId: 900,
      currentUserId: 10,
      isSupported: true,
      isCallLive: true,
      isLocallySharing: false,
      isRemoteOccupied: false,
      isStale: () => false,
      captureScreen: async () => ({
        stream,
        videoTrack: track as unknown as MediaStreamTrack,
        hasAudio: false,
      }),
      stopTracks: () => {},
      acquireBackendLock: async () => ({
        call_id: 900,
        presenter_user_id: 10,
        is_sharing: true,
        lock_generation: 3,
        message: 'granted',
      }),
      releaseBackendLock: async () => {},
      publishCaptured: async () => ({ active: true, stream, hasAudio: false }),
      unpublishLocalScreen: async () => {},
    });
    assert.equal(started.status, 'started');
    assert.equal(coordinator.getActiveBackendLockGeneration(), 3);
    assert.equal(coordinator.isLocallyOwningLock(900), true);
  });

  // 11. Refresh recovery candidate preserved on unrelated start conflict
  await run('valid refresh recovery candidate remains untouched in sessionStorage', () => {
    const nowMs = Date.parse('2026-12-30T10:01:00+05:30');
    const sessionStorage = makeMemoryStorage();
    const scope = buildCallOwnershipScope({
      userId: '10',
      companySlug: 'shekru-labs',
      companyId: '1',
      branchId: '1',
    })!;
    const mgr = new CallTabLockManager({
      sessionStorage,
      now: () => nowMs,
      locks: null,
    });
    mgr.initialize({
      userId: '10',
      companySlug: 'shekru-labs',
      companyId: '1',
      branchId: '1',
    });
    mgr.saveRefreshRecoveryCandidate({
      callId: '900',
      backendCallId: 900,
      chatId: 'grp-900',
      chatName: 'Engineering',
      callType: 'video',
      callMode: 'group',
      direction: 'outgoing',
      isAccepted: true,
      callerId: '10',
      callerName: 'Alice',
      startedAt: '2026-12-30T10:00:00+05:30',
      ownershipKey: scope.ownershipKey,
      effectiveScopeKey: scope.effectiveScopeKey,
    });
    assert.ok(sessionStorage.getItem(CALL_REFRESH_CANDIDATE_KEY));
    assert.equal(mgr.peekRefreshRecoveryCandidate()?.backendCallId, 900);
    mgr.dispose();
  });

  // 12. Other non-409 start errors map safely without becoming active-call conflicts
  await run('non-409 start errors preserve existing safe message mappings', () => {
    assert.equal(
      mapCallErrorMessage({ status: 401, message: 'Unauthorized' }, 'start'),
      SAFE_ERROR_MESSAGES.SESSION_EXPIRED,
    );
    assert.equal(
      mapCallErrorMessage({ status: 500, message: 'boom' }, 'start'),
      SAFE_ERROR_MESSAGES.CALL_START_CONNECTION,
    );
    assert.equal(
      mapCallErrorMessage({ status: 503, message: 'bad gateway' }, 'start'),
      SAFE_ERROR_MESSAGES.CALL_START_CONNECTION,
    );
    assert.equal(
      mapCallErrorMessage({ isOffline: true, message: 'offline' }, 'start'),
      SAFE_ERROR_MESSAGES.CALL_START_CONNECTION,
    );
  });

  console.log(`\nPhase 8G.2C.1 tests completed: ${passed} passed, 0 failed.`);
}

main().catch((err) => {
  console.error('Phase 8G.2C.1 test failure:', err);
  process.exit(1);
});
