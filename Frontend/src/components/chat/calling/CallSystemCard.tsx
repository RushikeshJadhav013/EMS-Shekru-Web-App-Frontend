import React from 'react';
import {
  AlertCircle,
  Phone,
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  Radio,
  Video,
} from 'lucide-react';
import { formatCallDuration } from '@/hooks/calling/useCallTimer';
import { formatInstantInIST } from '@/utils/istCalendar';
import { cn } from '@/lib/utils';
import type { ChatMessage } from '@/types';

interface CallSystemCardProps {
  message: ChatMessage;
  isOwn: boolean;
  isDark: boolean;
}

const NO_DURATION_OUTCOMES = new Set(['missed', 'rejected', 'cancelled', 'failed']);

/**
 * WhatsApp-inspired centered, non-editable system card for verified structured
 * in-chat call log messages.
 *
 * - Never renders raw JSON, internal IDs, or tokens.
 * - Uses neutral wording for unknown call types/outcomes and shared group records
 *   without per-user participant evidence.
 */
export const CallSystemCard: React.FC<CallSystemCardProps> = ({
  message,
  isOwn,
  isDark,
}) => {
  const log = message.callLog;
  const callType = log?.callType === 'video' ? 'video' : log?.callType === 'audio' ? 'audio' : 'unknown';
  const outcome = log?.outcome || 'unknown';
  const isGroup = log?.callMode === 'group';

  const isNegative =
    outcome === 'missed' ||
    outcome === 'rejected' ||
    outcome === 'cancelled' ||
    outcome === 'failed';
  const isOngoing = outcome === 'ongoing';

  // Only show incoming/outgoing arrow when direction is reliable (not ambiguous group records)
  const hasExplicitDirection = log?.direction === 'incoming' || log?.direction === 'outgoing';
  const isIncoming = log?.direction === 'incoming' || (!isGroup && !hasExplicitDirection && !isOwn);

  const baseTypeLabel =
    callType === 'video' ? 'Video Call' : callType === 'audio' ? 'Audio Call' : 'Call';
  const titleLabel = isGroup ? `Group ${baseTypeLabel}` : baseTypeLabel;

  const hasValidDuration =
    !NO_DURATION_OUTCOMES.has(outcome) &&
    typeof log?.durationSeconds === 'number' &&
    Number.isFinite(log.durationSeconds) &&
    log.durationSeconds >= 0;

  const outcomeLabel = (() => {
    switch (outcome) {
      case 'missed':
        return isGroup && !log?.participantStatus ? 'Call Ended' : 'Missed Call';
      case 'rejected':
        return 'Declined';
      case 'cancelled':
        return 'Cancelled';
      case 'failed':
        return 'Call Failed';
      case 'ongoing':
        return 'Ongoing';
      case 'ended':
        return hasValidDuration
          ? `Call Ended • ${formatCallDuration(log!.durationSeconds!)}`
          : 'Call Ended';
      case 'completed':
        return hasValidDuration
          ? `Completed • ${formatCallDuration(log!.durationSeconds!)}`
          : 'Completed';
      default:
        return hasValidDuration
          ? formatCallDuration(log!.durationSeconds!)
          : 'Call summary';
    }
  })();

  const timeLabel = formatInstantInIST(message.timestamp, 'h:mm a', message.displayTimeIst || '—');
  const ariaLabel = `${titleLabel} • ${outcomeLabel} • ${timeLabel}`;

  return (
    <div className="w-full flex justify-center my-2 px-2" data-testid="call-system-card">
      <div
        role="note"
        aria-label={ariaLabel}
        className={cn(
          'inline-flex items-center gap-3 px-4 py-2.5 rounded-2xl border shadow-sm max-w-full sm:max-w-md',
          isNegative
            ? isDark
              ? 'bg-rose-950/30 border-rose-800/50 text-rose-200'
              : 'bg-rose-50/85 border-rose-200 text-rose-800'
            : isOngoing
              ? isDark
                ? 'bg-emerald-950/30 border-emerald-700/60 text-emerald-200'
                : 'bg-emerald-50/90 border-emerald-200 text-emerald-800'
              : isDark
                ? 'bg-[#202c33] border-slate-700/70 text-slate-200'
                : 'bg-white/95 border-slate-200 text-slate-800',
        )}
      >
        <div
          className={cn(
            'h-8 w-8 rounded-full flex items-center justify-center shrink-0',
            isNegative
              ? 'bg-rose-500/15 text-rose-500'
              : isOngoing
                ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400'
                : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
          )}
        >
          {callType === 'video' ? (
            <Video className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Phone className="h-4 w-4" aria-hidden="true" />
          )}
        </div>

        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-semibold">
            {outcome === 'missed' ? (
              <PhoneMissed className="h-3.5 w-3.5 text-rose-500 shrink-0" aria-hidden="true" />
            ) : outcome === 'failed' ? (
              <AlertCircle className="h-3.5 w-3.5 text-rose-500 shrink-0" aria-hidden="true" />
            ) : isOngoing ? (
              <Radio className="h-3.5 w-3.5 text-emerald-500 shrink-0" aria-hidden="true" />
            ) : isGroup && !hasExplicitDirection ? null : isIncoming ? (
              <PhoneIncoming className="h-3.5 w-3.5 text-emerald-500 shrink-0" aria-hidden="true" />
            ) : (
              <PhoneOutgoing className="h-3.5 w-3.5 text-sky-500 shrink-0" aria-hidden="true" />
            )}
            <span className="truncate">{titleLabel}</span>
          </div>
          <div className="text-[11px] opacity-80 flex items-center gap-1.5 flex-wrap tabular-nums">
            <span>{outcomeLabel}</span>
            <span>•</span>
            <span>{timeLabel}</span>
          </div>
        </div>
      </div>
    </div>
  );
};
