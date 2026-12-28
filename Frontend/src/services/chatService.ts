import { Chat, ChatMessage, CreateChatRequest, User, UserRole } from '@/types';
import CHAT_CONFIG from '@/config/chat';
import { apiService } from '@/lib/api';
import { toISTDateTimeISO } from '@/utils/istCalendar';
import { getSyncedNowDate } from '@/services/serverTime';
import { isNotFoundError, isUnauthorizedError } from '@/utils/safeUserError';

const { API_BASE_URL } = CHAT_CONFIG;
const CHAT_REQUEST_TIMEOUT_MS = 15_000;

export interface ConversationVerificationResult {
  status: 'SUCCESS' | 'CONFIRMED_NOT_FOUND' | 'UNAUTHORIZED' | 'NETWORK_ERROR';
  chat?: Chat;
  error?: unknown;
}

class ChatService {
  // Convert Unix epoch seconds/ms, explicit ISO, or confirmed naive IST strings into explicit +05:30 IST ISO.
  // Never fabricates current client time when backend timestamp is missing or invalid.
  private formatTimestamp(
    timestamp: number | string | null | undefined,
    assumeNaiveIST: boolean = false,
    fallbackTimeIst?: string | null,
  ): string {
    const primary = toISTDateTimeISO(timestamp, { assumeNaiveIST });
    if (primary) return primary;
    if (fallbackTimeIst) {
      return toISTDateTimeISO(fallbackTimeIst, { assumeNaiveIST: true });
    }
    return '';
  }

  // Get all chat sessions — propagates network/auth/server errors instead of masking them as []
  async getChats(options?: { signal?: AbortSignal }): Promise<Chat[]> {
    const data = await apiService.request('/chats/sessions', {
      timeoutMs: CHAT_REQUEST_TIMEOUT_MS,
      signal: options?.signal,
    });

    if (!Array.isArray(data)) {
      return [];
    }

    return data.map((session: any) => ({
      id: session.chat_id?.toString(),
      name: session.name || '',
      type: session.chat_type === 'private' ? 'individual' : 'group',
      participants: (session.members || []).map((m: any) => ({
        userId: m.user_id?.toString(),
        userName: m.name || '',
        userRole: m.role || 'employee',
        isAdmin: m.role === 'admin',
        branch: m.department || 'N/A',
        joinedAt: this.formatTimestamp(m.joined_at, true),
        isOnline: false,
      })),
      createdBy: session.created_by_id?.toString(),
      createdAt: this.formatTimestamp(session.created_at, true),
      updatedAt:
        this.formatTimestamp(session.last_message_at, true) ||
        this.formatTimestamp(session.created_at, true),
      unreadCount: session.unread_count || 0,
      isActive: true,
      memberCount: session.member_count,
      lastMessage: session.last_message ? (() => {
        const lm = session.last_message;
        const rawType = (lm.message_type || lm.type || '').toLowerCase();
        let messageType: ChatMessage['messageType'] = 'text';
        if (rawType === 'image' || rawType === 'photo') messageType = 'image';
        else if (rawType === 'file' || rawType === 'document') messageType = 'file';
        else if (rawType === 'emoji') messageType = 'emoji';

        let content = lm.content || '';
        if (messageType === 'text') {
          if (/\.(jpg|jpeg|png|gif|webp|bmp|svg)(\?.*)?$/i.test(content) || content.startsWith('data:image/')) messageType = 'image';
          else if (/\.(pdf|doc|docx|xls|xlsx|ppt|pptx|txt|csv)(\?.*)?$/i.test(content) || content.startsWith('data:application/')) messageType = 'file';
        }

        return {
          id: lm.id?.toString() || '',
          chatId: session.chat_id?.toString(),
          timestamp:
            this.formatTimestamp(lm.timestamp, false, lm.time_ist) ||
            this.formatTimestamp(session.last_message_at, true),
          content,
          senderId: lm.sender_id?.toString() || '',
          senderName: lm.sender_name || '',
          senderRole: 'employee',
          messageType,
          isRead: true
        };
      })() : (session.last_message_at ? {
        id: '',
        chatId: session.chat_id?.toString(),
        timestamp: this.formatTimestamp(session.last_message_at, true),
        content: '',
        senderId: '',
        senderName: '',
        senderRole: 'employee',
        messageType: 'text',
        isRead: true
      } : undefined)
    }));
  }

  /**
   * Authoritatively verify whether a deep-linked or refreshed conversation ID exists and
   * is accessible using ONLY existing backend endpoints:
   * - Individual (`a_b`): GET /chats/private/{chat_id}/messages?limit=50
   * - Group (`uuid` / non-underscore): GET /chats/group/{chat_id}/members & messages?limit=50
   */
  async verifyConversationAccess(
    chatId: string,
    options?: {
      signal?: AbortSignal;
      chatTypeHint?: 'individual' | 'group';
      currentUserId?: string;
    },
  ): Promise<ConversationVerificationResult> {
    const cleanId = String(chatId || '').trim();
    if (!cleanId) {
      return { status: 'CONFIRMED_NOT_FOUND' };
    }

    const inferredType: 'individual' | 'group' =
      options?.chatTypeHint || (cleanId.includes('_') ? 'individual' : 'group');
    const typePath = inferredType === 'individual' ? 'private' : 'group';

    const classifyError = (err: unknown): ConversationVerificationResult => {
      if (isUnauthorizedError(err)) {
        return { status: 'UNAUTHORIZED', error: err };
      }
      if (isNotFoundError(err)) {
        return { status: 'CONFIRMED_NOT_FOUND', error: err };
      }
      return { status: 'NETWORK_ERROR', error: err };
    };

    if (inferredType === 'group') {
      try {
        const membersResp = await apiService.request(`/chats/group/${cleanId}/members`, {
          timeoutMs: CHAT_REQUEST_TIMEOUT_MS,
          signal: options?.signal,
        });
        const membersArray = Array.isArray(membersResp)
          ? membersResp
          : Array.isArray(membersResp?.members)
            ? membersResp.members
            : [];

        // Also confirm message access so removed/unauthorized states surface reliably
        await apiService.request(`/chats/group/${cleanId}/messages?limit=50`, {
          timeoutMs: CHAT_REQUEST_TIMEOUT_MS,
          signal: options?.signal,
        });

        const nowIso = toISTDateTimeISO(getSyncedNowDate());
        const participants = membersArray
          .map((m: Record<string, unknown>) => ({
            userId: m.user_id?.toString() || m.id?.toString() || '',
            userName: String(m.name || m.user_name || ''),
            userRole: (String(m.role || 'employee')) as UserRole,
            isAdmin: m.role === 'admin',
            branch: String(m.department || 'N/A'),
            joinedAt: this.formatTimestamp(m.joined_at as string | number | null | undefined, true) || nowIso,
            isOnline: false,
          }))
          .filter((p) => Boolean(p.userId));

        return {
          status: 'SUCCESS',
          chat: {
            id: cleanId,
            name:
              typeof membersResp?.name === 'string' && membersResp.name.trim()
                ? membersResp.name
                : 'Group Chat',
            type: 'group',
            participants,
            createdBy: membersResp?.created_by_id?.toString() || '',
            createdAt: nowIso,
            updatedAt: nowIso,
            unreadCount: 0,
            isActive: true,
            memberCount: participants.length || membersResp?.member_count,
          },
        };
      } catch (err) {
        return classifyError(err);
      }
    }

    try {
      const msgsResp = await apiService.request(`/chats/${typePath}/${cleanId}/messages?limit=50`, {
        timeoutMs: CHAT_REQUEST_TIMEOUT_MS,
        signal: options?.signal,
      });

      const parts = cleanId.split('_').filter(Boolean);
      const nowIso = toISTDateTimeISO(getSyncedNowDate());
      const participants = parts.map((uid) => ({
        userId: String(uid),
        userName: '',
        userRole: 'employee' as UserRole,
        branch: 'N/A',
        joinedAt: nowIso,
        isOnline: false,
      }));
      const messagesList = Array.isArray(msgsResp) ? msgsResp : [];
      const latestRaw = messagesList[0];

      return {
        status: 'SUCCESS',
        chat: {
          id: cleanId,
          name: '',
          type: 'individual',
          participants,
          createdBy: parts[0] || '',
          createdAt: nowIso,
          updatedAt:
            (latestRaw && this.formatTimestamp(latestRaw.timestamp, false, latestRaw.time_ist)) ||
            nowIso,
          unreadCount: 0,
          isActive: true,
        },
      };
    } catch (err) {
      return classifyError(err);
    }
  }

  // Get messages for a specific chat
  async getChatMessages(
    chatId: string,
    chatType: 'individual' | 'group',
    _page: number = 1,
    limit: number = 50,
    options?: { signal?: AbortSignal; throwOnError?: boolean },
  ): Promise<ChatMessage[]> {
    const typePath = chatType === 'individual' ? 'private' : 'group';
    try {
      const data = await apiService.request(`/chats/${typePath}/${chatId}/messages?limit=${limit}`, {
        timeoutMs: CHAT_REQUEST_TIMEOUT_MS,
        signal: options?.signal,
      });

      return data.map((msg: any) => {
        const rawType = (msg.message_type || msg.type || '').toLowerCase();
        let messageType: ChatMessage['messageType'] = 'text';
        if (rawType === 'image' || rawType === 'photo') messageType = 'image';
        else if (rawType === 'file' || rawType === 'document' || rawType === 'pdf') messageType = 'file';
        else if (rawType === 'emoji') messageType = 'emoji';

        // Support for new with-file API fields
        const fileUrl = msg.file_url;
        const fileName = msg.file_name;
        const fileType = msg.file_type || rawType;

        // Priority: If it's a file message from the new API, we MUST use file_url as the primary content 
        // for rendering, even if a text 'content' exists as a caption.
        let content: string = fileUrl || msg.content || '';

        if (messageType === 'text') {
          // Check for URL extensions
          if (/\.(jpg|jpeg|png|gif|webp|bmp|svg)(\?.*)?$/i.test(content) || (fileType && fileType.startsWith('image/'))) messageType = 'image';
          else if (/\.(pdf|doc|docx|xls|xlsx|ppt|pptx|txt|csv)(\?.*)?$/i.test(content) || fileUrl) messageType = 'file';
          // Check for Base64 data URLs (embedded media)
          else if (content.startsWith('data:image/')) messageType = 'image';
          else if (content.startsWith('data:application/') || content.includes('|data:application/')) messageType = 'file';
        }

        // If it's a file but not an image, and we have a filename, format it as "name|url" 
        // to maintain compatibility with existing MessageBubble component
        if (messageType === 'file' && fileName && content && !content.includes('|')) {
          content = `${fileName}|${content}`;
        }

        return {
          id: msg.id?.toString(),
          chatId: chatId,
          senderId: msg.sender_id?.toString(),
          senderName: '',
          senderRole: 'employee',
          content,
          messageType,
          timestamp: this.formatTimestamp(msg.timestamp, false, msg.time_ist),
          isRead: (msg.read_by || []).length > 1,
          replyTo: msg.reply_to?.toString()
        };
      });
    } catch (error) {
      if (options?.throwOnError) {
        throw error;
      }
      console.error('Error fetching messages:', error);
      return [];
    }
  }

  // Convert File to Base64 (to send actual data instead of URLs)
  async fileToBase64(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = error => reject(error);
    });
  }

  // Upload a file (now returns Base64 string directly)
  async uploadFile(file: File): Promise<string> {
    return this.fileToBase64(file);
  }

  // Send a message with a file attachment (using FormData)
  async sendMessageWithFile(
    chatId: string,
    chatType: 'individual' | 'group',
    file: File,
    content?: string,
    replyTo?: string
  ): Promise<ChatMessage> {
    const typePath = chatType === 'individual' ? 'private' : 'group';
    try {
      const formData = new FormData();
      formData.append('chat_type', typePath);
      formData.append('chat_id', chatId);
      const isImage = file.type.startsWith('image/');
      formData.append('message_type', isImage ? 'image' : 'file');
      if (content !== undefined) formData.append('content', content || '');
      formData.append('file', file);
      if (replyTo) formData.append('reply_to', replyTo);

      const data = await apiService.request(`/chats/${typePath}/${chatId}/messages/with-file`, {
        method: 'POST',
        body: formData,
      });

      // Map response: prefer file_url for content property if available
      let finalContent = data.file_url || data.content || '';

      const fallbackType = isImage ? 'image' : 'file';
      const resolvedMessageType = (data.file_type || data.message_type || fallbackType).startsWith('image') || (data.file_type || data.message_type || fallbackType).includes('image') ? 'image' : 'file';

      if (resolvedMessageType === 'file' && data.file_name && !finalContent.includes('|')) {
        finalContent = `${data.file_name}|${finalContent}`;
      }

      return {
        id: data.id?.toString(),
        chatId: chatId,
        senderId: data.sender_id?.toString(),
        senderName: 'Me',
        senderRole: 'employee',
        content: finalContent,
        messageType: resolvedMessageType as any,
        timestamp: this.formatTimestamp(data.timestamp, false, data.time_ist),
        isRead: false,
        replyTo: data.reply_to?.toString()
      };
    } catch (error) {
      console.error('Error sending message with file:', error);
      throw error;
    }
  }

  // Send a message
  async sendMessage(
    chatId: string,
    chatType: 'individual' | 'group',
    content: string,
    messageType: 'text' | 'emoji' | 'image' | 'file' = 'text',
    replyTo?: string
  ): Promise<ChatMessage> {
    const typePath = chatType === 'individual' ? 'private' : 'group';
    try {
      const data = await apiService.request(`/chats/${typePath}/${chatId}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          chat_type: typePath,
          chat_id: chatId,
          content,
          message_type: messageType,
          reply_to: replyTo || null
        }),
        timeoutMs: CHAT_REQUEST_TIMEOUT_MS,
      });

      // Resolve messageType: prefer what we sent (we know the type), fallback to backend
      let resolvedType: ChatMessage['messageType'] = messageType;
      const rawType = (data.message_type || data.type || '').toLowerCase();
      if (rawType === 'image' || rawType === 'photo') resolvedType = 'image';
      else if (rawType === 'file' || rawType === 'document') resolvedType = 'file';

      return {
        id: data.id?.toString(),
        chatId: chatId,
        senderId: data.sender_id?.toString(),
        senderName: 'Me',
        senderRole: 'employee',
        content: data.file_url || data.content || content,
        messageType: resolvedType,
        timestamp: this.formatTimestamp(data.timestamp, false, data.time_ist),
        isRead: false,
        replyTo: data.reply_to?.toString()
      };
    } catch (error) {
      console.error('Error sending message:', error);
      throw error;
    }
  }

  // Create a new chat
  async createChat(chatData: CreateChatRequest): Promise<Chat> {
    try {
      let endpoint = '';
      let body: any = {};

      if (chatData.type === 'individual') {
        const userId = chatData.participantIds[0];
        endpoint = `/chats/private/${userId}`;
        body = { user_id: userId };
      } else {
        endpoint = '/chats/group';
        body = {
          name: chatData.name,
          member_ids: chatData.participantIds
        };
      }

      const data = await apiService.request(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
      });

      const newId = (data.chat_id || data.group_id)?.toString();

      // Attempt to populate participants so name resolution works immediately
      // We include the creator (current user) and the target participants
      const participants = [
        ...(chatData.participantIds.map(id => ({
          userId: id.toString(),
          userName: '',
          userRole: 'employee' as UserRole,
          branch: 'N/A', // Added missing branch property to fix lint error
          department: 'N/A',
          joinedAt: toISTDateTimeISO(getSyncedNowDate()),
          isOnline: false
        })))
      ];

      return {
        id: newId,
        name: chatData.name || '',
        type: chatData.type,
        participants: participants,
        createdBy: '',
        createdAt: this.formatTimestamp(data.created_at, true) || toISTDateTimeISO(getSyncedNowDate()),
        updatedAt: this.formatTimestamp(data.created_at, true) || toISTDateTimeISO(getSyncedNowDate()),
        unreadCount: 0,
        isActive: true,
        memberCount: participants.length + 1,
      } as Chat;

    } catch (error) {
      console.error('Error creating chat:', error);
      throw error;
    }
  }

  // Get available users
  async getAvailableUsers(options?: { signal?: AbortSignal }): Promise<User[]> {
    try {
      const data = await apiService.request('/chats/users', {
        timeoutMs: CHAT_REQUEST_TIMEOUT_MS,
        signal: options?.signal,
      });

      return data.map((u: any) => ({
        id: u.user_id?.toString(),
        name: u.name,
        email: u.email,
        role: (u.role?.toLowerCase().replace(' ', '') || 'employee') as UserRole,
        department: u.department || 'N/A',
        designation: u.role || 'N/A',
        status: 'active',
        createdAt: this.formatTimestamp(u.created_at, true),
        updatedAt: this.formatTimestamp(u.updated_at || u.created_at, true),
      }));
    } catch (error) {
      console.error('Error fetching users:', error);
      return [];
    }
  }

  // Mark message as read
  async markMessageAsRead(chatId: string, chatType: 'individual' | 'group', messageId: string): Promise<void> {
    const typePath = chatType === 'individual' ? 'private' : 'group';
    try {
      await apiService.request(`/chats/${typePath}/${chatId}/messages/${messageId}/read`, {
        method: 'POST',
        body: JSON.stringify({
          chat_type: typePath,
          chat_id: chatId,
          msg_id: messageId
        })
      });
    } catch (error) {
      console.error('Error marking read:', error);
    }
  }

  // Send typing status
  async sendTypingStatus(chatId: string, chatType: 'individual' | 'group'): Promise<void> {
    const typePath = chatType === 'individual' ? 'private' : 'group';
    try {
      await apiService.request(`/chats/${typePath}/${chatId}/typing`, {
        method: 'POST',
        body: JSON.stringify({
          chat_type: typePath,
          chat_id: chatId,
          is_typing: true
        })
      });
    } catch (error) {
      console.error('Error sending typing:', error);
    }
  }

  async addParticipants(chatId: string, userIds: string[]): Promise<void> {
    try {
      await apiService.request(`/chats/group/${chatId}/members/bulk_add`, {
        method: 'POST',
        body: JSON.stringify({
          group_id: chatId,
          user_ids: userIds
        })
      });
    } catch (error) {
      console.error('Error adding participants:', error);
      throw error;
    }
  }

  async bulkAddParticipants(chatId: string, userIds: string[]): Promise<void> {
    return this.addParticipants(chatId, userIds);
  }

  async removeParticipant(chatId: string, userId: string | string[]): Promise<void> {
    const userIds = Array.isArray(userId) ? userId : [userId];
    try {
      await apiService.request(`/chats/group/${chatId}/members/bulk_remove`, {
        method: 'POST',
        body: JSON.stringify({
          group_id: chatId,
          user_ids: userIds
        })
      });
    } catch (error) {
      console.error('Error removing participants:', error);
      throw error;
    }
  }

  async bulkRemoveParticipants(chatId: string, userIds: string[]): Promise<void> {
    return this.removeParticipant(chatId, userIds);
  }

  async updateGroupName(chatId: string, newName: string): Promise<void> {
    try {
      await apiService.request(`/chats/group/${chatId}/name`, {
        method: 'PUT',
        body: JSON.stringify({
          group_id: chatId,
          name: newName
        })
      });
    } catch (error) {
      console.error('Error updating group name:', error);
      throw error;
    }
  }

  async deleteGroup(chatId: string): Promise<void> {
    try {
      await apiService.request(`/chats/group/${chatId}`, {
        method: 'DELETE',
        body: JSON.stringify({
          group_id: chatId
        })
      });
    } catch (error) {
      console.error('Error deleting group:', error);
      throw error;
    }
  }

  getChatPermissions(userRole: UserRole) {
    const canCreateGroup = ['admin', 'hr', 'manager'].includes(userRole);
    return {
      canCreateGroups: canCreateGroup,
      canChatWith: ['admin', 'hr', 'manager', 'team_lead', 'employee', 'staff'] as UserRole[],
      canViewUsers: ['admin', 'hr', 'manager', 'team_lead', 'employee', 'staff'] as UserRole[],
    };
  }

  async deleteMessage(chatId: string, chatType: 'individual' | 'group', messageId: string): Promise<void> {
    const typePath = chatType === 'individual' ? 'private' : 'group';
    try {
      await apiService.request(`/chats/${typePath}/${chatId}/messages/${messageId}/delete`, {
        method: 'DELETE',
        body: JSON.stringify({
          chat_type: typePath,
          chat_id: chatId,
          msg_id: messageId,
          content: ""
        })
      });
    } catch (error) {
      console.error('Error deleting message:', error);
      throw error;
    }
  }

  async editMessage(chatId: string, chatType: 'individual' | 'group', messageId: string, newContent: string): Promise<void> {
    const typePath = chatType === 'individual' ? 'private' : 'group';
    try {
      await apiService.request(`/chats/${typePath}/${chatId}/messages/${messageId}/edit`, {
        method: 'PUT',
        body: JSON.stringify({
          chat_type: typePath,
          chat_id: chatId,
          msg_id: messageId,
          content: newContent
        })
      });
    } catch (error) {
      console.error('Error editing message:', error);
      throw error;
    }
  }
}

export const chatService = new ChatService();