import assert from 'node:assert/strict';
import { ScreenShareLockCoordinator } from '@/services/calling/screenShareLockCoordinator';
import { normalizeCallHistoryResponse } from '@/services/calling/callApi';
import {
  normalizeMeetingNotificationRecord,
  resolveMeetingNavigationTarget,
} from '@/utils/meetingNotifications';
import {
  parseValidSalaryUnreadCount,
  reconcileSalaryUnreadCount,
} from '@/utils/salaryNotifications';
import { classifyCallHttpError } from '@/utils/safeUserError';

let passed = 0;

function run(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`PASS: ${name}`);
    });
}

async function main() {
  // 1. Screen-share atomic lock 409 conflict stops tracks and never publishes
  await run('screen-share 409 stops captured tracks and skips publish', async () => {
    const coordinator = new ScreenShareLockCoordinator();
    let tracksStopped = false;
    let publishCalled = false;
    const fakeTrack = {
      readyState: 'live',
      addEventListener() {},
      removeEventListener() {},
      stop() {},
    };
    const fakeStream = {
      getVideoTracks: () => [fakeTrack],
      getTracks: () => [fakeTrack],
    } as unknown as MediaStream;

    const outcome = await coordinator.start({
      callId: 101,
      currentUserId: 7,
      isSupported: true,
      isCallLive: true,
      isLocallySharing: false,
      isRemoteOccupied: false,
      isStale: () => false,
      captureScreen: async () => ({
        stream: fakeStream,
        hasAudio: false,
      }),
      stopTracks: () => {
        tracksStopped = true;
      },
      acquireBackendLock: async () => {
        const err = Object.assign(new Error('Screen share already active'), { status: 409 });
        throw err;
      },
      releaseBackendLock: async () => {},
      publishCaptured: async () => {
        publishCalled = true;
        return { active: true, stream: fakeStream, hasAudio: false };
      },
      unpublishLocalScreen: async () => {},
    });

    assert.equal(outcome.status, 'occupied');
    assert.equal(tracksStopped, true);
    assert.equal(publishCalled, false);
  });

  // 2. Call History normalization preserves user_id and handles absent employee_id safely
  await run('call history handles missing employee_id without inventing data', () => {
    const entries = normalizeCallHistoryResponse(
      [
        {
          call_id: 55,
          chat_id: '12_19',
          initiated_by: 12,
          call_type: 'audio',
          call_status: 'ended',
          participant_status: 'joined',
          created_at: '2026-12-28T10:00:00+05:30',
          participants: [
            { user_id: 12, name: 'Alice', status: 'joined' },
            { user_id: 19, name: 'Bob', status: 'joined' },
          ],
        },
      ],
      '12',
    );

    assert.equal(entries.length, 1);
    assert.equal(entries[0].backendCallId, 55);
    assert.equal(entries[0].callType, 'audio');
    assert.equal(entries[0].participantCount, 2);
    assert.equal(entries[0].peerUserId, '19');
    assert.deepEqual(entries[0].resolvedMemberNames, ['Bob']);
    assert.equal(entries[0].peerEmployeeCode, undefined);
  });

  // 3. Meeting notification & deep-link lookup without project_id
  await run('meeting notification normalizes without fabricating project_id', () => {
    const normalized = normalizeMeetingNotificationRecord(
      {
        notification_id: 901,
        user_id: 12,
        meeting_id: 404,
        notification_type: 'Meeting Reminder',
        title: 'Sprint Sync in 15 min',
        message: 'Join soon',
        is_read: false,
      },
      '12',
    );
    assert.ok(normalized);
    assert.equal(normalized.meetingId, '404');
    assert.equal(normalized.projectId, undefined);
    assert.equal(normalized.category, 'reminder');
  });

  await run('meeting resolution matches unique id without project_id', () => {
    const result = resolveMeetingNavigationTarget(
      [{ id: 404, type: 'team', project_id: null }],
      { meetingId: 404, projectId: null },
    );
    assert.equal(result.status, 'matched');
  });

  await run('meeting resolution returns ambiguous on conflicting scopes', () => {
    const result = resolveMeetingNavigationTarget(
      [
        { id: 404, type: 'team', project_id: null },
        { id: 404, type: 'project', project_id: 9 },
      ],
      { meetingId: 404, projectId: null },
    );
    assert.equal(result.status, 'ambiguous');
  });

  await run('meeting resolution returns not_found when absent', () => {
    const result = resolveMeetingNavigationTarget(
      [{ id: 100, type: 'team', project_id: null }],
      { meetingId: 404, projectId: null },
    );
    assert.equal(result.status, 'not_found');
  });

  // 4. Salary Admin unread_count: 0 preserved explicitly
  await run('salary unread_count preserves explicit 0 for Admins', () => {
    const parsed = parseValidSalaryUnreadCount({ unread_count: 0 });
    assert.equal(parsed, 0);
    assert.equal(reconcileSalaryUnreadCount(0, parsed), 0);
    assert.equal(parseValidSalaryUnreadCount({}), null);
    assert.equal(parseValidSalaryUnreadCount({ unread_count: -1 }), null);
  });

  // 5. HTTP error classification for 403 non-creator end and 409 conflict
  await run('classifyCallHttpError handles 403 and 409 deterministically', () => {
    assert.equal(classifyCallHttpError({ status: 403 }), 'UNAUTHORIZED');
    assert.equal(classifyCallHttpError({ status: 409 }), 'CONFLICT_UNKNOWN');
  });

  console.log(`\nALL ${passed} Phase 6B.7.3 contract compatibility tests passed.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
