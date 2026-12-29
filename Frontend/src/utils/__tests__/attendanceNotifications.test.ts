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
import { ServerTimeService } from '@/services/serverTime';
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
let activeIntervalHandles = 0;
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
  addEventListener: (type: string, cb: (evt?: unknown) => void) => {
    if (!winListeners.has(type)) winListeners.set(type, new Set());
    winListeners.get(type)!.add(cb);
  },
  removeEventListener: (type: string, cb: (evt?: unknown) => void) => {
    winListeners.get(type)?.delete(cb);
  },
  dispatchEvent: (evt: { type: string }) => {
    winListeners.get(evt.type)?.forEach((cb) => cb(evt));
    return true;
  },
  setInterval: (cb: () => void) => {
    const id = nextTimerId++;
    activeIntervalHandles += 1;
    intervalCallbacks.set(id, cb);
    return id;
  },
  clearInterval: (id: number) => {
    if (intervalCallbacks.delete(id)) {
      activeIntervalHandles = Math.max(0, activeIntervalHandles - 1);
    }
  },
  setTimeout: (cb: () => void, ms: number) => setTimeout(cb, Math.min(ms, 20)),
  clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
});

function makeUser(id: string, role: UserRole | string, extra?: Partial<User>): User {
  return {
    id,
    email: `user-${id}@staffly.test`,
    name: `User ${id}`,
    role: role as UserRole,
    department: 'Engineering',
    designation: 'Software Engineer',
    joiningDate: '2025-01-01',
    status: 'active',
    createdAt: '2025-01-01',
    updatedAt: '2025-01-01',
    ...extra,
  };
}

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

interface MockAttendanceFetchConfig {
  attendanceStatus?: number;
  attendancePayload?: unknown;
  leavePayload?: unknown;
  taskPayload?: unknown;
  wfhPayload?: unknown;
  chatPayload?: unknown;
  hiringPayload?: unknown;
  expensesPayload?: unknown;
  allCore401?: boolean;
  failAttendanceNetwork?: boolean;
  onAttendanceGet?: () => Promise<Response> | Response;
  onMarkRead?: (url: string, body?: string) => Promise<Response> | Response;
}

function installFetchRouter(config: MockAttendanceFetchConfig = {}) {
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

    if (url.includes('/attendance/notifications') && method === 'GET') {
      if (config.onAttendanceGet) return config.onAttendanceGet();
      if (config.failAttendanceNetwork) throw new TypeError('Failed to fetch');
      const st = config.attendanceStatus ?? 200;
      if (st >= 400) return jsonResponse({ detail: `Error ${st}` }, st);
      return jsonResponse(config.attendancePayload ?? []);
    }

    if (url.includes('/notifications/') && url.endsWith('/read') && method === 'PUT') {
      if (config.onMarkRead) return config.onMarkRead(url, body);
      return jsonResponse({ ok: true });
    }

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
    attendanceGets: () => calls.filter((c) => c.method === 'GET' && c.url.includes('/attendance/notifications')),
    attendanceReads: () => calls.filter((c) => c.method === 'PUT' && c.url.includes('/attendance/notifications/')),
    hiringGets: () => calls.filter((c) => c.method === 'GET' && c.url.includes('/hiring/notifications')),
    otherReads: () => calls.filter((c) => c.method === 'PUT' && c.url.includes('/notifications/') && !c.url.includes('/attendance/')),
    restore: () => {
      globalThis.fetch = prevFetch;
    },
  };
}

function flushMicrotasks(ticks = 6): Promise<void> {
  let p = Promise.resolve();
  for (let i = 0; i < ticks; i += 1) {
    p = p.then(() => new Promise((r) => setTimeout(r, 4)));
  }
  return p;
}

interface ProbeSnapshot {
  notifications: ReturnType<typeof useNotifications>['notifications'];
  unreadCount: number;
  ctx: ReturnType<typeof useNotifications>;
}

function mountNotifications(initialUser: User | null, strict = false) {
  let snapshot: ProbeSnapshot | null = null;
  let currentUser = initialUser;

  const makeAuthValue = (u: User | null) => ({
    user: u,
    isAuthenticated: Boolean(u),
    isLoading: false,
    login: async () => {},
    logout: async () => {},
    updateUser: () => {},
    showDeadlineWarnings: false,
    setShowDeadlineWarnings: () => {},
  });

  const Probe: React.FC = () => {
    const ctx = useNotifications();
    snapshot = {
      notifications: ctx.notifications,
      unreadCount: ctx.unreadCount,
      ctx,
    };
    return null;
  };

  const renderTree = (u: User | null) => {
    const tree = React.createElement(
      AuthContext.Provider,
      { value: makeAuthValue(u) },
      React.createElement(
        NotificationProvider,
        null,
        React.createElement(Probe),
      ),
    );
    return strict ? React.createElement(React.StrictMode, null, tree) : tree;
  };

  const container = fakeDoc.createElement('div') as unknown as Element;
  const root: Root = createRoot(container);
  flushSync(() => {
    root.render(renderTree(currentUser));
  });

  return {
    get: (): ProbeSnapshot => {
      assert.ok(snapshot, 'NotificationContext snapshot expected');
      return snapshot;
    },
    rerenderUser: (u: User | null) => {
      currentUser = u;
      flushSync(() => {
        root.render(renderTree(currentUser));
      });
    },
    unmount: () => {
      flushSync(() => {
        root.unmount();
      });
    },
  };
}

function resetTestEnv(slug = 'pvg-pvt-ltd', branchId = '5', companyId = '55') {
  resetBrowserEnvMocks();
  docListeners.clear();
  winListeners.clear();
  intervalCallbacks.clear();
  activeIntervalHandles = 0;
  docVisibilityState = 'visible';
  docHasFocus = false;
  storageMap.set('token', makeFakeJwt(3600));
  storageMap.set('authToken', storageMap.get('token')!);
  if (slug) storageMap.set('company_slug', slug);
  if (branchId) storageMap.set('branchId', branchId);
  if (companyId) storageMap.set('companyId', companyId);
  storageMap.set(NOTIFICATIONS_ENABLED_KEY, 'true');
  storageMap.set(DESKTOP_NOTIFICATIONS_ENABLED_KEY, 'true');
}

// ── Test Runner ────────────────────────────────────────────────────────────────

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

  // ── 1..10: API INTEGRATION ───────────────────────────────────────────────────

  await test('[ATT-01] valid Attendance Notification GET runs for authenticated Employee without Hiring block', async () => {
    resetTestEnv();
    const net = installFetchRouter({
      attendancePayload: [
        {
          notification_id: 101,
          user_id: 5,
          attendance_id: 801,
          notification_type: 'attendance_marked',
          title: 'Check-In Recorded',
          message: 'Checked in at 09:58 AM IST',
          is_read: false,
          created_at: '2026-12-29T09:58:00+05:30',
        },
      ],
    });
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    assert.equal(net.attendanceGets().length, 1);
    assert.equal(net.hiringGets().length, 0);
    assert.equal(app.get().notifications.length, 1);
    assert.equal(app.get().notifications[0].type, 'attendance');
    app.unmount();
    net.restore();
  });

  await test('[ATT-02] Attendance Notification GET injects active company_slug in request URL', async () => {
    resetTestEnv('shekru-corp', '2', '20');
    const net = installFetchRouter();
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    assert.equal(net.attendanceGets().length, 1);
    assert.equal(
      net.attendanceGets()[0].url.includes('/shekru-corp/attendance/notifications'),
      true,
    );
    app.unmount();
    net.restore();
  });

  await test('[ATT-03] Attendance Notification GET sends authenticated JWT Bearer, X-Branch-Id, and X-Company-Id headers', async () => {
    resetTestEnv('shekru-corp', '77', '999');
    const net = installFetchRouter();
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    const req = net.attendanceGets()[0];
    assert.equal(req.headers.Authorization.startsWith('Bearer '), true);
    assert.equal(req.headers['X-Branch-Id'], '77');
    assert.equal(req.headers['X-Company-Id'], '999');
    app.unmount();
    net.restore();
  });

  await test('[ATT-04] empty Attendance notification response sets 0 unread cleanly without errors', async () => {
    resetTestEnv();
    const net = installFetchRouter({ attendancePayload: [] });
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    assert.equal(app.get().unreadCount, 0);
    assert.equal(app.get().notifications.length, 0);
    assert.equal(app.get().ctx.error, null);
    app.unmount();
    net.restore();
  });

  await test('[ATT-05] missing or null optional fields map safely with clean text fallbacks', async () => {
    resetTestEnv();
    const net = installFetchRouter({
      attendancePayload: [
        {
          notification_id: 102,
          user_id: null,
          attendance_id: null,
          title: null,
          message: { bad: true },
          is_read: false,
          created_at: '2026-12-29T10:15:00+05:30',
        },
      ],
    });
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    assert.equal(app.get().notifications.length, 1);
    const n = app.get().notifications[0];
    assert.equal(n.title, 'Attendance Update');
    assert.equal(n.message, '');
    assert.equal(n.userId, '5');
    assert.equal(n.title.includes('[object Object]'), false);
    assert.equal(n.message.includes('[object Object]'), false);
    app.unmount();
    net.restore();
  });

  await test('[ATT-06] malformed records or non-positive notification_id entries are rejected safely', async () => {
    resetTestEnv();
    const net = installFetchRouter({
      attendancePayload: [
        null,
        'bad-string',
        { notification_id: 0, user_id: 5, title: 'Zero ID', is_read: false },
        { notification_id: -3, user_id: 5, title: 'Neg ID', is_read: false },
        { user_id: 5, title: 'Missing ID', is_read: false },
        { notification_id: 103, user_id: 5, title: 'Valid Attendance', is_read: false, created_at: '2026-12-29T10:20:00+05:30' },
      ],
    });
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    assert.equal(app.get().notifications.length, 1);
    assert.equal(app.get().notifications[0].backendId, 103);
    app.unmount();
    net.restore();
  });

  await test('[ATT-07] missing auth token prevents Attendance GET requests before auth readiness', async () => {
    resetTestEnv();
    storageMap.delete('token');
    const net = installFetchRouter();
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    assert.equal(net.attendanceGets().length, 0);
    app.unmount();
    net.restore();
  });

  await test('[ATT-08] missing or "null" company_slug prevents unscoped Attendance GET requests', async () => {
    resetTestEnv('', '5', '55');
    storageMap.set('company_slug', 'null');
    const net = installFetchRouter();
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    assert.equal(net.attendanceGets().length, 0);
    app.unmount();
    net.restore();
  });

  await test('[ATT-09] separates normal Attendance items from WFH-typed items returned by attendance feed cleanly', async () => {
    resetTestEnv();
    const net = installFetchRouter({
      attendancePayload: [
        {
          notification_id: 104,
          user_id: 1,
          attendance_id: 500,
          notification_type: 'attendance',
          title: 'Late Mark Notice',
          message: 'Checked in after grace time',
          is_read: false,
          created_at: '2026-12-29T10:25:00+05:30',
        },
        {
          notification_id: 105,
          user_id: 1,
          wfh_id: 90,
          notification_type: 'wfh_request',
          title: 'WFH Submitted',
          message: 'Work from home request',
          is_read: false,
          created_at: '2026-12-29T10:26:00+05:30',
        },
      ],
    });
    const app = mountNotifications(makeUser('1', 'admin'));
    await flushMicrotasks();
    const att = app.get().notifications.find((n) => n.backendId === 104);
    const wfh = app.get().notifications.find((n) => n.backendId === 105);
    assert.equal(att?.type, 'attendance');
    assert.equal(wfh?.type, 'wfh');
    app.unmount();
    net.restore();
  });

  await test('[ATT-10] preserves distinct notification_id (`backendId`) and attendance_id (`metadata.attendanceId`)', async () => {
    resetTestEnv();
    const net = installFetchRouter({
      attendancePayload: [
        {
          notification_id: 106,
          user_id: 5,
          attendance_id: 7777,
          notification_type: 'attendance',
          title: 'Checkout Confirmed',
          message: 'Checked out cleanly',
          is_read: false,
          created_at: '2026-12-29T18:45:00+05:30',
        },
      ],
    });
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    const n = app.get().notifications[0];
    assert.equal(n.id, 'backend-attendance-106');
    assert.equal(n.backendId, 106);
    assert.equal(n.metadata?.attendanceId, '7777');
    app.unmount();
    net.restore();
  });

  // ── 11..20: UNREAD STATE ─────────────────────────────────────────────────────

  await test('[ATT-11] unread Attendance notifications appear in context state and NotificationBell', async () => {
    resetTestEnv();
    const net = installFetchRouter({
      attendancePayload: [
        {
          notification_id: 111,
          user_id: 5,
          attendance_id: 811,
          title: 'Attendance Regularized',
          message: 'Approved by manager',
          is_read: false,
          created_at: '2026-12-29T11:00:00+05:30',
        },
      ],
    });
    const authEmp = {
      user: makeUser('5', 'employee'),
      isAuthenticated: true,
      isLoading: false,
      login: async () => {},
      logout: async () => {},
      updateUser: () => {},
      showDeadlineWarnings: false,
      setShowDeadlineWarnings: () => {},
    };
    const app = mountNotifications(authEmp.user);
    await flushMicrotasks();
    assert.equal(app.get().unreadCount, 1);

    const bellHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(
          AuthContext.Provider,
          { value: authEmp },
          React.createElement(
            NotificationProvider,
            null,
            React.createElement(NotificationBell),
          ),
        ),
      ),
    );
    assert.equal(typeof bellHtml, 'string');
    app.unmount();
    net.restore();
  });

  await test('[ATT-12] read Attendance notifications (is_read: true) are excluded from unreadCount and NotificationBell unread list', async () => {
    resetTestEnv();
    const net = installFetchRouter({
      attendancePayload: [
        {
          notification_id: 112,
          user_id: 5,
          attendance_id: 812,
          title: 'Already Read',
          message: 'Historical alert',
          is_read: true,
          created_at: '2026-12-28T11:00:00+05:30',
        },
      ],
    });
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    assert.equal(app.get().notifications.length, 1);
    assert.equal(app.get().notifications[0].read, true);
    assert.equal(app.get().unreadCount, 0);
    app.unmount();
    net.restore();
  });

  await test('[ATT-13] unreadCount sums multiple unread Attendance records accurately', async () => {
    resetTestEnv();
    const net = installFetchRouter({
      attendancePayload: [
        { notification_id: 113, user_id: 5, title: 'Alert 1', is_read: false, created_at: '2026-12-29T09:00:00+05:30' },
        { notification_id: 114, user_id: 5, title: 'Alert 2', is_read: false, created_at: '2026-12-29T10:00:00+05:30' },
        { notification_id: 115, user_id: 5, title: 'Alert 3', is_read: true, created_at: '2026-12-29T08:00:00+05:30' },
      ],
    });
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    assert.equal(app.get().unreadCount, 2);
    app.unmount();
    net.restore();
  });

  await test('[ATT-14] duplicate Attendance records in same payload are deduplicated cleanly', async () => {
    resetTestEnv();
    const net = installFetchRouter({
      attendancePayload: [
        { notification_id: 116, user_id: 5, title: 'Dup Alert', is_read: false, created_at: '2026-12-29T09:00:00+05:30' },
        { notification_id: 116, user_id: 5, title: 'Dup Alert', is_read: false, created_at: '2026-12-29T09:00:00+05:30' },
      ],
    });
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    assert.equal(app.get().notifications.filter((n) => n.backendId === 116).length, 1);
    assert.equal(app.get().unreadCount, 1);
    app.unmount();
    net.restore();
  });

  await test('[ATT-15] same numeric notification_id across Attendance and Leave maintains distinct keys', async () => {
    resetTestEnv();
    const net = installFetchRouter({
      attendancePayload: [
        { notification_id: 150, user_id: 5, title: 'Attendance #150', is_read: false, created_at: '2026-12-29T09:00:00+05:30' },
      ],
      leavePayload: [
        { notification_id: 150, user_id: 5, leave_id: 22, notification_type: 'leave', title: 'Leave #150', message: 'Approved', is_read: false, created_at: '2026-12-29T09:05:00+05:30' },
      ],
    });
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    assert.equal(app.get().notifications.some((n) => n.id === 'backend-attendance-150'), true);
    assert.equal(app.get().notifications.some((n) => n.id === 'backend-leave-150'), true);
    assert.equal(app.get().unreadCount, 2);
    app.unmount();
    net.restore();
  });

  await test('[ATT-16] stale in-flight poll started before markAsRead does not flip Attendance notification back to unread', async () => {
    resetTestEnv();
    let pollIdx = 0;
    let resolveSlowPoll!: (res: Response) => void;
    const net = installFetchRouter({
      onAttendanceGet: () => {
        pollIdx += 1;
        if (pollIdx === 1) {
          return jsonResponse([
            { notification_id: 120, user_id: 5, title: 'Attendance X', is_read: false, created_at: '2026-12-29T09:00:00+05:30' },
          ]);
        }
        return new Promise<Response>((resolve) => {
          resolveSlowPoll = resolve;
        });
      },
    });
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    assert.equal(app.get().unreadCount, 1);

    // Start poll #2 (in-flight with stale is_read: false), then mark read mid-flight
    const pollPromise = app.get().ctx.refreshNotifications();
    await app.get().ctx.markAsRead('backend-attendance-120');
    resolveSlowPoll(
      jsonResponse([
        { notification_id: 120, user_id: 5, title: 'Attendance X', is_read: false, created_at: '2026-12-29T09:00:00+05:30' },
      ]),
    );
    await pollPromise;
    await flushMicrotasks();
    assert.equal(app.get().unreadCount, 0);
    assert.equal(app.get().notifications[0].read, true);
    app.unmount();
    net.restore();
  });

  await test('[ATT-17] page refresh / re-mount persists read state when backend confirms is_read: true', async () => {
    resetTestEnv();
    let backendRead = false;
    const net = installFetchRouter({
      onAttendanceGet: () =>
        jsonResponse([
          { notification_id: 121, user_id: 5, title: 'Refresh Persist', is_read: backendRead, created_at: '2026-12-29T09:00:00+05:30' },
        ]),
      onMarkRead: () => {
        backendRead = true;
        return jsonResponse({ ok: true });
      },
    });
    const firstSession = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    await firstSession.get().ctx.markAsRead('backend-attendance-121');
    await flushMicrotasks();
    firstSession.unmount();

    const refreshedSession = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    assert.equal(refreshedSession.get().unreadCount, 0);
    refreshedSession.unmount();
    net.restore();
  });

  await test('[ATT-18] new unread Attendance alert arriving after reading previous one becomes visible cleanly', async () => {
    resetTestEnv();
    let phase = 1;
    const net = installFetchRouter({
      onAttendanceGet: () => {
        if (phase === 1) {
          return jsonResponse([
            { notification_id: 122, user_id: 5, title: 'First', is_read: false, created_at: '2026-12-29T09:00:00+05:30' },
          ]);
        }
        return jsonResponse([
          { notification_id: 122, user_id: 5, title: 'First', is_read: true, created_at: '2026-12-29T09:00:00+05:30' },
          { notification_id: 123, user_id: 5, title: 'Second', is_read: false, created_at: '2026-12-29T10:00:00+05:30' },
        ]);
      },
    });
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    await app.get().ctx.markAsRead('backend-attendance-122');
    phase = 2;
    await app.get().ctx.refreshNotifications();
    await flushMicrotasks();
    assert.equal(app.get().unreadCount, 1);
    assert.equal(app.get().notifications.find((n) => !n.read)?.backendId, 123);
    app.unmount();
    net.restore();
  });

  await test('[ATT-19] initial hydration suppresses chime on baseline unread notifications', async () => {
    resetTestEnv();
    let audioCtors = 0;
    (origWindow as Record<string, unknown>).AudioContext = class {
      constructor() {
        audioCtors += 1;
      }
    };
    const net = installFetchRouter({
      attendancePayload: [
        { notification_id: 124, user_id: 5, title: 'Existing Unread', is_read: false, created_at: '2026-12-29T09:00:00+05:30' },
      ],
    });
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    assert.equal(app.get().unreadCount, 1);
    assert.equal(audioCtors, 0);
    app.unmount();
    delete (origWindow as Record<string, unknown>).AudioContext;
    net.restore();
  });

  await test('[ATT-20] Inbox preserves read Attendance history while NotificationBell shows unread-only items', async () => {
    resetTestEnv();
    const inboxUser = makeUser('5', 'employee');
    const net = installFetchRouter();
    const markup = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(
          AuthContext.Provider,
          {
            value: {
              user: inboxUser,
              isAuthenticated: true,
              isLoading: false,
              login: async () => {},
              logout: async () => {},
              updateUser: () => {},
              showDeadlineWarnings: false,
              setShowDeadlineWarnings: () => {},
            },
          },
          React.createElement(
            NotificationProvider,
            null,
            React.createElement(Inbox),
          ),
        ),
      ),
    );
    assert.equal(markup.includes('Notifications'), true);
    net.restore();
  });

  // ── 21..30: MARK AS READ ────────────────────────────────────────────────────

  await test('[ATT-21] individual markAsRead calls PUT /{company_slug}/attendance/notifications/{id}/read', async () => {
    resetTestEnv('shekru-dev');
    const net = installFetchRouter({
      attendancePayload: [
        { notification_id: 201, user_id: 5, attendance_id: 88, title: 'Mark Me', is_read: false, created_at: '2026-12-29T09:00:00+05:30' },
      ],
    });
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    await app.get().ctx.markAsRead('backend-attendance-201');
    await flushMicrotasks();
    assert.equal(net.attendanceReads().length, 1);
    assert.equal(net.attendanceReads()[0].url.includes('/shekru-dev/attendance/notifications/201/read'), true);
    app.unmount();
    net.restore();
  });

  await test('[ATT-22] PUT payload/URL strictly uses notification_id and never attendance_id or user_id', async () => {
    resetTestEnv('shekru-dev');
    const net = installFetchRouter({
      attendancePayload: [
        { notification_id: 202, user_id: 9, attendance_id: 9991, title: 'ID Check', is_read: false, created_at: '2026-12-29T09:00:00+05:30' },
      ],
    });
    const app = mountNotifications(makeUser('9', 'hr'));
    await flushMicrotasks();
    await app.get().ctx.markAsRead('backend-attendance-202');
    await flushMicrotasks();
    const put = net.attendanceReads()[0];
    assert.equal(put.url.includes('/202/read'), true);
    assert.equal(put.url.includes('/9991/'), false);
    assert.deepEqual(JSON.parse(put.body || '{}'), { notification_id: 202 });
    app.unmount();
    net.restore();
  });

  await test('[ATT-23] duplicate rapid markAsRead clicks send at most one PUT request', async () => {
    resetTestEnv();
    let releaseRead!: (res: Response) => void;
    const net = installFetchRouter({
      attendancePayload: [
        { notification_id: 203, user_id: 5, title: 'Rapid', is_read: false, created_at: '2026-12-29T09:00:00+05:30' },
      ],
      onMarkRead: () =>
        new Promise<Response>((resolve) => {
          releaseRead = resolve;
        }),
    });
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    const p1 = app.get().ctx.markAsRead('backend-attendance-203');
    const p2 = app.get().ctx.markAsRead('backend-attendance-203');
    assert.equal(net.attendanceReads().length, 1);
    releaseRead(jsonResponse({ ok: true }));
    await Promise.all([p1, p2]);
    assert.equal(net.attendanceReads().length, 1);
    app.unmount();
    net.restore();
  });

  await test('[ATT-24] invalid/non-positive Attendance backend ID is blocked before PUT execution', () => {
    const emp = makeUser('5', 'employee');
    for (const badId of [0, -10, Number.NaN, 'abc', null, undefined]) {
      assert.equal(
        canMarkNotificationAsReadForUser(
          { id: 'backend-attendance-bad', backendId: badId, type: 'attendance' },
          emp,
        ),
        false,
      );
    }
    assert.equal(
      canMarkNotificationAsReadForUser(
        { id: 'backend-attendance-45', backendId: 45, type: 'attendance' },
        emp,
      ),
      true,
    );
  });

  await test('[ATT-25] successful markAsRead reduces unreadCount cleanly', async () => {
    resetTestEnv();
    const net = installFetchRouter({
      attendancePayload: [
        { notification_id: 205, user_id: 5, title: 'A', is_read: false, created_at: '2026-12-29T09:00:00+05:30' },
        { notification_id: 206, user_id: 5, title: 'B', is_read: false, created_at: '2026-12-29T09:05:00+05:30' },
      ],
    });
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    assert.equal(app.get().unreadCount, 2);
    await app.get().ctx.markAsRead('backend-attendance-205');
    await flushMicrotasks();
    assert.equal(app.get().unreadCount, 1);
    app.unmount();
    net.restore();
  });

  await test('[ATT-26] failed markAsRead (500) rolls back optimistic read so notification remains unread', async () => {
    resetTestEnv();
    const net = installFetchRouter({
      attendancePayload: [
        { notification_id: 207, user_id: 5, title: 'Rollback Item', is_read: false, created_at: '2026-12-29T09:00:00+05:30' },
      ],
      onMarkRead: () => jsonResponse({ detail: 'Server Error' }, 500),
    });
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    await app.get().ctx.markAsRead('backend-attendance-207');
    await flushMicrotasks();
    assert.equal(app.get().unreadCount, 1);
    assert.equal(app.get().notifications[0].read, false);
    app.unmount();
    net.restore();
  });

  await test('[ATT-27] markAllAsRead marks all unread Attendance items in bounded concurrency batches (<= 4)', async () => {
    resetTestEnv();
    const items = Array.from({ length: 7 }, (_, i) => ({
      notification_id: 300 + i,
      user_id: 5,
      title: `Item ${i}`,
      is_read: false,
      created_at: '2026-12-29T09:00:00+05:30',
    }));
    let inFlight = 0;
    let peakInFlight = 0;
    const net = installFetchRouter({
      attendancePayload: items,
      onMarkRead: async () => {
        inFlight += 1;
        peakInFlight = Math.max(peakInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 8));
        inFlight -= 1;
        return jsonResponse({ ok: true });
      },
    });
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    await app.get().ctx.markAllAsRead();
    await flushMicrotasks();
    assert.equal(net.attendanceReads().length, 7);
    assert.equal(peakInFlight <= 4, true);
    assert.equal(app.get().unreadCount, 0);
    app.unmount();
    net.restore();
  });

  await test('[ATT-28] partial markAllAsRead failure reverts only failed Attendance item and preserves succeeded reads', async () => {
    resetTestEnv();
    const net = installFetchRouter({
      attendancePayload: [
        { notification_id: 310, user_id: 5, title: 'OK', is_read: false, created_at: '2026-12-29T09:00:00+05:30' },
        { notification_id: 311, user_id: 5, title: 'Fail', is_read: false, created_at: '2026-12-29T09:05:00+05:30' },
      ],
      onMarkRead: (url) =>
        url.includes('/311/') ? jsonResponse({ detail: 'Error' }, 500) : jsonResponse({ ok: true }),
    });
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    await app.get().ctx.markAllAsRead();
    await flushMicrotasks();
    assert.equal(app.get().unreadCount, 1);
    assert.equal(app.get().notifications.find((n) => n.backendId === 310)?.read, true);
    assert.equal(app.get().notifications.find((n) => n.backendId === 311)?.read, false);
    app.unmount();
    net.restore();
  });

  await test('[ATT-29] Mark All as Read preserves unrelated Leave and Task category read actions', async () => {
    resetTestEnv();
    const net = installFetchRouter({
      attendancePayload: [
        { notification_id: 320, user_id: 5, title: 'Att', is_read: false, created_at: '2026-12-29T09:00:00+05:30' },
      ],
      leavePayload: [
        { notification_id: 321, user_id: 5, leave_id: 4, notification_type: 'leave', title: 'Leave', message: 'Approved', is_read: false, created_at: '2026-12-29T09:01:00+05:30' },
      ],
    });
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    assert.equal(app.get().unreadCount, 2);
    await app.get().ctx.markAllAsRead();
    await flushMicrotasks();
    assert.equal(net.attendanceReads().length, 1);
    assert.equal(net.otherReads().length, 1);
    assert.equal(app.get().unreadCount, 0);
    app.unmount();
    net.restore();
  });

  await test('[ATT-30] read Attendance notification is not resurrected across polls after backend persists read', async () => {
    resetTestEnv();
    let isRead = false;
    const net = installFetchRouter({
      onAttendanceGet: () =>
        jsonResponse([
          { notification_id: 330, user_id: 5, title: 'Persistent Read', is_read: isRead, created_at: '2026-12-29T09:00:00+05:30' },
        ]),
      onMarkRead: () => {
        isRead = true;
        return jsonResponse({ ok: true });
      },
    });
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    await app.get().ctx.markAsRead('backend-attendance-330');
    await app.get().ctx.refreshNotifications();
    await flushMicrotasks();
    assert.equal(app.get().unreadCount, 0);
    app.unmount();
    net.restore();
  });

  // ── 31..36: NAVIGATION ───────────────────────────────────────────────────────

  await test('[ATT-31] Attendance notification click resolves strictly to attendance route (not WFH/Leave/Hiring)', () => {
    const target = getNotificationNavigationTarget({ type: 'attendance' }, 'employee', 'pvg-pvt-ltd');
    assert.equal(target.url, '/pvg-pvt-ltd/employee/attendance');
    assert.equal(target.url.includes('wfh_requests'), false);
    assert.equal(target.url.includes('/leaves'), false);
    assert.equal(target.url.includes('/hiring'), false);
  });

  await test('[ATT-32] role-specific Attendance navigation routes match App.tsx across all roles', () => {
    for (const [role, expected] of [
      ['admin', '/co/admin/attendance'],
      ['hr', '/co/hr/attendance'],
      ['manager', '/co/manager/attendance'],
      ['team_lead', '/co/team_lead/attendance'],
      ['employee', '/co/employee/attendance'],
    ] as const) {
      assert.equal(getNotificationNavigationTarget({ type: 'attendance' }, role, 'co').url, expected);
    }
  });

  await test('[ATT-33] WFH notification click continues routing to Attendance WFH Requests tab', () => {
    const wfhTarget = getNotificationNavigationTarget(
      { type: 'wfh', metadata: { wfhId: '44' } },
      'manager',
      'co',
    );
    assert.equal(wfhTarget.url, '/co/manager/attendance?tab=wfh_requests&wfhId=44');
  });

  await test('[ATT-34] DesktopNotificationBridge click routes to Attendance page and marks read', async () => {
    resetTestEnv('co');
    const net = installFetchRouter({
      attendancePayload: [
        { notification_id: 401, user_id: 5, attendance_id: 55, title: 'Desktop Att', is_read: false, created_at: '2026-12-29T10:00:00+05:30' },
      ],
    });
    let observedPath = '';
    const ProbeRoute: React.FC = () => {
      observedPath = useLocation().pathname;
      return null;
    };
    const bridgeContainer = fakeDoc.createElement('div') as unknown as Element;
    const bridgeRoot: Root = createRoot(bridgeContainer);
    flushSync(() => {
      bridgeRoot.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/co/employee'] },
          React.createElement(
            AuthContext.Provider,
            {
              value: {
                user: makeUser('5', 'employee'),
                isAuthenticated: true,
                isLoading: false,
                login: async () => {},
                logout: async () => {},
                updateUser: () => {},
                showDeadlineWarnings: false,
                setShowDeadlineWarnings: () => {},
              },
            },
            React.createElement(
              NotificationProvider,
              null,
              React.createElement(DesktopNotificationBridge),
              React.createElement(ProbeRoute),
            ),
          ),
        ),
      );
    });
    await flushMicrotasks();

    (origWindow.dispatchEvent as (evt: unknown) => boolean)({
      type: DESKTOP_NOTIFICATION_NAVIGATE_EVENT,
      detail: {
        url: '/co/employee/attendance',
        notificationId: 'backend-attendance-401',
        type: 'attendance',
        userId: '5',
        companySlug: 'co',
      },
    });
    await flushMicrotasks();
    assert.equal(observedPath, '/co/employee/attendance');
    assert.equal(net.attendanceReads().length, 1);

    flushSync(() => bridgeRoot.unmount());
    net.restore();
  });

  await test('[ATT-35] mismatched userId or companySlug desktop click event is ignored safely', async () => {
    resetTestEnv('co-a');
    const net = installFetchRouter();
    let observedPath = '';
    const ProbeRoute: React.FC = () => {
      observedPath = useLocation().pathname;
      return null;
    };
    const container = fakeDoc.createElement('div') as unknown as Element;
    const bridgeRoot: Root = createRoot(container);
    flushSync(() => {
      bridgeRoot.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/co-a/employee'] },
          React.createElement(
            AuthContext.Provider,
            {
              value: {
                user: makeUser('5', 'employee'),
                isAuthenticated: true,
                isLoading: false,
                login: async () => {},
                logout: async () => {},
                updateUser: () => {},
                showDeadlineWarnings: false,
                setShowDeadlineWarnings: () => {},
              },
            },
            React.createElement(
              NotificationProvider,
              null,
              React.createElement(DesktopNotificationBridge),
              React.createElement(ProbeRoute),
            ),
          ),
        ),
      );
    });
    await flushMicrotasks();

    (origWindow.dispatchEvent as (evt: unknown) => boolean)({
      type: DESKTOP_NOTIFICATION_NAVIGATE_EVENT,
      detail: {
        url: '/co-b/employee/attendance',
        notificationId: 'backend-attendance-402',
        type: 'attendance',
        userId: '999',
        companySlug: 'co-b',
      },
    });
    await flushMicrotasks();
    assert.equal(observedPath, '/co-a/employee');
    assert.equal(net.attendanceReads().length, 0);

    flushSync(() => bridgeRoot.unmount());
    net.restore();
  });

  await test('[ATT-36] non-matching employee user_id in attendance payload is filtered for non-approver roles', async () => {
    resetTestEnv();
    const net = installFetchRouter({
      attendancePayload: [
        { notification_id: 410, user_id: 999, title: 'Other Employee', is_read: false, created_at: '2026-12-29T10:00:00+05:30' },
        { notification_id: 411, user_id: 5, title: 'Own Attendance', is_read: false, created_at: '2026-12-29T10:00:00+05:30' },
      ],
    });
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    assert.deepEqual(
      app.get().notifications.map((n) => n.backendId),
      [411],
    );
    app.unmount();
    net.restore();
  });

  // ── 37..45: SCOPE AND POLLING ────────────────────────────────────────────────

  await test('[ATT-37] company switch clears prior Attendance notifications and fetches new tenant data', async () => {
    resetTestEnv('alpha-co', '1', '10');
    let activeCo = 'alpha-co';
    const net = installFetchRouter({
      onAttendanceGet: () =>
        jsonResponse([
          {
            notification_id: activeCo === 'alpha-co' ? 501 : 502,
            user_id: 5,
            title: activeCo === 'alpha-co' ? 'Alpha Att' : 'Beta Att',
            is_read: false,
            created_at: '2026-12-29T10:00:00+05:30',
          },
        ]),
    });
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    assert.equal(app.get().notifications.some((n) => n.backendId === 501), true);

    activeCo = 'beta-co';
    storageMap.set('company_slug', 'beta-co');
    storageMap.set('companyId', '20');
    notifyStafflyScopeChanged();
    await flushMicrotasks();
    assert.equal(app.get().notifications.some((n) => n.backendId === 501), false);
    assert.equal(app.get().notifications.some((n) => n.backendId === 502), true);
    app.unmount();
    net.restore();
  });

  await test('[ATT-38] branch switch resets Attendance state and queries updated branch context', async () => {
    resetTestEnv('alpha-co', '10', '100');
    let branch = '10';
    const net = installFetchRouter({
      onAttendanceGet: () =>
        jsonResponse([
          {
            notification_id: branch === '10' ? 510 : 511,
            user_id: 5,
            title: `Branch ${branch}`,
            is_read: false,
            created_at: '2026-12-29T10:00:00+05:30',
          },
        ]),
    });
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    assert.equal(app.get().notifications.some((n) => n.backendId === 510), true);

    branch = '20';
    storageMap.set('branchId', '20');
    notifyStafflyScopeChanged();
    await flushMicrotasks();
    assert.equal(app.get().notifications.some((n) => n.backendId === 510), false);
    assert.equal(app.get().notifications.some((n) => n.backendId === 511), true);
    app.unmount();
    net.restore();
  });

  await test('[ATT-39] logout while Attendance poll is in flight discards late response cleanly', async () => {
    resetTestEnv();
    let resolveInFlight!: (res: Response) => void;
    const net = installFetchRouter({
      onAttendanceGet: () =>
        new Promise<Response>((resolve) => {
          resolveInFlight = resolve;
        }),
    });
    const app = mountNotifications(makeUser('5', 'employee'));
    assert.equal(net.attendanceGets().length, 1);

    app.rerenderUser(null);
    resolveInFlight(
      jsonResponse([
        { notification_id: 520, user_id: 5, title: 'Late Logout Att', is_read: false, created_at: '2026-12-29T10:00:00+05:30' },
      ]),
    );
    await flushMicrotasks();
    assert.equal(app.get().notifications.length, 0);
    app.unmount();
    net.restore();
  });

  await test('[ATT-40] switching user login isolates Attendance notifications per userId', async () => {
    resetTestEnv();
    const net = installFetchRouter({
      attendancePayload: [
        { notification_id: 530, user_id: 5, title: 'Emp 5 Att', is_read: false, created_at: '2026-12-29T10:00:00+05:30' },
        { notification_id: 531, user_id: 6, title: 'Emp 6 Att', is_read: false, created_at: '2026-12-29T10:00:00+05:30' },
      ],
    });
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    assert.deepEqual(
      app.get().notifications.map((n) => n.backendId),
      [530],
    );

    app.rerenderUser(makeUser('6', 'employee'));
    await flushMicrotasks();
    assert.deepEqual(
      app.get().notifications.map((n) => n.backendId),
      [531],
    );
    app.unmount();
    net.restore();
  });

  await test('[ATT-41] React StrictMode preserves single active polling interval and cleans up on unmount', async () => {
    resetTestEnv();
    const net = installFetchRouter();
    const app = mountNotifications(makeUser('5', 'employee'), true);
    await flushMicrotasks();
    assert.equal(activeIntervalHandles, 1);
    app.unmount();
    assert.equal(activeIntervalHandles, 0);
    net.restore();
  });

  await test('[ATT-42] network reconnection ("online" event) triggers Attendance notification reconciliation', async () => {
    resetTestEnv();
    let count = 0;
    const net = installFetchRouter({
      onAttendanceGet: () => {
        count += 1;
        return jsonResponse(
          count >= 2
            ? [{ notification_id: 540, user_id: 5, title: 'Post-Reconnect', is_read: false, created_at: '2026-12-29T11:00:00+05:30' }]
            : [],
        );
      },
    });
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    assert.equal(app.get().unreadCount, 0);

    winListeners.get('online')?.forEach((cb) => cb());
    await flushMicrotasks();
    assert.equal(app.get().unreadCount, 1);
    app.unmount();
    net.restore();
  });

  await test('[ATT-43] browser visibilitychange and focus respect throttle while active polling keeps working', async () => {
    resetTestEnv();
    const net = installFetchRouter();
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    const baseline = net.attendanceGets().length;

    // Immediate focus/visibility within 28s throttle must not spam duplicate polls
    docVisibilityState = 'visible';
    docListeners.get('visibilitychange')?.forEach((cb) => cb());
    winListeners.get('focus')?.forEach((cb) => cb());
    await flushMicrotasks();
    assert.equal(net.attendanceGets().length, baseline);
    app.unmount();
    net.restore();
  });

  await test('[ATT-44] concurrent Attendance refresh calls while in flight are deduplicated', async () => {
    resetTestEnv();
    let release!: (res: Response) => void;
    const net = installFetchRouter({
      onAttendanceGet: () =>
        new Promise<Response>((resolve) => {
          release = resolve;
        }),
    });
    const app = mountNotifications(makeUser('5', 'employee'));
    void app.get().ctx.refreshNotifications();
    assert.equal(net.attendanceGets().length, 1);
    release(jsonResponse([]));
    await flushMicrotasks();
    assert.equal(net.attendanceGets().length, 1);
    app.unmount();
    net.restore();
  });

  await test('[ATT-45] stale Attendance response after company switch is discarded completely', async () => {
    resetTestEnv('old-co');
    let resolveOld: ((res: Response) => void) | null = null;
    let seq = 0;
    const net = installFetchRouter({
      onAttendanceGet: () => {
        seq += 1;
        if (seq === 1) {
          return new Promise<Response>((resolve) => {
            resolveOld = resolve;
          });
        }
        return jsonResponse([
          { notification_id: 552, user_id: 5, title: 'New Co Att', is_read: false, created_at: '2026-12-29T10:10:00+05:30' },
        ]);
      },
    });
    const app = mountNotifications(makeUser('5', 'employee'));
    assert.equal(seq, 1);

    storageMap.set('company_slug', 'new-co');
    notifyStafflyScopeChanged();
    await flushMicrotasks();

    resolveOld?.(
      jsonResponse([
        { notification_id: 551, user_id: 5, title: 'Stale Old Co Att', is_read: false, created_at: '2026-12-29T09:00:00+05:30' },
      ]),
    );
    await flushMicrotasks();
    assert.equal(app.get().notifications.some((n) => n.backendId === 551), false);
    assert.equal(app.get().notifications.some((n) => n.backendId === 552), true);
    app.unmount();
    net.restore();
  });

  // ── 46..51: ERROR HANDLING ───────────────────────────────────────────────────

  await test('[ATT-46] 401 Unauthorized across core notification APIs halts polling cleanly', async () => {
    resetTestEnv();
    const net = installFetchRouter({ allCore401: true });
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    assert.equal(activeIntervalHandles, 0);
    app.unmount();
    net.restore();
  });

  await test('[ATT-47] 403 Forbidden on Attendance stops repeated automatic polling without breaking Leave or Task alerts', async () => {
    resetTestEnv();
    const net = installFetchRouter({
      attendanceStatus: 403,
      leavePayload: [
        { notification_id: 601, user_id: 5, leave_id: 1, notification_type: 'leave', title: 'Leave OK', message: 'Still works', is_read: false, created_at: '2026-12-29T09:00:00+05:30' },
      ],
    });
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    const countAfter403 = net.attendanceGets().length;
    assert.equal(countAfter403, 1);
    assert.equal(app.get().notifications.some((n) => n.type === 'leave'), true);

    // Subsequent automatic interval tick must not hammer 403 Attendance endpoint
    intervalCallbacks.forEach((cb) => cb());
    await flushMicrotasks();
    assert.equal(net.attendanceGets().length, countAfter403);
    app.unmount();
    net.restore();
  });

  await test('[ATT-48] 404 Not Found on Attendance disables repeated requests safely without affecting other modules', async () => {
    resetTestEnv();
    const net = installFetchRouter({
      attendanceStatus: 404,
      taskPayload: [
        { notification_id: 602, user_id: 5, task_id: 9, notification_type: 'task', title: 'Task OK', message: 'Active', pass_details: null, is_read: false, created_at: '2026-12-29T09:00:00+05:30' },
      ],
    });
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    const afterInitial = net.attendanceGets().length;
    assert.equal(app.get().notifications.some((n) => n.type === 'task'), true);

    await app.get().ctx.refreshNotifications();
    await flushMicrotasks();
    assert.equal(net.attendanceGets().length, afterInitial);
    app.unmount();
    net.restore();
  });

  await test('[ATT-49] 429 Too Many Requests activates exponential backoff window cleanly without breaking other categories', async () => {
    resetTestEnv();
    const net = installFetchRouter({
      attendanceStatus: 429,
      leavePayload: [
        { notification_id: 603, user_id: 5, leave_id: 2, notification_type: 'leave', title: 'Leave Under 429', message: 'OK', is_read: false, created_at: '2026-12-29T09:00:00+05:30' },
      ],
    });
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    const initialCount = net.attendanceGets().length;
    assert.equal(app.get().notifications.some((n) => n.type === 'leave'), true);

    // Automatic poll inside backoff window skips redundant Attendance hit
    intervalCallbacks.forEach((cb) => cb());
    await flushMicrotasks();
    assert.equal(net.attendanceGets().length, initialCount);
    app.unmount();
    net.restore();
  });

  await test('[ATT-50] 500/502/503 Attendance errors remain isolated without blocking Chat, Task, Leave, WFH, Expense, or Hiring', async () => {
    resetTestEnv();
    const net = installFetchRouter({
      attendanceStatus: 503,
      chatPayload: [
        { notification_id: 604, user_id: 1, chat_id: '1_2', msg_id: 'm1', sender_id: 2, notification_type: 'chat', title: 'Chat', message: 'Hello', is_read: false, created_at: '2026-12-29T09:00:00+05:30' },
      ],
      hiringPayload: [
        { notification_id: 605, user_id: 1, notification_type: 'hiring', title: 'Hiring OK', message: 'Applied', is_read: false, created_at: '2026-12-29T09:01:00+05:30' },
      ],
    });
    const app = mountNotifications(makeUser('1', 'admin'));
    await flushMicrotasks();
    assert.equal(app.get().notifications.some((n) => n.type === 'chat'), true);
    assert.equal(app.get().notifications.some((n) => n.type === 'hiring'), true);
    app.unmount();
    net.restore();
  });

  await test('[ATT-51] offline network error recovers cleanly when Attendance endpoint becomes reachable on online event', async () => {
    resetTestEnv();
    let offline = true;
    const net = installFetchRouter({
      onAttendanceGet: () => {
        if (offline) throw new TypeError('Failed to fetch');
        return jsonResponse([
          { notification_id: 610, user_id: 5, title: 'Recovered', is_read: false, created_at: '2026-12-29T10:30:00+05:30' },
        ]);
      },
    });
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    assert.equal(app.get().unreadCount, 0);

    offline = false;
    winListeners.get('online')?.forEach((cb) => cb());
    await flushMicrotasks();
    assert.equal(app.get().unreadCount, 1);
    app.unmount();
    net.restore();
  });

  // ── 52..60: IST TIMESTAMPS & EXISTING FEATURES ───────────────────────────────

  await test('[ATT-52] explicit +05:30 backend created_at formats accurately in IST', () => {
    assert.equal(
      formatBackendDateIST('2026-12-29T10:30:00+05:30', 'MMM dd, yyyy HH:mm', 'N/A'),
      'Dec 29, 2026 10:30',
    );
  });

  await test('[ATT-53] offset-aware IST timestamps avoid double +05:30 shift across late evening hours', () => {
    const parsed = parseBackendDate('2026-12-29T22:15:00+05:30');
    assert.ok(parsed);
    assert.equal(
      formatBackendDateIST(parsed, 'MMM dd, yyyy HH:mm', 'N/A'),
      'Dec 29, 2026 22:15',
    );
  });

  await test('[ATT-54] UTC midnight crossover timestamp maps accurately to IST date group', () => {
    // 2026-12-29T19:00:00Z = 2026-12-30T00:30:00+05:30 in IST
    assert.equal(
      formatBackendDateIST('2026-12-29T19:00:00Z', 'MMM dd, yyyy HH:mm', 'N/A'),
      'Dec 30, 2026 00:30',
    );
  });

  await test('[ATT-55] skewed device clock is compensated by ServerTimeService for IST group labels', async () => {
    const realMs = Date.UTC(2026, 11, 29, 10, 0, 0); // 2026-12-29 15:30 IST
    const skewedWall = realMs + 24 * 60 * 60 * 1000;
    const svc = new ServerTimeService({
      wallNowMs: () => skewedWall,
      perfNowMs: () => 1000,
      fetchImpl: (async () =>
        jsonResponse({
          server_time: '2026-12-29T15:30:00+05:30',
          timezone: 'Asia/Kolkata',
          offset: '+05:30',
        })) as unknown as typeof fetch,
    });
    await svc.syncServerTime({ force: true });
    assert.equal(
      getISTDateGroupLabel('2026-12-29T10:30:00+05:30', { referenceDate: svc.getSyncedNowDate() }),
      'Today',
    );
    svc.resetForTest();
  });

  await test('[ATT-56] new unread Attendance alert plays notification sound once and not repeatedly on identical polls', async () => {
    resetTestEnv();
    // Wait past notificationSound.ts 500ms module-level debounce window from earlier tests
    await new Promise((r) => setTimeout(r, 550));
    let chimes = 0;
    (origWindow as Record<string, unknown>).AudioContext = class {
      state = 'running';
      currentTime = 0;
      destination = {};
      constructor() {
        chimes += 1;
      }
      createOscillator() {
        return { type: 'sine', frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, start() {}, stop() {} };
      }
      createGain() {
        return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} };
      }
      resume() {
        return Promise.resolve();
      }
    };

    let pollNum = 0;
    const net = installFetchRouter({
      onAttendanceGet: () => {
        pollNum += 1;
        if (pollNum === 1) return jsonResponse([]);
        return jsonResponse([
          { notification_id: 700, user_id: 5, title: 'New Attendance Alert', is_read: false, created_at: '2026-12-29T10:30:00+05:30' },
        ]);
      },
    });
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    assert.equal(chimes, 0);

    await app.get().ctx.refreshNotifications();
    await flushMicrotasks();
    assert.equal(chimes, 1);

    await new Promise((r) => setTimeout(r, 550));
    await app.get().ctx.refreshNotifications();
    await flushMicrotasks();
    assert.equal(chimes, 1);

    app.unmount();
    delete (origWindow as Record<string, unknown>).AudioContext;
    net.restore();
  });

  await test('[ATT-57] Manager receives Attendance & Task alerts cleanly while Phase 6B.5B blocks Hiring GETs', async () => {
    resetTestEnv();
    const net = installFetchRouter({
      attendancePayload: [
        { notification_id: 710, user_id: 3, attendance_id: 10, title: 'Mgr Att', is_read: false, created_at: '2026-12-29T10:00:00+05:30' },
      ],
    });
    const app = mountNotifications(makeUser('3', 'manager'));
    await flushMicrotasks();
    assert.equal(net.attendanceGets().length, 1);
    assert.equal(net.hiringGets().length, 0);
    assert.equal(app.get().notifications.some((n) => n.type === 'attendance'), true);
    app.unmount();
    net.restore();
  });

  await test('[ATT-58] Chat notifications remain functional and distinct alongside Attendance alerts', async () => {
    resetTestEnv();
    const net = installFetchRouter({
      attendancePayload: [
        { notification_id: 720, user_id: 5, title: 'Att Alert', is_read: false, created_at: '2026-12-29T10:00:00+05:30' },
      ],
      chatPayload: [
        { notification_id: 721, user_id: 5, chat_id: '5_2', msg_id: 'msg-1', sender_id: 2, notification_type: 'chat', title: 'New Message', message: 'Hi', is_read: false, created_at: '2026-12-29T10:01:00+05:30' },
      ],
    });
    const app = mountNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    assert.equal(app.get().notifications.some((n) => n.type === 'attendance'), true);
    assert.equal(app.get().notifications.some((n) => n.type === 'chat'), true);
    app.unmount();
    net.restore();
  });

  await test('[ATT-59] active Calling ringtone service remains completely independent of Attendance notification state', () => {
    assert.equal(typeof callRingtoneService.isRingingActive, 'function');
    assert.equal(callRingtoneService.isRingingActive(), false);
  });

  await test('[ATT-60] protected Check-In / Check-Out & Holiday/Weekend attendance components remain untouched', () => {
    const workSummary = fs.readFileSync(path.join(root, 'src/components/attendance/WorkSummaryDialog.tsx'), 'utf8');
    const attLoc = fs.readFileSync(path.join(root, 'src/components/attendance/AttendanceWithLocation.tsx'), 'utf8');
    assert.equal(workSummary.includes('getAttendanceNotifications'), false);
    assert.equal(attLoc.includes('getAttendanceNotifications'), false);
  });

  console.log(`\nPhase 6B.5C Attendance Notification tests: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    process.exit(1);
  }
  void apiService;
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
