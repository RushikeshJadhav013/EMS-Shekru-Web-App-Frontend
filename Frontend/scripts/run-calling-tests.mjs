import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_ROOT = path.resolve(__dirname, '..');

const CALLING_SUITES = [
  {
    name: 'phase1-2',
    label: 'Phase 1A + 1B + 2 (16 + 30 + 30 = 76 tests)',
    entry: 'src/services/calling/__tests__/callingPhase1And2.test.ts',
  },
  {
    name: 'phase3',
    label: 'Phase 3 (40 tests)',
    entry: 'src/services/calling/__tests__/callingPhase3.test.ts',
  },
  {
    name: 'phase3a',
    label: 'Phase 3A (24 tests)',
    entry: 'src/services/calling/__tests__/callingPhase3A.test.ts',
  },
  {
    name: 'phase4',
    label: 'Phase 4 (36 tests)',
    entry: 'src/services/calling/__tests__/callingPhase4.test.ts',
  },
  {
    name: 'phase5',
    label: 'Phase 5 (40 tests)',
    entry: 'src/services/calling/__tests__/callingPhase5.test.ts',
  },
  {
    name: 'phase6a',
    label: 'Phase 6A (36 tests)',
    entry: 'src/services/calling/__tests__/callingPhase6A.test.ts',
  },
  {
    name: 'phase6b2a',
    label: 'Phase 6B.2A (24 tests)',
    entry: 'src/services/calling/__tests__/callingPhase6B2A.test.ts',
  },
  {
    name: 'phase6b2c',
    label: 'Phase 6B.2C (44 tests)',
    entry: 'src/services/calling/__tests__/callingPhase6B2C.test.ts',
  },
  {
    name: 'phase6b3',
    label: 'Phase 6B.3 (56 tests)',
    entry: 'src/services/calling/__tests__/callingPhase6B3.test.ts',
  },
  {
    name: 'phase6b4',
    label: 'Phase 6B.4 Real-Time Chat (72 tests)',
    entry: 'src/services/chat/__tests__/chatPhase6B4.test.ts',
  },
  {
    name: 'phase7b',
    label: 'Phase 7B Group Delivery & Diagnostics (16 tests)',
    entry: 'src/services/calling/__tests__/callingPhase7B.test.ts',
  },
  {
    name: 'phase7c',
    label: 'Phase 7C End for Everyone & Termination (21 tests)',
    entry: 'src/services/calling/__tests__/callingPhase7C.test.ts',
  },
  {
    name: 'phase7e',
    label: 'Phase 7E Call History Status Accuracy (24 tests)',
    entry: 'src/services/calling/__tests__/callingPhase7E.test.ts',
  },
  {
    name: 'phase7d',
    label: 'Phase 7D Screen Share Lock Recovery (17 tests)',
    entry: 'src/services/calling/__tests__/callingPhase7D.test.ts',
  },
  {
    name: 'phase7f',
    label: 'Phase 7F Refresh & Call Recovery (19 tests)',
    entry: 'src/services/calling/__tests__/callingPhase7F.test.ts',
  },
  {
    name: 'phase8a',
    label: 'Phase 8A Local Speaker Mute (11 tests)',
    entry: 'src/services/calling/__tests__/callingPhase8A.test.ts',
  },
  {
    name: 'phase8b1',
    label: 'Phase 8B.1 Persistent Call & Minimize (18 tests)',
    entry: 'src/services/calling/__tests__/callingPhase8B1.test.ts',
  },
  {
    name: 'phase8b2',
    label: 'Phase 8B.2 Draggable Floating Preview (19 tests)',
    entry: 'src/services/calling/__tests__/callingPhase8B2.test.ts',
  },
  {
    name: 'phase8b3',
    label: 'Phase 8B.3 Browser & Document PiP (15 tests)',
    entry: 'src/services/calling/__tests__/callingPhase8B3.test.ts',
  },
  {
    name: 'phase8b4',
    label: 'Phase 8B.4 Integration Verification (6 tests)',
    entry: 'src/services/calling/__tests__/callingPhase8B4.test.ts',
  },
  {
    name: 'phase8c2',
    label: 'Phase 8C.2/8C.3 Chat Call System Cards (18 tests)',
    entry: 'src/services/chat/__tests__/chatPhase8C2.test.ts',
  },
  {
    name: 'phase8d2',
    label: 'Phase 8D.2 Moderation Prep & Mic State (12 tests)',
    entry: 'src/services/calling/__tests__/callingPhase8D2.test.ts',
  },
  {
    name: 'phase8d3',
    label: 'Phase 8D.3/8D.3-V Host Individual Mute Prep & Coordinator (13 tests)',
    entry: 'src/services/calling/__tests__/callingPhase8D3.test.ts',
  },
  {
    name: 'phase8d4',
    label: 'Phase 8D.4/8D.4-V Host Mute All Participants Prep & Coordinator (16 tests)',
    entry: 'src/services/calling/__tests__/callingPhase8D4.test.ts',
  },
  {
    name: 'phase8g2a',
    label: 'Phase 8G.2A/8G.2A.1 Legacy call-event-* Compatibility (10 tests)',
    entry: 'src/services/chat/__tests__/chatPhase8G2A.test.ts',
  },
  {
    name: 'phase8g2b',
    label: 'Phase 8G.2B/8G.2B.1 Backend Screen Share Lock Generation (23 tests)',
    entry: 'src/services/calling/__tests__/callingPhase8G2B.test.ts',
  },
  {
    name: 'phase8g2c',
    label: 'Phase 8G.2C/8G.2C-V/8G.2C-V.1 Active Call API & Auto Refresh Recovery (33 tests)',
    entry: 'src/services/calling/__tests__/callingPhase8G2C.test.ts',
  },
  {
    name: 'phase8g2c1',
    label: 'Phase 8G.2C.1 Duplicate Active Call HTTP 409 Integration (12 tests)',
    entry: 'src/services/calling/__tests__/callingPhase8G2C1.test.ts',
  },
  {
    name: 'phase8g2d1',
    label: 'Phase 8G.2D.1 Structured Backend Call Log Integration (12 tests)',
    entry: 'src/services/chat/__tests__/chatPhase8G2D1.test.ts',
  },
  {
    name: 'phase8g2d2',
    label: 'Phase 8G.2D.2/8G.2D.2-V Dual Socket.IO Call Log Integration (19 tests)',
    entry: 'src/services/chat/__tests__/chatPhase8G2D2.test.ts',
  },
  {
    name: 'phase8g2d3',
    label: 'Phase 8G.2D.3/8G.2D.3-V Final End-to-End Chat Call Log Audit & Hardening (20 tests)',
    entry: 'src/services/chat/__tests__/chatPhase8G2D3.test.ts',
  },
];

const suiteFilterArg = process.argv.find((arg) => arg.startsWith('--suite='));
const requestedFilter = suiteFilterArg ? suiteFilterArg.slice('--suite='.length).trim().toLowerCase() : '';
const suitesToRun = requestedFilter
  ? CALLING_SUITES.filter(
      (s) =>
        s.name.toLowerCase() === requestedFilter ||
        s.entry.toLowerCase().includes(requestedFilter),
    )
  : CALLING_SUITES;

if (suitesToRun.length === 0) {
  console.error(`No calling test suites matched --suite=${requestedFilter}`);
  process.exit(1);
}

const tempOutDir = fs.mkdtempSync(path.join(os.tmpdir(), 'staffly-calling-tests-'));
let failedSuites = 0;

try {
  for (const suite of suitesToRun) {
    const entryPath = path.resolve(FRONTEND_ROOT, suite.entry);
    if (!fs.existsSync(entryPath)) {
      console.error(`Missing test suite: ${entryPath}`);
      failedSuites += 1;
      continue;
    }

    const bundleOutPath = path.join(tempOutDir, `${suite.name}.cjs`);
    console.log(`\n=== Building & Running ${suite.label} ===`);

    await esbuild.build({
      entryPoints: [entryPath],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: ['node18'],
      outfile: bundleOutPath,
      alias: {
        '@': path.resolve(FRONTEND_ROOT, 'src'),
        'livekit-client': path.resolve(
          FRONTEND_ROOT,
          'src/services/calling/__tests__/testMocks.ts',
        ),
        'socket.io-client': path.resolve(
          FRONTEND_ROOT,
          'src/services/calling/__tests__/testMocks.ts',
        ),
      },
      define: {
        'import.meta.env': JSON.stringify({
          MODE: 'test',
          DEV: false,
          PROD: false,
        }),
      },
      loader: {
        '.mp3': 'dataurl',
        '.png': 'dataurl',
        '.jpg': 'dataurl',
        '.jpeg': 'dataurl',
        '.webp': 'dataurl',
        '.svg': 'dataurl',
      },
      logLevel: 'silent',
    });

    const runResult = spawnSync(process.execPath, [bundleOutPath], {
      cwd: FRONTEND_ROOT,
      stdio: 'inherit',
      env: {
        ...process.env,
        NODE_NO_WARNINGS: '1',
      },
    });

    if (runResult.status !== 0) {
      console.error(`Suite failed: ${suite.label} (exit code ${runResult.status ?? 'unknown'})`);
      failedSuites += 1;
    }
  }
} finally {
  fs.rmSync(tempOutDir, { recursive: true, force: true });
}

if (failedSuites > 0) {
  console.error(`\nCalling test run failed (${failedSuites}/${suitesToRun.length} suite(s) failed).`);
  process.exit(1);
}

console.log(`\nAll ${suitesToRun.length} calling test suite(s) completed with 0 failures.`);
