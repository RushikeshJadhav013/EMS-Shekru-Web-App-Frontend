import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { Chat, ChatMessage, User } from '@/types';
import { chatService } from '@/services/chatService';
import { apiService } from '@/lib/api';
import { useAuth } from './AuthContext';
import { useToast } from '@/hooks/use-toast';
import { playNotificationChime } from '@/utils/notificationSound';
import { areAppNotificationsEnabled, showNativeDesktopNotification } from '@/utils/desktopNotifications';
import { getChatNavigationUrl } from '@/utils/navigation';
import { parseISTInstant, toISTDateTimeISO } from '@/utils/istCalendar';
import {
  isAbortedRequestError,
  isTimeoutError,
  isUnauthorizedError,
  mapChatErrorMessage,
} from '@/utils/safeUserError';

function extractRouteCompanySlug(pathname: string): string | null {
  const firstSegment = pathname.split('/').filter(Boolean)[0] || '';
  if (
    !firstSegment ||
    ['admin', 'hr', 'manager', 'team_lead', 'teamlead', 'employee', 'staff', 'login', 'register', 'forgot-password', 'reset-pin'].includes(
      firstSegment.toLowerCase(),
    )
  ) {
    return null;
  }
  return firstSegment;
}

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
  loadMessages: (chatId: string, type?: 'individual' | 'group') => Promise<void>;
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

export const ChatProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [chats, setChats] = useState<Chat[]>([]);
  const [activeChat, setActiveChat] = useState<Chat | null>(null);
  const [resolvedChat, setResolvedChat] = useState<Chat | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [availableUsers, setAvailableUsers] = useState<User[]>([]);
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
    window.addEventListener('staffly-scope-changed', onScopeChanged);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('staffly-scope-changed', onScopeChanged);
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
  const chatsLoadStatusRef = useRef<ChatLoadStatus>(chatsLoadStatus);
  const chatsErrorRef = useRef<string | null>(chatsError);
  const scopeKeyRef = useRef<string>(currentScopeKey);
  const hasChatBaselineRef = useRef<boolean>(false);
  const seenChatMsgIdsRef = useRef<Set<string>>(new Set());
  const chatsAbortRef = useRef<AbortController | null>(null);
  const chatsRequestGenRef = useRef<number>(0);
  const resolveAbortRef = useRef<AbortController | null>(null);
  const resolveRequestGenRef = useRef<number>(0);
  const verifiedKeyCacheRef = useRef<{ key: string; status: ChatLoadStatus } | null>(null);
  const targetConversationRef = useRef<{ chatId: string | null; senderId: string | null }>({
    chatId: null,
    senderId: null,
  });

  useEffect(() => {
    chatsRef.current = chats;
  }, [chats]);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  useEffect(() => {
    chatsLoadStatusRef.current = chatsLoadStatus;
  }, [chatsLoadStatus]);
  useEffect(() => {
    chatsErrorRef.current = chatsError;
  }, [chatsError]);
  useEffect(() => {
    scopeKeyRef.current = currentScopeKey;
  }, [currentScopeKey]);

  // RBAC Filtering logic
  const isUserVisible = useCallback((targetUser: { role: string; department?: string; id: string }) => {
    if (!user) return false;
    if (user.id === targetUser.id) return true;

    const cr = user.role;
    const cd = user.department || '';
    const tr = targetUser.role;
    const td = targetUser.department || '';

    // Admin & HR: Can chat with everyone
    if (cr === 'admin' || cr === 'hr') return true;

    // Manager Visibility
    if (cr === 'manager') {
      // Admin, HR, All Managers
      if (['admin', 'hr', 'manager'].includes(tr)) return true;
      // Own department (TL, Employee)
      return td === cd;
    }

    // Team Lead Visibility
    if (cr === 'team_lead') {
      // Admin, HR
      if (['admin', 'hr'].includes(tr)) return true;
      // Own department (Manager, TL, Emp)
      return td === cd;
    }

    // Employee Visibility
    if (cr === 'employee') {
      // Admin, HR
      if (['admin', 'hr'].includes(tr)) return true;
      // Own department (Manager, TL, Emp)
      return td === cd;
    }

    return false;
  }, [user]);

  // Calculate total unread count
  const unreadCount = chats.reduce((total, chat) => total + chat.unreadCount, 0);

  // Load chats
  const loadChats = useCallback(async (silent = false) => {
    const activeUser = user;
    const activeScopeKey = scopeKeyRef.current;
    if (authLoading || !activeUser || !activeScopeKey) {
      setChatsLoadStatus(!authLoading && !activeUser ? 'EMPTY' : 'INITIALIZING');
      return;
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

    try {
      const fetchedChats = await chatService.getChats({ signal: controller.signal });
      if (
        chatsRequestGenRef.current !== requestGen ||
        scopeKeyRef.current !== activeScopeKey ||
        controller.signal.aborted
      ) {
        return;
      }

      const prevChats = chatsRef.current;

      const notifyIncomingChatMessage = (chat: Chat, msg?: ChatMessage | null) => {
        if (!activeUser || !msg || !msg.id) return;
        if (!areAppNotificationsEnabled()) return;

        const msgIdStr = String(msg.id);
        if (seenChatMsgIdsRef.current.has(msgIdStr)) return;
        seenChatMsgIdsRef.current.add(msgIdStr);
        if (seenChatMsgIdsRef.current.size > 500) {
          const oldest = seenChatMsgIdsRef.current.values().next().value;
          if (oldest) seenChatMsgIdsRef.current.delete(oldest);
        }

        // Never notify for messages sent by the currently logged-in user
        if (msg.senderId && String(msg.senderId) === String(activeUser.id)) return;

        // Skip alerting if the user is actively viewing this exact open conversation
        const isViewingSameChatFocused =
          activeChatRef.current &&
          String(activeChatRef.current.id) === String(chat.id) &&
          typeof document !== 'undefined' &&
          !document.hidden &&
          document.visibilityState === 'visible' &&
          document.hasFocus();
        if (isViewingSameChatFocused) return;

        const senderName = msg.senderName || chat.name || 'Teammate';
        const title = chat.type === 'group'
          ? `${chat.name || 'Group Chat'} • ${senderName}`
          : `New message from ${senderName}`;
        const body =
          msg.messageType === 'image'
            ? 'Sent an image'
            : msg.messageType === 'file'
              ? 'Sent a file'
              : msg.content || 'Sent you a message';

        playNotificationChime();

        const { url, state } = getChatNavigationUrl(activeUser.role, chat.id, msg.senderId);
        showNativeDesktopNotification({
          title,
          body,
          tag: `staffly-chat-msg-${msgIdStr}`,
          url,
          state,
          type: 'chat',
        });
      };

      if (!hasChatBaselineRef.current) {
        hasChatBaselineRef.current = true;
        fetchedChats.forEach((fc) => {
          if (fc.lastMessage?.id) {
            seenChatMsgIdsRef.current.add(String(fc.lastMessage.id));
          }
        });
      } else {
        fetchedChats.forEach((fc) => {
          const lastMsg = fc.lastMessage;
          if (!lastMsg?.id || !lastMsg.content) return;
          const prevMatch = prevChats.find((p) => String(p.id) === String(fc.id));
          const prevMsgId = prevMatch?.lastMessage?.id ? String(prevMatch.lastMessage.id) : null;
          const isNewerMsg = prevMsgId ? String(lastMsg.id) !== prevMsgId : fc.unreadCount > 0;
          if (isNewerMsg && (fc.unreadCount > 0 || prevMatch !== undefined)) {
            notifyIncomingChatMessage(fc, lastMsg);
          } else {
            seenChatMsgIdsRef.current.add(String(lastMsg.id));
          }
        });
      }

      setChats(prev => {
        // ... (rest of existing setChats logic)
        return fetchedChats.map(fc => {
          const localMatch = prev.find(p => String(p.id) === String(fc.id));
          if (localMatch && localMatch.lastMessage && fc.lastMessage) {
            const localTime = parseISTInstant(localMatch.lastMessage.timestamp)?.getTime() ?? 0;
            const fetchedTime = parseISTInstant(fc.lastMessage.timestamp)?.getTime() ?? 0;

            if (localTime > fetchedTime) {
              return {
                ...fc,
                lastMessage: localMatch.lastMessage,
                updatedAt: localMatch.updatedAt || localMatch.lastMessage.timestamp,
                unreadCount: fc.unreadCount
              };
            }
          }
          return fc;
        });
      });

      setChatsError(null);
      setChatsLoadStatus(fetchedChats.length === 0 ? 'EMPTY' : 'SUCCESS');

      const chatsToSync = fetchedChats.filter(c => {
        if (!c.lastMessage || !c.lastMessage.timestamp) return false;
        if (!c.lastMessage.content) return true;
        if (!silent) return true;
        const prevMatch = prevChats.find(p => String(p.id) === String(c.id));
        const prevTime = prevMatch?.lastMessage?.timestamp
          ? (parseISTInstant(prevMatch.lastMessage.timestamp)?.getTime() ?? 0)
          : 0;
        const currTime = parseISTInstant(c.lastMessage.timestamp)?.getTime() ?? 0;
        return currTime > prevTime;
      });
      if (chatsToSync.length > 0) {
        Promise.all(chatsToSync.map(async chat => {
          try {
            // Fetch the truly latest message for each chat
            const msgs = await chatService.getChatMessages(chat.id, chat.type, 1, 1, {
              signal: controller.signal,
            });
            if (
              chatsRequestGenRef.current !== requestGen ||
              scopeKeyRef.current !== activeScopeKey
            ) {
              return;
            }
            if (msgs.length > 0) {
              // API returns [newest, second newest, ...] so index 0 is the latest
              const actualLatestMessage = msgs[0];
              if (silent && chat.unreadCount > 0) {
                notifyIncomingChatMessage(chat, actualLatestMessage);
              } else if (actualLatestMessage?.id) {
                seenChatMsgIdsRef.current.add(String(actualLatestMessage.id));
              }
              setChats(prev => prev.map(c => {
                if (String(c.id) !== String(chat.id)) return c;
                if (c.lastMessage?.id === actualLatestMessage.id && c.lastMessage?.content === actualLatestMessage.content) {
                  return c;
                }
                return { ...c, lastMessage: actualLatestMessage, updatedAt: actualLatestMessage.timestamp };
              }));
            }
          } catch {
            // Individual preview message fetch error does not invalidate the loaded session list
          }
        }));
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

      // Preserve existing valid conversations on transient background refresh failures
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
  }, [authLoading, user]);

  // Load messages for a specific chat
  const loadMessages = useCallback(async (chatId: string, type?: 'individual' | 'group', silent = false) => {
    const scopeAtStart = scopeKeyRef.current;
    if (!scopeAtStart) return;

    // Only show loading if we don't have any messages yet for this chat
    const hasMessages = messagesRef.current.some(m => String(m.chatId) === String(chatId));
    if (!silent && !hasMessages) setIsLoading(true);
    try {
      let chatType = type;
      if (!chatType) {
        // Use ref instead of closing over chats state — avoids dependency on chats
        const chat = chatsRef.current.find(c => String(c.id) === String(chatId));
        chatType = chat?.type || (chatId.includes('_') ? 'individual' : 'group');
      }

      const fetchedMessages = await chatService.getChatMessages(chatId, chatType);

      // Guard against stale response if scope changed, user switched to another chat, or exited while loading
      if (
        scopeKeyRef.current !== scopeAtStart ||
        !activeChatRef.current ||
        String(activeChatRef.current.id) !== String(chatId)
      ) {
        return;
      }

      const serverMessages = [...fetchedMessages].reverse();

      setMessages(prev => {
        const sameChatPrev = prev.filter(m => String(m.chatId) === String(chatId));
        const mergedServerMessages = serverMessages.map(sm => {
          const localMatch = sameChatPrev.find(pm => pm.id === sm.id);
          if (localMatch && localMatch.content.length > sm.content.length) {
            return { ...sm, content: localMatch.content, messageType: localMatch.messageType };
          }
          return sm;
        });

        const localOnly = sameChatPrev.filter(m => typeof m.id === 'string' && m.id.startsWith('local_'));
        const unsyncedLocals = localOnly.filter(lm => {
          const lmMs = parseISTInstant(lm.timestamp)?.getTime() ?? 0;
          return !mergedServerMessages.some(sm => {
            if (sm.senderId !== lm.senderId || sm.messageType !== lm.messageType) return false;
            const sameContent = lm.messageType === 'text' ? sm.content === lm.content : true;
            if (!sameContent) return false;
            const smMs = parseISTInstant(sm.timestamp)?.getTime();
            return smMs !== undefined ? Math.abs(smMs - lmMs) < 120_000 : true;
          });
        });

        const existingIds = new Set(mergedServerMessages.map(m => m.id));
        const missingButRecent = sameChatPrev.filter(m => {
          if (typeof m.id !== 'string' || m.id.startsWith('local_') || existingIds.has(m.id)) return false;
          const msgMs = parseISTInstant(m.timestamp)?.getTime();
          return msgMs !== undefined && Math.abs(Date.now() - msgMs) < 15000;
        });

        return [...mergedServerMessages, ...unsyncedLocals, ...missingButRecent];
      });

      if (serverMessages.length > 0) {
        const latest = serverMessages[serverMessages.length - 1];
        setChats(prevChats => prevChats.map(c =>
          String(c.id) === String(chatId) && (c.lastMessage?.id !== latest.id || c.lastMessage?.content !== latest.content)
            ? { ...c, lastMessage: latest, updatedAt: latest.timestamp }
            : c
        ));
      }
    } catch (error) {
      console.error('Failed to load messages:', error);
    } finally {
      if (!silent) setIsLoading(false);
    }
  }, []); // No deps: uses chatsRef.current and activeChatRef.current

  // Load available users — only depends on user, not on isUserVisible
  const loadAvailableUsers = useCallback(async () => {
    if (!user) return;

    try {
      const users = await chatService.getAvailableUsers();
      setAvailableUsers(users);
    } catch (error) {
      console.error('Failed to load available users:', error);
      toast({
        title: 'Error',
        description: 'Failed to load available users',
        variant: 'destructive',
      });
    }
  }, [user, toast]);

  // Send message – with optimistic UI and non-retrying timeout reconciliation
  const sendMessage = useCallback(async (content: string, messageType: 'text' | 'emoji' | 'image' | 'file' = 'text', replyTo?: string) => {
    if (!activeChat || !user) return;
    const targetChatId = activeChat.id;
    const targetChatType = activeChat.type;

    // Build an optimistic message so the UI updates immediately
    const optimisticId = `local_${Date.now()}`;
    const optimisticMessage: ChatMessage = {
      id: optimisticId,
      chatId: targetChatId,
      senderId: user.id?.toString(),
      senderName: 'You',
      senderRole: user.role,
      content,
      messageType,
      timestamp: toISTDateTimeISO(new Date()),
      isRead: false,
      replyTo,
    };

    // Add optimistically to both messages list and chat preview
    setMessages(prev => [...prev, optimisticMessage]);
    setChats(prev => prev.map(chat =>
      chat.id === targetChatId
        ? { ...chat, lastMessage: optimisticMessage, updatedAt: optimisticMessage.timestamp }
        : chat
    ));

    try {
      const newMessage = await chatService.sendMessage(targetChatId, targetChatType, content, messageType, replyTo);
      if (!newMessage.timestamp) {
        newMessage.timestamp = optimisticMessage.timestamp;
      }

      // If server version is truncated, keep local version
      if ((messageType === 'image' || messageType === 'file') && newMessage.content.length < content.length) {
        newMessage.content = content;
      }

      // Replace optimistic message with server-confirmed one
      setMessages(prev => prev.map(m => m.id === optimisticId ? newMessage : m));
      setChats(prev => prev.map(chat =>
        chat.id === targetChatId
          ? { ...chat, lastMessage: newMessage, updatedAt: newMessage.timestamp }
          : chat
      ));
    } catch (error) {
      console.error('Failed to send message:', error);
      if (messageType === 'text' || messageType === 'emoji') {
        setMessages(prev => prev.filter(m => m.id !== optimisticId));
        if (isTimeoutError(error)) {
          // Never auto-replay uncertain POST sends; quietly reconcile via existing GET messages API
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
  }, [activeChat, loadMessages, toast, user]);

  // Send message with file – using the new with-file API
  const sendMessageWithFile = useCallback(async (file: File, content?: string, replyTo?: string) => {
    if (!activeChat || !user) return;

    const isImage = file.type.startsWith('image/');
    const messageType = isImage ? 'image' : 'file';

    // Create local preview content
    const base64 = await chatService.fileToBase64(file);
    const localContent = isImage ? base64 : `${file.name}|${base64}`;

    // Build an optimistic message
    const optimisticId = `local_${Date.now()}`;
    const optimisticMessage: ChatMessage = {
      id: optimisticId,
      chatId: activeChat.id,
      senderId: user.id?.toString(),
      senderName: 'You',
      senderRole: user.role,
      content: localContent,
      messageType,
      timestamp: toISTDateTimeISO(new Date()),
      isRead: false,
      replyTo,
    };

    setMessages(prev => [...prev, optimisticMessage]);

    // Update sidebar optimistically as well so the latest image shows as "Image" in the list immediately
    setChats(prev => prev.map(chat =>
      chat.id === activeChat.id
        ? { ...chat, lastMessage: optimisticMessage, updatedAt: optimisticMessage.timestamp }
        : chat
    ));

    let fileToSend = file;

    // If it's an image, compress it to avoid 413 "Request Entity Too Large" errors
    if (isImage && file.size > 1024 * 512) { // Only compress if larger than 0.5MB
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
              canvas.toBlob((blob) => {
                if (blob) {
                  resolve(new File([blob], file.name, { type: 'image/jpeg' }));
                } else {
                  resolve(file);
                }
              }, 'image/jpeg', 0.7);
            };
            img.src = e.target?.result as string;
          };
        });
        fileToSend = compressedFile;
      } catch (e) {
        console.warn("Failed to compress image, sending original:", e);
      }
    }

    try {
      const newMessage = await chatService.sendMessageWithFile(activeChat.id, activeChat.type, fileToSend, content, replyTo);
      if (!newMessage.timestamp) {
        newMessage.timestamp = optimisticMessage.timestamp;
      }

      // Replace optimistic message with server-confirmed one
      setMessages(prev => prev.map(m => m.id === optimisticId ? newMessage : m));
      setChats(prev => prev.map(chat =>
        chat.id === activeChat.id
          ? { ...chat, lastMessage: newMessage, updatedAt: newMessage.timestamp }
          : chat
      ));
    } catch (error: any) {
      console.error('Failed to send file message:', error);

      const isTooLarge = error.message?.includes('413') || error.status === 413;

      toast({
        title: isTooLarge ? 'File Too Large' : 'Upload Failed',
        description: isTooLarge
          ? 'The file is too large for the server. Please try a smaller file or compress it first.'
          : 'Could not send the file. Please try again.',
        variant: 'destructive',
      });
      // Filter out only if it's not a background poll issue
      setMessages(prev => prev.filter(m => m.id !== optimisticId));
    }
  }, [activeChat, user, toast]);

  // Create new chat
  const createChat = useCallback(async (
    type: 'individual' | 'group',
    participantIds: string[],
    name?: string,
    description?: string
  ): Promise<Chat> => {
    // Check if 1-to-1 chat already exists
    if (type === 'individual') {
      const targetUserId = participantIds[0];
      const existingChat = chats.find(c =>
        c.type === 'individual' &&
        c.participants.some(p => p.userId === targetUserId)
      );

      if (existingChat) {
        return existingChat;
      }
    }


    // Check if group with same name already exists
    if (type === 'group' && name) {
      // Normalize: remove all spaces and convert to lowercase for comparison
      const normalizedInput = name.toLowerCase().replace(/\s+/g, '');

      const existingGroup = chats.find(c =>
        c.type === 'group' &&
        c.name?.toLowerCase().replace(/\s+/g, '') === normalizedInput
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
      const newChat = await chatService.createChat({
        type,
        name,
        description,
        participantIds,
      });

      setChats(prev => [newChat, ...prev]);
      toast({
        title: 'Success',
        description: `${type === 'group' ? 'Group' : 'Chat'} created successfully`,
      });

      return newChat;
    } catch (error) {
      console.error('Failed to create chat:', error);

      // Don't show duplicate error toast again if we already showed it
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
  }, [chats, toast]);

  // Mark messages as read
  const markAsRead = useCallback(async (chatId: string, messageIds: string[]) => {
    const chat = chatsRef.current.find(c => c.id === chatId);
    if (!chat || messageIds.length === 0) return;

    try {
      await Promise.all(messageIds.map(msgId => chatService.markMessageAsRead(chatId, chat.type, msgId)));

      setChats(prev => prev.map(c =>
        c.id === chatId ? { ...c, unreadCount: Math.max(0, c.unreadCount - messageIds.length) } : c
      ));

      setMessages(prev => prev.map(message =>
        messageIds.includes(message.id) ? { ...message, isRead: true } : message
      ));
    } catch (error) {
      console.error('Failed to mark messages as read:', error);
    }
  }, []); // No deps: uses chatsRef.current

  // Send typing status
  const sendTyping = useCallback(async (chatId: string) => {
    const chat = chatsRef.current.find(c => c.id === chatId);
    if (!chat) return;
    try {
      await chatService.sendTypingStatus(chatId, chat.type);
    } catch (error) {
      console.error('Failed to send typing status:', error);
    }
  }, []); // No deps: uses chatsRef.current

  // Delete message
  const deleteMessage = useCallback(async (messageId: string) => {
    if (!activeChat) return;

    try {
      await chatService.deleteMessage(activeChat.id, activeChat.type, messageId);
      setMessages(prev => prev.filter(message => message.id !== messageId));

      toast({
        title: 'Success',
        description: 'Message deleted',
      });
    } catch (error) {
      console.error('Failed to delete message:', error);
      toast({
        title: 'Error',
        description: 'Failed to delete message',
        variant: 'destructive',
      });
    }
  }, [activeChat, toast]);

  // Edit message
  const editMessage = useCallback(async (messageId: string, newContent: string) => {
    if (!activeChat) return;

    try {
      await chatService.editMessage(activeChat.id, activeChat.type, messageId, newContent);
      setMessages(prev => prev.map(message =>
        message.id === messageId ? { ...message, content: newContent, editedAt: toISTDateTimeISO(new Date()) } : message
      ));

      toast({
        title: 'Success',
        description: 'Message updated',
      });
    } catch (error) {
      console.error('Failed to edit message:', error);
      toast({
        title: 'Error',
        description: 'Failed to edit message',
        variant: 'destructive',
      });
    }
  }, [activeChat, toast]);

  // Update group name
  const updateGroupName = useCallback(async (chatId: string, newName: string) => {
    try {
      await chatService.updateGroupName(chatId, newName);
      setChats(prev => prev.map(chat =>
        chat.id === chatId ? { ...chat, name: newName } : chat
      ));
      if (activeChat?.id === chatId) {
        setActiveChat(prev => prev ? { ...prev, name: newName } : null);
      }
      toast({
        title: 'Success',
        description: 'Group name updated',
      });
    } catch (error) {
      console.error('Failed to update group name:', error);
      toast({
        title: 'Error',
        description: 'Failed to update group name',
        variant: 'destructive',
      });
    }
  }, [activeChat, toast]);

  // Delete group
  const deleteGroup = useCallback(async (chatId: string) => {
    try {
      await chatService.deleteGroup(chatId);
      setChats(prev => prev.filter(chat => chat.id !== chatId));
      if (activeChat?.id === chatId) {
        setActiveChat(null);
      }
      toast({
        title: 'Success',
        description: 'Group deleted',
      });
    } catch (error) {
      console.error('Failed to delete group:', error);
      toast({
        title: 'Error',
        description: 'Failed to delete group',
        variant: 'destructive',
      });
    }
  }, [activeChat, toast]);

  // Add participants
  const addParticipants = useCallback(async (chatId: string, userIds: string[]) => {
    try {
      await chatService.addParticipants(chatId, userIds);
      loadChats(); // Reload to get updated member list
      toast({
        title: 'Success',
        description: `Added ${userIds.length} members`,
      });
    } catch (error) {
      console.error('Failed to add participants:', error);
      toast({
        title: 'Error',
        description: 'Failed to add participants',
        variant: 'destructive',
      });
    }
  }, [loadChats, toast]);

  // Remove participants
  const removeParticipants = useCallback(async (chatId: string, userIds: string[]) => {
    try {
      await chatService.removeParticipant(chatId, userIds);

      const targetIdStr = String(chatId);
      const userIdsStr = userIds.map(String);

      // Update local state for chats list
      setChats(prev => prev.map(chat =>
        String(chat.id) === targetIdStr
          ? {
              ...chat,
              participants: (chat.participants || []).filter(p => !userIdsStr.includes(String(p.userId))),
              memberCount: Math.max(0, (chat.memberCount || chat.participants?.length || 0) - userIds.length)
            }
          : chat
      ));

      // Update active chat if it matches to ensure immediate UI feedback
      if (String(activeChat?.id) === targetIdStr) {
        setActiveChat(prev => prev ? {
          ...prev,
          participants: (prev.participants || []).filter(p => !userIdsStr.includes(String(p.userId))),
          memberCount: Math.max(0, (prev.memberCount || prev.participants?.length || 0) - userIds.length)
        } : null);
      }

      toast({
        title: 'Success',
        description: `Removed ${userIds.length} member(s)`,
      });
    } catch (error: any) {
      console.error('Failed to remove participants:', error);
      toast({
        title: 'Error',
        description: error?.message || 'Failed to remove participants',
        variant: 'destructive',
      });
      throw error;
    }
  }, [activeChat, toast]);

  // Handle active chat change
  const handleSetActiveChat = useCallback((chat: Chat | null) => {
    const prevChatId = activeChatRef.current?.id;
    const nextChatId = chat?.id;
    const isSameChat = Boolean(prevChatId && nextChatId && String(prevChatId) === String(nextChatId));

    if (!chat && !prevChatId) return;
    if (isSameChat && messagesRef.current.some(m => String(m.chatId) === String(nextChatId))) return;

    activeChatRef.current = chat;
    setActiveChat(chat);

    if (chat) {
      if (!isSameChat) {
        setMessages([]);
      }
      loadMessages(chat.id, chat.type);
    } else {
      setMessages([]);
    }
  }, [loadMessages]);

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

      // 1. Check loaded chats cache first (works cleanly for both individual and UUID group chats)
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

      // 2. If the initial list load is still in progress and no force retry requested, wait for it
      const listStatus = chatsLoadStatusRef.current;
      if (!forceRetry && (listStatus === 'INITIALIZING' || listStatus === 'LOADING')) {
        setConversationResolutionError(null);
        setConversationResolutionStatus('LOADING');
        return;
      }

      // Determine canonical conversation ID for verification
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
        // Already checked or in flight for this exact scope & conversation ID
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
        setChats((prev) =>
          prev.some((c) => String(c.id) === String(verifiedChat.id)) ? prev : [verifiedChat, ...prev],
        );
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

      // Transient network / server failure: NEVER report as "Conversation Not Available"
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
    await Promise.all([
      loadChats(false),
      resolveConversation(chatId, senderId, true),
    ]);
  }, [loadChats, resolveConversation]);

  // Refs for polling to avoid interval restarts
  const activeChatRef = React.useRef<Chat | null>(null);
  const loadChatsRef = React.useRef(loadChats);
  const loadMessagesRef = React.useRef(loadMessages);

  useEffect(() => {
    activeChatRef.current = activeChat;
  }, [activeChat]);

  useEffect(() => {
    loadChatsRef.current = loadChats;
  }, [loadChats]);

  useEffect(() => {
    loadMessagesRef.current = loadMessages;
  }, [loadMessages]);

  // Reset chat state immediately on auth/company scope changes and run initial scoped load + polling
  useEffect(() => {
    chatsRequestGenRef.current += 1;
    resolveRequestGenRef.current += 1;
    chatsAbortRef.current?.abort();
    resolveAbortRef.current?.abort();
    hasChatBaselineRef.current = false;
    seenChatMsgIdsRef.current = new Set();
    verifiedKeyCacheRef.current = null;

    activeChatRef.current = null;
    chatsRef.current = [];
    messagesRef.current = [];
    setChats([]);
    setActiveChat(null);
    setResolvedChat(null);
    setMessages([]);
    setAvailableUsers([]);
    setChatsError(null);
    setConversationResolutionError(null);

    if (!currentScopeKey) {
      setChatsLoadStatus(!authLoading && !user ? 'EMPTY' : 'INITIALIZING');
      setConversationResolutionStatus('INITIALIZING');
      return;
    }

    setChatsLoadStatus('LOADING');
    setConversationResolutionStatus('LOADING');
    loadChats(false);
    loadAvailableUsers();

    // Stable polling: only chats + active messages, not users
    const intervalId = setInterval(() => {
      if (loadChatsRef.current) {
        loadChatsRef.current(true);
      }

      const currentActive = activeChatRef.current;
      if (currentActive && loadMessagesRef.current) {
        loadMessagesRef.current(currentActive.id, currentActive.type, true);
      }
    }, 5000);

    return () => {
      clearInterval(intervalId);
      chatsAbortRef.current?.abort();
      resolveAbortRef.current?.abort();
    };
  }, [currentScopeKey, authLoading, user, loadChats, loadAvailableUsers]);

  const value = {
    chats,
    activeChat,
    messages,
    availableUsers,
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
    setIsLightboxOpen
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