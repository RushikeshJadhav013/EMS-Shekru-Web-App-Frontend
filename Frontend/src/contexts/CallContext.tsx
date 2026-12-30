/* eslint-disable react-refresh/only-export-components */
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useLocation } from 'react-router-dom';
import { ConnectionState, DisconnectReason } from 'livekit-client';
import { Chat } from '@/types';
import {
  apiService,
  extractRouteCompanySlug,
  resolveSafeProfilePhotoUrl,
  STAFFLY_SCOPE_CHANGED_EVENT,
} from '@/lib/api';
import { getSyncedNowDate } from '@/services/serverTime';
import { toISTDateTimeISO } from '@/utils/istCalendar';
import { isTokenValid } from '@/utils/jwt';
import { isValidNumericEmployeeId } from '@/utils/employeeLookup';
import {
  BoundedEmployeeProfileCache,
  derivePeerIdsFromIndividualChatId,
  extractNumericUserIdFromIdentity,
  isPlaceholderDisplayName,
  resolveBestParticipantName,
  resolveCallHistoryDisplayInfo,
  type CachedEmployeeProfile,
} from '@/services/calling/participantResolution';
import {
  CallPiPOperationGuard,
  classifyPiPError,
  copyStylesToPiPDocument,
  detectCallPiPCapability,
  getDocumentPiPDimensions,
  isNativeVideoPiPReady,
  resolvePostPiPCloseMode,
  safelyCloseDocumentPiPWindow,
  safelyExitOwnedNativePiP,
  type CallPiPCapability,
  type WindowWithDocumentPiP,
} from '@/services/calling/callPictureInPictureController';
import { floatingCallPositionStore } from '@/services/calling/floatingCallPosition';
import {
  DEFAULT_CALL_PRESENTATION_MODE,
  isCallPresentationMinimizable,
  transitionCallPresentationMode,
  type CallPresentationMode,
} from '@/services/calling/callPresentationController';
import {
  BoundedIdCollection,
  CallLifecycleTimerManager,
  buildRecoveryStopErrorSession,
  AUTO_RECOVERY_FALLBACK_MESSAGE,
  buildAutoRejoinSession,
  buildRestoredRefreshSession,
  evaluateActiveCallRecovery,
  canAttemptCallRecovery,
  canStartIncomingCallAction,
  classifyEndCallApiError,
  evaluateOutgoingCallStartGuard,
  isAcceptedOrConnectedSession,
  pickPreservedConnectedAt,
  shouldClearSetupTimersOnSnapshot,
  shouldReleaseCallOwnershipOnLifecycleEvent,
  shouldRestoreIncomingCallAfterRejectFailure,
  shouldSaveRefreshRecoveryCandidate,
} from '@/services/calling/callLifecycleController';
import {
  clearCallDiagnostics,
  logCallDiagnostic,
  markCallCorrelationTimestamp,
} from '@/services/calling/callDiagnostics';
import { registerPreLogoutCallCleanup } from '@/services/calling/callLogoutCoordinator';
import { callTabLock } from '@/services/calling/callTabLock';
import { useAuth } from './AuthContext';
import { useChatSafe } from './ChatContext';
import { useToast } from '@/hooks/use-toast';
import { useCallTimer } from '@/hooks/calling/useCallTimer';
import {
  CAMERA_UNAVAILABLE_FALLBACK_MESSAGE,
  isAudioOutputSelectionSupported,
  listAvailableMediaDevices,
  reconcileSelectedMediaDevice,
} from '@/services/calling/callMediaService';
import {
  captureScreenStream,
  isScreenShareApiSupported,
  stopMediaStreamTracks,
} from '@/services/calling/screenShareService';
import {
  ScreenShareLockCoordinator,
  parseActiveScreenShareLockGeneration,
} from '@/services/calling/screenShareLockCoordinator';
import {
  isAbortedRequestError,
  isStartActiveCallConflictError,
  isTerminatedCallError,
  mapCallErrorMessage,
  classifyCallHistoryDeleteError,
  SAFE_ERROR_MESSAGES,
  sanitizeErrorForDiagnostic,
  shouldStopCallRecovery,
} from '@/utils/safeUserError';
import { canEndCallForEveryone } from '@/utils/callPermissions';
import {
  livekitService,
  SCREEN_SHARE_OCCUPIED_MESSAGE,
  StaleCallSessionError,
  type LiveKitRoomSnapshot,
} from '@/services/calling/livekitService';
import { callSignalingService } from '@/services/calling/callSignalingService';
import {
  callApiService,
  getCallHistoryDeletionEligibility,
  parseValidBackendCallId,
  validateSelectedCallHistoryIds,
} from '@/services/calling/callApi';
import {
  applyCallAcceptedEvent,
  applyCallJoinedEvent,
  applyCallLeftEvent,
  applyCallMissedEvent,
  applyCallRejectedEvent,
  applyScreenShareStartedEvent,
  applyScreenShareStoppedEvent,
  evaluateIncomingCallDisposition,
  reconcileRingingWithHistory,
} from '@/services/calling/callEventReducer';
import { callRingtoneService } from '@/services/calling/callRingtoneService';
import { getChatNavigationUrl } from '@/utils/navigation';
import { showNativeDesktopNotification } from '@/utils/desktopNotifications';
import type {
  CallHistoryDeleteActionResult,
  CallHistoryEntry,
  CallParticipantInfo,
  CallSession,
  CallSignalingEvent,
  CallType,
  MediaDeviceOption,
  ScreenShareState,
  SignalingCapabilities,
} from '@/types/calling';

interface CallContextValue {
  activeCall: CallSession | null;
  incomingCall: CallSession | null;
  callHistory: CallHistoryEntry[];
  isLoadingHistory: boolean;
  isDeletingHistory: boolean;
  historyError: string | null;
  isPersistentHistorySupported: boolean;
  isDeleteHistorySupported: boolean;
  signalingStatus: SignalingCapabilities;
  localStream: MediaStream | null;
  isMuted: boolean;
  isSpeakerMuted: boolean;
  callPresentationMode: CallPresentationMode;
  isPiPOpening: boolean;
  pipCapability: CallPiPCapability;
  documentPiPWindow: Window | null;
  isCameraOn: boolean;
  mediaErrorMessage: string | null;
  audioInputs: MediaDeviceOption[];
  selectedAudioInputId: string;
  setSelectedAudioInputId: (deviceId: string) => Promise<void>;
  videoInputs: MediaDeviceOption[];
  audioOutputs: MediaDeviceOption[];
  selectedAudioOutputId: string;
  setSelectedAudioOutputId: (deviceId: string) => void;
  isAudioOutputSupported: boolean;
  isEndingCall: boolean;
  isAcceptingCall: boolean;
  isRejectingCall: boolean;
  isRetryingJoin: boolean;
  formattedDuration: string;
  elapsedSeconds: number;
  screenShare: {
    startScreenShare: () => Promise<boolean>;
    stopScreenShare: (nextState?: 'stopped' | 'idle') => void;
    stopRemoteScreenShare: () => Promise<boolean>;
    canStopRemoteScreenShare: boolean;
    screenStream: MediaStream | null;
    screenShareState: ScreenShareState;
    isScreenSharing: boolean;
    isScreenShareSupported: boolean;
    isScreenShareUnavailable: boolean;
    hasSystemAudio: boolean;
    displaySurface?: string;
    screenShareInfo: string | null;
    screenShareError: string | null;
    presenterName: string;
    remotePresenterName: string | null;
  };
  startCall: (chat: Chat, callType: CallType) => Promise<void>;
  acceptIncomingCall: () => Promise<void>;
  retryJoinCall: () => Promise<void>;
  rejectIncomingCall: () => Promise<void>;
  leaveCall: () => Promise<void>;
  endCall: () => Promise<void>;
  markCallMissed: (callId: number) => Promise<void>;
  refreshCallHistory: () => Promise<void>;
  deleteCallHistoryItem: (callId: number) => Promise<CallHistoryDeleteActionResult>;
  deleteSelectedCallHistory: (callIds: number[]) => Promise<CallHistoryDeleteActionResult>;
  clearAllCallHistory: () => Promise<CallHistoryDeleteActionResult>;
  toggleMute: () => Promise<void>;
  toggleSpeakerMute: () => void;
  minimizeCall: (options?: { expectedCallId?: string; expectedSessionGen?: number }) => void;
  restoreCall: (options?: { expectedCallId?: string; expectedSessionGen?: number }) => void;
  openPictureInPicture: () => Promise<boolean>;
  closePictureInPicture: (options?: { restoreToExpanded?: boolean }) => void;
  restoreCallFromPictureInPicture: () => void;
  togglePictureInPicture: () => Promise<void>;
  registerNativePiPVideoElement: (el: HTMLVideoElement | null) => void;
  toggleCamera: () => Promise<void>;
  switchCamera: () => Promise<void>;
}

const CallContext = createContext<CallContextValue | undefined>(undefined);

function buildCallParticipants(
  chat: Chat,
  currentUser: { id: string; name: string; profilePhoto?: string; role?: string },
  availableUsers: Array<{ id?: string | number; name?: string; profilePhoto?: string; role?: string }>,
  employeeCache: BoundedEmployeeProfileCache | Map<string, CachedEmployeeProfile>,
  direction: 'outgoing' | 'incoming',
  callType: CallType,
): CallParticipantInfo[] {
  const currentId = String(currentUser.id);
  const participants: CallParticipantInfo[] = [
    {
      userId: currentId,
      name: currentUser.name || 'You',
      avatar: currentUser.profilePhoto,
      role: currentUser.role,
      isLocal: true,
      isMuted: false,
      isCameraOn: callType === 'video',
      connectionState: 'connected',
    },
  ];

  const addedIds = new Set<string>([currentId]);
  (chat.participants || []).forEach((p) => {
    const pid = String(p.userId).trim();
    if (!pid || addedIds.has(pid)) return;
    addedIds.add(pid);
    const resolved = resolveBestParticipantName(pid, {
      chatId: String(chat.id),
      preferredName: p.userName,
      sources: {
        availableUsers,
        chats: [chat],
        employeeCache,
      },
    });
    participants.push({
      userId: pid,
      name: resolved.name,
      avatar: resolved.avatar,
      role: resolved.role || p.userRole,
      isLocal: false,
      isMuted: false,
      isCameraOn: false,
      connectionState: direction === 'outgoing' ? 'invited' : 'ringing',
    });
  });

  // Fallback for 1:1 chats whose ChatMemberSchema payload omitted peer entries
  if (chat.type === 'individual' && participants.filter((p) => !p.isLocal).length === 0) {
    derivePeerIdsFromIndividualChatId(String(chat.id), currentId).forEach((pid) => {
      if (addedIds.has(pid)) return;
      addedIds.add(pid);
      const resolved = resolveBestParticipantName(pid, {
        chatId: String(chat.id),
        preferredName: chat.name,
        sources: {
          availableUsers,
          chats: [chat],
          employeeCache,
        },
      });
      participants.push({
        userId: pid,
        name: resolved.name,
        avatar: resolved.avatar,
        role: resolved.role,
        isLocal: false,
        isMuted: false,
        isCameraOn: false,
        connectionState: direction === 'outgoing' ? 'invited' : 'ringing',
      });
    });
  }

  return participants;
}

export const CallProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const chatContext = useChatSafe();
  const { toast } = useToast();

  const [activeCall, setActiveCall] = useState<CallSession | null>(null);
  const [incomingCall, setIncomingCall] = useState<CallSession | null>(null);
  const [callHistory, setCallHistory] = useState<CallHistoryEntry[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [isDeletingHistory, setIsDeletingHistory] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [isDeleteHistorySupported, setIsDeleteHistorySupported] = useState<boolean>(
    () => callApiService.isDeleteHistorySupported && callApiService.isBulkClearHistorySupported,
  );
  const [signalingStatus, setSignalingStatus] = useState<SignalingCapabilities>(() =>
    callSignalingService.getCapabilities(),
  );

  // LiveKit-synchronized media & device states
  const [roomSnapshot, setRoomSnapshot] = useState<LiveKitRoomSnapshot>(() =>
    livekitService.getSnapshot(),
  );
  const [mediaErrorMessage, setMediaErrorMessage] = useState<string | null>(null);
  const [audioInputs, setAudioInputs] = useState<MediaDeviceOption[]>([]);
  const [selectedAudioInputId, setSelectedAudioInputId] = useState<string>('');
  const [videoInputs, setVideoInputs] = useState<MediaDeviceOption[]>([]);
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceOption[]>([]);
  const [selectedVideoDeviceId, setSelectedVideoDeviceId] = useState<string>('');
  const [selectedAudioOutputId, setSelectedAudioOutputId] = useState<string>('');
  const [isEndingCall, setIsEndingCall] = useState<boolean>(false);
  const [isSpeakerMuted, setIsSpeakerMuted] = useState<boolean>(false);
  const isSpeakerMutedRef = useRef<boolean>(false);
  const [callPresentationMode, setCallPresentationMode] = useState<CallPresentationMode>(
    DEFAULT_CALL_PRESENTATION_MODE,
  );
  const callPresentationModeRef = useRef<CallPresentationMode>(DEFAULT_CALL_PRESENTATION_MODE);
  const previousModeBeforePiPRef = useRef<'expanded' | 'minimized'>('expanded');
  const [isPiPOpening, setIsPiPOpening] = useState<boolean>(false);
  const [documentPiPWindow, setDocumentPiPWindow] = useState<Window | null>(null);
  const documentPiPWindowRef = useRef<Window | null>(null);
  const documentPiPPageHideListenerRef = useRef<(() => void) | null>(null);
  const nativePiPVideoElRef = useRef<HTMLVideoElement | null>(null);
  const nativePiPLeaveListenerRef = useRef<(() => void) | null>(null);
  const returnFromPiPRef = useRef<((restoreToExpanded: boolean, source: 'user' | 'browser') => void) | null>(null);
  const pipOpGuardRef = useRef<CallPiPOperationGuard>(new CallPiPOperationGuard());
  const [isAcceptingCall, setIsAcceptingCall] = useState<boolean>(false);
  const [isRejectingCall, setIsRejectingCall] = useState<boolean>(false);
  const [isRetryingJoin, setIsRetryingJoin] = useState<boolean>(false);
  const [screenShareState, setScreenShareState] = useState<ScreenShareState>('idle');
  const [screenShareInfo, setScreenShareInfo] = useState<string | null>(null);
  const [screenShareError, setScreenShareError] = useState<string | null>(null);
  const [isScreenShareServiceUnavailable, setIsScreenShareServiceUnavailable] = useState(false);

  const activeCallRef = useRef<CallSession | null>(null);
  const incomingCallRef = useRef<CallSession | null>(null);
  const userRef = useRef(user);
  const chatsRef = useRef(chatContext?.chats || []);
  const availableUsersRef = useRef(chatContext?.availableUsers || []);
  const resolvedEmployeesRef = useRef<BoundedEmployeeProfileCache>(
    new BoundedEmployeeProfileCache({ maxSize: 250, ttlMs: 10 * 60_000 }),
  );
  const employeeLookupEpochRef = useRef<number>(0);
  const failedEmployeeLookupIdsRef = useRef<BoundedIdCollection<string>>(
    new BoundedIdCollection<string>({ maxSize: 200, ttlMs: 5 * 60_000 }),
  );
  const inFlightEmployeeLookupsRef = useRef<Map<string, Promise<void>>>(new Map());
  const selectedAudioInputIdRef = useRef<string>(selectedAudioInputId);
  const selectedVideoDeviceIdRef = useRef<string>(selectedVideoDeviceId);
  const selectedAudioOutputIdRef = useRef<string>(selectedAudioOutputId);
  const startCallInFlightRef = useRef(false);
  const acceptInFlightRef = useRef(false);
  const rejectInFlightRef = useRef(false);
  const rejectInFlightCallIdRef = useRef<number | null>(null);
  const acceptedCallIdsRef = useRef<Set<number>>(new Set());
  const lastJoinSessionRef = useRef<{
    callId: number;
    callType: CallType;
    recoveryAttempts: number;
  } | null>(null);
  const recoveryInFlightRef = useRef(false);
  const endInFlightRef = useRef(false);
  const endOperationIdRef = useRef(0);
  const pendingRefreshCandidateRef = useRef<ReturnType<typeof callTabLock.consumeRefreshRecoveryCandidate>>(null);
  const screenShareCoordinatorRef = useRef<ScreenShareLockCoordinator | null>(null);
  if (!screenShareCoordinatorRef.current) {
    screenShareCoordinatorRef.current = new ScreenShareLockCoordinator();
  }
  const activeScreenLockGenRef = useRef<number | undefined>(undefined);
  const stopScreenShareInternalRef = useRef<
    (options?: {
      nextState?: 'stopped' | 'idle';
      lockGeneration?: number;
      sendStopApi?: boolean;
    }) => Promise<void>
  >(async () => { });
  const joinAndConnectLiveKitRef = useRef<
    (
      callIdNum: number,
      callType: CallType,
      alreadyAccepted: boolean,
      sessionGen: number,
      signal: AbortSignal,
      expectedLockGen?: number,
      mediaOverride?: { initialMicEnabled?: boolean; initialCameraEnabled?: boolean },
    ) => Promise<void>
  >(async () => { });
  const sessionInstanceRef = useRef(0);
  const attemptAbortControllerRef = useRef<AbortController | null>(null);
  const intentionalTerminationRef = useRef(false);
  const isLoggingOutRef = useRef(false);
  const lastJoinedMediaPrefsRef = useRef<{ isMuted: boolean; isCameraOn: boolean }>({
    isMuted: false,
    isCameraOn: true,
  });
  const timerManagerRef = useRef<CallLifecycleTimerManager | null>(null);
  if (!timerManagerRef.current) {
    timerManagerRef.current = new CallLifecycleTimerManager();
  }
  const busyDeclineIdsRef = useRef<BoundedIdCollection<number>>(
    new BoundedIdCollection<number>({ maxSize: 100, ttlMs: 30 * 60_000 }),
  );
  const terminatedCallIdsRef = useRef<BoundedIdCollection<number>>(
    new BoundedIdCollection<number>({ maxSize: 100, ttlMs: 30 * 60_000 }),
  );
  const handledElsewhereCallIdsRef = useRef<BoundedIdCollection<number>>(
    new BoundedIdCollection<number>({ maxSize: 100, ttlMs: 30 * 60_000 }),
  );
  const ringtoneAutoplayRejectedCallsRef = useRef<BoundedIdCollection<string>>(
    new BoundedIdCollection<string>({ maxSize: 100, ttlMs: 30 * 60_000 }),
  );
  const activeOwnershipGenerationRef = useRef<number | undefined>(undefined);
  const lastToastByKeyRef = useRef<Map<string, number>>(new Map());
  const activeEffectiveScopeRef = useRef<string>('');
  const activeCompanyIdentityRef = useRef<string>('');
  const reconcileInFlightRef = useRef<Promise<void> | null>(null);
  const lastReconcileAtRef = useRef<number>(0);
  const location = useLocation();
  const routeCompanySlug = useMemo(
    () => extractRouteCompanySlug(location.pathname),
    [location.pathname],
  );
  const routeCompanySlugRef = useRef<string | null>(routeCompanySlug);
  useEffect(() => {
    routeCompanySlugRef.current = routeCompanySlug;
  }, [routeCompanySlug]);

  const showDedupedToast = useCallback(
    (
      key: string,
      payload: Parameters<typeof toast>[0],
      cooldownMs: number = 2_500,
    ) => {
      const now = Date.now();
      const prevTs = lastToastByKeyRef.current.get(key);
      if (prevTs !== undefined && now - prevTs < cooldownMs) {
        return;
      }
      lastToastByKeyRef.current.set(key, now);
      if (lastToastByKeyRef.current.size > 40) {
        const oldest = lastToastByKeyRef.current.keys().next().value;
        if (oldest) lastToastByKeyRef.current.delete(oldest);
      }
      toast(payload);
    },
    [toast],
  );

  const coordinateIncomingRingtoneStart = useCallback(
    async (incoming: CallSession) => {
      const callIdStr = incoming.callId;
      const callIdNum = incoming.backendCallId ?? Number(callIdStr);
      if (!callIdStr) return;
      if (
        (Number.isFinite(callIdNum) &&
          (terminatedCallIdsRef.current.has(callIdNum) ||
            handledElsewhereCallIdsRef.current.has(callIdNum))) ||
        callTabLock.hasRemoteOwnerForCall(callIdStr) ||
        callTabLock.hasRemoteRingtoneOwner(callIdStr)
      ) {
        return;
      }

      const won = await callTabLock.claimRingtoneOwnership({
        callId: callIdStr,
        backendCallId: Number.isFinite(callIdNum) ? callIdNum : undefined,
      });

      if (!won) return;
      const latestIncoming = incomingCallRef.current;
      if (
        !latestIncoming ||
        latestIncoming.callId !== callIdStr ||
        isLoggingOutRef.current ||
        (Number.isFinite(callIdNum) &&
          (terminatedCallIdsRef.current.has(callIdNum) ||
            handledElsewhereCallIdsRef.current.has(callIdNum)))
      ) {
        callTabLock.releaseRingtoneOwnership(callIdStr, 'terminal');
        return;
      }

      callRingtoneService.start(callIdStr);
    },
    [],
  );

  const isAudioOutputSupported = useMemo(() => isAudioOutputSelectionSupported(), []);
  const isScreenShareSupported = useMemo(() => isScreenShareApiSupported(), []);

  useEffect(() => {
    activeCallRef.current = activeCall;
    if (shouldSaveRefreshRecoveryCandidate(activeCall)) {
      const scope = apiService.getEffectiveScope(routeCompanySlugRef.current);
      const owned = callTabLock.getCurrentOwnership();
      if (owned && activeCall?.backendCallId) {
        callTabLock.saveRefreshRecoveryCandidate({
          callId: activeCall.callId,
          backendCallId: activeCall.backendCallId,
          chatId: activeCall.chatId,
          chatName: activeCall.chatName,
          callType: activeCall.callType,
          callMode: activeCall.callMode,
          direction: activeCall.direction,
          isAccepted: Boolean(activeCall.isAccepted),
          callerId: activeCall.callerId,
          callerName: activeCall.callerName,
          callerAvatar: activeCall.callerAvatar,
          startedAt: activeCall.startedAt,
          connectedAt: activeCall.connectedAt,
          ownershipKey: owned.ownershipKey,
          effectiveScopeKey: scope.scopeKey,
        });
      }
    } else if (
      !activeCall ||
      ['ringing', 'ended', 'rejected', 'missed'].includes(activeCall.status) ||
      (activeCall.status === 'error' && !activeCall.isAccepted)
    ) {
      callTabLock.clearRefreshRecoveryCandidate();
    }
  }, [activeCall]);

  useEffect(() => {
    const prevIncoming = incomingCallRef.current;
    incomingCallRef.current = incomingCall;
    if (prevIncoming && (!incomingCall || prevIncoming.callId !== incomingCall.callId)) {
      callRingtoneService.stop(prevIncoming.callId);
      callTabLock.releaseRingtoneOwnership(prevIncoming.callId, 'cleared');
    }
    if (incomingCall?.callId) {
      void coordinateIncomingRingtoneStart(incomingCall);
    } else if (!prevIncoming) {
      callRingtoneService.stop();
    }
  }, [coordinateIncomingRingtoneStart, incomingCall]);

  useEffect(() => {
    const unsubBlocked = callRingtoneService.subscribeAutoplayBlocked((blocked) => {
      const currentIncoming = incomingCallRef.current;
      if (blocked && currentIncoming && callTabLock.hasRingtoneOwnership(currentIncoming.callId)) {
        ringtoneAutoplayRejectedCallsRef.current.add(currentIncoming.callId);
        callTabLock.releaseRingtoneOwnership(currentIncoming.callId, 'autoplay_blocked');
      }
    });

    const unregisterGuard = callRingtoneService.setRetryOwnershipGuard(async (callId) => {
      const latestIncoming = incomingCallRef.current;
      if (!latestIncoming || latestIncoming.callId !== callId || isLoggingOutRef.current) {
        return false;
      }
      const callIdNum = latestIncoming.backendCallId ?? Number(callId);
      if (
        (Number.isFinite(callIdNum) &&
          (terminatedCallIdsRef.current.has(callIdNum) ||
            handledElsewhereCallIdsRef.current.has(callIdNum))) ||
        callTabLock.hasRemoteOwnerForCall(callId)
      ) {
        return false;
      }
      if (callTabLock.hasRingtoneOwnership(callId)) {
        return true;
      }
      // Do not interrupt a valid ringtone owner already ringing in another tab
      if (callTabLock.hasRemoteRingtoneOwner(callId)) {
        return false;
      }
      const acquired = await callTabLock.claimRingtoneOwnership({
        callId,
        backendCallId: Number.isFinite(callIdNum) ? callIdNum : undefined,
        preferVisible: false,
      });
      if (!acquired) {
        return false;
      }
      // Re-verify call is still active incoming & ownership was not displaced across async await
      const afterIncoming = incomingCallRef.current;
      if (
        !afterIncoming ||
        afterIncoming.callId !== callId ||
        isLoggingOutRef.current ||
        !callTabLock.hasRingtoneOwnership(callId) ||
        (Number.isFinite(callIdNum) &&
          (terminatedCallIdsRef.current.has(callIdNum) ||
            handledElsewhereCallIdsRef.current.has(callIdNum)))
      ) {
        callTabLock.releaseRingtoneOwnership(callId, 'terminal');
        return false;
      }
      return true;
    });

    return () => {
      unsubBlocked();
      unregisterGuard();
    };
  }, []);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    chatsRef.current = chatContext?.chats || [];
  }, [chatContext?.chats]);

  useEffect(() => {
    availableUsersRef.current = chatContext?.availableUsers || [];
  }, [chatContext?.availableUsers]);

  useEffect(() => {
    selectedAudioInputIdRef.current = selectedAudioInputId;
  }, [selectedAudioInputId]);

  useEffect(() => {
    selectedVideoDeviceIdRef.current = selectedVideoDeviceId;
  }, [selectedVideoDeviceId]);

  useEffect(() => {
    selectedAudioOutputIdRef.current = selectedAudioOutputId;
  }, [selectedAudioOutputId]);

  const applyResolvedDirectoryNamesToSession = useCallback(
    (session: CallSession | null): CallSession | null => {
      if (!session) return session;
      let changed = false;
      const updatedParticipants = session.participants.map((p) => {
        if (p.isLocal) return p;
        const resolved = resolveBestParticipantName(p.userId, {
          chatId: session.chatId,
          existingName: p.name,
          sources: {
            availableUsers: availableUsersRef.current,
            chats: chatsRef.current,
            employeeCache: resolvedEmployeesRef.current,
          },
        });
        const nextAvatar = p.avatar || resolved.avatar;
        const nextRole = p.role || resolved.role;
        if (
          (resolved.isResolved && resolved.name !== p.name) ||
          nextAvatar !== p.avatar ||
          nextRole !== p.role
        ) {
          changed = true;
          return {
            ...p,
            name: resolved.isResolved ? resolved.name : p.name,
            avatar: nextAvatar,
            role: nextRole,
          };
        }
        return p;
      });

      const firstPeer = updatedParticipants.find((p) => !p.isLocal);
      const nextChatName =
        session.callMode === 'individual' &&
          firstPeer &&
          !isPlaceholderDisplayName(firstPeer.name, firstPeer.userId) &&
          isPlaceholderDisplayName(session.chatName, firstPeer.userId)
          ? firstPeer.name
          : session.chatName;
      if (nextChatName !== session.chatName) {
        changed = true;
      }

      let nextCallerName = session.callerName;
      let nextCallerAvatar = session.callerAvatar;
      if (session.callerId) {
        const resolvedCaller = resolveBestParticipantName(session.callerId, {
          chatId: session.chatId,
          existingName: session.callerName,
          sources: {
            availableUsers: availableUsersRef.current,
            chats: chatsRef.current,
            employeeCache: resolvedEmployeesRef.current,
          },
        });
        if (resolvedCaller.isResolved && resolvedCaller.name !== session.callerName) {
          nextCallerName = resolvedCaller.name;
          changed = true;
        }
        if (!nextCallerAvatar && resolvedCaller.avatar) {
          nextCallerAvatar = resolvedCaller.avatar;
          changed = true;
        }
      }

      if (!changed) return session;
      return {
        ...session,
        chatName: nextChatName,
        callerName: nextCallerName,
        callerAvatar: nextCallerAvatar,
        participants: updatedParticipants,
      };
    },
    [],
  );

  const applyResolvedDirectoryToHistory = useCallback(
    (entries: CallHistoryEntry[]): CallHistoryEntry[] => {
      if (entries.length === 0) return entries;
      const currentUserId = userRef.current?.id;
      let anyChanged = false;
      const nextEntries = entries.map((entry) => {
        const resolved = resolveCallHistoryDisplayInfo(entry, {
          currentUserId,
          sources: {
            availableUsers: availableUsersRef.current,
            chats: chatsRef.current,
            employeeCache: resolvedEmployeesRef.current,
          },
        });
        const nextPeerName =
          entry.callMode === 'individual' && resolved.isPeerResolved
            ? resolved.displayName
            : entry.peerName;
        const nextAvatar = resolved.peerAvatar || entry.peerAvatar;
        if (
          resolved.displayName === entry.chatName &&
          nextPeerName === entry.peerName &&
          resolved.peerUserId === entry.peerUserId &&
          nextAvatar === entry.peerAvatar &&
          resolved.isPeerResolved === entry.isPeerResolved
        ) {
          return entry;
        }
        anyChanged = true;
        return {
          ...entry,
          chatName: resolved.displayName,
          peerName: nextPeerName,
          peerUserId: resolved.peerUserId ?? entry.peerUserId,
          peerAvatar: nextAvatar,
          isPeerResolved: resolved.isPeerResolved,
        };
      });
      return anyChanged ? nextEntries : entries;
    },
    [],
  );

  const resolveMissingParticipantNames = useCallback(
    async (userIds: string[], chatId?: string) => {
      const startCompanySlug = localStorage.getItem('company_slug');
      const startEpoch = employeeLookupEpochRef.current;
      if (!startCompanySlug) return;

      const idsToFetch = Array.from(
        new Set(
          userIds
            .map((id) => extractNumericUserIdFromIdentity(String(id)) || String(id).trim())
            .filter((id) => isValidNumericEmployeeId(id))
            .filter((id) => {
              if (
                resolvedEmployeesRef.current.has(id) ||
                failedEmployeeLookupIdsRef.current.has(id)
              ) {
                return false;
              }
              const resolved = resolveBestParticipantName(id, {
                chatId,
                sources: {
                  availableUsers: availableUsersRef.current,
                  chats: chatsRef.current,
                  employeeCache: resolvedEmployeesRef.current,
                },
              });
              return !resolved.isResolved;
            }),
        ),
      ).slice(0, 25);

      if (idsToFetch.length === 0) return;

      let didResolveNew = false;
      await Promise.all(
        idsToFetch.map(async (uid) => {
          const existingPromise = inFlightEmployeeLookupsRef.current.get(uid);
          if (existingPromise) {
            await existingPromise;
            return;
          }

          const lookupPromise = (async () => {
            try {
              const emp = await apiService.getEmployeeById(uid);
              if (
                employeeLookupEpochRef.current !== startEpoch ||
                localStorage.getItem('company_slug') !== startCompanySlug
              ) {
                return;
              }
              const empName =
                emp && typeof emp.name === 'string' && !isPlaceholderDisplayName(emp.name, uid)
                  ? emp.name.trim()
                  : '';
              if (empName) {
                resolvedEmployeesRef.current.set(uid, {
                  name: empName,
                  avatar: resolveSafeProfilePhotoUrl(
                    typeof emp.profile_photo === 'string' ? emp.profile_photo : undefined,
                  ),
                  role: typeof emp.role === 'string' ? emp.role : undefined,
                  employeeCode:
                    typeof emp.employee_id === 'string' ? emp.employee_id : undefined,
                });
                failedEmployeeLookupIdsRef.current.delete(uid);
                didResolveNew = true;
              } else {
                resolvedEmployeesRef.current.set(uid, {
                  name: '',
                  isUnavailable: true,
                });
                failedEmployeeLookupIdsRef.current.add(uid);
              }
            } catch {
              if (employeeLookupEpochRef.current === startEpoch) {
                failedEmployeeLookupIdsRef.current.add(uid);
              }
            } finally {
              if (inFlightEmployeeLookupsRef.current.get(uid) === lookupPromise) {
                inFlightEmployeeLookupsRef.current.delete(uid);
              }
            }
          })();

          inFlightEmployeeLookupsRef.current.set(uid, lookupPromise);
          await lookupPromise;
        }),
      );

      if (
        didResolveNew &&
        employeeLookupEpochRef.current === startEpoch &&
        localStorage.getItem('company_slug') === startCompanySlug
      ) {
        setActiveCall((prev) => applyResolvedDirectoryNamesToSession(prev));
        setIncomingCall((prev) => applyResolvedDirectoryNamesToSession(prev));
        setCallHistory((prev) => applyResolvedDirectoryToHistory(prev));
      }
    },
    [applyResolvedDirectoryNamesToSession, applyResolvedDirectoryToHistory],
  );

  useEffect(() => {
    if (activeCallRef.current || incomingCallRef.current) {
      setActiveCall((prev) => applyResolvedDirectoryNamesToSession(prev));
      setIncomingCall((prev) => applyResolvedDirectoryNamesToSession(prev));
    }
    setCallHistory((prev) => applyResolvedDirectoryToHistory(prev));
  }, [
    applyResolvedDirectoryNamesToSession,
    applyResolvedDirectoryToHistory,
    chatContext?.availableUsers,
    chatContext?.chats,
  ]);

  useEffect(() => {
    return () => {
      callRingtoneService.stop();
      livekitService.disconnect().catch(() => { });
    };
  }, []);

  const refreshDevices = useCallback(async () => {
    const devices = await listAvailableMediaDevices();
    setAudioInputs(devices.audioInputs);
    setVideoInputs(devices.videoInputs);
    setAudioOutputs(devices.audioOutputs);

    const prevAudioIn = selectedAudioInputIdRef.current;
    const nextAudioIn = reconcileSelectedMediaDevice(prevAudioIn, devices.audioInputs);
    if (nextAudioIn !== prevAudioIn) {
      setSelectedAudioInputId(nextAudioIn);
      if (nextAudioIn && livekitService.getSnapshot().isRoomConnected) {
        void livekitService.switchAudioInputDevice(nextAudioIn).catch(() => { });
      }
    }

    const prevVideoIn = selectedVideoDeviceIdRef.current;
    const nextVideoIn = reconcileSelectedMediaDevice(prevVideoIn, devices.videoInputs);
    if (nextVideoIn !== prevVideoIn) {
      setSelectedVideoDeviceId(nextVideoIn);
      if (nextVideoIn && livekitService.getSnapshot().isCameraOn) {
        void livekitService.switchVideoInputDevice(nextVideoIn).catch(() => { });
      }
    }

    const prevAudioOut = selectedAudioOutputIdRef.current;
    const nextAudioOut = reconcileSelectedMediaDevice(prevAudioOut, devices.audioOutputs);
    if (nextAudioOut !== prevAudioOut) {
      setSelectedAudioOutputId(nextAudioOut);
      if (nextAudioOut && livekitService.getSnapshot().isRoomConnected) {
        void livekitService.switchAudioOutputDevice(nextAudioOut).catch(() => { });
      }
    }
  }, []);

  // Dynamically update audio/video device lists when headsets, mics, or cameras are attached or removed
  useEffect(() => {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.addEventListener !== 'function'
    ) {
      return;
    }

    const handleDeviceChange = () => {
      void refreshDevices();
    };

    navigator.mediaDevices.addEventListener('devicechange', handleDeviceChange);
    return () => {
      navigator.mediaDevices.removeEventListener('devicechange', handleDeviceChange);
    };
  }, [refreshDevices]);

  const isActuallyConnected = Boolean(
    activeCall && activeCall.status === 'connected' && activeCall.isTransportConnected,
  );
  const isCallSessionActive = Boolean(
    activeCall && !['idle', 'ended', 'rejected', 'missed', 'error'].includes(activeCall.status),
  );
  const { elapsedSeconds, formattedDuration, resetTimer } = useCallTimer(isActuallyConnected, {
    callId: activeCall?.callId ?? null,
    isSessionActive: isCallSessionActive,
    connectedAt: activeCall?.connectedAt,
  });

  const currentAuthUserId = user?.id ? String(user.id) : null;
  const callHistoryRef = useRef<CallHistoryEntry[]>([]);
  callHistoryRef.current = callHistory;
  const isMountedRef = useRef(true);
  const historyScopeKeyRef = useRef<string>('');
  const historyRequestGenRef = useRef<number>(0);
  const historyAbortRef = useRef<AbortController | null>(null);
  const historyMutationInFlightRef = useRef<boolean>(false);
  const historyMutationAbortRef = useRef<AbortController | null>(null);
  const historyMutationGenRef = useRef<number>(0);
  const historyRefreshInFlightRef = useRef<{
    scopeKey: string;
    promise: Promise<CallHistoryEntry[]>;
  } | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      historyMutationAbortRef.current?.abort();
      historyMutationAbortRef.current = null;
    };
  }, []);

  const getCurrentHistoryScopeKey = useCallback(() => {
    const uid = userRef.current?.id ? String(userRef.current.id) : '';
    const { scopeKey } = apiService.getEffectiveScope(routeCompanySlugRef.current);
    return `${scopeKey}:${uid}`;
  }, []);

  const fetchAndSyncCallHistory = useCallback(
    async (options?: { force?: boolean }): Promise<CallHistoryEntry[]> => {
      if (!userRef.current || !apiService.getEffectiveScope(routeCompanySlugRef.current).companySlug) {
        return [];
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return [];
      }
      const requestScopeKey = getCurrentHistoryScopeKey();

      // Coalesce overlapping non-forced history fetches within the same scope
      if (
        !options?.force &&
        historyRefreshInFlightRef.current &&
        historyRefreshInFlightRef.current.scopeKey === requestScopeKey
      ) {
        return historyRefreshInFlightRef.current.promise;
      }

      if (historyScopeKeyRef.current !== requestScopeKey || options?.force) {
        historyAbortRef.current?.abort();
      }
      historyScopeKeyRef.current = requestScopeKey;
      const reqGen = ++historyRequestGenRef.current;
      const controller = new AbortController();
      historyAbortRef.current = controller;

      setIsLoadingHistory(true);
      setHistoryError(null);

      const run = (async (): Promise<CallHistoryEntry[]> => {
        try {
          const { entries } = await callApiService.getHistory(
            String(userRef.current?.id || ''),
            controller.signal,
          );
          if (
            historyRequestGenRef.current !== reqGen ||
            historyScopeKeyRef.current !== requestScopeKey ||
            controller.signal.aborted
          ) {
            return [];
          }

          const enriched = applyResolvedDirectoryToHistory(entries);
          setCallHistory(enriched);

          const unresolvedPeerIds = Array.from(
            new Set(
              enriched
                .map((entry) =>
                  resolveCallHistoryDisplayInfo(entry, {
                    currentUserId: userRef.current?.id,
                    sources: {
                      availableUsers: availableUsersRef.current,
                      chats: chatsRef.current,
                      employeeCache: resolvedEmployeesRef.current,
                    },
                  }),
                )
                .filter((info) => info.needsEmployeeLookup && info.peerUserId)
                .map((info) => info.peerUserId as string),
            ),
          );
          if (unresolvedPeerIds.length > 0) {
            void resolveMissingParticipantNames(unresolvedPeerIds);
          }

          return enriched;
        } catch (err: unknown) {
          if (
            isAbortedRequestError(err) ||
            historyRequestGenRef.current !== reqGen ||
            historyScopeKeyRef.current !== requestScopeKey
          ) {
            return [];
          }
          const message = mapCallErrorMessage(err, 'history');
          logCallDiagnostic({
            side: 'system',
            event: 'Call history load failed',
            detail: { reason: sanitizeErrorForDiagnostic(err) },
          });
          // Preserve previously loaded valid callHistory on transient same-scope refresh failures
          setHistoryError(message);
          return [];
        } finally {
          if (historyAbortRef.current === controller) {
            historyAbortRef.current = null;
          }
          if (historyRefreshInFlightRef.current?.promise === run) {
            historyRefreshInFlightRef.current = null;
          }
          if (
            historyRequestGenRef.current === reqGen &&
            historyScopeKeyRef.current === requestScopeKey
          ) {
            setIsLoadingHistory(false);
          }
        }
      })();

      historyRefreshInFlightRef.current = { scopeKey: requestScopeKey, promise: run };
      return run;
    },
    [
      applyResolvedDirectoryToHistory,
      getCurrentHistoryScopeKey,
      resolveMissingParticipantNames,
    ],
  );

  const refreshCallHistory = useCallback(async (): Promise<void> => {
    await fetchAndSyncCallHistory();
  }, [fetchAndSyncCallHistory]);

  const deleteCallHistoryItem = useCallback(
    async (callId: number): Promise<CallHistoryDeleteActionResult> => {
      const validId = parseValidBackendCallId(callId);
      if (validId === null) {
        const msg = 'Invalid call record identifier.';
        toast({ title: 'Delete Failed', description: msg, variant: 'destructive' });
        return { ok: false, message: msg };
      }

      if (isLoggingOutRef.current || !userRef.current || !apiService.getEffectiveScope(routeCompanySlugRef.current).companySlug) {
        return { ok: false, message: SAFE_ERROR_MESSAGES.SESSION_EXPIRED };
      }

      const matchingEntries = callHistoryRef.current.filter((e) => e.backendCallId === validId);
      for (const entry of matchingEntries) {
        const eligibility = getCallHistoryDeletionEligibility(entry, activeCallRef.current);
        if (!eligibility.eligible) {
          const msg = eligibility.reason || 'This call is still active and cannot be deleted.';
          toast({ title: 'Cannot Delete Call', description: msg, variant: 'destructive' });
          return { ok: false, message: msg };
        }
      }

      if (
        activeCallRef.current &&
        !['ended', 'rejected', 'missed', 'error'].includes(activeCallRef.current.status) &&
        (activeCallRef.current.backendCallId ?? parseValidBackendCallId(Number(activeCallRef.current.callId))) === validId
      ) {
        const msg = 'This call is still active and cannot be deleted.';
        toast({ title: 'Cannot Delete Call', description: msg, variant: 'destructive' });
        return { ok: false, message: msg };
      }

      if (historyMutationInFlightRef.current) {
        return { ok: false, message: 'Another call history deletion is already in progress.' };
      }

      const capturedScopeKey = getCurrentHistoryScopeKey();
      const mutationGen = ++historyMutationGenRef.current;
      historyMutationInFlightRef.current = true;
      setIsDeletingHistory(true);

      // Invalidate any stale in-flight GET /calls/history fetch
      historyRequestGenRef.current += 1;
      historyRefreshInFlightRef.current = null;
      historyAbortRef.current?.abort();

      const controller = new AbortController();
      historyMutationAbortRef.current = controller;

      try {
        const resp = await callApiService.deleteCallHistoryItem(validId, controller.signal);
        if (
          !isMountedRef.current ||
          isLoggingOutRef.current ||
          historyMutationGenRef.current !== mutationGen ||
          getCurrentHistoryScopeKey() !== capturedScopeKey
        ) {
          return { ok: false };
        }

        setCallHistory((prev) => prev.filter((item) => item.backendCallId !== resp.call_id));
        await fetchAndSyncCallHistory({ force: true });

        if (!isMountedRef.current || isLoggingOutRef.current || getCurrentHistoryScopeKey() !== capturedScopeKey) {
          return { ok: false };
        }

        callTabLock.postCrossTabMessage('CALL_HISTORY_UPDATED', {
          backendCallId: resp.call_id,
          deletedCallIds: [resp.call_id],
          reason: 'delete_single',
        });
        toast({
          title: 'Call Removed',
          description: 'Call history item deleted from your history.',
        });
        return { ok: true, deletedCount: 1, requestedCount: 1 };
      } catch (err: unknown) {
        if (
          isAbortedRequestError(err) ||
          !isMountedRef.current ||
          isLoggingOutRef.current ||
          historyMutationGenRef.current !== mutationGen ||
          getCurrentHistoryScopeKey() !== capturedScopeKey
        ) {
          return { ok: false };
        }
        const info = classifyCallHistoryDeleteError(err);
        if (info.isUnsupportedFeature) {
          setIsDeleteHistorySupported(false);
        }
        if (info.shouldRefreshHistory) {
          await fetchAndSyncCallHistory({ force: true }).catch(() => { });
        }
        toast({
          title: 'Delete Failed',
          description: info.message,
          variant: 'destructive',
        });
        return { ok: false, unavailable: info.isUnsupportedFeature, message: info.message };
      } finally {
        if (historyMutationAbortRef.current === controller) {
          historyMutationAbortRef.current = null;
        }
        if (historyMutationGenRef.current === mutationGen) {
          historyMutationInFlightRef.current = false;
          if (isMountedRef.current) {
            setIsDeletingHistory(false);
          }
        }
      }
    },
    [fetchAndSyncCallHistory, getCurrentHistoryScopeKey, toast],
  );

  const deleteSelectedCallHistory = useCallback(
    async (callIds: number[]): Promise<CallHistoryDeleteActionResult> => {
      if (isLoggingOutRef.current || !userRef.current || !apiService.getEffectiveScope(routeCompanySlugRef.current).companySlug) {
        return { ok: false, message: SAFE_ERROR_MESSAGES.SESSION_EXPIRED };
      }

      const validation = validateSelectedCallHistoryIds(callIds, {
        entries: callHistoryRef.current,
        activeCall: activeCallRef.current,
      });
      if (!validation.valid) {
        const invalidMsg = validation.reason || 'One or more selected calls are ineligible for deletion.';
        toast({
          title: 'Invalid Selection',
          description: invalidMsg,
          variant: 'destructive',
        });
        return { ok: false, message: invalidMsg };
      }

      if (historyMutationInFlightRef.current) {
        return { ok: false, message: 'Another call history deletion is already in progress.' };
      }

      const confirmedIds = validation.ids;
      const capturedScopeKey = getCurrentHistoryScopeKey();
      const mutationGen = ++historyMutationGenRef.current;
      historyMutationInFlightRef.current = true;
      setIsDeletingHistory(true);

      historyRequestGenRef.current += 1;
      historyRefreshInFlightRef.current = null;
      historyAbortRef.current?.abort();

      const controller = new AbortController();
      historyMutationAbortRef.current = controller;

      try {
        const resp = await callApiService.deleteSelectedCallHistory(confirmedIds, controller.signal);
        if (
          !isMountedRef.current ||
          isLoggingOutRef.current ||
          historyMutationGenRef.current !== mutationGen ||
          getCurrentHistoryScopeKey() !== capturedScopeKey
        ) {
          return { ok: false };
        }

        const requestedCount = confirmedIds.length;
        const deletedCount = resp.deleted_count;
        const isPartial = deletedCount < requestedCount;

        if (!isPartial) {
          const removedSet = new Set(confirmedIds);
          setCallHistory((prev) =>
            prev.filter((item) => item.backendCallId === undefined || !removedSet.has(item.backendCallId)),
          );
        }

        await fetchAndSyncCallHistory({ force: true });

        if (!isMountedRef.current || isLoggingOutRef.current || getCurrentHistoryScopeKey() !== capturedScopeKey) {
          return { ok: false };
        }

        callTabLock.postCrossTabMessage('CALL_HISTORY_UPDATED', {
          deletedCallIds: isPartial ? undefined : confirmedIds,
          reason: 'delete_selected',
        });

        if (deletedCount === 0) {
          toast({
            title: 'No Calls Removed',
            description: 'None of the selected calls could be deleted. History has been refreshed.',
          });
        } else if (isPartial) {
          toast({
            title: 'Partially Deleted',
            description: `Removed ${deletedCount} of ${requestedCount} selected calls. Remaining records were protected or already removed.`,
          });
        } else {
          toast({
            title: 'Selected Calls Removed',
            description: `Removed ${deletedCount} selected call${deletedCount === 1 ? '' : 's'} from your history.`,
          });
        }

        return {
          ok: deletedCount > 0,
          deletedCount,
          requestedCount,
          partial: isPartial,
        };
      } catch (err: unknown) {
        if (
          isAbortedRequestError(err) ||
          !isMountedRef.current ||
          isLoggingOutRef.current ||
          historyMutationGenRef.current !== mutationGen ||
          getCurrentHistoryScopeKey() !== capturedScopeKey
        ) {
          return { ok: false };
        }
        const info = classifyCallHistoryDeleteError(err);
        if (info.isUnsupportedFeature) {
          setIsDeleteHistorySupported(false);
        }
        if (info.shouldRefreshHistory) {
          await fetchAndSyncCallHistory({ force: true }).catch(() => { });
        }
        toast({
          title: 'Delete Failed',
          description: info.message,
          variant: 'destructive',
        });
        return { ok: false, unavailable: info.isUnsupportedFeature, message: info.message };
      } finally {
        if (historyMutationAbortRef.current === controller) {
          historyMutationAbortRef.current = null;
        }
        if (historyMutationGenRef.current === mutationGen) {
          historyMutationInFlightRef.current = false;
          if (isMountedRef.current) {
            setIsDeletingHistory(false);
          }
        }
      }
    },
    [fetchAndSyncCallHistory, getCurrentHistoryScopeKey, toast],
  );

  const clearAllCallHistory = useCallback(async (): Promise<CallHistoryDeleteActionResult> => {
    if (isLoggingOutRef.current || !userRef.current || !apiService.getEffectiveScope(routeCompanySlugRef.current).companySlug) {
      return { ok: false, message: SAFE_ERROR_MESSAGES.SESSION_EXPIRED };
    }

    if (historyMutationInFlightRef.current) {
      return { ok: false, message: 'Another call history deletion is already in progress.' };
    }

    const capturedScopeKey = getCurrentHistoryScopeKey();
    const mutationGen = ++historyMutationGenRef.current;
    historyMutationInFlightRef.current = true;
    setIsDeletingHistory(true);

    historyRequestGenRef.current += 1;
    historyRefreshInFlightRef.current = null;
    historyAbortRef.current?.abort();

    const controller = new AbortController();
    historyMutationAbortRef.current = controller;

    try {
      const resp = await callApiService.clearAllCallHistory(controller.signal);
      if (
        !isMountedRef.current ||
        isLoggingOutRef.current ||
        historyMutationGenRef.current !== mutationGen ||
        getCurrentHistoryScopeKey() !== capturedScopeKey
      ) {
        return { ok: false };
      }

      setCallHistory((prev) =>
        prev.filter((item) => !getCallHistoryDeletionEligibility(item, activeCallRef.current).eligible),
      );
      await fetchAndSyncCallHistory({ force: true });

      if (!isMountedRef.current || isLoggingOutRef.current || getCurrentHistoryScopeKey() !== capturedScopeKey) {
        return { ok: false };
      }

      callTabLock.postCrossTabMessage('CALL_HISTORY_UPDATED', {
        clearedAll: true,
        reason: 'clear_all',
      });

      toast({
        title: resp.deleted_count > 0 ? 'Call History Cleared' : 'Nothing to Clear',
        description:
          resp.deleted_count > 0
            ? `Removed ${resp.deleted_count} completed, rejected, or missed call${resp.deleted_count === 1 ? '' : 's'} from your history.`
            : 'No eligible completed, rejected, or missed calls were removed. Active and ringing calls remain protected.',
      });

      return { ok: true, deletedCount: resp.deleted_count };
    } catch (err: unknown) {
      if (
        isAbortedRequestError(err) ||
        !isMountedRef.current ||
        isLoggingOutRef.current ||
        historyMutationGenRef.current !== mutationGen ||
        getCurrentHistoryScopeKey() !== capturedScopeKey
      ) {
        return { ok: false };
      }
      const info = classifyCallHistoryDeleteError(err);
      if (info.isUnsupportedFeature) {
        setIsDeleteHistorySupported(false);
      }
      if (info.shouldRefreshHistory) {
        await fetchAndSyncCallHistory({ force: true }).catch(() => { });
      }
      toast({
        title: 'Clear History Failed',
        description: info.message,
        variant: 'destructive',
      });
      return { ok: false, unavailable: info.isUnsupportedFeature, message: info.message };
    } finally {
      if (historyMutationAbortRef.current === controller) {
        historyMutationAbortRef.current = null;
      }
      if (historyMutationGenRef.current === mutationGen) {
        historyMutationInFlightRef.current = false;
        if (isMountedRef.current) {
          setIsDeletingHistory(false);
        }
      }
    }
  }, [fetchAndSyncCallHistory, getCurrentHistoryScopeKey, toast]);

  const resetCallResources = useCallback(async () => {
    timerManagerRef.current?.bumpGeneration();
    timerManagerRef.current?.clearAllTimers();
    recoveryInFlightRef.current = false;
    lastJoinSessionRef.current = null;
    callRingtoneService.stop();
    screenShareCoordinatorRef.current?.reset();
    activeScreenLockGenRef.current = undefined;
    setScreenShareState('idle');
    setScreenShareInfo(null);
    setScreenShareError(null);
    setIsScreenShareServiceUnavailable(false);
    setMediaErrorMessage(null);
    setIsEndingCall(false);
    isSpeakerMutedRef.current = false;
    setIsSpeakerMuted(false);
    const wasMinimized = callPresentationModeRef.current !== DEFAULT_CALL_PRESENTATION_MODE;
    pipOpGuardRef.current.cancelPending();
    if (documentPiPWindowRef.current) {
      const winToClose = documentPiPWindowRef.current;
      const listener = documentPiPPageHideListenerRef.current;
      if (listener) {
        try {
          winToClose.removeEventListener('pagehide', listener);
        } catch {
          // Ignore stale listener cleanup error
        }
        documentPiPPageHideListenerRef.current = null;
      }
      documentPiPWindowRef.current = null;
      setDocumentPiPWindow(null);
      safelyCloseDocumentPiPWindow(winToClose);
    }
    if (nativePiPVideoElRef.current) {
      void safelyExitOwnedNativePiP(nativePiPVideoElRef.current);
    }
    pipOpGuardRef.current.clearOwnership();
    setIsPiPOpening(false);
    previousModeBeforePiPRef.current = 'expanded';
    callPresentationModeRef.current = DEFAULT_CALL_PRESENTATION_MODE;
    setCallPresentationMode(DEFAULT_CALL_PRESENTATION_MODE);
    if (wasMinimized) {
      logCallDiagnostic({
        callId: activeCallRef.current?.backendCallId ?? activeCallRef.current?.callId,
        side: 'system',
        event: 'PIP_CLEANUP_COMPLETED',
      });
    }
    if (floatingCallPositionStore.clearAll()) {
      logCallDiagnostic({
        callId: activeCallRef.current?.backendCallId ?? activeCallRef.current?.callId,
        side: 'system',
        event: 'FLOATING_POSITION_RESET',
      });
    }
    resetTimer();
    await livekitService.disconnect();
    logCallDiagnostic({
      side: 'system',
      event: 'Cleanup completed',
    });
  }, [resetTimer]);

  // Ensure all timers are cleared and active screen-share locks are released if provider unmounts
  useEffect(() => {
    const manager = timerManagerRef.current;
    const coordinator = screenShareCoordinatorRef.current;
    return () => {
      manager?.bumpGeneration();
      manager?.clearAllTimers();
      const unmountCall = activeCallRef.current;
      const unmountCallId =
        unmountCall?.backendCallId ?? (unmountCall ? Number(unmountCall.callId) : undefined);
      if (
        unmountCallId &&
        Number.isFinite(unmountCallId) &&
        unmountCallId > 0 &&
        coordinator?.isLocallyOwningLock(unmountCallId)
      ) {
        void coordinator.stop({
          lockGeneration: activeScreenLockGenRef.current,
          sendStopApi: true,
          unpublishLocalScreen: async () => {
            await livekitService.setScreenShareEnabled(false);
          },
          releaseBackendLock: (cid, backendLockGeneration) =>
            callApiService.stopScreenShare(cid, undefined, backendLockGeneration),
        });
      }
    };
  }, []);

  // Subscribe to LiveKit room snapshots once on mount
  useEffect(() => {
    const unsubSnapshot = livekitService.subscribe((next) => {
      setRoomSnapshot(next);

      const currentCall = activeCallRef.current;
      if (!currentCall) return;

      // Clean up if LiveKit room was deleted or participant permanently removed server-side
      if (
        next.connectionState === ConnectionState.Disconnected &&
        (next.disconnectReason === DisconnectReason.ROOM_DELETED ||
          next.disconnectReason === DisconnectReason.PARTICIPANT_REMOVED ||
          next.disconnectReason === DisconnectReason.DUPLICATE_IDENTITY)
      ) {
        const reasonName = DisconnectReason[next.disconnectReason] || 'UNKNOWN';
        const isDuplicateIdentity =
          next.disconnectReason === DisconnectReason.DUPLICATE_IDENTITY;
        logCallDiagnostic({
          callId: currentCall.backendCallId ?? currentCall.callId,
          side: currentCall.direction === 'incoming' ? 'receiver' : 'caller',
          event: isDuplicateIdentity ? 'Duplicate identity detected' : 'Disconnect detected',
          prevState: currentCall.status,
          nextState: 'ended',
          detail: {
            terminationSource: `livekit:${reasonName}`,
            disconnectReasonCode: next.disconnectReason,
          },
        });
        if (currentCall.backendCallId) {
          acceptedCallIdsRef.current.delete(currentCall.backendCallId);
        }
        sessionInstanceRef.current += 1;
        attemptAbortControllerRef.current?.abort();
        attemptAbortControllerRef.current = null;
        intentionalTerminationRef.current = true;
        timerManagerRef.current?.bumpGeneration();
        timerManagerRef.current?.clearAllTimers();
        recoveryInFlightRef.current = false;
        lastJoinSessionRef.current = null;
        callRingtoneService.stop();
        callTabLock.clearRefreshRecoveryCandidate();
        // Do NOT call leave/end on backend for DUPLICATE_IDENTITY so valid owner remains connected
        void callTabLock.releaseOwnership({
          backendCallId: currentCall.backendCallId,
          generation: activeOwnershipGenerationRef.current,
          reason: isDuplicateIdentity ? 'duplicate_identity' : `livekit_${reasonName}`,
        });
        activeOwnershipGenerationRef.current = undefined;
        activeCallRef.current = null;
        setActiveCall(null);
        void resetCallResources();
        if (isDuplicateIdentity) {
          showDedupedToast('duplicate-identity', {
            title: 'Call Disconnected',
            description: SAFE_ERROR_MESSAGES.CALL_ACTIVE_OTHER_TAB_OR_DEVICE,
            variant: 'destructive',
          });
        }
        refreshCallHistory().catch(() => { });
        return;
      }

      const ownsCallForRecovery = callTabLock.verifyOwnership({
        backendCallId: currentCall.backendCallId,
        generation: activeOwnershipGenerationRef.current,
      });

      if (
        next.connectionState === ConnectionState.Disconnected &&
        !ownsCallForRecovery &&
        lastJoinSessionRef.current?.callId === currentCall.backendCallId
      ) {
        logCallDiagnostic({
          callId: currentCall.backendCallId ?? currentCall.callId,
          side: currentCall.direction === 'incoming' ? 'receiver' : 'caller',
          event: 'Recovery blocked for secondary tab',
          detail: { source: 'livekit_snapshot' },
        });
        return;
      }

      // Recoverable drop (e.g., laptop wake / background signal timeout): re-join without tearing down
      if (
        canAttemptCallRecovery({
          call: currentCall,
          connectionState: next.connectionState,
          disconnectReason: next.disconnectReason,
          recoveryInFlight: recoveryInFlightRef.current,
          isLoggingOut: isLoggingOutRef.current,
          intentionalTermination: intentionalTerminationRef.current,
          lastJoinedCallId: lastJoinSessionRef.current?.callId,
          recoveryAttempts: lastJoinSessionRef.current?.recoveryAttempts ?? 0,
          hasTabOwnership: ownsCallForRecovery,
        })
      ) {
        const sessionInfo = lastJoinSessionRef.current;
        if (sessionInfo && currentCall.backendCallId === sessionInfo.callId) {
          recoveryInFlightRef.current = true;
          sessionInfo.recoveryAttempts += 1;
          const recoveryGen = timerManagerRef.current?.getGeneration() ?? 0;
          const sessionGen = sessionInstanceRef.current;
          const recoveryLockGen = activeOwnershipGenerationRef.current;
          const recoveryController = new AbortController();
          attemptAbortControllerRef.current = recoveryController;
          const preservedMicEnabled = !lastJoinedMediaPrefsRef.current.isMuted;
          const preservedCameraEnabled =
            sessionInfo.callType === 'video' && lastJoinedMediaPrefsRef.current.isCameraOn;

          logCallDiagnostic({
            callId: sessionInfo.callId,
            side: currentCall.direction === 'incoming' ? 'receiver' : 'caller',
            event: 'Recovery started',
            prevState: currentCall.status,
            nextState: 'reconnecting',
            detail: {
              attempt: sessionInfo.recoveryAttempts,
              disconnectReason:
                next.disconnectReason !== undefined
                  ? DisconnectReason[next.disconnectReason]
                  : 'NONE',
              preservedMicEnabled,
              preservedCameraEnabled,
            },
          });
          setActiveCall((prev) =>
            prev &&
            prev.backendCallId === sessionInfo.callId &&
            sessionInstanceRef.current === sessionGen
              ? {
                ...prev,
                status: 'reconnecting',
                statusMessage: 'Reconnecting call after network interruption...',
                isRoomConnected: false,
                isTransportConnected: false,
              }
              : prev,
          );
          void (async () => {
            try {
              const tokenResp = await callApiService.joinCall(
                sessionInfo.callId,
                recoveryController.signal,
              );
              if (
                recoveryController.signal.aborted ||
                isLoggingOutRef.current ||
                intentionalTerminationRef.current ||
                sessionInstanceRef.current !== sessionGen ||
                activeCallRef.current?.backendCallId !== sessionInfo.callId ||
                timerManagerRef.current?.getGeneration() !== recoveryGen ||
                !callTabLock.verifyOwnership({
                  backendCallId: sessionInfo.callId,
                  generation: activeOwnershipGenerationRef.current,
                })
              ) {
                return;
              }
              const connectRes = await livekitService.connect(
                tokenResp.livekit_url,
                tokenResp.token,
                {
                  callId: sessionInfo.callId,
                  callType: sessionInfo.callType,
                  audioDeviceId: selectedAudioInputIdRef.current || undefined,
                  videoDeviceId: selectedVideoDeviceIdRef.current || undefined,
                  initialMicEnabled: preservedMicEnabled,
                  initialCameraEnabled: preservedCameraEnabled,
                  signal: recoveryController.signal,
                },
              );
              if (connectRes.cameraUnavailableMessage) {
                setMediaErrorMessage(connectRes.cameraUnavailableMessage);
              }
              if (
                lastJoinSessionRef.current?.callId === sessionInfo.callId &&
                timerManagerRef.current?.getGeneration() === recoveryGen &&
                sessionInstanceRef.current === sessionGen
              ) {
                lastJoinSessionRef.current.recoveryAttempts = 0;
                logCallDiagnostic({
                  callId: sessionInfo.callId,
                  side: currentCall.direction === 'incoming' ? 'receiver' : 'caller',
                  event: 'Recovery result',
                  nextState: 'connected',
                  detail: { outcome: 'rejoined' },
                });
              }
            } catch (err: unknown) {
              if (
                isAbortedRequestError(err) ||
                err instanceof StaleCallSessionError ||
                recoveryController.signal.aborted ||
                isLoggingOutRef.current ||
                intentionalTerminationRef.current ||
                sessionInstanceRef.current !== sessionGen
              ) {
                return;
              }
              if (isTerminatedCallError(err)) {
                if (
                  sessionInstanceRef.current !== sessionGen ||
                  activeCallRef.current?.backendCallId !== sessionInfo.callId
                ) {
                  return;
                }
                terminatedCallIdsRef.current.add(sessionInfo.callId);
                acceptedCallIdsRef.current.delete(sessionInfo.callId);
                sessionInstanceRef.current += 1;
                intentionalTerminationRef.current = true;
                lastJoinSessionRef.current = null;
                callTabLock.clearRefreshRecoveryCandidate();
                void callTabLock.releaseOwnership({
                  backendCallId: sessionInfo.callId,
                  generation: recoveryLockGen,
                  reason: 'livekit_recovery_terminated',
                });
                if (activeOwnershipGenerationRef.current === recoveryLockGen) {
                  activeOwnershipGenerationRef.current = undefined;
                }
                activeCallRef.current = null;
                setActiveCall(null);
                void resetCallResources();
                refreshCallHistory().catch(() => { });
                showDedupedToast(`ended-${sessionInfo.callId}`, {
                  title: 'Call Ended',
                  description: SAFE_ERROR_MESSAGES.CALL_ALREADY_ENDED,
                });
                logCallDiagnostic({
                  callId: sessionInfo.callId,
                  side: currentCall.direction === 'incoming' ? 'receiver' : 'caller',
                  event: 'Recovery result',
                  nextState: 'ended',
                  detail: { outcome: 'terminated' },
                });
                return;
              }
              if (shouldStopCallRecovery(err)) {
                sessionInfo.recoveryAttempts = 2;
              }
              if (
                activeCallRef.current?.backendCallId === sessionInfo.callId &&
                timerManagerRef.current?.getGeneration() === recoveryGen &&
                sessionInstanceRef.current === sessionGen
              ) {
                const safeRecoveryMsg = mapCallErrorMessage(err, 'join');
                logCallDiagnostic({
                  callId: sessionInfo.callId,
                  side: currentCall.direction === 'incoming' ? 'receiver' : 'caller',
                  event: 'Recovery result',
                  nextState: 'error',
                  detail: { outcome: 'failed', reason: sanitizeErrorForDiagnostic(err) },
                });
                const prevCall = activeCallRef.current;
                const willRemainEligibleForRetry = Boolean(prevCall?.isAccepted);
                if (!willRemainEligibleForRetry) {
                  void callTabLock.releaseOwnership({
                    backendCallId: sessionInfo.callId,
                    generation: recoveryLockGen,
                    reason: 'recovery_abandoned',
                  });
                  if (activeOwnershipGenerationRef.current === recoveryLockGen) {
                    activeOwnershipGenerationRef.current = undefined;
                  }
                }
                setActiveCall((prev) =>
                  prev && prev.backendCallId === sessionInfo.callId
                    ? buildRecoveryStopErrorSession(prev, safeRecoveryMsg)
                    : prev,
                );
              }
            } finally {
              if (attemptAbortControllerRef.current === recoveryController) {
                attemptAbortControllerRef.current = null;
              }
              recoveryInFlightRef.current = false;
            }
          })();
          return;
        }
      }

      if (next.isRoomConnected) {
        lastJoinedMediaPrefsRef.current = {
          isMuted: next.isMuted,
          isCameraOn: next.isCameraOn,
        };
      }

      if (next.isRoomConnected && lastJoinSessionRef.current?.callId === currentCall.backendCallId) {
        lastJoinSessionRef.current.recoveryAttempts = 0;
        callTabLock.updateOwnershipCall({
          backendCallId: currentCall.backendCallId,
          state: next.hasRemoteParticipants ? 'connected' : 'connecting',
          generation: activeOwnershipGenerationRef.current,
        });
      }

      const timerDisposition = shouldClearSetupTimersOnSnapshot({
        call: currentCall,
        isRoomConnected: next.isRoomConnected,
        hasRemoteParticipants: next.hasRemoteParticipants,
      });
      if (timerDisposition.clearRinging || timerDisposition.clearConnecting) {
        const clearedRinging = timerDisposition.clearRinging
          ? timerManagerRef.current?.clearTimer('ringing') ?? false
          : false;
        const clearedConnecting = timerDisposition.clearConnecting
          ? timerManagerRef.current?.clearTimer('connecting') ?? false
          : false;
        if (clearedRinging || clearedConnecting) {
          logCallDiagnostic({
            callId: currentCall.backendCallId ?? currentCall.callId,
            side: currentCall.direction === 'incoming' ? 'receiver' : 'caller',
            event: 'Setup timers cleared on LiveKit room connection',
            detail: {
              clearedRinging,
              clearedConnecting,
            },
          });
        }
      }

      if (!next.remoteScreenShare) {
        setScreenShareError((prevErr) =>
          prevErr === SCREEN_SHARE_OCCUPIED_MESSAGE ? null : prevErr,
        );
      }

      const newlyDiscoveredIds: string[] = [];

      setActiveCall((prev) => {
        if (!prev) return prev;

        const remoteById = new Map<string, (typeof next.remoteParticipants)[number]>();
        next.remoteParticipants.forEach((rp) => {
          remoteById.set(rp.identity, rp);
          const extracted = extractNumericUserIdFromIdentity(rp.identity, rp.metadata);
          if (extracted && !remoteById.has(extracted)) {
            remoteById.set(extracted, rp);
          }
        });
        const seenParticipantIds = new Set<string>();

        const updatedParticipants: CallParticipantInfo[] = [];
        prev.participants.forEach((p) => {
          if (p.isLocal) {
            seenParticipantIds.add(String(p.userId));
            updatedParticipants.push({
              ...p,
              stream: next.localStream,
              videoStream: next.localVideoStream,
              audioStream: next.localAudioStream,
              isMuted: next.isMuted,
              isCameraOn: next.isCameraOn,
              isScreenSharing: next.isScreenSharing,
              connectionState: next.isRoomConnected
                ? 'connected'
                : next.connectionState === ConnectionState.Reconnecting ||
                  next.connectionState === ConnectionState.SignalReconnecting
                  ? 'reconnecting'
                  : 'connecting',
            });
            return;
          }

          const normalizedParticipantId =
            extractNumericUserIdFromIdentity(p.userId) || String(p.userId);
          if (seenParticipantIds.has(normalizedParticipantId)) {
            return;
          }
          seenParticipantIds.add(normalizedParticipantId);

          const remoteMatch =
            remoteById.get(p.userId) ?? remoteById.get(normalizedParticipantId);
          if (remoteMatch) {
            const resolved = resolveBestParticipantName(normalizedParticipantId, {
              chatId: prev.chatId,
              livekitName: remoteMatch.name,
              existingName: p.name,
              sources: {
                availableUsers: availableUsersRef.current,
                chats: chatsRef.current,
                employeeCache: resolvedEmployeesRef.current,
              },
            });
            if (!resolved.isResolved && isValidNumericEmployeeId(normalizedParticipantId)) {
              newlyDiscoveredIds.push(normalizedParticipantId);
            }
            updatedParticipants.push({
              ...p,
              userId: normalizedParticipantId,
              name: resolved.isResolved ? resolved.name : p.name,
              avatar: p.avatar || resolved.avatar,
              role: p.role || resolved.role,
              stream: remoteMatch.stream,
              videoStream: remoteMatch.videoStream,
              audioStream: remoteMatch.audioStream,
              isMuted: remoteMatch.isMuted,
              isCameraOn: remoteMatch.isCameraOn,
              isScreenSharing: remoteMatch.isScreenSharing,
              isSpeaking: remoteMatch.isSpeaking,
              connectionState: 'connected',
            });
            return;
          }

          if (p.connectionState === 'connected') {
            updatedParticipants.push({
              ...p,
              userId: normalizedParticipantId,
              stream: null,
              videoStream: null,
              audioStream: null,
              isCameraOn: false,
              isScreenSharing: false,
              isSpeaking: false,
              connectionState: 'left',
            });
            return;
          }

          updatedParticipants.push({
            ...p,
            userId: normalizedParticipantId,
          });
        });

        // Include any dynamic remote participant in the LiveKit room not yet in local list
        next.remoteParticipants.forEach((remoteMatch) => {
          const normalizedRemoteId =
            extractNumericUserIdFromIdentity(remoteMatch.identity, remoteMatch.metadata) ||
            remoteMatch.identity;
          if (
            !seenParticipantIds.has(remoteMatch.identity) &&
            !seenParticipantIds.has(normalizedRemoteId)
          ) {
            seenParticipantIds.add(normalizedRemoteId);
            const resolved = resolveBestParticipantName(normalizedRemoteId, {
              chatId: prev.chatId,
              livekitName: remoteMatch.name,
              sources: {
                availableUsers: availableUsersRef.current,
                chats: chatsRef.current,
                employeeCache: resolvedEmployeesRef.current,
              },
            });
            if (!resolved.isResolved && isValidNumericEmployeeId(normalizedRemoteId)) {
              newlyDiscoveredIds.push(normalizedRemoteId);
            }
            updatedParticipants.push({
              userId: normalizedRemoteId,
              name: resolved.name,
              avatar: resolved.avatar,
              role: resolved.role,
              isLocal: false,
              stream: remoteMatch.stream,
              videoStream: remoteMatch.videoStream,
              audioStream: remoteMatch.audioStream,
              isMuted: remoteMatch.isMuted,
              isCameraOn: remoteMatch.isCameraOn,
              isScreenSharing: remoteMatch.isScreenSharing,
              isSpeaking: remoteMatch.isSpeaking,
              connectionState: 'connected',
            });
          }
        });

        const firstPeer = updatedParticipants.find((p) => !p.isLocal);
        const resolvedChatName =
          prev.callMode === 'individual' &&
            firstPeer &&
            !isPlaceholderDisplayName(firstPeer.name, firstPeer.userId) &&
            isPlaceholderDisplayName(prev.chatName, firstPeer.userId)
            ? firstPeer.name
            : prev.chatName;

        // Strictly never mark connected until at least one remote participant is also connected
        const isPeerConnected = next.isRoomConnected && next.hasRemoteParticipants;
        const nextStatus = isPeerConnected
          ? 'connected'
          : next.connectionState === ConnectionState.Reconnecting ||
            next.connectionState === ConnectionState.SignalReconnecting
            ? 'reconnecting'
            : prev.status === 'requesting_media' || prev.status === 'ringing' || prev.status === 'connecting'
              ? prev.status
              : 'connecting';

        if (isPeerConnected && !prev.connectedAt) {
          const cid = `call:${prev.backendCallId ?? prev.callId}`;
          markCallCorrelationTimestamp(cid, 'connected');
          logCallDiagnostic({
            callId: prev.backendCallId ?? prev.callId,
            side: prev.direction === 'incoming' ? 'receiver' : 'caller',
            event: 'Active call established (LiveKit peer connected)',
            prevState: prev.status,
            nextState: nextStatus,
          });
          if (callTabLock.verifyOwnership({ generation: activeOwnershipGenerationRef.current })) {
            callTabLock.updateOwnershipCall({
              backendCallId: prev.backendCallId,
              state: 'connected',
              generation: activeOwnershipGenerationRef.current,
            });
            callTabLock.postCrossTabMessage('CALL_CONNECTED', {
              callId: prev.callId,
              backendCallId: prev.backendCallId,
            });
          }
        }

        const livekitRemotePresenterId = next.remoteScreenShare
          ? extractNumericUserIdFromIdentity(next.remoteScreenShare.presenterId) ||
            next.remoteScreenShare.presenterId
          : null;
        const retainedRemotePresenterId = next.remoteScreenShare
          ? livekitRemotePresenterId
          : prev.remoteScreenPresenterId &&
              updatedParticipants.some(
                (p) =>
                  !p.isLocal &&
                  p.userId === prev.remoteScreenPresenterId &&
                  p.connectionState !== 'left',
              )
            ? prev.remoteScreenPresenterId
            : null;
        const retainedRemotePresenterName = next.remoteScreenShare
          ? next.remoteScreenShare.presenterName
          : retainedRemotePresenterId
            ? prev.remoteScreenPresenterName ?? null
            : null;

        const updatedSession: CallSession = {
          ...prev,
          chatName: resolvedChatName,
          participants: updatedParticipants,
          remoteScreenShare: next.remoteScreenShare,
          remoteScreenPresenterId: retainedRemotePresenterId,
          remoteScreenPresenterName: retainedRemotePresenterName,
          isRoomConnected: next.isRoomConnected,
          isTransportConnected: isPeerConnected,
          isAccepted: prev.isAccepted || isPeerConnected,
          status: nextStatus,
          statusMessage: isPeerConnected ? undefined : prev.statusMessage,
          connectedAt: pickPreservedConnectedAt(
            prev.connectedAt,
            isPeerConnected ? toISTDateTimeISO(getSyncedNowDate()) : undefined,
          ),
        };
        activeCallRef.current = updatedSession;
        return updatedSession;
      });

      if (newlyDiscoveredIds.length > 0) {
        void resolveMissingParticipantNames(newlyDiscoveredIds, currentCall.chatId);
      }
    });

    const unsubScreenEnded = livekitService.subscribeScreenShareEnded(() => {
      void stopScreenShareInternalRef.current({
        nextState: 'stopped',
        lockGeneration: activeScreenLockGenRef.current,
        sendStopApi: true,
      });
    });

    return () => {
      unsubSnapshot();
      unsubScreenEnded();
    };
  }, [refreshCallHistory, resetCallResources, resetTimer, resolveMissingParticipantNames, showDedupedToast, toast]);

  // Subscribe to signaling transport status once on mount
  useEffect(() => {
    return callSignalingService.subscribeStatus((next) => {
      setSignalingStatus((prev) =>
        prev.configured === next.configured &&
          prev.connected === next.connected &&
          prev.reason === next.reason &&
          prev.errorCategory === next.errorCategory
          ? prev
          : next,
      );
    });
  }, []);

  // Connect Socket.IO signaling & load call history on auth; disconnect cleanly on logout;
  // handle same-tab token refresh, company/branch switching, online/offline, pageshow/visibility,
  // coordinated reconnect reconciliation, and provenance-checked backend call events
  useEffect(() => {
    if (!currentAuthUserId) {
      isLoggingOutRef.current = false;
      intentionalTerminationRef.current = false;
      sessionInstanceRef.current += 1;
      attemptAbortControllerRef.current?.abort();
      attemptAbortControllerRef.current = null;
      historyScopeKeyRef.current = '';
      activeEffectiveScopeRef.current = '';
      activeCompanyIdentityRef.current = '';
      activeOwnershipGenerationRef.current = undefined;
      historyAbortRef.current?.abort();
      historyAbortRef.current = null;
      acceptedCallIdsRef.current.clear();
      busyDeclineIdsRef.current.clear();
      terminatedCallIdsRef.current.clear();
      handledElsewhereCallIdsRef.current.clear();
      ringtoneAutoplayRejectedCallsRef.current.clear();
      resolvedEmployeesRef.current.clear();
      employeeLookupEpochRef.current += 1;
      failedEmployeeLookupIdsRef.current.clear();
      inFlightEmployeeLookupsRef.current.clear();
      historyRefreshInFlightRef.current = null;
      historyRequestGenRef.current += 1;
      historyMutationGenRef.current += 1;
      historyMutationAbortRef.current?.abort();
      historyMutationAbortRef.current = null;
      historyMutationInFlightRef.current = false;
      setIsDeletingHistory(false);
      lastJoinSessionRef.current = null;
      callRingtoneService.clearSuppressedHistory();
      callTabLock.clearRefreshRecoveryCandidate();
      void callTabLock.cleanup();
      resetCallResources().catch(() => { });
      setActiveCall((prev) => (prev === null ? prev : null));
      setIncomingCall((prev) => (prev === null ? prev : null));
      setCallHistory([]);
      setHistoryError(null);
      callSignalingService.disconnect();
      return;
    }

    isLoggingOutRef.current = false;
    callRingtoneService.attachInteractionPrimer();

    const syncInitialScope = apiService.getEffectiveScope(routeCompanySlugRef.current);
    activeEffectiveScopeRef.current = syncInitialScope.scopeKey;
    activeCompanyIdentityRef.current = `${syncInitialScope.companySlug}:${syncInitialScope.companyId || 'c-none'}`;
    callTabLock.initialize({
      userId: currentAuthUserId,
      companySlug: syncInitialScope.companySlug,
      companyId: syncInitialScope.companyId,
      branchId: syncInitialScope.branchId,
    });

    const connectSignalingWithLatestSession = () => {
      const latestScope = apiService.getEffectiveScope(routeCompanySlugRef.current);
      const latestToken = localStorage.getItem('token');
      if (!latestToken || !isTokenValid(latestToken)) {
        callSignalingService.disconnect();
        return false;
      }
      callSignalingService.connect({
        userId: currentAuthUserId,
        token: latestToken,
        companySlug: latestScope.companySlug,
        companyId: latestScope.companyId,
        branchId: latestScope.branchId,
        scopeKey: latestScope.scopeKey,
        tokenResolver: () => localStorage.getItem('token'),
      });
      return true;
    };

    if (!pendingRefreshCandidateRef.current) {
      pendingRefreshCandidateRef.current = callTabLock.peekRefreshRecoveryCandidate();
    }
    const refreshCandidateOnBoot = pendingRefreshCandidateRef.current;
    const recoveryAbortController = refreshCandidateOnBoot ? new AbortController() : null;
    if (refreshCandidateOnBoot) {
      logCallDiagnostic({
        callId: refreshCandidateOnBoot.backendCallId,
        side: 'system',
        event: 'RECOVERY_CANDIDATE_FOUND',
        detail: {
          callType: refreshCandidateOnBoot.callType,
          callMode: refreshCandidateOnBoot.callMode,
        },
      });
    }
    const signalingConnected = connectSignalingWithLatestSession();
    if (signalingConnected && refreshCandidateOnBoot && recoveryAbortController) {
      void (async () => {
        const candidateCallId = refreshCandidateOnBoot.backendCallId;
        const candidateSavedAt = refreshCandidateOnBoot.savedAt;
        const latestScope = apiService.getEffectiveScope(routeCompanySlugRef.current);
        const token = localStorage.getItem('token');
        const tokenValid = Boolean(token && isTokenValid(token));

        let activeResp: Awaited<ReturnType<typeof callApiService.getActiveCall>> | null = null;
        let activeError = false;
        let activeErrorStatus: number | null = null;

        logCallDiagnostic({
          callId: candidateCallId,
          side: 'system',
          event: 'RECOVERY_ACTIVE_CHECK_STARTED',
        });

        try {
          activeResp = await callApiService.getActiveCall(recoveryAbortController.signal);
          logCallDiagnostic({
            callId: candidateCallId,
            side: 'system',
            event: 'RECOVERY_ACTIVE_CHECK_SUCCEEDED',
            detail: { hasActiveCall: activeResp.has_active_call },
          });
        } catch (err: unknown) {
          if (recoveryAbortController.signal.aborted || isAbortedRequestError(err)) {
            logCallDiagnostic({
              callId: candidateCallId,
              side: 'system',
              event: 'RECOVERY_STALE_OPERATION_IGNORED',
              detail: { stage: 'active_check' },
            });
            return;
          }
          activeError = true;
          activeErrorStatus =
            err && typeof err === 'object' && 'status' in err
              ? Number((err as { status?: unknown }).status) || null
              : null;
          logCallDiagnostic({
            callId: candidateCallId,
            side: 'system',
            event: 'RECOVERY_ACTIVE_CHECK_FAILED',
            detail: { status: activeErrorStatus },
          });
        }

        if (
          recoveryAbortController.signal.aborted ||
          isLoggingOutRef.current ||
          activeCallRef.current
        ) {
          return;
        }

        const decision = evaluateActiveCallRecovery({
          candidate: refreshCandidateOnBoot,
          activeCallResponse: activeResp,
          activeCallError: activeError,
          activeCallErrorStatus: activeErrorStatus,
          remoteOwner: callTabLock.getKnownRemoteOwner(),
          userId: currentAuthUserId,
          companySlug: latestScope.companySlug,
          companyId: latestScope.companyId,
          branchId: latestScope.branchId,
          authReady: true,
          tokenValid,
          hasActiveLocalCall: Boolean(activeCallRef.current),
          hasIncomingCall: Boolean(incomingCallRef.current),
          isLifecycleInFlight: acceptInFlightRef.current || startCallInFlightRef.current,
          isLocallyTerminated: terminatedCallIdsRef.current.has(candidateCallId),
          isCancelledOrSuperseded: intentionalTerminationRef.current,
        });

        if (decision.action === 'suppress_clear') {
          pendingRefreshCandidateRef.current = null;
          callTabLock.clearRefreshRecoveryCandidateIfMatches(candidateCallId, candidateSavedAt);
          logCallDiagnostic({
            callId: candidateCallId,
            side: 'system',
            event: 'RECOVERY_AUTO_REJOIN_SUPPRESSED',
            detail: { reason: decision.reason },
          });
          return;
        }

        if (decision.action === 'suppress_keep' || decision.action === 'none') {
          logCallDiagnostic({
            callId: candidateCallId,
            side: 'system',
            event: 'RECOVERY_AUTO_REJOIN_SUPPRESSED',
            detail: { reason: decision.reason },
          });
          return;
        }

        if (decision.action === 'manual_rejoin') {
          pendingRefreshCandidateRef.current = null;
          const historyEntries = await fetchAndSyncCallHistory().catch(() => []);
          if (
            recoveryAbortController.signal.aborted ||
            isLoggingOutRef.current ||
            activeCallRef.current
          ) {
            return;
          }
          const manualSession = buildRestoredRefreshSession({
            candidate: refreshCandidateOnBoot,
            historyEntries,
            remoteOwner: callTabLock.getKnownRemoteOwner(),
            userId: currentAuthUserId,
            userName: userRef.current?.name,
            userAvatar: userRef.current?.profilePhoto,
            companySlug: latestScope.companySlug,
            companyId: latestScope.companyId,
            branchId: latestScope.branchId,
          });
          if (!manualSession) {
            callTabLock.clearRefreshRecoveryCandidateIfMatches(candidateCallId, candidateSavedAt);
            return;
          }
          const safeMsg = decision.message || AUTO_RECOVERY_FALLBACK_MESSAGE;
          const sessionWithMsg: CallSession = {
            ...manualSession,
            errorMessage: safeMsg,
            statusMessage: safeMsg,
          };
          acceptedCallIdsRef.current.add(candidateCallId);
          activeCallRef.current = sessionWithMsg;
          setActiveCall(sessionWithMsg);
          logCallDiagnostic({
            callId: candidateCallId,
            side: 'system',
            event: 'RECOVERY_MANUAL_FALLBACK',
            detail: { reason: decision.reason },
          });
          return;
        }

        // action === 'auto_rejoin'
        logCallDiagnostic({
          callId: candidateCallId,
          side: 'system',
          event: 'RECOVERY_AUTO_REJOIN_ELIGIBLE',
          detail: { reason: decision.reason },
        });

        const lockResult = await callTabLock.acquireOwnership({
          callId: String(candidateCallId),
          backendCallId: candidateCallId,
          state: 'reconnecting',
          reason: 'auto_refresh_recovery',
          allowReuseForCall: false,
        });
        if (!lockResult.acquired || !lockResult.ownership) {
          logCallDiagnostic({
            callId: candidateCallId,
            side: 'system',
            event: 'RECOVERY_AUTO_REJOIN_SUPPRESSED',
            detail: { reason: lockResult.reason },
          });
          return;
        }
        const lockGen = lockResult.ownership.generation;
        if (!lockResult.ownership.hasWebLock) {
          // Without Web Locks API, localStorage read-modify-write is not strictly atomic across
          // simultaneous cold-boot tabs. Fall back to conservative Manual Retry Join.
          await callTabLock.releaseOwnership({
            backendCallId: candidateCallId,
            generation: lockGen,
            reason: 'auto_recovery_no_web_locks',
          });
          const historyEntries = await fetchAndSyncCallHistory().catch(() => []);
          if (
            recoveryAbortController.signal.aborted ||
            isLoggingOutRef.current ||
            activeCallRef.current
          ) {
            return;
          }
          const manualSession = buildRestoredRefreshSession({
            candidate: refreshCandidateOnBoot,
            historyEntries,
            remoteOwner: callTabLock.getKnownRemoteOwner(),
            userId: currentAuthUserId,
            userName: userRef.current?.name,
            userAvatar: userRef.current?.profilePhoto,
            companySlug: latestScope.companySlug,
            companyId: latestScope.companyId,
            branchId: latestScope.branchId,
          });
          if (!manualSession) {
            callTabLock.clearRefreshRecoveryCandidateIfMatches(candidateCallId, candidateSavedAt);
            return;
          }
          const sessionWithMsg: CallSession = {
            ...manualSession,
            errorMessage: AUTO_RECOVERY_FALLBACK_MESSAGE,
            statusMessage: AUTO_RECOVERY_FALLBACK_MESSAGE,
          };
          acceptedCallIdsRef.current.add(candidateCallId);
          activeCallRef.current = sessionWithMsg;
          setActiveCall(sessionWithMsg);
          logCallDiagnostic({
            callId: candidateCallId,
            side: 'system',
            event: 'RECOVERY_MANUAL_FALLBACK',
            detail: { reason: 'no_web_locks_exclusivity' },
          });
          return;
        }
        activeOwnershipGenerationRef.current = lockGen;
        logCallDiagnostic({
          callId: candidateCallId,
          side: 'system',
          event: 'RECOVERY_OWNERSHIP_ACQUIRED',
        });

        // Revalidate TTL, scope, termination, and cancellation after async ownership claim
        const stillValidCandidate = callTabLock.peekRefreshRecoveryCandidate();
        if (
          !stillValidCandidate ||
          stillValidCandidate.backendCallId !== candidateCallId ||
          recoveryAbortController.signal.aborted ||
          isLoggingOutRef.current ||
          intentionalTerminationRef.current ||
          terminatedCallIdsRef.current.has(candidateCallId) ||
          activeCallRef.current
        ) {
          await callTabLock.releaseOwnership({
            backendCallId: candidateCallId,
            generation: lockGen,
            reason: 'auto_recovery_stale_after_lock',
          });
          if (activeOwnershipGenerationRef.current === lockGen) {
            activeOwnershipGenerationRef.current = undefined;
          }
          logCallDiagnostic({
            callId: candidateCallId,
            side: 'system',
            event: 'RECOVERY_STALE_OPERATION_IGNORED',
            detail: { stage: 'after_ownership' },
          });
          return;
        }

        const autoSession = buildAutoRejoinSession({
          candidate: stillValidCandidate,
          activeCallResponse: activeResp!,
          userId: currentAuthUserId,
          userName: userRef.current?.name,
          userAvatar: userRef.current?.profilePhoto,
        });
        pendingRefreshCandidateRef.current = null;
        acceptedCallIdsRef.current.add(candidateCallId);
        intentionalTerminationRef.current = false;
        const sessionGen = ++sessionInstanceRef.current;
        attemptAbortControllerRef.current?.abort();
        const attemptController = new AbortController();
        attemptAbortControllerRef.current = attemptController;
        activeCallRef.current = autoSession;
        setActiveCall(autoSession);

        logCallDiagnostic({
          callId: candidateCallId,
          side: 'system',
          event: 'RECOVERY_JOIN_STARTED',
        });

        try {
          await joinAndConnectLiveKitRef.current(
            candidateCallId,
            autoSession.callType,
            true,
            sessionGen,
            attemptController.signal,
            lockGen,
            { initialMicEnabled: false, initialCameraEnabled: false },
          );
          if (sessionInstanceRef.current === sessionGen) {
            logCallDiagnostic({
              callId: candidateCallId,
              side: 'system',
              event: 'RECOVERY_JOIN_SUCCEEDED',
            });
            logCallDiagnostic({
              callId: candidateCallId,
              side: 'system',
              event: 'RECOVERY_ROOM_CONNECTED',
            });
            logCallDiagnostic({
              callId: candidateCallId,
              side: 'system',
              event: 'RECOVERY_COMPLETED',
            });
          }
        } catch (joinErr: unknown) {
          if (
            isAbortedRequestError(joinErr) ||
            joinErr instanceof StaleCallSessionError ||
            attemptController.signal.aborted ||
            sessionInstanceRef.current !== sessionGen ||
            isLoggingOutRef.current ||
            intentionalTerminationRef.current
          ) {
            logCallDiagnostic({
              callId: candidateCallId,
              side: 'system',
              event: 'RECOVERY_CANCELLED',
            });
            return;
          }
          if (isTerminatedCallError(joinErr)) {
            callTabLock.clearRefreshRecoveryCandidateIfMatches(candidateCallId, candidateSavedAt);
            await callTabLock.releaseOwnership({
              backendCallId: candidateCallId,
              generation: lockGen,
              reason: 'auto_recovery_terminated',
            });
            if (activeOwnershipGenerationRef.current === lockGen) {
              activeOwnershipGenerationRef.current = undefined;
            }
            await resetCallResources();
            if (sessionInstanceRef.current === sessionGen) {
              activeCallRef.current = null;
              setActiveCall(null);
            }
            return;
          }
          callTabLock.updateOwnershipCall({
            backendCallId: candidateCallId,
            state: 'error',
            generation: lockGen,
          });
          setActiveCall((prev) =>
            prev && sessionInstanceRef.current === sessionGen
              ? {
                  ...prev,
                  status: 'error',
                  errorMessage: AUTO_RECOVERY_FALLBACK_MESSAGE,
                  statusMessage: AUTO_RECOVERY_FALLBACK_MESSAGE,
                  isRoomConnected: false,
                  isTransportConnected: false,
                }
              : prev,
          );
          logCallDiagnostic({
            callId: candidateCallId,
            side: 'system',
            event: 'RECOVERY_MANUAL_FALLBACK',
            detail: { reason: sanitizeErrorForDiagnostic(joinErr) },
          });
        }
      })();
    } else if (signalingConnected) {
      void fetchAndSyncCallHistory().catch(() => { });
    }

    const resetScopedCallData = (clearActiveForCrossCompany: boolean) => {
      historyScopeKeyRef.current = '';
      historyRequestGenRef.current += 1;
      historyMutationGenRef.current += 1;
      historyMutationAbortRef.current?.abort();
      historyMutationAbortRef.current = null;
      historyMutationInFlightRef.current = false;
      setIsDeletingHistory(false);
      setIsDeleteHistorySupported(
        callApiService.isDeleteHistorySupported && callApiService.isBulkClearHistorySupported,
      );
      historyRefreshInFlightRef.current = null;
      historyAbortRef.current?.abort();
      employeeLookupEpochRef.current += 1;
      resolvedEmployeesRef.current.clear();
      failedEmployeeLookupIdsRef.current.clear();
      inFlightEmployeeLookupsRef.current.clear();
      setCallHistory([]);
      setHistoryError(null);

      if (clearActiveForCrossCompany) {
        recoveryAbortController?.abort();
        pendingRefreshCandidateRef.current = null;
        clearCallDiagnostics();
        const prevActive = activeCallRef.current;
        const prevIncoming = incomingCallRef.current;
        const ownsPrevCall = prevActive
          ? callTabLock.verifyOwnership({
              backendCallId: prevActive.backendCallId,
              generation: activeOwnershipGenerationRef.current,
            })
          : false;
        sessionInstanceRef.current += 1;
        attemptAbortControllerRef.current?.abort();
        attemptAbortControllerRef.current = null;
        intentionalTerminationRef.current = true;
        callTabLock.clearRefreshRecoveryCandidate();
        if (prevIncoming) {
          callRingtoneService.stop(prevIncoming.callId, true);
          callTabLock.releaseRingtoneOwnership(prevIncoming.callId, 'company_changed');
          incomingCallRef.current = null;
          setIncomingCall(null);
        }
        if (prevActive) {
          const prevId = prevActive.backendCallId ?? Number(prevActive.callId);
          activeCallRef.current = null;
          setActiveCall(null);
          resetCallResources().catch(() => { });
          if (ownsPrevCall && Number.isFinite(prevId) && prevId > 0) {
            if (prevActive.callMode === 'group') {
              callApiService.leaveCall(prevId).catch(() => { });
            } else if (prevActive.status !== 'error') {
              callApiService.endCall(prevId).catch(() => { });
            }
          }
        }
        activeOwnershipGenerationRef.current = undefined;
      }
    };

    const reconcileSessionAndScope = (trigger: string, forceHistory: boolean = false) => {
      if (isLoggingOutRef.current || !userRef.current) return;

      const nextScope = apiService.getEffectiveScope(routeCompanySlugRef.current);
      const nextCompanyIdentity = `${nextScope.companySlug}:${nextScope.companyId || 'c-none'}`;
      const prevScopeKey = activeEffectiveScopeRef.current;
      const prevCompanyIdentity = activeCompanyIdentityRef.current;

      const companyChanged =
        Boolean(prevCompanyIdentity) &&
        Boolean(nextCompanyIdentity) &&
        prevCompanyIdentity !== nextCompanyIdentity;
      const branchChanged = prevScopeKey !== nextScope.scopeKey;

      if (companyChanged || branchChanged) {
        logCallDiagnostic({
          side: 'system',
          event: 'Scope change',
          detail: {
            trigger,
            companyChanged,
            branchChanged: !companyChanged && branchChanged,
          },
        });
        resetScopedCallData(companyChanged);
        activeEffectiveScopeRef.current = nextScope.scopeKey;
        activeCompanyIdentityRef.current = nextCompanyIdentity;
        callTabLock.initialize({
          userId: currentAuthUserId,
          companySlug: nextScope.companySlug,
          companyId: nextScope.companyId,
          branchId: nextScope.branchId,
        });
      }

      const rawToken = localStorage.getItem('token');
      if (!rawToken || !isTokenValid(rawToken)) {
        logCallDiagnostic({
          side: 'system',
          event: 'Recovery suppressed',
          detail: { trigger, reason: 'missing_or_expired_token' },
        });
        callSignalingService.disconnect();
        return;
      }

      connectSignalingWithLatestSession();
      if (forceHistory || companyChanged || branchChanged) {
        refreshCallHistory().catch(() => { });
      }
    };

    // Single coalesced resumption pipeline preventing duplicate /join & /history requests
    // when simultaneous online, visibilitychange, pageshow, and reconnect events fire
    const reconcileAfterResume = async (
      trigger: 'online' | 'visibilitychange' | 'pageshow' | 'socket_reconnect',
    ): Promise<void> => {
      if (isLoggingOutRef.current || !userRef.current) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        logCallDiagnostic({
          side: 'system',
          event: 'Recovery suppressed',
          detail: { trigger, reason: 'browser_offline' },
        });
        return;
      }

      const now = Date.now();
      if (reconcileInFlightRef.current) {
        return reconcileInFlightRef.current;
      }
      if (trigger !== 'socket_reconnect' && now - lastReconcileAtRef.current < 300) {
        return;
      }
      lastReconcileAtRef.current = now;

      const task = (async () => {
        const rawToken = localStorage.getItem('token');
        if (!rawToken || !isTokenValid(rawToken)) {
          logCallDiagnostic({
            side: 'system',
            event: 'Recovery suppressed',
            detail: { trigger, reason: 'invalid_or_expired_token' },
          });
          callSignalingService.disconnect();
          return;
        }

        reconcileSessionAndScope(trigger, false);
        callSignalingService.setNetworkOnline(true);

        if (trigger === 'socket_reconnect' || trigger === 'online' || trigger === 'pageshow') {
          try {
            const entries = await fetchAndSyncCallHistory();
            const { clearIncoming, clearActiveRinging } = reconcileRingingWithHistory(
              incomingCallRef.current,
              activeCallRef.current,
              entries,
            );
            if (clearIncoming) {
              if (incomingCallRef.current?.callId) {
                callRingtoneService.stop(incomingCallRef.current.callId, true);
              }
              setIncomingCall(null);
            }
            if (clearActiveRinging) {
              const staleActive = activeCallRef.current;
              const staleBackendId = staleActive?.backendCallId;
              const staleLockGen = activeOwnershipGenerationRef.current;
              intentionalTerminationRef.current = true;
              sessionInstanceRef.current += 1;
              if (staleBackendId) {
                terminatedCallIdsRef.current.add(staleBackendId);
                acceptedCallIdsRef.current.delete(staleBackendId);
              }
              callTabLock.clearRefreshRecoveryCandidate();
              void callTabLock.releaseOwnership({
                backendCallId: staleBackendId,
                generation: staleLockGen,
                reason: 'history_reconcile_terminated',
              });
              if (activeOwnershipGenerationRef.current === staleLockGen) {
                activeOwnershipGenerationRef.current = undefined;
              }
              activeCallRef.current = null;
              setActiveCall(null);
              resetCallResources().catch(() => { });
            }
          } catch {
            // Transient history reconciliation error leaves call state untouched
          }
        }

        const currentCall = activeCallRef.current;
        if (
          !currentCall ||
          ['error', 'ended', 'rejected', 'missed'].includes(currentCall.status)
        ) {
          return;
        }

        if (document.visibilityState === 'visible') {
          livekitService.resumePlaybackAndSync().catch(() => { });
        }

        const snap = livekitService.getSnapshot();
        if (snap.connectionState !== ConnectionState.Disconnected) {
          logCallDiagnostic({
            callId: currentCall.backendCallId ?? currentCall.callId,
            side: currentCall.direction === 'incoming' ? 'receiver' : 'caller',
            event: 'LiveKit connection preserved',
            detail: { trigger, livekitState: snap.connectionState },
          });
          return;
        }

        const sessionInfo = lastJoinSessionRef.current;
        const ownsForResume = callTabLock.verifyOwnership({
          backendCallId: currentCall.backendCallId,
          generation: activeOwnershipGenerationRef.current,
        });
        if (!ownsForResume) {
          logCallDiagnostic({
            callId: currentCall.backendCallId ?? currentCall.callId,
            side: 'system',
            event: 'Recovery blocked for secondary tab',
            detail: { trigger },
          });
          return;
        }
        if (
          !canAttemptCallRecovery({
            call: currentCall,
            connectionState: snap.connectionState,
            disconnectReason: snap.disconnectReason,
            recoveryInFlight: recoveryInFlightRef.current,
            isLoggingOut: isLoggingOutRef.current,
            intentionalTermination: intentionalTerminationRef.current,
            lastJoinedCallId: sessionInfo?.callId,
            recoveryAttempts: sessionInfo?.recoveryAttempts ?? 0,
            hasTabOwnership: ownsForResume,
          }) ||
          !sessionInfo
        ) {
          logCallDiagnostic({
            callId: currentCall.backendCallId ?? currentCall.callId,
            side: 'system',
            event: 'Recovery suppressed',
            detail: {
              trigger,
              intentionalTermination: intentionalTerminationRef.current,
              recoveryInFlight: recoveryInFlightRef.current,
            },
          });
          return;
        }

        recoveryInFlightRef.current = true;
        sessionInfo.recoveryAttempts += 1;
        const recoveryGen = timerManagerRef.current?.getGeneration() ?? 0;
        const sessionGen = sessionInstanceRef.current;
        const resumeLockGen = activeOwnershipGenerationRef.current;
        const recoveryController = new AbortController();
        attemptAbortControllerRef.current = recoveryController;
        const preservedMicEnabled = !lastJoinedMediaPrefsRef.current.isMuted;
        const preservedCameraEnabled =
          sessionInfo.callType === 'video' && lastJoinedMediaPrefsRef.current.isCameraOn;

        logCallDiagnostic({
          callId: sessionInfo.callId,
          side: currentCall.direction === 'incoming' ? 'receiver' : 'caller',
          event: 'Recovery started',
          prevState: currentCall.status,
          nextState: 'reconnecting',
          detail: { trigger, attempt: sessionInfo.recoveryAttempts },
        });

        try {
          const tokenResp = await callApiService.joinCall(
            sessionInfo.callId,
            recoveryController.signal,
          );
          if (
            recoveryController.signal.aborted ||
            isLoggingOutRef.current ||
            intentionalTerminationRef.current ||
            sessionInstanceRef.current !== sessionGen ||
            activeCallRef.current?.backendCallId !== sessionInfo.callId ||
            timerManagerRef.current?.getGeneration() !== recoveryGen ||
            !callTabLock.verifyOwnership({
              backendCallId: sessionInfo.callId,
              generation: activeOwnershipGenerationRef.current,
            })
          ) {
            return;
          }
          const connectRes = await livekitService.connect(
            tokenResp.livekit_url,
            tokenResp.token,
            {
              callId: sessionInfo.callId,
              callType: sessionInfo.callType,
              videoDeviceId: selectedVideoDeviceIdRef.current || undefined,
              initialMicEnabled: preservedMicEnabled,
              initialCameraEnabled: preservedCameraEnabled,
              signal: recoveryController.signal,
            },
          );
          if (connectRes.cameraUnavailableMessage) {
            setMediaErrorMessage(connectRes.cameraUnavailableMessage);
          }
          if (
            lastJoinSessionRef.current?.callId === sessionInfo.callId &&
            timerManagerRef.current?.getGeneration() === recoveryGen &&
            sessionInstanceRef.current === sessionGen
          ) {
            lastJoinSessionRef.current.recoveryAttempts = 0;
            logCallDiagnostic({
              callId: sessionInfo.callId,
              side: currentCall.direction === 'incoming' ? 'receiver' : 'caller',
              event: 'Recovery result',
              nextState: 'connected',
              detail: { trigger, outcome: 'rejoined' },
            });
          }
        } catch (err: unknown) {
          if (
            isAbortedRequestError(err) ||
            err instanceof StaleCallSessionError ||
            recoveryController.signal.aborted ||
            isLoggingOutRef.current ||
            intentionalTerminationRef.current ||
            sessionInstanceRef.current !== sessionGen
          ) {
            return;
          }
          if (isTerminatedCallError(err)) {
            if (
              sessionInstanceRef.current !== sessionGen ||
              activeCallRef.current?.backendCallId !== sessionInfo.callId
            ) {
              return;
            }
            terminatedCallIdsRef.current.add(sessionInfo.callId);
            acceptedCallIdsRef.current.delete(sessionInfo.callId);
            sessionInstanceRef.current += 1;
            intentionalTerminationRef.current = true;
            lastJoinSessionRef.current = null;
            callTabLock.clearRefreshRecoveryCandidate();
            void callTabLock.releaseOwnership({
              backendCallId: sessionInfo.callId,
              generation: resumeLockGen,
              reason: 'recovery_terminated',
            });
            if (activeOwnershipGenerationRef.current === resumeLockGen) {
              activeOwnershipGenerationRef.current = undefined;
            }
            activeCallRef.current = null;
            setActiveCall(null);
            resetCallResources().catch(() => { });
            refreshCallHistory().catch(() => { });
            showDedupedToast(`ended-${sessionInfo.callId}`, {
              title: 'Call Ended',
              description: SAFE_ERROR_MESSAGES.CALL_ALREADY_ENDED,
            });
          } else {
            const exhausted = shouldStopCallRecovery(err) || sessionInfo.recoveryAttempts >= 2;
            if (shouldStopCallRecovery(err)) {
              sessionInfo.recoveryAttempts = 2;
            }
            if (
              exhausted &&
              activeCallRef.current?.backendCallId === sessionInfo.callId &&
              timerManagerRef.current?.getGeneration() === recoveryGen &&
              sessionInstanceRef.current === sessionGen
            ) {
              const safeRecoveryMsg = mapCallErrorMessage(err, 'join');
              const prevCall = activeCallRef.current;
              if (!prevCall?.isAccepted) {
                void callTabLock.releaseOwnership({
                  backendCallId: sessionInfo.callId,
                  generation: resumeLockGen,
                  reason: 'resume_recovery_abandoned',
                });
                if (activeOwnershipGenerationRef.current === resumeLockGen) {
                  activeOwnershipGenerationRef.current = undefined;
                }
              }
              setActiveCall((prev) =>
                prev && prev.backendCallId === sessionInfo.callId
                  ? buildRecoveryStopErrorSession(prev, safeRecoveryMsg)
                  : prev,
              );
            }
          }
        } finally {
          if (attemptAbortControllerRef.current === recoveryController) {
            attemptAbortControllerRef.current = null;
          }
          recoveryInFlightRef.current = false;
        }
      })().finally(() => {
        reconcileInFlightRef.current = null;
      });

      reconcileInFlightRef.current = task;
      return task;
    };

    const performLocalCrossTabLogoutCleanup = (trigger: string) => {
      if (isLoggingOutRef.current) return;
      isLoggingOutRef.current = true;
      pendingRefreshCandidateRef.current = null;
      clearCallDiagnostics();
      intentionalTerminationRef.current = true;
      sessionInstanceRef.current += 1;
      attemptAbortControllerRef.current?.abort();
      attemptAbortControllerRef.current = null;
      historyAbortRef.current?.abort();

      const pendingIncoming = incomingCallRef.current;
      const pendingActive = activeCallRef.current;
      const ownsActive = pendingActive
        ? callTabLock.verifyOwnership({
            backendCallId: pendingActive.backendCallId,
            generation: activeOwnershipGenerationRef.current,
          })
        : false;

      logCallDiagnostic({
        callId: pendingActive?.backendCallId ?? pendingIncoming?.backendCallId,
        side: 'system',
        event: 'Logout coordination',
        detail: { trigger, ownsActive },
      });

      callTabLock.clearRefreshRecoveryCandidate();
      if (pendingIncoming) {
        callRingtoneService.stop(pendingIncoming.callId, true);
        callTabLock.releaseRingtoneOwnership(pendingIncoming.callId, 'terminal');
      }
      incomingCallRef.current = null;
      activeCallRef.current = null;
      setIncomingCall(null);
      setActiveCall(null);
      resetCallResources().catch(() => { });

      const activeIdNum = pendingActive
        ? pendingActive.backendCallId ?? Number(pendingActive.callId)
        : undefined;
      const rawToken = localStorage.getItem('token');
      if (
        ownsActive &&
        activeIdNum &&
        Number.isFinite(activeIdNum) &&
        activeIdNum > 0 &&
        rawToken &&
        isTokenValid(rawToken)
      ) {
        if (pendingActive?.callMode === 'group') {
          callApiService.leaveCall(activeIdNum).catch(() => { });
        } else if (pendingActive?.status === 'error' && pendingActive.isAccepted) {
          callApiService.leaveCall(activeIdNum).catch(() => { });
        } else if (pendingActive && pendingActive.status !== 'error') {
          callApiService.endCall(activeIdNum).catch(() => { });
        }
      }

      void callTabLock.releaseOwnership({
        generation: activeOwnershipGenerationRef.current,
        reason: trigger,
      });
      activeOwnershipGenerationRef.current = undefined;
      callSignalingService.disconnect();
    };

    const handleStorageChange = (event: StorageEvent) => {
      if (
        event.key === 'token' &&
        !event.newValue &&
        !localStorage.getItem('token') &&
        !localStorage.getItem('user')
      ) {
        performLocalCrossTabLogoutCleanup('storage_token_removed');
        return;
      }
      if (
        event.key === 'token' ||
        event.key === 'company_slug' ||
        event.key === 'companyId' ||
        event.key === 'branchId' ||
        event.key === 'user'
      ) {
        reconcileSessionAndScope('storage', event.key !== 'token');
      }
    };
    const handleInTabScopeChanged = () => {
      reconcileSessionAndScope('staffly-scope-changed', true);
    };
    const handleOffline = () => {
      callSignalingService.setNetworkOnline(false);
      const currentCall = activeCallRef.current;
      if (currentCall && !['error', 'ended', 'rejected', 'missed'].includes(currentCall.status)) {
        logCallDiagnostic({
          callId: currentCall.backendCallId ?? currentCall.callId,
          side: 'system',
          event: 'LiveKit connection preserved',
          detail: { trigger: 'offline', preserveDurationAndMedia: true },
        });
      }
    };
    const handleOnline = () => {
      callSignalingService.setNetworkOnline(true);
      void reconcileAfterResume('online');
    };
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted || document.visibilityState === 'visible') {
        void reconcileAfterResume('pageshow');
      }
    };
    const handlePageHide = (event: PageTransitionEvent) => {
      // Passive on BFCache / tab switch / cancelled navigation: ONLY release active ownership or
      // ringtone on confirmed non-persisted page unload (`event.persisted === false`), never on beforeunload.
      if (shouldReleaseCallOwnershipOnLifecycleEvent('pagehide', event.persisted)) {
        const currentIncoming = incomingCallRef.current;
        if (currentIncoming) {
          callRingtoneService.stop(currentIncoming.callId);
          callTabLock.releaseRingtoneOwnership(currentIncoming.callId, 'tab_closed');
        }
        if (activeOwnershipGenerationRef.current !== undefined) {
          void callTabLock.releaseOwnership({
            generation: activeOwnershipGenerationRef.current,
            reason: 'page_unload',
          });
          activeOwnershipGenerationRef.current = undefined;
        }
      }
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') {
        return;
      }
      void reconcileAfterResume('visibilitychange');
    };

    window.addEventListener('storage', handleStorageChange);
    window.addEventListener(STAFFLY_SCOPE_CHANGED_EVENT, handleInTabScopeChanged);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    window.addEventListener('pageshow', handlePageShow);
    window.addEventListener('pagehide', handlePageHide);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    const scheduleAutoCloseForCall = (callIdNum: number) => {
      timerManagerRef.current?.scheduleTerminalAutoClose({
        backendCallId: callIdNum,
        getCurrentCall: () => activeCallRef.current,
        onClose: (closingId) => {
          acceptedCallIdsRef.current.delete(closingId);
          callTabLock.clearRefreshRecoveryCandidate();
          void callTabLock.releaseOwnership({
            backendCallId: closingId,
            generation: activeOwnershipGenerationRef.current,
            reason: 'terminal_autoclose',
          });
          activeOwnershipGenerationRef.current = undefined;
          resetCallResources().catch(() => { });
          activeCallRef.current = null;
          setActiveCall(null);
          refreshCallHistory().catch(() => { });
        },
      });
    };

    const unsubCrossTab = callTabLock.subscribeMessages((msg) => {
      if (msg.type === 'LOGOUT_STARTED') {
        performLocalCrossTabLogoutCleanup('cross_tab_logout');
        return;
      }

      if (
        msg.type === 'CALL_ACCEPTED' ||
        msg.type === 'OWNER_ACQUIRED' ||
        msg.type === 'OWNER_RESPONSE'
      ) {
        const currentIncoming = incomingCallRef.current;
        if (msg.backendCallId !== undefined) {
          handledElsewhereCallIdsRef.current.add(msg.backendCallId);
        }
        const matchesIncoming = Boolean(
          currentIncoming &&
            ((msg.backendCallId !== undefined && currentIncoming.backendCallId === msg.backendCallId) ||
              (msg.callId && currentIncoming.callId === msg.callId)),
        );
        const liveRemoteOwner = callTabLock.getKnownRemoteOwner();
        const isConfirmedActivePeerOwner = Boolean(
          liveRemoteOwner &&
            liveRemoteOwner.ownerDocId === msg.senderDocId &&
            liveRemoteOwner.generation === msg.generation,
        );

        if (currentIncoming && matchesIncoming) {
          callRingtoneService.stop(currentIncoming.callId, true);
          callTabLock.releaseRingtoneOwnership(currentIncoming.callId, 'terminal');
          incomingCallRef.current = null;
          setIncomingCall(null);
          showDedupedToast(`answered-other-${msg.backendCallId ?? msg.callId ?? 'call'}`, {
            title: 'Incoming Call',
            description: SAFE_ERROR_MESSAGES.CALL_ANSWERED_IN_OTHER_TAB,
          });
        } else if (
          currentIncoming &&
          !activeCallRef.current &&
          (msg.type === 'OWNER_ACQUIRED' || msg.type === 'OWNER_RESPONSE') &&
          isConfirmedActivePeerOwner
        ) {
          // Tab 2 had a different incoming call before OWNER_RESPONSE/OWNER_ACQUIRED confirmed Tab 1
          // already owns an active call: dismiss secondary incoming UI silently without rejecting
          callRingtoneService.stop(currentIncoming.callId);
          callTabLock.releaseRingtoneOwnership(currentIncoming.callId, 'remote_active_call');
          incomingCallRef.current = null;
          setIncomingCall(null);
        }
        return;
      }

      if (msg.type === 'CALL_HISTORY_UPDATED') {
        if (Array.isArray(msg.deletedCallIds) && msg.deletedCallIds.length > 0) {
          const deletedSet = new Set(msg.deletedCallIds);
          setCallHistory((prev) =>
            prev.filter(
              (item) => item.backendCallId === undefined || !deletedSet.has(item.backendCallId),
            ),
          );
        } else if (msg.clearedAll) {
          setCallHistory((prev) =>
            prev.filter((item) => !getCallHistoryDeletionEligibility(item, activeCallRef.current).eligible),
          );
        }
        void fetchAndSyncCallHistory({ force: true }).catch(() => { });
        return;
      }

      if (msg.type === 'CALL_REJECTED' || msg.type === 'CALL_ENDED') {
        if (msg.backendCallId !== undefined) {
          terminatedCallIdsRef.current.add(msg.backendCallId);
          handledElsewhereCallIdsRef.current.add(msg.backendCallId);
        }
        const currentIncoming = incomingCallRef.current;
        if (
          currentIncoming &&
          ((msg.backendCallId !== undefined && currentIncoming.backendCallId === msg.backendCallId) ||
            (msg.callId && currentIncoming.callId === msg.callId))
        ) {
          callRingtoneService.stop(currentIncoming.callId, true);
          callTabLock.releaseRingtoneOwnership(currentIncoming.callId, 'terminal');
          incomingCallRef.current = null;
          setIncomingCall(null);
        }
        void refreshCallHistory().catch(() => { });
        return;
      }

      if (
        msg.type === 'RINGTONE_STOPPED' &&
        (msg.reason === 'tab_closed' || msg.reason === 'autoplay_blocked')
      ) {
        const currentIncoming = incomingCallRef.current;
        if (
          currentIncoming &&
          (!msg.callId || currentIncoming.callId === msg.callId) &&
          !(msg.reason === 'autoplay_blocked' && ringtoneAutoplayRejectedCallsRef.current.has(currentIncoming.callId))
        ) {
          void coordinateIncomingRingtoneStart(currentIncoming);
        }
      }
    });

    const unsubReconnect = callSignalingService.subscribeReconnect((meta) => {
      if (
        meta.userId !== currentAuthUserId ||
        (meta.scopeKey && activeEffectiveScopeRef.current && meta.scopeKey !== activeEffectiveScopeRef.current)
      ) {
        return;
      }
      void reconcileAfterResume('socket_reconnect');
    });

    const unsubEvents = callSignalingService.subscribe((payload: CallSignalingEvent, meta) => {
      const activeUser = userRef.current;
      const currentUserId = activeUser?.id ? String(activeUser.id) : currentAuthUserId;

      if (
        !activeUser ||
        !currentUserId ||
        isLoggingOutRef.current ||
        (meta.userId && meta.userId !== currentUserId) ||
        (meta.scopeKey && activeEffectiveScopeRef.current && meta.scopeKey !== activeEffectiveScopeRef.current)
      ) {
        logCallDiagnostic({
          callId: payload.callId,
          side: 'system',
          event: 'Duplicate event ignored',
          detail: { reason: 'obsolete_socket_user_or_scope' },
        });
        return;
      }

      if (payload.event === 'call:incoming') {
        logCallDiagnostic({
          callId: payload.callId,
          side: 'receiver',
          event: 'INCOMING_EVENT_RECEIVED',
          detail: {
            callType: payload.callType,
            status: payload.status,
            hasRemoteOwner: Boolean(callTabLock.getKnownRemoteOwner()),
            hasLocalActive: Boolean(activeCallRef.current),
            hasLocalIncoming: Boolean(incomingCallRef.current),
          },
        });
        const normalizedInitiator =
          extractNumericUserIdFromIdentity(String(payload.initiatedBy)) ||
          String(payload.initiatedBy);
        const normalizedCurrentUser =
          extractNumericUserIdFromIdentity(currentUserId) || currentUserId;
        const remoteOwner = callTabLock.getKnownRemoteOwner();
        const disposition = evaluateIncomingCallDisposition({
          payloadCallId: payload.callId,
          initiatedBy: normalizedInitiator,
          currentUserId: normalizedCurrentUser,
          incomingStatus: payload.status,
          isTokenValid: isTokenValid(localStorage.getItem('token')),
          isTerminated: terminatedCallIdsRef.current.has(payload.callId),
          isHandledElsewhere: handledElsewhereCallIdsRef.current.has(payload.callId),
          hasRemoteOwnerForThisCall: callTabLock.hasRemoteOwnerForCall(payload.callId),
          remoteActiveOwnerCallId: remoteOwner?.backendCallId,
          hasAnyRemoteActiveOwner: Boolean(remoteOwner),
          localActiveCall: activeCallRef.current,
          localIncomingCall: incomingCallRef.current,
        });

        if (disposition.kind === 'ignore') {
          logCallDiagnostic({
            callId: payload.callId,
            side: 'receiver',
            event:
              disposition.reason === 'duplicate_incoming_or_active'
                ? 'INCOMING_EVENT_DUPLICATE'
                : 'INCOMING_EVENT_SUPPRESSED',
            detail: { reason: disposition.reason, disposition: disposition.kind },
          });
          return;
        }

        const callIdStr = String(payload.callId);
        const matchedChat = chatsRef.current.find(
          (c) => String(c.id) === String(payload.chatId),
        );
        const callerIdStr = String(payload.initiatedBy);
        const callerResolution = resolveBestParticipantName(callerIdStr, {
          chatId: String(payload.chatId),
          preferredName:
            payload.initiatorName ||
            (matchedChat?.type === 'individual' ? matchedChat.name : undefined),
          sources: {
            availableUsers: availableUsersRef.current,
            chats: chatsRef.current,
            employeeCache: resolvedEmployeesRef.current,
          },
        });
        const callerName = callerResolution.name;
        const callerAvatar = callerResolution.avatar || payload.initiatorProfilePhoto;

        if (disposition.kind === 'busy') {
          if (disposition.isDesignatedHandler && !busyDeclineIdsRef.current.has(payload.callId)) {
            busyDeclineIdsRef.current.add(payload.callId);
            showDedupedToast(`busy-incoming-${payload.callId}`, {
              title: `Incoming ${payload.callType === 'video' ? 'Video' : 'Audio'} Call`,
              description: `${callerName} is calling while you are on another call.`,
              action: (
                <button
                  type="button"
                  onClick={() => {
                    callApiService.rejectCall(payload.callId).catch(() => { });
                  }}
                  className="px-2.5 py-1 rounded-md bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700"
                >
                  Decline
                </button>
              ),
            });
          } else {
            logCallDiagnostic({
              callId: payload.callId,
              side: 'receiver',
              event: 'Duplicate event suppressed',
              detail: { reason: 'remote_tab_active_call_busy' },
            });
          }
          return;
        }

        if (
          activeCallRef.current &&
          ['error', 'ended', 'rejected', 'missed'].includes(activeCallRef.current.status)
        ) {
          activeCallRef.current = null;
          setActiveCall(null);
        }

        logCallDiagnostic({
          callId: payload.callId,
          side: 'receiver',
          event: 'INCOMING_EVENT_ACCEPTED_FOR_DISPLAY',
          detail: { callType: payload.callType, disposition: disposition.kind },
        });

        const callMode =
          matchedChat?.type === 'group' ||
            (matchedChat?.participants?.length ?? 0) > 2
            ? 'group'
            : 'individual';

        const participants: CallParticipantInfo[] = matchedChat
          ? buildCallParticipants(
            matchedChat,
            activeUser,
            availableUsersRef.current,
            resolvedEmployeesRef.current,
            'incoming',
            payload.callType,
          )
          : [
            {
              userId: currentUserId,
              name: activeUser.name || 'You',
              avatar: activeUser.profilePhoto,
              isLocal: true,
              connectionState: 'ringing',
            },
            {
              userId: callerIdStr,
              name: callerName,
              avatar: callerAvatar,
              isLocal: false,
              connectionState: 'ringing',
            },
          ];

        const resolvedParticipants = participants.map((p) =>
          p.userId === callerIdStr && !p.avatar && callerAvatar
            ? { ...p, avatar: callerAvatar }
            : p,
        );

        const resolvedChatTitle =
          callMode === 'group' && matchedChat?.name
            ? matchedChat.name
            : callerResolution.isResolved
              ? callerName
              : matchedChat?.name && !isPlaceholderDisplayName(matchedChat.name, callerIdStr)
                ? matchedChat.name
                : callerName;

        const incoming: CallSession = {
          callId: callIdStr,
          backendCallId: payload.callId,
          roomName: payload.roomName,
          chatId: payload.chatId,
          chatName: resolvedChatTitle,
          callType: payload.callType,
          callMode,
          direction: 'incoming',
          status: 'ringing',
          callerId: callerIdStr,
          callerName,
          callerAvatar,
          startedAt: payload.timestamp || toISTDateTimeISO(getSyncedNowDate()),
          participants: resolvedParticipants,
          isTransportConnected: false,
          isRoomConnected: false,
        };

        setIncomingCall(incoming);

        const unresolvedIds = participants
          .filter((p) => !p.isLocal && isPlaceholderDisplayName(p.name, p.userId))
          .map((p) => p.userId);
        if (!callerResolution.isResolved) {
          unresolvedIds.push(callerIdStr);
        }
        if (unresolvedIds.length > 0) {
          void resolveMissingParticipantNames(unresolvedIds, String(payload.chatId));
        }

        const { url, state } = getChatNavigationUrl(
          activeUser.role,
          payload.chatId,
          callerIdStr,
        );
        if (callTabLock.claimDesktopNotificationForCall(callIdStr)) {
          showNativeDesktopNotification({
            title: `Incoming ${payload.callType === 'video' ? 'Video' : 'Audio'} Call`,
            body: `${callerName} is calling${callMode === 'group' ? ' (Group Call)' : ''}...`,
            tag: `staffly-call-${callIdStr}`,
            url,
            state,
            type: 'chat',
          });
        }
        return;
      }

      if (payload.event === 'call:accepted') {
        const current = activeCallRef.current;
        if (!current || current.backendCallId !== payload.callId) return;
        markCallCorrelationTimestamp(`call:${payload.callId}`, 'accepted');
        const cleared = timerManagerRef.current?.clearTimer('ringing');
        logCallDiagnostic({
          callId: payload.callId,
          side: 'caller',
          event: 'Acceptance confirmed',
          prevState: current.status,
          nextState: isAcceptedOrConnectedSession(current) ? current.status : 'connecting',
          detail: {
            acceptedBy: payload.acceptedBy,
            clearedRingingTimer: Boolean(cleared),
          },
        });
        const updated = applyCallAcceptedEvent(current, payload);
        activeCallRef.current = updated;
        setActiveCall((prev) => {
          const next = applyCallAcceptedEvent(prev, payload);
          activeCallRef.current = next;
          return next;
        });
        if (
          updated &&
          updated.status === 'connecting' &&
          !updated.isTransportConnected
        ) {
          timerManagerRef.current?.scheduleConnectingTimeout({
            sessionCallId: updated.callId,
            backendCallId: updated.backendCallId,
            allowedStatuses: ['connecting'],
            getCurrentCall: () => activeCallRef.current,
            onTimeout: (stalledCall) => {
              logCallDiagnostic({
                callId: stalledCall.backendCallId ?? stalledCall.callId,
                side: 'caller',
                event: 'Post-acceptance connecting handshake timeout fired',
                prevState: stalledCall.status,
                nextState: 'error',
                detail: { terminationSource: 'timer:connecting_handshake_post_accept' },
              });
              attemptAbortControllerRef.current?.abort();
              void livekitService.disconnect();
              callTabLock.updateOwnershipCall({
                backendCallId: stalledCall.backendCallId,
                state: 'error',
                generation: activeOwnershipGenerationRef.current,
              });
              const errored: CallSession = {
                ...stalledCall,
                status: 'error',
                isAccepted: true,
                errorMessage: 'Media connection timed out after call acceptance. Please retry or close.',
                statusMessage: 'Media connection timed out after call acceptance. Please retry or close.',
                isRoomConnected: false,
                isTransportConnected: false,
              };
              activeCallRef.current = errored;
              setActiveCall(errored);
            },
          });
        }
        return;
      }

      if (payload.event === 'call:joined') {
        const currentSlug = apiService.getEffectiveScope(routeCompanySlugRef.current).companySlug;
        if (payload.companySlug && currentSlug && payload.companySlug !== currentSlug) {
          return;
        }
        if (terminatedCallIdsRef.current.has(payload.callId)) {
          return;
        }
        const current = activeCallRef.current;
        if (!current || current.backendCallId !== payload.callId) {
          return;
        }
        const joinedResult = applyCallJoinedEvent(current, payload);
        if (joinedResult.changed && joinedResult.updateActiveCall) {
          activeCallRef.current = joinedResult.updateActiveCall;
          setActiveCall(joinedResult.updateActiveCall);
          if (joinedResult.joinedUserId) {
            const p = joinedResult.updateActiveCall.participants.find(
              (m) => m.userId === joinedResult.joinedUserId,
            );
            if (!p || isPlaceholderDisplayName(p.name, p.userId)) {
              void resolveMissingParticipantNames(
                [joinedResult.joinedUserId],
                joinedResult.updateActiveCall.chatId,
              );
            }
          }
        }
        return;
      }

      if (payload.event === 'call:rejected') {
        const result = applyCallRejectedEvent(
          incomingCallRef.current,
          activeCallRef.current,
          currentUserId,
          payload,
        );
        if (result.dismissIncoming) {
          callRingtoneService.stop(String(payload.callId), true);
          callTabLock.releaseRingtoneOwnership(String(payload.callId), 'terminal');
          terminatedCallIdsRef.current.add(payload.callId);
          setIncomingCall(null);
          refreshCallHistory().catch(() => { });
        }
        if (activeCallRef.current?.backendCallId === payload.callId) {
          if (result.scheduleAutoClose) {
            terminatedCallIdsRef.current.add(payload.callId);
            timerManagerRef.current?.clearSetupTimers();
            void callTabLock.releaseOwnership({
              backendCallId: payload.callId,
              generation: activeOwnershipGenerationRef.current,
              reason: 'call_rejected',
            });
            activeOwnershipGenerationRef.current = undefined;
          }
          logCallDiagnostic({
            callId: payload.callId,
            side: 'caller',
            event: 'call:rejected processed',
            prevState: activeCallRef.current.status,
            nextState: result.updateActiveCall?.status,
            detail: { scheduleAutoClose: result.scheduleAutoClose },
          });
          activeCallRef.current = result.updateActiveCall;
          setActiveCall(result.updateActiveCall);
          if (result.scheduleAutoClose) {
            scheduleAutoCloseForCall(payload.callId);
          }
        }
        return;
      }

      if (payload.event === 'call:left') {
        if (activeCallRef.current?.backendCallId === payload.callId) {
          setActiveCall((prev) => {
            const leftApplied = applyCallLeftEvent(prev, payload);
            if (
              leftApplied &&
              payload.leftBy !== undefined &&
              leftApplied.remoteScreenPresenterId === String(payload.leftBy)
            ) {
              const cleared = {
                ...leftApplied,
                remoteScreenPresenterId: null,
                remoteScreenPresenterName: null,
                remoteScreenShare: null,
              };
              activeCallRef.current = cleared;
              return cleared;
            }
            activeCallRef.current = leftApplied;
            return leftApplied;
          });
        }
        refreshCallHistory().catch(() => { });
        return;
      }

      if (payload.event === 'call:screen_share_started') {
        const currentSlug = apiService.getEffectiveScope(routeCompanySlugRef.current).companySlug;
        if (payload.companySlug && currentSlug && payload.companySlug !== currentSlug) {
          return;
        }
        const current = activeCallRef.current;
        if (!current || current.backendCallId !== payload.callId) {
          return;
        }

        const presenterIdStr =
          payload.presenterUserId !== undefined ? String(payload.presenterUserId) : undefined;
        let resolvedName = payload.presenterName;
        if (!resolvedName && presenterIdStr) {
          const resolved = resolveBestParticipantName(presenterIdStr, {
            chatId: current.chatId,
            sources: {
              availableUsers: availableUsersRef.current,
              chats: chatsRef.current,
              employeeCache: resolvedEmployeesRef.current,
            },
          });
          if (resolved.isResolved) {
            resolvedName = resolved.name;
          } else if (isValidNumericEmployeeId(presenterIdStr)) {
            void resolveMissingParticipantNames([presenterIdStr], current.chatId);
          }
        }

        if (payload.lockGeneration !== undefined) {
          logCallDiagnostic({
            callId: payload.callId,
            side: 'system',
            event: 'SCREEN_SHARE_GENERATION_RECEIVED',
            detail: { event: 'started', lockGeneration: payload.lockGeneration },
          });
        }
        const transition = applyScreenShareStartedEvent(
          current,
          payload,
          currentUserId,
          resolvedName,
        );
        if (transition.ignoredReason) {
          logCallDiagnostic({
            callId: payload.callId,
            side: 'system',
            event: 'SCREEN_SHARE_STALE_START_IGNORED',
            detail: {
              lockGeneration: payload.lockGeneration ?? null,
              reason: transition.ignoredReason,
            },
          });
        } else if (transition.changed && payload.lockGeneration !== undefined) {
          logCallDiagnostic({
            callId: payload.callId,
            side: 'system',
            event: 'SCREEN_SHARE_GENERATION_ACCEPTED',
            detail: { event: 'started', lockGeneration: payload.lockGeneration },
          });
        }
        logCallDiagnostic({
          callId: payload.callId,
          side: 'system',
          event: 'SCREEN_SHARE_SOCKET_STARTED',
          detail: {
            changed: transition.changed,
            isLocal: presenterIdStr === currentUserId,
            lockGeneration: payload.lockGeneration ?? null,
          },
        });
        if (transition.changed && transition.activeCall) {
          activeCallRef.current = transition.activeCall;
          setActiveCall(transition.activeCall);
          if (presenterIdStr && presenterIdStr !== currentUserId) {
            setIsScreenShareServiceUnavailable(false);
          }
        }
        return;
      }

      if (payload.event === 'call:screen_share_stopped') {
        const currentSlug = apiService.getEffectiveScope(routeCompanySlugRef.current).companySlug;
        if (payload.companySlug && currentSlug && payload.companySlug !== currentSlug) {
          return;
        }
        const current = activeCallRef.current;
        if (!current || current.backendCallId !== payload.callId) {
          return;
        }

        const isLocallyPresenting = Boolean(
          screenShareCoordinatorRef.current?.isLocallyOwningLock(payload.callId) ||
            livekitService.getSnapshot().isScreenSharing,
        );
        if (payload.lockGeneration !== undefined) {
          logCallDiagnostic({
            callId: payload.callId,
            side: 'system',
            event: 'SCREEN_SHARE_GENERATION_RECEIVED',
            detail: { event: 'stopped', lockGeneration: payload.lockGeneration },
          });
        }
        const transition = applyScreenShareStoppedEvent(
          current,
          payload,
          currentUserId,
          isLocallyPresenting,
        );
        const eventPresenterStr =
          payload.presenterUserId !== undefined ? String(payload.presenterUserId) : undefined;
        const stalePresenterMismatch =
          Boolean(eventPresenterStr) &&
          Boolean(current.remoteScreenPresenterId) &&
          current.remoteScreenPresenterId !== 'remote' &&
          eventPresenterStr !== current.remoteScreenPresenterId;
        if (transition.ignoredReason) {
          logCallDiagnostic({
            callId: payload.callId,
            side: 'system',
            event: 'SCREEN_SHARE_STALE_STOP_IGNORED',
            detail: {
              lockGeneration: payload.lockGeneration ?? null,
              reason: transition.ignoredReason,
            },
          });
        } else if (transition.terminalGenerationRecorded !== undefined) {
          logCallDiagnostic({
            callId: payload.callId,
            side: 'system',
            event: 'SCREEN_SHARE_TERMINAL_GENERATION_RECORDED',
            detail: { lockGeneration: transition.terminalGenerationRecorded },
          });
        }
        logCallDiagnostic({
          callId: payload.callId,
          side: 'system',
          event:
            stalePresenterMismatch || transition.ignoredReason
              ? 'SCREEN_SHARE_STALE_EVENT_IGNORED'
              : 'SCREEN_SHARE_SOCKET_STOPPED',
          detail: {
            changed: transition.changed,
            shouldStopLocalPresenter: transition.shouldStopLocalPresenter,
            stalePresenterMismatch,
            lockGeneration: payload.lockGeneration ?? null,
          },
        });

        if (transition.changed && transition.activeCall) {
          activeCallRef.current = transition.activeCall;
          setActiveCall(transition.activeCall);
        }

        if (transition.shouldStopLocalPresenter) {
          void stopScreenShareInternalRef.current({
            nextState: 'stopped',
            lockGeneration: activeScreenLockGenRef.current,
            sendStopApi: false,
          });
          showDedupedToast(`screen-share-remote-stopped-${payload.callId}`, {
            title: 'Screen Sharing Stopped',
            description:
              transition.noticeMessage || 'Screen sharing was stopped by the call host.',
          });
        }
        return;
      }

      if (payload.event === 'call:missed') {
        const result = applyCallMissedEvent(
          incomingCallRef.current,
          activeCallRef.current,
          currentUserId,
          payload,
        );
        if (result.dismissIncoming) {
          callRingtoneService.stop(String(payload.callId), true);
          callTabLock.releaseRingtoneOwnership(String(payload.callId), 'terminal');
          terminatedCallIdsRef.current.add(payload.callId);
          setIncomingCall(null);
          refreshCallHistory().catch(() => { });
        }
        if (activeCallRef.current?.backendCallId === payload.callId) {
          if (result.scheduleAutoClose) {
            terminatedCallIdsRef.current.add(payload.callId);
            timerManagerRef.current?.clearSetupTimers();
            void callTabLock.releaseOwnership({
              backendCallId: payload.callId,
              generation: activeOwnershipGenerationRef.current,
              reason: 'call_missed',
            });
            activeOwnershipGenerationRef.current = undefined;
          }
          logCallDiagnostic({
            callId: payload.callId,
            side: 'system',
            event: 'call:missed processed',
            prevState: activeCallRef.current.status,
            nextState: result.updateActiveCall?.status,
            detail: {
              terminationSource: result.scheduleAutoClose ? 'socket:call:missed' : 'ignored_connected',
              scheduleAutoClose: result.scheduleAutoClose,
            },
          });
          activeCallRef.current = result.updateActiveCall;
          setActiveCall(result.updateActiveCall);
          if (result.scheduleAutoClose) {
            scheduleAutoCloseForCall(payload.callId);
          }
        }
        return;
      }

      if (payload.event === 'call:ended') {
        logCallDiagnostic({
          callId: payload.callId,
          side: 'system',
          event: 'END_EVENT_RECEIVED',
          detail: {
            matchesActive: activeCallRef.current?.backendCallId === payload.callId,
            matchesIncoming: incomingCallRef.current?.backendCallId === payload.callId,
            backendStatus: payload.status,
          },
        });
        if (
          activeCallRef.current &&
          activeCallRef.current.backendCallId !== payload.callId &&
          incomingCallRef.current?.backendCallId !== payload.callId
        ) {
          logCallDiagnostic({
            callId: payload.callId,
            side: 'system',
            event: 'END_EVENT_IGNORED_STALE',
            detail: { reason: 'does_not_match_current_call' },
          });
        }
        terminatedCallIdsRef.current.add(payload.callId);
        callTabLock.postCrossTabMessage('CALL_ENDED', {
          callId: String(payload.callId),
          backendCallId: payload.callId,
          reason: 'socket_call_ended',
        });
        if (incomingCallRef.current?.backendCallId === payload.callId) {
          callRingtoneService.stop(String(payload.callId), true);
          callTabLock.releaseRingtoneOwnership(String(payload.callId), 'terminal');
          setIncomingCall(null);
          acceptedCallIdsRef.current.delete(payload.callId);
          refreshCallHistory().catch(() => { });
        }
        if (activeCallRef.current?.backendCallId === payload.callId) {
          logCallDiagnostic({
            callId: payload.callId,
            side: activeCallRef.current.direction === 'incoming' ? 'receiver' : 'caller',
            event: 'Disconnect detected',
            prevState: activeCallRef.current.status,
            nextState: 'ended',
            detail: {
              terminationSource: 'socket:call:ended',
              endedBy: payload.endedBy,
              backendStatus: payload.status,
            },
          });
          intentionalTerminationRef.current = true;
          sessionInstanceRef.current += 1;
          attemptAbortControllerRef.current?.abort();
          attemptAbortControllerRef.current = null;
          acceptedCallIdsRef.current.delete(payload.callId);
          callTabLock.clearRefreshRecoveryCandidate();
          void callTabLock.releaseOwnership({
            backendCallId: payload.callId,
            generation: activeOwnershipGenerationRef.current,
            reason: 'socket_call_ended',
          });
          activeOwnershipGenerationRef.current = undefined;
          activeCallRef.current = null;
          setActiveCall(null);
          resetCallResources().catch(() => { });
          refreshCallHistory().catch(() => { });
        }
      }
    });

    return () => {
      recoveryAbortController?.abort();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('storage', handleStorageChange);
      window.removeEventListener(STAFFLY_SCOPE_CHANGED_EVENT, handleInTabScopeChanged);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('pageshow', handlePageShow);
      window.removeEventListener('pagehide', handlePageHide);
      unsubCrossTab();
      unsubReconnect();
      unsubEvents();
      callSignalingService.disconnect();
    };
  }, [
    coordinateIncomingRingtoneStart,
    currentAuthUserId,
    fetchAndSyncCallHistory,
    refreshCallHistory,
    resetCallResources,
    resolveMissingParticipantNames,
    showDedupedToast,
    toast,
  ]);

  const startCall = useCallback(
    async (chat: Chat, callType: CallType) => {
      if (!user || isLoggingOutRef.current) return;
      const existingActive = activeCallRef.current;
      const startGuard = evaluateOutgoingCallStartGuard({
        activeCall: existingActive,
        incomingCall: incomingCallRef.current,
        startInFlight: startCallInFlightRef.current,
        acceptInFlight: acceptInFlightRef.current,
        recoveryInFlight: recoveryInFlightRef.current,
        endInFlight: endInFlightRef.current,
        isLoggingOut: isLoggingOutRef.current,
      });
      const hasBlockingActiveCall = startGuard.hasBlockingActiveCall;
      if (!startGuard.allowed) {
        if (startGuard.reason === 'logging_out') return;
        const messageByReason: Record<string, string> = {
          incoming_ringing:
            'Please answer or decline your incoming call before starting a new one.',
          accept_in_flight:
            'A call is currently being accepted. Please wait before starting a new one.',
          recovery_in_flight:
            'A call is currently reconnecting. Please wait before starting a new one.',
          end_in_flight:
            'Your previous call is still ending. Please wait a moment and try again.',
        };
        toast({
          title: 'Call Already Active',
          description:
            (startGuard.reason && messageByReason[startGuard.reason]) ||
            'Please end your current call before starting a new one.',
          variant: 'destructive',
        });
        return;
      }

      const currentUserId = String(user.id);
      const participants = buildCallParticipants(
        chat,
        user,
        availableUsersRef.current,
        resolvedEmployeesRef.current,
        'outgoing',
        callType,
      );

      const participantIds = participants
        .filter((p) => !p.isLocal)
        .map((p) => Number(p.userId))
        .filter((id) => Number.isFinite(id) && id > 0);

      if (participantIds.length === 0) {
        toast({
          title: 'Cannot Start Call',
          description: 'No valid numeric participant IDs were found for this conversation.',
          variant: 'destructive',
        });
        return;
      }

      // Acquire synchronous flight lock & advance generation BEFORE acquiring cross-tab ownership
      startCallInFlightRef.current = true;
      intentionalTerminationRef.current = false;
      const sessionGen = ++sessionInstanceRef.current;
      attemptAbortControllerRef.current?.abort();
      const attemptController = new AbortController();
      attemptAbortControllerRef.current = attemptController;
      setMediaErrorMessage(null);
      lastJoinedMediaPrefsRef.current = {
        isMuted: false,
        isCameraOn: callType === 'video',
      };

      let startedCallId: number | undefined;
      let acquiredLockGen: number | undefined;
      const pendingCallId = `pending-${Date.now()}`;

      try {
        if (existingActive && !hasBlockingActiveCall) {
          await resetCallResources();
          await callTabLock.releaseOwnership({
            backendCallId: existingActive.backendCallId,
            generation: activeOwnershipGenerationRef.current,
            reason: 'replaced_by_new_start',
          });
          activeOwnershipGenerationRef.current = undefined;
          if (
            sessionInstanceRef.current !== sessionGen ||
            attemptController.signal.aborted ||
            isLoggingOutRef.current
          ) {
            return;
          }
          setActiveCall(null);
        }

        const lockResult = await callTabLock.acquireOwnership({
          callId: pendingCallId,
          state: 'starting',
          reason: 'outgoing_start',
        });
        if (!lockResult.acquired || !lockResult.ownership) {
          showDedupedToast('other-tab-active-call', {
            title: 'Call Already Active',
            description: SAFE_ERROR_MESSAGES.CALL_ACTIVE_IN_OTHER_TAB,
            variant: 'destructive',
          });
          return;
        }
        acquiredLockGen = lockResult.ownership.generation;
        activeOwnershipGenerationRef.current = acquiredLockGen;
        callTabLock.postCrossTabMessage('CALL_STARTING', {
          callId: pendingCallId,
          generation: acquiredLockGen,
        });

        const unresolvedPeerIds = participants
          .filter((p) => !p.isLocal && isPlaceholderDisplayName(p.name, p.userId))
          .map((p) => p.userId);
        if (unresolvedPeerIds.length > 0) {
          void resolveMissingParticipantNames(unresolvedPeerIds, String(chat.id));
        }

        const primaryPeer = participants.find((p) => !p.isLocal);
        const chatDisplayName =
          chat.type === 'group'
            ? chat.name || 'Group Call'
            : primaryPeer && !isPlaceholderDisplayName(primaryPeer.name, primaryPeer.userId)
              ? primaryPeer.name
              : chat.name && !isPlaceholderDisplayName(chat.name, primaryPeer?.userId)
                ? chat.name
                : primaryPeer?.name || 'Team Member';

        timerManagerRef.current?.bumpGeneration();
        timerManagerRef.current?.clearAllTimers();
        markCallCorrelationTimestamp(`call:${pendingCallId}`, 'initiated');
        logCallDiagnostic({
          callId: pendingCallId,
          side: 'caller',
          event: 'Call initiation started',
          prevState: 'idle',
          nextState: 'requesting_media',
          detail: { callType, participantCount: participantIds.length },
        });

        const initialSession: CallSession = {
          callId: pendingCallId,
          chatId: String(chat.id),
          chatName: chatDisplayName,
          callType,
          callMode: chat.type,
          direction: 'outgoing',
          status: 'requesting_media',
          statusMessage: 'Starting call and requesting LiveKit room...',
          callerId: currentUserId,
          callerName: user.name || 'You',
          callerAvatar: resolveSafeProfilePhotoUrl(user.profilePhoto),
          startedAt: toISTDateTimeISO(getSyncedNowDate()),
          participants,
          isTransportConnected: false,
          isRoomConnected: false,
        };
        activeCallRef.current = initialSession;
        setActiveCall(initialSession);

        const tokenResp = await callApiService.startCall(
          {
            chat_id: String(chat.id),
            call_type: callType,
            participant_ids: participantIds,
          },
          attemptController.signal,
        );
        startedCallId = tokenResp.call_id;

        // If user cancelled, left, logged out, or lost ownership while POST /calls/start was in flight, clean up
        if (
          sessionInstanceRef.current !== sessionGen ||
          attemptController.signal.aborted ||
          isLoggingOutRef.current ||
          intentionalTerminationRef.current ||
          !callTabLock.verifyOwnership({ generation: acquiredLockGen })
        ) {
          callApiService.endCall(tokenResp.call_id).catch(() => { });
          await callTabLock.releaseOwnership({
            generation: acquiredLockGen,
            reason: 'aborted_or_lost_during_start',
          });
          if (activeOwnershipGenerationRef.current === acquiredLockGen) {
            activeOwnershipGenerationRef.current = undefined;
          }
          return;
        }

        callTabLock.updateOwnershipCall({
          callId: String(tokenResp.call_id),
          backendCallId: tokenResp.call_id,
          state: 'connecting',
          generation: acquiredLockGen,
        });
        callTabLock.postCrossTabMessage('CALL_RINGING', {
          callId: String(tokenResp.call_id),
          backendCallId: tokenResp.call_id,
          generation: acquiredLockGen,
        });

        markCallCorrelationTimestamp(`call:${tokenResp.call_id}`, 'initiated');

        setActiveCall((prev) => {
          if (!prev || sessionInstanceRef.current !== sessionGen) return prev;
          const next: CallSession = {
            ...prev,
            callId: String(tokenResp.call_id),
            backendCallId: tokenResp.call_id,
            roomName: tokenResp.room_name,
            livekitUrl: tokenResp.livekit_url,
            startedAt: tokenResp.started_at || prev.startedAt,
            connectedAt: pickPreservedConnectedAt(prev.connectedAt, tokenResp.connected_at),
            statusMessage: 'Connecting to LiveKit media room...',
          };
          activeCallRef.current = next;
          return next;
        });

        const armCallerConnectingTimeout = (
          statuses: ReadonlyArray<CallSession['status']>,
          diagnosticEvent: string,
        ) => {
          timerManagerRef.current?.scheduleConnectingTimeout({
            sessionCallId: String(tokenResp.call_id),
            backendCallId: tokenResp.call_id,
            allowedStatuses: statuses,
            getCurrentCall: () => activeCallRef.current,
            onTimeout: (stalledCall) => {
              logCallDiagnostic({
                callId: tokenResp.call_id,
                side: 'caller',
                event: diagnosticEvent,
                prevState: stalledCall.status,
                nextState: 'error',
                detail: { terminationSource: 'timer:connecting_handshake' },
              });
              attemptAbortControllerRef.current?.abort();
              void livekitService.disconnect();
              const errored: CallSession = {
                ...stalledCall,
                status: 'error',
                isAccepted: Boolean(stalledCall.isAccepted),
                errorMessage: stalledCall.isAccepted
                  ? 'Media connection timed out after call acceptance. Please retry or close.'
                  : 'Media connection timed out. Please try again.',
                statusMessage: stalledCall.isAccepted
                  ? 'Media connection timed out after call acceptance. Please retry or close.'
                  : 'Media connection timed out. Please try again.',
                isRoomConnected: false,
                isTransportConnected: false,
              };
              activeCallRef.current = errored;
              setActiveCall(errored);
              if (stalledCall.isAccepted) {
                callTabLock.updateOwnershipCall({
                  backendCallId: tokenResp.call_id,
                  state: 'error',
                  generation: acquiredLockGen,
                });
              } else {
                callApiService.endCall(tokenResp.call_id).catch(() => { });
                void callTabLock.releaseOwnership({
                  backendCallId: tokenResp.call_id,
                  generation: acquiredLockGen,
                  reason: 'connecting_handshake_timeout',
                });
                if (activeOwnershipGenerationRef.current === acquiredLockGen) {
                  activeOwnershipGenerationRef.current = undefined;
                }
              }
            },
          });
        };

        armCallerConnectingTimeout(
          ['requesting_media', 'connecting'],
          'Caller LiveKit pre-connection handshake timeout fired',
        );

        const connectResult = await livekitService.connect(tokenResp.livekit_url, tokenResp.token, {
          callId: tokenResp.call_id,
          callType,
          audioDeviceId: selectedAudioInputIdRef.current || undefined,
          videoDeviceId: selectedVideoDeviceIdRef.current || undefined,
          initialMicEnabled: true,
          initialCameraEnabled: callType === 'video',
          signal: attemptController.signal,
        });

        if (
          sessionInstanceRef.current !== sessionGen ||
          attemptController.signal.aborted ||
          isLoggingOutRef.current ||
          intentionalTerminationRef.current ||
          !callTabLock.verifyOwnership({ backendCallId: tokenResp.call_id, generation: acquiredLockGen })
        ) {
          await livekitService.disconnect().catch(() => { });
          callApiService.endCall(tokenResp.call_id).catch(() => { });
          await callTabLock.releaseOwnership({
            backendCallId: tokenResp.call_id,
            generation: acquiredLockGen,
            reason: 'aborted_or_lost_during_connect',
          });
          if (activeOwnershipGenerationRef.current === acquiredLockGen) {
            activeOwnershipGenerationRef.current = undefined;
          }
          return;
        }

        lastJoinSessionRef.current = {
          callId: tokenResp.call_id,
          callType,
          recoveryAttempts: 0,
        };
        await refreshDevices();

        if (connectResult.cameraUnavailableMessage) {
          setMediaErrorMessage(connectResult.cameraUnavailableMessage);
        } else if (connectResult.mediaWarnings.length > 0) {
          toast({
            title: 'Media Device Notice',
            description: connectResult.mediaWarnings.join(' '),
          });
        }

        const snap = livekitService.getSnapshot();
        const isPeerConnected = snap.isRoomConnected && snap.hasRemoteParticipants;

        setActiveCall((prev) => {
          if (!prev || sessionInstanceRef.current !== sessionGen) return prev;
          const nextStatus = isPeerConnected
            ? 'connected'
            : isAcceptedOrConnectedSession(prev)
              ? prev.status
              : 'ringing';
          const next: CallSession = {
            ...prev,
            callId: String(tokenResp.call_id),
            backendCallId: tokenResp.call_id,
            roomName: tokenResp.room_name,
            livekitUrl: tokenResp.livekit_url,
            isRoomConnected: snap.isRoomConnected,
            isTransportConnected: isPeerConnected,
            isAccepted: prev.isAccepted || isPeerConnected,
            connectedAt: pickPreservedConnectedAt(
              prev.connectedAt,
              isPeerConnected ? toISTDateTimeISO(getSyncedNowDate()) : undefined,
            ),
            status: nextStatus,
            statusMessage: isPeerConnected
              ? undefined
              : callSignalingService.getCapabilities().connected
                ? 'Ringing...'
                : 'Waiting for participant to join...',
          };
          activeCallRef.current = next;
          return next;
        });

        if (!isPeerConnected && activeCallRef.current?.status === 'connecting' && isAcceptedOrConnectedSession(activeCallRef.current)) {
          timerManagerRef.current?.clearTimer('ringing');
          armCallerConnectingTimeout(
            ['connecting'],
            'Caller post-acceptance connecting timeout fired',
          );
        } else if (!isPeerConnected && activeCallRef.current?.status === 'ringing' && !isAcceptedOrConnectedSession(activeCallRef.current)) {
          timerManagerRef.current?.clearTimer('connecting');
          const scheduled = timerManagerRef.current?.scheduleRingingTimeout({
            sessionCallId: String(tokenResp.call_id),
            backendCallId: tokenResp.call_id,
            getCurrentCall: () => activeCallRef.current,
            onTimeout: (timedOutCall) => {
              logCallDiagnostic({
                callId: tokenResp.call_id,
                side: 'caller',
                event: 'Ringing timeout fired (no answer)',
                prevState: timedOutCall.status,
                nextState: 'missed',
                detail: { terminationSource: 'timer:unanswered_ringing' },
              });
              const missedState: CallSession = {
                ...timedOutCall,
                status: 'missed',
                statusMessage: 'No answer (Missed call).',
                isTransportConnected: false,
              };
              activeCallRef.current = missedState;
              setActiveCall(missedState);
              if (timedOutCall.backendCallId) {
                callApiService.markMissed(timedOutCall.backendCallId).catch(() => { });
                void callTabLock.releaseOwnership({
                  backendCallId: timedOutCall.backendCallId,
                  generation: acquiredLockGen,
                  reason: 'unanswered_ringing_timeout',
                });
                if (activeOwnershipGenerationRef.current === acquiredLockGen) {
                  activeOwnershipGenerationRef.current = undefined;
                }
                timerManagerRef.current?.scheduleTerminalAutoClose({
                  backendCallId: timedOutCall.backendCallId,
                  getCurrentCall: () => activeCallRef.current,
                  onClose: (closingId) => {
                    acceptedCallIdsRef.current.delete(closingId);
                    resetCallResources().catch(() => { });
                    activeCallRef.current = null;
                    setActiveCall(null);
                    refreshCallHistory().catch(() => { });
                  },
                });
              }
            },
          });
          if (scheduled) {
            logCallDiagnostic({
              callId: tokenResp.call_id,
              side: 'caller',
              event: 'Ringing timeout scheduled',
              nextState: 'ringing',
            });
          }
        }
      } catch (err: unknown) {
        if (acquiredLockGen !== undefined) {
          await callTabLock.releaseOwnership({
            generation: acquiredLockGen,
            reason: 'start_exception',
          });
          if (activeOwnershipGenerationRef.current === acquiredLockGen) {
            activeOwnershipGenerationRef.current = undefined;
          }
        }
        if (
          isAbortedRequestError(err) ||
          err instanceof StaleCallSessionError ||
          attemptController.signal.aborted ||
          sessionInstanceRef.current !== sessionGen ||
          isLoggingOutRef.current ||
          intentionalTerminationRef.current
        ) {
          if (startedCallId !== undefined) {
            callApiService.endCall(startedCallId).catch(() => { });
          }
          return;
        }

        if (startedCallId === undefined && isStartActiveCallConflictError(err)) {
          logCallDiagnostic({
            callId: pendingCallId,
            side: 'caller',
            event: 'START_ACTIVE_CALL_CONFLICT',
            detail: { reason: sanitizeErrorForDiagnostic(err) },
          });
          logCallDiagnostic({
            callId: pendingCallId,
            side: 'caller',
            event: 'START_CONFLICT_CLEANUP',
          });
          // Non-destructive cleanup: evaluate matching provisional session synchronously from
          // authoritative refs BEFORE calling a strictly pure React functional state updater.
          // Never disconnect LiveKit, clear timers, drop recovery metadata, or call leave/end.
          const isMatchingProvisional =
            sessionInstanceRef.current === sessionGen &&
            activeCallRef.current?.callId === pendingCallId;
          if (isMatchingProvisional) {
            activeCallRef.current = null;
            setActiveCall((prev) => (prev && prev.callId === pendingCallId ? null : prev));
          }
          logCallDiagnostic({
            callId: pendingCallId,
            side: 'caller',
            event: isMatchingProvisional
              ? 'START_CONFLICT_CLEANUP_COMPLETED'
              : 'START_CONFLICT_STALE_RESPONSE_IGNORED',
          });
          showDedupedToast('start-active-call-conflict', {
            title: 'Active Call In Progress',
            description: SAFE_ERROR_MESSAGES.CALL_ACTIVE_CONFLICT,
            variant: 'destructive',
          });
          return;
        }

        const msg = mapCallErrorMessage(err, 'start');
        logCallDiagnostic({
          callId: startedCallId ?? pendingCallId,
          side: 'caller',
          event: 'Call start failed',
          detail: { reason: sanitizeErrorForDiagnostic(err) },
        });
        setMediaErrorMessage(msg);
        timerManagerRef.current?.clearAllTimers();
        lastJoinSessionRef.current = null;

        if (startedCallId !== undefined) {
          callApiService.endCall(startedCallId).catch(() => { });
        }
        await livekitService.disconnect();

        let displayedInModal = false;
        setActiveCall((prev) => {
          if (!prev || sessionInstanceRef.current !== sessionGen) return prev;
          displayedInModal = true;
          const next: CallSession = {
            ...prev,
            status: 'error',
            errorMessage: msg,
            isTransportConnected: false,
            isRoomConnected: false,
          };
          activeCallRef.current = next;
          return next;
        });
        // Avoid duplicate toast + modal error when OutgoingCallModal renders the error inline
        if (!displayedInModal) {
          showDedupedToast('start-call-failed', {
            title: 'Call Failed',
            description: msg,
            variant: 'destructive',
          });
        }
        refreshCallHistory().catch(() => { });
      } finally {
        if (attemptAbortControllerRef.current === attemptController) {
          attemptAbortControllerRef.current = null;
          startCallInFlightRef.current = false;
        }
      }
    },
    [
      refreshCallHistory,
      refreshDevices,
      resetCallResources,
      resolveMissingParticipantNames,
      showDedupedToast,
      toast,
      user,
    ],
  );

  const joinAndConnectLiveKit = useCallback(
    async (
      callIdNum: number,
      callType: CallType,
      alreadyAccepted: boolean,
      sessionGen: number,
      signal: AbortSignal,
      expectedLockGen?: number,
      mediaOverride?: { initialMicEnabled?: boolean; initialCameraEnabled?: boolean },
    ) => {
      const isStale = () =>
        signal.aborted ||
        sessionInstanceRef.current !== sessionGen ||
        isLoggingOutRef.current ||
        intentionalTerminationRef.current ||
        (expectedLockGen !== undefined &&
          !callTabLock.verifyOwnership({ backendCallId: callIdNum, generation: expectedLockGen }));

      markCallCorrelationTimestamp(`call:${callIdNum}`, 'accepted');
      const tokenResp = alreadyAccepted
        ? await callApiService.joinCall(callIdNum, signal)
        : await (async () => {
          await callApiService.acceptCall(callIdNum, signal);
          if (isStale()) {
            callApiService.leaveCall(callIdNum).catch(() => { });
            throw new StaleCallSessionError();
          }
          acceptedCallIdsRef.current.add(callIdNum);
          callTabLock.postCrossTabMessage('CALL_ACCEPTED', {
            callId: String(callIdNum),
            backendCallId: callIdNum,
            generation: expectedLockGen,
          });
          logCallDiagnostic({
            callId: callIdNum,
            side: 'receiver',
            event: 'Acceptance confirmed',
            nextState: 'connecting',
          });
          setActiveCall((prev) => {
            if (!prev || prev.backendCallId !== callIdNum || sessionInstanceRef.current !== sessionGen) {
              return prev;
            }
            const next = { ...prev, isAccepted: true };
            activeCallRef.current = next;
            return next;
          });
          return callApiService.joinCall(callIdNum, signal);
        })();

      if (isStale()) {
        if (acceptedCallIdsRef.current.has(callIdNum) && callTabLock.verifyOwnership({ backendCallId: callIdNum, generation: expectedLockGen })) {
          acceptedCallIdsRef.current.delete(callIdNum);
          callApiService.leaveCall(callIdNum).catch(() => { });
        }
        throw new StaleCallSessionError();
      }

      timerManagerRef.current?.scheduleConnectingTimeout({
        sessionCallId: String(tokenResp.call_id),
        backendCallId: tokenResp.call_id,
        getCurrentCall: () => activeCallRef.current,
        onTimeout: (stalledCall) => {
          logCallDiagnostic({
            callId: tokenResp.call_id,
            side: 'receiver',
            event: 'Pre-connection handshake timeout fired',
            prevState: stalledCall.status,
            nextState: 'error',
            detail: { terminationSource: 'timer:connecting_handshake' },
          });
          void livekitService.disconnect();
          const errored: CallSession = {
            ...stalledCall,
            status: 'error',
            isAccepted: true,
            errorMessage: 'Media connection timed out. Please retry joining.',
            statusMessage: 'Media connection timed out. Please retry joining.',
            isRoomConnected: false,
            isTransportConnected: false,
          };
          activeCallRef.current = errored;
          setActiveCall(errored);
        },
      });

      const connectResult = await livekitService.connect(tokenResp.livekit_url, tokenResp.token, {
        callId: tokenResp.call_id,
        callType,
        audioDeviceId: selectedAudioInputIdRef.current || undefined,
        videoDeviceId: selectedVideoDeviceIdRef.current || undefined,
        initialMicEnabled: mediaOverride?.initialMicEnabled ?? true,
        initialCameraEnabled: mediaOverride?.initialCameraEnabled ?? callType === 'video',
        signal,
      });

      if (isStale()) {
        await livekitService.disconnect().catch(() => { });
        if (acceptedCallIdsRef.current.has(callIdNum)) {
          acceptedCallIdsRef.current.delete(callIdNum);
          callApiService.leaveCall(callIdNum).catch(() => { });
        }
        throw new StaleCallSessionError();
      }

      timerManagerRef.current?.clearSetupTimers();
      lastJoinSessionRef.current = {
        callId: tokenResp.call_id,
        callType,
        recoveryAttempts: 0,
      };
      await refreshDevices();

      if (connectResult.cameraUnavailableMessage) {
        setMediaErrorMessage(connectResult.cameraUnavailableMessage);
      } else if (connectResult.mediaWarnings.length > 0) {
        toast({
          title: 'Media Device Notice',
          description: connectResult.mediaWarnings.join(' '),
        });
      }

      const snap = livekitService.getSnapshot();
      const isPeerConnected = snap.isRoomConnected && snap.hasRemoteParticipants;

      logCallDiagnostic({
        callId: tokenResp.call_id,
        side: 'receiver',
        event: 'LiveKit room connected',
        prevState: 'connecting',
        nextState: isPeerConnected ? 'connected' : 'connecting',
        detail: { isRoomConnected: snap.isRoomConnected, isPeerConnected },
      });

      setActiveCall((prev) => {
        if (!prev || sessionInstanceRef.current !== sessionGen) return prev;
        const next: CallSession = {
          ...prev,
          callId: String(tokenResp.call_id),
          backendCallId: tokenResp.call_id,
          roomName: tokenResp.room_name,
          livekitUrl: tokenResp.livekit_url,
          isAccepted: true,
          isRoomConnected: snap.isRoomConnected,
          isTransportConnected: isPeerConnected,
          connectedAt: pickPreservedConnectedAt(
            pickPreservedConnectedAt(prev.connectedAt, tokenResp.connected_at),
            isPeerConnected ? toISTDateTimeISO(getSyncedNowDate()) : undefined,
          ),
          status: isPeerConnected ? 'connected' : 'connecting',
          statusMessage: isPeerConnected ? undefined : 'Waiting for participant media...',
          errorMessage: undefined,
        };
        activeCallRef.current = next;
        return next;
      });
    },
    [refreshDevices, toast],
  );

  useEffect(() => {
    joinAndConnectLiveKitRef.current = joinAndConnectLiveKit;
  }, [joinAndConnectLiveKit]);

  const acceptIncomingCall = useCallback(async () => {
    const incoming = incomingCallRef.current;
    if (
      !user ||
      !canStartIncomingCallAction({
        incomingCall: incoming,
        isAcceptInFlight: acceptInFlightRef.current,
        isRejectInFlight: rejectInFlightRef.current,
        isLoggingOut: isLoggingOutRef.current,
      }) ||
      !incoming
    ) {
      return;
    }

    const callIdNum = incoming.backendCallId ?? Number(incoming.callId);
    if (!Number.isFinite(callIdNum) || callIdNum <= 0) {
      toast({
        title: 'Cannot Join Call',
        description: 'Invalid backend call ID for this incoming call.',
        variant: 'destructive',
      });
      return;
    }

    if (
      handledElsewhereCallIdsRef.current.has(callIdNum) ||
      callTabLock.hasRemoteOwnerForCall(callIdNum)
    ) {
      callRingtoneService.stop(incoming.callId, true);
      callTabLock.releaseRingtoneOwnership(incoming.callId, 'terminal');
      setIncomingCall(null);
      showDedupedToast(`answered-other-${callIdNum}`, {
        title: 'Incoming Call',
        description: SAFE_ERROR_MESSAGES.CALL_ANSWERED_IN_OTHER_TAB,
      });
      return;
    }

    acceptInFlightRef.current = true;
    setIsAcceptingCall(true);
    let acquiredLockGen: number | undefined;
    try {
      const lockResult = await callTabLock.acquireOwnership({
        callId: incoming.callId,
        backendCallId: callIdNum,
        state: 'connecting',
        reason: 'incoming_accept',
      });

      if (!lockResult.acquired || !lockResult.ownership) {
        callRingtoneService.stop(incoming.callId, true);
        callTabLock.releaseRingtoneOwnership(incoming.callId, 'terminal');
        setIncomingCall(null);
        const sameCallAnswered =
          lockResult.remoteOwner?.backendCallId === callIdNum ||
          handledElsewhereCallIdsRef.current.has(callIdNum);
        showDedupedToast(`accept-blocked-${callIdNum}`, {
          title: sameCallAnswered ? 'Incoming Call' : 'Call Already Active',
          description: sameCallAnswered
            ? SAFE_ERROR_MESSAGES.CALL_ANSWERED_IN_OTHER_TAB
            : SAFE_ERROR_MESSAGES.CALL_ACTIVE_IN_OTHER_TAB,
          variant: sameCallAnswered ? 'default' : 'destructive',
        });
        acceptInFlightRef.current = false;
        setIsAcceptingCall(false);
        return;
      }

      acquiredLockGen = lockResult.ownership.generation;
      activeOwnershipGenerationRef.current = acquiredLockGen;
    } catch {
      acceptInFlightRef.current = false;
      setIsAcceptingCall(false);
      return;
    }

    intentionalTerminationRef.current = false;
    const sessionGen = ++sessionInstanceRef.current;
    attemptAbortControllerRef.current?.abort();
    const attemptController = new AbortController();
    attemptAbortControllerRef.current = attemptController;
    callRingtoneService.stop(incoming.callId, true);
    callTabLock.releaseRingtoneOwnership(incoming.callId, 'terminal');
    setMediaErrorMessage(null);
    lastJoinedMediaPrefsRef.current = {
      isMuted: false,
      isCameraOn: incoming.callType === 'video',
    };
    setIncomingCall(null);
    const wasAccepted = acceptedCallIdsRef.current.has(callIdNum);
    setActiveCall({
      ...incoming,
      backendCallId: callIdNum,
      status: 'connecting',
      statusMessage: wasAccepted
        ? 'Rejoining LiveKit call room...'
        : 'Accepting call and joining LiveKit room...',
      isAccepted: wasAccepted,
      isTransportConnected: false,
      isRoomConnected: false,
    });

    try {
      await joinAndConnectLiveKit(
        callIdNum,
        incoming.callType,
        wasAccepted,
        sessionGen,
        attemptController.signal,
        acquiredLockGen,
      );
    } catch (err: unknown) {
      if (
        isAbortedRequestError(err) ||
        err instanceof StaleCallSessionError ||
        attemptController.signal.aborted ||
        sessionInstanceRef.current !== sessionGen ||
        isLoggingOutRef.current ||
        intentionalTerminationRef.current
      ) {
        await callTabLock.releaseOwnership({
          backendCallId: callIdNum,
          generation: acquiredLockGen,
          reason: 'accept_aborted_or_stale',
        });
        if (activeOwnershipGenerationRef.current === acquiredLockGen) {
          activeOwnershipGenerationRef.current = undefined;
        }
        return;
      }
      const acceptSucceeded = acceptedCallIdsRef.current.has(callIdNum);
      const isEnded = isTerminatedCallError(err);
      const msg = mapCallErrorMessage(err, acceptSucceeded ? 'join' : 'accept');
      logCallDiagnostic({
        callId: callIdNum,
        side: 'receiver',
        event: acceptSucceeded ? 'Call join failed' : 'Call accept failed',
        detail: { reason: sanitizeErrorForDiagnostic(err), isEnded },
      });
      setMediaErrorMessage(msg);
      await livekitService.disconnect().catch(() => { });

      if (acceptSucceeded && !isEnded) {
        // Keep recovery UI + ownership open so user can retry /join without repeating /accept
        callTabLock.updateOwnershipCall({
          backendCallId: callIdNum,
          state: 'error',
          generation: acquiredLockGen,
        });
        setActiveCall((prev) =>
          prev && sessionInstanceRef.current === sessionGen
            ? {
              ...prev,
              status: 'error',
              isAccepted: true,
              errorMessage: msg,
              statusMessage: 'Call accepted, but joining the media room failed. You can retry joining.',
              isTransportConnected: false,
              isRoomConnected: false,
            }
            : prev,
        );
      } else {
        acceptedCallIdsRef.current.delete(callIdNum);
        await callTabLock.releaseOwnership({
          backendCallId: callIdNum,
          generation: acquiredLockGen,
          reason: isEnded ? 'accept_ended' : 'accept_failed',
        });
        if (activeOwnershipGenerationRef.current === acquiredLockGen) {
          activeOwnershipGenerationRef.current = undefined;
        }
        await resetCallResources();
        if (sessionInstanceRef.current === sessionGen) {
          setActiveCall(null);
        }
        refreshCallHistory().catch(() => { });
        showDedupedToast(`accept-failed-${callIdNum}`, {
          title: isEnded ? 'Call Ended' : acceptSucceeded ? 'Join Failed' : 'Cannot Accept Call',
          description: msg,
          variant: isEnded ? 'default' : 'destructive',
        });
      }
    } finally {
      if (attemptAbortControllerRef.current === attemptController) {
        attemptAbortControllerRef.current = null;
      }
      acceptInFlightRef.current = false;
      setIsAcceptingCall(false);
    }
  }, [joinAndConnectLiveKit, refreshCallHistory, resetCallResources, showDedupedToast, toast, user]);

  const retryJoinCall = useCallback(async () => {
    const currentCall = activeCallRef.current;
    if (!currentCall || !user || acceptInFlightRef.current || isLoggingOutRef.current) return;

    const callIdNum = currentCall.backendCallId ?? Number(currentCall.callId);
    if (!Number.isFinite(callIdNum) || callIdNum <= 0) return;

    const alreadyAccepted =
      Boolean(currentCall.isAccepted) || acceptedCallIdsRef.current.has(callIdNum);

    acceptInFlightRef.current = true;
    setIsRetryingJoin(true);
    let lockGen = activeOwnershipGenerationRef.current;
    try {
      const lockResult = await callTabLock.acquireOwnership({
        callId: String(callIdNum),
        backendCallId: callIdNum,
        state: 'connecting',
        reason: 'retry_join',
        allowReuseForCall: true,
      });
      if (!lockResult.acquired || !lockResult.ownership) {
        showDedupedToast(`retry-blocked-${callIdNum}`, {
          title: 'Call Already Active',
          description: SAFE_ERROR_MESSAGES.CALL_ACTIVE_IN_OTHER_TAB,
          variant: 'destructive',
        });
        acceptInFlightRef.current = false;
        setIsRetryingJoin(false);
        return;
      }
      lockGen = lockResult.ownership.generation;
      activeOwnershipGenerationRef.current = lockGen;
    } catch {
      acceptInFlightRef.current = false;
      setIsRetryingJoin(false);
      return;
    }

    intentionalTerminationRef.current = false;
    const sessionGen = ++sessionInstanceRef.current;
    attemptAbortControllerRef.current?.abort();
    const attemptController = new AbortController();
    attemptAbortControllerRef.current = attemptController;
    setMediaErrorMessage(null);
    setActiveCall((prev) =>
      prev
        ? {
          ...prev,
          status: 'connecting',
          statusMessage: 'Retrying LiveKit room join...',
          errorMessage: undefined,
        }
        : null,
    );

    try {
      await joinAndConnectLiveKit(
        callIdNum,
        currentCall.callType,
        alreadyAccepted,
        sessionGen,
        attemptController.signal,
        lockGen,
      );
    } catch (err: unknown) {
      if (
        isAbortedRequestError(err) ||
        err instanceof StaleCallSessionError ||
        attemptController.signal.aborted ||
        sessionInstanceRef.current !== sessionGen ||
        isLoggingOutRef.current ||
        intentionalTerminationRef.current
      ) {
        return;
      }
      const isEnded = isTerminatedCallError(err);
      const msg = mapCallErrorMessage(err, 'join');
      logCallDiagnostic({
        callId: callIdNum,
        side: currentCall.direction === 'incoming' ? 'receiver' : 'caller',
        event: 'Retry join failed',
        detail: { reason: sanitizeErrorForDiagnostic(err), isEnded },
      });
      setMediaErrorMessage(msg);
      await livekitService.disconnect().catch(() => { });

      if (isEnded) {
        acceptedCallIdsRef.current.delete(callIdNum);
        callTabLock.clearRefreshRecoveryCandidate();
        await callTabLock.releaseOwnership({
          backendCallId: callIdNum,
          generation: lockGen,
          reason: 'retry_join_ended',
        });
        if (activeOwnershipGenerationRef.current === lockGen) {
          activeOwnershipGenerationRef.current = undefined;
        }
        await resetCallResources();
        if (sessionInstanceRef.current === sessionGen) {
          activeCallRef.current = null;
          setActiveCall(null);
        }
        refreshCallHistory().catch(() => { });
        showDedupedToast(`ended-${callIdNum}`, {
          title: 'Call Ended',
          description: msg,
        });
      } else {
        callTabLock.updateOwnershipCall({
          backendCallId: callIdNum,
          state: 'error',
          generation: lockGen,
        });
        setActiveCall((prev) =>
          prev && sessionInstanceRef.current === sessionGen
            ? {
              ...prev,
              status: 'error',
              errorMessage: msg,
              statusMessage: SAFE_ERROR_MESSAGES.CALL_JOIN_RETRY,
              isTransportConnected: false,
              isRoomConnected: false,
            }
            : prev,
        );
      }
    } finally {
      if (attemptAbortControllerRef.current === attemptController) {
        attemptAbortControllerRef.current = null;
      }
      acceptInFlightRef.current = false;
      setIsRetryingJoin(false);
    }
  }, [joinAndConnectLiveKit, refreshCallHistory, resetCallResources, showDedupedToast, user]);

  const rejectIncomingCall = useCallback(async () => {
    const incoming = incomingCallRef.current;
    if (
      !user ||
      !canStartIncomingCallAction({
        incomingCall: incoming,
        isAcceptInFlight: acceptInFlightRef.current,
        isRejectInFlight: rejectInFlightRef.current,
        isLoggingOut: isLoggingOutRef.current,
      }) ||
      !incoming
    ) {
      return;
    }

    const callIdNum = incoming.backendCallId ?? Number(incoming.callId);
    callRingtoneService.stop(incoming.callId, true);
    callTabLock.releaseRingtoneOwnership(incoming.callId, 'terminal');

    if (
      Number.isFinite(callIdNum) &&
      callIdNum > 0 &&
      (handledElsewhereCallIdsRef.current.has(callIdNum) ||
        callTabLock.hasRemoteOwnerForCall(callIdNum))
    ) {
      // Do not send duplicate/conflicting Reject when another tab already accepted
      setIncomingCall((prev) => (prev?.callId === incoming.callId ? null : prev));
      return;
    }

    rejectInFlightRef.current = true;
    rejectInFlightCallIdRef.current =
      Number.isFinite(callIdNum) && callIdNum > 0 ? callIdNum : null;
    setIsRejectingCall(true);

    try {
      if (Number.isFinite(callIdNum) && callIdNum > 0) {
        await callApiService.rejectCall(callIdNum);
        terminatedCallIdsRef.current.add(callIdNum);
        callTabLock.postCrossTabMessage('CALL_REJECTED', {
          callId: incoming.callId,
          backendCallId: callIdNum,
          reason: 'manual_reject',
        });
        setIncomingCall((prev) => (prev?.callId === incoming.callId ? null : prev));
        await refreshCallHistory().catch(() => { });
        callTabLock.postCrossTabMessage('CALL_HISTORY_UPDATED', {
          callId: incoming.callId,
          backendCallId: callIdNum,
          reason: 'reject',
        });
      } else {
        setIncomingCall((prev) => (prev?.callId === incoming.callId ? null : prev));
      }
    } catch (err: unknown) {
      const isTerminated = Number.isFinite(callIdNum) && callIdNum > 0
        ? isTerminatedCallError(err) || terminatedCallIdsRef.current.has(callIdNum)
        : isTerminatedCallError(err);
      const isElsewhere =
        Number.isFinite(callIdNum) &&
        callIdNum > 0 &&
        (handledElsewhereCallIdsRef.current.has(callIdNum) ||
          callTabLock.hasRemoteOwnerForCall(callIdNum));

      if (isTerminated && Number.isFinite(callIdNum) && callIdNum > 0) {
        terminatedCallIdsRef.current.add(callIdNum);
      }

      if (
        shouldRestoreIncomingCallAfterRejectFailure({
          failedCall: incoming,
          currentIncomingCall: incomingCallRef.current,
          currentActiveCall: activeCallRef.current,
          isTerminatedCall: isTerminated,
          isHandledElsewhere: isElsewhere,
          isLoggingOut: isLoggingOutRef.current,
        })
      ) {
        setIncomingCall(incoming);
        showDedupedToast(`reject-failed-${incoming.callId}`, {
          title: 'Decline Failed',
          description: mapCallErrorMessage(err, 'reject'),
          variant: 'destructive',
        });
      } else {
        setIncomingCall((prev) => (prev?.callId === incoming.callId ? null : prev));
      }
    } finally {
      rejectInFlightRef.current = false;
      rejectInFlightCallIdRef.current = null;
      setIsRejectingCall(false);
    }
  }, [refreshCallHistory, showDedupedToast, user]);

  const leaveCall = useCallback(async () => {
    const currentCall = activeCallRef.current;
    if (!currentCall) {
      await resetCallResources();
      await callTabLock.releaseOwnership({
        generation: activeOwnershipGenerationRef.current,
        reason: 'leave_no_active',
      });
      activeOwnershipGenerationRef.current = undefined;
      return;
    }
    if (endInFlightRef.current) return;
    endInFlightRef.current = true;
    const endOpId = ++endOperationIdRef.current;
    setIsEndingCall(true);
    intentionalTerminationRef.current = true;
    sessionInstanceRef.current += 1;
    attemptAbortControllerRef.current?.abort();
    attemptAbortControllerRef.current = null;

    const callIdNum = currentCall.backendCallId ?? Number(currentCall.callId);
    const ownsCall = callTabLock.verifyOwnership({
      backendCallId: currentCall.backendCallId,
      generation: activeOwnershipGenerationRef.current,
    });
    logCallDiagnostic({
      callId: currentCall.backendCallId ?? currentCall.callId,
      side: currentCall.direction === 'incoming' ? 'receiver' : 'caller',
      event: 'Disconnect detected',
      prevState: currentCall.status,
      nextState: 'ended',
      detail: { terminationSource: 'manual:leaveCall', ownsCall },
    });
    activeCallRef.current = null;
    setActiveCall(null);
    callTabLock.clearRefreshRecoveryCandidate();

    try {
      if (
        Number.isFinite(callIdNum) &&
        callIdNum > 0 &&
        screenShareCoordinatorRef.current?.isLocallyOwningLock(callIdNum)
      ) {
        await stopScreenShareInternalRef.current({
          nextState: 'idle',
          lockGeneration: activeScreenLockGenRef.current,
          sendStopApi: true,
        });
      }
      await resetCallResources();

      if (ownsCall && Number.isFinite(callIdNum) && callIdNum > 0) {
        terminatedCallIdsRef.current.add(callIdNum);
        acceptedCallIdsRef.current.delete(callIdNum);
        callTabLock.postCrossTabMessage(
          currentCall.callMode === 'group' ? 'CALL_LEFT' : 'CALL_ENDED',
          { callId: currentCall.callId, backendCallId: callIdNum },
        );
        await callApiService.leaveCall(callIdNum);
        await refreshCallHistory();
        callTabLock.postCrossTabMessage('CALL_HISTORY_UPDATED', {
          callId: currentCall.callId,
          backendCallId: callIdNum,
          reason: 'leave',
        });
      }
    } catch (err: unknown) {
      logCallDiagnostic({
        callId: currentCall.backendCallId ?? currentCall.callId,
        side: currentCall.direction === 'incoming' ? 'receiver' : 'caller',
        event: 'Leave call API error',
        detail: { reason: sanitizeErrorForDiagnostic(err) },
      });
    } finally {
      await callTabLock.releaseOwnership({
        backendCallId: currentCall.backendCallId,
        generation: activeOwnershipGenerationRef.current,
        reason: 'manual_leave',
      });
      activeOwnershipGenerationRef.current = undefined;
      if (endOperationIdRef.current === endOpId) {
        endInFlightRef.current = false;
        setIsEndingCall(false);
    isSpeakerMutedRef.current = false;
    setIsSpeakerMuted(false);
      }
    }
  }, [refreshCallHistory, resetCallResources]);

  const endCall = useCallback(async () => {
    const currentCall = activeCallRef.current;
    if (!currentCall) {
      await resetCallResources();
      await callTabLock.releaseOwnership({
        generation: activeOwnershipGenerationRef.current,
        reason: 'end_no_active',
      });
      activeOwnershipGenerationRef.current = undefined;
      return;
    }
    if (endInFlightRef.current) return;
    endInFlightRef.current = true;
    const endOpId = ++endOperationIdRef.current;
    setIsEndingCall(true);
    const callIdNum = currentCall.backendCallId ?? Number(currentCall.callId);
    const currentUserId = userRef.current?.id ? String(userRef.current.id) : currentAuthUserId;
    const isAllowedToEnd = canEndCallForEveryone(currentCall, currentUserId);
    const shouldLeaveInsteadOfEnd =
      currentCall.callMode === 'group' && !isAllowedToEnd;
    const ownsCall = callTabLock.verifyOwnership({
      backendCallId: currentCall.backendCallId,
      generation: activeOwnershipGenerationRef.current,
    });
    const isGroupCreatorAuthoritativeEnd =
      currentCall.callMode === 'group' &&
      isAllowedToEnd &&
      currentCall.status !== 'error' &&
      ownsCall &&
      Number.isFinite(callIdNum) &&
      callIdNum > 0;

    if (isGroupCreatorAuthoritativeEnd) {
      const capturedOwnershipGen = activeOwnershipGenerationRef.current;
      const capturedSessionGen = sessionInstanceRef.current;
      logCallDiagnostic({
        callId: callIdNum,
        side: currentCall.direction === 'incoming' ? 'receiver' : 'caller',
        event: 'END_FOR_EVERYONE_CLICKED',
        prevState: currentCall.status,
        detail: { callMode: 'group', ownsCall: true },
      });
      logCallDiagnostic({
        callId: callIdNum,
        side: currentCall.direction === 'incoming' ? 'receiver' : 'caller',
        event: 'END_PERMISSION_ALLOWED',
        detail: { callMode: 'group' },
      });
      logCallDiagnostic({
        callId: callIdNum,
        side: currentCall.direction === 'incoming' ? 'receiver' : 'caller',
        event: 'END_REQUEST_STARTED',
        detail: { callMode: 'group' },
      });

      let shouldFinalizeLocally = false;
      try {
        await callApiService.endCall(callIdNum);
        logCallDiagnostic({
          callId: callIdNum,
          side: currentCall.direction === 'incoming' ? 'receiver' : 'caller',
          event: 'END_REQUEST_SUCCEEDED',
          detail: { callMode: 'group' },
        });
        shouldFinalizeLocally = true;
      } catch (err: unknown) {
        // If remote call:ended already tore down this exact call while HTTP was in flight, treat as idempotent.
        if (
          activeCallRef.current?.backendCallId !== callIdNum ||
          terminatedCallIdsRef.current.has(callIdNum)
        ) {
          logCallDiagnostic({
            callId: callIdNum,
            side: currentCall.direction === 'incoming' ? 'receiver' : 'caller',
            event: 'END_ALREADY_TERMINATED',
            detail: { reason: 'terminated_while_end_in_flight' },
          });
          return;
        }
        const classified = classifyEndCallApiError(err);
        if (classified.action === 'finalize_already_ended') {
          logCallDiagnostic({
            callId: callIdNum,
            side: currentCall.direction === 'incoming' ? 'receiver' : 'caller',
            event: 'END_ALREADY_TERMINATED',
            detail: { httpStatus: classified.httpStatus, category: classified.category },
          });
          shouldFinalizeLocally = true;
        } else {
          logCallDiagnostic({
            callId: callIdNum,
            side: currentCall.direction === 'incoming' ? 'receiver' : 'caller',
            event: classified.category === 'timeout' ? 'END_REQUEST_TIMEOUT' : 'END_REQUEST_FAILED',
            detail: { httpStatus: classified.httpStatus, category: classified.category },
          });
          showDedupedToast(
            classified.category === 'forbidden' ? 'end-forbidden' : `end-failed-${callIdNum}`,
            {
              title:
                classified.category === 'forbidden'
                  ? 'Cannot End Group Call'
                  : 'End Call Failed',
              description: classified.userMessage,
              variant: 'destructive',
            },
          );
          return;
        }
      } finally {
        if (!shouldFinalizeLocally && endOperationIdRef.current === endOpId) {
          endInFlightRef.current = false;
          setIsEndingCall(false);
    isSpeakerMutedRef.current = false;
    setIsSpeakerMuted(false);
        }
      }

      // Guard against stale completion if a newer call started or socket call:ended already cleaned up.
      if (
        sessionInstanceRef.current !== capturedSessionGen ||
        activeCallRef.current?.backendCallId !== callIdNum
      ) {
        if (endOperationIdRef.current === endOpId) {
          endInFlightRef.current = false;
          setIsEndingCall(false);
    isSpeakerMutedRef.current = false;
    setIsSpeakerMuted(false);
        }
        return;
      }

      logCallDiagnostic({
        callId: callIdNum,
        side: currentCall.direction === 'incoming' ? 'receiver' : 'caller',
        event: 'END_CLEANUP_STARTED',
        detail: { reason: 'api_confirmed_end' },
      });
      intentionalTerminationRef.current = true;
      sessionInstanceRef.current += 1;
      attemptAbortControllerRef.current?.abort();
      attemptAbortControllerRef.current = null;
      acceptedCallIdsRef.current.delete(callIdNum);
      terminatedCallIdsRef.current.add(callIdNum);
      activeCallRef.current = null;
      setActiveCall(null);
      callTabLock.clearRefreshRecoveryCandidate();
      callTabLock.postCrossTabMessage('CALL_ENDED', {
        callId: currentCall.callId,
        backendCallId: callIdNum,
        reason: 'creator_end_confirmed',
      });

      try {
        if (screenShareCoordinatorRef.current?.isLocallyOwningLock(callIdNum)) {
          await stopScreenShareInternalRef.current({
            nextState: 'idle',
            lockGeneration: activeScreenLockGenRef.current,
            sendStopApi: true,
          });
        }
        await resetCallResources();
        await refreshCallHistory();
        callTabLock.postCrossTabMessage('CALL_HISTORY_UPDATED', {
          callId: currentCall.callId,
          backendCallId: callIdNum,
          reason: 'end',
        });
      } finally {
        await callTabLock.releaseOwnership({
          backendCallId: callIdNum,
          generation: capturedOwnershipGen,
          reason: 'manual_end_confirmed',
        });
        if (activeOwnershipGenerationRef.current === capturedOwnershipGen) {
          activeOwnershipGenerationRef.current = undefined;
        }
        if (endOperationIdRef.current === endOpId) {
          endInFlightRef.current = false;
          setIsEndingCall(false);
    isSpeakerMutedRef.current = false;
    setIsSpeakerMuted(false);
        }
        logCallDiagnostic({
          callId: callIdNum,
          side: currentCall.direction === 'incoming' ? 'receiver' : 'caller',
          event: 'END_CLEANUP_COMPLETED',
          detail: { reason: 'api_confirmed_end' },
        });
      }
      return;
    }

    intentionalTerminationRef.current = true;
    sessionInstanceRef.current += 1;
    attemptAbortControllerRef.current?.abort();
    attemptAbortControllerRef.current = null;

    logCallDiagnostic({
      callId: currentCall.backendCallId ?? currentCall.callId,
      side: currentCall.direction === 'incoming' ? 'receiver' : 'caller',
      event: 'Disconnect detected',
      prevState: currentCall.status,
      nextState: 'ended',
      detail: {
        terminationSource: shouldLeaveInsteadOfEnd
          ? 'manual:leaveCall_nonCreatorGuard'
          : 'manual:endCall',
        ownsCall,
      },
    });
    activeCallRef.current = null;
    setActiveCall(null);
    callTabLock.clearRefreshRecoveryCandidate();

    try {
      if (
        Number.isFinite(callIdNum) &&
        callIdNum > 0 &&
        screenShareCoordinatorRef.current?.isLocallyOwningLock(callIdNum)
      ) {
        await stopScreenShareInternalRef.current({
          nextState: 'idle',
          lockGeneration: activeScreenLockGenRef.current,
          sendStopApi: true,
        });
      }
      await resetCallResources();

      if (ownsCall && Number.isFinite(callIdNum) && callIdNum > 0) {
        acceptedCallIdsRef.current.delete(callIdNum);
        terminatedCallIdsRef.current.add(callIdNum);
        callTabLock.postCrossTabMessage(
          shouldLeaveInsteadOfEnd ? 'CALL_LEFT' : 'CALL_ENDED',
          { callId: currentCall.callId, backendCallId: callIdNum },
        );
        if (currentCall.status === 'error' && currentCall.isAccepted) {
          await callApiService.leaveCall(callIdNum);
        } else if (shouldLeaveInsteadOfEnd && currentCall.status !== 'error') {
          await callApiService.leaveCall(callIdNum);
        } else if (currentCall.status !== 'error') {
          await callApiService.endCall(callIdNum);
        }
        await refreshCallHistory();
        callTabLock.postCrossTabMessage('CALL_HISTORY_UPDATED', {
          callId: currentCall.callId,
          backendCallId: callIdNum,
          reason: 'end',
        });
      }
    } catch (err: unknown) {
      logCallDiagnostic({
        callId: currentCall.backendCallId ?? currentCall.callId,
        side: currentCall.direction === 'incoming' ? 'receiver' : 'caller',
        event: 'End/Leave call API error',
        detail: { reason: sanitizeErrorForDiagnostic(err) },
      });
      const status =
        err && typeof err === 'object' && 'status' in err
          ? Number((err as { status?: unknown }).status)
          : undefined;
      if (status === 403) {
        showDedupedToast('end-forbidden', {
          title: 'Cannot End Group Call',
          description: SAFE_ERROR_MESSAGES.CALL_END_FORBIDDEN,
        });
      }
    } finally {
      await callTabLock.releaseOwnership({
        backendCallId: currentCall.backendCallId,
        generation: activeOwnershipGenerationRef.current,
        reason: 'manual_end',
      });
      activeOwnershipGenerationRef.current = undefined;
      endInFlightRef.current = false;
      setIsEndingCall(false);
    isSpeakerMutedRef.current = false;
    setIsSpeakerMuted(false);
    }
  }, [currentAuthUserId, refreshCallHistory, resetCallResources, showDedupedToast]);

  // Register bounded authenticated pre-logout cleanup while JWT/tenant headers are still intact
  useEffect(() => {
    return registerPreLogoutCallCleanup(async () => {
      if (isLoggingOutRef.current) return;
      isLoggingOutRef.current = true;
      pendingRefreshCandidateRef.current = null;
      clearCallDiagnostics();
      intentionalTerminationRef.current = true;
      sessionInstanceRef.current += 1;
      attemptAbortControllerRef.current?.abort();
      attemptAbortControllerRef.current = null;
      historyAbortRef.current?.abort();

      const pendingIncoming = incomingCallRef.current;
      const pendingActive = activeCallRef.current;
      const ownsActive = pendingActive
        ? callTabLock.verifyOwnership({
            backendCallId: pendingActive.backendCallId,
            generation: activeOwnershipGenerationRef.current,
          })
        : false;

      logCallDiagnostic({
        callId: pendingActive?.backendCallId ?? pendingIncoming?.backendCallId,
        side: 'system',
        event: 'Logout coordination',
        detail: { trigger: 'local_logout', ownsActive },
      });

      callTabLock.clearRefreshRecoveryCandidate();
      callTabLock.postCrossTabMessage('LOGOUT_STARTED', {
        callId: pendingActive?.callId ?? pendingIncoming?.callId,
        backendCallId: pendingActive?.backendCallId ?? pendingIncoming?.backendCallId,
        reason: 'logout_initiated',
      });

      if (pendingIncoming) {
        callRingtoneService.stop(pendingIncoming.callId, true);
        callTabLock.releaseRingtoneOwnership(pendingIncoming.callId, 'terminal');
      }
      incomingCallRef.current = null;
      activeCallRef.current = null;
      setIncomingCall(null);
      setActiveCall(null);

      const activeIdForShare = pendingActive
        ? pendingActive.backendCallId ?? Number(pendingActive.callId)
        : undefined;
      if (
        activeIdForShare &&
        Number.isFinite(activeIdForShare) &&
        activeIdForShare > 0 &&
        screenShareCoordinatorRef.current?.isLocallyOwningLock(activeIdForShare)
      ) {
        await stopScreenShareInternalRef.current({
          nextState: 'idle',
          lockGeneration: activeScreenLockGenRef.current,
          sendStopApi: true,
        }).catch(() => { });
      }

      await resetCallResources().catch(() => { });

      if (endInFlightRef.current) {
        await callTabLock.releaseOwnership({
          generation: activeOwnershipGenerationRef.current,
          reason: 'logout_cleanup',
        });
        activeOwnershipGenerationRef.current = undefined;
        return;
      }
      endInFlightRef.current = true;
      try {
        const activeIdNum = pendingActive
          ? pendingActive.backendCallId ?? Number(pendingActive.callId)
          : undefined;
        if (ownsActive && pendingActive && activeIdNum && Number.isFinite(activeIdNum) && activeIdNum > 0) {
          acceptedCallIdsRef.current.delete(activeIdNum);
          if (pendingActive.callMode === 'group') {
            await callApiService.leaveCall(activeIdNum).catch(() => { });
          } else if (pendingActive.status === 'error' && pendingActive.isAccepted) {
            await callApiService.leaveCall(activeIdNum).catch(() => { });
          } else if (pendingActive.status !== 'error') {
            await callApiService.endCall(activeIdNum).catch(() => { });
          }
        }

        const incomingIdNum = pendingIncoming
          ? pendingIncoming.backendCallId ?? Number(pendingIncoming.callId)
          : undefined;
        if (
          pendingIncoming &&
          incomingIdNum &&
          Number.isFinite(incomingIdNum) &&
          incomingIdNum > 0 &&
          incomingIdNum !== activeIdNum &&
          !handledElsewhereCallIdsRef.current.has(incomingIdNum) &&
          !callTabLock.hasRemoteOwnerForCall(incomingIdNum)
        ) {
          await callApiService.rejectCall(incomingIdNum).catch(() => { });
        }
      } finally {
        await callTabLock.releaseOwnership({
          generation: activeOwnershipGenerationRef.current,
          reason: 'logout_cleanup',
        });
        activeOwnershipGenerationRef.current = undefined;
        endInFlightRef.current = false;
        acceptedCallIdsRef.current.clear();
        busyDeclineIdsRef.current.clear();
      }
    });
  }, [resetCallResources]);

  const markCallMissed = useCallback(
    async (callId: number) => {
      if (!Number.isFinite(callId) || callId <= 0) return;
      if (
        (rejectInFlightRef.current && rejectInFlightCallIdRef.current === callId) ||
        terminatedCallIdsRef.current.has(callId) ||
        acceptedCallIdsRef.current.has(callId) ||
        handledElsewhereCallIdsRef.current.has(callId) ||
        callTabLock.hasRemoteOwnerForCall(callId)
      ) {
        return;
      }
      terminatedCallIdsRef.current.add(callId);
      callTabLock.postCrossTabMessage('CALL_ENDED', {
        callId: String(callId),
        backendCallId: callId,
        reason: 'missed_timeout',
      });
      try {
        await callApiService.markMissed(callId);
      } catch (err: unknown) {
        const status =
          err && typeof err === 'object' && 'status' in err
            ? Number((err as { status?: unknown }).status)
            : undefined;
        logCallDiagnostic({
          callId,
          side: 'receiver',
          event:
            status === 400
              ? 'markMissed returned 400 (participant no longer invited)'
              : 'markMissed API error',
          detail: { status, reason: sanitizeErrorForDiagnostic(err) },
        });
      } finally {
        await callTabLock.releaseOwnership({
          backendCallId: callId,
          generation: activeOwnershipGenerationRef.current,
          reason: 'mark_missed',
        });
        if (activeCallRef.current?.backendCallId === callId) {
          activeOwnershipGenerationRef.current = undefined;
        }
        await refreshCallHistory();
        callTabLock.postCrossTabMessage('CALL_HISTORY_UPDATED', {
          callId: String(callId),
          backendCallId: callId,
          reason: 'missed',
        });
      }
    },
    [refreshCallHistory],
  );

  const handleToggleMute = useCallback(async () => {
    try {
      const nextMicEnabled = !livekitService.getDesiredMicEnabled();
      await livekitService.setMicrophoneEnabled(nextMicEnabled);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to toggle microphone.';
      toast({ title: 'Microphone Error', description: msg, variant: 'destructive' });
    }
  }, [toast]);

  const handleToggleSpeakerMute = useCallback(() => {
    const nextMuted = !isSpeakerMutedRef.current;
    isSpeakerMutedRef.current = nextMuted;
    setIsSpeakerMuted(nextMuted);
    logCallDiagnostic({
      callId: activeCallRef.current?.backendCallId ?? activeCallRef.current?.callId,
      side: 'system',
      event: nextMuted ? 'SPEAKER_MUTED' : 'SPEAKER_UNMUTED',
      detail: { callMode: activeCallRef.current?.callMode },
    });
  }, []);

  const minimizeCall = useCallback(
    (options?: { expectedCallId?: string; expectedSessionGen?: number }) => {
      const currentCall = activeCallRef.current;
      const result = transitionCallPresentationMode(
        callPresentationModeRef.current,
        'minimize',
        {
          activeCall: currentCall,
          activeSessionGen: sessionInstanceRef.current,
          expectedCallId: options?.expectedCallId,
          expectedSessionGen: options?.expectedSessionGen,
        },
      );
      if (result.ignoredStale) {
        logCallDiagnostic({
          callId: currentCall?.backendCallId ?? currentCall?.callId,
          side: 'system',
          event: 'CALL_PRESENTATION_STALE_ACTION_IGNORED',
          detail: { action: 'minimize', reason: result.reason },
        });
        return;
      }
      if (!result.changed) {
        return;
      }
      callPresentationModeRef.current = result.nextMode;
      setCallPresentationMode(result.nextMode);
      logCallDiagnostic({
        callId: currentCall?.backendCallId ?? currentCall?.callId,
        side: 'system',
        event:
          result.nextMode === 'minimized'
            ? 'CALL_PRESENTATION_MINIMIZED'
            : 'CALL_PRESENTATION_RESET',
        detail: {
          callMode: currentCall?.callMode,
          callType: currentCall?.callType,
        },
      });
    },
    [],
  );

  const restoreCall = useCallback(
    (options?: { expectedCallId?: string; expectedSessionGen?: number }) => {
      const currentCall = activeCallRef.current;
      const result = transitionCallPresentationMode(
        callPresentationModeRef.current,
        'restore',
        {
          activeCall: currentCall,
          activeSessionGen: sessionInstanceRef.current,
          expectedCallId: options?.expectedCallId,
          expectedSessionGen: options?.expectedSessionGen,
        },
      );
      if (result.ignoredStale) {
        logCallDiagnostic({
          callId: currentCall?.backendCallId ?? currentCall?.callId,
          side: 'system',
          event: 'CALL_PRESENTATION_STALE_ACTION_IGNORED',
          detail: { action: 'restore', reason: result.reason },
        });
        return;
      }
      if (!result.changed) {
        return;
      }
      callPresentationModeRef.current = result.nextMode;
      setCallPresentationMode(result.nextMode);
      logCallDiagnostic({
        callId: currentCall?.backendCallId ?? currentCall?.callId,
        side: 'system',
        event: 'CALL_PRESENTATION_RESTORED',
        detail: {
          callMode: currentCall?.callMode,
          callType: currentCall?.callType,
        },
      });
    },
    [],
  );

  // Reset presentation mode whenever activeCall leaves minimizable live state
  // (e.g., terminal transition, null session, or new outgoing/ringing call).
  useEffect(() => {
    if (
      callPresentationModeRef.current !== DEFAULT_CALL_PRESENTATION_MODE &&
      !isCallPresentationMinimizable(activeCall)
    ) {
      pipOpGuardRef.current.cancelPending();
      if (documentPiPWindowRef.current) {
        const winToClose = documentPiPWindowRef.current;
        const listener = documentPiPPageHideListenerRef.current;
        if (listener) {
          try {
            winToClose.removeEventListener('pagehide', listener);
          } catch {
            // Ignore
          }
          documentPiPPageHideListenerRef.current = null;
        }
        documentPiPWindowRef.current = null;
        setDocumentPiPWindow(null);
        safelyCloseDocumentPiPWindow(winToClose);
      }
      if (nativePiPVideoElRef.current) {
        void safelyExitOwnedNativePiP(nativePiPVideoElRef.current);
      }
      pipOpGuardRef.current.clearOwnership();
      setIsPiPOpening(false);
      previousModeBeforePiPRef.current = 'expanded';
      callPresentationModeRef.current = DEFAULT_CALL_PRESENTATION_MODE;
      setCallPresentationMode(DEFAULT_CALL_PRESENTATION_MODE);
      logCallDiagnostic({
        callId: activeCall?.backendCallId ?? activeCall?.callId,
        side: 'system',
        event: 'CALL_PRESENTATION_RESET',
      });
    }
  }, [activeCall]);

  const registerNativePiPVideoElement = useCallback((el: HTMLVideoElement | null) => {
    const prevEl = nativePiPVideoElRef.current;
    const prevListener = nativePiPLeaveListenerRef.current;
    if (prevEl && prevListener) {
      try {
        prevEl.removeEventListener('leavepictureinpicture', prevListener);
      } catch {
        // Ignore stale listener cleanup errors
      }
    }
    nativePiPLeaveListenerRef.current = null;
    nativePiPVideoElRef.current = el;

    if (el) {
      const handleLeaveNativePiP = () => {
        if (
          nativePiPVideoElRef.current === el &&
          callPresentationModeRef.current === 'video_pip' &&
          pipOpGuardRef.current.isOwnedBy(
            activeCallRef.current?.callId,
            sessionInstanceRef.current,
          )
        ) {
          returnFromPiPRef.current?.(false, 'browser');
        }
      };
      el.addEventListener('leavepictureinpicture', handleLeaveNativePiP);
      nativePiPLeaveListenerRef.current = handleLeaveNativePiP;
    }
  }, []);

  const hasEligiblePiPVideo = useMemo(() => {
    if (!activeCall) return false;
    if (activeCall.remoteScreenShare?.stream) return true;
    return activeCall.participants.some(
      (p) =>
        !p.isLocal &&
        p.isCameraOn &&
        Boolean((p.videoStream !== undefined ? p.videoStream : p.stream)?.getVideoTracks().some((t) => t.readyState === 'live')),
    );
  }, [activeCall]);

  const pipCapability = useMemo<CallPiPCapability>(
    () => detectCallPiPCapability({ hasEligibleVideo: hasEligiblePiPVideo }),
    [hasEligiblePiPVideo],
  );

  const detachDocumentPiPWindow = useCallback((closeWindow: boolean) => {
    const win = documentPiPWindowRef.current;
    const listener = documentPiPPageHideListenerRef.current;
    if (win && listener) {
      try {
        win.removeEventListener('pagehide', listener);
      } catch {
        // Ignore stale listener removal errors
      }
    }
    documentPiPPageHideListenerRef.current = null;
    documentPiPWindowRef.current = null;
    setDocumentPiPWindow(null);
    if (closeWindow && win) {
      safelyCloseDocumentPiPWindow(win);
    }
  }, []);

  const returnFromPiP = useCallback(
    (restoreToExpanded: boolean, source: 'user' | 'browser') => {
      const currentCall = activeCallRef.current;
      detachDocumentPiPWindow(source === 'user');
      if (source === 'user' && nativePiPVideoElRef.current) {
        void safelyExitOwnedNativePiP(nativePiPVideoElRef.current);
      }
      pipOpGuardRef.current.clearOwnership();
      setIsPiPOpening(false);

      if (!isCallPresentationMinimizable(currentCall)) {
        callPresentationModeRef.current = DEFAULT_CALL_PRESENTATION_MODE;
        setCallPresentationMode(DEFAULT_CALL_PRESENTATION_MODE);
        return;
      }

      const nextMode = resolvePostPiPCloseMode(
        previousModeBeforePiPRef.current,
        restoreToExpanded,
      );
      callPresentationModeRef.current = nextMode;
      setCallPresentationMode(nextMode);
      logCallDiagnostic({
        callId: currentCall?.backendCallId ?? currentCall?.callId,
        side: 'system',
        event: source === 'user' ? 'PIP_RETURN_TO_APP' : 'PIP_WINDOW_CLOSED',
        detail: { nextMode },
      });
    },
    [detachDocumentPiPWindow],
  );

  useEffect(() => {
    returnFromPiPRef.current = returnFromPiP;
  }, [returnFromPiP]);

  const closePictureInPicture = useCallback(
    (options?: { restoreToExpanded?: boolean }) => {
      pipOpGuardRef.current.cancelPending();
      returnFromPiP(Boolean(options?.restoreToExpanded), 'user');
    },
    [returnFromPiP],
  );

  const restoreCallFromPictureInPicture = useCallback(() => {
    closePictureInPicture({ restoreToExpanded: true });
  }, [closePictureInPicture]);

  const openPictureInPicture = useCallback(async (): Promise<boolean> => {
    const currentCall = activeCallRef.current;
    if (!currentCall || !isCallPresentationMinimizable(currentCall)) {
      return false;
    }

    const sessionGen = sessionInstanceRef.current;
    const token = pipOpGuardRef.current.begin(currentCall.callId, sessionGen);
    if (!token) {
      return false;
    }

    const cap = detectCallPiPCapability({ hasEligibleVideo: hasEligiblePiPVideo });
    logCallDiagnostic({
      callId: currentCall.backendCallId ?? currentCall.callId,
      side: 'system',
      event: 'PIP_OPEN_REQUESTED',
      detail: { preferredStrategy: cap.preferredStrategy },
    });

    if (cap.preferredStrategy === 'floating_fallback') {
      pipOpGuardRef.current.finishPending(token);
      logCallDiagnostic({
        callId: currentCall.backendCallId ?? currentCall.callId,
        side: 'system',
        event: 'PIP_FALLBACK_SELECTED',
        detail: { reason: 'unsupported' },
      });
      if (callPresentationModeRef.current === 'expanded') {
        minimizeCall({ expectedCallId: currentCall.callId, expectedSessionGen: sessionGen });
      }
      showDedupedToast('pip-unavailable', {
        title: 'Picture-in-Picture Unavailable',
        description: 'Using the in-app floating call window instead.',
      });
      return false;
    }

    const prevMode: 'expanded' | 'minimized' =
      callPresentationModeRef.current === 'minimized' ? 'minimized' : 'expanded';
    previousModeBeforePiPRef.current = prevMode;
    setIsPiPOpening(true);

    // 1. Document Picture-in-Picture (call requestWindow synchronously to preserve user activation!)
    if (cap.preferredStrategy === 'document_pip') {
      const winWithPiP = window as WindowWithDocumentPiP;
      const docPiP = winWithPiP.documentPictureInPicture;
      if (!docPiP) {
        pipOpGuardRef.current.finishPending(token);
        setIsPiPOpening(false);
        return false;
      }

      const hasVideoSurface =
        currentCall.callType === 'video' || Boolean(currentCall.remoteScreenShare?.stream);
      const dims = getDocumentPiPDimensions(hasVideoSurface);

      let pipWin: Window;
      try {
        pipWin = await docPiP.requestWindow({
          width: dims.width,
          height: dims.height,
        });
      } catch (err) {
        pipOpGuardRef.current.finishPending(token);
        setIsPiPOpening(false);
        const mapped = classifyPiPError(err);
        logCallDiagnostic({
          callId: currentCall.backendCallId ?? currentCall.callId,
          side: 'system',
          event: mapped.code === 'denied' ? 'PIP_REQUEST_DENIED' : 'PIP_OPEN_FAILED',
          detail: { code: mapped.code },
        });
        showDedupedToast('pip-error', {
          title: 'Pop-Out Window',
          description: mapped.message,
        });
        return false;
      }

      // Guard against stale async resolution (call ended, changed, or cancelled while opening)
      if (
        !pipOpGuardRef.current.isTokenCurrent(
          token,
          activeCallRef.current?.callId,
          sessionInstanceRef.current,
        )
      ) {
        safelyCloseDocumentPiPWindow(pipWin);
        logCallDiagnostic({
          callId: token.callId,
          side: 'system',
          event: 'PIP_STALE_OPERATION_IGNORED',
        });
        return false;
      }

      copyStylesToPiPDocument(document, pipWin.document);
      const handlePageHide = () => {
        if (
          documentPiPWindowRef.current === pipWin &&
          pipOpGuardRef.current.isOwnedBy(activeCallRef.current?.callId, sessionInstanceRef.current)
        ) {
          returnFromPiP(false, 'browser');
        }
      };
      pipWin.addEventListener('pagehide', handlePageHide, { once: true });

      documentPiPPageHideListenerRef.current = handlePageHide;
      documentPiPWindowRef.current = pipWin;
      pipOpGuardRef.current.markOpened(token);
      setDocumentPiPWindow(pipWin);
      setIsPiPOpening(false);
      callPresentationModeRef.current = 'document_pip';
      setCallPresentationMode('document_pip');
      logCallDiagnostic({
        callId: currentCall.backendCallId ?? currentCall.callId,
        side: 'system',
        event: 'DOCUMENT_PIP_OPENED',
      });
      return true;
    }

    // 2. Native Video Picture-in-Picture fallback (call requestPictureInPicture synchronously!)
    const videoEl = nativePiPVideoElRef.current;
    if (!isNativeVideoPiPReady(videoEl) || !videoEl) {
      pipOpGuardRef.current.finishPending(token);
      setIsPiPOpening(false);
      showDedupedToast('pip-video-unavailable', {
        title: 'Picture-in-Picture',
        description: 'Video is currently unavailable.',
      });
      return false;
    }

    try {
      await videoEl.requestPictureInPicture();
    } catch (err) {
      pipOpGuardRef.current.finishPending(token);
      setIsPiPOpening(false);
      const mapped = classifyPiPError(err);
      logCallDiagnostic({
        callId: currentCall.backendCallId ?? currentCall.callId,
        side: 'system',
        event: mapped.code === 'denied' ? 'PIP_REQUEST_DENIED' : 'PIP_OPEN_FAILED',
        detail: { code: mapped.code },
      });
      showDedupedToast('pip-error', {
        title: 'Picture-in-Picture',
        description: mapped.message,
      });
      return false;
    }

    if (
      !pipOpGuardRef.current.isTokenCurrent(
        token,
        activeCallRef.current?.callId,
        sessionInstanceRef.current,
      )
    ) {
      void safelyExitOwnedNativePiP(videoEl);
      logCallDiagnostic({
        callId: token.callId,
        side: 'system',
        event: 'PIP_STALE_OPERATION_IGNORED',
      });
      return false;
    }

    pipOpGuardRef.current.markOpened(token);
    setIsPiPOpening(false);
    callPresentationModeRef.current = 'video_pip';
    setCallPresentationMode('video_pip');
    logCallDiagnostic({
      callId: currentCall.backendCallId ?? currentCall.callId,
      side: 'system',
      event: 'VIDEO_PIP_OPENED',
    });
    return true;
  }, [hasEligiblePiPVideo, minimizeCall, returnFromPiP, showDedupedToast]);

  const togglePictureInPicture = useCallback(async () => {
    if (
      callPresentationModeRef.current === 'document_pip' ||
      callPresentationModeRef.current === 'video_pip'
    ) {
      closePictureInPicture({ restoreToExpanded: true });
      return;
    }
    await openPictureInPicture();
  }, [closePictureInPicture, openPictureInPicture]);

  const handleToggleCamera = useCallback(async () => {
    const enablingCamera = !livekitService.getDesiredCameraEnabled();
    try {
      await livekitService.setCameraEnabled(enablingCamera);
      setMediaErrorMessage(null);
      await refreshDevices();
    } catch {
      setMediaErrorMessage(CAMERA_UNAVAILABLE_FALLBACK_MESSAGE);
    }
  }, [refreshDevices]);

  const handleSwitchCamera = useCallback(async () => {
    if (videoInputs.length < 2) return;
    const currentIdx = videoInputs.findIndex((d) => d.deviceId === selectedVideoDeviceIdRef.current);
    const nextDevice = videoInputs[(currentIdx + 1) % videoInputs.length];
    if (!nextDevice) return;

    try {
      await livekitService.switchVideoInputDevice(nextDevice.deviceId);
      setSelectedVideoDeviceId(nextDevice.deviceId);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to switch camera.';
      toast({ title: 'Camera Switch Failed', description: msg, variant: 'destructive' });
    }
  }, [toast, videoInputs]);

  const handleSelectAudioInputId = useCallback(
    async (deviceId: string) => {
      try {
        await livekitService.switchAudioInputDevice(deviceId);
        setSelectedAudioInputId(deviceId);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Unable to switch microphone.';
        toast({ title: 'Microphone Switch Failed', description: msg, variant: 'destructive' });
      }
    },
    [toast],
  );

  const handleSelectAudioOutputId = useCallback((deviceId: string) => {
    setSelectedAudioOutputId(deviceId);
    livekitService.switchAudioOutputDevice(deviceId).catch(() => { });
  }, []);

  const stopScreenShareInternal = useCallback(
    async (options?: {
      nextState?: 'stopped' | 'idle';
      lockGeneration?: number;
      sendStopApi?: boolean;
    }): Promise<void> => {
      const nextState = options?.nextState ?? 'stopped';
      const coordinator = screenShareCoordinatorRef.current;
      const currentCall = activeCallRef.current;
      const callIdNum = currentCall
        ? currentCall.backendCallId ?? Number(currentCall.callId)
        : undefined;
      const lockGen = options?.lockGeneration ?? activeScreenLockGenRef.current;

      if (!coordinator) {
        await livekitService.setScreenShareEnabled(false).catch(() => { });
        setScreenShareState(nextState);
        setScreenShareInfo(null);
        return;
      }

      if (coordinator.isLocallyOwningLock(callIdNum)) {
        setScreenShareState('stopping');
      }

      const isRemoteLockedByOther = Boolean(
        currentCall?.remoteScreenPresenterId && !coordinator.isLocallyOwningLock(callIdNum),
      );

      const outcome = await coordinator.stop({
        lockGeneration: lockGen,
        sendStopApi: options?.sendStopApi ?? true,
        isRemoteLockedByOther,
        unpublishLocalScreen: async () => {
          await livekitService.setScreenShareEnabled(false);
        },
        releaseBackendLock: (cid, backendLockGeneration) =>
          callApiService.stopScreenShare(cid, undefined, backendLockGeneration),
      });

      if (outcome.status === 'ignored_stale' || outcome.status === 'already_stopping') {
        return;
      }

      if (outcome.status === 'stopped' && outcome.staleIgnored) {
        logCallDiagnostic({
          callId: callIdNum,
          side: 'system',
          event: 'SCREEN_SHARE_STOP_API_STALE_IGNORED',
          detail: { lockGeneration: outcome.backendLockGeneration ?? null },
        });
      }

      if (activeScreenLockGenRef.current === lockGen || !coordinator.getOwnership()) {
        activeScreenLockGenRef.current = undefined;
      }

      setScreenShareState(nextState);
      setScreenShareInfo(null);
      setScreenShareError(null);

      if (outcome.status === 'stopped' && outcome.warningMessage) {
        showDedupedToast('screen-share-stop-warning', {
          title: 'Screen Share Notice',
          description: outcome.warningMessage,
        });
      }
    },
    [showDedupedToast],
  );

  useEffect(() => {
    stopScreenShareInternalRef.current = stopScreenShareInternal;
  }, [stopScreenShareInternal]);

  const startScreenShare = useCallback(async (): Promise<boolean> => {
    const coordinator = screenShareCoordinatorRef.current;
    const currentCall = activeCallRef.current;
    const activeUserId = userRef.current?.id ? Number(userRef.current.id) : NaN;
    const callIdNum = currentCall ? currentCall.backendCallId ?? Number(currentCall.callId) : NaN;
    const sessionGen = sessionInstanceRef.current;

    if (!coordinator || !currentCall || !Number.isFinite(callIdNum) || callIdNum <= 0) {
      setScreenShareState('failed');
      setScreenShareError('Screen sharing is available once the call is connected.');
      return false;
    }

    if (coordinator.isStartInFlight() || coordinator.isStopInFlight()) {
      return false;
    }

    if (roomSnapshot.isScreenSharing && coordinator.isLocallyOwningLock(callIdNum)) {
      return true;
    }

    const hasLiveRemoteScreenTrack = Boolean(
      activeCallRef.current?.remoteScreenShare ||
        livekitService.getActiveRemoteScreenShare(),
    );
    if (hasLiveRemoteScreenTrack) {
      setScreenShareState('failed');
      setScreenShareInfo(null);
      setScreenShareError(SCREEN_SHARE_OCCUPIED_MESSAGE);
      showDedupedToast('screen-share-occupied', {
        title: 'Screen Share Unavailable',
        description: SCREEN_SHARE_OCCUPIED_MESSAGE,
      });
      return false;
    }
    if (activeCallRef.current?.remoteScreenPresenterId) {
      logCallDiagnostic({
        callId: callIdNum,
        side: 'system',
        event: 'SCREEN_SHARE_RECONCILIATION',
        detail: { reason: 'no_live_track_arbitrate_with_backend' },
      });
    }

    setScreenShareState('requesting');
    setScreenShareError(null);
    setScreenShareInfo(null);
    setIsScreenShareServiceUnavailable(false);

    const isCallLive = Boolean(
      currentCall.isRoomConnected ||
        ['connected', 'connecting', 'reconnecting'].includes(currentCall.status),
    );

    const outcome = await coordinator.start({
      callId: callIdNum,
      currentUserId: activeUserId,
      isSupported: isScreenShareSupported,
      isCallLive,
      isLocallySharing: roomSnapshot.isScreenSharing,
      isRemoteOccupied: Boolean(
        activeCallRef.current?.remoteScreenShare ||
          livekitService.getActiveRemoteScreenShare(),
      ),
      isStale: () =>
        isLoggingOutRef.current ||
        intentionalTerminationRef.current ||
        sessionInstanceRef.current !== sessionGen ||
        !activeCallRef.current ||
        (activeCallRef.current.backendCallId ?? Number(activeCallRef.current.callId)) !==
          callIdNum,
      isGenerationSuperseded: (backendLockGeneration) => {
        const cur = activeCallRef.current;
        if (!cur || (cur.backendCallId ?? Number(cur.callId)) !== callIdNum) {
          return true;
        }
        return (
          typeof cur.highestStoppedScreenLockGeneration === 'number' &&
          backendLockGeneration <= cur.highestStoppedScreenLockGeneration
        );
      },
      captureScreen: captureScreenStream,
      stopTracks: stopMediaStreamTracks,
      acquireBackendLock: (cid) => callApiService.startScreenShare(cid),
      releaseBackendLock: (cid, backendLockGeneration) =>
        callApiService.stopScreenShare(cid, undefined, backendLockGeneration),
      publishCaptured: (capture) => livekitService.publishCapturedScreenShare(capture),
      unpublishLocalScreen: async () => {
        await livekitService.setScreenShareEnabled(false);
      },
    });

    if (outcome.status === 'started') {
      activeScreenLockGenRef.current = outcome.lockGeneration;
      setScreenShareState('active');
      setIsScreenShareServiceUnavailable(false);
      if (!outcome.hasAudio) {
        setScreenShareInfo('Screen video is active. System/tab audio was not captured.');
      }
      return true;
    }

    if (outcome.status === 'already_active') {
      setScreenShareState('active');
      return true;
    }

    if (outcome.status === 'in_flight') {
      return false;
    }

    if (outcome.status === 'cancelled' || outcome.status === 'stale') {
      setScreenShareState('idle');
      setScreenShareError(null);
      setScreenShareInfo(null);
      return false;
    }

    if (outcome.status === 'unavailable') {
      setIsScreenShareServiceUnavailable(true);
      setScreenShareState('failed');
      setScreenShareError(outcome.errorMessage);
      showDedupedToast('screen-share-unavailable', {
        title: 'Screen Sharing Unavailable',
        description: outcome.errorMessage,
      });
      return false;
    }

    if (outcome.status === 'occupied') {
      setScreenShareState('failed');
      setScreenShareError(outcome.errorMessage);
      setActiveCall((prev) =>
        prev &&
        (prev.backendCallId ?? Number(prev.callId)) === callIdNum &&
        !prev.remoteScreenPresenterName
          ? {
              ...prev,
              remoteScreenPresenterId: prev.remoteScreenPresenterId ?? 'remote',
              remoteScreenPresenterName: 'Another participant',
            }
          : prev,
      );
      showDedupedToast('screen-share-occupied', {
        title: 'Screen Share Unavailable',
        description: outcome.errorMessage,
      });
      return false;
    }

    setScreenShareState('failed');
    setScreenShareError(outcome.errorMessage);
    showDedupedToast(`screen-share-${outcome.status}`, {
      title: 'Screen Share Failed',
      description: outcome.errorMessage,
    });
    return false;
  }, [isScreenShareSupported, roomSnapshot.isScreenSharing, showDedupedToast]);

  const stopScreenShare = useCallback(
    (nextState: 'stopped' | 'idle' = 'stopped') => {
      void stopScreenShareInternal({
        nextState,
        lockGeneration: activeScreenLockGenRef.current,
        sendStopApi: true,
      });
    },
    [stopScreenShareInternal],
  );

  const stopRemoteScreenShare = useCallback(async (): Promise<boolean> => {
    const currentCall = activeCallRef.current;
    const callIdNum = currentCall ? currentCall.backendCallId ?? Number(currentCall.callId) : NaN;
    if (!currentCall || !Number.isFinite(callIdNum) || callIdNum <= 0) {
      return false;
    }
    const uid = userRef.current?.id ? String(userRef.current.id) : currentAuthUserId;
    if (!canEndCallForEveryone(currentCall, uid)) {
      showDedupedToast('screen-share-stop-forbidden', {
        title: 'Action Not Permitted',
        description: 'Only the active presenter or call creator can stop this screen share.',
      });
      return false;
    }

    const capturedSessionGen = sessionInstanceRef.current;
    const capturedPresenterId = currentCall.remoteScreenPresenterId ?? null;
    const capturedBackendGen = parseActiveScreenShareLockGeneration(
      currentCall.remoteScreenLockGeneration,
    );
    try {
      const stopResp = await callApiService.stopScreenShare(
        callIdNum,
        undefined,
        capturedBackendGen,
      );
      if (stopResp.stale_ignored) {
        logCallDiagnostic({
          callId: callIdNum,
          side: 'system',
          event: 'SCREEN_SHARE_STOP_API_STALE_IGNORED',
          detail: { lockGeneration: capturedBackendGen ?? null },
        });
        return false;
      }
      setActiveCall((prev) => {
        if (
          sessionInstanceRef.current !== capturedSessionGen ||
          !prev ||
          (prev.backendCallId ?? Number(prev.callId)) !== callIdNum
        ) {
          return prev;
        }
        const prevCurrentGen =
          typeof prev.remoteScreenLockGeneration === 'number'
            ? prev.remoteScreenLockGeneration
            : undefined;
        const prevHighest =
          typeof prev.highestStoppedScreenLockGeneration === 'number'
            ? prev.highestStoppedScreenLockGeneration
            : undefined;
        // Never let a delayed normal HTTP 200 clear a newer generation or a different presenter
        if (
          capturedBackendGen !== undefined &&
          prevCurrentGen !== undefined &&
          prevCurrentGen > capturedBackendGen
        ) {
          return prev;
        }
        if (
          capturedBackendGen === undefined &&
          capturedPresenterId &&
          prev.remoteScreenPresenterId &&
          prev.remoteScreenPresenterId !== capturedPresenterId
        ) {
          return prev;
        }
        // Already marked stopped by an authoritative socket event — avoid double cleanup
        if (
          capturedBackendGen !== undefined &&
          prevHighest !== undefined &&
          prevHighest >= capturedBackendGen &&
          !prev.remoteScreenPresenterId &&
          !prev.remoteScreenShare
        ) {
          return prev;
        }
        const nextHighest =
          capturedBackendGen !== undefined
            ? prevHighest !== undefined
              ? Math.max(prevHighest, capturedBackendGen)
              : capturedBackendGen
            : prev.highestStoppedScreenLockGeneration ?? null;
        const next: CallSession = {
          ...prev,
          remoteScreenPresenterId: null,
          remoteScreenPresenterName: null,
          remoteScreenShare: null,
          highestStoppedScreenLockGeneration: nextHighest,
        };
        activeCallRef.current = next;
        return next;
      });
      return true;
    } catch (err) {
      const msg = mapCallErrorMessage(err, 'screen_share');
      showDedupedToast('screen-share-remote-stop-error', {
        title: 'Unable to Stop Screen Share',
        description: msg,
      });
      return false;
    }
  }, [currentAuthUserId, showDedupedToast]);

  const presenterName = user?.name ? `${user.name} (You)` : 'You';
  const remoteScreenPresenterName =
    activeCall?.remoteScreenShare?.presenterName ?? activeCall?.remoteScreenPresenterName ?? null;
  const canStopRemoteScreenShare = Boolean(
    !roomSnapshot.isScreenSharing &&
      (activeCall?.remoteScreenShare || activeCall?.remoteScreenPresenterId) &&
      canEndCallForEveryone(
        activeCall,
        user?.id ? String(user.id) : currentAuthUserId,
      ),
  );

  const screenShareContextValue = useMemo(
    () => ({
      startScreenShare,
      stopScreenShare,
      stopRemoteScreenShare,
      canStopRemoteScreenShare,
      screenStream: roomSnapshot.screenStream,
      screenShareState,
      isScreenSharing: roomSnapshot.isScreenSharing,
      isScreenShareSupported,
      isScreenShareUnavailable: !isScreenShareSupported || isScreenShareServiceUnavailable,
      hasSystemAudio: roomSnapshot.hasScreenSystemAudio,
      displaySurface: roomSnapshot.screenDisplaySurface,
      screenShareInfo,
      screenShareError,
      presenterName,
      remotePresenterName: remoteScreenPresenterName,
    }),
    [
      canStopRemoteScreenShare,
      isScreenShareServiceUnavailable,
      isScreenShareSupported,
      presenterName,
      remoteScreenPresenterName,
      roomSnapshot.hasScreenSystemAudio,
      roomSnapshot.isScreenSharing,
      roomSnapshot.screenDisplaySurface,
      roomSnapshot.screenStream,
      screenShareError,
      screenShareInfo,
      screenShareState,
      startScreenShare,
      stopRemoteScreenShare,
      stopScreenShare,
    ],
  );

  const contextValue = useMemo<CallContextValue>(
    () => ({
      activeCall,
      incomingCall,
      callHistory,
      isLoadingHistory,
      isDeletingHistory,
      historyError,
      isPersistentHistorySupported: callApiService.isPersistentHistorySupported,
      isDeleteHistorySupported,
      signalingStatus,
      localStream: roomSnapshot.localStream,
      isMuted: roomSnapshot.isMuted,
      isSpeakerMuted,
      callPresentationMode,
      isPiPOpening,
      pipCapability,
      documentPiPWindow,
      isCameraOn: roomSnapshot.isCameraOn,
      mediaErrorMessage,
      audioInputs,
      selectedAudioInputId,
      setSelectedAudioInputId: handleSelectAudioInputId,
      videoInputs,
      audioOutputs,
      selectedAudioOutputId,
      setSelectedAudioOutputId: handleSelectAudioOutputId,
      isAudioOutputSupported,
      isEndingCall,
      isAcceptingCall,
      isRejectingCall,
      isRetryingJoin,
      formattedDuration,
      elapsedSeconds,
      screenShare: screenShareContextValue,
      startCall,
      acceptIncomingCall,
      retryJoinCall,
      rejectIncomingCall,
      leaveCall,
      endCall,
      markCallMissed,
      refreshCallHistory,
      deleteCallHistoryItem,
      deleteSelectedCallHistory,
      clearAllCallHistory,
      toggleMute: handleToggleMute,
      toggleSpeakerMute: handleToggleSpeakerMute,
      minimizeCall,
      restoreCall,
      openPictureInPicture,
      closePictureInPicture,
      restoreCallFromPictureInPicture,
      togglePictureInPicture,
      registerNativePiPVideoElement,
      toggleCamera: handleToggleCamera,
      switchCamera: handleSwitchCamera,
    }),
    [
      acceptIncomingCall,
      retryJoinCall,
      activeCall,
      audioInputs,
      audioOutputs,
      callHistory,
      elapsedSeconds,
      deleteCallHistoryItem,
      deleteSelectedCallHistory,
      clearAllCallHistory,
      endCall,
      formattedDuration,
      handleSelectAudioInputId,
      handleSelectAudioOutputId,
      handleSwitchCamera,
      handleToggleCamera,
      handleToggleMute,
      handleToggleSpeakerMute,
      minimizeCall,
      restoreCall,
      openPictureInPicture,
      closePictureInPicture,
      restoreCallFromPictureInPicture,
      togglePictureInPicture,
      registerNativePiPVideoElement,
      isPiPOpening,
      pipCapability,
      documentPiPWindow,
      historyError,
      incomingCall,
      isAudioOutputSupported,
      isDeleteHistorySupported,
      isDeletingHistory,
      isEndingCall,
      isAcceptingCall,
      isRejectingCall,
      isRetryingJoin,
      isLoadingHistory,
      leaveCall,
      markCallMissed,
      mediaErrorMessage,
      refreshCallHistory,
      rejectIncomingCall,
      roomSnapshot.isCameraOn,
      roomSnapshot.isMuted,
      isSpeakerMuted,
      callPresentationMode,
      roomSnapshot.localStream,
      screenShareContextValue,
      selectedAudioInputId,
      selectedAudioOutputId,
      signalingStatus,
      startCall,
      videoInputs,
    ],
  );

  return <CallContext.Provider value={contextValue}>{children}</CallContext.Provider>;
};

export const useCall = () => {
  const ctx = useContext(CallContext);
  if (!ctx) {
    throw new Error('useCall must be used within a CallProvider');
  }
  return ctx;
};
