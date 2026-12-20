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

  (chat.participants || []).forEach((p) => {
    const pid = String(p.userId);
    if (pid === currentId) return;
    const matchedUser = availableUsers.find((u) => String(u.id) === pid);
    participants.push({
      userId: pid,
      name: matchedUser?.name || p.userName || `User ${pid}`,
      avatar: matchedUser?.profilePhoto,
      role: matchedUser?.role || p.userRole,
      isLocal: false,
      isMuted: false,
      isCameraOn: false,
      connectionState: direction === 'outgoing' ? 'invited' : 'ringing',
    });
  });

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
  const startCallInFlightRef = useRef(false);
  const acceptInFlightRef = useRef(false);
  const acceptedCallIdsRef = useRef<Set<number>>(new Set());
  const endInFlightRef = useRef(false);
  const screenShareInFlightRef = useRef(false);
  const terminalTimeoutRef = useRef<number | null>(null);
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
    return () => {
      callRingtoneService.stop();
      livekitService.disconnect().catch(() => {});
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
  const { elapsedSeconds, formattedDuration, resetTimer } = useCallTimer(isActuallyConnected);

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
    if (terminalTimeoutRef.current !== null) {
      window.clearTimeout(terminalTimeoutRef.current);
      terminalTimeoutRef.current = null;
    }
    callRingtoneService.stop();
    setScreenShareState('idle');
    setScreenShareInfo(null);
    setScreenShareError(null);
    setMediaErrorMessage(null);
    resetTimer();
    await livekitService.disconnect();
  }, [resetTimer]);

  // Subscribe to LiveKit room snapshots once on mount
  useEffect(() => {
    const unsubSnapshot = livekitService.subscribe((next) => {
      setRoomSnapshot(next);

      const currentCall = activeCallRef.current;
      if (!currentCall) return;

      // Clean up if LiveKit room was deleted or participant removed server-side
      if (
        next.connectionState === ConnectionState.Disconnected &&
        (next.disconnectReason === DisconnectReason.ROOM_DELETED ||
          next.disconnectReason === DisconnectReason.PARTICIPANT_REMOVED)
      ) {
        callRingtoneService.stop();
        setActiveCall(null);
        resetTimer();
        setScreenShareState('idle');
        setScreenShareInfo(null);
        setScreenShareError(null);
        refreshCallHistory().catch(() => {});
        return;
      }

      setActiveCall((prev) => {
        if (!prev) return prev;

        const remoteById = new Map(next.remoteParticipants.map((rp) => [rp.identity, rp]));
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
                : next.connectionState === ConnectionState.Reconnecting
                  ? 'reconnecting'
                  : 'connecting',
            };
          }

          const remoteMatch = remoteById.get(p.userId);
          if (remoteMatch) {
            return {
              ...p,
              name: remoteMatch.name || p.name,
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
          if (!knownIds.has(remoteMatch.identity)) {
            const matchedUser = availableUsersRef.current.find(
              (u) => String(u.id) === remoteMatch.identity,
            );
            updatedParticipants.push({
              userId: remoteMatch.identity,
              name: matchedUser?.name || remoteMatch.name || `User ${remoteMatch.identity}`,
              avatar: matchedUser?.profilePhoto,
              role: matchedUser?.role,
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

        // Strictly never mark connected until at least one remote participant is also connected
        const isPeerConnected = next.isRoomConnected && next.hasRemoteParticipants;
        const nextStatus = isPeerConnected
          ? 'connected'
          : next.connectionState === ConnectionState.Reconnecting
            ? 'reconnecting'
            : prev.status === 'requesting_media' || prev.status === 'ringing' || prev.status === 'connecting'
              ? prev.status
              : 'connecting';

        return {
          ...prev,
          participants: updatedParticipants,
          remoteScreenShare: next.remoteScreenShare,
          isRoomConnected: next.isRoomConnected,
          isTransportConnected: isPeerConnected,
          status: nextStatus,
          statusMessage: isPeerConnected ? undefined : prev.statusMessage,
          connectedAt:
            isPeerConnected && !prev.connectedAt ? new Date().toISOString() : prev.connectedAt,
        };
      });
    });

    const unsubScreenEnded = livekitService.subscribeScreenShareEnded(() => {
      setScreenShareState('stopped');
      setScreenShareInfo(null);
    });

    return () => {
      unsubSnapshot();
      unsubScreenEnded();
    };
  }, [refreshCallHistory, resetTimer]);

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
      resetCallResources().catch(() => {});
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

    refreshCallHistory().catch(() => {});
    connectSignalingWithLatestSession();

    const handleStorageChange = (event: StorageEvent) => {
      if (event.key === 'token' || event.key === 'company_slug' || event.key === 'user') {
        const updatedToken = localStorage.getItem('token');
        if (!updatedToken) {
          callSignalingService.disconnect();
        } else {
          connectSignalingWithLatestSession();
          refreshCallHistory().catch(() => {});
        }
      }
    };
    window.addEventListener('storage', handleStorageChange);

    const scheduleAutoCloseForCall = (callIdNum: number) => {
      if (terminalTimeoutRef.current !== null) {
        window.clearTimeout(terminalTimeoutRef.current);
      }
      terminalTimeoutRef.current = window.setTimeout(() => {
        terminalTimeoutRef.current = null;
        if (activeCallRef.current?.backendCallId === callIdNum) {
          acceptedCallIdsRef.current.delete(callIdNum);
          resetCallResources().catch(() => {});
          setActiveCall(null);
          refreshCallHistory().catch(() => {});
        }
      }, 1800);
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
            resetCallResources().catch(() => {});
            setActiveCall(null);
          }
        })
        .catch(() => {});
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
        const matchedUser = availableUsersRef.current.find(
          (u) => String(u.id) === callerIdStr,
        );
        const matchedParticipant = matchedChat?.participants?.find(
          (p) => String(p.userId) === callerIdStr,
        );
        const callerName =
          matchedUser?.name ||
          matchedParticipant?.userName ||
          (matchedChat?.type === 'individual' ? matchedChat.name : undefined) ||
          `User ${callerIdStr}`;
        const callerAvatar = matchedUser?.profilePhoto || undefined;

        // If already on another active/incoming call, keep it intact & let user decline new invite
        if (activeCallRef.current || incomingCallRef.current) {
          if (!busyDeclineIdsRef.current.has(payload.callId)) {
            busyDeclineIdsRef.current.add(payload.callId);
            toast({
              title: `Incoming ${payload.callType === 'video' ? 'Video' : 'Audio'} Call`,
              description: `${callerName} is calling while you are on another call.`,
              action: (
                <button
                  type="button"
                  onClick={() => {
                    callApiService.rejectCall(payload.callId).catch(() => {});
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

        const incoming: CallSession = {
          callId: callIdStr,
          backendCallId: payload.callId,
          roomName: payload.roomName,
          chatId: payload.chatId,
          chatName: matchedChat?.name || callerName,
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
        if (activeCallRef.current?.backendCallId !== payload.callId) return;
        setActiveCall((prev) => applyCallAcceptedEvent(prev, payload));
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
          refreshCallHistory().catch(() => {});
        }
        if (activeCallRef.current?.backendCallId === payload.callId) {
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
          refreshCallHistory().catch(() => {});
        }
        if (activeCallRef.current?.backendCallId === payload.callId) {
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
          refreshCallHistory().catch(() => {});
        }
        if (activeCallRef.current?.backendCallId === payload.callId) {
          acceptedCallIdsRef.current.delete(payload.callId);
          resetCallResources().catch(() => {});
          setActiveCall(null);
          refreshCallHistory().catch(() => {});
        }
      }
    });

    return () => {
      window.removeEventListener('storage', handleStorageChange);
      unsubReconnect();
      unsubEvents();
      callSignalingService.disconnect();
    };
  }, [currentAuthUserId, fetchAndSyncCallHistory, refreshCallHistory, resetCallResources, toast, user]);

  const startCall = useCallback(
    async (chat: Chat, callType: CallType) => {
      if (!user) return;
      if (activeCallRef.current || startCallInFlightRef.current) {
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

      const chatDisplayName =
        chat.type === 'group'
          ? chat.name || 'Group Call'
          : participants.find((p) => !p.isLocal)?.name || chat.name || 'Team Member';

      const pendingCallId = `pending-${Date.now()}`;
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
      setActiveCall(initialSession);

      let startedCallId: number | undefined;
      try {
        const tokenResp = await callApiService.startCall({
          chat_id: String(chat.id),
          call_type: callType,
          participant_ids: participantIds,
        });
        startedCallId = tokenResp.call_id;

        setActiveCall((prev) =>
          prev
            ? {
                ...prev,
                callId: String(tokenResp.call_id),
                backendCallId: tokenResp.call_id,
                roomName: tokenResp.room_name,
                livekitUrl: tokenResp.livekit_url,
                statusMessage: 'Connecting to LiveKit media room...',
              }
            : null,
        );

        await livekitService.connect(tokenResp.livekit_url, tokenResp.token, {
          callType,
          videoDeviceId: selectedVideoDeviceId || undefined,
        });
        await refreshDevices();

        const snap = livekitService.getSnapshot();
        const isPeerConnected = snap.isRoomConnected && snap.hasRemoteParticipants;

        setActiveCall((prev) =>
          prev
            ? {
                ...prev,
                callId: String(tokenResp.call_id),
                backendCallId: tokenResp.call_id,
                roomName: tokenResp.room_name,
                livekitUrl: tokenResp.livekit_url,
                isRoomConnected: snap.isRoomConnected,
                isTransportConnected: isPeerConnected,
                status: isPeerConnected ? 'connected' : 'ringing',
                statusMessage: isPeerConnected
                  ? undefined
                  : callSignalingService.getCapabilities().connected
                    ? 'Ringing...'
                    : 'Waiting for participant to join...',
              }
            : null,
        );
      } catch (err: unknown) {
        const msg =
          err instanceof Error && err.message
            ? err.message
            : 'Unable to start the call.';
        setMediaErrorMessage(msg);

        if (startedCallId !== undefined) {
          callApiService.endCall(startedCallId).catch(() => {});
        }
        await livekitService.disconnect();

        setActiveCall((prev) =>
          prev
            ? {
                ...prev,
                status: 'error',
                errorMessage: msg,
                isTransportConnected: false,
                isRoomConnected: false,
              }
            : null,
        );
        toast({
          title: 'Call Failed',
          description: msg,
          variant: 'destructive',
        });
        refreshCallHistory().catch(() => {});
      } finally {
        startCallInFlightRef.current = false;
      }
    },
    [refreshCallHistory, refreshDevices, selectedVideoDeviceId, toast, user],
  );

  const joinAndConnectLiveKit = useCallback(
    async (callIdNum: number, callType: CallType, alreadyAccepted: boolean) => {
      const tokenResp = alreadyAccepted
        ? await callApiService.joinCall(callIdNum)
        : await (async () => {
            await callApiService.acceptCall(callIdNum);
            acceptedCallIdsRef.current.add(callIdNum);
            setActiveCall((prev) =>
              prev && prev.backendCallId === callIdNum
                ? { ...prev, isAccepted: true }
                : prev,
            );
            return callApiService.joinCall(callIdNum);
          })();

      await livekitService.connect(tokenResp.livekit_url, tokenResp.token, {
        callType,
        videoDeviceId: selectedVideoDeviceId || undefined,
      });
      await refreshDevices();

      const snap = livekitService.getSnapshot();
      const isPeerConnected = snap.isRoomConnected && snap.hasRemoteParticipants;

      setActiveCall((prev) =>
        prev
          ? {
              ...prev,
              callId: String(tokenResp.call_id),
              backendCallId: tokenResp.call_id,
              roomName: tokenResp.room_name,
              livekitUrl: tokenResp.livekit_url,
              isAccepted: true,
              isRoomConnected: snap.isRoomConnected,
              isTransportConnected: isPeerConnected,
              status: isPeerConnected ? 'connected' : 'connecting',
              statusMessage: isPeerConnected ? undefined : 'Waiting for participant media...',
              errorMessage: undefined,
            }
          : null,
      );
    },
    [refreshDevices, selectedVideoDeviceId],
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
      await livekitService.disconnect().catch(() => {});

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
        refreshCallHistory().catch(() => {});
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
      await livekitService.disconnect().catch(() => {});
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
      refreshCallHistory().catch(() => {});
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
    try {
      await resetCallResources();
      setActiveCall(null);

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
    try {
      await resetCallResources();
      setActiveCall(null);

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
    livekitService.switchAudioOutputDevice(deviceId).catch(() => {});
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
      .catch(() => {})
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
