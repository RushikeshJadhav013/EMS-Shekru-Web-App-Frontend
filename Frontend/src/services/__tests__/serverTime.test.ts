import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  installGlobalMocks,
  makeFakeJwt,
  resetBrowserEnvMocks,
  storageMap,
} from '../calling/__tests__/testMocks';

installGlobalMocks();

import {
  ServerTimeService,
  parseServerTimeResponse,
  resolveServerTimeEndpoint,
  serverTimeService,
  type ServerClockStatus,
} from '@/services/serverTime';
import {
  classifyTaskDueDateIST,
  extractCalendarYMD,
  formatCalendarYMD,
  formatISTChatSummaryTimestamp,
  formatInstantInIST,
  getISTDateGroupLabel,
  getISTMonthRangeYMD,
  getISTPeriodRangeYMD,
  getISTWeekStartYMD,
  getISTYearMonthDay,
  getTodayISTYMD,
  parseISTDateTimeLocal,
  parseISTInstant,
  shiftISTMonthsYMD,
  toISTDateTimeISO,
  toISTStartOfDayISO,
} from '@/utils/istCalendar';
import { isTokenExpired } from '@/utils/jwt';
import { getLeaveTimingNotice } from '@/utils/leaveUtils';
import { useISTTodayYMD, useServerClockStatus } from '@/hooks/useServerTime';

interface FakeTimer {
  id: number;
  cb: () => void;
  fireAtPerf: number;
  cleared: boolean;
}

function createManualClockEnv(initialWallMs: number, initialPerfMs = 1_000) {
  let wallMs = initialWallMs;
  let perfMs = initialPerfMs;
  let nextTimerId = 1;
  const timers = new Map<number, FakeTimer>();

  const setTimer = (cb: () => void, ms: number): ReturnType<typeof setTimeout> => {
    const id = nextTimerId++;
    timers.set(id, { id, cb, fireAtPerf: perfMs + Math.max(0, ms), cleared: false });
    return id as unknown as ReturnType<typeof setTimeout>;
  };

  const clearTimer = (handle: ReturnType<typeof setTimeout>) => {
    const id = handle as unknown as number;
    const t = timers.get(id);
    if (t) t.cleared = true;
    timers.delete(id);
  };

  const advancePerfAndWall = (deltaMs: number) => {
    perfMs += deltaMs;
    wallMs += deltaMs;
    let firedAny = true;
    while (firedAny) {
      firedAny = false;
      const due = Array.from(timers.values())
        .filter((t) => !t.cleared && t.fireAtPerf <= perfMs)
        .sort((a, b) => a.fireAtPerf - b.fireAtPerf)[0];
      if (due) {
        timers.delete(due.id);
        firedAny = true;
        due.cb();
      }
    }
  };

  return {
    getWall: () => wallMs,
    setWall: (next: number) => {
      wallMs = next;
    },
    getPerf: () => perfMs,
    setPerf: (next: number) => {
      perfMs = next;
    },
    advancePerf: (delta: number) => {
      perfMs += delta;
    },
    advancePerfAndWall,
    setTimer,
    clearTimer,
    activeTimerCount: () => timers.size,
  };
}

function makeServerFetchMock(
  handler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> | Response,
): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => handler(input, init)) as typeof fetch;
}

function makeJsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
    headers: new Headers({ 'content-type': 'application/json' }),
  } as unknown as Response;
}

function createWindowEventRegistry() {
  const winListeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
  const docListeners = new Map<string, Set<EventListenerOrEventListenerObject>>();

  const g = globalThis as unknown as {
    window?: {
      addEventListener?: (t: string, l: EventListenerOrEventListenerObject) => void;
      removeEventListener?: (t: string, l: EventListenerOrEventListenerObject) => void;
      dispatchEvent?: (e: Event) => boolean;
    };
    document?: {
      visibilityState?: string;
      addEventListener?: (t: string, l: EventListenerOrEventListenerObject) => void;
      removeEventListener?: (t: string, l: EventListenerOrEventListenerObject) => void;
      dispatchEvent?: (e: Event) => boolean;
    };
  };

  const origWinAdd = g.window?.addEventListener;
  const origWinRemove = g.window?.removeEventListener;
  const origWinDispatch = g.window?.dispatchEvent;
  const hadDocument = 'document' in g && g.document !== undefined;
  const origDoc = g.document;
  if (!g.document) {
    g.document = { visibilityState: 'visible' };
  }
  const origDocAdd = g.document.addEventListener;
  const origDocRemove = g.document.removeEventListener;
  const origDocVisibility = g.document.visibilityState;

  if (g.window) {
    g.window.addEventListener = (t, l) => {
      if (!winListeners.has(t)) winListeners.set(t, new Set());
      winListeners.get(t)!.add(l);
    };
    g.window.removeEventListener = (t, l) => {
      winListeners.get(t)?.delete(l);
    };
  }
  g.document.visibilityState = 'visible';
  g.document.addEventListener = (t, l) => {
    if (!docListeners.has(t)) docListeners.set(t, new Set());
    docListeners.get(t)!.add(l);
  };
  g.document.removeEventListener = (t, l) => {
    docListeners.get(t)?.delete(l);
  };

  return {
    triggerWindow(type: string) {
      winListeners.get(type)?.forEach((l) => {
        if (typeof l === 'function') l({ type } as Event);
      });
    },
    triggerDocumentVisibility(state: 'visible' | 'hidden') {
      if (g.document) g.document.visibilityState = state;
      docListeners.get('visibilitychange')?.forEach((l) => {
        if (typeof l === 'function') l({ type: 'visibilitychange' } as Event);
      });
    },
    getCounts() {
      return {
        online: winListeners.get('online')?.size ?? 0,
        pageshow: winListeners.get('pageshow')?.size ?? 0,
        visibilitychange: docListeners.get('visibilitychange')?.size ?? 0,
      };
    },
    restore() {
      if (g.window) {
        g.window.addEventListener = origWinAdd;
        g.window.removeEventListener = origWinRemove;
        g.window.dispatchEvent = origWinDispatch;
      }
      if (!hadDocument) {
        delete g.document;
      } else if (origDoc) {
        origDoc.addEventListener = origDocAdd;
        origDoc.removeEventListener = origDocRemove;
        origDoc.visibilityState = origDocVisibility;
      }
    },
  };
}

function runTimezoneChildAssertion(timeZone: string, expectedYmd: string, expectedFormatted: string) {
  const isoInstant = '2026-12-28T23:55:00+05:30';
  const ymd = getTodayISTYMD(new Date(isoInstant));
  assert.equal(ymd, expectedYmd, `TZ=${timeZone} getTodayISTYMD`);
  const formatted = formatInstantInIST(isoInstant, 'yyyy-MM-dd HH:mm:ss', '', {});
  assert.equal(formatted, expectedFormatted, `TZ=${timeZone} formatInstantInIST`);
  const group = getISTDateGroupLabel('2026-12-27T10:00:00+05:30', {
    referenceDate: new Date(isoInstant),
  });
  assert.equal(group, 'Yesterday', `TZ=${timeZone} Yesterday group`);
}

if (process.argv.includes('--tz-child')) {
  const tz = process.env.TZ || 'UTC';
  runTimezoneChildAssertion(tz, '2026-12-28', '2026-12-28 23:55:00');
  console.log(`PASS_TZ_CHILD=${tz}`);
  process.exit(0);
}

async function run(): Promise<void> {
  let passed = 0;
  let failed = 0;

  async function runTest(id: string, description: string, fn: () => void | Promise<void>) {
    resetBrowserEnvMocks();
    storageMap.clear();
    serverTimeService.resetForTest();
    try {
      await fn();
      passed += 1;
      console.log(`PASS [${id}] ${description}`);
    } catch (err) {
      failed += 1;
      console.error(`FAIL [${id}] ${description}:`, err);
    } finally {
      serverTimeService.resetForTest();
    }
  }

  // 1. Successful synchronization
  await runTest('ST-01', 'successful server-time synchronization sets synced status and epoch', async () => {
    const serverMs = new Date('2026-12-28T16:14:48+05:30').getTime();
    const env = createManualClockEnv(serverMs, 1_000);
    const svc = new ServerTimeService({
      baseUrl: 'https://api.example.com',
      wallNowMs: env.getWall,
      perfNowMs: env.getPerf,
      setTimeoutFn: env.setTimer,
      clearTimeoutFn: env.clearTimer,
      fetchImpl: makeServerFetchMock(async () =>
        makeJsonResponse({
          server_time: '2026-12-28T16:14:48+05:30',
          timezone: 'Asia/Kolkata',
          offset: '+05:30',
        }),
      ),
    });

    const status = await svc.syncServerTime();
    assert.equal(status.state, 'synced');
    assert.equal(status.isSynced, true);
    assert.equal(status.offsetMs, 0);
    assert.equal(status.lastError, null);
    assert.equal(svc.getSyncedNowMs(), serverMs);
  });

  // 2. Device clock ahead by 10 minutes
  await runTest('ST-02', 'compensates when device clock is ahead by 10 minutes', async () => {
    const trueMs = new Date('2026-12-28T16:14:48+05:30').getTime();
    const env = createManualClockEnv(trueMs + 10 * 60_000, 1_000);
    serverTimeService.resetForTest({
      baseUrl: 'https://api.example.com',
      wallNowMs: env.getWall,
      perfNowMs: env.getPerf,
      fetchImpl: makeServerFetchMock(async () =>
        makeJsonResponse({
          server_time: '2026-12-28T16:14:48+05:30',
          timezone: 'Asia/Kolkata',
          offset: '+05:30',
        }),
      ),
    });

    const status = await serverTimeService.syncServerTime();
    assert.equal(status.offsetMs, -10 * 60_000);
    assert.equal(serverTimeService.getSyncedNowMs(), trueMs);
    assert.equal(getTodayISTYMD(), '2026-12-28');
  });

  // 3. Device clock behind by 15 minutes
  await runTest('ST-03', 'compensates when device clock is behind by 15 minutes', async () => {
    const trueMs = new Date('2026-12-28T16:14:48+05:30').getTime();
    const env = createManualClockEnv(trueMs - 15 * 60_000, 1_000);
    serverTimeService.resetForTest({
      baseUrl: 'https://api.example.com',
      wallNowMs: env.getWall,
      perfNowMs: env.getPerf,
      fetchImpl: makeServerFetchMock(async () =>
        makeJsonResponse({
          server_time: '2026-12-28T16:14:48+05:30',
          timezone: 'Asia/Kolkata',
          offset: '+05:30',
        }),
      ),
    });

    const status = await serverTimeService.syncServerTime();
    assert.equal(status.offsetMs, 15 * 60_000);
    assert.equal(serverTimeService.getSyncedNowMs(), trueMs);
  });

  // 4. Device clock ahead by multiple hours (wrong future IST day)
  await runTest('ST-04', 'compensates when device clock is ahead by 6 hours into next IST day', async () => {
    const trueMs = new Date('2026-12-28T20:00:00+05:30').getTime();
    const env = createManualClockEnv(trueMs + 6 * 3600_000, 1_000); // device thinks Dec 29 02:00 IST
    serverTimeService.resetForTest({
      baseUrl: 'https://api.example.com',
      wallNowMs: env.getWall,
      perfNowMs: env.getPerf,
      fetchImpl: makeServerFetchMock(async () =>
        makeJsonResponse({
          server_time: '2026-12-28T20:00:00+05:30',
          timezone: 'Asia/Kolkata',
          offset: '+05:30',
        }),
      ),
    });

    assert.equal(getTodayISTYMD(), '2026-12-29'); // fallback before sync
    await serverTimeService.syncServerTime();
    assert.equal(getTodayISTYMD(), '2026-12-28');
  });

  // 5. Device clock behind by multiple hours (wrong past IST day)
  await runTest('ST-05', 'compensates when device clock is behind by 8 hours into previous IST day', async () => {
    const trueMs = new Date('2026-12-29T04:00:00+05:30').getTime();
    const env = createManualClockEnv(trueMs - 8 * 3600_000, 1_000); // device thinks Dec 28 20:00 IST
    serverTimeService.resetForTest({
      baseUrl: 'https://api.example.com',
      wallNowMs: env.getWall,
      perfNowMs: env.getPerf,
      fetchImpl: makeServerFetchMock(async () =>
        makeJsonResponse({
          server_time: '2026-12-29T04:00:00+05:30',
          timezone: 'Asia/Kolkata',
          offset: '+05:30',
        }),
      ),
    });

    assert.equal(getTodayISTYMD(), '2026-12-28');
    await serverTimeService.syncServerTime();
    assert.equal(getTodayISTYMD(), '2026-12-29');
  });

  // 6. Incorrect device calendar date (wrong month/year)
  await runTest('ST-06', 'istCalendar helpers use true server year/month/week despite wrong device calendar year', async () => {
    const trueMs = new Date('2026-12-28T11:30:00+05:30').getTime();
    const wrongDeviceMs = new Date('2024-01-15T11:30:00+05:30').getTime();
    const env = createManualClockEnv(wrongDeviceMs, 1_000);
    serverTimeService.resetForTest({
      baseUrl: 'https://api.example.com',
      wallNowMs: env.getWall,
      perfNowMs: env.getPerf,
      fetchImpl: makeServerFetchMock(async () =>
        makeJsonResponse({
          server_time: '2026-12-28T11:30:00+05:30',
          timezone: 'Asia/Kolkata',
          offset: '+05:30',
        }),
      ),
    });

    await serverTimeService.syncServerTime();
    assert.equal(serverTimeService.getSyncedNowMs(), trueMs);
    assert.equal(getTodayISTYMD(), '2026-12-28');
    assert.deepEqual(getISTYearMonthDay(), { year: 2026, month: 12, day: 28, dayOfWeek: 1 });
    assert.equal(getISTMonthRangeYMD().startYMD, '2026-12-01');
    assert.equal(getISTMonthRangeYMD().endYMD, '2026-12-31');
    assert.equal(getISTWeekStartYMD(), '2026-12-27');
    assert.equal(shiftISTMonthsYMD(1), '2026-11-28');
  });

  // 7. Correct network midpoint estimation & excessive RTT rejection
  await runTest('ST-07', 'estimates server time via request midpoint RTT/2 and rejects excessive RTT', async () => {
    const serverMs = new Date('2026-12-28T10:00:00+05:30').getTime();
    const env = createManualClockEnv(serverMs, 1_000);
    const svc = new ServerTimeService({
      baseUrl: 'https://api.example.com',
      wallNowMs: env.getWall,
      perfNowMs: env.getPerf,
      maxAcceptableRttMs: 5_000,
      fetchImpl: makeServerFetchMock(async () => {
        env.advancePerfAndWall(600); // 600ms round trip -> +300ms half-RTT correction
        return makeJsonResponse({
          server_time: '2026-12-28T10:00:00+05:30',
          timezone: 'Asia/Kolkata',
          offset: '+05:30',
        });
      }),
    });

    const s1 = await svc.syncServerTime();
    assert.equal(s1.state, 'synced');
    assert.equal(s1.rttMs, 600);
    assert.equal(svc.getSyncedNowMs(), serverMs + 300);

    // Delayed sample (>5000ms) must not overwrite last-known-good anchor
    const svcSlow = new ServerTimeService({
      baseUrl: 'https://api.example.com',
      wallNowMs: env.getWall,
      perfNowMs: env.getPerf,
      maxAcceptableRttMs: 5_000,
      fetchImpl: makeServerFetchMock(async () => {
        env.advancePerfAndWall(6_500);
        return makeJsonResponse({ server_time: '2026-12-28T10:05:00+05:30' });
      }),
    });
    const slowStatus = await svcSlow.syncServerTime();
    assert.equal(slowStatus.state, 'fallback');
    assert.equal(slowStatus.isSynced, false);
    assert.match(slowStatus.lastError || '', /delayed/i);
  });

  // 8–11. Browser timezones UTC, America/New_York, Asia/Dubai, Asia/Kolkata
  for (const [idx, tzName] of [
    ['ST-08', 'UTC'],
    ['ST-09', 'America/New_York'],
    ['ST-10', 'Asia/Dubai'],
    ['ST-11', 'Asia/Kolkata'],
  ] as const) {
    await runTest(idx, `enforces Asia/Kolkata rendering and YMD in browser TZ=${tzName}`, () => {
      if (process.argv[1]) {
        const out = execFileSync(process.execPath, [process.argv[1], '--tz-child'], {
          env: { ...process.env, TZ: tzName },
          encoding: 'utf8',
        });
        assert.match(out, new RegExp(`PASS_TZ_CHILD=${tzName}`));
      } else {
        runTimezoneChildAssertion(tzName, '2026-12-28', '2026-12-28 23:55:00');
      }
    });
  }

  // 12. IST midnight rollover
  await runTest('ST-12', 'subscribeISTDateChange fires cleanly across IST midnight rollover', async () => {
    const preMidnightMs = new Date('2026-12-28T23:59:59+05:30').getTime();
    const env = createManualClockEnv(preMidnightMs, 1_000);
    serverTimeService.resetForTest({
      baseUrl: 'https://api.example.com',
      wallNowMs: env.getWall,
      perfNowMs: env.getPerf,
      setTimeoutFn: env.setTimer,
      clearTimeoutFn: env.clearTimer,
      fetchImpl: makeServerFetchMock(async () =>
        makeJsonResponse({
          server_time: '2026-12-28T23:59:59+05:30',
          timezone: 'Asia/Kolkata',
          offset: '+05:30',
        }),
      ),
    });

    const seenDates: string[] = [];
    const unsub = serverTimeService.subscribeISTDateChange((ymd) => seenDates.push(ymd));
    await serverTimeService.syncServerTime();
    assert.equal(getTodayISTYMD(), '2026-12-28');

    // Advance 2 seconds -> crosses 00:00:00 IST into Dec 29
    env.advancePerfAndWall(2_000);
    assert.equal(getTodayISTYMD(), '2026-12-29');
    assert.ok(seenDates.includes('2026-12-29'));
    unsub();
  });

  // 13. IST month rollover
  await runTest('ST-13', 'IST month rollover updates month range and labels accurately', async () => {
    const preMonthEnd = new Date('2026-11-30T23:59:59+05:30').getTime();
    const env = createManualClockEnv(preMonthEnd, 1_000);
    serverTimeService.resetForTest({
      baseUrl: 'https://api.example.com',
      wallNowMs: env.getWall,
      perfNowMs: env.getPerf,
      setTimeoutFn: env.setTimer,
      clearTimeoutFn: env.clearTimer,
      fetchImpl: makeServerFetchMock(async () =>
        makeJsonResponse({
          server_time: '2026-11-30T23:59:59+05:30',
          timezone: 'Asia/Kolkata',
          offset: '+05:30',
        }),
      ),
    });

    await serverTimeService.syncServerTime();
    assert.equal(getISTMonthRangeYMD().monthLabel, 'Nov 2026');
    env.advancePerfAndWall(2_000);
    assert.equal(getTodayISTYMD(), '2026-12-01');
    assert.equal(getISTMonthRangeYMD().monthLabel, 'Dec 2026');
    assert.equal(getISTMonthRangeYMD().endYMD, '2026-12-31');
  });

  // 14. IST year rollover
  await runTest('ST-14', 'IST year rollover transitions cleanly from 2026-12-31 to 2027-01-01', async () => {
    const preYearEnd = new Date('2026-12-31T23:59:59+05:30').getTime();
    const env = createManualClockEnv(preYearEnd, 1_000);
    serverTimeService.resetForTest({
      baseUrl: 'https://api.example.com',
      wallNowMs: env.getWall,
      perfNowMs: env.getPerf,
      setTimeoutFn: env.setTimer,
      clearTimeoutFn: env.clearTimer,
      fetchImpl: makeServerFetchMock(async () =>
        makeJsonResponse({
          server_time: '2026-12-31T23:59:59+05:30',
          timezone: 'Asia/Kolkata',
          offset: '+05:30',
        }),
      ),
    });

    await serverTimeService.syncServerTime();
    assert.equal(getISTYearMonthDay().year, 2026);
    env.advancePerfAndWall(2_000);
    assert.equal(getTodayISTYMD(), '2027-01-01');
    assert.equal(getISTYearMonthDay().year, 2027);
    assert.equal(getISTPeriodRangeYMD('last_month').startYMD, '2026-12-01');
  });

  // 15. Leap-year boundary
  await runTest('ST-15', 'handles leap year 2024-02-29 and non-leap 2025-02-28 rollovers accurately', async () => {
    const leapPre = new Date('2024-02-28T23:59:59+05:30').getTime();
    const env = createManualClockEnv(leapPre, 1_000);
    serverTimeService.resetForTest({
      baseUrl: 'https://api.example.com',
      wallNowMs: env.getWall,
      perfNowMs: env.getPerf,
      fetchImpl: makeServerFetchMock(async () =>
        makeJsonResponse({
          server_time: '2024-02-28T23:59:59+05:30',
          timezone: 'Asia/Kolkata',
          offset: '+05:30',
        }),
      ),
    });
    await serverTimeService.syncServerTime();
    env.advancePerfAndWall(2_000);
    assert.equal(getTodayISTYMD(), '2024-02-29');
    assert.equal(getISTMonthRangeYMD().endYMD, '2024-02-29');

    assert.equal(shiftISTMonthsYMD(1, new Date('2024-03-31T10:00:00+05:30')), '2024-02-29');
    assert.equal(shiftISTMonthsYMD(1, new Date('2025-03-31T10:00:00+05:30')), '2025-02-28');
  });

  // 16. Explicit ISO +05:30 parsing
  await runTest('ST-16', 'parses explicit +05:30 ISO timestamps strictly and rejects invalid ones', () => {
    const valid = parseServerTimeResponse({
      server_time: '2026-12-28T16:14:48+05:30',
      timezone: 'Asia/Kolkata',
      offset: '+05:30',
    });
    assert.ok(valid);
    assert.equal(valid.serverEpochMs, Date.UTC(2026, 11, 28, 10, 44, 48));

    assert.equal(parseISTInstant('2026-12-28T16:14:48+05:30')?.getTime(), valid.serverEpochMs);
    assert.equal(toISTDateTimeISO(valid.serverEpochMs), '2026-12-28T16:14:48+05:30');
  });

  // 17. No double IST conversion
  await runTest('ST-17', 'does not apply extra +05:30 offset to already offset-aware IST timestamps', () => {
    const iso = '2026-12-28T16:14:48+05:30';
    assert.equal(formatInstantInIST(iso, 'yyyy-MM-dd HH:mm:ss', ''), '2026-12-28 16:14:48');
    assert.equal(toISTDateTimeISO(iso), '2026-12-28T16:14:48+05:30');
  });

  // 18. Date-only value preservation
  await runTest('ST-18', 'date-only YYYY-MM-DD values are preserved without shifting across clock offsets', async () => {
    const trueMs = new Date('2026-12-28T10:00:00+05:30').getTime();
    const env = createManualClockEnv(trueMs - 10 * 3600_000, 1_000);
    serverTimeService.resetForTest({
      baseUrl: 'https://api.example.com',
      wallNowMs: env.getWall,
      perfNowMs: env.getPerf,
      fetchImpl: makeServerFetchMock(async () =>
        makeJsonResponse({ server_time: '2026-12-28T10:00:00+05:30' }),
      ),
    });
    await serverTimeService.syncServerTime();

    assert.equal(extractCalendarYMD('2026-12-24'), '2026-12-24');
    assert.equal(formatCalendarYMD('2026-12-24', 'dd MMM yyyy'), '24 Dec 2026');
    assert.equal(toISTStartOfDayISO('2026-12-24'), '2026-12-24T00:00:00+05:30');
  });

  // 19. Time-only & datetime-local wall-clock value preservation
  await runTest('ST-19', 'time-only and wall-clock IST inputs remain stable under synced clock offset', async () => {
    const trueMs = new Date('2026-12-28T10:00:00+05:30').getTime();
    const env = createManualClockEnv(trueMs + 4 * 3600_000, 1_000);
    serverTimeService.resetForTest({
      baseUrl: 'https://api.example.com',
      wallNowMs: env.getWall,
      perfNowMs: env.getPerf,
      fetchImpl: makeServerFetchMock(async () =>
        makeJsonResponse({ server_time: '2026-12-28T10:00:00+05:30' }),
      ),
    });
    await serverTimeService.syncServerTime();

    const parsedLocal = parseISTDateTimeLocal('2026-12-28T18:30');
    assert.equal(parsedLocal?.getTime(), new Date('2026-12-28T18:30:00+05:30').getTime());
    assert.equal(formatISTChatSummaryTimestamp('2026-12-28T09:15:00+05:30'), '9:15 AM');
  });

  // 20. Initial API failure fallback & bounded retry recovery
  await runTest('ST-20', 'initial API failure enters safe fallback and recovers via bounded retry', async () => {
    const trueMs = new Date('2026-12-28T12:00:00+05:30').getTime();
    const env = createManualClockEnv(trueMs + 300_000, 1_000);
    let attempts = 0;

    const svc = new ServerTimeService({
      baseUrl: 'https://api.example.com',
      wallNowMs: env.getWall,
      perfNowMs: env.getPerf,
      setTimeoutFn: env.setTimer,
      clearTimeoutFn: env.clearTimer,
      retryDelaysMs: [1_000, 2_000],
      fetchImpl: makeServerFetchMock(async () => {
        attempts += 1;
        if (attempts === 1) {
          throw new Error('Network down');
        }
        return makeJsonResponse({
          server_time: '2026-12-28T12:00:01+05:30',
          timezone: 'Asia/Kolkata',
          offset: '+05:30',
        });
      }),
    });

    const stopLifecycle = svc.initializeLifecycle();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(svc.getServerClockStatus().state, 'fallback');
    assert.equal(svc.getServerClockStatus().isSynced, false);
    assert.equal(svc.getSyncedNowMs(), trueMs + 300_000); // fallback to device clock

    env.advancePerfAndWall(1_000);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(attempts, 2);
    assert.equal(svc.getServerClockStatus().state, 'synced');
    stopLifecycle();
  });

  // 21. Malformed server responses
  await runTest('ST-21', 'rejects malformed payloads, wrong timezone/offset, and invalid calendar dates', async () => {
    const badPayloads: unknown[] = [
      null,
      '2026-12-28T16:14:48+05:30',
      {},
      { server_time: '2026-12-28T16:14:48' }, // missing offset
      { server_time: '2026-02-30T10:00:00+05:30', timezone: 'Asia/Kolkata', offset: '+05:30' },
      { server_time: '2026-12-28T16:14:48+05:30', timezone: 'UTC', offset: '+05:30' },
      { server_time: '2026-12-28T16:14:48+05:30', timezone: 'Asia/Kolkata', offset: '+00:00' },
    ];

    for (const bad of badPayloads) {
      assert.equal(parseServerTimeResponse(bad), null);
    }
  });

  // 22. Network timeout
  await runTest('ST-22', 'aborts stalled request on syncTimeoutMs and falls back gracefully', async () => {
    const env = createManualClockEnv(new Date('2026-12-28T10:00:00+05:30').getTime(), 1_000);
    let aborted = false;

    const svc = new ServerTimeService({
      baseUrl: 'https://api.example.com',
      wallNowMs: env.getWall,
      perfNowMs: env.getPerf,
      setTimeoutFn: env.setTimer,
      clearTimeoutFn: env.clearTimer,
      syncTimeoutMs: 500,
      fetchImpl: makeServerFetchMock((_url, init) => {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            aborted = true;
            reject(new Error('Aborted'));
          });
        });
      }),
    });

    const p = svc.syncServerTime();
    env.advancePerfAndWall(600);
    const status = await p;
    assert.equal(aborted, true);
    assert.equal(status.state, 'fallback');
    assert.match(status.lastError || '', /timed out/i);
  });

  // 23. Last-known-good clock preservation
  await runTest('ST-23', 'preserves last-known-good synchronized anchor when subsequent sync fails', async () => {
    const trueMs = new Date('2026-12-28T15:00:00+05:30').getTime();
    const env = createManualClockEnv(trueMs + 120_000, 1_000);
    let shouldFail = false;

    const svc = new ServerTimeService({
      baseUrl: 'https://api.example.com',
      wallNowMs: env.getWall,
      perfNowMs: env.getPerf,
      setTimeoutFn: env.setTimer,
      clearTimeoutFn: env.clearTimer,
      fetchImpl: makeServerFetchMock(async () => {
        if (shouldFail) return makeJsonResponse({ detail: 'Server busy' }, 503);
        return makeJsonResponse({ server_time: '2026-12-28T15:00:00+05:30' });
      }),
    });

    const s1 = await svc.syncServerTime();
    assert.equal(s1.state, 'synced');
    assert.equal(s1.offsetMs, -120_000);

    shouldFail = true;
    env.advancePerfAndWall(10_000);
    const s2 = await svc.syncServerTime({ force: true });
    assert.equal(s2.state, 'synced');
    assert.equal(s2.isSynced, true);
    assert.equal(s2.offsetMs, -120_000);
    assert.equal(svc.getSyncedNowMs(), trueMs + 10_000);
  });

  // 24. Reconnection synchronization
  await runTest('ST-24', 'window online event resynchronizes clock after network recovery', async () => {
    const registry = createWindowEventRegistry();
    try {
      const trueMs = new Date('2026-12-28T15:00:00+05:30').getTime();
      const env = createManualClockEnv(trueMs, 1_000);
      let serverStep = 0;

      const svc = new ServerTimeService({
        baseUrl: 'https://api.example.com',
        wallNowMs: env.getWall,
        perfNowMs: env.getPerf,
        setTimeoutFn: env.setTimer,
        clearTimeoutFn: env.clearTimer,
        fetchImpl: makeServerFetchMock(async () => {
          serverStep += 1;
          if (serverStep === 1) return makeJsonResponse({}, 503);
          return makeJsonResponse({ server_time: '2026-12-28T15:05:00+05:30' });
        }),
      });

      const stop = svc.initializeLifecycle();
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(svc.getServerClockStatus().state, 'fallback');

      registry.triggerWindow('online');
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(svc.getServerClockStatus().state, 'synced');
      assert.equal(svc.getServerClockStatus().offsetMs, 5 * 60_000);
      stop();
    } finally {
      registry.restore();
    }
  });

  // 25. Concurrent request deduplication
  await runTest('ST-25', 'deduplicates concurrent syncServerTime calls into a single HTTP request', async () => {
    const trueMs = new Date('2026-12-28T10:00:00+05:30').getTime();
    const env = createManualClockEnv(trueMs, 1_000);
    let fetchCount = 0;
    let resolveFetch!: (res: Response) => void;

    const svc = new ServerTimeService({
      baseUrl: 'https://api.example.com',
      wallNowMs: env.getWall,
      perfNowMs: env.getPerf,
      fetchImpl: makeServerFetchMock(
        () =>
          new Promise<Response>((resolve) => {
            fetchCount += 1;
            resolveFetch = resolve;
          }),
      ),
    });

    const calls = [
      svc.syncServerTime(),
      svc.syncServerTime(),
      svc.syncServerTime(),
      svc.syncServerTime(),
    ];
    assert.equal(fetchCount, 1);
    resolveFetch(makeJsonResponse({ server_time: '2026-12-28T10:00:00+05:30' }));
    const results = await Promise.all(calls);
    assert.equal(results.every((r) => r.state === 'synced'), true);
    assert.equal(fetchCount, 1);
  });

  // 26 & 27. React StrictMode double initialization & listener cleanup
  await runTest('ST-26', 'handles React StrictMode mount-unmount-remount cleanly without duplicate fetches', async () => {
    const registry = createWindowEventRegistry();
    try {
      const env = createManualClockEnv(new Date('2026-12-28T10:00:00+05:30').getTime(), 1_000);
      let fetchCalls = 0;
      const svc = new ServerTimeService({
        baseUrl: 'https://api.example.com',
        wallNowMs: env.getWall,
        perfNowMs: env.getPerf,
        setTimeoutFn: env.setTimer,
        clearTimeoutFn: env.clearTimer,
        fetchImpl: makeServerFetchMock(async () => {
          fetchCalls += 1;
          return makeJsonResponse({ server_time: '2026-12-28T10:00:00+05:30' });
        }),
      });

      const stopA = svc.initializeLifecycle();
      const stopB = svc.initializeLifecycle(); // overlapping StrictMode double-mount
      assert.equal(fetchCalls, 1);
      assert.deepEqual(registry.getCounts(), { online: 1, pageshow: 1, visibilitychange: 1 });

      stopA(); // unmounting first strict-mode pass keeps active lifecycle open cleanly
      assert.deepEqual(registry.getCounts(), { online: 1, pageshow: 1, visibilitychange: 1 });

      stopB(); // final unmount removes all listeners and timers
      await new Promise((r) => setTimeout(r, 10));
      assert.deepEqual(registry.getCounts(), { online: 0, pageshow: 0, visibilitychange: 0 });
    } finally {
      registry.restore();
    }
  });

  await runTest('ST-27', 'subscribe and subscribeISTDateChange clean up listeners and timers cleanly', async () => {
    const registry = createWindowEventRegistry();
    try {
      const env = createManualClockEnv(new Date('2026-12-28T10:00:00+05:30').getTime(), 1_000);
      const svc = new ServerTimeService({
        baseUrl: 'https://api.example.com',
        wallNowMs: env.getWall,
        perfNowMs: env.getPerf,
        setTimeoutFn: env.setTimer,
        clearTimeoutFn: env.clearTimer,
        fetchImpl: makeServerFetchMock(async () =>
          makeJsonResponse({ server_time: '2026-12-28T10:00:00+05:30' }),
        ),
      });

      const unsubDate = svc.subscribeISTDateChange(() => {});
      assert.equal(env.activeTimerCount(), 1);
      unsubDate();
      assert.equal(env.activeTimerCount(), 0);
      const stopLifecycle = svc.initializeLifecycle();
      await new Promise((r) => setTimeout(r, 10));
      stopLifecycle();
      assert.deepEqual(registry.getCounts(), { online: 0, pageshow: 0, visibilitychange: 0 });
    } finally {
      registry.restore();
    }
  });

  // 28. Stale asynchronous response protection
  await runTest('ST-28', 'discards slower older response that resolves after a newer forced sync', async () => {
    const tOlder = new Date('2026-12-28T09:00:00+05:30').getTime();
    const tNewer = new Date('2026-12-28T10:00:00+05:30').getTime();
    const env = createManualClockEnv(tNewer, 1_000);

    let resolveOlder!: (r: Response) => void;
    let callIdx = 0;

    const svc = new ServerTimeService({
      baseUrl: 'https://api.example.com',
      wallNowMs: env.getWall,
      perfNowMs: env.getPerf,
      fetchImpl: makeServerFetchMock(() => {
        callIdx += 1;
        if (callIdx === 1) {
          return new Promise<Response>((r) => {
            resolveOlder = r;
          });
        }
        return Promise.resolve(
          makeJsonResponse({ server_time: '2026-12-28T10:00:00+05:30' }),
        );
      }),
    });

    const olderPromise = svc.syncServerTime({ force: true });
    const newerPromise = svc.syncServerTime({ force: true });
    const newerStatus = await newerPromise;
    assert.equal(newerStatus.lastSyncedServerIso, '2026-12-28T10:00:00+05:30');
    assert.equal(svc.getSyncedNowMs(), tNewer);

    resolveOlder(makeJsonResponse({ server_time: '2026-12-28T09:00:00+05:30' }));
    const staleResult = await olderPromise;
    assert.equal(staleResult.lastSyncedServerIso, '2026-12-28T10:00:00+05:30');
    assert.notEqual(svc.getSyncedNowMs(), tOlder);
  });

  // 29. Device wall-clock change AFTER successful sync
  await runTest('ST-29', 'monotonic anchor ignores post-sync device wall-clock jumps while marking discontinuity', async () => {
    const trueMs = new Date('2026-12-28T14:00:00+05:30').getTime();
    const env = createManualClockEnv(trueMs, 1_000);
    const svc = new ServerTimeService({
      baseUrl: 'https://api.example.com',
      wallNowMs: env.getWall,
      perfNowMs: env.getPerf,
      fetchImpl: makeServerFetchMock(async () =>
        makeJsonResponse({ server_time: '2026-12-28T14:00:00+05:30' }),
      ),
    });

    await svc.syncServerTime();
    // Advance monotonic + wall normally by 5 seconds
    env.advancePerfAndWall(5_000);
    assert.equal(svc.getSyncedNowMs(), trueMs + 5_000);
    assert.equal(svc.hasClockDiscontinuity(), false);

    // User manually rewinds OS clock by 3 hours while tab keeps running
    env.setWall(trueMs - 3 * 3600_000);
    assert.equal(svc.hasClockDiscontinuity(), true);
    // Synced clock stays accurate using monotonic elapsed time!
    assert.equal(svc.getSyncedNowMs(), trueMs + 5_000);
  });

  // 30. Existing JWT behavior unaffected
  await runTest('ST-30', 'JWT expiration continues checking UTC Date.now() regardless of server clock offset', async () => {
    const farFutureServer = new Date('2028-01-01T00:00:00+05:30');
    const env = createManualClockEnv(Date.now(), 1_000);
    serverTimeService.resetForTest({
      baseUrl: 'https://api.example.com',
      wallNowMs: env.getWall,
      perfNowMs: env.getPerf,
      fetchImpl: makeServerFetchMock(async () =>
        makeJsonResponse({ server_time: '2028-01-01T00:00:00+05:30' }),
      ),
    });
    await serverTimeService.syncServerTime();
    assert.equal(getTodayISTYMD(), '2028-01-01');

    // Valid token for current Date.now() + 1 hour must stay valid for auth (not expired vs 2028)
    const token = makeFakeJwt(Math.floor(Date.now() / 1000) + 3600);
    assert.equal(isTokenExpired(token), false);
    assert.ok(farFutureServer.getTime() > Date.now());
  });

  // 31. Explicit historical dates remain unchanged
  await runTest('ST-31', 'explicit historical dates and overrides are never shifted by server clock', async () => {
    const env = createManualClockEnv(new Date('2026-12-28T10:00:00+05:30').getTime(), 1_000);
    serverTimeService.resetForTest({
      baseUrl: 'https://api.example.com',
      wallNowMs: env.getWall,
      perfNowMs: env.getPerf,
      fetchImpl: makeServerFetchMock(async () =>
        makeJsonResponse({ server_time: '2026-12-29T10:00:00+05:30' }),
      ),
    });
    await serverTimeService.syncServerTime();

    assert.equal(formatCalendarYMD('2021-05-14', 'dd MMM yyyy'), '14 May 2021');
    assert.equal(formatInstantInIST('2025-07-04T06:00:00Z', 'dd MMM yyyy, hh:mm a'), '04 Jul 2025, 11:30 AM');
    assert.equal(classifyTaskDueDateIST('2026-12-28', 'todo'), 'overdue'); // vs synced 2026-12-29
    assert.equal(classifyTaskDueDateIST('2026-12-28', 'todo', '2026-12-28'), 'due_today'); // explicit override respected
  });

  // 32 & 33. Endpoint shape (no company_slug, no auth, cache: 'no-store') and zero auth side effects on failure
  await runTest('ST-32', 'uses <base>/server-time with no company_slug, no auth headers, and cache no-store', async () => {
    storageMap.set('token', makeFakeJwt(Math.floor(Date.now() / 1000) + 3600));
    storageMap.set('company_slug', 'pvg-pvt-ltd');

    assert.equal(resolveServerTimeEndpoint('https://api-testing.staffly.space/'), 'https://api-testing.staffly.space/server-time');

    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;
    const svc = new ServerTimeService({
      baseUrl: 'https://custom-api.staffly.space/',
      fetchImpl: makeServerFetchMock(async (input, init) => {
        capturedUrl = String(input);
        capturedInit = init;
        return makeJsonResponse({ server_time: '2026-12-28T16:14:48+05:30' });
      }),
    });

    await svc.syncServerTime();
    assert.equal(capturedUrl, 'https://custom-api.staffly.space/server-time');
    assert.equal(capturedInit?.cache, 'no-store');
    assert.equal(capturedInit?.headers, undefined);
  });

  await runTest('ST-33', 'does not clear JWT token or modify session storage when /server-time fails with 401/500', async () => {
    const validJwt = makeFakeJwt(Math.floor(Date.now() / 1000) + 3600);
    storageMap.set('token', validJwt);
    storageMap.set('company_slug', 'pvg-pvt-ltd');

    const svc = new ServerTimeService({
      baseUrl: 'https://api.example.com',
      fetchImpl: makeServerFetchMock(async () => makeJsonResponse({ detail: 'Unauthorized' }, 401)),
    });

    const status = await svc.syncServerTime();
    assert.equal(status.state, 'fallback');
    assert.equal(storageMap.get('token'), validJwt);
    assert.equal(storageMap.get('company_slug'), 'pvg-pvt-ltd');
  });

  // 34. Consumer refresh after initial synchronization & React hook SSR
  await runTest('ST-34', 'notifies consumers and updates React hooks cleanly after synchronization', async () => {
    const trueMs = new Date('2026-12-28T18:00:00+05:30').getTime();
    const env = createManualClockEnv(new Date('2026-12-25T10:00:00+05:30').getTime(), 1_000);
    serverTimeService.resetForTest({
      baseUrl: 'https://api.example.com',
      wallNowMs: env.getWall,
      perfNowMs: env.getPerf,
      fetchImpl: makeServerFetchMock(async () =>
        makeJsonResponse({
          server_time: '2026-12-28T18:00:00+05:30',
          timezone: 'Asia/Kolkata',
          offset: '+05:30',
        }),
      ),
    });

    const updates: ServerClockStatus[] = [];
    const unsub = serverTimeService.subscribe((s) => updates.push(s));

    const HookProbe: React.FC = () => {
      const todayYmd = useISTTodayYMD();
      const clockStatus = useServerClockStatus();
      return React.createElement('div', null, `${todayYmd}:${clockStatus.state}`);
    };

    const preSyncHtml = renderToStaticMarkup(React.createElement(HookProbe));
    assert.equal(preSyncHtml, '<div>2026-12-25:idle</div>');

    await serverTimeService.syncServerTime();
    assert.equal(updates.some((u) => u.state === 'synced'), true);

    const postSyncHtml = renderToStaticMarkup(React.createElement(HookProbe));
    assert.equal(postSyncHtml, '<div>2026-12-28:synced</div>');
    assert.equal(serverTimeService.getSyncedNowMs(), trueMs);
    unsub();
  });

  // 35. Device sleep/resume recovery & staleness threshold
  await runTest('ST-35', 'resynchronizes cleanly on visibility resume when sample is stale or clock jumped', async () => {
    const registry = createWindowEventRegistry();
    try {
      const t0 = new Date('2026-12-28T10:00:00+05:30').getTime();
      const env = createManualClockEnv(t0, 1_000);
      let syncCount = 0;

      const svc = new ServerTimeService({
        baseUrl: 'https://api.example.com',
        wallNowMs: env.getWall,
        perfNowMs: env.getPerf,
        setTimeoutFn: env.setTimer,
        clearTimeoutFn: env.clearTimer,
        staleResyncThresholdMs: 60_000,
        fetchImpl: makeServerFetchMock(async () => {
          syncCount += 1;
          return makeJsonResponse({
            server_time:
              syncCount === 1
                ? '2026-12-28T10:00:00+05:30'
                : '2026-12-28T12:00:00+05:30',
          });
        }),
      });

      const stop = svc.initializeLifecycle();
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(syncCount, 1);

      // Quick tab switch within 10s must NOT spam API
      env.advancePerfAndWall(10_000);
      registry.triggerDocumentVisibility('visible');
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(syncCount, 1);

      // Prolonged sleep (>60s) and resume triggers resync cleanly
      env.advancePerf(5_000); // suppose monotonic timer paused on sleep
      env.setWall(t0 + 2 * 3600_000); // wall jumped 2 hours ahead
      registry.triggerDocumentVisibility('visible');
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(syncCount, 2);
      assert.equal(svc.getSyncedNowMs(), new Date('2026-12-28T12:00:00+05:30').getTime());
      stop();
    } finally {
      registry.restore();
    }
  });

  // 36. Leave notice timing uses synced server clock cleanly
  await runTest('ST-36', 'getLeaveTimingNotice uses synchronized server time by default', async () => {
    const trueMs = new Date('2026-12-28T09:00:00+05:30').getTime(); // 9:00 AM IST (< 2h before 10:00 AM start)
    const wrongDeviceMs = new Date('2026-12-28T06:00:00+05:30').getTime(); // Device thinks 6:00 AM IST
    const env = createManualClockEnv(wrongDeviceMs, 1_000);

    serverTimeService.resetForTest({
      baseUrl: 'https://api.example.com',
      wallNowMs: env.getWall,
      perfNowMs: env.getPerf,
      fetchImpl: makeServerFetchMock(async () =>
        makeJsonResponse({ server_time: '2026-12-28T09:00:00+05:30' }),
      ),
    });
    await serverTimeService.syncServerTime();

    const startDate = new Date(2026, 11, 28);
    const res = getLeaveTimingNotice('sick', startDate, { officeStartTime: '10:00' });
    assert.equal(res.valid, false);
    assert.match(res.error || '', /at least 2 hours before/i);
  });

  console.log(`\nSUMMARY Server Time Phase 6B.2B: ${passed} passed, ${failed} failed (total ${passed + failed})`);
  if (failed > 0) {
    process.exit(1);
  }
}

void run();
