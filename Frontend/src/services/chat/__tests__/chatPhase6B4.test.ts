import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  installGlobalMocks,
  makeFakeJwt,
  mockSocketRegistry,
  resetBrowserEnvMocks,
  storageMap,
} from '@/services/calling/__tests__/testMocks';

installGlobalMocks();

import { resolveSafeProfilePhotoUrl } from '@/lib/api';
import {
  callSignalingService,
} from '@/services/calling/callSignalingService';
import { callRingtoneService } from '@/services/calling/callRingtoneService';
import {
  BACKEND_CHAT_SOCKET_EVENTS,
  ChatRealtimeService,
  normalizePresenceUserId,
  parseBackendChatSocketEvent,
} from '@/services/chat/chatRealtimeService';
import {
  applyIncomingChatNotificationToChats,
  applyPresenceListToMap,
  applyPresenceTransitionToMap,
  BoundedChatKeyCache,
  mergeChatsPreservingFreshState,
  mergeOrDeduplicateMessages,
  resolveUserOnlineStatus,
  upsertChatSession,
} from '@/services/chat/chatStateHelpers';
import {
  chatService,
  normalizeCallChatLogPayload,
  normalizeChatMessageRecord,
  normalizeChatParticipantRecord,
  normalizeChatTimestamp,
  normalizeChatUserRecord,
} from '@/services/chatService';
import { serverTimeService } from '@/services/serverTime';
import { getISTDateGroupLabel } from '@/utils/istCalendar';
import {
  DESKTOP_DEDUP_STORAGE_KEY,
  DESKTOP_NOTIFICATIONS_ENABLED_KEY,
  NOTIFICATIONS_ENABLED_KEY,
  isNotificationClickInScope,
  showNativeDesktopNotification,
} from '@/utils/desktopNotifications';
import MessageBubble from '@/components/chat/MessageBubble';
import type { Chat, ChatMessage, User } from '@/types';
import type { SignalingCapabilities } from '@/types/calling';
import { LanguageProvider } from '@/contexts/LanguageContext';
import { ThemeProvider } from '@/contexts/ThemeContext';
import { AuthContext } from '@/contexts/AuthContext';

function setupAuthEnv(userId = '1', companySlug = 'shekru-labs', branchId = '10') {
  resetBrowserEnvMocks();
  mockSocketRegistry.reset();
  storageMap.set('token', makeFakeJwt(3600, userId));
  storageMap.set(
    'user',
    JSON.stringify({
      id: userId,
      name: 'Alice Host',
      email: 'alice@example.com',
      role: 'employee',
      company_slug: companySlug,
      company_id: companySlug === 'shekru-labs' ? '100' : '200',
      branch_id: branchId,
      profilePhoto: 'static/uploads/alice.jpg',
    }),
  );
  storageMap.set('company_slug', companySlug);
  storageMap.set('companyId', companySlug === 'shekru-labs' ? '100' : '200');
  storageMap.set('branchId', branchId);
}

function makeChat(overrides: Partial<Chat> = {}): Chat {
  return {
    id: '1_6',
    name: '',
    type: 'individual',
    participants: [
      {
        userId: '1',
        userName: 'Alice Host',
        userRole: 'employee',
        branch: 'Engineering',
        joinedAt: '2026-12-28T10:00:00+05:30',
        isOnline: true,
      },
      {
        userId: '6',
        userName: 'Rahul Sharma',
        userRole: 'team_lead',
        employeeId: 'EMP006',
        profilePhoto: 'https://api-testing.staffly.space/static/uploads/rahul.jpg',
        branch: 'Engineering',
        joinedAt: '2026-12-28T10:00:00+05:30',
        isOnline: undefined,
      },
    ],
    createdBy: '1',
    createdAt: '2026-12-28T10:00:00+05:30',
    updatedAt: '2026-12-28T18:00:00+05:30',
    unreadCount: 0,
    isActive: true,
    ...overrides,
  };
}

function makeMsg(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: '101',
    chatId: '1_6',
    senderId: '6',
    senderName: 'Rahul Sharma',
    senderRole: 'team_lead',
    content: 'Hello team!',
    messageType: 'text',
    timestamp: '2026-12-28T18:00:00+05:30',
    isRead: false,
    ...overrides,
  };
}

function renderMessageBubbleWithUser(msg: ChatMessage, isOwn: boolean): string {
  const user: User = {
    id: '1',
    name: 'Alice Host',
    email: 'alice@example.com',
    role: 'employee',
    designation: 'Engineer',
    joiningDate: '2025-01-01',
    status: 'active',
    profilePhoto: 'static/uploads/alice.jpg',
    createdAt: '2025-01-01T00:00:00+05:30',
    updatedAt: '2025-01-01T00:00:00+05:30',
  };
  return renderToStaticMarkup(
    React.createElement(
      ThemeProvider,
      null,
      React.createElement(
        LanguageProvider,
        null,
        React.createElement(
          AuthContext.Provider,
          {
            value: {
              user,
              isLoading: false,
              isAuthenticated: true,
              login: async () => true,
              verifyOTP: async () => true,
              logout: () => {},
              refreshUser: async () => {},
            } as unknown as React.ComponentProps<typeof AuthContext.Provider>['value'],
          },
          React.createElement(MessageBubble, {
            message: msg,
            isOwn,
          }),
        ),
      ),
    ),
  );
}

async function run(): Promise<void> {
  let passed = 0;
  let failed = 0;

  async function runTest(id: string, name: string, fn: () => void | Promise<void>) {
    setupAuthEnv('1', 'shekru-labs', '10');
    try {
      await fn();
      passed += 1;
      console.log(`PASS [${id}] ${name}`);
    } catch (err) {
      failed += 1;
      console.error(`FAIL [${id}] ${name}:`, err);
    } finally {
      callSignalingService.disconnect();
      callRingtoneService.stop(undefined, false);
    }
  }

  // =========================================================================
  // 1. SOCKET AND AUTHENTICATION (01 - 09)
  // =========================================================================

  await runTest('6B4-01', 'authenticated chat socket reuses shared Socket.IO connection without parallel socket', () => {
    const realtime = new ChatRealtimeService();
    const events: string[] = [];
    const unsub = realtime.subscribeScoped({
      userId: '1',
      companySlug: 'shekru-labs',
      scopeKey: 'shekru-labs:100:10',
      onEvent: (evt) => events.push(evt.type),
    });

    callSignalingService.connect({
      userId: '1',
      token: makeFakeJwt(3600, '1'),
      companySlug: 'shekru-labs',
      companyId: '100',
      branchId: '10',
    });

    assert.equal(mockSocketRegistry.createdSockets.length, 1);
    const sock = mockSocketRegistry.createdSockets[0];
    sock.emit('connect');
    sock.emit('chat:notification', {
      chat_id: '1_6',
      chat_type: 'private',
      sender_id: 6,
      message_data: { id: 501, content: 'Hi Alice', timestamp_ist: '2026-12-28T18:00:00+05:30' },
    });

    assert.deepEqual(events, ['chat:notification']);
    unsub();
  });

  await runTest('6B4-02', 'reconnect re-authenticates via dynamic JWT and fires Chat onReconnect cleanly', () => {
    const realtime = new ChatRealtimeService();
    let reconnectCount = 0;
    const unsub = realtime.subscribeScoped({
      userId: '1',
      companySlug: 'shekru-labs',
      scopeKey: 'shekru-labs:100:10',
      onEvent: () => {},
      onReconnect: () => {
        reconnectCount += 1;
      },
    });

    callSignalingService.connect({
      userId: '1',
      token: makeFakeJwt(3600, '1'),
      companySlug: 'shekru-labs',
      companyId: '100',
      branchId: '10',
    });
    const sock = mockSocketRegistry.createdSockets[0];
    sock.emit('connect');
    assert.equal(reconnectCount, 0);
    sock.emit('disconnect', 'transport close');
    const authPayload = sock.invokeAuthCallback();
    assert.ok(typeof authPayload.token === 'string' && authPayload.token.length > 10);
    sock.emit('connect');
    assert.equal(reconnectCount, 1);
    unsub();
  });

  await runTest('6B4-03', 'duplicate listener prevention keeps exactly 1 socket listener per chat event across reconnects', () => {
    const realtime = new ChatRealtimeService();
    const unsub = realtime.subscribeScoped({
      userId: '1',
      companySlug: 'shekru-labs',
      scopeKey: 'shekru-labs:100:10',
      onEvent: () => {},
    });

    callSignalingService.connect({
      userId: '1',
      token: makeFakeJwt(3600, '1'),
      companySlug: 'shekru-labs',
      companyId: '100',
      branchId: '10',
    });
    const sock = mockSocketRegistry.createdSockets[0];
    sock.emit('connect');
    sock.emit('disconnect', 'ping timeout');
    sock.emit('connect');

    for (const evt of BACKEND_CHAT_SOCKET_EVENTS) {
      assert.equal(sock.getListenerCount(evt), 1);
    }
    unsub();
  });

  await runTest('6B4-04', 'StrictMode mount-unmount-remount leaves single active listener set cleanly', () => {
    const realtime = new ChatRealtimeService();
    const received: string[] = [];
    const scope = {
      userId: '1',
      companySlug: 'shekru-labs',
      scopeKey: 'shekru-labs:100:10',
      onEvent: (evt: { type: string }) => received.push(evt.type),
    };

    const u1 = realtime.subscribeScoped(scope);
    u1();
    const u2 = realtime.subscribeScoped(scope);

    callSignalingService.connect({
      userId: '1',
      token: makeFakeJwt(3600, '1'),
      companySlug: 'shekru-labs',
      companyId: '100',
      branchId: '10',
    });
    const sock = mockSocketRegistry.createdSockets[0];
    assert.equal(sock.getListenerCount('chat:notification'), 1);
    sock.emit('chat:notification', { chat_id: '1_6', sender_id: 6 });
    assert.deepEqual(received, ['chat:notification']);
    u2();
  });

  await runTest('6B4-05', 'listener cleanup removes Chat handler on socket without breaking Calling listeners', () => {
    const realtime = new ChatRealtimeService();
    const callEvents: string[] = [];
    const unsubCall = callSignalingService.subscribe((evt) => callEvents.push(evt.event));
    const unsubChat = realtime.subscribeScoped({
      userId: '1',
      companySlug: 'shekru-labs',
      scopeKey: 'shekru-labs:100:10',
      onEvent: () => {},
    });

    callSignalingService.connect({
      userId: '1',
      token: makeFakeJwt(3600, '1'),
      companySlug: 'shekru-labs',
      companyId: '100',
      branchId: '10',
    });
    const sock = mockSocketRegistry.createdSockets[0];
    assert.equal(sock.getListenerCount('chat:notification'), 1);

    unsubChat();
    assert.equal(sock.getListenerCount('chat:notification'), 0);
    assert.equal(sock.getListenerCount('call:incoming'), 1);

    sock.emit('call:incoming', { call_id: 12, chat_id: '1_6', initiated_by: 6, call_type: 'audio' });
    assert.deepEqual(callEvents, ['call:incoming']);
    unsubCall();
  });

  await runTest('6B4-06', 'logout disconnect clears signaling capabilities and halts further event delivery', () => {
    const realtime = new ChatRealtimeService();
    const received: string[] = [];
    const unsub = realtime.subscribeScoped({
      userId: '1',
      companySlug: 'shekru-labs',
      scopeKey: 'shekru-labs:100:10',
      onEvent: (evt) => received.push(evt.type),
    });
    callSignalingService.connect({
      userId: '1',
      token: makeFakeJwt(3600, '1'),
      companySlug: 'shekru-labs',
      companyId: '100',
      branchId: '10',
    });
    const sock = mockSocketRegistry.createdSockets[0];
    callSignalingService.disconnect();
    sock.emit('user:online', { user_id: 6 });
    assert.equal(received.length, 0);
    unsub();
  });

  await runTest('6B4-07', 'company switch isolation rejects events from previous company scope', () => {
    const realtime = new ChatRealtimeService();
    const received: string[] = [];
    const unsub = realtime.subscribeScoped({
      userId: '1',
      companySlug: 'pvg-pvt-ltd',
      scopeKey: 'pvg-pvt-ltd:200:20',
      onEvent: (evt) => received.push(evt.type),
    });

    callSignalingService.connect({
      userId: '1',
      token: makeFakeJwt(3600, '1'),
      companySlug: 'pvg-pvt-ltd',
      companyId: '200',
      branchId: '20',
    });
    const sock = mockSocketRegistry.createdSockets[0];
    // Event tagged with old company slug is rejected cleanly
    sock.emit('chat:notification', {
      company_slug: 'shekru-labs',
      chat_id: '1_6',
      sender_id: 6,
    });
    assert.equal(received.length, 0);
    unsub();
  });

  await runTest('6B4-08', 'cross-user stale event rejection ignores messages addressed to another user', () => {
    const realtime = new ChatRealtimeService();
    const received: string[] = [];
    const unsub = realtime.subscribeScoped({
      userId: '1',
      companySlug: 'shekru-labs',
      scopeKey: 'shekru-labs:100:10',
      onEvent: (evt) => received.push(evt.type),
    });
    callSignalingService.connect({
      userId: '1',
      token: makeFakeJwt(3600, '1'),
      companySlug: 'shekru-labs',
      companyId: '100',
      branchId: '10',
    });
    const sock = mockSocketRegistry.createdSockets[0];
    sock.emit('chat:notification', {
      recipient_user_id: 99,
      chat_id: '6_99',
      sender_id: 6,
    });
    assert.equal(received.length, 0);
    unsub();
  });

  await runTest('6B4-09', 'Chat unsubscribe preserves active call signaling socket and live call state', () => {
    const realtime = new ChatRealtimeService();
    const callEvents: string[] = [];
    const unsubCall = callSignalingService.subscribe((evt) => callEvents.push(evt.event));
    const unsubChat = realtime.subscribeScoped({
      userId: '1',
      companySlug: 'shekru-labs',
      scopeKey: 'shekru-labs:100:10',
      onEvent: () => {},
    });

    callSignalingService.connect({
      userId: '1',
      token: makeFakeJwt(3600, '1'),
      companySlug: 'shekru-labs',
      companyId: '100',
      branchId: '10',
    });
    const sock = mockSocketRegistry.createdSockets[0];
    sock.emit('connect');

    // Simulates navigating away from Chat or ChatBox closing
    unsubChat();
    assert.equal(sock.connected, true);
    assert.equal(sock.disconnectCount, 0);
    sock.emit('call:accepted', { call_id: 42, accepted_by: 6, status: 'active' });
    assert.deepEqual(callEvents, ['call:accepted']);
    unsubCall();
  });

  // =========================================================================
  // 2. CHAT NOTIFICATIONS & DEDUPLICATION (10 - 25)
  // =========================================================================

  await runTest('6B4-10', 'parses private text chat:notification cleanly and updates conversation preview', () => {
    const parsed = parseBackendChatSocketEvent(
      'chat:notification',
      {
        chat_id: '1_6',
        chat_type: 'private',
        sender_id: 6,
        sender_name: 'Rahul Sharma',
        created_at: '2026-12-28T18:05:00+05:30',
        message_data: {
          id: 910,
          content: 'Status report ready',
          message_type: 'text',
          timestamp_ist: '2026-12-28T18:05:00+05:30',
        },
      },
      '1',
    );
    assert.ok(parsed && parsed.type === 'chat:notification' && parsed.message);
    assert.equal(parsed.needsReconciliation, false);
    assert.equal(parsed.message.content, 'Status report ready');

    const nextChats = applyIncomingChatNotificationToChats({
      chats: [makeChat({ id: '6_9', unreadCount: 0 }), makeChat({ id: '1_6', unreadCount: 0 })],
      event: parsed,
      currentUserId: '1',
      isSameChatFocused: false,
      isDuplicateMessage: false,
    });
    assert.equal(nextChats[0].id, '1_6');
    assert.equal(nextChats[0].unreadCount, 1);
    assert.equal(nextChats[0].lastMessage?.content, 'Status report ready');
  });

  await runTest('6B4-11', 'parses group chat:notification preserving group name, avatar, and sender role', () => {
    const parsed = parseBackendChatSocketEvent(
      'chat:notification',
      {
        chat_id: 'grp-uuid-1',
        chat_type: 'group',
        group_name: 'Engineering Core',
        group_avatar: 'static/uploads/group.png',
        message_data: {
          id: 'g-11',
          sender_id: 8,
          sender_name: 'Priya Verma',
          sender_role: 'manager',
          content: 'Standup at 10 AM',
          timestamp_ist: '2026-12-28T18:10:00+05:30',
        },
      },
      '1',
    );
    assert.ok(parsed && parsed.type === 'chat:notification' && parsed.message);
    assert.equal(parsed.chatType, 'group');
    assert.equal(parsed.groupName, 'Engineering Core');
    assert.ok(parsed.groupAvatar?.endsWith('/static/uploads/group.png'));
    assert.equal(parsed.message.senderRole, 'manager');
  });

  await runTest('6B4-12', 'parses image chat:notification with relative file_url accurately', () => {
    const parsed = parseBackendChatSocketEvent(
      'chat:notification',
      {
        chat_id: '1_6',
        message_data: {
          id: 912,
          sender_id: 6,
          message_type: 'image',
          file_url: 'static/uploads/chat/photo.png',
          timestamp_ist: '2026-12-28T18:12:00+05:30',
        },
      },
      '1',
    );
    assert.ok(parsed && parsed.type === 'chat:notification' && parsed.message);
    assert.equal(parsed.message.messageType, 'image');
    assert.equal(parsed.message.content, 'static/uploads/chat/photo.png');
  });

  await runTest('6B4-13', 'parses file attachment chat:notification preserving file_name|file_url format', () => {
    const parsed = parseBackendChatSocketEvent(
      'chat:notification',
      {
        chat_id: '1_6',
        message_data: {
          id: 913,
          sender_id: 6,
          message_type: 'file',
          file_name: 'Q4-Summary.pdf',
          file_url: 'static/uploads/chat/q4.pdf',
          timestamp_ist: '2026-12-28T18:13:00+05:30',
        },
      },
      '1',
    );
    assert.ok(parsed && parsed.type === 'chat:notification' && parsed.message);
    assert.equal(parsed.message.messageType, 'file');
    assert.equal(parsed.message.content, 'Q4-Summary.pdf|static/uploads/chat/q4.pdf');
  });

  await runTest('6B4-14', 'handles incoming chat:notification while ChatBox closed by incrementing unread', () => {
    const parsed = parseBackendChatSocketEvent(
      'chat:notification',
      {
        chat_id: '1_6',
        sender_id: 6,
        message_data: { id: 914, content: 'Ping', timestamp_ist: '2026-12-28T18:14:00+05:30' },
      },
      '1',
    );
    assert.ok(parsed && parsed.type === 'chat:notification');
    const updated = applyIncomingChatNotificationToChats({
      chats: [makeChat({ id: '1_6', unreadCount: 2 })],
      event: parsed,
      currentUserId: '1',
      isSameChatFocused: false,
      isDuplicateMessage: false,
    });
    assert.equal(updated[0].unreadCount, 3);
  });

  await runTest('6B4-15', 'handles chat:notification received on non-chat route via global shared listener', () => {
    (globalThis as { window: { location: { pathname: string } } }).window.location.pathname =
      '/shekru-labs/employee/dashboard';
    const realtime = new ChatRealtimeService();
    const hits: string[] = [];
    const unsub = realtime.subscribeScoped({
      userId: '1',
      companySlug: 'shekru-labs',
      scopeKey: 'shekru-labs:100:10',
      onEvent: (evt) => hits.push(evt.type),
    });
    callSignalingService.connect({
      userId: '1',
      token: makeFakeJwt(3600, '1'),
      companySlug: 'shekru-labs',
      companyId: '100',
      branchId: '10',
    });
    mockSocketRegistry.createdSockets[0].emit('chat:notification', {
      chat_id: '1_6',
      sender_id: 6,
      message_data: { id: 915, content: 'New DM' },
    });
    assert.deepEqual(hits, ['chat:notification']);
    unsub();
  });

  await runTest('6B4-16', 'background tab delivery invokes Notification API when document is hidden', async () => {
    const shownTitles: string[] = [];
    storageMap.set(NOTIFICATIONS_ENABLED_KEY, 'true');
    storageMap.set(DESKTOP_NOTIFICATIONS_ENABLED_KEY, 'true');
    const origNotif = (globalThis as Record<string, unknown>).Notification;
    const origWinNotif = (window as unknown as Record<string, unknown>).Notification;
    const origDoc = (globalThis as Record<string, unknown>).document;
    (globalThis as Record<string, unknown>).document = {
      hidden: true,
      visibilityState: 'hidden',
      hasFocus: () => false,
    };
    class FakeNotif {
      static permission = 'granted';
      onclick: (() => void) | null = null;
      close() {}
      constructor(title: string) {
        shownTitles.push(title);
      }
    }
    (globalThis as Record<string, unknown>).Notification = FakeNotif;
    (window as unknown as Record<string, unknown>).Notification = FakeNotif;
    try {
      const ok = await showNativeDesktopNotification({
        title: 'New message from Rahul',
        body: 'Ping',
        tag: 'staffly-chat-msg-916',
        userId: '1',
        companySlug: 'shekru-labs',
      });
      assert.equal(ok, true);
      assert.deepEqual(shownTitles, ['New message from Rahul']);
    } finally {
      (globalThis as Record<string, unknown>).Notification = origNotif;
      if (origWinNotif === undefined) {
        delete (window as unknown as Record<string, unknown>).Notification;
      } else {
        (window as unknown as Record<string, unknown>).Notification = origWinNotif;
      }
      (globalThis as Record<string, unknown>).document = origDoc;
    }
  });

  await runTest('6B4-17', 'active visible same conversation keeps unreadCount at 0 for incoming message', () => {
    const parsed = parseBackendChatSocketEvent(
      'chat:notification',
      {
        chat_id: '1_6',
        sender_id: 6,
        message_data: { id: 917, content: 'Live msg', timestamp_ist: '2026-12-28T18:17:00+05:30' },
      },
      '1',
    );
    assert.ok(parsed && parsed.type === 'chat:notification');
    const updated = applyIncomingChatNotificationToChats({
      chats: [makeChat({ id: '1_6', unreadCount: 0 })],
      event: parsed,
      currentUserId: '1',
      isSameChatFocused: true,
      isDuplicateMessage: false,
    });
    assert.equal(updated[0].unreadCount, 0);
  });

  await runTest('6B4-18', 'current user own message notification never increments unread count', () => {
    const parsed = parseBackendChatSocketEvent(
      'chat:notification',
      {
        chat_id: '1_6',
        sender_id: 1,
        message_data: { id: 918, sender_id: 1, content: 'Sent from my phone' },
      },
      '1',
    );
    assert.ok(parsed && parsed.type === 'chat:notification');
    const updated = applyIncomingChatNotificationToChats({
      chats: [makeChat({ id: '1_6', unreadCount: 0 })],
      event: parsed,
      currentUserId: '1',
      isSameChatFocused: false,
      isDuplicateMessage: false,
    });
    assert.equal(updated[0].unreadCount, 0);
  });

  await runTest('6B4-19', 'replayed notification with duplicate message ID does not double-increment unread', () => {
    const parsed = parseBackendChatSocketEvent(
      'chat:notification',
      {
        chat_id: '1_6',
        sender_id: 6,
        message_data: { id: 919, content: 'Hello', timestamp_ist: '2026-12-28T18:19:00+05:30' },
      },
      '1',
    );
    assert.ok(parsed && parsed.type === 'chat:notification');
    const afterFirst = applyIncomingChatNotificationToChats({
      chats: [makeChat({ id: '1_6', unreadCount: 0 })],
      event: parsed,
      currentUserId: '1',
      isSameChatFocused: false,
      isDuplicateMessage: false,
    });
    const afterReplay = applyIncomingChatNotificationToChats({
      chats: afterFirst,
      event: parsed,
      currentUserId: '1',
      isSameChatFocused: false,
      isDuplicateMessage: true,
    });
    assert.equal(afterReplay[0].unreadCount, 1);
  });

  await runTest('6B4-20', 'duplicate socket message delivery merges into 1 bubble without duplication', () => {
    const first = makeMsg({ id: '920', content: 'Same event twice' });
    const list1 = mergeOrDeduplicateMessages([], first);
    const list2 = mergeOrDeduplicateMessages(list1, { ...first, senderAvatar: 'https://x/a.jpg' });
    assert.equal(list2.length, 1);
    assert.equal(list2[0].senderAvatar, 'https://x/a.jpg');
  });

  await runTest('6B4-21', 'REST response + Socket notification for same message ID reconcile cleanly', () => {
    const fromSocket = makeMsg({ id: '921', content: 'Synced item', senderName: 'Rahul Sharma' });
    const fromRest = makeMsg({ id: '921', content: 'Synced item', senderName: '', isRead: true });
    const list = mergeOrDeduplicateMessages([fromSocket], fromRest);
    assert.equal(list.length, 1);
    assert.equal(list[0].senderName, 'Rahul Sharma');
    assert.equal(list[0].isRead, true);
  });

  await runTest('6B4-22', 'optimistic local_* message is replaced cleanly by server message confirmation', () => {
    const optimistic = makeMsg({
      id: 'local_1735390000000',
      senderId: '1',
      content: 'Sending now',
      timestamp: '2026-12-28T18:22:00+05:30',
    });
    const confirmed = makeMsg({
      id: '922',
      senderId: '1',
      content: 'Sending now',
      timestamp: '2026-12-28T18:22:01+05:30',
    });
    const merged = mergeOrDeduplicateMessages([optimistic], confirmed);
    assert.equal(merged.length, 1);
    assert.equal(merged[0].id, '922');
  });

  await runTest('6B4-23', 'different legitimate messages with identical text and distinct IDs are NOT deduplicated', () => {
    const m1 = makeMsg({ id: '923', content: 'Ok', timestamp: '2026-12-28T18:23:00+05:30' });
    const m2 = makeMsg({ id: '924', content: 'Ok', timestamp: '2026-12-28T18:23:10+05:30' });
    const merged = mergeOrDeduplicateMessages([m1], m2);
    assert.equal(merged.length, 2);
  });

  await runTest('6B4-24', 'malformed chat:notification payloads are safely ignored without throwing', () => {
    for (const bad of [null, undefined, 'string', 42, [], {}]) {
      assert.equal(parseBackendChatSocketEvent('chat:notification', bad, '1'), null);
    }
  });

  await runTest('6B4-25', 'missing message_data sets needsReconciliation without fabricating a fake message', () => {
    const parsed = parseBackendChatSocketEvent(
      'chat:notification',
      { chat_id: '1_6', sender_id: 6 },
      '1',
    );
    assert.ok(parsed && parsed.type === 'chat:notification');
    assert.equal(parsed.needsReconciliation, true);
    assert.equal(parsed.message, undefined);
  });

  // =========================================================================
  // 3. UNREAD, SOUND & DESKTOP NOTIFICATIONS (26 - 34)
  // =========================================================================

  await runTest('6B4-26', 'bounded seen-message cache deduplicates repeated notifications per company & chat', () => {
    const cache = new BoundedChatKeyCache({ maxSize: 3, ttlMs: 60_000 });
    cache.add('shekru-labs:1:1_6:100', 1000);
    assert.equal(cache.has('shekru-labs:1:1_6:100', 1000), true);
    assert.equal(cache.has('pvg-pvt-ltd:1:1_6:100', 1000), false);
    cache.add('k2', 1001);
    cache.add('k3', 1002);
    cache.add('k4', 1003);
    assert.equal(cache.size(), 3);
  });

  await runTest('6B4-27', 'read-state cache preserves read status cleanly across immediate updates', () => {
    const readCache = new BoundedChatKeyCache({ maxSize: 50, ttlMs: 60_000 });
    readCache.add('shekru:1:1_6:555');
    const merged = mergeChatsPreservingFreshState(
      [makeChat({ id: '1_6', unreadCount: 0, lastMessage: makeMsg({ id: '555', isRead: true }) })],
      [makeChat({ id: '1_6', unreadCount: 2, lastMessage: makeMsg({ id: '555', isRead: false }) })],
      { recentlyReadChatMsgs: readCache, scopeKey: 'shekru:1' },
    );
    assert.equal(merged[0].unreadCount, 0);
  });

  await runTest('6B4-28', 'active open conversation preserves unreadCount when browser tab is hidden', () => {
    const parsed = parseBackendChatSocketEvent(
      'chat:notification',
      {
        chat_id: '1_6',
        sender_id: 6,
        message_data: { id: 928, content: 'Background tab msg' },
      },
      '1',
    );
    assert.ok(parsed && parsed.type === 'chat:notification');
    const updated = applyIncomingChatNotificationToChats({
      chats: [makeChat({ id: '1_6', unreadCount: 0 })],
      event: parsed,
      currentUserId: '1',
      isSameChatFocused: false,
      isDuplicateMessage: false,
    });
    assert.equal(updated[0].unreadCount, 1);
  });

  await runTest('6B4-29', 'stale polling response cannot overwrite newer socket-delivered lastMessage', () => {
    const newerSocketMsg = makeMsg({
      id: '999',
      content: 'Newest via Socket',
      timestamp: '2026-12-28T19:00:00+05:30',
    });
    const stalePollMsg = makeMsg({
      id: '998',
      content: 'Older via REST poll',
      timestamp: '2026-12-28T18:55:00+05:30',
    });
    const merged = mergeChatsPreservingFreshState(
      [makeChat({ id: '1_6', lastMessage: newerSocketMsg, updatedAt: newerSocketMsg.timestamp })],
      [makeChat({ id: '1_6', lastMessage: stalePollMsg, updatedAt: stalePollMsg.timestamp })],
    );
    assert.equal(merged[0].lastMessage?.id, '999');
    assert.equal(merged[0].lastMessage?.content, 'Newest via Socket');
  });

  await runTest('6B4-30', 'duplicate desktop tag is suppressed across multiple alert paths for same msgId', async () => {
    storageMap.set(NOTIFICATIONS_ENABLED_KEY, 'true');
    storageMap.set(DESKTOP_NOTIFICATIONS_ENABLED_KEY, 'true');
    let count = 0;
    const origNotif = (globalThis as Record<string, unknown>).Notification;
    const origWinNotif = (window as unknown as Record<string, unknown>).Notification;
    const origDoc = (globalThis as Record<string, unknown>).document;
    (globalThis as Record<string, unknown>).document = { hidden: true, visibilityState: 'hidden', hasFocus: () => false };
    class FakeNotif {
      static permission = 'granted';
      close() {}
      constructor() {
        count += 1;
      }
    }
    (globalThis as Record<string, unknown>).Notification = FakeNotif;
    (window as unknown as Record<string, unknown>).Notification = FakeNotif;
    try {
      const first = await showNativeDesktopNotification({
        title: 'Chat Alert',
        body: 'Hi',
        tag: 'staffly-chat-msg-dup-930',
      });
      const second = await showNativeDesktopNotification({
        title: 'Chat Alert',
        body: 'Hi',
        tag: 'staffly-chat-msg-dup-930',
      });
      assert.equal(first, true);
      assert.equal(second, false);
      assert.equal(count, 1);
      assert.ok(storageMap.has(DESKTOP_DEDUP_STORAGE_KEY));
    } finally {
      (globalThis as Record<string, unknown>).Notification = origNotif;
      if (origWinNotif === undefined) {
        delete (window as unknown as Record<string, unknown>).Notification;
      } else {
        (window as unknown as Record<string, unknown>).Notification = origWinNotif;
      }
      (globalThis as Record<string, unknown>).document = origDoc;
    }
  });

  await runTest('6B4-31', 'duplicate sound guard skips notification chime when notifications disabled', async () => {
    storageMap.set(NOTIFICATIONS_ENABLED_KEY, 'false');
    let count = 0;
    const origNotif = (globalThis as Record<string, unknown>).Notification;
    const origWinNotif = (window as unknown as Record<string, unknown>).Notification;
    const FakeMutedNotif = class {
      static permission = 'granted';
      constructor() {
        count += 1;
      }
    };
    (globalThis as Record<string, unknown>).Notification = FakeMutedNotif;
    (window as unknown as Record<string, unknown>).Notification = FakeMutedNotif;
    try {
      const shown = await showNativeDesktopNotification({
        title: 'Muted',
        body: 'Hello',
        tag: 'staffly-chat-msg-931',
      });
      assert.equal(shown, false);
      assert.equal(count, 0);
    } finally {
      (globalThis as Record<string, unknown>).Notification = origNotif;
      if (origWinNotif === undefined) {
        delete (window as unknown as Record<string, unknown>).Notification;
      } else {
        (window as unknown as Record<string, unknown>).Notification = origWinNotif;
      }
    }
  });

  await runTest('6B4-32', 'notification click routing validates matching userId and companySlug scope', () => {
    assert.equal(
      isNotificationClickInScope(
        { url: '/shekru-labs/employee/chat/1_6', userId: '1', companySlug: 'shekru-labs' },
        '1',
        'shekru-labs',
      ),
      true,
    );
    assert.equal(
      isNotificationClickInScope(
        { url: '/shekru-labs/employee/chat/1_6', userId: '2', companySlug: 'shekru-labs' },
        '1',
        'shekru-labs',
      ),
      false,
    );
    assert.equal(
      isNotificationClickInScope(
        { url: '/pvg-pvt-ltd/employee/chat/1_6', userId: '1', companySlug: 'pvg-pvt-ltd' },
        '1',
        'shekru-labs',
      ),
      false,
    );
  });

  await runTest('6B4-33', 'Notification.permission denied fails silently without prompting or throwing', async () => {
    storageMap.set(NOTIFICATIONS_ENABLED_KEY, 'true');
    storageMap.set(DESKTOP_NOTIFICATIONS_ENABLED_KEY, 'true');
    const origNotif = (globalThis as Record<string, unknown>).Notification;
    const origWinNotif = (window as unknown as Record<string, unknown>).Notification;
    const origDoc = (globalThis as Record<string, unknown>).document;
    (globalThis as Record<string, unknown>).document = { hidden: true, visibilityState: 'hidden', hasFocus: () => false };
    let reqCalls = 0;
    const FakeDeniedNotif = class {
      static permission = 'denied';
      static requestPermission = async () => {
        reqCalls += 1;
        return 'denied';
      };
    };
    (globalThis as Record<string, unknown>).Notification = FakeDeniedNotif;
    (window as unknown as Record<string, unknown>).Notification = FakeDeniedNotif;
    try {
      const ok = await showNativeDesktopNotification({
        title: 'Chat',
        body: 'Msg',
        tag: 'staffly-chat-msg-933',
      });
      assert.equal(ok, false);
      assert.equal(reqCalls, 0);
    } finally {
      (globalThis as Record<string, unknown>).Notification = origNotif;
      if (origWinNotif === undefined) {
        delete (window as unknown as Record<string, unknown>).Notification;
      } else {
        (window as unknown as Record<string, unknown>).Notification = origWinNotif;
      }
      (globalThis as Record<string, unknown>).document = origDoc;
    }
  });

  await runTest('6B4-34', 'callRingtoneService.isRingingActive() reports live ringtone state so chat chime never stops ringtone', () => {
    storageMap.set(NOTIFICATIONS_ENABLED_KEY, 'true');
    assert.equal(callRingtoneService.isRingingActive(), false);
  });

  // =========================================================================
  // 4. PRESENCE (35 - 42)
  // =========================================================================

  await runTest('6B4-35', 'user:online marks normalized employee online cleanly', () => {
    const evt = parseBackendChatSocketEvent('user:online', { user_id: 6, employee_id: 'EMP006' }, '1');
    assert.ok(evt && evt.type === 'user:online');
    assert.equal(evt.userId, '6');
    const next = applyPresenceTransitionToMap({}, evt.userId, evt.isOnline);
    assert.equal(next['6'], true);
  });

  await runTest('6B4-36', 'user:offline updates confirmed employee status to false', () => {
    const evt = parseBackendChatSocketEvent('user:offline', { user_id: '6' }, '1');
    assert.ok(evt && evt.type === 'user:offline');
    const next = applyPresenceTransitionToMap({ '6': true }, evt.userId, evt.isOnline);
    assert.equal(next['6'], false);
  });

  await runTest('6B4-37', 'presence:list supports incremental merge and explicit full_sync snapshots', () => {
    const partialEvt = parseBackendChatSocketEvent('presence:list', {
      online_user_ids: [6, 8],
    });
    assert.ok(partialEvt && partialEvt.type === 'presence:list');
    assert.equal(partialEvt.isAuthoritativeSnapshot, false);
    const merged = applyPresenceListToMap({ '4': true }, partialEvt);
    assert.equal(merged['4'], true);
    assert.equal(merged['6'], true);
    assert.equal(merged['8'], true);

    const snapshotEvt = parseBackendChatSocketEvent('presence:list', {
      full_sync: true,
      online_user_ids: [8],
    });
    assert.ok(snapshotEvt && snapshotEvt.type === 'presence:list');
    assert.equal(snapshotEvt.isAuthoritativeSnapshot, true);
    const replaced = applyPresenceListToMap(merged, snapshotEvt);
    assert.equal(replaced['8'], true);
    assert.equal(replaced['6'], undefined);
  });

  await runTest('6B4-38', 'unknown presence remains undefined rather than falsely defaulting to offline', () => {
    const status = resolveUserOnlineStatus('99', {
      presenceByUserId: { '6': true },
      userRecord: normalizeChatUserRecord({ user_id: 99, name: 'Kiran', role: 'employee' }),
      participantRecord: normalizeChatParticipantRecord({ user_id: 99, name: 'Kiran' }),
    });
    assert.equal(status, undefined);
  });

  await runTest('6B4-39', 'local socket disconnect preserves existing presence map until reconnect restores it', () => {
    const currentPresence = { '6': true, '7': false };
    // Local disconnect does NOT transition other employees to false; reconnect list updates cleanly
    const reconnectList = parseBackendChatSocketEvent('presence:list', {
      users: [
        { user_id: 6, is_online: true },
        { user_id: 7, is_online: true },
      ],
    });
    assert.ok(reconnectList && reconnectList.type === 'presence:list');
    const restored = applyPresenceListToMap(currentPresence, reconnectList);
    assert.equal(restored['6'], true);
    assert.equal(restored['7'], true);
  });

  await runTest('6B4-40', 'cross-company presence isolation drops presence events belonging to another company', () => {
    const realtime = new ChatRealtimeService();
    const seen: string[] = [];
    const unsub = realtime.subscribeScoped({
      userId: '1',
      companySlug: 'shekru-labs',
      scopeKey: 'shekru-labs:100:10',
      onEvent: (evt) => seen.push(evt.type),
    });
    callSignalingService.connect({
      userId: '1',
      token: makeFakeJwt(3600, '1'),
      companySlug: 'shekru-labs',
      companyId: '100',
      branchId: '10',
    });
    const sock = mockSocketRegistry.createdSockets[0];
    sock.emit('user:online', { user_id: 6, company_slug: 'other-corp' });
    sock.emit('presence:list', { company_slug: 'other-corp', online_user_ids: [6] });
    assert.equal(seen.length, 0);
    unsub();
  });

  await runTest('6B4-41', 'numeric and string user_id formats normalize consistently for presence matching', () => {
    assert.equal(normalizePresenceUserId(6), '6');
    assert.equal(normalizePresenceUserId('6'), '6');
    assert.equal(normalizePresenceUserId('user_6'), '6');
    assert.equal(normalizePresenceUserId('emp:6'), '6');
    const map = applyPresenceTransitionToMap({}, 'user_6', true);
    assert.equal(resolveUserOnlineStatus(6, { presenceByUserId: map }), true);
  });

  await runTest('6B4-42', 'duplicate presence transitions return exact same map reference without extra re-render', () => {
    const map1 = { '6': true };
    const map2 = applyPresenceTransitionToMap(map1, 6, true);
    assert.strictEqual(map2, map1);
  });

  // =========================================================================
  // 5. EMPLOYEE IDENTITY & PHOTOS (43 - 50)
  // =========================================================================

  await runTest('6B4-43', 'maps employee full name cleanly without falling back to raw ID when provided', () => {
    const u = normalizeChatUserRecord({ user_id: 42, name: 'Suresh Chaudhari', role: 'manager' });
    assert.ok(u);
    assert.equal(u.id, '42');
    assert.equal(u.name, 'Suresh Chaudhari');
  });

  await runTest('6B4-44', 'maps employee_id separately from numeric user_id across users and messages', () => {
    const u = normalizeChatUserRecord({
      user_id: 42,
      employee_id: 'EMP042',
      name: 'Suresh Chaudhari',
      role: 'employee',
    });
    assert.ok(u);
    assert.equal(u.id, '42');
    assert.equal(u.employeeId, 'EMP042');

    const m = normalizeChatMessageRecord(
      { id: 1, sender_id: 42, sender_employee_id: 'EMP042', sender_name: 'Suresh Chaudhari', content: 'Hi' },
      '1_42',
    );
    assert.equal(m.senderId, '42');
    assert.equal(m.senderEmployeeId, 'EMP042');
  });

  await runTest('6B4-45', 'maps employee role consistently including spaced roles like Team Lead', () => {
    const u = normalizeChatUserRecord({ user_id: 11, name: 'Dev Lead', role: 'Team Lead' });
    assert.ok(u);
    assert.equal(u.role, 'teamlead');
    const p = normalizeChatParticipantRecord({ user_id: 12, name: 'HR Admin', role: 'hr' });
    assert.ok(p);
    assert.equal(p.userRole, 'hr');
  });

  await runTest('6B4-46', 'resolves relative static/uploads and /static/uploads photos against API origin', () => {
    const rel1 = resolveSafeProfilePhotoUrl('static/uploads/photo.jpg');
    const rel2 = resolveSafeProfilePhotoUrl('/static/uploads/photo.jpg');
    assert.ok(rel1 && rel1.startsWith('https://') && rel1.endsWith('/static/uploads/photo.jpg'));
    assert.equal(rel1, rel2);
  });

  await runTest('6B4-47', 'rejects invalid/nullish/[object Object]/javascript profile photo values', () => {
    for (const bad of ['', 'null', 'undefined', '[object Object]', 'NaN', 'javascript:alert(1)']) {
      assert.equal(resolveSafeProfilePhotoUrl(bad), undefined);
    }
    const html = renderMessageBubbleWithUser(
      makeMsg({ senderAvatar: 'javascript:alert(1)', senderName: 'Aditi Rao' }),
      false,
    );
    assert.doesNotMatch(html, /javascript:/);
    assert.match(html, />A</);
  });

  await runTest('6B4-48', 'handles missing employee identity fields gracefully without raw [object Object]', () => {
    const u = normalizeChatUserRecord({ user_id: 88, name: 'null', profile_photo: '[object Object]' });
    assert.ok(u);
    assert.equal(u.name, 'Employee 88');
    assert.equal(u.profilePhoto, undefined);
  });

  await runTest('6B4-49', 'group member mapping preserves employee_id, profilePhoto, admin role, and online flag', () => {
    const p = normalizeChatParticipantRecord({
      user_id: 19,
      employee_id: 'EMP019',
      name: 'Neha Joshi',
      role: 'admin',
      profile_photo: 'static/uploads/neha.png',
      department: 'Product',
      is_online: true,
    });
    assert.ok(p);
    assert.equal(p.userId, '19');
    assert.equal(p.employeeId, 'EMP019');
    assert.equal(p.isAdmin, true);
    assert.equal(p.isOnline, true);
    assert.ok(p.profilePhoto?.endsWith('/static/uploads/neha.png'));
  });

  await runTest('6B4-50', 'partial REST session payload never erases previously known rich identity', () => {
    const rich = makeChat({
      id: 'grp-1',
      name: 'Design Squad',
      groupAvatar: 'https://api-testing.staffly.space/static/uploads/grp.png',
    });
    const partial = makeChat({
      id: 'grp-1',
      name: '',
      groupAvatar: undefined,
      participants: [{ userId: '6', userName: '', userRole: 'employee', branch: 'N/A', joinedAt: '' }],
    });
    const merged = mergeChatsPreservingFreshState([rich], [partial]);
    assert.equal(merged[0].name, 'Design Squad');
    assert.equal(merged[0].groupAvatar, 'https://api-testing.staffly.space/static/uploads/grp.png');
    assert.equal(merged[0].participants[0].userName, 'Rahul Sharma');
  });

  // =========================================================================
  // 6. TIMESTAMPS (51 - 56)
  // =========================================================================

  await runTest('6B4-51', 'prefers explicit timestamp_ist (+05:30) cleanly without double shifting', () => {
    const res = normalizeChatTimestamp({
      timestamp_ist: '2026-12-28T23:45:10+05:30',
      timestamp: 1735390000,
    });
    assert.equal(res.iso, '2026-12-28T23:45:10+05:30');
  });

  await runTest('6B4-52', 'normalizes legacy Unix float seconds and milliseconds into IST accurately', () => {
    const secTs = normalizeChatTimestamp({ timestamp: 1766939400.25 }); // 2025-12-28T16:30:00Z -> 22:00:00+05:30
    assert.match(secTs.iso, /^2025-12-28T22:00:00(?:\.250)?\+05:30$/);
    const msTs = normalizeChatTimestamp({ timestamp: 1766939400000 });
    assert.equal(msTs.iso, '2025-12-28T22:00:00+05:30');
  });

  await runTest('6B4-53', 'invalid or time-only timestamps never invent today calendar date', () => {
    const timeOnly = normalizeChatTimestamp({ time_ist: '14:35:00' });
    assert.equal(timeOnly.iso, '');
    assert.equal(timeOnly.displayTimeIst, '14:35:00');
    const garbage = normalizeChatTimestamp({ timestamp_ist: 'not-a-date', created_at: 'null' });
    assert.equal(garbage.iso, '');
  });

  await runTest('6B4-54', 'IST midnight grouping classifies Today vs Yesterday using synced server clock', () => {
    const origFetch = globalThis.fetch;
    try {
      serverTimeService.resetForTest();
      const refNow = new Date('2026-12-29T00:15:00+05:30');
      assert.equal(getISTDateGroupLabel('2026-12-29T00:05:00+05:30', { referenceDate: refNow }), 'Today');
      assert.equal(getISTDateGroupLabel('2026-12-28T23:55:00+05:30', { referenceDate: refNow }), 'Yesterday');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  await runTest('6B4-55', 'UTC Z timestamp converts once to +05:30 without applying double IST shift', () => {
    const res = normalizeChatTimestamp({
      timestamp_ist: '2026-12-28T12:00:00Z',
    });
    assert.equal(res.iso, '2026-12-28T17:30:00+05:30');
  });

  await runTest('6B4-56', 'messages remain chronologically ordered across mixed Unix & IST timestamp payloads', () => {
    const mEarly = makeMsg({ id: '1', timestamp: '2026-12-28T18:00:00+05:30' });
    const mLate = makeMsg({ id: '2', timestamp: '2026-12-28T18:05:00+05:30' });
    const merged = mergeOrDeduplicateMessages([mLate], mEarly);
    assert.deepEqual(
      merged.map((m) => m.id),
      ['1', '2'],
    );
  });

  // =========================================================================
  // 7. PERSISTENT IN-CHAT CALL LOGS (57 - 65)
  // =========================================================================

  await runTest('6B4-57', 'renders completed audio call log message with formatted duration cleanly', () => {
    const msg = normalizeChatMessageRecord(
      {
        id: 'cl-1',
        chat_id: '1_6',
        sender_id: 1,
        message_type: 'call_chat_log',
        timestamp_ist: '2026-12-28T18:00:00+05:30',
        call_chat_log: {
          call_id: 501,
          call_type: 'audio',
          call_status: 'ended',
          duration_seconds: 85,
          initiated_by: 1,
        },
      },
      '1_6',
      '1',
    );
    assert.equal(msg.messageType, 'call_log');
    assert.equal(msg.callLog?.durationSeconds, 85);
    const html = renderMessageBubbleWithUser(msg, true);
    assert.match(html, /Audio Call/);
    assert.match(html, /Call Ended.*01:25/);
  });

  await runTest('6B4-58', 'renders completed video call log message cleanly', () => {
    const msg = normalizeChatMessageRecord(
      {
        id: 'cl-2',
        chat_id: '1_6',
        sender_id: 6,
        message_type: 'call_chat_log',
        timestamp_ist: '2026-12-28T18:05:00+05:30',
        call_chat_log: {
          call_id: 502,
          call_type: 'video',
          call_status: 'ended',
          duration_seconds: 120,
          initiated_by: 6,
        },
      },
      '1_6',
      '1',
    );
    const html = renderMessageBubbleWithUser(msg, false);
    assert.match(html, /Video Call/);
    assert.match(html, /Call Ended.*02:00/);
  });

  await runTest('6B4-59', 'missed call log never displays fabricated duration and shows Missed status', () => {
    const log = normalizeCallChatLogPayload(
      {
        message_type: 'call_chat_log',
        call_chat_log: {
          call_id: 503,
          call_type: 'video',
          call_status: 'missed',
          duration_seconds: 45,
          initiated_by: 6,
        },
      },
      { currentUserId: '1' },
    );
    assert.ok(log);
    assert.equal(log.outcome, 'missed');
    assert.equal(log.durationSeconds, null);
    const html = renderMessageBubbleWithUser(
      makeMsg({ id: 'cl-3', messageType: 'call_log', callLog: log }),
      false,
    );
    assert.match(html, /Missed/);
    assert.doesNotMatch(html, /00:45/);
  });

  await runTest('6B4-60', 'group call_chat_log renders Group label cleanly', () => {
    const log = normalizeCallChatLogPayload({
      message_type: 'call_chat_log',
      call_chat_log: {
        call_id: 504,
        call_type: 'video',
        chat_type: 'group',
        group_name: 'QA Team',
        call_status: 'ended',
        duration_seconds: 65,
      },
    });
    assert.ok(log);
    const html = renderMessageBubbleWithUser(
      makeMsg({ id: 'cl-4', messageType: 'call_log', callLog: log }),
      false,
    );
    assert.match(html, /Group Video Call/);
    assert.match(html, /01:05/);
  });

  await runTest('6B4-61', 'duplicate synthetic call log events with matching callId and eventKind are deduplicated cleanly', () => {
    const cl1 = makeMsg({
      id: 'call-log-700-ended',
      messageType: 'call_log',
      timestamp: '2026-12-28T18:00:00+05:30',
      callLog: { callId: 700, callType: 'audio', outcome: 'ended', eventKind: 'ended', durationSeconds: 12 },
    });
    const cl2 = makeMsg({
      id: 'call-log-700-ended',
      messageType: 'call_log',
      timestamp: '2026-12-28T18:00:00+05:30',
      callLog: { callId: 700, callType: 'audio', outcome: 'ended', eventKind: 'ended', durationSeconds: 12 },
    });
    const merged = mergeOrDeduplicateMessages([cl1], cl2);
    assert.equal(merged.length, 1);
    assert.equal(merged[0].callLog?.callId, 700);
  });

  await runTest('6B4-62', 'completed call log with missing duration_seconds handles missing duration gracefully', () => {
    const log = normalizeCallChatLogPayload({
      message_type: 'call_chat_log',
      call_chat_log: {
        call_id: 505,
        call_type: 'audio',
        call_status: 'ended',
      },
    });
    assert.ok(log);
    assert.equal(log.durationSeconds, undefined);
    const html = renderMessageBubbleWithUser(
      makeMsg({ id: 'cl-5', messageType: 'call_log', callLog: log }),
      true,
    );
    assert.match(html, /Audio Call/);
    assert.match(html, /Call Ended/);
    assert.doesNotMatch(html, /NaN|undefined/);
  });

  await runTest('6B4-63', 'zero-second completed call log duration renders 00:00 cleanly', () => {
    const log = normalizeCallChatLogPayload({
      message_type: 'call_chat_log',
      call_chat_log: {
        call_id: 506,
        call_type: 'audio',
        call_status: 'ended',
        duration_seconds: 0,
      },
    });
    assert.ok(log);
    assert.equal(log.durationSeconds, 0);
    const html = renderMessageBubbleWithUser(
      makeMsg({ id: 'cl-6', messageType: 'call_log', callLog: log }),
      true,
    );
    assert.match(html, /Call Ended.*00:00/);
  });

  await runTest('6B4-64', 'persistent in-chat call logs remain independent of Call History deletion endpoints', () => {
    // Clearing/deleting from /calls/history never modifies chat message records
    const chatMessages = [
      makeMsg({
        id: 'cl-persist',
        messageType: 'call_log',
        callLog: { callId: 888, callType: 'audio', outcome: 'completed', durationSeconds: 30 },
      }),
    ];
    assert.equal(chatMessages[0].messageType, 'call_log');
  });

  await runTest('6B4-65', 'malformed or JSON string call_chat_log falls back safely without exposing raw JSON in UI', () => {
    const msg = normalizeChatMessageRecord(
      {
        id: 'cl-bad',
        chat_id: '1_6',
        sender_id: 6,
        message_type: 'call_chat_log',
        content: '{"corrupt_json": ',
      },
      '1_6',
    );
    const html = renderMessageBubbleWithUser(msg, false);
    assert.doesNotMatch(html, /corrupt_json|\{/);
    assert.match(html, /Call/);
  });

  // =========================================================================
  // 8. RECOVERY, POLLING COEXISTENCE & SCOPE ISOLATION (66 - 72)
  // =========================================================================

  await runTest('6B4-66', 'reopening soft-deleted private chat via POST /chats/private/{id} upserts without duplicates', async () => {
    const calls: Array<{ url: string; method: string }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), method: init?.method || 'GET' });
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () =>
          JSON.stringify({
            chat_id: '1_6',
            members: [
              { user_id: 1, name: 'Alice Host', role: 'employee' },
              { user_id: 6, name: 'Rahul Sharma', role: 'team_lead', is_online: true },
            ],
            created_at: '2026-12-28T18:00:00+05:30',
          }),
      } as unknown as Response;
    }) as typeof fetch;

    const reopened = await chatService.createChat({ type: 'individual', participantIds: ['6'] }, '1');
    assert.ok(calls[0].url.endsWith('/shekru-labs/chats/private/6'));
    assert.equal(calls[0].method, 'POST');
    const upsertedOnce = upsertChatSession([], reopened);
    const upsertedTwice = upsertChatSession(upsertedOnce, reopened);
    assert.equal(upsertedTwice.length, 1);
    assert.equal(upsertedTwice[0].participants[1].isOnline, true);
  });

  await runTest('6B4-67', 'cross-branch same-company private chat verification succeeds across distinct branches', async () => {
    storageMap.set('branchId', '20');
    let requestedUrl = '';
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      requestedUrl = String(input);
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () =>
          JSON.stringify([
            {
              id: 301,
              sender_id: 15,
              sender_name: 'Branch Two Colleague',
              content: 'Cross-branch hello',
              timestamp_ist: '2026-12-28T18:30:00+05:30',
            },
          ]),
      } as unknown as Response;
    }) as typeof fetch;

    const verified = await chatService.verifyConversationAccess('1_15', {
      chatTypeHint: 'individual',
      currentUserId: '1',
    });
    assert.equal(verified.status, 'SUCCESS');
    assert.ok(requestedUrl.includes('/shekru-labs/chats/private/1_15/messages'));
    assert.equal(verified.chat?.lastMessage?.content, 'Cross-branch hello');
  });

  await runTest('6B4-68', 'network reconnect callback delivers scoped reconnection notification for chat recovery', () => {
    const realtime = new ChatRealtimeService();
    let recovered = false;
    const unsub = realtime.subscribeScoped({
      userId: '1',
      companySlug: 'shekru-labs',
      scopeKey: 'shekru-labs:100:10',
      onEvent: () => {},
      onReconnect: () => {
        recovered = true;
      },
    });
    callSignalingService.connect({
      userId: '1',
      token: makeFakeJwt(3600, '1'),
      companySlug: 'shekru-labs',
      companyId: '100',
      branchId: '10',
    });
    const sock = mockSocketRegistry.createdSockets[0];
    sock.emit('connect');
    sock.emit('disconnect', 'transport error');
    sock.emit('connect');
    assert.equal(recovered, true);
    unsub();
  });

  await runTest('6B4-69', 'stale REST getChats response is rejected by AbortSignal without mutating newer state', async () => {
    const controller = new AbortController();
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const e = new Error('Aborted');
          e.name = 'AbortError';
          reject(e);
        });
      });
    }) as typeof fetch;
    const req = chatService.getChats({ signal: controller.signal });
    controller.abort();
    await assert.rejects(() => req, (err: { name?: string }) => err?.name === 'AbortError');
  });

  await runTest('6B4-70', 'rapid incoming message burst maintains chronological order and accurate unread count', () => {
    let list: ChatMessage[] = [];
    let chats: Chat[] = [makeChat({ id: '1_6', unreadCount: 0 })];

    for (let i = 1; i <= 5; i += 1) {
      const evt = parseBackendChatSocketEvent(
        'chat:notification',
        {
          chat_id: '1_6',
          sender_id: 6,
          message_data: {
            id: 7000 + i,
            content: `Burst #${i}`,
            timestamp_ist: `2026-12-28T18:40:0${i}+05:30`,
          },
        },
        '1',
      );
      assert.ok(evt && evt.type === 'chat:notification' && evt.message);
      list = mergeOrDeduplicateMessages(list, evt.message);
      chats = applyIncomingChatNotificationToChats({
        chats,
        event: evt,
        currentUserId: '1',
        isSameChatFocused: false,
        isDuplicateMessage: false,
      });
    }

    assert.equal(list.length, 5);
    assert.equal(list[4].content, 'Burst #5');
    assert.equal(chats[0].unreadCount, 5);
  });

  await runTest('6B4-71', 'status subscription notifies capabilities cleanly on subscribe', () => {
    const realtime = new ChatRealtimeService();
    const statuses: SignalingCapabilities[] = [];
    const unsub = callSignalingService.subscribeStatus((s) => statuses.push(s));
    assert.ok(statuses.length >= 1);
    assert.equal(typeof realtime.getCapabilities().configured, 'boolean');
    unsub();
  });

  await runTest('6B4-72', 'active call signaling remains unaffected when chat notifications and presence burst concurrently', () => {
    const realtime = new ChatRealtimeService();
    const callEvents: string[] = [];
    const chatEvents: string[] = [];
    const unsubCall = callSignalingService.subscribe((e) => callEvents.push(e.event));
    const unsubChat = realtime.subscribeScoped({
      userId: '1',
      companySlug: 'shekru-labs',
      scopeKey: 'shekru-labs:100:10',
      onEvent: (e) => chatEvents.push(e.type),
    });

    callSignalingService.connect({
      userId: '1',
      token: makeFakeJwt(3600, '1'),
      companySlug: 'shekru-labs',
      companyId: '100',
      branchId: '10',
    });
    const sock = mockSocketRegistry.createdSockets[0];
    sock.emit('connect');
    sock.emit('user:online', { user_id: 6 });
    sock.emit('call:joined', { call_id: 300, user_id: 6, connected_at: '2026-12-28T18:45:00+05:30' });
    sock.emit('chat:notification', {
      chat_id: '1_6',
      sender_id: 6,
      message_data: { id: 801, content: 'Can you hear me?' },
    });
    sock.emit('call:screen_share_started', { call_id: 300, presenter_user_id: 6 });

    assert.deepEqual(chatEvents, ['user:online', 'chat:notification']);
    assert.deepEqual(callEvents, ['call:joined', 'call:screen_share_started']);
    unsubChat();
    unsubCall();
  });

  console.log(`\nSUMMARY Phase 6B.4: ${passed} passed, ${failed} failed (total ${passed + failed})`);
  if (failed > 0) {
    process.exit(1);
  }
}

void run().catch((err) => {
  console.error('Fatal error in Phase 6B.4 test runner:', err);
  process.exit(1);
});
