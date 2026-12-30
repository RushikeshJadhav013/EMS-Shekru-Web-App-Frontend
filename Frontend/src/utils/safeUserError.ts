export type CallErrorContext =
  | 'start'
  | 'accept'
  | 'join'
  | 'leave'
  | 'end'
  | 'reject'
  | 'history'
  | 'screen_share'
  | 'generic';

export type ChatErrorContext = 'list' | 'conversation' | 'messages' | 'send' | 'generic';

export interface StructuredAppError extends Error {
  status?: number;
  code?: string;
  isNetworkError?: boolean;
  isTimeout?: boolean;
  isAborted?: boolean;
  isOffline?: boolean;
}

export const SAFE_ERROR_MESSAGES = {
  CALL_START_CONNECTION: "Couldn't connect the call. Please try again.",
  CALL_HISTORY_LOAD: "Couldn't load call history. Please try again.",
  CALL_ALREADY_ENDED: 'This call has already ended.',
  CALL_UNAVAILABLE: 'This call is unavailable.',
  CALL_ALREADY_ACCEPTED: 'This call has already been accepted.',
  CALL_ALREADY_JOINED: 'You have already joined this call.',
  CALL_BUSY: 'User is currently busy on another call.',
  CALL_CONFLICT: 'Unable to complete the call action right now. Please try again.',
  CALL_ACTIVE_CONFLICT:
    'You are already in an active call. Leave or end your current call before starting another call.',
  CALL_END_FORBIDDEN: 'Only the call creator can end the call for everyone.',
  CALL_GENERIC_ACTION: 'Unable to complete the call action. Please try again.',
  CALL_ACTIVE_IN_OTHER_TAB: 'You already have an active call in another tab.',
  CALL_ANSWERED_IN_OTHER_TAB: 'This call was answered in another tab.',
  CALL_ACTIVE_OTHER_TAB_OR_DEVICE: 'This call is active in another tab or device.',
  CALL_JOIN_RETRY: 'Unable to join the call. Please try again.',
  CHAT_LOAD: "Couldn't load conversations. Please try again.",
  CHAT_MESSAGES_LOAD: "Couldn't load messages. Please try again.",
  CHAT_UNAUTHORIZED: "You don't have permission to view this conversation.",
  CHAT_LIST_UNAUTHORIZED: 'Please sign in again to load your conversations.',
  NETWORK_DISCONNECTED: 'Connection lost. Please check your internet connection.',
  SESSION_EXPIRED: 'Your session has expired. Please sign in again.',
} as const;

export type CallHttpErrorCategory =
  | 'ALREADY_ENDED'
  | 'UNAVAILABLE'
  | 'ALREADY_ACCEPTED'
  | 'ALREADY_JOINED'
  | 'EMPLOYEE_BUSY'
  | 'DUPLICATE_OPERATION'
  | 'UNAUTHORIZED'
  | 'NETWORK_ERROR'
  | 'INVALID_REQUEST'
  | 'CONFLICT_UNKNOWN'
  | 'UNKNOWN';

const UNSAFE_TECHNICAL_PATTERNS: RegExp[] = [
  /https?:\/\/\S+/i,
  /wss?:\/\/\S+/i,
  /\blocalhost\b/i,
  /127\.0\.0\.1/,
  /:\d{2,5}\b/,
  /\/api\/\S*/i,
  /\bport\s+\d+\b/i,
  /\bproxy\b/i,
  /\bECONNREFUSED\b/i,
  /\bETIMEDOUT\b/i,
  /\bENOTFOUND\b/i,
  /\bERR_[A-Z_]+\b/,
  /\bTypeError\b/,
  /\bReferenceError\b/,
  /\bSyntaxError\b/,
  /\bFailed to fetch\b/i,
  /\bNetworkError\b/i,
  /\bLoad failed\b/i,
  /\bCORS\b/i,
  /\bBearer\s+[A-Za-z0-9\-_.]+/i,
  /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/,
  /\bat\s+\S+\s+\(/,
  /\n\s*at\s+/,
  /\[object\s+Object\]/i,
  /\bHTTP\s*\d{3}\b/i,
  /Calling service is not configured/i,
  /Cannot connect to backend server/i,
];

export function extractErrorStatus(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') {
    return undefined;
  }
  const candidate = error as { status?: unknown; statusCode?: unknown; response?: { status?: unknown } };
  const raw = candidate.status ?? candidate.statusCode ?? candidate.response?.status;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return raw;
  }
  return undefined;
}

export function extractErrorCode(error: unknown): string {
  if (!error || typeof error !== 'object') {
    return '';
  }
  const candidate = error as { code?: unknown; errorCode?: unknown; error_code?: unknown };
  const raw = candidate.code ?? candidate.errorCode ?? candidate.error_code;
  return typeof raw === 'string' ? raw.trim().toUpperCase() : '';
}

export function extractErrorMessage(error: unknown): string {
  if (typeof error === 'string') {
    return error.trim();
  }
  if (error instanceof Error) {
    return (error.message || '').trim();
  }
  if (error && typeof error === 'object') {
    const rec = error as { message?: unknown; detail?: unknown; error?: unknown };
    if (typeof rec.message === 'string' && rec.message.trim()) {
      return rec.message.trim();
    }
    if (typeof rec.detail === 'string' && rec.detail.trim()) {
      return rec.detail.trim();
    }
    if (typeof rec.error === 'string' && rec.error.trim()) {
      return rec.error.trim();
    }
  }
  return '';
}

export function isNavigatorOffline(): boolean {
  try {
    return typeof navigator !== 'undefined' && navigator.onLine === false;
  } catch {
    return false;
  }
}

export function isAbortedRequestError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const candidate = error as { name?: string; isAborted?: boolean; isTimeout?: boolean };
  if (candidate.isAborted && !candidate.isTimeout) {
    return true;
  }
  return candidate.name === 'AbortError' && !candidate.isTimeout;
}

export function isTimeoutError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const candidate = error as { name?: string; isTimeout?: boolean; message?: string };
  if (candidate.isTimeout) {
    return true;
  }
  if (candidate.name === 'TimeoutError') {
    return true;
  }
  const msg = extractErrorMessage(error).toLowerCase();
  return msg.includes('timed out') || msg.includes('timeout');
}

export function isUnauthorizedError(error: unknown): boolean {
  const status = extractErrorStatus(error);
  if (status === 401 || status === 403) {
    return true;
  }
  const msg = extractErrorMessage(error).toLowerCase();
  return (
    msg.includes('unauthorized') ||
    msg.includes('forbidden') ||
    msg.includes('authentication required') ||
    msg.includes('session expired') ||
    msg.includes('invalid token')
  );
}

export function isNotFoundError(error: unknown): boolean {
  const status = extractErrorStatus(error);
  return status === 404 || status === 410;
}

export function isOfflineOrNetworkError(error: unknown): boolean {
  if (isNavigatorOffline()) {
    return true;
  }
  if (!error || typeof error !== 'object') {
    return false;
  }
  const candidate = error as {
    isNetworkError?: boolean;
    isOffline?: boolean;
    isTimeout?: boolean;
    status?: number;
    name?: string;
  };
  if (candidate.isOffline || candidate.isNetworkError || candidate.isTimeout) {
    return true;
  }
  if (candidate.status === 0) {
    return true;
  }
  const msg = extractErrorMessage(error).toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network error') ||
    msg.includes('load failed') ||
    msg.includes('cannot connect to backend') ||
    msg.includes('connection refused') ||
    msg.includes('internet connection') ||
    msg.includes('timed out')
  );
}

export function classifyCallHttpError(error: unknown): CallHttpErrorCategory {
  const status = extractErrorStatus(error);
  const code = extractErrorCode(error);
  const msg = extractErrorMessage(error).toLowerCase();

  if (status === 401 || status === 403) {
    return 'UNAUTHORIZED';
  }

  if (
    code === 'CALL_ALREADY_ENDED' ||
    code === 'CALL_ENDED' ||
    status === 410 ||
    (status === 400 && msg.trim() === 'call is not available') ||
    msg.includes('already ended') ||
    msg.includes('call has ended') ||
    msg.includes('call ended') ||
    msg.includes('no longer active')
  ) {
    return 'ALREADY_ENDED';
  }

  if (
    code === 'CALL_NOT_FOUND' ||
    (status === 404 && (msg.includes('call') || msg.includes('not found')))
  ) {
    return msg.includes('ended') || code === 'CALL_ENDED' ? 'ALREADY_ENDED' : 'UNAVAILABLE';
  }

  if (code === 'CALL_ALREADY_ACCEPTED' || msg.includes('already accepted')) {
    return 'ALREADY_ACCEPTED';
  }

  if (
    code === 'ALREADY_JOINED' ||
    code === 'PARTICIPANT_ALREADY_JOINED' ||
    msg.includes('already joined') ||
    msg.includes('already in call') ||
    msg.includes('already connected')
  ) {
    return 'ALREADY_JOINED';
  }

  if (
    code === 'USER_BUSY' ||
    code === 'EMPLOYEE_BUSY' ||
    code === 'PARTICIPANT_BUSY' ||
    msg.includes('busy') ||
    msg.includes('another call') ||
    msg.includes('active call')
  ) {
    return 'EMPLOYEE_BUSY';
  }

  if (
    code === 'DUPLICATE_OPERATION' ||
    msg.includes('duplicate') ||
    msg.includes('already in progress')
  ) {
    return 'DUPLICATE_OPERATION';
  }

  if (status === 409) {
    return 'CONFLICT_UNKNOWN';
  }

  if (status === 404) {
    return 'UNAVAILABLE';
  }

  if (status === 502 || status === 503 || status === 504) {
    return 'UNAVAILABLE';
  }

  if (status === 400 || status === 422) {
    return 'INVALID_REQUEST';
  }

  if (isOfflineOrNetworkError(error)) {
    return 'NETWORK_ERROR';
  }

  return 'UNKNOWN';
}

export const CONFIRMED_START_ACTIVE_CALL_CONFLICT_DETAIL =
  'you are already in an active call. leave or end it before starting a new call.';

/**
 * Endpoint-specific matcher for the confirmed POST /calls/start HTTP 409 conflict:
 * `{ detail: "You are already in an active call. Leave or end it before starting a new call." }`.
 * Never matches screen-share 409, join 409, end 409, or unknown 409 responses.
 */
export function isStartActiveCallConflictError(error: unknown): boolean {
  if (extractErrorStatus(error) !== 409) {
    return false;
  }
  const normalized = extractErrorMessage(error).trim().toLowerCase();
  return normalized === CONFIRMED_START_ACTIVE_CALL_CONFLICT_DETAIL;
}

export function isTerminatedCallError(error: unknown): boolean {
  return classifyCallHttpError(error) === 'ALREADY_ENDED';
}

/**
 * Returns true if automatic call recovery MUST stop rather than retrying `joinCall`.
 * Ambiguous conflicts, invalid requests, unauthorized errors, unavailable calls, and
 * confirmed ended calls all halt automatic retries cleanly.
 */
export function shouldStopCallRecovery(error: unknown): boolean {
  const category = classifyCallHttpError(error);
  return category !== 'NETWORK_ERROR' && category !== 'UNKNOWN';
}

export function isUnsafeTechnicalMessage(message: string): boolean {
  if (!message || !message.trim()) {
    return true;
  }
  return UNSAFE_TECHNICAL_PATTERNS.some((pattern) => pattern.test(message));
}

export function sanitizeErrorForDiagnostic(error: unknown): string {
  const status = extractErrorStatus(error);
  const raw = extractErrorMessage(error);
  const redacted = raw
    .replace(/Bearer\s+[A-Za-z0-9\-_.]+/gi, 'Bearer [REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)?/g, '[REDACTED_JWT]')
    .replace(/https?:\/\/[^\s)]+/gi, '[URL]')
    .replace(/wss?:\/\/[^\s)]+/gi, '[WS_URL]')
    .split('\n')[0]
    .slice(0, 220)
    .trim();

  if (status) {
    return redacted ? `[HTTP ${status}] ${redacted}` : `[HTTP ${status}]`;
  }
  return redacted || 'Unknown error';
}

const SAFE_MEDIA_ERROR_HINTS = [
  'microphone',
  'camera',
  'permission',
  'device',
  'busy',
  'browser',
  'audio',
  'video',
  'screen sharing',
  'call room',
  'participants',
];

function isSafeDomainMediaMessage(msg: string): boolean {
  if (!msg || isUnsafeTechnicalMessage(msg)) {
    return false;
  }
  if (msg.length > 180) {
    return false;
  }
  const lower = msg.toLowerCase();
  return SAFE_MEDIA_ERROR_HINTS.some((hint) => lower.includes(hint));
}

export function mapCallErrorMessage(error: unknown, context: CallErrorContext = 'generic'): string {
  if (isNavigatorOffline()) {
    return SAFE_ERROR_MESSAGES.NETWORK_DISCONNECTED;
  }

  const status = extractErrorStatus(error);
  const rawMessage = extractErrorMessage(error);
  const category = classifyCallHttpError(error);

  if (category === 'ALREADY_ENDED') {
    return SAFE_ERROR_MESSAGES.CALL_ALREADY_ENDED;
  }

  if (context === 'start' && isStartActiveCallConflictError(error)) {
    return SAFE_ERROR_MESSAGES.CALL_ACTIVE_CONFLICT;
  }

  if (category === 'EMPLOYEE_BUSY') {
    return SAFE_ERROR_MESSAGES.CALL_BUSY;
  }

  if (category === 'ALREADY_ACCEPTED') {
    return SAFE_ERROR_MESSAGES.CALL_ALREADY_ACCEPTED;
  }

  if (category === 'ALREADY_JOINED') {
    return SAFE_ERROR_MESSAGES.CALL_ALREADY_JOINED;
  }

  if (category === 'DUPLICATE_OPERATION' || category === 'CONFLICT_UNKNOWN') {
    if (context === 'screen_share') {
      return 'Another participant is already sharing their screen.';
    }
    return SAFE_ERROR_MESSAGES.CALL_CONFLICT;
  }

  if (status === 404 && category === 'UNAVAILABLE') {
    if (context === 'screen_share') {
      return 'Screen sharing service is temporarily unavailable. Please try again.';
    }
    return SAFE_ERROR_MESSAGES.CALL_UNAVAILABLE;
  }

  if (status === 401) {
    return SAFE_ERROR_MESSAGES.SESSION_EXPIRED;
  }

  if (status === 403) {
    if (context === 'end') {
      return SAFE_ERROR_MESSAGES.CALL_END_FORBIDDEN;
    }
    if (context === 'screen_share') {
      if (rawMessage.toLowerCase().includes('stop')) {
        return 'Only the active presenter or call creator can stop this screen share.';
      }
      return 'Screen sharing is not permitted for your role or token in this call.';
    }
    return "You don't have permission to perform this call action.";
  }

  if ((status !== undefined && status >= 500) || category === 'UNAVAILABLE') {
    if (context === 'history') {
      return SAFE_ERROR_MESSAGES.CALL_HISTORY_LOAD;
    }
    if (context === 'screen_share') {
      return 'Screen sharing service is temporarily unavailable. Please try again.';
    }
    if (context === 'start' || context === 'accept' || context === 'join') {
      return SAFE_ERROR_MESSAGES.CALL_START_CONNECTION;
    }
    return SAFE_ERROR_MESSAGES.CALL_GENERIC_ACTION;
  }

  if (isOfflineOrNetworkError(error)) {
    if (context === 'history') {
      return SAFE_ERROR_MESSAGES.CALL_HISTORY_LOAD;
    }
    if (context === 'screen_share') {
      return 'Screen sharing service is temporarily unavailable. Please try again.';
    }
    if (context === 'start' || context === 'accept' || context === 'join') {
      return SAFE_ERROR_MESSAGES.CALL_START_CONNECTION;
    }
    return SAFE_ERROR_MESSAGES.NETWORK_DISCONNECTED;
  }

  if (context === 'history') {
    return SAFE_ERROR_MESSAGES.CALL_HISTORY_LOAD;
  }

  if ((context === 'start' || context === 'accept' || context === 'join' || context === 'screen_share') && isSafeDomainMediaMessage(rawMessage)) {
    return rawMessage;
  }

  if (context === 'start' || context === 'accept' || context === 'join') {
    return SAFE_ERROR_MESSAGES.CALL_START_CONNECTION;
  }

  if (isSafeDomainMediaMessage(rawMessage)) {
    return rawMessage;
  }

  return SAFE_ERROR_MESSAGES.CALL_GENERIC_ACTION;
}

export interface CallHistoryDeleteErrorInfo {
  message: string;
  shouldRefreshHistory: boolean;
  isUnsupportedFeature: boolean;
  isUnauthorized: boolean;
  isTimeout: boolean;
}

export function classifyCallHistoryDeleteError(error: unknown): CallHistoryDeleteErrorInfo {
  if (isNavigatorOffline()) {
    return {
      message: SAFE_ERROR_MESSAGES.NETWORK_DISCONNECTED,
      shouldRefreshHistory: false,
      isUnsupportedFeature: false,
      isUnauthorized: false,
      isTimeout: false,
    };
  }

  const status = extractErrorStatus(error);
  const timeout = isTimeoutError(error);

  if (timeout) {
    return {
      message: 'Deletion status could not be confirmed. Refresh history before retrying.',
      shouldRefreshHistory: false,
      isUnsupportedFeature: false,
      isUnauthorized: false,
      isTimeout: true,
    };
  }

  if (status === 401) {
    return {
      message: SAFE_ERROR_MESSAGES.SESSION_EXPIRED,
      shouldRefreshHistory: false,
      isUnsupportedFeature: false,
      isUnauthorized: true,
      isTimeout: false,
    };
  }

  if (status === 403) {
    return {
      message: 'You do not have permission to delete this call.',
      shouldRefreshHistory: false,
      isUnsupportedFeature: false,
      isUnauthorized: false,
      isTimeout: false,
    };
  }

  if (status === 400 || status === 422) {
    return {
      message: 'This call is still active and cannot be deleted.',
      shouldRefreshHistory: false,
      isUnsupportedFeature: false,
      isUnauthorized: false,
      isTimeout: false,
    };
  }

  if (status === 404) {
    return {
      message: 'Call history record was not found. Call history has been refreshed.',
      shouldRefreshHistory: true,
      isUnsupportedFeature: false,
      isUnauthorized: false,
      isTimeout: false,
    };
  }

  if (status === 405 || status === 501) {
    return {
      message: 'Call history deletion is unavailable on the current backend.',
      shouldRefreshHistory: false,
      isUnsupportedFeature: true,
      isUnauthorized: false,
      isTimeout: false,
    };
  }

  if (status === 409) {
    return {
      message: 'Call status changed before deletion could finish. Call history has been refreshed.',
      shouldRefreshHistory: true,
      isUnsupportedFeature: false,
      isUnauthorized: false,
      isTimeout: false,
    };
  }

  if (status !== undefined && status >= 500) {
    return {
      message: 'Unable to update call history at this time.',
      shouldRefreshHistory: false,
      isUnsupportedFeature: false,
      isUnauthorized: false,
      isTimeout: false,
    };
  }

  if (isOfflineOrNetworkError(error)) {
    return {
      message: 'Deletion status could not be confirmed. Refresh history before retrying.',
      shouldRefreshHistory: false,
      isUnsupportedFeature: false,
      isUnauthorized: false,
      isTimeout: false,
    };
  }

  const raw = extractErrorMessage(error);
  if (raw && !isUnsafeTechnicalMessage(raw) && raw.length <= 160) {
    return {
      message: raw,
      shouldRefreshHistory: false,
      isUnsupportedFeature: false,
      isUnauthorized: false,
      isTimeout: false,
    };
  }

  return {
    message: 'Unable to update call history at this time.',
    shouldRefreshHistory: false,
    isUnsupportedFeature: false,
    isUnauthorized: false,
    isTimeout: false,
  };
}

export function mapChatErrorMessage(error: unknown, context: ChatErrorContext = 'generic'): string {
  if (isNavigatorOffline()) {
    return SAFE_ERROR_MESSAGES.NETWORK_DISCONNECTED;
  }

  const status = extractErrorStatus(error);
  if (status === 401) {
    return SAFE_ERROR_MESSAGES.SESSION_EXPIRED;
  }
  if (status === 403) {
    return context === 'list' ? SAFE_ERROR_MESSAGES.CHAT_LIST_UNAUTHORIZED : SAFE_ERROR_MESSAGES.CHAT_UNAUTHORIZED;
  }
  if (isOfflineOrNetworkError(error)) {
    return context === 'messages' ? SAFE_ERROR_MESSAGES.CHAT_MESSAGES_LOAD : SAFE_ERROR_MESSAGES.CHAT_LOAD;
  }
  if (context === 'messages') {
    return SAFE_ERROR_MESSAGES.CHAT_MESSAGES_LOAD;
  }
  return SAFE_ERROR_MESSAGES.CHAT_LOAD;
}
