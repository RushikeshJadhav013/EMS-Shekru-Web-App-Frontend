import assert from 'node:assert/strict';
import {
  HOST_MODERATION_BACKEND_CAPABILITIES,
  HostModerationCoordinator,
  normalizeBulkMuteResult,
  resolveHostMuteMicTrackSid,
  shouldShowHostMutedToast,
} from '@/services/calling/hostModerationCoordinator';
import type { CallParticipantInfo, CallSession } from '@/types/calling';

let passed = 0;

function run(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`PASS: [8D.4] ${name}`);
    });
}

function makeParticipant(overrides: Partial<CallParticipantInfo> = {}): CallParticipantInfo {
  return {
    userId: '2',
    name: 'Peer A',
    isLocal: false,
    isMuted: false,
    isCameraOn: true,
    isScreenSharing: false,
    connectionState: 'connected',
    ...overrides,
  };
}

function makeGroupCall(overrides: Partial<CallSession> = {}): CallSession {
  return {
    callId: '960',
    backendCallId: 960,
    callerId: '1',
    callerName: 'Host User',
    startedAt: '2026-12-30T14:20:00+05:30',
    chatId: 'grp-960',
    chatName: 'All Hands',
    callMode: 'group',
    callType: 'video',
    direction: 'outgoing',
    status: 'connected',
    isRoomConnected: true,
    isTransportConnected: true,
    participants: [
      makeParticipant({ userId: '1', name: 'Host', isLocal: true, isMuted: false }),
      makeParticipant({ userId: '2', name: 'Peer A', isMuted: false }),
      makeParticipant({ userId: '3', name: 'Peer B', isMuted: false }),
      makeParticipant({ userId: '4', name: 'Peer C', isMuted: true }),
      makeParticipant({ userId: '5', name: 'Peer D', isMuted: false, connectionState: 'left' }),
      makeParticipant({ userId: '6', name: 'Peer E', isMuted: false, connectionState: 'ringing' }),
      makeParticipant({ userId: '0', name: 'Invalid ID', isMuted: false }),
    ],
    ...overrides,
  };
}

function createDeferred<T>() {
  let resolve!: (val: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function main() {
  const bulkEnabled = { muteAllSupported: true };
  const indEnabled = { individualMuteSupported: true };

  // 1. Default capability flags remain strictly disabled
  await run('01. default production Mute All capability remains false and fails closed', () => {
    assert.equal(HOST_MODERATION_BACKEND_CAPABILITIES.muteAllSupported, false);
    assert.equal(HOST_MODERATION_BACKEND_CAPABILITIES.individualMuteSupported, false);
    assert.equal(HOST_MODERATION_BACKEND_CAPABILITIES.remoteUnmuteSupported, false);
    assert.equal(HOST_MODERATION_BACKEND_CAPABILITIES.socketEventConfirmed, false);

    const coordinator = new HostModerationCoordinator();
    const res = coordinator.beginMuteAll({
      scopeKey: 'shekru:1',
      callId: 960,
      currentUserId: 1,
      call: makeGroupCall(),
    });
    assert.equal(res.allowed, false);
    assert.equal(res.reason, 'backend_unsupported');
    assert.deepEqual(res.eligibleUserIds, []);
  });

  // 2. Creator eligibility, non-creator, admin-only, missing creator, individual, ended/ending calls
  await run('02. enforces creator-only group call eligibility for audio and video calls', () => {
    const coordinator = new HostModerationCoordinator();
    const videoCall = makeGroupCall({ callType: 'video' });
    const audioCall = makeGroupCall({ callType: 'audio' });

    const okVideo = coordinator.beginMuteAll({
      scopeKey: 'shekru:1',
      callId: 960,
      currentUserId: 1,
      call: videoCall,
      capabilities: bulkEnabled,
    });
    assert.equal(okVideo.allowed, true);
    assert.deepEqual(okVideo.eligibleUserIds, ['2', '3']);
    coordinator.completeBulk(okVideo.token);

    const okAudio = coordinator.beginMuteAll({
      scopeKey: 'shekru:1',
      callId: 960,
      currentUserId: 1,
      call: audioCall,
      capabilities: bulkEnabled,
    });
    assert.equal(okAudio.allowed, true);
    assert.deepEqual(okAudio.eligibleUserIds, ['2', '3']);
    coordinator.completeBulk(okAudio.token);

    assert.equal(
      coordinator.beginMuteAll({
        scopeKey: 'shekru:2',
        callId: 960,
        currentUserId: 2,
        call: makeGroupCall({
          participants: [
            makeParticipant({ userId: '1', role: 'employee' }),
            makeParticipant({ userId: '2', role: 'admin', isLocal: true }),
          ],
        }),
        capabilities: bulkEnabled,
      }).reason,
      'not_creator',
    );
    assert.equal(
      coordinator.beginMuteAll({
        scopeKey: 'shekru:1',
        callId: 960,
        currentUserId: 1,
        call: makeGroupCall({ callerId: undefined }),
        capabilities: bulkEnabled,
      }).reason,
      'not_creator',
    );
    assert.equal(
      coordinator.beginMuteAll({
        scopeKey: 'shekru:1',
        callId: 960,
        currentUserId: 1,
        call: makeGroupCall({ callMode: 'individual' }),
        capabilities: bulkEnabled,
      }).reason,
      'not_group_call',
    );
    assert.equal(
      coordinator.beginMuteAll({
        scopeKey: 'shekru:1',
        callId: 960,
        currentUserId: 1,
        call: makeGroupCall({ status: 'ended' }),
        capabilities: bulkEnabled,
      }).reason,
      'call_not_active',
    );
    assert.equal(
      coordinator.beginMuteAll({
        scopeKey: 'shekru:1',
        callId: 960,
        currentUserId: 1,
        call: makeGroupCall(),
        isEndingCall: true,
        capabilities: bulkEnabled,
      }).reason,
      'call_ending',
    );
    assert.equal(
      coordinator.beginMuteAll({
        scopeKey: 'shekru:1',
        callId: 999,
        currentUserId: 1,
        call: makeGroupCall(),
        capabilities: bulkEnabled,
      }).reason,
      'call_not_active',
    );
  });

  // 3. Deduplicates duplicate participant IDs and rejects when no eligible participants exist
  await run('03. deduplicates duplicate participant IDs and rejects empty eligible snapshots', () => {
    const coordinator = new HostModerationCoordinator();
    const dupCall = makeGroupCall({
      participants: [
        makeParticipant({ userId: '1', isLocal: true, isMuted: false }),
        makeParticipant({ userId: '2', isMuted: false }),
        makeParticipant({ userId: '2', isMuted: false }),
      ],
    });
    const res = coordinator.beginMuteAll({
      scopeKey: 'shekru:1',
      callId: 960,
      currentUserId: 1,
      call: dupCall,
      capabilities: bulkEnabled,
    });
    assert.equal(res.allowed, true);
    assert.deepEqual(res.eligibleUserIds, ['2']);
    coordinator.completeBulk(res.token);

    const allMuted = makeGroupCall({
      participants: [
        makeParticipant({ userId: '1', isLocal: true, isMuted: false }),
        makeParticipant({ userId: '2', isMuted: true }),
      ],
    });
    const emptyRes = coordinator.beginMuteAll({
      scopeKey: 'shekru:1',
      callId: 960,
      currentUserId: 1,
      call: allMuted,
      capabilities: bulkEnabled,
    });
    assert.equal(emptyRes.allowed, false);
    assert.equal(emptyRes.reason, 'no_eligible_participants');
  });

  // 4. Duplicate bulk request suppression
  await run('04. suppresses rapid duplicate Mute All requests for same scope and call', () => {
    const coordinator = new HostModerationCoordinator();
    const call = makeGroupCall();

    const first = coordinator.beginMuteAll({
      scopeKey: 'shekru:1',
      callId: 960,
      currentUserId: 1,
      call,
      capabilities: bulkEnabled,
    });
    const second = coordinator.beginMuteAll({
      scopeKey: 'shekru:1',
      callId: 960,
      currentUserId: 1,
      call,
      capabilities: bulkEnabled,
    });

    assert.equal(first.allowed, true);
    assert.equal(second.allowed, false);
    assert.equal(second.reason, 'bulk_mute_pending');
    assert.equal(coordinator.isBulkPending('shekru:1', 960), true);
    assert.equal(coordinator.completeBulk(first.token), true);
    assert.equal(coordinator.isBulkPending('shekru:1', 960), false);
  });

  // 5. Individual mute pending when Mute All starts -> excludes A without disturbing A's lock
  await run('05. individual mute pending for Peer A excludes A from Mute All snapshot safely', () => {
    const coordinator = new HostModerationCoordinator();
    const call = makeGroupCall();

    const indA = coordinator.beginMute({
      scopeKey: 'shekru:1',
      callId: 960,
      targetUserId: 2,
      currentUserId: 1,
      call,
      capabilities: indEnabled,
    });
    assert.equal(indA.allowed, true);

    const bulk = coordinator.beginMuteAll({
      scopeKey: 'shekru:1',
      callId: 960,
      currentUserId: 1,
      call,
      capabilities: bulkEnabled,
    });
    assert.equal(bulk.allowed, true);
    assert.deepEqual(bulk.eligibleUserIds, ['3']);

    // Completing bulk must NOT release Peer A's individual lock
    assert.equal(coordinator.completeBulk(bulk.token), true);
    assert.equal(coordinator.isPending('shekru:1', 960, 2), true);
    assert.equal(coordinator.isPending('shekru:1', 960, 3), false);
    assert.equal(coordinator.complete(indA.token), true);
  });

  // 6. Bulk mute pending blocks overlapping individual mute, allows non-snapshot participant
  await run('06. active Mute All blocks overlapping individual mute but allows participant outside snapshot', () => {
    const coordinator = new HostModerationCoordinator();
    const call = makeGroupCall();

    const bulk = coordinator.beginMuteAll({
      scopeKey: 'shekru:1',
      callId: 960,
      currentUserId: 1,
      call,
      capabilities: bulkEnabled,
    });
    assert.equal(bulk.allowed, true);

    // Overlapping Peer A blocked
    const dupA = coordinator.beginMute({
      scopeKey: 'shekru:1',
      callId: 960,
      targetUserId: 2,
      currentUserId: 1,
      call,
      capabilities: indEnabled,
    });
    assert.equal(dupA.allowed, false);
    assert.equal(dupA.reason, 'mute_pending');

    // New participant Peer Z joins AFTER snapshot -> independent eligible mute allowed
    const callWithZ = makeGroupCall({
      participants: [
        ...call.participants,
        makeParticipant({ userId: '99', name: 'Peer Z', isMuted: false }),
      ],
    });
    const indZ = coordinator.beginMute({
      scopeKey: 'shekru:1',
      callId: 960,
      targetUserId: 99,
      currentUserId: 1,
      call: callWithZ,
      capabilities: indEnabled,
    });
    assert.equal(indZ.allowed, true);

    coordinator.completeBulk(bulk.token);
    assert.equal(coordinator.isPending('shekru:1', 960, 99), true);
    assert.equal(coordinator.complete(indZ.token), true);
  });

  // 7. Lifecycle invalidation: call end, host switch call, company switch, logout/relogin, ABA rejoin
  await run('07. invalidates stale bulk tokens on call end, new call, company switch, logout, and rejoin', async () => {
    const coordinator = new HostModerationCoordinator();
    const call = makeGroupCall();

    const oldBulk = coordinator.beginMuteAll({
      scopeKey: 'shekru:1',
      callId: 960,
      currentUserId: 1,
      call,
      capabilities: bulkEnabled,
    });
    assert.ok(oldBulk.token);

    assert.equal(
      coordinator.isBulkTokenCurrent(oldBulk.token, {
        scopeKey: 'shekru:1',
        call: makeGroupCall({ status: 'ended' }),
      }),
      false,
    );
    assert.equal(
      coordinator.isBulkTokenCurrent(oldBulk.token, {
        scopeKey: 'shekru:1',
        call: makeGroupCall({ callId: '961', backendCallId: 961 }),
      }),
      false,
    );
    assert.equal(
      coordinator.isBulkTokenCurrent(oldBulk.token, {
        scopeKey: 'other-co:1',
        call,
      }),
      false,
    );

    // Deferred rejection + reset prevents stale completion from releasing newer bulk lock
    const d = createDeferred<void>();
    d.reject(new Error('timeout'));
    await assert.rejects(() => d.promise);

    coordinator.reset();
    const newBulk = coordinator.beginMuteAll({
      scopeKey: 'shekru:1',
      callId: 960,
      currentUserId: 1,
      call,
      capabilities: bulkEnabled,
    });
    assert.equal(newBulk.allowed, true);
    assert.equal(coordinator.completeBulk(oldBulk.token), false);
    assert.equal(coordinator.isBulkPending('shekru:1', 960), true);
    assert.equal(coordinator.completeBulk(newBulk.token), true);
  });

  // 8. Partial success, full success, complete failure, skipped, and unresolved result normalization
  await run('08. normalizeBulkMuteResult reports full, partial, failed, and unresolved results accurately', () => {
    const allMuted = normalizeBulkMuteResult(['2', '3'], [
      { userId: '2', status: 'muted' },
      { userId: '3', status: 'success' },
    ]);
    assert.equal(allMuted.outcome, 'all_muted');
    assert.equal(allMuted.summaryMessage, '2 participants muted.');

    const partial = normalizeBulkMuteResult(['2', '3', '4'], [
      { userId: '2', status: 'muted' },
      { userId: '3', status: 'failed' },
    ]);
    assert.equal(partial.outcome, 'partial');
    assert.deepEqual(partial.mutedIds, ['2']);
    assert.deepEqual(partial.failedIds, ['3']);
    assert.deepEqual(partial.unresolvedIds, ['4']);
    assert.equal(partial.summaryMessage, '1 participant muted. 2 could not be muted.');

    const allSkipped = normalizeBulkMuteResult(['2'], [
      { userId: '2', status: 'already_muted' },
    ]);
    assert.equal(allSkipped.outcome, 'all_failed');
    assert.deepEqual(allSkipped.skippedIds, ['2']);
    assert.equal(allSkipped.summaryMessage, 'No participants available to mute.');
  });

  // 9. Rejects duplicate/contradictory/unexpected participant result entries
  await run('09. rejects duplicate, contradictory, unexpected, and malformed participant results', () => {
    const res = normalizeBulkMuteResult(['2', '3'], [
      { userId: '2', status: 'muted' },
      { userId: '2', status: 'failed' },
      { userId: '999', status: 'muted' },
      { userId: '3', status: 'mystery_status' },
    ]);
    assert.deepEqual(res.mutedIds, []);
    assert.deepEqual(res.unresolvedIds, ['2', '3']);
    assert.deepEqual(res.rejectedDuplicateIds, ['2']);
    assert.deepEqual(res.rejectedUnexpectedIds, ['999']);
  });

  // 10. Microphone track safety: excludes camera, screen share video/audio, ambiguous mics
  await run('10. reuses resolveHostMuteMicTrackSid rejecting camera, screen-share audio, and ambiguous mics', () => {
    assert.equal(
      resolveHostMuteMicTrackSid([
        { source: 'camera', kind: 'video', trackSid: 'CAM_1' },
        { source: 'screen_share', kind: 'video', trackSid: 'SCR_V' },
        { source: 'screen_share_audio', kind: 'audio', trackSid: 'SCR_A' },
        { source: 'microphone', kind: 'audio', trackSid: 'MIC_1' },
      ]),
      'MIC_1',
    );
    assert.equal(
      resolveHostMuteMicTrackSid([
        { source: 'microphone', kind: 'audio', trackSid: 'MIC_1' },
        { source: 'microphone', kind: 'audio', trackSid: 'MIC_2' },
      ]),
      null,
    );
  });

  // 11. Duplicate & delayed moderation event suppression + self-unmute + toast privacy
  await run('11. suppresses duplicate/delayed bulk events and preserves self-unmute and toast privacy', () => {
    const coordinator = new HostModerationCoordinator();
    const first = coordinator.evaluateIncomingEvent(
      {
        eventId: 'bulk-evt-1',
        callId: 960,
        targetUserId: 2,
        mutedByUserId: 1,
        source: 'host_moderation',
        isMuted: true,
        sequence: 1,
        timestampMs: 1_000,
      },
      960,
      2,
    );
    assert.equal(first.shouldApply, true);
    assert.equal(first.shouldNotifyTarget, true);

    const dup = coordinator.evaluateIncomingEvent(
      {
        eventId: 'bulk-evt-1',
        callId: 960,
        targetUserId: 2,
        mutedByUserId: 1,
        source: 'host_moderation',
        isMuted: true,
        sequence: 1,
        timestampMs: 1_000,
      },
      960,
      2,
    );
    assert.equal(dup.shouldApply, false);
    assert.equal(dup.reason, 'duplicate_event');

    const selfUnmute = coordinator.evaluateIncomingEvent(
      {
        eventId: 'self-unmute-2',
        callId: 960,
        targetUserId: 2,
        source: 'self',
        isMuted: false,
        sequence: 2,
        timestampMs: 1_500,
      },
      960,
      2,
    );
    assert.equal(selfUnmute.shouldApply, true);
    assert.equal(selfUnmute.shouldNotifyTarget, false);

    assert.equal(
      shouldShowHostMutedToast(
        { source: 'host_moderation', isMuted: true, targetUserId: 1, mutedByUserId: 1 },
        1,
      ),
      false,
    );
  });

  // 12. clearCall and reset reclaim both pendingBulk and per-target state
  await run('12. clearCall and reset reclaim pendingBulk and per-target locks cleanly', () => {
    const coordinator = new HostModerationCoordinator();
    coordinator.beginMuteAll({
      scopeKey: 'shekru:1',
      callId: 960,
      currentUserId: 1,
      call: makeGroupCall(),
      capabilities: bulkEnabled,
    });
    assert.equal(coordinator.getCacheSizes().pendingBulk, 1);
    assert.equal(coordinator.getCacheSizes().pending, 2);

    coordinator.clearCall(960);
    assert.equal(coordinator.getCacheSizes().pendingBulk, 0);
    assert.equal(coordinator.getCacheSizes().pending, 0);
  });

  // 13. Exact participant leave -> clearTarget -> rejoin -> new individual lock -> old bulk completes (ABA)
  await run('13. leave/rejoin ABA keeps new individual lock intact when previous bulk completes', () => {
    const coordinator = new HostModerationCoordinator();
    const call = makeGroupCall();

    const bulk = coordinator.beginMuteAll({
      scopeKey: 'shekru:1',
      callId: 960,
      currentUserId: 1,
      call,
      capabilities: bulkEnabled,
    });
    assert.equal(bulk.allowed, true);

    // Participant A (userId '2') leaves Call 960
    coordinator.clearTarget(960, 2);
    assert.equal(coordinator.isPending('shekru:1', 960, 2), false);
    assert.equal(coordinator.isPending('shekru:1', 960, 3), true);

    // Participant A rejoins and receives a new individual moderation request
    const newIndA = coordinator.beginMute({
      scopeKey: 'shekru:1',
      callId: 960,
      targetUserId: 2,
      currentUserId: 1,
      call,
      capabilities: indEnabled,
    });
    assert.equal(newIndA.allowed, true);

    // Previous bulk completes -> releases B (3) and bulk lock, MUST NOT release new individual lock for A (2)
    assert.equal(coordinator.completeBulk(bulk.token), true);
    assert.equal(coordinator.isBulkPending('shekru:1', 960), false);
    assert.equal(coordinator.isPending('shekru:1', 960, 3), false);
    assert.equal(coordinator.isPending('shekru:1', 960, 2), true);
    assert.equal(coordinator.complete(newIndA.token), true);
  });

  // 14. Snapshot immutability & collision-free delimiter keys
  await run('14. freezes returned token snapshots and avoids colon delimiter collisions in clearCall/clearTarget', () => {
    const coordinator = new HostModerationCoordinator();
    const call = makeGroupCall({ callId: '999', backendCallId: 999 });

    // scopeKey contains '960' after ':', which previously collided with clearCall(960)
    const otherScopeBulk = coordinator.beginMuteAll({
      scopeKey: 'shekru:960',
      callId: 999,
      currentUserId: 1,
      call,
      capabilities: bulkEnabled,
    });
    assert.equal(otherScopeBulk.allowed, true);

    // Mutating returned eligibleUserIds array does not affect internal snapshot
    otherScopeBulk.eligibleUserIds.push('888');
    assert.equal(Object.isFrozen(otherScopeBulk.token!.eligibleUserIds), true);

    // clearCall(960) must NOT clear callId 999 in scope 'shekru:960'
    coordinator.clearCall(960);
    assert.equal(coordinator.isBulkPending('shekru:960', 999), true);
    assert.equal(coordinator.isPending('shekru:960', 999, 2), true);

    // clearTarget(960, 999) must NOT clear target 2 in callId 999
    coordinator.clearTarget(960, 999);
    assert.equal(coordinator.isPending('shekru:960', 999, 2), true);

    assert.equal(coordinator.completeBulk(otherScopeBulk.token), true);
    assert.equal(coordinator.isBulkPending('shekru:960', 999), false);
    assert.equal(coordinator.isPending('shekru:960', 999, 2), false);
  });

  // 15. normalizeBulkMuteResult classification invariant across mixed/malformed inputs
  await run('15. normalizeBulkMuteResult preserves mutually exclusive sum invariant without mutating inputs', () => {
    const snapshot = ['2', '2', '3', '4', '5', '   ', '0'];
    const snapshotCopy = [...snapshot];
    const raw = [
      { userId: '2', status: 'muted' },
      { userId: '2', status: 'muted' },
      { userId: '3', status: 'already_muted' },
      { userId: '4', status: 'failed' },
      { userId: '999', status: 'muted' },
      null as unknown as { userId: string; status: string },
    ];
    const res = normalizeBulkMuteResult(snapshot, raw);
    assert.deepEqual(snapshot, snapshotCopy);
    const totalClassified =
      res.mutedIds.length +
      res.skippedIds.length +
      res.failedIds.length +
      res.unresolvedIds.length;
    assert.equal(totalClassified, 4);
    assert.deepEqual(res.mutedIds, ['2']);
    assert.deepEqual(res.skippedIds, ['3']);
    assert.deepEqual(res.failedIds, ['4']);
    assert.deepEqual(res.unresolvedIds, ['5']);
    assert.deepEqual(res.rejectedDuplicateIds, ['2']);
    assert.deepEqual(res.rejectedUnexpectedIds, ['999']);

    // Malformed runtime inputs never throw
    const bad1 = normalizeBulkMuteResult(null, []);
    assert.equal(bad1.outcome, 'invalid');
    const bad2 = normalizeBulkMuteResult(['2'], {} as unknown as []);
    assert.equal(bad2.outcome, 'all_failed');
    assert.deepEqual(bad2.unresolvedIds, ['2']);
  });

  // 16. All eligible participants already have pending individual locks -> empty snapshot rejected
  await run('16. rejects Mute All without creating bulk lock when all eligible targets are individually pending', () => {
    const coordinator = new HostModerationCoordinator();
    const call = makeGroupCall();

    const indA = coordinator.beginMute({
      scopeKey: 'shekru:1',
      callId: 960,
      targetUserId: 2,
      currentUserId: 1,
      call,
      capabilities: indEnabled,
    });
    const indB = coordinator.beginMute({
      scopeKey: 'shekru:1',
      callId: 960,
      targetUserId: 3,
      currentUserId: 1,
      call,
      capabilities: indEnabled,
    });
    assert.equal(indA.allowed, true);
    assert.equal(indB.allowed, true);

    const bulk = coordinator.beginMuteAll({
      scopeKey: 'shekru:1',
      callId: 960,
      currentUserId: 1,
      call,
      capabilities: bulkEnabled,
    });
    assert.equal(bulk.allowed, false);
    assert.equal(bulk.reason, 'no_eligible_participants');
    assert.equal(coordinator.isBulkPending('shekru:1', 960), false);
    assert.equal(coordinator.getCacheSizes().pendingBulk, 0);

    coordinator.complete(indA.token);
    coordinator.complete(indB.token);
  });

  console.log(`\nPhase 8D.4 tests completed: ${passed} passed, 0 failed.`);
}

main().catch((err) => {
  console.error('Phase 8D.4 test failure:', err);
  process.exit(1);
});
