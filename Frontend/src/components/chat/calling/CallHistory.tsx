import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  Trash2,
  CheckSquare,
  Minus,
} from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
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
import {
  createConfirmedSelectedDeleteSnapshot,
  getCallHistoryDeletionEligibility,
  getVisibleEligibleCallIds,
  parseValidBackendCallId,
  reconcileSelectedCallIds,
  toggleCallSelection,
  toggleSelectAllVisibleEligible,
  validateSelectedCallHistoryIds,
  type PendingSelectedDeleteSnapshot,
} from '@/services/calling/callApi';
import { apiService } from '@/lib/api';
import { formatInstantInIST, formatISTChatSummaryTimestamp } from '@/utils/istCalendar';
import { cn } from '@/lib/utils';
import type { Chat, User } from '@/types';
import type {
  CallHistoryDeleteActionResult,
  CallHistoryEntry,
  CallSession,
  CallType,
} from '@/types/calling';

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
  isDeletingHistory?: boolean;
  historyError: string | null;
  isPersistentHistorySupported: boolean;
  isDeleteHistorySupported?: boolean;
  companyScopeKey?: string;
  onRefresh: () => void;
  onStartCall: (chat: Chat, callType: CallType) => void;
  onDeleteSingle?: (callId: number) => Promise<CallHistoryDeleteActionResult | void> | void;
  onDeleteSelected?: (callIds: number[]) => Promise<CallHistoryDeleteActionResult | void> | void;
  onClearAllHistory?: () => Promise<CallHistoryDeleteActionResult | void> | void;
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
    case 'ongoing': {
      const normalizedStatus = (callStatus || '').toLowerCase().trim();
      return normalizedStatus === 'ringing' ||
        normalizedStatus === 'invited' ||
        normalizedStatus === 'initiated'
        ? {
            label: 'Ringing',
            className: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
          }
        : {
            label: 'Ongoing',
            className: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30',
          };
    }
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
  isDeletingHistory = false,
  historyError,
  isPersistentHistorySupported,
  isDeleteHistorySupported = false,
  companyScopeKey = '',
  onRefresh,
  onStartCall,
  onDeleteSingle,
  onDeleteSelected,
  onClearAllHistory,
}) => {
  const [filterType, setFilterType] = useState<CallHistoryFilterType>('all');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [brokenAvatarKeys, setBrokenAvatarKeys] = useState<Set<string>>(() => new Set());

  // Selection and dedicated confirmation dialog states (never shared across delete types)
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [selectedCallIds, setSelectedCallIds] = useState<Set<number>>(() => new Set());
  const [pendingSingleDelete, setPendingSingleDelete] = useState<CallHistoryEntry | null>(null);
  const [pendingSelectedSnapshot, setPendingSelectedSnapshot] =
    useState<PendingSelectedDeleteSnapshot | null>(null);
  const [isClearAllConfirmOpen, setIsClearAllConfirmOpen] = useState(false);
  const [localActionInFlight, setLocalActionInFlight] = useState(false);

  const effectiveScopeKey = `${String(currentUserId ?? '')}:${companyScopeKey}`;
  const effectiveScopeKeyRef = useRef(effectiveScopeKey);
  effectiveScopeKeyRef.current = effectiveScopeKey;

  const isMutating = Boolean(isDeletingHistory || localActionInFlight);
  const canDeleteHistory = Boolean(isDeleteHistorySupported && isPersistentHistorySupported);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    setCurrentPage(1);
  }, [filterType, debouncedSearch]);

  // Reset all selection and open confirmation dialogs cleanly if user or company scope changes
  useEffect(() => {
    setIsSelectionMode(false);
    setSelectedCallIds(new Set());
    setPendingSingleDelete(null);
    setPendingSelectedSnapshot(null);
    setIsClearAllConfirmOpen(false);
  }, [effectiveScopeKey]);

  // Exit delete dialogs/selection if delete capability becomes unavailable at runtime (e.g. 405/501)
  useEffect(() => {
    if (!canDeleteHistory) {
      setIsSelectionMode(false);
      setSelectedCallIds(new Set());
      setPendingSingleDelete(null);
      setPendingSelectedSnapshot(null);
      setIsClearAllConfirmOpen(false);
    }
  }, [canDeleteHistory]);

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

  const visibleEligibleIds = useMemo(
    () => getVisibleEligibleCallIds(paged, activeCall),
    [activeCall, paged],
  );

  const anyLoadedEligible = useMemo(
    () => resolvedEntries.some((entry) => getCallHistoryDeletionEligibility(entry, activeCall).eligible),
    [activeCall, resolvedEntries],
  );

  // Reconcile selection so hidden/filtered-out/ineligible rows cannot remain selected
  useEffect(() => {
    setSelectedCallIds((prev) => {
      if (prev.size === 0) return prev;
      const next = reconcileSelectedCallIds(prev, paged, activeCall);
      if (next.size === prev.size && Array.from(prev).every((id) => next.has(id))) {
        return prev;
      }
      return next;
    });
  }, [activeCall, paged]);

  // If a pending single delete target became ineligible (e.g. active/removed), dismiss safely
  useEffect(() => {
    if (!pendingSingleDelete) return;
    const latestMatch =
      resolvedEntries.find((e) => e.backendCallId === pendingSingleDelete.backendCallId) ??
      pendingSingleDelete;
    if (!getCallHistoryDeletionEligibility(latestMatch, activeCall).eligible) {
      setPendingSingleDelete(null);
    }
  }, [activeCall, pendingSingleDelete, resolvedEntries]);

  // Revalidate confirmed selected delete snapshot if entries/eligibility changed while dialog was open
  useEffect(() => {
    if (!pendingSelectedSnapshot) return;
    const validation = validateSelectedCallHistoryIds(pendingSelectedSnapshot.callIds, {
      entries: resolvedEntries,
      activeCall,
    });
    if (!validation.valid) {
      setPendingSelectedSnapshot(null);
    }
  }, [activeCall, pendingSelectedSnapshot, resolvedEntries]);

  const selectedCount = selectedCallIds.size;
  const allVisibleSelected =
    visibleEligibleIds.length > 0 && visibleEligibleIds.every((id) => selectedCallIds.has(id));
  const someVisibleSelected =
    !allVisibleSelected && visibleEligibleIds.some((id) => selectedCallIds.has(id));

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

  const handleToggleRowSelection = (entry: CallHistoryEntry) => {
    if (isMutating) return;
    setSelectedCallIds((prev) => toggleCallSelection(prev, entry, activeCall));
  };

  const handleToggleSelectAll = () => {
    if (isMutating) return;
    setSelectedCallIds((prev) => toggleSelectAllVisibleEligible(prev, paged, activeCall));
  };

  const handleOpenSelectedDeleteConfirm = () => {
    if (isMutating || !onDeleteSelected) return;
    const snapshot = createConfirmedSelectedDeleteSnapshot(
      selectedCallIds,
      resolvedEntries,
      activeCall,
      effectiveScopeKey,
    );
    if (!snapshot) return;
    setPendingSelectedSnapshot(snapshot);
  };

  const handleConfirmSingleDelete = async () => {
    if (!pendingSingleDelete || !onDeleteSingle || isMutating) return;
    const callId = parseValidBackendCallId(pendingSingleDelete.backendCallId);
    if (callId === null) {
      setPendingSingleDelete(null);
      return;
    }
    if (!getCallHistoryDeletionEligibility(pendingSingleDelete, activeCall).eligible) {
      setPendingSingleDelete(null);
      return;
    }
    const capturedScope = effectiveScopeKeyRef.current;
    setLocalActionInFlight(true);
    try {
      const result = await onDeleteSingle(callId);
      if (effectiveScopeKeyRef.current !== capturedScope) return;
      if (!result || result.ok) {
        setSelectedCallIds((prev) => {
          if (!prev.has(callId)) return prev;
          const next = new Set(prev);
          next.delete(callId);
          return next;
        });
      }
      setPendingSingleDelete(null);
    } finally {
      setLocalActionInFlight(false);
    }
  };

  const handleConfirmSelectedDelete = async () => {
    if (!pendingSelectedSnapshot || !onDeleteSelected || isMutating) return;
    if (effectiveScopeKeyRef.current !== pendingSelectedSnapshot.scopeKey) {
      setPendingSelectedSnapshot(null);
      return;
    }
    const validation = validateSelectedCallHistoryIds(pendingSelectedSnapshot.callIds, {
      entries: resolvedEntries,
      activeCall,
    });
    if (!validation.valid) {
      setPendingSelectedSnapshot(null);
      return;
    }
    const confirmedIds = validation.ids;
    const capturedScope = pendingSelectedSnapshot.scopeKey;
    setLocalActionInFlight(true);
    try {
      const result = await onDeleteSelected(confirmedIds);
      if (effectiveScopeKeyRef.current !== capturedScope) return;
      setPendingSelectedSnapshot(null);
      if (!result || result.ok) {
        setSelectedCallIds(new Set());
        setIsSelectionMode(false);
      }
    } finally {
      setLocalActionInFlight(false);
    }
  };

  const handleConfirmClearAll = async () => {
    if (!onClearAllHistory || isMutating) return;
    const capturedScope = effectiveScopeKeyRef.current;
    setLocalActionInFlight(true);
    try {
      const result = await onClearAllHistory();
      if (effectiveScopeKeyRef.current !== capturedScope) return;
      setIsClearAllConfirmOpen(false);
      if (!result || result.ok) {
        setSelectedCallIds(new Set());
        setIsSelectionMode(false);
      }
    } finally {
      setLocalActionInFlight(false);
    }
  };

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

      {/* Header bar: count + Refresh + Select + separate Clear All */}
      <div className="flex flex-wrap items-center justify-between px-1 gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          {filtered.length === callHistory.length
            ? `Recent Calls (${callHistory.length})`
            : `Showing ${filtered.length} of ${callHistory.length} loaded calls`}
        </span>
        <div className="flex flex-wrap items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={isLoadingHistory || isMutating}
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

          {canDeleteHistory && callHistory.length > 0 && !isSelectionMode && (
            <>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={isMutating || !anyLoadedEligible}
                onClick={() => {
                  setSelectedCallIds(new Set());
                  setIsSelectionMode(true);
                }}
                title={
                  anyLoadedEligible
                    ? 'Select multiple calls to delete'
                    : 'No completed, rejected, or missed calls available to select'
                }
                aria-label="Select calls to delete"
                className={cn(
                  'h-7 px-2 text-[11px] gap-1 focus-visible:ring-2 focus-visible:ring-emerald-500',
                  isDark
                    ? 'text-slate-300 hover:bg-slate-800 hover:text-slate-100'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
                )}
              >
                <CheckSquare className="h-3 w-3" />
                Select
              </Button>

              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={isMutating}
                onClick={() => setIsClearAllConfirmOpen(true)}
                title="Clear all completed, rejected, and missed call history"
                aria-label="Clear All Call History"
                className="h-7 px-2 text-[11px] text-rose-500 hover:text-rose-600 hover:bg-rose-500/10 gap-1 focus-visible:ring-2 focus-visible:ring-rose-500"
              >
                <Trash2 className="h-3 w-3" />
                Clear History
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Multi-select action bar */}
      {canDeleteHistory && isSelectionMode && (
        <div
          role="region"
          aria-label="Call history multi-select toolbar"
          className={cn(
            'rounded-xl border px-3 py-2 flex flex-wrap items-center justify-between gap-2',
            isDark
              ? 'bg-slate-900/90 border-slate-700 text-slate-200'
              : 'bg-slate-50 border-slate-200 text-slate-800',
          )}
        >
          <div className="flex items-center gap-2 min-w-0">
            <div className="relative flex items-center">
              <Checkbox
                id="call-history-select-all"
                checked={allVisibleSelected ? true : someVisibleSelected ? 'indeterminate' : false}
                aria-checked={someVisibleSelected ? 'mixed' : allVisibleSelected}
                disabled={visibleEligibleIds.length === 0 || isMutating}
                onCheckedChange={handleToggleSelectAll}
                aria-label={
                  allVisibleSelected
                    ? 'Deselect all visible eligible calls'
                    : 'Select all visible eligible calls'
                }
              />
              {someVisibleSelected && (
                <Minus className="h-2.5 w-2.5 text-primary pointer-events-none absolute left-[3px]" aria-hidden="true" />
              )}
            </div>
            <button
              type="button"
              disabled={visibleEligibleIds.length === 0 || isMutating}
              onClick={handleToggleSelectAll}
              className="text-xs font-medium hover:underline disabled:opacity-50 disabled:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded"
            >
              {allVisibleSelected ? 'Deselect All' : 'Select All'}
            </button>
            <span className="text-[11px] font-semibold text-slate-400">
              ({selectedCount} selected)
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={selectedCount === 0 || isMutating}
              onClick={handleOpenSelectedDeleteConfirm}
              className="h-7 px-2.5 text-[11px] gap-1 rounded-lg"
            >
              {isMutating ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Trash2 className="h-3 w-3" />
              )}
              Delete Selected{selectedCount > 0 ? ` (${selectedCount})` : ''}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isMutating}
              onClick={() => {
                setSelectedCallIds(new Set());
                setIsSelectionMode(false);
              }}
              className="h-7 px-2 text-[11px] rounded-lg"
            >
              Cancel
            </Button>
          </div>
        </div>
      )}

      {canDeleteHistory && isSelectionMode && filtered.length > 0 && visibleEligibleIds.length === 0 && (
        <div
          className={cn(
            'rounded-xl border px-3 py-2 text-[11px] flex items-center gap-2',
            isDark
              ? 'bg-amber-950/20 border-amber-800/40 text-amber-300'
              : 'bg-amber-50 border-amber-200 text-amber-800',
          )}
        >
          <Info className="h-3.5 w-3.5 shrink-0" />
          <span>No deletable calls in this view. Active and ringing calls are protected.</span>
        </div>
      )}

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
              const eligibility = getCallHistoryDeletionEligibility(entry, activeCall);
              const validBackendId = parseValidBackendCallId(entry.backendCallId);
              const isRowSelected = validBackendId !== null && selectedCallIds.has(validBackendId);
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
                    isRowSelected
                      ? isDark
                        ? 'bg-emerald-950/30 border-emerald-700/60'
                        : 'bg-emerald-50/70 border-emerald-300'
                      : isDark
                        ? 'bg-slate-900/50 border-slate-800 hover:bg-slate-800/60'
                        : 'bg-white border-slate-100 hover:bg-slate-50',
                  )}
                >
                  {canDeleteHistory && isSelectionMode && (
                    <div
                      className="shrink-0 flex items-center"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Checkbox
                        checked={isRowSelected}
                        disabled={!eligibility.eligible || isMutating}
                        onCheckedChange={() => handleToggleRowSelection(entry)}
                        title={
                          eligibility.eligible
                            ? `Select call with ${entry.chatName}`
                            : eligibility.reason || 'This call cannot be selected'
                        }
                        aria-label={
                          eligibility.eligible
                            ? `Select call with ${entry.chatName}`
                            : `Cannot select call with ${entry.chatName}`
                        }
                      />
                    </div>
                  )}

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

                  <div className="flex items-center gap-1 shrink-0">
                    {targetChat && !isSelectionMode && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        disabled={!canCallBack}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleCallback(entry);
                        }}
                        title={
                          hasBlockingCall
                            ? 'Finish your active call first'
                            : !entry.isPeerResolved && entry.callMode !== 'group'
                              ? 'Cannot call back unresolved contact'
                              : `Call ${entry.chatName} back`
                        }
                        aria-label={`Call ${entry.chatName} back`}
                        className="h-8 w-8 rounded-full text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 shrink-0 disabled:opacity-40 focus-visible:ring-2 focus-visible:ring-emerald-500"
                      >
                        {entry.callType === 'video' ? (
                          <Video className="h-4 w-4" />
                        ) : (
                          <Phone className="h-4 w-4" />
                        )}
                      </Button>
                    )}

                    {canDeleteHistory && !isSelectionMode && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        disabled={!eligibility.eligible || isMutating}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (eligibility.eligible && !isMutating) {
                            setPendingSingleDelete(entry);
                          }
                        }}
                        title={
                          eligibility.eligible
                            ? `Delete call with ${entry.chatName} from history`
                            : eligibility.reason || 'This call cannot be deleted'
                        }
                        aria-label={
                          eligibility.eligible
                            ? `Delete call with ${entry.chatName}`
                            : `Cannot delete call with ${entry.chatName}`
                        }
                        className="h-8 w-8 rounded-full text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 shrink-0 disabled:opacity-35 disabled:pointer-events-auto focus-visible:ring-2 focus-visible:ring-rose-500"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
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

      {/* 1. Single Delete Confirmation Dialog */}
      <AlertDialog
        open={Boolean(pendingSingleDelete)}
        onOpenChange={(open) => {
          if (!open && !isMutating) {
            setPendingSingleDelete(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Call History?</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingSingleDelete?.chatName
                ? `This call with ${pendingSingleDelete.chatName} will be removed from your call history. Other participants' call history will not be affected.`
                : "This call will be removed from your call history. Other participants' call history will not be affected."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isMutating}>Cancel</AlertDialogCancel>
            <Button
              type="button"
              variant="destructive"
              disabled={isMutating}
              onClick={() => {
                void handleConfirmSingleDelete();
              }}
            >
              {isMutating && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
              Delete
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* 2. Delete Selected Confirmation Dialog */}
      <AlertDialog
        open={Boolean(pendingSelectedSnapshot)}
        onOpenChange={(open) => {
          if (!open && !isMutating) {
            setPendingSelectedSnapshot(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Selected Calls?</AlertDialogTitle>
            <AlertDialogDescription>
              {`You are about to remove ${pendingSelectedSnapshot?.callIds.length ?? 0} selected call${
                (pendingSelectedSnapshot?.callIds.length ?? 0) === 1 ? '' : 's'
              } from your call history. Other participants' history will not be affected.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isMutating}>Cancel</AlertDialogCancel>
            <Button
              type="button"
              variant="destructive"
              disabled={isMutating}
              onClick={() => {
                void handleConfirmSelectedDelete();
              }}
            >
              {isMutating && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
              Delete Selected
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* 3. Dedicated Clear All Confirmation Dialog */}
      <AlertDialog
        open={isClearAllConfirmOpen}
        onOpenChange={(open) => {
          if (!open && !isMutating) {
            setIsClearAllConfirmOpen(false);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Clear All Call History?</AlertDialogTitle>
            <AlertDialogDescription className="space-y-2">
              <span className="block">
                This will remove all completed, rejected and missed calls from your history in this
                company, including older calls that may not be displayed.
              </span>
              <span className="block">
                Active and ringing calls will remain available. Other participants&apos; history will
                not be affected.
              </span>
              <span className="block font-medium">This action cannot be undone from the app.</span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isMutating}>Cancel</AlertDialogCancel>
            <Button
              type="button"
              variant="destructive"
              disabled={isMutating}
              onClick={() => {
                void handleConfirmClearAll();
              }}
            >
              {isMutating && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
              Clear All History
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export const CallHistory: React.FC<CallHistoryProps> = ({ isDark = false, onSelectChat }) => {
  const { user } = useAuth();
  const {
    activeCall,
    callHistory,
    isLoadingHistory,
    isDeletingHistory,
    historyError,
    isPersistentHistorySupported,
    isDeleteHistorySupported,
    startCall,
    refreshCallHistory,
    deleteCallHistoryItem,
    deleteSelectedCallHistory,
    clearAllCallHistory,
  } = useCall();
  const { chats, availableUsers } = useChat();
  const scope = apiService.getEffectiveScope();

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
      isDeletingHistory={isDeletingHistory}
      historyError={historyError}
      isPersistentHistorySupported={isPersistentHistorySupported}
      isDeleteHistorySupported={isDeleteHistorySupported}
      companyScopeKey={scope.scopeKey}
      onRefresh={() => {
        void refreshCallHistory();
      }}
      onStartCall={(chat, callType) => {
        void startCall(chat, callType);
      }}
      onDeleteSingle={deleteCallHistoryItem}
      onDeleteSelected={deleteSelectedCallHistory}
      onClearAllHistory={clearAllCallHistory}
    />
  );
};
