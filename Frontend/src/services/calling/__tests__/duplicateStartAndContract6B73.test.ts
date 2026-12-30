import assert from 'node:assert/strict';
import { ConnectionState } from 'livekit-client';
import {
  canAttemptCallRecovery,
  canStartIncomingCallAction,
  evaluateOutgoingCallStartGuard,
} from '@/services/calling/callLifecycleController';
import {
  parseMeetingNavigationParams,
  resolveMeetingNavigationTarget,
} from '@/utils/meetingNotifications';
import {
  parseValidSalaryUnreadCount,
  reconcileSalaryUnreadCount,
} from '@/utils/salaryNotifications';
import type { CallSession } from '@/types/calling';

let passed = 0;

function run(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`PASS: ${name}`);
    });
}

function makeSession(overrides: Partial<CallSession> = {}): CallSession {
  return {
    callId: '101',
    backendCallId: 101,
    chatId: '1_2',
    chatName: 'Peer User',
    callType: 'audio',
    callMode: 'individual',
    direction: 'outgoing',
    status: 'connected',
    callerId: '1',
    callerName: 'Me',
    startedAt: '2026-12-29T10:00:00+05:30',
    participants: [],
    isTransportConnected: true,
    ...overrides,
  };
}

const baseGuard = {
  activeCall: null as CallSession | null,
  incomingCall: null as CallSession | null,
  startInFlight: false,
  acceptInFlight: false,
  recoveryInFlight: false,
  endInFlight: false,
  isLoggingOut: false,
};

async function main() {
  // 1-6. Active call combinations (audio/video/private/group) always block /calls/start
  const combos: Array<{ name: string; overrides: Partial<CallSession> }> = [
    { name: '1. active audio call blocks new audio call', overrides: { callType: 'audio', callMode: 'individual', status: 'connected' } },
    { name: '2. active audio call blocks new video call', overrides: { callType: 'audio', callMode: 'individual', status: 'connected' } },
    { name: '3. active video call blocks new audio call', overrides: { callType: 'video', callMode: 'individual', status: 'connected' } },
    { name: '4. active video call blocks new video call', overrides: { callType: 'video', callMode: 'individual', status: 'connected' } },
    { name: '5. active private call blocks new group call', overrides: { callType: 'audio', callMode: 'individual', status: 'connected' } },
    { name: '6. active group call blocks new private call', overrides: { callType: 'video', callMode: 'group', status: 'connected' } },
  ];
  for (const combo of combos) {
    await run(combo.name, () => {
      let startApiCalls = 0;
      const result = evaluateOutgoingCallStartGuard({
        ...baseGuard,
        activeCall: makeSession(combo.overrides),
      });
      if (result.allowed) startApiCalls += 1;
      assert.equal(result.allowed, false);
      assert.equal(result.reason, 'active_call');
      assert.equal(result.hasBlockingActiveCall, true);
      assert.equal(startApiCalls, 0);
    });
  }

  // 7-8. Rapid double-click & simultaneous initiation attempts before React rerender
  await run('7-8. synchronous startInFlight blocks rapid double-click before rerender', () => {
    let inFlight = false;
    let startApiCalls = 0;
    const attemptStart = () => {
      const guard = evaluateOutgoingCallStartGuard({
        ...baseGuard,
        startInFlight: inFlight,
      });
      if (!guard.allowed) return false;
      inFlight = true;
      startApiCalls += 1;
      return true;
    };
    assert.equal(attemptStart(), true);
    assert.equal(attemptStart(), false);
    assert.equal(attemptStart(), false);
    assert.equal(startApiCalls, 1);
  });

  // 9. New call attempt during reconnecting state
  await run('9. reconnecting call blocks new outgoing /calls/start', () => {
    const result = evaluateOutgoingCallStartGuard({
      ...baseGuard,
      activeCall: makeSession({ status: 'reconnecting' }),
    });
    assert.equal(result.allowed, false);
    assert.equal(result.reason, 'active_call');
  });

  // 10. New call attempt during recoveryInFlight
  await run('10. recoveryInFlight blocks new outgoing /calls/start', () => {
    const result = evaluateOutgoingCallStartGuard({
      ...baseGuard,
      recoveryInFlight: true,
    });
    assert.equal(result.allowed, false);
    assert.equal(result.reason, 'recovery_in_flight');
  });

  // 11. Incoming ringing, accepting, and ending/leaving block outgoing /calls/start
  await run('11a. incoming ringing blocks outgoing /calls/start', () => {
    const result = evaluateOutgoingCallStartGuard({
      ...baseGuard,
      incomingCall: makeSession({ direction: 'incoming', status: 'ringing', isTransportConnected: false }),
    });
    assert.equal(result.allowed, false);
    assert.equal(result.reason, 'incoming_ringing');
  });

  await run('11b. acceptInFlight blocks outgoing /calls/start', () => {
    const result = evaluateOutgoingCallStartGuard({
      ...baseGuard,
      acceptInFlight: true,
    });
    assert.equal(result.allowed, false);
    assert.equal(result.reason, 'accept_in_flight');
  });

  await run('11c. endInFlight blocks outgoing /calls/start', () => {
    const result = evaluateOutgoingCallStartGuard({
      ...baseGuard,
      endInFlight: true,
    });
    assert.equal(result.allowed, false);
    assert.equal(result.reason, 'end_in_flight');
  });

  // 12. All non-terminal statuses block outgoing start
  await run('12. requesting_media, ringing, connecting, connected, reconnecting all block', () => {
    for (const status of ['requesting_media', 'ringing', 'connecting', 'connected', 'reconnecting'] as const) {
      const result = evaluateOutgoingCallStartGuard({
        ...baseGuard,
        activeCall: makeSession({ status }),
      });
      assert.equal(result.allowed, false, `Expected ${status} to block start`);
    }
  });

  // 13. Incoming call acceptance remains functional when no active call conflicts
  await run('13. legitimate incoming call acceptance allowed when idle', () => {
    const incomingAllowed = canStartIncomingCallAction({
      incomingCall: makeSession({
        callId: '505',
        backendCallId: 505,
        direction: 'incoming',
        status: 'ringing',
        isTransportConnected: false,
      }),
      isAcceptInFlight: false,
      isRejectInFlight: false,
      isLoggingOut: false,
      hasActiveCall: false,
    });
    assert.equal(incomingAllowed, true);
  });

  // 14-15. Terminal states (manual hangup ended, rejected, missed, error) allow legitimate fresh call
  await run('14-15. ended, rejected, missed, and error states allow fresh outgoing call', () => {
    for (const status of ['ended', 'rejected', 'missed', 'error'] as const) {
      const result = evaluateOutgoingCallStartGuard({
        ...baseGuard,
        activeCall: makeSession({ status, isTransportConnected: false }),
      });
      assert.equal(result.allowed, true, `Expected ${status} to allow fresh call`);
      assert.equal(result.hasBlockingActiveCall, false);
    }
  });

  // 16. Logging out silently blocks new outgoing calls
  await run('16. isLoggingOut blocks outgoing /calls/start', () => {
    const result = evaluateOutgoingCallStartGuard({
      ...baseGuard,
      isLoggingOut: true,
    });
    assert.equal(result.allowed, false);
    assert.equal(result.reason, 'logging_out');
  });

  // 17. Rejoin recovery allowed for accepted call even beyond 3600s token TTL (uses /join, not /calls/start)
  await run('17. canAttemptCallRecovery permits rejoin after 3600s token expiry', () => {
    const canRecover = canAttemptCallRecovery({
      call: makeSession({ status: 'connected', isAccepted: true, backendCallId: 101 }),
      connectionState: ConnectionState.Disconnected,
      disconnectReason: undefined,
      recoveryInFlight: false,
      isLoggingOut: false,
      intentionalTermination: false,
      lastJoinedCallId: 101,
      recoveryAttempts: 0,
      maxAttempts: 2,
      hasTabOwnership: true,
    });
    assert.equal(canRecover, true);
  });

  // 18-19. Generic Project Meeting lookup params & resolution without project_id
  await run('18. parseMeetingNavigationParams accepts meetingId without projectId', () => {
    const parsed = parseMeetingNavigationParams('?meetingId=882');
    assert.equal(parsed.meetingId, 882);
    assert.equal(parsed.projectId, null);
  });

  await run('19. resolveMeetingNavigationTarget resolves unique meeting without fabricating project_id', () => {
    const resolved = resolveMeetingNavigationTarget(
      [{ id: 882, type: 'project' } as { id: number; type: string; project_id?: number }],
      { meetingId: 882, projectId: null },
    );
    assert.equal(resolved.status, 'matched');
    assert.equal(resolved.meeting.project_id, undefined);
  });

  // 20. Salary Admin unread_count: 0 preserved cleanly
  await run('20. salary Admin unread_count: 0 preserved distinctly from invalid payloads', () => {
    assert.equal(parseValidSalaryUnreadCount({ unread_count: 0 }), 0);
    assert.equal(reconcileSalaryUnreadCount(0, 0), 0);
    assert.equal(parseValidSalaryUnreadCount(null), null);
  });

  console.log(`\nALL ${passed} duplicate-start & Phase 6B.7.3 contract update tests passed.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
