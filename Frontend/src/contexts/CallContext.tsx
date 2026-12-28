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
  STAFFLY_SCOPE_CHANGED_EVENT,
} from '@/lib/api';
import { isTokenValid } from '@/utils/jwt';
import { isValidNumericEmployeeId } from '@/utils/employeeLookup';
import {
  derivePeerIdsFromIndividualChatId,
  extractNumericUserIdFromIdentity,
  isPlaceholderDisplayName,
  resolveBestParticipantName,
} from '@/services/calling/participantResolution';
import {
  CallLifecycleTimerManager,
  canAttemptCallRecovery,
  isAcceptedOrConnectedSession,
} from '@/services/calling/callLifecycleController';
import {
  logCallDiagnostic,
  markCallCorrelationTimestamp,
} from '@/services/calling/callDiagnostics';
import { registerPreLogoutCallCleanup } from '@/services/calling/callLogoutCoordinator';
import { useAuth } from './AuthContext';
import { useChatSafe } from './ChatContext';
import { useToast } from '@/hooks/use-toast';
import { useCallTimer } from '@/hooks/calling/useCallTimer';
import {
  CAMERA_UNAVAILABLE_FALLBACK_MESSAGE,
  isAudioOutputSelectionSupported,
  listAvailableMediaDevices,
} from '@/services/calling/callMediaService';
import { isScreenShareApiSupported, normalizeScreenShareError } from '@/services/calling/screenShareService';
import {
  isAbortedRequestError,
  isTerminatedCallError,
  mapCallErrorMessage,
  SAFE_ERROR_MESSAGES,
  sanitizeErrorForDiagnostic,
  shouldStopCallRecovery,
} from '@/utils/safeUserError';
import { canEndCallForEveryone } from '@/utils/callPermissions';
import {
  livekitService,
  StaleCallSessionError,
  type LiveKitRoomSnapshot,
} from '@/services/calling/livekitService';
import { callSignalingService } from '@/services/calling/callSignalingService';
import { callApiService } from '@/services/calling/callApi';
import {
  applyCallAcceptedEvent,
  applyCallLeftEvent,
  applyCallMissedEvent,
  applyCallRejectedEvent,
  reconcileRingingWithHistory,
} from '@/services/calling/callEventReducer';
import { callRingtoneService } from '@/services/calling/callRingtoneService';
import { getChatNavigationUrl } from '@/utils/navigation';
import { showNativeDesktopNotification } from '@/utils/desktopNotifications';
import type {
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
  historyError: string | null;
  isPersistentHistorySupported: boolean;
  signalingStatus: SignalingCapabilities;
  localStream: MediaStream | null;
  isMuted: boolean;
  isCameraOn: boolean;
  mediaErrorMessage: string | null;
  videoInputs: MediaDeviceOption[];
  audioOutputs: MediaDeviceOption[];
  selectedAudioOutputId: string;
  setSelectedAudioOutputId: (deviceId: string) => void;
  isAudioOutputSupported: boolean;
  formattedDuration: string;
  elapsedSeconds: number;
  screenShare: {
    startScreenShare: () => Promise<boolean>;
    stopScreenShare: (nextState?: 'stopped' | 'idle') => void;
    screenStream: MediaStream | null;
    screenShareState: ScreenShareState;
    isScreenSharing: boolean;
    isScreenShareSupported: boolean;
    hasSystemAudio: boolean;
    displaySurface?: string;
    screenShareInfo: string | null;
    screenShareError: string | null;
    presenterName: string;
  };
  startCall: (chat: Chat, callType: CallType) => Promise<void>;
  acceptIncomingCall: () => Promise<void>;
  retryJoinCall: () => Promise<void>;
  rejectIncomingCall: () => Promise<void>;
  leaveCall: () => Promise<void>;
  endCall: () => Promise<void>;
  markCallMissed: (callId: number) => Promise<void>;
  refreshCallHistory: () => Promise<void>;
  toggleMute: () => Promise<void>;
  toggleCamera: () => Promise<void>;
  switchCamera: () => Promise<void>;
}

const CallContext = createContext<CallContextValue | undefined>(undefined);

function buildCallParticipants(
  chat: Chat,
  currentUser: { id: string; name: string; profilePhoto?: string; role?: string },
  availableUsers: Array<{ id?: string | number; name?: string; profilePhoto?: string; role?: string }>,
  employeeCache: Map<string, { name: string; avatar?: string; role?: string }>,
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
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [signalingStatus, setSignalingStatus] = useState<SignalingCapabilities>(() =>
    callSignalingService.getCapabilities(),
  );

  // LiveKit-synchronized media & device states
  const [roomSnapshot, setRoomSnapshot] = useState<LiveKitRoomSnapshot>(() =>
    livekitService.getSnapshot(),
  );
  const [mediaErrorMessage, setMediaErrorMessage] = useState<string | null>(null);
  const [videoInputs, setVideoInputs] = useState<MediaDeviceOption[]>([]);
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceOption[]>([]);
  const [selectedVideoDeviceId, setSelectedVideoDeviceId] = useState<string>('');
  const [selectedAudioOutputId, setSelectedAudioOutputId] = useState<string>('');
  const [screenShareState, setScreenShareState] = useState<ScreenShareState>('idle');
  const [screenShareInfo, setScreenShareInfo] = useState<string | null>(null);
  const [screenShareError, setScreenShareError] = useState<string | null>(null);

  const activeCallRef = useRef<CallSession | null>(null);
  const incomingCallRef = useRef<CallSession | null>(null);
  const userRef = useRef(user);
  const chatsRef = useRef(chatContext?.chats || []);
  const availableUsersRef = useRef(chatContext?.availableUsers || []);
  const resolvedEmployeesRef = useRef<Map<string, { name: string; avatar?: string; role?: string }>>(
    new Map(),
  );
  const selectedVideoDeviceIdRef = useRef<string>(selectedVideoDeviceId);
  const startCallInFlightRef = useRef(false);
  const acceptInFlightRef = useRef(false);
  const acceptedCallIdsRef = useRef<Set<number>>(new Set());
  const lastJoinSessionRef = useRef<{
    callId: number;
    callType: CallType;
    recoveryAttempts: number;
  } | null>(null);
  const recoveryInFlightRef = useRef(false);
  const endInFlightRef = useRef(false);
  const screenShareInFlightRef = useRef(false);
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
  const busyDeclineIdsRef = useRef<Set<number>>(new Set());
  const terminatedCallIdsRef = useRef<Set<number>>(new Set());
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

  const isAudioOutputSupported = useMemo(() => isAudioOutputSelectionSupported(), []);
  const isScreenShareSupported = useMemo(() => isScreenShareApiSupported(), []);

  useEffect(() => {
    activeCallRef.current = activeCall;
  }, [activeCall]);

  useEffect(() => {
    incomingCallRef.current = incomingCall;
    if (incomingCall?.callId) {
      callRingtoneService.start(incomingCall.callId);
    } else {
      callRingtoneService.stop();
    }
  }, [incomingCall]);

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
    selectedVideoDeviceIdRef.current = selectedVideoDeviceId;
  }, [selectedVideoDeviceId]);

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

  const resolveMissingParticipantNames = useCallback(
    async (userIds: string[], chatId?: string) => {
      if (!localStorage.getItem('company_slug')) return;

      const idsToFetch = Array.from(
        new Set(
          userIds
            .map((id) => String(id).trim())
            .filter((id) => isValidNumericEmployeeId(id))
            .filter((id) => {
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
      );

      if (idsToFetch.length === 0) return;

      let didResolveNew = false;
      await Promise.all(
        idsToFetch.map(async (uid) => {
          try {
            const emp = await apiService.getEmployeeById(uid);
            const empName =
              emp && typeof emp.name === 'string' && !isPlaceholderDisplayName(emp.name, uid)
                ? emp.name.trim()
                : '';
            if (empName) {
              resolvedEmployeesRef.current.set(uid, {
                name: empName,
                avatar: typeof emp.profile_photo === 'string' ? emp.profile_photo : undefined,
                role: typeof emp.role === 'string' ? emp.role : undefined,
              });
              didResolveNew = true;
            }
          } catch {
            // Keep existing fallback gracefully if employee lookup is unavailable
          }
        }),
      );

      if (didResolveNew) {
        setActiveCall((prev) => applyResolvedDirectoryNamesToSession(prev));
        setIncomingCall((prev) => applyResolvedDirectoryNamesToSession(prev));
      }
    },
    [applyResolvedDirectoryNamesToSession],
  );

  useEffect(() => {
    if (!activeCallRef.current && !incomingCallRef.current) return;
    setActiveCall((prev) => applyResolvedDirectoryNamesToSession(prev));
    setIncomingCall((prev) => applyResolvedDirectoryNamesToSession(prev));
  }, [
    applyResolvedDirectoryNamesToSession,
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
    setVideoInputs(devices.videoInputs);
    setAudioOutputs(devices.audioOutputs);
  }, []);

  const isActuallyConnected = Boolean(
    activeCall && activeCall.status === 'connected' && activeCall.isTransportConnected,
  );
  const isCallSessionActive = Boolean(
    activeCall && !['idle', 'ended', 'rejected', 'missed', 'error'].includes(activeCall.status),
  );
  const { elapsedSeconds, formattedDuration, resetTimer } = useCallTimer(isActuallyConnected, {
    callId: activeCall?.callId ?? null,
    isSessionActive: isCallSessionActive,
  });

  const currentAuthUserId = user?.id ? String(user.id) : null;
  const historyScopeKeyRef = useRef<string>('');
  const historyAbortRef = useRef<AbortController | null>(null);

  const getCurrentHistoryScopeKey = useCallback(() => {
    const uid = userRef.current?.id ? String(userRef.current.id) : '';
    const { scopeKey } = apiService.getEffectiveScope(routeCompanySlugRef.current);
    return `${scopeKey}:${uid}`;
  }, []);

  const fetchAndSyncCallHistory = useCallback(async (): Promise<CallHistoryEntry[]> => {
    if (!userRef.current || !apiService.getEffectiveScope(routeCompanySlugRef.current).companySlug) {
      return [];
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return [];
    }
    const requestScopeKey = getCurrentHistoryScopeKey();
    historyScopeKeyRef.current = requestScopeKey;
    historyAbortRef.current?.abort();
    const controller = new AbortController();
    historyAbortRef.current = controller;

    setIsLoadingHistory(true);
    setHistoryError(null);
    try {
      const { entries } = await callApiService.getHistory(
        String(userRef.current.id),
        controller.signal
      );
      if (historyScopeKeyRef.current !== requestScopeKey || controller.signal.aborted) {
        return [];
      }
      const enriched = entries.map((entry) => {
        const matchedChat = chatsRef.current.find(
          (c) => String(c.id) === String(entry.chatId),
        );
        return matchedChat?.name
          ? { ...entry, chatName: matchedChat.name }
          : entry;
      });
      setCallHistory(enriched);
      return enriched;
    } catch (err: unknown) {
      if (isAbortedRequestError(err) || historyScopeKeyRef.current !== requestScopeKey) {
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
      if (historyScopeKeyRef.current === requestScopeKey) {
        setIsLoadingHistory(false);
      }
    }
  }, [getCurrentHistoryScopeKey]);

  const refreshCallHistory = useCallback(async (): Promise<void> => {
    await fetchAndSyncCallHistory();
  }, [fetchAndSyncCallHistory]);

  const resetCallResources = useCallback(async () => {
    timerManagerRef.current?.bumpGeneration();
    timerManagerRef.current?.clearAllTimers();
    recoveryInFlightRef.current = false;
    lastJoinSessionRef.current = null;
    callRingtoneService.stop();
    setScreenShareState('idle');
    setScreenShareInfo(null);
    setScreenShareError(null);
    setMediaErrorMessage(null);
    resetTimer();
    await livekitService.disconnect();
    logCallDiagnostic({
      side: 'system',
      event: 'Cleanup completed',
    });
  }, [resetTimer]);

  // Ensure all timers are cleared if provider unmounts
  useEffect(() => {
    const manager = timerManagerRef.current;
    return () => {
      manager?.bumpGeneration();
      manager?.clearAllTimers();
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
        logCallDiagnostic({
          callId: currentCall.backendCallId ?? currentCall.callId,
          side: currentCall.direction === 'incoming' ? 'receiver' : 'caller',
          event: 'Disconnect detected',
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
        activeCallRef.current = null;
        setActiveCall(null);
        void resetCallResources();
        if (next.disconnectReason === DisconnectReason.DUPLICATE_IDENTITY) {
          toast({
            title: 'Call Disconnected',
            description: 'Your account joined this call from another tab or session.',
            variant: 'destructive',
          });
        }
        refreshCallHistory().catch(() => { });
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
        })
      ) {
        const sessionInfo = lastJoinSessionRef.current;
        if (sessionInfo && currentCall.backendCallId === sessionInfo.callId) {
          recoveryInFlightRef.current = true;
          sessionInfo.recoveryAttempts += 1;
          const recoveryGen = timerManagerRef.current?.getGeneration() ?? 0;
          const sessionGen = sessionInstanceRef.current;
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
                timerManagerRef.current?.getGeneration() !== recoveryGen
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
                acceptedCallIdsRef.current.delete(sessionInfo.callId);
                sessionInstanceRef.current += 1;
                lastJoinSessionRef.current = null;
                activeCallRef.current = null;
                setActiveCall(null);
                void resetCallResources();
                refreshCallHistory().catch(() => { });
                toast({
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
                setActiveCall((prev) =>
                  prev && prev.backendCallId === sessionInfo.callId
                    ? {
                      ...prev,
                      status: 'error',
                      isAccepted: true,
                      errorMessage: safeRecoveryMsg,
                      statusMessage: safeRecoveryMsg,
                      isRoomConnected: false,
                      isTransportConnected: false,
                    }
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
      }

      if (next.isRoomConnected) {
        const cleared = timerManagerRef.current?.clearSetupTimers();
        if (cleared?.clearedRinging || cleared?.clearedConnecting) {
          logCallDiagnostic({
            callId: currentCall.backendCallId ?? currentCall.callId,
            side: currentCall.direction === 'incoming' ? 'receiver' : 'caller',
            event: 'Setup timers cleared on LiveKit room connection',
            detail: {
              clearedRinging: cleared.clearedRinging,
              clearedConnecting: cleared.clearedConnecting,
            },
          });
        }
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
        const knownIds = new Set(prev.participants.map((p) => p.userId));

        const updatedParticipants: CallParticipantInfo[] = prev.participants.map((p) => {
          if (p.isLocal) {
            return {
              ...p,
              stream: next.localStream,
              isMuted: next.isMuted,
              isCameraOn: next.isCameraOn,
              isScreenSharing: next.isScreenSharing,
              connectionState: next.isRoomConnected
                ? 'connected'
                : next.connectionState === ConnectionState.Reconnecting ||
                  next.connectionState === ConnectionState.SignalReconnecting
                  ? 'reconnecting'
                  : 'connecting',
            };
          }

          const normalizedParticipantId =
            extractNumericUserIdFromIdentity(p.userId) || p.userId;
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
            return {
              ...p,
              name: resolved.isResolved ? resolved.name : p.name,
              avatar: p.avatar || resolved.avatar,
              role: p.role || resolved.role,
              stream: remoteMatch.stream,
              isMuted: remoteMatch.isMuted,
              isCameraOn: remoteMatch.isCameraOn,
              isScreenSharing: remoteMatch.isScreenSharing,
              isSpeaking: remoteMatch.isSpeaking,
              connectionState: 'connected',
            };
          }

          if (p.connectionState === 'connected') {
            return {
              ...p,
              stream: null,
              isCameraOn: false,
              isScreenSharing: false,
              isSpeaking: false,
              connectionState: 'left',
            };
          }

          return p;
        });

        // Include any dynamic remote participant in the LiveKit room not yet in local list
        next.remoteParticipants.forEach((remoteMatch) => {
          const normalizedRemoteId =
            extractNumericUserIdFromIdentity(remoteMatch.identity, remoteMatch.metadata) ||
            remoteMatch.identity;
          if (!knownIds.has(remoteMatch.identity) && !knownIds.has(normalizedRemoteId)) {
            knownIds.add(normalizedRemoteId);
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
        }

        const updatedSession: CallSession = {
          ...prev,
          chatName: resolvedChatName,
          participants: updatedParticipants,
          remoteScreenShare: next.remoteScreenShare,
          isRoomConnected: next.isRoomConnected,
          isTransportConnected: isPeerConnected,
          isAccepted: prev.isAccepted || isPeerConnected,
          status: nextStatus,
          statusMessage: isPeerConnected ? undefined : prev.statusMessage,
          connectedAt:
            isPeerConnected && !prev.connectedAt ? new Date().toISOString() : prev.connectedAt,
        };
        activeCallRef.current = updatedSession;
        return updatedSession;
      });

      if (newlyDiscoveredIds.length > 0) {
        void resolveMissingParticipantNames(newlyDiscoveredIds, currentCall.chatId);
      }
    });

    const unsubScreenEnded = livekitService.subscribeScreenShareEnded(() => {
      setScreenShareState('stopped');
      setScreenShareInfo(null);
    });

    return () => {
      unsubSnapshot();
      unsubScreenEnded();
    };
  }, [refreshCallHistory, resetCallResources, resetTimer, resolveMissingParticipantNames, toast]);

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
      historyAbortRef.current?.abort();
      historyAbortRef.current = null;
      acceptedCallIdsRef.current.clear();
      busyDeclineIdsRef.current.clear();
      terminatedCallIdsRef.current.clear();
      resolvedEmployeesRef.current.clear();
      lastJoinSessionRef.current = null;
      callRingtoneService.clearSuppressedHistory();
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

    if (connectSignalingWithLatestSession()) {
      refreshCallHistory().catch(() => { });
    }

    const resetScopedCallData = (clearActiveForCrossCompany: boolean) => {
      historyScopeKeyRef.current = '';
      historyAbortRef.current?.abort();
      resolvedEmployeesRef.current.clear();
      setCallHistory([]);
      setHistoryError(null);

      if (clearActiveForCrossCompany) {
        const prevActive = activeCallRef.current;
        const prevIncoming = incomingCallRef.current;
        sessionInstanceRef.current += 1;
        attemptAbortControllerRef.current?.abort();
        attemptAbortControllerRef.current = null;
        intentionalTerminationRef.current = true;
        if (prevIncoming) {
          callRingtoneService.stop(prevIncoming.callId, true);
          incomingCallRef.current = null;
          setIncomingCall(null);
        }
        if (prevActive) {
          const prevId = prevActive.backendCallId ?? Number(prevActive.callId);
          activeCallRef.current = null;
          setActiveCall(null);
          resetCallResources().catch(() => { });
          if (Number.isFinite(prevId) && prevId > 0) {
            if (prevActive.callMode === 'group') {
              callApiService.leaveCall(prevId).catch(() => { });
            } else if (prevActive.status !== 'error') {
              callApiService.endCall(prevId).catch(() => { });
            }
          }
        }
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
              intentionalTerminationRef.current = true;
              sessionInstanceRef.current += 1;
              resetCallResources().catch(() => { });
              setActiveCall(null);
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
            timerManagerRef.current?.getGeneration() !== recoveryGen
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
            terminatedCallIdsRef.current.add(sessionInfo.callId);
            acceptedCallIdsRef.current.delete(sessionInfo.callId);
            sessionInstanceRef.current += 1;
            lastJoinSessionRef.current = null;
            activeCallRef.current = null;
            setActiveCall(null);
            resetCallResources().catch(() => { });
            refreshCallHistory().catch(() => { });
            toast({
              title: 'Call Ended',
              description: SAFE_ERROR_MESSAGES.CALL_ALREADY_ENDED,
            });
          } else if (shouldStopCallRecovery(err)) {
            sessionInfo.recoveryAttempts = 2;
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

    const handleStorageChange = (event: StorageEvent) => {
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
    const handlePageHide = () => {
      // Passive on tab switch / BFCache hide: never terminate calls automatically on hide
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
          resetCallResources().catch(() => { });
          activeCallRef.current = null;
          setActiveCall(null);
          refreshCallHistory().catch(() => { });
        },
      });
    };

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
        const normalizedInitiator =
          extractNumericUserIdFromIdentity(String(payload.initiatedBy)) ||
          String(payload.initiatedBy);
        const normalizedCurrentUser =
          extractNumericUserIdFromIdentity(currentUserId) || currentUserId;
        const incomingStatus = (payload.status || '').toLowerCase();

        if (
          normalizedInitiator === normalizedCurrentUser ||
          !isTokenValid(localStorage.getItem('token')) ||
          ['ended', 'missed', 'rejected', 'cancelled', 'canceled'].includes(incomingStatus) ||
          terminatedCallIdsRef.current.has(payload.callId)
        ) {
          logCallDiagnostic({
            callId: payload.callId,
            side: 'receiver',
            event: 'Duplicate event ignored',
            detail: { reason: 'self_or_terminal_or_unauthorized_incoming' },
          });
          return;
        }

        const callIdStr = String(payload.callId);
        if (
          incomingCallRef.current?.backendCallId === payload.callId ||
          activeCallRef.current?.backendCallId === payload.callId
        ) {
          logCallDiagnostic({
            callId: payload.callId,
            side: 'receiver',
            event: 'Duplicate event ignored',
            detail: { reason: 'already_present_incoming_or_active' },
          });
          return;
        }

        const matchedChat = chatsRef.current.find(
          (c) => String(c.id) === String(payload.chatId),
        );
        const callerIdStr = String(payload.initiatedBy);
        const callerResolution = resolveBestParticipantName(callerIdStr, {
          chatId: String(payload.chatId),
          preferredName:
            matchedChat?.type === 'individual' ? matchedChat.name : undefined,
          sources: {
            availableUsers: availableUsersRef.current,
            chats: chatsRef.current,
            employeeCache: resolvedEmployeesRef.current,
          },
        });
        const callerName = callerResolution.name;
        const callerAvatar = callerResolution.avatar;

        // If already on another live active/incoming call, keep it intact & let user decline new invite;
        // ignore stale terminal/error cards so they never block new incoming calls.
        const liveActiveCall =
          activeCallRef.current &&
            !['error', 'ended', 'rejected', 'missed'].includes(activeCallRef.current.status)
            ? activeCallRef.current
            : null;
        if (liveActiveCall || incomingCallRef.current) {
          if (!busyDeclineIdsRef.current.has(payload.callId)) {
            busyDeclineIdsRef.current.add(payload.callId);
            toast({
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
          }
          return;
        }

        if (activeCallRef.current && !liveActiveCall) {
          setActiveCall(null);
        }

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
          startedAt: new Date().toISOString(),
          participants,
          isTransportConnected: false,
          isRoomConnected: false,
        };

        setIncomingCall(incoming);
        callRingtoneService.start(incoming.callId);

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
        showNativeDesktopNotification({
          title: `Incoming ${payload.callType === 'video' ? 'Video' : 'Audio'} Call`,
          body: `${callerName} is calling${callMode === 'group' ? ' (Group Call)' : ''}...`,
          tag: `staffly-call-${callIdStr}`,
          url,
          state,
          type: 'chat',
        });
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
        setActiveCall((prev) => {
          const next = applyCallAcceptedEvent(prev, payload);
          activeCallRef.current = next;
          return next;
        });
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
          terminatedCallIdsRef.current.add(payload.callId);
          setIncomingCall(null);
          refreshCallHistory().catch(() => { });
        }
        if (activeCallRef.current?.backendCallId === payload.callId) {
          if (result.scheduleAutoClose) {
            terminatedCallIdsRef.current.add(payload.callId);
            timerManagerRef.current?.clearSetupTimers();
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
        if (activeCallRef.current?.backendCallId !== payload.callId) return;
        setActiveCall((prev) => applyCallLeftEvent(prev, payload));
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
          terminatedCallIdsRef.current.add(payload.callId);
          setIncomingCall(null);
          refreshCallHistory().catch(() => { });
        }
        if (activeCallRef.current?.backendCallId === payload.callId) {
          if (result.scheduleAutoClose) {
            terminatedCallIdsRef.current.add(payload.callId);
            timerManagerRef.current?.clearSetupTimers();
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
        terminatedCallIdsRef.current.add(payload.callId);
        if (incomingCallRef.current?.backendCallId === payload.callId) {
          callRingtoneService.stop(String(payload.callId), true);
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
          activeCallRef.current = null;
          setActiveCall(null);
          resetCallResources().catch(() => { });
          refreshCallHistory().catch(() => { });
        }
      }
    });

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('storage', handleStorageChange);
      window.removeEventListener(STAFFLY_SCOPE_CHANGED_EVENT, handleInTabScopeChanged);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('pageshow', handlePageShow);
      window.removeEventListener('pagehide', handlePageHide);
      unsubReconnect();
      unsubEvents();
      callSignalingService.disconnect();
    };
  }, [
    currentAuthUserId,
    fetchAndSyncCallHistory,
    refreshCallHistory,
    resetCallResources,
    resolveMissingParticipantNames,
    toast,
  ]);

  const startCall = useCallback(
    async (chat: Chat, callType: CallType) => {
      if (!user || isLoggingOutRef.current) return;
      const existingActive = activeCallRef.current;
      const hasBlockingActiveCall = Boolean(
        existingActive &&
        !['error', 'ended', 'rejected', 'missed'].includes(existingActive.status),
      );
      if (hasBlockingActiveCall || startCallInFlightRef.current) {
        toast({
          title: 'Call Already Active',
          description: 'Please end your current call before starting a new one.',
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

      // Acquire synchronous flight lock & advance generation BEFORE awaiting cleanup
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
      const pendingCallId = `pending-${Date.now()}`;

      try {
        if (existingActive && !hasBlockingActiveCall) {
          await resetCallResources();
          if (
            sessionInstanceRef.current !== sessionGen ||
            attemptController.signal.aborted ||
            isLoggingOutRef.current
          ) {
            return;
          }
          setActiveCall(null);
        }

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
          callerAvatar: user.profilePhoto,
          startedAt: new Date().toISOString(),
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

        // If user cancelled, left, or logged out while POST /calls/start was in flight, clean up orphaned backend call
        if (
          sessionInstanceRef.current !== sessionGen ||
          attemptController.signal.aborted ||
          isLoggingOutRef.current ||
          intentionalTerminationRef.current
        ) {
          callApiService.endCall(tokenResp.call_id).catch(() => { });
          return;
        }

        markCallCorrelationTimestamp(`call:${tokenResp.call_id}`, 'initiated');

        setActiveCall((prev) => {
          if (!prev || sessionInstanceRef.current !== sessionGen) return prev;
          const next: CallSession = {
            ...prev,
            callId: String(tokenResp.call_id),
            backendCallId: tokenResp.call_id,
            roomName: tokenResp.room_name,
            livekitUrl: tokenResp.livekit_url,
            statusMessage: 'Connecting to LiveKit media room...',
          };
          activeCallRef.current = next;
          return next;
        });

        const connectResult = await livekitService.connect(tokenResp.livekit_url, tokenResp.token, {
          callId: tokenResp.call_id,
          callType,
          videoDeviceId: selectedVideoDeviceId || undefined,
          initialMicEnabled: true,
          initialCameraEnabled: callType === 'video',
          signal: attemptController.signal,
        });

        if (
          sessionInstanceRef.current !== sessionGen ||
          attemptController.signal.aborted ||
          isLoggingOutRef.current ||
          intentionalTerminationRef.current
        ) {
          await livekitService.disconnect().catch(() => { });
          callApiService.endCall(tokenResp.call_id).catch(() => { });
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
            connectedAt:
              isPeerConnected && !prev.connectedAt ? new Date().toISOString() : prev.connectedAt,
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

        if (!isPeerConnected && activeCallRef.current?.status === 'ringing' && !isAcceptedOrConnectedSession(activeCallRef.current)) {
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
          toast({
            title: 'Call Failed',
            description: msg,
            variant: 'destructive',
          });
        }
        refreshCallHistory().catch(() => { });
      } finally {
        if (attemptAbortControllerRef.current === attemptController) {
          attemptAbortControllerRef.current = null;
        }
        startCallInFlightRef.current = false;
      }
    },
    [
      refreshCallHistory,
      refreshDevices,
      resetCallResources,
      resolveMissingParticipantNames,
      selectedVideoDeviceId,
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
    ) => {
      const isStale = () =>
        signal.aborted ||
        sessionInstanceRef.current !== sessionGen ||
        isLoggingOutRef.current ||
        intentionalTerminationRef.current;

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
        if (acceptedCallIdsRef.current.has(callIdNum)) {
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
        videoDeviceId: selectedVideoDeviceId || undefined,
        initialMicEnabled: true,
        initialCameraEnabled: callType === 'video',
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
          connectedAt:
            isPeerConnected && !prev.connectedAt ? new Date().toISOString() : prev.connectedAt,
          status: isPeerConnected ? 'connected' : 'connecting',
          statusMessage: isPeerConnected ? undefined : 'Waiting for participant media...',
          errorMessage: undefined,
        };
        activeCallRef.current = next;
        return next;
      });
    },
    [refreshDevices, selectedVideoDeviceId, toast],
  );

  const acceptIncomingCall = useCallback(async () => {
    const incoming = incomingCallRef.current;
    if (!incoming || !user || acceptInFlightRef.current || isLoggingOutRef.current) return;

    const callIdNum = incoming.backendCallId ?? Number(incoming.callId);
    if (!Number.isFinite(callIdNum) || callIdNum <= 0) {
      toast({
        title: 'Cannot Join Call',
        description: 'Invalid backend call ID for this incoming call.',
        variant: 'destructive',
      });
      return;
    }

    acceptInFlightRef.current = true;
    intentionalTerminationRef.current = false;
    const sessionGen = ++sessionInstanceRef.current;
    attemptAbortControllerRef.current?.abort();
    const attemptController = new AbortController();
    attemptAbortControllerRef.current = attemptController;
    callRingtoneService.stop(incoming.callId, true);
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
        // Keep recovery UI open so the user can retry /join without repeating /accept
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
        await resetCallResources();
        if (sessionInstanceRef.current === sessionGen) {
          setActiveCall(null);
        }
        refreshCallHistory().catch(() => { });
        toast({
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
    }
  }, [joinAndConnectLiveKit, refreshCallHistory, resetCallResources, toast, user]);

  const retryJoinCall = useCallback(async () => {
    const currentCall = activeCallRef.current;
    if (!currentCall || !user || acceptInFlightRef.current || isLoggingOutRef.current) return;

    const callIdNum = currentCall.backendCallId ?? Number(currentCall.callId);
    if (!Number.isFinite(callIdNum) || callIdNum <= 0) return;

    const alreadyAccepted =
      Boolean(currentCall.isAccepted) || acceptedCallIdsRef.current.has(callIdNum);

    acceptInFlightRef.current = true;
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
        await resetCallResources();
        if (sessionInstanceRef.current === sessionGen) {
          activeCallRef.current = null;
          setActiveCall(null);
        }
        refreshCallHistory().catch(() => { });
        toast({
          title: 'Call Ended',
          description: msg,
        });
      } else {
        setActiveCall((prev) =>
          prev && sessionInstanceRef.current === sessionGen
            ? {
              ...prev,
              status: 'error',
              errorMessage: msg,
              statusMessage: 'Unable to connect to the media room.',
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
    }
  }, [joinAndConnectLiveKit, refreshCallHistory, resetCallResources, toast, user]);

  const rejectIncomingCall = useCallback(async () => {
    const incoming = incomingCallRef.current;
    if (!incoming || !user) return;

    callRingtoneService.stop(incoming.callId, true);
    setIncomingCall(null);

    const callIdNum = incoming.backendCallId ?? Number(incoming.callId);
    if (Number.isFinite(callIdNum) && callIdNum > 0) {
      terminatedCallIdsRef.current.add(callIdNum);
      try {
        await callApiService.rejectCall(callIdNum);
      } catch (err: unknown) {
        console.error('Failed to reject call via API:', err);
      }
      refreshCallHistory().catch(() => { });
    }
  }, [refreshCallHistory, user]);

  const leaveCall = useCallback(async () => {
    const currentCall = activeCallRef.current;
    if (!currentCall) {
      await resetCallResources();
      return;
    }
    if (endInFlightRef.current) return;
    endInFlightRef.current = true;
    intentionalTerminationRef.current = true;
    sessionInstanceRef.current += 1;
    attemptAbortControllerRef.current?.abort();
    attemptAbortControllerRef.current = null;

    const callIdNum = currentCall.backendCallId ?? Number(currentCall.callId);
    logCallDiagnostic({
      callId: currentCall.backendCallId ?? currentCall.callId,
      side: currentCall.direction === 'incoming' ? 'receiver' : 'caller',
      event: 'Disconnect detected',
      prevState: currentCall.status,
      nextState: 'ended',
      detail: { terminationSource: 'manual:leaveCall' },
    });
    activeCallRef.current = null;
    setActiveCall(null);

    try {
      await resetCallResources();

      if (Number.isFinite(callIdNum) && callIdNum > 0) {
        terminatedCallIdsRef.current.add(callIdNum);
        acceptedCallIdsRef.current.delete(callIdNum);
        await callApiService.leaveCall(callIdNum);
        await refreshCallHistory();
      }
    } catch (err: unknown) {
      logCallDiagnostic({
        callId: currentCall.backendCallId ?? currentCall.callId,
        side: currentCall.direction === 'incoming' ? 'receiver' : 'caller',
        event: 'Leave call API error',
        detail: { reason: sanitizeErrorForDiagnostic(err) },
      });
    } finally {
      endInFlightRef.current = false;
    }
  }, [refreshCallHistory, resetCallResources]);

  const endCall = useCallback(async () => {
    const currentCall = activeCallRef.current;
    if (!currentCall) {
      await resetCallResources();
      return;
    }
    if (endInFlightRef.current) return;
    endInFlightRef.current = true;
    intentionalTerminationRef.current = true;
    sessionInstanceRef.current += 1;
    attemptAbortControllerRef.current?.abort();
    attemptAbortControllerRef.current = null;

    const callIdNum = currentCall.backendCallId ?? Number(currentCall.callId);
    const currentUserId = userRef.current?.id ? String(userRef.current.id) : currentAuthUserId;
    const isAllowedToEnd = canEndCallForEveryone(currentCall, currentUserId);
    const shouldLeaveInsteadOfEnd =
      currentCall.callMode === 'group' && !isAllowedToEnd;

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
      },
    });
    activeCallRef.current = null;
    setActiveCall(null);

    try {
      await resetCallResources();

      if (Number.isFinite(callIdNum) && callIdNum > 0) {
        acceptedCallIdsRef.current.delete(callIdNum);
        if (currentCall.status === 'error' && currentCall.isAccepted) {
          await callApiService.leaveCall(callIdNum);
        } else if (shouldLeaveInsteadOfEnd && currentCall.status !== 'error') {
          await callApiService.leaveCall(callIdNum);
        } else if (currentCall.status !== 'error') {
          await callApiService.endCall(callIdNum);
        }
        await refreshCallHistory();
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
        toast({
          title: 'Cannot End Group Call',
          description: SAFE_ERROR_MESSAGES.CALL_END_FORBIDDEN,
        });
      }
    } finally {
      endInFlightRef.current = false;
    }
  }, [currentAuthUserId, refreshCallHistory, resetCallResources, toast]);

  // Register bounded authenticated pre-logout cleanup while JWT/tenant headers are still intact
  useEffect(() => {
    return registerPreLogoutCallCleanup(async () => {
      if (isLoggingOutRef.current) return;
      isLoggingOutRef.current = true;
      intentionalTerminationRef.current = true;
      sessionInstanceRef.current += 1;
      attemptAbortControllerRef.current?.abort();
      attemptAbortControllerRef.current = null;
      historyAbortRef.current?.abort();

      const pendingIncoming = incomingCallRef.current;
      const pendingActive = activeCallRef.current;

      incomingCallRef.current = null;
      activeCallRef.current = null;
      setIncomingCall(null);
      setActiveCall(null);

      await resetCallResources().catch(() => { });

      if (endInFlightRef.current) {
        return;
      }
      endInFlightRef.current = true;
      try {
        const activeIdNum = pendingActive
          ? pendingActive.backendCallId ?? Number(pendingActive.callId)
          : undefined;
        if (pendingActive && activeIdNum && Number.isFinite(activeIdNum) && activeIdNum > 0) {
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
          incomingIdNum !== activeIdNum
        ) {
          await callApiService.rejectCall(incomingIdNum).catch(() => { });
        }
      } finally {
        endInFlightRef.current = false;
        acceptedCallIdsRef.current.clear();
        busyDeclineIdsRef.current.clear();
      }
    });
  }, [resetCallResources]);

  const markCallMissed = useCallback(
    async (callId: number) => {
      if (!Number.isFinite(callId) || callId <= 0) return;
      await callApiService.markMissed(callId);
      await refreshCallHistory();
    },
    [refreshCallHistory],
  );

  const handleToggleMute = useCallback(async () => {
    try {
      await livekitService.setMicrophoneEnabled(roomSnapshot.isMuted);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to toggle microphone.';
      toast({ title: 'Microphone Error', description: msg, variant: 'destructive' });
    }
  }, [roomSnapshot.isMuted, toast]);

  const handleToggleCamera = useCallback(async () => {
    const enablingCamera = !roomSnapshot.isCameraOn;
    try {
      await livekitService.setCameraEnabled(enablingCamera);
      setMediaErrorMessage(null);
      await refreshDevices();
    } catch {
      setMediaErrorMessage(CAMERA_UNAVAILABLE_FALLBACK_MESSAGE);
    }
  }, [refreshDevices, roomSnapshot.isCameraOn]);

  const handleSwitchCamera = useCallback(async () => {
    if (videoInputs.length < 2) return;
    const currentIdx = videoInputs.findIndex((d) => d.deviceId === selectedVideoDeviceId);
    const nextDevice = videoInputs[(currentIdx + 1) % videoInputs.length];
    if (!nextDevice) return;

    try {
      await livekitService.switchVideoInputDevice(nextDevice.deviceId);
      setSelectedVideoDeviceId(nextDevice.deviceId);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to switch camera.';
      toast({ title: 'Camera Switch Failed', description: msg, variant: 'destructive' });
    }
  }, [selectedVideoDeviceId, toast, videoInputs]);

  const handleSelectAudioOutputId = useCallback((deviceId: string) => {
    setSelectedAudioOutputId(deviceId);
    livekitService.switchAudioOutputDevice(deviceId).catch(() => { });
  }, []);

  const startScreenShare = useCallback(async (): Promise<boolean> => {
    if (screenShareInFlightRef.current || roomSnapshot.isScreenSharing) {
      return roomSnapshot.isScreenSharing;
    }
    if (!isScreenShareSupported) {
      setScreenShareState('failed');
      setScreenShareError('Screen sharing is not supported on this browser or device.');
      return false;
    }

    screenShareInFlightRef.current = true;
    setScreenShareState('requesting');
    setScreenShareError(null);
    setScreenShareInfo(null);

    try {
      const result = await livekitService.setScreenShareEnabled(true);
      if (result.cancelled || !result.active) {
        setScreenShareState('idle');
        setScreenShareError(null);
        setScreenShareInfo(null);
        return false;
      }
      setScreenShareState('active');
      if (!result.hasAudio) {
        setScreenShareInfo(
          'Screen video is active. System/tab audio was not captured.',
        );
      }
      return true;
    } catch (err: unknown) {
      const normalized = normalizeScreenShareError(err);
      if (normalized.kind === 'cancelled') {
        setScreenShareState('idle');
        setScreenShareError(null);
        setScreenShareInfo(null);
        return false;
      }
      const msg = mapCallErrorMessage(err, 'screen_share');
      setScreenShareState('failed');
      setScreenShareError(msg);
      return false;
    } finally {
      screenShareInFlightRef.current = false;
    }
  }, [isScreenShareSupported, roomSnapshot.isScreenSharing]);

  const stopScreenShare = useCallback((nextState: 'stopped' | 'idle' = 'stopped') => {
    livekitService
      .setScreenShareEnabled(false)
      .catch(() => { })
      .finally(() => {
        setScreenShareState(nextState);
        setScreenShareInfo(null);
      });
  }, []);

  const presenterName = user?.name ? `${user.name} (You)` : 'You';

  const screenShareContextValue = useMemo(
    () => ({
      startScreenShare,
      stopScreenShare,
      screenStream: roomSnapshot.screenStream,
      screenShareState,
      isScreenSharing: roomSnapshot.isScreenSharing,
      isScreenShareSupported,
      hasSystemAudio: roomSnapshot.hasScreenSystemAudio,
      displaySurface: roomSnapshot.screenDisplaySurface,
      screenShareInfo,
      screenShareError,
      presenterName,
    }),
    [
      isScreenShareSupported,
      presenterName,
      roomSnapshot.hasScreenSystemAudio,
      roomSnapshot.isScreenSharing,
      roomSnapshot.screenDisplaySurface,
      roomSnapshot.screenStream,
      screenShareError,
      screenShareInfo,
      screenShareState,
      startScreenShare,
      stopScreenShare,
    ],
  );

  const contextValue = useMemo<CallContextValue>(
    () => ({
      activeCall,
      incomingCall,
      callHistory,
      isLoadingHistory,
      historyError,
      isPersistentHistorySupported: callApiService.isPersistentHistorySupported,
      signalingStatus,
      localStream: roomSnapshot.localStream,
      isMuted: roomSnapshot.isMuted,
      isCameraOn: roomSnapshot.isCameraOn,
      mediaErrorMessage,
      videoInputs,
      audioOutputs,
      selectedAudioOutputId,
      setSelectedAudioOutputId: handleSelectAudioOutputId,
      isAudioOutputSupported,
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
      toggleMute: handleToggleMute,
      toggleCamera: handleToggleCamera,
      switchCamera: handleSwitchCamera,
    }),
    [
      acceptIncomingCall,
      retryJoinCall,
      activeCall,
      audioOutputs,
      callHistory,
      elapsedSeconds,
      endCall,
      formattedDuration,
      handleSelectAudioOutputId,
      handleSwitchCamera,
      handleToggleCamera,
      handleToggleMute,
      historyError,
      incomingCall,
      isAudioOutputSupported,
      isLoadingHistory,
      leaveCall,
      markCallMissed,
      mediaErrorMessage,
      refreshCallHistory,
      rejectIncomingCall,
      roomSnapshot.isCameraOn,
      roomSnapshot.isMuted,
      roomSnapshot.localStream,
      screenShareContextValue,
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
