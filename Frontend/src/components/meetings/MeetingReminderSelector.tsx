import React, { useMemo } from "react";
import { AlertCircle, Bell, BellRing, Clock } from "lucide-react";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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

export interface MeetingReminderSelectorProps {
  id?: string;
  value: number | null;
  onChange: (nextValue: number | null) => void;
  startTime?: string | Date | null;
  reminderSentAt?: string | null;
  nowMs?: number;
  disabled?: boolean;
  className?: string;
}

export const MeetingReminderSelector: React.FC<MeetingReminderSelectorProps> = ({
  id = "meeting-reminder-minutes",
  value,
  onChange,
  startTime,
  reminderSentAt,
  nowMs,
  disabled = false,
  className = "",
}) => {
  const normalizedValue = normalizeMeetingReminderMinutes(value);
  const selectValue = getMeetingReminderSelectValue(normalizedValue);

  const options = useMemo<MeetingReminderPresetOption[]>(() => {
    if (
      normalizedValue !== null &&
      !MEETING_REMINDER_PRESETS.some((opt) => opt.minutes === normalizedValue)
    ) {
      return [
        ...MEETING_REMINDER_PRESETS,
        {
          value: String(normalizedValue),
          label: formatReminderDurationLabel(normalizedValue),
          minutes: normalizedValue,
        },
      ].sort((a, b) => {
        if (a.minutes === null) return -1;
        if (b.minutes === null) return 1;
        return a.minutes - b.minutes;
      });
    }
    return [...MEETING_REMINDER_PRESETS];
  }, [normalizedValue]);

  const preview = useMemo(
    () =>
      getMeetingReminderPreviewState({
        startTime,
        reminderMinutes: normalizedValue,
        reminderSentAt,
        nowMs,
      }),
    [startTime, normalizedValue, reminderSentAt, nowMs],
  );

  const isEnabled = normalizedValue !== null;
  const Icon = isEnabled ? BellRing : Bell;
  const selectedLabel =
    options.find((opt) => opt.value === selectValue)?.label ?? "No Reminder";

  return (
    <div className={`grid gap-1.5 min-w-0 ${className}`.trim()}>
      <Label
        htmlFor={id}
        className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 leading-none"
      >
        <Icon
          className={`h-3.5 w-3.5 shrink-0 ${
            isEnabled ? "text-blue-600 dark:text-blue-400" : "text-slate-400"
          }`}
        />
        <span>Meeting Reminder</span>
      </Label>

      <Select
        value={selectValue}
        onValueChange={(nextVal) =>
          onChange(parseMeetingReminderSelectValue(nextVal))
        }
        disabled={disabled}
      >
        <SelectTrigger
          id={id}
          aria-label="Meeting Reminder"
          className="rounded-xl h-11 w-full min-w-0 border-slate-200 dark:border-slate-700"
        >
          <SelectValue placeholder="No Reminder">{selectedLabel}</SelectValue>
        </SelectTrigger>
        <SelectContent className="rounded-xl">
          {options.map((opt) => (
            <SelectItem key={opt.value} value={opt.value}>
              {opt.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {preview.formattedPreview && (
        <p className="flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 leading-snug">
          <Clock className="h-3.5 w-3.5 shrink-0 text-blue-500" />
          <span>Scheduled reminder: {preview.formattedPreview}</span>
        </p>
      )}

      {preview.formattedSentAt && !preview.warning && (
        <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 leading-snug">
          Reminder already sent: {preview.formattedSentAt}
        </p>
      )}

      {preview.warning && (
        <p
          role="status"
          className="flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-xs font-medium text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200 leading-snug"
        >
          <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          <span>{preview.warning}</span>
        </p>
      )}
    </div>
  );
};

export default MeetingReminderSelector;
