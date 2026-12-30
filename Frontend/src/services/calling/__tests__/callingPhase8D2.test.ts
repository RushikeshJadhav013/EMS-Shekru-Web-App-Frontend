import assert from 'node:assert/strict';
import {
  canEndCallForEveryone,
  canMuteAllParticipants,
  canMuteParticipant,
  getMuteAllEligibleParticipantIds,
} from '@/utils/callPermissions';
import { resolveMicrophoneMutedState } from '@/services/calling/livekitService';
import { resolveRemoteMediaMuted } from '@/services/calling/speakerAudioControl';
import type { CallParticipantInfo, CallSession } from '@/types/calling';

let passed = 0;

function run(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`PASS: [8D.2] ${name}`);
    });
}

function makeParticipant(overrides: Partial<CallParticipantInfo> = {}): CallParticipantInfo {
  return {
    userId: '2',
    name: 'Rahul Patil',
    isLocal: false,
    isMuted: false,
    isCameraOn: false,
    connectionState: 'connected',
    ...overrides,
  };
}

function makeGroupCall(overrides: Partial<CallSession> = {}): CallSession {
  return {
    callId: '901',
    backendCallId: 901,
    callerId: '1',
    callerName: 'Host User',
    startedAt: '2026-12-30T10:00:00+05:30',
    chatId: 'grp-901',
    chatName: 'Engineering Sync',
    callMode: 'group',
    callType: 'audio',
    direction: 'outgoing',
    status: 'connected',
    isRoomConnected: true,
    isTransportConnected: true,
    participants: [
      makeParticipant({ userId: '1', name: 'Host', isLocal: true, isMuted: false }),
      makeParticipant({ userId: '2', name: 'Peer A', isMuted: false }),
      makeParticipant({ userId: '3', name: 'Peer B', isMuted: true }),
      makeParticipant({ userId: '4', name: 'Peer C', isMuted: false, connectionState: 'ringing' }),
      makeParticipant({ userId: '5', name: 'Peer D', isMuted: false, connectionState: 'left' }),
      makeParticipant({ userId: '6', name: 'Peer E', isMuted: false }),
    ],
    ...overrides,
  };
}

async function main() {
  // === PROVISIONAL HOST MODERATION PERMISSIONS ===
  await run('valid connected group call creator can mute connected unmuted remote participant', () => {
    const call = makeGroupCall();
    assert.deepEqual(canMuteParticipant(call, '1', '2'), { allowed: true });
    assert.deepEqual(canMuteParticipant(call, 1, 6), { allowed: true });
  });

  await run('non-creator (including Admin/HR/TL roles) cannot mute without creator identity', () => {
    const call = makeGroupCall({
      participants: [
        makeParticipant({ userId: '1', name: 'Creator', role: 'employee', isMuted: false }),
        makeParticipant({ userId: '2', name: 'AdminPeer', role: 'admin', isLocal: true, isMuted: false }),
        makeParticipant({ userId: '3', name: 'HRPeer', role: 'hr', isMuted: false }),
        makeParticipant({ userId: '4', name: 'TLPeer', role: 'team_lead', isMuted: false }),
      ],
    });
    assert.equal(canMuteParticipant(call, '2', '1').reason, 'not_creator');
    assert.equal(canMuteParticipant(call, '3', '1').reason, 'not_creator');
    assert.equal(canMuteParticipant(call, '4', '1').reason, 'not_creator');
  });

  await run('self-target, local participant, missing/invalid IDs, and not-in-call targets are denied', () => {
    const call = makeGroupCall();
    assert.equal(canMuteParticipant(call, '1', '1').reason, 'self_target');
    assert.equal(canMuteParticipant(call, '1', '').reason, 'invalid_target');
    assert.equal(canMuteParticipant(call, '1', '0').reason, 'invalid_target');
    assert.equal(canMuteParticipant(call, '0', '2').reason, 'not_creator');
    assert.equal(canMuteParticipant(call, '', '2').reason, 'not_creator');
    assert.equal(canMuteParticipant(call, '1', '999').reason, 'target_not_in_call');
    assert.equal(canMuteParticipant(null, '1', '2').reason, 'invalid_call');
  });

  await run('disconnected, left, already-muted, and pending-mute targets are ineligible', () => {
    const call = makeGroupCall();
    assert.equal(canMuteParticipant(call, '1', '3').reason, 'target_already_muted');
    assert.equal(canMuteParticipant(call, '1', '4').reason, 'target_disconnected');
    assert.equal(canMuteParticipant(call, '1', '5').reason, 'target_disconnected');
    assert.equal(
      canMuteParticipant(call, '1', '2', { isPendingMute: true }).reason,
      'mute_pending',
    );
  });

  await run('individual calls, non-active calls, and ending calls are denied by provisional policy', () => {
    const individual = makeGroupCall({ callMode: 'individual' });
    assert.equal(canMuteParticipant(individual, '1', '2').reason, 'not_group_call');
    assert.equal(canMuteAllParticipants(individual, '1').reason, 'not_group_call');
    // Existing End for Everyone rule remains unchanged for individual calls
    assert.equal(canEndCallForEveryone(individual, '2'), true);

    const ended = makeGroupCall({ status: 'ended' });
    assert.equal(canMuteParticipant(ended, '1', '2').reason, 'call_not_active');
    assert.equal(canMuteAllParticipants(ended, '1').reason, 'call_not_active');

    const active = makeGroupCall();
    assert.equal(canMuteParticipant(active, '1', '2', { isEndingCall: true }).reason, 'call_ending');
    assert.equal(canMuteAllParticipants(active, '1', { isEndingCall: true }).reason, 'call_ending');
  });

  await run('reconnecting group call preserves creator eligibility for moderation prep', () => {
    const call = makeGroupCall({ status: 'reconnecting' });
    assert.equal(canMuteParticipant(call, '1', '2').allowed, true);
  });

  await run('Mute All excludes host, muted, ringing, left, and pending participants', () => {
    const call = makeGroupCall();
    assert.deepEqual(getMuteAllEligibleParticipantIds(call, '1'), ['2', '6']);
    assert.deepEqual(
      getMuteAllEligibleParticipantIds(call, '1', { pendingMuteUserIds: new Set(['2']) }),
      ['6'],
    );
    const res = canMuteAllParticipants(call, '1');
    assert.equal(res.allowed, true);
    assert.deepEqual(res.eligibleUserIds, ['2', '6']);
  });

  await run('Mute All reports ineligible when all remote participants are already muted or disconnected', () => {
    const call = makeGroupCall({
      participants: [
        makeParticipant({ userId: '1', isLocal: true, isMuted: false }),
        makeParticipant({ userId: '2', isMuted: true }),
        makeParticipant({ userId: '3', isMuted: false, connectionState: 'left' }),
      ],
    });
    const res = canMuteAllParticipants(call, '1');
    assert.equal(res.allowed, false);
    assert.equal(res.reason, 'no_eligible_participants');
    assert.deepEqual(res.eligibleUserIds, []);
  });

  // === MICROPHONE PUBLICATION STATE ACCURACY ===
  await run('missing microphone publication reports muted for both local and remote', () => {
    assert.equal(resolveMicrophoneMutedState(null, { isLocal: true }), true);
    assert.equal(resolveMicrophoneMutedState(undefined, { isLocal: false }), true);
  });

  await run('local microphone remains conservative when track is missing', () => {
    assert.equal(resolveMicrophoneMutedState({ isMuted: false, track: undefined }, { isLocal: true }), true);
    assert.equal(resolveMicrophoneMutedState({ isMuted: true, track: {} }, { isLocal: true }), true);
    assert.equal(resolveMicrophoneMutedState({ isMuted: false, track: {} }, { isLocal: true }), false);
  });

  await run('remote unsubscribed unmuted microphone is NOT falsely reported as muted', () => {
    assert.equal(resolveMicrophoneMutedState({ isMuted: false, track: undefined }, { isLocal: false }), false);
    assert.equal(resolveMicrophoneMutedState({ isMuted: true, track: {} }, { isLocal: false }), true);
    assert.equal(resolveMicrophoneMutedState({ isMuted: true, track: undefined }, { isLocal: false }), true);
    assert.equal(resolveMicrophoneMutedState({ isMuted: undefined, track: undefined }, { isLocal: false }), true);
  });

  await run('local speaker mute remains strictly independent from microphone publication state', () => {
    const remoteUnmutedPub = { isMuted: false, track: undefined };
    assert.equal(resolveMicrophoneMutedState(remoteUnmutedPub, { isLocal: false }), false);
    assert.equal(resolveRemoteMediaMuted(false, true), true); // speaker muted locally
    assert.equal(resolveRemoteMediaMuted(true, false), true); // local preview always muted
  });

  console.log(`\nPhase 8D.2 tests completed: ${passed} passed, 0 failed`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
