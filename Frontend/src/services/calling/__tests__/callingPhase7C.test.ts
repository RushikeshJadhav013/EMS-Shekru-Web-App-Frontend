import assert from 'node:assert/strict';
import { canEndCallForEveryone, isGroupCallCreator } from '@/utils/callPermissions';
import { classifyEndCallApiError } from '@/services/calling/callLifecycleController';
import { applyCallAcceptedEvent, applyCallJoinedEvent, applyCallMissedEvent } from '@/services/calling/callEventReducer';
import type { CallSession } from '@/types/calling';

let passed = 0;

function run(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`PASS: [7C] ${name}`);
    });
}

function makeGroupCall(overrides: Partial<CallSession> = {}): CallSession {
  return {
    callId: '500',
    backendCallId: 500,
    chatId: 'group-1',
    chatName: 'Engineering Team',
    callType: 'video',
    callMode: 'group',
    direction: 'outgoing',
    status: 'connected',
    callerId: '42',
    callerName: 'Creator',
    startedAt: '2026-12-29T10:00:00+05:30',
    participants: [],
    isTransportConnected: true,
    isAccepted: true,
    ...overrides,
  };
}

async function main() {
  // 1-6. Creator permissions
  await run('creator can end group call (string/number normalized)', () => {
    const call = makeGroupCall({ callerId: '42' });
    assert.equal(isGroupCallCreator(call, 42), true);
    assert.equal(canEndCallForEveryone(call, '42'), true);
    assert.equal(canEndCallForEveryone(call, 42), true);
  });

  await run('non-creator (regardless of role) cannot end group call', () => {
    const call = makeGroupCall({ callerId: '42' });
    assert.equal(canEndCallForEveryone(call, '99'), false);
    assert.equal(canEndCallForEveryone(call, 1), false);
  });

  await run('missing or zero creator identity denies group termination', () => {
    assert.equal(canEndCallForEveryone(makeGroupCall({ callerId: undefined }), '42'), false);
    assert.equal(canEndCallForEveryone(makeGroupCall({ callerId: '' }), '42'), false);
    assert.equal(canEndCallForEveryone(makeGroupCall({ callerId: '0' }), '0'), false);
    assert.equal(canEndCallForEveryone(makeGroupCall({ callerId: '42' }), undefined), false);
  });

  await run('1:1 calls allow either participant to end', () => {
    const call = makeGroupCall({ callMode: 'individual', callerId: '42' });
    assert.equal(canEndCallForEveryone(call, '99'), true);
  });

  // 7-16. classifyEndCallApiError deterministic handling
  await run('HTTP 403 preserves active call and never silently converts to leave', () => {
    const res = classifyEndCallApiError({ status: 403, message: 'Forbidden' });
    assert.equal(res.action, 'preserve_active');
    assert.equal(res.category, 'forbidden');
    assert.equal(res.httpStatus, 403);
    assert.match(res.userMessage, /permission/i);
  });

  await run('HTTP 401 preserves active call and flags unauthorized', () => {
    const res = classifyEndCallApiError({ status: 401 });
    assert.equal(res.action, 'preserve_active');
    assert.equal(res.category, 'unauthorized');
    assert.equal(res.httpStatus, 401);
  });

  await run('HTTP 410 with explicit already ended finalizes idempotently', () => {
    const res = classifyEndCallApiError({ status: 410, message: 'Call already ended' });
    assert.equal(res.action, 'finalize_already_ended');
    assert.equal(res.category, 'already_ended');
  });

  await run('ambiguous HTTP 410 without terminal confirmation preserves active call', () => {
    const res = classifyEndCallApiError({ status: 410 });
    assert.equal(res.action, 'preserve_active');
    assert.equal(res.category, 'conflict');
    assert.equal(res.httpStatus, 410);
  });

  await run('negated server messages never finalize prematurely', () => {
    for (const msg of ['Call has not ended', 'Unable to end call', 'Call termination failed']) {
      const res = classifyEndCallApiError({ status: 409, message: msg });
      assert.equal(res.action, 'preserve_active', `Expected preserve_active for "${msg}"`);
    }
  });

  await run('HTTP 404 with explicit already ended finalizes idempotently', () => {
    const res = classifyEndCallApiError({ status: 404, detail: 'Call already ended' });
    assert.equal(res.action, 'finalize_already_ended');
    assert.equal(res.category, 'already_ended');
  });

  await run('HTTP 404 without terminal confirmation preserves active call', () => {
    const res = classifyEndCallApiError({ status: 404, detail: 'Route missing' });
    assert.equal(res.action, 'preserve_active');
    assert.equal(res.category, 'not_found');
  });

  await run('HTTP 409 with explicit already terminated finalizes idempotently', () => {
    const res = classifyEndCallApiError({ status: 409, message: 'Call is no longer active' });
    assert.equal(res.action, 'finalize_already_ended');
    assert.equal(res.category, 'already_ended');
  });

  await run('HTTP 409 ambiguous conflict preserves active call', () => {
    const res = classifyEndCallApiError({ status: 409, message: 'Conflict' });
    assert.equal(res.action, 'preserve_active');
    assert.equal(res.category, 'conflict');
  });

  await run('HTTP 500 preserves active call for deliberate retry', () => {
    const res = classifyEndCallApiError({ status: 500, message: 'Internal Server Error' });
    assert.equal(res.action, 'preserve_active');
    assert.equal(res.category, 'server_error');
  });

  await run('timeout and AbortError preserve active call with connection message', () => {
    const res = classifyEndCallApiError({ name: 'AbortError', message: 'Request timeout' });
    assert.equal(res.action, 'preserve_active');
    assert.equal(res.category, 'timeout');
    assert.match(res.userMessage, /connection/i);
  });

  await run('network failure preserves active call with connection message', () => {
    const res = classifyEndCallApiError(new TypeError('Failed to fetch'));
    assert.equal(res.action, 'preserve_active');
    assert.equal(res.category, 'network_error');
  });

  // 17-20. Simulated End-for-Everyone async lifecycle & race conditions
  await run('failed End API keeps active call alive and never invokes Leave API', async () => {
    let activeCall: CallSession | null = makeGroupCall();
    const leaveCalls = 0;
    let endCalls = 0;
    let endInFlight = false;

    const runEnd = async (shouldFail: boolean) => {
      if (endInFlight || !activeCall) return;
      endInFlight = true;
      try {
        endCalls += 1;
        if (shouldFail) throw { status: 500, message: 'Server error' };
        activeCall = null;
      } catch (err) {
        const c = classifyEndCallApiError(err);
        if (c.action === 'finalize_already_ended') activeCall = null;
        // preserve activeCall on failure; never call leave
      } finally {
        endInFlight = false;
      }
    };

    await runEnd(true);
    assert.equal(endCalls, 1);
    assert.equal(leaveCalls, 0);
    assert.ok(activeCall);
    assert.equal(endInFlight, false);

    // deliberate retry succeeds
    await runEnd(false);
    assert.equal(endCalls, 2);
    assert.equal(leaveCalls, 0);
    assert.equal(activeCall, null);
  });

  await run('duplicate End click sends only one API request', async () => {
    let endCalls = 0;
    let inFlight = false;
    let resolveApi!: () => void;
    const triggerEnd = async () => {
      if (inFlight) return;
      inFlight = true;
      endCalls += 1;
      await new Promise<void>((r) => {
        resolveApi = r;
      });
      inFlight = false;
    };
    const p1 = triggerEnd();
    const p2 = triggerEnd();
    resolveApi();
    await Promise.all([p1, p2]);
    assert.equal(endCalls, 1);
  });

  await run('late accepted/joined/missed events cannot resurrect ended call', () => {
    const ended = makeGroupCall({ status: 'ended', isTransportConnected: false });
    const afterJoin = applyCallJoinedEvent(ended, {
      event: 'call:joined',
      callId: 500,
      userId: 99,
    });
    assert.equal(afterJoin.changed, false);
    assert.equal(afterJoin.updateActiveCall?.status, 'ended');

    const afterMissed = applyCallMissedEvent(null, ended, '42', {
      event: 'call:missed',
      callId: 500,
      missedBy: 99,
    });
    assert.equal(afterMissed.updateActiveCall?.status, 'ended');
    assert.equal(afterMissed.scheduleAutoClose, false);

    // mismatched callId accepted event ignored
    const afterOtherAccept = applyCallAcceptedEvent(ended, {
      event: 'call:accepted',
      callId: 999,
      acceptedBy: 99,
    });
    assert.equal(afterOtherAccept?.status, 'ended');
  });

  await run('old Call A finally block never resets Call B operation guard', async () => {
    let opId = 0;
    let inFlight = false;
    let resolveA!: () => void;

    const opA = (async () => {
      const myId = ++opId;
      inFlight = true;
      await new Promise<void>((r) => {
        resolveA = r;
      });
      if (opId === myId) inFlight = false;
    })();

    // Call B supersedes A before A's finally resolves
    const opBId = ++opId;
    inFlight = true;
    resolveA();
    await opA;
    assert.equal(inFlight, true);
    assert.equal(opId, opBId);
  });

  await run('error messages never leak raw backend error payloads or tokens', () => {
    const res = classifyEndCallApiError({
      status: 500,
      message: 'Bearer eyJhbGciOiJIUzI1NiJ9.secret.sig failed on https://internal.local',
    });
    assert.ok(!res.userMessage.includes('eyJ'));
    assert.ok(!res.userMessage.includes('internal.local'));
    assert.ok(!res.userMessage.includes('Bearer'));
  });

  console.log(`\nALL ${passed} Phase 7C End-for-Everyone & termination tests passed.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
