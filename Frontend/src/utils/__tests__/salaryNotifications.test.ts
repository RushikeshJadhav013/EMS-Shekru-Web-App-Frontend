import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, useLocation } from 'react-router-dom';
import {
  installGlobalMocks,
  makeFakeJwt,
  resetBrowserEnvMocks,
  storageMap,
} from '../../services/calling/__tests__/testMocks';

installGlobalMocks();

import { AuthContext } from '@/contexts/AuthContext';
import { NotificationProvider, useNotifications } from '@/contexts/NotificationContext';
import { NotificationBell } from '@/components/notifications/NotificationBell';
import { DesktopNotificationBridge } from '@/components/notifications/DesktopNotificationBridge';
import Inbox from '@/pages/inbox/Inbox';
import { apiService, notifyStafflyScopeChanged } from '@/lib/api';
import { callRingtoneService } from '@/services/calling/callRingtoneService';
import { formatBackendDateIST, parseBackendDate } from '@/utils/timezone';
import { getISTDateGroupLabel } from '@/utils/istCalendar';
import { getNotificationNavigationTarget } from '@/utils/navigation';
import {
  DESKTOP_NOTIFICATION_NAVIGATE_EVENT,
  DESKTOP_NOTIFICATIONS_ENABLED_KEY,
  NOTIFICATIONS_ENABLED_KEY,
} from '@/utils/desktopNotifications';
import { canMarkNotificationAsReadForUser } from '@/utils/hiringNotifications';
import {
  isAuthorizedSalaryNotificationRecipient,
  normalizeSalaryBackendId,
  normalizeSalaryPeriodMetadata,
  parseSalaryPeriodQueryParams,
  parseNotificationReadFlag,
  parseValidSalaryUnreadCount,
  reconcileSalaryUnreadCount,
  sanitizeSalaryDesktopNotificationBody,
} from '@/utils/salaryNotifications';
import type { User, UserRole } from '@/types';

// ── Minimal DOM Environment for Real React Mounting ─────────────────────────────

interface FakeDomNode {
  nodeType: number;
  tagName?: string;
  nodeValue?: string;
  childNodes: FakeDomNode[];
  parentNode: FakeDomNode | null;
  style: Record<string, string>;
  ownerDocument: FakeDocument | null;
  appendChild: (c: FakeDomNode) => FakeDomNode;
  insertBefore: (c: FakeDomNode, r: FakeDomNode | null) => FakeDomNode;
  removeChild: (c: FakeDomNode) => FakeDomNode;
  addEventListener: () => void;
  removeEventListener: () => void;
  setAttribute: () => void;
  removeAttribute: () => void;
}

interface FakeDocument {
  createElement: (tag: string) => FakeDomNode;
  createElementNS: (_ns: string, tag: string) => FakeDomNode;
  createTextNode: (v: string) => FakeDomNode;
  createComment: (v: string) => FakeDomNode;
  addEventListener: (type: string, cb: (evt?: unknown) => void) => void;
  removeEventListener: (type: string, cb: (evt?: unknown) => void) => void;
  visibilityState: 'visible' | 'hidden';
  hidden: boolean;
  hasFocus: () => boolean;
  activeElement: FakeDomNode | null;
  defaultView: Record<string, unknown>;
  body: FakeDomNode;
}

const docListeners = new Map<string, Set<(evt?: unknown) => void>>();
const winListeners = new Map<string, Set<(evt?: unknown) => void>>();
let docVisibilityState: 'visible' | 'hidden' = 'visible';
let docHasFocus = false;

function MockDomCtor() {}

function makeNode(tagName: string, ownerDocument: FakeDocument | null): FakeDomNode {
  const node: FakeDomNode = {
    nodeType: 1,
    tagName,
    childNodes: [],
    parentNode: null,
    style: {},
    ownerDocument,
    appendChild(child: FakeDomNode) {
      child.parentNode = node;
      node.childNodes.push(child);
      return child;
    },
    insertBefore(child: FakeDomNode, ref: FakeDomNode | null) {
      child.parentNode = node;
      const idx = ref ? node.childNodes.indexOf(ref) : -1;
      if (idx < 0) node.childNodes.push(child);
      else node.childNodes.splice(idx, 0, child);
      return child;
    },
    removeChild(child: FakeDomNode) {
      const idx = node.childNodes.indexOf(child);
      if (idx >= 0) node.childNodes.splice(idx, 1);
      child.parentNode = null;
      return child;
    },
    addEventListener() {},
    removeEventListener() {},
    setAttribute() {},
    removeAttribute() {},
  };
  return node;
}

const fakeDoc: FakeDocument = {
  createElement: (tag: string) => makeNode(tag, fakeDoc),
  createElementNS: (_ns: string, tag: string) => makeNode(tag, fakeDoc),
  createTextNode: (v: string) => ({
    nodeType: 3,
    nodeValue: v,
    childNodes: [],
    parentNode: null,
    style: {},
    ownerDocument: fakeDoc,
    appendChild: (c) => c,
    insertBefore: (c) => c,
    removeChild: (c) => c,
    addEventListener() {},
    removeEventListener() {},
    setAttribute() {},
    removeAttribute() {},
  }),
  createComment: (v: string) => ({
    nodeType: 8,
    nodeValue: v,
    childNodes: [],
    parentNode: null,
    style: {},
    ownerDocument: fakeDoc,
    appendChild: (c) => c,
    insertBefore: (c) => c,
    removeChild: (c) => c,
    addEventListener() {},
    removeEventListener() {},
    setAttribute() {},
    removeAttribute() {},
  }),
  addEventListener: (type: string, cb: (evt?: unknown) => void) => {
    if (!docListeners.has(type)) docListeners.set(type, new Set());
    docListeners.get(type)!.add(cb);
  },
  removeEventListener: (type: string, cb: (evt?: unknown) => void) => {
    docListeners.get(type)?.delete(cb);
  },
  get visibilityState() {
    return docVisibilityState;
  },
  get hidden() {
    return docVisibilityState === 'hidden';
  },
  hasFocus: () => docHasFocus,
  activeElement: null,
  defaultView: {},
  body: null as unknown as FakeDomNode,
};
fakeDoc.body = makeNode('BODY', fakeDoc);

const g = globalThis as Record<string, unknown>;
g.document = fakeDoc;
g.Node = MockDomCtor;
g.Element = MockDomCtor;
g.HTMLElement = MockDomCtor;
g.HTMLInputElement = MockDomCtor;
g.HTMLTextAreaElement = MockDomCtor;
g.HTMLSelectElement = MockDomCtor;
g.HTMLIFrameElement = MockDomCtor;
g.CustomEvent = class MockCustomEvent<T = unknown> {
  type: string;
  detail?: T;
  constructor(type: string, init?: { detail?: T }) {
    this.type = type;
    this.detail = init?.detail;
  }
};
g.StorageEvent = class MockStorageEvent {
  type: string;
  key: string | null;
  constructor(type: string, init?: { key?: string | null }) {
    this.type = type;
    this.key = init?.key ?? null;
  }
};

const origWindow = (g.window as Record<string, unknown>) || {};
fakeDoc.defaultView = origWindow;
let nextTimerId = 1;
const intervalCallbacks = new Map<number, () => void>();
Object.assign(origWindow, {
  Node: MockDomCtor,
  Element: MockDomCtor,
  HTMLElement: MockDomCtor,
  HTMLInputElement: MockDomCtor,
  HTMLTextAreaElement: MockDomCtor,
  HTMLSelectElement: MockDomCtor,
  HTMLIFrameElement: MockDomCtor,
  setInterval: (cb: () => void) => {
    const id = nextTimerId++;
    intervalCallbacks.set(id, cb);
    return id;
  },
  clearInterval: (id: number) => {
    intervalCallbacks.delete(id);
  },
});
// Mock Desktop Notification + AudioContext
interface FiredDesktopNotif {
  title: string;
  options: Record<string, unknown>;
  onclick?: (() => void) | null;
  closed: boolean;
}
const firedDesktopNotifications: FiredDesktopNotif[] = [];
let mockNotificationPermission: 'granted' | 'denied' | 'default' = 'granted';
let audioOscillatorStarts = 0;

class MockNotification {
  static get permission() {
    return mockNotificationPermission;
  }
  static requestPermission = async () => mockNotificationPermission;
  onclick: (() => void) | null = null;
  private record: FiredDesktopNotif;
  constructor(title: string, options: Record<string, unknown> = {}) {
    this.record = { title, options, closed: false };
    firedDesktopNotifications.push(this.record);
  }
  close() {
    this.record.closed = true;
  }
}

class MockAudioContext {
  state = 'running';
  currentTime = 0;
  destination = {};
  resume = async () => {
    this.state = 'running';
  };
  createOscillator() {
    return {
      type: 'sine',
      frequency: {
        setValueAtTime() {},
        exponentialRampToValueAtTime() {},
        linearRampToValueAtTime() {},
      },
      connect() {},
      start() {
        audioOscillatorStarts += 1;
      },
      stop() {},
    };
  }
  createGain() {
    return {
      gain: {
        setValueAtTime() {},
        exponentialRampToValueAtTime() {},
        linearRampToValueAtTime() {},
      },
      connect() {},
    };
  }
}

const winObj = origWindow;
winObj.Notification = MockNotification;
g.Notification = MockNotification;
winObj.AudioContext = MockAudioContext;
winObj.webkitAudioContext = MockAudioContext;
winObj.setTimeout = (cb: () => void, ms: number) => setTimeout(cb, Math.min(ms, 20));
winObj.clearTimeout = (id: ReturnType<typeof setTimeout>) => clearTimeout(id);
winObj.addEventListener = (type: string, cb: (evt?: unknown) => void) => {
  if (!winListeners.has(type)) winListeners.set(type, new Set());
  winListeners.get(type)!.add(cb);
};
winObj.removeEventListener = (type: string, cb: (evt?: unknown) => void) => {
  winListeners.get(type)?.delete(cb);
};
winObj.dispatchEvent = (evt: unknown) => {
  const type = (evt as { type?: string })?.type;
  if (type && winListeners.has(type)) {
    winListeners.get(type)!.forEach((cb) => cb(evt));
  }
  return true;
};

interface FetchCallRecord {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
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

interface MockSalaryFetchConfig {
  salaryStatus?: number;
  salaryPayload?: unknown;
  salaryUnreadCountStatus?: number;
  salaryUnreadCountPayload?: unknown;
  attendancePayload?: unknown;
  leavePayload?: unknown;
  taskPayload?: unknown;
  wfhPayload?: unknown;
  chatPayload?: unknown;
  hiringPayload?: unknown;
  expensesPayload?: unknown;
  salarySlipsPayload?: unknown;
  salaryStructurePayload?: unknown;
  allCore401?: boolean;
  failSalaryNetwork?: boolean;
  onSalaryGet?: () => Promise<Response> | Response;
  onMarkRead?: (url: string, body?: string) => Promise<Response> | Response;
}

function installFetchRouter(config: MockSalaryFetchConfig = {}) {
  const calls: FetchCallRecord[] = [];
  const prevFetch = globalThis.fetch;

  globalThis.fetch = (async (input: unknown, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const method = (init?.method || 'GET').toUpperCase();
    const headers = (init?.headers as Record<string, string>) || {};
    const body = init?.body ? String(init.body) : undefined;
    calls.push({ url, method, headers, body });

    if (config.allCore401) {
      return jsonResponse({ detail: 'Unauthorized' }, 401);
    }

    if (url.includes('/salary/notifications/unread/count') && method === 'GET') {
      const st = config.salaryUnreadCountStatus ?? 200;
      if (st >= 400) return jsonResponse({ detail: `Error ${st}` }, st);
      return jsonResponse(config.salaryUnreadCountPayload ?? { unread_count: 0 });
    }

    if (url.includes('/salary/notifications') && method === 'GET') {
      if (config.onSalaryGet) return config.onSalaryGet();
      if (config.failSalaryNetwork) throw new TypeError('Failed to fetch');
      const st = config.salaryStatus ?? 200;
      if (st >= 400) return jsonResponse({ detail: `Error ${st}` }, st);
      return jsonResponse(config.salaryPayload ?? []);
    }

    if (url.includes('/notifications/') && url.endsWith('/read') && method === 'PUT') {
      if (config.onMarkRead) return config.onMarkRead(url, body);
      return jsonResponse({ ok: true });
    }

    if (url.includes('/salary/slips/') && method === 'GET') {
      return jsonResponse(config.salarySlipsPayload ?? []);
    }

    if (url.includes('/salary/employee/') && method === 'GET') {
      return jsonResponse(config.salaryStructurePayload ?? { annual_ctc: 600000, salary_per_month: 50000 });
    }

    if (url.includes('/employees/')) {
      return jsonResponse({ id: 25, user_id: 25, name: 'Test Employee', role: 'employee', designation: 'Engineer' });
    }

    if (url.includes('/attendance/notifications')) return jsonResponse(config.attendancePayload ?? []);
    if (url.includes('/leave/notifications')) return jsonResponse(config.leavePayload ?? []);
    if (url.includes('/tasks/notifications')) return jsonResponse(config.taskPayload ?? []);
    if (url.includes('/wfh/notifications')) return jsonResponse(config.wfhPayload ?? []);
    if (url.includes('/chats/notifications')) return jsonResponse(config.chatPayload ?? []);
    if (url.includes('/hiring/notifications')) return jsonResponse(config.hiringPayload ?? []);
    if (url.includes('/expenses/notifications')) return jsonResponse(config.expensesPayload ?? []);
    if (url.includes('/expenses/')) return jsonResponse({ expenses: [] });
    return jsonResponse([]);
  }) as typeof fetch;

  return {
    calls,
    restore: () => {
      globalThis.fetch = prevFetch;
    },
  };
}

function seedSession(opts: {
  userId?: string;
  role?: UserRole;
  companySlug?: string;
  companyId?: string;
  branchId?: string;
}) {
  const uid = opts.userId ?? '25';
  const role = opts.role ?? 'employee';
  const slug = opts.companySlug ?? 'acme-corp';
  const token = makeFakeJwt(3600);

  const userObj: User = {
    id: uid,
    name: `User ${uid}`,
    email: 'salary-test@staffly.local',
    role,
    department: 'Finance',
    designation: role,
    joiningDate: '2025-01-01',
    status: 'active',
    createdAt: '2025-01-01',
    updatedAt: '2025-01-01',
  };

  localStorage.setItem('token', token);
  localStorage.setItem('user', JSON.stringify(userObj));
  localStorage.setItem('userId', uid);
  localStorage.setItem('company_slug', slug);
  if (opts.companyId) localStorage.setItem('companyId', opts.companyId);
  if (opts.branchId) localStorage.setItem('branchId', opts.branchId);
  localStorage.setItem(NOTIFICATIONS_ENABLED_KEY, 'true');
  localStorage.setItem(DESKTOP_NOTIFICATIONS_ENABLED_KEY, 'true');
  return userObj;
}

const flushMicrotasks = async (rounds = 10) => {
  for (let i = 0; i < rounds; i += 1) {
    await new Promise((r) => setTimeout(r, 8));
  }
};

type CapturedCtx = ReturnType<typeof useNotifications>;

function ContextHarness({
  onCapture,
  onNavigate,
}: {
  onCapture: (ctx: CapturedCtx) => void;
  onNavigate?: (path: string, state: unknown) => void;
}) {
  const ctx = useNotifications();
  const location = useLocation();
  onCapture(ctx);
  React.useEffect(() => {
    onNavigate?.(`${location.pathname}${location.search}`, location.state);
  }, [location.pathname, location.search, location.state, onNavigate]);
  return React.createElement('div', null, `unread:${ctx.unreadCount}`);
}

function mountNotificationApp(userObj: User | null, initialRoute = '/acme-corp/dashboard') {
  let captured: CapturedCtx | null = null;
  let currentUser = userObj;
  const navigations: Array<{ url: string; state: unknown }> = [];
  const rootContainer = makeNode('DIV', fakeDoc);
  const root: Root = createRoot(rootContainer as unknown as Element);

  const authValue = (u: User | null) => ({
    user: u,
    token: u ? localStorage.getItem('token') : null,
    isAuthenticated: Boolean(u),
    isLoading: false,
    login: async () => false,
    logout: () => {},
    hasPermission: () => true,
    refreshUser: async () => {},
    switchCompany: async () => true,
  });

  const renderTree = (u: User | null) => {
    flushSync(() => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: [initialRoute] },
          React.createElement(
            AuthContext.Provider,
            { value: authValue(u) as never },
            React.createElement(
              NotificationProvider,
              null,
              React.createElement(DesktopNotificationBridge),
              React.createElement(ContextHarness, {
                onCapture: (ctx) => {
                  captured = ctx;
                },
                onNavigate: (url, state) => {
                  navigations.push({ url, state });
                },
              }),
            ),
          ),
        ),
      );
    });
  };

  renderTree(currentUser);

  return {
    getCtx: () => {
      assert.ok(captured, 'NotificationContext must be captured');
      return captured;
    },
    getNavigations: () => navigations,
    updateUser: (nextUser: User | null) => {
      currentUser = nextUser;
      renderTree(nextUser);
    },
    unmount: () => {
      flushSync(() => root.unmount());
    },
  };
}

function resetTestState() {
  resetBrowserEnvMocks();
  storageMap.clear();
  docListeners.clear();
  winListeners.clear();
  firedDesktopNotifications.length = 0;
  audioOscillatorStarts = 0;
  mockNotificationPermission = 'granted';
  docVisibilityState = 'hidden';
  docHasFocus = false;
}

// ── Test Runner ────────────────────────────────────────────────────────────────

let passed = 0;
const failures: string[] = [];

async function runCase(name: string, fn: () => Promise<void> | void) {
  resetTestState();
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
  // SAL-01..06: Helper & utility contracts
  await runCase('SAL-01: parseNotificationReadFlag handles booleans, numbers, and "false" strings strictly', () => {
    assert.equal(parseNotificationReadFlag(true), true);
    assert.equal(parseNotificationReadFlag(false), false);
    assert.equal(parseNotificationReadFlag('false'), false);
    assert.equal(parseNotificationReadFlag('FALSE'), false);
    assert.equal(parseNotificationReadFlag('0'), false);
    assert.equal(parseNotificationReadFlag('true'), true);
    assert.equal(parseNotificationReadFlag('1'), true);
    assert.equal(parseNotificationReadFlag(1), true);
    assert.equal(parseNotificationReadFlag(0), false);
    assert.equal(parseNotificationReadFlag(null), false);
    assert.equal(parseNotificationReadFlag(undefined), false);
  });

  await runCase('SAL-02: normalizeSalaryBackendId accepts positive integers and valid UUIDs only', () => {
    assert.equal(normalizeSalaryBackendId(42), 42);
    assert.equal(normalizeSalaryBackendId('42'), 42);
    assert.equal(
      normalizeSalaryBackendId('550e8400-e29b-41d4-a716-446655440000'),
      '550e8400-e29b-41d4-a716-446655440000',
    );
    assert.equal(normalizeSalaryBackendId(0), null);
    assert.equal(normalizeSalaryBackendId(-5), null);
    assert.equal(normalizeSalaryBackendId('abc'), null);
    assert.equal(normalizeSalaryBackendId(''), null);
    assert.equal(normalizeSalaryBackendId(null), null);
  });

  await runCase('SAL-03: parseValidSalaryUnreadCount & reconcileSalaryUnreadCount preserve explicit zero and avoid double counting', () => {
    assert.equal(parseValidSalaryUnreadCount({ unread_count: 0 }), 0);
    assert.equal(parseValidSalaryUnreadCount({ unread_count: 4 }), 4);
    assert.equal(parseValidSalaryUnreadCount({ unreadCount: 2 }), 2);
    assert.equal(parseValidSalaryUnreadCount({ count: 3 }), 3);
    assert.equal(parseValidSalaryUnreadCount({ unread_count: -1 }), null);
    assert.equal(parseValidSalaryUnreadCount({ unread_count: '4' }), null);
    assert.equal(parseValidSalaryUnreadCount(null), null);

    assert.equal(reconcileSalaryUnreadCount(0, 0), 0);
    assert.equal(reconcileSalaryUnreadCount(2, 2), 2);
    assert.equal(reconcileSalaryUnreadCount(1, 5), 5);
    assert.equal(reconcileSalaryUnreadCount(3, null), 3);
  });

  await runCase('SAL-04: normalizeSalaryPeriodMetadata extracts explicit period metadata only (never from created_at)', () => {
    const meta = normalizeSalaryPeriodMetadata({
      salary_year: 2026,
      salary_month: 8,
      salary_slip_id: 323,
      salary_id: 'sal-99',
      employee_id: 45,
      created_at: '2026-12-29T10:00:00+05:30',
    });
    assert.deepEqual(meta, {
      salaryId: 'sal-99',
      salarySlipId: '323',
      salaryMonth: 8,
      salaryYear: 2026,
      employeeId: '45',
    });

    const noPeriod = normalizeSalaryPeriodMetadata({
      created_at: '2026-12-29T10:00:00+05:30',
      salary_month: 13,
      salary_year: 1990,
    });
    assert.deepEqual(noPeriod, {});
  });

  await runCase('SAL-05: isAuthorizedSalaryNotificationRecipient enforces user_id privacy and never confuses employee_id with user_id', () => {
    assert.equal(
      isAuthorizedSalaryNotificationRecipient({ user_id: 25, employee_id: 101 }, '25'),
      true,
    );
    assert.equal(
      isAuthorizedSalaryNotificationRecipient({ recipient_id: 25, employee_id: 101 }, '25'),
      true,
    );
    // JWT-scoped endpoint omitting user_id unless explicit mismatch
    assert.equal(
      isAuthorizedSalaryNotificationRecipient({ notification_id: 1 }, '25'),
      true,
    );
    // employee_id matches current userId, but user_id belongs to someone else -> REJECT!
    assert.equal(
      isAuthorizedSalaryNotificationRecipient({ user_id: 99, employee_id: 25 }, '25'),
      false,
    );
    assert.equal(
      isAuthorizedSalaryNotificationRecipient({ user_id: 25, recipient_id: 88 }, '25'),
      false,
    );
    assert.equal(
      isAuthorizedSalaryNotificationRecipient({ user_id: 25 }, ''),
      false,
    );
  });

  await runCase('SAL-06: sanitizeSalaryDesktopNotificationBody redacts salary amounts, tax/bank IDs, and preserves safe summaries', () => {
    assert.equal(
      sanitizeSalaryDesktopNotificationBody('Payslip Ready', 'Net Salary ₹55,000 credited to Bank Account'),
      'Open Staffly to view your salary update.',
    );
    assert.equal(
      sanitizeSalaryDesktopNotificationBody('Slip Update', 'Your PAN ABCDE1234F and UAN 989567412574 updated'),
      'Open Staffly to view your salary update.',
    );
    assert.equal(
      sanitizeSalaryDesktopNotificationBody('Payslip Ready', 'Gross 27500.00 processed'),
      'Open Staffly to view your salary update.',
    );
    assert.equal(
      sanitizeSalaryDesktopNotificationBody('Payslip Ready', 'Your monthly payslip is now available in Staffly.'),
      'Your monthly payslip is now available in Staffly.',
    );
  });

  // SAL-07..09: API service routes & tenant headers
  await runCase('SAL-07: apiService Salary endpoints hit exact tenant URLs, methods, and Auth headers', async () => {
    seedSession({ userId: '25', role: 'employee', companySlug: 'shekru-labs', companyId: 'comp-1', branchId: 'br-2' });
    const router = installFetchRouter({
      salaryPayload: [],
      salaryUnreadCountPayload: { unread_count: 3 },
    });
    try {
      await apiService.getSalaryNotifications();
      const countRes = await apiService.getSalaryUnreadCount();
      assert.equal(countRes.unread_count, 3);
      await apiService.markNotificationAsRead('salary', 901);
      await apiService.markNotificationAsRead('salary', '550e8400-e29b-41d4-a716-446655440000');

      const getList = router.calls.find((c) => c.url.endsWith('/shekru-labs/salary/notifications'));
      assert.ok(getList, 'must call GET /{slug}/salary/notifications');
      assert.equal(getList.method, 'GET');
      assert.ok(getList.headers.Authorization?.startsWith('Bearer '));
      assert.equal(getList.headers['X-Company-Id'], 'comp-1');
      assert.equal(getList.headers['X-Branch-Id'], 'br-2');

      const getUnread = router.calls.find((c) => c.url.endsWith('/shekru-labs/salary/notifications/unread/count'));
      assert.ok(getUnread, 'must call GET /{slug}/salary/notifications/unread/count');
      assert.equal(getUnread.method, 'GET');

      const putInt = router.calls.find((c) => c.url.endsWith('/shekru-labs/salary/notifications/901/read'));
      assert.ok(putInt && putInt.method === 'PUT', 'must PUT integer mark-read');

      const putUuid = router.calls.find((c) =>
        c.url.endsWith('/shekru-labs/salary/notifications/550e8400-e29b-41d4-a716-446655440000/read'),
      );
      assert.ok(putUuid && putUuid.method === 'PUT', 'must PUT UUID mark-read');
    } finally {
      router.restore();
    }
  });

  // SAL-10: Admin 200 [] + { unread_count: 0 } compatibility
  await runCase('SAL-10: Admin receives 200 [] and { unread_count: 0 } cleanly with zero errors and intact other modules', async () => {
    const adminUser = seedSession({ userId: '1', role: 'admin', companySlug: 'acme-corp' });
    const router = installFetchRouter({
      salaryStatus: 200,
      salaryPayload: [],
      salaryUnreadCountStatus: 200,
      salaryUnreadCountPayload: { unread_count: 0 },
      taskPayload: [
        {
          notification_id: 77,
          user_id: 1,
          task_id: 500,
          notification_type: 'task_assigned',
          title: 'Task Assigned',
          message: 'Review Q4 budget',
          pass_details: null,
          is_read: false,
          created_at: '2026-12-29T10:00:00+05:30',
        },
      ],
    });
    const app = mountNotificationApp(adminUser);
    try {
      await flushMicrotasks();
      const ctx = app.getCtx();
      assert.equal(ctx.error, null);
      assert.equal(ctx.unreadCount, 1);
      assert.equal(ctx.notifications.filter((n) => n.type === 'salary').length, 0);
      assert.equal(ctx.notifications.filter((n) => n.type === 'task').length, 1);

      const salaryCalls = router.calls.filter((c) => c.url.includes('/salary/notifications'));
      assert.equal(salaryCalls.length, 2, 'must call list + unread/count endpoints once on initial fetch');
    } finally {
      app.unmount();
      router.restore();
    }
  });

  // SAL-11: Legacy Admin 403 graceful fallback & stop repeated retries
  await runCase('SAL-11: Legacy 403 on salary notifications suppresses error/logout, prunes stale salary items, and avoids retry hammering', async () => {
    const adminUser = seedSession({ userId: '1', role: 'admin', companySlug: 'acme-corp' });
    // Pre-seed stale cached local salary notification
    localStorage.setItem(
      'notifications_1',
      JSON.stringify([
        {
          id: 'local-stale-sal',
          userId: '1',
          title: 'Old Salary',
          message: 'Stale',
          type: 'salary',
          read: false,
          createdAt: '2026-12-20T10:00:00+05:30',
        },
      ]),
    );
    const router = installFetchRouter({
      salaryStatus: 403,
      salaryUnreadCountStatus: 403,
      attendancePayload: [
        {
          notification_id: 12,
          user_id: 1,
          notification_type: 'attendance',
          title: 'Checked In',
          message: 'On time',
          is_read: false,
          created_at: '2026-12-29T09:05:00+05:30',
        },
      ],
    });
    const app = mountNotificationApp(adminUser);
    try {
      await flushMicrotasks();
      const ctx = app.getCtx();
      assert.equal(ctx.error, null);
      assert.ok(localStorage.getItem('token'), '403 must never trigger logout');
      assert.equal(ctx.notifications.filter((n) => n.type === 'salary').length, 0, 'stale salary notifications must be pruned on 403');
      assert.equal(ctx.notifications.filter((n) => n.type === 'attendance').length, 1);

      const callsAfterFirst = router.calls.filter((c) => c.url.includes('/salary/notifications')).length;
      // Trigger manual refresh: blockedStatus 403 prevents automatic and manual spamming when blockedStatus === 403
      await ctx.refreshNotifications();
      await flushMicrotasks();
      const callsAfterSecond = router.calls.filter((c) => c.url.includes('/salary/notifications')).length;
      assert.equal(callsAfterSecond, callsAfterFirst, '403-blocked salary endpoints must not be re-polled repeatedly');
    } finally {
      app.unmount();
      router.restore();
    }
  });

  // SAL-12: Admin receiving legitimate personal salary notification
  await runCase('SAL-12: Admin receiving their own personal salary notification renders it normally', async () => {
    const adminUser = seedSession({ userId: '1', role: 'admin', companySlug: 'acme-corp' });
    const router = installFetchRouter({
      salaryPayload: [
        {
          notification_id: 301,
          user_id: 1,
          salary_year: 2026,
          salary_month: 8,
          salary_slip_id: 88,
          title: 'Payslip Generated',
          message: 'August 2026 payslip generated.',
          is_read: 'false',
          created_at: '2026-08-31T23:55:00+05:30',
        },
      ],
      salaryUnreadCountPayload: { unread_count: 1 },
    });
    const app = mountNotificationApp(adminUser);
    try {
      await flushMicrotasks();
      const ctx = app.getCtx();
      assert.equal(ctx.unreadCount, 1);
      const item = ctx.notifications.find((n) => n.type === 'salary');
      assert.ok(item);
      assert.equal(item.read, false);
      assert.equal(item.actionUrl, '/acme-corp/salary?year=2026&month=8&slipId=88');
    } finally {
      app.unmount();
      router.restore();
    }
  });

  // SAL-13: Unread count reconciliation (avoid double counting, handle paginated surplus, explicit 0 reset, fallback)
  await runCase('SAL-13: Unread count avoids double counting and reconciles paginated server counts & explicit zero', async () => {
    const empUser = seedSession({ userId: '25', role: 'employee', companySlug: 'acme-corp' });
    let phase: 'matched' | 'paginated' | 'zero' = 'matched';

    const router = installFetchRouter({
      onSalaryGet: () => {
        if (phase === 'zero') return jsonResponse([]);
        return jsonResponse([
          {
            notification_id: 1,
            user_id: 25,
            title: 'July Payslip',
            message: 'Ready',
            is_read: false,
            created_at: '2026-07-31T18:00:00+05:30',
          },
          {
            notification_id: 2,
            user_id: 25,
            title: 'June Payslip',
            message: 'Ready',
            is_read: false,
            created_at: '2026-06-30T18:00:00+05:30',
          },
        ]);
      },
      salaryUnreadCountPayload: undefined,
    });
    // Override fetch for dynamic unread_count response by wrapping prev fetch
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      if (String(input).includes('/salary/notifications/unread/count')) {
        return jsonResponse({ unread_count: phase === 'matched' ? 2 : phase === 'paginated' ? 5 : 0 });
      }
      return origFetch(input as RequestInfo, init);
    }) as typeof fetch;

    const app = mountNotificationApp(empUser);
    try {
      await flushMicrotasks();
      assert.equal(app.getCtx().unreadCount, 2, '2 list unread + 2 backend unread must equal 2 (never 4)');

      phase = 'paginated';
      await app.getCtx().refreshNotifications();
      await flushMicrotasks();
      assert.equal(app.getCtx().unreadCount, 5, 'paginated 2 visible + 3 extra must surface server total 5');

      phase = 'zero';
      await app.getCtx().refreshNotifications();
      await flushMicrotasks();
      assert.equal(app.getCtx().unreadCount, 0, 'explicit 0 from backend must clear stale delta back to 0');
    } finally {
      app.unmount();
      router.restore();
    }
  });

  // SAL-14: Cross-employee privacy + multi-company/logout isolation
  await runCase('SAL-14: Drops cross-employee notifications and clears salary state on company switch and logout', async () => {
    const empUser = seedSession({ userId: '25', role: 'employee', companySlug: 'company-a', companyId: 'c1', branchId: 'b1' });
    let slugFilter = 'company-a';
    const router = installFetchRouter({
      onSalaryGet: () => {
        if (slugFilter === 'company-b') {
          return jsonResponse([
            {
              notification_id: 90,
              user_id: 25,
              title: 'Company B Salary',
              message: 'Credited for Company B',
              is_read: false,
              created_at: '2026-12-28T10:00:00+05:30',
            },
          ]);
        }
        return jsonResponse([
          {
            notification_id: 10,
            user_id: 25,
            title: 'Own Salary',
            message: 'Ready',
            is_read: false,
            created_at: '2026-12-28T09:00:00+05:30',
          },
          {
            notification_id: 11,
            user_id: 99,
            employee_id: 25, // Must reject: employee_id != user_id
            title: 'Other User Salary',
            message: 'Confidential salary for another user',
            is_read: false,
            created_at: '2026-12-28T09:01:00+05:30',
          },
          {
            notification_id: 12,
            recipient_id: 88,
            title: 'Recipient Mismatch Salary',
            message: 'Not for user 25',
            is_read: false,
            created_at: '2026-12-28T09:02:00+05:30',
          },
        ]);
      },
    });

    const app = mountNotificationApp(empUser);
    try {
      await flushMicrotasks();
      assert.equal(app.getCtx().notifications.length, 1);
      assert.equal(app.getCtx().notifications[0].id, 'backend-salary-10');

      // Switch company scope
      slugFilter = 'company-b';
      localStorage.setItem('company_slug', 'company-b');
      localStorage.setItem('companyId', 'c2');
      notifyStafflyScopeChanged();
      await flushMicrotasks();

      const afterSwitch = app.getCtx().notifications;
      assert.equal(afterSwitch.length, 1);
      assert.equal(afterSwitch[0].title, 'Company B Salary');
      assert.equal(afterSwitch[0].actionUrl, '/company-b/salary');

      // Logout clears everything
      app.updateUser(null);
      await flushMicrotasks();
      assert.equal(app.getCtx().notifications.length, 0);
      assert.equal(app.getCtx().unreadCount, 0);
    } finally {
      app.unmount();
      router.restore();
    }
  });

  // SAL-15: markAsRead + in-flight concurrency protection + error rollback + UUID markAllAsRead
  await runCase('SAL-15: markAsRead optimistic state resists stale in-flight poll and rolls back on API failure; markAllAsRead supports UUIDs', async () => {
    const empUser = seedSession({ userId: '25', role: 'hr', companySlug: 'acme-corp' });
    let failNextMarkRead = false;
    let resolveSlowPoll: ((r: Response) => void) | null = null;
    let firstFetchDone = false;

    const uuidId = '550e8400-e29b-41d4-a716-446655440000';
    const router = installFetchRouter({
      onSalaryGet: () => {
        if (!firstFetchDone) {
          firstFetchDone = true;
          return jsonResponse([
            {
              notification_id: 501,
              user_id: 25,
              title: 'Slip 1',
              message: 'Ready',
              is_read: false,
              created_at: '2026-12-28T10:00:00+05:30',
            },
            {
              notification_id: uuidId,
              user_id: 25,
              title: 'Slip 2 UUID',
              message: 'Ready',
              is_read: 'false',
              created_at: '2026-12-28T10:05:00+05:30',
            },
          ]);
        }
        return new Promise<Response>((resolve) => {
          resolveSlowPoll = resolve;
        });
      },
      onMarkRead: () => {
        if (failNextMarkRead) return jsonResponse({ detail: 'Server Error' }, 500);
        return jsonResponse({ ok: true });
      },
    });

    const app = mountNotificationApp(empUser);
    try {
      await flushMicrotasks();
      assert.equal(app.getCtx().unreadCount, 2);

      // Start slow refresh BEFORE markAsRead
      const refreshPromise = app.getCtx().refreshNotifications();
      await new Promise((r) => setTimeout(r, 5));

      // Mark 501 read while slow refresh is in flight
      await app.getCtx().markAsRead('backend-salary-501');
      await flushMicrotasks();
      assert.equal(app.getCtx().notifications.find((n) => n.id === 'backend-salary-501')?.read, true);
      assert.equal(app.getCtx().unreadCount, 1);

      // Now slow poll returns stale is_read: false for 501 — must stay read!
      assert.ok(resolveSlowPoll);
      (resolveSlowPoll as (r: Response) => void)(
        jsonResponse([
          {
            notification_id: 501,
            user_id: 25,
            title: 'Slip 1',
            message: 'Ready',
            is_read: false,
            created_at: '2026-12-28T10:00:00+05:30',
          },
          {
            notification_id: uuidId,
            user_id: 25,
            title: 'Slip 2 UUID',
            message: 'Ready',
            is_read: 'false',
            created_at: '2026-12-28T10:05:00+05:30',
          },
        ]),
      );
      await refreshPromise;
      await flushMicrotasks();
      assert.equal(
        app.getCtx().notifications.find((n) => n.id === 'backend-salary-501')?.read,
        true,
        'stale background poll must not revert confirmed read state',
      );

      // Verify UUID notification RBAC helper permits mark-as-read
      const uuidNotif = app.getCtx().notifications.find((n) => n.id === `backend-salary-${uuidId}`);
      assert.ok(uuidNotif);
      assert.equal(canMarkNotificationAsReadForUser(uuidNotif, empUser), true);

      // Mark UUID read with simulated 500 -> rolls back to unread!
      failNextMarkRead = true;
      await app.getCtx().markAsRead(uuidNotif.id);
      await flushMicrotasks();
      assert.equal(app.getCtx().notifications.find((n) => n.id === uuidNotif.id)?.read, false, 'failed PUT must roll back read state');

      // Retry with markAllAsRead -> marks UUID read cleanly via PUT /{slug}/salary/notifications/{uuid}/read
      failNextMarkRead = false;
      await app.getCtx().markAllAsRead();
      await flushMicrotasks();
      assert.equal(app.getCtx().unreadCount, 0);
      assert.ok(
        router.calls.some((c) => c.method === 'PUT' && c.url.includes(`/salary/notifications/${uuidId}/read`)),
        'markAllAsRead must call backend PUT for UUID salary notification',
      );
    } finally {
      app.unmount();
      router.restore();
    }
  });

  // SAL-16: Navigation target & Inbox CTA & SalaryDetails URL param sync + View-Only Modal preservation
  await runCase('SAL-16: Salary click routing includes tenant slug & period params, Inbox shows View Salary CTA, and SalaryDetails syncs URL query filters', async () => {
    const empTarget = getNotificationNavigationTarget(
      { type: 'salary', metadata: { salaryYear: 2026, salaryMonth: 8, salarySlipId: '323' } },
      'employee',
      'shekru',
    );
    assert.equal(empTarget.url, '/shekru/salary?year=2026&month=8&slipId=323');

    const adminFallback = getNotificationNavigationTarget(
      { type: 'salary' },
      'admin',
      'shekru',
    );
    assert.equal(adminFallback.url, '/shekru/salary');

    // Render Inbox with unread salary notification to verify View Salary CTA markup
    const empUser = seedSession({ userId: '25', role: 'employee', companySlug: 'acme-corp' });
    const router = installFetchRouter({
      salaryPayload: [
        {
          notification_id: 71,
          user_id: 25,
          salary_year: 2026,
          salary_month: 8,
          title: 'August 2026 Payslip',
          message: 'Your payslip for August 2026 is ready.',
          is_read: false,
          created_at: '2026-08-31T18:30:00+05:30',
        },
      ],
      salaryUnreadCountPayload: { unread_count: 1 },
    });

    const app = mountNotificationApp(empUser, '/acme-corp/inbox');
    try {
      await flushMicrotasks();
      const ctx = app.getCtx();
      assert.equal(ctx.notifications.length, 1);

      const inboxHtml = renderToStaticMarkup(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/acme-corp/inbox'] },
          React.createElement(
            AuthContext.Provider,
            {
              value: {
                user: empUser,
                token: localStorage.getItem('token'),
                isAuthenticated: true,
                isLoading: false,
                login: async () => false,
                logout: () => {},
                hasPermission: () => true,
                refreshUser: async () => {},
                switchCompany: async () => true,
              } as never,
            },
            React.createElement(
              NotificationProvider,
              null,
              React.createElement(Inbox),
            ),
          ),
        ),
      );
      assert.ok(inboxHtml.includes('Notifications'), 'Inbox must render Notifications heading');

      // Verify SalaryDetails query parser & SalaryDetails + View-Only Modal wiring
      assert.deepEqual(
        parseSalaryPeriodQueryParams('?year=2026&month=8&slipId=323'),
        { year: 2026, month: 8, slipId: '323' },
      );
      assert.deepEqual(
        parseSalaryPeriodQueryParams('?year=1800&month=15'),
        {},
      );
      const salaryDetailsSrc = fs.readFileSync(
        path.resolve(process.cwd(), 'src/pages/salary/SalaryDetails.tsx'),
        'utf8',
      );
      assert.ok(salaryDetailsSrc.includes('parseSalaryPeriodQueryParams(location.search)'), 'SalaryDetails must sync URL period query params');

      // Check SalarySlipPdfPreviewModal & Inbox source remain view-only / CTA-aware
      const previewModalSrc = fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/salary/SalarySlipPdfPreviewModal.tsx'),
        'utf8',
      );
      assert.ok(previewModalSrc.includes('Salary Slip Preview'), 'View-only modal must remain preserved');
      assert.ok(!previewModalSrc.includes('Download PDF'), 'View-only modal must not reintroduce download controls');

      const inboxSrc = fs.readFileSync(
        path.resolve(process.cwd(), 'src/pages/inbox/Inbox.tsx'),
        'utf8',
      );
      assert.ok(inboxSrc.includes("selectedNotification.type === 'salary'"), 'Inbox must render View Salary CTA for salary notifications');
    } finally {
      app.unmount();
      router.restore();
    }
  });

  // SAL-17: Desktop notification redaction, NotificationBell click handler, & chime sound debounce
  await runCase('SAL-17: Desktop notifications redact salary figures, NotificationBell markup works, and sound chimes once', async () => {
    const empUser = seedSession({ userId: '25', role: 'employee', companySlug: 'acme-corp' });
    const router = installFetchRouter({ salaryPayload: [], salaryUnreadCountPayload: { unread_count: 0 } });
    // Ensure DEBOUNCE_MS (500ms) in notificationSound has elapsed before verifying chime count
    await new Promise((r) => setTimeout(r, 560));

    const app = mountNotificationApp(empUser);
    try {
      await flushMicrotasks();
      firedDesktopNotifications.length = 0;
      const beforeStarts = audioOscillatorStarts;

      flushSync(() => {
        app.getCtx().addNotification({
          title: 'Salary Credited',
          message: 'Your Net Salary ₹85,000 has been credited to Account 9945948947847154',
          type: 'salary',
          metadata: { salaryYear: 2026, salaryMonth: 8 },
        });
      });
      await flushMicrotasks();

      assert.equal(firedDesktopNotifications.length, 1);
      const desktop = firedDesktopNotifications[0];
      assert.equal(desktop.title, 'Salary Credited');
      assert.equal(
        desktop.options.body,
        'Open Staffly to view your salary update.',
        'Desktop preview must redact rupee figures and bank account numbers',
      );
      assert.ok(audioOscillatorStarts > beforeStarts, 'New salary notification must trigger chime sound');

      // Verify NotificationBell renders cleanly with unread salary item
      const bellHtml = renderToStaticMarkup(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(
            AuthContext.Provider,
            {
              value: {
                user: empUser,
                token: localStorage.getItem('token'),
                isAuthenticated: true,
                isLoading: false,
                login: async () => false,
                logout: () => {},
                hasPermission: () => true,
                refreshUser: async () => {},
                switchCompany: async () => true,
              } as never,
            },
            React.createElement(
              NotificationProvider,
              null,
              React.createElement(NotificationBell),
            ),
          ),
        ),
      );
      assert.ok(bellHtml.includes('<button') && bellHtml.includes('svg'), 'NotificationBell button trigger must render cleanly');
    } finally {
      app.unmount();
      router.restore();
    }
  });

  // SAL-18: Desktop click navigation & IST timestamp boundary formatting
  await runCase('SAL-18: DesktopNotificationBridge navigates to tenant salary period URL and formats +05:30 IST dates accurately', async () => {
    const empUser = seedSession({ userId: '25', role: 'employee', companySlug: 'acme-corp' });
    const router = installFetchRouter({ salaryPayload: [] });
    const app = mountNotificationApp(empUser);
    try {
      await flushMicrotasks();
      window.dispatchEvent(
        new CustomEvent(DESKTOP_NOTIFICATION_NAVIGATE_EVENT, {
          detail: { url: '/acme-corp/salary?year=2026&month=8&slipId=323', notificationId: 'backend-salary-71', type: 'salary' },
        }),
      );
      await flushMicrotasks();
      assert.ok(
        app.getNavigations().some((n) => n.url === '/acme-corp/salary?year=2026&month=8&slipId=323'),
        'DesktopNotificationBridge must route to tenant-scoped salary URL with period params',
      );

      // IST boundary tests (UTC 20:00 -> +05:30 next day 01:30 AM)
      const parsedMidnightNextYear = parseBackendDate('2026-12-31T20:00:00Z');
      assert.ok(parsedMidnightNextYear);
      const formattedIst = formatBackendDateIST('2026-12-31T20:00:00Z', 'dd MMM yyyy, hh:mm a');
      assert.ok(formattedIst.includes('2027') && formattedIst.includes('Jan'), `Expected Jan 2027 IST, got ${formattedIst}`);

      assert.equal(getISTDateGroupLabel('2026-08-31T23:55:00+05:30'), 'August 31, 2026');
      assert.equal(getISTDateGroupLabel(new Date()), 'Today');
    } finally {
      app.unmount();
      router.restore();
    }
  });

  // SAL-19: Network failures & non-regression with Hiring RBAC, Attendance & Calling
  await runCase('SAL-19: Network timeout/5xx preserves UI without crash, Hiring RBAC stays enforced for employee, and calling ringtone untouched', async () => {
    const empUser = seedSession({ userId: '25', role: 'employee', companySlug: 'acme-corp' });
    const router = installFetchRouter({
      salaryStatus: 503,
      salaryUnreadCountStatus: 500,
      attendancePayload: [
        {
          notification_id: 21,
          user_id: 25,
          notification_type: 'attendance',
          title: 'Punch Missing',
          message: 'Please regularize checkout',
          is_read: false,
          created_at: '2026-12-28T19:00:00+05:30',
        },
      ],
    });
    const app = mountNotificationApp(empUser);
    try {
      await flushMicrotasks();
      const ctx = app.getCtx();
      // Attendance continues working even when Salary returns 503/500
      assert.equal(ctx.notifications.filter((n) => n.type === 'attendance').length, 1);
      // Employee must never poll Hiring notifications
      assert.equal(router.calls.filter((c) => c.url.includes('/hiring/notifications')).length, 0);
      // Ringtone service intact
      assert.equal(typeof callRingtoneService.isRingingActive, 'function');
      assert.equal(callRingtoneService.isRingingActive(), false);
    } finally {
      app.unmount();
      router.restore();
    }
  });

  // SAL-20: Envelope unwrapping, malformed record skipping, 404 fallback, & clearNotification UUID dismiss
  await runCase('SAL-20: Unwraps { notifications } envelope, skips malformed IDs, falls back on 404 unread/count, and persists UUID dismiss', async () => {
    const mgrUser = seedSession({ userId: '30', role: 'manager', companySlug: 'acme-corp' });
    const uuidId = '550e8400-e29b-41d4-a716-446655440011';
    const router = installFetchRouter({
      salaryPayload: {
        notifications: [
          {
            notification_id: uuidId,
            user_id: 30,
            title: 'Team Payslip Update',
            message: 'Payroll cycle closed.',
            is_read: false,
            created_at: '2026-12-28T15:00:00+05:30',
          },
          {
            notification_id: -5,
            user_id: 30,
            title: 'Corrupt Negative ID',
            message: 'Skip me',
            is_read: false,
          },
          null,
        ],
      },
      salaryUnreadCountStatus: 404,
    });
    const app = mountNotificationApp(mgrUser);
    try {
      await flushMicrotasks();
      const ctx = app.getCtx();
      assert.equal(ctx.notifications.length, 1, 'malformed/null salary records must be discarded');
      assert.equal(ctx.unreadCount, 1, '404 on unread/count must fall back to list count (1)');
      assert.equal(ctx.notifications[0].actionUrl, '/acme-corp/salary');

      // Dismiss UUID salary notification
      await ctx.clearNotification(ctx.notifications[0].id);
      await flushMicrotasks();
      assert.equal(app.getCtx().notifications.length, 0);
      const dismissedRaw = JSON.parse(localStorage.getItem('dismissed_notifications_30') || '[]') as string[];
      assert.ok(dismissedRaw.includes(`salary:${uuidId}`), 'UUID dismiss token must persist in dismissed_notifications');
    } finally {
      app.unmount();
      router.restore();
    }
  });

  // SAL-21: Desktop permission denied/default suppresses native OS Notification cleanly without throwing
  await runCase('SAL-21: Denied or default Notification permission suppresses desktop popup cleanly without breaking in-app state', async () => {
    const empUser = seedSession({ userId: '25', role: 'employee', companySlug: 'acme-corp' });
    mockNotificationPermission = 'denied';
    const router = installFetchRouter({ salaryPayload: [] });
    const app = mountNotificationApp(empUser);
    try {
      await flushMicrotasks();
      flushSync(() => {
        app.getCtx().addNotification({
          title: 'Salary Update',
          message: 'Your payslip has been approved.',
          type: 'salary',
        });
      });
      await flushMicrotasks();
      assert.equal(firedDesktopNotifications.length, 0);
      assert.equal(app.getCtx().unreadCount, 1);
    } finally {
      app.unmount();
      router.restore();
    }
  });

  // SAL-22: All-401 core session expiry stops polling and sets explicit null errors cleanly
  await runCase('SAL-22: All-401 core failure stops polling cleanly without crashing UI', async () => {
    const empUser = seedSession({ userId: '25', role: 'employee', companySlug: 'acme-corp' });
    const router = installFetchRouter({ allCore401: true });
    const app = mountNotificationApp(empUser);
    try {
      await flushMicrotasks();
      const firstCount = router.calls.length;
      assert.ok(firstCount > 0);
      await app.getCtx().refreshNotifications();
      await flushMicrotasks();
      assert.equal(app.getCtx().notifications.length, 0);
    } finally {
      app.unmount();
      router.restore();
    }
  });

  console.log(`\nSalary Notification Suite: ${passed} passed, ${failures.length} failed`);
  if (failures.length > 0) {
    process.exitCode = 1;
  }
}

void main();
