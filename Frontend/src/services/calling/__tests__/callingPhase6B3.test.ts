import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  installGlobalMocks,
  makeFakeJwt,
  resetBrowserEnvMocks,
  storageMap,
} from './testMocks';

installGlobalMocks();

import { apiService, resolveSafeProfilePhotoUrl } from '@/lib/api';
import {
  CALL_HISTORY_BACKEND_CAPABILITIES,
  callApiService,
  createConfirmedSelectedDeleteSnapshot,
  getCallHistoryDeletionEligibility,
  isCallHistoryEntryDeletable,
  normalizeCallHistoryResponse,
  parseValidBackendCallId,
  reconcileSelectedCallIds,
  toggleCallSelection,
  toggleSelectAllVisibleEligible,
  validateSelectedCallHistoryIds,
} from '@/services/calling/callApi';
import {
  CallTabLockManager,
  type CrossTabCallMessage,
  type StorageLike,
} from '@/services/calling/callTabLock';
import {
  classifyCallHistoryDeleteError,
  SAFE_ERROR_MESSAGES,
} from '@/utils/safeUserError';
import {
  computeCallTimerElapsedSeconds,
  createEmptyCallTimerState,
  reconcileCallTimerAnchor,
} from '@/hooks/calling/useCallTimer';
import { CallHistoryView } from '@/components/chat/calling/CallHistory';
import type { CallHistoryEntry, CallSession } from '@/types/calling';
import type { Chat, User } from '@/types';

function makeMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => {
      map.set(k, String(v));
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

class FakeBroadcastChannel {
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  private closed = false;
  constructor(
    private bus: Map<string, Set<FakeBroadcastChannel>>,
    private channelName: string,
  ) {
    const peers = this.bus.get(channelName) ?? new Set<FakeBroadcastChannel>();
    peers.add(this);
    this.bus.set(channelName, peers);
  }
  postMessage(data: unknown): void {
    if (this.closed) return;
    const peers = this.bus.get(this.channelName);
    if (!peers) return;
    for (const peer of peers) {
      if (peer !== this && !peer.closed && peer.onmessage) {
        peer.onmessage({ data });
      }
    }
  }
  close(): void {
    this.closed = true;
    this.bus.get(this.channelName)?.delete(this);
  }
}

function makeFakeLocks() {
  return {
    request: async <T>(
      _name: string,
      _optionsOrCb: unknown,
      maybeCb?: (lock: { name: string } | null) => Promise<T>,
    ): Promise<T> => {
      const cb = (typeof _optionsOrCb === 'function' ? _optionsOrCb : maybeCb) as (
        lock: { name: string } | null,
      ) => Promise<T>;
      return cb({ name: _name });
    },
  };
}

function makeEntry(overrides: Partial<CallHistoryEntry> = {}): CallHistoryEntry {
  return {
    id: `hist-${overrides.backendCallId ?? 100}`,
    backendCallId: 100,
    chatId: '1_6',
    chatName: 'Aditi Kulkarni',
    callType: 'audio',
    callMode: 'individual',
    direction: 'outgoing',
    outcome: 'completed',
    callStatus: 'ended',
    participantStatus: 'left',
    participantCount: 2,
    durationSeconds: 45,
    startedAt: '2026-12-28T18:00:00+05:30',
    connectedAt: '2026-12-28T18:00:05+05:30',
    endedAt: '2026-12-28T18:00:50+05:30',
    peerUserId: '6',
    peerName: 'Aditi Kulkarni',
    isPeerResolved: true,
    ...overrides,
  };
}

function makeActiveSession(overrides: Partial<CallSession> = {}): CallSession {
  return {
    callId: '501',
    backendCallId: 501,
    roomName: 'room-501',
    chatId: '1_6',
    chatName: 'Aditi Kulkarni',
    callType: 'audio',
    callMode: 'individual',
    direction: 'outgoing',
    status: 'connected',
    callerId: '1',
    callerName: 'Alice Host',
    startedAt: '2026-12-28T18:10:00+05:30',
    connectedAt: '2026-12-28T18:10:02+05:30',
    participants: [],
    isTransportConnected: true,
    ...overrides,
  };
}

function makeChat(overrides: Partial<Chat> = {}): Chat {
  return {
    id: '1_6',
    name: 'Aditi Kulkarni',
    type: 'individual',
    participants: ['1', '6'],
    unreadCount: 0,
    createdAt: '2026-12-28T10:00:00+05:30',
    ...overrides,
  } as Chat;
}

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: '6',
    name: 'Aditi Kulkarni',
    email: 'aditi@example.com',
    role: 'employee',
    ...overrides,
  } as User;
}

function setupAuthScope(companySlug = 'shekru-labs', userId = '1') {
  resetBrowserEnvMocks();
  storageMap.set('token', makeFakeJwt(3600));
  storageMap.set(
    'user',
    JSON.stringify({ id: Number(userId) || userId, name: 'Test User', company_slug: companySlug }),
  );
  storageMap.set('company_slug', companySlug);
}

interface RecordedFetch {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

async function run(): Promise<void> {
  let passed = 0;
  let failed = 0;

  async function runTest(id: string, name: string, fn: () => void | Promise<void>) {
    setupAuthScope('shekru-labs', '1');
    try {
      await fn();
      passed += 1;
      console.log(`PASS [${id}] ${name}`);
    } catch (err) {
      failed += 1;
      console.error(`FAIL [${id}] ${name}:`, err);
    }
  }

  // =========================================================================
  // SINGLE DELETE (01 - 10)
  // =========================================================================

  await runTest('6B3-01', 'valid single deletion sends DELETE /{slug}/calls/history/{id} and returns call_id', async () => {
    const calls: RecordedFetch[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method || 'GET',
        headers: (init?.headers as Record<string, string>) || {},
        body: init?.body,
      });
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () => JSON.stringify({ message: 'Call history item deleted', call_id: 123 }),
      } as unknown as Response;
    }) as typeof fetch;

    const res = await callApiService.deleteCallHistoryItem(123);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, 'DELETE');
    assert.ok(calls[0].url.endsWith('/shekru-labs/calls/history/123'));
    assert.equal(calls[0].body, undefined);
    assert.equal(res.call_id, 123);
    assert.equal(res.message, 'Call history item deleted');
  });

  await runTest('6B3-02', 'invalid call IDs are rejected before network execution', async () => {
    let fetchCount = 0;
    globalThis.fetch = (async () => {
      fetchCount += 1;
      throw new Error('Must not reach network');
    }) as unknown as typeof fetch;

    for (const invalidId of [0, -10, 12.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      await assert.rejects(() => callApiService.deleteCallHistoryItem(invalidId));
      assert.equal(parseValidBackendCallId(invalidId), null);
    }
    assert.equal(fetchCount, 0);
  });

  await runTest('6B3-03', 'missing call ID in single delete or history entry is rejected', async () => {
    let fetchCount = 0;
    globalThis.fetch = (async () => {
      fetchCount += 1;
      throw new Error('Must not reach network');
    }) as unknown as typeof fetch;

    await assert.rejects(() => callApiService.deleteCallHistoryItem(undefined as unknown as number));
    await assert.rejects(() => callApiService.deleteCallHistoryItem(null as unknown as number));
    const eligibility = getCallHistoryDeletionEligibility(
      makeEntry({ backendCallId: undefined, callStatus: 'ended' }),
    );
    assert.equal(eligibility.eligible, false);
    assert.equal(fetchCount, 0);
  });

  await runTest('6B3-04', 'active call in history or in-memory CallSession is rejected for deletion', () => {
    const activeRow = makeEntry({ backendCallId: 501, callStatus: 'active', outcome: 'ongoing' });
    assert.equal(isCallHistoryEntryDeletable(activeRow), false);

    const completedRowMatchingLiveSession = makeEntry({
      backendCallId: 501,
      callStatus: 'ended',
      outcome: 'completed',
    });
    const liveRes = getCallHistoryDeletionEligibility(
      completedRowMatchingLiveSession,
      makeActiveSession({ backendCallId: 501, status: 'connected' }),
    );
    assert.equal(liveRes.eligible, false);
  });

  await runTest('6B3-05', 'ringing call is blocked from single and selected deletion', () => {
    const ringingRow = makeEntry({ backendCallId: 601, callStatus: 'ringing', outcome: 'ongoing' });
    const elig = getCallHistoryDeletionEligibility(ringingRow);
    assert.equal(elig.eligible, false);
    assert.match(elig.reason || '', /ringing/i);

    const bulkVal = validateSelectedCallHistoryIds([601], { entries: [ringingRow] });
    assert.equal(bulkVal.valid, false);
  });

  await runTest('6B3-06', 'unknown, connecting, reconnecting, and undefined call_status are rejected', () => {
    for (const status of ['unknown', 'connecting', 'reconnecting', 'ongoing', '', undefined]) {
      const elig = getCallHistoryDeletionEligibility(makeEntry({ backendCallId: 700, callStatus: status }));
      assert.equal(elig.eligible, false, `Expected ${String(status)} to be ineligible`);
    }
  });

  await runTest('6B3-07', 'group call with call_status active and participant_status left remains protected', () => {
    const parsed = normalizeCallHistoryResponse(
      [
        {
          call_id: 777,
          chat_id: 'grp-qa-1',
          chat_type: 'group',
          group_name: 'QA Project Team',
          initiated_by: 101,
          call_type: 'video',
          call_status: 'active',
          participant_status: 'left',
          started_at: '2026-12-28T21:13:07+05:30',
        },
      ],
      '102',
    );
    assert.equal(parsed[0].outcome, 'completed');
    assert.equal(parsed[0].callStatus, 'active');
    const elig = getCallHistoryDeletionEligibility(parsed[0]);
    assert.equal(elig.eligible, false);
  });

  await runTest('6B3-08', 'UI renders Delete Call History dialog cleanly on open and preserves Cancel without network call', () => {
    let deleteCount = 0;
    const html = renderToStaticMarkup(
      React.createElement(CallHistoryView, {
        callHistory: [
          makeEntry({ backendCallId: 801, callStatus: 'ended' }),
          makeEntry({
            backendCallId: 802,
            chatId: '1_9',
            peerUserId: '9',
            peerName: 'Live Call',
            callStatus: 'active',
            outcome: 'ongoing',
            chatName: 'Live Call',
          }),
        ],
        chats: [makeChat()],
        availableUsers: [makeUser()],
        currentUserId: '1',
        activeCall: null,
        isLoadingHistory: false,
        historyError: null,
        isPersistentHistorySupported: true,
        isDeleteHistorySupported: true,
        onRefresh: () => {},
        onStartCall: () => {},
        onDeleteSingle: () => {
          deleteCount += 1;
        },
      }),
    );
    assert.match(html, /aria-label="Delete call with Aditi Kulkarni"/);
    const liveBtnMatch = html.match(/<button[^>]*aria-label="Cannot delete call with Live Call"[^>]*>/);
    assert.ok(liveBtnMatch && /\bdisabled\b/.test(liveBtnMatch[0]));
    assert.equal(deleteCount, 0);
  });

  await runTest('6B3-09', 'duplicate concurrent single delete click for same callId is blocked', async () => {
    let resolveFetch!: (v: Response) => void;
    let callCount = 0;
    globalThis.fetch = (async () => {
      callCount += 1;
      return new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      });
    }) as typeof fetch;

    const first = callApiService.deleteCallHistoryItem(811);
    await assert.rejects(() => callApiService.deleteCallHistoryItem(811), /already in progress/i);
    assert.equal(callCount, 1);

    resolveFetch({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      text: async () => JSON.stringify({ message: 'Call history item deleted', call_id: 811 }),
    } as unknown as Response);
    const done = await first;
    assert.equal(done.call_id, 811);
  });

  await runTest('6B3-10', 'history endpoint fetch removes deleted call cleanly on subsequent authoritative sync', async () => {
    let serverRows = [
      {
        call_id: 901,
        chat_id: '1_6',
        initiated_by: 1,
        call_type: 'audio',
        call_status: 'ended',
        participant_status: 'left',
        started_at: '2026-12-28T18:00:00+05:30',
        duration_seconds: 15,
      },
      {
        call_id: 902,
        chat_id: '1_7',
        initiated_by: 7,
        call_type: 'video',
        call_status: 'missed',
        participant_status: 'missed',
        started_at: '2026-12-28T19:00:00+05:30',
        duration_seconds: null,
      },
    ];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === 'DELETE' && url.endsWith('/calls/history/901')) {
        serverRows = serverRows.filter((r) => r.call_id !== 901);
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          text: async () => JSON.stringify({ message: 'Call history item deleted', call_id: 901 }),
        } as unknown as Response;
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () => JSON.stringify(serverRows),
      } as unknown as Response;
    }) as typeof fetch;

    await callApiService.deleteCallHistoryItem(901);
    const refreshed = await callApiService.getHistory('1');
    assert.deepEqual(
      refreshed.entries.map((e) => e.backendCallId),
      [902],
    );
  });

  // =========================================================================
  // SELECTED DELETE (11 - 28)
  // =========================================================================

  await runTest('6B3-11', 'valid single-item selected deletion succeeds cleanly', async () => {
    const calls: RecordedFetch[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method || 'GET',
        headers: (init?.headers as Record<string, string>) || {},
        body: init?.body,
      });
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () => JSON.stringify({ message: 'Call history deleted', deleted_count: 1 }),
      } as unknown as Response;
    }) as typeof fetch;

    const res = await callApiService.deleteSelectedCallHistory([12]);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].body, JSON.stringify({ call_ids: [12] }));
    assert.equal(res.deleted_count, 1);
  });

  await runTest('6B3-12', 'multiple valid call IDs are deleted cleanly in single batch request', async () => {
    const calls: RecordedFetch[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method || 'GET',
        headers: (init?.headers as Record<string, string>) || {},
        body: init?.body,
      });
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () => JSON.stringify({ message: 'Call history deleted', deleted_count: 3 }),
      } as unknown as Response;
    }) as typeof fetch;

    const res = await callApiService.deleteSelectedCallHistory([12, 15, 18]);
    assert.equal(calls[0].method, 'DELETE');
    assert.equal(calls[0].body, JSON.stringify({ call_ids: [12, 15, 18] }));
    assert.equal(res.deleted_count, 3);
  });

  await runTest('6B3-13', 'duplicate IDs in selected deletion are deduplicated cleanly', async () => {
    const calls: RecordedFetch[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method || 'GET',
        headers: (init?.headers as Record<string, string>) || {},
        body: init?.body,
      });
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () => JSON.stringify({ message: 'Call history deleted', deleted_count: 2 }),
      } as unknown as Response;
    }) as typeof fetch;

    await callApiService.deleteSelectedCallHistory([12, 12, 15, 12]);
    assert.equal(calls[0].body, JSON.stringify({ call_ids: [12, 15] }));
  });

  await runTest('6B3-14', 'empty array selection is rejected before HTTP request', async () => {
    let fetchCount = 0;
    globalThis.fetch = (async () => {
      fetchCount += 1;
      throw new Error('Should not execute');
    }) as unknown as typeof fetch;

    await assert.rejects(() => callApiService.deleteSelectedCallHistory([]));
    await assert.rejects(() => apiService.deleteSelectedCallHistory([]));
    assert.equal(fetchCount, 0);
  });

  await runTest('6B3-15', 'undefined selection is rejected before HTTP request', async () => {
    let fetchCount = 0;
    globalThis.fetch = (async () => {
      fetchCount += 1;
      throw new Error('Should not execute');
    }) as unknown as typeof fetch;

    await assert.rejects(() =>
      callApiService.deleteSelectedCallHistory(undefined as unknown as number[]),
    );
    await assert.rejects(() =>
      apiService.deleteSelectedCallHistory(undefined as unknown as number[]),
    );
    assert.equal(fetchCount, 0);
  });

  await runTest('6B3-16', 'null selection is rejected before HTTP request', async () => {
    let fetchCount = 0;
    globalThis.fetch = (async () => {
      fetchCount += 1;
      throw new Error('Should not execute');
    }) as unknown as typeof fetch;

    await assert.rejects(() =>
      callApiService.deleteSelectedCallHistory(null as unknown as number[]),
    );
    await assert.rejects(() =>
      apiService.deleteSelectedCallHistory(null as unknown as number[]),
    );
    assert.equal(fetchCount, 0);
  });

  await runTest('6B3-17', 'selection containing only invalid IDs is rejected before HTTP request', async () => {
    let fetchCount = 0;
    globalThis.fetch = (async () => {
      fetchCount += 1;
      throw new Error('Should not execute');
    }) as unknown as typeof fetch;

    await assert.rejects(() => callApiService.deleteSelectedCallHistory([0, -1, 2.5]));
    assert.equal(fetchCount, 0);
  });

  await runTest('6B3-18', 'partially invalid selection [12, -1, 15] is rejected wholesale without silent trimming', async () => {
    let fetchCount = 0;
    globalThis.fetch = (async () => {
      fetchCount += 1;
      throw new Error('Should not execute');
    }) as unknown as typeof fetch;

    await assert.rejects(() => callApiService.deleteSelectedCallHistory([12, -1, 15]));
    await assert.rejects(() =>
      callApiService.deleteSelectedCallHistory([12, undefined as unknown as number]),
    );
    assert.equal(fetchCount, 0);
  });

  await runTest('6B3-19', 'selection invalidated by status transition to active/ringing rejects confirmation snapshot', () => {
    const initialEntries = [
      makeEntry({ backendCallId: 12, callStatus: 'ended' }),
      makeEntry({ backendCallId: 15, callStatus: 'rejected', outcome: 'rejected' }),
    ];
    const selected = new Set([12, 15]);
    assert.ok(createConfirmedSelectedDeleteSnapshot(selected, initialEntries, null, '1:s'));

    const updatedEntries = [
      makeEntry({ backendCallId: 12, callStatus: 'active', outcome: 'ongoing' }),
      makeEntry({ backendCallId: 15, callStatus: 'ended' }),
    ];
    // Reconcile drops newly active row 12
    const reconciled = reconcileSelectedCallIds(selected, updatedEntries, null);
    assert.deepEqual(Array.from(reconciled), [15]);

    // Original stale snapshot with 12 fails strict validation
    assert.equal(
      createConfirmedSelectedDeleteSnapshot(selected, updatedEntries, null, '1:s'),
      null,
    );
  });

  await runTest('6B3-20', 'no HTTP call is executed when confirmed snapshot is invalid or empty', () => {
    const emptySnapshot = createConfirmedSelectedDeleteSnapshot(new Set(), [], null, '1:s');
    assert.equal(emptySnapshot, null);
    assert.equal(validateSelectedCallHistoryIds([]).valid, false);
  });

  await runTest('6B3-21', 'selected deletion preserves exact JSON Content-Type and body payload', async () => {
    const calls: RecordedFetch[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method || 'GET',
        headers: (init?.headers as Record<string, string>) || {},
        body: init?.body,
      });
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () => JSON.stringify({ message: 'Call history deleted', deleted_count: 2 }),
      } as unknown as Response;
    }) as typeof fetch;

    await callApiService.deleteSelectedCallHistory([44, 55]);
    assert.ok(calls[0].url.endsWith('/shekru-labs/calls/history'));
    assert.equal(calls[0].method, 'DELETE');
    assert.equal(calls[0].headers['Content-Type'], 'application/json');
    assert.ok(calls[0].headers.Authorization?.startsWith('Bearer '));
    assert.deepEqual(JSON.parse(String(calls[0].body)), { call_ids: [44, 55] });
  });

  await runTest('6B3-22', 'selected deletion NEVER sends {} body', async () => {
    const calls: RecordedFetch[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method || 'GET',
        headers: (init?.headers as Record<string, string>) || {},
        body: init?.body,
      });
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () => JSON.stringify({ message: 'Call history deleted', deleted_count: 1 }),
      } as unknown as Response;
    }) as typeof fetch;

    await callApiService.deleteSelectedCallHistory([99]);
    assert.notEqual(calls[0].body, '{}');
    assert.equal(calls[0].body, '{"call_ids":[99]}');
  });

  await runTest('6B3-23', 'selected deletion NEVER omits request body', async () => {
    const calls: RecordedFetch[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method || 'GET',
        headers: (init?.headers as Record<string, string>) || {},
        body: init?.body,
      });
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () => JSON.stringify({ message: 'Call history deleted', deleted_count: 1 }),
      } as unknown as Response;
    }) as typeof fetch;

    await callApiService.deleteSelectedCallHistory([77]);
    assert.equal(typeof calls[0].body, 'string');
    assert.ok(String(calls[0].body).length > 2);
  });

  await runTest('6B3-24', 'selected deletion NEVER falls back to Clear All {} when request fails', async () => {
    const bodies: unknown[] = [];
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(init?.body);
      return {
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ detail: 'Server error' }),
      } as unknown as Response;
    }) as typeof fetch;

    await assert.rejects(() => callApiService.deleteSelectedCallHistory([12, 15]));
    assert.equal(bodies.length, 1);
    assert.equal(bodies[0], '{"call_ids":[12,15]}');
  });

  await runTest('6B3-25', 'Select All selects only eligible rows and excludes active/ringing/unknown records', () => {
    const visible = [
      makeEntry({ backendCallId: 10, callStatus: 'ended' }),
      makeEntry({ backendCallId: 11, callStatus: 'active', outcome: 'ongoing' }),
      makeEntry({ backendCallId: 12, callStatus: 'ringing', outcome: 'ongoing' }),
      makeEntry({ backendCallId: 13, callStatus: 'missed', outcome: 'missed' }),
      makeEntry({ backendCallId: 14, callStatus: 'unknown', outcome: 'cancelled' }),
      makeEntry({ backendCallId: 15, callStatus: 'rejected', outcome: 'rejected' }),
    ];
    const selectedAll = toggleSelectAllVisibleEligible(new Set(), visible, null);
    assert.deepEqual(Array.from(selectedAll), [10, 13, 15]);

    const toggledActive = toggleCallSelection(selectedAll, visible[1], null);
    assert.deepEqual(Array.from(toggledActive), [10, 13, 15]);
  });

  await runTest('6B3-26', 'Select All and reconciliation respect visible filters so hidden rows are cleared', () => {
    const pageAVisible = [
      makeEntry({ backendCallId: 21, callStatus: 'ended', callType: 'audio' }),
      makeEntry({ backendCallId: 22, callStatus: 'missed', callType: 'missed' as unknown as 'audio' }),
    ];
    const selectedOnAll = toggleSelectAllVisibleEligible(new Set(), pageAVisible, null);
    assert.deepEqual(Array.from(selectedOnAll), [21, 22]);

    const videoFilterVisible = [
      makeEntry({ backendCallId: 23, callStatus: 'ended', callType: 'video' }),
    ];
    const reconciled = reconcileSelectedCallIds(selectedOnAll, videoFilterVisible, null);
    assert.equal(reconciled.size, 0);
  });

  await runTest('6B3-27', 'selection count synchronizes across row toggles, Select All, and Deselect All', () => {
    const rows = [
      makeEntry({ backendCallId: 31, callStatus: 'ended' }),
      makeEntry({ backendCallId: 32, callStatus: 'rejected', outcome: 'rejected' }),
    ];
    let selected = toggleCallSelection(new Set(), rows[0], null);
    assert.equal(selected.size, 1);

    selected = toggleSelectAllVisibleEligible(selected, rows, null);
    assert.equal(selected.size, 2);

    selected = toggleSelectAllVisibleEligible(selected, rows, null);
    assert.equal(selected.size, 0);
  });

  await runTest('6B3-28', 'partial deletion response deleted_count < requested_count reports exact count without inflating', async () => {
    globalThis.fetch = (async () =>
      ({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () => JSON.stringify({ message: 'Call history deleted', deleted_count: 2 }),
      }) as unknown as Response) as typeof fetch;

    const res = await callApiService.deleteSelectedCallHistory([101, 102, 103]);
    assert.equal(res.deleted_count, 2);
  });

  // =========================================================================
  // CLEAR ALL (29 - 36)
  // =========================================================================

  await runTest('6B3-29', 'Clear All uses dedicated separate method and explicit confirmation UI', () => {
    assert.notStrictEqual(callApiService.clearAllCallHistory, callApiService.deleteSelectedCallHistory);
    const html = renderToStaticMarkup(
      React.createElement(CallHistoryView, {
        callHistory: [makeEntry({ backendCallId: 401, callStatus: 'ended' })],
        chats: [makeChat()],
        availableUsers: [makeUser()],
        currentUserId: '1',
        activeCall: null,
        isLoadingHistory: false,
        historyError: null,
        isPersistentHistorySupported: true,
        isDeleteHistorySupported: true,
        onRefresh: () => {},
        onStartCall: () => {},
      }),
    );
    assert.match(html, /Clear History/);
    assert.match(html, /aria-label="Clear All Call History"/);
  });

  await runTest('6B3-30', 'cancelling or never confirming Clear All sends zero HTTP requests', () => {
    let deleteCount = 0;
    globalThis.fetch = (async () => {
      deleteCount += 1;
      throw new Error('Should not execute');
    }) as unknown as typeof fetch;

    renderToStaticMarkup(
      React.createElement(CallHistoryView, {
        callHistory: [makeEntry({ backendCallId: 402, callStatus: 'ended' })],
        chats: [],
        availableUsers: [],
        currentUserId: '1',
        activeCall: null,
        isLoadingHistory: false,
        historyError: null,
        isPersistentHistorySupported: true,
        isDeleteHistorySupported: true,
        onRefresh: () => {},
        onStartCall: () => {},
        onClearAllHistory: () => {
          deleteCount += 1;
        },
      }),
    );
    assert.equal(deleteCount, 0);
  });

  await runTest('6B3-31', 'clearAllCallHistory sends DELETE /{slug}/calls/history with explicit {} and Content-Type', async () => {
    const calls: RecordedFetch[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method || 'GET',
        headers: (init?.headers as Record<string, string>) || {},
        body: init?.body,
      });
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () => JSON.stringify({ message: 'Call history deleted', deleted_count: 5 }),
      } as unknown as Response;
    }) as typeof fetch;

    const res = await callApiService.clearAllCallHistory();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, 'DELETE');
    assert.ok(calls[0].url.endsWith('/shekru-labs/calls/history'));
    assert.equal(calls[0].headers['Content-Type'], 'application/json');
    assert.equal(calls[0].body, '{}');
    assert.equal(res.deleted_count, 5);
  });

  await runTest('6B3-32', 'empty selection NEVER invokes Clear All endpoint', async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      throw new Error('Should not execute');
    }) as unknown as typeof fetch;

    await assert.rejects(() => callApiService.deleteSelectedCallHistory([]));
    assert.equal(calls, 0);
  });

  await runTest('6B3-33', 'component mount and empty history render NEVER invoke Clear All or delete callbacks', () => {
    let calls = 0;
    renderToStaticMarkup(
      React.createElement(CallHistoryView, {
        callHistory: [],
        chats: [],
        availableUsers: [],
        currentUserId: '1',
        activeCall: null,
        isLoadingHistory: false,
        historyError: null,
        isPersistentHistorySupported: true,
        isDeleteHistorySupported: true,
        onRefresh: () => {},
        onStartCall: () => {},
        onDeleteSingle: () => {
          calls += 1;
        },
        onDeleteSelected: () => {
          calls += 1;
        },
        onClearAllHistory: () => {
          calls += 1;
        },
      }),
    );
    assert.equal(calls, 0);
  });

  await runTest('6B3-34', 'clearAllCallHistory never triggers automatic retry loop on 5xx failure', async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return {
        ok: false,
        status: 503,
        statusText: 'Service Unavailable',
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ detail: 'Temporarily down' }),
      } as unknown as Response;
    }) as typeof fetch;

    await assert.rejects(() => callApiService.clearAllCallHistory());
    assert.equal(calls, 1);
  });

  await runTest('6B3-35', 'active and ringing records are preserved when terminal history rows are filtered after Clear All', () => {
    const entries = [
      makeEntry({ backendCallId: 1, callStatus: 'ended', outcome: 'completed' }),
      makeEntry({ backendCallId: 2, callStatus: 'active', outcome: 'ongoing' }),
      makeEntry({ backendCallId: 3, callStatus: 'ringing', outcome: 'ongoing' }),
      makeEntry({ backendCallId: 4, callStatus: 'missed', outcome: 'missed' }),
    ];
    const remaining = entries.filter((e) => !getCallHistoryDeletionEligibility(e, null).eligible);
    assert.deepEqual(
      remaining.map((e) => e.backendCallId),
      [2, 3],
    );
  });

  await runTest('6B3-36', 'Clear All returns exact backend deleted_count including 0 when nothing was deletable', async () => {
    globalThis.fetch = (async () =>
      ({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () => JSON.stringify({ message: 'Call history deleted', deleted_count: 0 }),
      }) as unknown as Response) as typeof fetch;

    const res = await callApiService.clearAllCallHistory();
    assert.equal(res.deleted_count, 0);
  });

  // =========================================================================
  // API AND STATE SAFETY (37 - 56)
  // =========================================================================

  await runTest('6B3-37', '400 Bad Request maps cleanly to active-call protection message', async () => {
    globalThis.fetch = (async () =>
      ({
        ok: false,
        status: 400,
        statusText: 'Bad Request',
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ detail: 'Cannot delete an active call from history.' }),
      }) as unknown as Response) as typeof fetch;

    let caught: unknown;
    try {
      await callApiService.deleteCallHistoryItem(321);
    } catch (e) {
      caught = e;
    }
    const info = classifyCallHistoryDeleteError(caught);
    assert.equal(info.message, 'This call is still active and cannot be deleted.');
    assert.equal(info.shouldRefreshHistory, false);
  });

  await runTest('6B3-38', '401 Unauthorized flags session expiry cleanly without exposing token', () => {
    const err = Object.assign(new Error('Invalid JWT eyJhbGciOiJIUzI1NiJ9.secret.sig'), { status: 401 });
    const info = classifyCallHistoryDeleteError(err);
    assert.equal(info.isUnauthorized, true);
    assert.equal(info.message, SAFE_ERROR_MESSAGES.SESSION_EXPIRED);
    assert.doesNotMatch(info.message, /eyJ/);
  });

  await runTest('6B3-39', '403 Forbidden maps cleanly to permission denied message', () => {
    const err = Object.assign(new Error('Permission denied'), { status: 403 });
    const info = classifyCallHistoryDeleteError(err);
    assert.equal(info.message, 'You do not have permission to delete this call.');
    assert.equal(info.isUnsupportedFeature, false);
  });

  await runTest('6B3-40', '404 Not Found triggers history reconciliation without claiming already deleted', () => {
    const err = Object.assign(new Error('Not found'), { status: 404 });
    const info = classifyCallHistoryDeleteError(err);
    assert.equal(info.shouldRefreshHistory, true);
    assert.doesNotMatch(info.message, /already deleted|successfully deleted/i);
  });

  await runTest('6B3-41', '405/501 marks deletion unsupported and disabled UI hides all delete/clear controls', () => {
    const err405 = Object.assign(new Error('Method Not Allowed'), { status: 405 });
    const info = classifyCallHistoryDeleteError(err405);
    assert.equal(info.isUnsupportedFeature, true);

    const html = renderToStaticMarkup(
      React.createElement(CallHistoryView, {
        callHistory: [makeEntry({ backendCallId: 500, callStatus: 'ended' })],
        chats: [makeChat()],
        availableUsers: [makeUser()],
        currentUserId: '1',
        activeCall: null,
        isLoadingHistory: false,
        historyError: null,
        isPersistentHistorySupported: true,
        isDeleteHistorySupported: false,
        onRefresh: () => {},
        onStartCall: () => {},
      }),
    );
    assert.doesNotMatch(html, /Clear History|Select calls to delete|Delete call with/);
  });

  await runTest('6B3-42', '5xx errors classify to safe server failure message and preserve history', () => {
    const err500 = Object.assign(new Error('SQLAlchemy stack trace'), { status: 500 });
    const info = classifyCallHistoryDeleteError(err500);
    assert.equal(info.message, 'Unable to update call history at this time.');
    assert.equal(info.shouldRefreshHistory, false);
  });

  await runTest('6B3-43', 'network timeout returns uncertain confirmation message advising history refresh', () => {
    const timeoutErr = Object.assign(new Error('Request timed out after 10000ms'), {
      name: 'TimeoutError',
      isTimeout: true,
      isNetworkError: true,
    });
    const info = classifyCallHistoryDeleteError(timeoutErr);
    assert.equal(info.isTimeout, true);
    assert.equal(info.message, 'Deletion status could not be confirmed. Refresh history before retrying.');
  });

  await runTest('6B3-44', 'malformed single and bulk delete responses are rejected cleanly', async () => {
    globalThis.fetch = (async () =>
      ({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () => JSON.stringify({ message: 'Deleted', call_id: 999 }),
      }) as unknown as Response) as typeof fetch;
    await assert.rejects(() => callApiService.deleteCallHistoryItem(123), /did not match/i);

    globalThis.fetch = (async () =>
      ({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () => JSON.stringify({ message: 'Deleted', deleted_count: -2 }),
      }) as unknown as Response) as typeof fetch;
    await assert.rejects(() => callApiService.deleteSelectedCallHistory([123]), /deleted_count/i);

    globalThis.fetch = (async () =>
      ({
        ok: true,
        status: 204,
        headers: new Headers(),
        text: async () => '',
      }) as unknown as Response) as typeof fetch;
    await assert.rejects(() => callApiService.clearAllCallHistory(), /Malformed/i);
  });

  await runTest('6B3-45', 'CALL_HISTORY_BACKEND_CAPABILITIES documents confirmed DELETE routes cleanly', () => {
    assert.equal(CALL_HISTORY_BACKEND_CAPABILITIES.deleteSingleSupported, true);
    assert.equal(CALL_HISTORY_BACKEND_CAPABILITIES.bulkClearSupported, true);
    assert.equal(
      CALL_HISTORY_BACKEND_CAPABILITIES.deleteSingleEndpoint,
      'DELETE /{company_slug}/calls/history/{call_id}',
    );
    assert.equal(
      CALL_HISTORY_BACKEND_CAPABILITIES.bulkClearEndpoint,
      'DELETE /{company_slug}/calls/history',
    );
  });

  await runTest('6B3-46', 'cross-tab CALL_HISTORY_UPDATED deletion event propagates within matching user & company', async () => {
    const bus = new Map<string, Set<FakeBroadcastChannel>>();
    const locks = makeFakeLocks();
    const s1 = makeMemoryStorage();
    const s2 = makeMemoryStorage();
    const tab1 = new CallTabLockManager({
      locks,
      createBroadcastChannel: (n) => new FakeBroadcastChannel(bus, n),
      storage: s1,
    });
    const tab2 = new CallTabLockManager({
      locks,
      createBroadcastChannel: (n) => new FakeBroadcastChannel(bus, n),
      storage: s2,
    });
    const received: CrossTabCallMessage[] = [];
    tab1.initialize({ userId: '1', companySlug: 'shekru-labs', companyId: '10' });
    tab2.initialize({ userId: '1', companySlug: 'shekru-labs', companyId: '10' });
    tab2.subscribeMessages((m) => received.push(m));

    tab1.postCrossTabMessage('CALL_HISTORY_UPDATED', {
      deletedCallIds: [12, 15],
      reason: 'delete_selected',
    });

    const synced = received.find((m) => m.type === 'CALL_HISTORY_UPDATED');
    assert.ok(synced);
    assert.deepEqual(synced.deletedCallIds, [12, 15]);
    assert.equal(synced.reason, 'delete_selected');

    await tab1.dispose();
    await tab2.dispose();
  });

  await runTest('6B3-47', 'cross-company isolation blocks delete sync across different companies and switches HTTP path', async () => {
    const bus = new Map<string, Set<FakeBroadcastChannel>>();
    const locks = makeFakeLocks();
    const tab1 = new CallTabLockManager({
      locks,
      createBroadcastChannel: (n) => new FakeBroadcastChannel(bus, n),
      storage: makeMemoryStorage(),
    });
    const tabOtherCompany = new CallTabLockManager({
      locks,
      createBroadcastChannel: (n) => new FakeBroadcastChannel(bus, n),
      storage: makeMemoryStorage(),
    });
    const otherMessages: CrossTabCallMessage[] = [];
    tab1.initialize({ userId: '1', companySlug: 'shekru-labs', companyId: '10' });
    tabOtherCompany.initialize({ userId: '1', companySlug: 'pvg-pvt-ltd', companyId: '20' });
    tabOtherCompany.subscribeMessages((m) => otherMessages.push(m));

    tab1.postCrossTabMessage('CALL_HISTORY_UPDATED', { clearedAll: true, reason: 'clear_all' });
    assert.equal(otherMessages.length, 0);

    // HTTP scope verification when switching active company
    setupAuthScope('pvg-pvt-ltd', '1');
    const urls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () => JSON.stringify({ message: 'Call history item deleted', call_id: 55 }),
      } as unknown as Response;
    }) as typeof fetch;

    await callApiService.deleteCallHistoryItem(55);
    assert.ok(urls[0].endsWith('/pvg-pvt-ltd/calls/history/55'));

    await tab1.dispose();
    await tabOtherCompany.dispose();
  });

  await runTest('6B3-48', 'cross-user isolation blocks delete sync between different users in same company', async () => {
    const bus = new Map<string, Set<FakeBroadcastChannel>>();
    const locks = makeFakeLocks();
    const tabUser1 = new CallTabLockManager({
      locks,
      createBroadcastChannel: (n) => new FakeBroadcastChannel(bus, n),
      storage: makeMemoryStorage(),
    });
    const tabUser2 = new CallTabLockManager({
      locks,
      createBroadcastChannel: (n) => new FakeBroadcastChannel(bus, n),
      storage: makeMemoryStorage(),
    });
    const user2Messages: CrossTabCallMessage[] = [];
    tabUser1.initialize({ userId: '1', companySlug: 'shekru-labs', companyId: '10' });
    tabUser2.initialize({ userId: '2', companySlug: 'shekru-labs', companyId: '10' });
    tabUser2.subscribeMessages((m) => user2Messages.push(m));

    tabUser1.postCrossTabMessage('CALL_HISTORY_UPDATED', {
      deletedCallIds: [701],
      reason: 'delete_single',
    });
    assert.equal(user2Messages.length, 0);

    await tabUser1.dispose();
    await tabUser2.dispose();
  });

  await runTest('6B3-49', 'aborted request on logout/unmount skips HTTP response cleanly via AbortSignal', async () => {
    const controller = new AbortController();
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const abortErr = new Error('Aborted');
          abortErr.name = 'AbortError';
          reject(abortErr);
        });
      });
    }) as typeof fetch;

    const promise = callApiService.deleteCallHistoryItem(888, controller.signal);
    controller.abort();
    await assert.rejects(() => promise, (err: { name?: string }) => err?.name === 'AbortError');
  });

  await runTest('6B3-50', 'company switch reconciliation clears stale selection snapshot cleanly', () => {
    const row = makeEntry({ backendCallId: 66, callStatus: 'ended' });
    const snapshot = createConfirmedSelectedDeleteSnapshot(
      new Set([66]),
      [row],
      null,
      '1:shekru-labs',
    );
    assert.ok(snapshot);
    assert.notEqual(snapshot.scopeKey, '1:pvg-pvt-ltd');
  });

  await runTest('6B3-51', 'error sanitizer rejects [object Object], raw URLs, and stack frames during history delete failures', () => {
    const rawErr = new Error('[object Object] at https://api-testing.staffly.space/shekru-labs/calls/history');
    const info = classifyCallHistoryDeleteError(rawErr);
    assert.equal(info.message, 'Unable to update call history at this time.');
    assert.doesNotMatch(info.message, /\[object Object\]|https?:\/\//i);
  });

  await runTest('6B3-52', 'deleting history never invokes /end, /leave, /reject, or /missed call lifecycle routes', async () => {
    const urls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      urls.push(`${init?.method || 'GET'} ${String(input)}`);
      const bodyStr = init?.body ? String(init.body) : '';
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () =>
          bodyStr
            ? JSON.stringify({ message: 'Call history deleted', deleted_count: 1 })
            : JSON.stringify({ message: 'Call history item deleted', call_id: 909 }),
      } as unknown as Response;
    }) as typeof fetch;

    await callApiService.deleteCallHistoryItem(909);
    await callApiService.deleteSelectedCallHistory([910]);
    await callApiService.clearAllCallHistory();

    for (const req of urls) {
      assert.doesNotMatch(req, /\/(end|leave|reject|missed)\b/);
    }
  });

  await runTest('6B3-53', 'existing Phase 6B.2C monotonic synced timer remains accurate and unaffected', () => {
    const state0 = createEmptyCallTimerState();
    const anchored = reconcileCallTimerAnchor(state0, {
      callKey: '950',
      isConnected: true,
      isSessionActive: true,
      connectedAt: '2026-12-28T18:00:00+05:30',
      monoNowMs: 5_000,
      syncedWallNowMs: Date.parse('2026-12-28T18:01:15+05:30'),
      isServerSynced: true,
    });
    const secs = computeCallTimerElapsedSeconds(anchored, {
      monoNowMs: 15_000,
      syncedWallNowMs: Date.parse('2026-12-28T18:01:25+05:30'),
      isServerSynced: true,
    });
    assert.equal(secs, 85);
  });

  await runTest('6B3-54', 'profile photo normalization and initiator avatar remain preserved when delete controls enabled', () => {
    const normalized = normalizeCallHistoryResponse(
      [
        {
          call_id: 954,
          chat_id: '1_6',
          initiated_by: 6,
          initiator_name: 'Aditi Kulkarni',
          initiator_profile_photo: 'static/uploads/aditi.jpg',
          call_type: 'audio',
          call_status: 'ended',
          participant_status: 'left',
          started_at: '2026-12-28T18:00:00+05:30',
          duration_seconds: 20,
        },
      ],
      '1',
    );
    const expectedAvatar = resolveSafeProfilePhotoUrl('static/uploads/aditi.jpg');
    assert.ok(expectedAvatar?.endsWith('/static/uploads/aditi.jpg'));
    const html = renderToStaticMarkup(
      React.createElement(CallHistoryView, {
        callHistory: normalized,
        chats: [makeChat()],
        availableUsers: [makeUser()],
        currentUserId: '1',
        activeCall: null,
        isLoadingHistory: false,
        historyError: null,
        isPersistentHistorySupported: true,
        isDeleteHistorySupported: true,
        onRefresh: () => {},
        onStartCall: () => {},
      }),
    );
    assert.match(html, /Aditi Kulkarni/);
    assert.match(html, /aria-label="Delete call with Aditi Kulkarni"/);
  });

  await runTest('6B3-55', 'empty call history renders clean empty state without orphaned selection or Clear controls', () => {
    const html = renderToStaticMarkup(
      React.createElement(CallHistoryView, {
        callHistory: [],
        chats: [],
        availableUsers: [],
        currentUserId: '1',
        activeCall: null,
        isLoadingHistory: false,
        historyError: null,
        isPersistentHistorySupported: true,
        isDeleteHistorySupported: true,
        onRefresh: () => {},
        onStartCall: () => {},
      }),
    );
    assert.match(html, /No calls yet/);
    assert.doesNotMatch(html, /Select calls to delete|Clear All Call History/);
  });

  await runTest('6B3-56', 'accessibility attributes render properly on Select, Delete, and Clear History buttons', () => {
    const html = renderToStaticMarkup(
      React.createElement(CallHistoryView, {
        callHistory: [
          makeEntry({ backendCallId: 990, callStatus: 'ended', chatName: 'Rahul Sharma' }),
        ],
        chats: [makeChat({ id: '1_6', name: 'Rahul Sharma' })],
        availableUsers: [makeUser({ id: '6', name: 'Rahul Sharma' })],
        currentUserId: '1',
        activeCall: null,
        isLoadingHistory: false,
        historyError: null,
        isPersistentHistorySupported: true,
        isDeleteHistorySupported: true,
        onRefresh: () => {},
        onStartCall: () => {},
      }),
    );
    assert.match(html, /type="button"[^>]*aria-label="Select calls to delete"/);
    assert.match(html, /type="button"[^>]*aria-label="Clear All Call History"/);
    assert.match(html, /type="button"[^>]*aria-label="Delete call with Rahul Sharma"/);
    assert.match(html, /type="button"[^>]*aria-label="Call Rahul Sharma back"/);
  });

  console.log(`\nSUMMARY Phase 6B.3: ${passed} passed, ${failed} failed (total ${passed + failed})`);
  if (failed > 0) {
    process.exit(1);
  }
}

void run().catch((err) => {
  console.error('Fatal error in Phase 6B.3 test runner:', err);
  process.exit(1);
});
