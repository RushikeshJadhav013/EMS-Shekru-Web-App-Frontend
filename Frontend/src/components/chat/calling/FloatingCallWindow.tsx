import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  GripHorizontal,
  LogOut,
  Maximize2,
  Mic,
  MicOff,
  MonitorUp,
  Phone,
  PhoneOff,
  PictureInPicture2,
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
import {
  clampFloatingCallPosition,
  computeDragPosition,
  computeInitialBottomRightPosition,
  computeKeyboardMovePosition,
  floatingCallPositionStore,
  getVisibleViewportRect,
  hasExceededDragThreshold,
  isInteractiveControlTarget,
  type FloatingCallPoint,
  type PanelSize,
} from '@/services/calling/floatingCallPosition';
import { resolveFloatingPreviewSelection } from '@/services/calling/floatingCallPreview';
import { FloatingCallVideoPreview } from './FloatingCallVideoPreview';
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
  onPopOut?: () => void;
  isPiPOpening?: boolean;
  canPopOut?: boolean;
  onToggleMute: () => void;
  onToggleSpeakerMute: () => void;
  onToggleCamera?: () => void;
  onLeaveCall?: () => void;
  onEndCall?: () => void;
}

interface ActiveDragState {
  pointerId: number;
  startPoint: FloatingCallPoint;
  startPointer: FloatingCallPoint;
  hasDragged: boolean;
  captureTarget: HTMLElement | null;
}

/**
 * Compact, draggable, viewport-clamped floating active-call window shown in
 * the bottom-right corner while the active call screen is minimized.
 *
 * - Owns NO LiveKit room and NO audio playback sinks (those remain mounted
 *   once inside CallModalHost).
 * - Renders ONLY a permanently muted, video-only preview via
 *   FloatingCallVideoPreview when video or remote screen share is active.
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
  onPopOut,
  isPiPOpening = false,
  canPopOut = false,
  onToggleMute,
  onToggleSpeakerMute,
  onToggleCamera,
  onLeaveCall,
  onEndCall,
}) => {
  const panelRef = useRef<HTMLElement | null>(null);
  const activeDragRef = useRef<ActiveDragState | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const positionRef = useRef<FloatingCallPoint | null>(null);
  const speakerStateRef = useRef<{ participantId: string | null; switchedAtMs: number }>({
    participantId: null,
    switchedAtMs: 0,
  });

  const [isDragging, setIsDragging] = useState(false);
  const [position, setPosition] = useState<FloatingCallPoint | null>(() =>
    floatingCallPositionStore.get(call.callId),
  );

  const display = resolveFloatingCallDisplayInfo(call, formattedDuration, isLocalScreenSharing);
  const callIdForDiag = call.backendCallId ?? call.callId;
  const shouldShowVideoPreview = display.isVideo || Boolean(call.remoteScreenShare?.stream);

  const previewSelection = useMemo(() => {
    const selection = resolveFloatingPreviewSelection(call, {
      isLocalScreenSharing,
      previousParticipantId: speakerStateRef.current.participantId,
      lastSpeakerSwitchAtMs: speakerStateRef.current.switchedAtMs,
    });
    return selection;
  }, [call, isLocalScreenSharing]);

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

  const measurePanelSize = useCallback((): PanelSize => {
    const rect = panelRef.current?.getBoundingClientRect();
    return {
      width: rect && rect.width > 0 ? rect.width : shouldShowVideoPreview ? 320 : 316,
      height: rect && rect.height > 0 ? rect.height : shouldShowVideoPreview ? 276 : 124,
    };
  }, [shouldShowVideoPreview]);

  const applyPositionToDom = useCallback((next: FloatingCallPoint) => {
    positionRef.current = next;
    const el = panelRef.current;
    if (el) {
      el.style.left = `${next.x}px`;
      el.style.top = `${next.y}px`;
      el.style.right = 'auto';
      el.style.bottom = 'auto';
    }
  }, []);

  const commitPosition = useCallback(
    (next: FloatingCallPoint) => {
      applyPositionToDom(next);
      setPosition(next);
      floatingCallPositionStore.set(call.callId, next);
    },
    [applyPositionToDom, call.callId],
  );

  const clampAndCommitCurrentPosition = useCallback(
    (logIfClamped = false) => {
      const viewport = getVisibleViewportRect();
      const panelSize = measurePanelSize();
      const base =
        positionRef.current ??
        floatingCallPositionStore.get(call.callId) ??
        computeInitialBottomRightPosition(viewport, panelSize);
      const { point, clamped } = clampFloatingCallPosition(base, viewport, panelSize);
      commitPosition(point);
      if (clamped && logIfClamped) {
        logCallDiagnostic({
          callId: callIdForDiag,
          side: 'system',
          event: 'FLOATING_POSITION_CLAMPED',
        });
      }
    },
    [call.callId, callIdForDiag, commitPosition, measurePanelSize],
  );

  // Initialize position before first paint (restoring same-call position or bottom-right)
  useLayoutEffect(() => {
    const viewport = getVisibleViewportRect();
    const panelSize = measurePanelSize();
    const saved = floatingCallPositionStore.get(call.callId);
    const initial = saved
      ? clampFloatingCallPosition(saved, viewport, panelSize).point
      : computeInitialBottomRightPosition(viewport, panelSize);
    positionRef.current = initial;
    applyPositionToDom(initial);
    setPosition(initial);
    floatingCallPositionStore.set(call.callId, initial);
  }, [applyPositionToDom, call.callId, measurePanelSize]);

  // Mount/unmount diagnostics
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

  const finishDrag = useCallback(
    (commit: boolean) => {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      const drag = activeDragRef.current;
      activeDragRef.current = null;
      if (drag?.captureTarget) {
        try {
          if (drag.captureTarget.hasPointerCapture?.(drag.pointerId)) {
            drag.captureTarget.releasePointerCapture(drag.pointerId);
          }
        } catch {
          // Ignore safe release errors
        }
      }
      setIsDragging(false);
      if (commit && positionRef.current) {
        commitPosition(positionRef.current);
      }
    },
    [commitPosition],
  );

  // Re-clamp on panel size changes, window resize, visualViewport changes, and cancel drag on blur
  useEffect(() => {
    const scheduleClamp = () => {
      if (rafIdRef.current !== null) return;
      rafIdRef.current = requestAnimationFrame(() => {
        rafIdRef.current = null;
        clampAndCommitCurrentPosition(true);
      });
    };

    const handleBlur = () => {
      if (activeDragRef.current) {
        finishDrag(true);
      }
    };

    window.addEventListener('resize', scheduleClamp);
    window.addEventListener('blur', handleBlur);
    const vv = window.visualViewport;
    if (vv) {
      vv.addEventListener('resize', scheduleClamp);
      vv.addEventListener('scroll', scheduleClamp);
    }

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && panelRef.current) {
      resizeObserver = new ResizeObserver(() => {
        if (!activeDragRef.current) {
          scheduleClamp();
        }
      });
      resizeObserver.observe(panelRef.current);
    }

    return () => {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      window.removeEventListener('resize', scheduleClamp);
      window.removeEventListener('blur', handleBlur);
      if (vv) {
        vv.removeEventListener('resize', scheduleClamp);
        vv.removeEventListener('scroll', scheduleClamp);
      }
      resizeObserver?.disconnect();
      if (activeDragRef.current) {
        finishDrag(false);
      }
    };
  }, [clampAndCommitCurrentPosition, finishDrag]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Only primary mouse button or touch/pen primary contact
    if (e.pointerType === 'mouse' && e.button !== 0) {
      return;
    }
    if (activeDragRef.current !== null) {
      return;
    }
    if (isInteractiveControlTarget(e.target)) {
      return;
    }
    const viewport = getVisibleViewportRect();
    const panelSize = measurePanelSize();
    const startPoint =
      positionRef.current ??
      position ??
      computeInitialBottomRightPosition(viewport, panelSize);

    const captureTarget = e.currentTarget;
    try {
      captureTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // Ignore pointer capture errors on synthetic events
    }

    activeDragRef.current = {
      pointerId: e.pointerId,
      startPoint,
      startPointer: { x: e.clientX, y: e.clientY },
      hasDragged: false,
      captureTarget,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = activeDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) {
      return;
    }
    const currentPointer = { x: e.clientX, y: e.clientY };
    if (!drag.hasDragged) {
      if (!hasExceededDragThreshold(drag.startPointer, currentPointer)) {
        return;
      }
      drag.hasDragged = true;
      setIsDragging(true);
    }

    const viewport = getVisibleViewportRect();
    const panelSize = measurePanelSize();
    const nextPoint = computeDragPosition(
      drag.startPoint,
      drag.startPointer,
      currentPointer,
      viewport,
      panelSize,
    );

    positionRef.current = nextPoint;
    if (rafIdRef.current === null) {
      rafIdRef.current = requestAnimationFrame(() => {
        rafIdRef.current = null;
        if (positionRef.current) {
          applyPositionToDom(positionRef.current);
        }
      });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = activeDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) {
      return;
    }
    finishDrag(drag.hasDragged);
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = activeDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) {
      return;
    }
    finishDrag(false);
  };

  const handleDragKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget) {
      return;
    }
    const viewport = getVisibleViewportRect();
    const panelSize = measurePanelSize();
    const current =
      positionRef.current ??
      position ??
      computeInitialBottomRightPosition(viewport, panelSize);
    const next = computeKeyboardMovePosition(current, e.key, viewport, panelSize);
    if (!next) {
      return;
    }
    e.preventDefault();
    commitPosition(next);
  };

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

  const floatingStyle: React.CSSProperties = position
    ? { left: position.x, top: position.y }
    : { right: 16, bottom: 16 };

  return (
    <aside
      ref={panelRef}
      role="region"
      aria-label={`Active ${display.isGroup ? 'group ' : ''}${display.isVideo ? 'video' : 'audio'} call with ${display.displayName}`}
      data-testid="floating-call-window"
      data-dragging={isDragging ? 'true' : 'false'}
      style={floatingStyle}
      className={cn(
        'fixed z-[60] w-[calc(100vw-2rem)] max-w-[336px]',
        'rounded-2xl border border-slate-700/80 bg-[#111b21]/95 text-white shadow-2xl backdrop-blur-md',
        'p-2.5 sm:p-3 transition-shadow motion-reduce:transition-none',
        isDragging && 'shadow-[0_20px_50px_rgba(0,0,0,0.65)] ring-1 ring-emerald-500/40 select-none',
      )}
    >
      {/* Draggable Header Bar */}
      <div
        data-testid="floating-call-drag-handle"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onLostPointerCapture={handlePointerCancel}
        className={cn(
          'flex items-center gap-2 min-w-0 select-none touch-none rounded-lg',
          isDragging ? 'cursor-grabbing' : 'cursor-grab',
        )}
      >
        {/* Keyboard-accessible Grip Handle */}
        <div
          role="button"
          tabIndex={0}
          onKeyDown={handleDragKeyDown}
          aria-label="Move floating call window. Use arrow keys to reposition, Home to reset to bottom-right."
          title="Drag to move (Arrow keys, Home to reset)"
          className="h-7 w-5 shrink-0 flex items-center justify-center rounded text-slate-400 hover:text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
        >
          <GripHorizontal className="h-4 w-4" />
        </div>

        {/* Compact Avatar in Header (only for audio-only layout) */}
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
                  draggable={false}
                />
                <AvatarFallback className="bg-gradient-to-br from-emerald-500 to-teal-600 text-white text-xs font-bold">
                  {display.initials}
                </AvatarFallback>
              </Avatar>
            )}
            <span
              className={cn(
                'absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#111b21]',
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

        {/* Title & Status */}
        <div className="flex-1 min-w-0">
          <p className="text-xs sm:text-sm font-semibold text-white truncate" title={display.displayName}>
            {display.displayName}
          </p>
          <div className="flex items-center flex-wrap gap-1.5 text-[11px] text-slate-300">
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
          {!shouldShowVideoPreview && display.isScreenSharingActive && display.screenShareLabel && (
            <p className="flex items-center gap-1 text-[10px] text-emerald-300 mt-0.5 truncate">
              <MonitorUp className="h-3 w-3 shrink-0" />
              <span className="truncate">{display.screenShareLabel}</span>
            </p>
          )}
        </div>

        {/* Pop Out & Restore Buttons (excluded from drag) */}
        {onPopOut && canPopOut && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                data-no-drag="true"
                disabled={isPiPOpening}
                onClick={onPopOut}
                aria-label="Pop out call"
                className="h-8 w-8 rounded-full text-slate-200 hover:text-white hover:bg-slate-800 shrink-0"
              >
                <PictureInPicture2 className="h-4 w-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top" className="z-[70]">
              <p className="text-xs font-medium">
                {isPiPOpening ? 'Opening Picture-in-Picture...' : 'Pop out call'}
              </p>
            </TooltipContent>
          </Tooltip>
        )}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              data-no-drag="true"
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

      {/* Permanently Muted Live Video / Screen-Share Preview */}
      {shouldShowVideoPreview && (
        <div className="mt-2">
          <FloatingCallVideoPreview
            callId={call.callId}
            selection={previewSelection}
            isGroup={display.isGroup}
            isReconnecting={display.isReconnecting}
          />
        </div>
      )}

      {/* Compact Control Row */}
      <div
        data-no-drag="true"
        className="mt-2.5 pt-2 border-t border-slate-800/90 flex items-center justify-between gap-1.5"
      >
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
