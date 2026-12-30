import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CallPiPOperationGuard,
  isNativeVideoPiPReady,
  resolvePostPiPCloseMode,
} from '@/services/calling/callPictureInPictureController';
import {
  transitionCallPresentationMode,
  type CallPresentationMode,
} from '@/services/calling/callPresentationController';
import { FloatingCallPositionStore } from '@/services/calling/floatingCallPosition';
import type { CallSession } from '@/types/calling';

let passed = 0;

function run(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`PASS: [8B.4] ${name}`);
    });
}

function makeCall(overrides: Partial<CallSession> = {}): CallSession {
  return {
    callId: '801',
    backendCallId: 801,
    callerId: '1',
    callerName: 'Darshan Patil',
    startedAt: '2026-12-29T18:00:00+05:30',
    chatId: 'chat_1_2',
    chatName: 'Rahul Patil',
    callMode: 'individual',
    callType: 'video',
    direction: 'outgoing',
    status: 'connected',
    isRoomConnected: true,
    isTransportConnected: true,
    participants: [],
    ...overrides,
  };
}

async function main() {
  await run('full presentation transition matrix across expanded, minimized, document_pip, and video_pip', () => {
    const call = makeCall();
    let mode: CallPresentationMode = 'expanded';

    mode = transitionCallPresentationMode(mode, 'minimize', { activeCall: call, activeSessionGen: 1 }).nextMode;
    assert.equal(mode, 'minimized');

    mode = transitionCallPresentationMode(mode, 'enter_document_pip', { activeCall: call, activeSessionGen: 1 }).nextMode;
    assert.equal(mode, 'document_pip');

    // Browser closes Document PiP -> returns to previous minimized mode
    mode = resolvePostPiPCloseMode('minimized', false);
    assert.equal(mode, 'minimized');

    // Native Video PiP from minimized -> explicit restore returns expanded
    mode = transitionCallPresentationMode(mode, 'enter_video_pip', { activeCall: call, activeSessionGen: 1 }).nextMode;
    assert.equal(mode, 'video_pip');
    mode = resolvePostPiPCloseMode('minimized', true);
    assert.equal(mode, 'expanded');

    // Reset on termination / logout / new call
    mode = transitionCallPresentationMode(mode, 'enter_document_pip', { activeCall: call, activeSessionGen: 1 }).nextMode;
    mode = transitionCallPresentationMode(mode, 'reset', { activeCall: null, activeSessionGen: 2 }).nextMode;
    assert.equal(mode, 'expanded');
  });

  await run('isNativeVideoPiPReady rejects missing method, disabled attribute, and unloaded metadata', () => {
    assert.equal(isNativeVideoPiPReady(null), false);
    assert.equal(isNativeVideoPiPReady(undefined), false);
    assert.equal(isNativeVideoPiPReady({ readyState: 2 }), false);
    assert.equal(
      isNativeVideoPiPReady({
        requestPictureInPicture: async () => ({}),
        disablePictureInPicture: true,
        readyState: 4,
      }),
      false,
    );
    assert.equal(
      isNativeVideoPiPReady({
        requestPictureInPicture: async () => ({}),
        readyState: 0, // HAVE_NOTHING
      }),
      false,
    );
    assert.equal(
      isNativeVideoPiPReady({
        requestPictureInPicture: async () => ({}),
        readyState: 1, // HAVE_METADATA
      }),
      true,
    );
  });

  await run('floating position survives minimize -> PiP -> browser close -> minimize round-trip', () => {
    const store = new FloatingCallPositionStore();
    store.set('801', { x: 42, y: 120 });

    const modeAfterPiPClose = resolvePostPiPCloseMode('minimized', false);
    assert.equal(modeAfterPiPClose, 'minimized');
    assert.deepEqual(store.get('801'), { x: 42, y: 120 });

    store.clearAll();
    assert.equal(store.get('801'), null);
  });

  await run('repeated open/close cycles on CallPiPOperationGuard leave no stuck pending state', () => {
    const guard = new CallPiPOperationGuard();
    for (let i = 1; i <= 5; i += 1) {
      const token = guard.begin('801', i);
      assert.ok(token);
      assert.equal(guard.isPending(), true);
      guard.markOpened(token);
      assert.equal(guard.isPending(), false);
      assert.equal(guard.isOwnedBy('801', i), true);
      guard.clearOwnership();
      assert.equal(guard.isOwnedBy('801', i), false);
    }
  });

  await run('CallContext registers leavepictureinpicture inside registerNativePiPVideoElement with ownership guard', () => {
    const ctxPath = path.resolve(process.cwd(), 'src/contexts/CallContext.tsx');
    const src = fs.readFileSync(ctxPath, 'utf8');
    assert.ok(src.includes('const nativePiPLeaveListenerRef = useRef'));
    assert.ok(src.includes('prevEl.removeEventListener(\'leavepictureinpicture\', prevListener)'));
    assert.ok(src.includes('el.addEventListener(\'leavepictureinpicture\', handleLeaveNativePiP)'));
    assert.ok(src.includes('isNativeVideoPiPReady(videoEl)'));
  });

  await run('CallModalHost keeps native PiP registration decoupled from stream replacement', () => {
    const hostPath = path.resolve(process.cwd(), 'src/components/chat/calling/CallModalHost.tsx');
    const src = fs.readFileSync(hostPath, 'utf8');
    assert.ok(src.includes('}, [registerNativePiPVideoElement]);'));
    assert.ok(src.includes('}, [nativePiPVideoOnlyStream]);'));
  });

  console.log(`\nPhase 8B.4 tests completed: ${passed} passed, 0 failed`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
