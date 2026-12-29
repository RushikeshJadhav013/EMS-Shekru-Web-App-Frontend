import React, { useEffect } from 'react';
import {
  LogOut,
  Maximize2,
  Mic,
  MicOff,
  MonitorUp,
  Phone,
  PhoneOff,
  Users,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { resolveSafeProfilePhotoUrl } from '@/lib/api';
import { logCallDiagnostic } from '@/services/calling/callDiagnostics';
import { resolveFloatingCallDisplayInfo } from '@/services/calling/callPresentationController';
import type { CallSession } from '@/types/calling';

interface FloatingCallWindowProps {
  call: CallSession;
  formattedDuration: string;
  isMuted: boolean;
  isSpeakerMuted: boolean;
  isCameraOn: boolean;
  isLocalScreenSharing: boolean;
  isEndingCall?: boolean;
  canEndForEveryone?: boolean;
  onRestore: () => void;
  onToggleMute: () => void;
  onToggleSpeakerMute: () => void;
  onToggleCamera?: () => void;
  onLeaveCall?: () => void;
  onEndCall?: () => void;
}

/**
 * Compact, non-blocking floating active-call panel shown in the bottom-right
 * corner while the active call screen is minimized.
 *
 * IMPORTANT: This component is strictly presentational. It never owns or
 * recreates the LiveKit room or remote audio sinks (those stay mounted once
 * inside CallModalHost).
 */
export const FloatingCallWindow: React.FC<FloatingCallWindowProps> = ({
  call,
  formattedDuration,
  isMuted,
  isSpeakerMuted,
  isCameraOn,
  isLocalScreenSharing,
  isEndingCall = false,
  canEndForEveryone = false,
  onRestore,
  onToggleMute,
  onToggleSpeakerMute,
  onToggleCamera,
  onLeaveCall,
  onEndCall,
}) => {
  const display = resolveFloatingCallDisplayInfo(call, formattedDuration, isLocalScreenSharing);
  const callIdForDiag = call.backendCallId ?? call.callId;

  useEffect(() => {
    logCallDiagnostic({
      callId: callIdForDiag,
      side: 'system',
      event: 'FLOATING_CALL_MOUNTED',
      detail: { callMode: call.callMode, callType: call.callType },
    });
    return () => {
      logCallDiagnostic({
        callId: callIdForDiag,
        side: 'system',
        event: 'FLOATING_CALL_UNMOUNTED',
        detail: { callMode: call.callMode, callType: call.callType },
      });
    };
  }, [callIdForDiag, call.callMode, call.callType]);

  const handlePrimaryHangup = () => {
    if (display.isGroup && onLeaveCall) {
      onLeaveCall();
      return;
    }
    if (onEndCall) {
      onEndCall();
    } else if (onLeaveCall) {
      onLeaveCall();
    }
  };

  const showGroupLeave = display.isGroup && Boolean(onLeaveCall);
  const showHangupButton = showGroupLeave || Boolean(onEndCall);
  const hangupLabel = showGroupLeave
    ? 'Leave group call'
    : canEndForEveryone && display.isGroup
      ? 'End call for everyone'
      : 'End call';

  return (
    <aside
      role="region"
      aria-label={`Active ${display.isGroup ? 'group ' : ''}${display.isVideo ? 'video' : 'audio'} call with ${display.displayName}`}
      data-testid="floating-call-window"
      className={cn(
        'fixed bottom-4 right-4 z-[60] w-[calc(100vw-2rem)] max-w-[336px]',
        'rounded-2xl border border-slate-700/80 bg-[#111b21]/95 text-white shadow-2xl backdrop-blur-md',
        'p-3 transition-shadow motion-reduce:transition-none',
      )}
    >
      {/* Top Info Row */}
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="relative shrink-0">
          {display.isGroup ? (
            <div className="h-10 w-10 rounded-full bg-indigo-500/20 border border-indigo-400/40 flex items-center justify-center text-indigo-300">
              <Users className="h-5 w-5" />
            </div>
          ) : (
            <Avatar className="h-10 w-10 border border-slate-700">
              <AvatarImage
                src={resolveSafeProfilePhotoUrl(display.avatar)}
                alt={display.displayName}
              />
              <AvatarFallback className="bg-gradient-to-br from-emerald-500 to-teal-600 text-white text-xs font-bold">
                {display.initials}
              </AvatarFallback>
            </Avatar>
          )}
          <span
            className={cn(
              'absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-[#111b21]',
              display.isReconnecting
                ? 'bg-amber-400 animate-pulse motion-reduce:animate-none'
                : call.isTransportConnected
                  ? 'bg-emerald-400'
                  : 'bg-amber-400',
            )}
            aria-hidden="true"
          />
        </div>

        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-white truncate" title={display.displayName}>
            {display.displayName}
          </p>
          <div className="flex items-center flex-wrap gap-1.5 text-[11px] text-slate-300 mt-0.5">
            <span className="inline-flex items-center gap-1 text-emerald-300">
              {display.isVideo ? (
                <Video className="h-3 w-3 shrink-0" />
              ) : (
                <Phone className="h-3 w-3 shrink-0" />
              )}
              <span
                className={cn(
                  'tabular-nums',
                  display.isReconnecting && 'text-amber-300 font-medium',
                )}
              >
                {display.statusLabel}
              </span>
            </span>
            {display.isGroup && (
              <Badge className="bg-slate-800 text-slate-200 border border-slate-700 px-1.5 py-0 text-[10px] font-medium">
                {display.connectedParticipants}/{display.totalParticipants}
              </Badge>
            )}
          </div>
          {display.isScreenSharingActive && display.screenShareLabel && (
            <p className="flex items-center gap-1 text-[10px] text-emerald-300 mt-0.5 truncate">
              <MonitorUp className="h-3 w-3 shrink-0" />
              <span className="truncate">{display.screenShareLabel}</span>
            </p>
          )}
        </div>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              onClick={onRestore}
              aria-label="Restore call window"
              className="h-8 w-8 rounded-full text-slate-200 hover:text-white hover:bg-slate-800 shrink-0"
            >
              <Maximize2 className="h-4 w-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top" className="z-[70]">
            <p className="text-xs font-medium">Restore call</p>
          </TooltipContent>
        </Tooltip>
      </div>

      {/* Compact Control Row */}
      <div className="mt-2.5 pt-2.5 border-t border-slate-800/90 flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5">
          {/* Mic Toggle */}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                size="icon"
                onClick={onToggleMute}
                aria-label={isMuted ? 'Unmute microphone' : 'Mute microphone'}
                aria-pressed={isMuted}
                className={cn(
                  'h-9 w-9 rounded-full border transition-colors motion-reduce:transition-none',
                  isMuted
                    ? 'bg-rose-500 hover:bg-rose-600 text-white border-rose-400'
                    : 'bg-slate-800/90 hover:bg-slate-700 text-slate-100 border-slate-700/80',
                )}
              >
                {isMuted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top" className="z-[70]">
              <p className="text-xs font-medium">
                {isMuted ? 'Unmute Microphone' : 'Mute Microphone'}
              </p>
            </TooltipContent>
          </Tooltip>

          {/* Speaker Toggle */}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                size="icon"
                onClick={onToggleSpeakerMute}
                aria-label={isSpeakerMuted ? 'Unmute speaker' : 'Mute speaker'}
                aria-pressed={isSpeakerMuted}
                className={cn(
                  'h-9 w-9 rounded-full border transition-colors motion-reduce:transition-none',
                  isSpeakerMuted
                    ? 'bg-rose-500 hover:bg-rose-600 text-white border-rose-400'
                    : 'bg-slate-800/90 hover:bg-slate-700 text-slate-100 border-slate-700/80',
                )}
              >
                {isSpeakerMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top" className="z-[70]">
              <p className="text-xs font-medium">
                {isSpeakerMuted ? 'Unmute speaker' : 'Mute speaker'}
              </p>
            </TooltipContent>
          </Tooltip>

          {/* Camera Toggle (Video calls only) */}
          {display.isVideo && onToggleCamera && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  size="icon"
                  onClick={onToggleCamera}
                  aria-label={isCameraOn ? 'Turn camera off' : 'Turn camera on'}
                  aria-pressed={isCameraOn}
                  className={cn(
                    'h-9 w-9 rounded-full border transition-colors motion-reduce:transition-none',
                    !isCameraOn
                      ? 'bg-rose-500 hover:bg-rose-600 text-white border-rose-400'
                      : 'bg-slate-800/90 hover:bg-slate-700 text-slate-100 border-slate-700/80',
                  )}
                >
                  {isCameraOn ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" className="z-[70]">
                <p className="text-xs font-medium">
                  {isCameraOn ? 'Turn Camera Off' : 'Turn Camera On'}
                </p>
              </TooltipContent>
            </Tooltip>
          )}
        </div>

        {/* Hangup / Leave Action */}
        {showHangupButton && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                size="sm"
                disabled={isEndingCall}
                onClick={handlePrimaryHangup}
                aria-label={hangupLabel}
                className="h-9 px-3 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold gap-1.5"
              >
                {showGroupLeave ? (
                  <LogOut className="h-3.5 w-3.5" />
                ) : (
                  <PhoneOff className="h-3.5 w-3.5" />
                )}
                <span>{showGroupLeave ? 'Leave' : 'End'}</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top" className="z-[70]">
              <p className="text-xs font-medium">{hangupLabel}</p>
            </TooltipContent>
          </Tooltip>
        )}
      </div>
    </aside>
  );
};
