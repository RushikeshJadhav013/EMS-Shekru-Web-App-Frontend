import React, { useEffect, useMemo, useState } from 'react';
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
  Search,
  X,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/contexts/AuthContext';
import { useCall } from '@/contexts/CallContext';
import { useChat } from '@/contexts/ChatContext';
import { formatCallDuration } from '@/hooks/calling/useCallTimer';
import {
  CALL_HISTORY_PAGE_SIZE,
  filterAndPaginateCallHistory,
  resolveCallHistoryDisplayInfo,
  type CallHistoryFilterType,
} from '@/services/calling/participantResolution';
import { callApiService } from '@/services/calling/callApi';
import { formatInstantInIST, formatISTChatSummaryTimestamp } from '@/utils/istCalendar';
import { cn } from '@/lib/utils';
import type { Chat, User } from '@/types';
import type { CallHistoryEntry, CallSession, CallType } from '@/types/calling';

interface CallHistoryProps {
  isDark?: boolean;
  onSelectChat?: (chatId: string) => void;
}

export interface CallHistoryViewProps {
  isDark?: boolean;
  onSelectChat?: (chatId: string) => void;
  callHistory: CallHistoryEntry[];
  chats: Chat[];
  availableUsers: User[];
  currentUserId?: string | number | null;
  activeCall: CallSession | null;
  isLoadingHistory: boolean;
  historyError: string | null;
  isPersistentHistorySupported: boolean;
  isDeleteHistorySupported?: boolean;
  onRefresh: () => void;
  onStartCall: (chat: Chat, callType: CallType) => void;
}

const EMPTY_CACHE = {
  get: () => undefined,
};

function getOutcomeBadge(outcome: CallHistoryEntry['outcome'], callStatus?: string) {
  switch (outcome) {
    case 'completed':
      return {
        label: 'Completed',
        className: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
      };
    case 'ongoing':
      return (callStatus || '').toLowerCase() === 'ringing'
        ? {
            label: 'Ringing',
            className: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
          }
        : {
            label: 'Ongoing',
            className: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30',
          };
    case 'missed':
      return {
        label: 'Missed',
        className: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
      };
    case 'rejected':
      return {
        label: 'Rejected',
        className: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
      };
    case 'busy':
      return {
        label: 'Busy',
        className: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
      };
    case 'unavailable':
      return {
        label: 'Signaling Offline',
        className: 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30',
      };
    case 'failed':
      return {
        label: 'Failed',
        className: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
      };
    default:
      return {
        label: 'Cancelled',
        className: 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30',
      };
  }
}

export const CallHistoryView: React.FC<CallHistoryViewProps> = ({
  isDark = false,
  onSelectChat,
  callHistory,
  chats,
  availableUsers,
  currentUserId,
  activeCall,
  isLoadingHistory,
  historyError,
  isPersistentHistorySupported,
  isDeleteHistorySupported = false,
  onRefresh,
  onStartCall,
}) => {
  const [filterType, setFilterType] = useState<CallHistoryFilterType>('all');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [brokenAvatarKeys, setBrokenAvatarKeys] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    setCurrentPage(1);
  }, [filterType, debouncedSearch]);

  const resolvedEntries = useMemo(
    () =>
      callHistory.map((entry) => {
        const displayInfo = resolveCallHistoryDisplayInfo(entry, {
          currentUserId,
          sources: {
            chats,
            availableUsers,
            employeeCache: EMPTY_CACHE,
          },
        });
        return {
          ...entry,
          chatName: displayInfo.displayName,
          peerUserId: displayInfo.peerUserId ?? entry.peerUserId,
          peerAvatar: displayInfo.peerAvatar || entry.peerAvatar,
          isPeerResolved: Boolean(displayInfo.isPeerResolved || entry.isPeerResolved),
        };
      }),
    [availableUsers, callHistory, chats, currentUserId],
  );

  const { filtered, paged, totalPages, safePage } = useMemo(
    () =>
      filterAndPaginateCallHistory(resolvedEntries, {
        filter: filterType,
        searchQuery: debouncedSearch,
        page: currentPage,
        pageSize: CALL_HISTORY_PAGE_SIZE,
      }),
    [currentPage, debouncedSearch, filterType, resolvedEntries],
  );

  const hasBlockingCall = Boolean(
    activeCall && !['error', 'ended', 'rejected', 'missed'].includes(activeCall.status),
  );

  const handleCallback = (entry: CallHistoryEntry) => {
    if (hasBlockingCall) return;
    if (!entry.chatId || (!entry.isPeerResolved && entry.callMode !== 'group')) {
      return;
    }
    const targetChat = chats.find((c) => String(c.id) === String(entry.chatId));
    if (targetChat) {
      onStartCall(targetChat, entry.callType);
      onSelectChat?.(String(targetChat.id));
    }
  };

  void isDeleteHistorySupported;

  const rangeStart = filtered.length === 0 ? 0 : (safePage - 1) * CALL_HISTORY_PAGE_SIZE + 1;
  const rangeEnd = Math.min(safePage * CALL_HISTORY_PAGE_SIZE, filtered.length);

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

      {/* Search and filter controls (client-side over loaded calls) */}
      <div className="space-y-2">
        <div className="relative">
          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <Input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search calls by employee or group..."
            aria-label="Search call history"
            className={cn(
              'h-8 pl-8 pr-8 text-xs rounded-xl border focus-visible:ring-2 focus-visible:ring-emerald-500',
              isDark
                ? 'bg-slate-800/60 border-slate-700 text-slate-100 placeholder:text-slate-400'
                : 'bg-slate-50 border-slate-200 text-slate-900 placeholder:text-slate-400'
            )}
          />
          {searchInput && (
            <button
              type="button"
              onClick={() => setSearchInput('')}
              aria-label="Clear call history search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              { id: 'all', label: 'All Calls' },
              { id: 'missed', label: 'Missed' },
              { id: 'incoming', label: 'Incoming' },
              { id: 'outgoing', label: 'Outgoing' },
              { id: 'audio', label: 'Audio' },
              { id: 'video', label: 'Video' },
            ] as const
          ).map((item) => {
            const active = filterType === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setFilterType(item.id)}
                aria-pressed={active}
                className={cn(
                  'px-2.5 py-1 rounded-full text-[10px] font-semibold border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500',
                  active
                    ? 'bg-emerald-500 border-emerald-500 text-white'
                    : isDark
                      ? 'bg-slate-800/60 border-slate-700 text-slate-300 hover:bg-slate-800'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                )}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex items-center justify-between px-1 gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          {filtered.length === callHistory.length
            ? `Recent Calls (${callHistory.length})`
            : `Showing ${filtered.length} of ${callHistory.length} loaded calls`}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={isLoadingHistory}
          onClick={onRefresh}
          className="h-7 px-2 text-[11px] text-slate-400 hover:text-emerald-500 gap-1 focus-visible:ring-2 focus-visible:ring-emerald-500"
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
            onClick={onRefresh}
            className="h-7 px-2.5 text-[11px] shrink-0"
          >
            Retry
          </Button>
        </div>
      )}

      {isLoadingHistory && callHistory.length === 0 ? (
        <div className="space-y-2 py-2" aria-label="Loading call history">
          {[1, 2, 3, 4].map((idx) => (
            <div
              key={`call-skel-${idx}`}
              className={cn(
                'flex items-center gap-3 p-3 rounded-xl border animate-pulse',
                isDark ? 'bg-slate-900/50 border-slate-800' : 'bg-white border-slate-100'
              )}
            >
              <div className="h-10 w-10 rounded-full bg-slate-200 dark:bg-slate-700 shrink-0" />
              <div className="flex-1 space-y-2 min-w-0">
                <div className="flex justify-between gap-2">
                  <div className="h-3.5 w-32 rounded bg-slate-200 dark:bg-slate-700" />
                  <div className="h-3 w-12 rounded bg-slate-200 dark:bg-slate-700" />
                </div>
                <div className="h-3 w-44 rounded bg-slate-200 dark:bg-slate-700" />
              </div>
            </div>
          ))}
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
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center h-48 text-center px-4">
          <p className={cn('text-sm font-semibold mb-1', isDark ? 'text-slate-100' : 'text-slate-900')}>
            No matching calls
          </p>
          <p className={cn('text-xs mb-3', isDark ? 'text-slate-400' : 'text-slate-500')}>
            Try clearing your search or switching call filters.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setFilterType('all');
              setSearchInput('');
            }}
            className="h-7 px-3 text-xs rounded-xl"
          >
            Reset Filters
          </Button>
        </div>
      ) : (
        <>
          <div className="space-y-1.5">
            {paged.map((entry) => {
              const badge = getOutcomeBadge(entry.outcome, entry.callStatus);
              const initials =
                entry.chatName
                  .split(' ')
                  .filter(Boolean)
                  .slice(0, 2)
                  .map((p) => p[0]?.toUpperCase() || '')
                  .join('') || 'C';
              const targetChat = chats.find((c) => String(c.id) === String(entry.chatId));
              const canCallBack = Boolean(
                targetChat &&
                  (entry.isPeerResolved || entry.callMode === 'group') &&
                  !hasBlockingCall,
              );
              const avatarBroken = brokenAvatarKeys.has(entry.id);
              const formattedIstFull = formatInstantInIST(
                entry.startedAt,
                'dd MMM yyyy, hh:mm:ss a',
                'Timestamp unavailable',
              );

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
                    {entry.peerAvatar && !avatarBroken ? (
                      <AvatarImage
                        src={entry.peerAvatar}
                        alt={entry.chatName}
                        onError={() => {
                          setBrokenAvatarKeys((prev) => {
                            const next = new Set(prev);
                            next.add(entry.id);
                            return next;
                          });
                        }}
                      />
                    ) : null}
                    <AvatarFallback className="bg-gradient-to-br from-emerald-500 to-teal-600 text-white text-xs font-bold">
                      {initials}
                    </AvatarFallback>
                  </Avatar>

                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <p
                        title={entry.chatName}
                        className={cn('text-sm font-semibold truncate', isDark ? 'text-slate-100' : 'text-slate-900')}
                      >
                        {entry.chatName}
                      </p>
                      <span
                        title={`${formattedIstFull} (IST)`}
                        className="text-[10px] text-slate-400 shrink-0"
                      >
                        {formatISTChatSummaryTimestamp(entry.startedAt, { fallback: '—' })}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      {entry.outcome === 'missed' ? (
                        <PhoneMissed className="h-3.5 w-3.5 text-rose-500 shrink-0" aria-hidden="true" />
                      ) : entry.direction === 'incoming' ? (
                        <PhoneIncoming className="h-3.5 w-3.5 text-emerald-500 shrink-0" aria-hidden="true" />
                      ) : (
                        <PhoneOutgoing className="h-3.5 w-3.5 text-sky-500 shrink-0" aria-hidden="true" />
                      )}
                      <span className={cn('font-medium', isDark ? 'text-slate-300' : 'text-slate-600')}>
                        {entry.direction === 'incoming' ? 'Incoming' : 'Outgoing'}{' '}
                        {entry.callMode === 'group' ? 'Group ' : ''}
                        {entry.callType === 'video' ? 'Video' : 'Audio'}
                      </span>
                      {entry.callMode === 'group' && (
                        <span className="inline-flex items-center gap-0.5 text-slate-400">
                          <Users className="h-3 w-3" aria-hidden="true" />
                          {entry.participantCount}
                        </span>
                      )}
                      <Badge variant="outline" className={cn('text-[10px] px-1.5 py-0 font-medium', badge.className)}>
                        {badge.label}
                      </Badge>
                      {(entry.durationSeconds > 0 || entry.outcome === 'completed') && (
                        <span className="inline-flex items-center gap-0.5 text-slate-400">
                          <Clock className="h-3 w-3" aria-hidden="true" />
                          {formatCallDuration(entry.durationSeconds)}
                        </span>
                      )}
                    </div>
                  </div>

                  {targetChat && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      disabled={!canCallBack}
                      onClick={() => handleCallback(entry)}
                      title={
                        hasBlockingCall
                          ? 'Finish your active call first'
                          : !entry.isPeerResolved && entry.callMode !== 'group'
                            ? 'Cannot call back unresolved contact'
                            : `Call ${entry.chatName} back`
                      }
                      aria-label={`Call ${entry.chatName} back`}
                      className="h-9 w-9 rounded-full text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 shrink-0 disabled:opacity-40 focus-visible:ring-2 focus-visible:ring-emerald-500"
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

          {filtered.length > CALL_HISTORY_PAGE_SIZE && (
            <div className="flex items-center justify-between pt-2 px-1 border-t border-slate-200/60 dark:border-slate-800/80 text-[11px] text-slate-500">
              <span>
                {rangeStart}–{rangeEnd} of {filtered.length}
              </span>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={safePage <= 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  aria-label="Previous call history page"
                  className="h-7 px-2 text-xs gap-1"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  Prev
                </Button>
                <span className="px-1.5 font-medium text-slate-600 dark:text-slate-300">
                  {safePage} / {totalPages}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={safePage >= totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  aria-label="Next call history page"
                  className="h-7 px-2 text-xs gap-1"
                >
                  Next
                  <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};

export const CallHistory: React.FC<CallHistoryProps> = ({ isDark = false, onSelectChat }) => {
  const { user } = useAuth();
  const {
    activeCall,
    callHistory,
    isLoadingHistory,
    historyError,
    isPersistentHistorySupported,
    startCall,
    refreshCallHistory,
  } = useCall();
  const { chats, availableUsers } = useChat();

  return (
    <CallHistoryView
      isDark={isDark}
      onSelectChat={onSelectChat}
      callHistory={callHistory}
      chats={chats}
      availableUsers={availableUsers}
      currentUserId={user?.id}
      activeCall={activeCall}
      isLoadingHistory={isLoadingHistory}
      historyError={historyError}
      isPersistentHistorySupported={isPersistentHistorySupported}
      isDeleteHistorySupported={callApiService.isDeleteHistorySupported}
      onRefresh={() => {
        void refreshCallHistory();
      }}
      onStartCall={(chat, callType) => {
        void startCall(chat, callType);
      }}
    />
  );
};
