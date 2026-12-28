import React from 'react';
import { MonitorUp, MonitorOff, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import type { ScreenShareState } from '@/types/calling';

interface ScreenShareButtonProps {
  isSharing: boolean;
  screenShareState: ScreenShareState;
  isSupported: boolean;
  isUnavailable?: boolean;
  remotePresenterName?: string | null;
  blockedMessage?: string;
  disabled?: boolean;
  onStart: () => void;
  onStop: () => void;
  compact?: boolean;
}

export const ScreenShareButton: React.FC<ScreenShareButtonProps> = ({
  isSharing,
  screenShareState,
  isSupported,
  isUnavailable = false,
  remotePresenterName = null,
  blockedMessage,
  disabled = false,
  onStart,
  onStop,
  compact = false,
}) => {
  const isRequesting = screenShareState === 'requesting';
  const isStopping = screenShareState === 'stopping';
  const isBlockedByRemote = !isSharing && Boolean(remotePresenterName);
  const showUnavailableLabel = !isSupported || (!isSharing && isUnavailable && !isBlockedByRemote);

  const buttonLabel = isStopping
    ? 'Stopping Screen Share'
    : isRequesting
      ? 'Starting Screen Share'
      : isSharing
        ? 'Stop Sharing'
        : isBlockedByRemote
          ? 'Another participant is sharing'
          : showUnavailableLabel
            ? 'Screen sharing temporarily unavailable'
            : 'Share Screen';

  const tooltipText = !isSupported
    ? 'Screen sharing temporarily unavailable on this device or browser'
    : isStopping
      ? 'Stopping Screen Share'
      : isRequesting
        ? 'Starting Screen Share'
        : isSharing
          ? 'Stop Sharing'
          : isBlockedByRemote
            ? blockedMessage || 'Another participant is already sharing their screen.'
            : showUnavailableLabel
              ? 'Screen sharing temporarily unavailable. Click to try again.'
              : 'Share Screen';

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          size={compact ? 'icon' : 'default'}
          disabled={disabled || !isSupported || isRequesting || isStopping || isBlockedByRemote}
          onClick={isSharing ? onStop : onStart}
          aria-label={buttonLabel}
          aria-pressed={isSharing}
          title={tooltipText}
          className={cn(
            'rounded-full transition-all duration-200 font-medium border',
            compact ? 'h-11 w-11' : 'h-11 px-4 gap-2',
            isSharing
              ? 'bg-emerald-500 hover:bg-emerald-600 text-white border-emerald-400 shadow-lg shadow-emerald-500/30'
              : 'bg-slate-800/90 hover:bg-slate-700 text-slate-100 border-slate-700/80 disabled:opacity-40'
          )}
        >
          {isRequesting || isStopping ? (
            <Loader2 className="h-5 w-5 animate-spin" />
          ) : isSharing ? (
            <MonitorOff className="h-5 w-5" />
          ) : (
            <MonitorUp className="h-5 w-5" />
          )}
          {!compact && (
            <span className="hidden sm:inline text-xs font-semibold">
              {buttonLabel}
            </span>
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" className="z-[70]">
        <p className="text-xs font-medium">{tooltipText}</p>
      </TooltipContent>
    </Tooltip>
  );
};
