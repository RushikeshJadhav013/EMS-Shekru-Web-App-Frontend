import assert from 'node:assert/strict';
import {
  clearCallDiagnostics,
  getEphemeralTabRef,
  getRecentCallDiagnostics,
  logCallDiagnostic,
  sanitizeDiagnosticDetail,
} from '@/services/calling/callDiagnostics';
import { evaluateIncomingCallDisposition } from '@/services/calling/callEventReducer';
import type { CallSession } from '@/types/calling';

let passed = 0;

function run(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`PASS: [7B] ${name}`);
    });
}

function makeCall(overrides: Partial<CallSession> = {}): CallSession {
  return {
    callId: '100',
    backendCallId: 100,
    chatId: '1_2',
    chatName: 'Group Alpha',
    callType: 'video',
    callMode: 'group',
    direction: 'incoming',
    status: 'connected',
    callerId: '1',
    callerName: 'Caller',
    startedAt: '2026-12-29T10:00:00+05:30',
    participants: [],
    isTransportConnected: true,
    ...overrides,
  };
}

const baseDisposition = {
  payloadCallId: 200,
  initiatedBy: '10',
  currentUserId: '20',
  incomingStatus: 'ringing',
  isTokenValid: true,
  isTerminated: false,
  isHandledElsewhere: false,
  hasRemoteOwnerForThisCall: false,
  remoteActiveOwnerCallId: undefined as number | undefined,
  hasAnyRemoteActiveOwner: false,
  localActiveCall: null as CallSession | null,
  localIncomingCall: null as CallSession | null,
};

async function main() {
  // 1-2. Valid group & individual incoming calls accepted for display
  await run('valid incoming group call accepted for display', () => {
    const res = evaluateIncomingCallDisposition(baseDisposition);
    assert.deepEqual(res, { kind: 'accept_modal' });
  });

  await run('consecutive different callId from same caller accepted', () => {
    const res = evaluateIncomingCallDisposition({
      ...baseDisposition,
      payloadCallId: 201,
      localActiveCall: makeCall({ backendCallId: 200, status: 'ended', isTransportConnected: false }),
    });
    assert.deepEqual(res, { kind: 'accept_modal' });
  });

  // 3-8. Distinct granular suppression reasons (never collapsed)
  await run('self-initiated event suppressed with reason self_initiated', () => {
    const res = evaluateIncomingCallDisposition({
      ...baseDisposition,
      initiatedBy: '20',
      currentUserId: '20',
    });
    assert.deepEqual(res, { kind: 'ignore', reason: 'self_initiated' });
  });

  await run('invalid auth token suppressed with reason invalid_auth_token', () => {
    const res = evaluateIncomingCallDisposition({
      ...baseDisposition,
      isTokenValid: false,
    });
    assert.deepEqual(res, { kind: 'ignore', reason: 'invalid_auth_token' });
  });

  await run('terminal incoming status suppressed with reason terminal_incoming_status', () => {
    for (const status of ['ended', 'missed', 'rejected', 'cancelled', 'canceled']) {
      const res = evaluateIncomingCallDisposition({
        ...baseDisposition,
        incomingStatus: status,
      });
      assert.deepEqual(res, { kind: 'ignore', reason: 'terminal_incoming_status' });
    }
  });

  await run('locally terminated call suppressed with reason already_terminated_locally', () => {
    const res = evaluateIncomingCallDisposition({
      ...baseDisposition,
      isTerminated: true,
    });
    assert.deepEqual(res, { kind: 'ignore', reason: 'already_terminated_locally' });
  });

  await run('handledElsewhere suppressed with reason handled_in_other_tab', () => {
    const res = evaluateIncomingCallDisposition({
      ...baseDisposition,
      isHandledElsewhere: true,
    });
    assert.deepEqual(res, { kind: 'ignore', reason: 'handled_in_other_tab' });
  });

  await run('remote owner for same call suppressed with reason owned_in_other_tab', () => {
    const res = evaluateIncomingCallDisposition({
      ...baseDisposition,
      hasRemoteOwnerForThisCall: true,
    });
    assert.deepEqual(res, { kind: 'ignore', reason: 'owned_in_other_tab' });
  });

  await run('duplicate incoming call suppressed with reason duplicate_incoming_or_active', () => {
    const res = evaluateIncomingCallDisposition({
      ...baseDisposition,
      localIncomingCall: makeCall({ backendCallId: 200, status: 'ringing', isTransportConnected: false }),
    });
    assert.deepEqual(res, { kind: 'ignore', reason: 'duplicate_incoming_or_active' });
  });

  // 9-12. Prior terminal states do NOT block new incoming call
  await run('prior ended, rejected, missed, and error states do not block new incoming call', () => {
    for (const status of ['ended', 'rejected', 'missed', 'error'] as const) {
      const res = evaluateIncomingCallDisposition({
        ...baseDisposition,
        payloadCallId: 300,
        localActiveCall: makeCall({ backendCallId: 250, status, isTransportConnected: false }),
      });
      assert.deepEqual(res, { kind: 'accept_modal' });
    }
  });

  // 13-15. Busy protections remain enforced
  await run('active connected call reports busy designated handler', () => {
    const res = evaluateIncomingCallDisposition({
      ...baseDisposition,
      payloadCallId: 301,
      localActiveCall: makeCall({ backendCallId: 250, status: 'connected' }),
    });
    assert.deepEqual(res, { kind: 'busy', isDesignatedHandler: true });
  });

  await run('remote tab active call suppresses secondary tab popup', () => {
    const res = evaluateIncomingCallDisposition({
      ...baseDisposition,
      payloadCallId: 302,
      hasAnyRemoteActiveOwner: true,
      remoteActiveOwnerCallId: 99,
    });
    assert.deepEqual(res, { kind: 'busy', isDesignatedHandler: false, remoteCallId: 99 });
  });

  await run('reconnecting call remains protected as busy', () => {
    const res = evaluateIncomingCallDisposition({
      ...baseDisposition,
      payloadCallId: 303,
      localActiveCall: makeCall({ backendCallId: 250, status: 'reconnecting' }),
    });
    assert.deepEqual(res, { kind: 'busy', isDesignatedHandler: true });
  });

  // 16-19. Privacy-safe diagnostic sanitization, ephemeral tabRef, disabled default & cleanup
  await run('sanitizeDiagnosticDetail redacts tokens, PII, and participant IDs', () => {
    const sanitized = sanitizeDiagnosticDetail({
      token: 'secret-token',
      employeeName: 'Alice Smith',
      email: 'alice@example.com',
      callerId: '42',
      reason: 'owned_in_other_tab',
      callType: 'video',
    });
    assert.equal(sanitized?.token, '[REDACTED]');
    assert.equal(sanitized?.employeeName, '[REDACTED]');
    assert.equal(sanitized?.email, '[REDACTED]');
    assert.equal(sanitized?.callerId, '[REDACTED]');
    assert.equal(sanitized?.reason, 'owned_in_other_tab');
    assert.equal(sanitized?.callType, 'video');
  });

  await run('ephemeral tabRef is non-empty opaque identifier', () => {
    const tabRef = getEphemeralTabRef();
    assert.ok(tabRef.startsWith('tab_'));
    assert.ok(tabRef.length >= 8);
  });

  await run('diagnostics disabled by default in non-dev test environment without throwing', () => {
    clearCallDiagnostics();
    logCallDiagnostic({
      callId: 200,
      side: 'receiver',
      event: 'INCOMING_EVENT_RECEIVED',
      detail: { callType: 'video' },
    });
    assert.equal(getRecentCallDiagnostics().length, 0);
  });

  console.log(`\nALL ${passed} Phase 7B group delivery & diagnostics tests passed.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
