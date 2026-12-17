/* eslint-disable react-refresh/only-export-components */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Chat } from '@/types';
import { useAuth } from './AuthContext';
import { useChatSafe } from './ChatContext';
import { useToast } from '@/hooks/use-toast';
import { useCallMedia } from '@/hooks/calling/useCallMedia';
import { useScreenShare } from '@/hooks/calling/useScreenShare';
import { useCallTimer } from '@/hooks/calling/useCallTimer';
import { PeerMediaManager } from '@/services/calling/callMediaService';
import { callSignalingService } from '@/services/calling/callSignalingService';
import { callApiService } from '@/services/calling/callApi';
import { getChatNavigationUrl } from '@/utils/navigation';
import { showNativeDesktopNotification } from '@/utils/desktopNotifications';
import { callRingtoneService } from '@/services/calling/callRingtoneService';
import type {
  CallHistoryEntry,
  CallHistoryOutcome,
  CallParticipantInfo,
  CallSession,
  CallType,
  SignalingCapabilities,
  SignalingPayload,
} from '@/types/calling';

interface CallContextValue {
  activeCall: CallSession | null;
  incomingCall: CallSession | null;
  callHistory: CallHistoryEntry[];
  isPersistentHistorySupported: boolean;
  signalingStatus: SignalingCapabilities;
  localStream: MediaStream | null;
  isMuted: boolean;
  isCameraOn: boolean;
  mediaErrorMessage: string | null;
  videoInputs: ReturnType<typeof useCallMedia>['videoInputs'];
  audioOutputs: ReturnType<typeof useCallMedia>['audioOutputs'];
  selectedAudioOutputId: string;
  setSelectedAudioOutputId: (deviceId: string) => void;
  isAudioOutputSupported: boolean;
  formattedDuration: string;
  elapsedSeconds: number;
  screenShare: {
    startScreenShare: () => Promise<boolean>;
    stopScreenShare: (nextState?: 'stopped' | 'idle') => void;
    screenStream: MediaStream | null;
    screenShareState: ReturnType<typeof useScreenShare>['screenShareState'];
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
  rejectIncomingCall: (reason?: 'rejected' | 'busy') => void;
  endCall: () => void;
  toggleMute: () => void;
  toggleCamera: () => Promise<void>;
  switchCamera: () => Promise<void>;
  clearCallHistory: () => void;
}

const CallContext = createContext<CallContextValue | undefined>(undefined);

function buildCallParticipants(
  chat: Chat,
  currentUser: { id: string; name: string; profilePhoto?: string; role?: string },
  availableUsers: Array<{ id?: string | number; name?: string; profilePhoto?: string; role?: string }>,
  direction: 'outgoing' | 'incoming',
  callType: CallType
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
  const [signalingStatus, setSignalingStatus] = useState<SignalingCapabilities>(() =>
    callSignalingService.getCapabilities()
  );

  const activeCallRef = useRef<CallSession | null>(null);
  const incomingCallRef = useRef<CallSession | null>(null);
  const peerManagerRef = useRef<PeerMediaManager | null>(null);
  const userRef = useRef(user);
  const chatsRef = useRef(chatContext?.chats || []);
  const availableUsersRef = useRef(chatContext?.availableUsers || []);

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
    return () => {
      callRingtoneService.stop();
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

  const {
    localStream,
    isMuted,
    isCameraOn,
    mediaError,
    videoInputs,
    audioOutputs,
    selectedAudioOutputId,
    setSelectedAudioOutputId,
    isAudioOutputSupported,
    startMedia,
    stopAllMedia,
    toggleMute: toggleMediaMute,
    toggleCamera: toggleMediaCamera,
    switchCamera: switchMediaCamera,
  } = useCallMedia();

  const localStreamRef = useRef<MediaStream | null>(localStream);
  const isCameraOnRef = useRef<boolean>(isCameraOn);

  useEffect(() => {
    localStreamRef.current = localStream;
  }, [localStream]);

  useEffect(() => {
    isCameraOnRef.current = isCameraOn;
  }, [isCameraOn]);

  const isActuallyConnected = Boolean(
    activeCall && activeCall.status === 'connected' && activeCall.isTransportConnected
  );
  const { elapsedSeconds, formattedDuration, resetTimer } = useCallTimer(isActuallyConnected);
  const elapsedSecondsRef = useRef<number>(elapsedSeconds);

  useEffect(() => {
    elapsedSecondsRef.current = elapsedSeconds;
  }, [elapsedSeconds]);

  const handleScreenShareStarted = useCallback(async (stream: MediaStream) => {
    const videoTrack = stream.getVideoTracks()[0] || null;
    await peerManagerRef.current?.replaceVideoTrack(videoTrack);

    const currentCall = activeCallRef.current;
    const currentUser = userRef.current;
    if (currentCall && currentUser) {
      callSignalingService.send({
        event: 'call:screen-share',
        callId: currentCall.callId,
        userId: String(currentUser.id),
        active: true,
      });
      setActiveCall((prev) =>
        prev
          ? {
              ...prev,
              participants: prev.participants.map((p) =>
                p.isLocal ? { ...p, isScreenSharing: true } : p
              ),
            }
          : null
      );
    }
  }, []);

  const handleScreenShareStopped = useCallback(async () => {
    const currentStream = localStreamRef.current;
    const cameraTrack =
      isCameraOnRef.current && currentStream
        ? currentStream.getVideoTracks()[0] || null
        : null;
    await peerManagerRef.current?.replaceVideoTrack(cameraTrack);

    const currentCall = activeCallRef.current;
    const currentUser = userRef.current;
    if (currentCall && currentUser) {
      callSignalingService.send({
        event: 'call:screen-share',
        callId: currentCall.callId,
        userId: String(currentUser.id),
        active: false,
      });
      setActiveCall((prev) =>
        prev
          ? {
              ...prev,
              participants: prev.participants.map((p) =>
                p.isLocal ? { ...p, isScreenSharing: false } : p
              ),
            }
          : null
      );
    }
  }, []);

  const {
    startScreenShare,
    stopScreenShare,
    screenStream,
    screenShareState,
    isScreenSharing,
    isScreenShareSupported,
    hasSystemAudio,
    displaySurface,
    screenShareInfo,
    screenShareError,
    presenterName,
  } = useScreenShare({
    presenterName: user?.name ? `${user.name} (You)` : 'You',
    onScreenShareStarted: handleScreenShareStarted,
    onScreenShareStopped: handleScreenShareStopped,
  });

  const appendHistory = useCallback((call: CallSession, outcome: CallHistoryOutcome, duration: number) => {
    const peer = call.participants.find((p) => !p.isLocal);
    const entry: CallHistoryEntry = {
      id: `${call.callId}-${Date.now()}`,
      chatId: call.chatId,
      chatName: call.chatName,
      callType: call.callType,
      callMode: call.callMode,
      direction: call.direction,
      outcome,
      participantCount: call.participants.length,
      durationSeconds: duration,
      startedAt: call.startedAt,
      endedAt: new Date().toISOString(),
      peerUserId: peer?.userId,
      peerAvatar: peer?.avatar,
      note: call.statusMessage || call.errorMessage,
    };
    setCallHistory((prev) => [entry, ...prev].slice(0, 100));
  }, []);

  const cleanupMediaAndPeers = useCallback(() => {
    callRingtoneService.stop();
    stopScreenShare('idle');
    stopAllMedia();
    peerManagerRef.current?.closeAll();
    peerManagerRef.current = null;
    resetTimer();
  }, [resetTimer, stopAllMedia, stopScreenShare]);

  const initPeerManager = useCallback((callId: string, currentUserId: string) => {
    peerManagerRef.current?.closeAll();
    peerManagerRef.current = new PeerMediaManager({
      onIceCandidate: (peerUserId, candidate) => {
        callSignalingService.send({
          event: 'call:ice-candidate',
          callId,
          fromUserId: currentUserId,
          toUserId: peerUserId,
          candidate,
        });
      },
      onRemoteTrack: (peerUserId, stream) => {
        setActiveCall((prev) => {
          if (!prev || prev.callId !== callId) return prev;
          return {
            ...prev,
            participants: prev.participants.map((p) =>
              p.userId === peerUserId
                ? { ...p, stream, isCameraOn: stream.getVideoTracks().some((t) => t.enabled) }
                : p
            ),
          };
        });
      },
      onConnectionStateChange: (peerUserId, state) => {
        setActiveCall((prev) => {
          if (!prev || prev.callId !== callId) return prev;
          const mappedState: CallParticipantInfo['connectionState'] =
            state === 'connected'
              ? 'connected'
              : state === 'connecting' || state === 'new'
                ? 'connecting'
                : state === 'disconnected'
                  ? 'reconnecting'
                  : 'left';

          const participants = prev.participants.map((p) =>
            p.userId === peerUserId ? { ...p, connectionState: mappedState } : p
          );
          const anyConnected = participants.some((p) => !p.isLocal && p.connectionState === 'connected');
          const anyReconnecting = participants.some((p) => !p.isLocal && p.connectionState === 'reconnecting');

          return {
            ...prev,
            participants,
            isTransportConnected: anyConnected,
            status: anyConnected
              ? 'connected'
              : anyReconnecting
                ? 'reconnecting'
                : prev.status,
            connectedAt: anyConnected && !prev.connectedAt ? new Date().toISOString() : prev.connectedAt,
          };
        });
      },
    });
    return peerManagerRef.current;
  }, []);

  // Keep local stream + mute/camera flags reflected on the local participant card
  useEffect(() => {
    setActiveCall((prev) => {
      if (!prev) return prev;
      const localParticipant = prev.participants.find((p) => p.isLocal);
      if (
        localParticipant &&
        localParticipant.stream === localStream &&
        localParticipant.isMuted === isMuted &&
        localParticipant.isCameraOn === isCameraOn &&
        localParticipant.isScreenSharing === isScreenSharing
      ) {
        return prev;
      }
      return {
        ...prev,
        participants: prev.participants.map((p) =>
          p.isLocal
            ? {
                ...p,
                stream: localStream,
                isMuted,
                isCameraOn,
                isScreenSharing,
              }
            : p
        ),
      };
    });
  }, [localStream, isMuted, isCameraOn, isScreenSharing]);

  // Subscribe to signaling transport capabilities once on mount
  useEffect(() => {
    return callSignalingService.subscribeStatus((next) => {
      setSignalingStatus((prev) =>
        prev.configured === next.configured &&
        prev.connected === next.connected &&
        prev.reason === next.reason
          ? prev
          : next
      );
    });
  }, []);

  const currentAuthUserId = user?.id ? String(user.id) : null;

  // Connect signaling adapter when logged in & clean up on logout
  useEffect(() => {
    if (!currentAuthUserId) {
      cleanupMediaAndPeers();
      setActiveCall((prev) => (prev === null ? prev : null));
      setIncomingCall((prev) => (prev === null ? prev : null));
      callSignalingService.disconnect();
      return;
    }

    callSignalingService.connect(currentAuthUserId);

    const unsubEvents = callSignalingService.subscribe(async (payload: SignalingPayload) => {
      const activeUser = userRef.current;
      const currentUserId = activeUser?.id ? String(activeUser.id) : currentAuthUserId;

      if (payload.event === 'call:invite') {
        if (payload.callerId === currentUserId || !activeUser) return;

        // Deduplicate repeated invite events for the exact same callId
        if (
          incomingCallRef.current?.callId === payload.callId ||
          activeCallRef.current?.callId === payload.callId
        ) {
          return;
        }

        // If already in another call, automatically report busy
        if (activeCallRef.current || incomingCallRef.current) {
          callSignalingService.send({
            event: 'call:reject',
            callId: payload.callId,
            chatId: payload.chatId,
            userId: currentUserId,
            reason: 'busy',
          });
          return;
        }

        const matchedChat = chatsRef.current.find((c) => String(c.id) === String(payload.chatId));
        const participants: CallParticipantInfo[] = matchedChat
          ? buildCallParticipants(matchedChat, activeUser, availableUsersRef.current, 'incoming', payload.callType)
          : [
              {
                userId: currentUserId,
                name: activeUser.name || 'You',
                avatar: activeUser.profilePhoto,
                isLocal: true,
                connectionState: 'ringing',
              },
              {
                userId: payload.callerId,
                name: payload.callerName,
                avatar: payload.callerAvatar,
                isLocal: false,
                connectionState: 'ringing',
              },
            ];

        const incoming: CallSession = {
          callId: payload.callId,
          chatId: payload.chatId,
          chatName: matchedChat?.name || payload.callerName,
          callType: payload.callType,
          callMode: payload.callMode,
          direction: 'incoming',
          status: 'ringing',
          callerId: payload.callerId,
          callerName: payload.callerName,
          callerAvatar: payload.callerAvatar,
          startedAt: new Date().toISOString(),
          participants,
          isTransportConnected: false,
        };

        setIncomingCall(incoming);
        callRingtoneService.start(incoming.callId);

        const { url, state } = getChatNavigationUrl(activeUser.role, payload.chatId, payload.callerId);
        showNativeDesktopNotification({
          title: `Incoming ${payload.callType === 'video' ? 'Video' : 'Audio'} Call`,
          body: `${payload.callerName} is calling${payload.callMode === 'group' ? ' (Group Call)' : ''}...`,
          tag: `staffly-call-${payload.callId}`,
          url,
          state,
          type: 'chat',
        });
        return;
      }

      const currentCall = activeCallRef.current;
      if (!currentCall || currentCall.callId !== payload.callId) {
        if (
          (payload.event === 'call:end' || payload.event === 'call:reject') &&
          incomingCallRef.current?.callId === payload.callId
        ) {
          const missed = incomingCallRef.current;
          callRingtoneService.stop(payload.callId);
          setIncomingCall(null);
          appendHistory(missed, 'missed', 0);
        }
        return;
      }

      const latestLocalStream = localStreamRef.current;

      if (payload.event === 'call:accept') {
        const pc = peerManagerRef.current?.getOrCreatePeer(payload.userId, latestLocalStream);
        if (pc) {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          callSignalingService.send({
            event: 'call:offer',
            callId: currentCall.callId,
            fromUserId: currentUserId,
            toUserId: payload.userId,
            sdp: offer,
          });
        }
        setActiveCall((prev) => (prev ? { ...prev, status: 'connecting' } : null));
      } else if (payload.event === 'call:offer' && payload.toUserId === currentUserId) {
        const pc = peerManagerRef.current?.getOrCreatePeer(payload.fromUserId, latestLocalStream);
        if (pc) {
          await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          callSignalingService.send({
            event: 'call:answer',
            callId: currentCall.callId,
            fromUserId: currentUserId,
            toUserId: payload.fromUserId,
            sdp: answer,
          });
        }
      } else if (payload.event === 'call:answer' && payload.toUserId === currentUserId) {
        const pc = peerManagerRef.current?.getOrCreatePeer(payload.fromUserId, latestLocalStream);
        if (pc) {
          await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        }
      } else if (payload.event === 'call:ice-candidate' && payload.toUserId === currentUserId) {
        const pc = peerManagerRef.current?.getOrCreatePeer(payload.fromUserId, latestLocalStream);
        if (pc) {
          await pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
        }
      } else if (payload.event === 'call:reject') {
        const isBusy = payload.reason === 'busy';
        setActiveCall((prev) =>
          prev
            ? {
                ...prev,
                status: isBusy ? 'busy' : 'rejected',
                statusMessage: isBusy ? 'User is currently on another call.' : 'Call was declined.',
                isTransportConnected: false,
              }
            : null
        );
        appendHistory(currentCall, isBusy ? 'busy' : 'rejected', 0);
        window.setTimeout(() => {
          if (activeCallRef.current?.callId === currentCall.callId) {
            cleanupMediaAndPeers();
            setActiveCall(null);
          }
        }, 1800);
      } else if (payload.event === 'call:end') {
        appendHistory(
          currentCall,
          currentCall.isTransportConnected ? 'completed' : 'cancelled',
          elapsedSecondsRef.current
        );
        cleanupMediaAndPeers();
        setActiveCall(null);
      } else if (payload.event === 'call:screen-share') {
        setActiveCall((prev) =>
          prev
            ? {
                ...prev,
                participants: prev.participants.map((p) =>
                  p.userId === payload.userId ? { ...p, isScreenSharing: payload.active } : p
                ),
              }
            : null
        );
      } else if (payload.event === 'call:media-state') {
        setActiveCall((prev) =>
          prev
            ? {
                ...prev,
                participants: prev.participants.map((p) =>
                  p.userId === payload.userId
                    ? { ...p, isMuted: payload.isMuted, isCameraOn: payload.isCameraOn }
                    : p
                ),
              }
            : null
        );
      }
    });

    return () => {
      unsubEvents();
      callSignalingService.disconnect();
    };
  }, [appendHistory, cleanupMediaAndPeers, currentAuthUserId]);

  const startCall = useCallback(
    async (chat: Chat, callType: CallType) => {
      if (!user) return;
      if (activeCallRef.current) {
        toast({
          title: 'Call Already Active',
          description: 'Please end your current call before starting a new one.',
          variant: 'destructive',
        });
        return;
      }

      const callId = `call-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const currentUserId = String(user.id);
      const participants = buildCallParticipants(
        chat,
        user,
        availableUsersRef.current,
        'outgoing',
        callType
      );
      const targetUserIds = participants.filter((p) => !p.isLocal).map((p) => p.userId);
      const chatDisplayName =
        chat.type === 'group'
          ? chat.name || 'Group Call'
          : participants.find((p) => !p.isLocal)?.name || chat.name || 'Team Member';

      const initialSession: CallSession = {
        callId,
        chatId: String(chat.id),
        chatName: chatDisplayName,
        callType,
        callMode: chat.type,
        direction: 'outgoing',
        status: 'requesting_media',
        callerId: currentUserId,
        callerName: user.name || 'You',
        callerAvatar: user.profilePhoto,
        startedAt: new Date().toISOString(),
        participants,
        isTransportConnected: false,
      };
      setActiveCall(initialSession);

      const { stream, error } = await startMedia(callType);
      if (!stream || error) {
        const errored: CallSession = {
          ...initialSession,
          status: 'error',
          errorMessage: error?.message || 'Unable to access microphone or camera.',
        };
        setActiveCall(errored);
        appendHistory(errored, 'failed', 0);
        toast({
          title: 'Media Permission Required',
          description: errored.errorMessage,
          variant: 'destructive',
        });
        return;
      }

      initPeerManager(callId, currentUserId);
      const inviteResult = callSignalingService.send({
        event: 'call:invite',
        callId,
        chatId: String(chat.id),
        callType,
        callMode: chat.type,
        callerId: currentUserId,
        callerName: user.name || 'Staffly User',
        callerAvatar: user.profilePhoto,
        targetUserIds,
      });

      if (inviteResult.sent) {
        setActiveCall((prev) =>
          prev
            ? {
                ...prev,
                status: 'ringing',
                statusMessage: 'Ringing...',
                participants: prev.participants.map((p) =>
                  p.isLocal ? { ...p, stream } : { ...p, connectionState: 'ringing' }
                ),
              }
            : null
        );
      } else {
        // Honest fallback when backend WebRTC signaling is not connected:
        // Never report 'connected'; open local media/presentation stage clearly labeled unavailable for remote peer.
        setActiveCall((prev) =>
          prev
            ? {
                ...prev,
                status: 'initiating',
                statusMessage:
                  inviteResult.reason ||
                  'Backend signaling service is not connected. Local preview and screen sharing are ready; remote participant audio/video requires backend WebRTC signaling.',
                isTransportConnected: false,
                participants: prev.participants.map((p) => (p.isLocal ? { ...p, stream } : p)),
              }
            : null
        );
      }
    },
    [appendHistory, initPeerManager, startMedia, toast, user]
  );

  const acceptIncomingCall = useCallback(async () => {
    const incoming = incomingCallRef.current;
    if (!incoming || !user) return;

    // Stop incoming ringtone immediately when the user clicks Accept
    callRingtoneService.stop(incoming.callId);

    const { stream, error } = await startMedia(incoming.callType);
    if (!stream || error) {
      toast({
        title: 'Cannot Join Call',
        description: error?.message || 'Microphone/camera access was denied.',
        variant: 'destructive',
      });
      return;
    }

    const currentUserId = String(user.id);
    initPeerManager(incoming.callId, currentUserId);
    setIncomingCall(null);
    setActiveCall({
      ...incoming,
      status: 'connecting',
      statusMessage: 'Establishing media connection...',
      participants: incoming.participants.map((p) => (p.isLocal ? { ...p, stream } : p)),
    });

    callSignalingService.send({
      event: 'call:accept',
      callId: incoming.callId,
      chatId: incoming.chatId,
      userId: currentUserId,
    });
  }, [initPeerManager, startMedia, toast, user]);

  const rejectIncomingCall = useCallback(
    (reason: 'rejected' | 'busy' = 'rejected') => {
      const incoming = incomingCallRef.current;
      if (!incoming || !user) return;

      callRingtoneService.stop(incoming.callId);

      callSignalingService.send({
        event: 'call:reject',
        callId: incoming.callId,
        chatId: incoming.chatId,
        userId: String(user.id),
        reason,
      });
      appendHistory(incoming, reason === 'busy' ? 'busy' : 'rejected', 0);
      setIncomingCall(null);
    },
    [appendHistory, user]
  );

  const endCall = useCallback(() => {
    const currentCall = activeCallRef.current;
    if (!currentCall) {
      cleanupMediaAndPeers();
      return;
    }

    if (user && callSignalingService.getCapabilities().connected) {
      callSignalingService.send({
        event: 'call:end',
        callId: currentCall.callId,
        chatId: currentCall.chatId,
        userId: String(user.id),
      });
    }

    const outcome: CallHistoryOutcome =
      currentCall.status === 'error'
        ? 'failed'
        : currentCall.isTransportConnected
          ? 'completed'
          : !signalingStatus.connected
            ? 'unavailable'
            : 'cancelled';

    appendHistory(currentCall, outcome, elapsedSeconds);
    cleanupMediaAndPeers();
    setActiveCall(null);
  }, [appendHistory, cleanupMediaAndPeers, elapsedSeconds, signalingStatus.connected, user]);

  const handleToggleMute = useCallback(() => {
    const nextMuted = toggleMediaMute();
    if (activeCallRef.current && user) {
      callSignalingService.send({
        event: 'call:media-state',
        callId: activeCallRef.current.callId,
        userId: String(user.id),
        isMuted: nextMuted,
        isCameraOn,
      });
    }
  }, [isCameraOn, toggleMediaMute, user]);

  const handleToggleCamera = useCallback(async () => {
    const nextCamOn = await toggleMediaCamera();
    if (!isScreenSharing) {
      const camTrack = nextCamOn && localStream ? localStream.getVideoTracks()[0] || null : null;
      await peerManagerRef.current?.replaceVideoTrack(camTrack);
    }
    if (activeCallRef.current && user) {
      callSignalingService.send({
        event: 'call:media-state',
        callId: activeCallRef.current.callId,
        userId: String(user.id),
        isMuted,
        isCameraOn: nextCamOn,
      });
    }
  }, [isMuted, isScreenSharing, localStream, toggleMediaCamera, user]);

  const handleSwitchCamera = useCallback(async () => {
    const newTrack = await switchMediaCamera();
    if (newTrack && !isScreenSharing) {
      await peerManagerRef.current?.replaceVideoTrack(newTrack);
    }
  }, [isScreenSharing, switchMediaCamera]);

  const clearCallHistory = useCallback(() => {
    setCallHistory([]);
  }, []);

  const screenShareContextValue = useMemo(
    () => ({
      startScreenShare,
      stopScreenShare,
      screenStream,
      screenShareState,
      isScreenSharing,
      isScreenShareSupported,
      hasSystemAudio,
      displaySurface,
      screenShareInfo,
      screenShareError,
      presenterName,
    }),
    [
      displaySurface,
      hasSystemAudio,
      isScreenShareSupported,
      isScreenSharing,
      presenterName,
      screenShareError,
      screenShareInfo,
      screenShareState,
      screenStream,
      startScreenShare,
      stopScreenShare,
    ]
  );

  const contextValue = useMemo<CallContextValue>(
    () => ({
      activeCall,
      incomingCall,
      callHistory,
      isPersistentHistorySupported: callApiService.isPersistentHistorySupported,
      signalingStatus,
      localStream,
      isMuted,
      isCameraOn,
      mediaErrorMessage: mediaError?.message || null,
      videoInputs,
      audioOutputs,
      selectedAudioOutputId,
      setSelectedAudioOutputId,
      isAudioOutputSupported,
      formattedDuration,
      elapsedSeconds,
      screenShare: screenShareContextValue,
      startCall,
      acceptIncomingCall,
      rejectIncomingCall,
      endCall,
      toggleMute: handleToggleMute,
      toggleCamera: handleToggleCamera,
      switchCamera: handleSwitchCamera,
      clearCallHistory,
    }),
    [
      activeCall,
      incomingCall,
      callHistory,
      signalingStatus,
      localStream,
      isMuted,
      isCameraOn,
      mediaError?.message,
      videoInputs,
      audioOutputs,
      selectedAudioOutputId,
      setSelectedAudioOutputId,
      isAudioOutputSupported,
      formattedDuration,
      elapsedSeconds,
      screenShareContextValue,
      startCall,
      acceptIncomingCall,
      rejectIncomingCall,
      endCall,
      handleToggleMute,
      handleToggleCamera,
      handleSwitchCamera,
      clearCallHistory,
    ]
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
