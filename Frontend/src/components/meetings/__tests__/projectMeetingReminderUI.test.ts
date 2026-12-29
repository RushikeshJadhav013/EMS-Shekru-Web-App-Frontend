import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  installGlobalMocks,
  makeFakeJwt,
  resetBrowserEnvMocks,
  storageMap,
} from "../../../services/calling/__tests__/testMocks";

installGlobalMocks();

import { apiService } from "@/lib/api";
import {
  buildMeetingEditReminderPatch,
  normalizeMeetingReminderMinutes,
  normalizeMeetingReminderSentAt,
} from "@/utils/meetingReminders";
import {
  formatReminderDurationLabel,
  getMeetingReminderOptions,
  getMeetingReminderPreviewState,
  NO_REMINDER_SENTINEL,
  PAST_REMINDER_WARNING_TEXT,
} from "@/utils/meetingReminderUI";

interface RecordedHttpCall {
  url: string;
  method: string;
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
    const call: RecordedHttpCall = { url, method, parsedBody };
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
  await runCase("PMR-01: Project Create serializes null/0->null/15/30/60, preserves participants & project_id context when MeetingOut omits project_id", async () => {
    seedAuthScope();
    const router = installFetchRouter((_url, _init, call) => {
      const { project_id: _omit, ...backendMeetingOut } = call?.parsedBody || {};
      void _omit;
      return jsonResponse(
        {
          id: 901,
          ...backendMeetingOut,
          reminder_sent_at: null,
        },
        201,
      );
    });

    try {
      const base = {
        title: "Sprint Kickoff",
        description: "Phase 6B.6C",
        start_time: "2026-12-30T18:00:00+05:30",
        end_time: "2026-12-30T19:00:00+05:30",
        meeting_url: "https://meet.example.com/sprint",
      };

      // Omitted reminder, empty participant_ids (backend includes all project members)
      const createdOmitted = await apiService.createProjectMeeting(77, {
        ...base,
        participant_ids: [],
      });
      assert.equal("reminder_minutes" in (router.calls[0].parsedBody || {}), false);
      assert.deepEqual(router.calls[0].parsedBody?.participant_ids, []);
      assert.equal(createdOmitted.project_id, 77);
      assert.equal(createdOmitted.type, "project");

      // Explicit null, 0->null, 15, 30, 60 with explicit participants
      for (const value of [null, 0, 15, 30, 60] as const) {
        const res = await apiService.createProjectMeeting(77, {
          ...base,
          participant_ids: [8, 12],
          reminder_minutes: value,
        });
        assert.equal(res.project_id, 77);
        assert.equal(res.type, "project");
        assert.equal(res.reminder_sent_at, null);
      }

      assert.equal(router.calls[1].parsedBody?.reminder_minutes, null);
      assert.equal(router.calls[2].parsedBody?.reminder_minutes, null);
      assert.equal(router.calls[3].parsedBody?.reminder_minutes, 15);
      assert.equal(router.calls[4].parsedBody?.reminder_minutes, 30);
      assert.equal(router.calls[5].parsedBody?.reminder_minutes, 60);
      assert.deepEqual(router.calls[3].parsedBody?.participant_ids, [8, 12]);

      for (const call of router.calls) {
        assert.equal("reminder_sent_at" in (call.parsedBody || {}), false);
      }
    } finally {
      router.restore();
    }
  });

  await runCase("PMR-02: Project Edit PUT omits unchanged/restored/legacy reminders, handles disable/enable/reschedule & non-preset restoration", async () => {
    seedAuthScope();
    let serverReminder: number | null = 30;
    let serverSentAt: string | null = "2026-12-30T17:30:10+05:30";
    let serverStart = "2026-12-30T18:00:00+05:30";

    const router = installFetchRouter((_url, _init, call) => {
      const body = call?.parsedBody || {};
      if (Object.prototype.hasOwnProperty.call(body, "reminder_minutes")) {
        serverReminder = (body.reminder_minutes as number | null) ?? null;
        serverSentAt = null;
      }
      if (
        Object.prototype.hasOwnProperty.call(body, "start_time") &&
        body.start_time !== serverStart
      ) {
        serverStart = String(body.start_time);
        serverSentAt = null;
      }
      return jsonResponse({
        id: 901,
        title: (body.title as string) || "Sprint Kickoff",
        start_time: serverStart,
        end_time: "2026-12-30T19:00:00+05:30",
        reminder_minutes: serverReminder,
        reminder_sent_at: serverSentAt,
      });
    });

    try {
      // Unchanged reminder omitted -> keeps 30 & sent_at
      const unchanged = await apiService.updateProjectMeeting(77, 901, {
        title: "Sprint Kickoff Renamed",
        ...buildMeetingEditReminderPatch({
          initialReminderMinutes: 30,
          nextReminderMinutes: 30,
        }),
      });
      assert.equal("reminder_minutes" in (router.calls[0].parsedBody || {}), false);
      assert.equal(unchanged.project_id, 77);
      assert.equal(unchanged.reminder_minutes, 30);
      assert.equal(unchanged.reminder_sent_at, "2026-12-30T17:30:10+05:30");

      // Reschedule without reminder change omits reminder_minutes & backend resets reminder_sent_at
      const resched = await apiService.updateProjectMeeting(77, 901, {
        start_time: "2026-12-30T20:00:00+05:30",
        ...buildMeetingEditReminderPatch({
          initialReminderMinutes: 30,
          nextReminderMinutes: 30,
        }),
      });
      assert.equal("reminder_minutes" in (router.calls[1].parsedBody || {}), false);
      assert.equal(resched.reminder_minutes, 30);
      assert.equal(resched.reminder_sent_at, null);

      // Change 30 -> 15
      const changed = await apiService.updateProjectMeeting(77, 901, {
        ...buildMeetingEditReminderPatch({
          initialReminderMinutes: 30,
          nextReminderMinutes: 15,
        }),
      });
      assert.equal(router.calls[2].parsedBody?.reminder_minutes, 15);
      assert.equal(changed.reminder_minutes, 15);

      // Disable 15 -> null
      const disabled = await apiService.updateProjectMeeting(77, 901, {
        ...buildMeetingEditReminderPatch({
          initialReminderMinutes: 15,
          nextReminderMinutes: null,
        }),
      });
      assert.equal("reminder_minutes" in (router.calls[3].parsedBody || {}), true);
      assert.equal(router.calls[3].parsedBody?.reminder_minutes, null);
      assert.equal(disabled.reminder_minutes, null);

      // Enable null -> 60
      const enabled = await apiService.updateProjectMeeting(77, 901, {
        ...buildMeetingEditReminderPatch({
          initialReminderMinutes: null,
          nextReminderMinutes: 60,
        }),
      });
      assert.equal(router.calls[4].parsedBody?.reminder_minutes, 60);
      assert.equal(enabled.reminder_minutes, 60);

      // Non-preset 45 retained during edit and omitted when restored
      const optionsWhileChanged = getMeetingReminderOptions({
        value: 15,
        originalValue: 45,
      });
      assert.ok(
        optionsWhileChanged.some(
          (o) => o.value === "45" && o.label === "45 minutes before",
        ),
      );
      assert.ok(
        optionsWhileChanged.some((o) => o.value === NO_REMINDER_SENTINEL),
      );
      assert.deepEqual(
        buildMeetingEditReminderPatch({
          initialReminderMinutes: 45,
          nextReminderMinutes: 45,
        }),
        {},
      );
    } finally {
      router.restore();
    }
  });

  await runCase("PMR-03: Rejects invalid/negative/fractional/out-of-range reminders and malformed participants before HTTP on Project endpoints", async () => {
    seedAuthScope();
    const router = installFetchRouter(() => jsonResponse({ id: 902 }, 201));

    try {
      const base = {
        title: "Validation Test",
        start_time: "2026-12-30T18:00:00+05:30",
        end_time: "2026-12-30T19:00:00+05:30",
        meeting_url: "https://meet.example.com/v",
      };

      for (const bad of [-1, 10081, 12.5, NaN, Infinity, true, "30"] as unknown[]) {
        await assert.rejects(
          () =>
            apiService.createProjectMeeting(77, {
              ...base,
              reminder_minutes: bad as number,
            }),
          /Invalid reminder_minutes/,
        );
      }

      for (const badIds of [["bad"], [0], [-5], [1.5]] as unknown[]) {
        await assert.rejects(
          () =>
            apiService.createProjectMeeting(77, {
              ...base,
              participant_ids: badIds as number[],
            }),
          /Invalid participant_ids/,
        );
      }

      assert.equal(router.calls.length, 0);

      // Boundary max 10080 succeeds
      await apiService.createProjectMeeting(77, {
        ...base,
        reminder_minutes: 10080,
      });
      assert.equal(router.calls.length, 1);
      assert.equal(router.calls[0].parsedBody?.reminder_minutes, 10080);
    } finally {
      router.restore();
    }
  });

  await runCase("PMR-04: Project IST previews, boundary rollovers, past warning, sent status, and multi-project isolation", async () => {
    const nowMs = new Date("2026-12-30T17:50:00+05:30").getTime();

    assert.equal(
      getMeetingReminderPreviewState({
        startTime: "2026-12-30T18:00:00+05:30",
        reminderMinutes: 30,
        nowMs,
      }).warning,
      PAST_REMINDER_WARNING_TEXT,
    );

    assert.equal(
      getMeetingReminderPreviewState({
        startTime: "2026-12-30T18:00:00+05:30",
        reminderMinutes: 30,
        reminderSentAt: "2026-12-30T17:30:05+05:30",
        nowMs,
      }).warning,
      null,
    );

    assert.equal(
      getMeetingReminderPreviewState({
        startTime: "2027-01-01T00:15:00+05:30",
        reminderMinutes: 30,
        nowMs,
      }).formattedPreview,
      "31 Dec 2026, 11:45 PM IST",
    );

    assert.equal(normalizeMeetingReminderMinutes(0), null);
    assert.equal(
      normalizeMeetingReminderSentAt("2026-12-30T17:30:05+05:30"),
      "2026-12-30T17:30:05+05:30",
    );
    assert.equal(formatReminderDurationLabel(120), "2 hours before");

    // Multi-project context isolation when MeetingOut omits project_id
    seedAuthScope();
    const router = installFetchRouter((url) => {
      if (url.includes("/projects/77/meetings/")) {
        return jsonResponse([{ id: 1, title: "Alpha Sync", reminder_minutes: 30, reminder_sent_at: null }]);
      }
      if (url.includes("/projects/88/meetings/")) {
        return jsonResponse([{ id: 2, title: "Beta Sync", reminder_minutes: 0, reminder_sent_at: null }]);
      }
      return jsonResponse([]);
    });

    try {
      const projA = await apiService.getProjectMeetings(77);
      const projB = await apiService.getProjectMeetings(88);
      assert.equal(projA[0].project_id, 77);
      assert.equal(projA[0].reminder_minutes, 30);
      assert.equal(projB[0].project_id, 88);
      assert.equal(projB[0].reminder_minutes, null);
    } finally {
      router.restore();
    }
  });

  await runCase("PMR-05: Failed Project API calls do not retry without reminder_minutes and UI wires details cleanly", async () => {
    seedAuthScope();
    const router = installFetchRouter(() =>
      jsonResponse({ detail: "Temporary backend error" }, 500),
    );
    try {
      await assert.rejects(() =>
        apiService.createProjectMeeting(77, {
          title: "Retry Check",
          start_time: "2026-12-30T18:00:00+05:30",
          end_time: "2026-12-30T19:00:00+05:30",
          meeting_url: "https://meet.example.com/r",
          reminder_minutes: 30,
        }),
      );
      assert.equal(router.calls.length, 1);
    } finally {
      router.restore();
    }

    const meetingsPageSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/pages/meetings/MeetingsPage.tsx"),
      "utf8",
    );
    const projectMgmtSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/pages/projects/ProjectManagement.tsx"),
      "utf8",
    );
    assert.ok(
      meetingsPageSrc.includes("Reminder sent:"),
      "MeetingsPage details dialog must display reminder_sent_at when returned by backend",
    );
    assert.ok(
      projectMgmtSrc.includes("normalizeMeetingReminderMinutes") &&
        projectMgmtSrc.includes("formatReminderDurationLabel"),
      "ProjectManagement meetings section must display normalized reminder info",
    );
  });

  console.log(
    `\nProject Meeting Reminder UI Phase 6B.6C Suite: ${passed} passed, ${failures.length} failed`,
  );
  if (failures.length > 0) {
    process.exitCode = 1;
  }
}

void main();
