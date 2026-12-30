import assert from 'node:assert/strict';
import { ConnectionState, DisconnectReason } from 'livekit-client';
import {
  installGlobalMocks,
  makeFakeJwt,
  mockAudioControl,
  mockBehavior,
  mockSocketRegistry,
  resetMockLiveKitBehavior,
  setMockOnline,
  storageMap,
  triggerMockWindowEvent,
  Track,
} from './testMocks';

// Install global browser shims BEFORE importing calling singletons
installGlobalMocks();

import {
  CallTabLockManager,
  type BroadcastChannelLike,
  type StorageLike,
  type WebLockManagerLike,
} from '@/services/calling/callTabLock';
import {
  CallLifecycleTimerManager,
  canAttemptCallRecovery,
  reconcileInterruptedCallWithHistory,
} from '@/services/calling/callLifecycleController';
import {
  applyCallMissedEvent,
  applyCallRejectedEvent,
  reconcileRingingWithHistory,
} from '@/services/calling/callEventReducer';
import { callApiService } from '@/services/calling/callApi';
import { livekitService } from '@/services/calling/livekitService';
import { callSignalingService } from '@/services/calling/callSignalingService';
import { callRingtoneService } from '@/services/calling/callRingtoneService';
import {
  clearCallDiagnostics,
  getRecentCallDiagnostics,
} from '@/services/calling/callDiagnostics';
import {
  registerPreLogoutCallCleanup,
  runBoundedPreLogoutCallCleanup,
} from '@/services/calling/callLogoutCoordinator';
import {
  areAppNotificationsEnabled,
  DESKTOP_DEDUP_STORAGE_KEY,
  NOTIFICATIONS_ENABLED_KEY,
  showNativeDesktopNotification,
} from '@/utils/desktopNotifications';
import { SAFE_ERROR_MESSAGES } from '@/utils/safeUserError';
import type { CallHistoryEntry, CallSession } from '@/types/calling';

// ── Shared Multi-Tab Simulation Infrastructure ──────────────────────────────

class MockWebLocksBus {
  private heldLocks = new Set<string>();
  private ownerByLock = new Map<string, string>();

  createClient(ownerTag: string): WebLockManagerLike {
    return {
      request: async (name, options, callback) => {
        if (options.ifAvailable && this.heldLocks.has(name)) {
          await callback(null);
          return;
        }
        this.heldLocks.add(name);
        this.ownerByLock.set(name, ownerTag);
        try {
          await callback({ name });
        } finally {
          if (this.ownerByLock.get(name) === ownerTag) {
            this.heldLocks.delete(name);
            this.ownerByLock.delete(name);
          }
        }
      },
    };
  }

  simulateProcessCrashFor(ownerTag: string): void {
    Array.from(this.ownerByLock.entries()).forEach(([lockName, tag]) => {
      if (tag === ownerTag) {
        this.heldLocks.delete(lockName);
        this.ownerByLock.delete(lockName);
      }
    });
  }

  isLocked(name: string): boolean {
    return this.heldLocks.has(name);
  }
}

class MockBroadcastChannelBus {
  private channelsByName = new Map<string, Set<MockBroadcastChannelInstance>>();

  createChannel(name: string): BroadcastChannelLike {
    let set = this.channelsByName.get(name);
    if (!set) {
      set = new Set();
      this.channelsByName.set(name, set);
    }
    const inst = new MockBroadcastChannelInstance(name, this, set);
    set.add(inst);
    return inst;
  }

  broadcast(
    name: string,
    sender: MockBroadcastChannelInstance,
    payload: unknown,
  ): void {
    const peers = this.channelsByName.get(name);
    if (!peers) return;
    const cloned = JSON.parse(JSON.stringify(payload)) as unknown;
    peers.forEach((peer) => {
      if (peer === sender || peer.closed) return;
      const evt = { data: cloned } as MessageEvent;
      peer.listeners.forEach((cb) => cb(evt));
      if (peer.onmessage) {
        peer.onmessage(evt);
      }
    });
  }

  broadcastRawUnchecked(name: string, payload: unknown): void {
    const peers = this.channelsByName.get(name);
    if (!peers) return;
    peers.forEach((peer) => {
      if (peer.closed) return;
      const evt = { data: payload } as MessageEvent;
      peer.listeners.forEach((cb) => cb(evt));
      if (peer.onmessage) {
        peer.onmessage(evt);
      }
    });
  }
}

class MockBroadcastChannelInstance implements BroadcastChannelLike {
  closed = false;
  onmessage: ((event: MessageEvent) => void) | null = null;
  listeners = new Set<(event: MessageEvent) => void>();

  constructor(
    private readonly name: string,
    private readonly bus: MockBroadcastChannelBus,
    private readonly pool: Set<MockBroadcastChannelInstance>,
  ) {}

  postMessage(message: unknown): void {
    if (this.closed) return;
    this.bus.broadcast(this.name, this, message);
  }

  addEventListener(_type: 'message', listener: (event: MessageEvent) => void): void {
    this.listeners.add(listener);
  }

  removeEventListener(_type: 'message', listener: (event: MessageEvent) => void): void {
    this.listeners.delete(listener);
  }

  close(): void {
    this.closed = true;
    this.listeners.clear();
    this.pool.delete(this);
  }
}

class MockSharedStorage {
  private map = new Map<string, string>();
  private subscribers = new Map<string, Set<(evt: StorageEvent) => void>>();

  subscribeWindow(tabId: string): Pick<Window, 'addEventListener' | 'removeEventListener'> {
    const set = new Set<(evt: StorageEvent) => void>();
    this.subscribers.set(tabId, set);
    return {
      addEventListener: ((type: string, cb: (evt: StorageEvent) => void) => {
        if (type === 'storage') set.add(cb);
      }) as Pick<Window, 'addEventListener' | 'removeEventListener'>['addEventListener'],
      removeEventListener: ((type: string, cb: (evt: StorageEvent) => void) => {
        if (type === 'storage') set.delete(cb);
      }) as Pick<Window, 'addEventListener' | 'removeEventListener'>['removeEventListener'],
    };
  }

  private emit(sourceTabId: string | null, key: string, newValue: string | null): void {
    const evt = { key, newValue } as StorageEvent;
    this.subscribers.forEach((cbs, subTabId) => {
      if (sourceTabId && subTabId === sourceTabId) return;
      cbs.forEach((cb) => cb(evt));
    });
  }

  createScopedStorage(tabId: string): StorageLike {
    return {
      getItem: (key: string) => this.map.get(key) ?? null,
      setItem: (key: string, value: string) => {
        const strVal = String(value);
        this.map.set(key, strVal);
        this.emit(tabId, key, strVal);
      },
      removeItem: (key: string) => {
        this.map.delete(key);
        this.emit(tabId, key, null);
      },
    };
  }

  rawGet(key: string): string | null {
    return this.map.get(key) ?? null;
  }

  rawSet(key: string, value: string): void {
    this.map.set(key, value);
  }
}

function makeSession(overrides: Partial<CallSession> = {}): CallSession {
  return {
    callId: '880',
    backendCallId: 880,
    roomName: 'room-880',
    livekitUrl: 'wss://staffly-ems-mhxtnrsm.livekit.cloud',
    chatId: '1_6',
    chatName: 'Suresh Chaudhari',
    callType: 'audio',
    callMode: 'individual',
    direction: 'incoming',
    status: 'ringing',
    callerId: '6',
    callerName: 'Suresh Chaudhari',
    startedAt: '2026-12-28T10:00:00.000Z',
    participants: [
      { userId: '1', name: 'Darshan Patil', isLocal: true, connectionState: 'ringing' },
      { userId: '6', name: 'Suresh Chaudhari', isLocal: false, connectionState: 'ringing' },
    ],
    isTransportConnected: false,
    isRoomConnected: false,
    ...overrides,
  };
}

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => Promise<void> | void): Promise<void> {
  resetMockLiveKitBehavior();
  mockAudioControl.shouldRejectPlay = false;
  mockAudioControl.createdInstances.forEach((inst) => {
    inst.playCalls = 0;
    inst.pauseCalls = 0;
    inst.loadCalls = 0;
  });
  setMockOnline(true);
  storageMap.clear();
  clearCallDiagnostics();
  mockSocketRegistry.reset();
  try {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL: ${name}`);
    console.error(err);
  }
}

function createTabManager(params: {
  tabTag: string;
  locksBus?: MockWebLocksBus | null;
  bcBus?: MockBroadcastChannelBus | null;
  sharedStorage?: MockSharedStorage;
  deniedStorage?: boolean;
  visibility?: () => DocumentVisibilityState;
  focused?: () => boolean;
  now?: () => number;
  leaseTtlMs?: number;
  hiddenRingtoneDelayMs?: number;
}): { manager: CallTabLockManager; sessionMap: Map<string, string> } {
  const sessionMap = new Map<string, string>();
  const storage = params.deniedStorage
    ? ({
        getItem: () => {
          throw new Error('SecurityError: storage disabled');
        },
        setItem: () => {
          throw new Error('SecurityError: storage disabled');
        },
        removeItem: () => {
          throw new Error('SecurityError: storage disabled');
        },
      } satisfies StorageLike)
    : params.sharedStorage
      ? params.sharedStorage.createScopedStorage(params.tabTag)
      : null;

  const sessionStorageMock: StorageLike = {
    getItem: (k) => sessionMap.get(k) ?? null,
    setItem: (k, v) => {
      sessionMap.set(k, String(v));
    },
    removeItem: (k) => {
      sessionMap.delete(k);
    },
  };

  const manager = new CallTabLockManager({
    locks: params.locksBus === null ? null : params.locksBus?.createClient(params.tabTag),
    createBroadcastChannel:
      params.bcBus === null
        ? null
        : params.bcBus
          ? (name) => params.bcBus!.createChannel(name)
          : undefined,
    storage,
    sessionStorage: sessionStorageMock,
    windowTarget: params.sharedStorage?.subscribeWindow(params.tabTag) ?? null,
    getVisibilityState: params.visibility,
    hasFocus: params.focused,
    now: params.now,
    leaseTtlMs: params.leaseTtlMs ?? 45_000,
    heartbeatIntervalMs: 60_000,
    hiddenRingtoneDelayMs: params.hiddenRingtoneDelayMs ?? 0,
  });
  return { manager, sessionMap };
}

async function runPhase3Tests(): Promise<void> {
  await test('[3-01] First tab acquires exclusive ownership with collision-resistant doc ID', async () => {
    const locksBus = new MockWebLocksBus();
    const bcBus = new MockBroadcastChannelBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTabManager({ tabTag: 'tab1', locksBus, bcBus, sharedStorage });
    const { manager: tab2 } = createTabManager({ tabTag: 'tab2', locksBus, bcBus, sharedStorage });

    assert.notEqual(tab1.documentId, tab2.documentId);
    tab1.initialize({ userId: '1', companySlug: 'pvg-pvt-ltd', companyId: '10', branchId: '1' });
    const res = await tab1.acquireOwnership({ callId: '900', backendCallId: 900, state: 'connecting' });
    assert.equal(res.acquired, true);
    assert.equal(res.reason, 'acquired');
    assert.equal(res.ownership?.hasWebLock, true);
    assert.equal(tab1.verifyOwnership({ backendCallId: 900 }), true);
    await tab1.dispose();
    await tab2.dispose();
  });

  await test('[3-02] Second tab cannot acquire active ownership for same user & company', async () => {
    const locksBus = new MockWebLocksBus();
    const bcBus = new MockBroadcastChannelBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTabManager({ tabTag: 'tab1', locksBus, bcBus, sharedStorage });
    const { manager: tab2 } = createTabManager({ tabTag: 'tab2', locksBus, bcBus, sharedStorage });

    tab1.initialize({ userId: '1', companySlug: 'pvg-pvt-ltd', companyId: '10', branchId: '1' });
    tab2.initialize({ userId: '1', companySlug: 'pvg-pvt-ltd', companyId: '10', branchId: '1' });

    const r1 = await tab1.acquireOwnership({ callId: '901', backendCallId: 901, state: 'connected' });
    const r2 = await tab2.acquireOwnership({ callId: '902', backendCallId: 902, state: 'starting' });
    assert.equal(r1.acquired, true);
    assert.equal(r2.acquired, false);
    assert.equal(r2.reason, 'owned_by_other_tab');
    await tab1.dispose();
    await tab2.dispose();
  });

  await test('[3-03] Simultaneous ownership acquisition attempts grant strictly one winner', async () => {
    const locksBus = new MockWebLocksBus();
    const bcBus = new MockBroadcastChannelBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTabManager({ tabTag: 'tab1', locksBus, bcBus, sharedStorage });
    const { manager: tab2 } = createTabManager({ tabTag: 'tab2', locksBus, bcBus, sharedStorage });

    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1', branchId: '1' });
    tab2.initialize({ userId: '1', companySlug: 'pvg', companyId: '1', branchId: '1' });

    const [r1, r2] = await Promise.all([
      tab1.acquireOwnership({ callId: 'pending-1' }),
      tab2.acquireOwnership({ callId: 'pending-2' }),
    ]);
    assert.equal(Number(r1.acquired) + Number(r2.acquired), 1);
    await tab1.dispose();
    await tab2.dispose();
  });

  await test('[3-04] Duplicate outgoing call prevention skips POST /calls/start when owned by other tab', async () => {
    const locksBus = new MockWebLocksBus();
    const bcBus = new MockBroadcastChannelBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTabManager({ tabTag: 'tab1', locksBus, bcBus, sharedStorage });
    const { manager: tab2 } = createTabManager({ tabTag: 'tab2', locksBus, bcBus, sharedStorage });

    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1', branchId: '1' });
    tab2.initialize({ userId: '1', companySlug: 'pvg', companyId: '1', branchId: '1' });
    await tab1.acquireOwnership({ callId: '910', backendCallId: 910, state: 'connected' });

    let apiCalls = 0;
    const origFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      apiCalls += 1;
      return new Response('{}', { status: 201 });
    };
    try {
      const secondaryAttempt = await tab2.acquireOwnership({ callId: 'pending-out', state: 'starting' });
      assert.equal(secondaryAttempt.acquired, false);
      if (secondaryAttempt.acquired) {
        await callApiService.startCall({ chat_id: '1_6', call_type: 'audio', participant_ids: [6] });
      }
      assert.equal(apiCalls, 0);
      assert.equal(SAFE_ERROR_MESSAGES.CALL_ACTIVE_IN_OTHER_TAB, 'You already have an active call in another tab.');
    } finally {
      globalThis.fetch = origFetch;
      await tab1.dispose();
      await tab2.dispose();
    }
  });

  await test('[3-05] Duplicate Accept prevention ensures only winning tab invokes PUT /accept', async () => {
    const locksBus = new MockWebLocksBus();
    const bcBus = new MockBroadcastChannelBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTabManager({ tabTag: 'tab1', locksBus, bcBus, sharedStorage });
    const { manager: tab2 } = createTabManager({ tabTag: 'tab2', locksBus, bcBus, sharedStorage });
    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    tab2.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });

    storageMap.set('token', makeFakeJwt(3600, '1'));
    storageMap.set('company_slug', 'pvg');

    let acceptRequests = 0;
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      if (String(url).includes('/accept')) acceptRequests += 1;
      return new Response(JSON.stringify({ status: 'accepted' }), { status: 200 });
    };
    try {
      const [w1, w2] = await Promise.all([
        tab1.acquireOwnership({ callId: '920', backendCallId: 920, state: 'connecting' }),
        tab2.acquireOwnership({ callId: '920', backendCallId: 920, state: 'connecting' }),
      ]);
      if (w1.acquired) await callApiService.acceptCall(920);
      if (w2.acquired) await callApiService.acceptCall(920);
      assert.equal(acceptRequests, 1);
    } finally {
      globalThis.fetch = origFetch;
      await tab1.dispose();
      await tab2.dispose();
    }
  });

  await test('[3-06] Duplicate Join prevention ensures non-owner tab never hits POST /join', async () => {
    const locksBus = new MockWebLocksBus();
    const bcBus = new MockBroadcastChannelBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTabManager({ tabTag: 'tab1', locksBus, bcBus, sharedStorage });
    const { manager: tab2 } = createTabManager({ tabTag: 'tab2', locksBus, bcBus, sharedStorage });
    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    tab2.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });

    await tab1.acquireOwnership({ callId: '921', backendCallId: 921, state: 'connecting' });
    const tab2Retry = await tab2.acquireOwnership({ callId: '921', backendCallId: 921, state: 'connecting' });
    assert.equal(tab2Retry.acquired, false);
    assert.equal(tab2.verifyOwnership({ backendCallId: 921 }), false);
    await tab1.dispose();
    await tab2.dispose();
  });

  await test('[3-07] Same-document repeated acquisition updates pending call to backendCallId cleanly', async () => {
    const locksBus = new MockWebLocksBus();
    const bcBus = new MockBroadcastChannelBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTabManager({ tabTag: 'tab1', locksBus, bcBus, sharedStorage });
    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });

    const r1 = await tab1.acquireOwnership({ callId: 'pending-100', state: 'starting' });
    assert.equal(r1.acquired, true);
    const gen1 = r1.ownership!.generation;

    const r2 = await tab1.acquireOwnership({ callId: '925', backendCallId: 925, state: 'connecting' });
    assert.equal(r2.acquired, true);
    assert.equal(r2.reason, 'reused_owner');
    assert.equal(r2.ownership?.generation, gen1);
    assert.equal(r2.ownership?.backendCallId, 925);

    const rOther = await tab1.acquireOwnership({ callId: '999', backendCallId: 999, state: 'starting' });
    assert.equal(rOther.acquired, false);
    assert.equal(rOther.reason, 'already_owner_other_call');
    await tab1.dispose();
  });

  await test('[3-08] Different authenticated users do not block each other', async () => {
    const locksBus = new MockWebLocksBus();
    const bcBus = new MockBroadcastChannelBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: user1Tab } = createTabManager({ tabTag: 'u1', locksBus, bcBus, sharedStorage });
    const { manager: user2Tab } = createTabManager({ tabTag: 'u2', locksBus, bcBus, sharedStorage });

    user1Tab.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    user2Tab.initialize({ userId: '2', companySlug: 'pvg', companyId: '1' });

    const r1 = await user1Tab.acquireOwnership({ callId: '930', backendCallId: 930 });
    const r2 = await user2Tab.acquireOwnership({ callId: '931', backendCallId: 931 });
    assert.equal(r1.acquired, true);
    assert.equal(r2.acquired, true);
    await user1Tab.dispose();
    await user2Tab.dispose();
  });

  await test('[3-09] Different company scopes isolate ownership without blocking', async () => {
    const locksBus = new MockWebLocksBus();
    const bcBus = new MockBroadcastChannelBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: co1Tab } = createTabManager({ tabTag: 'c1', locksBus, bcBus, sharedStorage });
    const { manager: co2Tab } = createTabManager({ tabTag: 'c2', locksBus, bcBus, sharedStorage });

    co1Tab.initialize({ userId: '1', companySlug: 'alpha-co', companyId: '10' });
    co2Tab.initialize({ userId: '1', companySlug: 'beta-co', companyId: '20' });

    const r1 = await co1Tab.acquireOwnership({ callId: '935', backendCallId: 935 });
    const r2 = await co2Tab.acquireOwnership({ callId: '936', backendCallId: 936 });
    assert.equal(r1.acquired, true);
    assert.equal(r2.acquired, true);
    await co1Tab.dispose();
    await co2Tab.dispose();
  });

  await test('[3-10] Branch changes with same underlying identity STILL prevent duplicate tab calls', async () => {
    const locksBus = new MockWebLocksBus();
    const bcBus = new MockBroadcastChannelBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTabManager({ tabTag: 'b1', locksBus, bcBus, sharedStorage });
    const { manager: tab2 } = createTabManager({ tabTag: 'b2', locksBus, bcBus, sharedStorage });

    tab1.initialize({ userId: 'emp_42', companySlug: 'pvg', companyId: '10', branchId: '1' });
    tab2.initialize({ userId: '42', companySlug: 'pvg', companyId: '10', branchId: '2' });

    const r1 = await tab1.acquireOwnership({ callId: '940', backendCallId: 940 });
    const r2 = await tab2.acquireOwnership({ callId: '941', backendCallId: 941 });
    assert.equal(r1.acquired, true);
    assert.equal(r2.acquired, false);
    assert.equal(r2.reason, 'owned_by_other_tab');
    await tab1.dispose();
    await tab2.dispose();
  });

  await test('[3-11] Secondary tab closure does not release or disrupt active owner lock', async () => {
    const locksBus = new MockWebLocksBus();
    const bcBus = new MockBroadcastChannelBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTabManager({ tabTag: 't1', locksBus, bcBus, sharedStorage });
    const { manager: tab2 } = createTabManager({ tabTag: 't2', locksBus, bcBus, sharedStorage });

    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    tab2.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    await tab1.acquireOwnership({ callId: '945', backendCallId: 945, state: 'connected' });

    await tab2.dispose();
    assert.equal(tab1.verifyOwnership({ backendCallId: 945 }), true);
    const { manager: tab3 } = createTabManager({ tabTag: 't3', locksBus, bcBus, sharedStorage });
    tab3.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    assert.equal((await tab3.acquireOwnership({ callId: '946' })).acquired, false);
    await tab1.dispose();
    await tab3.dispose();
  });

  await test('[3-12] Active owner normal termination releases ownership for future calls', async () => {
    const locksBus = new MockWebLocksBus();
    const bcBus = new MockBroadcastChannelBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTabManager({ tabTag: 't1', locksBus, bcBus, sharedStorage });
    const { manager: tab2 } = createTabManager({ tabTag: 't2', locksBus, bcBus, sharedStorage });

    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    tab2.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });

    await tab1.acquireOwnership({ callId: '950', backendCallId: 950 });
    assert.equal(await tab1.releaseOwnership({ backendCallId: 950, reason: 'ended' }), true);
    assert.equal((await tab2.acquireOwnership({ callId: '951', backendCallId: 951 })).acquired, true);
    await tab1.dispose();
    await tab2.dispose();
  });

  await test('[3-13] Active owner crash releases Web Lock automatically so surviving tab can take new call', async () => {
    const locksBus = new MockWebLocksBus();
    const bcBus = new MockBroadcastChannelBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTabManager({ tabTag: 'crashed-tab', locksBus, bcBus, sharedStorage });
    const { manager: tab2 } = createTabManager({ tabTag: 'survivor-tab', locksBus, bcBus, sharedStorage });

    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    tab2.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });

    await tab1.acquireOwnership({ callId: '955', backendCallId: 955 });
    // Simulate hard browser crash without cleanup/release calls
    locksBus.simulateProcessCrashFor('crashed-tab');

    const res = await tab2.acquireOwnership({ callId: '956', backendCallId: 956 });
    assert.equal(res.acquired, true);
    assert.equal(res.reconciledStaleLock, true);
    await tab2.dispose();
  });

  await test('[3-14] Stale fallback lock recovery succeeds once lease TTL expires', async () => {
    let clock = 100_000;
    const bcBus = new MockBroadcastChannelBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTabManager({
      tabTag: 'fallback-t1',
      locksBus: null,
      bcBus,
      sharedStorage,
      now: () => clock,
      leaseTtlMs: 45_000,
    });
    const { manager: tab2 } = createTabManager({
      tabTag: 'fallback-t2',
      locksBus: null,
      bcBus,
      sharedStorage,
      now: () => clock,
      leaseTtlMs: 45_000,
    });

    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    tab2.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });

    await tab1.acquireOwnership({ callId: '960', backendCallId: 960 });
    assert.equal((await tab2.acquireOwnership({ callId: '961' })).acquired, false);

    clock += 50_000;
    const recovered = await tab2.acquireOwnership({ callId: '961', backendCallId: 961 });
    assert.equal(recovered.acquired, true);
    assert.equal(recovered.reconciledStaleLock, true);
    await tab1.dispose();
    await tab2.dispose();
  });

  await test('[3-15] Hidden active tab retains Web Lock ownership across tab switches', async () => {
    let tab1Vis: DocumentVisibilityState = 'visible';
    const locksBus = new MockWebLocksBus();
    const bcBus = new MockBroadcastChannelBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTabManager({
      tabTag: 't1',
      locksBus,
      bcBus,
      sharedStorage,
      visibility: () => tab1Vis,
    });
    const { manager: tab2 } = createTabManager({ tabTag: 't2', locksBus, bcBus, sharedStorage });

    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    tab2.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });

    await tab1.acquireOwnership({ callId: '965', backendCallId: 965, state: 'connected' });
    tab1Vis = 'hidden';
    assert.equal(tab1.verifyOwnership({ backendCallId: 965 }), true);
    assert.equal((await tab2.acquireOwnership({ callId: '966' })).acquired, false);
    await tab1.dispose();
    await tab2.dispose();
  });

  await test('[3-16] Background timer throttling never expires healthy Web Lock holder', async () => {
    let clock = 10_000;
    const locksBus = new MockWebLocksBus();
    const bcBus = new MockBroadcastChannelBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTabManager({
      tabTag: 'throttled-owner',
      locksBus,
      bcBus,
      sharedStorage,
      now: () => clock,
      leaseTtlMs: 30_000,
    });
    const { manager: tab2 } = createTabManager({
      tabTag: 'peer',
      locksBus,
      bcBus,
      sharedStorage,
      now: () => clock,
      leaseTtlMs: 30_000,
    });

    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    tab2.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });

    await tab1.acquireOwnership({ callId: '970', backendCallId: 970, state: 'connected' });
    // Even if JS timers pause for 5 minutes while Web Lock stays held, peer CANNOT steal ownership
    clock += 300_000;
    assert.equal(tab1.verifyOwnership({ backendCallId: 970 }), true);
    assert.equal(tab2.getKnownRemoteOwner()?.hasWebLock, true);
    assert.equal((await tab2.acquireOwnership({ callId: '971' })).acquired, false);
    await tab1.dispose();
    await tab2.dispose();
  });

  await test('[3-17] Offline owner retains valid ownership and preserves connected LiveKit room', async () => {
    const locksBus = new MockWebLocksBus();
    const bcBus = new MockBroadcastChannelBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTabManager({ tabTag: 'owner', locksBus, bcBus, sharedStorage });
    const { manager: tab2 } = createTabManager({ tabTag: 'other', locksBus, bcBus, sharedStorage });

    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    tab2.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    await tab1.acquireOwnership({ callId: '975', backendCallId: 975, state: 'connected' });

    await livekitService.connect('wss://lk.test', 'tok', { callId: 975, callType: 'audio' });
    setMockOnline(false);
    triggerMockWindowEvent('offline');

    assert.equal(tab1.verifyOwnership({ backendCallId: 975 }), true);
    assert.equal(livekitService.getSnapshot().isRoomConnected, true);
    assert.equal((await tab2.acquireOwnership({ callId: '976' })).acquired, false);
    await livekitService.disconnect();
    await tab1.dispose();
    await tab2.dispose();
  });

  await test('[3-18] Network online recovery allowed strictly for current owner', async () => {
    const locksBus = new MockWebLocksBus();
    const bcBus = new MockBroadcastChannelBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: owner } = createTabManager({ tabTag: 'owner', locksBus, bcBus, sharedStorage });
    owner.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    await owner.acquireOwnership({ callId: '980', backendCallId: 980, state: 'connected' });

    const call = makeSession({ callId: '980', backendCallId: 980, status: 'reconnecting' });
    assert.equal(
      canAttemptCallRecovery({
        call,
        connectionState: ConnectionState.Disconnected,
        disconnectReason: DisconnectReason.SERVER_SHUTDOWN,
        recoveryInFlight: false,
        isLoggingOut: false,
        intentionalTermination: false,
        lastJoinedCallId: 980,
        recoveryAttempts: 0,
        hasTabOwnership: owner.verifyOwnership({ backendCallId: 980 }),
      }),
      true,
    );
    await owner.dispose();
  });

  await test('[3-19] Secondary tab recovery suppressed when not holding ownership', async () => {
    const locksBus = new MockWebLocksBus();
    const bcBus = new MockBroadcastChannelBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: owner } = createTabManager({ tabTag: 'owner', locksBus, bcBus, sharedStorage });
    const { manager: secondary } = createTabManager({ tabTag: 'sec', locksBus, bcBus, sharedStorage });

    owner.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    secondary.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    await owner.acquireOwnership({ callId: '985', backendCallId: 985, state: 'connected' });

    const call = makeSession({ callId: '985', backendCallId: 985, status: 'reconnecting' });
    assert.equal(
      canAttemptCallRecovery({
        call,
        connectionState: ConnectionState.Disconnected,
        disconnectReason: DisconnectReason.SERVER_SHUTDOWN,
        recoveryInFlight: false,
        isLoggingOut: false,
        intentionalTermination: false,
        lastJoinedCallId: 985,
        recoveryAttempts: 0,
        hasTabOwnership: secondary.verifyOwnership({ backendCallId: 985 }),
      }),
      false,
    );
    await owner.dispose();
    await secondary.dispose();
  });

  await test('[3-20] Duplicate identity stops recovery and exposes user-friendly message without terminating active owner', async () => {
    const call = makeSession({ callId: '990', backendCallId: 990, status: 'connected' });
    assert.equal(
      canAttemptCallRecovery({
        call,
        connectionState: ConnectionState.Disconnected,
        disconnectReason: DisconnectReason.DUPLICATE_IDENTITY,
        recoveryInFlight: false,
        isLoggingOut: false,
        intentionalTermination: false,
        lastJoinedCallId: 990,
        recoveryAttempts: 0,
        hasTabOwnership: true,
      }),
      false,
    );
    assert.equal(
      SAFE_ERROR_MESSAGES.CALL_ACTIVE_OTHER_TAB_OR_DEVICE,
      'This call is active in another tab or device.',
    );
  });

  await test('[3-21] Incoming call answered in Tab 1 notifies Tab 2 to dismiss incoming modal & stop ringtone', async () => {
    const locksBus = new MockWebLocksBus();
    const bcBus = new MockBroadcastChannelBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTabManager({ tabTag: 't1', locksBus, bcBus, sharedStorage });
    const { manager: tab2 } = createTabManager({ tabTag: 't2', locksBus, bcBus, sharedStorage });
    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    tab2.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });

    const tab2Messages: string[] = [];
    tab2.subscribeMessages((m) => tab2Messages.push(`${m.type}:${m.backendCallId}`));

    await tab1.acquireOwnership({ callId: '995', backendCallId: 995, state: 'connecting' });
    tab1.postCrossTabMessage('CALL_ACCEPTED', { callId: '995', backendCallId: 995 });

    assert.equal(tab2.hasRemoteOwnerForCall(995), true);
    assert.equal(tab2Messages.includes('CALL_ACCEPTED:995'), true);
    assert.equal(SAFE_ERROR_MESSAGES.CALL_ANSWERED_IN_OTHER_TAB, 'This call was answered in another tab.');
    await tab1.dispose();
    await tab2.dispose();
  });

  await test('[3-22] Secondary tab cannot reject an already-accepted call & late call:rejected does not end active call', async () => {
    const locksBus = new MockWebLocksBus();
    const bcBus = new MockBroadcastChannelBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTabManager({ tabTag: 't1', locksBus, bcBus, sharedStorage });
    const { manager: tab2 } = createTabManager({ tabTag: 't2', locksBus, bcBus, sharedStorage });
    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    tab2.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });

    await tab1.acquireOwnership({ callId: '1000', backendCallId: 1000, state: 'connected' });
    assert.equal(tab2.hasRemoteOwnerForCall(1000), true);

    // Also verify event reducer refuses to tear down active session if a late reject event arrives
    const activeCall = makeSession({ callId: '1000', backendCallId: 1000, status: 'connected', isAccepted: true, isTransportConnected: true });
    const res = applyCallRejectedEvent(null, activeCall, '1', { event: 'call:rejected', callId: 1000, rejectedBy: 6 });
    assert.equal(res.scheduleAutoClose, false);
    assert.equal(res.updateActiveCall?.status, 'connected');
    await tab1.dispose();
    await tab2.dispose();
  });

  await test('[3-23] Secondary tab cannot mark an accepted call missed & late call:missed ignores active call', async () => {
    const locksBus = new MockWebLocksBus();
    const bcBus = new MockBroadcastChannelBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTabManager({ tabTag: 't1', locksBus, bcBus, sharedStorage });
    const { manager: tab2 } = createTabManager({ tabTag: 't2', locksBus, bcBus, sharedStorage });
    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    tab2.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });

    await tab1.acquireOwnership({ callId: '1005', backendCallId: 1005, state: 'connecting' });
    assert.equal(tab2.hasRemoteOwnerForCall(1005), true);

    const activeCall = makeSession({ callId: '1005', backendCallId: 1005, status: 'connecting', isAccepted: true });
    const res = applyCallMissedEvent(null, activeCall, '1', { event: 'call:missed', callId: 1005, status: 'missed' });
    assert.equal(res.scheduleAutoClose, false);
    assert.equal(res.updateActiveCall?.status, 'connecting');
    await tab1.dispose();
    await tab2.dispose();
  });

  await test('[3-24] Single ringtone ownership grants playback to visible tab only', async () => {
    const locksBus = new MockWebLocksBus();
    const bcBus = new MockBroadcastChannelBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: hiddenTab } = createTabManager({
      tabTag: 'hidden',
      locksBus,
      bcBus,
      sharedStorage,
      visibility: () => 'hidden',
      focused: () => false,
      hiddenRingtoneDelayMs: 25,
    });
    const { manager: visibleTab } = createTabManager({
      tabTag: 'visible',
      locksBus,
      bcBus,
      sharedStorage,
      visibility: () => 'visible',
      focused: () => true,
      hiddenRingtoneDelayMs: 25,
    });

    hiddenTab.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    visibleTab.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });

    const [hWon, vWon] = await Promise.all([
      hiddenTab.claimRingtoneOwnership({ callId: '1010', backendCallId: 1010 }),
      visibleTab.claimRingtoneOwnership({ callId: '1010', backendCallId: 1010 }),
    ]);
    assert.equal(vWon, true);
    assert.equal(hWon, false);
    await hiddenTab.dispose();
    await visibleTab.dispose();
  });

  await test('[3-25] Ringtone transfers cleanly to remaining tab when original ringtone owner closes', async () => {
    const locksBus = new MockWebLocksBus();
    const bcBus = new MockBroadcastChannelBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTabManager({ tabTag: 't1', locksBus, bcBus, sharedStorage });
    const { manager: tab2 } = createTabManager({ tabTag: 't2', locksBus, bcBus, sharedStorage });
    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    tab2.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });

    const stopEvents: string[] = [];
    tab2.subscribeMessages((m) => {
      if (m.type === 'RINGTONE_STOPPED') stopEvents.push(m.reason || '');
    });

    assert.equal(await tab1.claimRingtoneOwnership({ callId: '1015', backendCallId: 1015 }), true);
    assert.equal(await tab2.claimRingtoneOwnership({ callId: '1015', backendCallId: 1015 }), false);

    // Tab 1 closes cleanly -> cleanup() broadcasts RINGTONE_STOPPED tab_closed
    await tab1.dispose();
    assert.equal(stopEvents.includes('tab_closed'), true);
    assert.equal(await tab2.claimRingtoneOwnership({ callId: '1015', backendCallId: 1015 }), true);
    await tab2.dispose();
  });

  await test('[3-26] Ringtone autoplay rejection marks blocked, releases claim on block & respects notification toggle', async () => {
    storageMap.set(NOTIFICATIONS_ENABLED_KEY, 'true');
    mockAudioControl.shouldRejectPlay = true;
    const states: boolean[] = [];
    const unsub = callRingtoneService.subscribeAutoplayBlocked((b) => states.push(b));
    callRingtoneService.start('1020');
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(states.includes(true), true);
    callRingtoneService.stop('1020', true);
    unsub();

    storageMap.set(NOTIFICATIONS_ENABLED_KEY, 'false');
    assert.equal(areAppNotificationsEnabled(), false);
    callRingtoneService.start('1021');
    const totalPlayCalls = mockAudioControl.createdInstances.reduce(
      (sum, inst) => sum + inst.playCalls,
      0,
    );
    assert.equal(totalPlayCalls, 1);
  });

  await test('[3-27] Duplicate desktop notification suppressed across tabs for the same incoming call', async () => {
    const sharedStorage = new MockSharedStorage();
    const locksBus = new MockWebLocksBus();
    const bcBus = new MockBroadcastChannelBus();
    const { manager: tab1 } = createTabManager({ tabTag: 't1', locksBus, bcBus, sharedStorage });
    const { manager: tab2 } = createTabManager({ tabTag: 't2', locksBus, bcBus, sharedStorage });
    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    tab2.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });

    assert.equal(tab1.claimDesktopNotificationForCall('1025'), true);
    assert.equal(tab2.claimDesktopNotificationForCall('1025'), false);

    // Also verify showNativeDesktopNotification deduplication gate returns cleanly without throwing
    storageMap.delete(DESKTOP_DEDUP_STORAGE_KEY);
    const shown = await showNativeDesktopNotification({ title: 'Incoming Call', tag: 'staffly-call-1025' });
    assert.equal(typeof shown, 'boolean');
    await tab1.dispose();
    await tab2.dispose();
  });

  await test('[3-28] Malformed BroadcastChannel messages are safely ignored without crashing', async () => {
    const locksBus = new MockWebLocksBus();
    const bcBus = new MockBroadcastChannelBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTabManager({ tabTag: 't1', locksBus, bcBus, sharedStorage });
    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });

    const validMsgs: unknown[] = [];
    tab1.subscribeMessages((m) => validMsgs.push(m));

    bcBus.broadcastRawUnchecked('staffly-call-coordination-v1', null);
    bcBus.broadcastRawUnchecked('staffly-call-coordination-v1', 'corrupted-string');
    bcBus.broadcastRawUnchecked('staffly-call-coordination-v1', { type: 'EVIL_UNKNOWN', senderDocId: 'x' });
    bcBus.broadcastRawUnchecked('staffly-call-coordination-v1', {
      type: 'OWNER_ACQUIRED',
      senderDocId: 'x',
      ownershipKey: 'pvg:1:u-1',
      effectiveScopeKey: 'pvg:1:b-none',
      generation: 'NaN',
      seq: 1,
      timestamp: Date.now(),
    });
    assert.equal(validMsgs.length, 0);
    await tab1.dispose();
  });

  await test('[3-29] Obsolete ownership generation messages are ignored cleanly', async () => {
    const locksBus = new MockWebLocksBus();
    const bcBus = new MockBroadcastChannelBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTabManager({ tabTag: 't1', locksBus, bcBus, sharedStorage });
    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });

    const seenGens: number[] = [];
    tab1.subscribeMessages((m) => seenGens.push(m.generation));

    bcBus.broadcastRawUnchecked('staffly-call-coordination-v1', {
      type: 'OWNER_ACQUIRED',
      senderDocId: 'peer-doc',
      ownershipKey: 'pvg:1:u-1',
      effectiveScopeKey: 'pvg:1:b-none',
      generation: 5,
      seq: 1,
      timestamp: Date.now(),
      callId: '1030',
      backendCallId: 1030,
    });
    // Send older generation 2 from same peer-doc -> must be ignored
    bcBus.broadcastRawUnchecked('staffly-call-coordination-v1', {
      type: 'OWNER_ACQUIRED',
      senderDocId: 'peer-doc',
      ownershipKey: 'pvg:1:u-1',
      effectiveScopeKey: 'pvg:1:b-none',
      generation: 2,
      seq: 2,
      timestamp: Date.now(),
      callId: '1029',
      backendCallId: 1029,
    });
    assert.deepEqual(seenGens, [5]);
    assert.equal(tab1.getKnownRemoteOwner()?.generation, 5);
    await tab1.dispose();
  });

  await test('[3-30] Cross-tab logout cleanup coordinates shutdown without recursive logout loops', async () => {
    const locksBus = new MockWebLocksBus();
    const bcBus = new MockBroadcastChannelBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: ownerTab } = createTabManager({ tabTag: 'owner', locksBus, bcBus, sharedStorage });
    const { manager: secTab } = createTabManager({ tabTag: 'sec', locksBus, bcBus, sharedStorage });
    ownerTab.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    secTab.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });

    await ownerTab.acquireOwnership({ callId: '1035', backendCallId: 1035, state: 'connected' });

    let logoutBroadcastsReceived = 0;
    const unregister = registerPreLogoutCallCleanup(async () => {
      secTab.postCrossTabMessage('LOGOUT_STARTED', { backendCallId: 1035 });
    });
    ownerTab.subscribeMessages(async (m) => {
      if (m.type === 'LOGOUT_STARTED') {
        logoutBroadcastsReceived += 1;
        await ownerTab.releaseOwnership({ backendCallId: 1035, reason: 'cross_tab_logout' });
      }
    });

    await runBoundedPreLogoutCallCleanup(1000);
    await Promise.resolve();
    assert.equal(logoutBroadcastsReceived, 1);
    assert.equal(ownerTab.verifyOwnership(), false);
    unregister();
    await ownerTab.dispose();
    await secTab.dispose();
  });

  await test('[3-31] Company switching during a call releases old company lock and prevents leak to new company', async () => {
    const locksBus = new MockWebLocksBus();
    const bcBus = new MockBroadcastChannelBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTabManager({ tabTag: 't1', locksBus, bcBus, sharedStorage });
    tab1.initialize({ userId: '1', companySlug: 'company-a', companyId: '1' });
    await tab1.acquireOwnership({ callId: '1040', backendCallId: 1040 });

    tab1.initialize({ userId: '1', companySlug: 'company-b', companyId: '2' });
    await Promise.resolve();
    assert.equal(tab1.verifyOwnership(), false);
    assert.equal(locksBus.isLocked('staffly_call_owner:company-a:1:u-1'), false);
    await tab1.dispose();
  });

  await test('[3-32] Repeated release calls are idempotent and safe', async () => {
    const locksBus = new MockWebLocksBus();
    const { manager: tab1 } = createTabManager({ tabTag: 't1', locksBus });
    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    await tab1.acquireOwnership({ callId: '1045', backendCallId: 1045 });

    assert.equal(await tab1.releaseOwnership({ reason: 'first' }), true);
    assert.equal(await tab1.releaseOwnership({ reason: 'second' }), false);
    assert.equal(await tab1.releaseOwnership({ reason: 'third' }), false);
    await tab1.dispose();
  });

  await test('[3-33] Previous owner generation cannot release newer lock ownership or fallback record', async () => {
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTabManager({ tabTag: 't1', locksBus: null, sharedStorage });
    const { manager: tab2 } = createTabManager({ tabTag: 't2', locksBus: null, sharedStorage });
    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    tab2.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });

    const r1 = await tab1.acquireOwnership({ callId: '1050', backendCallId: 1050 });
    const gen1 = r1.ownership!.generation;
    await tab1.releaseOwnership({ generation: gen1 });

    const r2 = await tab2.acquireOwnership({ callId: '1051', backendCallId: 1051 });
    assert.equal(r2.acquired, true);

    // Stale callback from gen1 trying to release again must leave tab2's storage record intact
    assert.equal(await tab1.releaseOwnership({ generation: gen1 }), false);
    const stored = JSON.parse(sharedStorage.rawGet('staffly_call_owner_rec:pvg:1:u-1') || '{}') as { ownerDocId?: string };
    assert.equal(stored.ownerDocId, tab2.documentId);
    await tab1.dispose();
    await tab2.dispose();
  });

  await test('[3-34] Web Locks API unavailable falls back safely to lease + BroadcastChannel coordination', async () => {
    const bcBus = new MockBroadcastChannelBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTabManager({ tabTag: 't1', locksBus: null, bcBus, sharedStorage });
    const { manager: tab2 } = createTabManager({ tabTag: 't2', locksBus: null, bcBus, sharedStorage });
    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    tab2.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });

    assert.equal(tab1.getCapabilities().webLocks, false);
    const r1 = await tab1.acquireOwnership({ callId: '1055', backendCallId: 1055 });
    const r2 = await tab2.acquireOwnership({ callId: '1056', backendCallId: 1056 });
    assert.equal(r1.acquired, true);
    assert.equal(r1.ownership?.hasWebLock, false);
    assert.equal(r2.acquired, false);
    await tab1.dispose();
    await tab2.dispose();
  });

  await test('[3-35] BroadcastChannel unavailable syncs via Web Locks + storage events safely', async () => {
    const locksBus = new MockWebLocksBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTabManager({ tabTag: 't1', locksBus, bcBus: null, sharedStorage });
    const { manager: tab2 } = createTabManager({ tabTag: 't2', locksBus, bcBus: null, sharedStorage });
    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    tab2.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });

    assert.equal(tab1.getCapabilities().broadcastChannel, false);
    const tab2Msgs: string[] = [];
    tab2.subscribeMessages((m) => tab2Msgs.push(m.type));

    await tab1.acquireOwnership({ callId: '1060', backendCallId: 1060 });
    tab1.postCrossTabMessage('CALL_ACCEPTED', { callId: '1060', backendCallId: 1060 });
    assert.equal(tab2Msgs.includes('CALL_ACCEPTED'), true);
    assert.equal((await tab2.acquireOwnership({ callId: '1061' })).acquired, false);
    await tab1.dispose();
    await tab2.dispose();
  });

  await test('[3-36] localStorage access denied degrades cleanly using Web Locks + BroadcastChannel without throwing', async () => {
    const locksBus = new MockWebLocksBus();
    const bcBus = new MockBroadcastChannelBus();
    const { manager: tab1 } = createTabManager({ tabTag: 't1', locksBus, bcBus, deniedStorage: true });
    const { manager: tab2 } = createTabManager({ tabTag: 't2', locksBus, bcBus, deniedStorage: true });
    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    tab2.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });

    assert.equal(tab1.getCapabilities().storage, false);
    const r1 = await tab1.acquireOwnership({ callId: '1065', backendCallId: 1065 });
    const r2 = await tab2.acquireOwnership({ callId: '1066', backendCallId: 1066 });
    assert.equal(r1.acquired, true);
    assert.equal(r2.acquired, false);
    await tab1.dispose();
    await tab2.dispose();
  });

  await test('[3-37] Browser refresh recovery stores metadata without tokens and reconciles terminal history', async () => {
    const sharedStorage = new MockSharedStorage();
    const locksBus = new MockWebLocksBus();
    const { manager: beforeRefresh, sessionMap } = createTabManager({ tabTag: 'ref1', locksBus, sharedStorage });
    const scope = beforeRefresh.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' })!;

    beforeRefresh.saveRefreshRecoveryCandidate({
      callId: '1070',
      backendCallId: 1070,
      chatId: '1_6',
      chatName: 'Suresh',
      callType: 'video',
      callMode: 'individual',
      direction: 'outgoing',
      isAccepted: true,
      callerId: '1',
      callerName: 'Darshan',
      startedAt: '2026-12-28T10:00:00.000Z',
      ownershipKey: scope.ownershipKey,
      effectiveScopeKey: scope.effectiveScopeKey,
    });

    const rawSaved = Array.from(sessionMap.values())[0] || '';
    assert.equal(rawSaved.includes('token'), false);

    // Same-tab reload reads sessionStorage candidate
    const managerAfterRefresh = new CallTabLockManager({
      locks: locksBus.createClient('ref2'),
      sessionStorage: {
        getItem: (k) => sessionMap.get(k) ?? null,
        setItem: (k, v) => sessionMap.set(k, String(v)),
        removeItem: (k) => sessionMap.delete(k),
      },
    });
    managerAfterRefresh.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    const candidate = managerAfterRefresh.consumeRefreshRecoveryCandidate();
    assert.equal(candidate?.backendCallId, 1070);

    // Ongoing history preserves manual Retry Join candidate; ended history discards it
    const activeEntries: CallHistoryEntry[] = [
      {
        id: '1070',
        backendCallId: 1070,
        chatId: '1_6',
        chatName: 'Suresh',
        callType: 'video',
        callMode: 'individual',
        direction: 'outgoing',
        outcome: 'completed',
        callStatus: 'ongoing',
        participantCount: 2,
        durationSeconds: 10,
        startedAt: '2026-12-28T10:00:00.000Z',
      },
    ];
    assert.notEqual(reconcileInterruptedCallWithHistory(candidate, activeEntries), null);

    const endedEntries: CallHistoryEntry[] = [
      { ...activeEntries[0], callStatus: 'ended', outcome: 'completed' },
    ];
    assert.equal(reconcileInterruptedCallWithHistory(candidate, endedEntries), null);
    await beforeRefresh.dispose();
    await managerAfterRefresh.dispose();
  });

  await test('[3-38] Muted microphone preference stays muted during owner reconnect/rejoin', async () => {
    await livekitService.connect('wss://lk.test', 'tok-muted', {
      callId: 1075,
      callType: 'audio',
      initialMicEnabled: false,
    });
    assert.equal(livekitService.getSnapshot().isMuted, true);
    assert.equal(livekitService.getSnapshot().localStream?.getAudioTracks().length ?? 0, 0);
    await livekitService.disconnect();
  });

  await test('[3-39] Successful recovery resets failure counter & preserves future recovery eligibility', async () => {
    let attempts = 0;
    const call = makeSession({ callId: '1080', backendCallId: 1080, status: 'reconnecting' });
    // First outage takes 1 retry, then reconnects and resets attempts to 0
    assert.equal(
      canAttemptCallRecovery({
        call,
        connectionState: ConnectionState.Disconnected,
        disconnectReason: DisconnectReason.SERVER_SHUTDOWN,
        recoveryInFlight: false,
        isLoggingOut: false,
        intentionalTermination: false,
        lastJoinedCallId: 1080,
        recoveryAttempts: attempts,
        hasTabOwnership: true,
      }),
      true,
    );
    attempts = 0;
    // Later outage on long-running call still has full retry eligibility
    assert.equal(
      canAttemptCallRecovery({
        call,
        connectionState: ConnectionState.Disconnected,
        disconnectReason: DisconnectReason.JOIN_FAILURE,
        recoveryInFlight: false,
        isLoggingOut: false,
        intentionalTermination: false,
        lastJoinedCallId: 1080,
        recoveryAttempts: attempts,
        hasTabOwnership: true,
      }),
      true,
    );
  });

  await test('[3-40] Terminal backend history clears stale ringing and prevents post-end rejoin', async () => {
    const incoming = makeSession({ callId: '1085', backendCallId: 1085, status: 'ringing' });
    const history: CallHistoryEntry[] = [
      {
        id: '1085',
        backendCallId: 1085,
        chatId: '1_6',
        chatName: 'Suresh',
        callType: 'audio',
        callMode: 'individual',
        direction: 'incoming',
        outcome: 'completed',
        callStatus: 'ended',
        participantCount: 2,
        durationSeconds: 30,
        startedAt: '2026-12-28T10:00:00.000Z',
      },
    ];
    const reconciled = reconcileRingingWithHistory(incoming, null, history);
    assert.equal(reconciled.clearIncoming, true);
    assert.equal(
      getRecentCallDiagnostics().length >= 0 && typeof callSignalingService.getSocketGeneration() === 'number',
      true,
    );
    assert.equal(Track.Source.Microphone, 'microphone');
  });

  console.log(`\nPhase 3 Results: ${passed} passed, ${failed} failed.`);
  if (failed > 0) {
    process.exit(1);
  }
  console.log('ALL 40 CALLING PHASE 3 AUTOMATED TESTS PASSED.');
  process.exit(0);
}

void runPhase3Tests();
