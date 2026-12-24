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
import { ConnectionState, DisconnectReason } from 'livekit-client';
import { Chat } from '@/types';
import { apiService } from '@/lib/api';
import { isValidNumericEmployeeId } from '@/utils/employeeLookup';
import {
  derivePeerIdsFromIndividualChatId,
  extractNumericUserIdFromIdentity,
  isPlaceholderDisplayName,
  resolveBestParticipantName,
} from '@/services/calling/participantResolution';
import {
  CallLifecycleTimerManager,
  isAcceptedOrConnectedSession,
} from '@/services/calling/callLifecycleController';
import {
  logCallDiagnostic,
  markCallCorrelationTimestamp,
} from '@/services/calling/callDiagnostics';
import { useAuth } from './AuthContext';
import { useChatSafe } from './ChatContext';
import { useToast } from '@/hooks/use-toast';
import { useCallTimer } from '@/hooks/calling/useCallTimer';
import {
  isAudioOutputSelectionSupported,
  listAvailableMediaDevices,
} from '@/services/calling/callMediaService';
import { isScreenShareApiSupported } from '@/services/calling/screenShareService';
import { livekitService, type LiveKitRoomSnapshot } from '@/services/calling/livekitService';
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
  const timerManagerRef = useRef<CallLifecycleTimerManager | null>(null);
  if (!timerManagerRef.current) {
    timerManagerRef.current = new CallLifecycleTimerManager();
  }
  const busyDeclineIdsRef = useRef<Set<number>>(new Set());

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

  const fetchAndSyncCallHistory = useCallback(async (): Promise<CallHistoryEntry[]> => {
    if (!userRef.current) return [];
    setIsLoadingHistory(true);
    setHistoryError(null);
    try {
      const { entries } = await callApiService.getHistory(String(userRef.current.id));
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
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Unable to fetch call history from server.';
      setHistoryError(message);
      return [];
    } finally {
      setIsLoadingHistory(false);
    }
  }, []);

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
        timerManagerRef.current?.bumpGeneration();
        timerManagerRef.current?.clearAllTimers();
        recoveryInFlightRef.current = false;
        lastJoinSessionRef.current = null;
        callRingtoneService.stop();
        activeCallRef.current = null;
        setActiveCall(null);
        resetTimer();
        setScreenShareState('idle');
        setScreenShareInfo(null);
        setScreenShareError(null);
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
        next.connectionState === ConnectionState.Disconnected &&
        next.disconnectReason !== DisconnectReason.CLIENT_INITIATED &&
        currentCall.status !== 'error' &&
        currentCall.status !== 'ended'
      ) {
        const sessionInfo = lastJoinSessionRef.current;
        if (
          !recoveryInFlightRef.current &&
          sessionInfo &&
          currentCall.backendCallId === sessionInfo.callId &&
          sessionInfo.recoveryAttempts < 2
        ) {
          recoveryInFlightRef.current = true;
          sessionInfo.recoveryAttempts += 1;
          const recoveryGen = timerManagerRef.current?.getGeneration() ?? 0;
          logCallDiagnostic({
            callId: sessionInfo.callId,
            side: currentCall.direction === 'incoming' ? 'receiver' : 'caller',
            event: 'Recoverable LiveKit disconnect detected; attempting rejoin',
            prevState: currentCall.status,
            nextState: 'reconnecting',
            detail: {
              attempt: sessionInfo.recoveryAttempts,
              disconnectReason:
                next.disconnectReason !== undefined
                  ? DisconnectReason[next.disconnectReason]
                  : 'NONE',
            },
          });
          setActiveCall((prev) =>
            prev && prev.backendCallId === sessionInfo.callId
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
              const tokenResp = await callApiService.joinCall(sessionInfo.callId);
              if (
                activeCallRef.current?.backendCallId !== sessionInfo.callId ||
                timerManagerRef.current?.getGeneration() !== recoveryGen
              ) {
                return;
              }
              await livekitService.connect(tokenResp.livekit_url, tokenResp.token, {
                callType: sessionInfo.callType,
                videoDeviceId: selectedVideoDeviceIdRef.current || undefined,
              });
              if (
                lastJoinSessionRef.current?.callId === sessionInfo.callId &&
                timerManagerRef.current?.getGeneration() === recoveryGen
              ) {
                lastJoinSessionRef.current.recoveryAttempts = 0;
              }
            } catch {
              if (
                activeCallRef.current?.backendCallId === sessionInfo.callId &&
                timerManagerRef.current?.getGeneration() === recoveryGen
              ) {
                setActiveCall((prev) =>
                  prev && prev.backendCallId === sessionInfo.callId
                    ? {
                      ...prev,
                      status: 'error',
                      isAccepted: true,
                      errorMessage: 'Call connection interrupted. Click Retry Join to reconnect.',
                      statusMessage: 'Call connection interrupted. Click Retry Join to reconnect.',
                      isRoomConnected: false,
                      isTransportConnected: false,
                    }
                    : prev,
                );
              }
            } finally {
              recoveryInFlightRef.current = false;
            }
          })();
          return;
        }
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
  }, [refreshCallHistory, resetTimer, resolveMissingParticipantNames, toast]);

  // Subscribe to signaling transport status once on mount
  useEffect(() => {
    return callSignalingService.subscribeStatus((next) => {
      setSignalingStatus((prev) =>
        prev.configured === next.configured &&
          prev.connected === next.connected &&
          prev.reason === next.reason
          ? prev
          : next,
      );
    });
  }, []);

  // Connect Socket.IO signaling & load call history on auth; disconnect cleanly on logout;
  // handle token refresh, company switch, reconnect reconciliation, and exact backend call events
  useEffect(() => {
    if (!currentAuthUserId) {
      acceptedCallIdsRef.current.clear();
      busyDeclineIdsRef.current.clear();
      resolvedEmployeesRef.current.clear();
      lastJoinSessionRef.current = null;
      resetCallResources().catch(() => { });
      setActiveCall((prev) => (prev === null ? prev : null));
      setIncomingCall((prev) => (prev === null ? prev : null));
      setCallHistory([]);
      setHistoryError(null);
      callSignalingService.disconnect();
      return;
    }

    const connectSignalingWithLatestSession = () => {
      callSignalingService.connect({
        userId: currentAuthUserId,
        token: localStorage.getItem('token'),
        companySlug: localStorage.getItem('company_slug'),
      });
    };

    refreshCallHistory().catch(() => { });
    connectSignalingWithLatestSession();

    const handleStorageChange = (event: StorageEvent) => {
      if (event.key === 'company_slug') {
        resolvedEmployeesRef.current.clear();
      }
      if (event.key === 'token' || event.key === 'company_slug' || event.key === 'user') {
        const updatedToken = localStorage.getItem('token');
        if (!updatedToken) {
          callSignalingService.disconnect();
        } else {
          connectSignalingWithLatestSession();
          refreshCallHistory().catch(() => { });
        }
      }
    };
    window.addEventListener('storage', handleStorageChange);

    // Keep active calls running when hidden/minimized; resume playback & sync on return
    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') {
        return;
      }
      if (localStorage.getItem('token')) {
        connectSignalingWithLatestSession();
      }
      const currentCall = activeCallRef.current;
      if (
        currentCall &&
        !['error', 'ended', 'rejected', 'missed'].includes(currentCall.status)
      ) {
        livekitService.resumePlaybackAndSync().catch(() => { });
        const snap = livekitService.getSnapshot();
        const sessionInfo = lastJoinSessionRef.current;
        if (
          !recoveryInFlightRef.current &&
          snap.connectionState === ConnectionState.Disconnected &&
          sessionInfo &&
          currentCall.backendCallId === sessionInfo.callId &&
          sessionInfo.recoveryAttempts < 2
        ) {
          recoveryInFlightRef.current = true;
          sessionInfo.recoveryAttempts += 1;
          const recoveryGen = timerManagerRef.current?.getGeneration() ?? 0;
          void callApiService
            .joinCall(sessionInfo.callId)
            .then((tokenResp) => {
              if (
                activeCallRef.current?.backendCallId !== sessionInfo.callId ||
                timerManagerRef.current?.getGeneration() !== recoveryGen
              ) {
                return;
              }
              return livekitService.connect(tokenResp.livekit_url, tokenResp.token, {
                callType: sessionInfo.callType,
                videoDeviceId: selectedVideoDeviceIdRef.current || undefined,
              });
            })
            .then(() => {
              if (
                lastJoinSessionRef.current?.callId === sessionInfo.callId &&
                timerManagerRef.current?.getGeneration() === recoveryGen
              ) {
                lastJoinSessionRef.current.recoveryAttempts = 0;
              }
            })
            .catch(() => { })
            .finally(() => {
              recoveryInFlightRef.current = false;
            });
        }
      }
    };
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

    const unsubReconnect = callSignalingService.subscribeReconnect(() => {
      fetchAndSyncCallHistory()
        .then((entries) => {
          const { clearIncoming, clearActiveRinging } = reconcileRingingWithHistory(
            incomingCallRef.current,
            activeCallRef.current,
            entries,
          );
          if (clearIncoming) {
            callRingtoneService.stop();
            setIncomingCall(null);
          }
          if (clearActiveRinging) {
            resetCallResources().catch(() => { });
            setActiveCall(null);
          }
        })
        .catch(() => { });
    });

    const unsubEvents = callSignalingService.subscribe((payload: CallSignalingEvent) => {
      const activeUser = userRef.current;
      const currentUserId = activeUser?.id ? String(activeUser.id) : currentAuthUserId;

      if (payload.event === 'call:incoming') {
        if (String(payload.initiatedBy) === currentUserId || !activeUser) return;

        const callIdStr = String(payload.callId);
        if (
          incomingCallRef.current?.backendCallId === payload.callId ||
          activeCallRef.current?.backendCallId === payload.callId
        ) {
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
          callRingtoneService.stop(String(payload.callId));
          setIncomingCall(null);
          refreshCallHistory().catch(() => { });
        }
        if (activeCallRef.current?.backendCallId === payload.callId) {
          if (result.scheduleAutoClose) {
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
          callRingtoneService.stop(String(payload.callId));
          setIncomingCall(null);
          refreshCallHistory().catch(() => { });
        }
        if (activeCallRef.current?.backendCallId === payload.callId) {
          if (result.scheduleAutoClose) {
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
        if (incomingCallRef.current?.backendCallId === payload.callId) {
          callRingtoneService.stop(String(payload.callId));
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
      if (!user) return;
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

      if (existingActive && !hasBlockingActiveCall) {
        await resetCallResources();
        setActiveCall(null);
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

      startCallInFlightRef.current = true;
      setMediaErrorMessage(null);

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

      const pendingCallId = `pending-${Date.now()}`;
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

      let startedCallId: number | undefined;
      try {
        const tokenResp = await callApiService.startCall({
          chat_id: String(chat.id),
          call_type: callType,
          participant_ids: participantIds,
        });
        startedCallId = tokenResp.call_id;
        markCallCorrelationTimestamp(`call:${tokenResp.call_id}`, 'initiated');

        setActiveCall((prev) => {
          if (!prev) return null;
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
          callType,
          videoDeviceId: selectedVideoDeviceId || undefined,
        });
        lastJoinSessionRef.current = {
          callId: tokenResp.call_id,
          callType,
          recoveryAttempts: 0,
        };
        await refreshDevices();

        if (connectResult.mediaWarnings.length > 0) {
          toast({
            title: 'Media Device Notice',
            description: connectResult.mediaWarnings.join(' '),
          });
        }

        const snap = livekitService.getSnapshot();
        const isPeerConnected = snap.isRoomConnected && snap.hasRemoteParticipants;

        setActiveCall((prev) => {
          if (!prev) return null;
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
        const msg =
          err instanceof Error && err.message
            ? err.message
            : 'Unable to start the call.';
        setMediaErrorMessage(msg);
        timerManagerRef.current?.clearAllTimers();
        lastJoinSessionRef.current = null;

        if (startedCallId !== undefined) {
          callApiService.endCall(startedCallId).catch(() => { });
        }
        await livekitService.disconnect();

        setActiveCall((prev) => {
          if (!prev) return null;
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
        toast({
          title: 'Call Failed',
          description: msg,
          variant: 'destructive',
        });
        refreshCallHistory().catch(() => { });
      } finally {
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
    async (callIdNum: number, callType: CallType, alreadyAccepted: boolean) => {
      markCallCorrelationTimestamp(`call:${callIdNum}`, 'accepted');
      const tokenResp = alreadyAccepted
        ? await callApiService.joinCall(callIdNum)
        : await (async () => {
          await callApiService.acceptCall(callIdNum);
          acceptedCallIdsRef.current.add(callIdNum);
          logCallDiagnostic({
            callId: callIdNum,
            side: 'receiver',
            event: 'Acceptance confirmed',
            nextState: 'connecting',
          });
          setActiveCall((prev) => {
            if (!prev || prev.backendCallId !== callIdNum) return prev;
            const next = { ...prev, isAccepted: true };
            activeCallRef.current = next;
            return next;
          });
          return callApiService.joinCall(callIdNum);
        })();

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
        callType,
        videoDeviceId: selectedVideoDeviceId || undefined,
      });
      timerManagerRef.current?.clearSetupTimers();
      lastJoinSessionRef.current = {
        callId: tokenResp.call_id,
        callType,
        recoveryAttempts: 0,
      };
      await refreshDevices();

      if (connectResult.mediaWarnings.length > 0) {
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
        if (!prev) return null;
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
    if (!incoming || !user || acceptInFlightRef.current) return;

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
    callRingtoneService.stop(incoming.callId);
    setMediaErrorMessage(null);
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
      await joinAndConnectLiveKit(callIdNum, incoming.callType, wasAccepted);
    } catch (err: unknown) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Unable to join the call room.';
      setMediaErrorMessage(msg);
      await livekitService.disconnect().catch(() => { });

      const acceptSucceeded = acceptedCallIdsRef.current.has(callIdNum);
      if (acceptSucceeded) {
        // Keep recovery UI open so the user can retry /join without repeating /accept
        setActiveCall((prev) =>
          prev
            ? {
              ...prev,
              status: 'error',
              isAccepted: true,
              errorMessage: msg,
              statusMessage: 'Call accepted, but joining the media room failed. You can retry joining.',
              isTransportConnected: false,
              isRoomConnected: false,
            }
            : null,
        );
      } else {
        await resetCallResources();
        setActiveCall(null);
        refreshCallHistory().catch(() => { });
      }

      toast({
        title: acceptSucceeded ? 'Join Failed' : 'Cannot Accept Call',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      acceptInFlightRef.current = false;
    }
  }, [joinAndConnectLiveKit, refreshCallHistory, resetCallResources, toast, user]);

  const retryJoinCall = useCallback(async () => {
    const currentCall = activeCallRef.current;
    if (!currentCall || !user || acceptInFlightRef.current) return;

    const callIdNum = currentCall.backendCallId ?? Number(currentCall.callId);
    if (!Number.isFinite(callIdNum) || callIdNum <= 0) return;

    const alreadyAccepted =
      Boolean(currentCall.isAccepted) || acceptedCallIdsRef.current.has(callIdNum);

    acceptInFlightRef.current = true;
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
      await joinAndConnectLiveKit(callIdNum, currentCall.callType, alreadyAccepted);
    } catch (err: unknown) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Unable to join the call room.';
      setMediaErrorMessage(msg);
      await livekitService.disconnect().catch(() => { });
      setActiveCall((prev) =>
        prev
          ? {
            ...prev,
            status: 'error',
            errorMessage: msg,
            statusMessage: 'Unable to connect to the media room.',
            isTransportConnected: false,
            isRoomConnected: false,
          }
          : null,
      );
      toast({
        title: 'Retry Failed',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      acceptInFlightRef.current = false;
    }
  }, [joinAndConnectLiveKit, toast, user]);

  const rejectIncomingCall = useCallback(async () => {
    const incoming = incomingCallRef.current;
    if (!incoming || !user) return;

    callRingtoneService.stop(incoming.callId);
    setIncomingCall(null);

    const callIdNum = incoming.backendCallId ?? Number(incoming.callId);
    if (Number.isFinite(callIdNum) && callIdNum > 0) {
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
        acceptedCallIdsRef.current.delete(callIdNum);
        await callApiService.leaveCall(callIdNum);
        await refreshCallHistory();
      }
    } catch (err: unknown) {
      console.error('Failed to leave call via API:', err);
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

    const callIdNum = currentCall.backendCallId ?? Number(currentCall.callId);
    logCallDiagnostic({
      callId: currentCall.backendCallId ?? currentCall.callId,
      side: currentCall.direction === 'incoming' ? 'receiver' : 'caller',
      event: 'Disconnect detected',
      prevState: currentCall.status,
      nextState: 'ended',
      detail: { terminationSource: 'manual:endCall' },
    });
    activeCallRef.current = null;
    setActiveCall(null);

    try {
      await resetCallResources();

      if (Number.isFinite(callIdNum) && callIdNum > 0) {
        acceptedCallIdsRef.current.delete(callIdNum);
        if (currentCall.status === 'error' && currentCall.isAccepted) {
          await callApiService.leaveCall(callIdNum);
        } else if (currentCall.status !== 'error') {
          await callApiService.endCall(callIdNum);
        }
        await refreshCallHistory();
      }
    } catch (err: unknown) {
      console.error('Failed to end call via API:', err);
    } finally {
      endInFlightRef.current = false;
    }
  }, [refreshCallHistory, resetCallResources]);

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
    try {
      await livekitService.setCameraEnabled(!roomSnapshot.isCameraOn);
      await refreshDevices();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to toggle camera.';
      setMediaErrorMessage(msg);
      toast({ title: 'Camera Error', description: msg, variant: 'destructive' });
    }
  }, [refreshDevices, roomSnapshot.isCameraOn, toast]);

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
      if (!result.active) {
        setScreenShareState('idle');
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
      const msg =
        err instanceof Error && err.message ? err.message : 'Screen sharing failed.';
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
