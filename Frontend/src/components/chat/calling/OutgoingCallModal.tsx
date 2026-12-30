import React, { useEffect, useRef } from 'react';
import { PhoneOff, AlertCircle, Loader2, Video, Phone, RotateCcw } from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { resolveSafeProfilePhotoUrl } from '@/lib/api';
import type { CallSession } from '@/types/calling';

interface OutgoingCallModalProps {
  call: CallSession;
  localStream: MediaStream | null;
  onEndCall: () => void;
  onRetryJoin?: () => void;
  isEndingCall?: boolean;
  isRetrying?: boolean;
}

export const OutgoingCallModal: React.FC<OutgoingCallModalProps> = ({
  call,
  localStream,
  onEndCall,
  onRetryJoin,
  isEndingCall = false,
  isRetrying = false,
}) => {
  const localVideoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = localStream || null;
    }
  }, [localStream]);

  const peer = call.participants.find((p) => !p.isLocal);
  const avatarSrc =
    call.callMode === 'group'
      ? undefined
      : resolveSafeProfilePhotoUrl(peer?.avatar || call.callerAvatar);
  const initials = call.chatName
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('') || 'C';

  const statusLabel = (() => {
    switch (call.status) {
      case 'requesting_media':
        return 'Requesting microphone/camera access...';
      case 'ringing':
        return 'Ringing...';
      case 'rejected':
        return 'Call declined';
      case 'busy':
        return 'User is busy on another call';
      case 'missed':
        return 'No answer (Missed call)';
      case 'error':
        return call.errorMessage || 'Call could not start';
      default:
        return call.statusMessage || 'Calling...';
    }
  })();

  return (
    <div className="fixed inset-0 z-[60] bg-[#0b141a]/95 backdrop-blur-md flex flex-col items-center justify-center p-4 sm:p-6 text-white animate-in fade-in duration-200">
      <div className="w-full max-w-md rounded-3xl bg-[#111b21] border border-slate-700/80 shadow-2xl overflow-hidden flex flex-col items-center text-center p-7 space-y-6">
        <Badge className="bg-slate-800 text-slate-200 border border-slate-700 px-3 py-1 text-xs gap-1.5">
          {call.callType === 'video' ? <Video className="h-3.5 w-3.5 text-emerald-400" /> : <Phone className="h-3.5 w-3.5 text-emerald-400" />}
          {call.callMode === 'group' ? 'Group ' : ''}
          {call.callType === 'video' ? 'Video Call' : 'Audio Call'}
        </Badge>

        {call.callType === 'video' && localStream && localStream.getVideoTracks().length > 0 ? (
          <div className="w-44 h-44 rounded-2xl overflow-hidden border-2 border-emerald-500/60 shadow-xl bg-black">
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              className="w-full h-full object-cover -scale-x-100"
            />
          </div>
        ) : (
          <div className="relative">
            {call.status === 'ringing' && (
              <div className="absolute inset-0 rounded-full bg-emerald-500/20 animate-ping" />
            )}
            <Avatar className="h-24 w-24 border-4 border-slate-700 relative shadow-xl">
              <AvatarImage src={avatarSrc} alt={call.chatName} />
              <AvatarFallback className="bg-gradient-to-br from-emerald-500 to-teal-600 text-white text-2xl font-bold">
                {initials}
              </AvatarFallback>
            </Avatar>
          </div>
        )}

        <div className="space-y-2">
          <h2 className="text-xl font-bold tracking-tight text-white">{call.chatName}</h2>
          <div className="flex items-center justify-center gap-2 text-sm text-slate-300">
            {call.status === 'requesting_media' && <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />}
            {call.status === 'error' && <AlertCircle className="h-4 w-4 text-rose-400 shrink-0" />}
            <span className={call.status === 'error' ? 'text-rose-300 text-xs leading-relaxed' : ''}>
              {statusLabel}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-3">
          {call.status === 'error' && call.isAccepted && onRetryJoin && (
            <Button
              type="button"
              disabled={isEndingCall || isRetrying}
              aria-busy={isRetrying}
              onClick={onRetryJoin}
              className="h-12 px-6 rounded-full bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 disabled:cursor-not-allowed text-white font-semibold gap-2 shadow-lg shadow-emerald-600/30"
            >
              {isRetrying ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <RotateCcw className="h-4 w-4" />
              )}
              {isRetrying ? 'Retrying...' : 'Retry Join'}
            </Button>
          )}
          <Button
            type="button"
            disabled={isEndingCall || isRetrying}
            aria-busy={isEndingCall}
            onClick={onEndCall}
            className="h-12 px-7 rounded-full bg-rose-600 hover:bg-rose-700 disabled:opacity-60 disabled:cursor-not-allowed text-white font-semibold gap-2 shadow-lg shadow-rose-600/30"
          >
            {isEndingCall ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : (
              <PhoneOff className="h-5 w-5" />
            )}
            {isEndingCall
              ? call.status === 'error' || call.status === 'rejected' || call.status === 'busy' || call.status === 'missed'
                ? 'Closing...'
                : 'Cancelling...'
              : call.status === 'error' || call.status === 'rejected' || call.status === 'busy' || call.status === 'missed'
                ? 'Close'
                : 'Cancel Call'}
          </Button>
        </div>
      </div>
    </div>
  );
};
