import { isValidPositiveNotificationId } from "@/utils/hiringNotifications";
import { parseNotificationReadFlag } from "@/utils/salaryNotifications";

export const CONFIRMED_MEETING_REMINDER_TYPE = "Meeting Reminder";

export type MeetingNotificationCategory =
  | "reminder"
  | "cancelled"
  | "updated"
  | "scheduled"
  | "general";

export interface BackendMeetingNotificationPayload {
  notification_id?: unknown;
  id?: unknown;
  user_id?: unknown;
  recipient_id?: unknown;
  target_user_id?: unknown;
  receiver_id?: unknown;
  meeting_id?: unknown;
  meetingId?: unknown;
  project_id?: unknown;
  projectId?: unknown;
  notification_type?: unknown;
  type?: unknown;
  title?: unknown;
  message?: unknown;
  is_read?: unknown;
  read?: unknown;
  created_at?: unknown;
  createdAt?: unknown;
  timestamp?: unknown;
}

export interface NormalizedMeetingNotificationData {
  backendId: number;
  userId: string;
  meetingId?: string;
  projectId?: string;
  notificationType?: string;
  category: MeetingNotificationCategory;
  title: string;
  message: string;
  read: boolean;
  rawCreatedAt?: unknown;
}

function sanitizeSafeText(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  if (
    !trimmed ||
    trimmed === "undefined" ||
    trimmed === "null" ||
    trimmed === "NaN" ||
    trimmed === "[object Object]"
  ) {
    return fallback;
  }
  return trimmed;
}

function parsePositiveIdString(raw: unknown): string | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  if (typeof raw === "boolean" || typeof raw === "object") return undefined;
  if (typeof raw === "number") {
    return Number.isSafeInteger(raw) && raw > 0 ? String(raw) : undefined;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) return undefined;
    const num = Number(trimmed);
    return Number.isSafeInteger(num) && num > 0 ? String(num) : undefined;
  }
  return undefined;
}

/**
 * Classifies a meeting notification deterministically using structured
 * `notification_type` first (confirmed backend value: `"Meeting Reminder"`),
 * falling back to safe title hints only when structured type is absent/generic.
 */
export function classifyMeetingNotification(input: {
  notificationType?: unknown;
  title?: unknown;
}): MeetingNotificationCategory {
  const rawType =
    typeof input.notificationType === "string"
      ? input.notificationType.trim().toLowerCase()
      : "";

  if (rawType) {
    if (rawType === "meeting reminder" || rawType.includes("reminder")) {
      return "reminder";
    }
    if (rawType.includes("cancel") || rawType.includes("delete")) {
      return "cancelled";
    }
    if (rawType.includes("reschedul") || rawType.includes("update")) {
      return "updated";
    }
    if (
      rawType.includes("schedul") ||
      rawType.includes("invit") ||
      rawType.includes("creat")
    ) {
      return "scheduled";
    }
    return "general";
  }

  const titleLower =
    typeof input.title === "string" ? input.title.trim().toLowerCase() : "";
  if (titleLower.includes("reminder")) return "reminder";
  if (titleLower.includes("cancel")) return "cancelled";
  if (titleLower.includes("reschedul") || titleLower.includes("updated")) {
    return "updated";
  }
  if (titleLower.includes("scheduled") || titleLower.includes("invited")) {
    return "scheduled";
  }
  return "general";
}

export function isMeetingReminderNotification(notification: {
  type?: string;
  metadata?: {
    notificationType?: string;
    meetingNotificationCategory?: string;
  };
  title?: string;
}): boolean {
  if (notification.type !== "meeting") return false;
  if (notification.metadata?.meetingNotificationCategory === "reminder") {
    return true;
  }
  return (
    classifyMeetingNotification({
      notificationType: notification.metadata?.notificationType,
      title: notification.title,
    }) === "reminder"
  );
}

/**
 * Normalizes a single meeting notification payload from
 * `GET /{company_slug}/meetings/notifications`.
 * - Rejects malformed records or invalid IDs safely (returns `null`).
 * - Enforces recipient isolation when `currentUserId` is supplied.
 * - Preserves valid `meeting_id` and optional `project_id` without fabricating IDs.
 */
export function normalizeMeetingNotificationRecord(
  raw: unknown,
  currentUserId?: string,
): NormalizedMeetingNotificationData | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }

  const rec = raw as BackendMeetingNotificationPayload;
  const rawNotifId = rec.notification_id ?? rec.id;
  if (!isValidPositiveNotificationId(rawNotifId)) {
    return null;
  }
  const backendId = Number(rawNotifId);

  const explicitRecipientRaw =
    rec.recipient_id ?? rec.target_user_id ?? rec.receiver_id;
  const explicitRecipient = parsePositiveIdString(explicitRecipientRaw);
  const payloadUserId = parsePositiveIdString(rec.user_id);

  if (
    explicitRecipient &&
    currentUserId &&
    explicitRecipient !== currentUserId
  ) {
    return null;
  }
  if (
    !explicitRecipient &&
    payloadUserId &&
    currentUserId &&
    payloadUserId !== currentUserId
  ) {
    return null;
  }

  const meetingId = parsePositiveIdString(rec.meeting_id ?? rec.meetingId);
  const projectId = parsePositiveIdString(rec.project_id ?? rec.projectId);

  const rawNotifType =
    typeof rec.notification_type === "string"
      ? rec.notification_type.trim()
      : typeof rec.type === "string"
        ? rec.type.trim()
        : "";
  const notificationType =
    rawNotifType &&
    rawNotifType.toLowerCase() !== "null" &&
    rawNotifType.toLowerCase() !== "undefined"
      ? rawNotifType
      : undefined;

  const title = sanitizeSafeText(rec.title, "Meeting Update");
  const message = sanitizeSafeText(rec.message, "");
  const category = classifyMeetingNotification({ notificationType, title });

  return {
    backendId,
    userId: explicitRecipient || payloadUserId || currentUserId || "",
    meetingId,
    projectId,
    notificationType,
    category,
    title,
    message,
    read: parseNotificationReadFlag(rec.is_read ?? rec.read),
    rawCreatedAt: rec.created_at ?? rec.createdAt ?? rec.timestamp,
  };
}

/**
 * Parses `meetingId` and optional `projectId` search params safely for deep-linking.
 */
export function parseMeetingNavigationParams(search: string): {
  meetingId: number | null;
  projectId: number | null;
} {
  try {
    const params = new URLSearchParams(search);
    const meetingStr = parsePositiveIdString(params.get("meetingId"));
    const projectStr = parsePositiveIdString(params.get("projectId"));
    return {
      meetingId: meetingStr ? Number(meetingStr) : null,
      projectId: projectStr ? Number(projectStr) : null,
    };
  } catch {
    return { meetingId: null, projectId: null };
  }
}

export type MeetingResolutionResult<T> =
  | { status: "matched"; meeting: T }
  | { status: "ambiguous"; matches: T[] }
  | { status: "not_found" };

/**
 * Resolves a meeting deep-link target safely against candidate meetings without
 * choosing an arbitrary first match when IDs collide across scopes or projects.
 */
export function resolveMeetingNavigationTarget<
  T extends { id?: number | string; project_id?: number | string | null; type?: string | null },
>(
  candidates: T[],
  target: { meetingId: number; projectId?: number | null },
): MeetingResolutionResult<T> {
  if (!Number.isSafeInteger(target.meetingId) || target.meetingId <= 0) {
    return { status: "not_found" };
  }

  const byCompositeKey = new Map<string, T>();
  for (const item of candidates) {
    if (!item) continue;
    const itemId = Number(item.id);
    if (!Number.isSafeInteger(itemId) || itemId !== target.meetingId) continue;

    const itemProjectId =
      item.project_id !== undefined && item.project_id !== null && String(item.project_id).trim() !== ""
        ? Number(item.project_id)
        : null;
    const safeProjectKey =
      itemProjectId !== null && Number.isSafeInteger(itemProjectId) && itemProjectId > 0
        ? String(itemProjectId)
        : "";

    if (target.projectId) {
      if (itemProjectId !== target.projectId) continue;
    }

    const scopeKey = `${String(item.type || "").trim().toLowerCase()}|${safeProjectKey}|${itemId}`;
    if (!byCompositeKey.has(scopeKey)) {
      byCompositeKey.set(scopeKey, item);
    }
  }

  const matches = Array.from(byCompositeKey.values());
  if (matches.length === 0) return { status: "not_found" };
  if (matches.length === 1) return { status: "matched", meeting: matches[0] };
  return { status: "ambiguous", matches };
}
