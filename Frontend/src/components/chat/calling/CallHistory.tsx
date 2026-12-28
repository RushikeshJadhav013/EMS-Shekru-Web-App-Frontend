import React from 'react';
import {
  Phone,
  Video,
  PhoneIncoming,
  PhoneOutgoing,
  PhoneMissed,
  Users,
  Clock,
  Info,
  RefreshCw,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useCall } from '@/contexts/CallContext';
import { useChat } from '@/contexts/ChatContext';
import { formatCallDuration } from '@/hooks/calling/useCallTimer';
import { formatISTChatSummaryTimestamp } from '@/utils/istCalendar';
import { cn } from '@/lib/utils';
import type { CallHistoryEntry } from '@/types/calling';

interface CallHistoryProps {
  isDark?: boolean;
  onSelectChat?: (chatId: string) => void;
}

function getOutcomeBadge(outcome: CallHistoryEntry['outcome']) {
  switch (outcome) {
    case 'completed':
      return { label: 'Completed', className: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30' };
    case 'missed':
      return { label: 'Missed', className: 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30' };
    case 'rejected':
      return { label: 'Rejected', className: 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30' };
    case 'busy':
      return { label: 'Busy', className: 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30' };
    case 'unavailable':
      return { label: 'Signaling Offline', className: 'bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/30' };
    case 'failed':
      return { label: 'Failed', className: 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30' };
    default:
      return { label: 'Cancelled', className: 'bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/30' };
  }
}

export const CallHistory: React.FC<CallHistoryProps> = ({ isDark = false, onSelectChat }) => {
  const {
    callHistory,
    isLoadingHistory,
    historyError,
    isPersistentHistorySupported,
    startCall,
    refreshCallHistory,
  } = useCall();
  const { chats } = useChat();

  const handleCallback = (entry: CallHistoryEntry) => {
    const targetChat = chats.find((c) => String(c.id) === String(entry.chatId));
    if (targetChat) {
      void startCall(targetChat, entry.callType);
      onSelectChat?.(String(targetChat.id));
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-y-auto px-4 py-3 space-y-3 custom-scrollbar">
      {!isPersistentHistorySupported && (
        <div
          className={cn(
            'rounded-xl border px-3 py-2.5 text-[11px] flex items-start gap-2',
            isDark
              ? 'bg-slate-800/60 border-slate-700 text-slate-300'
              : 'bg-slate-50 border-slate-200 text-slate-600'
          )}
        >
          <Info className="h-3.5 w-3.5 text-sky-500 shrink-0 mt-0.5" />
          <span>
            Session call log only. Server-persisted call history requires backend call APIs (
            <code className="font-mono">GET /calls/history</code>).
          </span>
        </div>
      )}

      <div className="flex items-center justify-between px-1">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          Recent Calls ({callHistory.length})
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={isLoadingHistory}
          onClick={() => {
            void refreshCallHistory();
          }}
          className="h-7 px-2 text-[11px] text-slate-400 hover:text-emerald-500 gap-1"
        >
          {isLoadingHistory ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <RefreshCw className="h-3 w-3" />
          )}
          Refresh
        </Button>
      </div>

      {historyError && (
        <div
          className={cn(
            'rounded-xl border px-3 py-2.5 text-[11px] flex items-center justify-between gap-2',
            isDark
              ? 'bg-rose-950/30 border-rose-800/50 text-rose-300'
              : 'bg-rose-50 border-rose-200 text-rose-700'
          )}
        >
          <div className="flex items-start gap-2 min-w-0">
            <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
            <span className="break-words">{historyError}</span>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isLoadingHistory}
            onClick={() => {
              void refreshCallHistory();
            }}
            className="h-7 px-2.5 text-[11px] shrink-0"
          >
            Retry
          </Button>
        </div>
      )}

      {isLoadingHistory && callHistory.length === 0 ? (
        <div className="flex flex-col items-center justify-center h-56 text-center px-4">
          <Loader2 className="h-7 w-7 text-emerald-500 animate-spin mb-3" />
          <p className={cn('text-sm font-semibold mb-1', isDark ? 'text-slate-100' : 'text-slate-900')}>
            Loading call history...
          </p>
        </div>
      ) : callHistory.length === 0 ? (
        <div className="flex flex-col items-center justify-center h-56 text-center px-4">
          <div className="p-4 rounded-2xl bg-slate-100 dark:bg-slate-800/60 mb-3">
            <Phone className="h-8 w-8 text-slate-400" />
          </div>
          <p className={cn('text-sm font-semibold mb-1', isDark ? 'text-slate-100' : 'text-slate-900')}>
            No calls yet
          </p>
          <p className={cn('text-xs leading-relaxed', isDark ? 'text-slate-400' : 'text-slate-500')}>
            Start an audio or video call from any conversation header to see call records here.
          </p>
        </div>
      ) : (
        <div className="space-y-1.5">
          {callHistory.map((entry) => {
            const badge = getOutcomeBadge(entry.outcome);
            const initials = entry.chatName
              .split(' ')
              .filter(Boolean)
              .slice(0, 2)
              .map((p) => p[0]?.toUpperCase() || '')
              .join('') || 'C';
            const canCallBack = chats.some((c) => String(c.id) === String(entry.chatId));

            return (
              <div
                key={entry.id}
                className={cn(
                  'flex items-center gap-3 p-3 rounded-xl border transition-colors',
                  isDark
                    ? 'bg-slate-900/50 border-slate-800 hover:bg-slate-800/60'
                    : 'bg-white border-slate-100 hover:bg-slate-50'
                )}
              >
                <Avatar className="h-10 w-10 shrink-0 border border-slate-200 dark:border-slate-700">
                  <AvatarImage src={entry.peerAvatar} alt={entry.chatName} />
                  <AvatarFallback className="bg-gradient-to-br from-emerald-500 to-teal-600 text-white text-xs font-bold">
                    {initials}
                  </AvatarFallback>
                </Avatar>

                <div className="flex-1 min-w-0 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className={cn('text-sm font-semibold truncate', isDark ? 'text-slate-100' : 'text-slate-900')}>
                      {entry.chatName}
                    </p>
                    <span className="text-[10px] text-slate-400 shrink-0">
                      {formatISTChatSummaryTimestamp(entry.startedAt, { fallback: '—' })}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    {entry.outcome === 'missed' ? (
                      <PhoneMissed className="h-3.5 w-3.5 text-rose-500" />
                    ) : entry.direction === 'incoming' ? (
                      <PhoneIncoming className="h-3.5 w-3.5 text-emerald-500" />
                    ) : (
                      <PhoneOutgoing className="h-3.5 w-3.5 text-sky-500" />
                    )}
                    <span className={cn('font-medium', isDark ? 'text-slate-300' : 'text-slate-600')}>
                      {entry.direction === 'incoming' ? 'Incoming' : 'Outgoing'}{' '}
                      {entry.callMode === 'group' ? 'Group ' : ''}
                      {entry.callType === 'video' ? 'Video' : 'Audio'}
                    </span>
                    {entry.callMode === 'group' && (
                      <span className="inline-flex items-center gap-0.5 text-slate-400">
                        <Users className="h-3 w-3" />
                        {entry.participantCount}
                      </span>
                    )}
                    <Badge variant="outline" className={cn('text-[10px] px-1.5 py-0 font-medium', badge.className)}>
                      {badge.label}
                    </Badge>
                    {entry.durationSeconds > 0 && (
                      <span className="inline-flex items-center gap-0.5 text-slate-400">
                        <Clock className="h-3 w-3" />
                        {formatCallDuration(entry.durationSeconds)}
                      </span>
                    )}
                  </div>
                </div>

                {canCallBack && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => handleCallback(entry)}
                    aria-label={`Call ${entry.chatName} back`}
                    className="h-9 w-9 rounded-full text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 shrink-0"
                  >
                    {entry.callType === 'video' ? (
                      <Video className="h-4 w-4" />
                    ) : (
                      <Phone className="h-4 w-4" />
                    )}
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
