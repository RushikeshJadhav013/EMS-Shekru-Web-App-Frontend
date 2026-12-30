import { parseISTInstant } from '@/utils/istCalendar';
import type { ChatMessage } from '@/types';

export const CHAT_EDIT_WINDOW_MS = 2 * 60 * 1000;

export type ChatEditDenyReason =
  | 'invalid'
  | 'system_call'
  | 'system_message'
  | 'not_editable'
  | 'deleted'
  | 'media'
  | 'not_owner'
  | 'window_expired';

export interface CanEditChatMessageResult {
  allowed: boolean;
  reason?: ChatEditDenyReason;
}

const BACKEND_CALL_EVENT_ID_PATTERN = /^call-event-[1-9]\d*$/;

/**
 * Validates whether a message identifier matches the confirmed backend-issued
 * persisted call-event ID format (e.g. `call-event-42`).
 * Rejects empty, zero, malformed, whitespace, and optimistic local IDs.
 * Never infers `call_id` from the numeric suffix.
 */
export function isBackendCallEventMessageId(rawId: unknown): boolean {
  if (typeof rawId !== 'string') {
    return false;
  }
  return BACKEND_CALL_EVENT_ID_PATTERN.test(rawId);
}

/**
 * Returns true ONLY when the message is a verified structured call log or a
 * backend-issued persisted `call-event-<positive-int>` record.
 * Never infers call-log identity from plain message text content.
 */
export function isSystemCallMessage(
  message: Pick<ChatMessage, 'id' | 'messageType' | 'callLog'> | null | undefined,
): boolean {
  if (!message) {
    return false;
  }
  return (
    message.messageType === 'call_log' ||
    Boolean(message.callLog) ||
    isBackendCallEventMessageId(message.id)
  );
}

/**
 * Centralized edit permission guard used by MessageBubble, ChatBox, and
 * ChatContext. Explicit edit denials always win over stale or conflicting flags.
 * Structured call logs are never editable even if `isEditable: true` is supplied.
 */
export function canEditChatMessage(
  message:
    | Pick<
        ChatMessage,
        | 'id'
        | 'messageType'
        | 'callLog'
        | 'isSystemMessage'
        | 'isEditable'
        | 'deletedAt'
        | 'senderId'
        | 'timestamp'
      >
    | null
    | undefined,
  options: {
    currentUserId?: string | number | null;
    nowMs?: number;
    editWindowMs?: number;
    isMedia?: boolean;
  } = {},
): CanEditChatMessageResult {
  if (!message) {
    return { allowed: false, reason: 'invalid' };
  }
  if (isSystemCallMessage(message)) {
    return { allowed: false, reason: 'system_call' };
  }
  if (message.isSystemMessage === true) {
    return { allowed: false, reason: 'system_message' };
  }
  if (message.isEditable === false) {
    return { allowed: false, reason: 'not_editable' };
  }
  if (message.deletedAt) {
    return { allowed: false, reason: 'deleted' };
  }
  if (
    options.isMedia ||
    message.messageType === 'image' ||
    message.messageType === 'file'
  ) {
    return { allowed: false, reason: 'media' };
  }

  const currentUid =
    options.currentUserId !== null && options.currentUserId !== undefined
      ? String(options.currentUserId).trim()
      : '';
  const senderUid = message.senderId !== undefined && message.senderId !== null
    ? String(message.senderId).trim()
    : '';
  if (!currentUid || !senderUid || currentUid !== senderUid) {
    return { allowed: false, reason: 'not_owner' };
  }

  const sentMs = parseISTInstant(message.timestamp)?.getTime();
  if (sentMs !== undefined && Number.isFinite(sentMs)) {
    const nowMs = options.nowMs ?? Date.now();
    const maxWindow = options.editWindowMs ?? CHAT_EDIT_WINDOW_MS;
    if (nowMs - sentMs > maxWindow) {
      return { allowed: false, reason: 'window_expired' };
    }
  }

  return { allowed: true };
}
