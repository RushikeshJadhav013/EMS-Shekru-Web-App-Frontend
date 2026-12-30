import assert from 'node:assert/strict';
import {
  HOST_MODERATION_BACKEND_CAPABILITIES,
  HOST_MUTED_TOAST_MESSAGE,
  HostModerationCoordinator,
  resolveHostMuteMicTrackSid,
  shouldShowHostMutedToast,
} from '@/services/calling/hostModerationCoordinator';
import { resolveMicrophoneMutedState } from '@/services/calling/livekitService';
import {
  canMuteAllParticipants,
  canMuteParticipant,
} from '@/utils/callPermissions';
import type { CallParticipantInfo, CallSession } from '@/types/calling';

let passed = 0;

function run(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`PASS: [8D.3] ${name}`);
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
    callId: '950',
    backendCallId: 950,
    callerId: '1',
    callerName: 'Host User',
    startedAt: '2026-12-30T14:00:00+05:30',
    chatId: 'grp-950',
    chatName: 'Moderation Test Group',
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
  const enabledCaps = { individualMuteSupported: true };

  // 1. Default backend capability flag keeps unsupported moderation disabled
  await run('01. default backend capability flags keep unsupported moderation unavailable', () => {
    assert.equal(HOST_MODERATION_BACKEND_CAPABILITIES.individualMuteSupported, false);
    assert.equal(HOST_MODERATION_BACKEND_CAPABILITIES.muteAllSupported, false);
    assert.equal(HOST_MODERATION_BACKEND_CAPABILITIES.remoteUnmuteSupported, false);
    assert.equal(HOST_MODERATION_BACKEND_CAPABILITIES.socketEventConfirmed, false);

    const coordinator = new HostModerationCoordinator();
    const res = coordinator.beginMute({
      scopeKey: 'shekru:1',
      callId: 950,
      targetUserId: 2,
      currentUserId: 1,
      call: makeGroupCall(),
    });
    assert.equal(res.allowed, false);
    assert.equal(res.reason, 'backend_unsupported');
  });

  // 2. Creator eligibility and denied roles/targets
  await run('02. creator may mute eligible remote participant; non-creator, admin-only, self, missing creator denied', () => {
    const coordinator = new HostModerationCoordinator();
    const call = makeGroupCall();

    const ok = coordinator.beginMute({
      scopeKey: 'shekru:1',
      callId: 950,
      targetUserId: 2,
      currentUserId: 1,
      call,
      capabilities: enabledCaps,
    });
    assert.equal(ok.allowed, true);
    assert.ok(ok.token);
    coordinator.complete(ok.token);

    assert.equal(canMuteParticipant(call, '2', '3').reason, 'not_creator');
    assert.equal(canMuteParticipant(call, '1', '1').reason, 'self_target');
    assert.equal(canMuteParticipant(makeGroupCall({ callerId: undefined }), '1', '2').reason, 'not_creator');
    assert.equal(
      canMuteParticipant(
        makeGroupCall({
          participants: [
            makeParticipant({ userId: '1', role: 'employee' }),
            makeParticipant({ userId: '2', role: 'admin', isLocal: true }),
          ],
        }),
        '2',
        '1',
      ).reason,
      'not_creator',
    );
    assert.equal(canMuteParticipant(call, '1', '').reason, 'invalid_target');
    assert.equal(canMuteParticipant(call, '1', '5').reason, 'target_disconnected');
    assert.equal(canMuteParticipant(makeGroupCall({ status: 'ended' }), '1', '2').reason, 'call_not_active');
    assert.equal(canMuteParticipant(call, '1', '4').reason, 'target_already_muted');
    assert.equal(canMuteAllParticipants(makeGroupCall({ callMode: 'individual' }), '1').reason, 'not_group_call');
  });

  // 3. Duplicate click suppression & independent concurrent moderation across targets
  await run('03. suppresses duplicate clicks per target while allowing independent concurrent targets', () => {
    const coordinator = new HostModerationCoordinator();
    const call = makeGroupCall();

    const firstA = coordinator.beginMute({
      scopeKey: 'shekru:1',
      callId: 950,
      targetUserId: 2,
      currentUserId: 1,
      call,
      capabilities: enabledCaps,
    });
    const dupA = coordinator.beginMute({
      scopeKey: 'shekru:1',
      callId: 950,
      targetUserId: 2,
      currentUserId: 1,
      call,
      capabilities: enabledCaps,
    });
    const firstB = coordinator.beginMute({
      scopeKey: 'shekru:1',
      callId: 950,
      targetUserId: 3,
      currentUserId: 1,
      call,
      capabilities: enabledCaps,
    });

    assert.equal(firstA.allowed, true);
    assert.equal(dupA.allowed, false);
    assert.equal(dupA.reason, 'mute_pending');
    assert.equal(firstB.allowed, true);
    assert.equal(coordinator.isPending('shekru:1', 950, 2), true);
    assert.equal(coordinator.isPending('shekru:1', 950, 3), true);

    assert.equal(coordinator.complete(firstA.token), true);
    assert.equal(coordinator.isPending('shekru:1', 950, 2), false);
    assert.equal(coordinator.isPending('shekru:1', 950, 3), true);
  });

  // 4. Async race protection: participant leaves, call ends, logout/company switch, stale token
  await run('04. invalidates stale moderation tokens on participant leave, call end, new call, logout, and company switch', async () => {
    const coordinator = new HostModerationCoordinator();
    const call = makeGroupCall();
    const req = coordinator.beginMute({
      scopeKey: 'shekru:1',
      callId: 950,
      targetUserId: 2,
      currentUserId: 1,
      call,
      capabilities: enabledCaps,
    });
    assert.ok(req.token);

    // Participant left while request in flight
    const leftCall = makeGroupCall({
      participants: call.participants.map((p) =>
        p.userId === '2' ? { ...p, connectionState: 'left' } : p,
      ),
    });
    assert.equal(
      coordinator.isTokenCurrent(req.token, {
        scopeKey: 'shekru:1',
        call: leftCall,
        targetMustBeConnected: true,
      }),
      false,
    );

    // Call ended while request in flight
    assert.equal(
      coordinator.isTokenCurrent(req.token, {
        scopeKey: 'shekru:1',
        call: makeGroupCall({ status: 'ended' }),
      }),
      false,
    );

    // Different call ID cannot accept old call response
    assert.equal(
      coordinator.isTokenCurrent(req.token, {
        scopeKey: 'shekru:1',
        call: makeGroupCall({ callId: '951', backendCallId: 951 }),
      }),
      false,
    );

    // Company switch / scope change rejected
    assert.equal(
      coordinator.isTokenCurrent(req.token, {
        scopeKey: 'other-co:1',
        call,
      }),
      false,
    );

    // Deferred failure clears pending lock safely
    const d = createDeferred<void>();
    d.reject(new Error('403 forbidden'));
    await assert.rejects(() => d.promise);
    assert.equal(coordinator.complete(req.token), true);
    assert.equal(coordinator.isPending('shekru:1', 950, 2), false);

    // Reset (logout) prevents stale completion from clearing a newer token
    const oldReq = coordinator.beginMute({
      scopeKey: 'shekru:1',
      callId: 950,
      targetUserId: 2,
      currentUserId: 1,
      call,
      capabilities: enabledCaps,
    });
    coordinator.reset();
    const newReq = coordinator.beginMute({
      scopeKey: 'shekru:1',
      callId: 950,
      targetUserId: 2,
      currentUserId: 1,
      call,
      capabilities: enabledCaps,
    });
    assert.equal(coordinator.complete(oldReq.token), false);
    assert.equal(coordinator.isPending('shekru:1', 950, 2), true);
    assert.equal(coordinator.complete(newReq.token), true);
  });

  // 5. Duplicate, delayed, out-of-order moderation events & self-unmute preservation
  await run('05. suppresses duplicate & stale moderation events and allows newer self-unmute', () => {
    const coordinator = new HostModerationCoordinator();

    const first = coordinator.evaluateIncomingEvent(
      {
        eventId: 'evt-1',
        callId: 950,
        targetUserId: 2,
        mutedByUserId: 1,
        source: 'host_moderation',
        isMuted: true,
        sequence: 10,
        timestampMs: 1_000,
      },
      950,
      2,
    );
    assert.equal(first.shouldApply, true);
    assert.equal(first.shouldNotifyTarget, true);
    assert.equal(HOST_MUTED_TOAST_MESSAGE, 'You were muted by the host.');

    // Duplicate eventId suppressed
    const dup = coordinator.evaluateIncomingEvent(
      {
        eventId: 'evt-1',
        callId: 950,
        targetUserId: 2,
        mutedByUserId: 1,
        source: 'host_moderation',
        isMuted: true,
        sequence: 10,
        timestampMs: 1_000,
      },
      950,
      2,
    );
    assert.equal(dup.shouldApply, false);
    assert.equal(dup.shouldNotifyTarget, false);
    assert.equal(dup.reason, 'duplicate_event');

    // Newer intentional self-unmute applies without host-mute toast
    const unmute = coordinator.evaluateIncomingEvent(
      {
        eventId: 'evt-2',
        callId: 950,
        targetUserId: 2,
        source: 'self',
        isMuted: false,
        sequence: 11,
        timestampMs: 1_500,
      },
      950,
      2,
    );
    assert.equal(unmute.shouldApply, true);
    assert.equal(unmute.shouldNotifyTarget, false);

    // Delayed older moderation event cannot overwrite newer self-unmute
    const stale = coordinator.evaluateIncomingEvent(
      {
        eventId: 'evt-3',
        callId: 950,
        targetUserId: 2,
        mutedByUserId: 1,
        source: 'host_moderation',
        isMuted: true,
        sequence: 9,
        timestampMs: 900,
      },
      950,
      2,
    );
    assert.equal(stale.shouldApply, false);
    assert.equal(stale.reason, 'stale_sequence');

    // Wrong call event ignored
    const wrongCall = coordinator.evaluateIncomingEvent(
      {
        eventId: 'evt-4',
        callId: 999,
        targetUserId: 2,
        mutedByUserId: 1,
        source: 'host_moderation',
        isMuted: true,
        sequence: 20,
        timestampMs: 2_000,
      },
      950,
      2,
    );
    assert.equal(wrongCall.shouldApply, false);
    assert.equal(wrongCall.reason, 'wrong_call');
  });

  // 6. Self-mute / device / reconnect never trigger false host-muted toast
  await run('06. self-mute, device loss, and reconnect never trigger host-muted toast', () => {
    assert.equal(
      shouldShowHostMutedToast(
        { source: 'self', isMuted: true, targetUserId: 2, mutedByUserId: 2 },
        2,
      ),
      false,
    );
    assert.equal(
      shouldShowHostMutedToast(
        { source: 'device', isMuted: true, targetUserId: 2 },
        2,
      ),
      false,
    );
    assert.equal(
      shouldShowHostMutedToast(
        { source: 'reconnect', isMuted: true, targetUserId: 2 },
        2,
      ),
      false,
    );
    assert.equal(
      shouldShowHostMutedToast(
        { source: 'host_moderation', isMuted: false, targetUserId: 2, mutedByUserId: 1 },
        2,
      ),
      false,
    );
  });

  // 7. Microphone track SID selection ignores camera, screen share video, and screen share audio
  await run('07. selects strictly microphone track SID and preserves camera/screen-share tracks', () => {
    const sid = resolveHostMuteMicTrackSid([
      { source: 'camera', kind: 'video', trackSid: 'TR_CAM' },
      { source: 'screen_share', kind: 'video', trackSid: 'TR_SCR_V' },
      { source: 'screen_share_audio', kind: 'audio', trackSid: 'TR_SCR_A' },
      { source: 'microphone', kind: 'audio', trackSid: 'TR_MIC' },
    ]);
    assert.equal(sid, 'TR_MIC');

    const none = resolveHostMuteMicTrackSid([
      { source: 'camera', kind: 'video', trackSid: 'TR_CAM' },
      { source: 'screen_share_audio', kind: 'audio', trackSid: 'TR_SCR_A' },
    ]);
    assert.equal(none, null);
  });

  // 8. Reconnection keeps local muted microphone state conservative
  await run('08. resolveMicrophoneMutedState preserves muted state conservatively across reconnect', () => {
    assert.equal(resolveMicrophoneMutedState(null, { isLocal: true }), true);
    assert.equal(resolveMicrophoneMutedState({ isMuted: true, track: {} }, { isLocal: true }), true);
    assert.equal(resolveMicrophoneMutedState({ isMuted: false, track: null }, { isLocal: true }), true);
    assert.equal(resolveMicrophoneMutedState({ isMuted: true, track: undefined }, { isLocal: false }), true);
    assert.equal(resolveMicrophoneMutedState({ isMuted: false, track: undefined }, { isLocal: false }), false);
  });

  // 9. Missing moderator identity, invalid sequences/timestamps, and wrong scope rejected without poisoning cache
  await run('09. rejects missing moderator, malformed sequence/timestamp, wrong scope without poisoning dedup cache', () => {
    assert.equal(
      shouldShowHostMutedToast(
        { source: 'host_moderation', isMuted: true, targetUserId: 2, mutedByUserId: undefined },
        2,
      ),
      false,
    );
    assert.equal(
      shouldShowHostMutedToast(
        { source: 'host_moderation', isMuted: true, targetUserId: 2, mutedByUserId: '   ' },
        2,
      ),
      false,
    );

    const coordinator = new HostModerationCoordinator();
    for (const badSeq of [NaN, Infinity, -1, 1.5]) {
      const r = coordinator.evaluateIncomingEvent(
        {
          eventId: 'bad-seq',
          callId: 950,
          targetUserId: 2,
          mutedByUserId: 1,
          source: 'host_moderation',
          isMuted: true,
          sequence: badSeq,
          timestampMs: 1_000,
        },
        950,
        2,
      );
      assert.equal(r.shouldApply, false);
      assert.equal(r.reason, 'invalid');
    }

    for (const badTs of [NaN, Infinity, -5]) {
      const r = coordinator.evaluateIncomingEvent(
        {
          eventId: 'bad-ts',
          callId: 950,
          targetUserId: 2,
          mutedByUserId: 1,
          source: 'host_moderation',
          isMuted: true,
          sequence: 1,
          timestampMs: badTs,
        },
        950,
        2,
      );
      assert.equal(r.shouldApply, false);
      assert.equal(r.reason, 'invalid');
    }

    const wrongScope = coordinator.evaluateIncomingEvent(
      {
        eventId: 'scope-evt',
        scopeKey: 'other:1',
        callId: 950,
        targetUserId: 2,
        mutedByUserId: 1,
        source: 'host_moderation',
        isMuted: true,
        sequence: 1,
        timestampMs: 1_000,
      },
      950,
      2,
      'shekru:2',
    );
    assert.equal(wrongScope.shouldApply, false);
    assert.equal(wrongScope.reason, 'wrong_scope');

    // Cache was not poisoned by invalid/wrong-scope events
    assert.deepEqual(coordinator.getCacheSizes(), { pending: 0, pendingBulk: 0, seenEvents: 0, orderEntries: 0 });
  });

  // 10. Sequence ordering wins over clock skew; equal sequence rejected
  await run('10. sequence ordering takes precedence over timestamps and rejects equal sequence conflicts', () => {
    const coordinator = new HostModerationCoordinator();
    const r1 = coordinator.evaluateIncomingEvent(
      {
        eventId: 'seq-5',
        callId: 950,
        targetUserId: 2,
        mutedByUserId: 1,
        source: 'host_moderation',
        isMuted: true,
        sequence: 5,
        timestampMs: 5_000,
      },
      950,
      2,
    );
    assert.equal(r1.shouldApply, true);

    // Older sequence with newer timestamp is rejected
    const olderSeqNewerTs = coordinator.evaluateIncomingEvent(
      {
        eventId: 'seq-4',
        callId: 950,
        targetUserId: 2,
        mutedByUserId: 1,
        source: 'host_moderation',
        isMuted: false,
        sequence: 4,
        timestampMs: 9_999,
      },
      950,
      2,
    );
    assert.equal(olderSeqNewerTs.shouldApply, false);
    assert.equal(olderSeqNewerTs.reason, 'stale_sequence');

    // Newer sequence with older timestamp (clock skew) is accepted
    const newerSeqOlderTs = coordinator.evaluateIncomingEvent(
      {
        eventId: 'seq-6',
        callId: 950,
        targetUserId: 2,
        source: 'self',
        isMuted: false,
        sequence: 6,
        timestampMs: 4_000,
      },
      950,
      2,
    );
    assert.equal(newerSeqOlderTs.shouldApply, true);
    assert.equal(newerSeqOlderTs.shouldNotifyTarget, false);

    // Equal sequence with conflicting state rejected
    const equalSeq = coordinator.evaluateIncomingEvent(
      {
        eventId: 'seq-6-conflict',
        callId: 950,
        targetUserId: 2,
        mutedByUserId: 1,
        source: 'host_moderation',
        isMuted: true,
        sequence: 6,
        timestampMs: 10_000,
      },
      950,
      2,
    );
    assert.equal(equalSeq.shouldApply, false);
    assert.equal(equalSeq.reason, 'stale_sequence');
  });

  // 11. Ambiguous multiple live mic publications and unpublished tracks fail closed
  await run('11. resolveHostMuteMicTrackSid rejects ambiguous multiple mic SIDs and unpublished tracks', () => {
    const ambiguous = resolveHostMuteMicTrackSid([
      { source: 'microphone', kind: 'audio', trackSid: 'TR_MIC_1' },
      { source: 'microphone', kind: 'audio', trackSid: 'TR_MIC_2' },
    ]);
    assert.equal(ambiguous, null);

    const unpublished = resolveHostMuteMicTrackSid([
      { source: 'microphone', kind: 'audio', trackSid: 'TR_MIC_OLD', isPublished: false },
    ]);
    assert.equal(unpublished, null);

    const replaced = resolveHostMuteMicTrackSid([
      { source: 'microphone', kind: 'audio', trackSid: 'TR_MIC_OLD', isPublished: false },
      { source: 'microphone', kind: 'audio', trackSid: 'TR_MIC_NEW', isPublished: true },
    ]);
    assert.equal(replaced, 'TR_MIC_NEW');

    const emptySid = resolveHostMuteMicTrackSid([
      { source: 'microphone', kind: 'audio', trackSid: '   ' },
    ]);
    assert.equal(emptySid, null);
  });

  // 12. Bounded event and order caches evict oldest entries after configured limit
  await run('12. bounds both seenEvents and orderEntries caches and supports clearCall/clearTarget', () => {
    const coordinator = new HostModerationCoordinator({ maxSeenEvents: 5, maxOrderEntries: 4 });
    for (let i = 1; i <= 10; i += 1) {
      coordinator.evaluateIncomingEvent(
        {
          eventId: `evt-${i}`,
          callId: 950,
          targetUserId: i,
          mutedByUserId: 1,
          source: 'host_moderation',
          isMuted: true,
          sequence: 1,
          timestampMs: 1_000 + i,
        },
        950,
        99,
      );
    }
    const sizes = coordinator.getCacheSizes();
    assert.equal(sizes.seenEvents, 5);
    assert.equal(sizes.orderEntries, 4);

    coordinator.clearTarget(950, 10);
    assert.equal(coordinator.getCacheSizes().orderEntries, 3);

    coordinator.clearCall(950);
    assert.equal(coordinator.getCacheSizes().orderEntries, 0);
  });

  // 13. beginMute rejects mismatched callId & stale completion after rejoin/reset cannot clear newer lock
  await run('13. beginMute rejects mismatched callId and stale ABA token cannot clear newer lock after rejoin', () => {
    const coordinator = new HostModerationCoordinator();
    const call = makeGroupCall();

    const mismatch = coordinator.beginMute({
      scopeKey: 'shekru:1',
      callId: 999,
      targetUserId: 2,
      currentUserId: 1,
      call,
      capabilities: enabledCaps,
    });
    assert.equal(mismatch.allowed, false);
    assert.equal(mismatch.reason, 'call_not_active');

    const req1 = coordinator.beginMute({
      scopeKey: 'shekru:1',
      callId: 950,
      targetUserId: 2,
      currentUserId: 1,
      call,
      capabilities: enabledCaps,
    });
    // Participant leaves & rejoins -> clearTarget clears old pending lock
    coordinator.clearTarget(950, 2);
    const req2 = coordinator.beginMute({
      scopeKey: 'shekru:1',
      callId: 950,
      targetUserId: 2,
      currentUserId: 1,
      call,
      capabilities: enabledCaps,
    });
    assert.equal(req2.allowed, true);
    assert.equal(coordinator.complete(req1.token), false);
    assert.equal(coordinator.isPending('shekru:1', 950, 2), true);
    assert.equal(coordinator.complete(req2.token), true);
    assert.equal(coordinator.isPending('shekru:1', 950, 2), false);
  });

  console.log(`\nPhase 8D.3 tests completed: ${passed} passed, 0 failed.`);
}

main().catch((err) => {
  console.error('Phase 8D.3 test failure:', err);
  process.exit(1);
});
