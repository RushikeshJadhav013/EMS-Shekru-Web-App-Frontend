import React from 'react';
import { AlertTriangle, Users, Radio } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { CallParticipant } from './CallParticipant';
import { CallControls } from './CallControls';
import { ScreenShareLayout } from './ScreenShareLayout';
import type { CallSession, MediaDeviceOption, ScreenShareState } from '@/types/calling';

interface GroupCallScreenProps {
  call: CallSession;
  isMuted: boolean;
  isSpeakerMuted?: boolean;
  isCameraOn: boolean;
  formattedDuration: string;
  canSwitchCamera: boolean;
  audioInputs?: MediaDeviceOption[];
  selectedAudioInputId?: string;
  audioOutputs: MediaDeviceOption[];
  selectedAudioOutputId: string;
  isAudioOutputSupported: boolean;
  isEndingCall?: boolean;
  mediaErrorMessage?: string | null;
  screenShare: {
    startScreenShare: () => Promise<boolean>;
    stopScreenShare: (nextState?: 'stopped' | 'idle') => void;
    stopRemoteScreenShare?: () => Promise<boolean>;
    canStopRemoteScreenShare?: boolean;
    screenStream: MediaStream | null;
    screenShareState: ScreenShareState;
    isScreenSharing: boolean;
    isScreenShareSupported: boolean;
    isScreenShareUnavailable?: boolean;
    displaySurface?: string;
    screenShareInfo: string | null;
    screenShareError: string | null;
    presenterName: string;
    remotePresenterName?: string | null;
  };
  onToggleMute: () => void;
  onToggleSpeakerMute?: () => void;
  onToggleCamera: () => void;
  onSwitchCamera: () => void;
  onSelectAudioInput?: (deviceId: string) => void;
  onSelectAudioOutput: (deviceId: string) => void;
  onLeaveCall?: () => void;
  onEndCall?: () => void;
  canEndForEveryone?: boolean;
}

export const GroupCallScreen: React.FC<GroupCallScreenProps> = ({
  call,
  isMuted,
  isSpeakerMuted = false,
  isCameraOn,
  formattedDuration,
  canSwitchCamera,
  audioInputs = [],
  selectedAudioInputId = '',
  audioOutputs,
  selectedAudioOutputId,
  isAudioOutputSupported,
  isEndingCall = false,
  mediaErrorMessage,
  screenShare,
  onToggleMute,
  onToggleSpeakerMute,
  onToggleCamera,
  onSwitchCamera,
  onSelectAudioInput,
  onSelectAudioOutput,
  onLeaveCall,
  onEndCall,
  canEndForEveryone,
}) => {
  const remoteScreenShare = !screenShare.isScreenSharing ? call.remoteScreenShare : undefined;
  const effectiveRemotePresenterName = !screenShare.isScreenSharing
    ? (screenShare.remotePresenterName ??
      remoteScreenShare?.presenterName ??
      call.remoteScreenPresenterName ??
      null)
    : null;
  const activeScreenStream = screenShare.isScreenSharing
    ? screenShare.screenStream
    : remoteScreenShare?.stream || null;
  const isLocalPresenter = screenShare.isScreenSharing;
  const isPresenting = screenShare.isScreenSharing || Boolean(remoteScreenShare);
  const joinedCount = call.participants.filter((p) => p.connectionState === 'connected').length;
  const gridColsClass =
    call.participants.length <= 2
      ? 'grid-cols-1 md:grid-cols-2 h-full auto-rows-fr'
      : call.participants.length <= 4
        ? 'grid-cols-1 sm:grid-cols-2 h-full auto-rows-fr'
        : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 auto-rows-[210px] sm:auto-rows-[230px] content-start';

  return (
    <div className="fixed inset-0 z-[60] bg-[#0b141a] text-white flex flex-col overflow-hidden animate-in fade-in duration-200">
      {/* Top Group Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-6 py-3 bg-[#111b21]/95 border-b border-slate-800 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="h-9 w-9 rounded-xl bg-indigo-500/20 text-indigo-300 flex items-center justify-center shrink-0">
            <Users className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold text-white truncate">{call.chatName}</h2>
            <p className="text-[11px] text-slate-400">
              {joinedCount} active / {call.participants.length} members •{' '}
              {call.isTransportConnected
                ? formattedDuration
                : call.isRoomConnected
                  ? 'Waiting for participants...'
                  : 'Connecting...'}
            </p>
          </div>
        </div>

        <Badge
          className={
            call.isTransportConnected
              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 gap-1.5'
              : 'bg-amber-500/15 text-amber-200 border border-amber-500/30 gap-1.5'
          }
        >
          <Radio className="h-3 w-3" />
          {call.isTransportConnected
            ? 'Group Connected'
            : call.isRoomConnected
              ? 'Room Ready'
              : 'Connecting'}
        </Badge>
      </div>

      {/* Notices */}
      {(!call.isTransportConnected && call.statusMessage) || mediaErrorMessage || screenShare.screenShareError ? (
        <div className="px-4 pt-3 space-y-2 shrink-0">
          {!call.isTransportConnected && call.statusMessage && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-3.5 py-2 text-xs text-amber-200 flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
              <span>{call.statusMessage}</span>
            </div>
          )}
          {mediaErrorMessage && (
            <div className="rounded-xl bg-amber-500/15 border border-amber-500/40 px-3.5 py-2 text-xs text-amber-200 flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
              <span>{mediaErrorMessage}</span>
            </div>
          )}
          {screenShare.screenShareError && (
            <div className="rounded-xl bg-rose-500/15 border border-rose-500/40 px-3.5 py-2 text-xs text-rose-200 flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" />
              <span>{screenShare.screenShareError}</span>
            </div>
          )}
        </div>
      ) : null}

      {/* Presentation Mode OR Responsive Group Participant Grid */}
      {isPresenting ? (
        <ScreenShareLayout
          screenStream={activeScreenStream}
          presenterName={isLocalPresenter ? screenShare.presenterName : (effectiveRemotePresenterName || 'Participant')}
          isLocalPresenter={isLocalPresenter}
          displaySurface={isLocalPresenter ? screenShare.displaySurface : undefined}
          screenShareInfo={isLocalPresenter ? screenShare.screenShareInfo : null}
          isTransportConnected={call.isTransportConnected}
          participants={call.participants}
          audioOutputDeviceId={selectedAudioOutputId}
          onStopSharing={isLocalPresenter ? () => screenShare.stopScreenShare('stopped') : undefined}
          canStopRemoteSharing={Boolean(!isLocalPresenter && screenShare.canStopRemoteScreenShare)}
          onStopRemoteSharing={
            !isLocalPresenter && screenShare.stopRemoteScreenShare
              ? () => {
                  void screenShare.stopRemoteScreenShare?.();
                }
              : undefined
          }
        />
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-5 custom-scrollbar">
          <div className={cn('grid gap-3 sm:gap-4', gridColsClass)}>
            {call.participants.map((participant) => (
              <CallParticipant
                key={participant.userId}
                participant={participant}
                audioOutputDeviceId={selectedAudioOutputId}
            isSpeakerMuted={isSpeakerMuted}
                mirrored={Boolean(participant.isLocal)}
              />
            ))}
          </div>
        </div>
      )}

      {/* Floating Bottom Controls */}
      <CallControls
        callType={call.callType}
        callMode="group"
        isMuted={isMuted}
        isSpeakerMuted={isSpeakerMuted}
        isCameraOn={isCameraOn}
        isScreenSharing={screenShare.isScreenSharing}
        screenShareState={screenShare.screenShareState}
        isScreenShareSupported={screenShare.isScreenShareSupported}
        isScreenShareUnavailable={Boolean(screenShare.isScreenShareUnavailable)}
        remoteScreenSharePresenterName={effectiveRemotePresenterName}
        canSwitchCamera={canSwitchCamera}
        isAudioOutputSupported={isAudioOutputSupported}
        audioInputs={audioInputs}
        selectedAudioInputId={selectedAudioInputId}
        audioOutputs={audioOutputs}
        selectedAudioOutputId={selectedAudioOutputId}
        isEndingCall={isEndingCall}
        onToggleMute={onToggleMute}
        onToggleSpeakerMute={onToggleSpeakerMute}
        onToggleCamera={onToggleCamera}
        onStartScreenShare={() => {
          screenShare.startScreenShare();
        }}
        onStopScreenShare={() => screenShare.stopScreenShare('stopped')}
        onSwitchCamera={onSwitchCamera}
        onSelectAudioInput={onSelectAudioInput}
        onSelectAudioOutput={onSelectAudioOutput}
        onLeaveCall={onLeaveCall}
        onEndCall={onEndCall}
        canEndForEveryone={canEndForEveryone}
      />
    </div>
  );
};
