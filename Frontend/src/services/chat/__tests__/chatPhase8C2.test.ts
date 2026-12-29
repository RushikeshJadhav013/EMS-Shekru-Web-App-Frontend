import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  normalizeCallChatLogPayload,
  normalizeChatMessageRecord,
} from '@/services/chatService';
import { mergeOrDeduplicateMessages } from '@/services/chat/chatStateHelpers';
import {
  canEditChatMessage,
  isSystemCallMessage,
} from '@/utils/chatMessagePermissions';
import type { ChatMessage } from '@/types';

let passed = 0;

function run(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`PASS: [8C.2] ${name}`);
    });
}

async function main() {
  // === STRUCTURED NORMALIZATION & SPOOFING PROTECTION ===
  await run('normalizes structured audio, video, and group call logs cleanly', () => {
    const audio = normalizeChatMessageRecord(
      {
        message_id: 10,
        chat_id: 'chat_1_2',
        sender_id: 1,
        message_type: 'call_log',
        call_log: {
          call_id: 500,
          call_type: 'audio',
          chat_type: 'private',
          call_status: 'ended',
          duration_seconds: 222,
        },
        timestamp_ist: '2026-12-29T10:35:00+05:30',
      },
      'chat_1_2',
      '1',
    );
    assert.equal(audio.messageType, 'call_log');
    assert.equal(audio.isSystemMessage, true);
    assert.equal(audio.isEditable, false);
    assert.equal(audio.callLog?.callType, 'audio');
    assert.equal(audio.callLog?.outcome, 'ended');
    assert.equal(audio.callLog?.durationSeconds, 222);
    assert.equal(audio.callLog?.summaryText, 'Audio Call Ended • 03:42');

    const groupVideo = normalizeChatMessageRecord(
      {
        message_id: 11,
        chat_id: 'grp-1',
        sender_id: 1,
        message_type: 'call_chat_log',
        call_chat_log: {
          call_id: 501,
          call_type: 'video',
          chat_type: 'group',
          call_status: 'completed',
          duration_seconds: 930,
        },
        timestamp_ist: '2026-12-29T14:45:00+05:30',
      },
      'grp-1',
      '2',
    );
    assert.equal(groupVideo.callLog?.callMode, 'group');
    assert.equal(groupVideo.callLog?.callType, 'video');
    assert.equal(groupVideo.callLog?.outcome, 'completed');
    assert.equal(groupVideo.callLog?.direction, undefined); // neutral for group
    assert.equal(groupVideo.callLog?.summaryText, 'Group Video Call • 15:30');
  });

  await run('parses call-specific nested metadata object but ignores generic metadata or isolated call_id', () => {
    const valid = normalizeChatMessageRecord(
      {
        message_id: 12,
        chat_id: 'chat_1_2',
        sender_id: 1,
        metadata: { call_id: 600, call_type: 'video', call_status: 'failed' },
        timestamp_ist: '2026-12-29T16:20:00+05:30',
      },
      'chat_1_2',
      '1',
    );
    assert.equal(valid.messageType, 'call_log');
    assert.equal(valid.callLog?.outcome, 'failed');
    assert.equal(valid.callLog?.durationSeconds, null);

    const isolatedCallId = normalizeChatMessageRecord(
      {
        message_id: 13,
        chat_id: 'chat_1_2',
        sender_id: 1,
        message_type: 'text',
        content: 'See ticket',
        metadata: { call_id: 601 },
        timestamp_ist: '2026-12-29T16:21:00+05:30',
      },
      'chat_1_2',
      '1',
    );
    assert.equal(isolatedCallId.messageType, 'text');
    assert.equal(isolatedCallId.callLog, undefined);
  });

  await run('plain user text Call Ended, Missed Call, or user-typed JSON never impersonates a system card', () => {
    for (const content of [
      'Call Ended',
      'Video Call Ended',
      'Missed Call',
      'Audio Call',
      'Call Started',
      '{"call_id":999,"call_type":"video","call_status":"ended"}',
    ]) {
      const msg = normalizeChatMessageRecord(
        {
          message_id: 20,
          chat_id: 'chat_1_2',
          sender_id: 1,
          message_type: 'text',
          content,
          timestamp_ist: '2026-12-29T12:00:00+05:30',
        },
        'chat_1_2',
        '1',
      );
      assert.equal(msg.messageType, 'text', `content=${content}`);
      assert.equal(isSystemCallMessage(msg), false);
    }
  });

  await run('generic system message is not treated as a call log and remains non-editable', () => {
    const sys = normalizeChatMessageRecord(
      {
        message_id: 30,
        chat_id: 'grp-1',
        sender_id: 0,
        message_type: 'text',
        content: 'Rahul joined the group',
        is_system_message: true,
        timestamp_ist: '2026-12-29T12:05:00+05:30',
      },
      'grp-1',
      '0',
    );
    assert.equal(sys.messageType, 'text');
    assert.equal(sys.isSystemMessage, true);
    assert.equal(sys.isEditable, false);
    assert.equal(isSystemCallMessage(sys), false);
    assert.equal(canEditChatMessage(sys, { currentUserId: '0' }).allowed, false);
  });

  await run('unknown call_type and unknown call_status never fabricate audio or completed', () => {
    const log = normalizeCallChatLogPayload({
      message_type: 'call_log',
      call_log: { call_id: 777, call_type: 'hologram', call_status: 'mystery' },
    });
    assert.equal(log?.callType, 'unknown');
    assert.equal(log?.outcome, 'unknown');
  });

  await run('supports ongoing, failed, completed vs ended, zero-second duration, and rejects negative duration', () => {
    const ongoing = normalizeCallChatLogPayload({
      message_type: 'call_log',
      call_log: { call_id: 778, call_type: 'audio', chat_type: 'group', call_status: 'ongoing' },
    });
    assert.equal(ongoing?.outcome, 'ongoing');
    assert.equal(ongoing?.summaryText, 'Group Audio Call Ongoing');

    const zeroSec = normalizeCallChatLogPayload({
      message_type: 'call_log',
      call_log: { call_id: 779, call_type: 'audio', call_status: 'completed', duration_seconds: 0 },
    });
    assert.equal(zeroSec?.outcome, 'completed');
    assert.equal(zeroSec?.durationSeconds, 0);

    const neg = normalizeCallChatLogPayload({
      message_type: 'call_log',
      call_log: { call_id: 780, call_type: 'video', call_status: 'ended', duration_seconds: -15 },
    });
    assert.equal(neg?.outcome, 'ended');
    assert.equal(neg?.durationSeconds, undefined);
  });

  await run('handles malformed JSON inside call_log content safely without exposing raw JSON', () => {
    const log = normalizeCallChatLogPayload({
      message_type: 'call_log',
      content: '{broken-json',
    });
    assert.ok(log);
    assert.ok(!log.summaryText?.startsWith('{'));
  });

  // === EDIT PERMISSION PROTECTION ===
  await run('explicit false wins on conflicting edit booleans and never uses Boolean("false")', () => {
    const conflict = normalizeChatMessageRecord(
      {
        message_id: 40,
        chat_id: 'chat_1_2',
        sender_id: 1,
        message_type: 'text',
        content: 'Protected note',
        is_editable: true,
        can_edit: false,
        timestamp_ist: '2026-12-29T12:10:00+05:30',
      },
      'chat_1_2',
      '1',
    );
    assert.equal(conflict.isEditable, false);
    assert.equal(canEditChatMessage(conflict, { currentUserId: '1' }).allowed, false);

    // Structured call log stays non-editable even when backend erroneously passes is_editable=true
    const callMsg = normalizeChatMessageRecord(
      {
        message_id: 41,
        chat_id: 'chat_1_2',
        sender_id: 1,
        message_type: 'call_log',
        is_editable: true,
        call_log: { call_id: 800, call_type: 'audio', call_status: 'ended' },
        timestamp_ist: '2026-12-29T12:10:00+05:30',
      },
      'chat_1_2',
      '1',
    );
    assert.equal(callMsg.isEditable, false);
    assert.equal(canEditChatMessage(callMsg, { currentUserId: '1' }).reason, 'system_call');
  });

  await run('allows normal own text edit within 2-minute window and blocks expired, other-user, and deleted', () => {
    const nowMs = Date.parse('2026-12-29T12:11:00+05:30');
    const ownRecent: ChatMessage = {
      id: '50',
      chatId: 'chat_1_2',
      senderId: '1',
      senderName: 'Me',
      senderRole: 'employee',
      content: 'Hello',
      messageType: 'text',
      timestamp: '2026-12-29T12:10:00+05:30',
      isRead: false,
    };
    assert.equal(canEditChatMessage(ownRecent, { currentUserId: '1', nowMs }).allowed, true);
    assert.equal(
      canEditChatMessage(ownRecent, { currentUserId: '2', nowMs }).reason,
      'not_owner',
    );
    assert.equal(
      canEditChatMessage(ownRecent, { currentUserId: '1', nowMs: nowMs + 5 * 60_000 }).reason,
      'window_expired',
    );
    assert.equal(
      canEditChatMessage({ ...ownRecent, deletedAt: '2026-12-29T12:10:30+05:30' }, { currentUserId: '1', nowMs }).reason,
      'deleted',
    );
  });

  // === DUPLICATE RECONCILIATION ===
  await run('preserves separate started and ended backend messages sharing the same call_id', () => {
    const started: ChatMessage = {
      id: '1001',
      chatId: 'grp-1',
      senderId: '1',
      senderName: 'Me',
      senderRole: 'admin',
      content: 'Group Video Call Started',
      messageType: 'call_log',
      isSystemMessage: true,
      isEditable: false,
      timestamp: '2026-12-29T14:00:00+05:30',
      isRead: true,
      callLog: { callId: 900, callType: 'video', callMode: 'group', outcome: 'ongoing', eventKind: 'started' },
    };
    const ended: ChatMessage = {
      ...started,
      id: '1002',
      content: 'Group Video Call Ended • 15:00',
      timestamp: '2026-12-29T14:15:00+05:30',
      callLog: { callId: 900, callType: 'video', callMode: 'group', outcome: 'ended', eventKind: 'ended', durationSeconds: 900 },
    };
    const list = mergeOrDeduplicateMessages([started], ended);
    assert.equal(list.length, 2);
    assert.equal(list[0].id, '1001');
    assert.equal(list[1].id, '1002');
  });

  await run('stale partial payload with same message_id preserves system identity and edit denial', () => {
    const authoritative: ChatMessage = {
      id: '1005',
      chatId: 'chat_1_2',
      senderId: '1',
      senderName: 'Me',
      senderRole: 'employee',
      content: 'Audio Call Ended • 02:00',
      messageType: 'call_log',
      isSystemMessage: true,
      isEditable: false,
      timestamp: '2026-12-29T15:00:00+05:30',
      isRead: true,
      callLog: { callId: 905, callType: 'audio', outcome: 'ended', eventKind: 'ended', durationSeconds: 120 },
    };
    const stalePartial: ChatMessage = {
      ...authoritative,
      isSystemMessage: undefined,
      isEditable: true,
      callLog: undefined,
    };
    const merged = mergeOrDeduplicateMessages([authoritative], stalePartial);
    assert.equal(merged.length, 1);
    assert.equal(merged[0].isSystemMessage, true);
    assert.equal(merged[0].isEditable, false);
    assert.equal(merged[0].callLog?.callId, 905);
  });

  await run('separate chats with overlapping call_ids never collide', () => {
    const chatA: ChatMessage = {
      id: 'call-log-700-ended',
      chatId: 'chat_a',
      senderId: '1',
      senderName: 'A',
      senderRole: 'employee',
      content: 'Audio Call Ended',
      messageType: 'call_log',
      isSystemMessage: true,
      isEditable: false,
      timestamp: '2026-12-29T15:00:00+05:30',
      isRead: true,
      callLog: { callId: 700, callType: 'audio', outcome: 'ended', eventKind: 'ended' },
    };
    const chatB: ChatMessage = { ...chatA, chatId: 'chat_b' };
    const merged = mergeOrDeduplicateMessages([chatA], chatB);
    assert.equal(merged.length, 2);
  });

  await run('MessageBubble, ChatBox, and ChatContext all enforce centralized canEditChatMessage guard', () => {
    const bubbleSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/chat/MessageBubble.tsx'), 'utf8');
    const boxSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/attendance/chat/ChatBox.tsx'), 'utf8');
    const ctxSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/contexts/ChatContext.tsx'), 'utf8');

    assert.ok(bubbleSrc.includes('<CallSystemCard'));
    assert.ok(bubbleSrc.includes('canEditChatMessage('));
    assert.ok(boxSrc.includes('canEditChatMessage('));
    assert.ok(ctxSrc.includes('canEditChatMessage('));
  });

  // === PHASE 8C.3 HARDENING CHECKS ===
  await run('empty call_log/call_data objects, arrays, escaped JSON, and markdown never spoof system cards', () => {
    for (const payload of [
      { message_id: 90, chat_id: '1_2', sender_id: 1, message_type: 'text', content: 'Hi', call_log: {} },
      { message_id: 91, chat_id: '1_2', sender_id: 1, message_type: 'text', content: 'Hi', call_data: {} },
      { message_id: 92, chat_id: '1_2', sender_id: 1, message_type: 'text', content: 'Hi', call_log: [] },
      { message_id: 93, chat_id: '1_2', sender_id: 1, message_type: 'text', content: '\\"call_status\\":\\"ended\\"' },
      { message_id: 94, chat_id: '1_2', sender_id: 1, message_type: 'text', content: '```json\n{"call_id":1,"call_status":"ended"}\n```' },
    ]) {
      const msg = normalizeChatMessageRecord(payload, '1_2', '1');
      assert.equal(msg.messageType, 'text');
      assert.equal(isSystemCallMessage(msg), false);
    }
  });

  await run('deleted message is never resurrected by a stale payload with undefined deletedAt', () => {
    const deleted: ChatMessage = {
      id: '2001',
      chatId: '1_2',
      senderId: '1',
      senderName: 'Me',
      senderRole: 'employee',
      content: '',
      messageType: 'text',
      timestamp: '2026-12-29T16:00:00+05:30',
      deletedAt: '2026-12-29T16:00:30+05:30',
      isRead: true,
    };
    const stale: ChatMessage = { ...deleted, content: 'Old text', deletedAt: undefined };
    const merged = mergeOrDeduplicateMessages([deleted], stale);
    assert.equal(merged.length, 1);
    assert.equal(merged[0].deletedAt, '2026-12-29T16:00:30+05:30');
  });

  await run('terminal ended call outcome is never regressed back to ongoing by stale payload and preserves duration', () => {
    const ended: ChatMessage = {
      id: '2002',
      chatId: '1_2',
      senderId: '1',
      senderName: 'Me',
      senderRole: 'employee',
      content: 'Video Call Ended • 01:05:10',
      messageType: 'call_log',
      isSystemMessage: true,
      isEditable: false,
      timestamp: '2026-12-29T17:05:10+05:30',
      isRead: true,
      callLog: {
        callId: 910,
        callType: 'video',
        outcome: 'ended',
        eventKind: 'ended',
        durationSeconds: 3910,
        summaryText: 'Video Call Ended • 01:05:10',
      },
    };
    const staleOngoing: ChatMessage = {
      ...ended,
      callLog: {
        callId: 910,
        callType: 'unknown',
        outcome: 'ongoing',
        durationSeconds: undefined,
      },
    };
    const mergedRestThenSocket = mergeOrDeduplicateMessages([ended], staleOngoing);
    const mergedSocketThenRest = mergeOrDeduplicateMessages([staleOngoing], ended);
    assert.equal(mergedRestThenSocket[0].callLog?.outcome, 'ended');
    assert.equal(mergedRestThenSocket[0].callLog?.callType, 'video');
    assert.equal(mergedRestThenSocket[0].callLog?.durationSeconds, 3910);
    assert.equal(mergedSocketThenRest[0].callLog?.outcome, 'ended');
    assert.equal(mergedSocketThenRest[0].callLog?.durationSeconds, 3910);
  });

  await run('exact 2-minute edit window boundary allows 120000ms and denies 120001ms', () => {
    const sent = '2026-12-29T12:00:00+05:30';
    const sentMs = Date.parse(sent);
    const msg: ChatMessage = {
      id: '2003',
      chatId: '1_2',
      senderId: '1',
      senderName: 'Me',
      senderRole: 'employee',
      content: 'Boundary check',
      messageType: 'text',
      timestamp: sent,
      isRead: false,
    };
    assert.equal(canEditChatMessage(msg, { currentUserId: '1', nowMs: sentMs + 120_000 }).allowed, true);
    assert.equal(canEditChatMessage(msg, { currentUserId: '1', nowMs: sentMs + 120_001 }).reason, 'window_expired');
  });

  await run('durations exceeding one hour format cleanly as HH:mm:ss', () => {
    const log = normalizeCallChatLogPayload({
      message_type: 'call_log',
      call_log: { call_id: 911, call_type: 'video', call_status: 'ended', duration_seconds: 3910 },
    });
    assert.equal(log?.summaryText, 'Video Call Ended • 01:05:10');
  });

  console.log(`\nPhase 8C.2 tests completed: ${passed} passed, 0 failed`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
