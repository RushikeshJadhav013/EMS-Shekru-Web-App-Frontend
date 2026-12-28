import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { resolveSafeProfilePhotoUrl } from '@/lib/api';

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

  await test('[DEPLOY-01] public/sw.js is no longer ignored by .gitignore while build ignore rules stay intact', () => {
    const gitignore = fs.readFileSync(path.join(root, '.gitignore'), 'utf8');
    const lines = gitignore.split(/\r?\n/).map((l) => l.trim());
    assert.equal(lines.includes('public/sw.js'), false);
    assert.equal(lines.includes('public/fallback.js'), true);
    assert.equal(lines.includes('public/workbox-*.js'), true);
    assert.equal(fs.existsSync(path.join(root, 'public/sw.js')), true);
  });

  await test('[DEPLOY-02] public/_redirects contains no malformed /company_slug/profile rule and preserves SPA fallback', () => {
    const redirects = fs.readFileSync(path.join(root, 'public/_redirects'), 'utf8');
    assert.equal(redirects.includes('/company_slug/profile'), false);
    assert.equal(redirects.includes('stafflytesting.netlify.app'), false);
    assert.match(redirects, /^\/\*\s+\/index\.html\s+200\s*$/m);
  });

  await test('[DEPLOY-03] public/sw.js does not intercept fetch requests and enforces same-origin click routing', async () => {
    const swSource = fs.readFileSync(path.join(root, 'public/sw.js'), 'utf8');
    assert.equal(swSource.includes("addEventListener('fetch'"), false);
    assert.equal(swSource.includes('localStorage'), false);

    const listeners = new Map<string, (evt: unknown) => void>();
    const postedMessages: unknown[] = [];
    const openedUrls: string[] = [];

    const context = {
      URL,
      self: {
        location: { origin: 'https://testing.staffly.space' },
        addEventListener: (name: string, fn: (evt: unknown) => void) => listeners.set(name, fn),
        skipWaiting: async () => {},
        clients: {
          claim: async () => {},
          matchAll: async () => [
            {
              url: 'https://testing.staffly.space/pvg-pvt-ltd/admin/dashboard',
              focused: true,
              focus: async () => {},
              postMessage: (msg: unknown) => postedMessages.push(msg),
            },
          ],
          openWindow: async (u: string) => {
            openedUrls.push(u);
          },
        },
        registration: {
          showNotification: async () => {},
        },
      },
    };
    vm.runInNewContext(swSource, context);

    const onClick = listeners.get('notificationclick');
    assert.ok(onClick);

    const waits: Promise<unknown>[] = [];
    // Malformed cross-origin URL should clamp safely to same-origin '/'
    onClick({
      notification: {
        close: () => {},
        data: { url: 'https://evil.example.com/phish', notificationId: 'n1' },
      },
      waitUntil: (p: Promise<unknown>) => waits.push(p),
    });
    await Promise.all(waits);
    assert.deepEqual(JSON.parse(JSON.stringify(postedMessages[0])), {
      type: 'STAFFLY_NOTIFICATION_CLICK',
      url: '/',
      notificationId: 'n1',
    });

    const waits2: Promise<unknown>[] = [];
    onClick({
      notification: {
        close: () => {},
        data: { url: '/pvg-pvt-ltd/admin/chat/1_6', state: { chatId: '1_6' }, notificationId: 'n2' },
      },
      waitUntil: (p: Promise<unknown>) => waits2.push(p),
    });
    await Promise.all(waits2);
    assert.deepEqual(JSON.parse(JSON.stringify(postedMessages[1])), {
      type: 'STAFFLY_NOTIFICATION_CLICK',
      url: '/pvg-pvt-ltd/admin/chat/1_6',
      state: { chatId: '1_6' },
      notificationId: 'n2',
    });
    assert.equal(openedUrls.length, 0);
  });

  await test('[DEPLOY-04] EmployeeManagement reuses resolveSafeProfilePhotoUrl and drops blocked DiceBear fallback', () => {
    const src = fs.readFileSync(path.join(root, 'src/pages/employees/EmployeeManagement.tsx'), 'utf8');
    assert.equal(src.includes('api.dicebear.com'), false);
    assert.equal(src.includes('resolveSafeProfilePhotoUrl'), true);
    assert.equal(src.includes('${baseUrl}/${mapped.'), false);
  });

  await test('[DEPLOY-05] resolveSafeProfilePhotoUrl normalizes employee photo edge cases without double prefixes', () => {
    assert.equal(
      resolveSafeProfilePhotoUrl('https://cdn.example.com/emp.jpg', 'https://api-testing.staffly.space'),
      'https://cdn.example.com/emp.jpg',
    );
    assert.equal(
      resolveSafeProfilePhotoUrl('/uploads/emp.jpg', 'https://api-testing.staffly.space/'),
      'https://api-testing.staffly.space/uploads/emp.jpg',
    );
    assert.equal(
      resolveSafeProfilePhotoUrl('uploads/emp.jpg', 'https://api-testing.staffly.space'),
      'https://api-testing.staffly.space/uploads/emp.jpg',
    );
    assert.equal(resolveSafeProfilePhotoUrl(null, 'https://api-testing.staffly.space'), undefined);
    assert.equal(resolveSafeProfilePhotoUrl('', 'https://api-testing.staffly.space'), undefined);
  });

  await test('[DEPLOY-06] netlify.toml retains required CSP and SPA fallback without unsafe wildcards', () => {
    const netlify = fs.readFileSync(path.join(root, 'netlify.toml'), 'utf8');
    assert.equal(netlify.includes('https://api-testing.staffly.space'), true);
    assert.equal(netlify.includes('wss://api-testing.staffly.space'), true);
    assert.equal(netlify.includes('wss://staffly-ems-mhxtnrsm.livekit.cloud'), true);
    assert.equal(netlify.includes("img-src 'self' data: blob: https://api-testing.staffly.space"), true);
    assert.equal(netlify.includes("worker-src 'self' blob:"), true);
    assert.equal(netlify.includes('status = 200'), true);
  });

  console.log(`\nSUMMARY Deployment Cleanup: ${passed} passed, ${failed} failed (total ${passed + failed})`);
  if (failed > 0) process.exit(1);
}

void run();
