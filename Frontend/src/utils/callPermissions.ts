import type { CallMode, CallSession } from '@/types/calling';

export interface CallPermissionSubject {
  callMode?: CallMode | string | null;
  callerId?: string | number | null;
}

/**
 * Authoritative creator check for group calls.
 * Strictly compares the authenticated user's ID against the call's `callerId`.
 * Returns `false` whenever either `callerId` or `currentUserId` is missing/empty,
 * or when `call` is not provided, preventing privilege leaks or false creator UI.
 */
export function isGroupCallCreator(
  call: CallPermissionSubject | CallSession | null | undefined,
  currentUserId: string | number | null | undefined
): boolean {
  if (!call || currentUserId === null || currentUserId === undefined) {
    return false;
  }

  const normalizedCallerId =
    call.callerId === null || call.callerId === undefined ? '' : String(call.callerId).trim();
  const normalizedUserId = String(currentUserId).trim();

  if (
    !normalizedCallerId ||
    !normalizedUserId ||
    normalizedCallerId === '0' ||
    normalizedUserId === '0'
  ) {
    return false;
  }

  return normalizedCallerId === normalizedUserId;
}

/**
 * Determines whether the current user is allowed to invoke `End Call` ("End for Everyone").
 * - For 1:1 calls, both participants can end the call.
 * - For group calls, ONLY the creator (`isGroupCallCreator`) can end the call for everyone;
 *   all other participants (and unknown creator states) may only leave the call.
 */
export function canEndCallForEveryone(
  call: CallPermissionSubject | CallSession | null | undefined,
  currentUserId: string | number | null | undefined
): boolean {
  if (!call) {
    return false;
  }
  if (call.callMode === 'group') {
    return isGroupCallCreator(call, currentUserId);
  }
  return true;
}
