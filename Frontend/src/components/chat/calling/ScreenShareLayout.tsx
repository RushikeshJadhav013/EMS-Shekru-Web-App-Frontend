import React from 'react';
import { ScreenSharePreview } from './ScreenSharePreview';
import { CallParticipant } from './CallParticipant';
import type { CallParticipantInfo } from '@/types/calling';

interface ScreenShareLayoutProps {
  screenStream: MediaStream | null;
  presenterName: string;
  isLocalPresenter?: boolean;
  displaySurface?: string;
  screenShareInfo?: string | null;
  isTransportConnected?: boolean;
  participants: CallParticipantInfo[];
  audioOutputDeviceId?: string;
  isSpeakerMuted?: boolean;
  onStopSharing?: () => void;
  canStopRemoteSharing?: boolean;
  onStopRemoteSharing?: () => void;
}

/**
 * Google Meet-inspired presentation workspace:
 * - Prominent shared screen stage
 * - Side participant rail on desktop, responsive horizontal strip on tablet/mobile
 */
export const ScreenShareLayout: React.FC<ScreenShareLayoutProps> = ({
  screenStream,
  presenterName,
  isLocalPresenter = true,
  displaySurface,
  screenShareInfo,
  isTransportConnected = false,
  participants,
  audioOutputDeviceId,
  isSpeakerMuted = false,
  onStopSharing,
  canStopRemoteSharing = false,
  onStopRemoteSharing,
}) => {
  return (
    <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-3 p-3 sm:p-4 overflow-hidden">
      {/* Main Presentation Area */}
      <div className="flex-1 min-h-0 min-w-0">
        <ScreenSharePreview
          stream={screenStream}
          presenterName={presenterName}
          isLocalPresenter={isLocalPresenter}
          isSpeakerMuted={isSpeakerMuted}
          displaySurface={displaySurface}
          screenShareInfo={screenShareInfo}
          isTransportConnected={isTransportConnected}
          onStopSharing={onStopSharing}
          canStopRemoteSharing={canStopRemoteSharing}
          onStopRemoteSharing={onStopRemoteSharing}
        />
      </div>

      {/* Responsive Participant Filmstrip */}
      <div className="flex lg:flex-col gap-2.5 lg:w-64 xl:w-72 shrink-0 overflow-x-auto lg:overflow-y-auto custom-scrollbar pb-1 lg:pb-0">
        {participants.map((participant) => (
          <CallParticipant
            key={participant.userId}
            participant={participant}
            audioOutputDeviceId={audioOutputDeviceId}
            isSpeakerMuted={isSpeakerMuted}
            compact
            mirrored={Boolean(participant.isLocal)}
            className="w-44 sm:w-48 lg:w-full shrink-0"
          />
        ))}
      </div>
    </div>
  );
};
