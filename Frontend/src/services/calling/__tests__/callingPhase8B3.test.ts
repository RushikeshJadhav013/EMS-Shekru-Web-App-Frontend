import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CallPiPOperationGuard,
  classifyPiPError,
  copyStylesToPiPDocument,
  detectCallPiPCapability,
  getDocumentPiPDimensions,
  resolvePostPiPCloseMode,
  safelyCloseDocumentPiPWindow,
  safelyExitOwnedNativePiP,
  type WindowWithDocumentPiP,
} from '@/services/calling/callPictureInPictureController';
import { transitionCallPresentationMode } from '@/services/calling/callPresentationController';
import type { CallSession } from '@/types/calling';

let passed = 0;

function run(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`PASS: [8B.3] ${name}`);
    });
}

function makeCall(overrides: Partial<CallSession> = {}): CallSession {
  return {
    callId: '701',
    backendCallId: 701,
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
  // === CAPABILITY DETECTION ===
  await run('detects Document PiP as top priority when available in secure top-level context', () => {
    const capIframe = detectCallPiPCapability({
      hasEligibleVideo: true,
      win: {
        isSecureContext: true,
        self: {} as Window,
        top: {} as Window,
        documentPictureInPicture: { requestWindow: async () => ({} as Window) },
      } as unknown as Partial<WindowWithDocumentPiP>,
      doc: { pictureInPictureEnabled: true },
    });
    const sameRef = {} as Window;
    const capTop = detectCallPiPCapability({
      hasEligibleVideo: true,
      win: {
        isSecureContext: true,
        self: sameRef,
        top: sameRef,
        documentPictureInPicture: { requestWindow: async () => ({} as Window) },
      } as unknown as Partial<WindowWithDocumentPiP>,
      doc: { pictureInPictureEnabled: true },
    });
    assert.equal(capIframe.supportsDocumentPiP, false);
    assert.equal(capTop.supportsDocumentPiP, true);
    assert.equal(capTop.supportsNativeVideoPiP, true);
    assert.equal(capTop.preferredStrategy, 'document_pip');
  });

  await run('selects native video PiP when Document PiP is absent and eligible video exists', () => {
    const sameRef = {} as Window;
    const cap = detectCallPiPCapability({
      hasEligibleVideo: true,
      win: { isSecureContext: true, self: sameRef, top: sameRef } as unknown as Partial<WindowWithDocumentPiP>,
      doc: { pictureInPictureEnabled: true },
    });
    assert.equal(cap.supportsDocumentPiP, false);
    assert.equal(cap.supportsNativeVideoPiP, true);
    assert.equal(cap.preferredStrategy, 'video_pip');
  });

  await run('falls back to floating window for audio-only calls without Document PiP', () => {
    const sameRef = {} as Window;
    const cap = detectCallPiPCapability({
      hasEligibleVideo: false,
      win: { isSecureContext: true, self: sameRef, top: sameRef } as unknown as Partial<WindowWithDocumentPiP>,
      doc: { pictureInPictureEnabled: true },
    });
    assert.equal(cap.preferredStrategy, 'floating_fallback');
  });

  await run('disables PiP in insecure context or when neither API exists', () => {
    const capInsecure = detectCallPiPCapability({
      hasEligibleVideo: true,
      win: {
        isSecureContext: false,
        documentPictureInPicture: { requestWindow: async () => ({} as Window) },
      } as unknown as Partial<WindowWithDocumentPiP>,
      doc: { pictureInPictureEnabled: true },
    });
    assert.equal(capInsecure.supportsDocumentPiP, false);
    assert.equal(capInsecure.supportsNativeVideoPiP, false);
    assert.equal(capInsecure.preferredStrategy, 'floating_fallback');

    const capNone = detectCallPiPCapability({
      hasEligibleVideo: false,
      win: { isSecureContext: true } as Partial<Window>,
      doc: { pictureInPictureEnabled: false },
    });
    assert.equal(capNone.preferredStrategy, 'floating_fallback');
  });

  // === ERROR CLASSIFICATION ===
  await run('classifyPiPError maps browser exceptions to safe user messages', () => {
    assert.equal(classifyPiPError({ name: 'NotSupportedError' }).code, 'unsupported');
    assert.equal(classifyPiPError({ name: 'NotAllowedError' }).code, 'denied');
    assert.equal(classifyPiPError({ name: 'SecurityError' }).code, 'denied');
    assert.equal(classifyPiPError({ name: 'InvalidStateError' }).code, 'invalid_state');
    assert.equal(classifyPiPError({ name: 'AbortError' }).code, 'aborted');
    assert.equal(classifyPiPError(new Error('raw internal path')).code, 'failed');
    assert.ok(!classifyPiPError(new Error('raw internal path')).message.includes('raw internal'));
  });

  // === PRESENTATION TRANSITIONS ===
  await run('expanded and minimized calls can enter document_pip or video_pip and stay idempotent', () => {
    const call = makeCall();
    const toDoc = transitionCallPresentationMode('expanded', 'enter_document_pip', {
      activeCall: call,
      activeSessionGen: 1,
      expectedCallId: call.callId,
    });
    assert.equal(toDoc.nextMode, 'document_pip');
    assert.equal(toDoc.changed, true);

    const toDocAgain = transitionCallPresentationMode('document_pip', 'enter_document_pip', {
      activeCall: call,
      activeSessionGen: 1,
    });
    assert.equal(toDocAgain.changed, false);
    assert.equal(toDocAgain.reason, 'already_pip');

    const fromMinToVideo = transitionCallPresentationMode('minimized', 'enter_video_pip', {
      activeCall: call,
      activeSessionGen: 1,
    });
    assert.equal(fromMinToVideo.nextMode, 'video_pip');
    assert.equal(fromMinToVideo.changed, true);
  });

  await run('non-live call cannot enter PiP and stale callId is ignored', () => {
    const ringing = makeCall({ status: 'ringing' });
    const rejected = transitionCallPresentationMode('expanded', 'enter_document_pip', {
      activeCall: ringing,
      activeSessionGen: 1,
    });
    assert.equal(rejected.nextMode, 'expanded');
    assert.equal(rejected.reason, 'not_minimizable');

    const live = makeCall({ callId: '999' });
    const stale = transitionCallPresentationMode('expanded', 'enter_document_pip', {
      activeCall: live,
      activeSessionGen: 2,
      expectedCallId: '701',
    });
    assert.equal(stale.ignoredStale, true);
    assert.equal(stale.changed, false);
  });

  await run('resolvePostPiPCloseMode restores previous mode unless explicit maximize requested', () => {
    assert.equal(resolvePostPiPCloseMode('expanded', false), 'expanded');
    assert.equal(resolvePostPiPCloseMode('minimized', false), 'minimized');
    assert.equal(resolvePostPiPCloseMode('minimized', true), 'expanded');
    assert.deepEqual(getDocumentPiPDimensions(true), { width: 360, height: 320 });
    assert.deepEqual(getDocumentPiPDimensions(false), { width: 344, height: 184 });
  });

  // === STYLESHEET PROPAGATION ===
  await run('copyStylesToPiPDocument copies inline rules and falls back to link for cross-origin sheets', () => {
    const appended: Array<{ tag: string; text?: string; href?: string }> = [];
    const sourceDoc = {
      documentElement: {
        className: 'dark',
        getAttribute: () => 'dark',
      },
      styleSheets: [
        { cssRules: [{ cssText: '.foo { color: red; }' }] },
        {
          get cssRules() {
            throw new Error('SecurityError');
          },
          href: 'https://cdn.example.com/app.css',
          type: 'text/css',
        },
      ],
    } as unknown as Document;
    const pipDoc = {
      documentElement: {
        className: '',
        setAttribute: () => {},
      },
      body: { className: '' },
      head: {
        appendChild: (el: { tag: string; textContent?: string; href?: string }) => {
          appended.push({ tag: el.tag, text: el.textContent, href: el.href });
        },
      },
      createElement: (tag: string) => ({ tag, textContent: '', href: '', rel: '', type: '' }),
    } as unknown as Document;

    copyStylesToPiPDocument(sourceDoc, pipDoc);
    assert.equal(appended.length, 2);
    assert.equal(appended[0].tag, 'style');
    assert.ok(appended[0].text?.includes('.foo'));
    assert.equal(appended[1].tag, 'link');
    assert.equal(appended[1].href, 'https://cdn.example.com/app.css');
  });

  // === RACE CONDITIONS & OWNERSHIP ===
  await run('CallPiPOperationGuard blocks duplicate concurrent opens and ignores stale tokens', () => {
    const guard = new CallPiPOperationGuard();
    const first = guard.begin('701', 1);
    assert.ok(first);
    assert.equal(guard.isPending(), true);
    assert.equal(guard.begin('701', 1), null); // duplicate blocked

    assert.equal(guard.isTokenCurrent(first, '701', 1), true);
    assert.equal(guard.isTokenCurrent(first, '702', 1), false); // call switched
    assert.equal(guard.isTokenCurrent(first, '701', 2), false); // session bumped

    guard.markOpened(first);
    assert.equal(guard.isPending(), false);
    assert.equal(guard.isOwnedBy('701', 1), true);
    assert.equal(guard.isOwnedBy('702', 1), false);
    assert.equal(guard.isOwnedBy('701', 2), false);

    guard.clearOwnership();
    assert.equal(guard.isOwnedBy('701', 1), false);
  });

  await run('cancelPending invalidates an in-flight open request cleanly', () => {
    const guard = new CallPiPOperationGuard();
    const tok = guard.begin('701', 3);
    assert.ok(tok);
    guard.cancelPending();
    assert.equal(guard.isTokenCurrent(tok, '701', 3), false);
    assert.equal(guard.isPending(), false);
  });

  await run('safelyCloseDocumentPiPWindow closes open window and ignores already-closed window', () => {
    let closeCount = 0;
    const openWin = { closed: false, close: () => { closeCount += 1; } } as unknown as Window;
    const closedWin = { closed: true, close: () => { closeCount += 1; } } as unknown as Window;
    safelyCloseDocumentPiPWindow(openWin);
    safelyCloseDocumentPiPWindow(closedWin);
    safelyCloseDocumentPiPWindow(null);
    assert.equal(closeCount, 1);
  });

  await run('safelyExitOwnedNativePiP never exits unrelated browser PiP elements', async () => {
    const ownedEl = {} as HTMLVideoElement;
    const otherEl = {} as HTMLVideoElement;
    let exited = 0;

    const unrelatedDoc = {
      pictureInPictureElement: otherEl,
      exitPictureInPicture: async () => { exited += 1; },
    } as unknown as Document;
    assert.equal(await safelyExitOwnedNativePiP(ownedEl, unrelatedDoc), false);
    assert.equal(exited, 0);

    const ownedDoc = {
      pictureInPictureElement: ownedEl,
      exitPictureInPicture: async () => { exited += 1; },
    } as unknown as Document;
    assert.equal(await safelyExitOwnedNativePiP(ownedEl, ownedDoc), true);
    assert.equal(exited, 1);
  });

  // === MEDIA ISOLATION & LIFECYCLE INTEGRATION ===
  await run('DocumentCallPiP uses React portal, zero audio elements, and FloatingCallVideoPreview', () => {
    const filePath = path.resolve(process.cwd(), 'src/components/chat/calling/DocumentCallPiP.tsx');
    const code = fs
      .readFileSync(filePath, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    assert.ok(code.includes('createPortal(content, pipWindow.document.body)'));
    assert.ok(code.includes('<FloatingCallVideoPreview'));
    assert.ok(!code.includes('<audio'));
    assert.ok(!code.includes('getUserMedia('));
    assert.ok(!code.includes('getDisplayMedia('));
  });

  await run('CallModalHost keeps single media owner inert during document_pip and video_pip with muted native host video', () => {
    const hostPath = path.resolve(process.cwd(), 'src/components/chat/calling/CallModalHost.tsx');
    const src = fs.readFileSync(hostPath, 'utf8');
    assert.ok(src.includes('isHiddenInApp = isMinimized || isDocumentPiP || isVideoPiP'));
    assert.ok(src.includes('buildMutedVideoOnlyStream'));
    assert.ok(src.includes('<DocumentCallPiP'));
    assert.ok(src.includes('registerNativePiPVideoElement'));
    assert.ok(src.includes('el.defaultMuted = true;'));
    assert.ok(src.includes('el.muted = true;'));
  });

  console.log(`\nPhase 8B.3 tests completed: ${passed} passed, 0 failed`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
