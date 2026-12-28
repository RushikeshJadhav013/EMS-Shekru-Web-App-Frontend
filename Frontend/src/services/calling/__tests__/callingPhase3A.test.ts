import assert from 'node:assert/strict';
import { ConnectionState, DisconnectReason } from 'livekit-client';
import {
  installGlobalMocks,
  makeFakeJwt,
  mockAudioControl,
  resetMockLiveKitBehavior,
  setMockOnline,
  storageMap,
} from './testMocks';

installGlobalMocks();

import {
  CALL_DESKTOP_NOTIF_CLAIMS_KEY,
  CALL_DESKTOP_NOTIF_PREFIX,
  CallTabLockManager,
  MAX_DESKTOP_NOTIF_CLAIMS,
  type BroadcastChannelLike,
  type StorageLike,
  type WebLockManagerLike,
} from '@/services/calling/callTabLock';
import {
  BoundedIdCollection,
  buildRecoveryStopErrorSession,
  buildRestoredRefreshSession,
  canAttemptCallRecovery,
  shouldSaveRefreshRecoveryCandidate,
} from '@/services/calling/callLifecycleController';
import {
  evaluateIncomingCallDisposition,
  reconcileRingingWithHistory,
} from '@/services/calling/callEventReducer';
import { callRingtoneService } from '@/services/calling/callRingtoneService';
import { clearCallDiagnostics } from '@/services/calling/callDiagnostics';
import {
  registerPreLogoutCallCleanup,
  runBoundedPreLogoutCallCleanup,
} from '@/services/calling/callLogoutCoordinator';
import { livekitService } from '@/services/calling/livekitService';
import { NOTIFICATIONS_ENABLED_KEY } from '@/utils/desktopNotifications';
import { isTerminatedCallError, mapCallErrorMessage, SAFE_ERROR_MESSAGES, shouldStopCallRecovery } from '@/utils/safeUserError';
import type { CallHistoryEntry, CallSession } from '@/types/calling';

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
}

class MockBroadcastChannelBus {
  private channels = new Map<string, Set<MockBroadcastChannelInstance>>();

  createChannel(name: string): BroadcastChannelLike {
    let set = this.channels.get(name);
    if (!set) {
      set = new Set();
      this.channels.set(name, set);
    }
    const inst = new MockBroadcastChannelInstance(name, this, set);
    set.add(inst);
    return inst;
  }

  broadcast(name: string, sender: MockBroadcastChannelInstance, payload: unknown): void {
    const peers = this.channels.get(name);
    if (!peers) return;
    const cloned = JSON.parse(JSON.stringify(payload)) as unknown;
    peers.forEach((peer) => {
      if (peer === sender || peer.closed) return;
      const evt = { data: cloned } as MessageEvent;
      peer.listeners.forEach((cb) => cb(evt));
      if (peer.onmessage) peer.onmessage(evt);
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
    if (!this.closed) this.bus.broadcast(this.name, this, message);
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

  private emit(sourceTabId: string, key: string, newValue: string | null): void {
    const evt = { key, newValue } as StorageEvent;
    this.subscribers.forEach((cbs, tabId) => {
      if (tabId !== sourceTabId) cbs.forEach((cb) => cb(evt));
    });
  }

  createScopedStorage(tabId: string): StorageLike {
    const map = this.map;
    const emit = this.emit.bind(this);
    return {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => {
        const s = String(value);
        map.set(key, s);
        emit(tabId, key, s);
      },
      removeItem: (key: string) => {
        map.delete(key);
        emit(tabId, key, null);
      },
      get length() {
        return map.size;
      },
      key: (idx: number) => Array.from(map.keys())[idx] ?? null,
    };
  }

  rawMap(): Map<string, string> {
    return this.map;
  }
}

function createTab(params: {
  tag: string;
  locks?: MockWebLocksBus | null;
  bc?: MockBroadcastChannelBus | null;
  sharedStorage?: MockSharedStorage;
  visibility?: () => DocumentVisibilityState;
  focused?: () => boolean;
  now?: () => number;
}): { manager: CallTabLockManager; sessionMap: Map<string, string> } {
  const sessionMap = new Map<string, string>();
  const manager = new CallTabLockManager({
    locks: params.locks === null ? null : params.locks?.createClient(params.tag),
    createBroadcastChannel:
      params.bc === null
        ? null
        : params.bc
          ? (name) => params.bc!.createChannel(name)
          : undefined,
    storage: params.sharedStorage ? params.sharedStorage.createScopedStorage(params.tag) : null,
    sessionStorage: {
      getItem: (k) => sessionMap.get(k) ?? null,
      setItem: (k, v) => sessionMap.set(k, String(v)),
      removeItem: (k) => sessionMap.delete(k),
    },
    windowTarget: params.sharedStorage?.subscribeWindow(params.tag) ?? null,
    getVisibilityState: params.visibility,
    hasFocus: params.focused,
    now: params.now,
    heartbeatIntervalMs: 60_000,
    hiddenRingtoneDelayMs: 0,
  });
  return { manager, sessionMap };
}

function makeCallSession(overrides: Partial<CallSession> = {}): CallSession {
  return {
    callId: '2000',
    backendCallId: 2000,
    chatId: '1_6',
    chatName: 'Suresh Chaudhari',
    callType: 'video',
    callMode: 'individual',
    direction: 'outgoing',
    status: 'connected',
    callerId: '1',
    callerName: 'Darshan Patil',
    startedAt: '2026-12-28T11:00:00.000Z',
    participants: [
      { userId: '1', name: 'Darshan Patil', isLocal: true, connectionState: 'connected' },
      { userId: '6', name: 'Suresh Chaudhari', isLocal: false, connectionState: 'connected' },
    ],
    isAccepted: true,
    isTransportConnected: true,
    isRoomConnected: true,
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
  callRingtoneService.setRetryOwnershipGuard(null);
  callRingtoneService.clearSuppressedHistory();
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

async function runPhase3ATests(): Promise<void> {
  await test('[3A-01] Terminal LiveKit recovery releases call ownership cleanly without page refresh', async () => {
    const locks = new MockWebLocksBus();
    const bc = new MockBroadcastChannelBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTab({ tag: 't1', locks, bc, sharedStorage });
    const { manager: tab2 } = createTab({ tag: 't2', locks, bc, sharedStorage });
    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    tab2.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });

    const acq = await tab1.acquireOwnership({ callId: '2001', backendCallId: 2001, state: 'reconnecting' });
    assert.equal(acq.acquired, true);

    const err = Object.assign(new Error('Call has already ended'), { status: 410 });
    assert.equal(isTerminatedCallError(err), true);
    assert.equal(await tab1.releaseOwnership({ backendCallId: 2001, generation: acq.ownership!.generation, reason: 'livekit_recovery_terminated' }), true);
    assert.equal(tab1.verifyOwnership(), false);
    assert.equal((await tab2.acquireOwnership({ callId: '2002', backendCallId: 2002 })).acquired, true);
    await tab1.dispose();
    await tab2.dispose();
  });

  await test('[3A-02] New outgoing call can be acquired immediately after terminal cleanup', async () => {
    const locks = new MockWebLocksBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTab({ tag: 't1', locks, sharedStorage });
    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });

    const g1 = (await tab1.acquireOwnership({ callId: '2003', backendCallId: 2003 })).ownership!.generation;
    await tab1.releaseOwnership({ backendCallId: 2003, generation: g1, reason: 'livekit_recovery_terminated' });
    const next = await tab1.acquireOwnership({ callId: 'pending-2004', state: 'starting' });
    assert.equal(next.acquired, true);
    await tab1.dispose();
  });

  await test('[3A-03] Incoming call can be accepted immediately after terminal recovery cleanup', async () => {
    const locks = new MockWebLocksBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTab({ tag: 't1', locks, sharedStorage });
    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });

    const g1 = (await tab1.acquireOwnership({ callId: '2005', backendCallId: 2005 })).ownership!.generation;
    await tab1.releaseOwnership({ backendCallId: 2005, generation: g1, reason: 'livekit_recovery_terminated' });

    const disp = evaluateIncomingCallDisposition({
      payloadCallId: 2006,
      initiatedBy: '6',
      currentUserId: '1',
      incomingStatus: 'ringing',
      isTokenValid: true,
      isTerminated: false,
      isHandledElsewhere: false,
      hasRemoteOwnerForThisCall: tab1.hasRemoteOwnerForCall(2006),
      hasAnyRemoteActiveOwner: Boolean(tab1.getKnownRemoteOwner()),
      localActiveCall: null,
      localIncomingCall: null,
    });
    assert.equal(disp.kind, 'accept_modal');
    assert.equal((await tab1.acquireOwnership({ callId: '2006', backendCallId: 2006, reason: 'incoming_accept' })).acquired, true);
    await tab1.dispose();
  });

  await test('[3A-04] Stale ringing reconciliation via backend history releases active ownership', async () => {
    const locks = new MockWebLocksBus();
    const bc = new MockBroadcastChannelBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTab({ tag: 't1', locks, bc, sharedStorage });
    const { manager: tab2 } = createTab({ tag: 't2', locks, bc, sharedStorage });
    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    tab2.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });

    const acq = await tab1.acquireOwnership({ callId: '2010', backendCallId: 2010, state: 'ringing' });
    const outgoingRinging = makeCallSession({
      callId: '2010',
      backendCallId: 2010,
      status: 'ringing',
      isAccepted: false,
      isTransportConnected: false,
    });
    const hist: CallHistoryEntry[] = [
      {
        id: 'h-2010',
        backendCallId: 2010,
        chatId: '1_6',
        chatName: 'Suresh',
        callType: 'audio',
        callMode: 'individual',
        direction: 'outgoing',
        outcome: 'missed',
        callStatus: 'missed',
        participantCount: 2,
        durationSeconds: 0,
        startedAt: '2026-12-28T11:00:00.000Z',
      },
    ];
    const rec = reconcileRingingWithHistory(null, outgoingRinging, hist);
    assert.equal(rec.clearActiveRinging, true);
    await tab1.releaseOwnership({ backendCallId: 2010, generation: acq.ownership!.generation, reason: 'history_reconcile_terminated' });
    assert.equal((await tab2.acquireOwnership({ callId: '2011', backendCallId: 2011 })).acquired, true);
    await tab1.dispose();
    await tab2.dispose();
  });

  await test('[3A-05] Resume recovery failure builds consistent error state rather than leaving UI stuck', async () => {
    const activeCall = makeCallSession({ callId: '2015', backendCallId: 2015, status: 'reconnecting', isAccepted: true });
    const err = Object.assign(new Error('Conflict'), { status: 409 });
    assert.equal(shouldStopCallRecovery(err), true);
    const msg = mapCallErrorMessage(err, 'join');
    const errored = buildRecoveryStopErrorSession(activeCall, msg);
    assert.equal(errored.status, 'error');
    assert.equal(errored.isAccepted, true);
    assert.equal(errored.isTransportConnected, false);
    assert.equal(Boolean(errored.errorMessage), true);
  });

  await test('[3A-06] Eligible Retry Join keeps Retry capability when accepted call stops auto-recovery', async () => {
    const call = makeCallSession({ callId: '2020', backendCallId: 2020, status: 'connecting', isAccepted: true });
    const errored = buildRecoveryStopErrorSession(call, SAFE_ERROR_MESSAGES.CALL_JOIN_RETRY);
    assert.equal(errored.status, 'error');
    assert.equal(errored.isAccepted, true);
    assert.equal(errored.errorMessage, SAFE_ERROR_MESSAGES.CALL_JOIN_RETRY);
  });

  await test('[3A-07] Unaccepted outgoing ringing call is NOT saved and NOT restored with Retry Join', async () => {
    const outgoingRinging = makeCallSession({
      callId: '2025',
      backendCallId: 2025,
      status: 'ringing',
      isAccepted: false,
      isTransportConnected: false,
    });
    assert.equal(shouldSaveRefreshRecoveryCandidate(outgoingRinging), false);

    // Even if a legacy candidate with isAccepted: false exists in sessionStorage, restore rejects it
    const restored = buildRestoredRefreshSession({
      candidate: {
        callId: '2025',
        backendCallId: 2025,
        chatId: '1_6',
        chatName: 'Suresh',
        callType: 'audio',
        callMode: 'individual',
        direction: 'outgoing',
        isAccepted: false,
        callerId: '1',
        callerName: 'Darshan',
        startedAt: '2026-12-28T11:00:00.000Z',
        ownershipKey: 'pvg:1:u-1',
        effectiveScopeKey: 'pvg:1:b-none',
        docId: 'old-doc',
        savedAt: Date.now(),
      },
      historyEntries: [],
      remoteOwner: null,
      userId: '1',
      companySlug: 'pvg',
      companyId: '1',
    });
    assert.equal(restored, null);
  });

  await test('[3A-08] Accepted active call remains eligible for manual post-refresh Retry Join', async () => {
    const active = makeCallSession({ callId: '2030', backendCallId: 2030, status: 'connected', isAccepted: true });
    assert.equal(shouldSaveRefreshRecoveryCandidate(active), true);

    const restored = buildRestoredRefreshSession({
      candidate: {
        callId: '2030',
        backendCallId: 2030,
        chatId: '1_6',
        chatName: 'Suresh',
        callType: 'video',
        callMode: 'individual',
        direction: 'outgoing',
        isAccepted: true,
        callerId: '1',
        callerName: 'Darshan',
        startedAt: '2026-12-28T11:00:00.000Z',
        ownershipKey: 'pvg:1:u-1',
        effectiveScopeKey: 'pvg:1:b-none',
        docId: 'old-doc',
        savedAt: Date.now(),
      },
      historyEntries: [
        {
          id: '2030',
          backendCallId: 2030,
          chatId: '1_6',
          chatName: 'Suresh',
          callType: 'video',
          callMode: 'individual',
          direction: 'outgoing',
          outcome: 'completed',
          callStatus: 'ongoing',
          participantCount: 2,
          durationSeconds: 15,
          startedAt: '2026-12-28T11:00:00.000Z',
        },
      ],
      remoteOwner: null,
      userId: '1',
      companySlug: 'pvg',
      companyId: '1',
    });
    assert.notEqual(restored, null);
    assert.equal(restored?.status, 'error');
    assert.equal(restored?.isAccepted, true);
  });

  await test('[3A-09] Ended call refresh candidate is discarded after history check', async () => {
    const restored = buildRestoredRefreshSession({
      candidate: {
        callId: '2035',
        backendCallId: 2035,
        chatId: '1_6',
        chatName: 'Suresh',
        callType: 'audio',
        callMode: 'individual',
        direction: 'incoming',
        isAccepted: true,
        callerId: '6',
        callerName: 'Suresh',
        startedAt: '2026-12-28T11:00:00.000Z',
        ownershipKey: 'pvg:1:u-1',
        effectiveScopeKey: 'pvg:1:b-none',
        docId: 'old-doc',
        savedAt: Date.now(),
      },
      historyEntries: [
        {
          id: '2035',
          backendCallId: 2035,
          chatId: '1_6',
          chatName: 'Suresh',
          callType: 'audio',
          callMode: 'individual',
          direction: 'incoming',
          outcome: 'completed',
          callStatus: 'ended',
          participantCount: 2,
          durationSeconds: 45,
          startedAt: '2026-12-28T11:00:00.000Z',
        },
      ],
      remoteOwner: null,
      userId: '1',
      companySlug: 'pvg',
      companyId: '1',
    });
    assert.equal(restored, null);
  });

  await test('[3A-10] OWNER_RESPONSE updates remote owner and marks matching incoming call handled elsewhere', async () => {
    const locks = new MockWebLocksBus();
    const bc = new MockBroadcastChannelBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTab({ tag: 't1', locks, bc, sharedStorage });
    const { manager: tab2 } = createTab({ tag: 't2', locks, bc, sharedStorage });
    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    await tab1.acquireOwnership({ callId: '2040', backendCallId: 2040, state: 'connected' });

    const seenResponses: string[] = [];
    tab2.subscribeMessages((msg) => seenResponses.push(`${msg.type}:${msg.backendCallId}`));
    tab2.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });

    assert.equal(seenResponses.includes('OWNER_RESPONSE:2040'), true);
    assert.equal(tab2.hasRemoteOwnerForCall(2040), true);
    await tab1.dispose();
    await tab2.dispose();
  });

  await test('[3A-11] Remote active call A prevents secondary tab from displaying or ringing incoming call B', async () => {
    const locks = new MockWebLocksBus();
    const bc = new MockBroadcastChannelBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTab({ tag: 't1', locks, bc, sharedStorage });
    const { manager: tab2 } = createTab({ tag: 't2', locks, bc, sharedStorage });
    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    tab2.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    await tab1.acquireOwnership({ callId: '2045', backendCallId: 2045, state: 'connected' });

    const remoteOwner = tab2.getKnownRemoteOwner();
    const tab2Disp = evaluateIncomingCallDisposition({
      payloadCallId: 2046,
      initiatedBy: '7',
      currentUserId: '1',
      incomingStatus: 'ringing',
      isTokenValid: true,
      isTerminated: false,
      isHandledElsewhere: false,
      hasRemoteOwnerForThisCall: tab2.hasRemoteOwnerForCall(2046),
      remoteActiveOwnerCallId: remoteOwner?.backendCallId,
      hasAnyRemoteActiveOwner: Boolean(remoteOwner),
      localActiveCall: null,
      localIncomingCall: null,
    });
    assert.equal(tab2Disp.kind, 'busy');
    if (tab2Disp.kind === 'busy') {
      assert.equal(tab2Disp.isDesignatedHandler, false);
    }
    await tab1.dispose();
    await tab2.dispose();
  });

  await test('[3A-12] Designated busy handler runs only on active call holder, avoiding duplicate busy requests', async () => {
    const tab1ActiveCall = makeCallSession({ callId: '2050', backendCallId: 2050, status: 'connected' });
    const tab1Disp = evaluateIncomingCallDisposition({
      payloadCallId: 2051,
      initiatedBy: '8',
      currentUserId: '1',
      isTokenValid: true,
      isTerminated: false,
      isHandledElsewhere: false,
      hasRemoteOwnerForThisCall: false,
      hasAnyRemoteActiveOwner: false,
      localActiveCall: tab1ActiveCall,
      localIncomingCall: null,
    });
    const tab2Disp = evaluateIncomingCallDisposition({
      payloadCallId: 2051,
      initiatedBy: '8',
      currentUserId: '1',
      isTokenValid: true,
      isTerminated: false,
      isHandledElsewhere: false,
      hasRemoteOwnerForThisCall: false,
      remoteActiveOwnerCallId: 2050,
      hasAnyRemoteActiveOwner: true,
      localActiveCall: null,
      localIncomingCall: null,
    });

    assert.deepEqual(tab1Disp, { kind: 'busy', isDesignatedHandler: true });
    assert.deepEqual(tab2Disp, { kind: 'busy', isDesignatedHandler: false, remoteCallId: 2050 });
  });

  await test('[3A-13] Incoming event arriving before OWNER_RESPONSE detects live remote owner once OWNER_RESPONSE arrives & ignores stale responses', async () => {
    const locks = new MockWebLocksBus();
    const bc = new MockBroadcastChannelBus();
    // Simulate storage unavailable so initial state depends strictly on OWNER_QUERY -> OWNER_RESPONSE
    const { manager: tab1 } = createTab({ tag: 't1', locks, bc });
    const { manager: tab2 } = createTab({ tag: 't2', locks, bc });
    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    await tab1.acquireOwnership({ callId: '2055', backendCallId: 2055, state: 'connected' });

    const events: Array<{ type: string; confirmedLive: boolean }> = [];
    tab2.subscribeMessages((msg) => {
      const live = tab2.getKnownRemoteOwner();
      events.push({
        type: msg.type,
        confirmedLive: Boolean(live && live.ownerDocId === msg.senderDocId && live.generation === msg.generation),
      });
    });

    tab2.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    assert.equal(events.some((e) => e.type === 'OWNER_RESPONSE' && e.confirmedLive), true);

    // Release call 2055 -> subsequent getKnownRemoteOwner() is null (stale messages cannot falsely trigger busy)
    await tab1.releaseOwnership({ backendCallId: 2055 });
    assert.equal(tab2.getKnownRemoteOwner(), null);
    await tab1.dispose();
    await tab2.dispose();
  });

  await test('[3A-14] Delayed cleanup from older call generation cannot release newer call ownership', async () => {
    const locks = new MockWebLocksBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTab({ tag: 't1', locks, sharedStorage });
    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });

    const oldLock = await tab1.acquireOwnership({ callId: '2060', backendCallId: 2060 });
    await tab1.releaseOwnership({ backendCallId: 2060, generation: oldLock.ownership!.generation });

    const newLock = await tab1.acquireOwnership({ callId: '2061', backendCallId: 2061 });
    assert.equal(newLock.acquired, true);

    // Delayed cleanup using old callId + old generation MUST be ignored
    const released = await tab1.releaseOwnership({
      backendCallId: 2060,
      generation: oldLock.ownership!.generation,
      reason: 'delayed_recovery_terminated',
    });
    assert.equal(released, false);
    assert.equal(tab1.verifyOwnership({ backendCallId: 2061, generation: newLock.ownership!.generation }), true);
    await tab1.dispose();
  });

  await test('[3A-15] Duplicate cleanup calls are idempotent and safe', async () => {
    const locks = new MockWebLocksBus();
    const { manager: tab1 } = createTab({ tag: 't1', locks });
    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    const acq = await tab1.acquireOwnership({ callId: '2065', backendCallId: 2065 });

    assert.equal(await tab1.releaseOwnership({ backendCallId: 2065, generation: acq.ownership!.generation }), true);
    assert.equal(await tab1.releaseOwnership({ backendCallId: 2065, generation: acq.ownership!.generation }), false);
    await tab1.cleanup();
    await tab1.dispose();
  });

  await test('[3A-16] Notification claim storage uses a single bounded entry capped at MAX_DESKTOP_NOTIF_CLAIMS', async () => {
    let clock = 1_000_000;
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTab({ tag: 't1', sharedStorage, now: () => clock });
    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });

    for (let i = 1; i <= 90; i += 1) {
      clock += 100;
      assert.equal(tab1.claimDesktopNotificationForCall(String(i)), true);
    }

    const raw = sharedStorage.rawMap().get(CALL_DESKTOP_NOTIF_CLAIMS_KEY);
    assert.ok(raw);
    const parsed = JSON.parse(raw) as Array<[string, number]>;
    assert.equal(parsed.length, MAX_DESKTOP_NOTIF_CLAIMS);
    assert.equal(tab1.claimDesktopNotificationForCall('90'), false);
    await tab1.dispose();
  });

  await test('[3A-17] Expired notification claims and expired legacy keys are pruned without touching active or unrelated storage', async () => {
    let clock = 500_000;
    const sharedStorage = new MockSharedStorage();
    sharedStorage.rawMap().set('unrelated_app_key', 'keep-me');
    sharedStorage.rawMap().set(`${CALL_DESKTOP_NOTIF_PREFIX}pvg:1:u-1:oldLegacy`, String(clock - 120_000));
    sharedStorage.rawMap().set(`${CALL_DESKTOP_NOTIF_PREFIX}pvg:1:u-1:activeLegacy`, String(clock - 5_000));

    const { manager: tab1 } = createTab({ tag: 't1', sharedStorage, now: () => clock });
    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });

    // Expired legacy pruned, active legacy preserved, unrelated key untouched
    assert.equal(sharedStorage.rawMap().has(`${CALL_DESKTOP_NOTIF_PREFIX}pvg:1:u-1:oldLegacy`), false);
    assert.equal(sharedStorage.rawMap().has(`${CALL_DESKTOP_NOTIF_PREFIX}pvg:1:u-1:activeLegacy`), true);
    assert.equal(sharedStorage.rawMap().get('unrelated_app_key'), 'keep-me');
    assert.equal(tab1.claimDesktopNotificationForCall('activeLegacy'), false);

    clock += 70_000;
    assert.equal(tab1.claimDesktopNotificationForCall('activeLegacy'), true);
    await tab1.dispose();
  });

  await test('[3A-18] BoundedIdCollection enforces maxSize and expires entries past TTL', async () => {
    let clock = 10_000;
    const col = new BoundedIdCollection<number>({ maxSize: 3, ttlMs: 5_000, now: () => clock });
    col.add(1);
    col.add(2);
    col.add(3);
    col.add(4);
    assert.equal(col.size, 3);
    assert.equal(col.has(1), false);
    assert.equal(col.has(4), true);

    clock += 6_000;
    assert.equal(col.has(4), false);
    assert.equal(col.size, 0);
  });

  await test('[3A-19] Manual ringtone retryPlay verifies ringtone ownership and refuses non-owner playback', async () => {
    storageMap.set(NOTIFICATIONS_ENABLED_KEY, 'true');
    mockAudioControl.shouldRejectPlay = true;

    let allowRetry = false;
    const unsubGuard = callRingtoneService.setRetryOwnershipGuard(async () => allowRetry);

    callRingtoneService.start('2070');
    await Promise.resolve();
    await Promise.resolve();

    const blockedRetry = await callRingtoneService.retryPlay();
    assert.equal(blockedRetry, false);
    assert.equal(mockAudioControl.createdInstances[0]?.playCalls, 1);

    // Once ownership IS granted on a fresh blocked session, retryPlay succeeds
    callRingtoneService.clearSuppressedHistory();
    allowRetry = true;
    callRingtoneService.start('2071');
    await Promise.resolve();
    await Promise.resolve();
    mockAudioControl.shouldRejectPlay = false;

    const allowedRetry = await callRingtoneService.retryPlay();
    assert.equal(allowedRetry, true);
    callRingtoneService.stop('2071', true);
    unsubGuard();
  });

  await test('[3A-20] Autoplay handoff from Tab 1 to Tab 2 prevents Tab 1 from dual-ringing on later user tap', async () => {
    const locks = new MockWebLocksBus();
    const bc = new MockBroadcastChannelBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTab({ tag: 't1', locks, bc, sharedStorage });
    const { manager: tab2 } = createTab({ tag: 't2', locks, bc, sharedStorage });
    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    tab2.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });

    assert.equal(await tab1.claimRingtoneOwnership({ callId: '2075', backendCallId: 2075 }), true);
    tab1.releaseRingtoneOwnership('2075', 'autoplay_blocked');
    assert.equal(await tab2.claimRingtoneOwnership({ callId: '2075', backendCallId: 2075 }), true);

    assert.equal(tab1.hasRemoteRingtoneOwner('2075'), true);
    storageMap.set(NOTIFICATIONS_ENABLED_KEY, 'true');
    mockAudioControl.shouldRejectPlay = true;
    const unsubGuard = callRingtoneService.setRetryOwnershipGuard(async (cid) => {
      if (tab1.hasRemoteRingtoneOwner(cid)) return false;
      return tab1.claimRingtoneOwnership({ callId: cid, preferVisible: false });
    });

    callRingtoneService.start('2075');
    await Promise.resolve();
    await Promise.resolve();
    mockAudioControl.shouldRejectPlay = false;

    // Tab 1 tap must NOT start a second ringtone while Tab 2 holds ringtone ownership
    assert.equal(await callRingtoneService.retryPlay(), false);
    assert.equal(tab2.hasRingtoneOwnership('2075'), true);
    callRingtoneService.stop('2075', true);
    unsubGuard();
    await tab1.dispose();
    await tab2.dispose();
  });

  await test('[3A-21] Logout releases active call ownership & ringtone cleanly across coordination', async () => {
    const locks = new MockWebLocksBus();
    const bc = new MockBroadcastChannelBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTab({ tag: 't1', locks, bc, sharedStorage });
    const { manager: tab2 } = createTab({ tag: 't2', locks, bc, sharedStorage });
    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });
    tab2.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });

    const acq = await tab1.acquireOwnership({ callId: '2080', backendCallId: 2080, state: 'connected' });
    const unreg = registerPreLogoutCallCleanup(async () => {
      await tab1.releaseOwnership({ backendCallId: 2080, generation: acq.ownership!.generation, reason: 'logout_cleanup' });
    });
    await runBoundedPreLogoutCallCleanup(1000);
    unreg();

    assert.equal(tab1.verifyOwnership(), false);
    assert.equal((await tab2.acquireOwnership({ callId: '2081', backendCallId: 2081 })).acquired, true);
    await tab1.dispose();
    await tab2.dispose();
  });

  await test('[3A-22] Company switch releases prior company ownership and isolates scoped remote state', async () => {
    const locks = new MockWebLocksBus();
    const bc = new MockBroadcastChannelBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTab({ tag: 't1', locks, bc, sharedStorage });
    tab1.initialize({ userId: '1', companySlug: 'co-alpha', companyId: '1' });
    await tab1.acquireOwnership({ callId: '2085', backendCallId: 2085 });

    tab1.initialize({ userId: '1', companySlug: 'co-beta', companyId: '2' });
    await Promise.resolve();
    assert.equal(tab1.verifyOwnership(), false);

    // Same user under co-alpha can now acquire safely once switched away
    const { manager: alphaTab } = createTab({ tag: 't2', locks, bc, sharedStorage });
    alphaTab.initialize({ userId: '1', companySlug: 'co-alpha', companyId: '1' });
    assert.equal((await alphaTab.acquireOwnership({ callId: '2086', backendCallId: 2086 })).acquired, true);
    await tab1.dispose();
    await alphaTab.dispose();
  });

  await test('[3A-23] Missing or temporary empty history preserves healthy ongoing call recovery without false termination', async () => {
    const active = makeCallSession({ callId: '2090', backendCallId: 2090, status: 'reconnecting', isAccepted: true });
    // Temporary history outage returning empty array must NEVER mark active call cleared
    const reconciled = reconcileRingingWithHistory(null, active, []);
    assert.equal(reconciled.clearActiveRinging, false);

    assert.equal(
      canAttemptCallRecovery({
        call: active,
        connectionState: ConnectionState.Disconnected,
        disconnectReason: DisconnectReason.UNKNOWN_REASON,
        recoveryInFlight: false,
        isLoggingOut: false,
        intentionalTermination: false,
        lastJoinedCallId: 2090,
        recoveryAttempts: 0,
        hasTabOwnership: true,
      }),
      true,
    );
  });

  await test('[3A-24] Closing an eligible Retry Join recovery card releases call ownership cleanly', async () => {
    const locks = new MockWebLocksBus();
    const sharedStorage = new MockSharedStorage();
    const { manager: tab1 } = createTab({ tag: 't1', locks, sharedStorage });
    tab1.initialize({ userId: '1', companySlug: 'pvg', companyId: '1' });

    const acq = await tab1.acquireOwnership({ callId: '2095', backendCallId: 2095, state: 'error' });
    assert.equal(tab1.verifyOwnership({ backendCallId: 2095, generation: acq.ownership!.generation }), true);
    await tab1.releaseOwnership({ backendCallId: 2095, generation: acq.ownership!.generation, reason: 'manual_end' });
    assert.equal(tab1.verifyOwnership(), false);
    assert.equal(makeFakeJwt(60, '1').split('.').length, 3);
    await livekitService.disconnect();
    await tab1.dispose();
  });

  console.log(`\nPhase 3A Results: ${passed} passed, ${failed} failed.`);
  if (failed > 0) {
    process.exit(1);
  }
  console.log('ALL 24 CALLING PHASE 3A AUTOMATED TESTS PASSED.');
  process.exit(0);
}

void runPhase3ATests();
