import React from 'react';
import { createPortal } from 'react-dom';
import { useCall } from '@/contexts/CallContext';
import { useAuth } from '@/contexts/AuthContext';
import { canEndCallForEveryone } from '@/utils/callPermissions';
import { IncomingCallModal } from './IncomingCallModal';
import { OutgoingCallModal } from './OutgoingCallModal';
import { AudioCallScreen } from './AudioCallScreen';
import { VideoCallScreen } from './VideoCallScreen';
import { GroupCallScreen } from './GroupCallScreen';

export const CallModalHost: React.FC = () => {
  const { user } = useAuth();
  const {
    activeCall,
    incomingCall,
    localStream,
    isMuted,
    isSpeakerMuted,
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
    toggleCamera,
    switchCamera,
  } = useCall();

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

  let content: React.ReactNode;

  // Dedicated outgoing / terminal feedback screen before entering the live/preview call stage
  if (
    activeCall.status === 'requesting_media' ||
    activeCall.status === 'ringing' ||
    activeCall.status === 'rejected' ||
    activeCall.status === 'busy' ||
    activeCall.status === 'missed' ||
    activeCall.status === 'error'
  ) {
    content = (
      <OutgoingCallModal
        call={activeCall}
        localStream={localStream}
        onEndCall={endCall}
        isEndingCall={isEndingCall}
        isRetrying={isRetryingJoin}
        onRetryJoin={activeCall.isAccepted ? () => { void retryJoinCall(); } : undefined}
      />
    );
  } else if (activeCall.callMode === 'group' && activeCall.callType === 'video') {
    content = (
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
        canEndForEveryone={canEndGroupForEveryone}
      />
    );
  } else if (activeCall.callType === 'video') {
    content = (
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
        onEndCall={onEndCallOrClose(endCall)}
      />
    );
  } else {
    content = (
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
        canEndForEveryone={canEndGroupForEveryone}
      />
    );
  }

  return typeof document !== 'undefined' ? createPortal(content, document.body) : <>{content}</>;
};

function onEndCallOrClose(fn: () => void): () => void {
  return fn;
}
