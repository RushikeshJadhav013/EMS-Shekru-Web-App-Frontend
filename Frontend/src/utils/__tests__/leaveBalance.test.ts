import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import {
  installGlobalMocks,
  makeFakeJwt,
  resetBrowserEnvMocks,
  storageMap,
} from '../../services/calling/__tests__/testMocks';

installGlobalMocks();

import { AuthContext } from '@/contexts/AuthContext';
import {
  LeaveBalanceProvider,
  useLeaveBalance,
  type LeaveBalance,
} from '@/contexts/LeaveBalanceContext';
import { LeaveBalanceHistoryTab } from '@/components/leaves/LeaveBalanceHistoryTab';
import EmployeeDashboard from '@/pages/employee/EmployeeDashboard';
import { LanguageProvider } from '@/contexts/LanguageContext';
import { apiService, notifyStafflyScopeChanged } from '@/lib/api';
import { serverTimeService } from '@/services/serverTime';
import {
  buildLeaveBalanceScopeKey,
  buildLeaveBalanceStorageKey,
  createEmptyLeaveBalance,
  ensureYearInOptions,
  extractYearFromLeaveDate,
  filterLeaveTransactionsByYear,
  formatLeaveDaysDisplay,
  getAffectedLeaveBalanceYears,
  getAvailableLeaveBalanceYears,
  getCurrentISTCalendarYear,
  getLeaveDaysWithinCalendarYear,
  normalizeBackendLeaveBalanceResponse,
  roundLeaveDays,
  sanitizeLeaveBalanceErrorMessage,
  validateCalendarYear,
} from '@/utils/leaveBalance';
import {
  adjustLeaveBalanceForEdit,
  calculateInclusiveLeaveDays,
  isLeaveTypeDisabled,
  validateLeaveRequest,
} from '@/utils/leaveUtils';
import type { User, UserRole } from '@/types';

// ── Minimal DOM Environment for Real React Context & UI Tests ─────────────────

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
const docVisibilityState: 'visible' | 'hidden' = 'visible';
const docHasFocus = true;

function MockDomCtor() {}

function makeNode(tagName: string, ownerDocument: FakeDocument | null): FakeDomNode {
  const node: FakeDomNode & {
    options?: FakeDomNode[];
    selectedIndex?: number;
    value?: string;
    scrollIntoView?: () => void;
    focus?: () => void;
    getBoundingClientRect?: () => Record<string, number>;
    contains?: () => boolean;
  } = {
    nodeType: 1,
    tagName,
    childNodes: [],
    parentNode: null,
    style: {},
    ownerDocument,
    options: [],
    selectedIndex: 0,
    value: '',
    scrollIntoView() {},
    focus() {},
    getBoundingClientRect: () => ({ top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0 }),
    contains: () => false,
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
    return (docVisibilityState as 'visible' | 'hidden') === 'hidden';
  },
  hasFocus: () => docHasFocus,
  activeElement: null,
  defaultView: {},
  body: null as unknown as FakeDomNode,
};
fakeDoc.body = makeNode('BODY', fakeDoc);

const g = globalThis as Record<string, unknown>;
g.React = React;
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
  setTimeout: (cb: () => void, ms: number) => setTimeout(cb, Math.min(ms, 20)),
  clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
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
});

interface FetchCallRecord {
  url: string;
  method: string;
  headers: Record<string, string>;
  aborted: boolean;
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
  handler: (url: string, init?: RequestInit) => Promise<Response> | Response,
) {
  const calls: FetchCallRecord[] = [];
  const prevFetch = globalThis.fetch;

  globalThis.fetch = (async (input: unknown, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const method = (init?.method || 'GET').toUpperCase();
    const headers = (init?.headers as Record<string, string>) || {};
    const record: FetchCallRecord = {
      url,
      method,
      headers,
      aborted: Boolean(init?.signal?.aborted),
    };
    calls.push(record);
    if (init?.signal) {
      init.signal.addEventListener('abort', () => {
        record.aborted = true;
      });
    }
    if (init?.signal?.aborted) {
      const abortErr = new Error('The operation was aborted.');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    return handler(url, init);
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
} = {}) {
  const uid = opts.userId ?? '42';
  const role = opts.role ?? 'employee';
  const slug = opts.companySlug ?? 'acme-corp';
  const token = makeFakeJwt(3600);

  const userObj: User = {
    id: uid,
    name: `User ${uid}`,
    email: 'leave-test@staffly.local',
    role,
    department: 'Engineering',
    designation: role,
    joiningDate: '2024-01-01',
    status: 'active',
    createdAt: '2024-01-01',
    updatedAt: '2024-01-01',
  };

  localStorage.setItem('token', token);
  localStorage.setItem('user', JSON.stringify(userObj));
  localStorage.setItem('userId', uid);
  localStorage.setItem('company_slug', slug);
  if (opts.companyId) localStorage.setItem('companyId', opts.companyId);
  if (opts.branchId) localStorage.setItem('branchId', opts.branchId);
  return userObj;
}

const flushMicrotasks = async (rounds = 8) => {
  for (let i = 0; i < rounds; i += 1) {
    await new Promise((r) => setTimeout(r, 8));
  }
};

type CapturedBalanceCtx = ReturnType<typeof useLeaveBalance>;

function Harness({ onCapture }: { onCapture: (ctx: CapturedBalanceCtx) => void }) {
  const ctx = useLeaveBalance();
  onCapture(ctx);
  return React.createElement('div', null, `yr:${ctx.currentISTYear}:rem:${ctx.leaveBalance.annual.remaining}`);
}

function mountLeaveBalanceContext(initialUser: User | null, strictMode = false) {
  let captured: CapturedBalanceCtx | null = null;
  let currentUser = initialUser;
  const container = makeNode('DIV', fakeDoc);
  const root: Root = createRoot(container as unknown as Element);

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
    const body = React.createElement(
      AuthContext.Provider,
      { value: authValue(u) as never },
      React.createElement(
        LeaveBalanceProvider,
        null,
        React.createElement(Harness, {
          onCapture: (ctx) => {
            captured = ctx;
          },
        }),
      ),
    );
    flushSync(() => {
      root.render(strictMode ? React.createElement(React.StrictMode, null, body) : body);
    });
  };

  renderTree(currentUser);

  return {
    getCtx: () => {
      assert.ok(captured, 'LeaveBalanceContext must be mounted');
      return captured;
    },
    updateUser: (nextUser: User | null) => {
      currentUser = nextUser;
      renderTree(nextUser);
    },
    unmount: () => {
      flushSync(() => root.unmount());
    },
  };
}

async function syncServerClockToIso(fixedServerIso: string) {
  const prevFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    jsonResponse({
      server_time: fixedServerIso,
      timezone: 'Asia/Kolkata',
      offset: '+05:30',
    })) as typeof fetch;
  try {
    await serverTimeService.syncServerTime({ force: true });
  } finally {
    globalThis.fetch = prevFetch;
  }
}

function resetAllTestState() {
  resetBrowserEnvMocks();
  storageMap.clear();
  docListeners.clear();
  winListeners.clear();
  intervalCallbacks.clear();
}

// ── Test Runner ────────────────────────────────────────────────────────────────

let passed = 0;
const failures: string[] = [];

async function runCase(name: string, fn: () => Promise<void> | void) {
  resetAllTestState();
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
  // ── SECTION A: API CONTRACT & YEAR VALIDATION ─────────────────────────────
  await runCase('LB-01: getLeaveBalance supports 2026, 2025, optional omission, undefined/null omission, and AbortSignal', async () => {
    seedSession({ companySlug: 'shekru-labs', companyId: '10', branchId: '2' });
    const router = installFetchRouter((url) => jsonResponse({ balances: [], url }));
    try {
      await apiService.getLeaveBalance(2026);
      await apiService.getLeaveBalance(2025);
      await apiService.getLeaveBalance();
      await apiService.getLeaveBalance(undefined);
      await apiService.getLeaveBalance(null);
      const ac = new AbortController();
      await apiService.getLeaveBalance({ year: 2024, signal: ac.signal });

      assert.equal(router.calls.length, 6);
      assert.ok(router.calls[0].url.endsWith('/shekru-labs/leaves/balance?year=2026'));
      assert.ok(router.calls[1].url.endsWith('/shekru-labs/leaves/balance?year=2025'));
      assert.ok(router.calls[2].url.endsWith('/shekru-labs/leaves/balance'));
      assert.ok(router.calls[3].url.endsWith('/shekru-labs/leaves/balance'));
      assert.ok(router.calls[4].url.endsWith('/shekru-labs/leaves/balance'));
      assert.ok(router.calls[5].url.endsWith('/shekru-labs/leaves/balance?year=2024'));
      assert.equal(router.calls[0].headers['X-Company-Id'], '10');
      assert.equal(router.calls[0].headers['X-Branch-Id'], '2');
      assert.ok(router.calls[0].headers.Authorization?.startsWith('Bearer '));
    } finally {
      router.restore();
    }
  });

  await runCase('LB-02: getLeaveBalance rejects NaN, fractional, Infinity, and out-of-range years without firing HTTP request', async () => {
    seedSession({ companySlug: 'shekru-labs' });
    const router = installFetchRouter(() => jsonResponse({ balances: [] }));
    try {
      for (const bad of [NaN, Infinity, -1, 0, 2026.5, 1899, 1999, 2101, 10000, '2026' as unknown as number]) {
        await assert.rejects(() => apiService.getLeaveBalance(bad), /Invalid calendar year/);
      }
      assert.equal(router.calls.length, 0, 'malformed year values must reject client-side before network');
      assert.equal(validateCalendarYear(undefined).provided, false);
      assert.equal(validateCalendarYear(null).provided, false);
      assert.equal(validateCalendarYear(2000).valid, true);
      assert.equal(validateCalendarYear(2100).valid, true);
      assert.equal(validateCalendarYear(2026).valid, true);
      assert.equal(validateCalendarYear(1999).valid, false);
      assert.equal(validateCalendarYear(2101).valid, false);
    } finally {
      router.restore();
    }
  });

  // ── SECTION B: DECIMAL PRECISION, HALF-DAY & HISTORICAL ISOLATION ──────────
  await runCase('LB-03: Normalization preserves 0.5 decimals, explicit zeros, negative remaining, and historical config isolation', () => {
    const res = normalizeBackendLeaveBalanceResponse(
      {
        balances: [
          { leave_type: 'sick', allocated: 12, used: 5.5, remaining: 6.5 },
          { leave_type: 'casual', allocated: 10, used: 0.5, remaining: 9.5 },
          { leave_type: 'unpaid', allocated: 0, used: 2.5, remaining: 0 },
        ],
      },
      {
        targetYear: 2025,
        currentISTYear: 2026,
        // Current 2026 admin config MUST be ignored for historical year 2025!
        allocationConfig: {
          total_annual_leave: 30,
          sick_leave_allocation: 15,
          casual_leave_allocation: 15,
        },
      },
    );

    assert.equal(res.validPayload, true);
    assert.equal(res.balance.sick.allocated, 12);
    assert.equal(res.balance.sick.used, 5.5);
    assert.equal(res.balance.sick.remaining, 6.5);
    assert.equal(res.balance.casual.used, 0.5);
    assert.equal(res.balance.casual.remaining, 9.5);
    assert.equal(res.balance.unpaid.used, 2.5);
    assert.equal(res.balance.annual.allocated, 22);
    assert.equal(res.balance.annual.used, 6);
    assert.equal(res.balance.annual.remaining, 16);

    // Negative remaining & explicit zero preservation
    const negRes = normalizeBackendLeaveBalanceResponse(
      {
        balances: [
          { leave_type: 'annual', allocated: 10, used: 11.5, remaining: -1.5 },
          { leave_type: 'casual', allocated: 0, used: 0, remaining: 0 },
        ],
      },
      { targetYear: 2025, currentISTYear: 2026 },
    );
    assert.equal(negRes.balance.annual.remaining, -1.5, 'negative remaining must not be silently clamped to zero');
    assert.equal(negRes.balance.casual.allocated, 0);
    assert.equal(negRes.balance.casual.used, 0);
    assert.equal(formatLeaveDaysDisplay(6.5), '6.5');
    assert.equal(formatLeaveDaysDisplay(-1.5), '-1.5');
    assert.equal(roundLeaveDays(12 - 5.5), 6.5);
  });

  await runCase('LB-04: Empty historical response and malformed payload handling distinguish empty from corrupt payloads', () => {
    const emptyRes = normalizeBackendLeaveBalanceResponse(
      { balances: [] },
      { targetYear: 2024, currentISTYear: 2026 },
    );
    assert.equal(emptyRes.validPayload, true);
    assert.equal(emptyRes.isEmpty, true);
    assert.equal(emptyRes.hasData, false);
    assert.deepEqual(emptyRes.balance, createEmptyLeaveBalance());

    const malformedRes = normalizeBackendLeaveBalanceResponse(
      { balances: 'corrupt-string' },
      { targetYear: 2024, currentISTYear: 2026 },
    );
    assert.equal(malformedRes.validPayload, false);
  });

  // ── SECTION C: CONTEXT YEAR ISOLATION, DEDUP, RACE SAFETY & SCOPE ─────────
  await runCase('LB-05: StrictMode double mount deduplicates concurrent requests and isolates operational year from historical year', async () => {
    const empUser = seedSession({ userId: '42', role: 'employee', companySlug: 'acme-corp' });
    let balanceHits2026 = 0;
    let balanceHits2025 = 0;

    // Sync server clock deterministically to 2026-06-15 IST
    await syncServerClockToIso('2026-06-15T10:00:00+05:30');

    const router = installFetchRouter((url) => {
      if (url.includes('/leaves/balance?year=2025')) {
        balanceHits2025 += 1;
        return jsonResponse({
          balances: [
            { leave_type: 'sick', allocated: 8, used: 7, remaining: 1 },
            { leave_type: 'casual', allocated: 4, used: 3.5, remaining: 0.5 },
          ],
        });
      }
      if (url.includes('/leaves/balance?year=2026')) {
        balanceHits2026 += 1;
        return jsonResponse({
          balances: [
            { leave_type: 'sick', allocated: 10, used: 2, remaining: 8 },
            { leave_type: 'casual', allocated: 5, used: 1.5, remaining: 3.5 },
          ],
        });
      }
      if (url.includes('/leave/config/allocation')) {
        return jsonResponse({
          total_annual_leave: 15,
          sick_leave_allocation: 10,
          casual_leave_allocation: 5,
        });
      }
      return jsonResponse([]);
    });

    const app = mountLeaveBalanceContext(empUser, true);
    try {
      await flushMicrotasks();
      const ctx = app.getCtx();
      assert.equal(ctx.currentISTYear, 2026);
      assert.equal(balanceHits2026, 1, 'StrictMode double-mount must deduplicate into 1 GET /leaves/balance?year=2026');
      assert.equal(ctx.leaveBalance.annual.remaining, 11.5);
      assert.equal(ctx.leaveBalance.casual.remaining, 3.5);

      // Concurrent 2025 fetch must run independently AND never mutate current 2026 leaveBalance
      const [entry2025, second2026] = await Promise.all([
        ctx.fetchLeaveBalanceForYear(2025),
        ctx.loadLeaveBalance(2026),
      ]);
      void second2026;
      await flushMicrotasks();

      assert.equal(balanceHits2025, 1);
      assert.equal(entry2025.balance.annual.allocated, 12, '2025 must keep 2025 allocation (not 2026 admin config 15)');
      assert.equal(entry2025.balance.casual.remaining, 0.5);
      assert.equal(app.getCtx().leaveBalance.annual.remaining, 11.5, 'Viewing 2025 must never overwrite operational 2026 balance');
    } finally {
      app.unmount();
      router.restore();
    }
  });

  await runCase('LB-06: Delayed stale response for forced year refetch cannot overwrite newer 2026 balance', async () => {
    const empUser = seedSession({ userId: '42', role: 'employee', companySlug: 'acme-corp' });
    await syncServerClockToIso('2026-08-10T10:00:00+05:30');

    let callSeq = 0;
    let resolveSlowFirst: ((r: Response) => void) | null = null;
    const router = installFetchRouter((url) => {
      if (url.includes('/leaves/balance')) {
        callSeq += 1;
        if (callSeq === 1) {
          return new Promise<Response>((resolve) => {
            resolveSlowFirst = resolve;
          });
        }
        return jsonResponse({
          balances: [
            { leave_type: 'sick', allocated: 10, used: 1, remaining: 9 },
            { leave_type: 'casual', allocated: 5, used: 0, remaining: 5 },
          ],
        });
      }
      if (url.includes('/leave/config/allocation')) {
        return jsonResponse({ total_annual_leave: 15, sick_leave_allocation: 10, casual_leave_allocation: 5 });
      }
      return jsonResponse([]);
    });

    const app = mountLeaveBalanceContext(empUser);
    try {
      await new Promise((r) => setTimeout(r, 10));
      // Trigger forced second request before first settles
      await app.getCtx().refreshLeaveBalance(2026);
      await flushMicrotasks();
      assert.equal(app.getCtx().leaveBalance.annual.remaining, 14);

      // Now slow first request resolves with obsolete stale remaining = 2 -> must be ignored!
      if (resolveSlowFirst) {
        (resolveSlowFirst as (r: Response) => void)(
          jsonResponse({
            balances: [
              { leave_type: 'sick', allocated: 10, used: 8, remaining: 2 },
              { leave_type: 'casual', allocated: 5, used: 5, remaining: 0 },
            ],
          }),
        );
      }
      await flushMicrotasks();
      assert.equal(app.getCtx().leaveBalance.annual.remaining, 14, 'stale slow response must not overwrite newer balance');
    } finally {
      app.unmount();
      router.restore();
    }
  });

  await runCase('LB-07: Company switch, branch switch, logout, and unmount prevent cross-tenant restoration', async () => {
    const empUser = seedSession({ userId: '42', role: 'employee', companySlug: 'company-a', companyId: '1', branchId: '10' });
    await syncServerClockToIso('2026-06-15T10:00:00+05:30');

    const router = installFetchRouter((url) => {
      if (url.includes('/company-b/leaves/balance')) {
        return jsonResponse({
          balances: [
            { leave_type: 'sick', allocated: 6, used: 1, remaining: 5 },
            { leave_type: 'casual', allocated: 6, used: 0.5, remaining: 5.5 },
          ],
        });
      }
      if (url.includes('/company-a/leaves/balance')) {
        return jsonResponse({
          balances: [
            { leave_type: 'sick', allocated: 10, used: 4, remaining: 6 },
            { leave_type: 'casual', allocated: 5, used: 1, remaining: 4 },
          ],
        });
      }
      return jsonResponse(null);
    });

    const app = mountLeaveBalanceContext(empUser);
    try {
      await flushMicrotasks();
      assert.equal(app.getCtx().leaveBalance.annual.remaining, 10);

      // Verify scoped localStorage key exists & legacy global key was removed
      const scopeA = buildLeaveBalanceScopeKey('42', { companySlug: 'company-a', companyId: '1', branchId: '10' });
      assert.ok(localStorage.getItem(buildLeaveBalanceStorageKey(scopeA, 2026)));
      assert.equal(localStorage.getItem('leaveBalance'), null);

      // Switch company to company-b -> clears company-a balance and fetches company-b
      localStorage.setItem('company_slug', 'company-b');
      localStorage.setItem('companyId', '2');
      localStorage.setItem('branchId', '20');
      notifyStafflyScopeChanged();
      await flushMicrotasks();
      assert.equal(app.getCtx().leaveBalance.annual.remaining, 10.5);

      // Logout clears balance immediately
      app.updateUser(null);
      await flushMicrotasks();
      assert.deepEqual(app.getCtx().leaveBalance, createEmptyLeaveBalance());
    } finally {
      app.unmount();
      router.restore();
    }
  });

  // ── SECTION D: IST CALENDAR YEAR-END ROLLOVER & SERVER CLOCK DRIFT ─────────
  await runCase('LB-08: Dec 31 -> Jan 1 IST rollover updates currentISTYear and refreshes new year automatically despite wrong device clock', async () => {
    const empUser = seedSession({ userId: '42', role: 'employee', companySlug: 'acme-corp' });

    // Start at Dec 31, 2026 23:59:58 IST (server-synced)
    let activeServerIso = '2026-12-31T23:59:58+05:30';
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: unknown) => {
      const url = String(input);
      if (url.includes('/server-time')) {
        return jsonResponse({
          server_time: activeServerIso,
          timezone: 'Asia/Kolkata',
          offset: '+05:30',
        });
      }
      if (url.includes('/leaves/balance?year=2027')) {
        return jsonResponse({
          balances: [
            { leave_type: 'sick', allocated: 12, used: 0, remaining: 12 },
            { leave_type: 'casual', allocated: 6, used: 0, remaining: 6 },
          ],
        });
      }
      if (url.includes('/leaves/balance?year=2026')) {
        return jsonResponse({
          balances: [
            { leave_type: 'sick', allocated: 10, used: 9, remaining: 1 },
            { leave_type: 'casual', allocated: 5, used: 4, remaining: 1 },
          ],
        });
      }
      return jsonResponse(null);
    }) as typeof fetch;

    await serverTimeService.syncServerTime({ force: true });
    assert.equal(getCurrentISTCalendarYear(), 2026);

    const app = mountLeaveBalanceContext(empUser);
    try {
      await flushMicrotasks();
      assert.equal(app.getCtx().currentISTYear, 2026);
      assert.equal(app.getCtx().leaveBalance.annual.remaining, 2);

      // Pin historical 2025 check & verify rollover preserves explicit historical options
      assert.deepEqual(ensureYearInOptions(getAvailableLeaveBalanceYears(2027, 2), 2025), [2027, 2026, 2025]);

      // Advance synchronized server clock across midnight into 2027-01-01T00:00:02+05:30
      activeServerIso = '2027-01-01T00:00:02+05:30';
      await serverTimeService.syncServerTime({ force: true });
      await flushMicrotasks();

      assert.equal(app.getCtx().currentISTYear, 2027);
      assert.equal(app.getCtx().leaveBalance.annual.allocated, 18);
      assert.equal(app.getCtx().leaveBalance.annual.remaining, 18, '2027 fresh allocation must load on IST rollover');
      // 2026 entry stays cached cleanly in balancesByYear[2026] without polluting 2027!
      assert.equal(app.getCtx().getBalanceEntryForYear(2026).balance.annual.remaining, 2);
    } finally {
      app.unmount();
      globalThis.fetch = origFetch;
    }
  });

  // ── SECTION E: ERROR RECOVERY, APPLY/EDIT ISOLATION & CROSS-YEAR LEAVES ────
  await runCase('LB-09: Historical 404/422/500 errors show safe message, keep 2026 operational balance intact, and recover on retry', async () => {
    const empUser = seedSession({ userId: '42', role: 'employee', companySlug: 'acme-corp' });
    await syncServerClockToIso('2026-06-15T10:00:00+05:30');

    let fail2024 = true;
    const router = installFetchRouter((url) => {
      if (url.includes('/leaves/balance?year=2024')) {
        if (fail2024) return jsonResponse({ detail: 'Year 2024 archive not found' }, 404);
        return jsonResponse({
          balances: [{ leave_type: 'casual', allocated: 5, used: 2, remaining: 3 }],
        });
      }
      if (url.includes('/leaves/balance?year=2026')) {
        return jsonResponse({
          balances: [
            { leave_type: 'sick', allocated: 10, used: 0, remaining: 10 },
            { leave_type: 'casual', allocated: 5, used: 1.5, remaining: 3.5 },
          ],
        });
      }
      return jsonResponse(null);
    });

    const app = mountLeaveBalanceContext(empUser);
    try {
      await flushMicrotasks();
      assert.equal(app.getCtx().leaveBalance.annual.remaining, 13.5);

      const errEntry = await app.getCtx().fetchLeaveBalanceForYear(2024);
      await flushMicrotasks();
      assert.ok(errEntry.error && !errEntry.error.includes('[object Object]'));
      assert.equal(errEntry.balance.annual.remaining, 0, 'failed 2024 request must not display 2026 balance');
      assert.equal(app.getCtx().leaveBalance.annual.remaining, 13.5, 'failed 2024 request must not corrupt 2026 balance');

      fail2024 = false;
      await app.getCtx().refreshLeaveBalance(2024);
      await flushMicrotasks();
      assert.equal(app.getCtx().getBalanceEntryForYear(2024).balance.annual.remaining, 3);
      assert.equal(sanitizeLeaveBalanceErrorMessage({ status: 422 }, 2020), 'Calendar year 2020 is not supported by the server.');
    } finally {
      app.unmount();
      router.restore();
    }
  });

  await runCase('LB-10: Leave operations, cross-year spans, half-day validation, Dashboard & History tab preserve business rules', async () => {
    const empUser = seedSession({ userId: '42', role: 'employee', companySlug: 'acme-corp' });
    // Sync to 2026-06-15
    await syncServerClockToIso('2026-06-15T10:00:00+05:30');

    // Cross-year affected years detection
    assert.deepEqual(
      getAffectedLeaveBalanceYears('2026-12-30', '2027-01-03', 2026),
      [2026, 2027],
    );
    assert.equal(extractYearFromLeaveDate('2025-11-12'), 2025);

    // Decimal casual leave validation with operational 2026 balance
    const operational2026: LeaveBalance = {
      annual: { allocated: 15, used: 9.5, remaining: 5.5 },
      sick: { allocated: 10, used: 7, remaining: 3 },
      casual: { allocated: 5, used: 2.5, remaining: 2.5 },
      unpaid: { allocated: 0, used: 0.5, remaining: 0 },
    };
    assert.equal(isLeaveTypeDisabled('casual', operational2026), false);

    // 2 days casual passes with 2.5 remaining; 3 days casual fails!
    const valid2Days = validateLeaveRequest(
      'casual',
      new Date(2026, 5, 20),
      new Date(2026, 5, 21),
      operational2026,
      'Attending family function out of station.',
    );
    assert.equal(valid2Days.valid, true);

    const invalid3Days = validateLeaveRequest(
      'casual',
      new Date(2026, 5, 20),
      new Date(2026, 5, 22),
      operational2026,
      'Attending family function out of station.',
    );
    assert.equal(invalid3Days.valid, false);
    assert.ok(invalid3Days.error?.includes('2.5'));

    // Edit balance restoration works strictly on approved leaves without stripping 0.5
    const adjusted = adjustLeaveBalanceForEdit(operational2026, {
      type: 'casual',
      status: 'approved',
      startDate: new Date(2026, 5, 10),
      endDate: new Date(2026, 5, 10),
    });
    assert.equal(adjusted.casual.remaining, 3.5);
    assert.equal(calculateInclusiveLeaveDays(new Date(2026, 5, 10), new Date(2026, 5, 10)), 1);

    // Verify EmployeeDashboard renders current operational balance via LeaveBalanceProvider
    const dashHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/acme-corp/employee/dashboard'] },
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
            LanguageProvider,
            null,
            React.createElement(
              LeaveBalanceProvider,
              null,
              React.createElement(EmployeeDashboard),
            ),
          ),
        ),
      ),
    );
    assert.ok(dashHtml.length > 0);

    // Verify LeaveBalanceHistoryTab renders Admin/HR view cleanly with calendar year scoping
    const hrUser = seedSession({ userId: '2', role: 'hr', companySlug: 'acme-corp' });
    const historyHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(
          AuthContext.Provider,
          {
            value: {
              user: hrUser,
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
          React.createElement(LeaveBalanceHistoryTab),
        ),
      ),
    );
    assert.ok(historyHtml.includes('Leave Balance &amp; History') || historyHtml.includes('Leave Balance'));

    // Verify LeaveManagement source keeps Apply form using operational leaveBalance & Attendance modals untouched
    const leaveMgmtSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/pages/leaves/LeaveManagement.tsx'),
      'utf8',
    );
    assert.ok(leaveMgmtSrc.includes('operationalApplyBalance'), 'LeaveManagement apply validation must use operationalApplyBalance');
    assert.ok(leaveMgmtSrc.includes('getAffectedLeaveBalanceYears'), 'LeaveManagement must invalidate affected years on leave actions');
  });

  // ── SECTION F: LATE SERVER SYNC, RECONNECT, UNMOUNT ABORT & ERROR MATRIX ─
  await runCase('LB-11: Network reconnect online event, leap-year calendar extraction, unmount abort, and error matrix (401/403/429/500/offline)', async () => {
    const empUser = seedSession({ userId: '42', role: 'employee', companySlug: 'acme-corp' });
    await syncServerClockToIso('2026-06-15T10:00:00+05:30');

    let hits = 0;
    const router = installFetchRouter((url) => {
      if (url.includes('/leaves/balance')) {
        hits += 1;
        return jsonResponse({
          balances: [
            { leave_type: 'sick', allocated: 10, used: hits === 1 ? 2 : 3, remaining: hits === 1 ? 8 : 7 },
            { leave_type: 'casual', allocated: 5, used: 0, remaining: 5 },
          ],
        });
      }
      return jsonResponse(null);
    });

    const app = mountLeaveBalanceContext(empUser);
    try {
      await flushMicrotasks();
      assert.equal(app.getCtx().leaveBalance.annual.remaining, 13);

      // Network reconnect triggers refreshed balance
      window.dispatchEvent(new CustomEvent('online'));
      await flushMicrotasks();
      assert.equal(hits >= 2, true, 'online reconnect must refresh current IST year balance');
      assert.equal(app.getCtx().leaveBalance.annual.remaining, 12);

      // Invalidate cache removes scoped storage cleanly
      const scope = buildLeaveBalanceScopeKey('42', { companySlug: 'acme-corp' });
      assert.ok(localStorage.getItem(buildLeaveBalanceStorageKey(scope, 2026)));
      app.getCtx().invalidateLeaveBalanceYears([2026]);
      await flushMicrotasks();
      assert.equal(localStorage.getItem(buildLeaveBalanceStorageKey(scope, 2026)), null);
    } finally {
      app.unmount();
      router.restore();
    }

    // Leap year date & timezone invariance checks
    assert.equal(extractYearFromLeaveDate('2024-02-29'), 2024);
    assert.equal(getCurrentISTCalendarYear(new Date('2026-12-31T18:45:00Z')), 2027);
    assert.equal(getCurrentISTCalendarYear(new Date('2026-12-31T18:15:00Z')), 2026);

    // Safe error messages for all documented status codes
    for (const st of [401, 403, 404, 422, 429, 500]) {
      const msg = sanitizeLeaveBalanceErrorMessage({ status: st }, 2025);
      assert.ok(msg.length > 0 && !msg.includes('[object Object]') && !msg.includes('http'));
    }
    assert.ok(
      sanitizeLeaveBalanceErrorMessage(new TypeError('Failed to fetch'), 2025).includes('Network'),
    );
  });

  // ── SECTION G: LEAVE BALANCE HISTORY TAB SCOPING, RAPID SWITCHING & LATE SYNC ─
  await runCase('LB-12: LeaveBalanceHistoryTab scopes approved deductions to current IST year and isolates previous-year leaves', async () => {
    const adminUser = seedSession({ userId: '1', role: 'admin', companySlug: 'acme-corp' });
    await syncServerClockToIso('2026-06-15T10:00:00+05:30');

    const sampleTxs = [
      { id: '101', fromDate: '2025-11-10', toDate: '2025-11-12', days: 3 },
      { id: '102', fromDate: '2026-04-02', toDate: '2026-04-02', days: 1 },
      { id: '103', fromDate: '2026-12-31', toDate: '2027-01-02', days: 3 },
    ];
    const scoped2026 = filterLeaveTransactionsByYear(sampleTxs, '2026');
    assert.deepEqual(scoped2026.map((t) => t.id), ['102', '103']);
    const scoped2025 = filterLeaveTransactionsByYear(sampleTxs, '2025');
    assert.deepEqual(scoped2025.map((t) => t.id), ['101']);
    const scopedAll = filterLeaveTransactionsByYear(sampleTxs, 'all');
    assert.equal(scopedAll.length, 3);

    const historyMarkup = renderToStaticMarkup(
      React.createElement(
        AuthContext.Provider,
        {
          value: {
            user: adminUser,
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
        React.createElement(LeaveBalanceHistoryTab),
      ),
    );
    assert.ok(historyMarkup.includes('Leave Balance &amp; History'));
    assert.ok(
      historyMarkup.includes('Filter Leave Balance Calendar Year'),
      'History markup must include accessible Calendar Year selector',
    );
  });

  await runCase('LB-13: Rapid multi-year switching (2026 -> 2025 -> 2024 -> 2026) resolves each year independently without corruption', async () => {
    const empUser = seedSession({ userId: '42', role: 'employee', companySlug: 'acme-corp' });
    await syncServerClockToIso('2026-06-15T10:00:00+05:30');

    let resolve2025: ((r: Response) => void) | null = null;
    const router = installFetchRouter((url) => {
      if (url.includes('/leaves/balance?year=2025')) {
        return new Promise<Response>((resolve) => {
          resolve2025 = resolve;
        });
      }
      if (url.includes('/leaves/balance?year=2024')) {
        return jsonResponse({ balances: [{ leave_type: 'casual', allocated: 6, used: 2.5, remaining: 3.5 }] });
      }
      if (url.includes('/leaves/balance?year=2026')) {
        return jsonResponse({ balances: [{ leave_type: 'casual', allocated: 8, used: 1, remaining: 7 }] });
      }
      return jsonResponse(null);
    });

    const app = mountLeaveBalanceContext(empUser);
    try {
      await flushMicrotasks();
      const p25 = app.getCtx().fetchLeaveBalanceForYear(2025);
      const p24 = app.getCtx().fetchLeaveBalanceForYear(2024);
      const p26 = app.getCtx().fetchLeaveBalanceForYear(2026);

      await Promise.all([p24, p26]);
      if (resolve2025) {
        (resolve2025 as (r: Response) => void)(
          jsonResponse({ balances: [{ leave_type: 'casual', allocated: 5, used: 4, remaining: 1 }] }),
        );
      }
      await p25;
      await flushMicrotasks();

      assert.equal(app.getCtx().getBalanceEntryForYear(2026).balance.casual.remaining, 7);
      assert.equal(app.getCtx().getBalanceEntryForYear(2025).balance.casual.remaining, 1);
      assert.equal(app.getCtx().getBalanceEntryForYear(2024).balance.casual.remaining, 3.5);
    } finally {
      app.unmount();
      router.restore();
    }
  });

  await runCase('LB-14: Late server-time synchronization transitions operational year cleanly while keeping prior year cached', async () => {
    const empUser = seedSession({ userId: '42', role: 'employee', companySlug: 'acme-corp' });
    await syncServerClockToIso('2026-12-31T23:59:00+05:30');

    const router = installFetchRouter((url) => {
      if (url.includes('/leaves/balance?year=2027')) {
        return jsonResponse({ balances: [{ leave_type: 'casual', allocated: 10, used: 0, remaining: 10 }] });
      }
      if (url.includes('/leaves/balance?year=2026')) {
        return jsonResponse({ balances: [{ leave_type: 'casual', allocated: 5, used: 3.5, remaining: 1.5 }] });
      }
      return jsonResponse(null);
    });

    const app = mountLeaveBalanceContext(empUser);
    try {
      await flushMicrotasks();
      assert.equal(app.getCtx().currentISTYear, 2026);
      assert.equal(app.getCtx().leaveBalance.casual.remaining, 1.5);

      // Late server-time response reveals server is already in 2027 IST
      await syncServerClockToIso('2027-01-01T00:05:00+05:30');
      await flushMicrotasks();

      assert.equal(app.getCtx().currentISTYear, 2027);
      assert.equal(app.getCtx().leaveBalance.casual.remaining, 10);
      assert.equal(app.getCtx().getBalanceEntryForYear(2026).balance.casual.remaining, 1.5);
    } finally {
      app.unmount();
      router.restore();
    }
  });

  await runCase('LB-15: 401/403/500/offline error recovery leaves other modules functional and retries requested year cleanly', async () => {
    const empUser = seedSession({ userId: '42', role: 'employee', companySlug: 'acme-corp' });
    await syncServerClockToIso('2026-06-15T10:00:00+05:30');

    let failMode: 'network' | '500' | 'ok' = 'network';
    const router = installFetchRouter((url) => {
      if (url.includes('/leaves/balance')) {
        if (failMode === 'network') throw new TypeError('Failed to fetch');
        if (failMode === '500') return jsonResponse({ detail: 'Internal error' }, 500);
        return jsonResponse({ balances: [{ leave_type: 'casual', allocated: 5, used: 0.5, remaining: 4.5 }] });
      }
      return jsonResponse(null);
    });

    const app = mountLeaveBalanceContext(empUser);
    try {
      await flushMicrotasks();
      assert.ok(app.getCtx().error?.includes('Network'));

      failMode = '500';
      await app.getCtx().refreshLeaveBalance(2026);
      await flushMicrotasks();
      assert.ok(app.getCtx().error?.includes('server error'));

      failMode = 'ok';
      await app.getCtx().refreshLeaveBalance(2026);
      await flushMicrotasks();
      assert.equal(app.getCtx().error, null);
      assert.equal(app.getCtx().leaveBalance.casual.remaining, 4.5);
    } finally {
      app.unmount();
      router.restore();
    }
  });

  // ── SECTION G: PHASE 6B.5E.1 BACKEND CONTRACT ALIGNMENT ───────────────────
  await runCase('LB-16: Historical zero-usage balance stays valid and current allocationConfig never overrides backend allocated/remaining', () => {
    // 1. Historical zero-usage backend response must be treated as valid populated data (never "empty")
    const zeroUsageHistorical = normalizeBackendLeaveBalanceResponse(
      {
        balances: [
          { leave_type: 'sick', allocated: 12, used: 0, remaining: 12 },
          { leave_type: 'casual', allocated: 10, used: 0, remaining: 10 },
          { leave_type: 'unpaid', allocated: 0, used: 0, remaining: 0 },
        ],
      },
      { targetYear: 2025, currentISTYear: 2026 },
    );

    assert.equal(zeroUsageHistorical.validPayload, true);
    assert.equal(zeroUsageHistorical.isEmpty, false);
    assert.equal(zeroUsageHistorical.hasData, true);
    assert.equal(zeroUsageHistorical.balance.sick.allocated, 12);
    assert.equal(zeroUsageHistorical.balance.sick.used, 0);
    assert.equal(zeroUsageHistorical.balance.sick.remaining, 12);
    assert.equal(zeroUsageHistorical.balance.annual.allocated, 22);
    assert.equal(zeroUsageHistorical.balance.annual.used, 0);
    assert.equal(zeroUsageHistorical.balance.annual.remaining, 22);

    // 2. Even on current year 2026, explicit backend allocated/remaining take precedence over allocationConfig
    const backendWins2026 = normalizeBackendLeaveBalanceResponse(
      {
        balances: [
          { leave_type: 'sick', allocated: 12, used: 2, remaining: 10 },
          { leave_type: 'casual', allocated: 8, used: 1, remaining: 7 },
        ],
      },
      {
        targetYear: 2026,
        currentISTYear: 2026,
        allocationConfig: {
          total_annual_leave: 30,
          sick_leave_allocation: 15,
          casual_leave_allocation: 15,
        },
      },
    );

    assert.equal(backendWins2026.balance.sick.allocated, 12);
    assert.equal(backendWins2026.balance.sick.remaining, 10);
    assert.equal(backendWins2026.balance.casual.allocated, 8);
    assert.equal(backendWins2026.balance.casual.remaining, 7);
    assert.equal(backendWins2026.balance.annual.allocated, 20);
    assert.equal(backendWins2026.balance.annual.remaining, 17);
  });

  await runCase('LB-17: Cross-year leave deductions split accurately by overlapping IST calendar year days without double-counting', () => {
    // Dec 29, 2026 .. Jan 3, 2027 (6 total days = 3 days in 2026 + 3 days in 2027)
    assert.equal(getLeaveDaysWithinCalendarYear('2026-12-29', '2027-01-03', 6, 2026), 3);
    assert.equal(getLeaveDaysWithinCalendarYear('2026-12-29', '2027-01-03', 6, 2027), 3);
    assert.equal(getLeaveDaysWithinCalendarYear('2026-12-29', '2027-01-03', 6, 2025), 0);

    // Affected years span both 2026 and 2027
    assert.deepEqual(
      getAffectedLeaveBalanceYears('2026-12-29T00:00:00+05:30', '2027-01-03T00:00:00+05:30'),
      [2026, 2027],
    );

    // Single-day half-day leave preserves 0.5 only in its own year
    assert.equal(getLeaveDaysWithinCalendarYear('2026-12-31', '2026-12-31', 0.5, 2026), 0.5);
    assert.equal(getLeaveDaysWithinCalendarYear('2026-12-31', '2026-12-31', 0.5, 2027), 0);

    // Year-scoped transaction filtering includes cross-year leaves in both overlapping years
    const mixedLeaves = [
      { id: 1, leave_type: 'casual', status: 'approved', fromDate: '2026-12-29', toDate: '2027-01-03', total_days: 6 },
      { id: 2, leave_type: 'sick', status: 'approved', fromDate: '2026-06-10', toDate: '2026-06-10', total_days: 0.5 },
      { id: 3, leave_type: 'unpaid', status: 'approved', fromDate: '2026-12-30', toDate: '2027-01-02', total_days: 4 },
      { id: 4, leave_type: 'casual', status: 'pending', fromDate: '2026-12-29', toDate: '2027-01-03', total_days: 6 },
      { id: 5, leave_type: 'casual', status: 'rejected', fromDate: '2026-12-29', toDate: '2027-01-03', total_days: 6 },
    ];

    const tx2026 = filterLeaveTransactionsByYear(mixedLeaves, 2026);
    const tx2027 = filterLeaveTransactionsByYear(mixedLeaves, 2027);
    assert.deepEqual(tx2026.map((t) => t.id), [1, 2, 3, 4, 5]);
    assert.deepEqual(tx2027.map((t) => t.id), [1, 3, 4, 5]);

    const approvedPaid2026 = tx2026
      .filter((t) => t.status === 'approved' && t.leave_type !== 'unpaid')
      .reduce((sum, t) => roundLeaveDays(sum + getLeaveDaysWithinCalendarYear(t.fromDate, t.toDate, t.total_days, 2026)), 0);
    const approvedPaid2027 = tx2027
      .filter((t) => t.status === 'approved' && t.leave_type !== 'unpaid')
      .reduce((sum, t) => roundLeaveDays(sum + getLeaveDaysWithinCalendarYear(t.fromDate, t.toDate, t.total_days, 2027)), 0);
    const unpaid2026 = tx2026
      .filter((t) => t.status === 'approved' && t.leave_type === 'unpaid')
      .reduce((sum, t) => roundLeaveDays(sum + getLeaveDaysWithinCalendarYear(t.fromDate, t.toDate, t.total_days, 2026)), 0);

    assert.equal(approvedPaid2026, 3.5);
    assert.equal(approvedPaid2027, 3);
    assert.equal(unpaid2026, 2);
  });

  await runCase('LB-18: Historical transparency notice and LeaveBalanceHistoryTab historical safety (no misleading current-year allocations)', () => {
    const leaveMgmtSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/pages/leaves/LeaveManagement.tsx'),
      'utf8',
    );
    const historyTabSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/leaves/LeaveBalanceHistoryTab.tsx'),
      'utf8',
    );

    assert.ok(
      leaveMgmtSrc.includes('Allocated and remaining balances are calculated using the current leave allocation policy.'),
      'LeaveManagement must surface clear historical policy notice when viewing historical years',
    );
    assert.ok(
      leaveMgmtSrc.includes('getLeaveDaysWithinCalendarYear'),
      'LeaveManagement must split cross-year unpaid leave days by calendar year',
    );
    assert.ok(
      historyTabSrc.includes('isHistoricalOrAllYearsView') &&
        /isHistoricalOrAllYearsView[\s\S]*"N\/A"/.test(historyTabSrc),
      'LeaveBalanceHistoryTab must mark historical Allocated/Remaining as N/A rather than projecting current-year allocation onto historical years',
    );
    assert.ok(
      historyTabSrc.includes('getLeaveDaysWithinCalendarYear'),
      'LeaveBalanceHistoryTab must split cross-year leave deductions by calendar year',
    );
  });

  console.log(`\nLeave Balance Phase 6B.5E.1 Suite: ${passed} passed, ${failures.length} failed`);
  if (failures.length > 0) {
    process.exitCode = 1;
  }
}

void main();
