import React, { useEffect, useRef, useState } from 'react';
import { MonitorUp, StopCircle, Maximize2, Minimize2, Info } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { applySpeakerMuteToMediaElement, resolveRemoteMediaMuted } from '@/services/calling/speakerAudioControl';

interface ScreenSharePreviewProps {
  stream: MediaStream | null;
  presenterName: string;
  isLocalPresenter?: boolean;
  isSpeakerMuted?: boolean;
  displaySurface?: string;
  screenShareInfo?: string | null;
  isTransportConnected?: boolean;
  onStopSharing?: () => void;
  canStopRemoteSharing?: boolean;
  onStopRemoteSharing?: () => void;
  className?: string;
}

function formatSurfaceLabel(surface?: string): string {
  switch (surface) {
    case 'monitor':
      return 'Entire Screen';
    case 'window':
      return 'Application Window';
    case 'browser':
      return 'Browser Tab';
    default:
      return 'Shared Screen';
  }
}

export const ScreenSharePreview: React.FC<ScreenSharePreviewProps> = ({
  stream,
  presenterName,
  isLocalPresenter = true,
  isSpeakerMuted = false,
  displaySurface,
  screenShareInfo,
  isTransportConnected = false,
  onStopSharing,
  canStopRemoteSharing = false,
  onStopRemoteSharing,
  className,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [isExpanded, setIsExpanded] = useState(false);

  useEffect(() => {
    const el = videoRef.current;
    const nextStream = stream || null;
    if (el && el.srcObject !== nextStream) {
      el.srcObject = nextStream;
    }
  }, [stream]);

  return (
    <div
      className={cn(
        'relative flex flex-col w-full h-full rounded-2xl overflow-hidden bg-slate-950 border border-slate-700/80 shadow-2xl',
        isExpanded && 'fixed inset-3 z-[70]',
        className
      )}
    >
      {/* Google Meet-inspired Sharing Status Banner */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-slate-900/95 border-b border-slate-800">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="h-7 w-7 rounded-lg bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
            <MonitorUp className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="text-xs sm:text-sm font-semibold text-white truncate">
              {isLocalPresenter ? 'You are sharing your screen' : `${presenterName} is sharing their screen`}
            </p>
            <div className="flex items-center gap-2 text-[11px] text-slate-400">
              <span>{formatSurfaceLabel(displaySurface)}</span>
              {!isTransportConnected && isLocalPresenter && (
                <>
                  <span>•</span>
                  <span className="text-amber-300">Waiting for participant to join call</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Badge className="bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[10px] font-semibold">
            LIVE SCREEN
          </Badge>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => setIsExpanded((prev) => !prev)}
            aria-label={isExpanded ? 'Exit enlarged screen' : 'Enlarge shared screen'}
            className="h-8 w-8 rounded-full text-slate-300 hover:text-white hover:bg-slate-800"
          >
            {isExpanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </Button>
          {isLocalPresenter && onStopSharing && (
            <Button
              type="button"
              size="sm"
              onClick={onStopSharing}
              className="h-8 px-3 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold gap-1.5 shadow-md"
            >
              <StopCircle className="h-3.5 w-3.5" />
              Stop Sharing
            </Button>
          )}
          {!isLocalPresenter && canStopRemoteSharing && onStopRemoteSharing && (
            <Button
              type="button"
              size="sm"
              onClick={onStopRemoteSharing}
              className="h-8 px-3 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold gap-1.5 shadow-md"
            >
              <StopCircle className="h-3.5 w-3.5" />
              Stop Presenter
            </Button>
          )}
        </div>
      </div>

      {/* Main Shared Screen Canvas */}
      <div className="flex-1 min-h-0 relative flex items-center justify-center bg-black p-2">
        <video
          ref={(el) => {
            videoRef.current = el;
            if (el) {
              applySpeakerMuteToMediaElement(el, isLocalPresenter, isSpeakerMuted);
            }
          }}
          autoPlay
          playsInline
          muted={resolveRemoteMediaMuted(isLocalPresenter, isSpeakerMuted)}
          className="w-full h-full object-contain rounded-lg"
        />
      </div>

      {screenShareInfo && (
        <div className="px-4 py-1.5 bg-slate-900/90 border-t border-slate-800 flex items-center gap-2 text-[11px] text-slate-300">
          <Info className="h-3.5 w-3.5 text-sky-400 shrink-0" />
          <span className="truncate">{screenShareInfo}</span>
        </div>
      )}
    </div>
  );
};
