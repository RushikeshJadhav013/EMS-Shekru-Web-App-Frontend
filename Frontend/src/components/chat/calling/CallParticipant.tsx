import React, { useEffect, useRef } from 'react';
import { Mic, MicOff, MonitorUp, VideoOff } from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { applySpeakerMuteToMediaElement, resolveRemoteMediaMuted } from '@/services/calling/speakerAudioControl';
import { resolveSafeProfilePhotoUrl } from '@/lib/api';
import { applyAudioOutputDevice } from '@/services/calling/callMediaService';
import type { CallParticipantInfo } from '@/types/calling';

interface CallParticipantProps {
  participant: CallParticipantInfo;
  audioOutputDeviceId?: string;
  isSpeakerMuted?: boolean;
  compact?: boolean;
  mirrored?: boolean;
  className?: string;
}

export const CallParticipant: React.FC<CallParticipantProps> = React.memo(
  ({
    participant,
    audioOutputDeviceId,
    isSpeakerMuted = false,
    compact = false,
    mirrored = false,
    className,
  }) => {
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const audioRef = useRef<HTMLAudioElement | null>(null);

    // Keep video and audio element streams decoupled so mic mute/unmute
    // never resets <video>.srcObject and causes visual flicker.
    const targetVideoStream =
      participant.videoStream !== undefined
        ? participant.videoStream
        : participant.stream || null;
    const targetAudioStream =
      participant.audioStream !== undefined
        ? participant.audioStream
        : participant.stream || null;

    const hasLiveVideo =
      Boolean(participant.isCameraOn) &&
      Boolean(targetVideoStream?.getVideoTracks().some((t) => t.readyState === 'live'));

    useEffect(() => {
      const videoEl = videoRef.current;
      if (videoEl && videoEl.srcObject !== targetVideoStream) {
        videoEl.srcObject = targetVideoStream;
      }
    }, [targetVideoStream, participant.isCameraOn]);

    useEffect(() => {
      const audioEl = audioRef.current;
      if (audioEl && !participant.isLocal) {
        applySpeakerMuteToMediaElement(audioEl, false, isSpeakerMuted);
        if (audioEl.srcObject !== targetAudioStream) {
          audioEl.srcObject = targetAudioStream;
        }
      }
      applySpeakerMuteToMediaElement(videoRef.current, participant.isLocal, isSpeakerMuted);
    }, [targetAudioStream, participant.isLocal, isSpeakerMuted]);

    useEffect(() => {
      if (!participant.isLocal && audioOutputDeviceId) {
        applyAudioOutputDevice(audioRef.current, audioOutputDeviceId);
        applyAudioOutputDevice(videoRef.current, audioOutputDeviceId);
      }
    }, [audioOutputDeviceId, participant.isLocal]);

    const initials = participant.name
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() || '')
      .join('') || 'U';

    return (
      <div
        className={cn(
          'relative rounded-2xl overflow-hidden bg-slate-900 border border-slate-700/70 flex items-center justify-center select-none shadow-lg',
          participant.isSpeaking && 'ring-2 ring-emerald-400 border-emerald-400',
          compact ? 'min-h-[112px] aspect-video' : 'w-full h-full min-h-0',
          className
        )}
      >
        {!participant.isLocal && (
          <audio
            ref={audioRef}
            autoPlay
            playsInline
            muted={resolveRemoteMediaMuted(false, isSpeakerMuted)}
            className="hidden"
          />
        )}

        {hasLiveVideo ? (
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted={resolveRemoteMediaMuted(participant.isLocal, isSpeakerMuted)}
            className={cn(
              'w-full h-full object-cover bg-slate-950',
              mirrored && participant.isLocal && '-scale-x-100'
            )}
          />
        ) : (
          <div className="flex flex-col items-center justify-center gap-2 p-4 pb-10 text-center">
            <div className="relative">
              <Avatar className={cn('border-2 border-slate-700 shadow-md', compact ? 'h-12 w-12' : 'h-16 w-16 sm:h-20 sm:w-20')}>
                <AvatarImage
                  src={resolveSafeProfilePhotoUrl(participant.avatar)}
                  alt={participant.name}
                />
                <AvatarFallback className="bg-gradient-to-br from-emerald-500 to-teal-600 text-white font-bold text-base">
                  {initials}
                </AvatarFallback>
              </Avatar>
              {participant.connectionState === 'connected' && (
                <span className="absolute bottom-0 right-0 h-3 w-3 rounded-full bg-emerald-500 border-2 border-slate-900" />
              )}
            </div>
            {!compact && (
              <p className="text-[11px] text-slate-400 flex items-center justify-center gap-1">
                <VideoOff className="h-3 w-3" />
                <span>Camera off</span>
              </p>
            )}
          </div>
        )}

        {/* Bottom Name + Status Overlay */}
        <div className="absolute inset-x-0 bottom-0 p-2.5 bg-gradient-to-t from-black/80 via-black/35 to-transparent flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-xs font-semibold text-white truncate">
              {participant.isLocal ? `${participant.name} (You)` : participant.name}
            </span>
            {participant.isScreenSharing && (
              <Badge className="bg-emerald-500/90 hover:bg-emerald-500 text-white border-0 px-1.5 py-0 text-[10px] gap-1">
                <MonitorUp className="h-2.5 w-2.5" />
                Presenting
              </Badge>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {!participant.isLocal && participant.connectionState !== 'connected' && (
              <Badge
                variant="secondary"
                className="bg-slate-800/90 text-slate-200 border-slate-600/60 text-[10px] px-1.5 py-0 capitalize"
              >
                {participant.connectionState}
              </Badge>
            )}
            <span
              className={cn(
                'h-6 w-6 rounded-full flex items-center justify-center',
                participant.isMuted ? 'bg-rose-500/90 text-white' : 'bg-black/50 text-slate-200'
              )}
              aria-label={participant.isMuted ? 'Muted' : 'Microphone on'}
            >
              {participant.isMuted ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
            </span>
          </div>
        </div>
      </div>
    );
  },
  (prev, next) =>
    prev.compact === next.compact &&
    prev.mirrored === next.mirrored &&
    prev.audioOutputDeviceId === next.audioOutputDeviceId &&
    prev.isSpeakerMuted === next.isSpeakerMuted &&
    prev.className === next.className &&
    prev.participant.userId === next.participant.userId &&
    prev.participant.name === next.participant.name &&
    prev.participant.avatar === next.participant.avatar &&
    prev.participant.isLocal === next.participant.isLocal &&
    prev.participant.stream === next.participant.stream &&
    prev.participant.videoStream === next.participant.videoStream &&
    prev.participant.audioStream === next.participant.audioStream &&
    prev.participant.isMuted === next.participant.isMuted &&
    prev.participant.isCameraOn === next.participant.isCameraOn &&
    prev.participant.isScreenSharing === next.participant.isScreenSharing &&
    prev.participant.isSpeaking === next.participant.isSpeaking &&
    prev.participant.connectionState === next.participant.connectionState,
);

CallParticipant.displayName = 'CallParticipant';
