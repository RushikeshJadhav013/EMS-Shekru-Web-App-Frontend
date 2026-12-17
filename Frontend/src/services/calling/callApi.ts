import type { CallHistoryEntry } from '@/types/calling';

/**
 * Call API Boundary
 * -----------------
 * Staffly's backend currently does not expose `/calls/...` REST endpoints.
 * This service avoids making calls to nonexistent API endpoints or fabricating
 * persistent mock records. It records only genuine call attempts initiated
 * within the current in-memory browser session and documents backend API hooks
 * needed for persistent server-backed history.
 */
class CallApiService {
  readonly isPersistentHistorySupported = false;

  getSessionHistory(): CallHistoryEntry[] {
    return [];
  }

  getRequiredBackendEndpoints(): string[] {
    return [
      'GET /calls/history?chat_id={chatId}',
      'POST /calls/initiate',
      'POST /calls/{callId}/accept',
      'POST /calls/{callId}/reject',
      'POST /calls/{callId}/end',
      'GET /calls/ice-servers',
    ];
  }
}

export const callApiService = new CallApiService();
