import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  installGlobalMocks,
  makeFakeJwt,
  resetBrowserEnvMocks,
  storageMap,
} from "../../../services/calling/__tests__/testMocks";

installGlobalMocks();

import { apiService } from "@/lib/api";
import {
  formatReminderDurationLabel,
  getMeetingReminderPreviewState,
  getMeetingReminderSelectValue,
  MEETING_REMINDER_PRESETS,
  MeetingReminderSelector,
  NO_REMINDER_SENTINEL,
  parseMeetingReminderSelectValue,
  PAST_REMINDER_WARNING_TEXT,
} from "@/components/meetings/MeetingReminderSelector";
import {
  buildMeetingEditReminderPatch,
  normalizeMeetingReminderMinutes,
} from "@/utils/meetingReminders";

interface RecordedHttpCall {
  url: string;
  method: string;
  rawBody?: string;
  parsedBody?: Record<string, unknown>;
}

function jsonResponse(data: unknown, status = 200): Response {
  const raw = JSON.stringify(data);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => "application/json" },
    text: async () => raw,
    json: async () => data,
  } as unknown as Response;
}

function installFetchRouter(
  handler: (
    url: string,
    init?: RequestInit,
    call?: RecordedHttpCall,
  ) => Promise<Response> | Response,
) {
  const calls: RecordedHttpCall[] = [];
  const prevFetch = globalThis.fetch;

  globalThis.fetch = (async (
    input: unknown,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = String(input);
    const method = (init?.method || "GET").toUpperCase();
    const rawBody = init?.body ? String(init.body) : undefined;
    let parsedBody: Record<string, unknown> | undefined;
    if (rawBody) {
      try {
        parsedBody = JSON.parse(rawBody) as Record<string, unknown>;
      } catch {
        parsedBody = undefined;
      }
    }
    const call: RecordedHttpCall = { url, method, rawBody, parsedBody };
    calls.push(call);
    return handler(url, init, call);
  }) as typeof fetch;

  return {
    calls,
    restore: () => {
      globalThis.fetch = prevFetch;
    },
  };
}

function seedAuthScope() {
  localStorage.setItem("token", makeFakeJwt(3600));
  localStorage.setItem("company_slug", "shekru-labs");
  localStorage.setItem("companyId", "101");
  localStorage.setItem("branchId", "12");
}

function resetTestEnv() {
  resetBrowserEnvMocks();
  storageMap.clear();
}

let passed = 0;
const failures: string[] = [];

async function runCase(name: string, fn: () => Promise<void> | void) {
  resetTestEnv();
  try {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (err) {
    failures.push(
      `${name}: ${err instanceof Error ? err.stack || err.message : String(err)}`,
    );
    console.error(`FAIL: ${name}`, err);
  }
}

async function main() {
  // ── 1. PRESETS, MAPPING & NON-PRESET LABELS ───────────────────────────────
  await runCase("MRUI-01: Presets map safely between non-empty sentinel and backend null/integer values", () => {
    assert.deepEqual(
      MEETING_REMINDER_PRESETS.map((p) => [p.label, p.value, p.minutes]),
      [
        ["No Reminder", NO_REMINDER_SENTINEL, null],
        ["15 minutes before", "15", 15],
        ["30 minutes before", "30", 30],
        ["1 hour before", "60", 60],
      ],
    );
    assert.equal(getMeetingReminderSelectValue(null), NO_REMINDER_SENTINEL);
    assert.equal(getMeetingReminderSelectValue(0), NO_REMINDER_SENTINEL);
    assert.equal(getMeetingReminderSelectValue(undefined), NO_REMINDER_SENTINEL);
    assert.equal(getMeetingReminderSelectValue(30), "30");
    assert.equal(getMeetingReminderSelectValue(45), "45");

    assert.equal(parseMeetingReminderSelectValue(NO_REMINDER_SENTINEL), null);
    assert.equal(parseMeetingReminderSelectValue(""), null);
    assert.equal(parseMeetingReminderSelectValue("0"), null);
    assert.equal(parseMeetingReminderSelectValue("15"), 15);
    assert.equal(parseMeetingReminderSelectValue("30"), 30);
    assert.equal(parseMeetingReminderSelectValue("60"), 60);
    assert.equal(parseMeetingReminderSelectValue("120"), 120);
    assert.equal(parseMeetingReminderSelectValue("10081"), null);
    assert.equal(parseMeetingReminderSelectValue("-5"), null);

    assert.equal(formatReminderDurationLabel(1), "1 minute before");
    assert.equal(formatReminderDurationLabel(15), "15 minutes before");
    assert.equal(formatReminderDurationLabel(45), "45 minutes before");
    assert.equal(formatReminderDurationLabel(60), "1 hour before");
    assert.equal(formatReminderDurationLabel(120), "2 hours before");
    assert.equal(formatReminderDurationLabel(1440), "1 day before");
    assert.equal(formatReminderDurationLabel(10080), "7 days before");
  });

  // ── 2. COMPONENT RENDERING ────────────────────────────────────────────────
  await runCase("MRUI-02: MeetingReminderSelector renders No Reminder, preset, non-preset, preview, sent state, and past warning accurately", () => {
    const nowMs = new Date("2026-12-30T17:50:00+05:30").getTime();

    const noneHtml = renderToStaticMarkup(
      React.createElement(MeetingReminderSelector, {
        value: null,
        onChange: () => {},
        startTime: "2026-12-30T18:00",
        nowMs,
      }),
    );
    assert.ok(noneHtml.includes("Meeting Reminder"));
    assert.ok(!noneHtml.includes("Scheduled reminder:"));
    assert.ok(!noneHtml.includes(PAST_REMINDER_WARNING_TEXT));

    const activeHtml = renderToStaticMarkup(
      React.createElement(MeetingReminderSelector, {
        value: 30,
        onChange: () => {},
        startTime: "2026-12-30T19:00",
        nowMs,
      }),
    );
    assert.ok(activeHtml.includes("Scheduled reminder: 30 Dec 2026, 06:30 PM IST"));
    assert.ok(!activeHtml.includes(PAST_REMINDER_WARNING_TEXT));

    // Past reminder for a future meeting displays informational warning
    const pastReminderHtml = renderToStaticMarkup(
      React.createElement(MeetingReminderSelector, {
        value: 30,
        onChange: () => {},
        startTime: "2026-12-30T18:00",
        nowMs,
      }),
    );
    assert.ok(pastReminderHtml.includes("Scheduled reminder: 30 Dec 2026, 05:30 PM IST"));
    assert.ok(pastReminderHtml.includes(PAST_REMINDER_WARNING_TEXT));

    // Already-dispatched reminder suppresses misleading pending-reminder warning
    const sentHtml = renderToStaticMarkup(
      React.createElement(MeetingReminderSelector, {
        value: 30,
        onChange: () => {},
        startTime: "2026-12-30T18:00",
        reminderSentAt: "2026-12-30T17:30:10+05:30",
        nowMs,
      }),
    );
    assert.ok(sentHtml.includes("Reminder already sent: 30 Dec 2026, 05:30 PM IST"));
    assert.ok(!sentHtml.includes(PAST_REMINDER_WARNING_TEXT));

    // Non-preset existing values display cleanly without silently resetting
    const nonPresetHtml = renderToStaticMarkup(
      React.createElement(MeetingReminderSelector, {
        value: 45,
        onChange: () => {},
        startTime: "2026-12-30T20:00",
        nowMs,
      }),
    );
    assert.ok(nonPresetHtml.includes("45 minutes before"));
    assert.ok(nonPresetHtml.includes("Scheduled reminder: 30 Dec 2026, 07:15 PM IST"));
  });

  // ── 3. PREVIEW BOUNDARY MATH ──────────────────────────────────────────────
  await runCase("MRUI-03: Reminder preview handles cross-midnight, cross-month, cross-year, invalid, and disabled inputs", () => {
    const baseNow = new Date("2026-12-01T10:00:00+05:30").getTime();

    assert.equal(
      getMeetingReminderPreviewState({
        startTime: "2026-12-30T00:15",
        reminderMinutes: 30,
        nowMs: baseNow,
      }).formattedPreview,
      "29 Dec 2026, 11:45 PM IST",
    );

    assert.equal(
      getMeetingReminderPreviewState({
        startTime: "2026-03-01T00:10",
        reminderMinutes: 30,
        nowMs: new Date("2026-02-01T10:00:00+05:30").getTime(),
      }).formattedPreview,
      "28 Feb 2026, 11:40 PM IST",
    );

    assert.equal(
      getMeetingReminderPreviewState({
        startTime: "2027-01-01T00:15",
        reminderMinutes: 30,
        nowMs: baseNow,
      }).formattedPreview,
      "31 Dec 2026, 11:45 PM IST",
    );

    // Invalid / incomplete / disabled values hide preview safely
    for (const badDate of ["", "not-a-date", null, undefined]) {
      const state = getMeetingReminderPreviewState({
        startTime: badDate,
        reminderMinutes: 30,
        nowMs: baseNow,
      });
      assert.equal(state.formattedPreview, null);
      assert.equal(state.isPast, false);
    }

    const disabledZero = getMeetingReminderPreviewState({
      startTime: "2026-12-30T18:00",
      reminderMinutes: 0,
      nowMs: baseNow,
    });
    assert.equal(disabledZero.formattedPreview, null);
    assert.equal(disabledZero.warning, null);

    // Already-past meeting start does not trigger future-meeting late reminder warning
    const pastMeeting = getMeetingReminderPreviewState({
      startTime: "2026-12-30T16:00",
      reminderMinutes: 30,
      nowMs: new Date("2026-12-30T18:00:00+05:30").getTime(),
    });
    assert.equal(pastMeeting.isPast, false);
    assert.equal(pastMeeting.warning, null);
  });

  // ── 4. CREATE & EDIT SERIALIZED HTTP PAYLOADS (CASES 1..9) ────────────────
  await runCase("MRUI-04: Company Create sends null or selected preset (15/30/60) and never sends reminder_sent_at", async () => {
    seedAuthScope();
    const router = installFetchRouter((_url, _init, call) =>
      jsonResponse({ id: 700, ...call?.parsedBody, reminder_sent_at: null }, 201),
    );

    try {
      const base = {
        title: "Weekly Team Meeting",
        description: "Weekly work review",
        start_time: "2026-12-30T18:00:00+05:30",
        end_time: "2026-12-30T19:00:00+05:30",
        meeting_url: "https://meet.example.com/weekly",
        type: "company",
        participant_ids: [5, 8, 12],
      };

      for (const value of [null, 15, 30, 60] as const) {
        await apiService.createMeeting({ ...base, reminder_minutes: value });
      }

      assert.equal(router.calls.length, 4);
      assert.equal("reminder_minutes" in (router.calls[0].parsedBody || {}), true);
      assert.equal(router.calls[0].parsedBody?.reminder_minutes, null);
      assert.equal(router.calls[1].parsedBody?.reminder_minutes, 15);
      assert.equal(router.calls[2].parsedBody?.reminder_minutes, 30);
      assert.equal(router.calls[3].parsedBody?.reminder_minutes, 60);
      for (const call of router.calls) {
        assert.equal("reminder_sent_at" in (call.parsedBody || {}), false);
      }
    } finally {
      router.restore();
    }
  });

  await runCase("MRUI-05: Company Edit PUT payloads match Cases 1..9 via buildMeetingEditReminderPatch + mocked HTTP", async () => {
    seedAuthScope();
    const router = installFetchRouter((_url, _init, call) =>
      jsonResponse({ id: 42, ...call?.parsedBody, reminder_sent_at: null }, 200),
    );

    try {
      // Case 1: 30 -> 30 (omit)
      await apiService.updateMeeting(42, {
        title: "Same Reminder",
        ...buildMeetingEditReminderPatch({ initialReminderMinutes: 30, nextReminderMinutes: 30 }),
      });
      assert.equal("reminder_minutes" in (router.calls[0].parsedBody || {}), false);

      // Case 2: 30 -> 15
      await apiService.updateMeeting(42, {
        title: "Change 30 to 15",
        ...buildMeetingEditReminderPatch({ initialReminderMinutes: 30, nextReminderMinutes: 15 }),
      });
      assert.equal(router.calls[1].parsedBody?.reminder_minutes, 15);

      // Case 3: 30 -> null (No Reminder)
      await apiService.updateMeeting(42, {
        title: "Disable Reminder",
        ...buildMeetingEditReminderPatch({ initialReminderMinutes: 30, nextReminderMinutes: null }),
      });
      assert.equal("reminder_minutes" in (router.calls[2].parsedBody || {}), true);
      assert.equal(router.calls[2].parsedBody?.reminder_minutes, null);

      // Case 4: null -> 60
      await apiService.updateMeeting(42, {
        title: "Enable 60",
        ...buildMeetingEditReminderPatch({ initialReminderMinutes: null, nextReminderMinutes: 60 }),
      });
      assert.equal(router.calls[3].parsedBody?.reminder_minutes, 60);

      // Case 5: 30 -> 15 -> 30 (net unchanged -> omit)
      let current: number | null = 30;
      current = 15;
      current = 30;
      await apiService.updateMeeting(42, {
        title: "Restored 30",
        ...buildMeetingEditReminderPatch({ initialReminderMinutes: 30, nextReminderMinutes: current }),
      });
      assert.equal("reminder_minutes" in (router.calls[4].parsedBody || {}), false);

      // Case 6 & 7: title / start_time only (omit)
      await apiService.updateMeeting(42, {
        title: "Title Only",
        start_time: "2026-12-30T20:00:00+05:30",
      });
      assert.equal("reminder_minutes" in (router.calls[5].parsedBody || {}), false);

      // Case 8: non-preset 45 preserved on description-only edit (omit)
      const nonPresetOrig = normalizeMeetingReminderMinutes(45);
      await apiService.updateMeeting(42, {
        description: "Updated agenda only",
        ...buildMeetingEditReminderPatch({
          initialReminderMinutes: nonPresetOrig,
          nextReminderMinutes: nonPresetOrig,
        }),
      });
      assert.equal("reminder_minutes" in (router.calls[6].parsedBody || {}), false);

      // Case 9: legacy missing reminder_minutes (undefined) untouched -> omit
      const legacyOriginal: number | null | undefined = undefined;
      const legacyTouched = false;
      const legacyPayload: Record<string, unknown> = { title: "Legacy Edit" };
      if (legacyOriginal !== undefined) {
        Object.assign(
          legacyPayload,
          buildMeetingEditReminderPatch({
            initialReminderMinutes: legacyOriginal,
            nextReminderMinutes: null,
          }),
        );
      } else if (legacyTouched) {
        legacyPayload.reminder_minutes = null;
      }
      await apiService.updateMeeting(42, legacyPayload);
      assert.equal("reminder_minutes" in (router.calls[7].parsedBody || {}), false);

      for (const call of router.calls) {
        assert.equal("reminder_sent_at" in (call.parsedBody || {}), false);
      }
    } finally {
      router.restore();
    }
  });

  // ── 5. SCOPE & ISOLATION GUARDS ───────────────────────────────────────────
  await runCase("MRUI-06: Selector is restricted to Company meetings in MeetingsPage and absent from ProjectManagement", () => {
    const meetingsPageSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/pages/meetings/MeetingsPage.tsx"),
      "utf8",
    );
    const projectMgmtSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/pages/projects/ProjectManagement.tsx"),
      "utf8",
    );
    const selectorSrc = fs.readFileSync(
      path.resolve(
        process.cwd(),
        "src/components/meetings/MeetingReminderSelector.tsx",
      ),
      "utf8",
    );

    assert.ok(
      meetingsPageSrc.includes("formData.type !== 'project'"),
      "MeetingsPage must restrict MeetingReminderSelector to non-project meetings",
    );
    assert.ok(
      meetingsPageSrc.includes("MeetingReminderSelector"),
      "MeetingsPage must render reusable MeetingReminderSelector",
    );
    assert.ok(
      meetingsPageSrc.includes("setOriginalReminderMinutes(undefined)"),
      "resetForm must clear originalReminderMinutes to prevent leakage across modals",
    );
    assert.ok(
      meetingsPageSrc.includes("setReminderTouched(false)"),
      "resetForm and openEditDialog must reset reminderTouched",
    );
    assert.ok(
      !projectMgmtSrc.includes("MeetingReminderSelector"),
      "Phase 6B.6B must NOT wire MeetingReminderSelector into ProjectManagement",
    );
    assert.ok(
      !selectorSrc.includes("setInterval") &&
        !selectorSrc.includes("setTimeout"),
      "MeetingReminderSelector must not introduce frontend reminder scheduling timers",
    );
  });

  console.log(
    `\nCompany Meeting Reminder UI Phase 6B.6B Suite: ${passed} passed, ${failures.length} failed`,
  );
  if (failures.length > 0) {
    process.exitCode = 1;
  }
}

void main();
