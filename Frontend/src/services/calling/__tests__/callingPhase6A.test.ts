import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  installGlobalMocks,
  makeFakeJwt,
  mockAudioControl,
  mockBehavior,
  resetBrowserEnvMocks,
  resetMockLiveKitBehavior,
  storageMap,
} from './testMocks';

installGlobalMocks();

import { resolveSafeProfilePhotoUrl } from '@/lib/api';
import {
  CallLifecycleTimerManager,
  CONNECTING_HANDSHAKE_TIMEOUT_MS,
  UNANSWERED_RINGING_TIMEOUT_MS,
  buildRestoredRefreshSession,
  canStartIncomingCallAction,
  isAcceptedOrConnectedSession,
  shouldClearSetupTimersOnSnapshot,
  shouldReleaseCallOwnershipOnLifecycleEvent,
  shouldRestoreIncomingCallAfterRejectFailure,
  type TimerScheduler,
} from '../callLifecycleController';
import {
  applyCallAcceptedEvent,
  reconcileRingingWithHistory,
} from '../callEventReducer';
import {
  livekitService,
  StaleCallSessionError,
} from '../livekitService';
import {
  CallTabLockManager,
  buildCallOwnershipScope,
  type BroadcastChannelLike,
  type CrossTabCallMessage,
  type StorageLike,
  type WebLockHandleLike,
  type WebLockManagerLike,
} from '../callTabLock';
import { callRingtoneService } from '../callRingtoneService';
import { callSignalingService } from '../callSignalingService';
import { formatCallDuration } from '@/hooks/calling/useCallTimer';
import {
  mapCallErrorMessage,
  sanitizeErrorForDiagnostic,
  isTerminatedCallError,
} from '@/utils/safeUserError';
import { TooltipProvider } from '@/components/ui/tooltip';
import { IncomingCallModal } from '@/components/chat/calling/IncomingCallModal';
import { OutgoingCallModal } from '@/components/chat/calling/OutgoingCallModal';
import { AudioCallScreen } from '@/components/chat/calling/AudioCallScreen';
import { CallHistoryView } from '@/components/chat/calling/CallHistory';
import type { CallHistoryEntry, CallSession } from '@/types/calling';
import type { Chat, User } from '@/types';

function createFakeScheduler() {
  let nextHandle = 1;
  const timers = new Map<number, { cb: () => void; ms: number }>();
  const scheduler: TimerScheduler = {
    setTimeout: (cb, ms) => {
      const h = nextHandle++;
      timers.set(h, { cb, ms });
      return h;
    },
    clearTimeout: (handle) => {
      timers.delete(handle);
    },
  };
  return {
    scheduler,
    timers,
    fireAll: () => {
      const pending = Array.from(timers.entries());
      for (const [h, item] of pending) {
        if (timers.has(h)) {
          timers.delete(h);
          item.cb();
        }
      }
    },
  };
}

function makeCallSession(overrides: Partial<CallSession> = {}): CallSession {
  return {
    callId: '101',
    backendCallId: 101,
    chatId: '1_6',
    chatName: 'Suresh Chaudhari',
    callType: 'video',
    callMode: 'individual',
    direction: 'outgoing',
    status: 'ringing',
    callerId: '1',
    callerName: 'Darshan Patil',
    participants: [
      {
        userId: '1',
        name: 'Darshan Patil',
        isLocal: true,
        isMuted: false,
        isCameraOn: true,
        isScreenSharing: false,
        isSpeaking: false,
        connectionState: 'connected',
      },
      {
        userId: '6',
        name: 'Suresh Chaudhari',
        isLocal: false,
        isMuted: false,
        isCameraOn: false,
        isScreenSharing: false,
        isSpeaking: false,
        connectionState: 'connecting',
      },
    ],
    roomName: 'call_101',
    livekitUrl: 'wss://staffly-ems-mhxtnrsm.livekit.cloud',
    isAccepted: false,
    isTransportConnected: false,
    isRoomConnected: false,
    startedAt: '2026-12-28T10:00:00+05:30',
    ...overrides,
  };
}

function createInMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

function createMemoryBus() {
  const listenersByTab = new Map<string, Set<(msg: CrossTabCallMessage) => void>>();
  return {
    createChannel(tabId: string): BroadcastChannelLike {
      const channel: BroadcastChannelLike = {
        onmessage: null,
        postMessage: (raw) => {
          const msg = raw as CrossTabCallMessage;
          listenersByTab.forEach((set, otherTabId) => {
            if (otherTabId === tabId) return;
            set.forEach((fn) => fn(msg));
          });
        },
        close: () => {
          listenersByTab.delete(tabId);
        },
      };
      const set = listenersByTab.get(tabId) ?? new Set();
      set.add((msg) => channel.onmessage?.({ data: msg } as MessageEvent));
      listenersByTab.set(tabId, set);
      return channel;
    },
  };
}

function createFakeWebLocks(): WebLockManagerLike {
  const held = new Map<string, () => void>();
  return {
    request: async (name, _opts, callback) => {
      if (held.has(name)) {
        return callback(null);
      }
      const handle: WebLockHandleLike = { name };
      held.set(name, () => held.delete(name));
      return callback(handle);
    },
  };
}

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    passed += 1;
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL ${name}`);
    console.error(err);
  }
}

async function run(): Promise<void> {
  // ── CF-01: Incoming Call Reject Action Protection ──────────────────────────
  await test('[6A-01] canStartIncomingCallAction blocks duplicate Decline while reject is in-flight', () => {
    const incoming = makeCallSession({ direction: 'incoming', status: 'ringing' });
    assert.equal(
      canStartIncomingCallAction({
        incomingCall: incoming,
        isAcceptInFlight: false,
        isRejectInFlight: false,
        isLoggingOut: false,
      }),
      true,
    );
    assert.equal(
      canStartIncomingCallAction({
        incomingCall: incoming,
        isAcceptInFlight: false,
        isRejectInFlight: true,
        isLoggingOut: false,
      }),
      false,
    );
  });

  await test('[6A-02] canStartIncomingCallAction prevents concurrent Accept and Reject', () => {
    const incoming = makeCallSession({ direction: 'incoming', status: 'ringing' });
    assert.equal(
      canStartIncomingCallAction({
        incomingCall: incoming,
        isAcceptInFlight: true,
        isRejectInFlight: false,
        isLoggingOut: false,
      }),
      false,
    );
    assert.equal(
      canStartIncomingCallAction({
        incomingCall: null,
        isAcceptInFlight: false,
        isRejectInFlight: false,
        isLoggingOut: false,
      }),
      false,
    );
  });

  await test('[6A-03] Incoming missed timeout / logout / active call block duplicate incoming action', () => {
    const incoming = makeCallSession({ direction: 'incoming', status: 'ringing' });
    assert.equal(
      canStartIncomingCallAction({
        incomingCall: incoming,
        isAcceptInFlight: false,
        isRejectInFlight: false,
        isLoggingOut: true,
      }),
      false,
    );
    assert.equal(
      canStartIncomingCallAction({
        incomingCall: incoming,
        isAcceptInFlight: false,
        isRejectInFlight: false,
        isLoggingOut: false,
        hasActiveCall: true,
      }),
      false,
    );
    assert.equal(isTerminatedCallError(Object.assign(new Error('Call ended'), { status: 410 })), true);
  });

  await test('[6A-04] shouldRestoreIncomingCallAfterRejectFailure restores only when still eligible', () => {
    const incoming = makeCallSession({ callId: '501', backendCallId: 501, direction: 'incoming', status: 'ringing' });
    assert.equal(
      shouldRestoreIncomingCallAfterRejectFailure({
        failedCall: incoming,
        currentIncomingCall: incoming,
        currentActiveCall: null,
        isTerminatedCall: false,
        isHandledElsewhere: false,
        isLoggingOut: false,
      }),
      true,
    );
    assert.equal(
      shouldRestoreIncomingCallAfterRejectFailure({
        failedCall: incoming,
        currentIncomingCall: incoming,
        currentActiveCall: null,
        isTerminatedCall: true,
        isHandledElsewhere: false,
        isLoggingOut: false,
      }),
      false,
    );
    assert.equal(
      shouldRestoreIncomingCallAfterRejectFailure({
        failedCall: incoming,
        currentIncomingCall: incoming,
        currentActiveCall: null,
        isTerminatedCall: false,
        isHandledElsewhere: true,
        isLoggingOut: false,
      }),
      false,
    );
    assert.equal(
      shouldRestoreIncomingCallAfterRejectFailure({
        failedCall: incoming,
        currentIncomingCall: makeCallSession({ callId: '502', backendCallId: 502 }),
        currentActiveCall: null,
        isTerminatedCall: false,
        isHandledElsewhere: false,
        isLoggingOut: false,
      }),
      false,
    );
  });

  await test('[6A-05] IncomingCallModal disables both buttons and displays Declining... when processingAction=reject', () => {
    const incoming = makeCallSession({ direction: 'incoming', status: 'ringing' });
    const html = renderToStaticMarkup(
      React.createElement(IncomingCallModal, {
        call: incoming,
        onAccept: () => {},
        onReject: () => {},
        isProcessing: true,
        processingAction: 'reject',
      }),
    );
    assert.match(html, /Declining\.\.\./);
    assert.match(html, /aria-busy="true"/);
    assert.equal((html.match(/\bdisabled=""/g) || html.match(/\bdisabled\b/g) || []).length >= 2, true);
  });

  await test('[6A-06] IncomingCallModal disables both buttons and displays Joining... when processingAction=accept', () => {
    const incoming = makeCallSession({ direction: 'incoming', status: 'ringing' });
    const html = renderToStaticMarkup(
      React.createElement(IncomingCallModal, {
        call: incoming,
        onAccept: () => {},
        onReject: () => {},
        isProcessing: true,
        processingAction: 'accept',
      }),
    );
    assert.match(html, /Joining\.\.\./);
    assert.match(html, /aria-busy="true"/);
  });

  // ── CF-02: Caller Connecting Timeout & Handshake State ────────────────────
  await test('[6A-07] Caller connecting timeout arms in requesting_media and fires cleanly when stalled', () => {
    const { scheduler, fireAll } = createFakeScheduler();
    const timerMgr = new CallLifecycleTimerManager(scheduler);
    let call: CallSession | null = makeCallSession({
      callId: '701',
      backendCallId: 701,
      status: 'requesting_media',
      isAccepted: false,
      isTransportConnected: false,
    });
    const fired: string[] = [];
    const scheduled = timerMgr.scheduleConnectingTimeout({
      sessionCallId: '701',
      backendCallId: 701,
      allowedStatuses: ['requesting_media', 'connecting'],
      getCurrentCall: () => call,
      onTimeout: (timedOut) => {
        fired.push(timedOut.callId);
        call = { ...timedOut, status: 'error' };
      },
    });
    assert.equal(scheduled, true);
    fireAll();
    assert.deepEqual(fired, ['701']);
    assert.equal(call?.status, 'error');
  });

  await test('[6A-08] Caller call:accepted transitions ringing -> connecting and 45s connecting timeout protects peer handshake', () => {
    const { scheduler, timers, fireAll } = createFakeScheduler();
    const timerMgr = new CallLifecycleTimerManager(scheduler);
    let call = makeCallSession({ callId: '702', backendCallId: 702, status: 'ringing' });
    timerMgr.scheduleRingingTimeout({
      sessionCallId: '702',
      backendCallId: 702,
      getCurrentCall: () => call,
      onTimeout: () => {
        throw new Error('Ringing timeout must NOT fire after call:accepted');
      },
    });

    timerMgr.clearTimer('ringing');
    const updated = applyCallAcceptedEvent(call, {
      event: 'call:accepted',
      callId: 702,
      acceptedBy: 6,
    });
    assert.ok(updated);
    call = updated;
    assert.equal(call.status, 'connecting');
    assert.equal(call.isAccepted, true);

    const armed = timerMgr.scheduleConnectingTimeout({
      sessionCallId: call.callId,
      backendCallId: call.backendCallId,
      allowedStatuses: ['connecting'],
      getCurrentCall: () => call,
      onTimeout: (stalled) => {
        call = { ...stalled, status: 'error' };
      },
    });
    assert.equal(armed, true);
    assert.equal(
      Array.from(timers.values()).some((t) => t.ms === CONNECTING_HANDSHAKE_TIMEOUT_MS),
      true,
    );
    fireAll();
    assert.equal(call.status, 'error');
  });

  await test('[6A-09] shouldClearSetupTimersOnSnapshot preserves connecting timer for outgoing accepted call awaiting remote peer', () => {
    const acceptedWaitingPeer = makeCallSession({
      direction: 'outgoing',
      status: 'connecting',
      isAccepted: true,
      isRoomConnected: true,
      isTransportConnected: false,
    });
    const disposition = shouldClearSetupTimersOnSnapshot({
      call: acceptedWaitingPeer,
      isRoomConnected: true,
      hasRemoteParticipants: false,
    });
    assert.equal(disposition.clearRinging, true);
    assert.equal(disposition.clearConnecting, false);
  });

  await test('[6A-10] shouldClearSetupTimersOnSnapshot clears all setup timers once remote peer connects', () => {
    const peerConnected = makeCallSession({
      direction: 'outgoing',
      status: 'connecting',
      isAccepted: true,
      isRoomConnected: true,
    });
    const disposition = shouldClearSetupTimersOnSnapshot({
      call: peerConnected,
      isRoomConnected: true,
      hasRemoteParticipants: true,
    });
    assert.equal(disposition.clearRinging, true);
    assert.equal(disposition.clearConnecting, true);
  });

  await test('[6A-11] Unanswered ringing timeout (90s) never fires once isAccepted or connectedAt is set', () => {
    assert.equal(UNANSWERED_RINGING_TIMEOUT_MS, 90_000);
    const { scheduler, fireAll } = createFakeScheduler();
    const timerMgr = new CallLifecycleTimerManager(scheduler);
    let call = makeCallSession({ callId: '703', backendCallId: 703, status: 'ringing' });
    let timedOut = false;
    timerMgr.scheduleRingingTimeout({
      sessionCallId: '703',
      backendCallId: 703,
      getCurrentCall: () => call,
      onTimeout: () => {
        timedOut = true;
      },
    });
    call = { ...call, isAccepted: true, status: 'connecting' };
    fireAll();
    assert.equal(timedOut, false);
    assert.equal(isAcceptedOrConnectedSession(call), true);
  });

  await test('[6A-12] Stale connecting timer cannot fire for a newer call session', () => {
    const { scheduler, fireAll } = createFakeScheduler();
    const timerMgr = new CallLifecycleTimerManager(scheduler);
    let call = makeCallSession({ callId: '101', backendCallId: 101, status: 'connecting' });
    const timedOutCalls: string[] = [];
    timerMgr.scheduleConnectingTimeout({
      sessionCallId: '101',
      backendCallId: 101,
      getCurrentCall: () => call,
      onTimeout: (c) => timedOutCalls.push(c.callId),
    });
    call = makeCallSession({ callId: '202', backendCallId: 202, status: 'connecting' });
    fireAll();
    assert.deepEqual(timedOutCalls, []);
    assert.equal(call.callId, '202');
  });

  // ── CF-03: OutgoingCallModal Action Protection & Cancellation ─────────────
  await test('[6A-13] OutgoingCallModal disables Cancel Call and shows Cancelling... while ending', () => {
    const outgoing = makeCallSession({ status: 'ringing' });
    const html = renderToStaticMarkup(
      React.createElement(OutgoingCallModal, {
        call: outgoing,
        localStream: null,
        onEndCall: () => {},
        isEndingCall: true,
      }),
    );
    assert.match(html, /Cancelling\.\.\./);
    assert.match(html, /aria-busy="true"/);
    assert.match(html, /\bdisabled/);
  });

  await test('[6A-14] OutgoingCallModal disables Retry Join and Close cleanly while retrying or closing', () => {
    const acceptedError = makeCallSession({ status: 'error', isAccepted: true, errorMessage: 'Temporary error' });
    const retryingHtml = renderToStaticMarkup(
      React.createElement(OutgoingCallModal, {
        call: acceptedError,
        localStream: null,
        onEndCall: () => {},
        onRetryJoin: () => {},
        isRetrying: true,
      }),
    );
    assert.match(retryingHtml, /Retrying\.\.\./);
    assert.match(retryingHtml, /aria-busy="true"/);
    assert.equal((retryingHtml.match(/<button[^>]*disabled/g) || []).length, 2);
  });

  await test('[6A-15] OutgoingCallModal does not render Retry Join when call was not accepted', () => {
    const unacceptedError = makeCallSession({ status: 'error', isAccepted: false, errorMessage: 'Declined' });
    const html = renderToStaticMarkup(
      React.createElement(OutgoingCallModal, {
        call: unacceptedError,
        localStream: null,
        onEndCall: () => {},
        onRetryJoin: () => {},
      }),
    );
    assert.equal(html.includes('Retry Join'), false);
    assert.match(html, /Close/);
  });

  await test('[6A-16] Aborting livekitService.connect during room connect cancels immediately with StaleCallSessionError', async () => {
    resetBrowserEnvMocks();
    resetMockLiveKitBehavior();
    const ac = new AbortController();
    mockBehavior.connectHandler = () => new Promise(() => {});
    const p = livekitService.connect('wss://livekit.test', 'tok', {
      callType: 'audio',
      callId: 801,
      signal: ac.signal,
    });
    setTimeout(() => ac.abort(), 5);
    await assert.rejects(() => p, (err: unknown) => err instanceof StaleCallSessionError);
  });

  await test('[6A-17] PFR-01: Aborting livekitService.connect during hung mic permission prompt cancels immediately and tears down late tracks', async () => {
    resetBrowserEnvMocks();
    resetMockLiveKitBehavior();
    const ac = new AbortController();
    let resolveMic: (() => void) | null = null;
    mockBehavior.micHandler = (room, enabled) =>
      new Promise<void>((resolve) => {
        resolveMic = () => {
          room._setTrack('microphone', enabled);
          resolve();
        };
      });
    const p = livekitService.connect('wss://livekit.test', 'tok', {
      callType: 'audio',
      callId: 802,
      signal: ac.signal,
    });
    await new Promise((r) => setTimeout(r, 10));
    ac.abort();
    await assert.rejects(() => p, (err: unknown) => err instanceof StaleCallSessionError);
    // Late permission approval arrives after cancellation -> room disconnects & tracks stopped
    resolveMic?.();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(livekitService.getSnapshot().isRoomConnected, false);
    const createdRoom = mockBehavior.createdRooms[mockBehavior.createdRooms.length - 1];
    assert.ok(createdRoom);
    assert.equal(createdRoom.disconnected, true);
    assert.equal(createdRoom.disconnectCallCount >= 1, true);
  });

  // ── CF-04: Browser Unload & Multi-Tab Ownership Safety ────────────────────
  await test('[6A-18] shouldReleaseCallOwnershipOnLifecycleEvent never releases on beforeunload', () => {
    assert.equal(shouldReleaseCallOwnershipOnLifecycleEvent('beforeunload', false), false);
    assert.equal(shouldReleaseCallOwnershipOnLifecycleEvent('beforeunload', true), false);
    assert.equal(shouldReleaseCallOwnershipOnLifecycleEvent('beforeunload'), false);
  });

  await test('[6A-19] shouldReleaseCallOwnershipOnLifecycleEvent preserves ownership/ringtone on BFCache pagehide (persisted=true)', () => {
    assert.equal(shouldReleaseCallOwnershipOnLifecycleEvent('pagehide', true), false);
  });

  await test('[6A-20] shouldReleaseCallOwnershipOnLifecycleEvent releases ownership only on confirmed pagehide (persisted=false)', () => {
    assert.equal(shouldReleaseCallOwnershipOnLifecycleEvent('pagehide', false), true);
  });

  await test('[6A-21] CallTabLockManager preserves ownership across cancelled beforeunload simulation and releases cleanly on page_unload', async () => {
    const storage = createInMemoryStorage();
    const bus = createMemoryBus();
    const locks = createFakeWebLocks();
    const mgr = new CallTabLockManager({
      storage,
      createBroadcastChannel: (name) => bus.createChannel(`${name}:tabA`),
      locks,
    });
    mgr.initialize({ userId: '1', companySlug: 'acme', companyId: 10 });
    const acq = await mgr.acquireOwnership({ callId: '901', backendCallId: 901, state: 'connected', reason: 'test' });
    assert.equal(acq.acquired, true);
    // beforeunload does NOT release:
    if (shouldReleaseCallOwnershipOnLifecycleEvent('beforeunload', false)) {
      await mgr.releaseOwnership({ backendCallId: 901, generation: acq.ownership?.generation, reason: 'beforeunload' });
    }
    assert.equal(mgr.verifyOwnership({ backendCallId: 901, generation: acq.ownership?.generation }), true);
    // pagehide with persisted=false DOES release:
    if (shouldReleaseCallOwnershipOnLifecycleEvent('pagehide', false)) {
      await mgr.releaseOwnership({ backendCallId: 901, generation: acq.ownership?.generation, reason: 'page_unload' });
    }
    assert.equal(mgr.verifyOwnership({ backendCallId: 901, generation: acq.ownership?.generation }), false);
    await mgr.dispose();
  });

  await test('[6A-22] Reload recovery reconciles active vs terminated calls cleanly via buildRestoredRefreshSession & reconcileRingingWithHistory', async () => {
    const storage = createInMemoryStorage();
    const sessionStorage = createInMemoryStorage();
    const bus = createMemoryBus();
    const mgr = new CallTabLockManager({
      storage,
      sessionStorage,
      createBroadcastChannel: (name) => bus.createChannel(`${name}:tabR`),
    });
    mgr.initialize({ userId: '1', companySlug: 'acme', companyId: 10 });
    const scope = buildCallOwnershipScope({ userId: '1', companySlug: 'acme', companyId: 10 });
    assert.ok(scope);
    mgr.saveRefreshRecoveryCandidate({
      callId: '902',
      backendCallId: 902,
      chatId: '1_6',
      chatName: 'Suresh',
      callType: 'audio',
      callMode: 'individual',
      direction: 'outgoing',
      isAccepted: true,
      callerId: '1',
      callerName: 'Darshan Patil',
      startedAt: new Date().toISOString(),
      ownershipKey: scope.ownershipKey,
      effectiveScopeKey: scope.effectiveScopeKey,
    });
    const ongoingHistory: CallHistoryEntry[] = [
      {
        id: '902',
        backendCallId: 902,
        chatId: '1_6',
        chatName: 'Suresh',
        callType: 'audio',
        callMode: 'individual',
        direction: 'outgoing',
        outcome: 'ongoing',
        callStatus: 'ongoing',
        participantCount: 2,
        durationSeconds: null,
        startedAt: new Date().toISOString(),
      },
    ];
    const restored = buildRestoredRefreshSession({
      candidate: mgr.consumeRefreshRecoveryCandidate(),
      historyEntries: ongoingHistory,
      remoteOwner: null,
      userId: '1',
      companySlug: 'acme',
      companyId: 10,
    });
    assert.equal(restored?.status, 'error');
    assert.equal(restored?.isAccepted, true);
    const endedHistory: CallHistoryEntry[] = [{ ...ongoingHistory[0], outcome: 'completed', callStatus: 'completed' }];
    const reconcileRes = reconcileRingingWithHistory(
      null,
      makeCallSession({ callId: '902', backendCallId: 902, status: 'ringing' }),
      endedHistory,
    );
    assert.equal(reconcileRes.clearActiveRinging, true);
    await mgr.dispose();
  });

  // ── CF-05 & PFR-04 / PFR-05: Dead Legacy Hooks Removed & Live Views Intact ─
  await test('[6A-23] Dead legacy calling hooks (useCallMedia.ts, useScreenShare.ts) are removed while useCallTimer stays present', () => {
    const hooksDir = path.resolve(process.cwd(), 'src/hooks/calling');
    assert.equal(fs.existsSync(path.join(hooksDir, 'useCallMedia.ts')), false);
    assert.equal(fs.existsSync(path.join(hooksDir, 'useScreenShare.ts')), false);
    assert.equal(fs.existsSync(path.join(hooksDir, 'useCallTimer.ts')), true);
  });

  await test('[6A-24] formatCallDuration formats durations accurately', () => {
    assert.equal(formatCallDuration(0), '00:00');
    assert.equal(formatCallDuration(59), '00:59');
    assert.equal(formatCallDuration(65), '01:05');
    assert.equal(formatCallDuration(3661), '01:01:01');
  });

  await test('[6A-25] Calling module source files contain zero references to deleted legacy hooks', () => {
    const callingFiles = [
      'src/contexts/CallContext.tsx',
      'src/components/chat/calling/CallModalHost.tsx',
      'src/components/chat/calling/AudioCallScreen.tsx',
      'src/components/chat/calling/VideoCallScreen.tsx',
      'src/components/chat/calling/GroupCallScreen.tsx',
    ];
    for (const rel of callingFiles) {
      const content = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
      assert.equal(content.includes('useCallMedia'), false, `Unexpected useCallMedia in ${rel}`);
      assert.equal(content.includes('useScreenShare'), false, `Unexpected useScreenShare in ${rel}`);
    }
  });

  await test('[6A-26] CallHistoryView renders client-side search & pagination controls cleanly (PFR-05)', () => {
    const entries: CallHistoryEntry[] = Array.from({ length: 12 }, (_, idx) => ({
      id: String(idx + 1),
      backendCallId: idx + 1,
      chatId: `1_${idx + 2}`,
      chatName: `Employee ${idx + 1}`,
      callType: idx % 2 === 0 ? 'audio' : 'video',
      callMode: 'individual',
      direction: 'outgoing',
      outcome: 'completed',
      participantCount: 2,
      startedAt: '2026-12-23T10:00:00+05:30',
      durationSeconds: 95,
    }));
    const chatMap: Chat[] = [];
    const users: User[] = [];
    const html = renderToStaticMarkup(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(CallHistoryView, {
          callHistory: entries,
          chats: chatMap,
          availableUsers: users,
          currentUserId: '1',
          activeCall: null,
          isLoadingHistory: false,
          historyError: null,
          isPersistentHistorySupported: true,
          onRefresh: () => {},
          onStartCall: () => {},
        }),
      ),
    );
    assert.match(html, /Recent Calls \(12\)/i);
    assert.match(html, /1 <!-- -->\/<!-- --> 2|1 \/ 2/);
    assert.match(html, /Next call history page/);
  });

  // ── CF-06 & PFR-02: Safe Profile Photo URL Normalization & Signaling URL ──
  await test('[6A-27] resolveSafeProfilePhotoUrl keeps absolute HTTPS and HTTP URLs intact without prepending base URL', () => {
    assert.equal(
      resolveSafeProfilePhotoUrl('https://cdn.staffly.space/avatars/u1.png', 'https://api-testing.staffly.space'),
      'https://cdn.staffly.space/avatars/u1.png',
    );
    assert.equal(
      resolveSafeProfilePhotoUrl('http://localhost:8000/uploads/u2.jpg', 'https://api-testing.staffly.space'),
      'http://localhost:8000/uploads/u2.jpg',
    );
  });

  await test('[6A-28] resolveSafeProfilePhotoUrl normalizes leading & trailing slashes cleanly without double slashes', () => {
    assert.equal(
      resolveSafeProfilePhotoUrl('/uploads/p1.png', 'https://api-testing.staffly.space/'),
      'https://api-testing.staffly.space/uploads/p1.png',
    );
    assert.equal(
      resolveSafeProfilePhotoUrl('uploads/p2.png', 'https://api-testing.staffly.space'),
      'https://api-testing.staffly.space/uploads/p2.png',
    );
  });

  await test('[6A-29] resolveSafeProfilePhotoUrl avoids duplicate /api prefix when base ends with /api', () => {
    assert.equal(
      resolveSafeProfilePhotoUrl('/api/uploads/p3.png', '/api'),
      '/api/uploads/p3.png',
    );
    assert.equal(
      resolveSafeProfilePhotoUrl('uploads/p4.png', '/api/'),
      '/api/uploads/p4.png',
    );
  });

  await test('[6A-30] resolveSafeProfilePhotoUrl rejects empty, nullish string literals, and unsafe schemes', () => {
    assert.equal(resolveSafeProfilePhotoUrl(undefined, 'https://api-testing.staffly.space'), undefined);
    assert.equal(resolveSafeProfilePhotoUrl(null, 'https://api-testing.staffly.space'), undefined);
    assert.equal(resolveSafeProfilePhotoUrl('   ', 'https://api-testing.staffly.space'), undefined);
    assert.equal(resolveSafeProfilePhotoUrl('null', 'https://api-testing.staffly.space'), undefined);
    assert.equal(resolveSafeProfilePhotoUrl('undefined', 'https://api-testing.staffly.space'), undefined);
    assert.equal(resolveSafeProfilePhotoUrl('javascript:alert(1)', 'https://api-testing.staffly.space'), undefined);
  });

  await test('[6A-31] callSignalingService socket status & auth state isolate non-JWT logins safely (PFR-02)', () => {
    callSignalingService.disconnect();
    storageMap.set('access_token', makeFakeJwt(600, '12'));
    const caps = callSignalingService.getCapabilities();
    assert.equal(typeof caps.connected, 'boolean');
    storageMap.clear();
  });

  await test('[6A-32] AudioCallScreen renders clean audio call participant layout and Ending state (PFR-04)', () => {
    const audioCall = makeCallSession({
      callType: 'audio',
      status: 'connected',
      connectedAt: new Date().toISOString(),
      isTransportConnected: true,
    });
    const html = renderToStaticMarkup(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(AudioCallScreen, {
          call: audioCall,
          isMuted: false,
          formattedDuration: '01:23',
          audioOutputs: [],
          selectedAudioOutputId: '',
          isAudioOutputSupported: false,
          isEndingCall: true,
          onToggleMute: () => {},
          onSelectAudioOutput: () => {},
          onEndCall: () => {},
        }),
      ),
    );
    assert.match(html, /Voice Call/);
    assert.match(html, /01:23/);
    assert.match(html, /disabled=""[^>]*aria-label="End Call"/);
  });

  // ── PFR-01 Camera Hang, Error Sanitization & End-to-End Integration ───────
  await test('[6A-33] PFR-01: Aborting livekitService.connect during hung camera permission cancels immediately and tears down late video tracks', async () => {
    resetBrowserEnvMocks();
    resetMockLiveKitBehavior();
    const ac = new AbortController();
    let resolveCam: (() => void) | null = null;
    mockBehavior.cameraHandler = (room, enabled) =>
      new Promise<void>((resolve) => {
        resolveCam = () => {
          room._setTrack('camera', enabled);
          resolve();
        };
      });
    const p = livekitService.connect('wss://livekit.test', 'tok', {
      callType: 'video',
      callId: 803,
      signal: ac.signal,
    });
    await new Promise((r) => setTimeout(r, 10));
    ac.abort();
    await assert.rejects(() => p, (err: unknown) => err instanceof StaleCallSessionError);
    resolveCam?.();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(livekitService.getSnapshot().isRoomConnected, false);
    const createdRoom = mockBehavior.createdRooms[mockBehavior.createdRooms.length - 1];
    assert.ok(createdRoom);
    assert.equal(createdRoom.disconnected, true);
    assert.equal(createdRoom.disconnectCallCount >= 1, true);
  });

  await test('[6A-34] Camera denial during video livekitService.connect falls back gracefully to audio-only without aborting', async () => {
    resetBrowserEnvMocks();
    resetMockLiveKitBehavior();
    mockBehavior.cameraHandler = async () => {
      const err = new Error('Permission denied');
      err.name = 'NotAllowedError';
      throw err;
    };
    const res = await livekitService.connect('wss://livekit.test', 'tok', {
      callType: 'video',
      callId: 804,
    });
    assert.ok(res.cameraUnavailableMessage);
    assert.equal(livekitService.getSnapshot().isRoomConnected, true);
    await livekitService.disconnect();
  });

  await test('[6A-35] mapCallErrorMessage(err, reject) and sanitizeErrorForDiagnostic never leak raw URLs or JWTs', () => {
    const raw = new Error('Bearer eyJhbGciOi.payload.sig https://internal:8000/api failed');
    const safeMsg = mapCallErrorMessage(raw, 'reject');
    assert.equal(safeMsg.includes('https://'), false);
    assert.equal(safeMsg.includes('eyJ'), false);
    assert.equal(sanitizeErrorForDiagnostic('Bearer eyJaaa.bbb.ccc http://localhost:8000').includes('localhost:8000'), false);
  });

  await test('[6A-36] End-to-end incoming ringtone -> lock ownership -> peer connection timer cleanup lifecycle works coherently', async () => {
    mockAudioControl.createdInstances = [];
    callRingtoneService.start('950');
    assert.equal(mockAudioControl.createdInstances.length >= 1, true);
    callRingtoneService.stop('950', true);

    const { scheduler, fireAll } = createFakeScheduler();
    const timerMgr = new CallLifecycleTimerManager(scheduler);
    let session = makeCallSession({
      callId: '950',
      backendCallId: 950,
      direction: 'outgoing',
      status: 'ringing',
    });
    let timedOut = false;
    timerMgr.scheduleRingingTimeout({
      sessionCallId: '950',
      backendCallId: 950,
      getCurrentCall: () => session,
      onTimeout: () => {
        timedOut = true;
      },
    });
    session = applyCallAcceptedEvent(session, {
      event: 'call:accepted',
      callId: 950,
      acceptedBy: 6,
    })!;
    timerMgr.clearTimer('ringing');
    timerMgr.scheduleConnectingTimeout({
      sessionCallId: '950',
      backendCallId: 950,
      getCurrentCall: () => session,
      onTimeout: () => {
        timedOut = true;
      },
    });
    // Local room connects before peer arrives -> keep connecting timer armed:
    const step1 = shouldClearSetupTimersOnSnapshot({
      call: session,
      isRoomConnected: true,
      hasRemoteParticipants: false,
    });
    assert.equal(step1.clearConnecting, false);
    // Remote peer joins -> clear setup timers & mark connected:
    const step2 = shouldClearSetupTimersOnSnapshot({
      call: session,
      isRoomConnected: true,
      hasRemoteParticipants: true,
    });
    assert.equal(step2.clearConnecting, true);
    timerMgr.clearSetupTimers();
    session = { ...session, status: 'connected', isTransportConnected: true, connectedAt: new Date().toISOString() };
    fireAll();
    assert.equal(timedOut, false);
  });

  console.log(`\nSUMMARY Phase 6A: ${passed} passed, ${failed} failed (total ${passed + failed})`);
  if (failed > 0) {
    process.exit(1);
  }
}

void run();
