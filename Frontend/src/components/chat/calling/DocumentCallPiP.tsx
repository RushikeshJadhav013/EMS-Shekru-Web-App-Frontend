import React, { useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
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
import { cn } from '@/lib/utils';
import { resolveSafeProfilePhotoUrl } from '@/lib/api';
import { resolveFloatingCallDisplayInfo } from '@/services/calling/callPresentationController';
import { resolveFloatingPreviewSelection } from '@/services/calling/floatingCallPreview';
import { FloatingCallVideoPreview } from './FloatingCallVideoPreview';
import type { CallSession } from '@/types/calling';

interface DocumentCallPiPProps {
  pipWindow: Window;
  call: CallSession;
  formattedDuration: string;
  isMuted: boolean;
  isSpeakerMuted: boolean;
  isCameraOn: boolean;
  isLocalScreenSharing: boolean;
  isEndingCall?: boolean;
  canEndForEveryone?: boolean;
  onReturnToApp: () => void;
  onToggleMute: () => void;
  onToggleSpeakerMute: () => void;
  onToggleCamera?: () => void;
  onLeaveCall?: () => void;
  onEndCall?: () => void;
}

/**
 * Interactive Document Picture-in-Picture UI rendered into the browser-owned
 * PiP window via a React portal, reusing the existing CallContext and single
 * authoritative remote audio owner inside the main Staffly window.
 *
 * CRITICAL AUDIO SAFETY:
 * - Video preview uses FloatingCallVideoPreview (video-only, permanently muted).
 * - Contains zero <audio> elements.
 * - Speaker mute toggles the primary audio owner in CallContext directly.
 */
export const DocumentCallPiP: React.FC<DocumentCallPiPProps> = ({
  pipWindow,
  call,
  formattedDuration,
  isMuted,
  isSpeakerMuted,
  isCameraOn,
  isLocalScreenSharing,
  isEndingCall = false,
  canEndForEveryone = false,
  onReturnToApp,
  onToggleMute,
  onToggleSpeakerMute,
  onToggleCamera,
  onLeaveCall,
  onEndCall,
}) => {
  const speakerStateRef = useRef<{ participantId: string | null; switchedAtMs: number }>({
    participantId: null,
    switchedAtMs: 0,
  });

  const display = resolveFloatingCallDisplayInfo(call, formattedDuration, isLocalScreenSharing);
  const shouldShowVideoPreview = display.isVideo || Boolean(call.remoteScreenShare?.stream);

  const previewSelection = useMemo(
    () =>
      resolveFloatingPreviewSelection(call, {
        isLocalScreenSharing,
        previousParticipantId: speakerStateRef.current.participantId,
        lastSpeakerSwitchAtMs: speakerStateRef.current.switchedAtMs,
      }),
    [call, isLocalScreenSharing],
  );

  useEffect(() => {
    if (previewSelection.mode === 'video' && previewSelection.participantId) {
      speakerStateRef.current = {
        participantId: previewSelection.participantId,
        switchedAtMs: previewSelection.nextSpeakerSwitchAtMs,
      };
    } else if (previewSelection.mode === 'fallback') {
      speakerStateRef.current = {
        participantId: null,
        switchedAtMs: previewSelection.nextSpeakerSwitchAtMs,
      };
    }
  }, [
    previewSelection.mode,
    previewSelection.participantId,
    previewSelection.nextSpeakerSwitchAtMs,
  ]);

  const showGroupLeave = display.isGroup && Boolean(onLeaveCall);
  const showHangupButton = showGroupLeave || Boolean(onEndCall);
  const hangupLabel = showGroupLeave
    ? 'Leave group call'
    : canEndForEveryone && display.isGroup
      ? 'End call for everyone'
      : 'End call';

  const handlePrimaryHangup = () => {
    if (showGroupLeave && onLeaveCall) {
      onLeaveCall();
      return;
    }
    if (onEndCall) {
      onEndCall();
    } else if (onLeaveCall) {
      onLeaveCall();
    }
  };

  if (pipWindow.closed || !pipWindow.document?.body) {
    return null;
  }

  const content = (
    <div
      data-testid="document-pip-root"
      className="h-screen w-screen bg-[#0b141a] text-white flex flex-col justify-between p-2.5 overflow-hidden select-none"
    >
      {/* Header */}
      <div className="flex items-center gap-2 min-w-0 shrink-0">
        {!shouldShowVideoPreview && (
          <div className="relative shrink-0">
            {display.isGroup ? (
              <div className="h-9 w-9 rounded-full bg-indigo-500/20 border border-indigo-400/40 flex items-center justify-center text-indigo-300">
                <Users className="h-4 w-4" />
              </div>
            ) : (
              <Avatar className="h-9 w-9 border border-slate-700">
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
                'absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#0b141a]',
                display.isReconnecting
                  ? 'bg-amber-400 animate-pulse motion-reduce:animate-none'
                  : call.isTransportConnected
                    ? 'bg-emerald-400'
                    : 'bg-amber-400',
              )}
              aria-hidden="true"
            />
          </div>
        )}

        <div className="flex-1 min-w-0">
          <p className="text-xs font-semibold text-white truncate" title={display.displayName}>
            {display.displayName}
          </p>
          <div className="flex items-center gap-1.5 text-[11px] text-slate-300">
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
              <Badge className="bg-slate-800 text-slate-200 border border-slate-700 px-1.5 py-0 text-[10px]">
                {display.connectedParticipants}/{display.totalParticipants}
              </Badge>
            )}
          </div>
          {!shouldShowVideoPreview && display.isScreenSharingActive && display.screenShareLabel && (
            <p className="flex items-center gap-1 text-[10px] text-emerald-300 mt-0.5 truncate">
              <MonitorUp className="h-3 w-3 shrink-0" />
              <span className="truncate">{display.screenShareLabel}</span>
            </p>
          )}
        </div>

        <Button
          type="button"
          size="icon"
          variant="ghost"
          onClick={onReturnToApp}
          title="Return to Staffly"
          aria-label="Return to Staffly"
          className="h-8 w-8 rounded-full text-slate-200 hover:text-white hover:bg-slate-800 shrink-0"
        >
          <Maximize2 className="h-4 w-4" />
        </Button>
      </div>

      {/* Live Video / Screen-Share Preview (permanently muted, video-only) */}
      {shouldShowVideoPreview && (
        <div className="flex-1 min-h-0 flex items-center justify-center my-2">
          <FloatingCallVideoPreview
            callId={call.callId}
            selection={previewSelection}
            isGroup={display.isGroup}
            isReconnecting={display.isReconnecting}
          />
        </div>
      )}

      {/* Compact Control Row */}
      <div className="pt-2 border-t border-slate-800 flex items-center justify-between gap-1.5 shrink-0">
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            size="icon"
            onClick={onToggleMute}
            title={isMuted ? 'Unmute Microphone' : 'Mute Microphone'}
            aria-label={isMuted ? 'Unmute microphone' : 'Mute microphone'}
            aria-pressed={isMuted}
            className={cn(
              'h-9 w-9 rounded-full border',
              isMuted
                ? 'bg-rose-500 hover:bg-rose-600 text-white border-rose-400'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-100 border-slate-700',
            )}
          >
            {isMuted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          </Button>

          <Button
            type="button"
            size="icon"
            onClick={onToggleSpeakerMute}
            title={isSpeakerMuted ? 'Unmute speaker' : 'Mute speaker'}
            aria-label={isSpeakerMuted ? 'Unmute speaker' : 'Mute speaker'}
            aria-pressed={isSpeakerMuted}
            className={cn(
              'h-9 w-9 rounded-full border',
              isSpeakerMuted
                ? 'bg-rose-500 hover:bg-rose-600 text-white border-rose-400'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-100 border-slate-700',
            )}
          >
            {isSpeakerMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </Button>

          {display.isVideo && onToggleCamera && (
            <Button
              type="button"
              size="icon"
              onClick={onToggleCamera}
              title={isCameraOn ? 'Turn Camera Off' : 'Turn Camera On'}
              aria-label={isCameraOn ? 'Turn camera off' : 'Turn camera on'}
              aria-pressed={isCameraOn}
              className={cn(
                'h-9 w-9 rounded-full border',
                !isCameraOn
                  ? 'bg-rose-500 hover:bg-rose-600 text-white border-rose-400'
                  : 'bg-slate-800 hover:bg-slate-700 text-slate-100 border-slate-700',
              )}
            >
              {isCameraOn ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
            </Button>
          )}
        </div>

        {showHangupButton && (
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
        )}
      </div>
    </div>
  );

  return createPortal(content, pipWindow.document.body);
};
