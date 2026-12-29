import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MonitorUp, Users, VideoOff } from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { resolveSafeProfilePhotoUrl } from '@/lib/api';
import { logCallDiagnostic } from '@/services/calling/callDiagnostics';
import {
  buildMutedVideoOnlyStream,
  extractPrimaryVideoTrack,
  type FloatingPreviewSelection,
} from '@/services/calling/floatingCallPreview';

interface FloatingCallVideoPreviewProps {
  callId: string | number;
  selection: FloatingPreviewSelection;
  isGroup: boolean;
  isReconnecting: boolean;
}

/**
 * Permanently muted, video-only live preview for the floating call window.
 *
 * CRITICAL AUDIO SAFETY:
 * - Always wraps ONLY the existing live video track in a video-only MediaStream.
 * - Never includes microphone or screen-share audio tracks.
 * - Always enforces defaultMuted = true and muted = true BEFORE attaching srcObject.
 * - Never calls track.stop() on shared source tracks owned by the primary call renderer.
 */
export const FloatingCallVideoPreview: React.FC<FloatingCallVideoPreviewProps> = ({
  callId,
  selection,
  isGroup,
  isReconnecting,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const attachTokenRef = useRef(0);
  const [playbackFailedKey, setPlaybackFailedKey] = useState<string | null>(null);

  const primaryVideoTrack = useMemo(
    () => extractPrimaryVideoTrack(selection.sourceStream),
    [selection.sourceStream],
  );
  const trackId = primaryVideoTrack?.id ?? null;
  const previewKey = `${callId}:${selection.mode}:${selection.participantId ?? 'none'}:${trackId ?? 'none'}`;

  const videoOnlyStream = useMemo(() => {
    if (selection.mode === 'fallback' || !selection.sourceStream) {
      return null;
    }
    return buildMutedVideoOnlyStream(selection.sourceStream);
    // Recreate only when the actual source stream or track identity changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection.mode, selection.sourceStream, trackId]);

  const showVideo =
    (selection.mode === 'screen_share' || selection.mode === 'video') &&
    Boolean(videoOnlyStream) &&
    playbackFailedKey !== previewKey;

  useEffect(() => {
    if (selection.mode === 'screen_share') {
      logCallDiagnostic({
        callId,
        side: 'system',
        event: 'FLOATING_SCREEN_SHARE_PREVIEW',
        detail: { hasTrack: Boolean(trackId) },
      });
    } else if (selection.mode === 'video') {
      logCallDiagnostic({
        callId,
        side: 'system',
        event: 'FLOATING_PREVIEW_CHANGED',
        detail: { mode: 'video', hasTrack: Boolean(trackId) },
      });
    } else {
      logCallDiagnostic({
        callId,
        side: 'system',
        event: 'FLOATING_PREVIEW_FALLBACK',
        detail: { isReconnecting, isGroup },
      });
    }
  }, [callId, selection.mode, selection.participantId, trackId, isReconnecting, isGroup]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;

    const myToken = ++attachTokenRef.current;

    // Enforce permanently muted state BEFORE attaching any stream
    el.defaultMuted = true;
    el.muted = true;

    if (!showVideo || !videoOnlyStream) {
      if (el.srcObject) {
        el.srcObject = null;
      }
      return;
    }

    if (el.srcObject !== videoOnlyStream) {
      el.srcObject = videoOnlyStream;
    }

    const playPromise = el.play?.();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        if (attachTokenRef.current !== myToken) {
          return;
        }
        setPlaybackFailedKey(previewKey);
        logCallDiagnostic({
          callId,
          side: 'system',
          event: 'FLOATING_VIDEO_ATTACH_FAILED',
          detail: { mode: selection.mode },
        });
      });
    }

    return () => {
      // Clear ONLY the preview element's srcObject.
      // NEVER call stop() on the underlying shared MediaStreamTrack.
      if (el.srcObject) {
        el.srcObject = null;
      }
      logCallDiagnostic({
        callId,
        side: 'system',
        event: 'FLOATING_PREVIEW_CLEANUP',
        detail: { mode: selection.mode },
      });
    };
  }, [callId, previewKey, selection.mode, showVideo, videoOnlyStream]);

  return (
    <div
      data-testid="floating-call-video-preview"
      data-preview-mode={showVideo ? selection.mode : 'fallback'}
      className={cn(
        'relative w-full aspect-video rounded-xl overflow-hidden bg-slate-950 border border-slate-800/90 flex items-center justify-center select-none',
        selection.isSpeaking && !selection.isRemoteScreenSharing && 'ring-1 ring-emerald-400/70',
      )}
    >
      {showVideo ? (
        <video
          ref={(el) => {
            videoRef.current = el;
            if (el) {
              el.defaultMuted = true;
              el.muted = true;
            }
          }}
          autoPlay
          playsInline
          muted
          draggable={false}
          className={cn(
            'w-full h-full bg-slate-950 pointer-events-none',
            selection.objectFit === 'contain' ? 'object-contain' : 'object-cover',
          )}
        />
      ) : (
        <div className="flex flex-col items-center justify-center gap-1.5 p-3 text-center">
          {isGroup && !selection.isSpeaking ? (
            <div className="h-12 w-12 rounded-full bg-indigo-500/20 border border-indigo-400/40 flex items-center justify-center text-indigo-300">
              <Users className="h-6 w-6" />
            </div>
          ) : (
            <Avatar className="h-12 w-12 border border-slate-700 shadow-md">
              <AvatarImage
                src={resolveSafeProfilePhotoUrl(selection.avatar)}
                alt={selection.displayName}
                draggable={false}
              />
              <AvatarFallback className="bg-gradient-to-br from-emerald-500 to-teal-600 text-white text-sm font-bold">
                {selection.initials}
              </AvatarFallback>
            </Avatar>
          )}
          <span className="inline-flex items-center gap-1 text-[10px] text-slate-400">
            <VideoOff className="h-3 w-3" />
            {isReconnecting ? 'Reconnecting...' : 'Camera off'}
          </span>
        </div>
      )}

      {/* Compact Top Overlay Badges */}
      {(selection.isRemoteScreenSharing || selection.isLocalScreenSharing) && (
        <Badge className="absolute top-1.5 left-1.5 bg-emerald-600/90 hover:bg-emerald-600 text-white border-0 px-1.5 py-0 text-[10px] gap-1 shadow">
          <MonitorUp className="h-2.5 w-2.5" />
          <span className="truncate max-w-[180px]">
            {selection.screenShareLabel || 'Screen shared'}
          </span>
        </Badge>
      )}

      {/* Bottom Name Scrim when video is visible */}
      {showVideo && (
        <div className="absolute inset-x-0 bottom-0 px-2 py-1 bg-gradient-to-t from-black/80 via-black/35 to-transparent flex items-center justify-between gap-1 pointer-events-none">
          <span className="text-[11px] font-medium text-white truncate">
            {selection.displayName}
          </span>
          {selection.isSpeaking && (
            <span className="h-2 w-2 rounded-full bg-emerald-400 shrink-0" aria-label="Speaking" />
          )}
        </div>
      )}
    </div>
  );
};
