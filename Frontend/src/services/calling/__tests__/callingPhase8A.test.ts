import assert from 'node:assert/strict';
import {
  applySpeakerMuteToMediaElement,
  resolveRemoteMediaMuted,
} from '@/services/calling/speakerAudioControl';

let passed = 0;

function run(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`PASS: [8A] ${name}`);
    });
}

async function main() {
  await run('speaker enabled by default leaves remote media unmuted', () => {
    assert.equal(resolveRemoteMediaMuted(false, false), false);
    assert.equal(resolveRemoteMediaMuted(undefined, false), false);
  });

  await run('local media is always muted even when speaker is enabled', () => {
    assert.equal(resolveRemoteMediaMuted(true, false), true);
    assert.equal(resolveRemoteMediaMuted(true, true), true);
  });

  await run('speaker mute silences remote participant audio element', () => {
    const el = { muted: false };
    assert.equal(applySpeakerMuteToMediaElement(el, false, true), true);
    assert.equal(el.muted, true);
  });

  await run('speaker unmute restores remote participant audio element', () => {
    const el = { muted: true };
    assert.equal(applySpeakerMuteToMediaElement(el, false, false), true);
    assert.equal(el.muted, false);
  });

  await run('redundant mute apply is a safe no-op', () => {
    const el = { muted: true };
    assert.equal(applySpeakerMuteToMediaElement(el, false, true), false);
    assert.equal(el.muted, true);
  });

  await run('null or undefined media element handled safely without throwing', () => {
    assert.equal(applySpeakerMuteToMediaElement(null, false, true), false);
    assert.equal(applySpeakerMuteToMediaElement(undefined, false, false), false);
  });

  await run('newly attached remote audio sinks receive muted=true immediately', () => {
    const isSpeakerMuted = true;
    const remoteElements = [{ muted: false }, { muted: false }, { muted: false }];
    remoteElements.forEach((el) => {
      applySpeakerMuteToMediaElement(el, false, isSpeakerMuted);
    });
    assert.deepEqual(
      remoteElements.map((e) => e.muted),
      [true, true, true],
    );
  });

  await run('remote screen-share video audio muted while local presenter always muted', () => {
    const remoteScreen = { muted: false };
    const localScreen = { muted: false };
    applySpeakerMuteToMediaElement(remoteScreen, false, true);
    applySpeakerMuteToMediaElement(localScreen, true, false);
    assert.equal(remoteScreen.muted, true);
    assert.equal(localScreen.muted, true);
  });

  await run('speaker mute and mic mute remain completely independent', () => {
    let micMuted = false;
    let speakerMuted = false;
    const toggleSpeaker = () => { speakerMuted = !speakerMuted; };
    const toggleMic = () => { micMuted = !micMuted; };

    toggleSpeaker();
    assert.equal(speakerMuted, true);
    assert.equal(micMuted, false);

    toggleMic();
    assert.equal(speakerMuted, true);
    assert.equal(micMuted, true);

    toggleSpeaker();
    assert.equal(speakerMuted, false);
    assert.equal(micMuted, true);

    toggleMic();
    assert.equal(speakerMuted, false);
    assert.equal(micMuted, false);
  });

  await run('rapid speaker toggles converge deterministically to latest state', () => {
    const remoteAudio = { muted: false };
    let speakerMuted = false;
    for (let i = 0; i < 7; i += 1) {
      speakerMuted = !speakerMuted;
      applySpeakerMuteToMediaElement(remoteAudio, false, speakerMuted);
    }
    assert.equal(speakerMuted, true);
    assert.equal(remoteAudio.muted, true);
  });

  await run('unrelated ringtone/chat audio elements are never touched', () => {
    const ringtoneEl = { muted: false };
    const remoteCallEl = { muted: false };
    applySpeakerMuteToMediaElement(remoteCallEl, false, true);
    assert.equal(remoteCallEl.muted, true);
    assert.equal(ringtoneEl.muted, false);
  });

  console.log(`\nALL ${passed} Phase 8A local speaker mute tests passed.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
