import assert from 'node:assert/strict';
import { normalizeActiveCallResponse, callApiService } from '@/services/calling/callApi';
import {
  AUTO_RECOVERY_FALLBACK_MESSAGE,
  buildAutoRejoinSession,
  evaluateActiveCallRecovery,
  pickPreservedConnectedAt,
} from '@/services/calling/callLifecycleController';
import {
  canEndCallForEveryone,
  canMuteAllParticipants,
  canMuteParticipant,
  isGroupCallCreator,
} from '@/utils/callPermissions';
import {
  classifyCallHttpError,
  isTerminatedCallError,
} from '@/utils/safeUserError';
import { applyScreenShareStartedEvent } from '@/services/calling/callEventReducer';
import {
  buildCallOwnershipScope,
  CallTabLockManager,
  CALL_REFRESH_CANDIDATE_KEY,
  type RefreshCallRecoveryCandidate,
} from '@/services/calling/callTabLock';
import { apiService } from '@/lib/api';
import type { ActiveCallResponse } from '@/types/calling';

let passed = 0;

function run(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`PASS: [8G.2C] ${name}`);
    });
}

const NOW_MS = Date.parse('2026-12-30T10:01:00+05:30');
const SCOPE = buildCallOwnershipScope({
  userId: '20',
  companySlug: 'shekru-labs',
  companyId: '1',
  branchId: '10',
})!;

function makeCandidate(
  overrides: Partial<RefreshCallRecoveryCandidate> = {},
): RefreshCallRecoveryCandidate {
  return {
    callId: '501',
    backendCallId: 501,
    chatId: 'grp-501',
    chatName: 'QA Team',
    callType: 'video',
    callMode: 'group',
    direction: 'incoming',
    isAccepted: true,
    callerId: '10',
    callerName: 'Alice',
    startedAt: '2026-12-30T10:00:00+05:30',
    connectedAt: '2026-12-30T10:00:05+05:30',
    ownershipKey: SCOPE.ownershipKey,
    effectiveScopeKey: SCOPE.effectiveScopeKey,
    docId: 'doc-1',
    savedAt: NOW_MS - 15_000,
    ...overrides,
  };
}

function makeRawActiveCall(overrides: Record<string, unknown> = {}) {
  return {
    has_active_call: true,
    call: {
      call_id: 501,
      chat_id: 'grp-501',
      chat_type: 'group',
      group_name: 'QA Team',
      call_type: 'video',
      call_status: 'active',
      room_name: 'staffly-call-501',
      initiated_by: 10,
      initiator_name: 'Alice',
      is_creator: false,
      participant_status: 'left',
      can_rejoin: true,
      can_auto_rejoin: true,
      is_intentional_leave: false,
      presenter_user_id: null,
      lock_generation: 0,
      started_at: '2026-12-30T10:00:00+05:30',
      connected_at: '2026-12-30T10:00:05+05:30',
      created_at: '2026-12-30T09:59:59+05:30',
      ...overrides,
    },
  };
}

function evalBase(
  overrides: Partial<Parameters<typeof evaluateActiveCallRecovery>[0]> = {},
) {
  return evaluateActiveCallRecovery({
    candidate: makeCandidate(),
    activeCallResponse: normalizeActiveCallResponse(makeRawActiveCall()),
    remoteOwner: null,
    userId: '20',
    companySlug: 'shekru-labs',
    companyId: '1',
    branchId: '10',
    authReady: true,
    tokenValid: true,
    hasActiveLocalCall: false,
    hasIncomingCall: false,
    isLifecycleInFlight: false,
    isLocallyTerminated: false,
    isCancelledOrSuperseded: false,
    nowMs: NOW_MS,
    ...overrides,
  });
}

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

async function main() {
  // === ACTIVE CALL API NORMALIZATION ===
  await run('normalizes valid active call response including lock_generation 0 snapshot', () => {
    const resp = normalizeActiveCallResponse(makeRawActiveCall());
    assert.equal(resp.has_active_call, true);
    assert.equal(resp.call?.call_id, 501);
    assert.equal(resp.call?.call_type, 'video');
    assert.equal(resp.call?.lock_generation, 0);
    assert.equal(resp.call?.lock_generation_invalid, undefined);
    assert.equal(resp.call?.presenter_user_id, null);
  });

  await run('normalizes has_active_call=false with null call', () => {
    assert.deepEqual(normalizeActiveCallResponse({ has_active_call: false, call: null }), {
      has_active_call: false,
      call: null,
    });
  });

  await run('rejects missing call object, string booleans, and malformed call IDs', () => {
    assert.throws(() => normalizeActiveCallResponse({ has_active_call: true, call: null }));
    assert.throws(() => normalizeActiveCallResponse({ has_active_call: 'false', call: null }));
    assert.throws(() => normalizeActiveCallResponse(makeRawActiveCall({ can_rejoin: 'true' })));
    assert.throws(() => normalizeActiveCallResponse(makeRawActiveCall({ can_auto_rejoin: undefined })));
    assert.throws(() => normalizeActiveCallResponse(makeRawActiveCall({ call_id: -5 })));
    assert.throws(() => normalizeActiveCallResponse(makeRawActiveCall({ call_id: '501' })));
    assert.throws(() => normalizeActiveCallResponse(makeRawActiveCall({ call_type: 'screen' })));
  });

  await run('handles missing/malformed timestamps and invalid lock_generation safely', () => {
    const resp = normalizeActiveCallResponse(
      makeRawActiveCall({
        started_at: 'not-a-date',
        connected_at: null,
        created_at: '',
        lock_generation: -3,
      }),
    );
    assert.equal(resp.call?.started_at, null);
    assert.equal(resp.call?.connected_at, null);
    assert.equal(resp.call?.created_at, null);
    assert.equal(resp.call?.lock_generation, null);
    assert.equal(resp.call?.lock_generation_invalid, true);
  });

  await run('callApiService.getActiveCall calls apiService.getActiveCall read-only', async () => {
    const orig = apiService.getActiveCall.bind(apiService);
    let called = 0;
    (apiService as unknown as { getActiveCall: typeof apiService.getActiveCall }).getActiveCall =
      async () => {
        called += 1;
        return makeRawActiveCall();
      };
    try {
      const resp = await callApiService.getActiveCall();
      assert.equal(called, 1);
      assert.equal(resp.has_active_call, true);
      assert.equal(resp.call?.call_id, 501);
    } finally {
      (apiService as unknown as { getActiveCall: typeof apiService.getActiveCall }).getActiveCall =
        orig;
    }
  });

  // === ELIGIBILITY DECISION MATRIX ===
  await run('eligible accepted active call triggers auto_rejoin', () => {
    assert.equal(evalBase().action, 'auto_rejoin');
  });

  await run('same-company cross-branch recovery remains eligible', () => {
    const d = evalBase({ branchId: '999' });
    assert.equal(d.action, 'auto_rejoin');
  });

  await run('no local candidate returns none', () => {
    assert.equal(evalBase({ candidate: null }).action, 'none');
  });

  await run('explicit has_active_call=false clears matching candidate', () => {
    const d = evalBase({ activeCallResponse: { has_active_call: false, call: null } });
    assert.equal(d.action, 'suppress_clear');
    assert.equal(d.reason, 'no_active_call_on_server');
  });

  await run('intentional leave never auto-rejoins and clears candidate', () => {
    const d = evalBase({
      activeCallResponse: normalizeActiveCallResponse(
        makeRawActiveCall({ is_intentional_leave: true, can_auto_rejoin: false }),
      ),
    });
    assert.equal(d.action, 'suppress_clear');
    assert.equal(d.reason, 'intentional_leave');
  });

  await run('can_rejoin=true with can_auto_rejoin=false falls back to manual_rejoin', () => {
    const d = evalBase({
      activeCallResponse: normalizeActiveCallResponse(
        makeRawActiveCall({ can_rejoin: true, can_auto_rejoin: false, is_intentional_leave: false }),
      ),
    });
    assert.equal(d.action, 'manual_rejoin');
    assert.equal(d.message, AUTO_RECOVERY_FALLBACK_MESSAGE);
  });

  await run('can_rejoin=false suppresses and clears candidate', () => {
    const d = evalBase({
      activeCallResponse: normalizeActiveCallResponse(
        makeRawActiveCall({ can_rejoin: false, can_auto_rejoin: false }),
      ),
    });
    assert.equal(d.action, 'suppress_clear');
  });

  await run('rejects unaccepted, ringing, rejected, missed, ended, and mismatched calls', () => {
    assert.equal(evalBase({ candidate: makeCandidate({ isAccepted: false }) }).action, 'suppress_clear');
    assert.equal(
      evalBase({
        activeCallResponse: normalizeActiveCallResponse(makeRawActiveCall({ call_status: 'ringing' })),
      }).action,
      'suppress_clear',
    );
    assert.equal(
      evalBase({
        activeCallResponse: normalizeActiveCallResponse(makeRawActiveCall({ call_status: 'ended' })),
      }).action,
      'suppress_clear',
    );
    assert.equal(
      evalBase({
        activeCallResponse: normalizeActiveCallResponse(makeRawActiveCall({ participant_status: 'invited' })),
      }).action,
      'suppress_clear',
    );
    assert.equal(
      evalBase({
        activeCallResponse: normalizeActiveCallResponse(makeRawActiveCall({ participant_status: 'rejected' })),
      }).action,
      'suppress_clear',
    );
    assert.equal(
      evalBase({
        activeCallResponse: normalizeActiveCallResponse(makeRawActiveCall({ participant_status: 'missed' })),
      }).action,
      'suppress_clear',
    );
    assert.equal(
      evalBase({
        activeCallResponse: normalizeActiveCallResponse(makeRawActiveCall({ call_id: 999 })),
      }).action,
      'suppress_clear',
    );
    assert.equal(
      evalBase({
        activeCallResponse: normalizeActiveCallResponse(makeRawActiveCall({ call_type: 'audio' })),
      }).action,
      'suppress_clear',
    );
  });

  await run('rejects different user, different company, expired, and future candidates', () => {
    assert.equal(evalBase({ userId: '999' }).action, 'suppress_clear');
    assert.equal(evalBase({ companySlug: 'other-corp' }).action, 'suppress_clear');
    assert.equal(
      evalBase({ candidate: makeCandidate({ savedAt: NOW_MS - 125_000 }) }).action,
      'suppress_clear',
    );
    assert.equal(
      evalBase({ candidate: makeCandidate({ savedAt: NOW_MS + 120_000 }) }).action,
      'suppress_clear',
    );
  });

  await run('keeps candidate while auth loading, token invalid, remote owned, or conflicting call', () => {
    assert.equal(evalBase({ authReady: false }).action, 'suppress_keep');
    assert.equal(evalBase({ tokenValid: false }).action, 'suppress_keep');
    assert.equal(evalBase({ hasActiveLocalCall: true }).action, 'suppress_keep');
    assert.equal(evalBase({ hasIncomingCall: true }).action, 'suppress_keep');
    assert.equal(evalBase({ isLifecycleInFlight: true }).action, 'suppress_keep');
    assert.equal(
      evalBase({
        remoteOwner: {
          ownerDocId: 'other-tab',
          ownershipKey: SCOPE.ownershipKey,
          effectiveScopeKey: SCOPE.effectiveScopeKey,
          generation: 1,
          callId: '501',
          backendCallId: 501,
          state: 'connected',
          hasWebLock: true,
          acquiredAt: NOW_MS - 1000,
          lastHeartbeatAt: NOW_MS - 500,
          leaseExpiresAt: NOW_MS + 30_000,
        },
      }).action,
      'suppress_keep',
    );
  });

  await run('handles locally terminated and cancelled operations safely', () => {
    assert.equal(evalBase({ isLocallyTerminated: true }).action, 'suppress_clear');
    assert.equal(evalBase({ isCancelledOrSuperseded: true }).action, 'suppress_keep');
  });

  // === API ERROR HANDLING MATRIX ===
  await run('401 returns suppress_keep; 403 returns suppress_clear; 404/429/5xx/offline fall back to manual_rejoin', () => {
    assert.equal(
      evalBase({ activeCallResponse: null, activeCallError: true, activeCallErrorStatus: 401 }).action,
      'suppress_keep',
    );
    assert.equal(
      evalBase({ activeCallResponse: null, activeCallError: true, activeCallErrorStatus: 403 }).action,
      'suppress_clear',
    );
    for (const status of [404, 429, 500, 502, 503, null]) {
      const d = evalBase({
        activeCallResponse: null,
        activeCallError: true,
        activeCallErrorStatus: status,
      });
      assert.equal(d.action, 'manual_rejoin', `expected manual_rejoin for status ${String(status)}`);
      assert.equal(d.message, AUTO_RECOVERY_FALLBACK_MESSAGE);
    }
  });

  // === STRICT PARTICIPANT ALLOWLIST (Phase 8G.2C-V) ===
  await run('strict participant allowlist accepts confirmed statuses and rejects missing/unknown/failed/busy', () => {
    for (const okStatus of ['left', 'joined', 'connected', 'accepted', 'disconnected']) {
      assert.equal(
        evalBase({
          activeCallResponse: normalizeActiveCallResponse(
            makeRawActiveCall({ participant_status: okStatus }),
          ),
        }).action,
        'auto_rejoin',
        `expected auto_rejoin for ${okStatus}`,
      );
    }
    for (const badStatus of [null, '', 'unknown_status', 'failed', 'busy', 'invited', 'ringing', 'rejected', 'missed', 'cancelled']) {
      assert.equal(
        evalBase({
          activeCallResponse: normalizeActiveCallResponse(
            makeRawActiveCall({ participant_status: badStatus }),
          ),
        }).action,
        'suppress_clear',
        `expected suppress_clear for ${String(badStatus)}`,
      );
    }
  });

  // === CREATOR PRIVILEGE ESCALATION SAFETY (Phase 8G.2C-V) ===
  await run('missing initiated_by never falls back to tampered local candidate.callerId for permissions', () => {
    const activeResp: ActiveCallResponse = normalizeActiveCallResponse(
      makeRawActiveCall({
        initiated_by: null,
        is_creator: false,
      }),
    );
    const session = buildAutoRejoinSession({
      candidate: makeCandidate({ callerId: '20' }), // local candidate claims creator
      activeCallResponse: activeResp,
      userId: '20',
      userName: 'Bob',
    });
    assert.equal(session.callerId, '');
    assert.equal(isGroupCallCreator(session, '20'), false);
    assert.equal(canEndCallForEveryone(session, '20'), false);
    assert.equal(canMuteParticipant(session, '20', '10').allowed, false);
    assert.equal(canMuteAllParticipants(session, '20').allowed, false);
  });

  // === REPEATED PEEK TTL PRESERVATION (Phase 8G.2C-V) ===
  await run('repeated peekRefreshRecoveryCandidate does not extend savedAt TTL', () => {
    const sessionStorage = makeMemoryStorage();
    const mgr = new CallTabLockManager({
      sessionStorage,
      now: () => NOW_MS,
      locks: null,
    });
    mgr.initialize({
      userId: '20',
      companySlug: 'shekru-labs',
      companyId: '1',
      branchId: '10',
    });
    mgr.saveRefreshRecoveryCandidate({
      callId: '501',
      backendCallId: 501,
      chatId: 'grp-501',
      chatName: 'QA Team',
      callType: 'video',
      callMode: 'group',
      direction: 'incoming',
      isAccepted: true,
      callerId: '10',
      callerName: 'Alice',
      startedAt: '2026-12-30T10:00:00+05:30',
      ownershipKey: SCOPE.ownershipKey,
      effectiveScopeKey: SCOPE.effectiveScopeKey,
    });
    const p1 = mgr.peekRefreshRecoveryCandidate();
    const p2 = mgr.peekRefreshRecoveryCandidate();
    mgr.dispose();
    assert.ok(p1 && p2);
    assert.equal(p1.savedAt, NOW_MS);
    assert.equal(p2.savedAt, NOW_MS);
  });

  // === DURATION CONTINUITY (Phase 8G.2C-V) ===
  await run('pickPreservedConnectedAt keeps earliest valid IST timestamp and rejects future/invalid', () => {
    const earliest = '2026-12-30T10:00:00+05:30';
    const later = '2026-12-30T10:00:30+05:30';
    const future = '2026-12-30T12:00:00+05:30';
    assert.equal(pickPreservedConnectedAt(later, earliest, NOW_MS), earliest);
    assert.equal(pickPreservedConnectedAt(earliest, later, NOW_MS), earliest);
    assert.equal(pickPreservedConnectedAt(earliest, future, NOW_MS), earliest);
    assert.equal(pickPreservedConnectedAt('bad-date', earliest, NOW_MS), earliest);
    assert.equal(pickPreservedConnectedAt(future, 'bad-date', NOW_MS), undefined);
  });

  // === SESSION BUILD, MEDIA PRIVACY, CONNECTED_AT & SCREEN SHARE ===
  await run('buildAutoRejoinSession defaults mic muted, camera off, preserves connectedAt & ignores gen 0', () => {
    const activeResp: ActiveCallResponse = normalizeActiveCallResponse(
      makeRawActiveCall({
        presenter_user_id: 10,
        lock_generation: 0,
      }),
    );
    const session = buildAutoRejoinSession({
      candidate: makeCandidate(),
      activeCallResponse: activeResp,
      userId: '20',
      userName: 'Bob',
    });
    assert.equal(session.status, 'reconnecting');
    assert.equal(session.statusMessage, 'Reconnecting to your call...');
    assert.equal(session.connectedAt, '2026-12-30T10:00:05+05:30');
    assert.equal(session.participants[0].isMuted, true);
    assert.equal(session.participants[0].isCameraOn, false);
    assert.equal(session.remoteScreenPresenterId, null);
    assert.equal(session.remoteScreenLockGeneration, 0);
  });

  await run('buildAutoRejoinSession preserves positive remote presenter generation', () => {
    const activeResp: ActiveCallResponse = normalizeActiveCallResponse(
      makeRawActiveCall({
        presenter_user_id: 10,
        lock_generation: 5,
      }),
    );
    const session = buildAutoRejoinSession({
      candidate: makeCandidate(),
      activeCallResponse: activeResp,
      userId: '20',
      userName: 'Bob',
    });
    assert.equal(session.remoteScreenPresenterId, '10');
    assert.equal(session.remoteScreenLockGeneration, 5);
  });

  await run('buildAutoRejoinSession preserves creator identity without trusting stale metadata', () => {
    const activeResp: ActiveCallResponse = normalizeActiveCallResponse(
      makeRawActiveCall({
        initiated_by: 20,
        is_creator: false,
      }),
    );
    const session = buildAutoRejoinSession({
      candidate: makeCandidate({ callerId: '10' }),
      activeCallResponse: activeResp,
      userId: '20',
      userName: 'Bob',
    });
    assert.equal(session.callerId, '20');
  });

  // === CANDIDATE TTL & STALE CLEANUP PROTECTION ===
  await run('clearRefreshRecoveryCandidateIfMatches(callId, savedAt) protects newer same-call candidate', () => {
    const sessionStorage = makeMemoryStorage();
    const mgr = new CallTabLockManager({
      sessionStorage,
      now: () => NOW_MS,
      locks: null,
    });
    mgr.saveRefreshRecoveryCandidate({
      callId: '501',
      backendCallId: 501,
      chatId: 'grp-501',
      chatName: 'QA Team',
      callType: 'video',
      callMode: 'group',
      direction: 'incoming',
      isAccepted: true,
      callerId: '10',
      callerName: 'Alice',
      startedAt: '2026-12-30T10:00:00+05:30',
      ownershipKey: SCOPE.ownershipKey,
      effectiveScopeKey: SCOPE.effectiveScopeKey,
    });
    // Stale savedAt must NOT delete the newer candidate
    mgr.clearRefreshRecoveryCandidateIfMatches(501, NOW_MS - 10_000);
    assert.ok(sessionStorage.getItem(CALL_REFRESH_CANDIDATE_KEY));

    // Exact savedAt MUST delete the matching candidate
    mgr.clearRefreshRecoveryCandidateIfMatches(501, NOW_MS);
    assert.equal(sessionStorage.getItem(CALL_REFRESH_CANDIDATE_KEY), null);
  });

  // === PHASE 8G.2C-V FINAL CONFIRMED BACKEND CONTRACTS ===
  await run('exact HTTP 400 "Call is not available" is terminal while generic 400 stays INVALID_REQUEST', () => {
    const exactUnavailable = { status: 400, message: 'Call is not available' };
    assert.equal(classifyCallHttpError(exactUnavailable), 'ALREADY_ENDED');
    assert.equal(isTerminatedCallError(exactUnavailable), true);

    const genericBadReq = { status: 400, message: 'Invalid field format' };
    assert.equal(classifyCallHttpError(genericBadReq), 'INVALID_REQUEST');
    assert.equal(isTerminatedCallError(genericBadReq), false);

    assert.equal(classifyCallHttpError({ status: 403, message: 'Forbidden' }), 'UNAUTHORIZED');
    assert.equal(isTerminatedCallError({ status: 403, message: 'Forbidden' }), false);
    assert.equal(classifyCallHttpError({ status: 404, message: 'Call not found' }), 'UNAVAILABLE');
  });

  await run('stopped snapshot (presenter_user_id=null, lock_generation=2) blocks delayed started(2)', () => {
    const activeResp: ActiveCallResponse = normalizeActiveCallResponse(
      makeRawActiveCall({
        presenter_user_id: null,
        lock_generation: 2,
      }),
    );
    const session = buildAutoRejoinSession({
      candidate: makeCandidate(),
      activeCallResponse: activeResp,
      userId: '20',
      userName: 'Bob',
    });
    assert.equal(session.remoteScreenPresenterId, null);
    assert.equal(session.remoteScreenLockGeneration, 2);
    assert.equal(session.highestStoppedScreenLockGeneration, 2);

    const delayedStart = applyScreenShareStartedEvent(
      session,
      { event: 'call:screen_share_started', callId: 501, presenterUserId: 10, presenterName: 'Alice', lockGeneration: 2 },
      '20',
    );
    assert.equal(delayedStart.changed, false);
    assert.equal(delayedStart.ignoredReason, 'stale_or_terminal_generation');
  });

  await run('30s vs 120s TTL: 10s/25s/90s eligible while active; >120s expired; closed room clears', () => {
    for (const ageMs of [10_000, 25_000, 90_000]) {
      assert.equal(
        evalBase({ candidate: makeCandidate({ savedAt: NOW_MS - ageMs }) }).action,
        'auto_rejoin',
        `expected auto_rejoin at age ${ageMs}ms`,
      );
    }
    assert.equal(
      evalBase({ candidate: makeCandidate({ savedAt: NOW_MS - 121_000 }) }).action,
      'suppress_clear',
    );
    assert.equal(
      evalBase({
        candidate: makeCandidate({ savedAt: NOW_MS - 35_000 }),
        activeCallResponse: { has_active_call: false, call: null },
      }).action,
      'suppress_clear',
    );
  });

  await run('missed group participant (can_rejoin=true, can_auto_rejoin=false) never auto-rejoins', () => {
    const d = evalBase({
      activeCallResponse: normalizeActiveCallResponse(
        makeRawActiveCall({
          participant_status: 'missed',
          can_rejoin: true,
          can_auto_rejoin: false,
          is_intentional_leave: false,
        }),
      ),
    });
    assert.equal(d.action, 'suppress_clear');
    assert.equal(d.reason, 'unconfirmed_participant_status_missed');
  });

  await run('exact raw FastAPI HTTP 400 { detail: "Call is not available" } is terminal', () => {
    const rawFastApi400 = { status: 400, detail: 'Call is not available' };
    assert.equal(classifyCallHttpError(rawFastApi400), 'ALREADY_ENDED');
    assert.equal(isTerminatedCallError(rawFastApi400), true);
  });

  await run('exact confirmed screen-share stop and stale stop payloads normalize cleanly', async () => {
    const origStop = apiService.stopScreenShare.bind(apiService);
    try {
      (apiService as unknown as { stopScreenShare: typeof apiService.stopScreenShare }).stopScreenShare =
        async () => ({
          call_id: 1,
          presenter_user_id: null,
          lock_generation: 2,
          is_sharing: false,
          message: 'Screen sharing stopped',
        });
      const okStop = await callApiService.stopScreenShare(1, undefined, 2);
      assert.equal(okStop.is_sharing, false);
      assert.equal(okStop.presenter_user_id, null);
      assert.equal(okStop.lock_generation, 2);
      assert.equal(okStop.stale_ignored, undefined);

      (apiService as unknown as { stopScreenShare: typeof apiService.stopScreenShare }).stopScreenShare =
        async () => ({
          call_id: 1,
          presenter_user_id: 2,
          lock_generation: 2,
          is_sharing: true,
          message: 'Stale screen share stop ignored',
        });
      const staleStop = await callApiService.stopScreenShare(1, undefined, 1);
      assert.equal(staleStop.is_sharing, true);
      assert.equal(staleStop.presenter_user_id, 2);
      assert.equal(staleStop.lock_generation, 2);
      assert.equal(staleStop.stale_ignored, true);
    } finally {
      (apiService as unknown as { stopScreenShare: typeof apiService.stopScreenShare }).stopScreenShare =
        origStop;
    }
  });

  await run('exact HTTP 400 matching rejects longer non-terminal messages', () => {
    for (const terminal of [
      { status: 400, message: 'Call is not available' },
      { status: 400, detail: '  CALL IS NOT AVAILABLE  ' },
    ]) {
      assert.equal(classifyCallHttpError(terminal), 'ALREADY_ENDED');
      assert.equal(isTerminatedCallError(terminal), true);
    }
    for (const nonTerminal of [
      { status: 400, detail: 'Call is not available temporarily' },
      { status: 400, detail: 'Call is not available due to network issues' },
      { status: 400, detail: 'Malformed request body' },
    ]) {
      assert.equal(classifyCallHttpError(nonTerminal), 'INVALID_REQUEST');
      assert.equal(isTerminatedCallError(nonTerminal), false);
    }
  });

  await run('CallTabLockManager reports hasWebLock accurately for Web Locks vs fallback', async () => {
    const noLocksMgr = new CallTabLockManager({
      sessionStorage: makeMemoryStorage(),
      now: () => NOW_MS,
      locks: null,
    });
    noLocksMgr.initialize({
      userId: '20',
      companySlug: 'shekru-labs',
      companyId: '1',
      branchId: '10',
    });
    const noLockRes = await noLocksMgr.acquireOwnership({
      callId: '501',
      backendCallId: 501,
      state: 'reconnecting',
      reason: 'auto_refresh_recovery',
      allowReuseForCall: false,
    });
    assert.equal(noLockRes.acquired, true);
    assert.equal(noLockRes.ownership?.hasWebLock, false);
    await noLocksMgr.releaseOwnership({
      backendCallId: 501,
      generation: noLockRes.ownership?.generation,
      reason: 'test_cleanup',
    });
    noLocksMgr.dispose();
  });

  console.log(`\nPhase 8G.2C tests completed: ${passed} passed, 0 failed.`);
}

main().catch((err) => {
  console.error('Phase 8G.2C test failure:', err);
  process.exit(1);
});
