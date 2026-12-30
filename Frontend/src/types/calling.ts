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

export type ScreenShareState =
  | 'idle'
  | 'requesting'
  | 'stopping'
  | 'active'
  | 'failed'
  | 'stopped';

export interface ActiveCallSnapshot {
  call_id: number;
  chat_id: string;
  chat_type: 'private' | 'group' | null;
  group_name: string | null;
  call_type: CallType;
  call_status: string;
  room_name: string | null;
  initiated_by: number | null;
  initiator_name: string | null;
  is_creator: boolean | null;
  participant_status: string | null;
  can_rejoin: boolean;
  can_auto_rejoin: boolean;
  is_intentional_leave: boolean;
  presenter_user_id: number | null;
  lock_generation: number | null;
  lock_generation_invalid?: boolean;
  started_at: string | null;
  connected_at: string | null;
  created_at: string | null;
}

export interface ActiveCallResponse {
  has_active_call: boolean;
  call: ActiveCallSnapshot | null;
}

export interface CallScreenShareResponse {
  call_id: number;
  presenter_user_id: number | null;
  is_sharing: boolean;
  message: string;
  lock_generation?: number;
  lock_generation_invalid?: boolean;
  stale_ignored?: boolean;
}

export type CallHistoryOutcome =
  | 'completed'
  | 'ongoing'
  | 'missed'
  | 'rejected'
  | 'cancelled'
  | 'busy'
  | 'unavailable'
  | 'failed';

export interface CallStartRequest {
  chat_id: string;
  call_type: CallType;
  participant_ids: number[];
}

export interface CallTokenResponse {
  call_id: number;
  room_name: string;
  livekit_url: string;
  token: string;
  connected_at?: string | null;
  started_at?: string | null;
}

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
  connectionState:
    | 'invited'
    | 'ringing'
    | 'connecting'
    | 'connected'
    | 'reconnecting'
    | 'left'
    | 'rejected'
    | 'missed';
  stream?: MediaStream | null;
  videoStream?: MediaStream | null;
  audioStream?: MediaStream | null;
}

export interface RemoteScreenShareInfo {
  presenterId: string;
  presenterName: string;
  stream: MediaStream;
}

export interface CallSession {
  callId: string;
  backendCallId?: number;
  roomName?: string;
  livekitUrl?: string;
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
  remoteScreenShare?: RemoteScreenShareInfo | null;
  remoteScreenPresenterId?: string | null;
  remoteScreenPresenterName?: string | null;
  remoteScreenLockGeneration?: number | null;
  highestStoppedScreenLockGeneration?: number | null;
  statusMessage?: string;
  errorMessage?: string;
  isTransportConnected: boolean;
  isRoomConnected?: boolean;
  isAccepted?: boolean;
}

export interface CallHistoryEntry {
  id: string;
  backendCallId?: number;
  chatId: string;
  chatName: string;
  callType: CallType;
  callMode: CallMode;
  direction: 'incoming' | 'outgoing';
  outcome: CallHistoryOutcome;
  callStatus?: string;
  participantStatus?: string;
  participantCount: number;
  durationSeconds: number;
  startedAt: string;
  connectedAt?: string;
  endedAt?: string;
  callerId?: string;
  receiverId?: string;
  peerUserId?: string;
  peerName?: string;
  peerEmployeeCode?: string;
  peerAvatar?: string;
  isPeerResolved?: boolean;
  resolvedMemberNames?: string[];
  note?: string;
}

export interface CallHistoryDeleteSingleResponse {
  message: string;
  call_id: number;
}

export interface CallHistoryBulkDeleteResponse {
  message: string;
  deleted_count: number;
}

export interface CallHistoryDeleteEligibility {
  eligible: boolean;
  reason?: string;
  normalizedBackendStatus?: 'ended' | 'rejected' | 'missed';
}

export interface CallHistoryDeleteActionResult {
  ok: boolean;
  deletedCount?: number;
  requestedCount?: number;
  partial?: boolean;
  unavailable?: boolean;
  message?: string;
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
  errorCategory?: 'auth' | 'transport' | 'offline' | null;
}

export type CallSignalingEvent =
  | {
      event: 'call:incoming';
      callId: number;
      chatId: string;
      initiatedBy: number;
      callType: CallType;
      roomName?: string;
      status?: string;
      initiatorName?: string;
      initiatorProfilePhoto?: string;
      timestamp?: string;
    }
  | {
      event: 'call:accepted';
      callId: number;
      acceptedBy?: number;
      status?: string;
      connectedAt?: string;
      timestamp?: string;
    }
  | {
      event: 'call:joined';
      callId: number;
      userId?: number;
      participantId?: number;
      connectedAt?: string;
      timestamp?: string;
      companySlug?: string;
      status?: string;
    }
  | {
      event: 'call:rejected';
      callId: number;
      rejectedBy?: number;
      status?: string;
    }
  | {
      event: 'call:left';
      callId: number;
      leftBy?: number;
      status?: string;
    }
  | {
      event: 'call:ended';
      callId: number;
      endedBy?: number;
      status?: string;
    }
  | {
      event: 'call:missed';
      callId: number;
      missedBy?: number;
      missedUserIds?: number[];
      status?: string;
    }
  | {
      event: 'call:screen_share_started';
      callId: number;
      presenterUserId?: number;
      presenterName?: string;
      lockGeneration?: number;
      lockGenerationInvalid?: boolean;
      companySlug?: string;
      timestamp?: string;
      status?: string;
    }
  | {
      event: 'call:screen_share_stopped';
      callId: number;
      stoppedBy?: number;
      presenterUserId?: number;
      lockGeneration?: number;
      lockGenerationInvalid?: boolean;
      companySlug?: string;
      timestamp?: string;
      status?: string;
    };
