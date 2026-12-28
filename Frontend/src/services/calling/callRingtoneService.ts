import { areAppNotificationsEnabled } from '@/utils/desktopNotifications';
import { logCallDiagnostic } from './callDiagnostics';

export const INCOMING_CALL_RINGTONE_URL = '/assets/audio/modern-phone-ring.mp3';

type AutoplayListener = (blocked: boolean) => void;
export type RingtoneRetryOwnershipGuard = (callId: string) => Promise<boolean> | boolean;

/**
 * Singleton audio controller for incoming Audio and Video call ringtones.
 * Plays `/assets/audio/modern-phone-ring.mp3` in a loop while an incoming call
 * is active, prepares audio readiness on user interaction, respects notification
 * preferences, prevents duplicate playback for the same callId, recovers gracefully
 * from browser autoplay blocks on next user interaction, and stops immediately
 * on accept, reject, cancel, miss, end, logout, or unmount.
 */
class CallRingtoneService {
  private audio: HTMLAudioElement | null = null;
  private audioContext: AudioContext | null = null;
  private activeCallId: string | null = null;
  private isRinging = false;
  private autoplayBlocked = false;
  private autoplayListeners = new Set<AutoplayListener>();
  private unlockAttached = false;
  private primerAttached = false;
  private suppressedCallIds = new Set<string>();
  private retryOwnershipGuard: RingtoneRetryOwnershipGuard | null = null;
  private retryInFlight = false;

  private ensureAudio(): HTMLAudioElement | null {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') {
      return null;
    }
    if (!this.audio) {
      const el = new Audio(INCOMING_CALL_RINGTONE_URL);
      el.loop = true;
      el.preload = 'auto';
      this.audio = el;
    }
    return this.audio;
  }

  private setAutoplayBlocked(blocked: boolean): void {
    if (this.autoplayBlocked === blocked) return;
    this.autoplayBlocked = blocked;
    this.autoplayListeners.forEach((cb) => cb(blocked));
  }

  private resumeSuspendedAudioContext(): void {
    if (typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ||
      (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    try {
      if (!this.audioContext) {
        this.audioContext = new AudioCtx();
      }
      if (this.audioContext.state === 'suspended') {
        void this.audioContext.resume().catch(() => { });
      }
    } catch {
      // Ignore AudioContext restriction errors
    }
  }

  private handleInteractionPrimer = (): void => {
    this.resumeSuspendedAudioContext();
    const audio = this.ensureAudio();
    if (audio && audio.readyState === 0) {
      try {
        audio.load();
      } catch {
        // Ignore preload error
      }
    }
    this.detachPrimerListeners();
  };

  /**
   * Attaches a passive once-per-session listener on user gestures to prepare audio playback
   * without playing any sound or bypassing browser permission policies.
   */
  attachInteractionPrimer(): void {
    if (typeof window === 'undefined' || this.primerAttached) return;
    this.primerAttached = true;
    window.addEventListener('pointerdown', this.handleInteractionPrimer, { capture: true, passive: true });
    window.addEventListener('keydown', this.handleInteractionPrimer, { capture: true, passive: true });
  }

  private detachPrimerListeners(): void {
    if (typeof window === 'undefined' || !this.primerAttached) return;
    this.primerAttached = false;
    window.removeEventListener('pointerdown', this.handleInteractionPrimer, { capture: true });
    window.removeEventListener('keydown', this.handleInteractionPrimer, { capture: true });
  }

  private handleUnlockInteraction = (): void => {
    void this.attemptOwnedUnlockPlayback();
  };

  setRetryOwnershipGuard(guard: RingtoneRetryOwnershipGuard | null): () => void {
    this.retryOwnershipGuard = guard;
    return () => {
      if (this.retryOwnershipGuard === guard) {
        this.retryOwnershipGuard = null;
      }
    };
  }

  private async attemptOwnedUnlockPlayback(): Promise<boolean> {
    if (
      this.retryInFlight ||
      !areAppNotificationsEnabled() ||
      !this.isRinging ||
      !this.audio ||
      !this.activeCallId ||
      this.suppressedCallIds.has(this.activeCallId)
    ) {
      if (!this.isRinging || !this.audio) {
        this.detachUnlockListeners();
      }
      return false;
    }

    const targetCallId = this.activeCallId;
    const targetAudio = this.audio;
    this.retryInFlight = true;

    try {
      // Preserve synchronous user gesture activation for AudioContext before async ownership check
      this.resumeSuspendedAudioContext();

      if (this.retryOwnershipGuard) {
        let allowed = false;
        try {
          allowed = Boolean(await this.retryOwnershipGuard(targetCallId));
        } catch {
          allowed = false;
        }
        if (
          !allowed ||
          !areAppNotificationsEnabled() ||
          !this.isRinging ||
          this.activeCallId !== targetCallId ||
          this.suppressedCallIds.has(targetCallId)
        ) {
          // Non-owner or stale call: stop local blocked prompt cleanly without touching valid owner
          this.stop(targetCallId);
          return false;
        }
      }

      await targetAudio.play();
      if (
        !this.isRinging ||
        this.activeCallId !== targetCallId ||
        this.suppressedCallIds.has(targetCallId)
      ) {
        targetAudio.pause();
        targetAudio.currentTime = 0;
        return false;
      }
      this.setAutoplayBlocked(false);
      this.detachUnlockListeners();
      return true;
    } catch {
      // Still blocked waiting for an eligible gesture
      return false;
    } finally {
      this.retryInFlight = false;
    }
  }

  private attachUnlockListeners(): void {
    if (typeof window === 'undefined' || this.unlockAttached) return;
    this.unlockAttached = true;
    window.addEventListener('pointerdown', this.handleUnlockInteraction, { capture: true, passive: true });
    window.addEventListener('keydown', this.handleUnlockInteraction, { capture: true, passive: true });
    window.addEventListener('touchstart', this.handleUnlockInteraction, { capture: true, passive: true });
  }

  private detachUnlockListeners(): void {
    if (typeof window === 'undefined' || !this.unlockAttached) return;
    this.unlockAttached = false;
    window.removeEventListener('pointerdown', this.handleUnlockInteraction, { capture: true });
    window.removeEventListener('keydown', this.handleUnlockInteraction, { capture: true });
    window.removeEventListener('touchstart', this.handleUnlockInteraction, { capture: true });
  }

  start(callId: string): void {
    if (!callId) return;

    // Never re-ring a call that already stopped or was dismissed
    if (this.suppressedCallIds.has(callId)) {
      return;
    }

    // Respect user notification preferences while preserving visual IncomingCallModal
    if (!areAppNotificationsEnabled()) {
      this.activeCallId = callId;
      this.isRinging = false;
      this.setAutoplayBlocked(false);
      return;
    }

    // Prevent duplicate playback for the same incoming call
    if (this.isRinging && this.activeCallId === callId) {
      return;
    }

    const audio = this.ensureAudio();
    if (!audio) return;

    if (this.isRinging && this.activeCallId !== callId) {
      this.stop();
    }

    this.resumeSuspendedAudioContext();
    this.activeCallId = callId;
    this.isRinging = true;
    audio.loop = true;
    audio.currentTime = 0;

    const playPromise = audio.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise
        .then(() => {
          // Guard in case stop() happened while play() promise was pending
          if (!this.isRinging || this.activeCallId !== callId) {
            audio.pause();
            audio.currentTime = 0;
            return;
          }
          this.setAutoplayBlocked(false);
          this.detachUnlockListeners();
        })
        .catch(() => {
          if (!this.isRinging || this.activeCallId !== callId) return;
          logCallDiagnostic({
            callId,
            side: 'receiver',
            event: 'Ringtone playback blocked',
          });
          this.setAutoplayBlocked(true);
          this.attachUnlockListeners();
        });
    }
  }

  stop(callId?: string, markTerminal: boolean = false): void {
    if (callId && markTerminal) {
      this.suppressedCallIds.add(callId);
      if (this.suppressedCallIds.size > 60) {
        const oldest = this.suppressedCallIds.values().next().value;
        if (oldest) this.suppressedCallIds.delete(oldest);
      }
    }

    if (callId && this.activeCallId && this.activeCallId !== callId) {
      return;
    }

    this.isRinging = false;
    this.activeCallId = null;
    this.setAutoplayBlocked(false);
    this.detachUnlockListeners();

    if (this.audio) {
      try {
        this.audio.pause();
        this.audio.currentTime = 0;
      } catch {
        // Ignore audio element reset errors
      }
    }
  }

  clearSuppressedHistory(): void {
    this.suppressedCallIds.clear();
  }

  retryPlay(): Promise<boolean> {
    return this.attemptOwnedUnlockPlayback();
  }

  isRingingActive(): boolean {
    return this.isRinging;
  }

  subscribeAutoplayBlocked(listener: AutoplayListener): () => void {
    this.autoplayListeners.add(listener);
    listener(this.autoplayBlocked);
    return () => {
      this.autoplayListeners.delete(listener);
    };
  }
}

export const callRingtoneService = new CallRingtoneService();
