export type CallType = 'audio' | 'video';

export type CallMode = 'individual' | 'group';

export type CallStatus =
  | 'idle'
  | 'requesting_media'
  | 'initiating'
  | 'ringing'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'rejected'
  | 'missed'
  | 'busy'
  | 'ended'
  | 'error';

export type ScreenShareState = 'idle' | 'requesting' | 'active' | 'failed' | 'stopped';

export type CallHistoryOutcome =
  | 'completed'
  | 'missed'
  | 'rejected'
  | 'cancelled'
  | 'busy'
  | 'unavailable'
  | 'failed';

export interface CallParticipantInfo {
  userId: string;
  name: string;
  avatar?: string;
  role?: string;
  isLocal?: boolean;
  isMuted?: boolean;
  isCameraOn?: boolean;
  isScreenSharing?: boolean;
  isSpeaking?: boolean;
  connectionState: 'invited' | 'ringing' | 'connecting' | 'connected' | 'reconnecting' | 'left';
  stream?: MediaStream | null;
}

export interface CallSession {
  callId: string;
  chatId: string;
  chatName: string;
  callType: CallType;
  callMode: CallMode;
  direction: 'outgoing' | 'incoming';
  status: CallStatus;
  callerId: string;
  callerName: string;
  callerAvatar?: string;
  startedAt: string;
  connectedAt?: string;
  endedAt?: string;
  participants: CallParticipantInfo[];
  statusMessage?: string;
  errorMessage?: string;
  isTransportConnected: boolean;
}

export interface CallHistoryEntry {
  id: string;
  chatId: string;
  chatName: string;
  callType: CallType;
  callMode: CallMode;
  direction: 'incoming' | 'outgoing';
  outcome: CallHistoryOutcome;
  participantCount: number;
  durationSeconds: number;
  startedAt: string;
  endedAt?: string;
  peerUserId?: string;
  peerAvatar?: string;
  note?: string;
}

export interface MediaDeviceOption {
  deviceId: string;
  label: string;
  kind: MediaDeviceKind;
}

export interface CallMediaError {
  code:
    | 'PERMISSION_DENIED'
    | 'DEVICE_NOT_FOUND'
    | 'NOT_SUPPORTED'
    | 'OVERCONSTRAINED'
    | 'IN_USE'
    | 'UNKNOWN';
  message: string;
}

export interface SignalingCapabilities {
  configured: boolean;
  connected: boolean;
  reason?: string;
}

export type SignalingPayload =
  | { event: 'call:invite'; callId: string; chatId: string; callType: CallType; callMode: CallMode; callerId: string; callerName: string; callerAvatar?: string; targetUserIds: string[] }
  | { event: 'call:accept'; callId: string; chatId: string; userId: string }
  | { event: 'call:reject'; callId: string; chatId: string; userId: string; reason?: 'rejected' | 'busy' }
  | { event: 'call:end'; callId: string; chatId: string; userId: string }
  | { event: 'call:offer'; callId: string; fromUserId: string; toUserId: string; sdp: RTCSessionDescriptionInit }
  | { event: 'call:answer'; callId: string; fromUserId: string; toUserId: string; sdp: RTCSessionDescriptionInit }
  | { event: 'call:ice-candidate'; callId: string; fromUserId: string; toUserId: string; candidate: RTCIceCandidateInit }
  | { event: 'call:screen-share'; callId: string; userId: string; active: boolean }
  | { event: 'call:media-state'; callId: string; userId: string; isMuted: boolean; isCameraOn: boolean };
