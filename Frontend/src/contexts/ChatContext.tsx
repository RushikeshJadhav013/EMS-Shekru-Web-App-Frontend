import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { Chat, ChatMessage, User } from '@/types';
import { chatService } from '@/services/chatService';
import { useAuth } from './AuthContext';
import { useToast } from '@/hooks/use-toast';
import { playNotificationChime } from '@/utils/notificationSound';
import { areAppNotificationsEnabled, showNativeDesktopNotification } from '@/utils/desktopNotifications';
import { getChatNavigationUrl } from '@/utils/navigation';
import { parseISTInstant, toISTDateTimeISO } from '@/utils/istCalendar';

interface ChatContextType {
  chats: Chat[];
  activeChat: Chat | null;
  messages: ChatMessage[];
  availableUsers: User[];
  isLoading: boolean;
  unreadCount: number;
  setActiveChat: (chat: Chat | null) => void;
  sendMessage: (content: string, messageType?: 'text' | 'emoji' | 'image' | 'file', replyTo?: string) => Promise<void>;
  sendMessageWithFile: (file: File, content?: string, replyTo?: string) => Promise<void>;
  createChat: (type: 'individual' | 'group', participantIds: string[], name?: string, description?: string) => Promise<Chat>;
  loadChats: (silent?: boolean) => Promise<void>;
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
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [availableUsers, setAvailableUsers] = useState<User[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isLightboxOpen, setIsLightboxOpen] = useState(false);
  const { user } = useAuth();
  const { toast } = useToast();

  // Stable refs — lets async callbacks read latest state without stale closures or extra deps
  const chatsRef = useRef<Chat[]>([]);
  const messagesRef = useRef<ChatMessage[]>([]);
  const hasChatBaselineRef = useRef<boolean>(false);
  const seenChatMsgIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    chatsRef.current = chats;
  }, [chats]);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  useEffect(() => {
    hasChatBaselineRef.current = false;
    seenChatMsgIdsRef.current = new Set();
  }, [user?.id]);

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
    if (!user) return;

    if (!silent && chatsRef.current.length === 0) setIsLoading(true);
    try {
      const fetchedChats = await chatService.getChats();
      const prevChats = chatsRef.current;

      const notifyIncomingChatMessage = (chat: Chat, msg?: ChatMessage | null) => {
        if (!user || !msg || !msg.id) return;
        if (!areAppNotificationsEnabled()) return;

        const msgIdStr = String(msg.id);
        if (seenChatMsgIdsRef.current.has(msgIdStr)) return;
        seenChatMsgIdsRef.current.add(msgIdStr);
        if (seenChatMsgIdsRef.current.size > 500) {
          const oldest = seenChatMsgIdsRef.current.values().next().value;
          if (oldest) seenChatMsgIdsRef.current.delete(oldest);
        }

        // Never notify for messages sent by the currently logged-in user
        if (msg.senderId && String(msg.senderId) === String(user.id)) return;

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

        const { url, state } = getChatNavigationUrl(user.role, chat.id, msg.senderId);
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
            const msgs = await chatService.getChatMessages(chat.id, chat.type, 1, 1);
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
          } catch (e) { }
        }));
      }

    } catch (error) {
      console.error('Failed to load chats:', error);
    } finally {
      if (!silent) setIsLoading(false);
    }
  }, [user]);

  // Load messages for a specific chat
  const loadMessages = useCallback(async (chatId: string, type?: 'individual' | 'group', silent = false) => {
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

      // Guard against stale response if user switched to another chat or exited while loading
      if (!activeChatRef.current || String(activeChatRef.current.id) !== String(chatId)) {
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

  // Send message – with optimistic UI so files appear instantly
  const sendMessage = useCallback(async (content: string, messageType: 'text' | 'emoji' | 'image' | 'file' = 'text', replyTo?: string) => {
    if (!activeChat || !user) return;

    // Build an optimistic message so the UI updates immediately
    const optimisticId = `local_${Date.now()}`;
    const optimisticMessage: ChatMessage = {
      id: optimisticId,
      chatId: activeChat.id,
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
      chat.id === activeChat.id
        ? { ...chat, lastMessage: optimisticMessage, updatedAt: optimisticMessage.timestamp }
        : chat
    ));

    try {
      const newMessage = await chatService.sendMessage(activeChat.id, activeChat.type, content, messageType, replyTo);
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
        chat.id === activeChat.id
          ? { ...chat, lastMessage: newMessage, updatedAt: newMessage.timestamp }
          : chat
      ));
    } catch (error) {
      console.error('Failed to send message:', error);
      if (messageType === 'text' || messageType === 'emoji') {
        setMessages(prev => prev.filter(m => m.id !== optimisticId));
        toast({
          title: 'Error',
          description: 'Failed to send message. Please try again.',
          variant: 'destructive',
        });
      }
    }
  }, [activeChat, user, toast]);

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

  useEffect(() => {
    let intervalId: NodeJS.Timeout;

    if (user) {
      // Initial load
      loadChats();
      loadAvailableUsers(); // Load users once on mount — no need to poll this

      // Stable polling: only chats + active messages, not users
      intervalId = setInterval(() => {
        // Use refs to call the latest version of functions without restarting the interval
        if (loadChatsRef.current) {
          loadChatsRef.current(true);
        }

        const currentActive = activeChatRef.current;
        if (currentActive && loadMessagesRef.current) {
          loadMessagesRef.current(currentActive.id, currentActive.type, true);
        }
      }, 5000);
    }

    return () => {
      if (intervalId) clearInterval(intervalId);
    };
  }, [user]); // Only restart if user changes — loadChats/loadAvailableUsers captured via refs

  const value = {
    chats,
    activeChat,
    messages,
    availableUsers,
    isLoading,
    unreadCount,
    setActiveChat: handleSetActiveChat,
    sendMessage,
    sendMessageWithFile,
    createChat,
    loadChats,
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