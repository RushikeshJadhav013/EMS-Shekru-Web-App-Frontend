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

import {
  ServerTimeService,
} from '@/services/serverTime';
import {
  classifyTaskDueDateIST,
  getTodayISTYMD,
} from '@/utils/istCalendar';
import {
  countOverdueTasks,
  extractTaskBackendOverdue,
  matchesTaskStatusFilter,
  normalizeBackendOverdueFlag,
  resolveEffectiveTaskStatus,
  resolveTaskDueCategory,
  resolveTaskOverdue,
  stripServerDerivedTaskFields,
} from '@/utils/taskOverdue';
import { buildTaskExportQueryParams } from '@/utils/taskReportExport';
import { apiService } from '@/lib/api';

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    passed += 1;
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL ${name}`);
    console.error(err);
  }
}

async function run(): Promise<void> {
  const root = process.cwd();

  await test('[OVERDUE-01] backend is_overdue: true with past due_date resolves overdue', () => {
    const task = {
      status: 'Pending',
      due_date: '2026-12-20',
      is_overdue: true,
    };
    assert.equal(resolveTaskOverdue(task, { todayISTOverride: '2026-12-29' }), true);
    assert.equal(resolveTaskDueCategory(task, { todayISTOverride: '2026-12-29' }), 'overdue');
    assert.equal(resolveEffectiveTaskStatus(task, { todayISTOverride: '2026-12-29' }), 'overdue');
  });

  await test('[OVERDUE-02] backend is_overdue: false with due_date equal to todayIST is not overdue', () => {
    const task = {
      status: 'Pending',
      due_date: '2026-12-29',
      is_overdue: false,
    };
    assert.equal(resolveTaskOverdue(task, { todayISTOverride: '2026-12-29' }), false);
    assert.equal(resolveTaskDueCategory(task, { todayISTOverride: '2026-12-29' }), 'due_today');
    assert.equal(resolveEffectiveTaskStatus(task, { todayISTOverride: '2026-12-29' }), 'todo');
  });

  await test('[OVERDUE-03] explicit backend is_overdue: false is never overridden when due_date is in the past', () => {
    const task = {
      status: 'Pending',
      due_date: '2026-12-10',
      is_overdue: false,
    };
    assert.equal(resolveTaskOverdue(task, { todayISTOverride: '2026-12-29' }), false);
    assert.equal(resolveEffectiveTaskStatus(task, { todayISTOverride: '2026-12-29' }), 'todo');
  });

  await test('[OVERDUE-04] explicit backend is_overdue: false overrides stale Overdue status string', () => {
    const task = {
      status: 'Overdue',
      due_date: '2026-12-10',
      is_overdue: false,
    };
    assert.equal(resolveTaskOverdue(task, { todayISTOverride: '2026-12-29' }), false);
    assert.equal(resolveEffectiveTaskStatus(task, { todayISTOverride: '2026-12-29' }), 'todo');
  });

  await test('[OVERDUE-05] explicit backend is_overdue: true overrides due_date today, future, or missing', () => {
    assert.equal(
      resolveTaskOverdue(
        { status: 'Pending', due_date: '2026-12-29', is_overdue: true },
        { todayISTOverride: '2026-12-29' },
      ),
      true,
    );
    assert.equal(
      resolveTaskOverdue(
        { status: 'In Progress', due_date: '2027-01-15', is_overdue: true },
        { todayISTOverride: '2026-12-29' },
      ),
      true,
    );
    assert.equal(
      resolveTaskOverdue(
        { status: 'Pending', due_date: null, is_overdue: true },
        { todayISTOverride: '2026-12-29' },
      ),
      true,
    );
  });

  await test('[OVERDUE-06] backend is_overdue: null with past due_date falls back to IST calendar calculation', () => {
    const task = {
      status: 'Pending',
      due_date: '2026-12-28',
      is_overdue: null,
    };
    assert.equal(resolveTaskOverdue(task, { todayISTOverride: '2026-12-29' }), true);
    assert.equal(resolveTaskDueCategory(task, { todayISTOverride: '2026-12-29' }), 'overdue');
  });

  await test('[OVERDUE-07] backend is_overdue: null with due_date equal to todayIST falls back as due_today (non-overdue)', () => {
    const task = {
      status: 'Pending',
      due_date: '2026-12-29',
      is_overdue: null,
    };
    assert.equal(resolveTaskOverdue(task, { todayISTOverride: '2026-12-29' }), false);
    assert.equal(resolveTaskDueCategory(task, { todayISTOverride: '2026-12-29' }), 'due_today');
  });

  await test('[OVERDUE-08] omitted is_overdue (undefined legacy payload) with past due_date falls back to IST overdue', () => {
    const task = {
      status: 'In Progress',
      due_date: '2026-12-25',
    };
    assert.equal(resolveTaskOverdue(task, { todayISTOverride: '2026-12-29' }), true);
    assert.equal(resolveEffectiveTaskStatus(task, { todayISTOverride: '2026-12-29' }), 'overdue');
  });

  await test('[OVERDUE-09] omitted is_overdue with future due_date remains upcoming and not overdue', () => {
    const task = {
      status: 'Pending',
      due_date: '2026-12-31',
    };
    assert.equal(resolveTaskOverdue(task, { todayISTOverride: '2026-12-29' }), false);
    assert.equal(resolveTaskDueCategory(task, { todayISTOverride: '2026-12-29' }), 'upcoming');
  });

  await test('[OVERDUE-10] string "false" never coerces to true via Boolean(value) truthiness', () => {
    assert.equal(normalizeBackendOverdueFlag('false'), undefined);
    const futureTask = {
      status: 'Pending',
      due_date: '2026-12-29',
      is_overdue: 'false' as unknown as boolean,
    };
    assert.equal(resolveTaskOverdue(futureTask, { todayISTOverride: '2026-12-29' }), false);
  });

  await test('[OVERDUE-11] malformed non-boolean backend values safely trigger null/undefined fallback', () => {
    for (const badVal of ['true', '1', '0', 1, 0, {}, [], Number.NaN]) {
      assert.equal(normalizeBackendOverdueFlag(badVal), undefined);
    }
    const pastMalformed = {
      status: 'Pending',
      due_date: '2026-12-28',
      is_overdue: 'not-a-bool' as unknown as boolean,
    };
    assert.equal(resolveTaskOverdue(pastMalformed, { todayISTOverride: '2026-12-29' }), true);
  });

  await test('[OVERDUE-12] strict distinction preserved between false, null, and undefined', () => {
    assert.strictEqual(normalizeBackendOverdueFlag(false), false);
    assert.strictEqual(normalizeBackendOverdueFlag(true), true);
    assert.strictEqual(normalizeBackendOverdueFlag(null), null);
    assert.strictEqual(normalizeBackendOverdueFlag(undefined), undefined);

    assert.strictEqual(extractTaskBackendOverdue({ is_overdue: false }), false);
    assert.strictEqual(extractTaskBackendOverdue({ is_overdue: null }), null);
    assert.strictEqual(extractTaskBackendOverdue({}), undefined);
  });

  await test('[OVERDUE-13] snake_case is_overdue takes deterministic precedence over camelCase isOverdue', () => {
    assert.strictEqual(
      extractTaskBackendOverdue({ is_overdue: false, isOverdue: true }),
      false,
    );
    assert.strictEqual(
      extractTaskBackendOverdue({ is_overdue: null, isOverdue: true }),
      true,
    );
    assert.strictEqual(
      extractTaskBackendOverdue({ isOverdue: false }),
      false,
    );
  });

  await test('[OVERDUE-14] Completed and Done tasks are never marked overdue regardless of past due date', () => {
    for (const status of ['Completed', 'completed', 'Done', 'done']) {
      assert.equal(
        resolveTaskOverdue({ status, due_date: '2025-01-01', is_overdue: undefined }, { todayISTOverride: '2026-12-29' }),
        false,
      );
      assert.equal(
        resolveTaskOverdue({ status, due_date: '2025-01-01', is_overdue: true }, { todayISTOverride: '2026-12-29' }),
        false,
      );
      assert.equal(
        resolveTaskDueCategory({ status, due_date: '2025-01-01' }, { todayISTOverride: '2026-12-29' }),
        'completed',
      );
    }
  });

  await test('[OVERDUE-15] Cancelled and Canceled tasks never become overdue through fallback or boolean override', () => {
    for (const status of ['Cancelled', 'cancelled', 'Canceled']) {
      assert.equal(
        resolveTaskOverdue({ status, due_date: '2025-05-01' }, { todayISTOverride: '2026-12-29' }),
        false,
      );
      assert.equal(
        resolveTaskDueCategory({ status, due_date: '2025-05-01' }, { todayISTOverride: '2026-12-29' }),
        'cancelled',
      );
    }
  });

  await test('[OVERDUE-16] Archived tasks never become overdue through fallback', () => {
    assert.equal(
      resolveTaskOverdue({ status: 'Archived', due_date: '2025-05-01' }, { todayISTOverride: '2026-12-29' }),
      false,
    );
    assert.equal(
      resolveTaskDueCategory({ status: 'archived', due_date: '2025-05-01' }, { todayISTOverride: '2026-12-29' }),
      'archived',
    );
  });

  await test('[OVERDUE-17] legacy Overdue status without is_overdue resolves true, while is_overdue: false overrides it', () => {
    assert.equal(
      resolveTaskOverdue({ status: 'Overdue', due_date: '2026-12-29' }, { todayISTOverride: '2026-12-29' }),
      true,
    );
    assert.equal(
      resolveTaskOverdue({ status: 'Overdue', due_date: '2026-12-20', is_overdue: false }, { todayISTOverride: '2026-12-29' }),
      false,
    );
  });

  await test('[OVERDUE-18] due_date timestamps within same IST day remain due_today and non-overdue in fallback', () => {
    const startOfIST = { status: 'Pending', due_date: '2026-12-29T00:00:00+05:30', is_overdue: null };
    const endOfIST = { status: 'Pending', due_date: '2026-12-29T23:59:59+05:30', is_overdue: null };
    assert.equal(resolveTaskOverdue(startOfIST, { todayISTOverride: '2026-12-29' }), false);
    assert.equal(resolveTaskOverdue(endOfIST, { todayISTOverride: '2026-12-29' }), false);
    assert.equal(classifyTaskDueDateIST('2026-12-29T23:59:59+05:30', 'Pending', '2026-12-29'), 'due_today');
  });

  await test('[OVERDUE-19] UTC late-evening instant (19:00Z = 00:30+05:30 next IST day) rolls yesterday task to overdue in IST', () => {
    const utcInstantNextIST = new Date('2026-12-29T19:00:00Z');
    const istToday = getTodayISTYMD(utcInstantNextIST);
    assert.equal(istToday, '2026-12-30');

    const dec29Task = { status: 'Pending', due_date: '2026-12-29', is_overdue: null };
    assert.equal(resolveTaskOverdue(dec29Task, { todayISTOverride: istToday }), true);
  });

  await test('[OVERDUE-20] skewed browser device clock cannot prematurely mark today IST task overdue when ServerTimeService syncs server IST time', async () => {
    const actualWall = Date.UTC(2026, 11, 29, 10, 0, 0); // 2026-12-29 15:30 IST
    const skewedDeviceWall = Date.UTC(2026, 11, 30, 10, 0, 0); // device wrongly says Dec 30
    const perfNow = 1000;
    const service = new ServerTimeService({
      wallNowMs: () => skewedDeviceWall,
      perfNowMs: () => perfNow,
      fetchImpl: (async () => ({
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => ({
          server_time: '2026-12-29T15:30:00+05:30',
          timezone: 'Asia/Kolkata',
          offset: '+05:30',
        }),
      })) as unknown as typeof fetch,
    });

    await service.syncServerTime({ force: true });
    const syncedToday = getTodayISTYMD(service.getSyncedNowDate());
    assert.equal(syncedToday, '2026-12-29');
    assert.equal(Math.abs(service.getSyncedNowMs() - actualWall) < 50, true);
    assert.equal(
      resolveTaskOverdue({ status: 'Pending', due_date: '2026-12-29', is_overdue: null }, { todayISTOverride: syncedToday }),
      false,
    );
    service.resetForTest();
  });

  await test('[OVERDUE-21] IST midnight rollover triggers ServerTimeService IST date listeners once per new day', async () => {
    // 2026-12-29T23:59:30+05:30 = 2026-12-29T18:29:30Z
    const serverWallAt235930 = Date.UTC(2026, 11, 29, 18, 29, 30);
    let perfNow = 5000;
    let currentServerTime = '2026-12-29T23:59:30+05:30';
    const service = new ServerTimeService({
      wallNowMs: () => serverWallAt235930 + (perfNow - 5000),
      perfNowMs: () => perfNow,
      fetchImpl: (async () => ({
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => ({
          server_time: currentServerTime,
          timezone: 'Asia/Kolkata',
          offset: '+05:30',
        }),
      })) as unknown as typeof fetch,
    });

    const observedDates: string[] = [];
    const unsubscribe = service.subscribeISTDateChange((ymd) => observedDates.push(ymd));
    await service.syncServerTime({ force: true });
    assert.equal(getTodayISTYMD(service.getSyncedNowDate()), '2026-12-29');

    // Cross IST midnight (+40s -> 2026-12-30T00:00:10+05:30)
    perfNow += 40_000;
    currentServerTime = '2026-12-30T00:00:10+05:30';
    await service.syncServerTime({ force: true });
    assert.equal(observedDates.includes('2026-12-30'), true);
    assert.equal(observedDates.filter((d) => d === '2026-12-30').length, 1);

    const dec29Fallback = { status: 'Pending', due_date: '2026-12-29', is_overdue: null };
    assert.equal(resolveTaskOverdue(dec29Fallback, { todayISTOverride: '2026-12-30' }), true);
    unsubscribe();
    service.resetForTest();
  });

  await test('[OVERDUE-22] explicit backend is_overdue: false stays false at midnight until backend refresh returns true', () => {
    const preRefresh = { status: 'Pending', due_date: '2026-12-29', is_overdue: false };
    assert.equal(resolveTaskOverdue(preRefresh, { todayISTOverride: '2026-12-30' }), false);

    const postRefresh = { status: 'Pending', due_date: '2026-12-29', is_overdue: true };
    assert.equal(resolveTaskOverdue(postRefresh, { todayISTOverride: '2026-12-30' }), true);
  });

  await test('[OVERDUE-23] resolveEffectiveTaskStatus keeps in-progress when is_overdue is false and elevates when true', () => {
    assert.equal(
      resolveEffectiveTaskStatus(
        { status: 'In Progress', due_date: '2026-12-01', is_overdue: false },
        { todayISTOverride: '2026-12-29' },
      ),
      'in-progress',
    );
    assert.equal(
      resolveEffectiveTaskStatus(
        { status: 'In Progress', due_date: '2026-12-31', is_overdue: true },
        { todayISTOverride: '2026-12-29' },
      ),
      'overdue',
    );
  });

  await test('[OVERDUE-24] countOverdueTasks matches resolved overdue rules across mixed task list', () => {
    const mixed = [
      { status: 'Pending', due_date: '2026-12-20', is_overdue: false }, // false
      { status: 'Pending', due_date: '2026-12-31', is_overdue: true }, // true
      { status: 'In Progress', due_date: '2026-12-25', is_overdue: null }, // true (fallback)
      { status: 'Completed', due_date: '2026-12-01', is_overdue: null }, // false
      { status: 'Cancelled', due_date: '2026-12-01', is_overdue: undefined }, // false
      { status: 'Archived', due_date: '2026-12-01', is_overdue: undefined }, // false
      { status: 'Pending', due_date: '2026-12-29', is_overdue: undefined }, // false (due_today)
    ];
    assert.equal(countOverdueTasks(mixed, { todayISTOverride: '2026-12-29' }), 2);
  });

  await test('[OVERDUE-25] matchesTaskStatusFilter filters Overdue and non-overdue statuses consistently', () => {
    const pastNonOverdue = { status: 'Pending', due_date: '2026-12-10', is_overdue: false };
    const todayExplicitOverdue = { status: 'Pending', due_date: '2026-12-29', is_overdue: true };
    assert.equal(matchesTaskStatusFilter(pastNonOverdue, 'overdue', { todayISTOverride: '2026-12-29' }), false);
    assert.equal(matchesTaskStatusFilter(pastNonOverdue, 'todo', { todayISTOverride: '2026-12-29' }), true);
    assert.equal(matchesTaskStatusFilter(todayExplicitOverdue, 'overdue', { todayISTOverride: '2026-12-29' }), true);
    assert.equal(matchesTaskStatusFilter(todayExplicitOverdue, 'todo', { todayISTOverride: '2026-12-29' }), false);
  });

  await test('[OVERDUE-26] stripServerDerivedTaskFields removes is_overdue and isOverdue without touching task fields', () => {
    const cleaned = stripServerDerivedTaskFields({
      title: 'Fix release',
      due_date: '2026-12-30',
      is_overdue: true,
      isOverdue: true,
      priority: 'High',
    });
    assert.deepEqual(cleaned, {
      title: 'Fix release',
      due_date: '2026-12-30',
      priority: 'High',
    });
    assert.equal('is_overdue' in cleaned, false);
    assert.equal('isOverdue' in cleaned, false);
  });

  await test('[OVERDUE-27] apiService.updateTask never forwards is_overdue or isOverdue in PUT payload', async () => {
    resetBrowserEnvMocks();
    storageMap.set('authToken', makeFakeJwt(3600));
    storageMap.set('company_slug', 'pvg-pvt-ltd');

    let capturedBody: Record<string, unknown> | null = null;
    const prevFetch = globalThis.fetch;
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body || '{}'));
      const payload = JSON.stringify({ task_id: 99, title: 'Updated', is_overdue: false });
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        text: async () => payload,
        json: async () => JSON.parse(payload),
      } as unknown as Response;
    }) as typeof fetch;

    try {
      await apiService.updateTask(99, {
        title: 'Updated',
        due_date: '2026-12-31',
        is_overdue: true,
        isOverdue: true,
      });
      assert.ok(capturedBody);
      assert.equal('is_overdue' in capturedBody, false);
      assert.equal('isOverdue' in capturedBody, false);
      assert.equal(capturedBody.title, 'Updated');
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  await test('[OVERDUE-28] apiService.assignBulkTasks never forwards is_overdue or isOverdue in POST payload', async () => {
    resetBrowserEnvMocks();
    storageMap.set('authToken', makeFakeJwt(3600));
    storageMap.set('company_slug', 'pvg-pvt-ltd');

    let capturedBody: Record<string, unknown> | null = null;
    const prevFetch = globalThis.fetch;
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body || '{}'));
      const payload = JSON.stringify({ tasks: [] });
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        text: async () => payload,
        json: async () => JSON.parse(payload),
      } as unknown as Response;
    }) as typeof fetch;

    try {
      await apiService.assignBulkTasks({
        title: 'Bulk Task',
        due_date: '2026-12-31',
        assigned_to_ids: [10],
        project_id: 4,
        is_overdue: false,
      } as Parameters<typeof apiService.assignBulkTasks>[0]);
      assert.ok(capturedBody);
      assert.equal('is_overdue' in capturedBody, false);
      assert.equal('isOverdue' in capturedBody, false);
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  await test('[OVERDUE-29] taskReportExport preserves backend status_filter=Overdue contract without local override', () => {
    const query = buildTaskExportQueryParams({
      status_filter: 'overdue',
      format: 'pdf',
    });
    assert.equal(query.get('status_filter'), 'Overdue');
    assert.equal(query.get('format'), 'pdf');
  });

  await test('[OVERDUE-30] TeamLead upcoming deadlines exclude is_overdue: true even when due_date >= todayIST', () => {
    const todayYmd = '2026-12-29';
    const items = [
      { id: 1, status: 'Pending', due_date: '2026-12-29', is_overdue: true },
      { id: 2, status: 'Pending', due_date: '2026-12-29', is_overdue: false },
      { id: 3, status: 'In Progress', due_date: '2026-12-30', is_overdue: null },
    ];
    const upcoming = items.filter((t) => {
      if (resolveTaskOverdue(t, { todayISTOverride: todayYmd })) return false;
      return Boolean(t.due_date && t.due_date >= todayYmd);
    });
    assert.deepEqual(
      upcoming.map((t) => t.id),
      [2, 3],
    );
  });

  await test('[OVERDUE-31] editing deadline forward with response lacking is_overdue clears prior overdue state cleanly', () => {
    const beforeEdit = { status: 'Pending', due_date: '2026-12-20', is_overdue: true };
    assert.equal(resolveTaskOverdue(beforeEdit, { todayISTOverride: '2026-12-29' }), true);

    const afterEditResponse = { status: 'Pending', due_date: '2026-12-31' };
    assert.equal(resolveTaskOverdue(afterEditResponse, { todayISTOverride: '2026-12-29' }), false);
    assert.equal(resolveEffectiveTaskStatus(afterEditResponse, { todayISTOverride: '2026-12-29' }), 'todo');
  });

  await test('[OVERDUE-32] missing due_date returns false without is_overdue and true only when backend is_overdue is true', () => {
    assert.equal(
      resolveTaskOverdue({ status: 'Pending', due_date: '' }, { todayISTOverride: '2026-12-29' }),
      false,
    );
    assert.equal(
      resolveTaskDueCategory({ status: 'Pending', due_date: null }, { todayISTOverride: '2026-12-29' }),
      'none',
    );
    assert.equal(
      resolveTaskOverdue({ status: 'Pending', due_date: '', is_overdue: true }, { todayISTOverride: '2026-12-29' }),
      true,
    );
  });

  await test('[OVERDUE-33] src/types/index.ts Task interface includes optional isOverdue and is_overdue fields', () => {
    const src = fs.readFileSync(path.join(root, 'src/types/index.ts'), 'utf8');
    assert.match(src, /isOverdue\?:\s*boolean \| null;/);
    assert.match(src, /is_overdue\?:\s*boolean \| null;/);
  });

  await test('[OVERDUE-34] TaskManagement.tsx BackendTask maps is_overdue and subscribes to useISTTodayYMD rollover', () => {
    const src = fs.readFileSync(path.join(root, 'src/pages/tasks/TaskManagement.tsx'), 'utf8');
    assert.match(src, /is_overdue\?:\s*boolean \| null;/);
    assert.equal(src.includes('extractTaskBackendOverdue'), true);
    assert.equal(src.includes('resolveEffectiveTaskStatus'), true);
    assert.equal(src.includes('resolveTaskOverdue'), true);
    assert.equal(src.includes('useISTTodayYMD'), true);
    assert.equal(src.includes('lastISTDateRef'), true);
  });

  await test('[OVERDUE-35] TaskManagement.tsx removes unconditional client classifyTaskDueDateIST overwrite on task fetch', () => {
    const src = fs.readFileSync(path.join(root, 'src/pages/tasks/TaskManagement.tsx'), 'utf8');
    assert.equal(src.includes('classifyTaskDueDateIST'), false);
    assert.equal(src.includes('resolvedTasks'), true);
    assert.equal(src.includes('isTaskOverdue(selectedTask)'), true);
  });

  await test('[OVERDUE-36] ProjectManagement.tsx integrates is_overdue in ProjectTask, TaskRow, ProjectCard, and status lock', () => {
    const src = fs.readFileSync(path.join(root, 'src/pages/projects/ProjectManagement.tsx'), 'utf8');
    assert.match(src, /is_overdue\?:\s*boolean \| null;/);
    assert.equal(src.includes('extractTaskBackendOverdue'), true);
    assert.equal(src.includes('resolveEffectiveTaskStatus'), true);
    assert.equal(src.includes('resolveTaskOverdue'), true);
    assert.equal(src.includes('useISTTodayYMD'), true);
    assert.equal(src.includes('classifyTaskDueDateIST'), false);
  });

  await test('[OVERDUE-37] EmployeeDashboard.tsx uses resolveTaskOverdue & resolveTaskDueCategory and preserves backend counts', () => {
    const src = fs
      .readFileSync(path.join(root, 'src/pages/employee/EmployeeDashboard.tsx'), 'utf8')
      .replace(/\r\n/g, '\n');
    assert.equal(src.includes('resolveTaskOverdue'), true);
    assert.equal(src.includes('resolveTaskDueCategory'), true);
    assert.equal(src.includes('if (tasksAssigned === 0 && tasksData.length > 0)'), true);
    assert.equal(src.includes('loadDashboard();\n  }, [syncedTodayYMD])'), true);
  });

  await test('[OVERDUE-38] TeamLeadDashboard, AdminDashboard, ManagerDashboard, and TaskDeadlineWarnings wire IST rollover', () => {
    const tl = fs.readFileSync(path.join(root, 'src/pages/team_lead/TeamLeadDashboard.tsx'), 'utf8');
    const ad = fs.readFileSync(path.join(root, 'src/pages/admin/AdminDashboard.tsx'), 'utf8');
    const mg = fs.readFileSync(path.join(root, 'src/pages/manager/ManagerDashboard.tsx'), 'utf8');
    const dw = fs.readFileSync(path.join(root, 'src/components/tasks/TaskDeadlineWarnings.tsx'), 'utf8');
    assert.equal(tl.includes('resolveTaskOverdue'), true);
    assert.equal(tl.includes('syncedTodayYMD'), true);
    assert.equal(ad.includes('[user, syncedTodayYMD]'), true);
    assert.equal(mg.includes('[loadDashboardData, syncedTodayYMD]'), true);
    assert.equal(dw.includes('[isOpen, user?.id, userId, syncedTodayYMD]'), true);
  });

  await test('[OVERDUE-39] TaskManagement.tsx reassign reset clears stale is_overdue carryover', () => {
    const src = fs.readFileSync(path.join(root, 'src/pages/tasks/TaskManagement.tsx'), 'utf8');
    assert.equal(src.includes('resetBackendOverdue'), true);
    assert.equal(src.includes("rawStatus: \"todo\""), true);
  });

  await test('[OVERDUE-40] Check-In / Check-Out protected attendance files remain untouched by taskOverdue integration', () => {
    const ws = fs.readFileSync(path.join(root, 'src/components/attendance/WorkSummaryDialog.tsx'), 'utf8');
    const al = fs.readFileSync(path.join(root, 'src/components/attendance/AttendanceWithLocation.tsx'), 'utf8');
    assert.equal(ws.includes('taskOverdue'), false);
    assert.equal(al.includes('taskOverdue'), false);
  });

  console.log(`\nPhase 6B.5A Task Overdue tests: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    process.exit(1);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
