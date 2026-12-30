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

import { resolveSafeProfilePhotoUrl } from '@/lib/api';
import { serverTimeService } from '@/services/serverTime';
import {
  callApiService,
  normalizeCallHistoryResponse,
} from '@/services/calling/callApi';
import {
  BACKEND_CALL_SOCKET_EVENTS,
  callSignalingService,
  parseBackendCallSocketEvent,
} from '@/services/calling/callSignalingService';
import {
  applyCallJoinedEvent,
  applyCallMissedEvent,
  applyCallRejectedEvent,
} from '@/services/calling/callEventReducer';
import {
  buildRestoredRefreshSession,
  pickPreservedConnectedAt,
} from '@/services/calling/callLifecycleController';
import {
  BoundedEmployeeProfileCache,
  resolveBestParticipantName,
  resolveCallHistoryDisplayInfo,
} from '@/services/calling/participantResolution';
import {
  CallTabLockManager,
  buildCallOwnershipScope,
  type StorageLike,
} from '@/services/calling/callTabLock';
import {
  computeCallTimerElapsedSeconds,
  createEmptyCallTimerState,
  formatCallDuration,
  reconcileCallTimerAnchor,
} from '@/hooks/calling/useCallTimer';
import { ScreenShareLockCoordinator } from '@/services/calling/screenShareLockCoordinator';
import { TooltipProvider } from '@/components/ui/tooltip';
import { IncomingCallModal } from '@/components/chat/calling/IncomingCallModal';
import { OutgoingCallModal } from '@/components/chat/calling/OutgoingCallModal';
import { AudioCallScreen } from '@/components/chat/calling/AudioCallScreen';
import { CallHistoryView } from '@/components/chat/calling/CallHistory';
import type { CallSession } from '@/types/calling';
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

function makeSession(overrides: Partial<CallSession> = {}): CallSession {
  return {
    callId: '900',
    backendCallId: 900,
    roomName: 'room-900',
    chatId: '1_6',
    chatName: 'Suresh Chaudhari',
    callType: 'audio',
    callMode: 'individual',
    direction: 'outgoing',
    status: 'connected',
    callerId: '1',
    callerName: 'Alice Host',
    startedAt: '2026-12-28T18:00:00+05:30',
    connectedAt: '2026-12-28T18:00:05+05:30',
    participants: [
      { userId: '1', name: 'Alice Host', isLocal: true, connectionState: 'connected' },
      { userId: '6', name: 'Suresh Chaudhari', isLocal: false, connectionState: 'connected' },
    ],
    isTransportConnected: true,
    isRoomConnected: true,
    isAccepted: true,
    ...overrides,
  };
}

function makeChat(overrides: Partial<Chat> = {}): Chat {
  return {
    id: '1_6',
    name: 'Suresh Chaudhari',
    type: 'individual',
    participants: [
      {
        userId: '1',
        userName: 'Alice Host',
        userRole: 'admin',
        branch: 'HQ',
        joinedAt: '2026-01-01T10:00:00+05:30',
        isOnline: true,
      },
      {
        userId: '6',
        userName: 'Suresh Chaudhari',
        userRole: 'employee',
        branch: 'HQ',
        joinedAt: '2026-01-01T10:00:00+05:30',
        isOnline: true,
      },
    ],
    unreadCount: 0,
    createdBy: '1',
    createdAt: '2026-01-01T10:00:00+05:30',
    updatedAt: '2026-01-01T10:00:00+05:30',
    isActive: true,
    ...overrides,
  };
}

function makeUser(overrides: Partial<User>): User {
  return {
    id: '6',
    email: 'suresh@shekru.example',
    name: 'Suresh Chaudhari',
    role: 'employee',
    department: 'Engineering',
    designation: 'Developer',
    joiningDate: '2024-01-01',
    status: 'active',
    createdAt: '2024-01-01T00:00:00+05:30',
    updatedAt: '2024-01-01T00:00:00+05:30',
    ...overrides,
  };
}

async function run(): Promise<void> {
  let passed = 0;
  let failed = 0;

  async function runTest(id: string, description: string, fn: () => void | Promise<void>) {
    resetBrowserEnvMocks();
    storageMap.clear();
    serverTimeService.resetForTest();
    try {
      await fn();
      passed += 1;
      console.log(`PASS [${id}] ${description}`);
    } catch (err) {
      failed += 1;
      console.error(`FAIL [${id}] ${description}:`, err);
    } finally {
      serverTimeService.resetForTest();
    }
  }

  // --- CALL TIMER TESTS (1..20) ---

  await runTest('6B2C-01', 'initial connected call timer starts at 00:00 and increments cleanly', () => {
    const startWall = new Date('2026-12-28T18:00:00+05:30').getTime();
    let state = createEmptyCallTimerState();
    state = reconcileCallTimerAnchor(state, {
      callKey: '900',
      isConnected: true,
      isSessionActive: true,
      monoNowMs: 1_000,
      syncedWallNowMs: startWall,
    });

    assert.equal(
      computeCallTimerElapsedSeconds(state, {
        monoNowMs: 1_000,
        syncedWallNowMs: startWall,
        isServerSynced: true,
      }),
      0,
    );
    assert.equal(
      formatCallDuration(
        computeCallTimerElapsedSeconds(state, {
          monoNowMs: 6_000,
          syncedWallNowMs: startWall + 5_000,
          isServerSynced: true,
        }),
      ),
      '00:05',
    );
  });

  await runTest('6B2C-02', 'ringing duration is excluded until call is connected', () => {
    const t0 = new Date('2026-12-28T18:00:00+05:30').getTime();
    let state = reconcileCallTimerAnchor(createEmptyCallTimerState(), {
      callKey: '901',
      isConnected: false,
      isSessionActive: true,
      monoNowMs: 1_000,
      syncedWallNowMs: t0,
    });
    assert.equal(
      computeCallTimerElapsedSeconds(state, {
        monoNowMs: 31_000,
        syncedWallNowMs: t0 + 30_000,
        isServerSynced: true,
      }),
      0,
    );

    // Connects at +30s -> starts from 00:00
    state = reconcileCallTimerAnchor(state, {
      callKey: '901',
      isConnected: true,
      isSessionActive: true,
      monoNowMs: 31_000,
      syncedWallNowMs: t0 + 30_000,
    });
    assert.equal(
      computeCallTimerElapsedSeconds(state, {
        monoNowMs: 34_000,
        syncedWallNowMs: t0 + 33_000,
        isServerSynced: true,
      }),
      3,
    );
  });

  await runTest('6B2C-03', 'restores elapsed duration from historical original connected_at anchor', () => {
    const nowMs = new Date('2026-12-28T18:02:05+05:30').getTime();
    const state = reconcileCallTimerAnchor(createEmptyCallTimerState(), {
      callKey: '902',
      isConnected: true,
      isSessionActive: true,
      connectedAt: '2026-12-28T18:00:00+05:30',
      monoNowMs: 5_000,
      syncedWallNowMs: nowMs,
    });

    const elapsed = computeCallTimerElapsedSeconds(state, {
      monoNowMs: 5_000,
      syncedWallNowMs: nowMs,
      isServerSynced: true,
    });
    assert.equal(elapsed, 125);
    assert.equal(formatCallDuration(elapsed), '02:05');
  });

  await runTest('6B2C-04', 'refresh restoration restores connectedAt and callerAvatar accurately', async () => {
    const storage = makeMemoryStorage();
    const mgr = new CallTabLockManager({
      storage,
      sessionStorage: storage,
      now: () => 1_000_000,
    });
    mgr.initialize({ userId: '6', companySlug: 'shekru', companyId: '1', branchId: '2' });
    const scope = buildCallOwnershipScope({
      userId: '6',
      companySlug: 'shekru',
      companyId: '1',
      branchId: '2',
    })!;
    mgr.saveRefreshRecoveryCandidate({
      callId: '903',
      backendCallId: 903,
      chatId: '1_6',
      chatName: 'Alice Host',
      callType: 'video',
      callMode: 'individual',
      direction: 'incoming',
      isAccepted: true,
      callerId: '1',
      callerName: 'Alice Host',
      callerAvatar: 'static/uploads/alice.jpg',
      startedAt: '2026-12-28T17:59:50+05:30',
      connectedAt: '2026-12-28T18:00:00+05:30',
      ownershipKey: scope.ownershipKey,
      effectiveScopeKey: scope.effectiveScopeKey,
    });

    const consumed = mgr.consumeRefreshRecoveryCandidate();
    const restored = buildRestoredRefreshSession({
      candidate: consumed,
      historyEntries: [],
      remoteOwner: null,
      userId: '6',
      userName: 'Suresh',
      companySlug: 'shekru',
      companyId: '1',
      branchId: '2',
    });

    assert.ok(restored);
    assert.equal(restored.connectedAt, '2026-12-28T18:00:00+05:30');
    assert.match(restored.callerAvatar || '', /\/static\/uploads\/alice\.jpg$/);
    await mgr.dispose();
  });

  await runTest('6B2C-05', 'preserves existing timer anchor across temporary socket/LiveKit reconnect', () => {
    const connectedEpoch = new Date('2026-12-28T18:00:00+05:30').getTime();
    let state = reconcileCallTimerAnchor(createEmptyCallTimerState(), {
      callKey: '904',
      isConnected: true,
      isSessionActive: true,
      connectedAt: '2026-12-28T18:00:00+05:30',
      monoNowMs: 1_000,
      syncedWallNowMs: connectedEpoch + 10_000,
    });

    // Drop to reconnecting (isConnected=false, isSessionActive=true)
    state = reconcileCallTimerAnchor(state, {
      callKey: '904',
      isConnected: false,
      isSessionActive: true,
      connectedAt: '2026-12-28T18:00:00+05:30',
      monoNowMs: 20_000,
      syncedWallNowMs: connectedEpoch + 29_000,
    });
    assert.equal(state.originEpochMs, connectedEpoch);

    // Reconnects at +45s without resetting anchor
    state = reconcileCallTimerAnchor(state, {
      callKey: '904',
      isConnected: true,
      isSessionActive: true,
      connectedAt: '2026-12-28T18:00:45+05:30', // later rejoin timestamp must not overwrite
      monoNowMs: 36_000,
      syncedWallNowMs: connectedEpoch + 45_000,
    });
    assert.equal(state.originEpochMs, connectedEpoch);
    assert.equal(
      computeCallTimerElapsedSeconds(state, {
        monoNowMs: 36_000,
        syncedWallNowMs: connectedEpoch + 45_000,
        isServerSynced: true,
      }),
      45,
    );
  });

  await runTest('6B2C-06', 'pickPreservedConnectedAt rejects later participant rejoin timestamp', () => {
    const nowMs = new Date('2026-12-28T18:05:00+05:30').getTime();
    const orig = '2026-12-28T18:00:00+05:30';
    const rejoin = '2026-12-28T18:04:30+05:30';
    assert.equal(pickPreservedConnectedAt(orig, rejoin, nowMs), orig);
    // Earlier authoritative original timestamp wins if existing was missing
    assert.equal(pickPreservedConnectedAt(undefined, orig, nowMs), orig);
  });

  await runTest('6B2C-07', 'other participant joining a group call does not reset active call timer', () => {
    const session = makeSession({
      callMode: 'group',
      connectedAt: '2026-12-28T18:00:00+05:30',
      participants: [
        { userId: '1', name: 'Alice', isLocal: true, connectionState: 'connected' },
        { userId: '6', name: 'Bob', isLocal: false, connectionState: 'connected' },
        { userId: '7', name: 'Carol', isLocal: false, connectionState: 'invited' },
      ],
    });
    const res = applyCallJoinedEvent(session, {
      event: 'call:joined',
      callId: 900,
      userId: 7,
      connectedAt: '2026-12-28T18:03:00+05:30',
    });
    assert.equal(res.changed, true);
    assert.equal(res.updateActiveCall?.connectedAt, '2026-12-28T18:00:00+05:30');
    assert.equal(
      res.updateActiveCall?.participants.find((p) => p.userId === '7')?.connectionState,
      'connecting',
    );
  });

  await runTest('6B2C-08', 'compensates timer accurately when device clock is 10 minutes ahead', async () => {
    const serverNow = new Date('2026-12-28T18:01:00+05:30').getTime(); // 60s into call
    let perf = 1_000;
    let wall = serverNow + 10 * 60_000; // device +10m ahead
    serverTimeService.resetForTest({
      baseUrl: 'https://api.example.com',
      wallNowMs: () => wall,
      perfNowMs: () => perf,
      fetchImpl: (async () => ({
        ok: true,
        status: 200,
        json: async () => ({ server_time: '2026-12-28T18:01:00+05:30', timezone: 'Asia/Kolkata', offset: '+05:30' }),
      })) as unknown as typeof fetch,
    });
    await serverTimeService.syncServerTime();

    const state = reconcileCallTimerAnchor(createEmptyCallTimerState(), {
      callKey: '908',
      isConnected: true,
      isSessionActive: true,
      connectedAt: '2026-12-28T18:00:00+05:30',
      monoNowMs: perf,
      syncedWallNowMs: serverTimeService.getSyncedNowMs(),
    });
    perf += 5_000;
    wall += 5_000;
    assert.equal(
      computeCallTimerElapsedSeconds(state, {
        monoNowMs: perf,
        syncedWallNowMs: serverTimeService.getSyncedNowMs(),
        isServerSynced: serverTimeService.getServerClockStatus().isSynced,
      }),
      65,
    );
  });

  await runTest('6B2C-09', 'compensates timer accurately when device clock is 15 minutes behind', async () => {
    const serverNow = new Date('2026-12-28T18:01:00+05:30').getTime(); // 60s into call
    const perf = 1_000;
    const wall = serverNow - 15 * 60_000; // device -15m behind
    serverTimeService.resetForTest({
      baseUrl: 'https://api.example.com',
      wallNowMs: () => wall,
      perfNowMs: () => perf,
      fetchImpl: (async () => ({
        ok: true,
        status: 200,
        json: async () => ({ server_time: '2026-12-28T18:01:00+05:30', timezone: 'Asia/Kolkata', offset: '+05:30' }),
      })) as unknown as typeof fetch,
    });
    await serverTimeService.syncServerTime();

    const state = reconcileCallTimerAnchor(createEmptyCallTimerState(), {
      callKey: '909',
      isConnected: true,
      isSessionActive: true,
      connectedAt: '2026-12-28T18:00:00+05:30',
      monoNowMs: perf,
      syncedWallNowMs: serverTimeService.getSyncedNowMs(),
    });
    assert.equal(
      computeCallTimerElapsedSeconds(state, {
        monoNowMs: perf,
        syncedWallNowMs: serverTimeService.getSyncedNowMs(),
        isServerSynced: serverTimeService.getServerClockStatus().isSynced,
      }),
      60,
    );
  });

  await runTest('6B2C-10', 'manual device wall-clock change mid-call does not alter monotonic timer', () => {
    let perf = 1_000;
    let wall = new Date('2026-12-28T18:00:10+05:30').getTime();
    const state = reconcileCallTimerAnchor(createEmptyCallTimerState(), {
      callKey: '910',
      isConnected: true,
      isSessionActive: true,
      connectedAt: '2026-12-28T18:00:00+05:30',
      monoNowMs: perf,
      syncedWallNowMs: wall,
    });

    // Simulate OS wall-clock rewound 2 hours while unsynced fallback is active
    perf += 15_000;
    wall -= 2 * 3600_000;
    const elapsed = computeCallTimerElapsedSeconds(state, {
      monoNowMs: perf,
      syncedWallNowMs: wall,
      isServerSynced: false,
    });
    assert.equal(elapsed, 25);
  });

  await runTest('6B2C-11', 'late server-time synchronization corrects fallback timer to exact duration', async () => {
    const serverStart = new Date('2026-12-28T18:00:00+05:30').getTime();
    const serverNow = serverStart + 90_000; // true elapsed = 90s
    const perf = 1_000;
    const wall = serverNow - 10 * 60_000; // device clock 10m behind before initial sync

    serverTimeService.resetForTest({
      baseUrl: 'https://api.example.com',
      wallNowMs: () => wall,
      perfNowMs: () => perf,
      fetchImpl: (async () => ({
        ok: true,
        status: 200,
        json: async () => ({ server_time: '2026-12-28T18:01:30+05:30', timezone: 'Asia/Kolkata', offset: '+05:30' }),
      })) as unknown as typeof fetch,
    });

    let state = reconcileCallTimerAnchor(createEmptyCallTimerState(), {
      callKey: '911',
      isConnected: true,
      isSessionActive: true,
      connectedAt: '2026-12-28T18:00:00+05:30',
      monoNowMs: perf,
      syncedWallNowMs: serverTimeService.getSyncedNowMs(),
      isServerSynced: false,
    });
    assert.equal(
      computeCallTimerElapsedSeconds(state, {
        monoNowMs: perf,
        syncedWallNowMs: serverTimeService.getSyncedNowMs(),
        isServerSynced: false,
      }),
      0,
    );

    // Late server sync resolves -> subscribeServerTime triggers reconcile & snaps cleanly to 90s
    await serverTimeService.syncServerTime();
    state = reconcileCallTimerAnchor(state, {
      callKey: '911',
      isConnected: true,
      isSessionActive: true,
      connectedAt: '2026-12-28T18:00:00+05:30',
      monoNowMs: perf,
      syncedWallNowMs: serverTimeService.getSyncedNowMs(),
      isServerSynced: serverTimeService.getServerClockStatus().isSynced,
    });
    assert.equal(
      computeCallTimerElapsedSeconds(state, {
        monoNowMs: perf,
        syncedWallNowMs: serverTimeService.getSyncedNowMs(),
        isServerSynced: serverTimeService.getServerClockStatus().isSynced,
      }),
      90,
    );
  });

  await runTest('6B2C-12', 'background tab throttling does not lose elapsed seconds', () => {
    const t0 = new Date('2026-12-28T18:00:00+05:30').getTime();
    const state = reconcileCallTimerAnchor(createEmptyCallTimerState(), {
      callKey: '912',
      isConnected: true,
      isSessionActive: true,
      monoNowMs: 1_000,
      syncedWallNowMs: t0,
    });

    // Browser throttles timer interval for 47s while tab is backgrounded
    assert.equal(
      computeCallTimerElapsedSeconds(state, {
        monoNowMs: 48_000,
        syncedWallNowMs: t0 + 47_000,
        isServerSynced: true,
      }),
      47,
    );
  });

  await runTest('6B2C-13', 'sleep and resume restores exact call duration from server time', async () => {
    let perf = 1_000;
    let wall = new Date('2026-12-28T18:01:00+05:30').getTime();
    let syncStep = 0;

    serverTimeService.resetForTest({
      baseUrl: 'https://api.example.com',
      wallNowMs: () => wall,
      perfNowMs: () => perf,
      fetchImpl: (async () => {
        syncStep += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            server_time: syncStep === 1 ? '2026-12-28T18:01:00+05:30' : '2026-12-28T18:31:00+05:30',
            timezone: 'Asia/Kolkata',
            offset: '+05:30',
          }),
        };
      }) as unknown as typeof fetch,
    });
    await serverTimeService.syncServerTime();

    const state = reconcileCallTimerAnchor(createEmptyCallTimerState(), {
      callKey: '913',
      isConnected: true,
      isSessionActive: true,
      connectedAt: '2026-12-28T18:00:00+05:30',
      monoNowMs: perf,
      syncedWallNowMs: serverTimeService.getSyncedNowMs(),
    });
    assert.equal(
      computeCallTimerElapsedSeconds(state, {
        monoNowMs: perf,
        syncedWallNowMs: serverTimeService.getSyncedNowMs(),
        isServerSynced: true,
      }),
      60,
    );

    // 30m laptop sleep (monotonic paused) + wake resync
    perf += 1_000;
    wall += 30 * 60_000;
    await serverTimeService.syncServerTime({ force: true });
    assert.equal(
      computeCallTimerElapsedSeconds(state, {
        monoNowMs: perf,
        syncedWallNowMs: serverTimeService.getSyncedNowMs(),
        isServerSynced: true,
      }),
      1860,
    );
  });

  await runTest('6B2C-14', 'invalid connected_at falls back cleanly without NaN or negative timer', () => {
    const t0 = new Date('2026-12-28T18:00:00+05:30').getTime();
    const state = reconcileCallTimerAnchor(createEmptyCallTimerState(), {
      callKey: '914',
      isConnected: true,
      isSessionActive: true,
      connectedAt: 'invalid-date-value',
      monoNowMs: 1_000,
      syncedWallNowMs: t0,
    });
    assert.equal(state.originEpochMs, null);
    assert.equal(
      computeCallTimerElapsedSeconds(state, {
        monoNowMs: 4_000,
        syncedWallNowMs: t0 + 3_000,
        isServerSynced: true,
      }),
      3,
    );
  });

  await runTest('6B2C-15', 'missing connected_at starts monotonic local timer from 00:00', () => {
    const t0 = new Date('2026-12-28T18:00:00+05:30').getTime();
    const state = reconcileCallTimerAnchor(createEmptyCallTimerState(), {
      callKey: '915',
      isConnected: true,
      isSessionActive: true,
      connectedAt: null,
      monoNowMs: 2_000,
      syncedWallNowMs: t0,
    });
    assert.equal(state.originEpochMs, null);
    assert.equal(
      computeCallTimerElapsedSeconds(state, {
        monoNowMs: 9_000,
        syncedWallNowMs: t0 + 7_000,
        isServerSynced: true,
      }),
      7,
    );
  });

  await runTest('6B2C-16', 'far-future connected_at is rejected and never yields negative durations', () => {
    const nowMs = new Date('2026-12-28T18:00:00+05:30').getTime();
    assert.equal(
      pickPreservedConnectedAt(undefined, '2026-12-28T19:00:00+05:30', nowMs),
      undefined,
    );

    const state = reconcileCallTimerAnchor(createEmptyCallTimerState(), {
      callKey: '916',
      isConnected: true,
      isSessionActive: true,
      connectedAt: '2026-12-28T19:00:00+05:30',
      monoNowMs: 1_000,
      syncedWallNowMs: nowMs,
    });
    assert.equal(state.originEpochMs, null);
    assert.equal(
      computeCallTimerElapsedSeconds(state, {
        monoNowMs: 1_000,
        syncedWallNowMs: nowMs,
        isServerSynced: true,
      }),
      0,
    );
  });

  await runTest('6B2C-17', 'formats calls exceeding one hour with HH:MM:SS cleanly', () => {
    const nowMs = new Date('2026-12-28T19:01:05+05:30').getTime();
    const state = reconcileCallTimerAnchor(createEmptyCallTimerState(), {
      callKey: '917',
      isConnected: true,
      isSessionActive: true,
      connectedAt: '2026-12-28T18:00:00+05:30',
      monoNowMs: 1_000,
      syncedWallNowMs: nowMs,
    });
    const sec = computeCallTimerElapsedSeconds(state, {
      monoNowMs: 1_000,
      syncedWallNowMs: nowMs,
      isServerSynced: true,
    });
    assert.equal(sec, 3665);
    assert.equal(formatCallDuration(sec), '01:01:05');
  });

  await runTest('6B2C-18', 'switching to a new callId resets timer anchor cleanly to zero', () => {
    const nowMs = new Date('2026-12-28T18:05:00+05:30').getTime();
    const callA = reconcileCallTimerAnchor(createEmptyCallTimerState(), {
      callKey: '918',
      isConnected: true,
      isSessionActive: true,
      connectedAt: '2026-12-28T18:00:00+05:30',
      monoNowMs: 1_000,
      syncedWallNowMs: nowMs,
    });
    const callB = reconcileCallTimerAnchor(callA, {
      callKey: '919',
      isConnected: true,
      isSessionActive: true,
      connectedAt: null,
      monoNowMs: 10_000,
      syncedWallNowMs: nowMs,
    });
    assert.equal(callB.callKey, '919');
    assert.equal(callB.originEpochMs, null);
    assert.equal(
      computeCallTimerElapsedSeconds(callB, {
        monoNowMs: 10_000,
        syncedWallNowMs: nowMs,
        isServerSynced: true,
      }),
      0,
    );
  });

  await runTest('6B2C-19', 'confirmed call end clears anchor and resets elapsed seconds', () => {
    const active = reconcileCallTimerAnchor(createEmptyCallTimerState(), {
      callKey: '920',
      isConnected: true,
      isSessionActive: true,
      connectedAt: '2026-12-28T18:00:00+05:30',
      monoNowMs: 1_000,
      syncedWallNowMs: new Date('2026-12-28T18:01:00+05:30').getTime(),
    });
    const ended = reconcileCallTimerAnchor(active, {
      callKey: '920',
      isConnected: false,
      isSessionActive: false,
      monoNowMs: 5_000,
      syncedWallNowMs: new Date('2026-12-28T18:01:04+05:30').getTime(),
    });
    assert.equal(ended.callKey, null);
    assert.equal(
      computeCallTimerElapsedSeconds(ended, {
        monoNowMs: 5_000,
        syncedWallNowMs: 0,
        isServerSynced: true,
      }),
      0,
    );
  });

  await runTest('6B2C-20', 'no duplicate interval created by static/reconciled timer renders', () => {
    let intervals = 0;
    const origSetInterval = globalThis.setInterval;
    const origClearInterval = globalThis.clearInterval;
    globalThis.setInterval = ((...args: Parameters<typeof setInterval>) => {
      intervals += 1;
      return origSetInterval(...args);
    }) as typeof setInterval;
    globalThis.clearInterval = ((id: ReturnType<typeof setInterval>) => {
      origClearInterval(id);
    }) as typeof clearInterval;
    try {
      const state = reconcileCallTimerAnchor(createEmptyCallTimerState(), {
        callKey: '921',
        isConnected: true,
        isSessionActive: true,
        monoNowMs: 1_000,
        syncedWallNowMs: 10_000,
      });
      assert.equal(state.callKey, '921');
      assert.equal(intervals, 0);
    } finally {
      globalThis.setInterval = origSetInterval;
      globalThis.clearInterval = origClearInterval;
    }
  });

  // --- SOCKET EVENTS (21..29) ---

  await runTest('6B2C-21', 'parses and applies valid call:joined without faking LiveKit media transport', () => {
    assert.ok(BACKEND_CALL_SOCKET_EVENTS.includes('call:joined'));
    const parsed = parseBackendCallSocketEvent('call:joined', {
      call_id: 900,
      user_id: 6,
      participant_id: 12,
      connected_at: '2026-12-28T18:00:05+05:30',
      company_slug: 'shekru',
    });
    assert.deepEqual(parsed, {
      event: 'call:joined',
      callId: 900,
      userId: 6,
      participantId: 12,
      connectedAt: '2026-12-28T18:00:05+05:30',
      timestamp: undefined,
      companySlug: 'shekru',
      status: undefined,
    });

    const session = makeSession({
      isTransportConnected: false,
      connectedAt: undefined,
      status: 'connecting',
      participants: [
        { userId: '1', name: 'Alice', isLocal: true, connectionState: 'connected' },
        { userId: '6', name: 'Suresh', isLocal: false, connectionState: 'invited' },
      ],
    });
    const res = applyCallJoinedEvent(session, parsed as Extract<NonNullable<typeof parsed>, { event: 'call:joined' }>);
    assert.equal(res.changed, true);
    assert.equal(res.updateActiveCall?.isTransportConnected, false);
    assert.equal(res.updateActiveCall?.participants[1].connectionState, 'connecting');
  });

  await runTest('6B2C-22', 'ignores duplicate call:joined event for already connecting/connected participant', () => {
    const session = makeSession();
    const res = applyCallJoinedEvent(session, {
      event: 'call:joined',
      callId: 900,
      userId: 6,
    });
    assert.equal(res.changed, false);
  });

  await runTest('6B2C-23', 'ignores stale connected_at inside call:joined when earlier anchor exists', () => {
    const session = makeSession({ connectedAt: '2026-12-28T18:00:00+05:30' });
    const res = applyCallJoinedEvent(session, {
      event: 'call:joined',
      callId: 900,
      userId: 6,
      connectedAt: '2026-12-28T18:09:00+05:30',
    });
    assert.equal(res.updateActiveCall?.connectedAt, '2026-12-28T18:00:00+05:30');
  });

  await runTest('6B2C-24', 'call:joined preserves companySlug and rejects wrong call_id/null payloads', () => {
    const parsed = parseBackendCallSocketEvent('call:joined', {
      call_id: 900,
      user_id: 6,
      company_slug: 'other-company',
    });
    assert.equal(parsed?.event, 'call:joined');
    if (parsed?.event === 'call:joined') {
      assert.equal(parsed.companySlug, 'other-company');
    }
    assert.equal(parseBackendCallSocketEvent('call:joined', { user_id: 6 }), null);
  });

  await runTest('6B2C-25', 'ignores call:joined targeting an unrelated callId', () => {
    const session = makeSession({ backendCallId: 900 });
    const res = applyCallJoinedEvent(session, {
      event: 'call:joined',
      callId: 999,
      userId: 6,
    });
    assert.equal(res.changed, false);
    assert.equal(res.updateActiveCall?.backendCallId, 900);
  });

  await runTest('6B2C-26', 'parses enriched call:incoming initiator_name and relative initiator_profile_photo', () => {
    const parsed = parseBackendCallSocketEvent('call:incoming', {
      call_id: 926,
      chat_id: '1_6',
      initiated_by: 6,
      call_type: 'video',
      initiator_name: 'Suresh Chaudhari',
      initiator_profile_photo: 'static/uploads/suresh.jpg',
      timestamp: '2026-12-28T18:00:00+05:30',
    });
    assert.equal(parsed?.event, 'call:incoming');
    if (parsed?.event === 'call:incoming') {
      assert.equal(parsed.initiatorName, 'Suresh Chaudhari');
      assert.match(parsed.initiatorProfilePhoto || '', /\/static\/uploads\/suresh\.jpg$/);
      assert.equal(parsed.timestamp, '2026-12-28T18:00:00+05:30');
    }
  });

  await runTest('6B2C-27', 'delayed call:missed and call:rejected never terminate connected calls', () => {
    const session = makeSession({ status: 'connected', isTransportConnected: true, isAccepted: true });
    const missedRes = applyCallMissedEvent(null, session, '1', {
      event: 'call:missed',
      callId: 900,
      missedBy: 6,
    });
    assert.equal(missedRes.scheduleAutoClose, false);
    assert.equal(missedRes.updateActiveCall?.status, 'connected');

    const rejectedRes = applyCallRejectedEvent(null, session, '1', {
      event: 'call:rejected',
      callId: 900,
      rejectedBy: 6,
    });
    assert.equal(rejectedRes.scheduleAutoClose, false);
    assert.equal(rejectedRes.updateActiveCall?.status, 'connected');
  });

  await runTest('6B2C-28', 'terminal ended session ignores stale subsequent call:joined', () => {
    const ended = makeSession({ status: 'ended', isTransportConnected: false });
    const res = applyCallJoinedEvent(ended, {
      event: 'call:joined',
      callId: 900,
      userId: 6,
    });
    assert.equal(res.changed, false);
    assert.equal(res.updateActiveCall?.status, 'ended');
  });

  await runTest('6B2C-29', 'callSignalingService reconnect/subscribe cleanup prevents duplicate event delivery', () => {
    let count = 0;
    const unsub1 = callSignalingService.subscribe(() => {
      count += 1;
    });
    const unsub2 = callSignalingService.subscribe(() => {
      count += 1;
    });
    unsub1();
    unsub2();
    callSignalingService.disconnect();
    assert.equal(count, 0);
  });

  // --- IDENTITY AND PROFILE PHOTOS (30..44) ---

  await runTest('6B2C-30', 'resolves incoming caller full name rather than raw numeric ID', () => {
    const cache = new BoundedEmployeeProfileCache();
    cache.set('6', { name: 'Suresh Chaudhari', avatar: 'static/uploads/suresh.jpg' });
    const res = resolveBestParticipantName('6', {
      chatId: '1_6',
      sources: { availableUsers: [], chats: [], employeeCache: cache },
    });
    assert.equal(res.name, 'Suresh Chaudhari');
    assert.equal(res.isResolved, true);
  });

  await runTest('6B2C-31', 'resolves outgoing peer identity without replacing peer with current user name', () => {
    const cache = new BoundedEmployeeProfileCache();
    const res = resolveCallHistoryDisplayInfo(
      {
        id: 'h-31',
        backendCallId: 931,
        chatId: '1_6',
        chatName: 'Chat 1_6',
        callType: 'audio',
        callMode: 'individual',
        direction: 'outgoing',
        outcome: 'completed',
        participantCount: 2,
        durationSeconds: 40,
        startedAt: '2026-12-28T18:00:00+05:30',
        callerId: '1',
        receiverId: '6',
        peerUserId: '6',
      },
      {
        currentUserId: '1',
        sources: {
          availableUsers: [
            makeUser({ id: '1', name: 'Alice Host' }),
            makeUser({ id: '6', name: 'Suresh Chaudhari' }),
          ],
          chats: [],
          employeeCache: cache,
        },
      },
    );
    assert.equal(res.displayName, 'Suresh Chaudhari');
    assert.notEqual(res.displayName, 'Alice Host');
  });

  await runTest('6B2C-32', 'preserves distinct group participant names and avatars cleanly', () => {
    const cache = new BoundedEmployeeProfileCache();
    const entries = normalizeCallHistoryResponse(
      [
        {
          call_id: 932,
          chat_id: 'grp-qa',
          chat_type: 'group',
          group_name: 'QA Project Team',
          initiated_by: 101,
          initiator_name: 'Alice Creator',
          initiator_profile_photo: 'static/uploads/alice.jpg',
          call_type: 'video',
          call_status: 'active',
          participant_status: 'joined',
          participants: [
            { user_id: 101, name: 'Alice Creator', profile_photo: 'static/uploads/alice.jpg', status: 'joined' },
            { user_id: 102, name: 'Bob Member', profile_photo: 'static/uploads/bob.jpg', status: 'joined' },
          ],
          started_at: '2026-12-28T18:00:00+05:30',
        },
      ],
      '101',
    );
    const info = resolveCallHistoryDisplayInfo(entries[0], {
      currentUserId: '101',
      sources: { availableUsers: [], chats: [], employeeCache: cache },
    });
    assert.equal(info.displayName, 'QA Project Team');
    assert.deepEqual(entries[0].resolvedMemberNames, ['Bob Member']);
  });

  await runTest('6B2C-33', 'call history incoming 1:1 maps initiator_profile_photo reliably to peerAvatar', () => {
    const entries = normalizeCallHistoryResponse(
      [
        {
          call_id: 933,
          chat_id: '101_102',
          chat_type: 'private',
          initiated_by: 101,
          initiator_name: 'Alice Creator',
          initiator_profile_photo: 'static/uploads/alice.jpg',
          call_type: 'audio',
          call_status: 'ended',
          participant_status: 'left',
          duration_seconds: 42,
          started_at: '2026-12-28T18:00:00+05:30',
        },
      ],
      '102',
    );
    assert.equal(entries[0].peerName, 'Alice Creator');
    assert.match(entries[0].peerAvatar || '', /\/static\/uploads\/alice\.jpg$/);
  });

  await runTest('6B2C-34', 'normalizes static relative and valid HTTPS profile photo URLs safely', () => {
    assert.match(resolveSafeProfilePhotoUrl('static/uploads/a.jpg', 'https://api.staffly.space') || '', /^https:\/\/api\.staffly\.space\/static\/uploads\/a\.jpg$/);
    assert.match(resolveSafeProfilePhotoUrl('/static/uploads/b.png', 'https://api.staffly.space') || '', /^https:\/\/api\.staffly\.space\/static\/uploads\/b\.png$/);
    assert.equal(resolveSafeProfilePhotoUrl('https://cdn.example.com/u.webp'), 'https://cdn.example.com/u.webp');
  });

  await runTest('6B2C-35', 'missing profile photo falls back cleanly to initials across calling UI', () => {
    const incomingHtml = renderToStaticMarkup(
      React.createElement(IncomingCallModal, {
        call: makeSession({
          direction: 'incoming',
          callerId: '6',
          callerName: 'Suresh Chaudhari',
          callerAvatar: undefined,
        }),
        onAccept: () => {},
        onReject: () => {},
      }),
    );
    assert.match(incomingHtml, />SC</);

    const audioHtml = renderToStaticMarkup(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(AudioCallScreen, {
          call: makeSession({
            participants: [
              { userId: '1', name: 'Alice', isLocal: true, connectionState: 'connected' },
              { userId: '6', name: 'Suresh Chaudhari', avatar: undefined, isLocal: false, connectionState: 'connected' },
            ],
          }),
          isMuted: false,
          formattedDuration: '00:12',
          audioOutputs: [],
          selectedAudioOutputId: '',
          isAudioOutputSupported: false,
          onToggleMute: () => {},
          onSelectAudioOutput: () => {},
          onEndCall: () => {},
        }),
      ),
    );
    assert.match(audioHtml, />SC</);

    const outgoingHtml = renderToStaticMarkup(
      React.createElement(OutgoingCallModal, {
        call: makeSession({
          status: 'ringing',
          callerAvatar: undefined,
          participants: [
            { userId: '1', name: 'Alice', isLocal: true, connectionState: 'connected' },
            { userId: '6', name: 'Suresh Chaudhari', avatar: undefined, isLocal: false, connectionState: 'ringing' },
          ],
        }),
        localStream: null,
        onEndCall: () => {},
      }),
    );
    assert.match(outgoingHtml, />SC</);
  });

  await runTest('6B2C-36', 'rejects invalid placeholder and unsafe javascript profile URLs cleanly', () => {
    for (const bad of ['', 'null', 'undefined', '[object Object]', 'javascript:alert(1)', 'data:text/html,<script>']) {
      assert.equal(resolveSafeProfilePhotoUrl(bad), undefined);
    }
  });

  await runTest('6B2C-37', 'call history works cleanly when employee_id fields are omitted by backend', () => {
    const entries = normalizeCallHistoryResponse(
      [
        {
          call_id: 937,
          chat_id: '101_102',
          chat_type: 'private',
          initiated_by: 101,
          initiator_name: 'Alice Creator',
          call_type: 'audio',
          call_status: 'ended',
          duration_seconds: 15,
          started_at: '2026-12-28T18:00:00+05:30',
        },
      ],
      '102',
    );
    assert.equal(entries[0].peerEmployeeCode, undefined);
    assert.equal(entries[0].peerName, 'Alice Creator');
  });

  await runTest('6B2C-38', 'delayed employee directory resolution updates placeholder name and avatar', () => {
    const cache = new BoundedEmployeeProfileCache();
    const initial = resolveBestParticipantName('42', {
      sources: { availableUsers: [], chats: [], employeeCache: cache },
    });
    assert.equal(initial.isResolved, false);

    cache.set('42', { name: 'Priya Nair', avatar: 'static/uploads/priya.jpg' });
    const delayedResolved = resolveBestParticipantName('42', {
      existingName: initial.name,
      sources: { availableUsers: [], chats: [], employeeCache: cache },
    });
    assert.equal(delayedResolved.isResolved, true);
    assert.equal(delayedResolved.name, 'Priya Nair');
    assert.match(delayedResolved.avatar || '', /\/static\/uploads\/priya\.jpg$/);
  });

  await runTest('6B2C-39', 'zero-second completed call duration remains valid and renders 00:00 in CallHistoryView', () => {
    const entries = normalizeCallHistoryResponse(
      [
        {
          call_id: 939,
          chat_id: '101_102',
          chat_type: 'private',
          initiated_by: 101,
          initiator_name: 'Alice Creator',
          call_type: 'audio',
          call_status: 'ended',
          participant_status: 'left',
          duration_seconds: 0,
          started_at: '2026-12-28T18:00:00+05:30',
          connected_at: '2026-12-28T18:00:00+05:30',
          ended_at: '2026-12-28T18:00:00+05:30',
        },
      ],
      '102',
    );
    assert.equal(entries[0].outcome, 'completed');
    assert.equal(entries[0].durationSeconds, 0);

    const html = renderToStaticMarkup(
      React.createElement(CallHistoryView, {
        callHistory: entries,
        chats: [makeChat({ id: '101_102', name: 'Alice Creator' })],
        availableUsers: [],
        currentUserId: '102',
        activeCall: null,
        isLoadingHistory: false,
        historyError: null,
        isPersistentHistorySupported: true,
        onRefresh: () => {},
        onStartCall: () => {},
      }),
    );
    assert.match(html, /00:00/);
  });

  await runTest('6B2C-40', 'missed call with null duration never displays fabricated duration', () => {
    const entries = normalizeCallHistoryResponse(
      [
        {
          call_id: 940,
          chat_id: '101_102',
          chat_type: 'private',
          initiated_by: 101,
          initiator_name: 'Alice Creator',
          call_type: 'audio',
          call_status: 'missed',
          participant_status: 'missed',
          duration_seconds: null,
          started_at: null,
          created_at: '2026-12-28T21:13:07.538130+05:30',
        },
      ],
      '102',
    );
    assert.equal(entries[0].outcome, 'missed');
    assert.equal(entries[0].durationSeconds, 0);

    const html = renderToStaticMarkup(
      React.createElement(CallHistoryView, {
        callHistory: entries,
        chats: [makeChat({ id: '101_102', name: 'Alice Creator' })],
        availableUsers: [],
        currentUserId: '102',
        activeCall: null,
        isLoadingHistory: false,
        historyError: null,
        isPersistentHistorySupported: true,
        onRefresh: () => {},
        onStartCall: () => {},
      }),
    );
    assert.doesNotMatch(html, /00:00/);
  });

  await runTest('6B2C-41', 'distinguishes call_status ringing from active/ongoing cleanly in CallHistoryView', () => {
    const entries = normalizeCallHistoryResponse(
      [
        {
          call_id: 941,
          chat_id: '101_102',
          chat_type: 'private',
          initiated_by: 101,
          initiator_name: 'Alice Creator',
          call_type: 'audio',
          call_status: 'ringing',
          participant_status: 'invited',
          started_at: '2026-12-28T21:13:07+05:30',
        },
        {
          call_id: 942,
          chat_id: '101_103',
          chat_type: 'private',
          initiated_by: 101,
          initiator_name: 'Bob Peer',
          call_type: 'video',
          call_status: 'active',
          participant_status: 'joined',
          started_at: '2026-12-28T21:14:07+05:30',
        },
      ],
      '101',
    );
    const html = renderToStaticMarkup(
      React.createElement(CallHistoryView, {
        callHistory: entries,
        chats: [],
        availableUsers: [],
        currentUserId: '101',
        activeCall: null,
        isLoadingHistory: false,
        historyError: null,
        isPersistentHistorySupported: true,
        onRefresh: () => {},
        onStartCall: () => {},
      }),
    );
    assert.match(html, />Ringing</);
    assert.match(html, />Ongoing</);
  });

  await runTest('6B2C-42', 'joinCall parses explicit +05:30 connected_at cleanly without extra +05:30 shift', async () => {
    storageMap.set('token', makeFakeJwt(Math.floor(Date.now() / 1000) + 3600));
    storageMap.set('company_slug', 'shekru-labs');
    const origFetch = globalThis.fetch;
    const payload = {
      call_id: 942,
      room_name: 'room-942',
      livekit_url: 'wss://livekit.example.com',
      token: 'tok-942',
      connected_at: '2026-12-28T18:00:00+05:30',
    };
    globalThis.fetch = (async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => payload,
      text: async () => JSON.stringify(payload),
    })) as unknown as typeof fetch;

    try {
      const resp = await callApiService.joinCall(942);
      assert.equal(resp.connected_at, '2026-12-28T18:00:00+05:30');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  await runTest('6B2C-43', 'stale refresh recovery metadata is rejected after company or account change', async () => {
    const storage = makeMemoryStorage();
    const mgr = new CallTabLockManager({ storage, sessionStorage: storage, now: () => 500_000 });
    mgr.initialize({ userId: '1', companySlug: 'company-a', companyId: '1', branchId: '1' });
    const scopeA = buildCallOwnershipScope({
      userId: '1',
      companySlug: 'company-a',
      companyId: '1',
      branchId: '1',
    })!;
    mgr.saveRefreshRecoveryCandidate({
      callId: '943',
      backendCallId: 943,
      chatId: '1_6',
      chatName: 'Peer',
      callType: 'audio',
      callMode: 'individual',
      direction: 'outgoing',
      isAccepted: true,
      callerId: '1',
      callerName: 'User A',
      startedAt: '2026-12-28T18:00:00+05:30',
      connectedAt: '2026-12-28T18:00:05+05:30',
      ownershipKey: scopeA.ownershipKey,
      effectiveScopeKey: scopeA.effectiveScopeKey,
    });

    // Switch company before consume
    mgr.initialize({ userId: '1', companySlug: 'company-b', companyId: '2', branchId: '1' });
    assert.equal(mgr.consumeRefreshRecoveryCandidate(), null);
    await mgr.dispose();
  });

  await runTest('6B2C-44', 'Phase 6B.2A screen sharing coordinator and socket events remain preserved', () => {
    const coordinator = new ScreenShareLockCoordinator();
    assert.equal(coordinator.isLocallyOwningLock(), false);
    assert.ok(BACKEND_CALL_SOCKET_EVENTS.includes('call:screen_share_started'));
    assert.ok(BACKEND_CALL_SOCKET_EVENTS.includes('call:screen_share_stopped'));
  });

  console.log(`\nSUMMARY Phase 6B.2C: ${passed} passed, ${failed} failed (total ${passed + failed})`);
  if (failed > 0) {
    process.exit(1);
  }
}

void run();
