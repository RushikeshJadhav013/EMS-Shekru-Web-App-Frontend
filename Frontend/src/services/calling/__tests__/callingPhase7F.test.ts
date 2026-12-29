import assert from 'node:assert/strict';
import {
  buildRestoredRefreshSession,
  pickPreservedConnectedAt,
  reconcileInterruptedCallWithHistory,
  shouldSaveRefreshRecoveryCandidate,
} from '@/services/calling/callLifecycleController';
import {
  buildCallOwnershipScope,
  CALL_REFRESH_CANDIDATE_KEY,
  CallTabLockManager,
  type RefreshCallRecoveryCandidate,
} from '@/services/calling/callTabLock';
import type { CallHistoryEntry, CallSession } from '@/types/calling';

let passed = 0;

function run(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`PASS: [7F] ${name}`);
    });
}

function makeMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); },
    clear: () => { map.clear(); },
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    get length() { return map.size; },
  } as unknown as Storage;
}

const SCOPE = buildCallOwnershipScope({
  userId: '10',
  companySlug: 'acme',
  companyId: '100',
  branchId: '1',
})!;

function makeCall(overrides: Partial<CallSession> = {}): CallSession {
  return {
    callId: '900',
    backendCallId: 900,
    chatId: '10_20',
    chatName: 'Peer',
    callType: 'video',
    callMode: 'individual',
    direction: 'outgoing',
    status: 'connected',
    callerId: '10',
    callerName: 'Me',
    startedAt: '2026-12-29T10:00:00+05:30',
    connectedAt: '2026-12-29T10:00:15+05:30',
    participants: [],
    isTransportConnected: true,
    isAccepted: true,
    ...overrides,
  };
}

function makeCandidate(overrides: Partial<RefreshCallRecoveryCandidate> = {}): RefreshCallRecoveryCandidate {
  return {
    callId: '900',
    backendCallId: 900,
    chatId: '10_20',
    chatName: 'Peer',
    callType: 'video',
    callMode: 'group',
    direction: 'outgoing',
    isAccepted: true,
    callerId: '10',
    callerName: 'Me',
    startedAt: '2026-12-29T10:00:00+05:30',
    connectedAt: '2026-12-29T10:00:15+05:30',
    ownershipKey: SCOPE.ownershipKey,
    effectiveScopeKey: 'acme:100:1',
    docId: 'doc-1',
    savedAt: Date.now(),
    ...overrides,
  };
}

function makeHistory(overrides: Partial<CallHistoryEntry> = {}): CallHistoryEntry {
  return {
    id: 'call-hist-900',
    backendCallId: 900,
    chatId: '10_20',
    chatName: 'Peer',
    callType: 'video',
    callMode: 'group',
    direction: 'outgoing',
    outcome: 'ongoing',
    callStatus: 'ongoing',
    participantStatus: 'joined',
    participantCount: 2,
    durationSeconds: 0,
    startedAt: '2026-12-29T10:00:00+05:30',
    connectedAt: '2026-12-29T10:00:15+05:30',
    ...overrides,
  };
}

async function main() {
  // 1-4. shouldSaveRefreshRecoveryCandidate eligibility
  await run('saves candidate only for accepted connecting/connected/reconnecting calls', () => {
    for (const status of ['connecting', 'connected', 'reconnecting'] as const) {
      assert.equal(shouldSaveRefreshRecoveryCandidate(makeCall({ status, isAccepted: true })), true);
    }
  });

  await run('never saves candidate for ringing, ended, rejected, missed, or unaccepted error', () => {
    for (const status of ['ringing', 'ended', 'rejected', 'missed'] as const) {
      assert.equal(shouldSaveRefreshRecoveryCandidate(makeCall({ status, isAccepted: true })), false);
    }
    assert.equal(
      shouldSaveRefreshRecoveryCandidate(makeCall({ status: 'error', isAccepted: false, isTransportConnected: false })),
      false,
    );
    assert.equal(
      shouldSaveRefreshRecoveryCandidate(makeCall({ status: 'connecting', isAccepted: false, isTransportConnected: false })),
      false,
    );
  });

  // 5-9. buildRestoredRefreshSession safety & preservation
  await run('restores safe manual Retry Join session preserving callId, callerId, and connectedAt', () => {
    const restored = buildRestoredRefreshSession({
      candidate: makeCandidate(),
      historyEntries: [makeHistory()],
      remoteOwner: null,
      userId: '10',
      companySlug: 'acme',
      companyId: '100',
      branchId: '1',
    });
    assert.ok(restored);
    assert.equal(restored.backendCallId, 900);
    assert.equal(restored.callerId, '10');
    assert.equal(restored.status, 'error');
    assert.equal(restored.isAccepted, true);
    assert.equal(restored.isTransportConnected, false);
    assert.equal(restored.isRoomConnected, false);
    assert.equal(restored.connectedAt, '2026-12-29T10:00:15+05:30');
    assert.match(restored.statusMessage || '', /Retry Join/i);
  });

  await run('blocks recovery when another healthy tab owns the call', () => {
    const restored = buildRestoredRefreshSession({
      candidate: makeCandidate(),
      historyEntries: [makeHistory()],
      remoteOwner: {
        ownerDocId: 'other-tab',
        ownershipKey: SCOPE.ownershipKey,
        effectiveScopeKey: 'acme:100:1',
        generation: 1,
        callId: '900',
        backendCallId: 900,
        state: 'connected',
        hasWebLock: true,
        acquiredAt: Date.now(),
        lastHeartbeatAt: Date.now(),
        leaseExpiresAt: Date.now() + 60_000,
      },
      userId: '10',
      companySlug: 'acme',
      companyId: '100',
      branchId: '1',
    });
    assert.equal(restored, null);
  });

  await run('blocks recovery on user or company scope mismatch', () => {
    assert.equal(
      buildRestoredRefreshSession({
        candidate: makeCandidate(),
        historyEntries: [makeHistory()],
        remoteOwner: null,
        userId: '99',
        companySlug: 'acme',
        companyId: '100',
        branchId: '1',
      }),
      null,
    );
    assert.equal(
      buildRestoredRefreshSession({
        candidate: makeCandidate(),
        historyEntries: [makeHistory()],
        remoteOwner: null,
        userId: '10',
        companySlug: 'other-co',
        companyId: '200',
        branchId: '1',
      }),
      null,
    );
  });

  await run('blocks recovery when history confirms ended, rejected, missed, or left', () => {
    for (const pStatus of ['left', 'rejected', 'missed', 'ended']) {
      assert.equal(
        reconcileInterruptedCallWithHistory(makeCandidate(), [
          makeHistory({ callStatus: 'ended', participantStatus: pStatus, outcome: 'completed' }),
        ]),
        null,
      );
    }
  });

  await run('allows candidate when call is absent from capped 100-record history', () => {
    const res = reconcileInterruptedCallWithHistory(makeCandidate(), []);
    assert.ok(res);
    assert.equal(res.backendCallId, 900);
  });

  // 10-14. Hardened sessionStorage validation in CallTabLockCoordinator
  await run('consumeRefreshRecoveryCandidate accepts valid candidate and stores no tokens', () => {
    let nowMs = 1_000_000;
    const sessionStore = makeMemoryStorage();
    const coord = new CallTabLockManager({
      storage: makeMemoryStorage(),
      sessionStorage: sessionStore,
      now: () => nowMs,
      createBroadcastChannel: () => null,
    });
    coord.initialize({ userId: '10', companySlug: 'acme', companyId: '100', branchId: '1' });
    coord.saveRefreshRecoveryCandidate({
      callId: '900',
      backendCallId: 900,
      chatId: '10_20',
      chatName: 'Peer',
      callType: 'audio',
      callMode: 'individual',
      direction: 'outgoing',
      isAccepted: true,
      callerId: '10',
      callerName: 'Me',
      startedAt: '2026-12-29T10:00:00+05:30',
      ownershipKey: SCOPE.ownershipKey,
      effectiveScopeKey: 'acme:100:1',
    });
    const raw = sessionStore.getItem(CALL_REFRESH_CANDIDATE_KEY) || '';
    assert.ok(!raw.includes('token'));
    assert.ok(!raw.includes('Bearer'));
    nowMs += 5_000;
    const consumed = coord.consumeRefreshRecoveryCandidate();
    assert.ok(consumed);
    assert.equal(consumed.backendCallId, 900);
    // Consumed once
    assert.equal(coord.consumeRefreshRecoveryCandidate(), null);
  });

  await run('consumeRefreshRecoveryCandidate rejects future savedAt timestamps', () => {
    const nowMs = 1_000_000;
    const sessionStore = makeMemoryStorage();
    const coord = new CallTabLockManager({
      storage: makeMemoryStorage(),
      sessionStorage: sessionStore,
      now: () => nowMs,
      createBroadcastChannel: () => null,
    });
    coord.initialize({ userId: '10', companySlug: 'acme', companyId: '100', branchId: '1' });
    sessionStore.setItem(
      CALL_REFRESH_CANDIDATE_KEY,
      JSON.stringify(makeCandidate({ savedAt: nowMs + 600_000 })),
    );
    assert.equal(coord.consumeRefreshRecoveryCandidate(), null);
  });

  await run('consumeRefreshRecoveryCandidate rejects expired, corrupted, and non-positive callId records', () => {
    const nowMs = 1_000_000;
    const sessionStore = makeMemoryStorage();
    const coord = new CallTabLockManager({
      storage: makeMemoryStorage(),
      sessionStorage: sessionStore,
      now: () => nowMs,
      createBroadcastChannel: () => null,
    });
    coord.initialize({ userId: '10', companySlug: 'acme', companyId: '100', branchId: '1' });

    // Corrupted JSON
    sessionStore.setItem(CALL_REFRESH_CANDIDATE_KEY, '{bad-json');
    assert.equal(coord.consumeRefreshRecoveryCandidate(), null);

    // Expired
    sessionStore.setItem(
      CALL_REFRESH_CANDIDATE_KEY,
      JSON.stringify(makeCandidate({ savedAt: nowMs - 300_000 })),
    );
    assert.equal(coord.consumeRefreshRecoveryCandidate(120_000), null);

    // Non-positive callId
    sessionStore.setItem(
      CALL_REFRESH_CANDIDATE_KEY,
      JSON.stringify(makeCandidate({ backendCallId: -5, savedAt: nowMs })),
    );
    assert.equal(coord.consumeRefreshRecoveryCandidate(), null);

    // Unaccepted candidate
    sessionStore.setItem(
      CALL_REFRESH_CANDIDATE_KEY,
      JSON.stringify(makeCandidate({ isAccepted: false, savedAt: nowMs })),
    );
    assert.equal(coord.consumeRefreshRecoveryCandidate(), null);
  });

  await run('pickPreservedConnectedAt preserves earlier original connectedAt across rejoin', () => {
    const refNow = Date.parse('2026-12-29T10:10:00+05:30');
    const preserved = pickPreservedConnectedAt(
      '2026-12-29T10:00:15+05:30',
      '2026-12-29T10:05:00+05:30',
      refNow,
    );
    assert.equal(preserved, '2026-12-29T10:00:15+05:30');
  });

  // 12-14. Phase 7F.1 extra safety checks
  await run('restored session preserves creator permission identity without auto-enabling media', () => {
    const restored = buildRestoredRefreshSession({
      candidate: makeCandidate({ callType: 'video', callerId: '10', isAccepted: true }),
      historyEntries: [makeHistory()],
      remoteOwner: null,
      userId: '10',
      companySlug: 'acme',
      companyId: '100',
      branchId: '1',
    });
    assert.ok(restored);
    assert.equal(restored.callerId, '10');
    assert.equal(restored.isRoomConnected, false);
    assert.equal(restored.isTransportConnected, false);
    assert.equal(restored.remoteScreenShare, undefined);
  });

  await run('cross-branch same-company recovery remains allowed for company-wide calling', () => {
    const restored = buildRestoredRefreshSession({
      candidate: makeCandidate(),
      historyEntries: [makeHistory()],
      remoteOwner: null,
      userId: '10',
      companySlug: 'acme',
      companyId: '100',
      branchId: '2',
    });
    assert.ok(restored);
    assert.equal(restored.backendCallId, 900);
  });

  await run('rejects far-future connectedAt when preserving original call timer anchor', () => {
    const refNow = Date.parse('2026-12-29T10:10:00+05:30');
    const preserved = pickPreservedConnectedAt(
      '2026-12-29T10:00:15+05:30',
      '2026-12-29T15:00:00+05:30',
      refNow,
    );
    assert.equal(preserved, '2026-12-29T10:00:15+05:30');
  });

  // 15-19. Phase 7F.2 repeated real browser reload persistence
  await run('repeated document reloads before history resolves keep valid candidate intact', () => {
    let nowMs = 2_000_000;
    const sharedSession = makeMemoryStorage();

    // Document 1 saves candidate during active call
    const doc1 = new CallTabLockManager({
      storage: makeMemoryStorage(),
      sessionStorage: sharedSession,
      now: () => nowMs,
      createBroadcastChannel: () => null,
    });
    doc1.initialize({ userId: '10', companySlug: 'acme', companyId: '100', branchId: '1' });
    doc1.saveRefreshRecoveryCandidate({
      callId: '950',
      backendCallId: 950,
      chatId: '10_20',
      chatName: 'Peer',
      callType: 'video',
      callMode: 'group',
      direction: 'outgoing',
      isAccepted: true,
      callerId: '10',
      callerName: 'Me',
      startedAt: '2026-12-29T10:00:00+05:30',
      ownershipKey: SCOPE.ownershipKey,
      effectiveScopeKey: 'acme:100:1',
    });

    // Document 2 loads (refresh #1) while history is pending
    nowMs += 5_000;
    const doc2 = new CallTabLockManager({
      storage: makeMemoryStorage(),
      sessionStorage: sharedSession,
      now: () => nowMs,
      createBroadcastChannel: () => null,
    });
    doc2.initialize({ userId: '10', companySlug: 'acme', companyId: '100', branchId: '1' });
    const peek1 = doc2.peekRefreshRecoveryCandidate(120_000);
    assert.ok(peek1);
    assert.equal(peek1.backendCallId, 950);

    // Document 3 loads (refresh #2 before doc2 finishes)
    nowMs += 10_000;
    const doc3 = new CallTabLockManager({
      storage: makeMemoryStorage(),
      sessionStorage: sharedSession,
      now: () => nowMs,
      createBroadcastChannel: () => null,
    });
    doc3.initialize({ userId: '10', companySlug: 'acme', companyId: '100', branchId: '1' });
    const peek2 = doc3.peekRefreshRecoveryCandidate(120_000);
    assert.ok(peek2);
    assert.equal(peek2.backendCallId, 950);
    // Original savedAt MUST NOT be extended by repeated reads
    assert.equal(peek2.savedAt, peek1.savedAt);
  });

  await run('repeated peek reads never extend candidate lifetime past expiration', () => {
    let nowMs = 3_000_000;
    const sharedSession = makeMemoryStorage();
    const coord = new CallTabLockManager({
      storage: makeMemoryStorage(),
      sessionStorage: sharedSession,
      now: () => nowMs,
      createBroadcastChannel: () => null,
    });
    coord.initialize({ userId: '10', companySlug: 'acme', companyId: '100', branchId: '1' });
    sharedSession.setItem(CALL_REFRESH_CANDIDATE_KEY, JSON.stringify(makeCandidate({ savedAt: nowMs })));

    nowMs += 100_000;
    assert.ok(coord.peekRefreshRecoveryCandidate(120_000));

    nowMs += 30_000; // total 130s > 120s TTL
    assert.equal(coord.peekRefreshRecoveryCandidate(120_000), null);
    assert.equal(sharedSession.getItem(CALL_REFRESH_CANDIDATE_KEY), null);
  });

  await run('clearRefreshRecoveryCandidateIfMatches never deletes a newer candidate', () => {
    const sharedSession = makeMemoryStorage();
    const coord = new CallTabLockManager({
      storage: makeMemoryStorage(),
      sessionStorage: sharedSession,
      now: () => 4_000_000,
      createBroadcastChannel: () => null,
    });
    coord.initialize({ userId: '10', companySlug: 'acme', companyId: '100', branchId: '1' });
    sharedSession.setItem(
      CALL_REFRESH_CANDIDATE_KEY,
      JSON.stringify(makeCandidate({ backendCallId: 999, savedAt: 4_000_000 })),
    );
    coord.clearRefreshRecoveryCandidateIfMatches(900);
    assert.ok(coord.peekRefreshRecoveryCandidate(120_000));
    assert.equal(coord.peekRefreshRecoveryCandidate(120_000)?.backendCallId, 999);
    coord.clearRefreshRecoveryCandidateIfMatches(999);
    assert.equal(coord.peekRefreshRecoveryCandidate(120_000), null);
  });

  await run('explicit clearRefreshRecoveryCandidate removes candidate immediately', () => {
    const sharedSession = makeMemoryStorage();
    const coord = new CallTabLockManager({
      storage: makeMemoryStorage(),
      sessionStorage: sharedSession,
      now: () => 5_000_000,
      createBroadcastChannel: () => null,
    });
    coord.initialize({ userId: '10', companySlug: 'acme', companyId: '100', branchId: '1' });
    sharedSession.setItem(
      CALL_REFRESH_CANDIDATE_KEY,
      JSON.stringify(makeCandidate({ savedAt: 5_000_000 })),
    );
    coord.clearRefreshRecoveryCandidate();
    assert.equal(coord.peekRefreshRecoveryCandidate(120_000), null);
  });

  await run('malformed candidate is removed safely on peek without throwing', () => {
    const sharedSession = makeMemoryStorage();
    const coord = new CallTabLockManager({
      storage: makeMemoryStorage(),
      sessionStorage: sharedSession,
      now: () => 6_000_000,
      createBroadcastChannel: () => null,
    });
    coord.initialize({ userId: '10', companySlug: 'acme', companyId: '100', branchId: '1' });
    sharedSession.setItem(CALL_REFRESH_CANDIDATE_KEY, '{corrupt');
    assert.equal(coord.peekRefreshRecoveryCandidate(120_000), null);
    assert.equal(sharedSession.getItem(CALL_REFRESH_CANDIDATE_KEY), null);
  });

  console.log(`\nALL ${passed} Phase 7F browser refresh & call recovery tests passed.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
