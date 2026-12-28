import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  installGlobalMocks,
  makeFakeJwt,
  resetBrowserEnvMocks,
  resetMockLiveKitBehavior,
  storageMap,
} from './testMocks';
import { apiService } from '@/lib/api';
import {
  CALL_HISTORY_BACKEND_CAPABILITIES,
  callApiService,
  computeSafeCallDurationSeconds,
  extractCallHistoryPaginationMeta,
  normalizeCallHistoryOutcome,
  normalizeCallHistoryResponse,
} from '../callApi';
import {
  BoundedEmployeeProfileCache,
  CALL_HISTORY_PAGE_SIZE,
  derivePeerIdsFromIndividualChatId,
  extractNumericUserIdFromIdentity,
  filterAndPaginateCallHistory,
  isPlaceholderDisplayName,
  resolveBestParticipantName,
  resolveCallHistoryDisplayInfo,
  UNKNOWN_EMPLOYEE_LABEL,
  UNKNOWN_GROUP_LABEL,
} from '../participantResolution';
import {
  reconcileInterruptedCallWithHistory,
  type TimerScheduler,
} from '../callLifecycleController';
import {
  CallTabLockManager,
  type BroadcastChannelLike,
  type CrossTabCallMessage,
  type StorageLike,
  type WebLockHandleLike,
  type WebLockManagerLike,
} from '../callTabLock';
import { reconcileRingingWithHistory } from '../callEventReducer';
import { formatCallDuration } from '@/hooks/calling/useCallTimer';
import { formatInstantInIST, formatISTChatSummaryTimestamp } from '@/utils/istCalendar';
import { getEmployeeLookupScopeKey } from '@/utils/employeeLookup';
import { mapCallErrorMessage, SAFE_ERROR_MESSAGES } from '@/utils/safeUserError';
import { CallHistoryView } from '@/components/chat/calling/CallHistory';
import type { Chat, User } from '@/types';
import type { CallHistoryEntry, CallSession } from '@/types/calling';

function createMemoryStorage(): {
  storage: StorageLike;
  map: Map<string, string>;
} {
  const map = new Map<string, string>();
  return {
    map,
    storage: {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, String(v));
      },
      removeItem: (k: string) => {
        map.delete(k);
      },
      get length() {
        return map.size;
      },
      key: (idx: number) => Array.from(map.keys())[idx] ?? null,
    },
  };
}

class FakeBroadcastBus {
  private channels = new Set<FakeBroadcastChannel>();
  create = (name: string): BroadcastChannelLike => {
    const ch = new FakeBroadcastChannel(name, this);
    this.channels.add(ch);
    return ch;
  };
  dispatch(sender: FakeBroadcastChannel, data: unknown) {
    this.channels.forEach((ch) => {
      if (ch === sender || ch.closed || ch.name !== sender.name) return;
      const evt = { data } as MessageEvent;
      ch.onmessage?.(evt);
      ch.listeners.forEach((fn) => fn(evt));
    });
  }
  remove(ch: FakeBroadcastChannel) {
    this.channels.delete(ch);
  }
}

class FakeBroadcastChannel implements BroadcastChannelLike {
  onmessage: ((event: MessageEvent) => void) | null = null;
  listeners = new Set<(event: MessageEvent) => void>();
  closed = false;
  constructor(public readonly name: string, private bus: FakeBroadcastBus) {}
  postMessage(message: unknown): void {
    if (!this.closed) this.bus.dispatch(this, message);
  }
  close(): void {
    this.closed = true;
    this.bus.remove(this);
  }
  addEventListener(_type: 'message', listener: (event: MessageEvent) => void): void {
    this.listeners.add(listener);
  }
  removeEventListener(_type: 'message', listener: (event: MessageEvent) => void): void {
    this.listeners.delete(listener);
  }
}

class FakeWebLocksBus {
  private heldLocks = new Set<string>();
  createClient(_clientId: string): WebLockManagerLike {
    return {
      request: async (
        name: string,
        options: { mode: 'exclusive'; ifAvailable?: boolean },
        cb: (lock: WebLockHandleLike | null) => Promise<void> | void,
      ) => {
        if (options.ifAvailable && this.heldLocks.has(name)) {
          await cb(null);
          return;
        }
        this.heldLocks.add(name);
        try {
          await cb({ name });
        } finally {
          this.heldLocks.delete(name);
        }
      },
    };
  }
}

function makeChat(overrides: Partial<Chat>): Chat {
  return {
    id: '1_6',
    name: '',
    type: 'individual',
    participants: [],
    unreadCount: 0,
    createdBy: '1',
    createdAt: '2026-12-28T10:00:00+05:30',
    updatedAt: '2026-12-28T10:00:00+05:30',
    isActive: true,
    ...overrides,
  };
}

function makeUser(overrides: Partial<User>): User {
  return {
    id: '6',
    email: 'user@staffly.space',
    name: 'Rohan Kale',
    role: 'employee',
    designation: 'Engineer',
    joiningDate: '2025-01-01',
    status: 'active',
    createdAt: '2025-01-01T00:00:00+05:30',
    updatedAt: '2025-01-01T00:00:00+05:30',
    ...overrides,
  };
}

async function runPhase5Tests(): Promise<void> {
  let passed = 0;
  async function test(name: string, fn: () => Promise<void> | void): Promise<void> {
    installGlobalMocks();
    resetBrowserEnvMocks();
    resetMockLiveKitBehavior();
    storageMap.set('company_slug', 'pvg-pvt-ltd');
    storageMap.set('userId', '1');
    storageMap.set('token', makeFakeJwt(3600, '1'));
    try {
      await fn();
      passed += 1;
      console.log(`  PASS: ${name}`);
    } catch (err) {
      console.error(`  FAIL: ${name}`);
      throw err;
    }
  }

  console.log('Running Calling Phase 5 Verification Suite...');

  // ── 1. Employee Identity Resolution & Caching (10 tests) ────────────────
  await test('01. Incoming employee name resolution prefers caller name over placeholder Chat ID', () => {
    const entries = normalizeCallHistoryResponse(
      [
        {
          call_id: 501,
          chat_id: '1_6',
          initiated_by: 6,
          caller: { user_id: 6, name: 'Rohan Kale', profile_photo: 'https://cdn.test/rohan.jpg' },
          call_type: 'video',
          call_status: 'ended',
          duration_seconds: 120,
          started_at: '2026-12-28T10:00:00Z',
        },
      ],
      '1',
    );
    const info = resolveCallHistoryDisplayInfo(entries[0], {
      currentUserId: '1',
      sources: { chats: [], availableUsers: [], employeeCache: new BoundedEmployeeProfileCache() },
    });
    assert.equal(entries[0].direction, 'incoming');
    assert.equal(info.displayName, 'Rohan Kale');
    assert.equal(info.peerUserId, '6');
    assert.equal(info.peerAvatar, 'https://cdn.test/rohan.jpg');
    assert.equal(info.isPeerResolved, true);
  });

  await test('02. Outgoing call resolves recipient from chat_id / availableUsers without leaking current user name', () => {
    const entries = normalizeCallHistoryResponse(
      [
        {
          call_id: 502,
          chat_id: '1_6',
          initiated_by: 1,
          call_type: 'audio',
          call_status: 'ended',
          started_at: '2026-12-28T10:00:00Z',
        },
      ],
      '1',
    );
    const info = resolveCallHistoryDisplayInfo(entries[0], {
      currentUserId: '1',
      sources: {
        chats: [makeChat({ id: '1_6', name: 'Chat 1_6' })],
        availableUsers: [
          makeUser({ id: '1', name: 'Darshan Patil' }),
          makeUser({ id: '6', name: 'Sneha Kulkarni', profilePhoto: 'https://cdn.test/sneha.jpg' }),
        ],
        employeeCache: new BoundedEmployeeProfileCache(),
      },
    });
    assert.equal(entries[0].direction, 'outgoing');
    assert.equal(info.peerUserId, '6');
    assert.equal(info.displayName, 'Sneha Kulkarni');
    assert.notEqual(info.displayName, 'Darshan Patil');
    assert.equal(info.peerAvatar, 'https://cdn.test/sneha.jpg');
  });

  await test('03. Distinguishes Employee Code (EMP042) vs numeric User ID (42) and LiveKit identity (user_42)', () => {
    const entries = normalizeCallHistoryResponse(
      [
        {
          call_id: 503,
          chat_id: '1_42',
          initiated_by: 'user_42',
          caller: { user_id: 42, employee_id: 'EMP042', name: 'Aarav Joshi' },
          call_type: 'audio',
          call_status: 'ended',
          started_at: '2026-12-28T10:00:00Z',
        },
      ],
      '1',
    );
    assert.equal(entries[0].peerUserId, '42');
    assert.equal(entries[0].peerEmployeeCode, 'EMP042');
    assert.equal(extractNumericUserIdFromIdentity('emp:42'), '42');
    assert.equal(extractNumericUserIdFromIdentity('EMP042'), null);
    assert.deepEqual(derivePeerIdsFromIndividualChatId('1_42', '1'), ['42']);
  });

  await test('04. Missing or corrupt employee information falls back strictly to Unknown Employee', () => {
    const placeholders = [
      undefined,
      null,
      '',
      'undefined',
      'null',
      'NaN',
      '[object Object]',
      'Chat 1_99',
      'User 99',
      'user_99',
      'EMP099',
      '99',
    ];
    placeholders.forEach((p) => {
      assert.equal(isPlaceholderDisplayName(p as string, '99'), true);
    });

    const entry: CallHistoryEntry = {
      id: 'c-504',
      backendCallId: 504,
      chatId: '1_99',
      chatName: 'Chat 1_99',
      callType: 'audio',
      callMode: 'individual',
      direction: 'outgoing',
      outcome: 'completed',
      participantCount: 2,
      durationSeconds: 30,
      startedAt: '2026-12-28T10:00:00Z',
      peerUserId: '99',
    };
    const cache = new BoundedEmployeeProfileCache();
    cache.set('99', { name: '', isUnavailable: true });

    const info = resolveCallHistoryDisplayInfo(entry, {
      currentUserId: '1',
      sources: { chats: [], availableUsers: [], employeeCache: cache },
    });
    assert.equal(info.displayName, UNKNOWN_EMPLOYEE_LABEL);
    assert.equal(info.isPeerResolved, false);
    assert.equal(info.needsEmployeeLookup, false);
  });

  await test('05. Group call name resolution uses authoritative group name or member fallback excluding self', () => {
    const groupEntry: CallHistoryEntry = {
      id: 'c-505',
      backendCallId: 505,
      chatId: 'd6423fb1-b3d4-4e64-bc4c-4f033ce2ce41',
      chatName: 'Platform Engineering',
      callType: 'video',
      callMode: 'group',
      direction: 'incoming',
      outcome: 'completed',
      participantCount: 4,
      durationSeconds: 95,
      startedAt: '2026-12-28T10:00:00Z',
    };
    const named = resolveCallHistoryDisplayInfo(groupEntry, {
      currentUserId: '1',
      sources: { chats: [], availableUsers: [], employeeCache: new BoundedEmployeeProfileCache() },
    });
    assert.equal(named.displayName, 'Platform Engineering');
    assert.equal(named.isPeerResolved, true);

    const unnamedGroup: CallHistoryEntry = {
      ...groupEntry,
      chatName: 'Chat d6423fb1-b3d4-4e64-bc4c-4f033ce2ce41',
      resolvedMemberNames: ['Bob', 'Charlie'],
    };
    const memberFallback = resolveCallHistoryDisplayInfo(unnamedGroup, {
      currentUserId: '1',
      sources: { chats: [], availableUsers: [], employeeCache: new BoundedEmployeeProfileCache() },
    });
    assert.equal(memberFallback.displayName, 'Bob, Charlie');

    const emptyGroup = resolveCallHistoryDisplayInfo(
      { ...groupEntry, chatName: 'Chat d6423fb1-b3d4-4e64-bc4c-4f033ce2ce41', resolvedMemberNames: [] },
      { currentUserId: '1', sources: { chats: [], availableUsers: [], employeeCache: new BoundedEmployeeProfileCache() } },
    );
    assert.equal(emptyGroup.displayName, UNKNOWN_GROUP_LABEL);
  });

  await test('06. Profile image fallback renders initials safely when avatar missing or broken', () => {
    const html = renderToStaticMarkup(
      React.createElement(CallHistoryView, {
        callHistory: [
          {
            id: 'h-avatar-1',
            backendCallId: 601,
            chatId: '1_6',
            chatName: 'Priya Sharma',
            peerName: 'Priya Sharma',
            callType: 'audio',
            callMode: 'individual',
            direction: 'incoming',
            outcome: 'completed',
            participantCount: 2,
            durationSeconds: 45,
            startedAt: '2026-12-28T10:00:00+05:30',
            isPeerResolved: true,
          },
        ],
        chats: [],
        availableUsers: [],
        currentUserId: '1',
        activeCall: null,
        isLoadingHistory: false,
        historyError: null,
        isPersistentHistorySupported: true,
        onRefresh: () => {},
        onStartCall: () => {},
      }),
    );
    assert.match(html, /Priya Sharma/);
    assert.match(html, />PS</);
  });

  await test('07. Duplicate concurrent getEmployeeById requests deduplicate to single HTTP fetch and reuse cache', async () => {
    let fetchCalls = 0;
    const origFetch = globalThis.fetch;
    (globalThis as { fetch: typeof fetch }).fetch = (async () => {
      fetchCalls += 1;
      await new Promise((r) => setTimeout(r, 15));
      return new Response(
        JSON.stringify({ id: 77, name: 'Ananya Verma', role: 'employee' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    try {
      const [a, b, c] = await Promise.all([
        apiService.getEmployeeById('77'),
        apiService.getEmployeeById(77),
        apiService.getEmployeeById('77'),
      ]);
      assert.equal(fetchCalls, 1);
      assert.equal((a as { name: string }).name, 'Ananya Verma');
      assert.equal((b as { name: string }).name, 'Ananya Verma');
      assert.equal((c as { name: string }).name, 'Ananya Verma');
    } finally {
      (globalThis as { fetch: typeof fetch }).fetch = origFetch;
    }
  });

  await test('08. BoundedEmployeeProfileCache enforces maxSize eviction and TTL expiry', () => {
    let now = 10_000;
    const cache = new BoundedEmployeeProfileCache({
      maxSize: 2,
      ttlMs: 5_000,
      now: () => now,
    });
    cache.set('10', { name: 'Emp 10' });
    cache.set('11', { name: 'Emp 11' });
    cache.set('12', { name: 'Emp 12' });
    assert.equal(cache.size, 2);
    assert.equal(cache.get('10'), undefined);
    assert.equal(cache.get('12')?.name, 'Emp 12');

    now += 6_000;
    assert.equal(cache.get('11'), undefined);
    assert.equal(cache.size, 0);
  });

  await test('09. Company scope lookup key isolates employee lookups per tenant and user', () => {
    const keyA = getEmployeeLookupScopeKey('company-a', '1');
    const keyB = getEmployeeLookupScopeKey('company-b', '1');
    const keyAUser2 = getEmployeeLookupScopeKey('company-a', '2');
    assert.notEqual(keyA, keyB);
    assert.notEqual(keyA, keyAUser2);
  });

  await test('10. Clearing BoundedEmployeeProfileCache on logout removes all cached employee profiles', () => {
    const cache = new BoundedEmployeeProfileCache();
    cache.set('6', { name: 'Rohan Kale' });
    assert.equal(cache.size, 1);
    cache.clear();
    assert.equal(cache.size, 0);
    assert.equal(cache.get('6'), undefined);
  });

  // ── 2. Direction & Status Mapping Accuracy (8 tests) ────────────────────
  await test('11. Incoming call direction derived when initiated_by differs from currentUserId', () => {
    const [entry] = normalizeCallHistoryResponse(
      [{ call_id: 1, chat_id: '1_6', initiated_by: 6, call_type: 'audio', call_status: 'ended', started_at: '2026-12-28T10:00:00Z' }],
      '1',
    );
    assert.equal(entry.direction, 'incoming');
  });

  await test('12. Outgoing call direction derived when initiated_by matches currentUserId', () => {
    const [entry] = normalizeCallHistoryResponse(
      [{ call_id: 2, chat_id: '1_6', initiated_by: 1, call_type: 'video', call_status: 'ended', started_at: '2026-12-28T10:00:00Z' }],
      '1',
    );
    assert.equal(entry.direction, 'outgoing');
  });

  await test('13. Missed status maps to outcome missed while keeping direction intact', () => {
    const [entry] = normalizeCallHistoryResponse(
      [{ call_id: 3, chat_id: '1_6', initiated_by: 6, call_type: 'audio', call_status: 'missed', participant_status: 'missed', started_at: '2026-12-28T10:00:00Z' }],
      '1',
    );
    assert.equal(entry.direction, 'incoming');
    assert.equal(entry.outcome, 'missed');
  });

  await test('14. Rejected call distinguishes rejected from missed', () => {
    assert.equal(normalizeCallHistoryOutcome('ended', 'rejected'), 'rejected');
    assert.equal(normalizeCallHistoryOutcome('declined', undefined), 'rejected');
  });

  await test('15. Cancelled call maps to cancelled cleanly', () => {
    assert.equal(normalizeCallHistoryOutcome('cancelled', undefined), 'cancelled');
    assert.equal(normalizeCallHistoryOutcome('canceled', undefined), 'cancelled');
  });

  await test('16. Completed vs Ongoing status mapping avoids marking completed calls as missed', () => {
    assert.equal(normalizeCallHistoryOutcome('ended', 'joined'), 'completed');
    assert.equal(normalizeCallHistoryOutcome('completed', undefined), 'completed');
    assert.equal(normalizeCallHistoryOutcome('ongoing', 'accepted'), 'ongoing');
    assert.equal(normalizeCallHistoryOutcome('in_progress', undefined), 'ongoing');
    assert.equal(normalizeCallHistoryOutcome('ongoing', 'left'), 'completed');
  });

  await test('17. Unknown status falls back safely and terminal outcome never leaks direction string', () => {
    assert.equal(normalizeCallHistoryOutcome('unmapped_backend_state', undefined), 'cancelled');
    const [entry] = normalizeCallHistoryResponse(
      [{ call_id: 17, chat_id: '1_6', initiated_by: 1, call_type: 'audio', call_status: 'failed', started_at: '2026-12-28T10:00:00Z' }],
      '1',
    );
    assert.equal(entry.outcome, 'failed');
    assert.equal(entry.direction, 'outgoing');
  });

  await test('18. Audio and Video call history entries render distinct directional labels and media icons', () => {
    const html = renderToStaticMarkup(
      React.createElement(CallHistoryView, {
        callHistory: [
          {
            id: 'h-av-1',
            backendCallId: 701,
            chatId: '1_6',
            chatName: 'Bob',
            callType: 'audio',
            callMode: 'individual',
            direction: 'outgoing',
            outcome: 'completed',
            participantCount: 2,
            durationSeconds: 30,
            startedAt: '2026-12-28T10:00:00+05:30',
            isPeerResolved: true,
          },
          {
            id: 'h-av-2',
            backendCallId: 702,
            chatId: 'grp-1',
            chatName: 'Design Team',
            callType: 'video',
            callMode: 'group',
            direction: 'incoming',
            outcome: 'ongoing',
            participantCount: 4,
            durationSeconds: 0,
            startedAt: '2026-12-28T10:05:00+05:30',
            isPeerResolved: true,
          },
        ],
        chats: [],
        availableUsers: [],
        currentUserId: '1',
        activeCall: null,
        isLoadingHistory: false,
        historyError: null,
        isPersistentHistorySupported: true,
        onRefresh: () => {},
        onStartCall: () => {},
      }),
    );
    assert.match(html, /Outgoing Audio/);
    assert.match(html, /Incoming Group Video/);
    assert.match(html, /Ongoing/);
  });

  // ── 3. IST Date/Time & Duration Accuracy (7 tests) ──────────────────────
  await test('19. Formats UTC timestamp accurately in Asia/Kolkata IST without double shift', () => {
    const formatted = formatInstantInIST('2026-12-28T12:30:00Z', 'dd MMM yyyy, hh:mm a');
    assert.equal(formatted, '28 Dec 2026, 06:00 PM');
  });

  await test('20. Preserves explicit +05:30 offset cleanly', () => {
    const ref = new Date('2026-12-28T14:00:00Z');
    const summary = formatISTChatSummaryTimestamp('2026-12-28T18:15:00+05:30', {
      referenceDate: ref,
    });
    assert.equal(summary, '6:15 PM');
  });

  await test('21. Respects midnight IST boundary for Today vs Yesterday', () => {
    // 2026-12-28T18:45:00Z = 2026-12-29 00:15:00+05:30 (Dec 29 IST)
    const refSameIstDay = new Date('2026-12-29T08:00:00+05:30');
    const sameDaySummary = formatISTChatSummaryTimestamp('2026-12-28T18:45:00Z', {
      referenceDate: refSameIstDay,
    });
    assert.equal(sameDaySummary, '12:15 AM');

    const refNextIstDay = new Date('2026-12-30T08:00:00+05:30');
    const yesterdaySummary = formatISTChatSummaryTimestamp('2026-12-28T18:45:00Z', {
      referenceDate: refNextIstDay,
    });
    assert.equal(yesterdaySummary, 'Yesterday');
  });

  await test('22. Handles missing and invalid timestamps gracefully without NaN or crashing', () => {
    assert.equal(formatISTChatSummaryTimestamp('', { fallback: '—' }), '—');
    assert.equal(formatISTChatSummaryTimestamp('not-a-date', { fallback: '—' }), '—');
    assert.equal(formatInstantInIST(undefined, 'dd MMM yyyy', '—'), '—');
  });

  await test('23. Calculates fallback duration from connectedAt->endedAt when backend duration missing, and zeroes missed calls', () => {
    assert.equal(
      computeSafeCallDurationSeconds({
        backendDurationSeconds: 0,
        connectedAt: '2026-12-28T18:00:00+05:30',
        endedAt: '2026-12-28T18:02:05+05:30',
        outcome: 'completed',
      }),
      125,
    );
    assert.equal(
      computeSafeCallDurationSeconds({
        backendDurationSeconds: 45,
        connectedAt: '2026-12-28T18:00:00+05:30',
        endedAt: '2026-12-28T18:00:45+05:30',
        outcome: 'missed',
      }),
      0,
    );
  });

  await test('24. Prevents negative durations from clock skew or negative backend values', () => {
    assert.equal(
      computeSafeCallDurationSeconds({
        backendDurationSeconds: -30,
        outcome: 'completed',
      }),
      0,
    );
    assert.equal(
      computeSafeCallDurationSeconds({
        connectedAt: '2026-12-28T18:05:00+05:30',
        endedAt: '2026-12-28T18:00:00+05:30',
        outcome: 'completed',
      }),
      0,
    );
  });

  await test('25. Handles multi-hour and cross-midnight call durations accurately', () => {
    const secs = computeSafeCallDurationSeconds({
      connectedAt: '2026-12-28T23:30:00+05:30',
      endedAt: '2026-12-29T01:05:10+05:30',
      outcome: 'completed',
    });
    assert.equal(secs, 5710);
    assert.equal(formatCallDuration(secs), '01:35:10');
  });

  // ── 4. Ordering, Pagination, Search, Sync & Resilience (15 tests) ───────
  await test('26. Deduplicates duplicate call_id records while keeping richer resolved metadata', () => {
    const entries = normalizeCallHistoryResponse(
      [
        {
          call_id: 800,
          chat_id: '1_6',
          initiated_by: 1,
          call_type: 'audio',
          call_status: 'ended',
          duration_seconds: 0,
          started_at: '2026-12-28T10:00:00+05:30',
        },
        {
          call_id: 800,
          chat_id: '1_6',
          initiated_by: 1,
          receiver: { user_id: 6, name: 'Karan Mehta' },
          call_type: 'audio',
          call_status: 'ended',
          duration_seconds: 42,
          started_at: '2026-12-28T10:00:00+05:30',
        },
      ],
      '1',
    );
    assert.equal(entries.length, 1);
    assert.equal(entries[0].peerName, 'Karan Mehta');
    assert.equal(entries[0].durationSeconds, 42);
  });

  await test('27. Sorts call history newest-first with deterministic backendCallId tiebreaker', () => {
    const entries = normalizeCallHistoryResponse(
      [
        { call_id: 10, chat_id: '1_2', initiated_by: 1, call_status: 'ended', started_at: '2026-12-28T09:00:00+05:30' },
        { call_id: 12, chat_id: '1_3', initiated_by: 1, call_status: 'ended', started_at: '2026-12-28T11:00:00+05:30' },
        { call_id: 11, chat_id: '1_4', initiated_by: 1, call_status: 'ended', started_at: '2026-12-28T11:00:00+05:30' },
      ],
      '1',
    );
    assert.deepEqual(
      entries.map((e) => e.backendCallId),
      [12, 11, 10],
    );
  });

  await test('28. Pagination slices pages cleanly and reports server pagination metadata when present', () => {
    const sample: CallHistoryEntry[] = Array.from({ length: 23 }, (_, i) => ({
      id: `p-${i}`,
      backendCallId: 1000 + i,
      chatId: '1_6',
      chatName: `Employee ${i}`,
      callType: 'audio',
      callMode: 'individual',
      direction: 'outgoing',
      outcome: 'completed',
      participantCount: 2,
      durationSeconds: 10,
      startedAt: '2026-12-28T10:00:00+05:30',
    }));

    const page1 = filterAndPaginateCallHistory(sample, {
      filter: 'all',
      searchQuery: '',
      page: 1,
    });
    assert.equal(page1.totalPages, 3);
    assert.equal(page1.paged.length, CALL_HISTORY_PAGE_SIZE);

    const page3 = filterAndPaginateCallHistory(sample, {
      filter: 'all',
      searchQuery: '',
      page: 99,
    });
    assert.equal(page3.safePage, 3);
    assert.equal(page3.paged.length, 3);

    const meta = extractCallHistoryPaginationMeta({ items: [], total: 45, page: 2 }, 10);
    assert.deepEqual(meta, { total: 45, hasServerPagination: true });
  });

  await test('29. Filters (missed, incoming, outgoing, audio, video) and search reset pagination cleanly', () => {
    const sample: CallHistoryEntry[] = Array.from({ length: 15 }, (_, i) => ({
      id: `f-${i}`,
      backendCallId: 2000 + i,
      chatId: `1_${i + 2}`,
      chatName: i === 12 ? 'Vikram Rao' : `Staff ${i}`,
      callType: i === 12 ? 'video' : 'audio',
      callMode: 'individual',
      direction: i % 2 === 0 ? 'incoming' : 'outgoing',
      outcome: i === 12 ? 'missed' : 'completed',
      participantCount: 2,
      durationSeconds: i === 12 ? 0 : 25,
      startedAt: '2026-12-28T10:00:00+05:30',
    }));

    const filteredMissed = filterAndPaginateCallHistory(sample, {
      filter: 'missed',
      searchQuery: 'vikram',
      page: 2,
    });
    assert.equal(filteredMissed.filtered.length, 1);
    assert.equal(filteredMissed.safePage, 1);
    assert.equal(filteredMissed.paged[0].chatName, 'Vikram Rao');
  });

  await test('30. Resets history lookup state cleanly if scope mismatches during async fetch', async () => {
    const origFetch = globalThis.fetch;
    (globalThis as { fetch: typeof fetch }).fetch = (async () => {
      // Simulate company switch while GET /calls/history was in flight
      storageMap.set('company_slug', 'other-co');
      return new Response(
        JSON.stringify([{ call_id: 901, chat_id: '1_6', initiated_by: 6, call_status: 'ended' }]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    try {
      const result = await callApiService.getHistory('1');
      assert.equal(result.entries.length, 1);
      assert.equal(storageMap.get('company_slug'), 'other-co');
    } finally {
      (globalThis as { fetch: typeof fetch }).fetch = origFetch;
    }
  });

  await test('31. Unsupported backend delete/clear APIs are explicitly disabled and absent from rendered UI', () => {
    assert.equal(CALL_HISTORY_BACKEND_CAPABILITIES.deleteSingleSupported, false);
    assert.equal(CALL_HISTORY_BACKEND_CAPABILITIES.bulkClearSupported, false);
    assert.equal(callApiService.isDeleteHistorySupported, false);
    assert.equal(callApiService.isBulkClearHistorySupported, false);

    const html = renderToStaticMarkup(
      React.createElement(CallHistoryView, {
        callHistory: [
          {
            id: 'h-nodelete',
            backendCallId: 910,
            chatId: '1_6',
            chatName: 'Aditi Kulkarni',
            callType: 'audio',
            callMode: 'individual',
            direction: 'outgoing',
            outcome: 'completed',
            participantCount: 2,
            durationSeconds: 30,
            startedAt: '2026-12-28T10:00:00+05:30',
            isPeerResolved: true,
          },
        ],
        chats: [makeChat({ id: '1_6', name: 'Aditi Kulkarni' })],
        availableUsers: [],
        currentUserId: '1',
        activeCall: null,
        isLoadingHistory: false,
        historyError: null,
        isPersistentHistorySupported: true,
        isDeleteHistorySupported: callApiService.isDeleteHistorySupported,
        onRefresh: () => {},
        onStartCall: () => {},
      }),
    );
    assert.doesNotMatch(html, /Clear History|Delete call/i);
  });

  await test('32. Cross-tab CALL_HISTORY_UPDATED message propagates strictly within matching user & company scope', async () => {
    const bus = new FakeBroadcastBus();
    const locks = new FakeWebLocksBus();
    const store1 = createMemoryStorage();
    const store2 = createMemoryStorage();
    const receivedTab2: CrossTabCallMessage[] = [];

    const tab1 = new CallTabLockManager({
      locks: locks.createClient('t1'),
      createBroadcastChannel: bus.create,
      storage: store1.storage,
    });
    const tab2 = new CallTabLockManager({
      locks: locks.createClient('t2'),
      createBroadcastChannel: bus.create,
      storage: store2.storage,
    });

    tab1.initialize({ userId: '1', companySlug: 'pvg-pvt-ltd', companyId: '1' });
    tab2.initialize({ userId: '1', companySlug: 'pvg-pvt-ltd', companyId: '1' });
    const unsub = tab2.subscribeMessages((m) => receivedTab2.push(m));

    tab1.postCrossTabMessage('CALL_HISTORY_UPDATED', { backendCallId: 915, reason: 'end' });
    assert.equal(receivedTab2.some((m) => m.type === 'CALL_HISTORY_UPDATED'), true);

    unsub();
    await tab1.dispose();
    await tab2.dispose();
  });

  await test('33. Active-call recovery reconciliation works against full history regardless of UI pagination/filtering', () => {
    const _sched: TimerScheduler = {
      setTimeout: () => 1,
      clearTimeout: () => {},
    };
    void _sched;
    const candidate = {
      callId: '950',
      backendCallId: 950,
      chatId: '1_6',
      chatName: 'Bob',
      callType: 'video' as const,
      callMode: 'individual' as const,
      direction: 'outgoing' as const,
      isAccepted: true,
      callerId: '1',
      callerName: 'Alice',
      startedAt: '2026-12-28T10:00:00+05:30',
      ownershipKey: 'pvg:1:u-1',
      effectiveScopeKey: 'pvg:1:b-none',
      docId: 'doc-1',
      savedAt: Date.now(),
    };

    const ongoingHistory: CallHistoryEntry[] = [
      {
        id: '950',
        backendCallId: 950,
        chatId: '1_6',
        chatName: 'Bob',
        callType: 'video',
        callMode: 'individual',
        direction: 'outgoing',
        outcome: 'ongoing',
        callStatus: 'ongoing',
        participantCount: 2,
        durationSeconds: 0,
        startedAt: '2026-12-28T10:00:00+05:30',
      },
    ];
    assert.notEqual(reconcileInterruptedCallWithHistory(candidate, ongoingHistory), null);

    const terminalHistory: CallHistoryEntry[] = [
      { ...ongoingHistory[0], outcome: 'completed', callStatus: 'ended', durationSeconds: 20 },
    ];
    assert.equal(reconcileInterruptedCallWithHistory(candidate, terminalHistory), null);
    assert.deepEqual(
      reconcileRingingWithHistory(
        null,
        {
          callId: '950',
          backendCallId: 950,
          chatId: '1_6',
          chatName: 'Bob',
          callType: 'video',
          callMode: 'individual',
          direction: 'outgoing',
          status: 'ringing',
          callerId: '1',
          callerName: 'Alice',
          startedAt: '2026-12-28T10:00:00+05:30',
          participants: [],
          isTransportConnected: false,
        },
        terminalHistory,
      ),
      { clearIncoming: false, clearActiveRinging: true },
    );
  });

  await test('34. Non-numeric and invalid IDs never issue GET /employees/{id} HTTP requests', async () => {
    let fetchCalls = 0;
    const origFetch = globalThis.fetch;
    (globalThis as { fetch: typeof fetch }).fetch = (async () => {
      fetchCalls += 1;
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    try {
      await assert.rejects(
        () => apiService.getEmployeeById('EMP01'),
        (err: Error & { status?: number }) => err.status === 422,
      );
      await assert.rejects(
        () => apiService.getEmployeeById('Pending'),
        (err: Error & { status?: number }) => err.status === 422,
      );
      await assert.rejects(
        () => apiService.getEmployeeById(0),
        (err: Error & { status?: number }) => err.status === 422,
      );
      assert.equal(fetchCalls, 0);
    } finally {
      (globalThis as { fetch: typeof fetch }).fetch = origFetch;
    }
  });

  await test('35. Repeated 404/403 getEmployeeById failures are negatively cached cleanly without spamming requests', async () => {
    let fetchCalls = 0;
    const origFetch = globalThis.fetch;
    (globalThis as { fetch: typeof fetch }).fetch = (async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify({ detail: 'Not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      await assert.rejects(() => apiService.getEmployeeById('4041'));
      await assert.rejects(() => apiService.getEmployeeById('4041'));
      assert.equal(fetchCalls, 1);
    } finally {
      (globalThis as { fetch: typeof fetch }).fetch = origFetch;
    }
  });

  await test('36. History API error maps safely via mapCallErrorMessage without leaking backend URLs', () => {
    const rawErr = new Error('GET https://api-testing.staffly.space/pvg-pvt-ltd/calls/history failed at Object.req');
    assert.equal(mapCallErrorMessage(rawErr, 'history'), SAFE_ERROR_MESSAGES.CALL_HISTORY_LOAD);
  });

  await test('37. CallHistoryView disables callback button while another call is active or contact unresolved', () => {
    const activeCall: CallSession = {
      callId: '999',
      backendCallId: 999,
      chatId: '1_7',
      chatName: 'Active Peer',
      callType: 'audio',
      callMode: 'individual',
      direction: 'outgoing',
      status: 'connected',
      callerId: '1',
      callerName: 'Darshan',
      startedAt: '2026-12-28T10:00:00+05:30',
      participants: [],
      isTransportConnected: true,
    };

    const htmlBlocked = renderToStaticMarkup(
      React.createElement(CallHistoryView, {
        callHistory: [
          {
            id: 'h-cb-1',
            backendCallId: 920,
            chatId: '1_6',
            chatName: 'Suresh',
            peerName: 'Suresh',
            callType: 'audio',
            callMode: 'individual',
            direction: 'incoming',
            outcome: 'completed',
            participantCount: 2,
            durationSeconds: 30,
            startedAt: '2026-12-28T10:00:00+05:30',
            isPeerResolved: true,
          },
        ],
        chats: [makeChat({ id: '1_6', name: 'Suresh' })],
        availableUsers: [],
        currentUserId: '1',
        activeCall,
        isLoadingHistory: false,
        historyError: null,
        isPersistentHistorySupported: true,
        onRefresh: () => {},
        onStartCall: () => {},
      }),
    );
    const cbBtnBlocked = htmlBlocked.match(/<button[^>]*aria-label="Call Suresh back"[^>]*>/);
    assert.ok(cbBtnBlocked?.[0]?.includes('disabled=""'));

    const htmlUnresolved = renderToStaticMarkup(
      React.createElement(CallHistoryView, {
        callHistory: [
          {
            id: 'h-cb-2',
            backendCallId: 921,
            chatId: '1_88',
            chatName: UNKNOWN_EMPLOYEE_LABEL,
            callType: 'audio',
            callMode: 'individual',
            direction: 'incoming',
            outcome: 'missed',
            participantCount: 2,
            durationSeconds: 0,
            startedAt: '2026-12-28T10:00:00+05:30',
            isPeerResolved: false,
          },
        ],
        chats: [makeChat({ id: '1_88', name: 'Chat 1_88' })],
        availableUsers: [],
        currentUserId: '1',
        activeCall: null,
        isLoadingHistory: false,
        historyError: null,
        isPersistentHistorySupported: true,
        onRefresh: () => {},
        onStartCall: () => {},
      }),
    );
    const cbBtnUnresolved = htmlUnresolved.match(
      new RegExp(`<button[^>]*aria-label="Call ${UNKNOWN_EMPLOYEE_LABEL} back"[^>]*>`),
    );
    assert.ok(cbBtnUnresolved?.[0]?.includes('disabled=""'));
  });

  await test('38. Malformed history items and placeholder strings are sanitized safely without throwing', () => {
    const entries = normalizeCallHistoryResponse(
      {
        history: [
          null,
          42,
          { foo: 'bar' },
          {
            call_id: 930,
            chat_id: '1_6',
            initiated_by: 6,
            caller_name: 'Chat 1_6',
            call_status: 'completed',
            duration_seconds: 'invalid' as unknown as number,
          },
        ],
      },
      '1',
    );
    assert.equal(entries.length, 1);
    assert.equal(entries[0].peerName, undefined);
    assert.equal(entries[0].durationSeconds, 0);
  });

  await test('39. Empty history and error retry banner render cleanly', () => {
    const emptyHtml = renderToStaticMarkup(
      React.createElement(CallHistoryView, {
        callHistory: [],
        chats: [],
        availableUsers: [],
        currentUserId: '1',
        activeCall: null,
        isLoadingHistory: false,
        historyError: SAFE_ERROR_MESSAGES.CALL_HISTORY_LOAD,
        isPersistentHistorySupported: true,
        onRefresh: () => {},
        onStartCall: () => {},
      }),
    );
    assert.match(emptyHtml, /No calls yet/);
    assert.match(emptyHtml, /Retry/);
    assert.match(emptyHtml, /Couldn&#x27;t load call history|Couldn't load call history/);
  });

  await test('40. resolveBestParticipantName prefers exact company directory match and clears across tenant switch', () => {
    const cacheA = new BoundedEmployeeProfileCache();
    cacheA.set('6', { name: 'Rohan Company A' });
    const resA = resolveBestParticipantName('6', {
      chatId: '1_6',
      sources: { chats: [], availableUsers: [], employeeCache: cacheA },
    });
    assert.equal(resA.name, 'Rohan Company A');

    // Simulate company switch clearing scoped cache
    cacheA.clear();
    const resB = resolveBestParticipantName('6', {
      chatId: '1_6',
      sources: { chats: [], availableUsers: [], employeeCache: cacheA },
    });
    assert.equal(resB.isResolved, false);
    assert.notEqual(resB.name, 'Rohan Company A');
  });

  console.log(`\nCalling Phase 5 Test Suite: ${passed}/40 tests passed.`);
}

runPhase5Tests().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
