import React from 'react';
import { Phone, Video, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import type { CallType } from '@/types/calling';

interface CallButtonProps {
  callType: CallType;
  isGroup?: boolean;
  disabled?: boolean;
  isLoading?: boolean;
  onClick: () => void;
  className?: string;
}

export const CallButton: React.FC<CallButtonProps> = ({
  callType,
  isGroup = false,
  disabled = false,
  isLoading = false,
  onClick,
  className,
}) => {
  const label =
    callType === 'video'
      ? isGroup
        ? 'Group Video Call'
        : 'Video Call'
      : isGroup
        ? 'Group Audio Call'
        : 'Audio Call';

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          disabled={disabled || isLoading}
          onClick={onClick}
          aria-label={label}
          className={cn(
            'h-9 w-9 rounded-full text-slate-500 dark:text-slate-300 hover:text-emerald-600 dark:hover:text-emerald-400 hover:bg-emerald-500/10 transition-colors disabled:opacity-40',
            className
          )}
        >
          {isLoading ? (
            <Loader2 className="h-[18px] w-[18px] animate-spin" />
          ) : callType === 'video' ? (
            <Video className="h-5 w-5" />
          ) : (
            <Phone className="h-[18px] w-[18px]" />
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" collisionPadding={8} className="z-[70]">
        <p className="text-xs font-medium">{label}</p>
      </TooltipContent>
    </Tooltip>
  );
};
