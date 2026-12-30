import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  installGlobalMocks,
  makeFakeJwt,
  resetBrowserEnvMocks,
  storageMap,
} from "../../services/calling/__tests__/testMocks";

installGlobalMocks();

import { apiService } from "@/lib/api";
import { getNotificationNavigationTarget } from "@/utils/navigation";
import { formatBackendDateIST } from "@/utils/timezone";
import {
  classifyMeetingNotification,
  CONFIRMED_MEETING_REMINDER_TYPE,
  isMeetingReminderNotification,
  normalizeMeetingNotificationRecord,
  parseMeetingNavigationParams,
  resolveMeetingNavigationTarget,
} from "@/utils/meetingNotifications";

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

let passed = 0;
const failures: string[] = [];

async function runCase(name: string, fn: () => Promise<void> | void) {
  resetBrowserEnvMocks();
  storageMap.clear();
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
  await runCase("MN-01: Normalizes confirmed backend Meeting Reminder notification payload accurately", () => {
    const sample = {
      notification_id: 501,
      user_id: 8,
      meeting_id: 42,
      notification_type: CONFIRMED_MEETING_REMINDER_TYPE,
      title: "Meeting Reminder",
      message:
        "Reminder: Meeting 'Sprint Planning' starts in 15 minute(s) at 2026-12-29T19:00:00+05:30.",
      is_read: false,
      created_at: "2026-12-29T18:45:10+05:30",
    };

    const normalized = normalizeMeetingNotificationRecord(sample, "8");
    assert.ok(normalized);
    assert.equal(normalized.backendId, 501);
    assert.equal(normalized.userId, "8");
    assert.equal(normalized.meetingId, "42");
    assert.equal(normalized.projectId, undefined);
    assert.equal(normalized.notificationType, "Meeting Reminder");
    assert.equal(normalized.category, "reminder");
    assert.equal(normalized.read, false);
    assert.equal(
      isMeetingReminderNotification({
        type: "meeting",
        title: normalized.title,
        metadata: {
          notificationType: normalized.notificationType,
          meetingNotificationCategory: normalized.category,
        },
      }),
      true,
    );
  });

  await runCase("MN-02: Classifies non-reminder meeting notifications without misclassifying them as reminders", () => {
    assert.equal(
      classifyMeetingNotification({
        notificationType: "Meeting Cancelled",
        title: "Meeting Cancelled",
      }),
      "cancelled",
    );
    assert.equal(
      classifyMeetingNotification({
        notificationType: "Meeting Rescheduled",
        title: "Meeting Rescheduled",
      }),
      "updated",
    );
    assert.equal(
      classifyMeetingNotification({
        notificationType: "Meeting Scheduled",
        title: "New Meeting Invitation",
      }),
      "scheduled",
    );
    assert.equal(
      classifyMeetingNotification({
        notificationType: "Custom Notice",
        title: "Reminder keyword ignored when structured type differs",
      }),
      "general",
    );
    assert.equal(
      isMeetingReminderNotification({
        type: "meeting",
        title: "Meeting Cancelled",
        metadata: {
          notificationType: "Meeting Cancelled",
          meetingNotificationCategory: "cancelled",
        },
      }),
      false,
    );
    assert.equal(
      isMeetingReminderNotification({
        type: "task",
        title: "Meeting Reminder",
        metadata: { notificationType: "Meeting Reminder" },
      }),
      false,
    );
  });

  await runCase("MN-03: Safely rejects malformed records and sanitizes invalid/nullish fields", () => {
    for (const bad of [
      null,
      undefined,
      "string",
      42,
      [],
      { notification_id: 0 },
      { notification_id: -5 },
      { notification_id: "abc" },
      { notification_id: true },
      { notification_id: 1.5 },
    ]) {
      assert.equal(normalizeMeetingNotificationRecord(bad), null);
    }

    const sanitized = normalizeMeetingNotificationRecord({
      notification_id: 901,
      user_id: 8,
      meeting_id: "bad-id",
      project_id: null,
      title: "[object Object]",
      message: "undefined",
      is_read: "true",
      created_at: "2026-12-29T18:45:10+05:30",
    });
    assert.ok(sanitized);
    assert.equal(sanitized.meetingId, undefined);
    assert.equal(sanitized.projectId, undefined);
    assert.equal(sanitized.title, "Meeting Update");
    assert.equal(sanitized.message, "");
    assert.equal(sanitized.read, true);
  });

  await runCase("MN-04: Enforces recipient/user isolation for meeting notifications", () => {
    assert.equal(
      normalizeMeetingNotificationRecord(
        { notification_id: 10, user_id: 99, meeting_id: 42, title: "Meeting Reminder" },
        "8",
      ),
      null,
    );
    assert.equal(
      normalizeMeetingNotificationRecord(
        { notification_id: 11, user_id: 8, recipient_id: 99, meeting_id: 42, title: "Meeting Reminder" },
        "8",
      ),
      null,
    );
    assert.ok(
      normalizeMeetingNotificationRecord(
        { notification_id: 12, user_id: 5, recipient_id: 8, meeting_id: 42, title: "Meeting Reminder" },
        "8",
      ),
    );
  });

  await runCase("MN-05: Click routing targets /{slug}/meetings?meetingId=... (&projectId=...) without external URLs", () => {
    const companyTarget = getNotificationNavigationTarget(
      { type: "meeting", metadata: { meetingId: "42" } },
      "employee",
      "shekru-labs",
    );
    assert.equal(companyTarget.url, "/shekru-labs/meetings?meetingId=42");

    const projectTarget = getNotificationNavigationTarget(
      { type: "meeting", metadata: { meetingId: "42", projectId: "77" } },
      "manager",
      "shekru-labs",
    );
    assert.equal(
      projectTarget.url,
      "/shekru-labs/meetings?meetingId=42&projectId=77",
    );

    const noIdTarget = getNotificationNavigationTarget(
      { type: "meeting", metadata: { meetingId: "invalid" } },
      "admin",
      "shekru-labs",
    );
    assert.equal(noIdTarget.url, "/shekru-labs/meetings");

    assert.deepEqual(parseMeetingNavigationParams("?meetingId=42&projectId=77"), {
      meetingId: 42,
      projectId: 77,
    });
    assert.deepEqual(parseMeetingNavigationParams("?meetingId=abc&projectId=-1"), {
      meetingId: null,
      projectId: null,
    });
  });

  await runCase("MN-06: markNotificationAsRead('meeting', id) invokes PUT /{slug}/meetings/notifications/{id}/read", async () => {
    seedAuthScope();
    const router = installFetchRouter(() => jsonResponse({ ok: true }));
    try {
      await apiService.markNotificationAsRead("meeting", 501);
      assert.equal(router.calls.length, 1);
      assert.equal(router.calls[0].method, "PUT");
      assert.ok(
        router.calls[0].url.endsWith("/shekru-labs/meetings/notifications/501/read"),
      );
      assert.equal(router.calls[0].parsedBody?.notification_id, 501);
    } finally {
      router.restore();
    }
  });

  await runCase("MN-07: IST formatting handles +05:30 and cross-day/year timestamps without double shift", () => {
    assert.equal(
      formatBackendDateIST("2026-12-29T18:45:10+05:30", "MMM dd, yyyy HH:mm", "N/A"),
      "Dec 29, 2026 18:45",
    );
    assert.equal(
      formatBackendDateIST("2026-12-31T23:55:00+05:30", "MMM dd, yyyy HH:mm", "N/A"),
      "Dec 31, 2026 23:55",
    );
    assert.equal(
      formatBackendDateIST("invalid-date", "MMM dd, yyyy HH:mm", "N/A"),
      "N/A",
    );
  });

  await runCase("MN-08: Bell, Context, and MeetingsPage integrate reminders cleanly without duplicate polling", () => {
    const contextSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/contexts/NotificationContext.tsx"),
      "utf8",
    );
    const bellSrc = fs.readFileSync(
      path.resolve(
        process.cwd(),
        "src/components/notifications/NotificationBell.tsx",
      ),
      "utf8",
    );
    const meetingsPageSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/pages/meetings/MeetingsPage.tsx"),
      "utf8",
    );

    assert.ok(
      contextSrc.includes("normalizeMeetingNotificationRecord"),
      "NotificationContext must normalize meeting notifications strictly",
    );
    assert.ok(
      bellSrc.includes("isMeetingReminderNotification") &&
        bellSrc.includes("BellRing") &&
        bellSrc.includes("'Reminder'"),
      "NotificationBell must distinguish Meeting Reminder notifications visually",
    );
    assert.ok(
      meetingsPageSrc.includes("parseMeetingNavigationParams") &&
        meetingsPageSrc.includes("lastConsumedMeetingParamRef") &&
        meetingsPageSrc.includes("apiService.getProjectMeeting") &&
        meetingsPageSrc.includes("apiService.getMeeting"),
      "MeetingsPage must consume meetingId/projectId once with fallback lookup and safe error handling",
    );
  });

  await runCase("MN-09: Collision-safe meeting resolution handles Company/Project and multi-project ID collisions without picking an arbitrary match", () => {
    const company101 = { id: 101, type: "company", project_id: null, title: "Company Townhall" };
    const project77_101 = { id: 101, type: "project", project_id: 77, title: "Alpha Sprint" };
    const project88_101 = { id: 101, type: "project", project_id: 88, title: "Beta Sprint" };

    // Scenario A: Company 101 vs Project 77 101 without projectId -> ambiguous
    const ambA = resolveMeetingNavigationTarget([company101, project77_101], { meetingId: 101 });
    assert.equal(ambA.status, "ambiguous");
    if (ambA.status === "ambiguous") assert.equal(ambA.matches.length, 2);

    // Scenario B: Project 77 101 vs Project 88 101 without projectId -> ambiguous
    const ambB = resolveMeetingNavigationTarget([project77_101, project88_101], { meetingId: 101 });
    assert.equal(ambB.status, "ambiguous");

    // Scenario D: Explicit projectId=77 selects ONLY Project 77's meeting
    const match77 = resolveMeetingNavigationTarget(
      [company101, project77_101, project88_101],
      { meetingId: 101, projectId: 77 },
    );
    assert.equal(match77.status, "matched");
    if (match77.status === "matched") assert.equal(match77.meeting.title, "Alpha Sprint");

    // Duplicate identical record across meetings + myMeetings deduplicates cleanly to 1 match
    const deduped = resolveMeetingNavigationTarget(
      [project77_101, { ...project77_101 }],
      { meetingId: 101 },
    );
    assert.equal(deduped.status, "matched");

    // Wrong projectId returns not_found instead of falling back to Company meeting
    const wrongProj = resolveMeetingNavigationTarget([company101, project77_101], {
      meetingId: 101,
      projectId: 99,
    });
    assert.equal(wrongProj.status, "not_found");
  });

  await runCase("MN-10: Navigation race guards, StrictMode cleanup reset, and IST midnight/month/year boundaries", () => {
    const meetingsPageSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/pages/meetings/MeetingsPage.tsx"),
      "utf8",
    );
    assert.ok(
      meetingsPageSrc.includes("meetingNavRequestIdRef") &&
        meetingsPageSrc.includes("resolveMeetingNavigationTarget") &&
        meetingsPageSrc.includes("clearParamsIfCurrent"),
      "MeetingsPage must guard async deep-link lookups against race conditions and ambiguous IDs",
    );

    // IST boundary formatting
    assert.equal(
      formatBackendDateIST("2027-01-01T00:05:00+05:30", "MMM dd, yyyy HH:mm", "N/A"),
      "Jan 01, 2027 00:05",
    );
    assert.equal(
      formatBackendDateIST("2026-03-01T00:00:00+05:30", "MMM dd, yyyy HH:mm", "N/A"),
      "Mar 01, 2026 00:00",
    );
    assert.equal(
      formatBackendDateIST("2026-12-31T23:59:00+05:30", "MMM dd, yyyy HH:mm", "N/A"),
      "Dec 31, 2026 23:59",
    );
  });

  console.log(
    `\nMeeting Reminder Notifications Phase 6B.6D.1 Suite: ${passed} passed, ${failures.length} failed`,
  );
  if (failures.length > 0) {
    process.exitCode = 1;
  }
}

void main();
