import { extractNumericUserIdFromIdentity } from './participantResolution';
import { logCallDiagnostic } from './callDiagnostics';

export const CALL_COORDINATOR_CHANNEL_NAME = 'staffly-call-coordination-v1';
export const CALL_LOCK_PREFIX = 'staffly_call_owner:';
export const CALL_RINGTONE_LOCK_PREFIX = 'staffly_call_ringtone:';
export const CALL_OWNER_STORAGE_PREFIX = 'staffly_call_owner_rec:';
export const CALL_RINGTONE_STORAGE_PREFIX = 'staffly_call_ringtone_rec:';
export const CALL_BC_FALLBACK_KEY = 'staffly_call_bc_fallback';
export const CALL_DESKTOP_NOTIF_PREFIX = 'staffly_call_notif_claim:';
export const CALL_DESKTOP_NOTIF_CLAIMS_KEY = 'staffly_call_notif_claims_v1';
export const MAX_DESKTOP_NOTIF_CLAIMS = 60;
export const CALL_REFRESH_CANDIDATE_KEY = 'staffly_call_refresh_candidate';

export const DEFAULT_OWNER_LEASE_TTL_MS = 45_000;
export const DEFAULT_OWNER_HEARTBEAT_MS = 15_000;
export const DEFAULT_HIDDEN_RINGTONE_DELAY_MS = 60;

export type CrossTabCallMessageType =
  | 'OWNER_ACQUIRED'
  | 'OWNER_RELEASED'
  | 'OWNER_QUERY'
  | 'OWNER_RESPONSE'
  | 'CALL_STARTING'
  | 'CALL_RINGING'
  | 'CALL_ACCEPTED'
  | 'CALL_CONNECTED'
  | 'CALL_RECONNECTING'
  | 'CALL_LEFT'
  | 'CALL_ENDED'
  | 'CALL_REJECTED'
  | 'RINGTONE_CLAIMED'
  | 'RINGTONE_STOPPED'
  | 'CALL_HISTORY_UPDATED'
  | 'SESSION_CHANGED'
  | 'LOGOUT_STARTED';

const ALLOWED_MESSAGE_TYPES = new Set<CrossTabCallMessageType>([
  'OWNER_ACQUIRED',
  'OWNER_RELEASED',
  'OWNER_QUERY',
  'OWNER_RESPONSE',
  'CALL_STARTING',
  'CALL_RINGING',
  'CALL_ACCEPTED',
  'CALL_CONNECTED',
  'CALL_RECONNECTING',
  'CALL_LEFT',
  'CALL_ENDED',
  'CALL_REJECTED',
  'RINGTONE_CLAIMED',
  'RINGTONE_STOPPED',
  'CALL_HISTORY_UPDATED',
  'SESSION_CHANGED',
  'LOGOUT_STARTED',
]);

export interface CallOwnershipScope {
  userId: string;
  normalizedUserId: string;
  companySlug: string;
  companyId: string;
  branchId: string;
  companyIdentity: string;
  ownershipKey: string;
  effectiveScopeKey: string;
}

export interface CallOwnershipRecord {
  ownerDocId: string;
  ownershipKey: string;
  effectiveScopeKey: string;
  generation: number;
  callId: string;
  backendCallId?: number;
  state: 'starting' | 'ringing' | 'connecting' | 'connected' | 'reconnecting' | 'error';
  hasWebLock: boolean;
  acquiredAt: number;
  lastHeartbeatAt: number;
  leaseExpiresAt: number;
}

export interface RingtoneClaimRecord {
  ownerDocId: string;
  ownershipKey: string;
  callId: string;
  backendCallId?: number;
  generation: number;
  claimedAt: number;
  leaseExpiresAt: number;
  isVisible: boolean;
}

export interface CrossTabCallMessage {
  type: CrossTabCallMessageType;
  senderDocId: string;
  ownershipKey: string;
  effectiveScopeKey: string;
  generation: number;
  seq: number;
  timestamp: number;
  callId?: string;
  backendCallId?: number;
  reason?: string;
  hasWebLock?: boolean;
  deletedCallIds?: number[];
  clearedAll?: boolean;
}

export interface AcquireOwnershipResult {
  acquired: boolean;
  ownership: CallOwnershipRecord | null;
  remoteOwner: CallOwnershipRecord | null;
  reason:
    | 'acquired'
    | 'reused_owner'
    | 'owned_by_other_tab'
    | 'already_owner_other_call'
    | 'uninitialized'
    | 'scope_changed'
    | 'lock_error';
  reconciledStaleLock?: boolean;
}

export interface CallOwnershipChangeEvent {
  reason:
    | 'initialized'
    | 'acquired'
    | 'updated'
    | 'released'
    | 'ownership_lost'
    | 'remote_acquired'
    | 'remote_released'
    | 'disposed';
  localOwnership: CallOwnershipRecord | null;
  remoteOwner: CallOwnershipRecord | null;
}

export interface RefreshCallRecoveryCandidate {
  callId: string;
  backendCallId: number;
  chatId: string;
  chatName: string;
  callType: 'audio' | 'video';
  callMode: 'individual' | 'group';
  direction: 'incoming' | 'outgoing';
  isAccepted: boolean;
  callerId: string;
  callerName: string;
  callerAvatar?: string;
  startedAt: string;
  connectedAt?: string;
  ownershipKey: string;
  effectiveScopeKey: string;
  docId: string;
  savedAt: number;
}

export interface WebLockHandleLike {
  name?: string;
}

export interface WebLockManagerLike {
  request: (
    name: string,
    options: { mode: 'exclusive'; ifAvailable?: boolean },
    callback: (lock: WebLockHandleLike | null) => Promise<void> | void,
  ) => Promise<void>;
}

export interface BroadcastChannelLike {
  postMessage: (message: unknown) => void;
  close: () => void;
  onmessage: ((event: MessageEvent) => void) | null;
  addEventListener?: (type: 'message', listener: (event: MessageEvent) => void) => void;
  removeEventListener?: (type: 'message', listener: (event: MessageEvent) => void) => void;
}

export interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
  length?: number;
  key?: (index: number) => string | null;
}

export interface CallTabLockDeps {
  locks?: WebLockManagerLike | null;
  createBroadcastChannel?: ((name: string) => BroadcastChannelLike | null) | null;
  storage?: StorageLike | null;
  sessionStorage?: StorageLike | null;
  windowTarget?: Pick<Window, 'addEventListener' | 'removeEventListener'> | null;
  getVisibilityState?: () => DocumentVisibilityState;
  hasFocus?: () => boolean;
  now?: () => number;
  leaseTtlMs?: number;
  heartbeatIntervalMs?: number;
  hiddenRingtoneDelayMs?: number;
}

export function buildCallOwnershipScope(params: {
  userId?: string | number | null;
  companySlug?: string | null;
  companyId?: string | number | null;
  branchId?: string | number | null;
}): CallOwnershipScope | null {
  const rawUserId =
    params.userId !== undefined && params.userId !== null ? String(params.userId).trim() : '';
  if (!rawUserId) return null;

  const normalizedUserId = extractNumericUserIdFromIdentity(rawUserId) || rawUserId;
  const companySlug = (params.companySlug || '').trim() || 'c-none';
  const companyId =
    params.companyId !== undefined &&
    params.companyId !== null &&
    String(params.companyId).trim() !== ''
      ? String(params.companyId).trim()
      : 'c-none';
  const branchId =
    params.branchId !== undefined &&
    params.branchId !== null &&
    String(params.branchId).trim() !== ''
      ? String(params.branchId).trim()
      : 'b-none';

  const companyIdentity = `${companySlug}:${companyId}`;
  return {
    userId: rawUserId,
    normalizedUserId,
    companySlug,
    companyId,
    branchId,
    companyIdentity,
    ownershipKey: `${companyIdentity}:u-${normalizedUserId}`,
    effectiveScopeKey: `${companySlug}:${companyId}:${branchId}`,
  };
}

function generateCollisionResistantDocId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `doc-${crypto.randomUUID()}`;
    }
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      return `doc-${hex}`;
    }
  } catch {
    // Fall back safely
  }
  return `doc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}-${Math.random().toString(36).slice(2, 10)}`;
}

function isRecordObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function parseOwnershipRecord(raw: string | null): CallOwnershipRecord | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecordObject(parsed)) return null;
    if (
      typeof parsed.ownerDocId !== 'string' ||
      !parsed.ownerDocId ||
      typeof parsed.ownershipKey !== 'string' ||
      !parsed.ownershipKey ||
      typeof parsed.effectiveScopeKey !== 'string' ||
      typeof parsed.generation !== 'number' ||
      !Number.isFinite(parsed.generation) ||
      typeof parsed.callId !== 'string' ||
      !parsed.callId ||
      typeof parsed.acquiredAt !== 'number' ||
      !Number.isFinite(parsed.acquiredAt) ||
      typeof parsed.lastHeartbeatAt !== 'number' ||
      !Number.isFinite(parsed.lastHeartbeatAt) ||
      typeof parsed.leaseExpiresAt !== 'number' ||
      !Number.isFinite(parsed.leaseExpiresAt)
    ) {
      return null;
    }
    const validState =
      parsed.state === 'starting' ||
      parsed.state === 'ringing' ||
      parsed.state === 'connecting' ||
      parsed.state === 'connected' ||
      parsed.state === 'reconnecting' ||
      parsed.state === 'error'
        ? parsed.state
        : 'starting';
    const backendCallId =
      typeof parsed.backendCallId === 'number' && Number.isFinite(parsed.backendCallId)
        ? parsed.backendCallId
        : undefined;
    return {
      ownerDocId: parsed.ownerDocId,
      ownershipKey: parsed.ownershipKey,
      effectiveScopeKey: parsed.effectiveScopeKey,
      generation: parsed.generation,
      callId: parsed.callId,
      backendCallId,
      state: validState,
      hasWebLock: Boolean(parsed.hasWebLock),
      acquiredAt: parsed.acquiredAt,
      lastHeartbeatAt: parsed.lastHeartbeatAt,
      leaseExpiresAt: parsed.leaseExpiresAt,
    };
  } catch {
    return null;
  }
}

function parseRingtoneClaimRecord(raw: string | null): RingtoneClaimRecord | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecordObject(parsed)) return null;
    if (
      typeof parsed.ownerDocId !== 'string' ||
      !parsed.ownerDocId ||
      typeof parsed.ownershipKey !== 'string' ||
      !parsed.ownershipKey ||
      typeof parsed.callId !== 'string' ||
      !parsed.callId ||
      typeof parsed.generation !== 'number' ||
      !Number.isFinite(parsed.generation) ||
      typeof parsed.claimedAt !== 'number' ||
      typeof parsed.leaseExpiresAt !== 'number'
    ) {
      return null;
    }
    const backendCallId =
      typeof parsed.backendCallId === 'number' && Number.isFinite(parsed.backendCallId)
        ? parsed.backendCallId
        : undefined;
    return {
      ownerDocId: parsed.ownerDocId,
      ownershipKey: parsed.ownershipKey,
      callId: parsed.callId,
      backendCallId,
      generation: parsed.generation,
      claimedAt: parsed.claimedAt,
      leaseExpiresAt: parsed.leaseExpiresAt,
      isVisible: Boolean(parsed.isVisible),
    };
  } catch {
    return null;
  }
}

export function validateCrossTabMessage(raw: unknown): CrossTabCallMessage | null {
  if (!isRecordObject(raw)) return null;
  if (
    typeof raw.type !== 'string' ||
    !ALLOWED_MESSAGE_TYPES.has(raw.type as CrossTabCallMessageType)
  ) {
    return null;
  }
  if (
    typeof raw.senderDocId !== 'string' ||
    !raw.senderDocId.trim() ||
    typeof raw.ownershipKey !== 'string' ||
    !raw.ownershipKey.trim() ||
    typeof raw.effectiveScopeKey !== 'string' ||
    typeof raw.generation !== 'number' ||
    !Number.isFinite(raw.generation) ||
    raw.generation < 0 ||
    typeof raw.seq !== 'number' ||
    !Number.isFinite(raw.seq) ||
    raw.seq < 0 ||
    typeof raw.timestamp !== 'number' ||
    !Number.isFinite(raw.timestamp)
  ) {
    return null;
  }

  return {
    type: raw.type as CrossTabCallMessageType,
    senderDocId: raw.senderDocId,
    ownershipKey: raw.ownershipKey,
    effectiveScopeKey: raw.effectiveScopeKey,
    generation: raw.generation,
    seq: raw.seq,
    timestamp: raw.timestamp,
    callId: typeof raw.callId === 'string' ? raw.callId : undefined,
    backendCallId:
      typeof raw.backendCallId === 'number' && Number.isFinite(raw.backendCallId)
        ? raw.backendCallId
        : undefined,
    reason: typeof raw.reason === 'string' ? raw.reason.slice(0, 120) : undefined,
    hasWebLock: typeof raw.hasWebLock === 'boolean' ? raw.hasWebLock : undefined,
    deletedCallIds: Array.isArray(raw.deletedCallIds)
      ? raw.deletedCallIds
          .filter((id): id is number => typeof id === 'number' && Number.isInteger(id) && id > 0)
          .slice(0, 200)
      : undefined,
    clearedAll: typeof raw.clearedAll === 'boolean' ? raw.clearedAll : undefined,
  };
}

interface HeldWebLock {
  lockName: string;
  ownershipKey: string;
  generation: number;
  released: boolean;
  releaseResolve: () => void;
}

export class CallTabLockManager {
  readonly documentId: string;
  private deps: CallTabLockDeps;
  private currentScope: CallOwnershipScope | null = null;
  private currentOwnership: CallOwnershipRecord | null = null;
  private remoteOwners = new Map<string, CallOwnershipRecord>();
  private ringtoneClaims = new Map<string, RingtoneClaimRecord>();
  private highestGenerationByPeerKey = new Map<string, number>();
  private heldLock: HeldWebLock | null = null;
  private generationCounter = 0;
  private ringtoneGenerationCounter = 0;
  private messageSeq = 0;
  private acquirePromise: Promise<AcquireOwnershipResult> | null = null;
  private channel: BroadcastChannelLike | null = null;
  private channelMessageHandler: ((event: MessageEvent) => void) | null = null;
  private storageHandler: ((event: StorageEvent) => void) | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private seenMessageKeys = new Map<string, number>();
  private ownershipListeners = new Set<(event: CallOwnershipChangeEvent) => void>();
  private messageListeners = new Set<(msg: CrossTabCallMessage) => void>();
  private disposed = false;

  constructor(deps: CallTabLockDeps = {}) {
    this.documentId = generateCollisionResistantDocId();
    this.deps = deps;
  }

  private now(): number {
    return this.deps.now ? this.deps.now() : Date.now();
  }

  private get leaseTtlMs(): number {
    return this.deps.leaseTtlMs ?? DEFAULT_OWNER_LEASE_TTL_MS;
  }

  private get heartbeatIntervalMs(): number {
    return this.deps.heartbeatIntervalMs ?? DEFAULT_OWNER_HEARTBEAT_MS;
  }

  getHiddenRingtoneDelayMs(): number {
    return this.deps.hiddenRingtoneDelayMs ?? DEFAULT_HIDDEN_RINGTONE_DELAY_MS;
  }

  private getLocksApi(): WebLockManagerLike | null {
    if (this.deps.locks !== undefined) {
      return this.deps.locks;
    }
    if (typeof navigator !== 'undefined' && navigator.locks && typeof navigator.locks.request === 'function') {
      return navigator.locks as unknown as WebLockManagerLike;
    }
    return null;
  }

  private getStorage(): StorageLike | null {
    if (this.deps.storage !== undefined) {
      return this.deps.storage;
    }
    if (typeof window === 'undefined') return null;
    try {
      return window.localStorage || null;
    } catch {
      return null;
    }
  }

  private getSessionStorage(): StorageLike | null {
    if (this.deps.sessionStorage !== undefined) {
      return this.deps.sessionStorage;
    }
    if (typeof window === 'undefined') return null;
    try {
      return window.sessionStorage || null;
    } catch {
      return null;
    }
  }

  private getWindowTarget(): Pick<Window, 'addEventListener' | 'removeEventListener'> | null {
    if (this.deps.windowTarget !== undefined) {
      return this.deps.windowTarget;
    }
    if (typeof window === 'undefined') return null;
    return window;
  }

  isDocumentVisible(): boolean {
    if (this.deps.getVisibilityState) {
      return this.deps.getVisibilityState() === 'visible';
    }
    if (typeof document === 'undefined') return true;
    return document.visibilityState === 'visible';
  }

  isDocumentFocused(): boolean {
    if (this.deps.hasFocus) {
      return this.deps.hasFocus();
    }
    if (typeof document === 'undefined' || typeof document.hasFocus !== 'function') return true;
    return document.hasFocus();
  }

  getCapabilities(): { webLocks: boolean; broadcastChannel: boolean; storage: boolean } {
    return {
      webLocks: Boolean(this.getLocksApi()),
      broadcastChannel:
        this.deps.createBroadcastChannel !== undefined
          ? Boolean(this.deps.createBroadcastChannel)
          : typeof BroadcastChannel !== 'undefined',
      storage: this.safeStorageGet('__probe__') !== undefined,
    };
  }

  private safeStorageGet(key: string): string | null | undefined {
    const store = this.getStorage();
    if (!store) return undefined;
    try {
      return store.getItem(key);
    } catch {
      return undefined;
    }
  }

  private safeStorageSet(key: string, value: string): boolean {
    const store = this.getStorage();
    if (!store) return false;
    try {
      store.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  }

  private safeStorageRemove(key: string): boolean {
    const store = this.getStorage();
    if (!store) return false;
    try {
      store.removeItem(key);
      return true;
    } catch {
      return false;
    }
  }

  private ensureChannelAndListeners(): void {
    if (this.disposed) return;

    if (!this.channel) {
      try {
        if (this.deps.createBroadcastChannel !== undefined) {
          this.channel = this.deps.createBroadcastChannel
            ? this.deps.createBroadcastChannel(CALL_COORDINATOR_CHANNEL_NAME)
            : null;
        } else if (typeof BroadcastChannel !== 'undefined') {
          this.channel = new BroadcastChannel(CALL_COORDINATOR_CHANNEL_NAME);
        }
      } catch {
        this.channel = null;
      }

      if (this.channel) {
        this.channelMessageHandler = (event: MessageEvent) => {
          this.handleIncomingRawMessage(event.data);
        };
        if (typeof this.channel.addEventListener === 'function') {
          this.channel.addEventListener('message', this.channelMessageHandler);
        } else {
          this.channel.onmessage = this.channelMessageHandler;
        }
      }
    }

    if (!this.storageHandler) {
      const target = this.getWindowTarget();
      if (target) {
        this.storageHandler = (event: StorageEvent) => {
          this.handleStorageEvent(event);
        };
        target.addEventListener('storage', this.storageHandler as EventListener);
      }
    }
  }

  initialize(params: {
    userId?: string | number | null;
    companySlug?: string | null;
    companyId?: string | number | null;
    branchId?: string | number | null;
  }): CallOwnershipScope | null {
    this.disposed = false;
    const nextScope = buildCallOwnershipScope(params);

    if (!nextScope) {
      if (this.currentOwnership) {
        void this.releaseOwnership({ reason: 'scope_cleared' });
      }
      this.currentScope = null;
      return null;
    }

    const prevScope = this.currentScope;
    const ownershipIdentityChanged =
      Boolean(prevScope) && prevScope?.ownershipKey !== nextScope.ownershipKey;

    if (ownershipIdentityChanged && this.currentOwnership) {
      // Never release ownership belonging to a different user or company improperly:
      // release only OUR previous document lock under previous scope.
      void this.releaseOwnership({
        ownershipKey: prevScope!.ownershipKey,
        generation: this.currentOwnership.generation,
        reason: 'company_or_user_changed',
      });
    }

    this.currentScope = nextScope;
    this.ensureChannelAndListeners();

    if (!ownershipIdentityChanged && this.currentOwnership) {
      // Branch switch within the same company updates metadata while keeping ownership intact
      this.currentOwnership = {
        ...this.currentOwnership,
        effectiveScopeKey: nextScope.effectiveScopeKey,
        lastHeartbeatAt: this.now(),
        leaseExpiresAt: this.now() + this.leaseTtlMs,
      };
      this.writeFallbackOwnerRecord(this.currentOwnership);
    }

    this.hydrateRemoteOwnerFromStorage(nextScope.ownershipKey);
    this.pruneExpiredLegacyNotificationClaims();
    this.postCrossTabMessage('OWNER_QUERY', { reason: 'initialize' });
    this.emitOwnershipChange('initialized');
    return nextScope;
  }

  private hydrateRemoteOwnerFromStorage(ownershipKey: string): CallOwnershipRecord | null {
    const raw = this.safeStorageGet(`${CALL_OWNER_STORAGE_PREFIX}${ownershipKey}`);
    if (typeof raw !== 'string') return null;
    const rec = parseOwnershipRecord(raw);
    if (!rec) return null;
    if (rec.ownerDocId === this.documentId) return null;

    if (!rec.hasWebLock && this.now() > rec.leaseExpiresAt) {
      // Stale fallback lease from crashed tab
      return null;
    }
    this.remoteOwners.set(ownershipKey, rec);
    return rec;
  }

  private isRecordStale(rec: CallOwnershipRecord): boolean {
    if (rec.hasWebLock) {
      // Do NOT expire a live Web Lock holder based solely on heartbeat delay
      return false;
    }
    return this.now() > rec.leaseExpiresAt;
  }

  private writeFallbackOwnerRecord(record: CallOwnershipRecord): boolean {
    return this.safeStorageSet(
      `${CALL_OWNER_STORAGE_PREFIX}${record.ownershipKey}`,
      JSON.stringify(record),
    );
  }

  private conditionalDeleteFallbackOwnerRecord(ownershipKey: string, generation: number): boolean {
    const key = `${CALL_OWNER_STORAGE_PREFIX}${ownershipKey}`;
    const existing = parseOwnershipRecord(this.safeStorageGet(key) ?? null);
    if (!existing) return false;
    if (existing.ownerDocId !== this.documentId || existing.generation !== generation) {
      logCallDiagnostic({
        side: 'system',
        event: 'Obsolete ownership ignored',
        detail: {
          reason: 'conditional_delete_mismatch',
          expectedGen: generation,
          foundGen: existing.generation,
        },
      });
      return false;
    }
    return this.safeStorageRemove(key);
  }

  private startHeartbeat(): void {
    if (this.heartbeatTimer) return;
    this.heartbeatTimer = setInterval(() => {
      if (!this.currentOwnership || this.disposed) {
        this.stopHeartbeat();
        return;
      }
      const now = this.now();
      this.currentOwnership = {
        ...this.currentOwnership,
        lastHeartbeatAt: now,
        leaseExpiresAt: now + this.leaseTtlMs,
      };
      this.writeFallbackOwnerRecord(this.currentOwnership);
    }, this.heartbeatIntervalMs);
    if (
      this.heartbeatTimer &&
      typeof (this.heartbeatTimer as unknown as { unref?: () => void }).unref === 'function'
    ) {
      (this.heartbeatTimer as unknown as { unref: () => void }).unref();
    }
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private releaseHeldWebLock(expectedGeneration?: number, expectedKey?: string): boolean {
    const held = this.heldLock;
    if (!held || held.released) return false;
    if (expectedGeneration !== undefined && held.generation !== expectedGeneration) {
      return false;
    }
    if (expectedKey !== undefined && held.ownershipKey !== expectedKey) {
      return false;
    }
    held.released = true;
    this.heldLock = null;
    held.releaseResolve();
    return true;
  }

  async acquireOwnership(params: {
    callId: string;
    backendCallId?: number;
    state?: CallOwnershipRecord['state'];
    reason?: string;
    allowReuseForCall?: boolean;
  }): Promise<AcquireOwnershipResult> {
    if (this.disposed || !this.currentScope) {
      return {
        acquired: false,
        ownership: this.currentOwnership,
        remoteOwner: null,
        reason: 'uninitialized',
      };
    }

    const scope = this.currentScope;
    const callState = params.state ?? 'starting';

    logCallDiagnostic({
      callId: params.backendCallId ?? params.callId,
      side: 'system',
      event: 'Ownership requested',
      detail: { reason: params.reason || 'call_action' },
    });

    // Coalesce concurrent intra-document acquisition attempts
    if (this.acquirePromise) {
      await this.acquirePromise.catch(() => undefined);
    }

    // Check existing ownership held by THIS document
    if (this.currentOwnership && this.currentOwnership.ownershipKey === scope.ownershipKey) {
      const sameBackend =
        params.backendCallId !== undefined &&
        this.currentOwnership.backendCallId !== undefined &&
        params.backendCallId === this.currentOwnership.backendCallId;
      const sameCallId = params.callId === this.currentOwnership.callId;
      const upgradingPending =
        this.currentOwnership.callId.startsWith('pending-') &&
        this.currentOwnership.backendCallId === undefined &&
        params.backendCallId !== undefined;

      if (
        params.allowReuseForCall !== false &&
        (sameCallId || sameBackend || upgradingPending)
      ) {
        const now = this.now();
        this.currentOwnership = {
          ...this.currentOwnership,
          callId: params.callId,
          backendCallId: params.backendCallId ?? this.currentOwnership.backendCallId,
          state: callState,
          effectiveScopeKey: scope.effectiveScopeKey,
          lastHeartbeatAt: now,
          leaseExpiresAt: now + this.leaseTtlMs,
        };
        this.writeFallbackOwnerRecord(this.currentOwnership);
        this.postCrossTabMessage('OWNER_ACQUIRED', {
          callId: this.currentOwnership.callId,
          backendCallId: this.currentOwnership.backendCallId,
          hasWebLock: this.currentOwnership.hasWebLock,
        });
        this.emitOwnershipChange('updated');
        return {
          acquired: true,
          ownership: this.currentOwnership,
          remoteOwner: null,
          reason: 'reused_owner',
        };
      }

      logCallDiagnostic({
        callId: params.backendCallId ?? params.callId,
        side: 'system',
        event: 'Ownership denied',
        detail: { reason: 'already_owner_other_call' },
      });
      return {
        acquired: false,
        ownership: this.currentOwnership,
        remoteOwner: null,
        reason: 'already_owner_other_call',
      };
    }

    const attempt = this.performAcquisition(scope, params.callId, params.backendCallId, callState);
    this.acquirePromise = attempt;
    try {
      return await attempt;
    } finally {
      if (this.acquirePromise === attempt) {
        this.acquirePromise = null;
      }
    }
  }

  private async performAcquisition(
    scope: CallOwnershipScope,
    callId: string,
    backendCallId: number | undefined,
    state: CallOwnershipRecord['state'],
  ): Promise<AcquireOwnershipResult> {
    const lockName = `${CALL_LOCK_PREFIX}${scope.ownershipKey}`;
    const locksApi = this.getLocksApi();
    const existingStorageRec = parseOwnershipRecord(
      this.safeStorageGet(`${CALL_OWNER_STORAGE_PREFIX}${scope.ownershipKey}`) ?? null,
    );
    const knownRemote =
      (existingStorageRec && existingStorageRec.ownerDocId !== this.documentId
        ? existingStorageRec
        : null) || this.remoteOwners.get(scope.ownershipKey) || null;

    if (locksApi) {
      let granted = false;
      let scopeInvalidatedWhileAcquiring = false;
      const nextGeneration = ++this.generationCounter;

      try {
        await new Promise<void>((resolveAttempt, rejectAttempt) => {
          locksApi
            .request(
              lockName,
              { mode: 'exclusive', ifAvailable: true },
              (lock) => {
                if (!lock) {
                  granted = false;
                  resolveAttempt();
                  return;
                }

                // If document disposed or switched user/company before grant, release immediately
                if (this.disposed || this.currentScope?.ownershipKey !== scope.ownershipKey) {
                  granted = false;
                  scopeInvalidatedWhileAcquiring = true;
                  resolveAttempt();
                  return;
                }

                granted = true;
                return new Promise<void>((releaseResolve) => {
                  this.heldLock = {
                    lockName,
                    ownershipKey: scope.ownershipKey,
                    generation: nextGeneration,
                    released: false,
                    releaseResolve,
                  };
                  resolveAttempt();
                });
              },
            )
            .catch((err) => {
              if (!granted) {
                rejectAttempt(err);
              }
            });
        });

        if (scopeInvalidatedWhileAcquiring) {
          logCallDiagnostic({
            callId: backendCallId ?? callId,
            side: 'system',
            event: 'Ownership denied',
            detail: { reason: 'scope_changed' },
          });
          return {
            acquired: false,
            ownership: null,
            remoteOwner: knownRemote,
            reason: 'scope_changed',
          };
        }

        if (!granted) {
          logCallDiagnostic({
            callId: backendCallId ?? callId,
            side: 'system',
            event: 'Ownership denied',
            detail: { reason: 'web_lock_held_by_other_tab' },
          });
          return {
            acquired: false,
            ownership: null,
            remoteOwner: knownRemote,
            reason: 'owned_by_other_tab',
          };
        }

        let reconciledStaleLock = false;
        if (knownRemote) {
          reconciledStaleLock = true;
          this.remoteOwners.delete(scope.ownershipKey);
          logCallDiagnostic({
            callId: backendCallId ?? callId,
            side: 'system',
            event: 'Stale ownership reconciliation',
            detail: { source: 'web_locks_granted_after_stale_peer' },
          });
        }

        const now = this.now();
        const record: CallOwnershipRecord = {
          ownerDocId: this.documentId,
          ownershipKey: scope.ownershipKey,
          effectiveScopeKey: this.currentScope?.effectiveScopeKey || scope.effectiveScopeKey,
          generation: nextGeneration,
          callId,
          backendCallId,
          state,
          hasWebLock: true,
          acquiredAt: now,
          lastHeartbeatAt: now,
          leaseExpiresAt: now + this.leaseTtlMs,
        };
        this.currentOwnership = record;
        this.writeFallbackOwnerRecord(record);
        this.startHeartbeat();
        this.postCrossTabMessage('OWNER_ACQUIRED', {
          callId: record.callId,
          backendCallId: record.backendCallId,
          hasWebLock: true,
        });
        logCallDiagnostic({
          callId: backendCallId ?? callId,
          side: 'system',
          event: 'Ownership acquired',
          detail: { mechanism: 'web_locks', generation: nextGeneration },
        });
        this.emitOwnershipChange('acquired');
        return {
          acquired: true,
          ownership: record,
          remoteOwner: null,
          reason: 'acquired',
          reconciledStaleLock,
        };
      } catch {
        this.releaseHeldWebLock(nextGeneration, scope.ownershipKey);
        logCallDiagnostic({
          callId: backendCallId ?? callId,
          side: 'system',
          event: 'Lock acquisition failure',
          detail: { mechanism: 'web_locks' },
        });
        // Fall through cleanly to conservative storage fallback if Web Locks threw SecurityError
      }
    }

    // Fallback coordination when Web Locks API is unavailable
    if (knownRemote && !this.isRecordStale(knownRemote)) {
      logCallDiagnostic({
        callId: backendCallId ?? callId,
        side: 'system',
        event: 'Ownership denied',
        detail: { reason: 'fallback_lease_held_by_other_tab' },
      });
      return {
        acquired: false,
        ownership: null,
        remoteOwner: knownRemote,
        reason: 'owned_by_other_tab',
      };
    }

    let reconciledStaleLock = false;
    if (knownRemote && this.isRecordStale(knownRemote)) {
      reconciledStaleLock = true;
      this.remoteOwners.delete(scope.ownershipKey);
      logCallDiagnostic({
        callId: backendCallId ?? callId,
        side: 'system',
        event: 'Stale ownership reconciliation',
        detail: { source: 'expired_fallback_lease' },
      });
    }

    const now = this.now();
    const nextGeneration = ++this.generationCounter;
    const record: CallOwnershipRecord = {
      ownerDocId: this.documentId,
      ownershipKey: scope.ownershipKey,
      effectiveScopeKey: this.currentScope?.effectiveScopeKey || scope.effectiveScopeKey,
      generation: nextGeneration,
      callId,
      backendCallId,
      state,
      hasWebLock: false,
      acquiredAt: now,
      lastHeartbeatAt: now,
      leaseExpiresAt: now + this.leaseTtlMs,
    };
    this.currentOwnership = record;
    this.writeFallbackOwnerRecord(record);
    this.startHeartbeat();
    this.postCrossTabMessage('OWNER_ACQUIRED', {
      callId: record.callId,
      backendCallId: record.backendCallId,
      hasWebLock: false,
    });
    logCallDiagnostic({
      callId: backendCallId ?? callId,
      side: 'system',
      event: 'Ownership acquired',
      detail: { mechanism: 'fallback_storage', generation: nextGeneration },
    });
    this.emitOwnershipChange('acquired');
    return {
      acquired: true,
      ownership: record,
      remoteOwner: null,
      reason: 'acquired',
      reconciledStaleLock,
    };
  }

  updateOwnershipCall(params: {
    callId?: string;
    backendCallId?: number;
    state?: CallOwnershipRecord['state'];
    generation?: number;
  }): boolean {
    if (!this.currentOwnership || !this.currentScope) return false;
    if (
      params.generation !== undefined &&
      params.generation !== this.currentOwnership.generation
    ) {
      logCallDiagnostic({
        side: 'system',
        event: 'Obsolete ownership ignored',
        detail: { reason: 'update_generation_mismatch' },
      });
      return false;
    }

    const now = this.now();
    this.currentOwnership = {
      ...this.currentOwnership,
      callId: params.callId ?? this.currentOwnership.callId,
      backendCallId: params.backendCallId ?? this.currentOwnership.backendCallId,
      state: params.state ?? this.currentOwnership.state,
      effectiveScopeKey: this.currentScope.effectiveScopeKey,
      lastHeartbeatAt: now,
      leaseExpiresAt: now + this.leaseTtlMs,
    };
    this.writeFallbackOwnerRecord(this.currentOwnership);
    this.emitOwnershipChange('updated');
    return true;
  }

  verifyOwnership(params?: {
    callId?: string;
    backendCallId?: number;
    generation?: number;
  }): boolean {
    if (this.disposed || !this.currentScope || !this.currentOwnership) {
      return false;
    }
    if (this.currentOwnership.ownershipKey !== this.currentScope.ownershipKey) {
      return false;
    }
    if (this.currentOwnership.ownerDocId !== this.documentId) {
      return false;
    }
    if (
      params?.generation !== undefined &&
      this.currentOwnership.generation !== params.generation
    ) {
      return false;
    }
    if (
      params?.backendCallId !== undefined &&
      this.currentOwnership.backendCallId !== undefined &&
      this.currentOwnership.backendCallId !== params.backendCallId
    ) {
      return false;
    }
    if (
      params?.callId !== undefined &&
      this.currentOwnership.callId !== params.callId &&
      params.backendCallId === undefined
    ) {
      return false;
    }
    if (this.currentOwnership.hasWebLock) {
      if (!this.heldLock || this.heldLock.released || this.heldLock.generation !== this.currentOwnership.generation) {
        return false;
      }
    }
    return true;
  }

  async releaseOwnership(options?: {
    ownershipKey?: string;
    generation?: number;
    callId?: string;
    backendCallId?: number;
    reason?: string;
  }): Promise<boolean> {
    const owned = this.currentOwnership;
    if (!owned) {
      return false;
    }

    if (options?.ownershipKey && owned.ownershipKey !== options.ownershipKey) {
      logCallDiagnostic({
        callId: owned.backendCallId ?? owned.callId,
        side: 'system',
        event: 'Obsolete ownership ignored',
        detail: { reason: 'release_scope_mismatch' },
      });
      return false;
    }

    if (options?.generation !== undefined && owned.generation !== options.generation) {
      logCallDiagnostic({
        callId: owned.backendCallId ?? owned.callId,
        side: 'system',
        event: 'Obsolete ownership ignored',
        detail: {
          reason: 'release_generation_mismatch',
          expectedGen: options.generation,
          currentGen: owned.generation,
        },
      });
      return false;
    }

    if (
      options?.backendCallId !== undefined &&
      owned.backendCallId !== undefined &&
      owned.backendCallId !== options.backendCallId
    ) {
      return false;
    }

    if (
      options?.callId !== undefined &&
      owned.callId !== options.callId &&
      !(options.backendCallId !== undefined && owned.backendCallId === options.backendCallId)
    ) {
      return false;
    }

    const releasedGen = owned.generation;
    const releasedKey = owned.ownershipKey;
    const releasedCallId = owned.callId;
    const releasedBackendCallId = owned.backendCallId;

    this.currentOwnership = null;
    this.stopHeartbeat();
    this.conditionalDeleteFallbackOwnerRecord(releasedKey, releasedGen);
    this.releaseHeldWebLock(releasedGen, releasedKey);

    this.postCrossTabMessage('OWNER_RELEASED', {
      ownershipKey: releasedKey,
      effectiveScopeKey: owned.effectiveScopeKey,
      generation: releasedGen,
      callId: releasedCallId,
      backendCallId: releasedBackendCallId,
      reason: options?.reason || 'released',
    });

    logCallDiagnostic({
      callId: releasedBackendCallId ?? releasedCallId,
      side: 'system',
      event: 'Ownership released',
      detail: { reason: options?.reason || 'released', generation: releasedGen },
    });

    this.emitOwnershipChange('released');
    return true;
  }

  handleOwnershipLoss(reason: string): void {
    const owned = this.currentOwnership;
    if (!owned) return;

    this.currentOwnership = null;
    this.stopHeartbeat();
    this.conditionalDeleteFallbackOwnerRecord(owned.ownershipKey, owned.generation);
    this.releaseHeldWebLock(owned.generation, owned.ownershipKey);

    logCallDiagnostic({
      callId: owned.backendCallId ?? owned.callId,
      side: 'system',
      event: 'Ownership released',
      detail: { reason: `lost:${reason}`, generation: owned.generation },
    });
    this.emitOwnershipChange('ownership_lost');
  }

  getCurrentOwnership(): CallOwnershipRecord | null {
    return this.currentOwnership ? { ...this.currentOwnership } : null;
  }

  getKnownRemoteOwner(ownershipKey?: string): CallOwnershipRecord | null {
    const key = ownershipKey ?? this.currentScope?.ownershipKey;
    if (!key) return null;
    const remote = this.remoteOwners.get(key) || this.hydrateRemoteOwnerFromStorage(key);
    if (!remote) return null;
    if (remote.ownerDocId === this.documentId) return null;
    if (this.isRecordStale(remote)) {
      this.remoteOwners.delete(key);
      return null;
    }
    return { ...remote };
  }

  hasRemoteOwnerForCall(callIdOrBackendId: string | number): boolean {
    const remote = this.getKnownRemoteOwner();
    if (!remote) return false;
    const needle = String(callIdOrBackendId);
    return (
      remote.callId === needle ||
      (remote.backendCallId !== undefined && String(remote.backendCallId) === needle)
    );
  }

  /**
   * Separate single-owner coordination for incoming call ringtone playback so calling
   * acceptance is never deadlocked on ringtone ownership, visible tabs are preferred,
   * and closed tabs allow remaining eligible tabs to resume ringing.
   */
  async claimRingtoneOwnership(params: {
    callId: string;
    backendCallId?: number;
    preferVisible?: boolean;
  }): Promise<boolean> {
    if (this.disposed || !this.currentScope || !params.callId) return false;

    const scope = this.currentScope;
    const claimKey = `${scope.ownershipKey}:${params.callId}`;

    if (params.preferVisible !== false && !this.isDocumentVisible() && !this.isDocumentFocused()) {
      const delayMs = this.getHiddenRingtoneDelayMs();
      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
      if (this.disposed || this.currentScope?.ownershipKey !== scope.ownershipKey) {
        return false;
      }
    }

    const existingLocalOrRemote =
      this.ringtoneClaims.get(claimKey) ||
      parseRingtoneClaimRecord(
        this.safeStorageGet(`${CALL_RINGTONE_STORAGE_PREFIX}${scope.ownershipKey}`) ?? null,
      );

    if (
      existingLocalOrRemote &&
      existingLocalOrRemote.callId === params.callId &&
      existingLocalOrRemote.ownerDocId === this.documentId &&
      this.now() <= existingLocalOrRemote.leaseExpiresAt
    ) {
      return true;
    }

    if (
      existingLocalOrRemote &&
      existingLocalOrRemote.callId === params.callId &&
      existingLocalOrRemote.ownerDocId !== this.documentId &&
      this.now() <= existingLocalOrRemote.leaseExpiresAt
    ) {
      return false;
    }

    const gen = ++this.ringtoneGenerationCounter;
    const now = this.now();
    const record: RingtoneClaimRecord = {
      ownerDocId: this.documentId,
      ownershipKey: scope.ownershipKey,
      callId: params.callId,
      backendCallId: params.backendCallId,
      generation: gen,
      claimedAt: now,
      leaseExpiresAt: now + this.leaseTtlMs,
      isVisible: this.isDocumentVisible(),
    };

    const claim = (): boolean => {
      const latest = parseRingtoneClaimRecord(
        this.safeStorageGet(`${CALL_RINGTONE_STORAGE_PREFIX}${scope.ownershipKey}`) ?? null,
      );
      if (
        latest &&
        latest.callId === params.callId &&
        latest.ownerDocId !== this.documentId &&
        this.now() <= latest.leaseExpiresAt
      ) {
        return false;
      }
      this.ringtoneClaims.set(claimKey, record);
      this.safeStorageSet(`${CALL_RINGTONE_STORAGE_PREFIX}${scope.ownershipKey}`, JSON.stringify(record));
      this.postCrossTabMessage('RINGTONE_CLAIMED', {
        callId: params.callId,
        backendCallId: params.backendCallId,
        generation: gen,
      });
      logCallDiagnostic({
        callId: params.backendCallId ?? params.callId,
        side: 'receiver',
        event: 'Ringtone ownership acquired',
        detail: { isVisible: record.isVisible, generation: gen },
      });
      return true;
    };

    const locksApi = this.getLocksApi();
    if (locksApi) {
      let acquiredViaLock = false;
      try {
        await locksApi.request(
          `${CALL_RINGTONE_LOCK_PREFIX}${scope.ownershipKey}`,
          { mode: 'exclusive', ifAvailable: true },
          (lock) => {
            if (!lock) return;
            acquiredViaLock = claim();
          },
        );
        return acquiredViaLock;
      } catch {
        // Fallback safely below
      }
    }

    return claim();
  }

  hasRingtoneOwnership(callId: string): boolean {
    if (!this.currentScope || !callId) return false;
    const claim = this.ringtoneClaims.get(`${this.currentScope.ownershipKey}:${callId}`);
    return Boolean(claim && claim.ownerDocId === this.documentId);
  }

  hasRemoteRingtoneOwner(callId: string): boolean {
    if (!this.currentScope || !callId) return false;
    const now = this.now();
    const claim = this.ringtoneClaims.get(`${this.currentScope.ownershipKey}:${callId}`);
    if (claim && claim.ownerDocId !== this.documentId && now <= claim.leaseExpiresAt) {
      return true;
    }
    const stored = parseRingtoneClaimRecord(
      this.safeStorageGet(`${CALL_RINGTONE_STORAGE_PREFIX}${this.currentScope.ownershipKey}`) ?? null,
    );
    return Boolean(
      stored &&
        stored.callId === callId &&
        stored.ownerDocId !== this.documentId &&
        now <= stored.leaseExpiresAt,
    );
  }

  releaseRingtoneOwnership(callId: string, reason: string = 'stopped'): void {
    if (!this.currentScope || !callId) return;
    const scope = this.currentScope;
    const claimKey = `${scope.ownershipKey}:${callId}`;
    const existing = this.ringtoneClaims.get(claimKey);
    if (!existing || existing.ownerDocId !== this.documentId) {
      return;
    }

    this.ringtoneClaims.delete(claimKey);
    const storageKey = `${CALL_RINGTONE_STORAGE_PREFIX}${scope.ownershipKey}`;
    const stored = parseRingtoneClaimRecord(this.safeStorageGet(storageKey) ?? null);
    if (stored && stored.ownerDocId === this.documentId && stored.callId === callId) {
      this.safeStorageRemove(storageKey);
    }

    this.postCrossTabMessage('RINGTONE_STOPPED', {
      callId,
      backendCallId: existing.backendCallId,
      generation: existing.generation,
      reason,
    });
    logCallDiagnostic({
      callId: existing.backendCallId ?? callId,
      side: 'receiver',
      event: 'Ringtone ownership released',
      detail: { reason },
    });
  }

  pruneExpiredLegacyNotificationClaims(windowMs: number = 60_000): number {
    const store = this.getStorage();
    if (!store || typeof store.length !== 'number' || typeof store.key !== 'function') {
      return 0;
    }
    const now = this.now();
    const toRemove: string[] = [];
    try {
      for (let i = 0; i < store.length; i += 1) {
        const key = store.key(i);
        if (!key || !key.startsWith(CALL_DESKTOP_NOTIF_PREFIX)) continue;
        const ts = Number(store.getItem(key));
        if (!Number.isFinite(ts) || now - ts >= windowMs) {
          toRemove.push(key);
        }
      }
      toRemove.forEach((k) => {
        store.removeItem(k);
      });
    } catch {
      // Ignore storage access restriction errors
    }
    return toRemove.length;
  }

  claimDesktopNotificationForCall(callId: string, windowMs: number = 60_000): boolean {
    if (!this.currentScope || !callId) return true;
    const claimEntryKey = `${this.currentScope.ownershipKey}:${callId}`;
    const now = this.now();

    // Check and prune matching legacy key safely without breaking active cross-tab claims
    const legacyKey = `${CALL_DESKTOP_NOTIF_PREFIX}${claimEntryKey}`;
    const legacyRaw = this.safeStorageGet(legacyKey);
    let hasActiveLegacy = false;
    if (legacyRaw !== undefined && legacyRaw !== null) {
      const parsedLegacy = Number(legacyRaw);
      if (Number.isFinite(parsedLegacy) && now - parsedLegacy < windowMs) {
        hasActiveLegacy = true;
      } else {
        this.safeStorageRemove(legacyKey);
      }
    }

    let entries: Array<[string, number]> = [];
    const rawClaims = this.safeStorageGet(CALL_DESKTOP_NOTIF_CLAIMS_KEY);
    if (typeof rawClaims === 'string' && rawClaims) {
      try {
        const parsed = JSON.parse(rawClaims) as unknown;
        if (Array.isArray(parsed)) {
          entries = parsed.filter(
            (item): item is [string, number] =>
              Array.isArray(item) &&
              typeof item[0] === 'string' &&
              typeof item[1] === 'number' &&
              Number.isFinite(item[1]) &&
              now - item[1] < windowMs,
          );
        }
      } catch {
        entries = [];
      }
    }

    if (hasActiveLegacy || entries.some(([key]) => key === claimEntryKey)) {
      if (hasActiveLegacy && !entries.some(([key]) => key === claimEntryKey)) {
        entries.push([claimEntryKey, Number(legacyRaw)]);
      }
      this.safeStorageSet(
        CALL_DESKTOP_NOTIF_CLAIMS_KEY,
        JSON.stringify(entries.slice(-MAX_DESKTOP_NOTIF_CLAIMS)),
      );
      return false;
    }

    entries.push([claimEntryKey, now]);
    const bounded = entries.slice(-MAX_DESKTOP_NOTIF_CLAIMS);
    this.safeStorageSet(CALL_DESKTOP_NOTIF_CLAIMS_KEY, JSON.stringify(bounded));
    return true;
  }

  postCrossTabMessage(
    type: CrossTabCallMessageType,
    extra?: {
      ownershipKey?: string;
      effectiveScopeKey?: string;
      generation?: number;
      callId?: string;
      backendCallId?: number;
      reason?: string;
      hasWebLock?: boolean;
      deletedCallIds?: number[];
      clearedAll?: boolean;
    },
  ): CrossTabCallMessage | null {
    if (this.disposed) return null;
    const ownershipKey = extra?.ownershipKey ?? this.currentScope?.ownershipKey ?? '';
    const effectiveScopeKey = extra?.effectiveScopeKey ?? this.currentScope?.effectiveScopeKey ?? '';
    if (!ownershipKey) return null;

    this.ensureChannelAndListeners();

    const msg: CrossTabCallMessage = {
      type,
      senderDocId: this.documentId,
      ownershipKey,
      effectiveScopeKey,
      generation: extra?.generation ?? this.currentOwnership?.generation ?? this.generationCounter,
      seq: ++this.messageSeq,
      timestamp: this.now(),
      callId: extra?.callId ?? this.currentOwnership?.callId,
      backendCallId: extra?.backendCallId ?? this.currentOwnership?.backendCallId,
      reason: extra?.reason,
      hasWebLock: extra?.hasWebLock,
      deletedCallIds: extra?.deletedCallIds,
      clearedAll: extra?.clearedAll,
    };

    try {
      this.channel?.postMessage(msg);
    } catch {
      // Fall back to storage relay below
    }

    // Also emit storage relay when BroadcastChannel is unavailable so fallback tabs stay synced
    if (!this.channel) {
      this.safeStorageSet(CALL_BC_FALLBACK_KEY, JSON.stringify(msg));
    }

    return msg;
  }

  private handleStorageEvent(event: StorageEvent): void {
    if (!event.key) return;
    if (event.key === CALL_BC_FALLBACK_KEY && event.newValue) {
      try {
        const parsed = JSON.parse(event.newValue) as unknown;
        this.handleIncomingRawMessage(parsed);
      } catch {
        // Ignore malformed JSON
      }
      return;
    }

    if (
      this.currentScope &&
      event.key === `${CALL_OWNER_STORAGE_PREFIX}${this.currentScope.ownershipKey}`
    ) {
      if (!event.newValue) {
        const existingRemote = this.remoteOwners.get(this.currentScope.ownershipKey);
        if (existingRemote) {
          this.remoteOwners.delete(this.currentScope.ownershipKey);
          this.emitOwnershipChange('remote_released');
        }
        return;
      }
      const parsed = parseOwnershipRecord(event.newValue);
      if (parsed && parsed.ownerDocId !== this.documentId) {
        this.remoteOwners.set(this.currentScope.ownershipKey, parsed);
        this.emitOwnershipChange('remote_acquired');
      }
    }
  }

  private handleIncomingRawMessage(raw: unknown): void {
    if (this.disposed) return;

    const msg = validateCrossTabMessage(raw);
    if (!msg) return;

    // Ignore self-originated messages cleanly
    if (msg.senderDocId === this.documentId) {
      return;
    }

    // Ignore messages belonging to other employees or companies
    if (!this.currentScope || msg.ownershipKey !== this.currentScope.ownershipKey) {
      return;
    }

    // Deduplicate repeated cross-tab messages
    const dedupKey = `${msg.senderDocId}:${msg.type}:${msg.seq}`;
    const now = this.now();
    if (this.seenMessageKeys.has(dedupKey)) {
      logCallDiagnostic({
        callId: msg.backendCallId ?? msg.callId,
        side: 'system',
        event: 'Duplicate event suppressed',
        detail: { source: 'cross_tab', type: msg.type },
      });
      return;
    }
    this.seenMessageKeys.set(dedupKey, now);
    if (this.seenMessageKeys.size > 150) {
      const oldest = this.seenMessageKeys.keys().next().value;
      if (oldest) this.seenMessageKeys.delete(oldest);
    }

    const peerKey = `${msg.ownershipKey}:${msg.senderDocId}`;
    const highestGen = this.highestGenerationByPeerKey.get(peerKey) ?? 0;

    if (
      msg.type === 'OWNER_RELEASED' ||
      msg.type === 'CALL_ENDED' ||
      msg.type === 'CALL_REJECTED'
    ) {
      const existingRemote = this.remoteOwners.get(msg.ownershipKey);
      if (
        existingRemote &&
        existingRemote.ownerDocId === msg.senderDocId &&
        msg.generation < existingRemote.generation
      ) {
        logCallDiagnostic({
          callId: msg.backendCallId ?? msg.callId,
          side: 'system',
          event: 'Obsolete ownership ignored',
          detail: { type: msg.type, msgGen: msg.generation, ownerGen: existingRemote.generation },
        });
        return;
      }
    } else if (msg.type === 'OWNER_ACQUIRED' || msg.type === 'OWNER_RESPONSE') {
      if (msg.generation < highestGen) {
        logCallDiagnostic({
          callId: msg.backendCallId ?? msg.callId,
          side: 'system',
          event: 'Obsolete ownership ignored',
          detail: { type: msg.type, msgGen: msg.generation, highestGen },
        });
        return;
      }
      this.highestGenerationByPeerKey.set(peerKey, msg.generation);
    }

    logCallDiagnostic({
      callId: msg.backendCallId ?? msg.callId,
      side: 'system',
      event: 'Cross-tab event received',
      detail: { type: msg.type, generation: msg.generation },
    });

    switch (msg.type) {
      case 'OWNER_QUERY': {
        if (this.currentOwnership && this.currentOwnership.ownershipKey === msg.ownershipKey) {
          this.postCrossTabMessage('OWNER_RESPONSE', {
            callId: this.currentOwnership.callId,
            backendCallId: this.currentOwnership.backendCallId,
            generation: this.currentOwnership.generation,
            hasWebLock: this.currentOwnership.hasWebLock,
          });
        }
        break;
      }
      case 'OWNER_ACQUIRED':
      case 'OWNER_RESPONSE': {
        const remoteRec: CallOwnershipRecord = {
          ownerDocId: msg.senderDocId,
          ownershipKey: msg.ownershipKey,
          effectiveScopeKey: msg.effectiveScopeKey,
          generation: msg.generation,
          callId: msg.callId || 'active',
          backendCallId: msg.backendCallId,
          state: 'connecting',
          hasWebLock: Boolean(msg.hasWebLock),
          acquiredAt: msg.timestamp,
          lastHeartbeatAt: now,
          leaseExpiresAt: now + this.leaseTtlMs,
        };
        this.remoteOwners.set(msg.ownershipKey, remoteRec);
        this.emitOwnershipChange('remote_acquired');
        break;
      }
      case 'OWNER_RELEASED': {
        const curRemote = this.remoteOwners.get(msg.ownershipKey);
        if (curRemote && curRemote.ownerDocId === msg.senderDocId) {
          this.remoteOwners.delete(msg.ownershipKey);
          this.emitOwnershipChange('remote_released');
        }
        break;
      }
      case 'RINGTONE_CLAIMED': {
        if (msg.callId) {
          this.ringtoneClaims.set(`${msg.ownershipKey}:${msg.callId}`, {
            ownerDocId: msg.senderDocId,
            ownershipKey: msg.ownershipKey,
            callId: msg.callId,
            backendCallId: msg.backendCallId,
            generation: msg.generation,
            claimedAt: msg.timestamp,
            leaseExpiresAt: now + this.leaseTtlMs,
            isVisible: true,
          });
        }
        break;
      }
      case 'RINGTONE_STOPPED': {
        if (msg.callId) {
          const claimKey = `${msg.ownershipKey}:${msg.callId}`;
          const existing = this.ringtoneClaims.get(claimKey);
          if (existing && existing.ownerDocId === msg.senderDocId) {
            this.ringtoneClaims.delete(claimKey);
          }
        }
        break;
      }
      default:
        break;
    }

    this.messageListeners.forEach((cb) => {
      try {
        cb(msg);
      } catch {
        // Isolate subscriber errors
      }
    });
  }

  saveRefreshRecoveryCandidate(candidate: Omit<RefreshCallRecoveryCandidate, 'docId' | 'savedAt'>): void {
    const store = this.getSessionStorage();
    if (!store) return;
    try {
      const payload: RefreshCallRecoveryCandidate = {
        ...candidate,
        docId: this.documentId,
        savedAt: this.now(),
      };
      store.setItem(CALL_REFRESH_CANDIDATE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage failures
    }
  }

  peekRefreshRecoveryCandidate(maxAgeMs: number = 120_000): RefreshCallRecoveryCandidate | null {
    const store = this.getSessionStorage();
    if (!store || !this.currentScope) return null;
    try {
      const raw = store.getItem(CALL_REFRESH_CANDIDATE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as unknown;
      if (!isRecordObject(parsed)) {
        store.removeItem(CALL_REFRESH_CANDIDATE_KEY);
        return null;
      }
      const nowMs = this.now();
      const maxFutureSkewMs = 60_000;
      const isValid =
        typeof parsed.callId === 'string' &&
        parsed.callId.trim().length > 0 &&
        typeof parsed.backendCallId === 'number' &&
        Number.isSafeInteger(parsed.backendCallId) &&
        parsed.backendCallId > 0 &&
        typeof parsed.chatId === 'string' &&
        parsed.chatId.trim().length > 0 &&
        typeof parsed.ownershipKey === 'string' &&
        parsed.ownershipKey === this.currentScope.ownershipKey &&
        typeof parsed.savedAt === 'number' &&
        Number.isFinite(parsed.savedAt) &&
        parsed.savedAt <= nowMs + maxFutureSkewMs &&
        nowMs - parsed.savedAt <= maxAgeMs &&
        parsed.isAccepted === true;
      if (!isValid) {
        store.removeItem(CALL_REFRESH_CANDIDATE_KEY);
        return null;
      }
      return parsed as unknown as RefreshCallRecoveryCandidate;
    } catch {
      try {
        store.removeItem(CALL_REFRESH_CANDIDATE_KEY);
      } catch {
        // Ignore storage removal errors
      }
      return null;
    }
  }

  consumeRefreshRecoveryCandidate(maxAgeMs: number = 120_000): RefreshCallRecoveryCandidate | null {
    const candidate = this.peekRefreshRecoveryCandidate(maxAgeMs);
    const store = this.getSessionStorage();
    if (store) {
      try {
        store.removeItem(CALL_REFRESH_CANDIDATE_KEY);
      } catch {
        // Ignore storage removal errors
      }
    }
    return candidate;
  }

  clearRefreshRecoveryCandidateIfMatches(backendCallId: number, expectedSavedAt?: number): void {
    const store = this.getSessionStorage();
    if (!store) return;
    try {
      const raw = store.getItem(CALL_REFRESH_CANDIDATE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as unknown;
      if (
        isRecordObject(parsed) &&
        parsed.backendCallId === backendCallId &&
        (expectedSavedAt === undefined || parsed.savedAt === expectedSavedAt)
      ) {
        store.removeItem(CALL_REFRESH_CANDIDATE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }

  clearRefreshRecoveryCandidate(): void {
    const store = this.getSessionStorage();
    if (!store) return;
    try {
      store.removeItem(CALL_REFRESH_CANDIDATE_KEY);
    } catch {
      // Ignore
    }
  }

  subscribeToOwnershipChanges(listener: (event: CallOwnershipChangeEvent) => void): () => void {
    this.ownershipListeners.add(listener);
    return () => {
      this.ownershipListeners.delete(listener);
    };
  }

  subscribeMessages(listener: (msg: CrossTabCallMessage) => void): () => void {
    this.messageListeners.add(listener);
    return () => {
      this.messageListeners.delete(listener);
    };
  }

  private emitOwnershipChange(reason: CallOwnershipChangeEvent['reason']): void {
    const event: CallOwnershipChangeEvent = {
      reason,
      localOwnership: this.getCurrentOwnership(),
      remoteOwner: this.getKnownRemoteOwner(),
    };
    this.ownershipListeners.forEach((cb) => {
      try {
        cb(event);
      } catch {
        // Isolate subscriber errors
      }
    });
  }

  async cleanup(): Promise<void> {
    this.stopHeartbeat();
    await this.releaseOwnership({ reason: 'cleanup' });
    if (this.currentScope) {
      const claimsToRelease: string[] = [];
      this.ringtoneClaims.forEach((claim) => {
        if (claim.ownerDocId === this.documentId) {
          claimsToRelease.push(claim.callId);
        }
      });
      claimsToRelease.forEach((cid) => this.releaseRingtoneOwnership(cid, 'tab_closed'));
    }
    this.remoteOwners.clear();
    this.ringtoneClaims.clear();
    this.seenMessageKeys.clear();
  }

  async dispose(): Promise<void> {
    await this.cleanup();
    this.disposed = true;
    this.currentScope = null;

    if (this.channel) {
      try {
        if (this.channelMessageHandler && typeof this.channel.removeEventListener === 'function') {
          this.channel.removeEventListener('message', this.channelMessageHandler);
        }
        this.channel.onmessage = null;
        this.channel.close();
      } catch {
        // Ignore close errors
      }
      this.channel = null;
      this.channelMessageHandler = null;
    }

    if (this.storageHandler) {
      const target = this.getWindowTarget();
      target?.removeEventListener('storage', this.storageHandler as EventListener);
      this.storageHandler = null;
    }

    this.emitOwnershipChange('disposed');
    this.ownershipListeners.clear();
    this.messageListeners.clear();
  }
}

export const callTabLock = new CallTabLockManager();
