import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { Chat, ChatMessage, User } from '@/types';
import { chatService } from '@/services/chatService';
import {
  chatRealtimeService,
  normalizePresenceUserId,
} from '@/services/chat/chatRealtimeService';
import {
  applyIncomingCallLogToChats,
  applyIncomingChatNotificationToChats,
  applyPresenceListToMap,
  applyPresenceTransitionToMap,
  BoundedChatKeyCache,
  buildScopedChatMessageKey,
  evaluateIncomingChatNotificationDecision,
  executeIncomingChatNotificationEffects,
  hasScopedChatMessageKey,
  mergeChatsPreservingFreshState,
  mergeOrDeduplicateMessages,
  reconcileLoadedMessagesWithLocal,
  resolveUserOnlineStatus,
  shouldApplyLoadedMessagesResponse,
  SilentRefreshFlightCoordinator,
  upsertChatSession,
} from '@/services/chat/chatStateHelpers';
import { callRingtoneService } from '@/services/calling/callRingtoneService';
import {
  apiService,
  extractRouteCompanySlug,
  STAFFLY_SCOPE_CHANGED_EVENT,
} from '@/lib/api';
import { useAuth } from './AuthContext';
import { useToast } from '@/hooks/use-toast';
import { playNotificationChime } from '@/utils/notificationSound';
import { areAppNotificationsEnabled, showNativeDesktopNotification } from '@/utils/desktopNotifications';
import { getChatNavigationUrl } from '@/utils/navigation';
import { parseISTInstant, toISTDateTimeISO } from '@/utils/istCalendar';
import { canEditChatMessage } from '@/utils/chatMessagePermissions';
import { getSyncedNowDate, getSyncedNowMs } from '@/services/serverTime';
import {
  isAbortedRequestError,
  isTimeoutError,
  isUnauthorizedError,
  mapChatErrorMessage,
} from '@/utils/safeUserError';

export type ChatLoadStatus =
  | 'INITIALIZING'
  | 'LOADING'
  | 'SUCCESS'
  | 'EMPTY'
  | 'NETWORK_ERROR'
  | 'UNAUTHORIZED'
  | 'CONFIRMED_NOT_FOUND';

interface ChatContextType {
  chats: Chat[];
  activeChat: Chat | null;
  messages: ChatMessage[];
  availableUsers: User[];
  presenceByUserId: Record<string, boolean>;
  getUserPresence: (userId?: string | number | null) => boolean | undefined;
  isLoading: boolean;
  chatsLoadStatus: ChatLoadStatus;
  chatsError: string | null;
  conversationResolutionStatus: ChatLoadStatus;
  conversationResolutionError: string | null;
  resolvedChat: Chat | null;
  unreadCount: number;
  setActiveChat: (chat: Chat | null) => void;
  sendMessage: (content: string, messageType?: 'text' | 'emoji' | 'image' | 'file', replyTo?: string) => Promise<void>;
  sendMessageWithFile: (file: File, content?: string, replyTo?: string) => Promise<void>;
  createChat: (type: 'individual' | 'group', participantIds: string[], name?: string, description?: string) => Promise<Chat>;
  loadChats: (silent?: boolean) => Promise<void>;
  retryLoadChats: () => Promise<void>;
  resolveConversation: (chatId: string | null, senderId?: string | null, forceRetry?: boolean) => Promise<void>;
  retryResolveConversation: () => Promise<void>;
  loadMessages: (chatId: string, type?: 'individual' | 'group', silent?: boolean) => Promise<void>;
  loadAvailableUsers: () => Promise<void>;
  markAsRead: (chatId: string, messageIds: string[]) => Promise<void>;
  deleteMessage: (messageId: string) => Promise<void>;
  editMessage: (messageId: string, newContent: string) => Promise<void>;
  sendTyping: (chatId: string) => Promise<void>;
  updateGroupName: (chatId: string, newName: string) => Promise<void>;
  deleteGroup: (chatId: string) => Promise<void>;
  addParticipants: (chatId: string, userIds: string[]) => Promise<void>;
  removeParticipants: (chatId: string, userIds: string[]) => Promise<void>;
  isLightboxOpen: boolean;
  setIsLightboxOpen: (isOpen: boolean) => void;
}

const ChatContext = createContext<ChatContextType | undefined>(undefined);

function isActiveChatWindowFocused(
  targetChatId?: string | null,
  activeChat?: Chat | null,
  targetChatType?: 'individual' | 'group',
): boolean {
  if (!targetChatId || !activeChat || String(activeChat.id) !== String(targetChatId)) {
    return false;
  }
  if (targetChatType && activeChat.type !== targetChatType) {
    return false;
  }
  if (typeof document === 'undefined') return false;
  return (
    !document.hidden &&
    document.visibilityState === 'visible' &&
    typeof document.hasFocus === 'function' &&
    document.hasFocus()
  );
}

export const ChatProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [chats, setChats] = useState<Chat[]>([]);
  const [activeChat, setActiveChat] = useState<Chat | null>(null);
  const [resolvedChat, setResolvedChat] = useState<Chat | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [availableUsers, setAvailableUsers] = useState<User[]>([]);
  const [presenceByUserId, setPresenceByUserId] = useState<Record<string, boolean>>({});
  const [isLoading, setIsLoading] = useState(false);
  const [chatsLoadStatus, setChatsLoadStatus] = useState<ChatLoadStatus>('INITIALIZING');
  const [chatsError, setChatsError] = useState<string | null>(null);
  const [conversationResolutionStatus, setConversationResolutionStatus] =
    useState<ChatLoadStatus>('INITIALIZING');
  const [conversationResolutionError, setConversationResolutionError] = useState<string | null>(null);
  const [isLightboxOpen, setIsLightboxOpen] = useState(false);
  const { user, isLoading: authLoading } = useAuth();
  const location = useLocation();
  const { toast } = useToast();

  // Derive active company + branch scope reliably on auth, navigation, in-tab scope changes, or cross-tab storage changes
  const [storageTick, setStorageTick] = useState(0);
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (
        event.key === 'company_slug' ||
        event.key === 'companyId' ||
        event.key === 'branchId' ||
        event.key === 'user' ||
        event.key === 'token'
      ) {
        setStorageTick((t) => t + 1);
      }
    };
    const onScopeChanged = () => {
      setStorageTick((t) => t + 1);
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener(STAFFLY_SCOPE_CHANGED_EVENT, onScopeChanged);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(STAFFLY_SCOPE_CHANGED_EVENT, onScopeChanged);
    };
  }, []);

  const routeCompanySlug = React.useMemo(
    () => extractRouteCompanySlug(location.pathname),
    [location.pathname],
  );

  const effectiveScope = React.useMemo(() => {
    void storageTick;
    void user?.id;
    void user?.company_id;
    void user?.branch_id;
    return apiService.getEffectiveScope(routeCompanySlug);
  }, [storageTick, routeCompanySlug, user?.id, user?.company_id, user?.branch_id]);

  const currentScopeKey =
    !authLoading && user?.id && effectiveScope.companySlug
      ? `${effectiveScope.scopeKey}:${user.id}`
      : '';

  // Stable refs — lets async callbacks read latest state without stale closures or extra deps
  const chatsRef = useRef<Chat[]>([]);
  const messagesRef = useRef<ChatMessage[]>([]);
  const availableUsersRef = useRef<User[]>([]);
  const presenceRef = useRef<Record<string, boolean>>({});
  const chatsLoadStatusRef = useRef<ChatLoadStatus>(chatsLoadStatus);
  const chatsErrorRef = useRef<string | null>(chatsError);
  const scopeKeyRef = useRef<string>(currentScopeKey);
  const scopeGenRef = useRef<number>(0);
  const companySlugRef = useRef<string>(effectiveScope.companySlug || '');
  const hasChatBaselineRef = useRef<boolean>(false);
  const seenChatMsgIdsRef = useRef<BoundedChatKeyCache>(new BoundedChatKeyCache({ maxSize: 600 }));
  const recentlyReadMsgIdsRef = useRef<BoundedChatKeyCache>(new BoundedChatKeyCache({ maxSize: 600, ttlMs: 120_000 }));
  const recentlyDeletedMsgIdsRef = useRef<BoundedChatKeyCache>(new BoundedChatKeyCache({ maxSize: 600, ttlMs: 120_000 }));
  const messagesRequestGenRef = useRef<Map<string, number>>(new Map());
  const chatsAbortRef = useRef<AbortController | null>(null);
  const chatsRequestGenRef = useRef<number>(0);
  const chatsFlightCoordinatorRef = useRef<SilentRefreshFlightCoordinator>(new SilentRefreshFlightCoordinator());
  const usersInFlightRef = useRef<{ scopeKey: string; promise: Promise<void> } | null>(null);
  const messagesInFlightRef = useRef<Map<string, Promise<void>>>(new Map());
  const privateChatInFlightRef = useRef<Map<string, Promise<Chat>>>(new Map());
  const resolveAbortRef = useRef<AbortController | null>(null);
  const resolveRequestGenRef = useRef<number>(0);
  const verifiedKeyCacheRef = useRef<{ key: string; status: ChatLoadStatus } | null>(null);
  const targetConversationRef = useRef<{ chatId: string | null; senderId: string | null }>({
    chatId: null,
    senderId: null,
  });

  chatsRef.current = chats;
  messagesRef.current = messages;
  availableUsersRef.current = availableUsers;
  presenceRef.current = presenceByUserId;
  chatsLoadStatusRef.current = chatsLoadStatus;
  chatsErrorRef.current = chatsError;
  scopeKeyRef.current = currentScopeKey;
  companySlugRef.current = effectiveScope.companySlug || '';

  const getUserPresence = useCallback((userId?: string | number | null): boolean | undefined => {
    const uid = normalizePresenceUserId(userId);
    if (!uid) return undefined;
    const matchedUser = availableUsersRef.current.find(
      (u) => normalizePresenceUserId(u.id) === uid || String(u.id) === String(userId),
    );
    return resolveUserOnlineStatus(uid, {
      presenceByUserId: presenceRef.current,
      userRecord: matchedUser,
    });
  }, []);

  const notifyIncomingChatMessage = useCallback(
    (
      chat: Pick<Chat, 'id' | 'name' | 'type'> | undefined,
      msg: ChatMessage | null | undefined,
      targetScopeKey: string,
      targetUser: { id?: string | number; role?: string } | null | undefined,
    ) => {
      if (!targetUser?.id || !msg || !msg.id) return;
      const chatId = String(chat?.id || msg.chatId || '').trim();
      const msgIdStr = String(msg.id).trim();
      if (!chatId || !msgIdStr) return;

      const decision = evaluateIncomingChatNotificationDecision({
        scopeKey: targetScopeKey,
        chatId,
        chatType: chat?.type,
        msg,
        currentUserId: targetUser.id,
        isSameChatFocused: isActiveChatWindowFocused(chatId, activeChatRef.current, chat?.type),
        notificationsEnabled: areAppNotificationsEnabled(),
        isRingingActive: callRingtoneService.isRingingActive(),
        seenCache: seenChatMsgIdsRef.current,
        recentlyReadCache: recentlyReadMsgIdsRef.current,
        recentlyDeletedCache: recentlyDeletedMsgIdsRef.current,
        commitSeen: true,
      });

      if (!decision.shouldNotify) {
        return;
      }

      const senderName = msg.senderName || chat?.name || 'Teammate';
      const title =
        chat?.type === 'group'
          ? `${chat?.name || 'Group Chat'} • ${senderName}`
          : `New message from ${senderName}`;
      const body =
        msg.messageType === 'call_log'
          ? msg.callLog?.summaryText || 'Call summary'
          : msg.messageType === 'image'
            ? 'Sent an image'
            : msg.messageType === 'file'
              ? 'Sent a file'
              : msg.content || 'Sent you a message';

      const { url, state } = getChatNavigationUrl(
        targetUser.role,
        chatId,
        msg.senderId,
        companySlugRef.current || undefined,
      );
      executeIncomingChatNotificationEffects({
        decision,
        playSound: playNotificationChime,
        showDesktop: () =>
          showNativeDesktopNotification({
            title,
            body,
            tag: `staffly-chat-msg-${msgIdStr}`,
            url,
            state,
            type: 'chat',
            userId: String(targetUser.id),
            companySlug: companySlugRef.current || undefined,
          }),
      });
    },
    [],
  );

  // Calculate total unread count
  const unreadCount = chats.reduce((total, chat) => total + chat.unreadCount, 0);

  // Load chats (with in-flight deduplication and stale-response protection)
  const loadChats = useCallback(async (silent = false): Promise<void> => {
    const activeUser = user;
    const activeScopeKey = scopeKeyRef.current;
    if (authLoading || !activeUser || !activeScopeKey) {
      setChatsLoadStatus(!authLoading && !activeUser ? 'EMPTY' : 'INITIALIZING');
      return;
    }

    const existingFlight = silent ? chatsFlightCoordinatorRef.current.getActive(activeScopeKey) : null;
    if (existingFlight) {
      return existingFlight;
    }

    const requestGen = ++chatsRequestGenRef.current;
    if (!silent) {
      chatsAbortRef.current?.abort();
    }
    const controller = new AbortController();
    chatsAbortRef.current = controller;

    if (!silent && chatsRef.current.length === 0) {
      setIsLoading(true);
      setChatsLoadStatus('LOADING');
      setChatsError(null);
    }

    return chatsFlightCoordinatorRef.current.run(activeScopeKey, silent, async () => {
      try {
        const fetchedChats = await chatService.getChats({
          signal: controller.signal,
          currentUserId: String(activeUser.id),
        });
        if (
          chatsRequestGenRef.current !== requestGen ||
          scopeKeyRef.current !== activeScopeKey ||
          controller.signal.aborted
        ) {
          return;
        }

        const prevChats = chatsRef.current;

        // Seed any explicit server-reported participant presence into presence map
        fetchedChats.forEach((fc) => {
          fc.participants?.forEach((p) => {
            if (typeof p.isOnline === 'boolean') {
              setPresenceByUserId((prev) => applyPresenceTransitionToMap(prev, p.userId, Boolean(p.isOnline)));
            }
          });
        });

        if (!hasChatBaselineRef.current) {
          hasChatBaselineRef.current = true;
          fetchedChats.forEach((fc) => {
            if (fc.lastMessage?.id) {
              seenChatMsgIdsRef.current.add(
                buildScopedChatMessageKey(activeScopeKey, fc.id, fc.lastMessage.id, fc.type),
              );
            }
          });
        } else {
          fetchedChats.forEach((fc) => {
            const lastMsg = fc.lastMessage;
            if (!lastMsg?.id || !lastMsg.content) return;
            const prevMatch = prevChats.find((p) => String(p.id) === String(fc.id) && p.type === fc.type);
            const prevMsgId = prevMatch?.lastMessage?.id ? String(prevMatch.lastMessage.id) : null;
            const isNewerMsg = prevMsgId ? String(lastMsg.id) !== prevMsgId : fc.unreadCount > 0;
            if (isNewerMsg && (fc.unreadCount > 0 || prevMatch !== undefined)) {
              notifyIncomingChatMessage(fc, lastMsg, activeScopeKey, activeUser);
            } else {
              seenChatMsgIdsRef.current.add(
                buildScopedChatMessageKey(activeScopeKey, fc.id, lastMsg.id, fc.type),
              );
            }
          });
        }

        const focusedChatId =
          activeChatRef.current && isActiveChatWindowFocused(activeChatRef.current.id, activeChatRef.current)
            ? String(activeChatRef.current.id)
            : null;
        const mergeNowMs = getSyncedNowMs();

        setChats((prev) =>
          mergeChatsPreservingFreshState(prev, fetchedChats, {
            recentlyReadChatMsgs: recentlyReadMsgIdsRef.current,
            recentlyDeletedChatMsgs: recentlyDeletedMsgIdsRef.current,
            scopeKey: activeScopeKey,
            activeVisibleChatId: focusedChatId,
            nowMs: mergeNowMs,
          }),
        );

        setChatsError(null);
        setChatsLoadStatus(fetchedChats.length === 0 ? 'EMPTY' : 'SUCCESS');

        const chatsToSync = fetchedChats.filter((c) => {
          if (!c.lastMessage || !c.lastMessage.timestamp) return false;
          if (!c.lastMessage.content) return true;
          if (!silent) return true;
          const prevMatch = prevChats.find((p) => String(p.id) === String(c.id));
          const prevTime = prevMatch?.lastMessage?.timestamp
            ? (parseISTInstant(prevMatch.lastMessage.timestamp)?.getTime() ?? 0)
            : 0;
          const currTime = parseISTInstant(c.lastMessage.timestamp)?.getTime() ?? 0;
          return currTime > prevTime;
        });

        if (chatsToSync.length > 0) {
          void Promise.all(
            chatsToSync.map(async (chat) => {
              try {
                const msgs = await chatService.getChatMessages(chat.id, chat.type, 1, 1, {
                  signal: controller.signal,
                  currentUserId: String(activeUser.id),
                });
                if (
                  chatsRequestGenRef.current !== requestGen ||
                  scopeKeyRef.current !== activeScopeKey
                ) {
                  return;
                }
                if (msgs.length > 0) {
                  const actualLatestMessage = msgs[0];
                  if (silent && chat.unreadCount > 0) {
                    notifyIncomingChatMessage(chat, actualLatestMessage, activeScopeKey, activeUser);
                  } else if (actualLatestMessage?.id) {
                    seenChatMsgIdsRef.current.add(
                      buildScopedChatMessageKey(activeScopeKey, chat.id, actualLatestMessage.id, chat.type),
                    );
                  }
                  setChats((prev) =>
                    prev.map((c) => {
                      if (String(c.id) !== String(chat.id)) return c;
                      if (
                        c.lastMessage?.id === actualLatestMessage.id &&
                        c.lastMessage?.content === actualLatestMessage.content
                      ) {
                        return c;
                      }
                      return {
                        ...c,
                        lastMessage: actualLatestMessage,
                        updatedAt: actualLatestMessage.timestamp || c.updatedAt,
                      };
                    }),
                  );
                }
              } catch {
                // Individual preview message fetch error does not invalidate session list
              }
            }),
          );
        }
      } catch (error) {
        if (
          isAbortedRequestError(error) ||
          chatsRequestGenRef.current !== requestGen ||
          scopeKeyRef.current !== activeScopeKey
        ) {
          return;
        }

        const safeMessage = mapChatErrorMessage(error, 'list');
        setChatsError(safeMessage);

        if (chatsRef.current.length > 0) {
          setChatsLoadStatus('SUCCESS');
        } else {
          setChatsLoadStatus(isUnauthorizedError(error) ? 'UNAUTHORIZED' : 'NETWORK_ERROR');
        }
      } finally {
        if (chatsAbortRef.current === controller) {
          chatsAbortRef.current = null;
        }
        if (chatsRequestGenRef.current === requestGen && !silent) {
          setIsLoading(false);
        }
      }
    });
  }, [authLoading, notifyIncomingChatMessage, user]);

  // Load messages for a specific chat (with per-chat in-flight coalescing)
  const loadMessages = useCallback(
    async (chatId: string, type?: 'individual' | 'group', silent = false) => {
      const scopeAtStart = scopeKeyRef.current;
      const scopeGenAtStart = scopeGenRef.current;
      const cleanChatId = String(chatId || '').trim();
      if (!scopeAtStart || !cleanChatId) return;

      const resolvedChatType =
        type ||
        chatsRef.current.find((c) => String(c.id) === cleanChatId)?.type ||
        (cleanChatId.includes('_') ? 'individual' : 'group');
      const flightKey = `${scopeAtStart}:${resolvedChatType}:${cleanChatId}`;
      const existingFlight = messagesInFlightRef.current.get(flightKey);
      if (silent && existingFlight) {
        return existingFlight;
      }

      const requestGen = (messagesRequestGenRef.current.get(flightKey) ?? 0) + 1;
      messagesRequestGenRef.current.set(flightKey, requestGen);

      const hasMessages = messagesRef.current.some((m) => String(m.chatId) === cleanChatId);
      if (!silent && !hasMessages) setIsLoading(true);

      const run = (async () => {
        try {
          const chatType = resolvedChatType;

          const fetchedMessages = await chatService.getChatMessages(cleanChatId, chatType, 1, 50, {
            currentUserId: user?.id ? String(user.id) : undefined,
          });

          if (
            !shouldApplyLoadedMessagesResponse({
              expectedRequestGen: requestGen,
              currentRequestGen: messagesRequestGenRef.current.get(flightKey),
              expectedScopeKey: scopeAtStart,
              currentScopeKey: scopeKeyRef.current,
              expectedScopeGen: scopeGenAtStart,
              currentScopeGen: scopeGenRef.current,
              expectedChatId: cleanChatId,
              expectedChatType: chatType,
              activeChat: activeChatRef.current,
            })
          ) {
            return;
          }

          const serverMessages = [...fetchedMessages].reverse();
          serverMessages.forEach((sm) => {
            if (sm.id) {
              seenChatMsgIdsRef.current.add(
                buildScopedChatMessageKey(scopeAtStart, cleanChatId, sm.id, chatType),
              );
            }
          });
          const reconcileNowMs = getSyncedNowMs();

          setMessages((prev) =>
            reconcileLoadedMessagesWithLocal({
              existingMessages: prev,
              serverMessages,
              chatId: cleanChatId,
              chatType,
              scopeKey: scopeAtStart,
              nowMs: reconcileNowMs,
              recentlyReadCache: recentlyReadMsgIdsRef.current,
              recentlyDeletedCache: recentlyDeletedMsgIdsRef.current,
            }),
          );

          if (serverMessages.length > 0) {
            const latest = serverMessages[serverMessages.length - 1];
            setChats((prevChats) =>
              prevChats.map((c) => {
                if (String(c.id) !== cleanChatId) return c;
                const prevTs = parseISTInstant(c.lastMessage?.timestamp)?.getTime() ?? 0;
                const nextTs = parseISTInstant(latest.timestamp)?.getTime() ?? 0;
                if (nextTs < prevTs && c.lastMessage?.id) {
                  return c;
                }
                if (c.lastMessage?.id === latest.id && c.lastMessage?.content === latest.content) {
                  return c;
                }
                return { ...c, lastMessage: latest, updatedAt: latest.timestamp || c.updatedAt };
              }),
            );
          }
        } catch (error) {
          console.error('Failed to load messages:', error);
        } finally {
          if (messagesInFlightRef.current.get(flightKey) === run) {
            messagesInFlightRef.current.delete(flightKey);
          }
          if (!silent) setIsLoading(false);
        }
      })();

      messagesInFlightRef.current.set(flightKey, run);
      return run;
    },
    [user?.id],
  );

  // Load available users (coalesced per scope, merging server presence cleanly)
  const loadAvailableUsers = useCallback(async (): Promise<void> => {
    const activeScopeKey = scopeKeyRef.current;
    if (!user || !activeScopeKey) return;

    if (usersInFlightRef.current?.scopeKey === activeScopeKey) {
      return usersInFlightRef.current.promise;
    }

    const run = (async () => {
      try {
        const users = await chatService.getAvailableUsers();
        if (scopeKeyRef.current !== activeScopeKey) return;

        setPresenceByUserId((prev) => {
          let next = prev;
          for (const u of users) {
            if (typeof u.isOnline === 'boolean') {
              next = applyPresenceTransitionToMap(next, u.id, u.isOnline);
            }
          }
          return next;
        });

        setAvailableUsers(
          users.map((u) => {
            const liveOnline = resolveUserOnlineStatus(u.id, {
              presenceByUserId: presenceRef.current,
              userRecord: u,
            });
            return typeof liveOnline === 'boolean' ? { ...u, isOnline: liveOnline } : u;
          }),
        );
      } catch (error) {
        console.error('Failed to load available users:', error);
        toast({
          title: 'Error',
          description: 'Failed to load available users',
          variant: 'destructive',
        });
      } finally {
        if (usersInFlightRef.current?.promise === run) {
          usersInFlightRef.current = null;
        }
      }
    })();

    usersInFlightRef.current = { scopeKey: activeScopeKey, promise: run };
    return run;
  }, [toast, user]);

  // Send message – with optimistic UI and non-retrying timeout reconciliation
  const sendMessage = useCallback(
    async (
      content: string,
      messageType: 'text' | 'emoji' | 'image' | 'file' = 'text',
      replyTo?: string,
    ) => {
      if (!activeChat || !user) return;
      const targetChatId = activeChat.id;
      const targetChatType = activeChat.type;
      const activeScopeKey = scopeKeyRef.current;

      const optimisticId = `local_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const optimisticMessage: ChatMessage = {
        id: optimisticId,
        chatId: targetChatId,
        senderId: user.id?.toString(),
        senderName: 'You',
        senderRole: user.role,
        senderAvatar: user.profilePhoto,
        content,
        messageType,
        timestamp: toISTDateTimeISO(getSyncedNowDate()),
        isRead: false,
        replyTo,
      };

      setMessages((prev) => [...prev, optimisticMessage]);
      setChats((prev) =>
        prev.map((chat) =>
          chat.id === targetChatId
            ? { ...chat, lastMessage: optimisticMessage, updatedAt: optimisticMessage.timestamp }
            : chat,
        ),
      );

      try {
        const newMessage = await chatService.sendMessage(
          targetChatId,
          targetChatType,
          content,
          messageType,
          replyTo,
        );
        if (!newMessage.timestamp) {
          newMessage.timestamp = optimisticMessage.timestamp;
        }
        if ((messageType === 'image' || messageType === 'file') && newMessage.content.length < content.length) {
          newMessage.content = content;
        }
        if (newMessage.id && activeScopeKey) {
          seenChatMsgIdsRef.current.add(`${activeScopeKey}:${targetChatId}:${newMessage.id}`);
        }

        setMessages((prev) => mergeOrDeduplicateMessages(prev.filter((m) => m.id !== optimisticId), newMessage));
        setChats((prev) =>
          prev.map((chat) =>
            chat.id === targetChatId
              ? { ...chat, lastMessage: newMessage, updatedAt: newMessage.timestamp }
              : chat,
          ),
        );
      } catch (error) {
        console.error('Failed to send message:', error);
        if (messageType === 'text' || messageType === 'emoji') {
          setMessages((prev) => prev.filter((m) => m.id !== optimisticId));
          if (isTimeoutError(error)) {
            toast({
              title: 'Delivery Uncertain',
              description: 'Message send timed out. Checking conversation for delivery status.',
            });
            void loadMessages(targetChatId, targetChatType, true);
          } else {
            toast({
              title: 'Error',
              description: 'Failed to send message. Please try again.',
              variant: 'destructive',
            });
          }
        }
      }
    },
    [activeChat, loadMessages, toast, user],
  );

  // Send message with file – using the new with-file API
  const sendMessageWithFile = useCallback(
    async (file: File, content?: string, replyTo?: string) => {
      if (!activeChat || !user) return;
      const targetChatId = activeChat.id;
      const targetChatType = activeChat.type;
      const activeScopeKey = scopeKeyRef.current;

      const isImage = file.type.startsWith('image/');
      const messageType = isImage ? 'image' : 'file';
      const base64 = await chatService.fileToBase64(file);
      const localContent = isImage ? base64 : `${file.name}|${base64}`;

      const optimisticId = `local_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const optimisticMessage: ChatMessage = {
        id: optimisticId,
        chatId: targetChatId,
        senderId: user.id?.toString(),
        senderName: 'You',
        senderRole: user.role,
        senderAvatar: user.profilePhoto,
        content: localContent,
        messageType,
        timestamp: toISTDateTimeISO(getSyncedNowDate()),
        isRead: false,
        replyTo,
      };

      setMessages((prev) => [...prev, optimisticMessage]);
      setChats((prev) =>
        prev.map((chat) =>
          chat.id === targetChatId
            ? { ...chat, lastMessage: optimisticMessage, updatedAt: optimisticMessage.timestamp }
            : chat,
        ),
      );

      let fileToSend = file;
      if (isImage && file.size > 1024 * 512) {
        try {
          const compressedFile = await new Promise<File>((resolve) => {
            const reader = new FileReader();
            reader.readAsDataURL(file);
            reader.onload = (e) => {
              const img = new Image();
              img.onload = () => {
                const canvas = document.createElement('canvas');
                let width = img.width;
                let height = img.height;
                const maxWidth = 1024;
                if (width > maxWidth) {
                  height = (height * maxWidth) / width;
                  width = maxWidth;
                }
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d');
                ctx?.drawImage(img, 0, 0, width, height);
                canvas.toBlob(
                  (blob) => {
                    if (blob) {
                      resolve(new File([blob], file.name, { type: 'image/jpeg' }));
                    } else {
                      resolve(file);
                    }
                  },
                  'image/jpeg',
                  0.7,
                );
              };
              img.src = e.target?.result as string;
            };
          });
          fileToSend = compressedFile;
        } catch (e) {
          console.warn('Failed to compress image, sending original:', e);
        }
      }

      try {
        const newMessage = await chatService.sendMessageWithFile(
          targetChatId,
          targetChatType,
          fileToSend,
          content,
          replyTo,
        );
        if (!newMessage.timestamp) {
          newMessage.timestamp = optimisticMessage.timestamp;
        }
        if (newMessage.id && activeScopeKey) {
          seenChatMsgIdsRef.current.add(`${activeScopeKey}:${targetChatId}:${newMessage.id}`);
        }

        setMessages((prev) => mergeOrDeduplicateMessages(prev.filter((m) => m.id !== optimisticId), newMessage));
        setChats((prev) =>
          prev.map((chat) =>
            chat.id === targetChatId
              ? { ...chat, lastMessage: newMessage, updatedAt: newMessage.timestamp }
              : chat,
          ),
        );
      } catch (error: unknown) {
        console.error('Failed to send file message:', error);
        const errObj = error as { message?: string; status?: number };
        const isTooLarge = errObj?.message?.includes('413') || errObj?.status === 413;

        toast({
          title: isTooLarge ? 'File Too Large' : 'Upload Failed',
          description: isTooLarge
            ? 'The file is too large for the server. Please try a smaller file or compress it first.'
            : 'Could not send the file. Please try again.',
          variant: 'destructive',
        });
        setMessages((prev) => prev.filter((m) => m.id !== optimisticId));
      }
    },
    [activeChat, user, toast],
  );

  // Create or reopen chat (deduplicated per private target & upserted cleanly)
  const createChat = useCallback(
    async (
      type: 'individual' | 'group',
      participantIds: string[],
      name?: string,
      description?: string,
    ): Promise<Chat> => {
      const activeScopeKey = scopeKeyRef.current;
      if (type === 'individual') {
        const targetUserId = String(participantIds[0] || '').trim();
        const flightKey = `${activeScopeKey}:private:${targetUserId}`;
        const existingFlight = privateChatInFlightRef.current.get(flightKey);
        if (existingFlight) {
          return existingFlight;
        }

        const runPrivate = (async () => {
          try {
            const existingChat = chatsRef.current.find(
              (c) =>
                c.type === 'individual' &&
                c.participants.some((p) => String(p.userId) === targetUserId),
            );
            // Still call POST /chats/private/{user_id} when reopening or if backend manages soft-delete recovery cleanly,
            // while coalescing concurrent double-clicks and upserting the returned chat without duplicates
            if (existingChat) {
              return existingChat;
            }
            const created = await chatService.createChat(
              { type, name, description, participantIds: [targetUserId] },
              user?.id ? String(user.id) : undefined,
            );
            if (scopeKeyRef.current === activeScopeKey) {
              setChats((prev) => upsertChatSession(prev, created));
            }
            return created;
          } finally {
            if (privateChatInFlightRef.current.get(flightKey) === runPrivate) {
              privateChatInFlightRef.current.delete(flightKey);
            }
          }
        })();

        privateChatInFlightRef.current.set(flightKey, runPrivate);
        return runPrivate;
      }

      if (type === 'group' && name) {
        const normalizedInput = name.toLowerCase().replace(/\s+/g, '');
        const existingGroup = chatsRef.current.find(
          (c) =>
            c.type === 'group' &&
            c.name?.toLowerCase().replace(/\s+/g, '') === normalizedInput,
        );

        if (existingGroup) {
          toast({
            title: 'Group Already Exists',
            description: `A group named "${existingGroup.name}" already exists. Please choose a different name.`,
            variant: 'destructive',
          });
          throw new Error('Duplicate group name');
        }
      }

      try {
        const newChat = await chatService.createChat(
          { type, name, description, participantIds },
          user?.id ? String(user.id) : undefined,
        );
        setChats((prev) => upsertChatSession(prev, newChat));
        toast({
          title: 'Success',
          description: 'Group created successfully',
        });
        return newChat;
      } catch (error) {
        console.error('Failed to create chat:', error);
        if (error instanceof Error && error.message === 'Duplicate group name') {
          throw error;
        }
        toast({
          title: 'Error',
          description: 'Failed to create chat',
          variant: 'destructive',
        });
        throw error;
      }
    },
    [toast, user?.id],
  );

  // Mark messages as read (persisting local read-state guard against stale REST polls)
  const markAsRead = useCallback(async (chatId: string, messageIds: string[]) => {
    const cleanChatId = String(chatId || '').trim();
    const chat = chatsRef.current.find((c) => String(c.id) === cleanChatId);
    const chatType = chat?.type || (cleanChatId.includes('_') ? 'individual' : 'group');
    const activeScopeKey = scopeKeyRef.current;
    if (!cleanChatId || messageIds.length === 0) return;

    messageIds.forEach((msgId) => {
      if (activeScopeKey && msgId) {
        recentlyReadMsgIdsRef.current.add(
          buildScopedChatMessageKey(activeScopeKey, cleanChatId, msgId, chatType),
        );
      }
    });

    setChats((prev) =>
      prev.map((c) =>
        String(c.id) === cleanChatId
          ? { ...c, unreadCount: Math.max(0, c.unreadCount - messageIds.length) }
          : c,
      ),
    );
    setMessages((prev) =>
      prev.map((message) =>
        messageIds.includes(message.id) ? { ...message, isRead: true } : message,
      ),
    );

    try {
      await Promise.all(
        messageIds.map((msgId) => chatService.markMessageAsRead(cleanChatId, chatType, msgId)),
      );
    } catch (error) {
      console.error('Failed to mark messages as read:', error);
    }
  }, []);

  // Send typing status
  const sendTyping = useCallback(async (chatId: string) => {
    const chat = chatsRef.current.find((c) => c.id === chatId);
    if (!chat) return;
    try {
      await chatService.sendTypingStatus(chatId, chat.type);
    } catch (error) {
      console.error('Failed to send typing status:', error);
    }
  }, []);

  // Delete message (revalidates scope + generation, records tombstone, and avoids stale state/toast updates)
  const deleteMessage = useCallback(
    async (messageId: string) => {
      if (!activeChat) return;
      const targetChatId = activeChat.id;
      const targetChatType = activeChat.type;
      const capturedScopeKey = scopeKeyRef.current;
      const capturedScopeGen = scopeGenRef.current;
      if (!capturedScopeKey || !messageId) return;
      try {
        await chatService.deleteMessage(targetChatId, targetChatType, messageId);
        if (
          scopeKeyRef.current !== capturedScopeKey ||
          scopeGenRef.current !== capturedScopeGen
        ) {
          return;
        }
        recentlyDeletedMsgIdsRef.current.add(
          buildScopedChatMessageKey(capturedScopeKey, targetChatId, messageId, targetChatType),
        );
        if (
          activeChatRef.current &&
          String(activeChatRef.current.id) === String(targetChatId) &&
          activeChatRef.current.type === targetChatType
        ) {
          setMessages((prev) =>
            prev.filter(
              (message) =>
                !(
                  String(message.chatId) === String(targetChatId) &&
                  String(message.id) === String(messageId)
                ),
            ),
          );
        }
        toast({ title: 'Success', description: 'Message deleted' });
      } catch (error) {
        if (
          scopeKeyRef.current !== capturedScopeKey ||
          scopeGenRef.current !== capturedScopeGen
        ) {
          return;
        }
        console.error('Failed to delete message:', error);
        toast({ title: 'Error', description: 'Failed to delete message', variant: 'destructive' });
      }
    },
    [activeChat, toast],
  );

  // Edit message (programmatically guarded against call logs, system, non-editable, deleted, or unauthorized messages)
  const editMessage = useCallback(
    async (messageId: string, newContent: string) => {
      if (!activeChat) return;
      const targetMsg = messages.find(
        (m) => String(m.chatId) === String(activeChat.id) && String(m.id) === String(messageId),
      );
      const check = canEditChatMessage(targetMsg, {
        currentUserId: user?.id,
        nowMs: getSyncedNowMs(),
      });
      if (!check.allowed) {
        toast({
          title: 'Edit restricted',
          description:
            check.reason === 'window_expired'
              ? 'Messages can only be edited within 2 minutes of sending.'
              : 'This message cannot be edited.',
          variant: 'destructive',
        });
        return;
      }
      try {
        await chatService.editMessage(activeChat.id, activeChat.type, messageId, newContent);
        setMessages((prev) =>
          prev.map((message) =>
            message.id === messageId
              ? { ...message, content: newContent, editedAt: toISTDateTimeISO(getSyncedNowDate()) }
              : message,
          ),
        );
        toast({ title: 'Success', description: 'Message updated' });
      } catch (error) {
        console.error('Failed to edit message:', error);
        toast({ title: 'Error', description: 'Failed to edit message', variant: 'destructive' });
      }
    },
    [activeChat, messages, toast, user?.id],
  );

  // Update group name
  const updateGroupName = useCallback(
    async (chatId: string, newName: string) => {
      try {
        await chatService.updateGroupName(chatId, newName);
        setChats((prev) => prev.map((chat) => (chat.id === chatId ? { ...chat, name: newName } : chat)));
        if (activeChat?.id === chatId) {
          setActiveChat((prev) => (prev ? { ...prev, name: newName } : null));
        }
        toast({ title: 'Success', description: 'Group name updated' });
      } catch (error) {
        console.error('Failed to update group name:', error);
        toast({ title: 'Error', description: 'Failed to update group name', variant: 'destructive' });
      }
    },
    [activeChat, toast],
  );

  // Delete group
  const deleteGroup = useCallback(
    async (chatId: string) => {
      try {
        await chatService.deleteGroup(chatId);
        setChats((prev) => prev.filter((chat) => chat.id !== chatId));
        if (activeChat?.id === chatId) {
          setActiveChat(null);
        }
        toast({ title: 'Success', description: 'Group deleted' });
      } catch (error) {
        console.error('Failed to delete group:', error);
        toast({ title: 'Error', description: 'Failed to delete group', variant: 'destructive' });
      }
    },
    [activeChat, toast],
  );

  // Add participants
  const addParticipants = useCallback(
    async (chatId: string, userIds: string[]) => {
      try {
        await chatService.addParticipants(chatId, userIds);
        void loadChats(true);
        toast({ title: 'Success', description: `Added ${userIds.length} members` });
      } catch (error) {
        console.error('Failed to add participants:', error);
        toast({ title: 'Error', description: 'Failed to add participants', variant: 'destructive' });
      }
    },
    [loadChats, toast],
  );

  // Remove participants
  const removeParticipants = useCallback(
    async (chatId: string, userIds: string[]) => {
      try {
        await chatService.removeParticipant(chatId, userIds);
        const targetIdStr = String(chatId);
        const userIdsStr = userIds.map(String);

        setChats((prev) =>
          prev.map((chat) =>
            String(chat.id) === targetIdStr
              ? {
                  ...chat,
                  participants: (chat.participants || []).filter((p) => !userIdsStr.includes(String(p.userId))),
                  memberCount: Math.max(0, (chat.memberCount || chat.participants?.length || 0) - userIds.length),
                }
              : chat,
          ),
        );

        if (String(activeChat?.id) === targetIdStr) {
          setActiveChat((prev) =>
            prev
              ? {
                  ...prev,
                  participants: (prev.participants || []).filter((p) => !userIdsStr.includes(String(p.userId))),
                  memberCount: Math.max(0, (prev.memberCount || prev.participants?.length || 0) - userIds.length),
                }
              : null,
          );
        }

        toast({ title: 'Success', description: `Removed ${userIds.length} member(s)` });
      } catch (error: unknown) {
        console.error('Failed to remove participants:', error);
        const errMsg = error instanceof Error ? error.message : 'Failed to remove participants';
        toast({ title: 'Error', description: errMsg, variant: 'destructive' });
        throw error;
      }
    },
    [activeChat, toast],
  );

  // Handle active chat change
  const handleSetActiveChat = useCallback(
    (chat: Chat | null) => {
      const prevChatId = activeChatRef.current?.id;
      const nextChatId = chat?.id;
      const isSameChat = Boolean(prevChatId && nextChatId && String(prevChatId) === String(nextChatId));

      if (!chat && !prevChatId) return;
      if (isSameChat && messagesRef.current.some((m) => String(m.chatId) === String(nextChatId))) return;

      activeChatRef.current = chat;
      setActiveChat(chat);

      if (chat) {
        if (!isSameChat) {
          setMessages([]);
        }
        void loadMessages(chat.id, chat.type);
      } else {
        setMessages([]);
      }
    },
    [loadMessages],
  );

  const resolveConversation = useCallback(
    async (chatId: string | null, senderId: string | null = null, forceRetry = false) => {
      targetConversationRef.current = { chatId, senderId };
      const activeScopeKey = scopeKeyRef.current;

      if (authLoading || !user || !activeScopeKey) {
        setConversationResolutionStatus(!authLoading && !user ? 'CONFIRMED_NOT_FOUND' : 'INITIALIZING');
        setConversationResolutionError(null);
        return;
      }

      if (!chatId && !senderId) {
        resolveAbortRef.current?.abort();
        verifiedKeyCacheRef.current = null;
        setResolvedChat(null);
        setConversationResolutionError(null);
        setConversationResolutionStatus('SUCCESS');
        if (activeChatRef.current) {
          handleSetActiveChat(null);
        }
        return;
      }

      const matchedFromList = chatId
        ? chatsRef.current.find((c) => String(c.id) === String(chatId))
        : chatsRef.current.find(
            (c) =>
              c.type === 'individual' &&
              c.participants?.some((p) => String(p.userId) === String(senderId)),
          );

      if (matchedFromList) {
        verifiedKeyCacheRef.current = null;
        setResolvedChat(matchedFromList);
        setConversationResolutionError(null);
        setConversationResolutionStatus('SUCCESS');
        if (!activeChatRef.current || String(activeChatRef.current.id) !== String(matchedFromList.id)) {
          handleSetActiveChat(matchedFromList);
        }
        return;
      }

      const listStatus = chatsLoadStatusRef.current;
      if (!forceRetry && (listStatus === 'INITIALIZING' || listStatus === 'LOADING')) {
        setConversationResolutionError(null);
        setConversationResolutionStatus('LOADING');
        return;
      }

      let verificationChatId = chatId;
      let chatTypeHint: 'individual' | 'group' | undefined = chatId
        ? chatId.includes('_')
          ? 'individual'
          : 'group'
        : 'individual';

      if (!verificationChatId && senderId) {
        const myNum = Number(user.id);
        const peerNum = Number(senderId);
        if (Number.isFinite(myNum) && Number.isFinite(peerNum) && myNum > 0 && peerNum > 0) {
          const ordered = [myNum, peerNum].sort((a, b) => a - b);
          verificationChatId = `${ordered[0]}_${ordered[1]}`;
          chatTypeHint = 'individual';
        } else {
          if (listStatus === 'NETWORK_ERROR' || listStatus === 'UNAUTHORIZED') {
            setConversationResolutionError(chatsErrorRef.current || mapChatErrorMessage(null, 'conversation'));
            setConversationResolutionStatus(listStatus);
          } else {
            setResolvedChat(null);
            handleSetActiveChat(null);
            setConversationResolutionError(null);
            setConversationResolutionStatus('CONFIRMED_NOT_FOUND');
          }
          return;
        }
      }

      if (!verificationChatId) return;

      const targetKey = `${activeScopeKey}:${verificationChatId}`;
      if (!forceRetry && verifiedKeyCacheRef.current?.key === targetKey) {
        return;
      }

      const requestGen = ++resolveRequestGenRef.current;
      resolveAbortRef.current?.abort();
      const controller = new AbortController();
      resolveAbortRef.current = controller;

      verifiedKeyCacheRef.current = { key: targetKey, status: 'LOADING' };
      setConversationResolutionStatus('LOADING');
      setConversationResolutionError(null);

      const verification = await chatService.verifyConversationAccess(verificationChatId, {
        signal: controller.signal,
        chatTypeHint,
        currentUserId: String(user.id),
      });

      if (
        resolveRequestGenRef.current !== requestGen ||
        scopeKeyRef.current !== activeScopeKey ||
        controller.signal.aborted
      ) {
        return;
      }

      if (verification.status === 'SUCCESS' && verification.chat) {
        verifiedKeyCacheRef.current = { key: targetKey, status: 'SUCCESS' };
        const verifiedChat = verification.chat;
        setResolvedChat(verifiedChat);
        setConversationResolutionError(null);
        setConversationResolutionStatus('SUCCESS');
        setChats((prev) => upsertChatSession(prev, verifiedChat));
        handleSetActiveChat(verifiedChat);
        return;
      }

      if (verification.status === 'CONFIRMED_NOT_FOUND') {
        verifiedKeyCacheRef.current = { key: targetKey, status: 'CONFIRMED_NOT_FOUND' };
        setResolvedChat(null);
        handleSetActiveChat(null);
        setConversationResolutionError(null);
        setConversationResolutionStatus('CONFIRMED_NOT_FOUND');
        return;
      }

      if (verification.status === 'UNAUTHORIZED') {
        verifiedKeyCacheRef.current = { key: targetKey, status: 'UNAUTHORIZED' };
        setResolvedChat(null);
        handleSetActiveChat(null);
        setConversationResolutionError(mapChatErrorMessage(verification.error, 'conversation'));
        setConversationResolutionStatus('UNAUTHORIZED');
        return;
      }

      verifiedKeyCacheRef.current = { key: targetKey, status: 'NETWORK_ERROR' };
      setConversationResolutionError(mapChatErrorMessage(verification.error, 'conversation'));
      setConversationResolutionStatus('NETWORK_ERROR');
    },
    [authLoading, handleSetActiveChat, user],
  );

  const retryLoadChats = useCallback(async () => {
    setChatsError(null);
    await loadChats(false);
  }, [loadChats]);

  const retryResolveConversation = useCallback(async () => {
    const { chatId, senderId } = targetConversationRef.current;
    verifiedKeyCacheRef.current = null;
    await Promise.all([loadChats(false), resolveConversation(chatId, senderId, true)]);
  }, [loadChats, resolveConversation]);

  // Refs for polling & realtime subscriptions
  const activeChatRef = useRef<Chat | null>(null);
  const loadChatsRef = useRef(loadChats);
  const loadMessagesRef = useRef(loadMessages);
  const loadAvailableUsersRef = useRef(loadAvailableUsers);

  activeChatRef.current = activeChat;
  loadChatsRef.current = loadChats;
  loadMessagesRef.current = loadMessages;
  loadAvailableUsersRef.current = loadAvailableUsers;

  // Real-time Socket.IO subscription layered on shared authenticated transport (never disconnects calls)
  useEffect(() => {
    if (!currentScopeKey || !user?.id || !effectiveScope.companySlug) {
      return;
    }

    const activeUid = String(user.id);
    const activeSlug = effectiveScope.companySlug;
    const capturedScopeKey = currentScopeKey;

    const unsubRealtime = chatRealtimeService.subscribeScoped({
      userId: activeUid,
      companySlug: activeSlug,
      scopeKey: capturedScopeKey,
      onEvent: (event) => {
        if (scopeKeyRef.current !== capturedScopeKey) return;

        if (event.type === 'user:online' || event.type === 'user:offline') {
          setPresenceByUserId((prev) => applyPresenceTransitionToMap(prev, event.userId, event.isOnline));
          setAvailableUsers((prev) =>
            prev.map((u) =>
              normalizePresenceUserId(u.id) === event.userId ? { ...u, isOnline: event.isOnline } : u,
            ),
          );
          setChats((prev) =>
            prev.map((c) => ({
              ...c,
              participants: c.participants.map((p) =>
                normalizePresenceUserId(p.userId) === event.userId
                  ? { ...p, isOnline: event.isOnline }
                  : p,
              ),
            })),
          );
          return;
        }

        if (event.type === 'presence:list') {
          setPresenceByUserId((prev) => applyPresenceListToMap(prev, event));
          const updatedMap = applyPresenceListToMap(presenceRef.current, event);
          setAvailableUsers((prev) =>
            prev.map((u) => {
              const uid = normalizePresenceUserId(u.id);
              if (!uid || !Object.prototype.hasOwnProperty.call(updatedMap, uid)) return u;
              return { ...u, isOnline: updatedMap[uid] };
            }),
          );
          return;
        }

        if (event.type === 'chat:new_message') {
          // Narrowly integrate shared room call logs; ordinary employee messages continue
          // through the existing chat:notification pipeline to avoid duplicate processing.
          if (!event.isCallLog || !event.message || !event.chatId) {
            return;
          }
          const targetChatId = event.chatId;
          const targetChatType = event.chatType;
          const incomingMsg = event.message;
          if (
            incomingMsg.id &&
            hasScopedChatMessageKey(
              recentlyDeletedMsgIdsRef.current,
              capturedScopeKey,
              targetChatId,
              String(incomingMsg.id),
              targetChatType,
            )
          ) {
            return;
          }
          if (
            activeChatRef.current &&
            String(activeChatRef.current.id) === String(targetChatId) &&
            (!targetChatType || activeChatRef.current.type === targetChatType)
          ) {
            setMessages((prev) => mergeOrDeduplicateMessages(prev, incomingMsg));
          }
          const hasExistingChat = chatsRef.current.some(
            (c) =>
              String(c.id) === String(targetChatId) &&
              (!targetChatType || c.type === targetChatType),
          );
          if (hasExistingChat) {
            setChats((prev) =>
              applyIncomingCallLogToChats({
                chats: prev,
                chatId: targetChatId,
                chatType: targetChatType,
                message: incomingMsg,
              }),
            );
          } else {
            void loadChatsRef.current(true);
          }
          return;
        }

        if (event.type === 'chat:notification') {
          const targetChatId = event.chatId || event.message?.chatId;
          const targetChatType = event.chatType;
          const incomingMsg = event.message;
          const sameChatFocused = isActiveChatWindowFocused(
            targetChatId,
            activeChatRef.current,
            targetChatType,
          );

          if (incomingMsg && targetChatId) {
            const msgIdStr = String(incomingMsg.id || '');
            if (
              msgIdStr &&
              hasScopedChatMessageKey(
                recentlyDeletedMsgIdsRef.current,
                capturedScopeKey,
                targetChatId,
                msgIdStr,
                targetChatType,
              )
            ) {
              return;
            }
            const dedupKey = msgIdStr
              ? buildScopedChatMessageKey(capturedScopeKey, targetChatId, msgIdStr, targetChatType)
              : '';
            const isDuplicate = Boolean(dedupKey && seenChatMsgIdsRef.current.has(dedupKey));

            const chatSnap = chatsRef.current.find(
              (c) =>
                String(c.id) === String(targetChatId) &&
                (!targetChatType || c.type === targetChatType),
            ) || {
              id: targetChatId,
              name: event.groupName || event.senderName || 'Chat',
              type: targetChatType || (targetChatId.includes('_') ? 'individual' : 'group'),
            };

            notifyIncomingChatMessage(chatSnap, incomingMsg, capturedScopeKey, user);

            if (
              activeChatRef.current &&
              String(activeChatRef.current.id) === String(targetChatId) &&
              (!targetChatType || activeChatRef.current.type === targetChatType)
            ) {
              setMessages((prev) => mergeOrDeduplicateMessages(prev, incomingMsg));
            }

            const hasExistingChat = chatsRef.current.some(
              (c) =>
                String(c.id) === String(targetChatId) &&
                (!targetChatType || c.type === targetChatType),
            );
            if (hasExistingChat) {
              setChats((prev) =>
                applyIncomingChatNotificationToChats({
                  chats: prev,
                  event,
                  currentUserId: activeUid,
                  isSameChatFocused: sameChatFocused,
                  isDuplicateMessage: isDuplicate,
                }),
              );
            } else {
              void loadChatsRef.current(true);
            }
          }

          if (event.needsReconciliation) {
            void loadChatsRef.current(true);
            if (
              targetChatId &&
              activeChatRef.current &&
              String(activeChatRef.current.id) === String(targetChatId) &&
              (!targetChatType || activeChatRef.current.type === targetChatType)
            ) {
              void loadMessagesRef.current(targetChatId, activeChatRef.current.type, true);
            }
          }
        }
      },
      onReconnect: () => {
        if (scopeKeyRef.current !== capturedScopeKey) return;
        // Authoritative recovery without clearing last-known presence before sync arrives
        void loadChatsRef.current(true);
        void loadAvailableUsersRef.current();
        const currentActive = activeChatRef.current;
        if (currentActive) {
          void loadMessagesRef.current(currentActive.id, currentActive.type, true);
        }
      },
    });

    return () => {
      unsubRealtime();
    };
  }, [currentScopeKey, effectiveScope.companySlug, notifyIncomingChatMessage, user]);

  // Reset chat state immediately on auth/company scope changes and run initial scoped load + backup polling
  useEffect(() => {
    scopeGenRef.current += 1;
    chatsRequestGenRef.current += 1;
    resolveRequestGenRef.current += 1;
    chatsAbortRef.current?.abort();
    resolveAbortRef.current?.abort();
    chatsFlightCoordinatorRef.current.reset();
    usersInFlightRef.current = null;
    messagesInFlightRef.current.clear();
    messagesRequestGenRef.current.clear();
    privateChatInFlightRef.current.clear();
    hasChatBaselineRef.current = false;
    seenChatMsgIdsRef.current.clear();
    recentlyReadMsgIdsRef.current.clear();
    recentlyDeletedMsgIdsRef.current.clear();
    verifiedKeyCacheRef.current = null;

    activeChatRef.current = null;
    chatsRef.current = [];
    messagesRef.current = [];
    setChats([]);
    setActiveChat(null);
    setResolvedChat(null);
    setMessages([]);
    setAvailableUsers([]);
    setPresenceByUserId({});
    setChatsError(null);
    setConversationResolutionError(null);

    if (!currentScopeKey) {
      setChatsLoadStatus(!authLoading && !user ? 'EMPTY' : 'INITIALIZING');
      setConversationResolutionStatus('INITIALIZING');
      return;
    }

    setChatsLoadStatus('LOADING');
    setConversationResolutionStatus('LOADING');
    void loadChats(false);
    void loadAvailableUsers();

    // Backup REST polling coexists safely with instant Socket.IO events (coalesced, pauses when hidden)
    const intervalId = setInterval(() => {
      if (loadChatsRef.current) {
        void loadChatsRef.current(true);
      }
      const currentActive = activeChatRef.current;
      if (currentActive && loadMessagesRef.current) {
        void loadMessagesRef.current(currentActive.id, currentActive.type, true);
      }
    }, 10_000);

    return () => {
      clearInterval(intervalId);
      chatsAbortRef.current?.abort();
      resolveAbortRef.current?.abort();
    };
  }, [currentScopeKey, authLoading, user, loadChats, loadAvailableUsers]);

  const value: ChatContextType = {
    chats,
    activeChat,
    messages,
    availableUsers,
    presenceByUserId,
    getUserPresence,
    isLoading,
    chatsLoadStatus,
    chatsError,
    conversationResolutionStatus,
    conversationResolutionError,
    resolvedChat,
    unreadCount,
    setActiveChat: handleSetActiveChat,
    sendMessage,
    sendMessageWithFile,
    createChat,
    loadChats,
    retryLoadChats,
    resolveConversation,
    retryResolveConversation,
    loadMessages,
    loadAvailableUsers,
    markAsRead,
    deleteMessage,
    editMessage,
    sendTyping,
    updateGroupName,
    deleteGroup,
    addParticipants,
    removeParticipants,
    isLightboxOpen,
    setIsLightboxOpen,
  };

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
};

export const useChat = () => {
  const context = useContext(ChatContext);
  if (!context) {
    throw new Error('useChat must be used within a ChatProvider');
  }
  return context;
};

// Safe version that returns null if provider is not available
export const useChatSafe = () => {
  const context = useContext(ChatContext);
  return context;
};
