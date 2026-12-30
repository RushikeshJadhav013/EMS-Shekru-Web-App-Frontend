import assert from 'node:assert/strict';
import {
  ChatRealtimeService,
  parseBackendChatSocketEvent,
  type ChatRealtimeTransport,
  type ParsedChatRealtimeEvent,
} from '@/services/chat/chatRealtimeService';
import {
  applyIncomingCallLogToChats,
  applyIncomingChatNotificationToChats,
  BoundedChatKeyCache,
  buildScopedChatMessageKey,
  evaluateIncomingChatNotificationDecision,
  executeIncomingChatNotificationEffects,
  hasScopedChatMessageKey,
  mergeChatsPreservingFreshState,
  mergeOrDeduplicateMessages,
  reconcileLoadedMessagesWithLocal,
  shouldApplyLoadedMessagesResponse,
  SilentRefreshFlightCoordinator,
  sortChatsByRecency,
} from '@/services/chat/chatStateHelpers';
import { normalizeChatMessageRecord } from '@/services/chatService';
import { canEditChatMessage } from '@/utils/chatMessagePermissions';
import type { Chat, ChatMessage } from '@/types';
import type { RawSocketEventListener, SignalingEventMeta } from '@/services/calling/callSignalingService';

let passed = 0;

function run(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`PASS: [8G.2D.3] ${name}`);
    });
}

function makeChat(overrides: Partial<Chat> = {}): Chat {
  return {
    id: 'grp-c',
    name: 'Group C',
    type: 'group',
    participants: [],
    createdBy: '1',
    isActive: true,
    unreadCount: 0,
    createdAt: '2026-12-30T10:00:00+05:30',
    updatedAt: '2026-12-30T12:20:00+05:30',
    ...overrides,
  };
}

function makeTextMsg(id: string, chatId: string, ts: string, content = 'Hello', senderId = '2'): ChatMessage {
  return normalizeChatMessageRecord(
    {
      id,
      chat_id: chatId,
      sender_id: senderId,
      message_type: 'text',
      content,
      timestamp_ist: ts,
    },
    chatId,
    '2',
  );
}

function makeCallEvent(overrides: Record<string, unknown> = {}) {
  return {
    chat_id: 'grp-c',
    chat_type: 'group',
    id: 'call-event-30',
    message_id: 'call-event-30',
    sender_id: 1,
    content: 'Video call ended • 04:05',
    timestamp_ist: '2026-12-30T12:50:00+05:30',
    read_by: [1],
    message_type: 'call_log',
    is_system_message: true,
    is_editable: false,
    call_id: 30,
    call_type: 'video',
    call_mode: 'group',
    call_status: 'ended',
    participant_status: null,
    initiator_name: 'Alice',
    duration_seconds: 245,
    can_rejoin: false,
    ...overrides,
  };
}

function makePersonalNotification(msgDataOverrides: Record<string, unknown> = {}, envOverrides: Record<string, unknown> = {}) {
  const msgData = makeCallEvent(msgDataOverrides);
  return {
    chat_id: msgData.chat_id,
    chat_type: msgData.chat_type,
    msg_id: msgData.id,
    message_id: msgData.message_id,
    sender_id: 1,
    sender_name: 'Alice',
    notification_type: 'call_log',
    message_type: 'call_log',
    is_system_message: true,
    is_editable: false,
    message: msgData.content,
    message_data: msgData,
    ...envOverrides,
  };
}

function makeMockTransport() {
  const listeners = new Map<string, Set<RawSocketEventListener>>();
  const reconnectListeners = new Set<(meta: SignalingEventMeta) => void>();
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
      subscribeReconnect: (listener: (meta: SignalingEventMeta) => void) => {
        reconnectListeners.add(listener);
        return () => {
          reconnectListeners.delete(listener);
        };
      },
      getCapabilities: () => ({ configured: true, connected: true }),
      getActiveSessionMeta: () => ({ userId: '2', scopeKey: 'shekru:2', socketGeneration: 1 }),
    } satisfies ChatRealtimeTransport,
    emit: (eventName: string, payload: unknown, meta: SignalingEventMeta) => {
      listeners.get(eventName)?.forEach((cb) => cb(eventName, payload, meta));
    },
    triggerReconnect: (meta: SignalingEventMeta) => {
      reconnectListeners.forEach((cb) => cb(meta));
    },
    listenerCount: (eventName: string) => listeners.get(eventName)?.size ?? 0,
    reconnectListenerCount: () => reconnectListeners.size,
  };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function main() {
  const baseChats = (): Chat[] => [
    makeChat({
      id: 'chat-a',
      name: 'Chat A',
      type: 'individual',
      updatedAt: '2026-12-30T12:40:00+05:30',
      lastMessage: makeTextMsg('m-a', 'chat-a', '2026-12-30T12:40:00+05:30', 'Msg A'),
    }),
    makeChat({
      id: 'chat-b',
      name: 'Chat B',
      type: 'individual',
      updatedAt: '2026-12-30T12:30:00+05:30',
      lastMessage: makeTextMsg('m-b', 'chat-b', '2026-12-30T12:30:00+05:30', 'Msg B'),
    }),
    makeChat({
      id: 'grp-c',
      name: 'Group C',
      type: 'group',
      updatedAt: '2026-12-30T12:20:00+05:30',
      lastMessage: makeTextMsg('m-c', 'grp-c', '2026-12-30T12:20:00+05:30', 'Msg C'),
    }),
  ];

  // A. Room-first sidebar recency
  await run('A. room-first newer call log at 12:50 moves Chat C to top (C, A, B)', () => {
    const roomEvt = parseBackendChatSocketEvent('chat:new_message', makeCallEvent(), '2');
    assert.ok(roomEvt && roomEvt.type === 'chat:new_message' && roomEvt.message);

    const afterRoom = applyIncomingCallLogToChats({
      chats: baseChats(),
      chatId: 'grp-c',
      chatType: 'group',
      message: roomEvt.message,
    });
    assert.deepEqual(
      afterRoom.map((c) => c.id),
      ['grp-c', 'chat-a', 'chat-b'],
    );
    assert.deepEqual(
      sortChatsByRecency(afterRoom).map((c) => c.id),
      ['grp-c', 'chat-a', 'chat-b'],
    );
    assert.equal(afterRoom[0].unreadCount, 0);
  });

  // B. Personal-first sidebar recency
  await run('B. personal-first newer call log at 12:50 moves Chat C to top (C, A, B)', () => {
    const personalEvt = parseBackendChatSocketEvent(
      'chat:notification',
      makePersonalNotification({ participant_status: 'missed' }),
      '2',
    );
    assert.ok(personalEvt && personalEvt.type === 'chat:notification' && personalEvt.message);

    const afterPersonal = applyIncomingChatNotificationToChats({
      chats: baseChats(),
      event: personalEvt,
      currentUserId: '2',
      isSameChatFocused: false,
      isDuplicateMessage: false,
    });
    assert.deepEqual(
      afterPersonal.map((c) => c.id),
      ['grp-c', 'chat-a', 'chat-b'],
    );
    assert.equal(afterPersonal[0].unreadCount, 1);
    assert.equal(afterPersonal[0].lastMessage?.callLog?.outcome, 'missed');
  });

  // C. Duplicate & same-ID enrichment sidebar stability
  await run('C. personalized enrichment after room-first keeps order C, A, B without extra reordering', () => {
    const roomEvt = parseBackendChatSocketEvent('chat:new_message', makeCallEvent(), '2');
    const personalEvt = parseBackendChatSocketEvent(
      'chat:notification',
      makePersonalNotification({ participant_status: 'missed' }),
      '2',
    );
    assert.ok(roomEvt && roomEvt.type === 'chat:new_message' && roomEvt.message);
    assert.ok(personalEvt && personalEvt.type === 'chat:notification' && personalEvt.message);

    let chats = applyIncomingCallLogToChats({
      chats: baseChats(),
      chatId: 'grp-c',
      chatType: 'group',
      message: roomEvt.message,
    });
    chats = applyIncomingChatNotificationToChats({
      chats,
      event: personalEvt,
      currentUserId: '2',
      isSameChatFocused: false,
      isDuplicateMessage: false,
    });
    assert.deepEqual(
      chats.map((c) => c.id),
      ['grp-c', 'chat-a', 'chat-b'],
    );
    assert.equal(chats[0].lastMessage?.callLog?.outcome, 'missed');
    assert.equal(chats[0].lastMessage?.callLog?.durationSeconds, null);
  });

  // D. Intermediate timestamp chronological ordering & older event rejection
  await run('D. intermediate 12:35 call log orders as A, C, B and older event does not move', () => {
    const midEvt = parseBackendChatSocketEvent(
      'chat:notification',
      makePersonalNotification({ timestamp_ist: '2026-12-30T12:35:00+05:30' }),
      '2',
    );
    assert.ok(midEvt && midEvt.type === 'chat:notification');

    const afterMid = applyIncomingChatNotificationToChats({
      chats: baseChats(),
      event: midEvt,
      currentUserId: '2',
      isSameChatFocused: false,
      isDuplicateMessage: false,
    });
    assert.deepEqual(
      afterMid.map((c) => c.id),
      ['chat-a', 'grp-c', 'chat-b'],
    );

    const olderEvt = parseBackendChatSocketEvent(
      'chat:new_message',
      makeCallEvent({ id: 'call-event-12', message_id: 'call-event-12', call_id: 12, timestamp_ist: '2026-12-30T11:00:00+05:30' }),
      '2',
    );
    assert.ok(olderEvt && olderEvt.type === 'chat:new_message' && olderEvt.message);
    const afterOlder = applyIncomingCallLogToChats({
      chats: baseChats(),
      chatId: 'grp-c',
      chatType: 'group',
      message: olderEvt.message,
    });
    assert.deepEqual(
      afterOlder.map((c) => c.id),
      ['chat-a', 'chat-b', 'grp-c'],
    );
    assert.equal(afterOlder[2].lastMessage?.id, 'm-c');
  });

  // E & F. Real duplicate detection & actual notification side-effect callbacks
  await run('E-F. evaluates real bounded seen cache and executes sound/desktop callbacks at most once', () => {
    const seen = new BoundedChatKeyCache({ maxSize: 100 });
    const counts = { sound: 0, desktop: 0 };
    const personalEvt = parseBackendChatSocketEvent(
      'chat:notification',
      makePersonalNotification({ participant_status: 'missed' }),
      '2',
    );
    assert.ok(personalEvt && personalEvt.type === 'chat:notification' && personalEvt.message);

    let chats = baseChats();
    const deliver = () => {
      const decision = evaluateIncomingChatNotificationDecision({
        scopeKey: 'shekru:2',
        chatId: personalEvt.chatId,
        chatType: personalEvt.chatType,
        msg: personalEvt.message,
        currentUserId: '2',
        isSameChatFocused: false,
        notificationsEnabled: true,
        isRingingActive: false,
        seenCache: seen,
      });
      executeIncomingChatNotificationEffects({
        decision,
        playSound: () => {
          counts.sound += 1;
        },
        showDesktop: () => {
          counts.desktop += 1;
        },
      });
      chats = applyIncomingChatNotificationToChats({
        chats,
        event: personalEvt,
        currentUserId: '2',
        isSameChatFocused: false,
        isDuplicateMessage: decision.isDuplicateMessage,
      });
      return decision;
    };

    const first = deliver();
    const second = deliver();
    const third = deliver();
    assert.equal(first.isDuplicateMessage, false);
    assert.equal(first.shouldNotify, true);
    assert.equal(second.isDuplicateMessage, true);
    assert.equal(second.shouldNotify, false);
    assert.equal(third.isDuplicateMessage, true);
    assert.equal(counts.sound, 1);
    assert.equal(counts.desktop, 1);
    assert.equal(chats[0].unreadCount, 1);
  });

  // G. Already-read message suppression (payload isRead + recentlyReadCache)
  await run('G. suppresses sound, desktop, and unread for already-read messages', () => {
    const seen1 = new BoundedChatKeyCache();
    const readEvt = parseBackendChatSocketEvent(
      'chat:notification',
      makePersonalNotification({ read_by: [1, 2] }),
      '2',
    );
    assert.ok(readEvt && readEvt.type === 'chat:notification' && readEvt.message);
    const d1 = evaluateIncomingChatNotificationDecision({
      scopeKey: 'shekru:2',
      chatId: 'grp-c',
      chatType: 'group',
      msg: readEvt.message,
      currentUserId: '2',
      isSameChatFocused: false,
      notificationsEnabled: true,
      isRingingActive: false,
      seenCache: seen1,
    });
    assert.equal(d1.shouldNotify, false);
    assert.equal(d1.suppressedReason, 'already_read');

    const seen2 = new BoundedChatKeyCache();
    const recentlyRead = new BoundedChatKeyCache();
    recentlyRead.add(buildScopedChatMessageKey('shekru:2', 'grp-c', 'call-event-30', 'group'));
    const unreadEvt = parseBackendChatSocketEvent(
      'chat:notification',
      makePersonalNotification(),
      '2',
    );
    assert.ok(unreadEvt && unreadEvt.type === 'chat:notification' && unreadEvt.message);
    const d2 = evaluateIncomingChatNotificationDecision({
      scopeKey: 'shekru:2',
      chatId: 'grp-c',
      chatType: 'group',
      msg: unreadEvt.message,
      currentUserId: '2',
      isSameChatFocused: false,
      notificationsEnabled: true,
      isRingingActive: false,
      seenCache: seen2,
      recentlyReadCache: recentlyRead,
    });
    assert.equal(d2.shouldNotify, false);
    assert.equal(d2.suppressedReason, 'already_read');
  });

  // H. Creator notification suppression
  await run('H. suppresses sound/desktop/unread for creator receiving own call log', () => {
    const seen = new BoundedChatKeyCache();
    const evt = parseBackendChatSocketEvent('chat:notification', makePersonalNotification(), '1');
    assert.ok(evt && evt.type === 'chat:notification' && evt.message);
    const d = evaluateIncomingChatNotificationDecision({
      scopeKey: 'shekru:1',
      chatId: 'grp-c',
      chatType: 'group',
      msg: evt.message,
      currentUserId: '1',
      isSameChatFocused: false,
      notificationsEnabled: true,
      isRingingActive: false,
      seenCache: seen,
    });
    assert.equal(d.shouldNotify, false);
    assert.equal(d.suppressedReason, 'own_message');

    const updated = applyIncomingChatNotificationToChats({
      chats: baseChats(),
      event: evt,
      currentUserId: '1',
      isSameChatFocused: false,
      isDuplicateMessage: d.isDuplicateMessage,
    });
    assert.equal(updated[0].unreadCount, 0);
    assert.equal(updated[0].lastMessage?.id, 'call-event-30');
  });

  // I. StrictMode-style remount
  await run('I. StrictMode-style mount/unmount/remount keeps 1 listener per event and delivers cleanly', () => {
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
    unsub1();
    assert.equal(mock.listenerCount('chat:new_message'), 0);
    assert.equal(mock.listenerCount('chat:notification'), 0);

    const unsub2 = svc.subscribeScoped({
      userId: '2',
      companySlug: 'shekru',
      scopeKey: 'shekru:2',
      onEvent: (evt) => received.push(evt),
    });
    assert.equal(mock.listenerCount('chat:new_message'), 1);
    assert.equal(mock.listenerCount('chat:notification'), 1);
    mock.emit('chat:new_message', makeCallEvent(), { userId: '2', scopeKey: 'shekru:2', socketGeneration: 1 });
    mock.emit('chat:notification', makePersonalNotification({ participant_status: 'missed' }), {
      userId: '2',
      scopeKey: 'shekru:2',
      socketGeneration: 1,
    });
    assert.equal(received.length, 2);
    unsub2();
    assert.equal(mock.listenerCount('chat:new_message'), 0);
  });

  // J. Multiple socket reconnects
  await run('J. three consecutive reconnect cycles do not multiply listeners', () => {
    const mock = makeMockTransport();
    const svc = new ChatRealtimeService(mock.transport);
    let reconnects = 0;

    const unsub = svc.subscribeScoped({
      userId: '2',
      companySlug: 'shekru',
      scopeKey: 'shekru:2',
      onEvent: () => {},
      onReconnect: () => {
        reconnects += 1;
      },
    });

    mock.triggerReconnect({ userId: '2', scopeKey: 'shekru:2', socketGeneration: 2 });
    mock.triggerReconnect({ userId: '2', scopeKey: 'shekru:2', socketGeneration: 3 });
    mock.triggerReconnect({ userId: '2', scopeKey: 'shekru:2', socketGeneration: 4 });

    assert.equal(reconnects, 3);
    assert.equal(mock.listenerCount('chat:new_message'), 1);
    assert.equal(mock.listenerCount('chat:notification'), 1);
    assert.equal(mock.reconnectListenerCount(), 1);
    unsub();
    assert.equal(mock.reconnectListenerCount(), 0);
  });

  // K. Stale socket generation / mismatched scope rejected
  await run('K. rejects callbacks from mismatched user or scope key', () => {
    const mock = makeMockTransport();
    const svc = new ChatRealtimeService(mock.transport);
    const received: ParsedChatRealtimeEvent[] = [];

    const unsub = svc.subscribeScoped({
      userId: '2',
      companySlug: 'shekru',
      scopeKey: 'shekru:2',
      onEvent: (evt) => received.push(evt),
    });

    mock.emit('chat:new_message', makeCallEvent(), { userId: '99', scopeKey: 'shekru:99', socketGeneration: 1 });
    mock.emit('chat:notification', makePersonalNotification(), { userId: '2', scopeKey: 'other:2', socketGeneration: 1 });
    assert.equal(received.length, 0);
    unsub();
  });

  // L. Delayed REST response after live socket insertion
  await run('L. delayed REST response keeps newer socket call log and personalized metadata', async () => {
    const nowMs = Date.parse('2026-12-30T12:50:05+05:30');
    const restDeferred = createDeferred<ChatMessage[]>();
    const oldRest = [makeTextMsg('m-1', 'grp-c', '2026-12-30T12:10:00+05:30', 'Earlier msg')];

    const liveSocketMsg = normalizeChatMessageRecord(
      makeCallEvent({ participant_status: 'missed', duration_seconds: 245 }),
      'grp-c',
      '2',
    );
    const localAfterSocket = mergeOrDeduplicateMessages(oldRest, liveSocketMsg);

    restDeferred.resolve(oldRest);
    const serverMessages = await restDeferred.promise;

    const reconciled = reconcileLoadedMessagesWithLocal({
      existingMessages: localAfterSocket,
      serverMessages,
      chatId: 'grp-c',
      chatType: 'group',
      scopeKey: 'shekru:2',
      nowMs,
    });
    assert.equal(reconciled.length, 2);
    assert.equal(reconciled[1].id, 'call-event-30');
    assert.equal(reconciled[1].callLog?.outcome, 'missed');
    assert.equal(reconciled[1].callLog?.durationSeconds, null);

    // Stronger personalized local record survives weaker REST record for same ID
    const weakerRest = normalizeChatMessageRecord(makeCallEvent({ participant_status: null }), 'grp-c', '2');
    const reconciledSameId = reconcileLoadedMessagesWithLocal({
      existingMessages: [liveSocketMsg],
      serverMessages: [weakerRest],
      chatId: 'grp-c',
      chatType: 'group',
      scopeKey: 'shekru:2',
      nowMs,
    });
    assert.equal(reconciledSameId.length, 1);
    assert.equal(reconciledSameId[0].callLog?.outcome, 'missed');
    assert.equal(reconciledSameId[0].callLog?.durationSeconds, null);
  });

  // M. Production chat-switch / scope / generation guard via shouldApplyLoadedMessagesResponse
  await run('M. shouldApplyLoadedMessagesResponse rejects chat switch, type change, stale gen, scope change, and logout', async () => {
    const deferredA = createDeferred<ChatMessage[]>();
    let currentState = {
      requestGen: 1,
      scopeKey: 'shekru:2',
      scopeGen: 1,
      activeChat: { id: 'chat-a', type: 'individual' as 'individual' | 'group' },
    };
    let applied: ChatMessage[] = [];

    const validResult = shouldApplyLoadedMessagesResponse({
      expectedRequestGen: 1,
      currentRequestGen: currentState.requestGen,
      expectedScopeKey: 'shekru:2',
      currentScopeKey: currentState.scopeKey,
      expectedScopeGen: 1,
      currentScopeGen: currentState.scopeGen,
      expectedChatId: 'chat-a',
      expectedChatType: 'individual',
      activeChat: currentState.activeChat,
    });
    assert.equal(validResult, true);

    const loadA = deferredA.promise.then((msgs) => {
      if (
        !shouldApplyLoadedMessagesResponse({
          expectedRequestGen: 1,
          currentRequestGen: currentState.requestGen,
          expectedScopeKey: 'shekru:2',
          currentScopeKey: currentState.scopeKey,
          expectedScopeGen: 1,
          currentScopeGen: currentState.scopeGen,
          expectedChatId: 'chat-a',
          expectedChatType: 'individual',
          activeChat: currentState.activeChat,
        })
      ) {
        return;
      }
      applied = msgs;
    });

    // Switch chat before deferred resolves
    currentState = { ...currentState, activeChat: { id: 'chat-b', type: 'individual' } };
    deferredA.resolve([makeTextMsg('m-a', 'chat-a', '2026-12-30T12:40:00+05:30')]);
    await loadA;
    assert.equal(applied.length, 0);

    // Same chat ID, different chat type rejected
    assert.equal(
      shouldApplyLoadedMessagesResponse({
        expectedRequestGen: 1,
        currentRequestGen: 1,
        expectedScopeKey: 'shekru:2',
        currentScopeKey: 'shekru:2',
        expectedScopeGen: 1,
        currentScopeGen: 1,
        expectedChatId: 'shared-id',
        expectedChatType: 'individual',
        activeChat: { id: 'shared-id', type: 'group' },
      }),
      false,
    );

    // Stale request generation rejected
    assert.equal(
      shouldApplyLoadedMessagesResponse({
        expectedRequestGen: 1,
        currentRequestGen: 2,
        expectedScopeKey: 'shekru:2',
        currentScopeKey: 'shekru:2',
        expectedScopeGen: 1,
        currentScopeGen: 1,
        expectedChatId: 'chat-a',
        expectedChatType: 'individual',
        activeChat: { id: 'chat-a', type: 'individual' },
      }),
      false,
    );

    // Logout / scope generation increment / remount rejected
    assert.equal(
      shouldApplyLoadedMessagesResponse({
        expectedRequestGen: 1,
        currentRequestGen: 1,
        expectedScopeKey: 'shekru:2',
        currentScopeKey: 'shekru:2',
        expectedScopeGen: 1,
        currentScopeGen: 2,
        expectedChatId: 'chat-a',
        expectedChatType: 'individual',
        activeChat: { id: 'chat-a', type: 'individual' },
      }),
      false,
    );
    assert.equal(
      shouldApplyLoadedMessagesResponse({
        expectedRequestGen: 1,
        currentRequestGen: 1,
        expectedScopeKey: 'shekru:2',
        currentScopeKey: 'other:2',
        expectedScopeGen: 1,
        currentScopeGen: 1,
        expectedChatId: 'chat-a',
        expectedChatType: 'individual',
        activeChat: { id: 'chat-a', type: 'individual' },
      }),
      false,
    );
  });

  // N. Deleted message race
  await run('N. deleted message tombstone prevents stale REST resurrection and replay alerts', () => {
    const deleted = new BoundedChatKeyCache();
    const seen = new BoundedChatKeyCache();
    const msgKey = buildScopedChatMessageKey('shekru:2', 'grp-c', 'call-event-30', 'group');
    deleted.add(msgKey);

    const serverMsg = normalizeChatMessageRecord(makeCallEvent(), 'grp-c', '2');
    const reconciled = reconcileLoadedMessagesWithLocal({
      existingMessages: [serverMsg],
      serverMessages: [serverMsg],
      chatId: 'grp-c',
      chatType: 'group',
      scopeKey: 'shekru:2',
      nowMs: Date.parse('2026-12-30T12:50:05+05:30'),
      recentlyDeletedCache: deleted,
    });
    assert.equal(reconciled.length, 0);

    const d = evaluateIncomingChatNotificationDecision({
      scopeKey: 'shekru:2',
      chatId: 'grp-c',
      chatType: 'group',
      msg: serverMsg,
      currentUserId: '2',
      isSameChatFocused: false,
      notificationsEnabled: true,
      isRingingActive: false,
      seenCache: seen,
      recentlyDeletedCache: deleted,
    });
    assert.equal(d.shouldNotify, false);
    assert.equal(d.suppressedReason, 'deleted');
  });

  // O. Positive duration and summaryText enrichment
  await run('O. left outcome without duration gains 245s AND updates stale summaryText', () => {
    const leftNoDur = normalizeChatMessageRecord(
      makeCallEvent({ participant_status: 'left', duration_seconds: null, content: 'Group Video Call Ended' }),
      'grp-c',
      '2',
    );
    const sharedWithDur = normalizeChatMessageRecord(makeCallEvent({ duration_seconds: 245 }), 'grp-c', '2');
    const merged = mergeOrDeduplicateMessages([leftNoDur], sharedWithDur);
    assert.equal(merged[0].callLog?.participantStatus, 'left');
    assert.equal(merged[0].callLog?.durationSeconds, 245);
    assert.ok(merged[0].callLog?.summaryText?.includes('04:05'));
  });

  // P. Missed/rejected summary protection
  await run('P. missed and rejected personalized summaries never absorb shared completed duration', () => {
    const missed = normalizeChatMessageRecord(
      makeCallEvent({ participant_status: 'missed', duration_seconds: 245 }),
      'grp-c',
      '2',
    );
    const shared = normalizeChatMessageRecord(makeCallEvent({ duration_seconds: 245 }), 'grp-c', '2');
    const merged = mergeOrDeduplicateMessages([missed], shared);
    assert.equal(merged[0].callLog?.outcome, 'missed');
    assert.equal(merged[0].callLog?.durationSeconds, null);
    assert.equal(merged[0].callLog?.summaryText, 'Missed Group Video Call');
    assert.ok(!merged[0].callLog?.summaryText?.includes('04:05'));
  });

  // Q. Cross-chat and chat-type isolation
  await run('Q. dedup keys isolate identical IDs across private/group, chats, companies, and users', () => {
    const kPriv = buildScopedChatMessageKey('shekru:2', 'shared-1', 'call-event-7', 'individual');
    const kGrp = buildScopedChatMessageKey('shekru:2', 'shared-1', 'call-event-7', 'group');
    const kOtherCo = buildScopedChatMessageKey('acme:2', 'shared-1', 'call-event-7', 'group');
    const kOtherUser = buildScopedChatMessageKey('shekru:9', 'shared-1', 'call-event-7', 'group');
    assert.equal(new Set([kPriv, kGrp, kOtherCo, kOtherUser]).size, 4);
  });

  // R. Logout and company-switch cleanup preserves unrelated socket listeners
  await run('R. unsubscribe removes only chat listeners and leaves unrelated app listeners intact', () => {
    const mock = makeMockTransport();
    const unrelated = () => {};
    mock.transport.subscribeEvent('chat:new_message', unrelated);

    const svc = new ChatRealtimeService(mock.transport);
    const unsub = svc.subscribeScoped({
      userId: '2',
      companySlug: 'shekru',
      scopeKey: 'shekru:2',
      onEvent: () => {},
    });
    assert.equal(mock.listenerCount('chat:new_message'), 2);
    unsub();
    assert.equal(mock.listenerCount('chat:new_message'), 1);
  });

  // S. Production SilentRefreshFlightCoordinator coalescing with deferred Promises
  await run('S. SilentRefreshFlightCoordinator coalesces concurrent refreshes, retries after reject, and isolates scopes', async () => {
    const coordinator = new SilentRefreshFlightCoordinator();
    let apiCalls = 0;

    // 1. Three concurrent silent refreshes share a single flight
    const d1 = createDeferred<void>();
    const p1 = coordinator.run('shekru:2', true, () => {
      apiCalls += 1;
      return d1.promise;
    });
    const p2 = coordinator.run('shekru:2', true, () => {
      apiCalls += 1;
      return Promise.resolve();
    });
    const p3 = coordinator.run('shekru:2', true, () => {
      apiCalls += 1;
      return Promise.resolve();
    });
    assert.equal(apiCalls, 1);
    d1.resolve();
    await Promise.all([p1, p2, p3]);
    assert.equal(coordinator.getActive('shekru:2'), null);

    // 2. Rejection clears flight and allows retry
    const d2 = createDeferred<void>();
    const failing = coordinator.run('shekru:2', true, () => {
      apiCalls += 1;
      return d2.promise;
    });
    d2.reject(new Error('network blip'));
    await assert.rejects(() => failing, /network blip/);
    assert.equal(coordinator.getActive('shekru:2'), null);

    const d3 = createDeferred<void>();
    const retry = coordinator.run('shekru:2', true, () => {
      apiCalls += 1;
      return d3.promise;
    });
    assert.equal(apiCalls, 3);
    d3.resolve();
    await retry;

    // 3. Stale completion after scope reset cannot clear a newer flight
    const dOld = createDeferred<void>();
    const oldFlight = coordinator.run('shekru:2', true, () => dOld.promise);
    coordinator.reset();
    const dNew = createDeferred<void>();
    const newFlight = coordinator.run('other:9', true, () => dNew.promise);
    dOld.resolve();
    await oldFlight;
    assert.ok(coordinator.getActive('other:9') === newFlight);
    dNew.resolve();
    await newFlight;
    assert.equal(coordinator.getActive('other:9'), null);
  });

  // U. Deleted sidebar preview suppression & non-mutating hasReadOnly cache lookup
  await run('U. suppresses deleted lastMessage in REST chat merge and keeps hasReadOnly non-mutating', () => {
    const deleted = new BoundedChatKeyCache({ ttlMs: 1_000 });
    const nowMs = 10_000;
    const key = buildScopedChatMessageKey('shekru:2', 'grp-c', 'call-event-30', 'group');
    deleted.add(key, nowMs);

    const serverMsg = normalizeChatMessageRecord(makeCallEvent(), 'grp-c', '2');
    const fetchedChat = makeChat({ id: 'grp-c', type: 'group', lastMessage: serverMsg });
    const merged = mergeChatsPreservingFreshState([fetchedChat], [fetchedChat], {
      recentlyDeletedChatMsgs: deleted,
      scopeKey: 'shekru:2',
      nowMs: nowMs + 500,
    });
    assert.equal(merged[0].lastMessage, undefined);

    // Same ID in different chat type is NOT suppressed
    assert.equal(
      hasScopedChatMessageKey(deleted, 'shekru:2', 'grp-c', 'call-event-30', 'individual', nowMs + 500),
      false,
    );

    // hasReadOnly returns false after TTL without mutating internal map size
    assert.equal(deleted.size(), 1);
    assert.equal(deleted.hasReadOnly(key, nowMs + 5_000), false);
    assert.equal(deleted.size(), 1);
  });

  // T. Ordinary employee message preservation
  await run('T. ordinary employee messages containing call-like strings remain editable text', () => {
    const samples = [
      'Call Ended',
      'Video call ended • 02:15',
      'Missed Audio Call',
      'call-event-42',
      '{"call_id": 42, "call_type": "video"}',
    ];
    for (let i = 0; i < samples.length; i += 1) {
      const msg = normalizeChatMessageRecord(
        {
          id: `550e8400-e29b-41d4-a716-44665544000${i}`,
          chat_id: '1_2',
          sender_id: 2,
          message_type: 'text',
          content: samples[i],
          timestamp_ist: '2026-12-30T12:50:00+05:30',
        },
        '1_2',
        '2',
      );
      assert.equal(msg.messageType, 'text');
      assert.equal(msg.callLog, undefined);
      assert.equal(
        canEditChatMessage(msg, {
          currentUserId: '2',
          nowMs: Date.parse('2026-12-30T12:50:30+05:30'),
        }).allowed,
        true,
      );
    }
  });

  console.log(`\nPhase 8G.2D.3 tests completed: ${passed} passed, 0 failed.`);
}

main().catch((err) => {
  console.error('Phase 8G.2D.3 test failure:', err);
  process.exit(1);
});
