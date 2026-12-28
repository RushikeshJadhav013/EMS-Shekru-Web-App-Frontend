import React, { useState } from 'react';
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  PhoneOff,
  LogOut,
  SwitchCamera,
  Volume2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { ScreenShareButton } from './ScreenShareButton';
import type { CallMode, CallType, MediaDeviceOption, ScreenShareState } from '@/types/calling';

interface CallControlsProps {
  callType: CallType;
  callMode?: CallMode;
  isMuted: boolean;
  isCameraOn: boolean;
  isScreenSharing: boolean;
  screenShareState: ScreenShareState;
  isScreenShareSupported: boolean;
  canSwitchCamera?: boolean;
  isAudioOutputSupported?: boolean;
  audioOutputs?: MediaDeviceOption[];
  selectedAudioOutputId?: string;
  onToggleMute: () => void;
  onToggleCamera: () => void;
  onStartScreenShare: () => void;
  onStopScreenShare: () => void;
  onSwitchCamera?: () => void;
  onSelectAudioOutput?: (deviceId: string) => void;
  onLeaveCall?: () => void;
  onEndCall?: () => void;
  canEndForEveryone?: boolean;
}

export const CallControls: React.FC<CallControlsProps> = ({
  callType,
  callMode = 'individual',
  isMuted,
  isCameraOn,
  isScreenSharing,
  screenShareState,
  isScreenShareSupported,
  canSwitchCamera = false,
  isAudioOutputSupported = false,
  audioOutputs = [],
  selectedAudioOutputId,
  onToggleMute,
  onToggleCamera,
  onStartScreenShare,
  onStopScreenShare,
  onSwitchCamera,
  onSelectAudioOutput,
  onLeaveCall,
  onEndCall,
  canEndForEveryone,
}) => {
  const [confirmEndGroupOpen, setConfirmEndGroupOpen] = useState(false);
  const isGroupCall = callMode === 'group';
  const showEndForEveryone =
    isGroupCall && Boolean(canEndForEveryone) && Boolean(onEndCall);
  const showIndividualEndCall = !isGroupCall && Boolean(onEndCall);
  const isGroupWithLeave = isGroupCall && Boolean(onLeaveCall);

  return (
    <div className="flex items-center justify-center px-3 pb-4 pt-2 shrink-0">
      <div className="flex flex-wrap items-center justify-center gap-2 sm:gap-3 px-4 py-2.5 rounded-full bg-slate-900/90 backdrop-blur-md border border-slate-700/80 shadow-2xl">
        {/* Mic Mute / Unmute */}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="icon"
              onClick={onToggleMute}
              aria-label={isMuted ? 'Unmute microphone' : 'Mute microphone'}
              aria-pressed={isMuted}
              className={cn(
                'h-11 w-11 rounded-full border transition-all',
                isMuted
                  ? 'bg-rose-500 hover:bg-rose-600 text-white border-rose-400'
                  : 'bg-slate-800/90 hover:bg-slate-700 text-slate-100 border-slate-700/80'
              )}
            >
              {isMuted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top" className="z-[70]">
            <p className="text-xs font-medium">{isMuted ? 'Unmute Microphone' : 'Mute Microphone'}</p>
          </TooltipContent>
        </Tooltip>

        {/* Camera ON / OFF (shown for video calls) */}
        {callType === 'video' && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                size="icon"
                onClick={onToggleCamera}
                aria-label={isCameraOn ? 'Turn camera off' : 'Turn camera on'}
                aria-pressed={isCameraOn}
                className={cn(
                  'h-11 w-11 rounded-full border transition-all',
                  !isCameraOn
                    ? 'bg-rose-500 hover:bg-rose-600 text-white border-rose-400'
                    : 'bg-slate-800/90 hover:bg-slate-700 text-slate-100 border-slate-700/80'
                )}
              >
                {isCameraOn ? <Video className="h-5 w-5" /> : <VideoOff className="h-5 w-5" />}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top" className="z-[70]">
              <p className="text-xs font-medium">{isCameraOn ? 'Turn Camera Off' : 'Turn Camera On'}</p>
            </TooltipContent>
          </Tooltip>
        )}

        {/* Screen Share (Video Calls) */}
        {callType === 'video' && (
          <ScreenShareButton
            isSharing={isScreenSharing}
            screenShareState={screenShareState}
            isSupported={isScreenShareSupported}
            onStart={onStartScreenShare}
            onStop={onStopScreenShare}
          />
        )}

        {/* Switch Camera where multiple cameras exist */}
        {callType === 'video' && canSwitchCamera && onSwitchCamera && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                size="icon"
                onClick={onSwitchCamera}
                aria-label="Switch camera"
                className="h-11 w-11 rounded-full bg-slate-800/90 hover:bg-slate-700 text-slate-100 border border-slate-700/80"
              >
                <SwitchCamera className="h-5 w-5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top" className="z-[70]">
              <p className="text-xs font-medium">Switch Camera</p>
            </TooltipContent>
          </Tooltip>
        )}

        {/* Audio Output Selection where supported */}
        {isAudioOutputSupported && audioOutputs.length > 0 && onSelectAudioOutput && (
          <DropdownMenu>
            <Tooltip>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    size="icon"
                    aria-label="Select audio output"
                    className="h-11 w-11 rounded-full bg-slate-800/90 hover:bg-slate-700 text-slate-100 border border-slate-700/80"
                  >
                    <Volume2 className="h-5 w-5" />
                  </Button>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent side="top" className="z-[70]">
                <p className="text-xs font-medium">Audio Output</p>
              </TooltipContent>
            </Tooltip>
            <DropdownMenuContent side="top" align="center" className="z-[70] w-60 rounded-xl bg-slate-900 border-slate-700 text-slate-100">
              <DropdownMenuLabel className="text-xs text-slate-400">Speaker Output</DropdownMenuLabel>
              {audioOutputs.map((device) => (
                <DropdownMenuItem
                  key={device.deviceId}
                  onClick={() => onSelectAudioOutput(device.deviceId)}
                  className={cn(
                    'text-xs cursor-pointer rounded-lg focus:bg-slate-800 focus:text-white',
                    selectedAudioOutputId === device.deviceId && 'bg-emerald-600/20 text-emerald-300 font-semibold'
                  )}
                >
                  <span className="truncate">{device.label}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        {/* Leave Call (Group Calls — available to all group call participants) */}
        {isGroupWithLeave && onLeaveCall && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                onClick={onLeaveCall}
                aria-label="Leave Call"
                className="h-11 px-4 rounded-full bg-amber-600 hover:bg-amber-700 text-white font-semibold gap-2 shadow-lg shadow-amber-600/25"
              >
                <LogOut className="h-4 w-4" />
                <span className="hidden sm:inline text-xs">Leave Call</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top" className="z-[70]">
              <p className="text-xs font-medium">Leave Call (others stay connected)</p>
            </TooltipContent>
          </Tooltip>
        )}

        {/* End Call (1:1 calls) or End for Everyone (Group creator only) */}
        {(showEndForEveryone || showIndividualEndCall) && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                onClick={() => {
                  if (showEndForEveryone) {
                    setConfirmEndGroupOpen(true);
                  } else {
                    onEndCall?.();
                  }
                }}
                aria-label={showEndForEveryone ? 'End Call for Everyone' : 'End Call'}
                className="h-11 px-5 rounded-full bg-rose-600 hover:bg-rose-700 text-white font-semibold gap-2 shadow-lg shadow-rose-600/30"
              >
                <PhoneOff className="h-5 w-5" />
                <span className="hidden sm:inline text-xs">
                  {showEndForEveryone ? 'End for Everyone' : 'End Call'}
                </span>
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top" className="z-[70]">
              <p className="text-xs font-medium">
                {showEndForEveryone ? 'End Call for Everyone' : 'End Call'}
              </p>
            </TooltipContent>
          </Tooltip>
        )}
      </div>

      {showEndForEveryone && (
        <AlertDialog open={confirmEndGroupOpen} onOpenChange={setConfirmEndGroupOpen}>
          <AlertDialogContent className="z-[80] bg-slate-900 border-slate-700 text-white">
            <AlertDialogHeader>
              <AlertDialogTitle>End group call for everyone?</AlertDialogTitle>
              <AlertDialogDescription className="text-slate-300">
                All remaining participants in this group call will be disconnected. Use &ldquo;Leave Call&rdquo; if you only want to leave yourself.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel className="bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700 hover:text-white">
                Cancel
              </AlertDialogCancel>
              <AlertDialogAction
                onClick={() => {
                  setConfirmEndGroupOpen(false);
                  onEndCall?.();
                }}
                className="bg-rose-600 hover:bg-rose-700 text-white"
              >
                End for Everyone
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </div>
  );
};
