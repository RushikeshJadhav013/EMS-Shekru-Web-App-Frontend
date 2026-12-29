import React from 'react';
import { AlertTriangle, ArrowLeft, Minimize2, PictureInPicture2, Radio, Video } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { CallParticipant } from './CallParticipant';
import { CallControls } from './CallControls';
import { ScreenShareLayout } from './ScreenShareLayout';
import type { CallSession, MediaDeviceOption, ScreenShareState } from '@/types/calling';

interface VideoCallScreenProps {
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
  onMinimize?: () => void;
  onPopOut?: () => void;
  isPiPOpening?: boolean;
  canPopOut?: boolean;
  onEndCall: () => void;
}

export const VideoCallScreen: React.FC<VideoCallScreenProps> = ({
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
  onMinimize,
  onPopOut,
  isPiPOpening = false,
  canPopOut = false,
  onEndCall,
}) => {
  const localParticipant = call.participants.find((p) => p.isLocal) || call.participants[0];
  const remoteParticipant = call.participants.find((p) => !p.isLocal);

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

  const statusText = call.isTransportConnected && call.status === 'connected'
    ? formattedDuration
    : call.status === 'reconnecting'
      ? 'Reconnecting...'
      : call.status === 'connecting'
        ? 'Connecting...'
        : call.isRoomConnected
          ? 'Waiting for participant...'
          : 'Connecting to LiveKit room...';

  return (
    <div className="fixed inset-0 z-[60] bg-[#0b141a] text-white flex flex-col overflow-hidden animate-in fade-in duration-200">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-6 py-3 bg-[#111b21]/95 border-b border-slate-800 shrink-0">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          {onMinimize && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  onClick={onMinimize}
                  aria-label="Back to app"
                  className="h-9 w-9 rounded-full text-slate-200 hover:text-white hover:bg-slate-800 shrink-0"
                >
                  <ArrowLeft className="h-5 w-5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom" className="z-[70]">
                <p className="text-xs font-medium">Back to app (minimize call)</p>
              </TooltipContent>
            </Tooltip>
          )}
          <div className="h-9 w-9 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
            <Video className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold text-white truncate">{call.chatName}</h2>
            <p className="text-[11px] text-slate-400">{statusText}</p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Badge
            className={
              call.isTransportConnected
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 gap-1.5'
                : 'bg-amber-500/15 text-amber-200 border border-amber-500/30 gap-1.5'
            }
          >
            <Radio className="h-3 w-3" />
            {call.isTransportConnected
              ? 'Connected'
              : call.isRoomConnected
                ? 'Room Connected'
                : 'Connecting'}
          </Badge>
          {onPopOut && canPopOut && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  disabled={isPiPOpening}
                  onClick={onPopOut}
                  aria-label="Pop out call"
                  className="h-9 w-9 rounded-full text-slate-200 hover:text-white hover:bg-slate-800"
                >
                  <PictureInPicture2 className="h-4 w-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom" className="z-[70]">
                <p className="text-xs font-medium">
                  {isPiPOpening ? 'Opening Picture-in-Picture...' : 'Pop out call'}
                </p>
              </TooltipContent>
            </Tooltip>
          )}
          {onMinimize && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  onClick={onMinimize}
                  aria-label="Minimize call"
                  className="h-9 w-9 rounded-full text-slate-200 hover:text-white hover:bg-slate-800"
                >
                  <Minimize2 className="h-4 w-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom" className="z-[70]">
                <p className="text-xs font-medium">Minimize call</p>
              </TooltipContent>
            </Tooltip>
          )}
        </div>
      </div>

      {/* Notices (Signaling Status, Camera Fallback, or Screen Share Error) */}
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

      {/* Main Content Area: Presentation Mode OR WhatsApp-style Video Layout */}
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
          isSpeakerMuted={isSpeakerMuted}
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
        <div className="flex-1 min-h-0 relative p-3 sm:p-5 flex items-center justify-center overflow-hidden">
          {/* Remote participant main stage (or waiting card if not connected) */}
          {remoteParticipant ? (
            <CallParticipant
              participant={remoteParticipant}
              audioOutputDeviceId={selectedAudioOutputId}
            isSpeakerMuted={isSpeakerMuted}
              className="w-full h-full max-w-5xl"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-slate-400 text-sm">
              Waiting for participant...
            </div>
          )}

          {/* Small floating local video preview (WhatsApp PiP style) */}
          {localParticipant && (
            <div className="absolute bottom-5 right-5 sm:bottom-8 sm:right-8 w-36 sm:w-52 aspect-video z-20 shadow-2xl rounded-2xl overflow-hidden border-2 border-slate-700/90">
              <CallParticipant
                participant={localParticipant}
                compact
                mirrored
                className="w-full h-full min-h-0 border-0 rounded-none"
              />
            </div>
          )}
        </div>
      )}

      {/* Floating Bottom Controls */}
      <CallControls
        callType="video"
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
        onEndCall={onEndCall}
      />
    </div>
  );
};
