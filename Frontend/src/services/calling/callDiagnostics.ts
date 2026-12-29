import { toISTDateTimeISO } from '@/utils/istCalendar';

export type CallDiagnosticSide = 'caller' | 'receiver' | 'system';

export interface CallDiagnosticEntry {
  timestamp: string;
  istTimestamp: string;
  correlationId: string;
  side: CallDiagnosticSide;
  elapsedSinceStartMs: number;
  elapsedSinceAcceptMs: number;
  elapsedSinceConnectMs: number;
  event: string;
  prevState?: string;
  nextState?: string;
  visibilityState: string;
  detail?: Record<string, string | number | boolean | undefined>;
}

interface CorrelationMarks {
  initiatedAtMs?: number;
  acceptedAtMs?: number;
  connectedAtMs?: number;
}

const MAX_BUFFER_SIZE = 120;
const correlationMarksMap = new Map<string, CorrelationMarks>();
const recentDiagnosticsBuffer: CallDiagnosticEntry[] = [];
const EPHEMERAL_TAB_REF = `tab_${Math.random().toString(36).slice(2, 10)}`;

export function getEphemeralTabRef(): string {
  return EPHEMERAL_TAB_REF;
}

/**
 * Opt-in only: enabled automatically in Vite development builds or when explicitly
 * opted in via `localStorage.staffly_call_debug = "1"` or `?callDebug=1`.
 * Disabled by default in production. Never logs tokens, JWTs, or employee PII.
 */
export function isCallDiagnosticsEnabled(): boolean {
  if (typeof import.meta !== 'undefined' && import.meta.env?.DEV) {
    return true;
  }
  if (typeof window === 'undefined') {
    return false;
  }
  try {
    const pref = window.localStorage?.getItem('staffly_call_debug');
    if (pref === '0') {
      return false;
    }
    if (pref === '1') {
      return true;
    }
    if (window.location?.search?.includes('callDebug=1')) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

export function markCallCorrelationTimestamp(
  correlationId: string,
  phase: 'initiated' | 'accepted' | 'connected',
  nowMs: number = Date.now(),
): void {
  if (!correlationId) return;
  const existing = correlationMarksMap.get(correlationId) || {};
  if (phase === 'initiated' && existing.initiatedAtMs === undefined) {
    existing.initiatedAtMs = nowMs;
  } else if (phase === 'accepted' && existing.acceptedAtMs === undefined) {
    existing.acceptedAtMs = nowMs;
  } else if (phase === 'connected' && existing.connectedAtMs === undefined) {
    existing.connectedAtMs = nowMs;
  }
  correlationMarksMap.set(correlationId, existing);
  if (correlationMarksMap.size > 50) {
    const oldestKey = correlationMarksMap.keys().next().value;
    if (oldestKey) correlationMarksMap.delete(oldestKey);
  }
}

export function sanitizeCorrelationId(rawCallId?: string | number | null): string {
  if (rawCallId === undefined || rawCallId === null || rawCallId === '') {
    return 'call:none';
  }
  return `call:${String(rawCallId).replace(/[^a-zA-Z0-9_-]/g, '')}`;
}

const SENSITIVE_DETAIL_KEY_RE =
  /(token|authorization|auth|jwt|cookie|secret|password|pin|phone|mobile|email|content|message|body|header|url|credential|rawRecord|name|avatar|photo|employee|participantId|userId|callerId|receiverId|chatId)/i;

function sanitizeDiagnosticValue(
  key: string,
  value: string | number | boolean | undefined,
): string | number | boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value === 'boolean' || typeof value === 'number') {
    if (SENSITIVE_DETAIL_KEY_RE.test(key) && /phone|mobile/i.test(key)) {
      return '[REDACTED]';
    }
    return value;
  }
  if (SENSITIVE_DETAIL_KEY_RE.test(key)) {
    return '[REDACTED]';
  }
  return value
    .replace(/Bearer\s+[A-Za-z0-9\-_.]+/gi, 'Bearer [REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)?/g, '[REDACTED_JWT]')
    .replace(/https?:\/\/[^\s)]+/gi, '[URL]')
    .replace(/wss?:\/\/[^\s)]+/gi, '[WS_URL]')
    .slice(0, 180);
}

export function sanitizeDiagnosticDetail(
  detail?: Record<string, string | number | boolean | undefined>,
): Record<string, string | number | boolean | undefined> | undefined {
  if (!detail) return undefined;
  const sanitized: Record<string, string | number | boolean | undefined> = {};
  Object.entries(detail).forEach(([k, v]) => {
    sanitized[k] = sanitizeDiagnosticValue(k, v);
  });
  return sanitized;
}

export function logCallDiagnostic(params: {
  callId?: string | number | null;
  side?: CallDiagnosticSide;
  event: string;
  prevState?: string;
  nextState?: string;
  detail?: Record<string, string | number | boolean | undefined>;
  nowMs?: number;
}): void {
  try {
    if (!isCallDiagnosticsEnabled()) return;

    const nowMs = params.nowMs ?? Date.now();
    const correlationId = sanitizeCorrelationId(params.callId);
    const marks = correlationMarksMap.get(correlationId) || {};
    const sanitizedDetail = sanitizeDiagnosticDetail({
      tabRef: EPHEMERAL_TAB_REF,
      ...params.detail,
    });

    const entry: CallDiagnosticEntry = {
      timestamp: new Date(nowMs).toISOString(),
      istTimestamp: toISTDateTimeISO(new Date(nowMs)) || new Date(nowMs).toISOString(),
      correlationId,
      side: params.side || 'system',
      elapsedSinceStartMs:
        marks.initiatedAtMs !== undefined ? Math.max(0, nowMs - marks.initiatedAtMs) : 0,
      elapsedSinceAcceptMs:
        marks.acceptedAtMs !== undefined ? Math.max(0, nowMs - marks.acceptedAtMs) : 0,
      elapsedSinceConnectMs:
        marks.connectedAtMs !== undefined ? Math.max(0, nowMs - marks.connectedAtMs) : 0,
      event: params.event,
      prevState: params.prevState,
      nextState: params.nextState,
      visibilityState:
        typeof document !== 'undefined' ? document.visibilityState : 'unknown',
      detail: sanitizedDetail,
    };

    recentDiagnosticsBuffer.push(entry);
    if (recentDiagnosticsBuffer.length > MAX_BUFFER_SIZE) {
      recentDiagnosticsBuffer.shift();
    }

    const statePart =
      entry.prevState || entry.nextState
        ? ` [${entry.prevState || '-'} -> ${entry.nextState || '-'}]`
        : '';

    console.debug(
      `[Calling] ${entry.event} (${entry.correlationId}, ${entry.side}, tab=${EPHEMERAL_TAB_REF}, ist=${entry.istTimestamp}, vis=${entry.visibilityState}, +${entry.elapsedSinceStartMs}ms start / +${entry.elapsedSinceAcceptMs}ms accept / +${entry.elapsedSinceConnectMs}ms livekit)${statePart}`,
      sanitizedDetail || '',
    );
  } catch {
    // Diagnostic failures must never interrupt live calling flows.
  }
}

export function getRecentCallDiagnostics(): CallDiagnosticEntry[] {
  return [...recentDiagnosticsBuffer];
}

export function clearCallDiagnostics(): void {
  recentDiagnosticsBuffer.length = 0;
  correlationMarksMap.clear();
}
