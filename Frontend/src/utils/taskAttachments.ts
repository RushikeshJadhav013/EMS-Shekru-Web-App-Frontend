import type { TaskAttachmentOut } from '@/lib/api';
import type { TaskAttachmentItem } from '@/components/tasks/TaskImageAttachments';

export function extractUniqueValidTaskIds(
  createdTasks: Array<{ task_id?: unknown; id?: unknown }> | unknown,
): number[] {
  if (!Array.isArray(createdTasks)) return [];
  const seen = new Set<number>();
  const result: number[] = [];

  for (const item of createdTasks) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as { task_id?: unknown; id?: unknown };
    const rawId = obj.task_id ?? obj.id;
    const numId = typeof rawId === 'number' ? rawId : Number(rawId);
    if (Number.isInteger(numId) && numId > 0 && !seen.has(numId)) {
      seen.add(numId);
      result.push(numId);
    }
  }
  return result;
}

export function mapDedicatedAttachmentToItem(
  att: TaskAttachmentOut,
  taskId: number,
  options: { canDelete: boolean },
): TaskAttachmentItem {
  const url = (att.file_url || '').trim();
  const isDeadBlob = url.startsWith('blob:');
  const uploader =
    (att.uploaded_by_name && att.uploaded_by_name.trim()) ||
    (att.user_name && att.user_name.trim()) ||
    undefined;

  return {
    id: `task-att-${att.id}`,
    taskId,
    attachmentId: att.id,
    name: att.file_name || `attachment-${att.id}`,
    size: att.file_size ?? null,
    mimeType: att.file_type ?? null,
    previewUrl: url,
    source: 'backend',
    storageType: 'dedicated',
    uploadedBy: uploader,
    uploadedAt: att.uploaded_at || att.created_at || undefined,
    cacheVersion: att.uploaded_at || att.created_at || undefined,
    canDelete: options.canDelete,
    isUnavailable: isDeadBlob,
    unavailableReason: isDeadBlob
      ? 'Original file was stored locally and is no longer available on the server.'
      : undefined,
  };
}

export function mergeDedicatedAndLegacyAttachments(
  dedicatedItems: TaskAttachmentItem[],
  legacyItems: TaskAttachmentItem[],
): TaskAttachmentItem[] {
  if (dedicatedItems.length === 0) return legacyItems;
  if (legacyItems.length === 0) return dedicatedItems;
  return [...dedicatedItems, ...legacyItems];
}

export function computeMissingFilesForRetry(
  selectedFiles: File[],
  serverAttachments: TaskAttachmentOut[],
): File[] {
  if (!Array.isArray(serverAttachments) || serverAttachments.length === 0) {
    return selectedFiles;
  }

  const remainingServerPool = serverAttachments.map((att) => ({
    name: (att.file_name || '').trim().toLowerCase(),
    size: typeof att.file_size === 'number' ? att.file_size : null,
  }));

  const missing: File[] = [];
  for (const file of selectedFiles) {
    const fileNameLower = (file.name || '').trim().toLowerCase();
    const matchIdx = remainingServerPool.findIndex(
      (srv) =>
        srv.name === fileNameLower &&
        (srv.size === null || srv.size === file.size),
    );
    if (matchIdx >= 0) {
      remainingServerPool.splice(matchIdx, 1);
    } else {
      missing.push(file);
    }
  }
  return missing;
}

export type EditAttachmentPlanResult =
  | { action: 'noop' }
  | { action: 'blocked'; reason: string }
  | { action: 'conflict'; concurrentlyAddedIds: number[] }
  | {
      action: 'put';
      keepAttachmentIds: number[];
      newFiles: File[];
      requiresConfirmRemoveAll: boolean;
    };

export function buildEditAttachmentSavePlan(params: {
  attachmentsLoadSucceeded: boolean;
  originalDedicatedIds: number[];
  existingItems: TaskAttachmentItem[];
  pendingDeleteItemIds: string[];
  newFiles: File[];
  latestServerDedicatedIds?: number[];
}): EditAttachmentPlanResult {
  const {
    attachmentsLoadSucceeded,
    originalDedicatedIds,
    existingItems,
    pendingDeleteItemIds,
    newFiles,
    latestServerDedicatedIds,
  } = params;

  const hasAttachmentChanges = pendingDeleteItemIds.length > 0 || newFiles.length > 0;
  if (!hasAttachmentChanges) {
    return { action: 'noop' };
  }

  if (!attachmentsLoadSucceeded) {
    return {
      action: 'blocked',
      reason:
        'Existing task attachments could not be verified from the server. Reload attachments before saving attachment changes.',
    };
  }

  const invalidOriginal = originalDedicatedIds.some(
    (id) => !Number.isInteger(id) || id <= 0,
  );
  if (invalidOriginal) {
    return {
      action: 'blocked',
      reason:
        'Attachment metadata from the server is malformed. Reload attachments before saving.',
    };
  }

  const pendingDeleteSet = new Set(pendingDeleteItemIds);
  const deleteNumericIdSet = new Set<number>();
  for (const item of existingItems) {
    if (pendingDeleteSet.has(item.id)) {
      if (item.storageType !== 'dedicated' || !item.attachmentId || !Number.isInteger(item.attachmentId) || item.attachmentId <= 0) {
        return {
          action: 'blocked',
          reason: 'Cannot identify attachment record ID for removal. Please reload and retry.',
        };
      }
      deleteNumericIdSet.add(item.attachmentId);
    }
  }

  if (Array.isArray(latestServerDedicatedIds)) {
    const originalSet = new Set(originalDedicatedIds);
    const concurrentlyAddedIds = latestServerDedicatedIds.filter(
      (id) => Number.isInteger(id) && id > 0 && !originalSet.has(id),
    );
    if (concurrentlyAddedIds.length > 0) {
      return { action: 'conflict', concurrentlyAddedIds };
    }
  }

  const keepAttachmentIds = originalDedicatedIds.filter(
    (id) => !deleteNumericIdSet.has(id),
  );

  return {
    action: 'put',
    keepAttachmentIds,
    newFiles,
    requiresConfirmRemoveAll:
      keepAttachmentIds.length === 0 && originalDedicatedIds.length > 0,
  };
}

export async function runWithConcurrency<T, R>(
  items: T[],
  concurrencyLimit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(Math.max(1, concurrencyLimit), items.length);

  const runners = Array.from({ length: workerCount }, async () => {
    while (nextIndex < items.length) {
      const currentIdx = nextIndex++;
      results[currentIdx] = await worker(items[currentIdx], currentIdx);
    }
  });

  await Promise.all(runners);
  return results;
}

export function classifyAttachmentHttpError(err: unknown): {
  status?: number;
  isPermanent: boolean;
  message: string;
} {
  const status =
    err && typeof err === 'object' && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : undefined;
  const rawMsg = err instanceof Error ? err.message : '';

  if (status === 401) {
    return {
      status,
      isPermanent: true,
      message: 'Your session has expired. Please log in again to access task attachments.',
    };
  }
  if (status === 403 || /403|forbidden/i.test(rawMsg)) {
    return {
      status: status ?? 403,
      isPermanent: true,
      message: 'You do not have permission to access attachments for this task.',
    };
  }
  if (status === 404) {
    return {
      status,
      isPermanent: true,
      message:
        'Dedicated task attachments endpoint was not found on the server (HTTP 404). Verify backend deployment of /{company_slug}/tasks/{task_id}/attachments.',
    };
  }
  if (status === 409) {
    return {
      status,
      isPermanent: false,
      message: rawMsg || 'Company/branch scope conflict while accessing task attachments.',
    };
  }
  if (status === 413) {
    return {
      status,
      isPermanent: false,
      message: rawMsg || 'Uploaded files exceed the maximum allowed size limit (5 MB per file / 15 files per request).',
    };
  }
  if (status === 415) {
    return {
      status,
      isPermanent: false,
      message: rawMsg || 'One or more uploaded files use an unsupported file type.',
    };
  }
  if (status === 422) {
    return {
      status,
      isPermanent: false,
      message: rawMsg || 'Attachment validation failed on the server.',
    };
  }
  if (status !== undefined && status >= 500) {
    return {
      status,
      isPermanent: false,
      message: rawMsg || 'Server error while processing task attachments. Please try again.',
    };
  }
  return {
    status,
    isPermanent: false,
    message: rawMsg || 'Unable to process task attachments.',
  };
}
