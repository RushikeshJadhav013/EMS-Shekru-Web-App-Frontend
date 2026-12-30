// ── Shared Browser & SDK Mocks for Calling Phase 1A / 1B / 2 Tests ──────────

export const storageMap = new Map<string, string>();
export const dispatchedEvents: Array<{ type: string }> = [];
const windowListeners = new Map<string, Set<(evt: unknown) => void>>();

let onlineFlag = true;
export function setMockOnline(val: boolean): void {
  onlineFlag = val;
}

export function resetBrowserEnvMocks(): void {
  storageMap.clear();
  dispatchedEvents.length = 0;
  windowListeners.clear();
  onlineFlag = true;
}

export function makeFakeJwt(expOffsetSeconds: number, userId = '1'): string {
  const encode = (obj: Record<string, unknown>) =>
    Buffer.from(JSON.stringify(obj))
      .toString('base64')
      .replace(/=/g, '')
      .replace(/\+/g, '-')
      .replace(/\//g, '_');
  const header = encode({ alg: 'HS256', typ: 'JWT' });
  const payload = encode({
    user_id: userId,
    exp: Math.floor(Date.now() / 1000) + expOffsetSeconds,
  });
  return `${header}.${payload}.sig`;
}

export function triggerMockWindowEvent(type: string, event: unknown = { type }): void {
  windowListeners.get(type)?.forEach((cb) => cb(event));
}

export function installGlobalMocks(): void {
  (globalThis as Record<string, unknown>).localStorage = {
    getItem: (key: string) => storageMap.get(key) ?? null,
    setItem: (key: string, value: string) => {
      storageMap.set(key, String(value));
    },
    removeItem: (key: string) => {
      storageMap.delete(key);
    },
    clear: () => storageMap.clear(),
  };

  (globalThis as Record<string, unknown>).window = {
    localStorage: (globalThis as Record<string, unknown>).localStorage,
    addEventListener: (type: string, cb: (evt: unknown) => void) => {
      let set = windowListeners.get(type);
      if (!set) {
        set = new Set();
        windowListeners.set(type, set);
      }
      set.add(cb);
    },
    removeEventListener: (type: string, cb: (evt: unknown) => void) => {
      windowListeners.get(type)?.delete(cb);
    },
    dispatchEvent: (evt: { type: string }) => {
      dispatchedEvents.push(evt);
      triggerMockWindowEvent(evt.type, evt);
      return true;
    },
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    location: {
      origin: 'https://testing.staffly.space',
      href: 'https://testing.staffly.space',
      pathname: '/pvg-pvt-ltd/admin/chat/1_6',
      search: '',
    },
  };

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      get onLine() {
        return onlineFlag;
      },
    },
  });

  if (typeof (globalThis as Record<string, unknown>).MediaStream === 'undefined') {
    class FakeMediaStream {
      private tracks: Array<{ kind: string; id: string; stop?: () => void }>;
      constructor(tracks: Array<{ kind: string; id: string; stop?: () => void }> = []) {
        this.tracks = tracks;
      }
      getTracks() {
        return this.tracks;
      }
      getVideoTracks() {
        return this.tracks.filter((t) => t.kind === 'video');
      }
    }
    (globalThis as Record<string, unknown>).MediaStream = FakeMediaStream;
  }

  // Mock HTMLAudioElement cleanly so CallRingtoneService autoplay/retry paths are testable
  mockAudioControl.shouldRejectPlay = false;
  mockAudioControl.createdInstances = [];
  class FakeAudio {
    src: string;
    loop = false;
    preload = 'auto';
    currentTime = 0;
    paused = true;
    readyState = 4;
    playCalls = 0;
    pauseCalls = 0;
    loadCalls = 0;
    constructor(src: string) {
      this.src = src;
      mockAudioControl.createdInstances.push(this);
    }
    load() {
      this.loadCalls += 1;
    }
    play(): Promise<void> {
      this.playCalls += 1;
      if (mockAudioControl.shouldRejectPlay) {
        const err = new Error('play() failed because the user did not interact with the document first.');
        err.name = 'NotAllowedError';
        return Promise.reject(err);
      }
      this.paused = false;
      return Promise.resolve();
    }
    pause() {
      this.pauseCalls += 1;
      this.paused = true;
    }
  }
  (globalThis as Record<string, unknown>).Audio = FakeAudio;
}

export const mockAudioControl: {
  shouldRejectPlay: boolean;
  createdInstances: Array<{
    src: string;
    paused: boolean;
    playCalls: number;
    pauseCalls: number;
    loadCalls: number;
  }>;
} = {
  shouldRejectPlay: false,
  createdInstances: [],
};

// ── Mock livekit-client ──────────────────────────────────────────────────────

export const ConnectionState = {
  Disconnected: 'disconnected',
  Connecting: 'connecting',
  Connected: 'connected',
  Reconnecting: 'reconnecting',
  SignalReconnecting: 'signalReconnecting',
} as const;
export type ConnectionState = (typeof ConnectionState)[keyof typeof ConnectionState];

export const DisconnectReason = {
  UNKNOWN_REASON: 0,
  CLIENT_INITIATED: 1,
  DUPLICATE_IDENTITY: 2,
  SERVER_SHUTDOWN: 3,
  PARTICIPANT_REMOVED: 4,
  ROOM_DELETED: 5,
  STATE_MISMATCH: 6,
  JOIN_FAILURE: 7,
} as const;
export type DisconnectReason = (typeof DisconnectReason)[keyof typeof DisconnectReason];

export const RoomEvent = {
  ConnectionStateChanged: 'connectionStateChanged',
  Reconnecting: 'reconnecting',
  Reconnected: 'reconnected',
  SignalReconnecting: 'signalReconnecting',
  ParticipantConnected: 'participantConnected',
  ParticipantDisconnected: 'participantDisconnected',
  TrackSubscribed: 'trackSubscribed',
  TrackUnsubscribed: 'trackUnsubscribed',
  TrackPublished: 'trackPublished',
  TrackUnpublished: 'trackUnpublished',
  TrackMuted: 'trackMuted',
  TrackUnmuted: 'trackUnmuted',
  LocalTrackPublished: 'localTrackPublished',
  LocalTrackUnpublished: 'localTrackUnpublished',
  ActiveSpeakersChanged: 'activeSpeakersChanged',
  Disconnected: 'disconnected',
} as const;

export const Track = {
  Source: {
    Microphone: 'microphone',
    Camera: 'camera',
    ScreenShare: 'screen_share',
    ScreenShareAudio: 'screen_share_audio',
  },
} as const;

export const mockBehavior: {
  connectHandler: (room: Room, url: string, token: string) => Promise<void>;
  micHandler: (room: Room, enabled: boolean) => Promise<void>;
  cameraHandler: (room: Room, enabled: boolean) => Promise<void>;
  screenHandler: (room: Room, enabled: boolean) => Promise<void>;
  createdRooms: Room[];
} = {
  connectHandler: async (room) => {
    room.state = ConnectionState.Connected;
  },
  micHandler: async (room, enabled) => {
    room._setTrack(Track.Source.Microphone, enabled);
  },
  cameraHandler: async (room, enabled) => {
    room._setTrack(Track.Source.Camera, enabled);
  },
  screenHandler: async (room, enabled) => {
    room._setTrack(Track.Source.ScreenShare, enabled);
  },
  createdRooms: [],
};

export function resetMockLiveKitBehavior(): void {
  mockBehavior.connectHandler = async (room) => {
    room.state = ConnectionState.Connected;
  };
  mockBehavior.micHandler = async (room, enabled) => {
    room._setTrack(Track.Source.Microphone, enabled);
  };
  mockBehavior.cameraHandler = async (room, enabled) => {
    room._setTrack(Track.Source.Camera, enabled);
  };
  mockBehavior.screenHandler = async (room, enabled) => {
    room._setTrack(Track.Source.ScreenShare, enabled);
  };
  mockBehavior.createdRooms = [];
}

class FakeTrack {
  stopped = false;
  mediaStreamTrack: { kind: string; id: string; stopped: boolean; stop: () => void };
  constructor(kind: string, id: string) {
    this.mediaStreamTrack = {
      kind,
      id,
      stopped: false,
      stop: () => {
        this.stopped = true;
        this.mediaStreamTrack.stopped = true;
      },
    };
  }
  stop() {
    this.stopped = true;
    this.mediaStreamTrack.stopped = true;
  }
}

export class Participant {
  identity = 'local';
  name = 'Local';
  metadata?: string;
}

export class RemoteParticipant extends Participant {}

export class LocalParticipant extends Participant {
  trackPublications = new Map<string, { source: string; isMuted: boolean; track: FakeTrack | null }>();
  private room: Room;
  constructor(room: Room) {
    super();
    this.room = room;
  }
  getTrackPublication(source: string) {
    return this.trackPublications.get(source);
  }
  async setMicrophoneEnabled(enabled: boolean) {
    await mockBehavior.micHandler(this.room, enabled);
  }
  async setCameraEnabled(enabled: boolean) {
    await mockBehavior.cameraHandler(this.room, enabled);
  }
  async setScreenShareEnabled(enabled: boolean) {
    await mockBehavior.screenHandler(this.room, enabled);
  }
}

export class Room {
  state: ConnectionState = ConnectionState.Disconnected;
  localParticipant: LocalParticipant;
  remoteParticipants = new Map<string, RemoteParticipant>();
  canPlaybackAudio = true;
  canPlaybackVideo = true;
  startAudioCalls = 0;
  startVideoCalls = 0;
  listenersRemoved = false;
  disconnected = false;
  disconnectCallCount = 0;
  private handlers = new Map<string, Set<(...args: unknown[]) => void>>();

  constructor() {
    this.localParticipant = new LocalParticipant(this);
    mockBehavior.createdRooms.push(this);
  }
  on(event: string, fn: (...args: unknown[]) => void) {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    set.add(fn);
    return this;
  }

  off(event: string, fn?: (...args: unknown[]) => void) {
    if (!fn) {
      this.handlers.delete(event);
      return this;
    }
    this.handlers.get(event)?.delete(fn);
    return this;
  }
  emit(event: string, ...args: unknown[]) {
    this.handlers.get(event)?.forEach((fn) => fn(...args));
  }
  removeAllListeners() {
    this.listenersRemoved = true;
    this.handlers.clear();
  }
  async connect(url: string, token: string) {
    this.state = ConnectionState.Connecting;
    await mockBehavior.connectHandler(this, url, token);
  }
  async disconnect() {
    this.disconnectCallCount += 1;
    this.disconnected = true;
    this.state = ConnectionState.Disconnected;
  }
  async startAudio() {
    this.startAudioCalls += 1;
  }
  async startVideo() {
    this.startVideoCalls += 1;
  }
  async switchActiveDevice() {}
  _setTrack(source: string, enabled: boolean) {
    if (enabled) {
      const kind = source === Track.Source.Microphone ? 'audio' : 'video';
      this.localParticipant.trackPublications.set(source, {
        source,
        isMuted: false,
        track: new FakeTrack(kind, `${source}-${Date.now()}`),
      });
    } else {
      const prev = this.localParticipant.trackPublications.get(source);
      prev?.track?.stop();
      this.localParticipant.trackPublications.delete(source);
    }
  }
}

// ── Mock socket.io-client ────────────────────────────────────────────────────

export class MockSocketManager {
  private handlers = new Map<string, Set<(...args: unknown[]) => void>>();
  on(event: string, fn: (...args: unknown[]) => void) {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    set.add(fn);
    return this;
  }

  off(event: string, fn?: (...args: unknown[]) => void) {
    if (!fn) {
      this.handlers.delete(event);
      return this;
    }
    this.handlers.get(event)?.delete(fn);
    return this;
  }
  emit(event: string, ...args: unknown[]) {
    this.handlers.get(event)?.forEach((fn) => fn(...args));
  }
  removeAllListeners() {
    this.handlers.clear();
  }
  getListenerCount(event?: string): number {
    if (event) return this.handlers.get(event)?.size ?? 0;
    let total = 0;
    this.handlers.forEach((s) => {
      total += s.size;
    });
    return total;
  }
}

export class MockSocket {
  connected = false;
  active = false;
  disconnectCount = 0;
  connectCount = 0;
  io = new MockSocketManager();
  sentAuthPayloads: Array<Record<string, unknown>> = [];
  opts: Record<string, unknown>;
  private handlers = new Map<string, Set<(...args: unknown[]) => void>>();

  constructor(public url: string, opts: Record<string, unknown>) {
    this.opts = opts;
    this.active = Boolean(opts.autoConnect);
    if (this.active) {
      this.invokeAuthCallback();
    }
  }

  invokeAuthCallback(): Record<string, unknown> {
    let captured: Record<string, unknown> = {};
    const authOpt = this.opts.auth;
    if (typeof authOpt === 'function') {
      (authOpt as (cb: (data: Record<string, unknown>) => void) => void)((payload) => {
        captured = payload;
      });
    } else if (authOpt && typeof authOpt === 'object') {
      captured = authOpt as Record<string, unknown>;
    }
    this.sentAuthPayloads.push(captured);
    return captured;
  }

  on(event: string, fn: (...args: unknown[]) => void) {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    set.add(fn);
    return this;
  }

  off(event: string, fn?: (...args: unknown[]) => void) {
    if (!fn) {
      this.handlers.delete(event);
      return this;
    }
    this.handlers.get(event)?.delete(fn);
    return this;
  }

  emit(event: string, ...args: unknown[]) {
    if (event === 'connect') {
      this.connected = true;
      this.active = true;
    } else if (event === 'disconnect') {
      this.connected = false;
    }
    this.handlers.get(event)?.forEach((fn) => fn(...args));
  }

  connect() {
    this.connectCount += 1;
    this.active = true;
    this.invokeAuthCallback();
    return this;
  }

  disconnect() {
    this.disconnectCount += 1;
    this.connected = false;
    this.active = false;
    return this;
  }

  removeAllListeners() {
    this.handlers.clear();
  }

  getListenerCount(event?: string): number {
    if (event) return this.handlers.get(event)?.size ?? 0;
    let total = 0;
    this.handlers.forEach((s) => {
      total += s.size;
    });
    return total;
  }
}

export const mockSocketRegistry: {
  createdSockets: MockSocket[];
  reset: () => void;
} = {
  createdSockets: [],
  reset() {
    this.createdSockets = [];
  },
};

export function io(url: string, opts: Record<string, unknown> = {}): MockSocket {
  const sock = new MockSocket(url, opts);
  mockSocketRegistry.createdSockets.push(sock);
  return sock;
}
