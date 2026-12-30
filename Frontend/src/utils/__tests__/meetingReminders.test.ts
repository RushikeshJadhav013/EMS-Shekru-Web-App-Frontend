import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  installGlobalMocks,
  makeFakeJwt,
  resetBrowserEnvMocks,
  storageMap,
} from '../../services/calling/__tests__/testMocks';

installGlobalMocks();

import { apiService } from '@/lib/api';
import { formatInstantInIST } from '@/utils/istCalendar';
import {
  buildMeetingEditReminderPatch,
  buildMeetingWritePayload,
  calculateScheduledReminderInstant,
  isActiveMeetingReminderMinutes,
  MAX_MEETING_REMINDER_MINUTES,
  MIN_ACTIVE_MEETING_REMINDER_MINUTES,
  MIN_MEETING_REMINDER_MINUTES,
  normalizeMeetingListResponse,
  normalizeMeetingReminderMinutes,
  normalizeMeetingReminderSentAt,
  normalizeMeetingResponseRecord,
  normalizeSingleMeetingResponse,
  parseMeetingReminderFormInput,
  validateAndNormalizeParticipantIds,
  validateMeetingReminderMinutes,
} from '@/utils/meetingReminders';

interface RecordedHttpCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  rawBody?: string;
  parsedBody?: Record<string, unknown>;
}

function jsonResponse(data: unknown, status = 200): Response {
  const raw = JSON.stringify(data);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => 'application/json' },
    text: async () => raw,
    json: async () => data,
  } as unknown as Response;
}

function installFetchRouter(
  handler: (url: string, init?: RequestInit, call?: RecordedHttpCall) => Promise<Response> | Response,
) {
  const calls: RecordedHttpCall[] = [];
  const prevFetch = globalThis.fetch;

  globalThis.fetch = (async (input: unknown, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const method = (init?.method || 'GET').toUpperCase();
    const headers = (init?.headers as Record<string, string>) || {};
    const rawBody = init?.body ? String(init.body) : undefined;
    let parsedBody: Record<string, unknown> | undefined;
    if (rawBody) {
      try {
        parsedBody = JSON.parse(rawBody) as Record<string, unknown>;
      } catch {
        parsedBody = undefined;
      }
    }
    const call: RecordedHttpCall = { url, method, headers, rawBody, parsedBody };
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

function seedAuthScope(opts: {
  companySlug?: string;
  companyId?: string;
  branchId?: string;
} = {}) {
  localStorage.setItem('token', makeFakeJwt(3600));
  localStorage.setItem('company_slug', opts.companySlug ?? 'shekru-labs');
  localStorage.setItem('companyId', opts.companyId ?? '101');
  localStorage.setItem('branchId', opts.branchId ?? '12');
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
    failures.push(`${name}: ${err instanceof Error ? err.stack || err.message : String(err)}`);
    console.error(`FAIL: ${name}`, err);
  }
}

async function main() {
  // ── 1. VALIDATION & TYPE SEMANTICS ────────────────────────────────────────
  await runCase('MR-01: validateMeetingReminderMinutes accepts 0..10080, null, and undefined cleanly', () => {
    assert.deepEqual(validateMeetingReminderMinutes(undefined), { provided: false, valid: true });
    assert.deepEqual(validateMeetingReminderMinutes(null), { provided: true, valid: true, value: null });
    for (const validVal of [MIN_MEETING_REMINDER_MINUTES, 1, 15, 30, 60, 90, 120, 1440, MAX_MEETING_REMINDER_MINUTES]) {
      const check = validateMeetingReminderMinutes(validVal);
      assert.equal(check.provided, true);
      assert.equal(check.valid, true);
      assert.equal(check.value, validVal);
    }
  });

  await runCase('MR-02: validateMeetingReminderMinutes rejects negative, >10080, NaN, Infinity, floats, booleans, arrays, objects, and malformed strings', () => {
    const invalidInputs: unknown[] = [
      -1,
      -30,
      10081,
      99999,
      15.5,
      0.5,
      NaN,
      Infinity,
      -Infinity,
      true,
      false,
      [],
      {},
      '',
      '30',
      'abc',
    ];
    for (const bad of invalidInputs) {
      const check = validateMeetingReminderMinutes(bad);
      assert.equal(check.valid, false, `Expected invalid for ${JSON.stringify(bad)}`);
    }

    // Form boundary helper explicitly handles strings safely without coercing "" -> 0
    assert.deepEqual(parseMeetingReminderFormInput(''), { valid: true, value: undefined });
    assert.deepEqual(parseMeetingReminderFormInput('0'), { valid: true, value: 0 });
    assert.deepEqual(parseMeetingReminderFormInput('30'), { valid: true, value: 30 });
    assert.deepEqual(parseMeetingReminderFormInput(null), { valid: true, value: null });
    assert.equal(parseMeetingReminderFormInput('-5').valid, false);
    assert.equal(parseMeetingReminderFormInput('15.5').valid, false);
    assert.equal(parseMeetingReminderFormInput('false').valid, false);
  });

  await runCase('MR-03: buildMeetingWritePayload strips read-only reminder_sent_at/reminderSentAt and omits undefined reminder_minutes', () => {
    const omitted = buildMeetingWritePayload({
      title: 'Sync',
      start_time: '2026-12-29T18:00:00+05:30',
      end_time: '2026-12-29T18:30:00+05:30',
      meeting_url: 'https://meet.example.com/1',
      reminder_minutes: undefined,
      reminder_sent_at: '2026-12-29T17:30:00+05:30',
      reminderSentAt: '2026-12-29T17:30:00+05:30',
      reminderMinutes: 30,
    });
    assert.equal('reminder_minutes' in omitted, false);
    assert.equal('reminder_sent_at' in omitted, false);
    assert.equal('reminderSentAt' in omitted, false);
    assert.equal('reminderMinutes' in omitted, false);

    // Explicit 0 disables reminders and normalizes to null on outgoing JSON
    const zeroPayload = buildMeetingWritePayload({
      title: 'Zero Reminder',
      start_time: '2026-12-29T18:00:00+05:30',
      end_time: '2026-12-29T18:30:00+05:30',
      meeting_url: 'https://meet.example.com/1',
      reminder_minutes: 0,
    });
    assert.equal('reminder_minutes' in zeroPayload, true);
    assert.equal(zeroPayload.reminder_minutes, null);

    // Explicit null preserved (disables reminders)
    const nullPayload = buildMeetingWritePayload({
      title: 'Null Reminder',
      start_time: '2026-12-29T18:00:00+05:30',
      end_time: '2026-12-29T18:30:00+05:30',
      meeting_url: 'https://meet.example.com/1',
      reminder_minutes: null,
    });
    assert.equal('reminder_minutes' in nullPayload, true);
    assert.equal(nullPayload.reminder_minutes, null);
  });

  // ── 2. COMPANY MEETING API ────────────────────────────────────────────────
  await runCase('MR-04: Company Meeting Create serializes omitted, 30, and 0->null properly while rejecting invalid values client-side', async () => {
    seedAuthScope({ companySlug: 'acme-corp', companyId: '55', branchId: '8' });
    const router = installFetchRouter((_url, _init, call) =>
      jsonResponse({
        id: 501,
        ...call?.parsedBody,
        reminder_sent_at: null,
      }, 201),
    );

    try {
      const baseMeeting = {
        title: 'All Hands',
        description: 'Q4 review',
        start_time: '2026-12-29 18:00:00',
        end_time: '2026-12-29 19:00:00',
        meeting_url: 'https://meet.staffly.space/all-hands',
        type: 'company',
        participant_ids: [2, 3],
      };

      // 1) Create without reminder -> JSON body omits reminder_minutes
      const resNoRem = await apiService.createMeeting(baseMeeting);
      assert.equal(router.calls.length, 1);
      assert.ok(router.calls[0].url.endsWith('/acme-corp/meetings/'));
      assert.equal(router.calls[0].method, 'POST');
      assert.equal('reminder_minutes' in (router.calls[0].parsedBody || {}), false);
      assert.equal(router.calls[0].headers['X-Company-Id'], '55');
      assert.equal(router.calls[0].headers['X-Branch-Id'], '8');
      assert.deepEqual(resNoRem.participant_ids, [2, 3]);

      // 2) Create with 30-min reminder -> JSON body contains reminder_minutes: 30
      const res30 = await apiService.createMeeting({ ...baseMeeting, reminder_minutes: 30 });
      assert.equal(router.calls[1].parsedBody?.reminder_minutes, 30);
      assert.equal(res30.reminder_minutes, 30);
      assert.equal(res30.reminderMinutes, 30);
      assert.equal(res30.reminder_sent_at, null);

      // 3) Create with explicit 0 -> JSON body normalizes to reminder_minutes: null (disabled)
      const res0 = await apiService.createMeeting({ ...baseMeeting, reminder_minutes: 0 });
      assert.equal('reminder_minutes' in (router.calls[2].parsedBody || {}), true);
      assert.equal(router.calls[2].parsedBody?.reminder_minutes, null);
      assert.equal(res0.reminder_minutes, null);

      // 4) Invalid reminder throws BEFORE fetch executes
      await assert.rejects(
        () => apiService.createMeeting({ ...baseMeeting, reminder_minutes: 10081 }),
        /Invalid reminder_minutes/,
      );
      await assert.rejects(
        () => apiService.createMeeting({ ...baseMeeting, reminder_minutes: -5 }),
        /Invalid reminder_minutes/,
      );
      assert.equal(router.calls.length, 3, 'invalid createMeeting must not fire network request');
    } finally {
      router.restore();
    }
  });

  await runCase('MR-05: Company Meeting Update preserves omitted vs changed reminders and strips stale reminder_sent_at', async () => {
    seedAuthScope({ companySlug: 'acme-corp' });
    const router = installFetchRouter((_url, _init, call) =>
      jsonResponse({
        id: 501,
        ...call?.parsedBody,
        reminder_minutes: call?.parsedBody?.reminder_minutes ?? 30,
        reminder_sent_at: '2026-12-29T17:30:00+05:30',
      }),
    );

    try {
      // Unrelated edit omitting reminder -> does not submit 0 or null or reminder_sent_at
      await apiService.updateMeeting(501, {
        title: 'Updated Title Only',
        reminder_sent_at: '2026-12-29T17:00:00+05:30',
      } as never);
      assert.ok(router.calls[0].url.endsWith('/acme-corp/meetings/501'));
      assert.equal(router.calls[0].method, 'PUT');
      assert.equal('reminder_minutes' in (router.calls[0].parsedBody || {}), false);
      assert.equal('reminder_sent_at' in (router.calls[0].parsedBody || {}), false);

      // Explicit update to 60 -> serializes 60 and normalizes response reminder_sent_at
      const updated = await apiService.updateMeeting(501, {
        title: 'Updated With 60m',
        reminder_minutes: 60,
      });
      assert.equal(router.calls[1].parsedBody?.reminder_minutes, 60);
      assert.equal(updated.reminder_minutes, 60);
      assert.equal(updated.reminder_sent_at, '2026-12-29T17:30:00+05:30');
      assert.equal(updated.reminderSentAt, '2026-12-29T17:30:00+05:30');

      // Invalid update rejected before fetch
      await assert.rejects(
        () => apiService.updateMeeting(501, { title: 'Bad', reminder_minutes: NaN }),
        /Invalid reminder_minutes/,
      );
      assert.equal(router.calls.length, 2);
    } finally {
      router.restore();
    }
  });

  // ── 3. PROJECT MEETING API ────────────────────────────────────────────────
  await runCase('MR-06: Project Meeting Create & Update hit /projects/{projectId}/meetings routes with validated reminder_minutes and normalized responses', async () => {
    seedAuthScope({ companySlug: 'shekru-labs', companyId: '10', branchId: '4' });
    const router = installFetchRouter((_url, _init, call) =>
      jsonResponse({
        meeting_id: 888,
        project_id: 77,
        ...call?.parsedBody,
        reminder_sent_at: null,
      }),
    );

    try {
      const projPayload = {
        title: 'Sprint Planning',
        description: 'Backlog grooming',
        start_time: '2026-12-29T18:00:00+05:30',
        end_time: '2026-12-29T19:00:00+05:30',
        meeting_url: 'https://meet.staffly.space/sprint-77',
        participant_ids: [11, 12],
      };

      // 1) Create without reminder -> project URL, project_id present, reminder_minutes omitted
      await apiService.createProjectMeeting(77, projPayload);
      assert.ok(router.calls[0].url.endsWith('/shekru-labs/projects/77/meetings/'));
      assert.equal(router.calls[0].method, 'POST');
      assert.equal(router.calls[0].parsedBody?.project_id, 77);
      assert.equal('reminder_minutes' in (router.calls[0].parsedBody || {}), false);

      // 2) Create with reminder_minutes: 60
      const createdProj = await apiService.createProjectMeeting(77, {
        ...projPayload,
        reminder_minutes: 60,
      });
      assert.equal(router.calls[1].parsedBody?.reminder_minutes, 60);
      assert.deepEqual(router.calls[1].parsedBody?.participant_ids, [11, 12]);
      assert.equal(createdProj.reminder_minutes, 60);

      // 3) Update project meeting with explicit 0 -> sends null (disabled) and strips stale reminder_sent_at
      const updatedProj = await apiService.updateProjectMeeting(77, 888, {
        ...projPayload,
        reminder_minutes: 0,
        reminder_sent_at: '2026-12-29T17:00:00+05:30',
      } as never);
      assert.ok(router.calls[2].url.endsWith('/shekru-labs/projects/77/meetings/888'));
      assert.equal(router.calls[2].method, 'PUT');
      assert.equal(router.calls[2].parsedBody?.project_id, 77);
      assert.equal(router.calls[2].parsedBody?.meeting_id, 888);
      assert.equal('reminder_minutes' in (router.calls[2].parsedBody || {}), true);
      assert.equal(router.calls[2].parsedBody?.reminder_minutes, null);
      assert.equal('reminder_sent_at' in (router.calls[2].parsedBody || {}), false);
      assert.equal(updatedProj.reminder_minutes, null);

      // 4) Invalid fractional reminder rejected before HTTP
      await assert.rejects(
        () => apiService.updateProjectMeeting(77, 888, { ...projPayload, reminder_minutes: 12.5 }),
        /Invalid reminder_minutes/,
      );
      assert.equal(router.calls.length, 3);
    } finally {
      router.restore();
    }
  });

  // ── 4. RESPONSE MAPPING & BACKWARD COMPATIBILITY ──────────────────────────
  await runCase('MR-07: Normalizes list, detail, wrapped, legacy, zero, null, and malformed responses safely', async () => {
    seedAuthScope({ companySlug: 'shekru-labs' });
    const router = installFetchRouter((url) => {
      if (url.endsWith('/projects/5/meetings/invited')) {
        return jsonResponse([{ meeting_id: 23, title: 'Invited', reminder_minutes: null, reminder_sent_at: null }]);
      }
      if (url.endsWith('/projects/5/meetings/22')) {
        return jsonResponse({ meeting_id: 22, title: 'Proj Detail', reminder_minutes: 10080, reminder_sent_at: '2026-12-22T18:00:00+05:30' });
      }
      if (url.endsWith('/projects/5/meetings/')) {
        return jsonResponse([
          { meeting_id: 21, title: 'Proj Legacy' },
          { meeting_id: 22, title: 'Proj Sent', reminder_minutes: 30, reminder_sent_at: '2026-12-29T17:30:00+05:30' },
        ]);
      }
      if (url.endsWith('/meetings/2')) {
        return jsonResponse({ id: 2, title: 'Detail', reminder_minutes: 15, reminder_sent_at: '2026-12-29T17:45:00+05:30' });
      }
      if (url.endsWith('/meetings/')) {
        return jsonResponse({
          meetings: [
            { id: 1, title: 'Legacy No Reminder', start_time: '2026-12-29T10:00:00+05:30', end_time: '2026-12-29T11:00:00+05:30' },
            { id: 2, title: 'Zero Reminder', reminder_minutes: 0, reminder_sent_at: null },
            { id: 3, title: 'Malformed Metadata', reminder_minutes: 'invalid-str', reminder_sent_at: 'bad-timestamp' },
          ],
        });
      }
      return jsonResponse([]);
    });

    try {
      const companyList = (await apiService.getMeetings()) as { meetings: Array<Record<string, unknown>> };
      assert.equal(companyList.meetings.length, 3);
      // Legacy keeps fields absent cleanly
      assert.equal(companyList.meetings[0].reminder_minutes, undefined);
      // Explicit zero normalizes as disabled (null) cleanly per confirmed backend behavior
      assert.equal(companyList.meetings[1].reminder_minutes, null);
      assert.equal(companyList.meetings[1].reminderMinutes, null);
      assert.equal(companyList.meetings[1].reminder_sent_at, null);
      // Malformed degrades to null without breaking the valid meeting record
      assert.equal(companyList.meetings[2].title, 'Malformed Metadata');
      assert.equal(companyList.meetings[2].reminder_minutes, null);
      assert.equal(companyList.meetings[2].reminder_sent_at, null);

      const companyDetail = await apiService.getMeeting(2);
      assert.equal(companyDetail.reminder_minutes, 15);
      assert.equal(companyDetail.reminder_sent_at, '2026-12-29T17:45:00+05:30');

      const projList = await apiService.getProjectMeetings(5);
      assert.equal(projList[0].reminder_minutes, undefined);
      assert.equal(projList[1].reminder_minutes, 30);

      const projInvited = await apiService.getProjectInvitedMeetings(5);
      assert.equal(projInvited[0].reminder_minutes, null);
      assert.equal(projInvited[0].reminder_sent_at, null);

      const projDetail = await apiService.getProjectMeeting(5, 22);
      assert.equal(projDetail.reminder_minutes, 10080);

      // Direct helper sanity checks
      assert.equal(normalizeMeetingReminderMinutes(true), null);
      assert.equal(normalizeMeetingReminderSentAt('null'), null);
      assert.equal(normalizeMeetingResponseRecord({ id: 9, title: 'x' }).reminder_minutes, undefined);
      assert.deepEqual(normalizeSingleMeetingResponse(null as unknown as Record<string, unknown>), null);
      assert.deepEqual(normalizeMeetingListResponse([]), []);
    } finally {
      router.restore();
    }
  });

  // ── 5. IST TIMESTAMP & ROLLOVER MATH ──────────────────────────────────────
  await runCase('MR-08: IST offset timestamps, UTC equivalents, and day/month/year boundary reminder preview math are exact', () => {
    // 6:00 PM IST - 30 min = 5:30 PM IST (and UTC equivalent 12:30Z -> 17:30 IST, zero double +05:30!)
    const remFromIst = calculateScheduledReminderInstant('2026-12-29T18:00:00+05:30', 30);
    const remFromUtc = calculateScheduledReminderInstant('2026-12-29T12:30:00Z', 30);
    assert.ok(remFromIst && remFromUtc);
    assert.equal(remFromIst.getTime(), remFromUtc.getTime());
    assert.equal(formatInstantInIST(remFromIst, "yyyy-MM-dd'T'HH:mm:ss+05:30"), '2026-12-29T17:30:00+05:30');

    // Crosses previous calendar day
    const prevDay = calculateScheduledReminderInstant('2026-12-29T00:15:00+05:30', 30);
    assert.ok(prevDay);
    assert.equal(formatInstantInIST(prevDay, 'yyyy-MM-dd HH:mm'), '2026-12-28 23:45');

    // Crosses previous month (non-leap Mar 1 -> Feb 28)
    const prevMonth = calculateScheduledReminderInstant('2026-03-01T00:10:00+05:30', 30);
    assert.ok(prevMonth);
    assert.equal(formatInstantInIST(prevMonth, 'yyyy-MM-dd HH:mm'), '2026-02-28 23:40');

    // Crosses previous calendar year (2027-01-01 00:15 IST - 30m -> 2026-12-31 23:45 IST)
    const prevYear = calculateScheduledReminderInstant('2027-01-01T00:15:00+05:30', 30);
    assert.ok(prevYear);
    assert.equal(formatInstantInIST(prevYear, 'yyyy-MM-dd HH:mm'), '2026-12-31 23:45');

    // Null / missing reminder returns null
    assert.equal(calculateScheduledReminderInstant('2026-12-29T18:00:00+05:30', null), null);
    assert.equal(normalizeMeetingReminderSentAt('2026-12-29T17:30:00+05:30'), '2026-12-29T17:30:00+05:30');
  });

  // ── 6. ERROR PROPAGATION, NO DUPLICATE RETRIES & UI SCOPE PRESERVATION ────
  await runCase('MR-09: Surfaces 400/401/403/422/500 & network failures cleanly without duplicate create retry', async () => {
    seedAuthScope({ companySlug: 'acme-corp' });
    for (const statusCode of [400, 401, 403, 422, 500]) {
      const router = installFetchRouter(() =>
        jsonResponse({ detail: `Backend rejected status ${statusCode}` }, statusCode),
      );
      try {
        await assert.rejects(
          () =>
            apiService.createMeeting({
              title: 'Test Fail',
              start_time: '2026-12-29T18:00:00+05:30',
              end_time: '2026-12-29T18:30:00+05:30',
              meeting_url: 'https://meet.staffly.space/test',
              reminder_minutes: 30,
              participant_ids: [1],
            }),
        );
        assert.equal(router.calls.length, 1, `Status ${statusCode} must NOT silently retry without reminder_minutes`);
      } finally {
        router.restore();
      }
    }

    const netRouter = installFetchRouter(() => {
      throw new TypeError('Failed to fetch');
    });
    try {
      await assert.rejects(() =>
        apiService.createProjectMeeting(1, {
          title: 'Offline',
          start_time: '2026-12-29T18:00:00+05:30',
          end_time: '2026-12-29T18:30:00+05:30',
          meeting_url: 'https://meet.staffly.space/test',
          reminder_minutes: 15,
        }),
      );
      assert.equal(netRouter.calls.length, 1, 'Network failure must not create duplicate retry request');
    } finally {
      netRouter.restore();
    }
  });

  await runCase('MR-10: MeetingsPage omits unchanged reminders on edit and preserves out-of-scope UI/scheduler guards', () => {
    const meetingsPageSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/pages/meetings/MeetingsPage.tsx'),
      'utf8',
    );
    const projectMgmtSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/pages/projects/ProjectManagement.tsx'),
      'utf8',
    );

    assert.ok(meetingsPageSrc.includes('normalizeMeetingReminderMinutes'), 'MeetingsPage must normalize meeting reminder fields');
    assert.ok(
      !meetingsPageSrc.includes('payload.reminder_minutes = existingReminder'),
      'MeetingsPage must NOT resend unchanged reminder_minutes on PUT edit',
    );
    assert.ok(!meetingsPageSrc.includes('reminder-minutes-select'), 'No reminder dropdown UI should be added yet');
    assert.ok(projectMgmtSrc.includes('normalizeMeetingListResponse'), 'ProjectManagement must normalize project meeting reminders');
  });

  // ── 7. PHASE 6B.6A.1 BACKEND CONTRACT ALIGNMENT ──────────────────────────
  await runCase('MR-11: Reminder disable semantics (0 vs null vs 1..10080) and active-value checks', () => {
    assert.equal(MIN_ACTIVE_MEETING_REMINDER_MINUTES, 1);
    assert.equal(MAX_MEETING_REMINDER_MINUTES, 10080);

    // Active reminder range: 1..10080 (including non-preset values)
    for (const active of [1, 5, 10, 15, 30, 45, 60, 90, 120, 1440, 10080]) {
      assert.equal(isActiveMeetingReminderMinutes(active), true);
      assert.equal(normalizeMeetingReminderMinutes(active), active);
    }

    // Disabled values: 0, null, undefined never report active or schedule at start_time
    assert.equal(isActiveMeetingReminderMinutes(0), false);
    assert.equal(isActiveMeetingReminderMinutes(null), false);
    assert.equal(isActiveMeetingReminderMinutes(10081), false);
    assert.equal(isActiveMeetingReminderMinutes(-1), false);
    assert.equal(isActiveMeetingReminderMinutes(15.5), false);
    assert.equal(normalizeMeetingReminderMinutes(0), null);
    assert.equal(normalizeMeetingReminderMinutes('0'), null);
    assert.equal(calculateScheduledReminderInstant('2026-12-29T18:00:00+05:30', 0), null);

    // Invalid outgoing values throw instead of silently degrading to null
    for (const bad of [-1, 10081, 2.5, NaN, Infinity, true, '30', {}, []]) {
      assert.throws(
        () =>
          buildMeetingWritePayload({
            title: 'Invalid Reminder Guard',
            start_time: '2026-12-29T18:00:00+05:30',
            end_time: '2026-12-29T18:30:00+05:30',
            meeting_url: 'https://meet.example.com/bad',
            reminder_minutes: bad,
          }),
        /Invalid reminder_minutes/,
      );
    }
  });

  await runCase('MR-12: PUT exclude_unset safety preserves unchanged reminders across title/desc/start_time/legacy edits', async () => {
    // Patch helper verifies untouched vs changed vs explicitly disabled reminders
    assert.deepEqual(
      buildMeetingEditReminderPatch({ initialReminderMinutes: 30, nextReminderMinutes: 30 }),
      {},
    );
    assert.deepEqual(
      buildMeetingEditReminderPatch({ initialReminderMinutes: null, nextReminderMinutes: 0 }),
      {},
    );
    assert.deepEqual(
      buildMeetingEditReminderPatch({ initialReminderMinutes: undefined, nextReminderMinutes: undefined }),
      {},
    );
    assert.deepEqual(
      buildMeetingEditReminderPatch({ initialReminderMinutes: 30, nextReminderMinutes: 15 }),
      { reminder_minutes: 15 },
    );
    assert.deepEqual(
      buildMeetingEditReminderPatch({ initialReminderMinutes: 30, nextReminderMinutes: 0 }),
      { reminder_minutes: null },
    );
    assert.deepEqual(
      buildMeetingEditReminderPatch({ initialReminderMinutes: 30, nextReminderMinutes: null }),
      { reminder_minutes: null },
    );

    seedAuthScope({ companySlug: 'shekru-labs' });
    let serverReminder: number | null = 30;
    let serverSentAt: string | null = '2026-12-29T17:30:00+05:30';
    let serverStart = '2026-12-29T18:00:00+05:30';

    const router = installFetchRouter((_url, _init, call) => {
      const body = call?.parsedBody || {};
      const hasStart = Object.prototype.hasOwnProperty.call(body, 'start_time');
      const hasReminder = Object.prototype.hasOwnProperty.call(body, 'reminder_minutes');

      if (hasReminder) {
        serverReminder = (body.reminder_minutes as number | null) ?? null;
        serverSentAt = null;
      }
      if (hasStart && body.start_time !== serverStart) {
        serverStart = String(body.start_time);
        serverSentAt = null;
      }

      return jsonResponse({
        id: 42,
        title: (body.title as string) || 'Sprint Planning',
        description: (body.description as string) || 'Phase 6B review',
        start_time: serverStart,
        end_time: '2026-12-29T19:00:00+05:30',
        reminder_minutes: serverReminder,
        reminder_sent_at: serverSentAt,
        meeting_url: 'https://meet.example.com/abc',
      });
    });

    try {
      // 1) Title-only PUT omits reminder_minutes -> preserves backend reminder=30 and sent_at
      const titleRes = await apiService.updateMeeting(42, { title: 'Updated Sprint Title' });
      assert.equal('reminder_minutes' in (router.calls[0].parsedBody || {}), false);
      assert.equal('reminder_sent_at' in (router.calls[0].parsedBody || {}), false);
      assert.equal(titleRes.reminder_minutes, 30);
      assert.equal(titleRes.reminder_sent_at, '2026-12-29T17:30:00+05:30');

      // 2) Description-only PUT omits reminder_minutes -> preserves reminder=30 and sent_at
      const descRes = await apiService.updateMeeting(42, { description: 'Updated Agenda Only' });
      assert.equal('reminder_minutes' in (router.calls[1].parsedBody || {}), false);
      assert.equal(descRes.reminder_minutes, 30);
      assert.equal(descRes.reminder_sent_at, '2026-12-29T17:30:00+05:30');

      // 3) Start-time reschedule omits reminder_minutes -> preserves reminder=30 while backend resets reminder_sent_at to null
      const reschedRes = await apiService.updateMeeting(42, {
        start_time: '2026-12-29T19:00:00+05:30',
        ...buildMeetingEditReminderPatch({ initialReminderMinutes: 30, nextReminderMinutes: 30 }),
      });
      assert.equal('reminder_minutes' in (router.calls[2].parsedBody || {}), false);
      assert.equal(reschedRes.reminder_minutes, 30);
      assert.equal(reschedRes.reminder_sent_at, null);

      // 4) Change reminder 30 -> 15 -> sends reminder_minutes: 15
      const changedRes = await apiService.updateMeeting(42, {
        ...buildMeetingEditReminderPatch({ initialReminderMinutes: 30, nextReminderMinutes: 15 }),
      });
      assert.equal(router.calls[3].parsedBody?.reminder_minutes, 15);
      assert.equal(changedRes.reminder_minutes, 15);

      // 5) Explicitly disable -> sends reminder_minutes: null
      const disabledRes = await apiService.updateMeeting(42, {
        ...buildMeetingEditReminderPatch({ initialReminderMinutes: 15, nextReminderMinutes: null }),
      });
      assert.equal('reminder_minutes' in (router.calls[4].parsedBody || {}), true);
      assert.equal(router.calls[4].parsedBody?.reminder_minutes, null);
      assert.equal(disabledRes.reminder_minutes, null);
    } finally {
      router.restore();
    }
  });

  await runCase('MR-13: Participant validation enforces >=1 participant on Company Create while allowing empty/omitted/explicit on Project Create', async () => {
    seedAuthScope({ companySlug: 'shekru-labs' });
    const router = installFetchRouter((_url, _init, call) =>
      jsonResponse({ id: 900, ...call?.parsedBody }, 201),
    );

    try {
      const base = {
        title: 'Sync',
        start_time: '2026-12-29T18:00:00+05:30',
        end_time: '2026-12-29T19:00:00+05:30',
        meeting_url: 'https://meet.example.com/p',
      };

      // Company Create rejects empty [], undefined, and invalid elements before fetch
      await assert.rejects(
        () => apiService.createMeeting({ ...base, participant_ids: [] }),
        /at least one valid participant/i,
      );
      await assert.rejects(
        () => apiService.createMeeting(base as never),
        /at least one valid participant/i,
      );
      await assert.rejects(
        () => apiService.createMeeting({ ...base, participant_ids: [-1] }),
        /positive integer/i,
      );
      assert.equal(router.calls.length, 0);

      // Valid Company Create deduplicates & sends positive participant IDs
      await apiService.createMeeting({ ...base, participant_ids: [8, 9, 8] });
      assert.deepEqual(router.calls[0].parsedBody?.participant_ids, [8, 9]);

      // Project Create allows omitted OR empty [] (backend invites all active project members)
      await apiService.createProjectMeeting(77, { ...base });
      assert.equal('participant_ids' in (router.calls[1].parsedBody || {}), false);

      await apiService.createProjectMeeting(77, { ...base, participant_ids: [] });
      assert.deepEqual(router.calls[2].parsedBody?.participant_ids, []);

      // Project Create preserves valid explicit participant_ids
      await apiService.createProjectMeeting(77, { ...base, participant_ids: [14, 15] });
      assert.deepEqual(router.calls[3].parsedBody?.participant_ids, [14, 15]);

      // Project Create NEVER converts invalid explicit participant_ids to []
      for (const badIds of [['bad'], [0], [-2], [1.5], '14', null] as unknown[]) {
        await assert.rejects(
          () => apiService.createProjectMeeting(77, { ...base, participant_ids: badIds as number[] }),
          /Invalid participant_ids/,
        );
        assert.throws(() => validateAndNormalizeParticipantIds(badIds, 'project_create'));
      }
      assert.equal(router.calls.length, 4);
    } finally {
      router.restore();
    }
  });

  await runCase('MR-14: Sample MeetingOut payloads normalize cleanly and preserve originating project context without fabricating project_id', async () => {
    seedAuthScope({ companySlug: 'shekru-labs' });
    const sampleCreateOut = {
      id: 42,
      title: 'Sprint Planning',
      description: 'Review Phase 6B tasks',
      start_time: '2026-12-29T18:00:00+05:30',
      end_time: '2026-12-29T19:00:00+05:30',
      reminder_minutes: 30,
      reminder_sent_at: null,
      meeting_url: 'https://meet.example.com/abc',
      created_by_id: 5,
      created_by_name: 'Admin One',
      created_at: '2026-12-29T12:30:00+05:30',
      participants: [{ id: 101, user_id: 8, user_name: 'Darshan' }],
    };
    const sampleGetDispatchedOut = {
      ...sampleCreateOut,
      start_time: '2026-12-29T19:00:00+05:30',
      end_time: '2026-12-29T20:00:00+05:30',
      reminder_minutes: 15,
      reminder_sent_at: '2026-12-29T18:45:10+05:30',
    };

    const router = installFetchRouter((url, init) => {
      if (url.endsWith('/projects/77/meetings/') && init?.method === 'POST') {
        // Note: backend MeetingOut omits project_id
        return jsonResponse(sampleCreateOut, 201);
      }
      if (url.endsWith('/projects/77/meetings/42') && (!init?.method || init.method === 'GET')) {
        return jsonResponse(sampleGetDispatchedOut);
      }
      if (url.endsWith('/meetings/42') && (!init?.method || init.method === 'GET')) {
        return jsonResponse(sampleGetDispatchedOut);
      }
      return jsonResponse([]);
    });

    try {
      // Project endpoint retains project_id=77 and type='project' even though raw MeetingOut omits project_id
      const createdProj = await apiService.createProjectMeeting(77, {
        title: 'Sprint Planning',
        start_time: '2026-12-29T18:00:00+05:30',
        end_time: '2026-12-29T19:00:00+05:30',
        meeting_url: 'https://meet.example.com/abc',
        reminder_minutes: 30,
      });
      assert.equal(createdProj.project_id, 77);
      assert.equal(createdProj.type, 'project');
      assert.equal(createdProj.reminder_minutes, 30);
      assert.equal(createdProj.reminder_sent_at, null);

      const projDetail = await apiService.getProjectMeeting(77, 42);
      assert.equal(projDetail.project_id, 77);
      assert.equal(projDetail.reminder_minutes, 15);
      assert.equal(projDetail.reminder_sent_at, '2026-12-29T18:45:10+05:30');

      // Company endpoint NEVER fabricates a project_id
      const companyDetail = await apiService.getMeeting(42);
      assert.equal(companyDetail.project_id, undefined);
      assert.equal(companyDetail.reminder_sent_at, '2026-12-29T18:45:10+05:30');
    } finally {
      router.restore();
    }
  });

  await runCase('MR-15: Project query fallback classification & browser timezone-independent IST reminder math', () => {
    const meetingsPageSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/pages/meetings/MeetingsPage.tsx'),
      'utf8',
    );
    assert.ok(
      meetingsPageSrc.includes("(m.type as string) || (m.meeting_type as string) || (m.meetingType as string) || 'project'"),
      'MeetingsPage must preserve project classification when /meetings/?type=project MeetingOut omits project_id',
    );

    // Sample reschedule payload: 19:00 +05:30 - 15m -> 18:45 IST regardless of host timezone
    const scheduled = calculateScheduledReminderInstant('2026-12-29T19:00:00+05:30', 15);
    assert.ok(scheduled);
    assert.equal(formatInstantInIST(scheduled, "yyyy-MM-dd'T'HH:mm:ss+05:30"), '2026-12-29T18:45:00+05:30');

    // No frontend reminder scheduler interval should be introduced
    const reminderUtilSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/utils/meetingReminders.ts'),
      'utf8',
    );
    assert.ok(!reminderUtilSrc.includes('setInterval'), 'Backend owns the 30s reminder scheduler');
  });

  console.log(`\nMeeting Reminder API Phase 6B.6A.1 Suite: ${passed} passed, ${failures.length} failed`);
  if (failures.length > 0) {
    process.exitCode = 1;
  }
}

void main();
