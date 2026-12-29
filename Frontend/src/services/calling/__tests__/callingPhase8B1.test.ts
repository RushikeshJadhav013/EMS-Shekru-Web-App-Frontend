import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_CALL_PRESENTATION_MODE,
  isCallPresentationMinimizable,
  resolveFloatingCallDisplayInfo,
  transitionCallPresentationMode,
  type CallPresentationMode,
} from '@/services/calling/callPresentationController';
import {
  applySpeakerMuteToMediaElement,
  resolveRemoteMediaMuted,
} from '@/services/calling/speakerAudioControl';
import type { CallSession } from '@/types/calling';

let passed = 0;

function run(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`PASS: [8B.1] ${name}`);
    });
}

function makeCall(overrides: Partial<CallSession> = {}): CallSession {
  return {
    callId: '101',
    backendCallId: 101,
    callerId: '1',
    callerName: 'Darshan Patil',
    startedAt: '2026-12-29T18:00:00+05:30',
    chatId: 'chat_1_2',
    chatName: 'Rahul Patil',
    callMode: 'individual',
    callType: 'audio',
    direction: 'outgoing',
    status: 'connected',
    isRoomConnected: true,
    isTransportConnected: true,
    participants: [
      {
        userId: '1',
        name: 'Darshan Patil',
        isLocal: true,
        isMuted: false,
        isCameraOn: false,
        connectionState: 'connected',
      },
      {
        userId: '2',
        name: 'Rahul Patil',
        avatar: '/uploads/rahul.png',
        isLocal: false,
        isMuted: false,
        isCameraOn: false,
        connectionState: 'connected',
      },
    ],
    ...overrides,
  };
}

async function main() {
  await run('new calls default to expanded presentation mode', () => {
    assert.equal(DEFAULT_CALL_PRESENTATION_MODE, 'expanded');
  });

  await run('active audio call can be minimized and restored', () => {
    const call = makeCall({ callType: 'audio', status: 'connected' });
    assert.equal(isCallPresentationMinimizable(call), true);

    const minRes = transitionCallPresentationMode('expanded', 'minimize', {
      activeCall: call,
      activeSessionGen: 1,
      expectedCallId: call.callId,
    });
    assert.equal(minRes.nextMode, 'minimized');
    assert.equal(minRes.changed, true);
    assert.equal(minRes.ignoredStale, false);

    const restoreRes = transitionCallPresentationMode(minRes.nextMode, 'restore', {
      activeCall: call,
      activeSessionGen: 1,
      expectedCallId: call.callId,
    });
    assert.equal(restoreRes.nextMode, 'expanded');
    assert.equal(restoreRes.changed, true);
  });

  await run('active video call and group call are minimizable', () => {
    assert.equal(isCallPresentationMinimizable(makeCall({ callType: 'video', status: 'connected' })), true);
    assert.equal(isCallPresentationMinimizable(makeCall({ callMode: 'group', callType: 'video', status: 'connecting' })), true);
    assert.equal(isCallPresentationMinimizable(makeCall({ callMode: 'group', callType: 'audio', status: 'reconnecting' })), true);
  });

  await run('non-live and terminal calls are not minimizable and reset to expanded', () => {
    const nonLive: CallSession['status'][] = [
      'idle',
      'requesting_media',
      'ringing',
      'rejected',
      'busy',
      'missed',
      'error',
      'ended',
    ];
    for (const status of nonLive) {
      const call = makeCall({ status });
      assert.equal(isCallPresentationMinimizable(call), false, `status=${status}`);
      const res = transitionCallPresentationMode('minimized', 'minimize', {
        activeCall: call,
        activeSessionGen: 1,
      });
      assert.equal(res.nextMode, 'expanded');
      assert.equal(res.changed, true);
      assert.equal(res.reason, 'not_minimizable');
    }
    assert.equal(isCallPresentationMinimizable(null), false);
  });

  await run('repeated minimize and restore actions are idempotent', () => {
    const call = makeCall();
    const minAgain = transitionCallPresentationMode('minimized', 'minimize', {
      activeCall: call,
      activeSessionGen: 2,
    });
    assert.equal(minAgain.nextMode, 'minimized');
    assert.equal(minAgain.changed, false);
    assert.equal(minAgain.reason, 'already_minimized');

    const restoreAgain = transitionCallPresentationMode('expanded', 'restore', {
      activeCall: call,
      activeSessionGen: 2,
    });
    assert.equal(restoreAgain.nextMode, 'expanded');
    assert.equal(restoreAgain.changed, false);
    assert.equal(restoreAgain.reason, 'already_expanded');
  });

  await run('rapid minimize/restore sequence converges deterministically', () => {
    const call = makeCall();
    let mode: CallPresentationMode = 'expanded';
    const actions: Array<'minimize' | 'restore'> = [
      'minimize', 'minimize', 'restore', 'minimize', 'restore', 'restore', 'minimize',
    ];
    for (const action of actions) {
      mode = transitionCallPresentationMode(mode, action, {
        activeCall: call,
        activeSessionGen: 4,
        expectedCallId: call.callId,
      }).nextMode;
    }
    assert.equal(mode, 'minimized');
  });

  await run('stale callId callback cannot minimize or restore a newer call', () => {
    const newCall = makeCall({ callId: '202', backendCallId: 202 });
    const staleMin = transitionCallPresentationMode('expanded', 'minimize', {
      activeCall: newCall,
      activeSessionGen: 5,
      expectedCallId: '101',
    });
    assert.equal(staleMin.ignoredStale, true);
    assert.equal(staleMin.changed, false);
    assert.equal(staleMin.nextMode, 'expanded');
    assert.equal(staleMin.reason, 'stale_call_id');

    const staleRestore = transitionCallPresentationMode('minimized', 'restore', {
      activeCall: newCall,
      activeSessionGen: 5,
      expectedCallId: '101',
    });
    assert.equal(staleRestore.ignoredStale, true);
    assert.equal(staleRestore.nextMode, 'minimized');
  });

  await run('stale session generation callback is ignored', () => {
    const call = makeCall();
    const res = transitionCallPresentationMode('expanded', 'minimize', {
      activeCall: call,
      activeSessionGen: 9,
      expectedSessionGen: 8,
    });
    assert.equal(res.ignoredStale, true);
    assert.equal(res.changed, false);
    assert.equal(res.reason, 'stale_session_gen');
  });

  await run('reset action always returns expanded for logout, company switch, and new calls', () => {
    const res = transitionCallPresentationMode('minimized', 'reset', {
      activeCall: null,
      activeSessionGen: 10,
    });
    assert.equal(res.nextMode, 'expanded');
    assert.equal(res.changed, true);
    assert.equal(res.reason, 'reset');

    const resAlready = transitionCallPresentationMode('expanded', 'reset', {
      activeCall: null,
      activeSessionGen: 10,
    });
    assert.equal(resAlready.changed, false);
  });

  await run('reconnecting call remains minimizable and preserves minimized display info', () => {
    const call = makeCall({ status: 'reconnecting', isTransportConnected: false });
    assert.equal(isCallPresentationMinimizable(call), true);
    const info = resolveFloatingCallDisplayInfo(call, '02:15', false);
    assert.equal(info.isReconnecting, true);
    assert.equal(info.statusLabel, 'Reconnecting...');
  });

  await run('individual floating display info resolves peer name, initials, avatar, and duration', () => {
    const call = makeCall({ callType: 'video' });
    const info = resolveFloatingCallDisplayInfo(call, '04:32', false);
    assert.equal(info.displayName, 'Rahul Patil');
    assert.equal(info.initials, 'RP');
    assert.equal(info.avatar, '/uploads/rahul.png');
    assert.equal(info.isGroup, false);
    assert.equal(info.isVideo, true);
    assert.equal(info.statusLabel, '04:32');
    assert.equal(info.isScreenSharingActive, false);
    assert.equal(info.screenShareLabel, null);
  });

  await run('group floating display info counts connected vs total participants and omits peer avatar', () => {
    const call = makeCall({
      callMode: 'group',
      callType: 'video',
      chatName: 'Engineering Team',
      participants: [
        { userId: '1', name: 'Me', isLocal: true, isMuted: false, isCameraOn: true, connectionState: 'connected' },
        { userId: '2', name: 'A', isLocal: false, isMuted: false, isCameraOn: true, connectionState: 'connected' },
        { userId: '3', name: 'B', isLocal: false, isMuted: true, isCameraOn: false, connectionState: 'ringing' },
      ],
    });
    const info = resolveFloatingCallDisplayInfo(call, '12:00', false);
    assert.equal(info.displayName, 'Engineering Team');
    assert.equal(info.avatar, undefined);
    assert.equal(info.isGroup, true);
    assert.equal(info.connectedParticipants, 2);
    assert.equal(info.totalParticipants, 3);
  });

  await run('floating display info reflects local and remote screen sharing accurately', () => {
    const call = makeCall({ callType: 'video' });
    const localShare = resolveFloatingCallDisplayInfo(call, '01:05', true);
    assert.equal(localShare.isScreenSharingActive, true);
    assert.equal(localShare.screenShareLabel, 'Sharing screen');

    const remoteShareCall = makeCall({
      callType: 'video',
      remoteScreenPresenterId: '2',
      remoteScreenPresenterName: 'Rahul Patil',
    });
    const remoteShare = resolveFloatingCallDisplayInfo(remoteShareCall, '01:10', false);
    assert.equal(remoteShare.isScreenSharingActive, true);
    assert.equal(remoteShare.screenShareLabel, 'Rahul Patil sharing');

    const stoppedCall = makeCall({ callType: 'video' });
    const stoppedInfo = resolveFloatingCallDisplayInfo(stoppedCall, '01:15', false);
    assert.equal(stoppedInfo.isScreenSharingActive, false);
    assert.equal(stoppedInfo.screenShareLabel, null);
  });

  await run('placeholder peer name falls back to chatName in floating panel', () => {
    const call = makeCall({
      chatName: 'Sneha Joshi',
      participants: [
        { userId: '1', name: 'Me', isLocal: true, isMuted: false, isCameraOn: false, connectionState: 'connected' },
        { userId: '99', name: 'User 99', isLocal: false, isMuted: false, isCameraOn: false, connectionState: 'connected' },
      ],
    });
    const info = resolveFloatingCallDisplayInfo(call, '00:45', false);
    assert.equal(info.displayName, 'Sneha Joshi');
  });

  await run('speaker mute state remains synchronized for remote audio while keeping local preview muted', () => {
    const remoteAudioEl = { muted: false };
    const remoteScreenEl = { muted: false };
    const localVideoEl = { muted: true };

    applySpeakerMuteToMediaElement(remoteAudioEl, false, true);
    applySpeakerMuteToMediaElement(remoteScreenEl, false, true);
    applySpeakerMuteToMediaElement(localVideoEl, true, true);
    assert.equal(remoteAudioEl.muted, true);
    assert.equal(remoteScreenEl.muted, true);
    assert.equal(localVideoEl.muted, true);

    applySpeakerMuteToMediaElement(remoteAudioEl, false, false);
    applySpeakerMuteToMediaElement(remoteScreenEl, false, false);
    applySpeakerMuteToMediaElement(localVideoEl, true, false);
    assert.equal(remoteAudioEl.muted, false);
    assert.equal(remoteScreenEl.muted, false);
    assert.equal(localVideoEl.muted, true);
    assert.equal(resolveRemoteMediaMuted(true, false), true);
  });

  await run('App mounts CallProvider and CallModalHost at persistent app root outside Routes', () => {
    const appPath = path.resolve(process.cwd(), 'src/App.tsx');
    const src = fs.readFileSync(appPath, 'utf8');
    const providerIdx = src.indexOf('<CallProvider>');
    const hostIdx = src.indexOf('<CallModalHost />');
    const routesIdx = src.indexOf('<Routes>');
    assert.ok(providerIdx > -1 && hostIdx > providerIdx && routesIdx > hostIdx);
  });

  await run('CallModalHost keeps single media owner mounted with inert off-screen container when minimized', () => {
    const hostPath = path.resolve(process.cwd(), 'src/components/chat/calling/CallModalHost.tsx');
    const src = fs.readFileSync(hostPath, 'utf8');
    assert.ok(src.includes('data-call-presentation={callPresentationMode}'));
    assert.ok(src.includes('pointer-events-none'));
    assert.ok(src.includes("el.setAttribute('inert', '')"));
    assert.ok(src.includes("el.setAttribute('aria-hidden', 'true')"));
    assert.ok(src.includes('<FloatingCallWindow'));
  });

  await run('CallParticipant memo comparator includes isSpeakerMuted so minimized toggles propagate', () => {
    const participantPath = path.resolve(process.cwd(), 'src/components/chat/calling/CallParticipant.tsx');
    const src = fs.readFileSync(participantPath, 'utf8');
    assert.ok(src.includes('prev.isSpeakerMuted === next.isSpeakerMuted'));
  });

  console.log(`\nPhase 8B.1 tests completed: ${passed} passed, 0 failed`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
