import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_FLOATING_MARGIN,
  DRAG_THRESHOLD_PX,
  FloatingCallPositionStore,
  clampFloatingCallPosition,
  computeDragPosition,
  computeInitialBottomRightPosition,
  computeKeyboardMovePosition,
  hasExceededDragThreshold,
  isInteractiveControlTarget,
} from '@/services/calling/floatingCallPosition';
import {
  buildMutedVideoOnlyStream,
  extractPrimaryVideoTrack,
  hasLiveVideoTrack,
  resolveFloatingPreviewSelection,
} from '@/services/calling/floatingCallPreview';
import type { CallParticipantInfo, CallSession } from '@/types/calling';

let passed = 0;

function run(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`PASS: [8B.2] ${name}`);
    });
}

function makeFakeTrack(id: string, kind: 'video' | 'audio' = 'video', readyState: 'live' | 'ended' = 'live') {
  let stopped = false;
  return {
    id,
    kind,
    readyState,
    enabled: true,
    stop() {
      stopped = true;
    },
    wasStopped() {
      return stopped;
    },
  };
}

function makeFakeStream(videoTracks: unknown[] = [], audioTracks: unknown[] = []): MediaStream {
  return {
    getVideoTracks: () => videoTracks,
    getAudioTracks: () => audioTracks,
    getTracks: () => [...videoTracks, ...audioTracks],
  } as unknown as MediaStream;
}

function makeCall(overrides: Partial<CallSession> = {}): CallSession {
  return {
    callId: '501',
    backendCallId: 501,
    callerId: '1',
    callerName: 'Darshan Patil',
    startedAt: '2026-12-29T18:00:00+05:30',
    chatId: 'chat_1_2',
    chatName: 'Engineering Team',
    callMode: 'group',
    callType: 'video',
    direction: 'outgoing',
    status: 'connected',
    isRoomConnected: true,
    isTransportConnected: true,
    participants: [],
    ...overrides,
  };
}

function makeParticipant(overrides: Partial<CallParticipantInfo> = {}): CallParticipantInfo {
  return {
    userId: '2',
    name: 'Rahul Patil',
    isLocal: false,
    isMuted: false,
    isCameraOn: false,
    isSpeaking: false,
    connectionState: 'connected',
    ...overrides,
  };
}

async function main() {
  // === POSITIONING ===
  await run('initial position places panel bottom-right with safe margin', () => {
    const pos = computeInitialBottomRightPosition(
      { width: 1920, height: 1080 },
      { width: 320, height: 240 },
    );
    assert.equal(pos.x, 1920 - 320 - DEFAULT_FLOATING_MARGIN);
    assert.equal(pos.y, 1080 - 240 - DEFAULT_FLOATING_MARGIN);
  });

  await run('clampFloatingCallPosition protects all four viewport boundaries', () => {
    const vp = { width: 1366, height: 768 };
    const panel = { width: 320, height: 240 };

    assert.deepEqual(clampFloatingCallPosition({ x: -200, y: -150 }, vp, panel).point, {
      x: 16,
      y: 16,
    });
    assert.deepEqual(clampFloatingCallPosition({ x: 5000, y: 4000 }, vp, panel).point, {
      x: 1366 - 320 - 16,
      y: 768 - 240 - 16,
    });
    assert.equal(clampFloatingCallPosition({ x: -10, y: 100 }, vp, panel).clamped, true);
    assert.equal(clampFloatingCallPosition({ x: 200, y: 200 }, vp, panel).clamped, false);
  });

  await run('small and mobile viewports keep panel accessible with reduced margin', () => {
    const tiny = clampFloatingCallPosition(
      { x: 500, y: 900 },
      { width: 340, height: 300 },
      { width: 336, height: 280 },
    );
    assert.equal(tiny.point.x, 4);
    assert.equal(tiny.point.y, 16);

    const mobilePortrait = computeInitialBottomRightPosition(
      { width: 390, height: 844 },
      { width: 336, height: 260 },
    );
    assert.ok(mobilePortrait.x >= 16);
    assert.ok(mobilePortrait.y >= 16);
    assert.ok(mobilePortrait.x + 336 <= 390);
    assert.ok(mobilePortrait.y + 260 <= 844);
  });

  await run('invalid coordinates and negative dimensions fall back safely without NaN', () => {
    const res = clampFloatingCallPosition(
      { x: Number.NaN, y: Number.POSITIVE_INFINITY },
      { width: -100, height: Number.NaN },
      { width: 0, height: -50 },
    );
    assert.ok(Number.isFinite(res.point.x));
    assert.ok(Number.isFinite(res.point.y));
    assert.ok(res.point.x >= 0);
    assert.ok(res.point.y >= 0);
  });

  await run('visualViewport offsets are respected on resize and orientation changes', () => {
    const pos = computeInitialBottomRightPosition(
      { width: 844, height: 390, offsetLeft: 20, offsetTop: 10 },
      { width: 300, height: 200 },
    );
    assert.equal(pos.x, 20 + 844 - 300 - 16);
    assert.equal(pos.y, 10 + 390 - 200 - 16);
  });

  await run('call-scoped position store persists within same call and resets for new call/logout', () => {
    const store = new FloatingCallPositionStore();
    store.set('501', { x: 48, y: 92 });
    assert.deepEqual(store.get('501'), { x: 48, y: 92 });
    assert.equal(store.get('999'), null);
    assert.equal(store.hasAny(), true);

    store.set('999', { x: 100, y: 200 });
    assert.equal(store.get('501'), null);
    assert.deepEqual(store.get('999'), { x: 100, y: 200 });

    assert.equal(store.clear('501'), false);
    assert.equal(store.clearAll(), true);
    assert.equal(store.get('999'), null);
  });

  // === DRAGGING & KEYBOARD ===
  await run('computeDragPosition preserves grab offset and clamps to viewport', () => {
    const vp = { width: 1024, height: 768 };
    const panel = { width: 320, height: 240 };
    const next = computeDragPosition(
      { x: 500, y: 400 },
      { x: 550, y: 420 },
      { x: 250, y: 120 },
      vp,
      panel,
    );
    assert.deepEqual(next, { x: 200, y: 100 });

    const clamped = computeDragPosition(
      { x: 500, y: 400 },
      { x: 550, y: 420 },
      { x: -100, y: -100 },
      vp,
      panel,
    );
    assert.deepEqual(clamped, { x: 16, y: 16 });
  });

  await run('drag threshold separates accidental tap from intentional drag', () => {
    assert.equal(hasExceededDragThreshold({ x: 10, y: 10 }, { x: 12, y: 12 }), false);
    assert.equal(
      hasExceededDragThreshold({ x: 10, y: 10 }, { x: 10 + DRAG_THRESHOLD_PX, y: 10 }),
      true,
    );
  });

  await run('isInteractiveControlTarget blocks drag start on buttons and data-no-drag elements', () => {
    const buttonTarget = {
      closest: (selector: string) => (selector.includes('button') ? {} : null),
    } as unknown as EventTarget;
    assert.equal(isInteractiveControlTarget(buttonTarget), true);

    const headerTarget = {
      closest: () => null,
      tagName: 'DIV',
    } as unknown as EventTarget;
    assert.equal(isInteractiveControlTarget(headerTarget), false);
    assert.equal(isInteractiveControlTarget(null), false);
  });

  await run('keyboard repositioning supports arrow keys, Home reset, and ignores unrelated keys', () => {
    const vp = { width: 1024, height: 768 };
    const panel = { width: 320, height: 240 };
    const start = { x: 200, y: 200 };

    assert.deepEqual(computeKeyboardMovePosition(start, 'ArrowLeft', vp, panel), { x: 176, y: 200 });
    assert.deepEqual(computeKeyboardMovePosition(start, 'ArrowRight', vp, panel), { x: 224, y: 200 });
    assert.deepEqual(computeKeyboardMovePosition(start, 'ArrowUp', vp, panel), { x: 200, y: 176 });
    assert.deepEqual(computeKeyboardMovePosition(start, 'ArrowDown', vp, panel), { x: 200, y: 224 });
    assert.deepEqual(computeKeyboardMovePosition(start, 'Home', vp, panel), {
      x: 1024 - 320 - 16,
      y: 768 - 240 - 16,
    });
    assert.equal(computeKeyboardMovePosition(start, 'Enter', vp, panel), null);
  });

  // === VIDEO PREVIEW & ACTIVE SPEAKER ===
  await run('individual video call selects remote camera and ignores local participant', () => {
    const localTrack = makeFakeTrack('local-v');
    const remoteTrack = makeFakeTrack('remote-v');
    const call = makeCall({
      callMode: 'individual',
      participants: [
        makeParticipant({ userId: '1', name: 'Me', isLocal: true, isCameraOn: true, videoStream: makeFakeStream([localTrack]) }),
        makeParticipant({ userId: '2', name: 'Rahul Patil', isCameraOn: true, videoStream: makeFakeStream([remoteTrack]) }),
      ],
    });
    const sel = resolveFloatingPreviewSelection(call);
    assert.equal(sel.mode, 'video');
    assert.equal(sel.participantId, '2');
    assert.equal(sel.objectFit, 'cover');
  });

  await run('group active speaker with camera takes priority over idle participants with hysteresis', () => {
    const t2 = makeFakeTrack('v2');
    const t3 = makeFakeTrack('v3');
    const call = makeCall({
      participants: [
        makeParticipant({ userId: '2', name: 'A', isCameraOn: true, isSpeaking: false, videoStream: makeFakeStream([t2]) }),
        makeParticipant({ userId: '3', name: 'B', isCameraOn: true, isSpeaking: true, videoStream: makeFakeStream([t3]) }),
      ],
    });

    // Within hysteresis window -> keeps previous valid participant '2' to avoid flicker
    const held = resolveFloatingPreviewSelection(call, {
      previousParticipantId: '2',
      lastSpeakerSwitchAtMs: 1000,
      nowMs: 1500,
      speakerHysteresisMs: 1500,
    });
    assert.equal(held.participantId, '2');

    // Past hysteresis window -> switches to active speaker '3'
    const switched = resolveFloatingPreviewSelection(call, {
      previousParticipantId: '2',
      lastSpeakerSwitchAtMs: 1000,
      nowMs: 3000,
      speakerHysteresisMs: 1500,
    });
    assert.equal(switched.participantId, '3');
    assert.equal(switched.isSpeaking, true);
  });

  await run('remote screen share takes highest preview priority with contain objectFit', () => {
    const camTrack = makeFakeTrack('cam');
    const shareTrack = makeFakeTrack('share');
    const call = makeCall({
      participants: [
        makeParticipant({ userId: '2', name: 'A', isCameraOn: true, isSpeaking: true, videoStream: makeFakeStream([camTrack]) }),
      ],
      remoteScreenShare: {
        presenterId: '3',
        presenterName: 'Sneha Joshi',
        stream: makeFakeStream([shareTrack], [makeFakeTrack('share-a', 'audio')]),
      },
    });
    const sel = resolveFloatingPreviewSelection(call, { isLocalScreenSharing: false });
    assert.equal(sel.mode, 'screen_share');
    assert.equal(sel.participantId, '3');
    assert.equal(sel.objectFit, 'contain');
    assert.equal(sel.isRemoteScreenSharing, true);
    assert.equal(sel.screenShareLabel, 'Sneha Joshi sharing');
  });

  await run('stopping remote screen share restores remote camera preview cleanly', () => {
    const camTrack = makeFakeTrack('cam');
    const call = makeCall({
      participants: [
        makeParticipant({ userId: '2', name: 'A', isCameraOn: true, videoStream: makeFakeStream([camTrack]) }),
      ],
      remoteScreenShare: null,
      remoteScreenPresenterId: null,
    });
    const sel = resolveFloatingPreviewSelection(call);
    assert.equal(sel.mode, 'video');
    assert.equal(sel.isRemoteScreenSharing, false);
    assert.equal(sel.participantId, '2');
  });

  await run('local screen share keeps remote camera preview and displays You are sharing indicator', () => {
    const camTrack = makeFakeTrack('cam');
    const call = makeCall({
      participants: [
        makeParticipant({ userId: '2', name: 'A', isCameraOn: true, videoStream: makeFakeStream([camTrack]) }),
      ],
    });
    const sel = resolveFloatingPreviewSelection(call, { isLocalScreenSharing: true });
    assert.equal(sel.mode, 'video');
    assert.equal(sel.isLocalScreenSharing, true);
    assert.equal(sel.screenShareLabel, 'You are sharing');
  });

  await run('camera off, departed participant, or ended video track falls back safely', () => {
    const endedTrack = makeFakeTrack('ended-v', 'video', 'ended');
    const call = makeCall({
      participants: [
        makeParticipant({ userId: '2', name: 'A', isCameraOn: true, videoStream: makeFakeStream([endedTrack]) }),
        makeParticipant({ userId: '3', name: 'B', isCameraOn: true, connectionState: 'left', videoStream: makeFakeStream([makeFakeTrack('v3')]) }),
        makeParticipant({ userId: '4', name: 'C', isCameraOn: false, videoStream: makeFakeStream([makeFakeTrack('v4')]) }),
      ],
    });
    const sel = resolveFloatingPreviewSelection(call);
    assert.equal(sel.mode, 'fallback');
    assert.equal(sel.sourceStream, null);
    assert.equal(hasLiveVideoTrack(makeFakeStream([endedTrack])), false);
    assert.equal(extractPrimaryVideoTrack(makeFakeStream([endedTrack])), null);
  });

  // === MEDIA SAFETY & ZERO DUPLICATE AUDIO ===
  await run('buildMutedVideoOnlyStream excludes all audio tracks and never stops source track', () => {
    const origMediaStream = globalThis.MediaStream;
    const videoTrack = makeFakeTrack('vid-1', 'video');
    const audioTrack = makeFakeTrack('aud-1', 'audio');
    const source = makeFakeStream([videoTrack], [audioTrack]);

    let capturedTracks: unknown[] = [];
    globalThis.MediaStream = class MockMediaStream {
      constructor(tracks?: unknown[]) {
        capturedTracks = tracks ?? [];
      }
      getVideoTracks() {
        return capturedTracks.filter((t) => (t as { kind?: string }).kind === 'video');
      }
      getAudioTracks() {
        return capturedTracks.filter((t) => (t as { kind?: string }).kind === 'audio');
      }
    } as unknown as typeof MediaStream;

    try {
      const videoOnly = buildMutedVideoOnlyStream(source);
      assert.ok(videoOnly);
      assert.equal(capturedTracks.length, 1);
      assert.equal(capturedTracks[0], videoTrack);
      assert.equal(videoOnly.getAudioTracks().length, 0);
      assert.equal(videoTrack.wasStopped(), false);
      assert.equal(audioTrack.wasStopped(), false);
    } finally {
      globalThis.MediaStream = origMediaStream;
    }
  });

  await run('FloatingCallVideoPreview permanently mutes video element and never stops tracks or calls capture APIs', () => {
    const filePath = path.resolve(
      process.cwd(),
      'src/components/chat/calling/FloatingCallVideoPreview.tsx',
    );
    const src = fs.readFileSync(filePath, 'utf8');
    const codeOnly = src
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    assert.ok(codeOnly.includes('el.defaultMuted = true;'));
    assert.ok(codeOnly.includes('el.muted = true;'));
    assert.ok(codeOnly.includes('muted'));
    assert.ok(codeOnly.includes('buildMutedVideoOnlyStream'));
    assert.ok(!codeOnly.includes('getUserMedia('));
    assert.ok(!codeOnly.includes('getDisplayMedia('));
    assert.ok(!codeOnly.includes('.stop('));
    assert.ok(!codeOnly.includes('<audio'));
  });

  await run('FloatingCallWindow uses Pointer Events, touch-action scoped to handle, and clears on CallContext reset', () => {
    const winPath = path.resolve(
      process.cwd(),
      'src/components/chat/calling/FloatingCallWindow.tsx',
    );
    const winSrc = fs.readFileSync(winPath, 'utf8');
    assert.ok(winSrc.includes('onPointerDown={handlePointerDown}'));
    assert.ok(winSrc.includes('onPointerCancel={handlePointerCancel}'));
    assert.ok(winSrc.includes('onLostPointerCapture={handlePointerCancel}'));
    assert.ok(winSrc.includes('touch-none'));
    assert.ok(winSrc.includes('isInteractiveControlTarget'));
    assert.ok(!winSrc.includes('<audio'));

    const ctxPath = path.resolve(process.cwd(), 'src/contexts/CallContext.tsx');
    const ctxSrc = fs.readFileSync(ctxPath, 'utf8');
    assert.ok(ctxSrc.includes('floatingCallPositionStore.clearAll()'));
    assert.ok(ctxSrc.includes("'FLOATING_POSITION_RESET'"));
  });

  console.log(`\nPhase 8B.2 tests completed: ${passed} passed, 0 failed`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
