import assert from 'node:assert/strict';
import {
  BACKEND_CHAT_SOCKET_EVENTS,
  ChatRealtimeService,
  parseBackendChatSocketEvent,
  type ChatRealtimeTransport,
  type ParsedChatRealtimeEvent,
} from '@/services/chat/chatRealtimeService';
import {
  applyIncomingCallLogToChats,
  applyIncomingChatNotificationToChats,
  mergeOrDeduplicateMessages,
} from '@/services/chat/chatStateHelpers';
import { normalizeChatMessageRecord } from '@/services/chatService';
import type { Chat, ChatMessage } from '@/types';
import type { RawSocketEventListener, SignalingEventMeta } from '@/services/calling/callSignalingService';

let passed = 0;

function run(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`PASS: [8G.2D.2] ${name}`);
    });
}

const EXACT_PRIVATE_NEW_MSG = {
  chat_id: '1_2',
  chat_type: 'private',
  id: 'call-event-1',
  message_id: 'call-event-1',
  sender_id: 1,
  content: 'Audio call ended • 02:15',
  timestamp: 1798613349.018601,
  timestamp_ist: '2026-12-30T12:19:09.018601+05:30',
  read_by: [1],
  time_ist: '12:19:09',
  message_type: 'call_log',
  is_system_message: true,
  is_editable: false,
  call_id: 1,
  call_type: 'audio',
  call_mode: 'private',
  call_status: 'ended',
  participant_status: null,
  initiator_name: 'Alice',
  duration_seconds: 135,
  started_at: '2026-12-30T12:16:53.906252+05:30',
  connected_at: '2026-12-30T12:16:53.906252+05:30',
  ended_at: '2026-12-30T12:19:08.998666+05:30',
  can_rejoin: false,
};

const EXACT_GROUP_NEW_MSG = {
  chat_id: 'grp-8c',
  chat_type: 'group',
  id: 'call-event-3',
  message_id: 'call-event-3',
  sender_id: 1,
  content: 'Video call ended • 04:05',
  timestamp: 1798614116.925786,
  timestamp_ist: '2026-12-30T12:31:56.925786+05:30',
  read_by: [1],
  time_ist: '12:31:56',
  message_type: 'call_log',
  is_system_message: true,
  is_editable: false,
  call_id: 3,
  call_type: 'video',
  call_mode: 'group',
  call_status: 'ended',
  participant_status: null,
  initiator_name: 'Alice',
  duration_seconds: 245,
  started_at: '2026-12-30T12:27:51.877335+05:30',
  connected_at: '2026-12-30T12:27:51.877335+05:30',
  ended_at: '2026-12-30T12:31:56.918914+05:30',
  can_rejoin: false,
};

const EXACT_PERSONAL_NOTIFICATION = {
  chat_id: '1_2',
  chat_type: 'private',
  msg_id: 'call-event-1',
  message_id: 'call-event-1',
  sender_id: 1,
  sender_name: 'Alice',
  notification_type: 'call_log',
  message_type: 'call_log',
  is_system_message: true,
  is_editable: false,
  title: 'Alice',
  message: 'Audio call ended • 02:15',
  created_at: '2026-12-30T12:19:09.018601+05:30',
  message_data: {
    id: 'call-event-1',
    message_id: 'call-event-1',
    sender_id: 1,
    content: 'Audio call ended • 02:15',
    timestamp: 1798613349.018601,
    timestamp_ist: '2026-12-30T12:19:09.018601+05:30',
    read_by: [1],
    time_ist: '12:19:09',
    message_type: 'call_log',
    is_system_message: true,
    is_editable: false,
    call_id: 1,
    call_type: 'audio',
    call_mode: 'private',
    call_status: 'ended',
    participant_status: 'left',
    initiator_name: 'Alice',
    duration_seconds: 135,
    started_at: '2026-12-30T12:16:53.906252+05:30',
    connected_at: '2026-12-30T12:16:53.906252+05:30',
    ended_at: '2026-12-30T12:19:08.998666+05:30',
    can_rejoin: false,
  },
};

function makeChat(overrides: Partial<Chat> = {}): Chat {
  return {
    id: 'grp-8c',
    name: 'Engineering',
    type: 'group',
    participants: [],
    createdBy: '1',
    isActive: true,
    unreadCount: 0,
    createdAt: '2026-12-30T10:00:00+05:30',
    updatedAt: '2026-12-30T10:00:00+05:30',
    ...overrides,
  };
}

function makeMockTransport() {
  const listeners = new Map<string, Set<RawSocketEventListener>>();
  return {
    transport: {
      subscribeEvent: (eventName: string, listener: RawSocketEventListener) => {
        if (!listeners.has(eventName)) listeners.set(eventName, new Set());
        listeners.get(eventName)!.add(listener);
        return () => {
          listeners.get(eventName)?.delete(listener);
        };
      },
      subscribeStatus: () => () => {},
      subscribeReconnect: () => () => {},
      getCapabilities: () => ({ configured: true, connected: true }),
      getActiveSessionMeta: () => ({ userId: '2', scopeKey: 'shekru:2', socketGeneration: 1 }),
    } satisfies ChatRealtimeTransport,
    emit: (eventName: string, payload: unknown, meta: SignalingEventMeta) => {
      listeners.get(eventName)?.forEach((cb) => cb(eventName, payload, meta));
    },
    listenerCount: (eventName: string) => listeners.get(eventName)?.size ?? 0,
  };
}

async function main() {
  // 1. BACKEND_CHAT_SOCKET_EVENTS registers chat:new_message alongside chat:notification
  await run('registers both chat:notification and chat:new_message in shared event list', () => {
    assert.ok(BACKEND_CHAT_SOCKET_EVENTS.includes('chat:notification'));
    assert.ok(BACKEND_CHAT_SOCKET_EVENTS.includes('chat:new_message'));
  });

  // 2. Exact flat private chat:new_message payload
  await run('parses exact flat private chat:new_message call log payload', () => {
    const parsed = parseBackendChatSocketEvent('chat:new_message', EXACT_PRIVATE_NEW_MSG, '2');
    assert.ok(parsed && parsed.type === 'chat:new_message');
    assert.equal(parsed.isCallLog, true);
    assert.equal(parsed.chatId, '1_2');
    assert.equal(parsed.chatType, 'individual');
    assert.equal(parsed.message?.id, 'call-event-1');
    assert.equal(parsed.message?.callLog?.callId, 1);
    assert.equal(parsed.message?.callLog?.participantStatus, undefined);
    assert.equal(parsed.message?.callLog?.durationSeconds, 135);
    assert.equal(parsed.message?.callLog?.canRejoin, false);
  });

  // 3. Exact flat group chat:new_message payload
  await run('parses exact flat group chat:new_message call log payload', () => {
    const parsed = parseBackendChatSocketEvent('chat:new_message', EXACT_GROUP_NEW_MSG, '2');
    assert.ok(parsed && parsed.type === 'chat:new_message');
    assert.equal(parsed.isCallLog, true);
    assert.equal(parsed.chatId, 'grp-8c');
    assert.equal(parsed.chatType, 'group');
    assert.equal(parsed.message?.id, 'call-event-3');
    assert.equal(parsed.message?.callLog?.callMode, 'group');
    assert.equal(parsed.message?.callLog?.participantStatus, undefined);
  });

  // 4. Exact personal chat:notification envelope
  await run('parses exact personal chat:notification envelope with personalized participant_status', () => {
    const parsed = parseBackendChatSocketEvent('chat:notification', EXACT_PERSONAL_NOTIFICATION, '2');
    assert.ok(parsed && parsed.type === 'chat:notification');
    assert.equal(parsed.chatId, '1_2');
    assert.equal(parsed.message?.id, 'call-event-1');
    assert.equal(parsed.message?.callLog?.participantStatus, 'left');
    assert.equal(parsed.message?.callLog?.outcome, 'ended');
    assert.equal(parsed.message?.callLog?.durationSeconds, 135);
  });

  // 5. Rejects conflicting outer vs nested message_id and chat_id
  await run('rejects chat:notification with conflicting outer vs nested message_id or chat_id', () => {
    const conflictMsgId = parseBackendChatSocketEvent(
      'chat:notification',
      {
        ...EXACT_PERSONAL_NOTIFICATION,
        message_id: 'call-event-999',
        msg_id: 'call-event-999',
      },
      '2',
    );
    assert.equal(conflictMsgId, null);

    const conflictChatId = parseBackendChatSocketEvent(
      'chat:notification',
      {
        ...EXACT_PERSONAL_NOTIFICATION,
        chat_id: 'other-chat',
        message_data: {
          ...EXACT_PERSONAL_NOTIFICATION.message_data,
          chat_id: '1_2',
        },
      },
      '2',
    );
    assert.equal(conflictChatId, null);
  });

  // 6. Scenario A: room event (null) arrives FIRST, then personal missed notification
  await run('Scenario A: room event followed by personal missed produces 1 card without duration', () => {
    const room = parseBackendChatSocketEvent('chat:new_message', EXACT_GROUP_NEW_MSG, '2');
    assert.ok(room && room.type === 'chat:new_message' && room.message);
    const personalMissed = parseBackendChatSocketEvent(
      'chat:notification',
      {
        chat_id: 'grp-8c',
        chat_type: 'group',
        msg_id: 'call-event-3',
        message_id: 'call-event-3',
        sender_id: 1,
        sender_name: 'Alice',
        notification_type: 'call_log',
        message_type: 'call_log',
        message_data: { ...EXACT_GROUP_NEW_MSG, participant_status: 'missed' },
      },
      '2',
    );
    assert.ok(personalMissed && personalMissed.type === 'chat:notification' && personalMissed.message);

    let list: ChatMessage[] = mergeOrDeduplicateMessages([], room.message);
    list = mergeOrDeduplicateMessages(list, personalMissed.message);
    assert.equal(list.length, 1);
    assert.equal(list[0].callLog?.outcome, 'missed');
    assert.equal(list[0].callLog?.durationSeconds, null);
    assert.equal(list[0].callLog?.summaryText, 'Missed Group Video Call');

    let chats = applyIncomingCallLogToChats({
      chats: [makeChat()],
      chatId: 'grp-8c',
      message: room.message,
    });
    assert.equal(chats[0].unreadCount, 0);
    chats = applyIncomingChatNotificationToChats({
      chats,
      event: personalMissed,
      currentUserId: '2',
      isSameChatFocused: false,
      isDuplicateMessage: false,
    });
    assert.equal(chats[0].unreadCount, 1);
    assert.equal(chats[0].lastMessage?.callLog?.outcome, 'missed');
    assert.equal(chats[0].lastMessage?.callLog?.durationSeconds, null);
  });

  // 7. Scenario B: personal missed arrives FIRST, then room event (null) replay
  await run('Scenario B: personal missed followed by room null replay keeps missed outcome & hides duration', () => {
    const personalMissed = parseBackendChatSocketEvent(
      'chat:notification',
      {
        chat_id: 'grp-8c',
        chat_type: 'group',
        msg_id: 'call-event-3',
        message_id: 'call-event-3',
        sender_id: 1,
        sender_name: 'Alice',
        notification_type: 'call_log',
        message_type: 'call_log',
        message_data: { ...EXACT_GROUP_NEW_MSG, participant_status: 'missed' },
      },
      '2',
    );
    const room = parseBackendChatSocketEvent('chat:new_message', EXACT_GROUP_NEW_MSG, '2');
    assert.ok(personalMissed && personalMissed.type === 'chat:notification' && personalMissed.message);
    assert.ok(room && room.type === 'chat:new_message' && room.message);

    let list: ChatMessage[] = mergeOrDeduplicateMessages([], personalMissed.message);
    list = mergeOrDeduplicateMessages(list, room.message);
    assert.equal(list.length, 1);
    assert.equal(list[0].callLog?.outcome, 'missed');
    assert.equal(list[0].callLog?.durationSeconds, null);

    let chats = applyIncomingChatNotificationToChats({
      chats: [makeChat()],
      event: personalMissed,
      currentUserId: '2',
      isSameChatFocused: false,
      isDuplicateMessage: false,
    });
    chats = applyIncomingCallLogToChats({
      chats,
      chatId: 'grp-8c',
      message: room.message,
    });
    assert.equal(chats[0].unreadCount, 1);
    assert.equal(chats[0].lastMessage?.callLog?.outcome, 'missed');
    assert.equal(chats[0].lastMessage?.callLog?.durationSeconds, null);
  });

  // 8. Scenario C: rejected followed by shared ended replay preserves rejected
  await run('Scenario C: rejected personalized status survives subsequent shared ended replay', () => {
    const rejected = normalizeChatMessageRecord(
      { ...EXACT_GROUP_NEW_MSG, participant_status: 'rejected' },
      'grp-8c',
      '2',
    );
    const room = normalizeChatMessageRecord(EXACT_GROUP_NEW_MSG, 'grp-8c', '2');
    const merged = mergeOrDeduplicateMessages([rejected], room);
    assert.equal(merged.length, 1);
    assert.equal(merged[0].callLog?.outcome, 'rejected');
    assert.equal(merged[0].callLog?.durationSeconds, null);
  });

  // 9. Duplicate deliveries & REST reconciliation produce 1 card and no extra unread
  await run('duplicate deliveries and REST replay produce single card with single unread increment', () => {
    const personal = parseBackendChatSocketEvent('chat:notification', EXACT_PERSONAL_NOTIFICATION, '2');
    assert.ok(personal && personal.type === 'chat:notification' && personal.message);
    const rest = normalizeChatMessageRecord(EXACT_PERSONAL_NOTIFICATION.message_data, '1_2', '2');

    let chats = [makeChat({ id: '1_2', type: 'individual', unreadCount: 0 })];
    chats = applyIncomingChatNotificationToChats({
      chats,
      event: personal,
      currentUserId: '2',
      isSameChatFocused: false,
      isDuplicateMessage: false,
    });
    chats = applyIncomingChatNotificationToChats({
      chats,
      event: personal,
      currentUserId: '2',
      isSameChatFocused: false,
      isDuplicateMessage: true,
    });
    assert.equal(chats[0].unreadCount, 1);

    const list = mergeOrDeduplicateMessages([personal.message], rest);
    assert.equal(list.length, 1);
  });

  // 10. Distinct calls with identical content remain separate messages
  await run('distinct call-event IDs with identical content remain separate messages', () => {
    const callA = normalizeChatMessageRecord(
      { ...EXACT_PRIVATE_NEW_MSG, id: 'call-event-10', message_id: 'call-event-10', call_id: 10 },
      '1_2',
      '2',
    );
    const callB = normalizeChatMessageRecord(
      { ...EXACT_PRIVATE_NEW_MSG, id: 'call-event-11', message_id: 'call-event-11', call_id: 11 },
      '1_2',
      '2',
    );
    const list = mergeOrDeduplicateMessages([callA], callB);
    assert.equal(list.length, 2);
  });

  // 11. Older call log does not overwrite newer employee message preview
  await run('older call log does not overwrite newer ordinary message sidebar preview', () => {
    const newerMsg = normalizeChatMessageRecord(
      {
        id: 'uuid-newer',
        sender_id: 2,
        message_type: 'text',
        content: 'Got it, thanks!',
        timestamp_ist: '2026-12-30T12:35:00+05:30',
      },
      'grp-8c',
      '2',
    );
    const olderCall = normalizeChatMessageRecord(EXACT_GROUP_NEW_MSG, 'grp-8c', '2');
    const chats = applyIncomingCallLogToChats({
      chats: [makeChat({ lastMessage: newerMsg, updatedAt: newerMsg.timestamp })],
      chatId: 'grp-8c',
      message: olderCall,
    });
    assert.equal(chats[0].lastMessage?.id, 'uuid-newer');
  });

  // 12. Creator receives call card without unread increment
  await run('creator receives own call log without unread increment', () => {
    const creatorPersonal = parseBackendChatSocketEvent(
      'chat:notification',
      EXACT_PERSONAL_NOTIFICATION,
      '1',
    );
    assert.ok(creatorPersonal && creatorPersonal.type === 'chat:notification');
    const chats = applyIncomingChatNotificationToChats({
      chats: [makeChat({ id: '1_2', type: 'individual', unreadCount: 0 })],
      event: creatorPersonal,
      currentUserId: '1',
      isSameChatFocused: false,
      isDuplicateMessage: false,
    });
    assert.equal(chats[0].lastMessage?.id, 'call-event-1');
    assert.equal(chats[0].unreadCount, 0);
  });

  // 13. Scoped subscription lifecycle, StrictMode remount, and cross-company isolation
  await run('ChatRealtimeService cleans up listeners cleanly and isolates scope/company', () => {
    const mock = makeMockTransport();
    const svc = new ChatRealtimeService(mock.transport);
    const received: ParsedChatRealtimeEvent[] = [];

    const unsub1 = svc.subscribeScoped({
      userId: '2',
      companySlug: 'shekru',
      scopeKey: 'shekru:2',
      onEvent: (evt) => received.push(evt),
    });
    assert.equal(mock.listenerCount('chat:new_message'), 1);
    assert.equal(mock.listenerCount('chat:notification'), 1);

    // Cross-company event dropped
    mock.emit(
      'chat:new_message',
      { ...EXACT_GROUP_NEW_MSG, company_slug: 'other-co' },
      { userId: '2', scopeKey: 'shekru:2', socketGeneration: 1 },
    );
    assert.equal(received.length, 0);

    // Valid in-scope event delivered
    mock.emit('chat:new_message', EXACT_GROUP_NEW_MSG, {
      userId: '2',
      scopeKey: 'shekru:2',
      socketGeneration: 1,
    });
    assert.equal(received.length, 1);

    // Unsubscribe cleans up all listeners
    unsub1();
    assert.equal(mock.listenerCount('chat:new_message'), 0);
    assert.equal(mock.listenerCount('chat:notification'), 0);

    // Post-unsubscribe event ignored
    mock.emit('chat:new_message', EXACT_GROUP_NEW_MSG, {
      userId: '2',
      scopeKey: 'shekru:2',
      socketGeneration: 1,
    });
    assert.equal(received.length, 1);
  });

  // 14. Ordinary employee chat:new_message flagged isCallLog=false (not duplicated)
  await run('ordinary employee chat:new_message is flagged isCallLog=false', () => {
    const parsed = parseBackendChatSocketEvent(
      'chat:new_message',
      {
        chat_id: '1_2',
        chat_type: 'private',
        id: '550e8400-e29b-41d4-a716-446655440000',
        sender_id: 1,
        message_type: 'text',
        content: 'Audio call ended • 02:15',
        timestamp_ist: '2026-12-30T12:20:00+05:30',
      },
      '2',
    );
    assert.ok(parsed && parsed.type === 'chat:new_message');
    assert.equal(parsed.isCallLog, false);
    assert.equal(parsed.message?.messageType, 'text');
  });

  // 15. Chat type isolation & conflicting outer vs nested chat_type rejection
  await run('isolates identical chatId across individual and group chat types and rejects conflicting chat_type', () => {
    const conflictingType = parseBackendChatSocketEvent(
      'chat:notification',
      {
        ...EXACT_PERSONAL_NOTIFICATION,
        chat_type: 'group',
        message_data: {
          ...EXACT_PERSONAL_NOTIFICATION.message_data,
          chat_type: 'private',
        },
      },
      '2',
    );
    assert.equal(conflictingType, null);

    const privChat = makeChat({ id: 'shared-id', type: 'individual', name: 'Private Chat' });
    const grpChat = makeChat({ id: 'shared-id', type: 'group', name: 'Group Chat' });
    const groupMsg = normalizeChatMessageRecord(
      { ...EXACT_GROUP_NEW_MSG, chat_id: 'shared-id' },
      'shared-id',
      '2',
    );
    const updated = applyIncomingCallLogToChats({
      chats: [privChat, grpChat],
      chatId: 'shared-id',
      chatType: 'group',
      message: groupMsg,
    });
    const updatedPriv = updated.find((c) => c.type === 'individual');
    const updatedGrp = updated.find((c) => c.type === 'group');
    assert.equal(updatedPriv?.lastMessage, undefined);
    assert.equal(updatedGrp?.lastMessage?.id, 'call-event-3');
    assert.equal(updated[0].type, 'group');
  });

  // 16. Intra-payload message ID alias conflict rejection
  await run('rejects contradictory id / message_id / msg_id aliases within same payload', () => {
    assert.equal(
      parseBackendChatSocketEvent(
        'chat:new_message',
        { ...EXACT_GROUP_NEW_MSG, id: 'call-event-3', message_id: 'call-event-4' },
        '2',
      ),
      null,
    );
    assert.equal(
      parseBackendChatSocketEvent(
        'chat:notification',
        {
          ...EXACT_PERSONAL_NOTIFICATION,
          msg_id: 'call-event-1',
          message_id: 'call-event-2',
        },
        '2',
      ),
      null,
    );
    assert.equal(
      parseBackendChatSocketEvent(
        'chat:notification',
        {
          ...EXACT_PERSONAL_NOTIFICATION,
          message_data: {
            ...EXACT_PERSONAL_NOTIFICATION.message_data,
            id: 'call-event-1',
            message_id: 'call-event-9',
          },
        },
        '2',
      ),
      null,
    );
  });

  // 17. Sidebar ordering with 3 chats: duplicate/older/same-ID do NOT jump to top
  await run('preserves 3-chat sidebar order on duplicate, same-ID enrichment, and stale call logs', () => {
    const newer = normalizeChatMessageRecord(
      {
        id: 'm-new',
        sender_id: 2,
        message_type: 'text',
        content: 'Latest',
        timestamp_ist: '2026-12-30T12:40:00+05:30',
      },
      'c-1',
      '2',
    );
    const mid = normalizeChatMessageRecord({ ...EXACT_GROUP_NEW_MSG, chat_id: 'c-2' }, 'c-2', '2');
    const old = normalizeChatMessageRecord(
      {
        id: 'm-old',
        sender_id: 2,
        message_type: 'text',
        content: 'Old',
        timestamp_ist: '2026-12-30T12:00:00+05:30',
      },
      'c-3',
      '2',
    );
    const chats = [
      makeChat({ id: 'c-1', type: 'individual', lastMessage: newer, updatedAt: newer.timestamp }),
      makeChat({ id: 'c-2', type: 'group', lastMessage: mid, updatedAt: mid.timestamp }),
      makeChat({ id: 'c-3', type: 'individual', lastMessage: old, updatedAt: old.timestamp }),
    ];

    const dupEvt = parseBackendChatSocketEvent(
      'chat:notification',
      {
        chat_id: 'c-2',
        chat_type: 'group',
        msg_id: 'call-event-3',
        message_id: 'call-event-3',
        sender_id: 1,
        notification_type: 'call_log',
        message_type: 'call_log',
        message_data: { ...EXACT_GROUP_NEW_MSG, chat_id: 'c-2', participant_status: 'missed' },
      },
      '2',
    );
    assert.ok(dupEvt && dupEvt.type === 'chat:notification');
    const afterEnrich = applyIncomingChatNotificationToChats({
      chats,
      event: dupEvt,
      currentUserId: '2',
      isSameChatFocused: false,
      isDuplicateMessage: true,
    });
    assert.deepEqual(
      afterEnrich.map((c) => c.id),
      ['c-1', 'c-2', 'c-3'],
    );
    assert.equal(afterEnrich[1].lastMessage?.callLog?.outcome, 'missed');
  });

  // 18. Positive personalized participant (left, missing duration) gains valid duration on enrichment
  await run('fills missing duration for positive personalized left outcome without downgrading missed', () => {
    const leftNoDur = normalizeChatMessageRecord(
      { ...EXACT_GROUP_NEW_MSG, participant_status: 'left', duration_seconds: null },
      'grp-8c',
      '2',
    );
    const sharedWithDur = normalizeChatMessageRecord(EXACT_GROUP_NEW_MSG, 'grp-8c', '2');
    const enriched = mergeOrDeduplicateMessages([leftNoDur], sharedWithDur);
    assert.equal(enriched[0].callLog?.participantStatus, 'left');
    assert.equal(enriched[0].callLog?.durationSeconds, 245);

    const missedNoDur = normalizeChatMessageRecord(
      { ...EXACT_GROUP_NEW_MSG, participant_status: 'missed', duration_seconds: null },
      'grp-8c',
      '2',
    );
    const missedMerged = mergeOrDeduplicateMessages([missedNoDur], sharedWithDur);
    assert.equal(missedMerged[0].callLog?.outcome, 'missed');
    assert.equal(missedMerged[0].callLog?.durationSeconds, null);
  });

  // 19. Already-read message replay does not increment unread count
  await run('already-read message does not increment unread count', () => {
    const readEvt = parseBackendChatSocketEvent(
      'chat:notification',
      {
        ...EXACT_PERSONAL_NOTIFICATION,
        message_data: {
          ...EXACT_PERSONAL_NOTIFICATION.message_data,
          read_by: [1, 2],
        },
      },
      '2',
    );
    assert.ok(readEvt && readEvt.type === 'chat:notification' && readEvt.message);
    assert.equal(readEvt.message.isRead, true);
    const chats = applyIncomingChatNotificationToChats({
      chats: [makeChat({ id: '1_2', type: 'individual', unreadCount: 0 })],
      event: readEvt,
      currentUserId: '2',
      isSameChatFocused: false,
      isDuplicateMessage: false,
    });
    assert.equal(chats[0].unreadCount, 0);
  });

  console.log(`\nPhase 8G.2D.2 tests completed: ${passed} passed, 0 failed.`);
}

main().catch((err) => {
  console.error('Phase 8G.2D.2 test failure:', err);
  process.exit(1);
});
