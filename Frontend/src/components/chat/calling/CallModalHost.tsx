import React, { useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useCall } from '@/contexts/CallContext';
import { useAuth } from '@/contexts/AuthContext';
import { canEndCallForEveryone } from '@/utils/callPermissions';
import { isCallPresentationMinimizable } from '@/services/calling/callPresentationController';
import {
  buildMutedVideoOnlyStream,
  extractPrimaryVideoTrack,
  resolveFloatingPreviewSelection,
} from '@/services/calling/floatingCallPreview';
import { IncomingCallModal } from './IncomingCallModal';
import { OutgoingCallModal } from './OutgoingCallModal';
import { AudioCallScreen } from './AudioCallScreen';
import { VideoCallScreen } from './VideoCallScreen';
import { GroupCallScreen } from './GroupCallScreen';
import { FloatingCallWindow } from './FloatingCallWindow';
import { DocumentCallPiP } from './DocumentCallPiP';

export const CallModalHost: React.FC = () => {
  const { user } = useAuth();
  const {
    activeCall,
    incomingCall,
    localStream,
    isMuted,
    isSpeakerMuted,
    callPresentationMode,
    isPiPOpening,
    pipCapability,
    documentPiPWindow,
    isCameraOn,
    mediaErrorMessage,
    audioInputs,
    selectedAudioInputId,
    setSelectedAudioInputId,
    videoInputs,
    audioOutputs,
    selectedAudioOutputId,
    setSelectedAudioOutputId,
    isAudioOutputSupported,
    isEndingCall,
    isAcceptingCall,
    isRejectingCall,
    isRetryingJoin,
    formattedDuration,
    screenShare,
    acceptIncomingCall,
    retryJoinCall,
    rejectIncomingCall,
    leaveCall,
    endCall,
    toggleMute,
    toggleSpeakerMute,
    minimizeCall,
    restoreCall,
    openPictureInPicture,
    restoreCallFromPictureInPicture,
    registerNativePiPVideoElement,
    toggleCamera,
    switchCamera,
  } = useCall();

  const mediaOwnerRef = useRef<HTMLDivElement | null>(null);
  const nativePiPVideoRef = useRef<HTMLVideoElement | null>(null);
  const canMinimizeActiveCall = isCallPresentationMinimizable(activeCall);
  const isMinimized = canMinimizeActiveCall && callPresentationMode === 'minimized';
  const isDocumentPiP =
    canMinimizeActiveCall &&
    callPresentationMode === 'document_pip' &&
    Boolean(documentPiPWindow && !documentPiPWindow.closed);
  const isVideoPiP = canMinimizeActiveCall && callPresentationMode === 'video_pip';
  const isHiddenInApp = isMinimized || isDocumentPiP || isVideoPiP;
  const canPopOut =
    canMinimizeActiveCall && pipCapability.preferredStrategy !== 'floating_fallback';

  // Keep a single stable permanently-muted video-only element for Native Video PiP fallback
  const nativePiPSelection = useMemo(() => {
    if (!activeCall || !canMinimizeActiveCall) return null;
    return resolveFloatingPreviewSelection(activeCall, {
      isLocalScreenSharing: screenShare.isScreenSharing,
    });
  }, [activeCall, canMinimizeActiveCall, screenShare.isScreenSharing]);

  const nativePiPTrackId = extractPrimaryVideoTrack(nativePiPSelection?.sourceStream)?.id ?? null;
  const nativePiPVideoOnlyStream = useMemo(() => {
    if (!nativePiPSelection?.sourceStream || nativePiPSelection.mode === 'fallback') {
      return null;
    }
    return buildMutedVideoOnlyStream(nativePiPSelection.sourceStream);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nativePiPSelection?.sourceStream, nativePiPSelection?.mode, nativePiPTrackId]);

  // Register the single stable native PiP video element once on mount so active-speaker
  // track replacements never detach the leavepictureinpicture listener mid-session.
  useEffect(() => {
    const el = nativePiPVideoRef.current;
    registerNativePiPVideoElement(el);
    return () => {
      registerNativePiPVideoElement(null);
    };
  }, [registerNativePiPVideoElement]);

  useEffect(() => {
    const el = nativePiPVideoRef.current;
    if (!el) return;
    el.defaultMuted = true;
    el.muted = true;
    if (nativePiPVideoOnlyStream) {
      if (el.srcObject !== nativePiPVideoOnlyStream) {
        el.srcObject = nativePiPVideoOnlyStream;
      }
      void el.play?.()?.catch?.(() => {
        // Autoplay failure is handled safely when user initiates native PiP
      });
    } else if (el.srcObject) {
      el.srcObject = null;
    }
  }, [nativePiPVideoOnlyStream]);

  useEffect(() => {
    const el = mediaOwnerRef.current;
    if (!el) return;
    if (isHiddenInApp) {
      el.setAttribute('inert', '');
      el.setAttribute('aria-hidden', 'true');
    } else {
      el.removeAttribute('inert');
      el.removeAttribute('aria-hidden');
    }
  }, [isHiddenInApp]);

  const isTerminalActiveCall = Boolean(
    activeCall && ['error', 'ended', 'rejected', 'missed'].includes(activeCall.status),
  );

  if (incomingCall && (!activeCall || isTerminalActiveCall)) {
    const incomingNode = (
      <IncomingCallModal
        call={incomingCall}
        isProcessing={isAcceptingCall || isRejectingCall}
        processingAction={isRejectingCall ? 'reject' : isAcceptingCall ? 'accept' : null}
        onAccept={() => {
          void acceptIncomingCall();
        }}
        onReject={() => {
          void rejectIncomingCall();
        }}
      />
    );
    return typeof document !== 'undefined' ? createPortal(incomingNode, document.body) : incomingNode;
  }

  if (!activeCall) {
    return null;
  }

  const canEndGroupForEveryone = canEndCallForEveryone(activeCall, user?.id);

  // Dedicated outgoing / terminal feedback screen before entering the live/preview call stage
  if (
    activeCall.status === 'requesting_media' ||
    activeCall.status === 'ringing' ||
    activeCall.status === 'rejected' ||
    activeCall.status === 'busy' ||
    activeCall.status === 'missed' ||
    activeCall.status === 'error'
  ) {
    const outgoingNode = (
      <OutgoingCallModal
        call={activeCall}
        localStream={localStream}
        onEndCall={endCall}
        isEndingCall={isEndingCall}
        isRetrying={isRetryingJoin}
        onRetryJoin={activeCall.isAccepted ? () => { void retryJoinCall(); } : undefined}
      />
    );
    return typeof document !== 'undefined' ? createPortal(outgoingNode, document.body) : outgoingNode;
  }

  const handleMinimize = () => {
    minimizeCall({ expectedCallId: activeCall.callId });
  };

  const handleRestore = () => {
    restoreCall({ expectedCallId: activeCall.callId });
  };

  const handlePopOut = () => {
    void openPictureInPicture();
  };

  let activeScreen: React.ReactNode;

  if (activeCall.callMode === 'group' && activeCall.callType === 'video') {
    activeScreen = (
      <GroupCallScreen
        call={activeCall}
        isMuted={isMuted}
        isSpeakerMuted={isSpeakerMuted}
        isCameraOn={isCameraOn}
        formattedDuration={formattedDuration}
        canSwitchCamera={videoInputs.length > 1}
        audioInputs={audioInputs}
        selectedAudioInputId={selectedAudioInputId}
        audioOutputs={audioOutputs}
        selectedAudioOutputId={selectedAudioOutputId}
        isAudioOutputSupported={isAudioOutputSupported}
        isEndingCall={isEndingCall}
        mediaErrorMessage={mediaErrorMessage}
        screenShare={screenShare}
        onToggleMute={toggleMute}
        onToggleSpeakerMute={toggleSpeakerMute}
        onToggleCamera={() => {
          toggleCamera();
        }}
        onSwitchCamera={() => {
          switchCamera();
        }}
        onSelectAudioInput={setSelectedAudioInputId}
        onSelectAudioOutput={setSelectedAudioOutputId}
        onLeaveCall={() => {
          void leaveCall();
        }}
        onEndCall={canEndGroupForEveryone ? endCall : undefined}
        onMinimize={handleMinimize}
        onPopOut={handlePopOut}
        isPiPOpening={isPiPOpening}
        canPopOut={canPopOut}
        canEndForEveryone={canEndGroupForEveryone}
      />
    );
  } else if (activeCall.callType === 'video') {
    activeScreen = (
      <VideoCallScreen
        call={activeCall}
        isMuted={isMuted}
        isSpeakerMuted={isSpeakerMuted}
        isCameraOn={isCameraOn}
        formattedDuration={formattedDuration}
        canSwitchCamera={videoInputs.length > 1}
        audioInputs={audioInputs}
        selectedAudioInputId={selectedAudioInputId}
        audioOutputs={audioOutputs}
        selectedAudioOutputId={selectedAudioOutputId}
        isAudioOutputSupported={isAudioOutputSupported}
        isEndingCall={isEndingCall}
        mediaErrorMessage={mediaErrorMessage}
        screenShare={screenShare}
        onToggleMute={toggleMute}
        onToggleSpeakerMute={toggleSpeakerMute}
        onToggleCamera={() => {
          toggleCamera();
        }}
        onSwitchCamera={() => {
          switchCamera();
        }}
        onSelectAudioInput={setSelectedAudioInputId}
        onSelectAudioOutput={setSelectedAudioOutputId}
        onMinimize={handleMinimize}
        onPopOut={handlePopOut}
        isPiPOpening={isPiPOpening}
        canPopOut={canPopOut}
        onEndCall={onEndCallOrClose(endCall)}
      />
    );
  } else {
    activeScreen = (
      <AudioCallScreen
        call={activeCall}
        isMuted={isMuted}
        isSpeakerMuted={isSpeakerMuted}
        formattedDuration={formattedDuration}
        audioInputs={audioInputs}
        selectedAudioInputId={selectedAudioInputId}
        audioOutputs={audioOutputs}
        selectedAudioOutputId={selectedAudioOutputId}
        isAudioOutputSupported={isAudioOutputSupported}
        isEndingCall={isEndingCall}
        onToggleMute={toggleMute}
        onToggleSpeakerMute={toggleSpeakerMute}
        onSelectAudioInput={setSelectedAudioInputId}
        onSelectAudioOutput={setSelectedAudioOutputId}
        onLeaveCall={activeCall.callMode === 'group' ? () => { void leaveCall(); } : undefined}
        onEndCall={activeCall.callMode === 'group' && !canEndGroupForEveryone ? undefined : endCall}
        onMinimize={handleMinimize}
        onPopOut={handlePopOut}
        isPiPOpening={isPiPOpening}
        canPopOut={canPopOut}
        canEndForEveryone={canEndGroupForEveryone}
      />
    );
  }

  // Keep the active call screen mounted once so remote mic audio, screen-share
  // audio, and LiveKit track attachments survive minimize/PiP/restore with zero
  // duplicate audio sinks. When minimized or popped out, move the owner off-screen
  // with zero size, inert, aria-hidden, and pointer-events-none so the underlying
  // app remains fully interactive with no modal backdrop or focus trap.
  const hostContent = (
    <>
      <div
        ref={mediaOwnerRef}
        data-call-presentation={callPresentationMode}
        className={
          isHiddenInApp
            ? 'fixed -left-[9999px] top-0 w-0 h-0 opacity-0 pointer-events-none overflow-hidden'
            : undefined
        }
      >
        {activeScreen}
      </div>

      {/* Permanently muted video-only host element for Native Video PiP fallback */}
      <video
        ref={nativePiPVideoRef}
        autoPlay
        playsInline
        muted
        aria-hidden="true"
        tabIndex={-1}
        className="fixed -left-[9999px] top-0 w-px h-px opacity-0 pointer-events-none"
      />

      {isMinimized && (
        <FloatingCallWindow
          call={activeCall}
          formattedDuration={formattedDuration}
          isMuted={isMuted}
          isSpeakerMuted={isSpeakerMuted}
          isCameraOn={isCameraOn}
          isLocalScreenSharing={screenShare.isScreenSharing}
          isEndingCall={isEndingCall}
          canEndForEveryone={canEndGroupForEveryone}
          onRestore={handleRestore}
          onPopOut={handlePopOut}
          isPiPOpening={isPiPOpening}
          canPopOut={canPopOut}
          onToggleMute={() => {
            void toggleMute();
          }}
          onToggleSpeakerMute={toggleSpeakerMute}
          onToggleCamera={
            activeCall.callType === 'video'
              ? () => {
                  void toggleCamera();
                }
              : undefined
          }
          onLeaveCall={
            activeCall.callMode === 'group'
              ? () => {
                  void leaveCall();
                }
              : undefined
          }
          onEndCall={
            activeCall.callMode === 'group' && !canEndGroupForEveryone
              ? undefined
              : () => {
                  void endCall();
                }
          }
        />
      )}

      {isDocumentPiP && documentPiPWindow && (
        <DocumentCallPiP
          pipWindow={documentPiPWindow}
          call={activeCall}
          formattedDuration={formattedDuration}
          isMuted={isMuted}
          isSpeakerMuted={isSpeakerMuted}
          isCameraOn={isCameraOn}
          isLocalScreenSharing={screenShare.isScreenSharing}
          isEndingCall={isEndingCall}
          canEndForEveryone={canEndGroupForEveryone}
          onReturnToApp={restoreCallFromPictureInPicture}
          onToggleMute={() => {
            void toggleMute();
          }}
          onToggleSpeakerMute={toggleSpeakerMute}
          onToggleCamera={
            activeCall.callType === 'video'
              ? () => {
                  void toggleCamera();
                }
              : undefined
          }
          onLeaveCall={
            activeCall.callMode === 'group'
              ? () => {
                  void leaveCall();
                }
              : undefined
          }
          onEndCall={
            activeCall.callMode === 'group' && !canEndGroupForEveryone
              ? undefined
              : () => {
                  void endCall();
                }
          }
        />
      )}
    </>
  );

  return typeof document !== 'undefined' ? createPortal(hostContent, document.body) : hostContent;
};

function onEndCallOrClose(fn: () => void): () => void {
  return fn;
}
