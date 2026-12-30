import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  extractBackendCallEventCallId,
  LEGACY_CALL_EVENT_CARD_COMPAT_ENABLED,
  normalizeChatMessageRecord,
} from '@/services/chatService';
import { mergeOrDeduplicateMessages } from '@/services/chat/chatStateHelpers';
import {
  canEditChatMessage,
  isBackendCallEventMessageId,
  isSystemCallMessage,
} from '@/utils/chatMessagePermissions';
import { CallSystemCard } from '@/components/chat/calling/CallSystemCard';

let passed = 0;

function run(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`PASS: [8G.2D.1] ${name}`);
    });
}

async function main() {
  // 1. Exact Sample A — Private Audio Call Ended
  await run('normalizes exact backend Sample A (private audio ended)', () => {
    const msg = normalizeChatMessageRecord(
      {
        id: 'call-event-1',
        message_id: 'call-event-1',
        sender_id: 1,
        content: 'Audio call ended • 02:15',
        timestamp: 1798609606.019981,
        timestamp_ist: '2026-12-30T11:16:46.019981+05:30',
        read_by: [1],
        time_ist: '11:16:46',
        message_type: 'call_log',
        is_system_message: true,
        is_editable: false,
        file_url: null,
        file_name: null,
        file_type: null,
        file_size: null,
        call_id: 1,
        call_type: 'audio',
        call_mode: 'private',
        call_status: 'ended',
        participant_status: 'left',
        initiator_name: 'Alice',
        duration_seconds: 135,
        started_at: '2026-12-30T11:14:30.933805+05:30',
        connected_at: '2026-12-30T11:14:30.933805+05:30',
        ended_at: '2026-12-30T11:16:46.009407+05:30',
        can_rejoin: false,
      },
      '1_2',
      '1',
    );
    assert.equal(msg.id, 'call-event-1');
    assert.equal(msg.messageType, 'call_log');
    assert.equal(msg.isSystemMessage, true);
    assert.equal(msg.isEditable, false);
    assert.equal(msg.callLog?.callId, 1);
    assert.equal(msg.callLog?.callType, 'audio');
    assert.equal(msg.callLog?.callMode, 'individual');
    assert.equal(msg.callLog?.outcome, 'ended');
    assert.equal(msg.callLog?.participantStatus, 'left');
    assert.equal(msg.callLog?.durationSeconds, 135);
    assert.equal(msg.callLog?.canRejoin, false);
    assert.equal(msg.callLog?.initiatorName, 'Alice');
    assert.equal(msg.timestamp, '2026-12-30T11:16:46.019+05:30');
    assert.equal(msg.displayTimeIst, '11:16:46');
    assert.equal(canEditChatMessage(msg, { currentUserId: '1' }).allowed, false);
  });

  // 2. Exact Sample B — Private Video Call Missed
  await run('normalizes exact backend Sample B (private video missed)', () => {
    const msg = normalizeChatMessageRecord(
      {
        id: 'call-event-2',
        message_id: 'call-event-2',
        sender_id: 1,
        content: 'Missed video call',
        timestamp: 1798609606.178035,
        timestamp_ist: '2026-12-30T11:16:46.178035+05:30',
        read_by: [1],
        time_ist: '11:16:46',
        message_type: 'call_log',
        is_system_message: true,
        is_editable: false,
        call_id: 2,
        call_type: 'video',
        call_mode: 'private',
        call_status: 'missed',
        participant_status: 'missed',
        initiator_name: 'Alice',
        duration_seconds: null,
        started_at: null,
        connected_at: null,
        ended_at: '2026-12-30T11:16:46.174084+05:30',
        can_rejoin: false,
      },
      '1_2',
      '2',
    );
    assert.equal(msg.callLog?.callId, 2);
    assert.equal(msg.callLog?.callType, 'video');
    assert.equal(msg.callLog?.callMode, 'individual');
    assert.equal(msg.callLog?.outcome, 'missed');
    assert.equal(msg.callLog?.durationSeconds, null);
    assert.equal(msg.callLog?.canRejoin, false);
    assert.equal(msg.callLog?.summaryText, 'Missed video call');
  });

  // 3. Exact Sample C — Group Video Call Ended (participant left vs participant missed vs rejected)
  await run('resolves personalized outcomes on exact backend Sample C (group video ended)', () => {
    const base = {
      id: 'call-event-3',
      message_id: 'call-event-3',
      sender_id: 1,
      content: 'Video call ended • 04:05',
      timestamp: 1798609606.370694,
      timestamp_ist: '2026-12-30T11:16:46.370694+05:30',
      read_by: [1],
      time_ist: '11:16:46',
      message_type: 'call_log',
      is_system_message: true,
      is_editable: false,
      call_id: 3,
      call_type: 'video',
      call_mode: 'group',
      call_status: 'ended',
      initiator_name: 'Alice',
      duration_seconds: 245,
      started_at: '2026-12-30T11:12:41.311079+05:30',
      connected_at: '2026-12-30T11:12:41.311079+05:30',
      ended_at: '2026-12-30T11:16:46.366236+05:30',
      can_rejoin: false,
    };

    const leftViewer = normalizeChatMessageRecord({ ...base, participant_status: 'left' }, 'grp-1', '1');
    assert.equal(leftViewer.callLog?.outcome, 'ended');
    assert.equal(leftViewer.callLog?.durationSeconds, 245);

    const missedViewer = normalizeChatMessageRecord({ ...base, participant_status: 'missed' }, 'grp-1', '2');
    assert.equal(missedViewer.callLog?.outcome, 'missed');
    assert.equal(missedViewer.callLog?.durationSeconds, null);
    assert.equal(missedViewer.callLog?.summaryText, 'Missed Group Video Call');
    assert.doesNotMatch(missedViewer.callLog?.summaryText || '', /04:05/);

    const rejectedViewer = normalizeChatMessageRecord({ ...base, participant_status: 'rejected' }, 'grp-1', '3');
    assert.equal(rejectedViewer.callLog?.outcome, 'rejected');
    assert.equal(rejectedViewer.callLog?.durationSeconds, null);
    assert.equal(rejectedViewer.callLog?.summaryText, 'Declined Group Video Call');
    assert.doesNotMatch(rejectedViewer.callLog?.summaryText || '', /04:05/);

    const nullViewer = normalizeChatMessageRecord({ ...base, participant_status: null }, 'grp-1', '4');
    assert.equal(nullViewer.callLog?.outcome, 'ended');
    assert.equal(nullViewer.callLog?.participantStatus, undefined);
    assert.equal(nullViewer.callLog?.durationSeconds, 245);
  });

  // 4. Global missed + confirmed participation => completed
  await run('resolves global missed + confirmed participant left as completed', () => {
    const msg = normalizeChatMessageRecord(
      {
        id: 'call-event-10',
        sender_id: 1,
        message_type: 'call_log',
        call_id: 10,
        call_type: 'audio',
        call_mode: 'group',
        call_status: 'missed',
        participant_status: 'left',
        duration_seconds: 65,
        timestamp_ist: '2026-12-30T11:20:00+05:30',
      },
      'grp-1',
      '1',
    );
    assert.equal(msg.callLog?.outcome, 'completed');
    assert.equal(msg.callLog?.durationSeconds, 65);
  });

  // 5. Private rejected audio & video
  await run('normalizes private rejected audio and video calls without duration', () => {
    const audio = normalizeChatMessageRecord(
      {
        id: 'call-event-11',
        sender_id: 1,
        message_type: 'call_log',
        content: 'Audio call declined',
        call_id: 11,
        call_type: 'audio',
        call_mode: 'private',
        call_status: 'rejected',
        participant_status: 'rejected',
        duration_seconds: 30,
        timestamp_ist: '2026-12-30T11:21:00+05:30',
      },
      '1_2',
      '2',
    );
    assert.equal(audio.callLog?.outcome, 'rejected');
    assert.equal(audio.callLog?.durationSeconds, null);

    const video = normalizeChatMessageRecord(
      {
        id: 'call-event-12',
        sender_id: 1,
        message_type: 'call_log',
        content: 'Video call declined',
        call_id: 12,
        call_type: 'video',
        call_mode: 'private',
        call_status: 'rejected',
        participant_status: 'rejected',
        duration_seconds: null,
        timestamp_ist: '2026-12-30T11:22:00+05:30',
      },
      '1_2',
      '2',
    );
    assert.equal(video.callLog?.outcome, 'rejected');
    assert.equal(video.callLog?.durationSeconds, null);
  });

  // 6. Reserved ID extraction & mismatch safety
  await run('extractBackendCallEventCallId validates positive safe integers and handles conflicts safely', () => {
    assert.equal(LEGACY_CALL_EVENT_CARD_COMPAT_ENABLED, true);
    assert.equal(extractBackendCallEventCallId('call-event-1'), 1);
    assert.equal(extractBackendCallEventCallId('call-event-42'), 42);
    assert.equal(extractBackendCallEventCallId('call-event-0'), undefined);
    assert.equal(extractBackendCallEventCallId('call-event--1'), undefined);
    assert.equal(extractBackendCallEventCallId('call-event-abc'), undefined);
    assert.equal(extractBackendCallEventCallId('call-event-42-extra'), undefined);
    assert.equal(extractBackendCallEventCallId('call-event-999999999999999999999'), undefined);
    assert.equal(isBackendCallEventMessageId('local_call-event-42'), false);

    // Explicit call_id contradicting reserved suffix => conservative undefined
    const conflicting = normalizeChatMessageRecord(
      {
        id: 'call-event-42',
        sender_id: 1,
        message_type: 'call_log',
        call_id: 99,
        call_type: 'video',
        call_mode: 'group',
        call_status: 'ended',
        timestamp_ist: '2026-12-30T11:23:00+05:30',
      },
      'grp-1',
      '1',
    );
    assert.equal(conflicting.callLog?.callId, undefined);
  });

  // 7. Personalized status preserved against null replay
  await run('mergeOrDeduplicateMessages preserves personalized missed status against null participant replay', () => {
    const personalized = normalizeChatMessageRecord(
      {
        id: 'call-event-3',
        sender_id: 1,
        message_type: 'call_log',
        content: 'Video call ended • 04:05',
        call_id: 3,
        call_type: 'video',
        call_mode: 'group',
        call_status: 'ended',
        participant_status: 'missed',
        duration_seconds: 245,
        timestamp_ist: '2026-12-30T11:16:46+05:30',
      },
      'grp-1',
      '2',
    );
    const sharedNullReplay = normalizeChatMessageRecord(
      {
        id: 'call-event-3',
        sender_id: 1,
        message_type: 'call_log',
        content: 'Video call ended • 04:05',
        call_id: 3,
        call_type: 'video',
        call_mode: 'group',
        call_status: 'ended',
        participant_status: null,
        duration_seconds: 245,
        timestamp_ist: '2026-12-30T11:16:46+05:30',
      },
      'grp-1',
      '2',
    );

    const merged = mergeOrDeduplicateMessages([personalized], sharedNullReplay);
    assert.equal(merged.length, 1);
    assert.equal(merged[0].callLog?.participantStatus, 'missed');
    assert.equal(merged[0].callLog?.outcome, 'missed');
    assert.equal(merged[0].callLog?.durationSeconds, null);
    assert.equal(merged[0].callLog?.summaryText, 'Missed Group Video Call');
  });

  // 8. Zero-second, >1h, null, and invalid duration safety
  await run('preserves zero-second duration and formats >1h duration without fabricating null', () => {
    const zero = normalizeChatMessageRecord(
      {
        id: 'call-event-20',
        sender_id: 1,
        message_type: 'call_log',
        call_id: 20,
        call_type: 'audio',
        call_mode: 'private',
        call_status: 'ended',
        participant_status: 'left',
        duration_seconds: 0,
        timestamp_ist: '2026-12-30T11:25:00+05:30',
      },
      '1_2',
      '1',
    );
    assert.equal(zero.callLog?.durationSeconds, 0);
    assert.equal(zero.callLog?.summaryText, 'Audio Call Ended • 00:00');

    const overHour = normalizeChatMessageRecord(
      {
        id: 'call-event-21',
        sender_id: 1,
        message_type: 'call_log',
        call_id: 21,
        call_type: 'video',
        call_mode: 'group',
        call_status: 'ended',
        participant_status: 'left',
        duration_seconds: 3723,
        timestamp_ist: '2026-12-30T11:26:00+05:30',
      },
      'grp-1',
      '1',
    );
    assert.equal(overHour.callLog?.durationSeconds, 3723);
    assert.equal(overHour.callLog?.summaryText, 'Group Video Call Ended • 01:02:03');

    const nullDur = normalizeChatMessageRecord(
      {
        id: 'call-event-22',
        sender_id: 1,
        message_type: 'call_log',
        call_id: 22,
        call_type: 'audio',
        call_mode: 'private',
        call_status: 'ended',
        participant_status: 'left',
        duration_seconds: null,
        timestamp_ist: '2026-12-30T11:27:00+05:30',
      },
      '1_2',
      '1',
    );
    assert.equal(nullDur.callLog?.durationSeconds, undefined);
    assert.equal(nullDur.callLog?.summaryText, 'Audio Call Ended');
  });

  // 9. Ordinary employee call-like text & JSON remain ordinary editable text
  await run('ordinary employee messages with call-like text remain editable text', () => {
    const nowMs = Date.parse('2026-12-30T11:28:00+05:30');
    for (const content of [
      'Call Ended',
      'Audio call ended',
      'Video call ended • 02:15',
      'Missed video call',
      'Group Video Call',
      'Audio call declined',
      'call-event-42',
      '{"call_id":1,"call_status":"ended"}',
    ]) {
      const msg = normalizeChatMessageRecord(
        {
          id: '550e8400-e29b-41d4-a716-446655440000',
          sender_id: 1,
          message_type: 'text',
          content,
          timestamp_ist: '2026-12-30T11:27:30+05:30',
        },
        '1_2',
        '1',
      );
      assert.equal(msg.messageType, 'text');
      assert.equal(isSystemCallMessage(msg), false);
      assert.equal(canEditChatMessage(msg, { currentUserId: '1', nowMs }).allowed, true);
    }
  });

  // 10. SSR CallSystemCard rendering hides duration for missed/rejected and omits raw IDs
  await run('CallSystemCard renders clean variants without raw IDs or duration on missed outcomes', () => {
    const missedGroup = normalizeChatMessageRecord(
      {
        id: 'call-event-3',
        sender_id: 1,
        message_type: 'call_log',
        content: 'Video call ended • 04:05',
        call_id: 3,
        call_type: 'video',
        call_mode: 'group',
        call_status: 'ended',
        participant_status: 'missed',
        duration_seconds: 245,
        timestamp_ist: '2026-12-30T11:16:46+05:30',
      },
      'grp-1',
      '2',
    );
    const html = renderToStaticMarkup(
      React.createElement(CallSystemCard, { message: missedGroup, isOwn: false, isDark: false }),
    );
    assert.match(html, /Group Video Call/);
    assert.match(html, /Missed Call/);
    assert.doesNotMatch(html, /04:05/);
    assert.doesNotMatch(html, /call-event-3/);
    assert.doesNotMatch(html, /<button\b|\bRejoin\b/i);

    const endedAudio = normalizeChatMessageRecord(
      {
        id: 'call-event-1',
        sender_id: 1,
        message_type: 'call_log',
        content: 'Audio call ended • 02:15',
        call_id: 1,
        call_type: 'audio',
        call_mode: 'private',
        call_status: 'ended',
        participant_status: 'left',
        duration_seconds: 135,
        timestamp_ist: '2026-12-30T11:16:46+05:30',
      },
      '1_2',
      '1',
    );
    const htmlEnded = renderToStaticMarkup(
      React.createElement(CallSystemCard, { message: endedAudio, isOwn: true, isDark: true }),
    );
    assert.match(htmlEnded, /Audio Call/);
    assert.match(htmlEnded, /Call Ended • 02:15/);
    assert.doesNotMatch(htmlEnded, /call-event-1/);
  });

  // 11. Deleted message persistence and cross-chat isolation
  await run('preserves deleted state and isolates identical message IDs across chats', () => {
    const deleted = normalizeChatMessageRecord(
      {
        id: 'call-event-50',
        sender_id: 1,
        message_type: 'call_log',
        call_id: 50,
        call_type: 'audio',
        call_mode: 'private',
        call_status: 'ended',
        deleted_at: '2026-12-30T11:30:00+05:30',
        timestamp_ist: '2026-12-30T11:25:00+05:30',
      },
      '1_2',
      '1',
    );
    const replay = normalizeChatMessageRecord(
      {
        id: 'call-event-50',
        sender_id: 1,
        message_type: 'call_log',
        call_id: 50,
        call_type: 'audio',
        call_mode: 'private',
        call_status: 'ended',
        timestamp_ist: '2026-12-30T11:25:00+05:30',
      },
      '1_2',
      '1',
    );
    const merged = mergeOrDeduplicateMessages([deleted], replay);
    assert.equal(merged.length, 1);
    assert.ok(merged[0].deletedAt);
    assert.equal(canEditChatMessage(merged[0], { currentUserId: '1' }).allowed, false);
  });

  // 12. Legacy reserved call-event-* record promoted cleanly by default without message_type
  await run('promotes legacy call-event-* record by default when message_type is omitted', () => {
    const msg = normalizeChatMessageRecord(
      {
        id: 'call-event-42',
        sender_id: 1,
        content: 'Video call ended • 02:15',
        timestamp_ist: '2026-12-30T00:07:25.120000+05:30',
        read_by: [1],
      },
      '1_2',
      '1',
    );
    assert.equal(msg.messageType, 'call_log');
    assert.equal(msg.isSystemMessage, true);
    assert.equal(msg.isEditable, false);
    assert.equal(msg.callLog?.callId, 42);
    assert.equal(msg.callLog?.durationSeconds, 135);
    assert.equal(canEditChatMessage(msg, { currentUserId: '1' }).allowed, false);
  });

  console.log(`\nPhase 8G.2D.1 tests completed: ${passed} passed, 0 failed.`);
}

main().catch((err) => {
  console.error('Phase 8G.2D.1 test failure:', err);
  process.exit(1);
});
