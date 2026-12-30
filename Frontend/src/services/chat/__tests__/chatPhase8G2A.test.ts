import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  LEGACY_CALL_EVENT_CARD_COMPAT_ENABLED,
  normalizeChatMessageRecord,
  normalizeLegacyCallEventMessage,
} from '@/services/chatService';
import { mergeOrDeduplicateMessages } from '@/services/chat/chatStateHelpers';
import {
  canEditChatMessage,
  isBackendCallEventMessageId,
  isSystemCallMessage,
} from '@/utils/chatMessagePermissions';
import { CallSystemCard } from '@/components/chat/calling/CallSystemCard';
import type { ChatMessage } from '@/types';

let passed = 0;

function run(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`PASS: [8G.2A] ${name}`);
    });
}

async function main() {
  await run('legacy card classification is enabled by default following backend confirmation', () => {
    assert.equal(LEGACY_CALL_EVENT_CARD_COMPAT_ENABLED, true);
    const defaultMsg = normalizeChatMessageRecord(
      {
        id: 'call-event-42',
        sender_id: 1,
        content: 'Video call ended • 02:15',
        timestamp: 1798569445.12,
        timestamp_ist: '2026-12-30T00:07:25.120000+05:30',
        read_by: [1],
        time_ist: '00:07:25',
      },
      '1_2',
      '1',
    );
    assert.equal(defaultMsg.id, 'call-event-42');
    assert.equal(defaultMsg.messageType, 'call_log');
    assert.equal(defaultMsg.isEditable, false);
    assert.equal(canEditChatMessage(defaultMsg, { currentUserId: '1' }).allowed, false);
    assert.equal(
      normalizeLegacyCallEventMessage({ id: 'call-event-42', content: 'Video call ended • 02:15' })?.callId,
      42,
    );
  });

  await run('when explicitly enabled, normalizes exact confirmed backend legacy call-event-42 payload without fabricating fields', () => {
    const msg = normalizeChatMessageRecord(
      {
        id: 'call-event-42',
        sender_id: 1,
        content: 'Video call ended • 02:15',
        timestamp: 1798569445.12,
        timestamp_ist: '2026-12-30T00:07:25.120000+05:30',
        read_by: [1],
        time_ist: '00:07:25',
      },
      '1_2',
      '1',
      { enableLegacyCallEventCards: true },
    );
    assert.equal(msg.id, 'call-event-42');
    assert.equal(typeof msg.id, 'string');
    assert.equal(msg.messageType, 'call_log');
    assert.equal(msg.isSystemMessage, true);
    assert.equal(msg.isEditable, false);
    assert.equal(msg.callLog?.callId, 42);
    assert.equal(msg.callLog?.callType, 'video');
    assert.equal(msg.callLog?.outcome, 'ended');
    assert.equal(msg.callLog?.durationSeconds, 135);
    assert.equal(msg.callLog?.callMode, undefined);
    assert.equal(msg.callLog?.direction, undefined);
    assert.equal(msg.callLog?.summaryText, 'Video Call Ended • 02:15');
    assert.equal(msg.timestamp, '2026-12-30T00:07:25.120+05:30');
    assert.equal(msg.displayTimeIst, '00:07:25');
    assert.equal(canEditChatMessage(msg, { currentUserId: '1' }).allowed, false);
  });

  await run('CallSystemCard renders activated legacy call-event-42 cleanly without raw JSON or edit controls', () => {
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
      { enableLegacyCallEventCards: true },
    );
    const html = renderToStaticMarkup(
      React.createElement(CallSystemCard, { message: msg, isOwn: true, isDark: false }),
    );
    assert.match(html, /data-testid="call-system-card"/);
    assert.match(html, /Video Call/);
    assert.match(html, /Call Ended • 02:15/);
    assert.doesNotMatch(html, /call-event-42/);
    assert.doesNotMatch(html, /Edit message/);
  });

  await run('isBackendCallEventMessageId strictly validates format and rejects all malformed values', () => {
    assert.equal(isBackendCallEventMessageId('call-event-1'), true);
    assert.equal(isBackendCallEventMessageId('call-event-42'), true);
    assert.equal(isBackendCallEventMessageId('call-event-99999'), true);

    const invalid: unknown[] = [
      '',
      'call-event-',
      'call-event-0',
      'call-event-01',
      'call-event--1',
      'call-event-1.5',
      'call-event-abc',
      'call-event-42-extra',
      'CALL-EVENT-42',
      'call-event-42 ',
      ' call-event-42',
      'call-event-42\n',
      'call-event-\n42',
      'local_call-event-42',
      42,
      '42',
      null,
      undefined,
      [],
      {},
    ];
    for (const bad of invalid) {
      assert.equal(isBackendCallEventMessageId(bad), false, `expected reject for ${JSON.stringify(bad)}`);
    }
  });

  await run('ordinary employee messages with normal IDs never impersonate legacy call-event cards', () => {
    const nowMs = Date.parse('2026-12-30T00:08:00+05:30');
    for (const content of [
      'Call Ended',
      'Audio call ended',
      'Video call ended • 02:15',
      'Missed Call',
      'Group Video Call',
      'call-event-42',
      '{"id":"call-event-42","call_id":42,"call_status":"ended"}',
    ]) {
      const msg = normalizeChatMessageRecord(
        {
          id: 555,
          sender_id: 1,
          message_type: 'text',
          content,
          timestamp_ist: '2026-12-30T00:07:25+05:30',
        },
        '1_2',
        '1',
        { enableLegacyCallEventCards: true },
      );
      assert.equal(msg.messageType, 'text', `content=${content}`);
      assert.equal(isSystemCallMessage(msg), false);
      assert.equal(canEditChatMessage(msg, { currentUserId: '1', nowMs }).allowed, true);
    }
  });

  await run('unknown or malformed legacy summary uses neutral fallback without fabricating audio/video/completed', () => {
    const unknown = normalizeLegacyCallEventMessage(
      { id: 'call-event-77', content: 'Custom server call note' },
      { enabled: true },
    );
    assert.equal(unknown?.callType, 'unknown');
    assert.equal(unknown?.outcome, 'unknown');
    assert.equal(unknown?.durationSeconds, undefined);
    assert.equal(unknown?.summaryText, 'Custom server call note');

    const jsonContent = normalizeLegacyCallEventMessage(
      { id: 'call-event-78', content: '{"broken": true}' },
      { enabled: true },
    );
    assert.equal(jsonContent?.summaryText, 'Call summary');

    for (const badContent of [
      'Audio call ended • 02:99',
      'Audio call ended • 00:60',
      'Audio call ended • 01:60:00',
      'Audio call ended • 01:00:60',
      'Audio call ended • -01:20',
    ]) {
      const bad = normalizeLegacyCallEventMessage(
        { id: 'call-event-79', content: badContent },
        { enabled: true },
      );
      assert.equal(bad?.durationSeconds, undefined, `expected invalid duration for ${badContent}`);
    }
  });

  await run('valid zero-second, minute, and hour legacy durations parse accurately', () => {
    const cases: Array<[string, number]> = [
      ['Audio call ended • 00:00', 0],
      ['Video call ended • 02:15', 135],
      ['Audio call ended • 59:59', 3599],
      ['Video call ended • 01:00:00', 3600],
      ['Video call ended • 01:02:03', 3723],
      ['Video call ended • 12:59:59', 46799],
    ];
    for (const [content, expectedSecs] of cases) {
      const parsed = normalizeLegacyCallEventMessage(
        { id: 'call-event-80', content },
        { enabled: true },
      );
      assert.equal(parsed?.durationSeconds, expectedSecs, `content=${content}`);
    }
  });

  await run('rich structured metadata wins over weaker legacy summary in BOTH arrival orders', () => {
    const rich = normalizeChatMessageRecord(
      {
        id: 'call-event-42',
        sender_id: 1,
        message_type: 'call_log',
        content: 'Video call ended • 03:00',
        timestamp_ist: '2026-12-30T00:07:25+05:30',
        call_log: {
          call_id: 42,
          call_type: 'video',
          chat_type: 'group',
          call_status: 'completed',
          duration_seconds: 180,
        },
      },
      'grp-1',
      '1',
    );
    const weakerLegacy = normalizeChatMessageRecord(
      {
        id: 'call-event-42',
        sender_id: 1,
        content: 'Video call ended • 02:15',
        timestamp_ist: '2026-12-30T00:07:25+05:30',
      },
      'grp-1',
      '1',
      { enableLegacyCallEventCards: true },
    );

    // Order A: Rich first, Legacy second
    const richFirst = mergeOrDeduplicateMessages([rich], weakerLegacy);
    assert.equal(richFirst.length, 1);
    assert.equal(richFirst[0].callLog?.callId, 42);
    assert.equal(richFirst[0].callLog?.callMode, 'group');
    assert.equal(richFirst[0].callLog?.outcome, 'completed');
    assert.equal(richFirst[0].callLog?.durationSeconds, 180);
    assert.equal(richFirst[0].isSystemMessage, true);
    assert.equal(richFirst[0].isEditable, false);

    // Order B: Legacy first, Rich second
    const legacyFirst = mergeOrDeduplicateMessages([weakerLegacy], rich);
    assert.equal(legacyFirst.length, 1);
    assert.equal(legacyFirst[0].callLog?.callId, 42);
    assert.equal(legacyFirst[0].callLog?.callMode, 'group');
    assert.equal(legacyFirst[0].callLog?.outcome, 'completed');
    assert.equal(legacyFirst[0].callLog?.durationSeconds, 180);
    assert.equal(legacyFirst[0].isSystemMessage, true);
    assert.equal(legacyFirst[0].isEditable, false);
  });

  await run('canEditChatMessage blocks unnormalized call-event-* message even with isEditable=true', () => {
    const rawUnnormalized: ChatMessage = {
      id: 'call-event-95',
      chatId: '1_2',
      senderId: '1',
      senderName: 'Me',
      senderRole: 'employee',
      content: 'Video call ended • 02:15',
      messageType: 'text',
      isEditable: true,
      timestamp: '2026-12-30T00:07:25+05:30',
      isRead: false,
    };
    assert.equal(canEditChatMessage(rawUnnormalized, { currentUserId: '1' }).reason, 'system_call');
  });

  await run('same call-event-* ID in separate chats remains isolated and deleted stays deleted', () => {
    const chatA = normalizeChatMessageRecord(
      {
        id: 'call-event-42',
        chat_id: 'chat_a',
        sender_id: 1,
        content: 'Video call ended • 02:15',
        timestamp_ist: '2026-12-30T00:07:25+05:30',
        deleted_at_ist: '2026-12-30T00:08:00+05:30',
      },
      'chat_a',
      '1',
      { enableLegacyCallEventCards: true },
    );
    const chatB = normalizeChatMessageRecord(
      {
        id: 'call-event-42',
        chat_id: 'chat_b',
        sender_id: 1,
        content: 'Video call ended • 02:15',
        timestamp_ist: '2026-12-30T00:07:25+05:30',
      },
      'chat_b',
      '1',
      { enableLegacyCallEventCards: true },
    );
    const isolated = mergeOrDeduplicateMessages([chatA], chatB);
    assert.equal(isolated.length, 2);

    const replay = mergeOrDeduplicateMessages([chatA], { ...chatA, deletedAt: undefined });
    assert.equal(replay.length, 1);
    assert.equal(replay[0].deletedAt, '2026-12-30T00:08:00+05:30');
  });

  console.log(`\nPhase 8G.2A tests completed: ${passed} passed, 0 failed`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
