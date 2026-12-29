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
import { normalizeMeetingReminderMinutes } from "@/utils/meetingReminders";
import {
  getMeetingReminderOptions,
  getMeetingReminderPreviewState,
  getMeetingReminderSelectValue,
  parseMeetingReminderSelectValue,
} from "@/utils/meetingReminderUI";

export interface MeetingReminderSelectorProps {
  id?: string;
  value: number | null;
  originalValue?: number | null;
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
  originalValue,
  onChange,
  startTime,
  reminderSentAt,
  nowMs,
  disabled = false,
  className = "",
}) => {
  const normalizedValue = normalizeMeetingReminderMinutes(value);
  const selectValue = getMeetingReminderSelectValue(normalizedValue);

  const options = useMemo(
    () => getMeetingReminderOptions({ value: normalizedValue, originalValue }),
    [normalizedValue, originalValue],
  );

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
