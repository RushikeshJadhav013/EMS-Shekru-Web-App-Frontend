import React, { useEffect, useRef } from 'react';
import { ArrowLeft, Minimize2, Phone, PictureInPicture2, Users, AlertTriangle, Radio } from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { CallControls } from './CallControls';
import { applySpeakerMuteToMediaElement, resolveRemoteMediaMuted } from '@/services/calling/speakerAudioControl';
import { resolveSafeProfilePhotoUrl } from '@/lib/api';
import { applyAudioOutputDevice } from '@/services/calling/callMediaService';
import { isPlaceholderDisplayName } from '@/services/calling/participantResolution';
import type { CallSession, MediaDeviceOption } from '@/types/calling';

interface AudioCallScreenProps {
  call: CallSession;
  isMuted: boolean;
  isSpeakerMuted?: boolean;
  formattedDuration: string;
  audioInputs?: MediaDeviceOption[];
  selectedAudioInputId?: string;
  audioOutputs: MediaDeviceOption[];
  selectedAudioOutputId: string;
  isAudioOutputSupported: boolean;
  isEndingCall?: boolean;
  onToggleMute: () => void;
  onToggleSpeakerMute?: () => void;
  onSelectAudioInput?: (deviceId: string) => void;
  onSelectAudioOutput: (deviceId: string) => void;
  onLeaveCall?: () => void;
  onEndCall?: () => void;
  onMinimize?: () => void;
  onPopOut?: () => void;
  isPiPOpening?: boolean;
  canPopOut?: boolean;
  canEndForEveryone?: boolean;
}

export const AudioCallScreen: React.FC<AudioCallScreenProps> = ({
  call,
  isMuted,
  isSpeakerMuted = false,
  formattedDuration,
  audioInputs = [],
  selectedAudioInputId = '',
  audioOutputs,
  selectedAudioOutputId,
  isAudioOutputSupported,
  isEndingCall = false,
  onToggleMute,
  onToggleSpeakerMute,
  onSelectAudioInput,
  onSelectAudioOutput,
  onLeaveCall,
  onEndCall,
  onMinimize,
  onPopOut,
  isPiPOpening = false,
  canPopOut = false,
  canEndForEveryone,
}) => {
  const remoteParticipants = call.participants.filter((p) => !p.isLocal);
  const primaryPeer = remoteParticipants[0];
  const remoteAudioRefs = useRef<Map<string, HTMLAudioElement>>(new Map());
  const resolvedDisplayName =
    call.callMode === 'individual' &&
      primaryPeer?.name &&
      !isPlaceholderDisplayName(primaryPeer.name, primaryPeer.userId)
      ? primaryPeer.name
      : call.chatName;

  useEffect(() => {
    remoteParticipants.forEach((p) => {
      const audioEl = remoteAudioRefs.current.get(p.userId);
      if (audioEl) {
        const nextStream =
          p.audioStream !== undefined ? p.audioStream : p.stream || null;
        if (audioEl.srcObject !== nextStream) {
          audioEl.srcObject = nextStream;
        }
        if (selectedAudioOutputId) {
          applyAudioOutputDevice(audioEl, selectedAudioOutputId);
        }
      }
    });
  }, [remoteParticipants, selectedAudioOutputId]);

  const initials = resolvedDisplayName
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('') || 'C';

  const statusText = (() => {
    if (call.isTransportConnected && call.status === 'connected') return formattedDuration;
    if (call.status === 'reconnecting') return 'Reconnecting...';
    if (call.status === 'connecting') return 'Connecting audio...';
    if (call.status === 'ringing') return 'Ringing...';
    if (call.isRoomConnected) return 'Waiting for participant...';
    return 'Connecting to LiveKit room...';
  })();

  return (
    <div className="fixed inset-0 z-[60] bg-gradient-to-b from-[#132028] via-[#0b141a] to-[#080f14] text-white flex flex-col justify-between p-4 sm:p-6 animate-in fade-in duration-200">
      {/* Hidden audio sinks for remote streams when transport is connected */}
      {remoteParticipants.map((p) => (
        <audio
          key={`audio-sink-${p.userId}`}
          ref={(el) => {
            if (el) {
              applySpeakerMuteToMediaElement(el, false, isSpeakerMuted);
              remoteAudioRefs.current.set(p.userId, el);
            } else {
              remoteAudioRefs.current.delete(p.userId);
            }
          }}
          muted={resolveRemoteMediaMuted(false, isSpeakerMuted)}
          autoPlay
          playsInline
          className="hidden"
        />
      ))}

      {/* Top Header */}
      <div className="flex items-center justify-between gap-2 pt-2">
        <div className="w-10 shrink-0 flex items-center justify-start">
          {onMinimize && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  onClick={onMinimize}
                  aria-label="Back to app"
                  className="h-9 w-9 rounded-full text-slate-200 hover:text-white hover:bg-slate-800/80"
                >
                  <ArrowLeft className="h-5 w-5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom" className="z-[70]">
                <p className="text-xs font-medium">Back to app (minimize call)</p>
              </TooltipContent>
            </Tooltip>
          )}
        </div>

        <Badge
          className={
            call.isTransportConnected
              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 gap-1.5 px-3 py-1'
              : 'bg-amber-500/15 text-amber-200 border border-amber-500/30 gap-1.5 px-3 py-1'
          }
        >
          <Radio className="h-3.5 w-3.5" />
          {call.callMode === 'group' ? 'Group Audio Call' : 'Voice Call'} • {statusText}
        </Badge>

        <div className="w-20 shrink-0 flex items-center justify-end gap-1">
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
                  className="h-9 w-9 rounded-full text-slate-200 hover:text-white hover:bg-slate-800/80"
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
                  className="h-9 w-9 rounded-full text-slate-200 hover:text-white hover:bg-slate-800/80"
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

      {/* Center Stage */}
      <div className="flex-1 flex flex-col items-center justify-center text-center space-y-6 max-w-xl mx-auto px-4">
        {call.callMode === 'group' ? (
          <div className="space-y-4 w-full">
            <div className="mx-auto h-20 w-20 rounded-full bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center">
              <Users className="h-9 w-9 text-emerald-400" />
            </div>
            <div>
              <h2 className="text-2xl font-bold tracking-tight text-white break-words max-w-full px-2">
                {call.chatName}
              </h2>
              <p className="text-xs text-slate-300 mt-1">{call.participants.length} members in group</p>
            </div>
            <div className="flex flex-wrap justify-center gap-2 pt-2">
              {call.participants.map((p) => (
                <div
                  key={p.userId}
                  className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-slate-800/80 border border-slate-700 text-xs text-slate-100"
                >
                  <span
                    className={`h-2 w-2 rounded-full ${p.connectionState === 'connected' ? 'bg-emerald-400' : 'bg-slate-500'
                      }`}
                  />
                  <span className="truncate max-w-[130px] text-slate-100">
                    {p.isLocal ? `${p.name} (You)` : p.name}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-4 w-full">
            <Avatar className="h-28 w-28 mx-auto border-4 border-slate-700/80 shadow-2xl">
              <AvatarImage
                src={resolveSafeProfilePhotoUrl(primaryPeer?.avatar || call.callerAvatar)}
                alt={resolvedDisplayName}
              />
              <AvatarFallback className="bg-gradient-to-br from-emerald-500 to-teal-600 text-white text-3xl font-bold">
                {initials}
              </AvatarFallback>
            </Avatar>
            <div>
              <h2 className="text-2xl font-bold tracking-tight text-white break-words max-w-full px-2">
                {resolvedDisplayName}
              </h2>
              <p className="text-sm text-slate-300 mt-1 flex items-center justify-center gap-1.5">
                <Phone className="h-3.5 w-3.5 text-emerald-400" />
                <span>{statusText}</span>
              </p>
            </div>
          </div>
        )}

        {!call.isTransportConnected && call.statusMessage && (
          <div className="w-full rounded-2xl bg-amber-500/10 border border-amber-500/30 p-3.5 text-xs text-amber-200 flex items-start gap-2.5 text-left">
            <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
            <span>{call.statusMessage}</span>
          </div>
        )}
      </div>

      {/* Controls */}
      <CallControls
        callType="audio"
        callMode={call.callMode}
        isMuted={isMuted}
        isSpeakerMuted={isSpeakerMuted}
        isCameraOn={false}
        isScreenSharing={false}
        screenShareState="idle"
        isScreenShareSupported={false}
        isAudioOutputSupported={isAudioOutputSupported}
        audioInputs={audioInputs}
        selectedAudioInputId={selectedAudioInputId}
        audioOutputs={audioOutputs}
        selectedAudioOutputId={selectedAudioOutputId}
        isEndingCall={isEndingCall}
        onToggleMute={onToggleMute}
        onToggleSpeakerMute={onToggleSpeakerMute}
        onToggleCamera={() => { /* Audio call */ }}
        onStartScreenShare={() => { /* Video only */ }}
        onStopScreenShare={() => { /* Video only */ }}
        onSelectAudioInput={onSelectAudioInput}
        onSelectAudioOutput={onSelectAudioOutput}
        onLeaveCall={onLeaveCall}
        onEndCall={onEndCall}
        canEndForEveryone={canEndForEveryone}
      />
    </div>
  );
};
