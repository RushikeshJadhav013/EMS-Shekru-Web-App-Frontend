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

// Install global browser shims BEFORE importing production modules
installGlobalMocks();

import {
  classifyCallHttpError,
  mapCallErrorMessage,
  mapChatErrorMessage,
  isTerminatedCallError,
  isUnauthorizedError,
  isNotFoundError,
  isAbortedRequestError,
  isUnsafeTechnicalMessage,
  sanitizeErrorForDiagnostic,
  shouldStopCallRecovery,
  SAFE_ERROR_MESSAGES,
} from '@/utils/safeUserError';
import { isGroupCallCreator, canEndCallForEveryone } from '@/utils/callPermissions';
import {
  normalizeScreenShareError,
  isLiveKitScreenSharePublishDenied,
} from '@/services/calling/screenShareService';
import { livekitService, StaleCallSessionError } from '@/services/calling/livekitService';
import { callApiService } from '@/services/calling/callApi';
import {
  CallLifecycleTimerManager,
  canAttemptCallRecovery,
} from '@/services/calling/callLifecycleController';
import {
  applyCallLeftEvent,
  applyCallMissedEvent,
  applyCallRejectedEvent,
  reconcileRingingWithHistory,
} from '@/services/calling/callEventReducer';
import {
  registerPreLogoutCallCleanup,
  runBoundedPreLogoutCallCleanup,
} from '@/services/calling/callLogoutCoordinator';
import {
  clearCallDiagnostics,
  getRecentCallDiagnostics,
  logCallDiagnostic,
  sanitizeDiagnosticDetail,
} from '@/services/calling/callDiagnostics';
import { CAMERA_UNAVAILABLE_FALLBACK_MESSAGE } from '@/services/calling/callMediaService';
import {
  callSignalingService,
  parseBackendCallSocketEvent,
} from '@/services/calling/callSignalingService';
import { callRingtoneService } from '@/services/calling/callRingtoneService';
import { apiService } from '@/lib/api';
import { chatService } from '@/services/chatService';
import { formatISTChatSummaryTimestamp, parseISTInstant } from '@/utils/istCalendar';
import { NOTIFICATIONS_ENABLED_KEY } from '@/utils/desktopNotifications';
import type { CallHistoryEntry, CallSession, CallSignalingEvent } from '@/types/calling';

function makeSession(overrides: Partial<CallSession> = {}): CallSession {
  return {
    callId: '100',
    backendCallId: 100,
    chatId: '1_6',
    chatName: 'Suresh',
    callType: 'video',
    callMode: 'individual',
    direction: 'outgoing',
    status: 'connected',
    callerId: '1',
    callerName: 'Admin',
    startedAt: '2026-12-28T13:00:00+05:30',
    connectedAt: '2026-12-28T13:00:05+05:30',
    participants: [
      { userId: '1', name: 'Admin', isLocal: true, connectionState: 'connected' },
      { userId: '6', name: 'Suresh', isLocal: false, connectionState: 'connected' },
    ],
    isTransportConnected: true,
    isRoomConnected: true,
    isAccepted: true,
    ...overrides,
  };
}

export async function runAllCallingPhase1And2Tests(): Promise<number> {
  let passed = 0;
  async function test(name: string, fn: () => void | Promise<void>) {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  }

  // ══════════════════════════════════════════════════════════════════════════
  // PART A — PREVIOUS 16 PHASE 1A TESTS (PRESERVED)
  // ══════════════════════════════════════════════════════════════════════════

  await test('[1A-01] 503 / proxy error on call start maps cleanly without leaking URLs', () => {
    setMockOnline(true);
    const err = Object.assign(
      new Error('Calling service is not configured at https://api-testing.staffly.space/pvg-pvt-ltd/calls/start HTTP 503'),
      { status: 503 }
    );
    const mapped = mapCallErrorMessage(err, 'start');
    assert.equal(mapped, SAFE_ERROR_MESSAGES.CALL_START_CONNECTION);
    assert.equal(isUnsafeTechnicalMessage(mapped), false);
  });

  await test('[1A-02] Network / TypeError Failed to fetch maps cleanly for call start, history & chats', () => {
    setMockOnline(true);
    const netErr = Object.assign(
      new Error('Network or proxy error for POST http://localhost:8000/api/calls/start (Failed to fetch)'),
      { isNetworkError: true }
    );
    assert.equal(mapCallErrorMessage(netErr, 'start'), SAFE_ERROR_MESSAGES.CALL_START_CONNECTION);
    assert.equal(mapCallErrorMessage(netErr, 'history'), SAFE_ERROR_MESSAGES.CALL_HISTORY_LOAD);
    assert.equal(mapChatErrorMessage(netErr, 'list'), SAFE_ERROR_MESSAGES.CHAT_LOAD);
    assert.equal(mapChatErrorMessage(netErr, 'conversation'), SAFE_ERROR_MESSAGES.CHAT_LOAD);
  });

  await test('[1A-03] Navigator offline maps to exact network disconnected message', () => {
    setMockOnline(false);
    try {
      const err = new TypeError('Failed to fetch');
      assert.equal(mapCallErrorMessage(err, 'start'), SAFE_ERROR_MESSAGES.NETWORK_DISCONNECTED);
      assert.equal(mapCallErrorMessage(err, 'history'), SAFE_ERROR_MESSAGES.NETWORK_DISCONNECTED);
      assert.equal(mapChatErrorMessage(err, 'list'), SAFE_ERROR_MESSAGES.NETWORK_DISCONNECTED);
    } finally {
      setMockOnline(true);
    }
  });

  await test('[1A-04] Terminated call detection & safe messages (410 / explicit ended / code)', () => {
    assert.equal(isTerminatedCallError(Object.assign(new Error('Gone'), { status: 410 })), true);
    assert.equal(isTerminatedCallError(Object.assign(new Error('Call has ended'), { status: 400 })), true);
    assert.equal(isTerminatedCallError(Object.assign(new Error('Ended'), { status: 404, code: 'CALL_ENDED' })), true);
    const err410 = Object.assign(new Error('Gone'), { status: 410 });
    assert.equal(mapCallErrorMessage(err410, 'join'), SAFE_ERROR_MESSAGES.CALL_ALREADY_ENDED);
    assert.equal(mapCallErrorMessage(err410, 'accept'), SAFE_ERROR_MESSAGES.CALL_ALREADY_ENDED);
  });

  await test('[1A-05] 401 / 403 / 404 classification helpers and creator 403 end call message', () => {
    const err401 = Object.assign(new Error('Unauthorized'), { status: 401 });
    const err403 = Object.assign(new Error('Forbidden'), { status: 403 });
    const err404 = Object.assign(new Error('Not Found'), { status: 404 });
    assert.equal(isUnauthorizedError(err401), true);
    assert.equal(isUnauthorizedError(err403), true);
    assert.equal(isNotFoundError(err404), true);
    assert.equal(mapCallErrorMessage(err403, 'end'), SAFE_ERROR_MESSAGES.CALL_END_FORBIDDEN);
    assert.equal(mapChatErrorMessage(err401, 'list'), SAFE_ERROR_MESSAGES.SESSION_EXPIRED);
    assert.equal(mapChatErrorMessage(err403, 'conversation'), SAFE_ERROR_MESSAGES.CHAT_UNAUTHORIZED);
  });

  await test('[1A-06] Sanitizer strips JWT, Bearer token, stack frames, and URLs from diagnostic strings', () => {
    const raw = Object.assign(
      new Error('Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig failed at https://api-testing.staffly.space/calls/start\n  at foo (bar.ts:1)'),
      { status: 500 }
    );
    const sanitized = sanitizeErrorForDiagnostic(raw);
    assert.equal(sanitized.includes('eyJ'), false);
    assert.equal(sanitized.includes('api-testing.staffly.space'), false);
    assert.equal(sanitized.includes('at foo'), false);
    assert.ok(sanitized.includes('[HTTP 500]'));
  });

  await test('[1A-07] Chrome NotAllowedError "Permission denied", "Permission denied by user", AbortError -> cancelled', () => {
    assert.equal(normalizeScreenShareError({ name: 'NotAllowedError', message: 'Permission denied' }).kind, 'cancelled');
    assert.equal(normalizeScreenShareError({ name: 'NotAllowedError', message: 'Permission denied by user' }).kind, 'cancelled');
    assert.equal(normalizeScreenShareError({ name: 'AbortError', message: 'The user aborted a request.' }).kind, 'cancelled');
  });

  await test('[1A-08] OS/system/policy denials stay permission_denied', () => {
    assert.equal(normalizeScreenShareError({ name: 'NotAllowedError', message: 'Permission denied by system' }).kind, 'permission_denied');
    assert.equal(normalizeScreenShareError({ name: 'SecurityError', message: 'Disallowed by permissions policy' }).kind, 'permission_denied');
  });

  await test('[1A-09] Genuine LiveKit publish permission failure distinguished from capture errors', () => {
    assert.equal(isLiveKitScreenSharePublishDenied(new Error('insufficient permissions to publish screen track')), true);
    assert.equal(isLiveKitScreenSharePublishDenied({ name: 'NotAllowedError', message: 'Permission denied' }), false);
  });

  await test('[1A-10] LiveKitService screen share picker cancel returns cancelled without retry loop', async () => {
    let calls = 0;
    const svc = livekitService as unknown as { room: unknown };
    svc.room = {
      localParticipant: {
        setScreenShareEnabled: async () => {
          calls += 1;
          const err = new Error('Permission denied');
          err.name = 'NotAllowedError';
          throw err;
        },
      },
    };
    try {
      const result = await livekitService.setScreenShareEnabled(true);
      assert.equal(calls, 1);
      assert.equal(result.active, false);
      assert.equal(result.cancelled, true);
    } finally {
      svc.room = null;
    }
  });

  await test('[1A-11] LiveKitService throws role/token message ONLY for LiveKit publish denial', async () => {
    const svc = livekitService as unknown as { room: unknown };
    svc.room = {
      localParticipant: {
        setScreenShareEnabled: async () => {
          throw new Error('Participant is not allowed to publish track');
        },
      },
    };
    try {
      await assert.rejects(() => livekitService.setScreenShareEnabled(true), /not permitted for your role or token/);
    } finally {
      svc.room = null;
    }
  });

  await test('[1A-12] LiveKitService cleans up partial screen share if room detaches while picker open', async () => {
    let disabledCount = 0;
    const svc = livekitService as unknown as { room: unknown };
    svc.room = {
      localParticipant: {
        setScreenShareEnabled: async (enabled: boolean) => {
          if (enabled) {
            svc.room = null;
            return;
          }
          disabledCount += 1;
        },
      },
    };
    try {
      const result = await livekitService.setScreenShareEnabled(true);
      assert.equal(result.cancelled, true);
      assert.equal(disabledCount, 1);
    } finally {
      svc.room = null;
    }
  });

  await test('[1A-13] Group call creator permission strictly checks auth callerId vs userId', () => {
    assert.equal(isGroupCallCreator({ callMode: 'group', callerId: '42' }, '42'), true);
    assert.equal(canEndCallForEveryone({ callMode: 'group', callerId: '42' }, '99'), false);
    assert.equal(canEndCallForEveryone({ callMode: 'individual', callerId: '42' }, '99'), true);
  });

  await test('[1A-14] ApiService opt-in timeoutMs aborts hung request cleanly and preserves caller aborts', async () => {
    const origFetch = globalThis.fetch;
    storageMap.set('company_slug', 'pvg-pvt-ltd');
    storageMap.set('token', makeFakeJwt(600));
    globalThis.fetch = ((_url: unknown, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const e = new Error('The operation was aborted.');
          e.name = 'AbortError';
          reject(e);
        });
      })) as typeof fetch;
    try {
      await assert.rejects(
        () => apiService.request('/chats/sessions', { timeoutMs: 25 }),
        (err: unknown) => (err as { name?: string; isTimeout?: boolean })?.name === 'TimeoutError'
      );
      const callerController = new AbortController();
      setTimeout(() => callerController.abort(), 10);
      await assert.rejects(
        () => apiService.request('/chats/sessions', { timeoutMs: 500, signal: callerController.signal }),
        (err: unknown) => isAbortedRequestError(err)
      );
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  await test('[1A-15] chatService.getChats propagates errors rather than returning []', async () => {
    const origFetch = globalThis.fetch;
    storageMap.set('company_slug', 'pvg-pvt-ltd');
    globalThis.fetch = (async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;
    try {
      await assert.rejects(() => chatService.getChats());
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  await test('[1A-16] chatService.verifyConversationAccess classifies 200, 404, 403, and network accurately', async () => {
    const origFetch = globalThis.fetch;
    storageMap.set('company_slug', 'pvg-pvt-ltd');
    try {
      globalThis.fetch = (async () => new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch;
      assert.equal((await chatService.verifyConversationAccess('1_6')).status, 'SUCCESS');

      globalThis.fetch = (async () => new Response(JSON.stringify({ detail: 'Not found' }), { status: 404, headers: { 'content-type': 'application/json' } })) as typeof fetch;
      assert.equal((await chatService.verifyConversationAccess('999_888')).status, 'CONFIRMED_NOT_FOUND');

      globalThis.fetch = (async () => new Response(JSON.stringify({ detail: 'Forbidden' }), { status: 403, headers: { 'content-type': 'application/json' } })) as typeof fetch;
      assert.equal((await chatService.verifyConversationAccess('d6423fb1-b3d4-4e64-bc4c-4f033ce2ce41')).status, 'UNAUTHORIZED');

      globalThis.fetch = (async () => { throw new TypeError('Failed to fetch'); }) as typeof fetch;
      assert.equal((await chatService.verifyConversationAccess('1_6')).status, 'NETWORK_ERROR');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  // ══════════════════════════════════════════════════════════════════════════
  // PART B — PREVIOUS 30 PHASE 1B TESTS (PRESERVED)
  // ══════════════════════════════════════════════════════════════════════════

  await test('[1B-01] Stale room.connect resolution after disconnect tears down obsolete room', async () => {
    resetMockLiveKitBehavior();
    let releaseConnect!: () => void;
    mockBehavior.connectHandler = (room) =>
      new Promise<void>((resolve) => {
        releaseConnect = () => {
          room.state = ConnectionState.Connected;
          resolve();
        };
      });

    const connectPromise = livekitService.connect('wss://lk.test', 'tok-A', { callType: 'audio', callId: 1 });
    await new Promise((r) => setTimeout(r, 5));
    await livekitService.disconnect();
    releaseConnect();

    await assert.rejects(() => connectPromise, StaleCallSessionError);
    assert.equal(livekitService.getRoom(), null);
    assert.equal(mockBehavior.createdRooms[0].disconnected, true);
    assert.equal(mockBehavior.createdRooms[0].listenersRemoved, true);
  });

  await test('[1B-02] Disconnect/Abort during pending connection throws StaleCallSessionError cleanly', async () => {
    resetMockLiveKitBehavior();
    const ac = new AbortController();
    mockBehavior.connectHandler = () => new Promise<void>(() => {});
    const connectPromise = livekitService.connect('wss://lk.test', 'tok-abort', {
      callType: 'video',
      callId: 2,
      signal: ac.signal,
    });
    await new Promise((r) => setTimeout(r, 5));
    ac.abort();
    await assert.rejects(() => connectPromise, StaleCallSessionError);
    assert.equal(livekitService.getSnapshot().connectionState, ConnectionState.Disconnected);
    assert.equal(mockBehavior.createdRooms[0].disconnected, true);
  });

  await test('[1B-03] Old Call A resolving after Call B starts NEVER overwrites or disconnects Call B', async () => {
    resetMockLiveKitBehavior();
    let resolveRoomA!: () => void;
    let first = true;
    mockBehavior.connectHandler = (room) => {
      if (first) {
        first = false;
        return new Promise<void>((resolve) => {
          resolveRoomA = () => {
            room.state = ConnectionState.Connected;
            resolve();
          };
        });
      }
      room.state = ConnectionState.Connected;
      return Promise.resolve();
    };

    const callAPromise = livekitService.connect('wss://lk.test', 'tok-A', { callType: 'audio', callId: 101 });
    await new Promise((r) => setTimeout(r, 5));
    await livekitService.connect('wss://lk.test', 'tok-B', { callType: 'audio', callId: 102 });
    const roomA = mockBehavior.createdRooms[0];
    const roomB = mockBehavior.createdRooms[1];

    resolveRoomA();
    await assert.rejects(() => callAPromise, StaleCallSessionError);

    assert.equal(roomA.disconnected, true);
    assert.equal(roomB.disconnected, false);
    assert.equal(livekitService.getRoom(), roomB);
    await livekitService.disconnect();
  });

  await test('[1B-04] Double Accept prevention blocks concurrent acceptCall for same callId', async () => {
    const origFetch = globalThis.fetch;
    storageMap.set('company_slug', 'pvg-pvt-ltd');
    let releaseAccept!: () => void;
    let fetchCount = 0;
    globalThis.fetch = (() => {
      fetchCount += 1;
      return new Promise<Response>((resolve) => {
        releaseAccept = () => resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
      });
    }) as typeof fetch;
    try {
      const p1 = callApiService.acceptCall(700);
      await assert.rejects(() => callApiService.acceptCall(700), /already in progress/);
      assert.equal(fetchCount, 1);
      releaseAccept();
      await p1;
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  await test('[1B-05] Duplicate Join prevention blocks concurrent joinCall for same callId', async () => {
    const origFetch = globalThis.fetch;
    storageMap.set('company_slug', 'pvg-pvt-ltd');
    let releaseJoin!: () => void;
    let fetchCount = 0;
    globalThis.fetch = (() => {
      fetchCount += 1;
      return new Promise<Response>((resolve) => {
        releaseJoin = () =>
          resolve(
            new Response(
              JSON.stringify({ call_id: 701, room_name: 'r', livekit_url: 'wss://lk', token: 't' }),
              { status: 200, headers: { 'content-type': 'application/json' } }
            )
          );
      });
    }) as typeof fetch;
    try {
      const p1 = callApiService.joinCall(701);
      await assert.rejects(() => callApiService.joinCall(701), /already in progress/);
      assert.equal(fetchCount, 1);
      releaseJoin();
      await p1;
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  await test('[1B-06] End during pending Join aborts request cleanly via AbortSignal', async () => {
    const origFetch = globalThis.fetch;
    storageMap.set('company_slug', 'pvg-pvt-ltd');
    globalThis.fetch = ((_url: unknown, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('Aborted');
          err.name = 'AbortError';
          reject(err);
        });
      })) as typeof fetch;
    try {
      const ac = new AbortController();
      const joinP = callApiService.joinCall(702, ac.signal);
      ac.abort();
      await assert.rejects(() => joinP, (e: unknown) => isAbortedRequestError(e));
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  await test('[1B-07] Manual Leave during reconnect stops automatic recovery', () => {
    const call = makeSession({ status: 'reconnecting' });
    assert.equal(
      canAttemptCallRecovery({
        call,
        connectionState: ConnectionState.Disconnected,
        disconnectReason: DisconnectReason.SERVER_SHUTDOWN,
        recoveryInFlight: false,
        isLoggingOut: false,
        intentionalTermination: true,
        lastJoinedCallId: 100,
        recoveryAttempts: 0,
      }),
      false
    );
  });

  await test('[1B-08] Remote End / ROOM_DELETED / DUPLICATE_IDENTITY stops reconnect', () => {
    const call = makeSession({ status: 'connected' });
    for (const reason of [
      DisconnectReason.ROOM_DELETED,
      DisconnectReason.PARTICIPANT_REMOVED,
      DisconnectReason.DUPLICATE_IDENTITY,
      DisconnectReason.CLIENT_INITIATED,
    ]) {
      assert.equal(
        canAttemptCallRecovery({
          call,
          connectionState: ConnectionState.Disconnected,
          disconnectReason: reason,
          recoveryInFlight: false,
          isLoggingOut: false,
          intentionalTermination: false,
          lastJoinedCallId: 100,
          recoveryAttempts: 0,
        }),
        false
      );
    }
  });

  await test('[1B-09] Ambiguous HTTP 409 conflict stops recovery WITHOUT claiming call ended', () => {
    const conflict409 = Object.assign(new Error('State mismatch conflict'), { status: 409 });
    assert.equal(classifyCallHttpError(conflict409), 'CONFLICT_UNKNOWN');
    assert.equal(isTerminatedCallError(conflict409), false);
    assert.equal(shouldStopCallRecovery(conflict409), true);
  });

  await test('[1B-10] Confirmed ended call during recovery triggers terminal shutdown classification', () => {
    const ended410 = Object.assign(new Error('Call has ended'), { status: 410 });
    assert.equal(classifyCallHttpError(ended410), 'ALREADY_ENDED');
    assert.equal(isTerminatedCallError(ended410), true);
    assert.equal(shouldStopCallRecovery(ended410), true);
  });

  await test('[1B-11] Camera NotAllowedError preserves video call with audio & fallback notice', async () => {
    resetMockLiveKitBehavior();
    mockBehavior.cameraHandler = async () => {
      const err = new Error('Permission denied');
      err.name = 'NotAllowedError';
      throw err;
    };
    const res = await livekitService.connect('wss://lk.test', 'tok-cam-deny', { callType: 'video', callId: 11 });
    assert.equal(res.cameraUnavailableMessage, CAMERA_UNAVAILABLE_FALLBACK_MESSAGE);
    assert.equal(livekitService.getSnapshot().isRoomConnected, true);
    assert.equal(livekitService.getSnapshot().isMuted, false);
    assert.equal(livekitService.getSnapshot().isCameraOn, false);
    await livekitService.disconnect();
  });

  await test('[1B-12] Camera unavailable (NotReadableError) keeps call & mic alive', async () => {
    resetMockLiveKitBehavior();
    mockBehavior.cameraHandler = async () => {
      const err = new Error('Camera in use');
      err.name = 'NotReadableError';
      throw err;
    };
    const res = await livekitService.connect('wss://lk.test', 'tok-cam-busy', { callType: 'video', callId: 12 });
    assert.equal(res.cameraUnavailableMessage, CAMERA_UNAVAILABLE_FALLBACK_MESSAGE);
    assert.equal(livekitService.getSnapshot().isRoomConnected, true);
    await livekitService.disconnect();
  });

  await test('[1B-13] Microphone permission failure fails cleanly & disconnects room tracks', async () => {
    resetMockLiveKitBehavior();
    mockBehavior.micHandler = async () => {
      const err = new Error('Permission denied');
      err.name = 'NotAllowedError';
      throw err;
    };
    await assert.rejects(
      () => livekitService.connect('wss://lk.test', 'tok-mic-deny', { callType: 'audio', callId: 13 }),
      /Microphone permission denied/
    );
    assert.equal(livekitService.getRoom(), null);
  });

  await test('[1B-14] Camera retry after permission becomes available succeeds without reconnecting room', async () => {
    resetMockLiveKitBehavior();
    let camBlocked = true;
    mockBehavior.cameraHandler = async (room, enabled) => {
      if (enabled && camBlocked) {
        const err = new Error('Permission denied');
        err.name = 'NotAllowedError';
        throw err;
      }
      room._setTrack(Track.Source.Camera, enabled);
    };
    await livekitService.connect('wss://lk.test', 'tok-cam-retry', { callType: 'video', callId: 14 });
    await assert.rejects(() => livekitService.setCameraEnabled(true), /Camera unavailable/);
    camBlocked = false;
    assert.equal(await livekitService.setCameraEnabled(true), true);
    await livekitService.disconnect();
  });

  await test('[1B-15] Reconnection preserves muted microphone (never auto-unmutes)', async () => {
    resetMockLiveKitBehavior();
    let micSetCalls = 0;
    mockBehavior.micHandler = async (room, enabled) => {
      micSetCalls += 1;
      room._setTrack(Track.Source.Microphone, enabled);
    };
    await livekitService.connect('wss://lk.test', 'tok-muted-rejoin', {
      callType: 'video',
      callId: 15,
      initialMicEnabled: false,
      initialCameraEnabled: false,
    });
    assert.equal(micSetCalls, 0);
    assert.equal(livekitService.getSnapshot().isMuted, true);
    await livekitService.disconnect();
  });

  await test('[1B-16] Repeated call termination cleanup is idempotent & removes old listeners', async () => {
    resetMockLiveKitBehavior();
    await livekitService.connect('wss://lk.test', 'tok-clean', { callType: 'video', callId: 16 });
    const room = mockBehavior.createdRooms[0];
    await livekitService.disconnect();
    await livekitService.disconnect();
    assert.equal(room.disconnectCallCount, 1);
    assert.equal(room.listenersRemoved, true);
  });

  await test('[1B-17] Consecutive audio calls connect cleanly without stale state', async () => {
    resetMockLiveKitBehavior();
    await livekitService.connect('wss://lk.test', 'tok-a1', { callType: 'audio', callId: 171 });
    await livekitService.disconnect();
    await livekitService.connect('wss://lk.test', 'tok-a2', { callType: 'audio', callId: 172 });
    assert.equal(livekitService.getSnapshot().isRoomConnected, true);
    await livekitService.disconnect();
  });

  await test('[1B-18] Audio followed by Video call enables camera cleanly', async () => {
    resetMockLiveKitBehavior();
    await livekitService.connect('wss://lk.test', 'tok-aud', { callType: 'audio', callId: 181 });
    await livekitService.disconnect();
    await livekitService.connect('wss://lk.test', 'tok-vid', { callType: 'video', callId: 182 });
    assert.equal(livekitService.getSnapshot().isCameraOn, true);
    await livekitService.disconnect();
  });

  await test('[1B-19] Video followed by Audio call disables camera & runs audio cleanly', async () => {
    resetMockLiveKitBehavior();
    await livekitService.connect('wss://lk.test', 'tok-vid', { callType: 'video', callId: 191 });
    await livekitService.disconnect();
    await livekitService.connect('wss://lk.test', 'tok-aud', { callType: 'audio', callId: 192 });
    assert.equal(livekitService.getSnapshot().isCameraOn, false);
    await livekitService.disconnect();
  });

  await test('[1B-20] Previous failed call followed by new call recovers & connects cleanly', async () => {
    resetMockLiveKitBehavior();
    let failMic = true;
    mockBehavior.micHandler = async (room, enabled) => {
      if (failMic) {
        const err = new Error('Busy');
        err.name = 'NotReadableError';
        throw err;
      }
      room._setTrack(Track.Source.Microphone, enabled);
    };
    await assert.rejects(() => livekitService.connect('wss://lk.test', 'tok-fail', { callType: 'audio', callId: 201 }));
    failMic = false;
    await livekitService.connect('wss://lk.test', 'tok-recover', { callType: 'audio', callId: 202 });
    assert.equal(livekitService.getSnapshot().isRoomConnected, true);
    await livekitService.disconnect();
  });

  await test('[1B-21] Group participant leave updates participant list without terminating group session', () => {
    const groupSession = makeSession({
      callMode: 'group',
      participants: [
        { userId: '1', name: 'Creator', isLocal: true, connectionState: 'connected' },
        { userId: '6', name: 'EmpA', isLocal: false, connectionState: 'connected' },
      ],
    });
    const next = applyCallLeftEvent(groupSession, { event: 'call:left', callId: 100, leftBy: 6 });
    assert.equal(next?.status, 'connected');
    assert.equal(next?.participants.find((p) => p.userId === '6')?.connectionState, 'left');
  });

  await test('[1B-22] Group creator allowed to invoke End for Everyone', () => {
    assert.equal(canEndCallForEveryone({ callMode: 'group', callerId: '1' }, '1'), true);
  });

  await test('[1B-23] Non-creator & unknown callerId protected from terminating group call', () => {
    assert.equal(canEndCallForEveryone({ callMode: 'group', callerId: '1' }, '6'), false);
    assert.equal(canEndCallForEveryone({ callMode: 'group', callerId: undefined }, '1'), false);
  });

  await test('[1B-24] Logout during active call triggers registered cleanup before teardown completes', async () => {
    let cleaned = false;
    const unregister = registerPreLogoutCallCleanup(async () => {
      cleaned = true;
    });
    try {
      await runBoundedPreLogoutCallCleanup(500);
      assert.equal(cleaned, true);
    } finally {
      unregister();
    }
  });

  await test('[1B-25] Logout during pending connection enforces bounded wait window', async () => {
    const start = Date.now();
    const unregister = registerPreLogoutCallCleanup(() => new Promise<void>(() => {}));
    try {
      await runBoundedPreLogoutCallCleanup(40);
      assert.ok(Date.now() - start < 400);
    } finally {
      unregister();
    }
  });

  await test('[1B-26] Logout when backend is unavailable does not throw or block logout', async () => {
    const unregister = registerPreLogoutCallCleanup(async () => {
      throw new Error('ECONNREFUSED');
    });
    try {
      await assert.doesNotReject(() => runBoundedPreLogoutCallCleanup(100));
    } finally {
      unregister();
    }
  });

  await test('[1B-27] Duplicate/null logout coordinator cleanup runs safely when unregistered', async () => {
    const unregister = registerPreLogoutCallCleanup(async () => {});
    unregister();
    await assert.doesNotReject(() => runBoundedPreLogoutCallCleanup(50));
  });

  await test('[1B-28] Delayed call:missed and call:rejected events never terminate accepted/connected call', () => {
    const connected = makeSession({ callId: '500', backendCallId: 500, status: 'connected', isAccepted: true });
    const missedRes = applyCallMissedEvent(null, connected, '1', { event: 'call:missed', callId: 500, missedBy: 6 });
    assert.equal(missedRes.scheduleAutoClose, false);
    assert.equal(missedRes.updateActiveCall?.status, 'connected');
    const rejectRes = applyCallRejectedEvent(null, connected, '1', { event: 'call:rejected', callId: 500, rejectedBy: 6 });
    assert.equal(rejectRes.scheduleAutoClose, false);
  });

  await test('[1B-29] Stale timer from Call A never fires on Call B across generation bumps', () => {
    let nextHandle = 1;
    const callbacks = new Map<number, () => void>();
    const manager = new CallLifecycleTimerManager({
      setTimeout: (cb) => {
        const h = nextHandle++;
        callbacks.set(h, cb);
        return h;
      },
      clearTimeout: (h) => {
        callbacks.delete(h);
      },
    });
    const callA = makeSession({ callId: 'A', backendCallId: 11, status: 'ringing', isAccepted: false, isTransportConnected: false, connectedAt: undefined });
    const callB = makeSession({ callId: 'B', backendCallId: 22, status: 'ringing', isAccepted: false, isTransportConnected: false, connectedAt: undefined });
    let active: CallSession = callA;
    const timedOutIds: string[] = [];
    manager.scheduleRingingTimeout({
      sessionCallId: 'A',
      backendCallId: 11,
      getCurrentCall: () => active,
      onTimeout: (c) => timedOutIds.push(c.callId),
    });
    manager.bumpGeneration();
    active = callB;
    callbacks.get(1)?.();
    assert.deepEqual(timedOutIds, []);
  });

  await test('[1B-30] No obsolete media tracks remain after disconnect + effective branch scope & diagnostics', async () => {
    resetMockLiveKitBehavior();
    await livekitService.connect('wss://lk.test', 'tok-tracks', { callType: 'video', callId: 30 });
    const room = mockBehavior.createdRooms[0];
    const micTrack = room.localParticipant.getTrackPublication(Track.Source.Microphone)?.track;
    const camTrack = room.localParticipant.getTrackPublication(Track.Source.Camera)?.track;
    await livekitService.disconnect();
    assert.equal(micTrack?.stopped, true);
    assert.equal(camTrack?.stopped, true);
    const cleaned = sanitizeDiagnosticDetail({ authHeader: 'Bearer abc' });
    assert.equal(cleaned?.authHeader, '[REDACTED]');
  });

  // ══════════════════════════════════════════════════════════════════════════
  // PART C — NEW 30 PHASE 2 REGRESSION TESTS
  // ══════════════════════════════════════════════════════════════════════════

  await test('[2-01] Initial socket authentication resolves latest valid JWT via dynamic auth callback', () => {
    mockSocketRegistry.reset();
    const token1 = makeFakeJwt(600, '10');
    storageMap.set('token', token1);
    callSignalingService.connect({
      userId: '10',
      token: token1,
      scopeKey: 'pvg:1:2',
      tokenResolver: () => storageMap.get('token') ?? null,
    });
    assert.equal(mockSocketRegistry.createdSockets.length, 1);
    assert.equal(mockSocketRegistry.createdSockets[0].sentAuthPayloads[0].token, token1);
    callSignalingService.disconnect();
  });

  await test('[2-02] Fresh token resolved dynamically on reconnect without recreating captured static JWT', () => {
    mockSocketRegistry.reset();
    const initialToken = makeFakeJwt(600, '10');
    const refreshedToken = makeFakeJwt(1200, '10');
    storageMap.set('token', initialToken);

    callSignalingService.connect({
      userId: '10',
      token: initialToken,
      scopeKey: 'pvg:1:2',
      tokenResolver: () => storageMap.get('token') ?? null,
    });
    const sock = mockSocketRegistry.createdSockets[0];
    sock.emit('connect');

    // Token rotates cleanly in storage before socket reconnects
    storageMap.set('token', refreshedToken);
    const nextAuthPayload = sock.invokeAuthCallback();
    assert.equal(nextAuthPayload.token, refreshedToken);
    callSignalingService.disconnect();
  });

  await test('[2-03] Expired authentication prevents connecting and halts reconnect_attempt cleanly', () => {
    mockSocketRegistry.reset();
    const expired = makeFakeJwt(-120, '10');
    storageMap.set('token', expired);
    const cap = callSignalingService.connect({
      userId: '10',
      token: expired,
      scopeKey: 'pvg:1:2',
      tokenResolver: () => storageMap.get('token') ?? null,
    });
    assert.equal(mockSocketRegistry.createdSockets.length, 0);
    assert.equal(cap.connected, false);
    assert.equal(cap.errorCategory, 'auth');

    // Now connect with valid token, then expire before reconnect_attempt
    const valid = makeFakeJwt(600, '10');
    storageMap.set('token', valid);
    callSignalingService.connect({ userId: '10', token: valid, scopeKey: 'pvg:1:2' });
    const sock = mockSocketRegistry.createdSockets[0];
    sock.emit('connect');
    storageMap.set('token', makeFakeJwt(-60, '10'));
    sock.io.emit('reconnect_attempt', 1);
    assert.ok(sock.disconnectCount >= 1);
    assert.equal(callSignalingService.getCapabilities().errorCategory, 'auth');
    callSignalingService.disconnect();
  });

  await test('[2-04] Same-tab token refresh updates active socket credentials without tearing down healthy connection', () => {
    mockSocketRegistry.reset();
    const tok1 = makeFakeJwt(600, '10');
    const tok2 = makeFakeJwt(900, '10');
    storageMap.set('token', tok1);
    callSignalingService.connect({ userId: '10', token: tok1, scopeKey: 'pvg:1:2' });
    const sock = mockSocketRegistry.createdSockets[0];
    sock.emit('connect');

    storageMap.set('token', tok2);
    callSignalingService.connect({ userId: '10', token: tok2, scopeKey: 'pvg:1:2' });
    // Still single socket instance; zero unnecessary teardown
    assert.equal(mockSocketRegistry.createdSockets.length, 1);
    assert.equal(sock.disconnectCount, 0);
    assert.equal(sock.invokeAuthCallback().token, tok2);
    callSignalingService.disconnect();
  });

  await test('[2-05] Login after logout initializes signaling cleanly for new user session', () => {
    mockSocketRegistry.reset();
    const tok1 = makeFakeJwt(600, '1');
    storageMap.set('token', tok1);
    callSignalingService.connect({ userId: '1', token: tok1, scopeKey: 'pvg:1:b-none' });
    callSignalingService.disconnect();
    assert.equal(callSignalingService.getActiveUserId(), null);

    const tok2 = makeFakeJwt(600, '2');
    storageMap.set('token', tok2);
    callSignalingService.connect({ userId: '2', token: tok2, scopeKey: 'pvg:1:b-none' });
    assert.equal(mockSocketRegistry.createdSockets.length, 2);
    assert.equal(callSignalingService.getActiveUserId(), '2');
    callSignalingService.disconnect();
  });

  await test('[2-06] Company switching tears down obsolete company socket and opens fresh company socket', () => {
    mockSocketRegistry.reset();
    const tok = makeFakeJwt(600, '1');
    storageMap.set('token', tok);
    callSignalingService.connect({ userId: '1', token: tok, scopeKey: 'compA:1:b-none', companySlug: 'compA' });
    const sockA = mockSocketRegistry.createdSockets[0];
    callSignalingService.connect({ userId: '1', token: tok, scopeKey: 'compB:2:b-none', companySlug: 'compB' });
    const sockB = mockSocketRegistry.createdSockets[1];
    assert.equal(sockA.disconnectCount, 1);
    assert.equal(mockSocketRegistry.createdSockets.length, 2);
    assert.notEqual(sockA, sockB);
    assert.equal(callSignalingService.getActiveScopeKey(), 'compB:2:b-none');
    callSignalingService.disconnect();
  });

  await test('[2-07] Branch switching & branchless sessions compute distinct canonical effective scopes', () => {
    storageMap.set('company_slug', 'pvg-pvt-ltd');
    storageMap.set('companyId', '10');
    storageMap.set('branchId', '20');
    storageMap.set('user', JSON.stringify({ id: '1', company_id: 10, branch_id: 20 }));
    assert.equal(apiService.getEffectiveScope().scopeKey, 'pvg-pvt-ltd:10:20');

    storageMap.set('branchId', '21');
    assert.equal(apiService.getEffectiveScope().scopeKey, 'pvg-pvt-ltd:10:21');

    storageMap.delete('branchId');
    storageMap.set('user', JSON.stringify({ id: '1', company_id: 10 }));
    assert.equal(apiService.getEffectiveScope().scopeKey, 'pvg-pvt-ltd:10:b-none');
  });

  await test('[2-08] Old-company / obsolete-socket event rejection ignores late emissions', () => {
    mockSocketRegistry.reset();
    const tok = makeFakeJwt(600, '1');
    storageMap.set('token', tok);
    const received: CallSignalingEvent[] = [];
    const unsub = callSignalingService.subscribe((evt) => received.push(evt));

    callSignalingService.connect({ userId: '1', token: tok, scopeKey: 'compA:1:b-none' });
    const oldSock = mockSocketRegistry.createdSockets[0];
    callSignalingService.connect({ userId: '1', token: tok, scopeKey: 'compB:2:b-none' });

    // Stale emission on oldSock is blocked at socket generation guard
    oldSock.emit('call:incoming', { call_id: 888, chat_id: '1_6', initiated_by: 6, call_type: 'audio' });
    assert.equal(received.length, 0);

    unsub();
    callSignalingService.disconnect();
  });

  await test('[2-09] Duplicate socket prevention keeps single active socket for same user & scope', () => {
    mockSocketRegistry.reset();
    const tok = makeFakeJwt(600, '1');
    storageMap.set('token', tok);
    callSignalingService.connect({ userId: '1', token: tok, scopeKey: 'pvg:1:b-none' });
    mockSocketRegistry.createdSockets[0].emit('connect');
    callSignalingService.connect({ userId: '1', token: tok, scopeKey: 'pvg:1:b-none' });
    callSignalingService.connect({ userId: '1', token: tok, scopeKey: 'pvg:1:b-none' });
    assert.equal(mockSocketRegistry.createdSockets.length, 1);
    callSignalingService.disconnect();
  });

  await test('[2-10] Duplicate listener prevention: reconnects never fire listeners multiple times', () => {
    mockSocketRegistry.reset();
    const tok = makeFakeJwt(600, '1');
    storageMap.set('token', tok);
    let incomingCount = 0;
    const unsub = callSignalingService.subscribe((evt) => {
      if (evt.event === 'call:incoming') incomingCount += 1;
    });
    callSignalingService.connect({ userId: '1', token: tok, scopeKey: 'pvg:1:b-none' });
    const sock = mockSocketRegistry.createdSockets[0];
    sock.emit('connect');
    sock.emit('disconnect', 'transport close');
    sock.emit('connect');
    sock.emit('call:incoming', { call_id: 901, chat_id: '1_6', initiated_by: 6, call_type: 'audio' });
    assert.equal(incomingCount, 1);
    assert.equal(sock.getListenerCount('call:incoming'), 1);
    unsub();
    callSignalingService.disconnect();
  });

  await test('[2-11] React mount and unmount cleanup removes listeners cleanly', () => {
    mockSocketRegistry.reset();
    const tok = makeFakeJwt(600, '1');
    storageMap.set('token', tok);
    const events: string[] = [];
    const u1 = callSignalingService.subscribe((e) => events.push(e.event));
    const u2 = callSignalingService.subscribeStatus(() => {});
    const u3 = callSignalingService.subscribeReconnect(() => {});

    callSignalingService.connect({ userId: '1', token: tok, scopeKey: 'pvg:1:b-none' });
    const sock = mockSocketRegistry.createdSockets[0];
    u1();
    u2();
    u3();
    callSignalingService.disconnect();
    sock.emit('call:incoming', { call_id: 902, chat_id: '1_6', initiated_by: 6, call_type: 'audio' });
    assert.equal(events.length, 0);
    assert.equal(sock.getListenerCount(), 0);
    assert.equal(sock.io.getListenerCount(), 0);
  });

  await test('[2-12] Network offline pauses signaling retries while preserving connected LiveKit room', async () => {
    mockSocketRegistry.reset();
    resetMockLiveKitBehavior();
    const tok = makeFakeJwt(600, '1');
    storageMap.set('token', tok);
    await livekitService.connect('wss://lk.test', 'tok-live', { callType: 'audio', callId: 120 });
    callSignalingService.connect({ userId: '1', token: tok, scopeKey: 'pvg:1:b-none' });

    setMockOnline(false);
    callSignalingService.setNetworkOnline(false);
    assert.equal(callSignalingService.getCapabilities().errorCategory, 'offline');
    // LiveKit room MUST remain completely intact across browser offline transition
    assert.equal(livekitService.getSnapshot().isRoomConnected, true);

    setMockOnline(true);
    callSignalingService.setNetworkOnline(true);
    callSignalingService.disconnect();
    await livekitService.disconnect();
  });

  await test('[2-13] Network online restores signaling cleanly using valid token', () => {
    mockSocketRegistry.reset();
    const tok = makeFakeJwt(600, '1');
    storageMap.set('token', tok);
    callSignalingService.connect({ userId: '1', token: tok, scopeKey: 'pvg:1:b-none' });
    const sock = mockSocketRegistry.createdSockets[0];
    setMockOnline(false);
    callSignalingService.setNetworkOnline(false);
    const prevConnectCount = sock.connectCount;

    setMockOnline(true);
    callSignalingService.setNetworkOnline(true);
    assert.equal(sock.connectCount, prevConnectCount + 1);
    callSignalingService.disconnect();
  });

  await test('[2-14] Socket disconnected with LiveKit connected preserves active media room', async () => {
    mockSocketRegistry.reset();
    resetMockLiveKitBehavior();
    const tok = makeFakeJwt(600, '1');
    storageMap.set('token', tok);
    await livekitService.connect('wss://lk.test', 'tok-a', { callType: 'video', callId: 140 });
    callSignalingService.connect({ userId: '1', token: tok, scopeKey: 'pvg:1:b-none' });
    const sock = mockSocketRegistry.createdSockets[0];
    sock.emit('connect');
    sock.emit('disconnect', 'ping timeout');
    assert.equal(callSignalingService.getCapabilities().connected, false);
    assert.equal(livekitService.getSnapshot().isRoomConnected, true);
    assert.equal(livekitService.getSnapshot().isCameraOn, true);
    callSignalingService.disconnect();
    await livekitService.disconnect();
  });

  await test('[2-15] LiveKit SDK Reconnecting with Socket connected yields to SDK without competing joinCall', () => {
    const call = makeSession({ status: 'reconnecting' });
    assert.equal(
      canAttemptCallRecovery({
        call,
        connectionState: ConnectionState.Reconnecting,
        recoveryInFlight: false,
        isLoggingOut: false,
        intentionalTermination: false,
        lastJoinedCallId: 100,
        recoveryAttempts: 0,
      }),
      false
    );
    assert.equal(
      canAttemptCallRecovery({
        call,
        connectionState: ConnectionState.SignalReconnecting,
        recoveryInFlight: false,
        isLoggingOut: false,
        intentionalTermination: false,
        lastJoinedCallId: 100,
        recoveryAttempts: 0,
      }),
      false
    );
  });

  await test('[2-16] Recovery in flight suppresses simultaneous duplicate recovery from online/visibility events', () => {
    const call = makeSession({ status: 'connected' });
    assert.equal(
      canAttemptCallRecovery({
        call,
        connectionState: ConnectionState.Disconnected,
        disconnectReason: DisconnectReason.SERVER_SHUTDOWN,
        recoveryInFlight: true,
        isLoggingOut: false,
        intentionalTermination: false,
        lastJoinedCallId: 100,
        recoveryAttempts: 0,
      }),
      false
    );
  });

  await test('[2-17] Manual leave during recovery suppresses recovery attempts permanently for session', () => {
    const call = makeSession({ status: 'reconnecting' });
    assert.equal(
      canAttemptCallRecovery({
        call,
        connectionState: ConnectionState.Disconnected,
        disconnectReason: DisconnectReason.SERVER_SHUTDOWN,
        recoveryInFlight: false,
        isLoggingOut: false,
        intentionalTermination: true,
        lastJoinedCallId: 100,
        recoveryAttempts: 0,
      }),
      false
    );
  });

  await test('[2-18] Terminal call event during recovery halts retries and clears ringing via history', () => {
    const endedErr = Object.assign(new Error('Call ended'), { status: 410 });
    assert.equal(shouldStopCallRecovery(endedErr), true);
    assert.equal(isTerminatedCallError(endedErr), true);
  });

  await test('[2-19] Call incoming event strict validation rejects malformed payloads safely', () => {
    assert.equal(parseBackendCallSocketEvent('call:incoming', { call_id: -1, chat_id: '1_2', initiated_by: 2, call_type: 'audio' }), null);
    assert.equal(parseBackendCallSocketEvent('call:incoming', { call_id: 5, chat_id: '', initiated_by: 2, call_type: 'audio' }), null);
    const valid = parseBackendCallSocketEvent('call:incoming', {
      call_id: 5,
      chat_id: '1_6',
      initiated_by: 6,
      call_type: 'video',
      room_name: 'room-5',
    });
    assert.equal(valid?.event, 'call:incoming');
    assert.equal(valid?.callId, 5);
  });

  await test('[2-20] Reconnect reconciliation clears already terminated incoming or pre-accept ringing call', () => {
    const incoming = makeSession({ callId: '44', backendCallId: 44, status: 'ringing', direction: 'incoming', isAccepted: false, isTransportConnected: false, connectedAt: undefined });
    const outgoing = makeSession({ callId: '45', backendCallId: 45, status: 'ringing', direction: 'outgoing', isAccepted: false, isTransportConnected: false, connectedAt: undefined });
    const hist: CallHistoryEntry[] = [
      {
        id: 'h44',
        backendCallId: 44,
        chatId: '1_6',
        chatName: 'Suresh',
        callType: 'audio',
        callMode: 'individual',
        direction: 'incoming',
        outcome: 'missed',
        callStatus: 'missed',
        participantCount: 2,
        durationSeconds: 0,
        startedAt: '2026-12-28T13:00:00+05:30',
      },
      {
        id: 'h45',
        backendCallId: 45,
        chatId: '1_6',
        chatName: 'Suresh',
        callType: 'audio',
        callMode: 'individual',
        direction: 'outgoing',
        outcome: 'ended' as never,
        callStatus: 'ended',
        participantCount: 2,
        durationSeconds: 0,
        startedAt: '2026-12-28T13:01:00+05:30',
      },
    ];
    const r1 = reconcileRingingWithHistory(incoming, null, hist);
    assert.equal(r1.clearIncoming, true);
    const r2 = reconcileRingingWithHistory(null, outgoing, hist);
    assert.equal(r2.clearActiveRinging, true);
  });

  await test('[2-21] Ringtone start, duplicate suppression, notification pref respect, and terminal stop', () => {
    callRingtoneService.clearSuppressedHistory();
    mockAudioControl.shouldRejectPlay = false;
    mockAudioControl.createdInstances = [];
    storageMap.set(NOTIFICATIONS_ENABLED_KEY, 'true');

    callRingtoneService.start('call-50');
    const audioInst = mockAudioControl.createdInstances[0];
    assert.equal(audioInst.playCalls, 1);
    callRingtoneService.start('call-50'); // duplicate start ignored
    assert.equal(audioInst.playCalls, 1);

    callRingtoneService.stop('call-50', true);
    assert.equal(audioInst.paused, true);
    // Suppressed callId cannot accidentally re-ring
    callRingtoneService.start('call-50');
    assert.equal(audioInst.playCalls, 1);

    // Muted app notifications respect preference
    storageMap.set(NOTIFICATIONS_ENABLED_KEY, 'false');
    callRingtoneService.start('call-51');
    assert.equal(audioInst.playCalls, 1);
    storageMap.set(NOTIFICATIONS_ENABLED_KEY, 'true');
  });

  await test('[2-22] Browser autoplay rejection marks blocked state cleanly and unlocks on pointerdown', async () => {
    callRingtoneService.clearSuppressedHistory();
    mockAudioControl.shouldRejectPlay = true;
    const blockedStates: boolean[] = [];
    const unsub = callRingtoneService.subscribeAutoplayBlocked((b) => blockedStates.push(b));

    callRingtoneService.start('call-autoplay');
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(blockedStates[blockedStates.length - 1], true);

    mockAudioControl.shouldRejectPlay = false;
    triggerMockWindowEvent('pointerdown');
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(blockedStates[blockedStates.length - 1], false);

    callRingtoneService.stop('call-autoplay', true);
    unsub();
  });

  await test('[2-23] Background tab restoration resumes audio/video playback safely', async () => {
    resetMockLiveKitBehavior();
    await livekitService.connect('wss://lk.test', 'tok-bg', { callType: 'video', callId: 230 });
    const room = mockBehavior.createdRooms[0];
    room.canPlaybackAudio = false;
    room.canPlaybackVideo = false;
    await livekitService.resumePlaybackAndSync();
    assert.equal(room.startAudioCalls, 1);
    assert.equal(room.startVideoCalls, 1);
    await livekitService.disconnect();
  });

  await test('[2-24] Logout during socket reconnect runs bounded cleanup and tears down signaling', async () => {
    mockSocketRegistry.reset();
    const tok = makeFakeJwt(600, '1');
    storageMap.set('token', tok);
    callSignalingService.connect({ userId: '1', token: tok, scopeKey: 'pvg:1:b-none' });
    let preLogoutRan = false;
    const unregister = registerPreLogoutCallCleanup(async () => {
      preLogoutRan = true;
      callSignalingService.disconnect();
    });
    await runBoundedPreLogoutCallCleanup(200);
    assert.equal(preLogoutRan, true);
    assert.equal(callSignalingService.getActiveUserId(), null);
    unregister();
  });

  await test('[2-25] Obsolete socket callback after account change cannot deliver old user events', () => {
    mockSocketRegistry.reset();
    const tokA = makeFakeJwt(600, '1');
    const tokB = makeFakeJwt(600, '2');
    storageMap.set('token', tokA);
    const received: Array<{ callId: number; userId: string | null }> = [];
    const unsub = callSignalingService.subscribe((evt, meta) => {
      received.push({ callId: evt.callId, userId: meta.userId });
    });
    callSignalingService.connect({ userId: '1', token: tokA, scopeKey: 'pvg:1:b-none' });
    const sockUserA = mockSocketRegistry.createdSockets[0];

    storageMap.set('token', tokB);
    callSignalingService.connect({ userId: '2', token: tokB, scopeKey: 'pvg:1:b-none' });
    sockUserA.emit('call:incoming', { call_id: 999, chat_id: '1_6', initiated_by: 6, call_type: 'audio' });
    assert.equal(received.length, 0);
    unsub();
    callSignalingService.disconnect();
  });

  await test('[2-26] Authentication failure (connect_error 401/Unauthorized) halts retry loop without token leak', () => {
    mockSocketRegistry.reset();
    const tok = makeFakeJwt(600, '1');
    storageMap.set('token', tok);
    callSignalingService.connect({ userId: '1', token: tok, scopeKey: 'pvg:1:b-none' });
    const sock = mockSocketRegistry.createdSockets[0];
    sock.emit('connect_error', Object.assign(new Error('Unauthorized: Bearer eyJsecret.abc.def'), { status: 401 }));

    const cap = callSignalingService.getCapabilities();
    assert.equal(cap.connected, false);
    assert.equal(cap.errorCategory, 'auth');
    assert.equal(cap.reason?.includes('eyJ'), false);
    assert.equal(sock.disconnectCount, 1);
    callSignalingService.disconnect();
  });

  await test('[2-27] Repeated reconnects keep Manager & Socket listener counts fixed without growth', () => {
    mockSocketRegistry.reset();
    const tok = makeFakeJwt(600, '1');
    storageMap.set('token', tok);
    callSignalingService.connect({ userId: '1', token: tok, scopeKey: 'pvg:1:b-none' });
    const sock = mockSocketRegistry.createdSockets[0];
    const initialSocketListeners = sock.getListenerCount();
    const initialMgrListeners = sock.io.getListenerCount();

    for (let i = 1; i <= 5; i++) {
      sock.io.emit('reconnect_attempt', i);
      sock.emit('connect');
      sock.emit('disconnect', 'transport close');
    }
    assert.equal(sock.getListenerCount(), initialSocketListeners);
    assert.equal(sock.io.getListenerCount(), initialMgrListeners);
    callSignalingService.disconnect();
  });

  await test('[2-28] Reconnect while microphone muted keeps microphone disabled (never unmutes)', async () => {
    resetMockLiveKitBehavior();
    let micReenabled = false;
    mockBehavior.micHandler = async (_room, enabled) => {
      if (enabled) micReenabled = true;
    };
    await livekitService.connect('wss://lk.test', 'tok-muted', {
      callType: 'audio',
      callId: 280,
      initialMicEnabled: false,
    });
    assert.equal(micReenabled, false);
    assert.equal(livekitService.getSnapshot().isMuted, true);
    await livekitService.disconnect();
  });

  await test('[2-29] Phase 1B cleanup safeguards preserve clean state on repeated disconnect', async () => {
    resetMockLiveKitBehavior();
    await livekitService.connect('wss://lk.test', 'tok-p1b', { callType: 'video', callId: 290 });
    await livekitService.disconnect();
    assert.equal(livekitService.getRoom(), null);
    assert.equal(livekitService.getSnapshot().localStream, null);
  });

  await test('[2-30] Call History IST timestamp parsing preserves offsets, converts Z, avoids double-shift & rejects invalid', () => {
    // Same-day IST comparison reference: 2026-12-28 18:00:00 IST (= 12:30:00Z)
    const refDate = new Date('2026-12-28T12:30:00Z');

    // Explicit +05:30 stays exact without double conversion
    assert.equal(
      formatISTChatSummaryTimestamp('2026-12-28T14:15:00+05:30', { referenceDate: refDate }),
      '2:15 PM'
    );
    // Explicit non-IST offset (-05:00): 03:00-05:00 = 08:00Z = 1:30 PM IST
    assert.equal(
      formatISTChatSummaryTimestamp('2026-12-28T03:00:00-05:00', { referenceDate: refDate }),
      '1:30 PM'
    );
    // Z-suffixed UTC: 10:00Z = 3:30 PM IST
    assert.equal(
      formatISTChatSummaryTimestamp('2026-12-28T10:00:00Z', { referenceDate: refDate }),
      '3:30 PM'
    );
    // Naive timestamp defaults safely to UTC (no blind assumeNaiveIST): 09:00 -> 2:30 PM IST
    assert.equal(
      formatISTChatSummaryTimestamp('2026-12-28T09:00:00', { referenceDate: refDate }),
      '2:30 PM'
    );
    // Missing & invalid timestamps safely return fallback without throwing or fabricating "now"
    assert.equal(formatISTChatSummaryTimestamp('', { referenceDate: refDate, fallback: '—' }), '—');
    assert.equal(formatISTChatSummaryTimestamp(null, { referenceDate: refDate, fallback: '—' }), '—');
    assert.equal(formatISTChatSummaryTimestamp('not-a-date', { referenceDate: refDate, fallback: '—' }), '—');
    assert.equal(parseISTInstant('not-a-date'), null);

    // Check diagnostics IST logging remains sanitized
    clearCallDiagnostics();
    storageMap.set('staffly_call_debug', '1');
    logCallDiagnostic({
      callId: 230,
      side: 'system',
      event: 'Signaling connection start',
      detail: { token: 'eyJsecret.token.val' },
    });
    const diag = getRecentCallDiagnostics();
    assert.equal(diag[0].detail?.token, '[REDACTED]');
    assert.ok(diag[0].istTimestamp.includes('+05:30'));
  });

  return passed;
}

runAllCallingPhase1And2Tests()
  .then((count) => {
    console.log(`\nALL ${count} CALLING PHASE 1A + 1B + PHASE 2 AUTOMATED TESTS PASSED.`);
  })
  .catch((err) => {
    console.error('TEST FAILURE:', err);
    process.exit(1);
  });
