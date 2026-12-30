import { formatInstantInIST, IST_OFFSET, parseISTInstant } from '@/utils/istCalendar';

export const MIN_MEETING_REMINDER_MINUTES = 0;
export const MIN_ACTIVE_MEETING_REMINDER_MINUTES = 1;
export const MAX_MEETING_REMINDER_MINUTES = 10080;

export type MeetingWriteScope = 'company' | 'project';
export type MeetingWriteOperation = 'create' | 'update';

export interface MeetingReminderFields {
  reminder_minutes?: number | null;
  reminder_sent_at?: string | null;
  reminderMinutes?: number | null;
  reminderSentAt?: string | null;
}

export interface MeetingWriteReminderFields {
  reminder_minutes?: number | null;
}

export interface MeetingParticipantRecord {
  id?: number;
  user_id?: number;
  user_name?: string;
  name?: string;
  email?: string;
  role?: string;
}

export interface CompanyMeetingCreatePayload extends MeetingWriteReminderFields {
  title: string;
  description?: string;
  start_time: string;
  end_time: string;
  meeting_url: string;
  type?: 'company' | 'team' | 'project' | 'one-to-one' | string;
  team_id?: number;
  department_id?: number;
  team_name?: string;
  project_id?: number;
  participant_ids: number[];
}
export interface CompanyMeetingUpdatePayload extends MeetingWriteReminderFields {
  title?: string;
  description?: string;
  start_time?: string;
  end_time?: string;
  meeting_url?: string;
  type?: 'company' | 'team' | 'project' | 'one-to-one' | string;
  team_id?: number;
  department_id?: number;
  team_name?: string;
  project_id?: number;
  participant_ids?: number[];
}

export interface ProjectMeetingCreatePayload extends MeetingWriteReminderFields {
  title: string;
  description?: string;
  start_time: string;
  end_time: string;
  meeting_url: string;
  type?: string;
  project_id?: number;
  participant_ids?: number[];
}

export interface ProjectMeetingUpdatePayload extends MeetingWriteReminderFields {
  title?: string;
  description?: string;
  start_time?: string;
  end_time?: string;
  meeting_url?: string;
  type?: string;
  project_id?: number;
  meeting_id?: number;
  participant_ids?: number[];
}

export interface MeetingResponseRecord extends MeetingReminderFields {
  id?: number;
  meeting_id?: number;
  title?: string;
  description?: string;
  start_time?: string;
  end_time?: string;
  meeting_url?: string;
  type?: string;
  team_id?: number;
  team_name?: string;
  project_id?: number;
  project_name?: string;
  created_by_id?: number;
  created_by_name?: string;
  participants?: MeetingParticipantRecord[];
  [key: string]: unknown;
}

export interface ReminderValidationResult {
  provided: boolean;
  valid: boolean;
  value?: number | null;
  error?: string;
}

/**
 * Normalizes optional string/numeric UI form inputs at form boundaries before
 * invoking strict API request validation. Preserves explicit numeric `0` and
 * `null`, maps `undefined`/`""` to omitted, and rejects malformed non-integer inputs.
 */
export function parseMeetingReminderFormInput(
  raw: unknown,
): { valid: boolean; value?: number | null; error?: string } {
  if (raw === undefined) {
    return { valid: true, value: undefined };
  }
  if (raw === null) {
    return { valid: true, value: null };
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed === '') {
      return { valid: true, value: undefined };
    }
    if (!/^\d+$/.test(trimmed)) {
      return {
        valid: false,
        error: `Reminder minutes must be a whole number between ${MIN_MEETING_REMINDER_MINUTES} and ${MAX_MEETING_REMINDER_MINUTES}.`,
      };
    }
    const parsed = Number(trimmed);
    if (
      !Number.isSafeInteger(parsed) ||
      parsed < MIN_MEETING_REMINDER_MINUTES ||
      parsed > MAX_MEETING_REMINDER_MINUTES
    ) {
      return {
        valid: false,
        error: `Reminder minutes must be between ${MIN_MEETING_REMINDER_MINUTES} and ${MAX_MEETING_REMINDER_MINUTES}.`,
      };
    }
    return { valid: true, value: parsed };
  }

  const checked = validateMeetingReminderMinutes(raw);
  return checked.valid
    ? { valid: true, value: checked.value }
    : { valid: false, error: checked.error };
}

/**
 * Validates `reminder_minutes` for API write requests against the documented
 * inclusive integer range `0..10080`. Rejects NaN, Infinity, floats, booleans,
 * arrays, objects, malformed strings, and out-of-range integers.
 */
export function validateMeetingReminderMinutes(value: unknown): ReminderValidationResult {
  if (value === undefined) {
    return { provided: false, valid: true };
  }
  if (value === null) {
    return { provided: true, valid: true, value: null };
  }

  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    !Number.isInteger(value) ||
    value < MIN_MEETING_REMINDER_MINUTES ||
    value > MAX_MEETING_REMINDER_MINUTES
  ) {
    return {
      provided: true,
      valid: false,
      error: `Invalid reminder_minutes: expected an integer between ${MIN_MEETING_REMINDER_MINUTES} and ${MAX_MEETING_REMINDER_MINUTES} (or null).`,
    };
  }

  return {
    provided: true,
    valid: true,
    value,
  };
}

export function isActiveMeetingReminderMinutes(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    Number.isInteger(value) &&
    value >= MIN_ACTIVE_MEETING_REMINDER_MINUTES &&
    value <= MAX_MEETING_REMINDER_MINUTES
  );
}

/**
 * Safely normalizes `reminder_minutes` from backend meeting responses.
 * Normalizes `0` as disabled (`null`), preserves active integers `1..10080`,
 * and degrades missing/`null`/malformed metadata to `null`.
 */
export function normalizeMeetingReminderMinutes(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') {
    return null;
  }
  if (typeof raw === 'boolean' || typeof raw === 'object') {
    return null;
  }
  let candidate: number;
  if (typeof raw === 'number') {
    candidate = raw;
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) {
      return null;
    }
    candidate = Number(trimmed);
  } else {
    return null;
  }

  if (
    !Number.isInteger(candidate) ||
    candidate < MIN_MEETING_REMINDER_MINUTES ||
    candidate > MAX_MEETING_REMINDER_MINUTES
  ) {
    return null;
  }

  // Confirmed backend contract: 0 disables reminders and is stored as null.
  if (candidate === 0) {
    return null;
  }

  return candidate;
}

/**
 * Safely normalizes server-generated `reminder_sent_at` timestamps without
 * fabricating timestamps when absent or accepting invalid/malformed strings.
 */
export function normalizeMeetingReminderSentAt(raw: unknown): string | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (!trimmed || lower === 'null' || lower === 'undefined') {
    return null;
  }

  const parsed = parseISTInstant(trimmed, { assumeNaiveIST: true });
  if (!parsed) {
    return null;
  }

  // Preserve original offset-aware ISO strings verbatim; normalize naive timestamps to +05:30 IST.
  if (/(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(trimmed)) {
    return trimmed;
  }
  const body = formatInstantInIST(parsed, "yyyy-MM-dd'T'HH:mm:ss");
  return body ? `${body}${IST_OFFSET}` : trimmed;
}

/**
 * Validates and normalizes `participant_ids` per confirmed Company vs Project create/update rules:
 * - `company_create`: requires >= 1 valid positive integer participant ID.
 * - `project_create`: supports omitted or `[]` (backend includes active project members),
 *   and strictly rejects malformed explicit entries rather than degrading to `[]`.
 * - `update`: validates if explicitly supplied; omits if undefined.
 */
export function validateAndNormalizeParticipantIds(
  rawParticipantIds: unknown,
  mode: 'company_create' | 'project_create' | 'update',
): { provided: boolean; value?: number[] } {
  if (rawParticipantIds === undefined) {
    if (mode === 'company_create') {
      throw new Error('Company meetings require at least one valid participant.');
    }
    return { provided: false };
  }

  if (!Array.isArray(rawParticipantIds)) {
    throw new Error('Invalid participant_ids: expected an array of positive integer user IDs.');
  }

  if (rawParticipantIds.length === 0) {
    if (mode === 'company_create') {
      throw new Error('Company meetings require at least one valid participant.');
    }
    return { provided: true, value: [] };
  }

  const normalizedIds: number[] = [];
  for (const item of rawParticipantIds) {
    if (typeof item !== 'number' || !Number.isSafeInteger(item) || item <= 0) {
      throw new Error('Invalid participant_ids: every participant ID must be a positive integer.');
    }
    if (!normalizedIds.includes(item)) {
      normalizedIds.push(item);
    }
  }

  return { provided: true, value: normalizedIds };
}

/**
 * Computes an edit-safe reminder patch using confirmed `exclude_unset=True` semantics:
 * - Returns `{}` (omitted) if the reminder setting is unchanged.
 * - Normalizes `0` -> `null` when explicitly disabling reminders.
 */
export function buildMeetingEditReminderPatch(options: {
  initialReminderMinutes?: number | null;
  nextReminderMinutes?: number | null;
}): MeetingWriteReminderFields {
  const { initialReminderMinutes, nextReminderMinutes } = options;
  if (nextReminderMinutes === undefined) {
    return {};
  }
  const check = validateMeetingReminderMinutes(nextReminderMinutes);
  if (!check.valid) {
    throw new Error(check.error || 'Invalid reminder_minutes value');
  }
  const targetNormalized = check.value === 0 ? null : check.value ?? null;
  const initialNormalized = normalizeMeetingReminderMinutes(initialReminderMinutes);
  if (targetNormalized === initialNormalized) {
    return {};
  }
  return { reminder_minutes: targetNormalized };
}

/**
 * Builds and validates a write payload (Create/Update) for Company or Project Meetings.
 * - Validates explicit `reminder_minutes` (`0..10080` or `null`) before any network request.
 * - Normalizes outgoing `0` to `null` (disabled), preserves explicit `null`, and omits `undefined`.
 * - Enforces Company vs Project `participant_ids` rules when `scope` and `operation` are supplied.
 * - Strips read-only server metadata (`reminder_sent_at`, `reminderSentAt`) and camelCase duplicates.
 */
export function buildMeetingWritePayload<T extends Record<string, unknown>>(
  rawPayload: T,
  options?: { scope?: MeetingWriteScope; operation?: MeetingWriteOperation },
): Omit<T, 'reminder_sent_at' | 'reminderSentAt' | 'reminderMinutes'> {
  const sanitized = { ...rawPayload } as Record<string, unknown>;
  delete sanitized.reminder_sent_at;
  delete sanitized.reminderSentAt;
  delete sanitized.reminderMinutes;

  const hasSnakeKey = Object.prototype.hasOwnProperty.call(rawPayload, 'reminder_minutes');
  if (hasSnakeKey) {
    const check = validateMeetingReminderMinutes(rawPayload.reminder_minutes);
    if (!check.valid) {
      throw new Error(check.error || 'Invalid reminder_minutes value');
    }
    if (!check.provided) {
      delete sanitized.reminder_minutes;
    } else {
      // Normalize 0 -> null for outgoing requests so disable intent matches backend storage.
      sanitized.reminder_minutes = check.value === 0 ? null : check.value;
    }
  }

  if (options?.operation) {
    const participantMode =
      options.operation === 'update'
        ? 'update'
        : options.scope === 'project'
          ? 'project_create'
          : 'company_create';
    const participantCheck = validateAndNormalizeParticipantIds(
      rawPayload.participant_ids,
      participantMode,
    );
    if (!participantCheck.provided) {
      delete sanitized.participant_ids;
    } else {
      sanitized.participant_ids = participantCheck.value;
    }
  }

  return sanitized as Omit<T, 'reminder_sent_at' | 'reminderSentAt' | 'reminderMinutes'>;
}

export interface NormalizeMeetingResponseOptions {
  projectId?: number;
}

/**
 * Normalizes reminder metadata on a single Company or Project Meeting response object
 * while preserving backward compatibility for legacy backends that omit reminder fields
 * and retaining trusted originating `project_id` context when `MeetingOut` omits it.
 */
export function normalizeMeetingResponseRecord<T extends Record<string, unknown>>(
  raw: T,
  options?: NormalizeMeetingResponseOptions,
): T & MeetingReminderFields {
  if (!raw || typeof raw !== 'object') {
    return raw;
  }
  const rawRecord = raw as Record<string, unknown>;
  const hasMinutesField =
    rawRecord.reminder_minutes !== undefined || rawRecord.reminderMinutes !== undefined;
  const hasSentAtField =
    rawRecord.reminder_sent_at !== undefined || rawRecord.reminderSentAt !== undefined;

  const next: Record<string, unknown> = { ...raw };

  if (
    typeof options?.projectId === 'number' &&
    Number.isSafeInteger(options.projectId) &&
    options.projectId > 0
  ) {
    if (next.project_id === undefined || next.project_id === null) {
      next.project_id = options.projectId;
    }
    if (next.type === undefined || next.type === null || next.type === '') {
      next.type = 'project';
    }
  }

  if (hasMinutesField) {
    const rawReminderMinutes =
      rawRecord.reminder_minutes !== undefined
        ? rawRecord.reminder_minutes
        : rawRecord.reminderMinutes;
    const normalizedMinutes = normalizeMeetingReminderMinutes(rawReminderMinutes);
    next.reminder_minutes = normalizedMinutes;
    next.reminderMinutes = normalizedMinutes;
  }

  if (hasSentAtField) {
    const rawReminderSentAt =
      rawRecord.reminder_sent_at !== undefined
        ? rawRecord.reminder_sent_at
        : rawRecord.reminderSentAt;
    const normalizedSentAt = normalizeMeetingReminderSentAt(rawReminderSentAt);
    next.reminder_sent_at = normalizedSentAt;
    next.reminderSentAt = normalizedSentAt;
  }

  return next as T & MeetingReminderFields;
}

/**
 * Normalizes either a bare array or a wrapped object response (`{ meetings }`, `{ data }`,
 * `{ results }`) from meeting list endpoints without altering outer response structure.
 */
export function normalizeMeetingListResponse<T>(
  rawResponse: T,
  options?: NormalizeMeetingResponseOptions,
): T {
  if (Array.isArray(rawResponse)) {
    return rawResponse.map((item) =>
      item && typeof item === 'object'
        ? normalizeMeetingResponseRecord(item as Record<string, unknown>, options)
        : item,
    ) as unknown as T;
  }

  if (!rawResponse || typeof rawResponse !== 'object') {
    return rawResponse;
  }

  const obj = rawResponse as Record<string, unknown>;
  const normalized: Record<string, unknown> = { ...obj };
  for (const key of ['meetings', 'data', 'results']) {
    if (Array.isArray(obj[key])) {
      normalized[key] = (obj[key] as unknown[]).map((item) =>
        item && typeof item === 'object'
          ? normalizeMeetingResponseRecord(item as Record<string, unknown>, options)
          : item,
      );
    }
  }
  return normalized as T;
}

/**
 * Normalizes a single-item meeting response whether returned unwrapped or under
 * `{ meeting }` / `{ data }` without breaking existing response access patterns.
 */
export function normalizeSingleMeetingResponse<T>(
  rawResponse: T,
  options?: NormalizeMeetingResponseOptions,
): T {
  if (!rawResponse || typeof rawResponse !== 'object' || Array.isArray(rawResponse)) {
    return rawResponse;
  }
  const obj = rawResponse as Record<string, unknown>;
  const hasDirectMeetingId =
    obj.id !== undefined ||
    obj.meeting_id !== undefined ||
    obj.start_time !== undefined ||
    obj.title !== undefined;

  if (hasDirectMeetingId) {
    return normalizeMeetingResponseRecord(obj, options) as unknown as T;
  }

  const next: Record<string, unknown> = { ...obj };
  for (const key of ['meeting', 'data']) {
    if (obj[key] && typeof obj[key] === 'object' && !Array.isArray(obj[key])) {
      next[key] = normalizeMeetingResponseRecord(
        obj[key] as Record<string, unknown>,
        options,
      );
    }
  }
  return next as T;
}

/**
 * Computes the scheduled reminder UTC instant (`start_time - reminder_minutes`)
 * using IST/offset-aware parsing. Returns `null` when missing, `null`, or invalid.
 */
export function calculateScheduledReminderInstant(
  startTime: string | Date | null | undefined,
  reminderMinutes: number | null | undefined,
): Date | null {
  const validMinutes = normalizeMeetingReminderMinutes(reminderMinutes);
  if (validMinutes === null) {
    return null;
  }
  const parsedStart = parseISTInstant(startTime, { assumeNaiveIST: true });
  if (!parsedStart) {
    return null;
  }
  return new Date(parsedStart.getTime() - validMinutes * 60_000);
}
