import assert from 'node:assert/strict';
import {
  computeSafeCallDurationSeconds,
  normalizeCallHistoryOutcome,
  normalizeCallHistoryResponse,
} from '@/services/calling/callApi';

let passed = 0;

function run(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`PASS: [7E] ${name}`);
    });
}

async function main() {
  // 1-6. Participant-over-global precedence
  await run('joined participant with ended global call -> completed', () => {
    assert.equal(normalizeCallHistoryOutcome('ended', 'joined'), 'completed');
  });

  await run('joined participant with global missed -> completed (NOT missed)', () => {
    assert.equal(normalizeCallHistoryOutcome('missed', 'joined'), 'completed');
  });

  await run('connected participant with global no_answer -> completed', () => {
    assert.equal(normalizeCallHistoryOutcome('no_answer', 'connected'), 'completed');
  });

  await run('joined participant with global unanswered -> completed', () => {
    assert.equal(normalizeCallHistoryOutcome('unanswered', 'joined'), 'completed');
  });

  await run('left participant with global missed -> completed', () => {
    assert.equal(normalizeCallHistoryOutcome('missed', 'left'), 'completed');
  });

  await run('completed participant with global ongoing -> completed', () => {
    assert.equal(normalizeCallHistoryOutcome('ongoing', 'completed'), 'completed');
  });

  // 7-12. Explicit negative participant outcomes always win for that user
  await run('explicitly rejected participant -> rejected even when global is ongoing', () => {
    assert.equal(normalizeCallHistoryOutcome('ongoing', 'rejected'), 'rejected');
    assert.equal(normalizeCallHistoryOutcome('ended', 'declined'), 'rejected');
  });

  await run('explicitly missed participant -> missed even when global is active', () => {
    assert.equal(normalizeCallHistoryOutcome('active', 'missed'), 'missed');
    assert.equal(normalizeCallHistoryOutcome('ongoing', 'no_answer'), 'missed');
  });

  await run('participant cancelled/failed/busy outcomes preserved', () => {
    assert.equal(normalizeCallHistoryOutcome('ended', 'cancelled'), 'cancelled');
    assert.equal(normalizeCallHistoryOutcome('ended', 'failed'), 'failed');
    assert.equal(normalizeCallHistoryOutcome('ended', 'busy'), 'busy');
  });

  // 13-15. Active/Ringing transitions
  await run('active joined participant with ongoing global -> ongoing', () => {
    assert.equal(normalizeCallHistoryOutcome('ongoing', 'joined'), 'ongoing');
    assert.equal(normalizeCallHistoryOutcome('active', 'connected'), 'ongoing');
  });

  await run('ringing global without participant terminal stays ongoing (badge renders Ringing)', () => {
    assert.equal(normalizeCallHistoryOutcome('ringing', 'invited'), 'ongoing');
    assert.equal(normalizeCallHistoryOutcome('ringing', undefined), 'ongoing');
  });

  await run('participant left while group call remains ongoing -> completed for that user', () => {
    assert.equal(normalizeCallHistoryOutcome('ongoing', 'left'), 'completed');
  });

  // 16-18. Group participant resolution & global fallback safety
  await run('resolves per-user outcome from participants[] with numeric/string IDs', () => {
    const raw = [
      {
        call_id: 700,
        chat_id: 'group-alpha',
        initiated_by: 1,
        call_type: 'video',
        call_status: 'missed',
        created_at: '2026-12-29T10:00:00+05:30',
        participants: [
          { user_id: 1, name: 'Creator', status: 'joined' },
          { user_id: '2', name: 'Joined User', status: 'joined' },
          { user_id: 3, name: 'Missed User', status: 'missed' },
        ],
      },
    ];
    const forJoined = normalizeCallHistoryResponse(raw, '2');
    const forMissed = normalizeCallHistoryResponse(raw, '3');
    assert.equal(forJoined[0].outcome, 'completed');
    assert.equal(forMissed[0].outcome, 'missed');
  });

  await run('duplicate history record merge never downgrades completed to fallback missed', () => {
    const raw = [
      {
        call_id: 701,
        chat_id: '1_2',
        initiated_by: 1,
        call_type: 'audio',
        call_status: 'ended',
        participant_status: 'joined',
        created_at: '2026-12-29T10:00:00+05:30',
        duration_seconds: 120,
      },
      {
        call_id: 701,
        chat_id: '1_2',
        initiated_by: 1,
        call_type: 'audio',
        call_status: 'missed',
        created_at: '2026-12-29T10:00:00+05:30',
      },
    ];
    const merged = normalizeCallHistoryResponse(raw, '2');
    assert.equal(merged.length, 1);
    assert.equal(merged[0].outcome, 'completed');
    assert.equal(merged[0].durationSeconds, 120);
  });

  await run('missing participant array falls back safely to global call_status', () => {
    const raw = [
      {
        call_id: 702,
        chat_id: '1_2',
        initiated_by: 1,
        call_type: 'audio',
        call_status: 'missed',
        created_at: '2026-12-29T10:00:00+05:30',
      },
    ];
    assert.equal(normalizeCallHistoryResponse(raw, '2')[0].outcome, 'missed');
  });

  // 19-22. Duration & IST safety
  await run('missed/rejected/cancelled outcomes always report 0 duration', () => {
    assert.equal(
      computeSafeCallDurationSeconds({
        backendDurationSeconds: 95,
        connectedAt: '2026-12-29T10:00:00+05:30',
        endedAt: '2026-12-29T10:01:35+05:30',
        outcome: 'missed',
      }),
      0,
    );
  });

  await run('completed call preserves zero-second duration and never returns negative', () => {
    assert.equal(
      computeSafeCallDurationSeconds({
        backendDurationSeconds: 0,
        connectedAt: '2026-12-29T10:00:10+05:30',
        endedAt: '2026-12-29T10:00:05+05:30',
        outcome: 'completed',
      }),
      0,
    );
  });

  await run('explicit +05:30 timestamps compute exact duration without ringing inflation', () => {
    assert.equal(
      computeSafeCallDurationSeconds({
        connectedAt: '2026-12-29T10:01:00+05:30',
        endedAt: '2026-12-29T10:03:30+05:30',
        outcome: 'completed',
      }),
      150,
    );
  });

  // 23-28. Bidirectional duplicate merge & terminal coherence
  await run('completed followed by stale ongoing preserves completed and raw statuses', () => {
    const merged = normalizeCallHistoryResponse(
      [
        {
          call_id: 710,
          chat_id: '1_2',
          initiated_by: 1,
          call_type: 'video',
          call_status: 'ended',
          participant_status: 'left',
          created_at: '2026-12-29T10:00:00+05:30',
          ended_at: '2026-12-29T10:05:00+05:30',
        },
        {
          call_id: 710,
          chat_id: '1_2',
          initiated_by: 1,
          call_type: 'video',
          call_status: 'ongoing',
          participant_status: 'joined',
          created_at: '2026-12-29T10:00:00+05:30',
        },
      ],
      '2',
    );
    assert.equal(merged[0].outcome, 'completed');
    assert.equal(merged[0].callStatus, 'ended');
    assert.equal(merged[0].participantStatus, 'left');
  });

  await run('ongoing followed by authoritative ended transitions to completed', () => {
    const merged = normalizeCallHistoryResponse(
      [
        {
          call_id: 711,
          chat_id: '1_2',
          initiated_by: 1,
          call_type: 'audio',
          call_status: 'ongoing',
          participant_status: 'joined',
          created_at: '2026-12-29T10:00:00+05:30',
        },
        {
          call_id: 711,
          chat_id: '1_2',
          initiated_by: 1,
          call_type: 'audio',
          call_status: 'ended',
          participant_status: 'left',
          created_at: '2026-12-29T10:00:00+05:30',
          ended_at: '2026-12-29T10:02:00+05:30',
        },
      ],
      '2',
    );
    assert.equal(merged[0].outcome, 'completed');
    assert.equal(merged[0].callStatus, 'ended');
  });

  await run('completed followed by stale fallback missed preserves raw statuses', () => {
    const merged = normalizeCallHistoryResponse(
      [
        {
          call_id: 712,
          chat_id: '1_2',
          initiated_by: 1,
          call_type: 'audio',
          call_status: 'ended',
          participant_status: 'joined',
          created_at: '2026-12-29T10:00:00+05:30',
        },
        {
          call_id: 712,
          chat_id: '1_2',
          initiated_by: 1,
          call_type: 'audio',
          call_status: 'missed',
          created_at: '2026-12-29T10:00:00+05:30',
        },
      ],
      '2',
    );
    assert.equal(merged[0].outcome, 'completed');
    assert.equal(merged[0].callStatus, 'ended');
    assert.equal(merged[0].participantStatus, 'joined');
  });

  await run('fallback missed followed by confirmed completed upgrades to completed', () => {
    const merged = normalizeCallHistoryResponse(
      [
        {
          call_id: 713,
          chat_id: '1_2',
          initiated_by: 1,
          call_type: 'audio',
          call_status: 'missed',
          created_at: '2026-12-29T10:00:00+05:30',
        },
        {
          call_id: 713,
          chat_id: '1_2',
          initiated_by: 1,
          call_type: 'audio',
          call_status: 'ended',
          participant_status: 'joined',
          created_at: '2026-12-29T10:00:00+05:30',
        },
      ],
      '2',
    );
    assert.equal(merged[0].outcome, 'completed');
  });

  await run('invited followed by explicit missed transitions to missed', () => {
    const merged = normalizeCallHistoryResponse(
      [
        {
          call_id: 714,
          chat_id: 'group-1',
          initiated_by: 1,
          call_type: 'video',
          call_status: 'ringing',
          participant_status: 'invited',
          created_at: '2026-12-29T10:00:00+05:30',
        },
        {
          call_id: 714,
          chat_id: 'group-1',
          initiated_by: 1,
          call_type: 'video',
          call_status: 'ongoing',
          participant_status: 'missed',
          created_at: '2026-12-29T10:00:00+05:30',
        },
      ],
      '2',
    );
    assert.equal(merged[0].outcome, 'missed');
  });

  await run('stale completed without newer timestamp does not hide explicit rejoin', () => {
    const merged = normalizeCallHistoryResponse(
      [
        {
          call_id: 715,
          chat_id: 'group-1',
          initiated_by: 1,
          call_type: 'video',
          call_status: 'ended',
          participant_status: 'left',
          created_at: '2026-12-29T10:00:00+05:30',
          ended_at: '2026-12-29T10:02:00+05:30',
        },
        {
          call_id: 715,
          chat_id: 'group-1',
          initiated_by: 1,
          call_type: 'video',
          call_status: 'ongoing',
          participant_status: 'joined',
          created_at: '2026-12-29T10:00:00+05:30',
          connected_at: '2026-12-29T10:03:00+05:30',
        },
      ],
      '2',
    );
    assert.equal(merged[0].outcome, 'ongoing');
  });

  console.log(`\nALL ${passed} Phase 7E Call History accuracy tests passed.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
