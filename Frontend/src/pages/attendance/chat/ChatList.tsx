import React, { useState, useMemo } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Plus, Search, Users, MessageCircle, Settings2, Phone, AlertCircle, RefreshCw } from 'lucide-react';
import { useChat } from '@/contexts/ChatContext';
import { useAuth } from '@/contexts/AuthContext';
import { useTheme } from '@/contexts/ThemeContext';
import { useCall } from '@/contexts/CallContext';
import { CallHistory } from '@/components/chat/calling/CallHistory';
import { chatService } from '@/services/chatService';
import { resolveSafeProfilePhotoUrl } from '@/lib/api';
import { SAFE_ERROR_MESSAGES } from '@/utils/safeUserError';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { formatISTChatSummaryTimestamp, parseISTInstant } from '@/utils/istCalendar';
import { cn } from '@/lib/utils';
import { getChatNavigationUrl } from '@/utils/navigation';
import AddChatModal from '@/components/chat/AddChatModal';
import ChatTypeSelectorModal from '@/components/chat/ChatTypeSelectorModal';

const ChatList: React.FC = () => {
  const navigate = useNavigate();
  const { chatId: activeChatId } = useParams();
  const {
    chats,
    isLoading,
    chatsLoadStatus,
    chatsError,
    retryLoadChats,
    setActiveChat,
    activeChat,
    availableUsers,
    getUserPresence,
  } = useChat();
  const { user } = useAuth();
  const { themeMode } = useTheme();
  const { callHistory } = useCall();
  const [searchTerm, setSearchTerm] = useState('');
  const [showAddChatModal, setShowAddChatModal] = useState(false);
  const [showTypeSelector, setShowTypeSelector] = useState(false);
  const [selectedType, setSelectedType] = useState<'individual' | 'group'>('individual');
  const [filter, setFilter] = useState<'all' | 'individual' | 'group' | 'calls'>('all');


  const permissions = user ? chatService.getChatPermissions(user.role) : null;
  const isDark = themeMode === 'dark' || (themeMode === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);

  const themeClasses = {
    background: isDark ? 'bg-[#0a1628]' : 'bg-white',
    headerBg: isDark ? 'bg-[#0f172a]' : 'bg-gray-50/50',
    inputBg: isDark ? 'bg-gray-800/50' : 'bg-gray-100/50',
    text: isDark ? 'text-slate-100' : 'text-slate-900',
    textSecondary: isDark ? 'text-slate-400' : 'text-slate-500',
    border: isDark ? 'border-slate-800' : 'border-slate-100',
    activeBg: isDark ? 'bg-green-500/10' : 'bg-green-50',
    activeBorder: 'border-green-500/50',
  };

  const getChatName = (chat: any) => {
    if (chat.name && chat.name !== 'string' && chat.name !== 'null') return chat.name;
    if (chat.type === 'individual' || !chat.name) {
      const currentUserId = user?.id?.toString();
      const otherParticipant = chat.participants?.find((p: any) => p.userId?.toString() !== currentUserId);
      if (otherParticipant) {
        // Try to find in availableUsers
        const userDetails = availableUsers?.find(u => u.id?.toString() === otherParticipant.userId?.toString());
        if (userDetails?.name) return userDetails.name;

        // Fallback to participant userName if it exists
        if (otherParticipant.userName && otherParticipant.userName !== 'string') return otherParticipant.userName;

        // Final fallback: Use part of ID or "User {id}" to be more specific than "Chat User"
        return `User ${otherParticipant.userId}`;
      }
    }
    return chat.type === 'group' ? (chat.name || 'Group Chat') : 'Chat User';
  };

  const getChatAvatar = (chat: any) => {
    if (chat.type === 'group') return resolveSafeProfilePhotoUrl(chat.groupAvatar) || '';
    const currentUserId = user?.id?.toString();
    const otherParticipant = chat.participants?.find((p: any) => p.userId?.toString() !== currentUserId);
    if (otherParticipant && availableUsers) {
      const userData = availableUsers.find(u => u.id?.toString() === otherParticipant.userId?.toString());
      return resolveSafeProfilePhotoUrl(userData?.profilePhoto || otherParticipant.profilePhoto) || '';
    }
    return '';
  };

  // Show all chats from API without de-duplication - sorted by most recent
  const filteredChats = useMemo(() => {
    // Sort chats by updatedAt (most recent first)
    const sortedChats = [...chats].sort((a, b) => {
      const dateA = parseISTInstant(a.updatedAt || a.createdAt)?.getTime() ?? 0;
      const dateB = parseISTInstant(b.updatedAt || b.createdAt)?.getTime() ?? 0;
      return dateB - dateA;
    });

    return sortedChats.filter(chat => {
      // Type filter
      if (filter !== 'all' && chat.type !== filter) return false;

      // Search filter
      const name = getChatName(chat).toLowerCase();
      return name.includes(searchTerm.toLowerCase());
    });
  }, [chats, searchTerm, availableUsers, user, filter]);

  // Calculate counts directly from API response - no de-duplication
  const chatCounts = useMemo(() => {
    let individualCount = 0;
    let groupCount = 0;

    chats.forEach(chat => {
      if (chat.type === 'individual') {
        individualCount++;
      } else if (chat.type === 'group') {
        groupCount++;
      }
    });

    return {
      all: chats.length,
      individual: individualCount,
      group: groupCount
    };
  }, [chats]);

  const handleChatClick = (chat: any) => {
    setActiveChat(chat);
    const { url, state } = getChatNavigationUrl(user?.role, chat.id);
    navigate(url, state ? { state } : undefined);
  };

  const getLastMessagePreview = (chat: any) => {
    if (!chat || !chat.lastMessage) {
      if (chat?.unreadCount > 0) return 'New message received';
      return 'No messages yet';
    }

    if (typeof chat.lastMessage !== 'string' && chat.lastMessage.messageType === 'call_log') {
      const summary = chat.lastMessage.callLog?.summaryText || chat.lastMessage.content || 'Call summary';
      return summary.trim().startsWith('{') ? '📞 Call summary' : summary;
    }

    // Try to extract content flexibly, in case backend sends it directly as a string or inside an object
    let content = '';
    if (typeof chat.lastMessage === 'string') {
      content = chat.lastMessage;
    } else if (chat.lastMessage.content) {
      content = chat.lastMessage.content;
    }

    if (!content || content.trim() === '') {
      if (chat.unreadCount > 0) return 'New message received';
      return 'No messages yet';
    }

    let senderName = '';
    if (chat.type === 'group') {
      const isOwn = chat.lastMessage.senderId?.toString() === user?.id?.toString();
      if (isOwn) {
        senderName = 'You: ';
      } else {
        const senderId = chat.lastMessage.senderId?.toString();
        const userDetails = availableUsers?.find(u => u.id?.toString() === senderId);
        const participantDetails = chat.participants?.find((p: any) => p.userId?.toString() === senderId);
        senderName = `${userDetails?.name || participantDetails?.userName || 'Member'}: `;
      }
    }

    const fullPreview = `${senderName}${content}`;

    // Check if the preview is just a raw media URL or Base64 data and summarize it nicely
    const isUrlOrPath = content.startsWith('http') || content.startsWith('/') || content.startsWith('data:');
    const isBase64Document = content.includes('|data:application/') || content.startsWith('data:application/');

    if (isUrlOrPath || isBase64Document) {
      if (content.startsWith('data:image/') || content.match(/\.(jpg|jpeg|png|gif|webp|svg)(\?.*)?$/i) || content.includes('staffly_type=image') || chat.lastMessage.messageType === 'image') {
        return `${senderName}📷 Image`;
      }
      if (isBase64Document || content.match(/\.(pdf|doc|docx|xls|xlsx|ppt|pptx|txt|csv)(\?.*)?$/i) || content.includes('staffly_type=file') || chat.lastMessage.messageType === 'file') {
        return `${senderName}📄 Document`;
      }
    }

    return fullPreview.length > 65 ? `${fullPreview.substring(0, 65)}...` : fullPreview;
  };

  const showInitialSkeleton =
    chats.length === 0 &&
    (isLoading || chatsLoadStatus === 'INITIALIZING' || chatsLoadStatus === 'LOADING');

  if (showInitialSkeleton) {
    return (
      <div className="flex flex-col h-full bg-inherit">
        <div className="p-6 space-y-4">
          <div className="flex justify-between items-center mb-6">
            <div className="h-8 w-24 bg-slate-200 dark:bg-slate-800 animate-pulse rounded-lg" />
            <div className="h-8 w-8 bg-slate-200 dark:bg-slate-800 animate-pulse rounded-full" />
          </div>
          {[1, 2, 3, 4, 5].map(i => (
            <div key={i} className="flex items-center space-x-3">
              <div className="h-12 w-12 bg-slate-200 dark:bg-slate-800 animate-pulse rounded-full" />
              <div className="flex-1 space-y-2">
                <div className="h-4 w-1/2 bg-slate-200 dark:bg-slate-800 animate-pulse rounded" />
                <div className="h-3 w-3/4 bg-slate-200 dark:bg-slate-800 animate-pulse rounded" />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className={cn("flex flex-col h-full overflow-hidden", themeClasses.background)}>
      {/* Header Area */}
      <div className={cn("p-4 border-b", themeClasses.headerBg, themeClasses.border)}>
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex items-center justify-center h-9 w-9 rounded-xl bg-emerald-500 shadow-md shadow-emerald-500/20">
              <MessageCircle className="h-[18px] w-[18px] text-white" />
            </div>
            <h1 className={cn("text-base font-bold tracking-tight", themeClasses.text)}>Messages</h1>
          </div>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setShowTypeSelector(true)}
            className="h-9 w-9 rounded-full hover:bg-emerald-500/10 hover:text-emerald-500 transition-colors"
          >
            <Plus className="h-[18px] w-[18px]" />
          </Button>
        </div>

        <div className="relative group">
          <Search className={cn("absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 transition-colors",
            searchTerm ? "text-emerald-500" : themeClasses.textSecondary)} />
          <Input
            placeholder="Search team or messages..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className={cn(
              "pl-9 pr-3 py-2 h-9 rounded-xl border-0 shadow-inner text-xs font-medium focus-visible:ring-1 focus-visible:ring-emerald-500/30 transition-all",
              themeClasses.inputBg,
              themeClasses.text
            )}
          />
        </div>

        <div className="flex flex-wrap items-center gap-1 mt-3.5 w-full">
          {[
            { id: 'all', label: 'All', icon: MessageCircle, count: chatCounts.all },
            { id: 'individual', label: 'Direct', icon: MessageCircle, count: chatCounts.individual },
            { id: 'group', label: 'Groups', icon: Users, count: chatCounts.group },
            { id: 'calls', label: 'Calls', icon: Phone, count: callHistory.length },
          ].map((type) => {
            const Icon = type.icon;
            const isSelected = filter === type.id;
            return (
              <button
                key={type.id}
                type="button"
                onClick={() => setFilter(type.id as any)}
                className={cn(
                  "flex-auto inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-full text-[10px] font-semibold uppercase tracking-tight transition-all duration-200 border animate-in fade-in whitespace-nowrap",
                  isSelected
                    ? "bg-emerald-500 border-emerald-500 text-white shadow-sm shadow-emerald-500/20"
                    : isDark
                      ? "bg-slate-800/40 border-slate-700/50 text-slate-400 hover:border-slate-600 hover:bg-slate-800/60"
                      : "bg-white border-slate-200 text-slate-600 hover:border-slate-300 hover:bg-gray-50"
                )}
              >
                <Icon className={cn("h-3 w-3 shrink-0", isSelected ? "text-white" : "text-emerald-500")} />
                <span className="whitespace-nowrap font-bold">{type.label}</span>
                {type.count > 0 && (
                  <span className={cn(
                    "px-1 py-0.5 rounded-md text-[9px] font-extrabold shrink-0 leading-none",
                    isSelected ? "bg-white/20 text-white" : "bg-emerald-500/10 text-emerald-500"
                  )}>
                    {type.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Conversations List or Call History */}
      {filter === 'calls' ? (
        <CallHistory
          isDark={isDark}
          onSelectChat={(cid) => {
            const found = chats.find((c) => String(c.id) === String(cid));
            if (found) handleChatClick(found);
          }}
        />
      ) : (
        <div className="flex-1 overflow-y-auto px-4 py-2 space-y-1 custom-scrollbar">
        {chatsError && chats.length > 0 && (
          <div
            className={cn(
              "mb-2 rounded-xl border px-3 py-2 text-[11px] flex items-center justify-between gap-2",
              isDark
                ? "bg-amber-950/30 border-amber-800/50 text-amber-200"
                : "bg-amber-50 border-amber-200 text-amber-800"
            )}
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{chatsError}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                void retryLoadChats();
              }}
              className="text-[11px] font-semibold underline shrink-0"
            >
              Retry
            </button>
          </div>
        )}
        {(chatsLoadStatus === 'NETWORK_ERROR' || chatsLoadStatus === 'UNAUTHORIZED') && chats.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-64 text-center px-4">
            <div className="p-4 rounded-2xl bg-rose-500/10 mb-4">
              <AlertCircle className="h-9 w-9 text-rose-500" />
            </div>
            <p className={cn("text-sm font-semibold mb-1", themeClasses.text)}>
              {chatsLoadStatus === 'UNAUTHORIZED' ? 'Access Restricted' : 'Unable to Load Chats'}
            </p>
            <p className={cn("text-xs leading-relaxed mb-4 max-w-[240px]", themeClasses.textSecondary)}>
              {chatsError || SAFE_ERROR_MESSAGES.CHAT_LOAD}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                void retryLoadChats();
              }}
              className="h-8 px-3 text-xs font-semibold rounded-xl gap-1.5"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </Button>
          </div>
        ) : filteredChats.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-64 text-center px-4">
            <div className="p-5 rounded-2xl bg-slate-100 dark:bg-slate-800/50 mb-4">
              <Users className="h-10 w-10 text-slate-400" />
            </div>
            <p className={cn("text-sm font-semibold mb-1", themeClasses.text)}>No conversations</p>
            <p className={cn("text-xs leading-relaxed", themeClasses.textSecondary)}>
              Connect with your colleagues to start collaborating.
            </p>
          </div>
        ) : (
          filteredChats.map((chat) => {
            const isActive = (activeChat?.id && String(activeChat.id) === String(chat.id)) || (activeChatId && String(activeChatId) === String(chat.id));
            const otherParticipant = chat.type === 'individual'
              ? chat.participants?.find((p: any) => p.userId?.toString() !== user?.id?.toString())
              : null;
            const livePresence = otherParticipant ? getUserPresence(otherParticipant.userId) : undefined;
            const isOnline = livePresence ?? otherParticipant?.isOnline;

            return (
              <div
                key={chat.id}
                onClick={() => handleChatClick(chat)}
                className={cn(
                  "flex items-center p-3 rounded-xl cursor-pointer transition-all duration-300 group relative border-transparent border",
                  isActive
                    ? cn(themeClasses.activeBg, themeClasses.activeBorder, "shadow-sm shadow-green-500/5")
                    : "hover:bg-slate-100 dark:hover:bg-slate-800/40"
                )}
              >
                {isActive && (
                  <div className="absolute left-0 top-1/4 bottom-1/4 w-1 bg-green-500 rounded-r-full" />
                )}

                <div className="relative flex-shrink-0">
                  <Avatar className={cn(
                    "h-10 w-10 border transition-transform duration-300 group-hover:scale-105",
                    isActive ? "border-green-500/40" : "border-slate-100 dark:border-slate-800"
                  )}>
                    <AvatarImage src={getChatAvatar(chat)} />
                    <AvatarFallback className="bg-gradient-to-br from-green-500 to-green-600 text-white font-black text-xs">
                      {getChatName(chat).trim().charAt(0).toUpperCase() || 'C'}
                    </AvatarFallback>
                  </Avatar>
                  <div
                    title={
                      chat.type === 'group'
                        ? 'Group chat'
                        : isOnline === true
                          ? 'Online'
                          : isOnline === false
                            ? 'Offline'
                            : 'Presence unknown'
                    }
                    className={cn(
                      "absolute -bottom-0.5 -right-0.5 h-3 w-3 border rounded-full",
                      isDark ? "border-[#0a1628]" : "border-white",
                      chat.type === 'group'
                        ? "bg-indigo-500"
                        : isOnline === true
                          ? "bg-green-500"
                          : "bg-slate-300 dark:bg-slate-600"
                    )}
                  >
                    {chat.type === 'group' && <Users className="h-1.5 w-1.5 text-white absolute inset-0 m-auto" />}
                  </div>
                </div>

                <div className="flex-1 ml-3 min-w-0">
                  <div className="flex items-center justify-between mb-0.5">
                    <h3 className={cn("truncate tracking-tight transition-colors text-sm font-semibold", isActive ? "text-emerald-600 dark:text-emerald-400 font-bold" : themeClasses.text)}>
                      {getChatName(chat)}
                    </h3>
                    {chat.lastMessage ? (
                      <span className={cn("text-[10px] font-medium flex-shrink-0 ml-1.5", themeClasses.textSecondary)}>
                        {formatISTChatSummaryTimestamp(chat.lastMessage.timestamp, { fallback: '' })}
                      </span>
                    ) : (
                      <span className="text-[10px] opacity-0 flex-shrink-0">Hidden</span>
                    )}
                  </div>
                  <div className="flex items-center justify-between">
                    <p className={cn("truncate text-xs font-normal flex-1 min-w-0 mr-2", themeClasses.textSecondary)}>
                      {chat.type === 'group'
                        ? (chat.participants?.map((p: any) => {
                          if (String(p.userId) === String(user?.id)) {
                            return user?.name || p.userName || 'You';
                          }
                          const userDetails = availableUsers?.find((u: any) => u.id?.toString() === p.userId?.toString());
                          return userDetails?.name || p.userName || 'Member';
                        }).join(', ') || 'No members')
                        : getLastMessagePreview(chat)}
                    </p>
                    {chat.unreadCount > 0 && (
                      <Badge className="h-4 min-w-[18px] px-1.5 bg-[#25d366] hover:bg-[#25d366] text-white text-[10px] font-bold rounded-full pointer-events-none flex-shrink-0 flex items-center justify-center">
                        {chat.unreadCount}
                      </Badge>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
        </div>
      )}

      <ChatTypeSelectorModal
        isOpen={showTypeSelector}
        onClose={() => setShowTypeSelector(false)}
        onSelect={(type) => {
          setSelectedType(type);
          setShowTypeSelector(false);
          setShowAddChatModal(true);
        }}
        canCreateGroups={permissions?.canCreateGroups || false}
      />

      <AddChatModal
        isOpen={showAddChatModal}
        onClose={() => setShowAddChatModal(false)}
        permissions={permissions}
        initialTab={selectedType}
      />
    </div>
  );
};

export default ChatList;
