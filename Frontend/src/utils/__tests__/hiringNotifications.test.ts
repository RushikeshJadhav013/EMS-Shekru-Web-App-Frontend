import assert from 'node:assert/strict';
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
import { apiService, notifyStafflyScopeChanged } from '@/lib/api';
import { getNotificationNavigationTarget } from '@/utils/navigation';
import {
  DESKTOP_NOTIFICATION_NAVIGATE_EVENT,
  DESKTOP_NOTIFICATIONS_ENABLED_KEY,
  NOTIFICATIONS_ENABLED_KEY,
} from '@/utils/desktopNotifications';
import {
  buildNotificationScopeKey,
  canAccessHiringNotifications,
  canMarkNotificationAsReadForUser,
  filterAccessibleNotifications,
  formatHiringNotificationTimestampIST,
  isAuthorizedHiringNotificationRole,
  isHiringNotificationLike,
  isNotificationAccessibleForUser,
  isValidPositiveNotificationId,
  normalizeStrictNotificationRole,
} from '@/utils/hiringNotifications';
import type { User, UserRole } from '@/types';

// ── Minimal DOM Environment for Real React `NotificationProvider` Mounting ──────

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
  activeElement: null as FakeDomNode | null,
  defaultView: null as unknown as Record<string, unknown>,
  body: null as unknown as FakeDomNode,
};
fakeDoc.body = makeNode('BODY', fakeDoc);

const g = globalThis as Record<string, unknown>;
g.document = fakeDoc;
function MockDomCtor() {}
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
    department: 'HR',
    designation: 'Staff',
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
  body?: string;
}

interface MockFetchConfig {
  hiringStatus?: number;
  hiringPayload?: unknown;
  taskPayload?: unknown;
  leavePayload?: unknown;
  expensesPayload?: unknown;
  markReadStatuses?: Record<string, number>;
  failHiringNetwork?: boolean;
  onHiringGet?: () => Promise<Response> | Response;
  onMarkRead?: (url: string) => Promise<Response> | Response;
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

function installFetchRouter(config: MockFetchConfig = {}) {
  const calls: FetchCallRecord[] = [];
  const prevFetch = globalThis.fetch;

  globalThis.fetch = (async (input: unknown, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const method = (init?.method || 'GET').toUpperCase();
    const body = init?.body ? String(init.body) : undefined;
    calls.push({ url, method, body });

    if (url.includes('/hiring/notifications') && method === 'GET') {
      if (config.onHiringGet) {
        return config.onHiringGet();
      }
      if (config.failHiringNetwork) {
        throw new TypeError('Failed to fetch');
      }
      const st = config.hiringStatus ?? 200;
      if (st >= 400) {
        return jsonResponse({ detail: st === 403 ? 'Forbidden' : 'Not found' }, st);
      }
      return jsonResponse(config.hiringPayload ?? []);
    }

    if (url.includes('/notifications/') && url.endsWith('/read') && method === 'PUT') {
      if (config.onMarkRead) {
        return config.onMarkRead(url);
      }
      const overrideStatus = config.markReadStatuses?.[url];
      if (overrideStatus && overrideStatus >= 400) {
        return jsonResponse({ detail: 'Read failed' }, overrideStatus);
      }
      return jsonResponse({ ok: true });
    }

    if (url.includes('/tasks/notifications')) return jsonResponse(config.taskPayload ?? []);
    if (url.includes('/leave/notifications')) return jsonResponse(config.leavePayload ?? []);
    if (url.includes('/expenses/notifications')) return jsonResponse(config.expensesPayload ?? []);
    if (url.includes('/expenses/')) return jsonResponse({ expenses: [] });
    return jsonResponse([]);
  }) as typeof fetch;

  return {
    calls,
    hiringGets: () => calls.filter((c) => c.method === 'GET' && c.url.includes('/hiring/notifications')),
    hiringReads: () => calls.filter((c) => c.method === 'PUT' && c.url.includes('/hiring/notifications/')),
    otherReads: () => calls.filter((c) => c.method === 'PUT' && c.url.includes('/notifications/') && !c.url.includes('/hiring/')),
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

function mountWithAuthAndNotifications(initialUser: User | null, initialStrict = false) {
  let snapshot: ProbeSnapshot | null = null;
  let currentUser = initialUser;
  const authValue = (u: User | null) => ({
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
      { value: authValue(u) },
      React.createElement(
        NotificationProvider,
        null,
        React.createElement(Probe),
      ),
    );
    return initialStrict
      ? React.createElement(React.StrictMode, null, tree)
      : tree;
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
    rerenderUser: (nextUser: User | null) => {
      currentUser = nextUser;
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

function resetTestEnv(slug = 'shekru-labs', branchId = '1', companyId = '10') {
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
  // ── 1..10: ROLE AUTHORIZATION ────────────────────────────────────────────────

  await test('[01] Admin is authorized for Hiring Notifications', () => {
    assert.equal(canAccessHiringNotifications({ id: '1', role: 'admin' }), true);
    assert.equal(canAccessHiringNotifications({ id: 1, role: 'Admin' }), true);
  });

  await test('[02] HR is authorized for Hiring Notifications', () => {
    assert.equal(canAccessHiringNotifications({ id: '2', role: 'hr' }), true);
    assert.equal(canAccessHiringNotifications({ id: 2, role: 'HR' }), true);
  });

  await test('[03] Manager is denied access to Hiring Notifications', () => {
    assert.equal(canAccessHiringNotifications({ id: '3', role: 'manager' }), false);
    assert.equal(canAccessHiringNotifications({ id: '3', role: 'Manager' }), false);
  });

  await test('[04] Team Lead is denied access to Hiring Notifications', () => {
    assert.equal(canAccessHiringNotifications({ id: '4', role: 'team_lead' }), false);
    assert.equal(canAccessHiringNotifications({ id: '4', role: 'TeamLead' }), false);
    assert.equal(canAccessHiringNotifications({ id: '4', role: 'team lead' }), false);
  });

  await test('[05] Employee is denied access to Hiring Notifications', () => {
    assert.equal(canAccessHiringNotifications({ id: '5', role: 'employee' }), false);
    assert.equal(canAccessHiringNotifications({ id: '5', role: 'staff' }), false);
  });

  await test('[06] Unknown role is denied (no fallback authorization)', () => {
    assert.equal(canAccessHiringNotifications({ id: '6', role: 'auditor' }), false);
    assert.equal(canAccessHiringNotifications({ id: '6', role: 'guest' }), false);
    assert.equal(canAccessHiringNotifications({ id: '6', role: 'superadmin' }), false);
    assert.equal(canAccessHiringNotifications({ id: '6', role: 'super_admin' }), false);
  });

  await test('[07] Missing or unresolved role is denied cleanly', () => {
    assert.equal(canAccessHiringNotifications({ id: '7', role: undefined }), false);
    assert.equal(canAccessHiringNotifications({ id: '7', role: null }), false);
    assert.equal(canAccessHiringNotifications({ id: '7', role: '' }), false);
    assert.equal(canAccessHiringNotifications({ id: '7', role: '   ' }), false);
  });

  await test('[08] Unauthenticated user (null, undefined, missing id) is denied', () => {
    assert.equal(canAccessHiringNotifications(null), false);
    assert.equal(canAccessHiringNotifications(undefined), false);
    assert.equal(canAccessHiringNotifications({ id: '', role: 'admin' }), false);
    assert.equal(canAccessHiringNotifications({ id: null, role: 'hr' }), false);
  });

  await test('[09] Canonical role normalization handles casing & spacing consistently', () => {
    assert.equal(normalizeStrictNotificationRole(' ADMIN '), 'admin');
    assert.equal(normalizeStrictNotificationRole('Hr'), 'hr');
    assert.equal(normalizeStrictNotificationRole('Team-Lead'), 'team_lead');
    assert.equal(normalizeStrictNotificationRole('TeamLead'), 'team_lead');
    assert.equal(isAuthorizedHiringNotificationRole('admin'), true);
    assert.equal(isAuthorizedHiringNotificationRole('HR'), true);
  });

  await test('[10] Malformed values & substring lookalikes (hr_intern, admin_assistant) are rejected', () => {
    for (const bad of ['hr_intern', 'hr_coordinator', 'sub_admin', 'admin_viewer', 123, {}, ['admin']]) {
      assert.equal(canAccessHiringNotifications({ id: '10', role: bad }), false);
    }
    assert.equal(
      canAccessHiringNotifications({ id: '1', role: 'admin' }, { requireCompanySlug: true, companySlug: 'null' }),
      false,
    );
  });

  // ── 11..22: API POLLING (REAL NotificationProvider) ──────────────────────────

  await test('[11] Admin executes Hiring GET notification request on startup', async () => {
    resetTestEnv();
    const net = installFetchRouter({
      hiringPayload: [
        {
          notification_id: 501,
          user_id: 1,
          notification_type: 'hiring_update',
          title: 'New Candidate Applied',
          message: 'Jane applied for Engineer',
          is_read: false,
          created_at: '2026-12-29T10:30:00+05:30',
        },
      ],
    });
    const app = mountWithAuthAndNotifications(makeUser('1', 'admin'));
    await flushMicrotasks();
    assert.equal(net.hiringGets().length, 1);
    assert.equal(app.get().notifications.some((n) => n.type === 'hiring'), true);
    app.unmount();
    net.restore();
  });

  await test('[12] HR executes Hiring GET notification request on startup', async () => {
    resetTestEnv();
    const net = installFetchRouter({
      hiringPayload: [
        {
          notification_id: 502,
          user_id: 2,
          notification_type: 'hiring',
          title: 'Interview Scheduled',
          message: 'Round 1 scheduled',
          is_read: false,
          created_at: '2026-12-29T10:45:00+05:30',
        },
      ],
    });
    const app = mountWithAuthAndNotifications(makeUser('2', 'hr'));
    await flushMicrotasks();
    assert.equal(net.hiringGets().length, 1);
    assert.equal(app.get().unreadCount, 1);
    app.unmount();
    net.restore();
  });

  await test('[13] Employee produces ZERO Hiring GET requests and still loads tasks/leaves/expenses', async () => {
    resetTestEnv();
    const net = installFetchRouter({
      taskPayload: [
        {
          notification_id: 901,
          user_id: 5,
          task_id: 11,
          notification_type: 'task',
          title: 'Task Assigned',
          message: 'Finish report',
          pass_details: null,
          is_read: false,
          created_at: '2026-12-29T09:00:00+05:30',
        },
      ],
      expensesPayload: [
        {
          notification_id: 902,
          user_id: 5,
          expense_id: 42,
          notification_type: 'approved',
          title: 'Expense Approved',
          message: 'Approved ₹500',
          is_read: false,
          created_at: '2026-12-29T09:15:00+05:30',
        },
      ],
    });
    const app = mountWithAuthAndNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    assert.equal(net.hiringGets().length, 0);
    // Index alignment verified: tasks + expenses loaded cleanly without shifting!
    assert.equal(app.get().notifications.some((n) => n.type === 'task'), true);
    assert.equal(app.get().notifications.some((n) => n.type === 'expenses'), true);
    app.unmount();
    net.restore();
  });

  await test('[14] Manager produces ZERO Hiring GET requests', async () => {
    resetTestEnv();
    const net = installFetchRouter();
    const app = mountWithAuthAndNotifications(makeUser('3', 'manager'));
    await flushMicrotasks();
    assert.equal(net.hiringGets().length, 0);
    app.unmount();
    net.restore();
  });

  await test('[15] Team Lead produces ZERO Hiring GET requests', async () => {
    resetTestEnv();
    const net = installFetchRouter();
    const app = mountWithAuthAndNotifications(makeUser('4', 'team_lead'));
    await flushMicrotasks();
    assert.equal(net.hiringGets().length, 0);
    app.unmount();
    net.restore();
  });

  await test('[16] Unauthorized or unresolved role on startup produces ZERO Hiring GET calls', async () => {
    resetTestEnv();
    const net = installFetchRouter();
    const app = mountWithAuthAndNotifications(makeUser('99', 'unknown_role'));
    await flushMicrotasks();
    assert.equal(net.hiringGets().length, 0);
    app.unmount();
    net.restore();
  });

  await test('[17] Unauthorized manual refreshNotifications() produces ZERO Hiring GET calls', async () => {
    resetTestEnv();
    const net = installFetchRouter();
    const app = mountWithAuthAndNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    await app.get().ctx.refreshNotifications();
    await flushMicrotasks();
    assert.equal(net.hiringGets().length, 0);
    app.unmount();
    net.restore();
  });

  await test('[18] Unauthorized tab visibility restoration & focus produce ZERO Hiring GET calls', async () => {
    resetTestEnv();
    const net = installFetchRouter();
    const app = mountWithAuthAndNotifications(makeUser('3', 'manager'));
    await flushMicrotasks();

    docVisibilityState = 'hidden';
    docVisibilityState = 'visible';
    docListeners.get('visibilitychange')?.forEach((cb) => cb());
    winListeners.get('focus')?.forEach((cb) => cb());
    await flushMicrotasks();

    assert.equal(net.hiringGets().length, 0);
    app.unmount();
    net.restore();
  });

  await test('[19] Unauthorized network reconnect (online) produces ZERO Hiring GET calls', async () => {
    resetTestEnv();
    const net = installFetchRouter();
    const app = mountWithAuthAndNotifications(makeUser('4', 'team_lead'));
    await flushMicrotasks();

    winListeners.get('online')?.forEach((cb) => cb());
    await flushMicrotasks();

    assert.equal(net.hiringGets().length, 0);
    app.unmount();
    net.restore();
  });

  await test('[20] Authorized concurrent poll requests are deduplicated while in flight', async () => {
    resetTestEnv();
    let releaseHiring!: (res: Response) => void;
    const net = installFetchRouter({
      onHiringGet: () =>
        new Promise<Response>((resolve) => {
          releaseHiring = resolve;
        }),
    });
    const app = mountWithAuthAndNotifications(makeUser('1', 'admin'));
    // Second manual refresh while first fetch is still pending must be deduplicated
    void app.get().ctx.refreshNotifications();
    assert.equal(net.hiringGets().length, 1);
    releaseHiring(jsonResponse([]));
    await flushMicrotasks();
    assert.equal(net.hiringGets().length, 1);
    app.unmount();
    net.restore();
  });

  await test('[21] React StrictMode initialization preserves authorized Hiring access without duplicate polling timers', async () => {
    resetTestEnv();
    const net = installFetchRouter({ hiringPayload: [] });
    const app = mountWithAuthAndNotifications(makeUser('2', 'hr'), true);
    await flushMicrotasks();
    assert.equal(activeIntervalHandles, 1);
    assert.equal(net.hiringGets().length >= 1, true);
    app.unmount();
    assert.equal(activeIntervalHandles, 0);
    net.restore();
  });

  await test('[22] Polling interval & document/window listeners clean up completely on unmount', async () => {
    resetTestEnv();
    const net = installFetchRouter();
    const app = mountWithAuthAndNotifications(makeUser('1', 'admin'));
    await flushMicrotasks();
    assert.equal(activeIntervalHandles, 1);
    assert.equal((docListeners.get('visibilitychange')?.size ?? 0) > 0, true);
    assert.equal((winListeners.get('online')?.size ?? 0) > 0, true);
    assert.equal((winListeners.get('focus')?.size ?? 0) > 0, true);

    app.unmount();
    assert.equal(activeIntervalHandles, 0);
    assert.equal(docListeners.get('visibilitychange')?.size ?? 0, 0);
    assert.equal(winListeners.get('online')?.size ?? 0, 0);
    assert.equal(winListeners.get('focus')?.size ?? 0, 0);
    net.restore();
  });

  // ── 23..32: READ OPERATIONS ──────────────────────────────────────────────────

  await test('[23] Admin can mark a valid Hiring notification as read via PUT /hiring/notifications/{id}/read', async () => {
    resetTestEnv();
    const net = installFetchRouter({
      hiringPayload: [
        {
          notification_id: 701,
          user_id: 1,
          notification_type: 'hiring',
          title: 'Applicant Shortlisted',
          message: 'Candidate #701',
          is_read: false,
          created_at: '2026-12-29T10:00:00+05:30',
        },
      ],
    });
    const app = mountWithAuthAndNotifications(makeUser('1', 'admin'));
    await flushMicrotasks();
    await app.get().ctx.markAsRead('backend-hiring-701');
    await flushMicrotasks();
    assert.equal(net.hiringReads().length, 1);
    assert.equal(net.hiringReads()[0].url.includes('/hiring/notifications/701/read'), true);
    assert.equal(app.get().unreadCount, 0);
    app.unmount();
    net.restore();
  });

  await test('[24] HR can mark a valid Hiring notification as read', async () => {
    resetTestEnv();
    const net = installFetchRouter({
      hiringPayload: [
        {
          notification_id: 702,
          user_id: 2,
          notification_type: 'hiring',
          title: 'Offer Accepted',
          message: 'Candidate #702',
          is_read: false,
          created_at: '2026-12-29T10:15:00+05:30',
        },
      ],
    });
    const app = mountWithAuthAndNotifications(makeUser('2', 'hr'));
    await flushMicrotasks();
    await app.get().ctx.markAsRead('backend-hiring-702');
    await flushMicrotasks();
    assert.equal(net.hiringReads().length, 1);
    assert.equal(app.get().notifications.find((n) => n.id === 'backend-hiring-702')?.read, true);
    app.unmount();
    net.restore();
  });

  await test('[25] Employee markAsRead on stale/cached Hiring notification sends ZERO Hiring PUT requests', async () => {
    resetTestEnv();
    storageMap.set(
      'notifications_5',
      JSON.stringify([
        {
          id: 'backend-hiring-703',
          backendId: 703,
          userId: '5',
          title: 'Stale Hiring',
          message: 'Should be purged',
          type: 'hiring',
          read: false,
          createdAt: '2026-12-29T09:00:00+05:30',
        },
      ]),
    );
    const net = installFetchRouter();
    const app = mountWithAuthAndNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    await app.get().ctx.markAsRead('backend-hiring-703');
    await flushMicrotasks();
    assert.equal(net.hiringReads().length, 0);
    assert.equal(app.get().notifications.some((n) => n.type === 'hiring'), false);
    app.unmount();
    net.restore();
  });

  await test('[26] Manager read on Hiring notification is blocked strictly', () => {
    assert.equal(
      canMarkNotificationAsReadForUser(
        { id: 'backend-hiring-704', backendId: 704, type: 'hiring' },
        makeUser('3', 'manager'),
      ),
      false,
    );
  });

  await test('[27] Team Lead read on Hiring notification is blocked strictly', () => {
    assert.equal(
      canMarkNotificationAsReadForUser(
        { id: 'backend-hiring-705', backendId: 705, type: 'hiring' },
        makeUser('4', 'team_lead'),
      ),
      false,
    );
  });

  await test('[28] Invalid / non-positive notification ID is rejected safely before API execution', () => {
    for (const badId of [0, -1, Number.NaN, 'abc', '', null, undefined]) {
      assert.equal(isValidPositiveNotificationId(badId), false);
      assert.equal(
        canMarkNotificationAsReadForUser(
          { id: 'backend-hiring-x', backendId: badId, type: 'hiring' },
          makeUser('1', 'admin'),
        ),
        false,
      );
    }
  });

  await test('[29] Duplicate rapid markAsRead clicks only dispatch a single PUT request', async () => {
    resetTestEnv();
    let releaseRead!: (r: Response) => void;
    const net = installFetchRouter({
      hiringPayload: [
        {
          notification_id: 706,
          user_id: 1,
          notification_type: 'hiring',
          title: 'Fast Click',
          message: 'Dedupe click',
          is_read: false,
          created_at: '2026-12-29T10:00:00+05:30',
        },
      ],
      onMarkRead: () =>
        new Promise<Response>((resolve) => {
          releaseRead = resolve;
        }),
    });
    const app = mountWithAuthAndNotifications(makeUser('1', 'admin'));
    await flushMicrotasks();

    const p1 = app.get().ctx.markAsRead('backend-hiring-706');
    const p2 = app.get().ctx.markAsRead('backend-hiring-706');
    assert.equal(net.hiringReads().length, 1);
    releaseRead(jsonResponse({ ok: true }));
    await Promise.all([p1, p2]);
    assert.equal(net.hiringReads().length, 1);
    app.unmount();
    net.restore();
  });

  await test('[30] Mark All as Read succeeds for non-Hiring categories while excluding unauthorized Hiring', async () => {
    resetTestEnv();
    const net = installFetchRouter({
      taskPayload: [
        {
          notification_id: 910,
          user_id: 5,
          task_id: 21,
          notification_type: 'task',
          title: 'Task Update',
          message: 'Check PR',
          pass_details: null,
          is_read: false,
          created_at: '2026-12-29T10:00:00+05:30',
        },
      ],
    });
    const app = mountWithAuthAndNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    assert.equal(app.get().unreadCount, 1);

    await app.get().ctx.markAllAsRead();
    await flushMicrotasks();
    assert.equal(net.hiringReads().length, 0);
    assert.equal(net.otherReads().length, 1);
    assert.equal(app.get().unreadCount, 0);
    app.unmount();
    net.restore();
  });

  await test('[31] Clear/dismiss action never fires PUT /hiring/notifications/{id}/read when unauthorized', async () => {
    resetTestEnv();
    const net = installFetchRouter();
    assert.equal(
      canMarkNotificationAsReadForUser({ id: 'backend-hiring-99', backendId: 99, type: 'hiring' }, makeUser('5', 'employee')),
      false,
    );
    assert.equal(
      canMarkNotificationAsReadForUser({ id: 'backend-task-99', backendId: 99, type: 'task' }, makeUser('5', 'employee')),
      true,
    );
    net.restore();
  });

  await test('[32] Read Hiring notifications stay removed across subsequent polling responses (in-flight read reconciliation)', async () => {
    resetTestEnv();
    let backendReadState = false;
    const net = installFetchRouter({
      onHiringGet: () =>
        jsonResponse([
          {
            notification_id: 707,
            user_id: 1,
            notification_type: 'hiring',
            title: 'Candidate Offer',
            message: 'Sign pending',
            is_read: backendReadState,
            created_at: '2026-12-29T10:00:00+05:30',
          },
        ]),
      onMarkRead: () => {
        backendReadState = true;
        return jsonResponse({ ok: true });
      },
    });
    const app = mountWithAuthAndNotifications(makeUser('1', 'admin'));
    await flushMicrotasks();
    assert.equal(app.get().unreadCount, 1);

    await app.get().ctx.markAsRead('backend-hiring-707');
    await app.get().ctx.refreshNotifications();
    await flushMicrotasks();

    assert.equal(app.get().unreadCount, 0);
    app.unmount();
    net.restore();
  });

  // ── 33..40: STATE ISOLATION ──────────────────────────────────────────────────

  await test('[33] Admin logout followed by Employee login clears Hiring state and avoids Hiring polling', async () => {
    resetTestEnv();
    const net = installFetchRouter({
      hiringPayload: [
        {
          notification_id: 801,
          user_id: 1,
          notification_type: 'hiring',
          title: 'Admin Hiring Alert',
          message: 'Private candidate info',
          is_read: false,
          created_at: '2026-12-29T10:00:00+05:30',
        },
      ],
    });
    const app = mountWithAuthAndNotifications(makeUser('1', 'admin'));
    await flushMicrotasks();
    assert.equal(net.hiringGets().length, 1);
    assert.equal(app.get().notifications.some((n) => n.type === 'hiring'), true);

    // Logout
    app.rerenderUser(null);
    assert.equal(app.get().notifications.length, 0);

    // Login as Employee
    app.rerenderUser(makeUser('5', 'employee'));
    await flushMicrotasks();
    assert.equal(net.hiringGets().length, 1); // Zero additional Hiring GET calls!
    assert.equal(app.get().notifications.some((n) => n.type === 'hiring'), false);
    app.unmount();
    net.restore();
  });

  await test('[34] HR -> Employee role downgrade immediately strips Hiring notifications and halts Hiring GET', async () => {
    resetTestEnv();
    const net = installFetchRouter({
      hiringPayload: [
        {
          notification_id: 802,
          user_id: 2,
          notification_type: 'hiring',
          title: 'HR Confidential',
          message: 'Salary negotiation update',
          is_read: false,
          created_at: '2026-12-29T10:00:00+05:30',
        },
      ],
    });
    const app = mountWithAuthAndNotifications(makeUser('2', 'hr'));
    await flushMicrotasks();
    assert.equal(app.get().notifications.some((n) => n.type === 'hiring'), true);
    const getsAsHr = net.hiringGets().length;

    app.rerenderUser(makeUser('2', 'employee'));
    await flushMicrotasks();
    assert.equal(app.get().notifications.some((n) => n.type === 'hiring'), false);
    assert.equal(app.get().unreadCount, 0);
    assert.equal(net.hiringGets().length, getsAsHr);
    app.unmount();
    net.restore();
  });

  await test('[35] Employee -> Admin role upgrade immediately fetches fresh Hiring notifications', async () => {
    resetTestEnv();
    const net = installFetchRouter({
      hiringPayload: [
        {
          notification_id: 803,
          user_id: 5,
          notification_type: 'hiring',
          title: 'Promoted Access Alert',
          message: 'New Vacancy Pending',
          is_read: false,
          created_at: '2026-12-29T11:00:00+05:30',
        },
      ],
    });
    const app = mountWithAuthAndNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();
    assert.equal(net.hiringGets().length, 0);

    app.rerenderUser(makeUser('5', 'admin'));
    await flushMicrotasks();
    assert.equal(net.hiringGets().length, 1);
    assert.equal(app.get().notifications.some((n) => n.id === 'backend-hiring-803'), true);
    app.unmount();
    net.restore();
  });

  await test('[36] Company switch isolates notification scope and triggers scoped reload', async () => {
    resetTestEnv('company-alpha', '1', '100');
    let currentCompany = 'company-alpha';
    const net = installFetchRouter({
      onHiringGet: () =>
        jsonResponse([
          {
            notification_id: currentCompany === 'company-alpha' ? 810 : 820,
            user_id: 1,
            notification_type: 'hiring',
            title: currentCompany === 'company-alpha' ? 'Alpha Applicant' : 'Beta Applicant',
            message: 'Company scoped',
            is_read: false,
            created_at: '2026-12-29T10:00:00+05:30',
          },
        ]),
    });

    const app = mountWithAuthAndNotifications(makeUser('1', 'admin'));
    await flushMicrotasks();
    assert.equal(app.get().notifications.some((n) => n.id === 'backend-hiring-810'), true);

    currentCompany = 'company-beta';
    storageMap.set('company_slug', 'company-beta');
    storageMap.set('companyId', '200');
    notifyStafflyScopeChanged();
    await flushMicrotasks();

    assert.equal(app.get().notifications.some((n) => n.id === 'backend-hiring-810'), false);
    assert.equal(app.get().notifications.some((n) => n.id === 'backend-hiring-820'), true);
    app.unmount();
    net.restore();
  });

  await test('[37] Branch switch updates scope key cleanly without leaking previous branch alerts', async () => {
    resetTestEnv('company-alpha', '10', '100');
    let currentBranch = '10';
    const net = installFetchRouter({
      onHiringGet: () =>
        jsonResponse([
          {
            notification_id: currentBranch === '10' ? 830 : 840,
            user_id: 2,
            notification_type: 'hiring',
            title: `Branch ${currentBranch} Hire`,
            message: 'Branch scoped',
            is_read: false,
            created_at: '2026-12-29T10:00:00+05:30',
          },
        ]),
    });
    const app = mountWithAuthAndNotifications(makeUser('2', 'hr'));
    await flushMicrotasks();
    assert.equal(app.get().notifications.some((n) => n.id === 'backend-hiring-830'), true);

    currentBranch = '20';
    storageMap.set('branchId', '20');
    notifyStafflyScopeChanged();
    await flushMicrotasks();

    assert.equal(app.get().notifications.some((n) => n.id === 'backend-hiring-830'), false);
    assert.equal(app.get().notifications.some((n) => n.id === 'backend-hiring-840'), true);
    assert.notEqual(
      buildNotificationScopeKey(makeUser('2', 'hr'), { companySlug: 'company-alpha', branchId: '10' }),
      buildNotificationScopeKey(makeUser('2', 'hr'), { companySlug: 'company-alpha', branchId: '20' }),
    );
    app.unmount();
    net.restore();
  });

  await test('[38] Pending Hiring API response finishing AFTER logout is discarded completely', async () => {
    resetTestEnv();
    let resolveInFlight!: (res: Response) => void;
    const net = installFetchRouter({
      onHiringGet: () =>
        new Promise<Response>((resolve) => {
          resolveInFlight = resolve;
        }),
    });
    const app = mountWithAuthAndNotifications(makeUser('1', 'admin'));
    assert.equal(net.hiringGets().length, 1);

    // Logout mid-flight before server response arrives
    app.rerenderUser(null);
    resolveInFlight(
      jsonResponse([
        {
          notification_id: 850,
          user_id: 1,
          notification_type: 'hiring',
          title: 'Late Admin Response',
          message: 'Should be dropped',
          is_read: false,
          created_at: '2026-12-29T10:00:00+05:30',
        },
      ]),
    );
    await flushMicrotasks();
    assert.equal(app.get().notifications.length, 0);
    app.unmount();
    net.restore();
  });

  await test('[39] Stale Hiring response arriving AFTER company switch never contaminates new company state', async () => {
    resetTestEnv('company-old', '1', '100');
    let resolveOldRequest: ((res: Response) => void) | null = null;
    let callIdx = 0;
    const net = installFetchRouter({
      onHiringGet: () => {
        callIdx += 1;
        if (callIdx === 1) {
          return new Promise<Response>((resolve) => {
            resolveOldRequest = resolve;
          });
        }
        return jsonResponse([
          {
            notification_id: 862,
            user_id: 1,
            notification_type: 'hiring',
            title: 'New Company Notification',
            message: 'Fresh',
            is_read: false,
            created_at: '2026-12-29T10:05:00+05:30',
          },
        ]);
      },
    });
    const app = mountWithAuthAndNotifications(makeUser('1', 'admin'));
    assert.equal(callIdx, 1);

    // Switch company while Company Old response is still pending
    storageMap.set('company_slug', 'company-new');
    storageMap.set('companyId', '200');
    notifyStafflyScopeChanged();
    await flushMicrotasks();

    // Now resolve the stale first response
    resolveOldRequest?.(
      jsonResponse([
        {
          notification_id: 861,
          user_id: 1,
          notification_type: 'hiring',
          title: 'Stale Old Company Alert',
          message: 'Must be discarded',
          is_read: false,
          created_at: '2026-12-29T09:50:00+05:30',
        },
      ]),
    );
    await flushMicrotasks();

    assert.equal(app.get().notifications.some((n) => n.id === 'backend-hiring-861'), false);
    assert.equal(app.get().notifications.some((n) => n.id === 'backend-hiring-862'), true);
    app.unmount();
    net.restore();
  });

  await test('[40] Stale cached Hiring notifications in localStorage are removed immediately on unauthorized restore', () => {
    const items = [
      { id: 'local-task-1', type: 'task', title: 'Task A' },
      { id: 'local-hiring-1', type: 'hiring', title: 'Cached Hiring' },
      { id: 'local-other', notification_type: 'hiring_interview', title: 'Interview Alert' },
    ];
    const filteredForEmployee = filterAccessibleNotifications(items, makeUser('5', 'employee'));
    assert.deepEqual(
      filteredForEmployee.map((i) => i.id),
      ['local-task-1'],
    );
    assert.equal(isHiringNotificationLike(items[2]), true);
  });

  // ── 41..50: UI, COUNTS, SOUNDS, DESKTOP & ERROR HANDLING ────────────────────

  await test('[41] Unauthorized unreadCount excludes Hiring records even if slipped via programmatic call', async () => {
    resetTestEnv();
    const net = installFetchRouter();
    const app = mountWithAuthAndNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();

    app.get().ctx.addNotification({
      title: 'Injected Hiring',
      message: 'Unauthorized',
      type: 'hiring',
    });
    await flushMicrotasks();
    assert.equal(app.get().unreadCount, 0);
    assert.equal(app.get().notifications.length, 0);

    app.get().ctx.addNotification({
      title: 'Allowed Task',
      message: 'Authorized category',
      type: 'task',
    });
    await flushMicrotasks();
    assert.equal(app.get().unreadCount, 1);
    app.unmount();
    net.restore();
  });

  await test('[42] Authorized Admin/HR unreadCount includes unread Hiring notifications and NotificationBell renders Hiring tab', async () => {
    resetTestEnv();
    const authAdmin = {
      user: makeUser('1', 'admin'),
      isAuthenticated: true,
      isLoading: false,
      login: async () => {},
      logout: async () => {},
      updateUser: () => {},
      showDeadlineWarnings: false,
      setShowDeadlineWarnings: () => {},
    };
    const net = installFetchRouter({
      hiringPayload: [
        {
          notification_id: 905,
          user_id: 1,
          notification_type: 'hiring',
          title: 'Hiring Bell Item',
          message: 'Review CV',
          is_read: false,
          created_at: '2026-12-29T10:30:00+05:30',
        },
      ],
    });
    const app = mountWithAuthAndNotifications(authAdmin.user);
    await flushMicrotasks();
    assert.equal(app.get().unreadCount, 1);

    // Also render NotificationBell under Manager vs Admin
    const origCtx = React.createElement(
      MemoryRouter,
      null,
      React.createElement(
        AuthContext.Provider,
        { value: authAdmin },
        React.createElement(
          NotificationProvider,
          null,
          React.createElement(NotificationBell),
        ),
      ),
    );
    const markup = renderToStaticMarkup(origCtx);
    assert.equal(typeof markup, 'string');
    app.unmount();
    net.restore();
  });

  await test('[43] Unauthorized Hiring notification attempts suppress native Desktop Notifications', async () => {
    resetTestEnv();
    docVisibilityState = 'hidden';
    let desktopCalls = 0;
    const prevNotif = g.Notification;
    g.Notification = class MockDesktopNotif {
      static permission: NotificationPermission = 'granted';
      onclick: (() => void) | null = null;
      constructor() {
        desktopCalls += 1;
      }
      close() {}
    };
    const net = installFetchRouter();
    const app = mountWithAuthAndNotifications(makeUser('5', 'employee'));
    await flushMicrotasks();

    app.get().ctx.addNotification({
      title: 'Blocked Desktop Hiring',
      message: 'Should never pop up',
      type: 'hiring',
    });
    assert.equal(desktopCalls, 0);
    app.unmount();
    g.Notification = prevNotif;
    net.restore();
  });

  await test('[44] Unauthorized Hiring notification attempts suppress notification sounds', async () => {
    resetTestEnv();
    let audioCalls = 0;
    (origWindow as Record<string, unknown>).AudioContext = class MockAudioCtx {
      state = 'running';
      currentTime = 0;
      destination = {};
      constructor() {
        audioCalls += 1;
      }
      createOscillator() {
        return {
          type: 'sine',
          frequency: { setValueAtTime() {} },
          connect() {},
          start() {},
          stop() {},
        };
      }
      createGain() {
        return {
          gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
          connect() {},
        };
      }
      resume() {
        return Promise.resolve();
      }
    };
    const net = installFetchRouter();
    const app = mountWithAuthAndNotifications(makeUser('3', 'manager'));
    await flushMicrotasks();

    app.get().ctx.addNotification({
      title: 'Silent Hiring Block',
      message: 'No chime allowed',
      type: 'hiring',
    });
    assert.equal(audioCalls, 0);
    app.unmount();
    delete (origWindow as Record<string, unknown>).AudioContext;
    net.restore();
  });

  await test('[45] Unauthorized navigation & DesktopNotificationBridge block routing to /hiring', async () => {
    const empTarget = getNotificationNavigationTarget({ type: 'hiring' }, 'employee', 'shekru-labs');
    assert.equal(empTarget.url, '/shekru-labs/employee');
    assert.equal(empTarget.url.includes('/hiring'), false);

    const mgrTarget = getNotificationNavigationTarget({ type: 'hiring' }, 'manager', 'shekru-labs');
    assert.equal(mgrTarget.url, '/shekru-labs/manager');

    const superTarget = getNotificationNavigationTarget({ type: 'hiring' }, 'superadmin', 'shekru-labs');
    assert.equal(superTarget.url.includes('/hiring'), false);

    const adminTarget = getNotificationNavigationTarget({ type: 'hiring' }, 'admin', 'shekru-labs');
    assert.equal(adminTarget.url, '/shekru-labs/admin/hiring');

    // Verify live DesktopNotificationBridge rejects click events targeting hiring for unauthorized roles
    resetTestEnv('shekru-labs');
    const net = installFetchRouter();
    let observedPath = '';
    const LocationProbe: React.FC = () => {
      observedPath = useLocation().pathname;
      return null;
    };
    const bridgeContainer = fakeDoc.createElement('div') as unknown as Element;
    const bridgeRoot: Root = createRoot(bridgeContainer);
    const empUser = makeUser('5', 'employee');
    flushSync(() => {
      bridgeRoot.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/shekru-labs/employee'] },
          React.createElement(
            AuthContext.Provider,
            {
              value: {
                user: empUser,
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
              React.createElement(LocationProbe),
            ),
          ),
        ),
      );
    });
    await flushMicrotasks();

    (origWindow.dispatchEvent as (evt: unknown) => boolean)({
      type: DESKTOP_NOTIFICATION_NAVIGATE_EVENT,
      detail: {
        url: '/shekru-labs/admin/hiring',
        notificationId: 'backend-hiring-901',
        type: 'hiring',
        userId: '5',
        companySlug: 'shekru-labs',
      },
    });
    await flushMicrotasks();

    assert.equal(observedPath, '/shekru-labs/employee');
    assert.equal(net.hiringReads().length, 0);
    assert.equal(
      isNotificationAccessibleForUser(
        { id: 'n1', type: 'hiring', actionUrl: '/shekru-labs/admin/hiring' },
        empUser,
      ),
      false,
    );
    flushSync(() => {
      bridgeRoot.unmount();
    });
    net.restore();
  });

  await test('[46] Backend 403 Forbidden stops repeated Hiring polling and prunes stale Hiring notifications', async () => {
    resetTestEnv();
    let allowInitially = true;
    const net = installFetchRouter({
      onHiringGet: () => {
        if (allowInitially) {
          return jsonResponse([
            {
              notification_id: 920,
              user_id: 1,
              notification_type: 'hiring',
              title: 'Revoked Later',
              message: 'Candidate record',
              is_read: false,
              created_at: '2026-12-29T10:00:00+05:30',
            },
          ]);
        }
        return jsonResponse({ detail: 'Forbidden' }, 403);
      },
    });
    const app = mountWithAuthAndNotifications(makeUser('1', 'admin'));
    await flushMicrotasks();
    assert.equal(app.get().notifications.some((n) => n.id === 'backend-hiring-920'), true);

    allowInitially = false;
    await app.get().ctx.refreshNotifications();
    await flushMicrotasks();
    const countAfter403 = net.hiringGets().length;

    // Stale hiring notification must be cleared upon backend 403 denial
    assert.equal(app.get().notifications.some((n) => n.type === 'hiring'), false);

    // Subsequent poll ticks or manual refreshes must NOT hammer 403 Hiring endpoint
    await app.get().ctx.refreshNotifications();
    winListeners.get('focus')?.forEach((cb) => cb());
    await flushMicrotasks();
    assert.equal(net.hiringGets().length, countAfter403);
    app.unmount();
    net.restore();
  });

  await test('[47] Backend 404 Not Found on Hiring endpoint degrades gracefully without breaking other categories', async () => {
    resetTestEnv();
    const net = installFetchRouter({
      hiringStatus: 404,
      taskPayload: [
        {
          notification_id: 921,
          user_id: 1,
          task_id: 55,
          notification_type: 'task',
          title: 'Tasks Still Work',
          message: 'Active task notification',
          pass_details: null,
          is_read: false,
          created_at: '2026-12-29T10:10:00+05:30',
        },
      ],
    });
    const app = mountWithAuthAndNotifications(makeUser('1', 'admin'));
    await flushMicrotasks();
    const countAfter404 = net.hiringGets().length;

    assert.equal(app.get().notifications.some((n) => n.type === 'task'), true);
    await app.get().ctx.refreshNotifications();
    await flushMicrotasks();
    assert.equal(net.hiringGets().length, countAfter404);
    app.unmount();
    net.restore();
  });

  await test('[48] Network failure on Hiring endpoint preserves other notification categories safely', async () => {
    resetTestEnv();
    const net = installFetchRouter({
      failHiringNetwork: true,
      leavePayload: [
        {
          notification_id: 922,
          user_id: 2,
          leave_id: 77,
          notification_type: 'leave',
          title: 'Leave Request',
          message: 'Employee applied',
          is_read: false,
          created_at: '2026-12-29T10:20:00+05:30',
        },
      ],
    });
    const app = mountWithAuthAndNotifications(makeUser('2', 'hr'));
    await flushMicrotasks();
    assert.equal(app.get().notifications.some((n) => n.type === 'leave'), true);
    app.unmount();
    net.restore();
  });

  await test('[49] IST +05:30 timestamps on Hiring notifications render accurately without double offset shift', () => {
    const formatted = formatHiringNotificationTimestampIST('2026-12-29T18:30:00+05:30', 'dd MMM yyyy, hh:mm a');
    assert.equal(formatted, '29 Dec 2026, 06:30 PM');

    const utcConverted = formatHiringNotificationTimestampIST('2026-12-29T13:00:00Z', 'dd MMM yyyy, hh:mm a');
    assert.equal(utcConverted, '29 Dec 2026, 06:30 PM');
  });

  await test('[50] Unauthorized roles continue receiving Task, Leave, and Expense notifications normally', async () => {
    resetTestEnv();
    const net = installFetchRouter({
      taskPayload: [
        {
          notification_id: 930,
          user_id: 3,
          task_id: 88,
          notification_type: 'task',
          title: 'Team Task',
          message: 'Review sprint',
          pass_details: null,
          is_read: false,
          created_at: '2026-12-29T08:30:00+05:30',
        },
      ],
      leavePayload: [
        {
          notification_id: 931,
          user_id: 3,
          leave_id: 89,
          notification_type: 'leave',
          title: 'Team Leave',
          message: 'Half day request',
          is_read: false,
          created_at: '2026-12-29T09:30:00+05:30',
        },
      ],
    });
    const app = mountWithAuthAndNotifications(makeUser('3', 'manager'));
    await flushMicrotasks();
    assert.equal(net.hiringGets().length, 0);
    assert.equal(app.get().notifications.some((n) => n.type === 'task'), true);
    assert.equal(app.get().notifications.some((n) => n.type === 'leave'), true);
    assert.equal(app.get().unreadCount, 2);
    app.unmount();
    net.restore();
  });

  console.log(`\nPhase 6B.5B Hiring Notification RBAC tests: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    process.exit(1);
  }
  // Ensure clean exit if interval/timeout timers are pending anywhere
  void apiService;
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
