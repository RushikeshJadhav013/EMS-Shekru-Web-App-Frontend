import React, { useEffect, useState } from 'react';
import { Loader2, Phone, PhoneOff, Video, Users, Volume2 } from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { callRingtoneService } from '@/services/calling/callRingtoneService';
import { logCallDiagnostic } from '@/services/calling/callDiagnostics';
import { resolveSafeProfilePhotoUrl } from '@/lib/api';
import type { CallSession } from '@/types/calling';

interface IncomingCallModalProps {
  call: CallSession | null;
  onAccept: () => void;
  onReject: () => void;
  isProcessing?: boolean;
  processingAction?: 'accept' | 'reject' | null;
}

export const IncomingCallModal: React.FC<IncomingCallModalProps> = ({
  call,
  onAccept,
  onReject,
  isProcessing = false,
  processingAction = null,
}) => {
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);

  useEffect(() => {
    return callRingtoneService.subscribeAutoplayBlocked(setAutoplayBlocked);
  }, []);

  const callIdForDiag = call?.backendCallId ?? call?.callId;
  const callTypeForDiag = call?.callType;
  const callModeForDiag = call?.callMode;

  useEffect(() => {
    if (!callIdForDiag) return;
    logCallDiagnostic({
      callId: callIdForDiag,
      side: 'receiver',
      event: 'INCOMING_MODAL_MOUNTED',
      detail: { callType: callTypeForDiag, callMode: callModeForDiag },
    });
    return () => {
      logCallDiagnostic({
        callId: callIdForDiag,
        side: 'receiver',
        event: 'INCOMING_MODAL_UNMOUNTED',
        detail: { callType: callTypeForDiag, callMode: callModeForDiag },
      });
    };
  }, [callIdForDiag, callTypeForDiag, callModeForDiag]);

  if (!call) return null;

  const initials = call.callerName
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('') || 'U';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Incoming ${call.callType === 'video' ? 'Video' : 'Audio'} Call from ${call.callerName}`}
      className="fixed inset-0 z-[70] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200"
    >
      <div className="w-full max-w-md rounded-3xl border border-slate-700/80 bg-[#111b21] text-white overflow-hidden shadow-2xl">
        <div className="p-7 flex flex-col items-center text-center space-y-5 bg-gradient-to-b from-[#1f2c33] to-[#111b21]">
          <Badge className="bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 px-3 py-1 text-xs font-semibold gap-1.5">
            {call.callType === 'video' ? <Video className="h-3.5 w-3.5" /> : <Phone className="h-3.5 w-3.5" />}
            Incoming {call.callMode === 'group' ? 'Group ' : ''}
            {call.callType === 'video' ? 'Video' : 'Audio'} Call
          </Badge>

          <div className="relative">
            <div className="absolute inset-0 rounded-full bg-emerald-500/25 animate-ping" />
            <Avatar className="h-24 w-24 border-4 border-emerald-500/70 relative shadow-xl">
              <AvatarImage
                src={resolveSafeProfilePhotoUrl(call.callerAvatar)}
                alt={call.callerName}
              />
              <AvatarFallback className="bg-gradient-to-br from-emerald-500 to-teal-600 text-white text-2xl font-bold">
                {initials}
              </AvatarFallback>
            </Avatar>
          </div>

          <div className="space-y-1.5">
            <h2 className="text-xl font-bold text-white tracking-tight">
              {call.callMode === 'group' ? call.chatName : call.callerName}
            </h2>
            <p className="text-sm text-slate-300">
              {call.callMode === 'group' ? (
                <span className="inline-flex items-center gap-1.5">
                  <Users className="h-3.5 w-3.5 text-emerald-400" />
                  <span>
                    {call.callerName} invited you • {call.participants.length} participants
                  </span>
                </span>
              ) : (
                'Staffly incoming call'
              )}
            </p>
          </div>

          {autoplayBlocked && (
            <button
              type="button"
              onClick={() => callRingtoneService.retryPlay()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-amber-500/15 border border-amber-500/40 text-amber-200 text-xs font-medium hover:bg-amber-500/25 transition-colors"
            >
              <Volume2 className="h-3.5 w-3.5" />
              Tap to enable ringtone sound
            </button>
          )}

          <div className="flex items-center justify-center gap-8 pt-3 w-full">
            <div className="flex flex-col items-center gap-2">
              <Button
                type="button"
                size="icon"
                disabled={isProcessing}
                aria-busy={isProcessing && processingAction === 'reject'}
                onClick={onReject}
                aria-label="Reject call"
                className="h-14 w-14 rounded-full bg-rose-600 hover:bg-rose-700 disabled:opacity-60 disabled:cursor-not-allowed text-white shadow-lg shadow-rose-600/30 transition-transform active:scale-95"
              >
                {isProcessing && processingAction === 'reject' ? (
                  <Loader2 className="h-6 w-6 animate-spin" />
                ) : (
                  <PhoneOff className="h-6 w-6" />
                )}
              </Button>
              <span className="text-xs font-medium text-slate-300">
                {isProcessing && processingAction === 'reject' ? 'Declining...' : 'Decline'}
              </span>
            </div>

            <div className="flex flex-col items-center gap-2">
              <Button
                type="button"
                size="icon"
                disabled={isProcessing}
                aria-busy={isProcessing && processingAction === 'accept'}
                onClick={onAccept}
                aria-label="Accept call"
                className="h-14 w-14 rounded-full bg-emerald-500 hover:bg-emerald-600 disabled:opacity-60 disabled:cursor-not-allowed text-white shadow-lg shadow-emerald-500/30 transition-transform active:scale-95"
              >
                {isProcessing && processingAction === 'accept' ? (
                  <Loader2 className="h-6 w-6 animate-spin" />
                ) : call.callType === 'video' ? (
                  <Video className="h-6 w-6" />
                ) : (
                  <Phone className="h-6 w-6" />
                )}
              </Button>
              <span className="text-xs font-medium text-emerald-300">
                {isProcessing && processingAction === 'accept' ? 'Joining...' : 'Accept'}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
