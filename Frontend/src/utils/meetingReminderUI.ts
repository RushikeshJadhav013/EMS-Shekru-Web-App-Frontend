import { formatInstantInIST, parseISTInstant } from "@/utils/istCalendar";
import { getSyncedNowMs } from "@/services/serverTime";
import {
  calculateScheduledReminderInstant,
  isActiveMeetingReminderMinutes,
  normalizeMeetingReminderMinutes,
  normalizeMeetingReminderSentAt,
} from "@/utils/meetingReminders";

export const NO_REMINDER_SENTINEL = "none";

export interface MeetingReminderPresetOption {
  value: string;
  label: string;
  minutes: number | null;
}

export const MEETING_REMINDER_PRESETS: readonly MeetingReminderPresetOption[] = [
  { value: NO_REMINDER_SENTINEL, label: "No Reminder", minutes: null },
  { value: "15", label: "15 minutes before", minutes: 15 },
  { value: "30", label: "30 minutes before", minutes: 30 },
  { value: "60", label: "1 hour before", minutes: 60 },
];

export const PAST_REMINDER_WARNING_TEXT =
  "The selected reminder time has already passed. The reminder may arrive late.";

export function formatReminderDurationLabel(minutes: number): string {
  if (minutes === 1) return "1 minute before";
  if (minutes < 60) return `${minutes} minutes before`;
  if (minutes % 1440 === 0) {
    const days = minutes / 1440;
    return days === 1 ? "1 day before" : `${days} days before`;
  }
  if (minutes % 60 === 0) {
    const hours = minutes / 60;
    return hours === 1 ? "1 hour before" : `${hours} hours before`;
  }
  return `${minutes} minutes before`;
}

export function getMeetingReminderSelectValue(
  minutes: number | null | undefined,
): string {
  const normalized = normalizeMeetingReminderMinutes(minutes);
  return normalized === null ? NO_REMINDER_SENTINEL : String(normalized);
}

export function parseMeetingReminderSelectValue(
  selectValue: string,
): number | null {
  if (!selectValue || selectValue === NO_REMINDER_SENTINEL) {
    return null;
  }
  if (!/^\d+$/.test(selectValue.trim())) {
    return null;
  }
  const parsed = Number(selectValue.trim());
  return isActiveMeetingReminderMinutes(parsed) ? parsed : null;
}

/**
 * Builds dropdown options preserving both the current non-preset value and
 * any original non-preset value loaded from the backend so users can change
 * away from a custom reminder (e.g., 45 -> 15) and restore it (15 -> 45).
 */
export function getMeetingReminderOptions(options: {
  value?: number | null;
  originalValue?: number | null;
}): MeetingReminderPresetOption[] {
  const optionMap = new Map<string, MeetingReminderPresetOption>();
  for (const preset of MEETING_REMINDER_PRESETS) {
    optionMap.set(preset.value, preset);
  }

  for (const candidate of [options.originalValue, options.value]) {
    const normalized = normalizeMeetingReminderMinutes(candidate);
    if (normalized !== null) {
      const key = String(normalized);
      if (!optionMap.has(key)) {
        optionMap.set(key, {
          value: key,
          label: formatReminderDurationLabel(normalized),
          minutes: normalized,
        });
      }
    }
  }

  return Array.from(optionMap.values()).sort((a, b) => {
    if (a.minutes === null) return -1;
    if (b.minutes === null) return 1;
    return a.minutes - b.minutes;
  });
}

export interface MeetingReminderPreviewState {
  scheduledInstant: Date | null;
  formattedPreview: string | null;
  formattedSentAt: string | null;
  isPast: boolean;
  warning: string | null;
}

export function getMeetingReminderPreviewState(options: {
  startTime?: string | Date | null;
  reminderMinutes?: number | null;
  reminderSentAt?: string | null;
  nowMs?: number;
}): MeetingReminderPreviewState {
  const normalizedMinutes = normalizeMeetingReminderMinutes(
    options.reminderMinutes,
  );
  const normalizedSentAt = normalizeMeetingReminderSentAt(
    options.reminderSentAt,
  );
  const formattedSentAt = normalizedSentAt
    ? `${formatInstantInIST(normalizedSentAt, "dd MMM yyyy, hh:mm a", "", { assumeNaiveIST: true })} IST`
    : null;

  if (normalizedMinutes === null || !options.startTime) {
    return {
      scheduledInstant: null,
      formattedPreview: null,
      formattedSentAt,
      isPast: false,
      warning: null,
    };
  }

  const parsedStart = parseISTInstant(options.startTime, {
    assumeNaiveIST: true,
  });
  if (!parsedStart) {
    return {
      scheduledInstant: null,
      formattedPreview: null,
      formattedSentAt,
      isPast: false,
      warning: null,
    };
  }

  const scheduledInstant = calculateScheduledReminderInstant(
    parsedStart,
    normalizedMinutes,
  );
  if (!scheduledInstant) {
    return {
      scheduledInstant: null,
      formattedPreview: null,
      formattedSentAt,
      isPast: false,
      warning: null,
    };
  }

  const formattedBody = formatInstantInIST(
    scheduledInstant,
    "dd MMM yyyy, hh:mm a",
  );
  const formattedPreview = formattedBody ? `${formattedBody} IST` : null;

  const syncedNowMs =
    typeof options.nowMs === "number" && Number.isFinite(options.nowMs)
      ? options.nowMs
      : getSyncedNowMs();

  // Only warn for future meetings whose reminder hasn't already been dispatched.
  const isMeetingInFuture = parsedStart.getTime() > syncedNowMs;
  const isReminderPast = scheduledInstant.getTime() < syncedNowMs;
  const isPast = !normalizedSentAt && isMeetingInFuture && isReminderPast;

  return {
    scheduledInstant,
    formattedPreview,
    formattedSentAt,
    isPast,
    warning: isPast ? PAST_REMINDER_WARNING_TEXT : null,
  };
}
