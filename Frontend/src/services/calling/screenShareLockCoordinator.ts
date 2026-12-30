import type { CallScreenShareResponse } from '@/types/calling';
import type { ScreenShareCaptureResult } from '@/services/calling/screenShareService';
import {
  isLiveKitScreenSharePublishDenied,
  normalizeScreenShareError,
} from '@/services/calling/screenShareService';
import { classifyCallHttpError, mapCallErrorMessage } from '@/utils/safeUserError';
import { SCREEN_SHARE_OCCUPIED_MESSAGE } from '@/services/calling/livekitService';

/**
 * Strictly parses a backend-issued monotonic screen-share `lock_generation` snapshot value.
 * Accepts canonical non-negative safe integers (`0`, `1`, `2`, ...) or clean canonical
 * integer strings (`"0"`, `"1"`, `"42"`). Rejects leading zeros (`"001"`), negatives,
 * decimals, NaN, Infinity, unsafe ints, booleans, empty strings, objects, arrays, null,
 * and undefined.
 */
export function parseScreenShareLockGeneration(raw: unknown): number | undefined {
  if (typeof raw === 'number') {
    return Number.isSafeInteger(raw) && raw >= 0 ? raw : undefined;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!/^(0|[1-9]\d*)$/.test(trimmed)) return undefined;
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined;
  }
  return undefined;
}

/**
 * Strictly parses an ACTIVE screen-share acquisition/release `lock_generation`.
 * Per backend contract, initial snapshot generation may be `0`, while every new
 * active acquisition uses a positive integer (`1`, `2`, `3`, ...).
 */
export function parseActiveScreenShareLockGeneration(raw: unknown): number | undefined {
  const parsed = parseScreenShareLockGeneration(raw);
  return parsed !== undefined && parsed >= 1 ? parsed : undefined;
}

export type LockGenerationInspection =
  | { state: 'missing' }
  | { state: 'invalid' }
  | { state: 'valid'; value: number };

/**
 * Distinguishes between a genuinely omitted legacy generation field,
 * a malformed/null generation-bearing field, and a valid canonical integer.
 */
export function inspectScreenShareLockGeneration(
  payload: Record<string, unknown>,
): LockGenerationInspection {
  const hasSnake = Object.prototype.hasOwnProperty.call(payload, 'lock_generation');
  const hasCamel = Object.prototype.hasOwnProperty.call(payload, 'lockGeneration');
  const raw = hasSnake ? payload.lock_generation : hasCamel ? payload.lockGeneration : undefined;
  if ((!hasSnake && !hasCamel) || raw === undefined) {
    return { state: 'missing' };
  }
  const parsed = parseScreenShareLockGeneration(raw);
  return parsed !== undefined ? { state: 'valid', value: parsed } : { state: 'invalid' };
}

export interface ActiveScreenShareOwnership {
  callId: number;
  presenterUserId: number;
  /** Local frontend operation counter. Never send this as backend `?lock_generation=`. */
  lockGeneration: number;
  /** Backend-issued monotonic `lock_generation` for `/screen-share/stop?lock_generation=<int>`. */
  backendLockGeneration?: number;
  stopInFlight: boolean;
  stopSent: boolean;
}

export interface PublishCapturedScreenShareResult {
  active: boolean;
  stream: MediaStream | null;
  displaySurface?: string;
  hasAudio: boolean;
}

export interface StartScreenShareParams {
  callId: number;
  currentUserId: number;
  isSupported: boolean;
  isCallLive: boolean;
  isLocallySharing: boolean;
  isRemoteOccupied: boolean;
  isStale: () => boolean;
  isGenerationSuperseded?: (backendLockGeneration: number) => boolean;
  captureScreen: () => Promise<ScreenShareCaptureResult>;
  stopTracks: (stream: MediaStream | null | undefined) => void;
  acquireBackendLock: (callId: number) => Promise<CallScreenShareResponse>;
  releaseBackendLock: (callId: number, backendLockGeneration?: number) => Promise<unknown>;
  publishCaptured: (capture: ScreenShareCaptureResult) => Promise<PublishCapturedScreenShareResult>;
  unpublishLocalScreen: () => Promise<void>;
}

export type StartScreenShareOutcome =
  | {
      status: 'started';
      lockGeneration: number;
      backendLockGeneration?: number;
      stream: MediaStream | null;
      displaySurface?: string;
      hasAudio: boolean;
    }
  | { status: 'already_active'; lockGeneration?: number; backendLockGeneration?: number }
  | { status: 'in_flight' }
  | { status: 'cancelled' }
  | { status: 'stale' }
  | { status: 'occupied'; errorMessage: string }
  | { status: 'forbidden'; errorMessage: string }
  | { status: 'unavailable'; errorMessage: string }
  | { status: 'failed'; errorMessage: string };

export interface StopScreenShareParams {
  lockGeneration?: number;
  sendStopApi?: boolean;
  isRemoteLockedByOther?: boolean;
  unpublishLocalScreen: () => Promise<void>;
  releaseBackendLock: (callId: number, backendLockGeneration?: number) => Promise<unknown>;
}

export type StopScreenShareOutcome =
  | {
      status: 'stopped';
      apiCalled: boolean;
      warningMessage?: string;
      staleIgnored?: boolean;
      backendLockGeneration?: number;
    }
  | { status: 'already_stopping' }
  | { status: 'ignored_stale' }
  | { status: 'ignored_remote_owner' };

/**
 * Coordinates single-presenter backend lock acquisition with browser-gesture
 * screen capture and LiveKit publication, ensuring:
 * 1. `getDisplayMedia()` runs synchronously under user interaction with unpublished tracks.
 * 2. Backend `POST /screen-share/start` succeeds before LiveKit publishes tracks.
 * 3. Any capture/API/publish failure or stale call cleanly stops tracks & rolls back locks.
 * 4. Stop/cleanup fires `POST /screen-share/stop` at most once per lock generation.
 */
export class ScreenShareLockCoordinator {
  private ownership: ActiveScreenShareOwnership | null = null;
  private startInFlight = false;
  private nextGeneration = 0;

  getOwnership(): ActiveScreenShareOwnership | null {
    return this.ownership ? { ...this.ownership } : null;
  }

  getActiveLockGeneration(): number | undefined {
    return this.ownership?.lockGeneration;
  }

  getActiveBackendLockGeneration(): number | undefined {
    return this.ownership?.backendLockGeneration;
  }

  isLocallyOwningLock(callId?: number): boolean {
    if (!this.ownership) return false;
    if (callId !== undefined && this.ownership.callId !== callId) return false;
    return !this.ownership.stopSent && !this.ownership.stopInFlight;
  }

  isStartInFlight(): boolean {
    return this.startInFlight;
  }

  isStopInFlight(): boolean {
    return Boolean(this.ownership?.stopInFlight);
  }

  reset(): void {
    this.ownership = null;
    this.startInFlight = false;
  }

  async start(params: StartScreenShareParams): Promise<StartScreenShareOutcome> {
    if (this.startInFlight || this.ownership?.stopInFlight) {
      return { status: 'in_flight' };
    }

    if (params.isLocallySharing && this.ownership && !this.ownership.stopSent) {
      return {
        status: 'already_active',
        lockGeneration: this.ownership.lockGeneration,
        backendLockGeneration: this.ownership.backendLockGeneration,
      };
    }

    if (!params.isCallLive || !Number.isFinite(params.callId) || params.callId <= 0) {
      return {
        status: 'unavailable',
        errorMessage: 'Screen sharing is available once the call is connected.',
      };
    }

    if (params.isRemoteOccupied) {
      return {
        status: 'occupied',
        errorMessage: SCREEN_SHARE_OCCUPIED_MESSAGE,
      };
    }

    if (!params.isSupported) {
      return {
        status: 'unavailable',
        errorMessage: 'Screen sharing is not supported on this browser or device.',
      };
    }

    this.startInFlight = true;
    let captured: ScreenShareCaptureResult | null = null;
    let captureEndedEarly = false;
    let earlyEndedCleanup: (() => void) | null = null;

    try {
      // Step 1: Capture display media under synchronous user activation (tracks NOT published yet)
      try {
        captured = await params.captureScreen();
      } catch (captureErr) {
        const normalized = normalizeScreenShareError(captureErr);
        if (normalized.kind === 'cancelled') {
          return { status: 'cancelled' };
        }
        if (normalized.kind === 'not_supported') {
          return { status: 'unavailable', errorMessage: normalized.message };
        }
        return { status: 'failed', errorMessage: normalized.message };
      }

      const primaryVideoTrack = captured.stream?.getVideoTracks?.()[0];
      if (!primaryVideoTrack || primaryVideoTrack.readyState === 'ended') {
        params.stopTracks(captured.stream);
        return {
          status: 'cancelled',
        };
      }

      const onEarlyTrackEnded = () => {
        captureEndedEarly = true;
      };
      if (typeof primaryVideoTrack.addEventListener === 'function') {
        primaryVideoTrack.addEventListener('ended', onEarlyTrackEnded, { once: true });
        earlyEndedCleanup = () => {
          primaryVideoTrack.removeEventListener('ended', onEarlyTrackEnded);
        };
      }

      if (params.isStale() || captureEndedEarly) {
        params.stopTracks(captured.stream);
        return { status: params.isStale() ? 'stale' : 'cancelled' };
      }

      if (params.isRemoteOccupied) {
        params.stopTracks(captured.stream);
        return {
          status: 'occupied',
          errorMessage: SCREEN_SHARE_OCCUPIED_MESSAGE,
        };
      }

      // Step 2: Acquire authoritative backend presenter lock BEFORE publishing to LiveKit
      let lockResponse: CallScreenShareResponse;
      try {
        lockResponse = await params.acquireBackendLock(params.callId);
      } catch (lockErr) {
        params.stopTracks(captured.stream);
        const category = classifyCallHttpError(lockErr);
        const statusCode =
          lockErr && typeof lockErr === 'object' && 'status' in lockErr
            ? Number((lockErr as { status?: unknown }).status)
            : undefined;
        const message = mapCallErrorMessage(lockErr, 'screen_share');

        if (statusCode === 409 || category === 'CONFLICT_UNKNOWN' || category === 'DUPLICATE_OPERATION') {
          return {
            status: 'occupied',
            errorMessage: SCREEN_SHARE_OCCUPIED_MESSAGE,
          };
        }
        if (statusCode === 403 || category === 'UNAUTHORIZED') {
          return {
            status: 'forbidden',
            errorMessage: message,
          };
        }
        if (
          statusCode === 404 ||
          statusCode === 502 ||
          statusCode === 503 ||
          statusCode === 504 ||
          category === 'UNAVAILABLE' ||
          category === 'NETWORK_ERROR'
        ) {
          return {
            status: 'unavailable',
            errorMessage: message,
          };
        }
        return {
          status: 'failed',
          errorMessage: message,
        };
      }

      const lockCallMatches = lockResponse.call_id === params.callId;
      const lockGranted = lockResponse.is_sharing === true;
      const lockOwnerMatches =
        lockResponse.presenter_user_id !== null &&
        lockResponse.presenter_user_id === params.currentUserId;

      if (!lockCallMatches || !lockGranted || !lockOwnerMatches) {
        params.stopTracks(captured.stream);
        return {
          status:
            lockResponse.presenter_user_id && lockResponse.presenter_user_id !== params.currentUserId
              ? 'occupied'
              : 'failed',
          errorMessage:
            lockResponse.presenter_user_id && lockResponse.presenter_user_id !== params.currentUserId
              ? SCREEN_SHARE_OCCUPIED_MESSAGE
              : 'Unable to verify screen sharing presenter lock.',
        };
      }

      if (lockResponse.lock_generation_invalid) {
        params.stopTracks(captured.stream);
        return {
          status: 'failed',
          errorMessage: 'Unable to verify screen sharing presenter lock generation.',
        };
      }

      const rawBackendGen = parseScreenShareLockGeneration(lockResponse.lock_generation);
      if (rawBackendGen === 0) {
        params.stopTracks(captured.stream);
        return {
          status: 'failed',
          errorMessage: 'Unable to verify active screen sharing presenter lock generation.',
        };
      }
      const backendLockGeneration = parseActiveScreenShareLockGeneration(rawBackendGen);

      // If an authoritative socket stop for this exact generation (or higher) already arrived,
      // abort cleanly without publishing obsolete tracks or sending a redundant stop request.
      if (
        backendLockGeneration !== undefined &&
        params.isGenerationSuperseded?.(backendLockGeneration)
      ) {
        params.stopTracks(captured.stream);
        return { status: 'stale' };
      }

      if (params.isStale() || captureEndedEarly || params.isRemoteOccupied) {
        params.stopTracks(captured.stream);
        await params.releaseBackendLock(params.callId, backendLockGeneration).catch(() => { });
        if (params.isRemoteOccupied) {
          return { status: 'occupied', errorMessage: SCREEN_SHARE_OCCUPIED_MESSAGE };
        }
        return { status: params.isStale() ? 'stale' : 'cancelled' };
      }

      // Same-presenter idempotent start returning the exact active backend generation
      if (
        this.ownership &&
        !this.ownership.stopSent &&
        !this.ownership.stopInFlight &&
        this.ownership.callId === params.callId &&
        this.ownership.presenterUserId === params.currentUserId &&
        backendLockGeneration !== undefined &&
        this.ownership.backendLockGeneration === backendLockGeneration
      ) {
        params.stopTracks(captured.stream);
        return {
          status: 'already_active',
          lockGeneration: this.ownership.lockGeneration,
          backendLockGeneration: this.ownership.backendLockGeneration,
        };
      }

      const lockGeneration = ++this.nextGeneration;
      this.ownership = {
        callId: params.callId,
        presenterUserId: params.currentUserId,
        lockGeneration,
        backendLockGeneration,
        stopInFlight: false,
        stopSent: false,
      };

      // Step 3: Publish already-captured tracks to LiveKit room
      let publishResult: PublishCapturedScreenShareResult;
      try {
        publishResult = await params.publishCaptured(captured);
      } catch (pubErr) {
        params.stopTracks(captured.stream);
        await this.rollbackFailedPublish(lockGeneration, params);
        const rawCode =
          pubErr && typeof pubErr === 'object' && 'code' in pubErr
            ? (pubErr as { code?: unknown }).code
            : undefined;
        if (rawCode === 'SCREEN_SHARE_OCCUPIED') {
          return {
            status: 'occupied',
            errorMessage: SCREEN_SHARE_OCCUPIED_MESSAGE,
          };
        }
        if (isLiveKitScreenSharePublishDenied(pubErr)) {
          return {
            status: 'forbidden',
            errorMessage: 'Screen sharing is not permitted for your role or token in this call.',
          };
        }
        return {
          status: 'failed',
          errorMessage: mapCallErrorMessage(pubErr, 'screen_share'),
        };
      }

      const supersededAfterPublish =
        backendLockGeneration !== undefined &&
        Boolean(params.isGenerationSuperseded?.(backendLockGeneration));

      if (supersededAfterPublish) {
        params.stopTracks(captured.stream);
        await params.unpublishLocalScreen().catch(() => { });
        if (this.ownership?.lockGeneration === lockGeneration) {
          this.ownership = null;
        }
        return { status: 'stale' };
      }

      if (params.isStale() || !publishResult.active) {
        params.stopTracks(captured.stream);
        await this.rollbackFailedPublish(lockGeneration, params);
        return params.isStale()
          ? { status: 'stale' }
          : {
              status: 'failed',
              errorMessage: 'Unable to publish screen share to the call room.',
            };
      }

      return {
        status: 'started',
        lockGeneration,
        backendLockGeneration,
        stream: publishResult.stream,
        displaySurface: publishResult.displaySurface ?? captured.displaySurface,
        hasAudio: publishResult.hasAudio,
      };
    } finally {
      earlyEndedCleanup?.();
      this.startInFlight = false;
    }
  }

  private async rollbackFailedPublish(
    lockGeneration: number,
    params: Pick<StartScreenShareParams, 'unpublishLocalScreen' | 'releaseBackendLock'>,
  ): Promise<void> {
    try {
      await params.unpublishLocalScreen();
    } catch {
      // ignore unpublish errors on failed start rollback
    }
    const owned = this.ownership;
    if (!owned || owned.lockGeneration !== lockGeneration || owned.stopSent || owned.stopInFlight) {
      return;
    }
    owned.stopInFlight = true;
    owned.stopSent = true;
    try {
      await params.releaseBackendLock(owned.callId, owned.backendLockGeneration);
    } catch {
      // best-effort lock cleanup after failed publish
    } finally {
      if (this.ownership?.lockGeneration === lockGeneration) {
        this.ownership = null;
      }
    }
  }

  async stop(params: StopScreenShareParams): Promise<StopScreenShareOutcome> {
    const current = this.ownership;

    if (params.lockGeneration !== undefined) {
      if (!current || current.lockGeneration !== params.lockGeneration) {
        return { status: 'ignored_stale' };
      }
    }

    if (!current && params.isRemoteLockedByOther) {
      // Never call backend stop when another participant holds the lock; only ensure local media is stopped
      await params.unpublishLocalScreen().catch(() => { });
      return { status: 'ignored_remote_owner' };
    }

    if (current) {
      if (current.stopInFlight || current.stopSent) {
        await params.unpublishLocalScreen().catch(() => { });
        return { status: 'already_stopping' };
      }
      current.stopInFlight = true;
    }

    const capturedBackendGen = current?.backendLockGeneration;
    let apiCalled = false;
    let staleIgnored = false;
    let warningMessage: string | undefined;

    try {
      await params.unpublishLocalScreen().catch(() => { });

      if (current && params.sendStopApi !== false) {
        current.stopSent = true;
        apiCalled = true;
        try {
          const stopResp = await params.releaseBackendLock(current.callId, capturedBackendGen);
          if (stopResp && typeof stopResp === 'object') {
            const rec = stopResp as Record<string, unknown>;
            if (
              rec.stale_ignored === true ||
              (typeof rec.message === 'string' &&
                /stale\s+screen\s+share\s+stop\s+ignored/i.test(rec.message))
            ) {
              staleIgnored = true;
            }
          }
        } catch (err) {
          warningMessage = mapCallErrorMessage(err, 'screen_share');
        }
      } else if (current) {
        current.stopSent = true;
      }
    } finally {
      if (current && this.ownership?.lockGeneration === current.lockGeneration) {
        this.ownership = null;
      }
    }

    return {
      status: 'stopped',
      apiCalled,
      warningMessage,
      staleIgnored,
      backendLockGeneration: capturedBackendGen,
    };
  }
}
