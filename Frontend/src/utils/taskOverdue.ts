import {
  classifyTaskDueDateIST,
  extractCalendarYMD,
  getTodayISTYMD,
} from "./istCalendar";

export type TaskDueCategory =
  | "overdue"
  | "due_today"
  | "upcoming"
  | "completed"
  | "cancelled"
  | "archived"
  | "none";

export type EffectiveTaskStatus =
  | "todo"
  | "in-progress"
  | "overdue"
  | "completed"
  | "cancelled";

export interface OverdueTaskLike {
  is_overdue?: boolean | null;
  isOverdue?: boolean | null;
  status?: string | null;
  rawStatus?: string | null;
  due_date?: string | null;
  dueDate?: string | null;
  deadline?: string | null;
}

export interface ResolveTaskOverdueOptions {
  todayISTOverride?: string;
}

const TERMINAL_NON_OVERDUE_STATUSES = new Set([
  "completed",
  "done",
  "cancelled",
  "canceled",
  "archived",
]);

function normalizeStatusToken(status?: string | null): string {
  return String(status ?? "")
    .trim()
    .toLowerCase();
}

/**
 * Normalizes a backend `is_overdue` / `isOverdue` value without coercing
 * malformed values (such as `"false"`, `"true"`, numbers, or objects).
 */
export function normalizeBackendOverdueFlag(
  value: unknown,
): boolean | null | undefined {
  if (value === true || value === false) {
    return value;
  }
  if (value === null) {
    return null;
  }
  return undefined;
}

/**
 * Extracts explicit backend boolean when present; returns `null` when explicitly
 * null or `undefined` when missing/malformed.
 */
export function extractTaskBackendOverdue(
  task?: OverdueTaskLike | null,
): boolean | null | undefined {
  if (!task || typeof task !== "object") {
    return undefined;
  }

  const snake = normalizeBackendOverdueFlag(task.is_overdue);
  if (snake === true || snake === false) {
    return snake;
  }

  const camel = normalizeBackendOverdueFlag(task.isOverdue);
  if (camel === true || camel === false) {
    return camel;
  }

  if (snake === null || camel === null) {
    return null;
  }

  return undefined;
}

export function isTaskNonOverdueTerminalStatus(
  status?: string | null,
): boolean {
  return TERMINAL_NON_OVERDUE_STATUSES.has(normalizeStatusToken(status));
}

export function isTaskArchivedStatus(status?: string | null): boolean {
  return normalizeStatusToken(status) === "archived";
}

export function resolveTaskDueYMD(task?: OverdueTaskLike | null): string {
  if (!task || typeof task !== "object") {
    return "";
  }
  return (
    extractCalendarYMD(task.due_date ?? task.dueDate ?? task.deadline) ?? ""
  );
}

/**
 * Resolves overdue state with backend `is_overdue` as authoritative truth:
 * - Completed / Cancelled / Archived tasks are never overdue.
 * - Explicit boolean `task.is_overdue` / `task.isOverdue` (`true` or `false`) is
 *   always respected directly over local due-date comparison or stale status labels.
 * - When `is_overdue` is missing, `null`, or malformed (legacy payloads), falls
 *   back to IST calendar comparison via `classifyTaskDueDateIST`.
 */
export function resolveTaskOverdue(
  task?: OverdueTaskLike | null,
  options?: ResolveTaskOverdueOptions,
): boolean {
  if (!task || typeof task !== "object") {
    return false;
  }

  const effectiveRawStatus = task.rawStatus ?? task.status;
  if (
    isTaskNonOverdueTerminalStatus(task.status) ||
    isTaskNonOverdueTerminalStatus(effectiveRawStatus)
  ) {
    return false;
  }

  const explicitBackendFlag = extractTaskBackendOverdue(task);
  if (explicitBackendFlag === true) {
    return true;
  }
  if (explicitBackendFlag === false) {
    return false;
  }

  // Fallback for legacy payloads without a valid boolean `is_overdue` flag.
  if (normalizeStatusToken(effectiveRawStatus) === "overdue") {
    return true;
  }

  const dueYMD = resolveTaskDueYMD(task);
  if (!dueYMD) {
    return false;
  }

  return (
    classifyTaskDueDateIST(
      dueYMD,
      effectiveRawStatus ?? undefined,
      options?.todayISTOverride,
    ) === "overdue"
  );
}

/**
 * Classifies a task into an authoritative IST display category while respecting
 * backend `is_overdue` first.
 */
export function resolveTaskDueCategory(
  task?: OverdueTaskLike | null,
  options?: ResolveTaskOverdueOptions,
): TaskDueCategory {
  if (!task || typeof task !== "object") {
    return "none";
  }

  const statusToken = normalizeStatusToken(task.rawStatus ?? task.status);
  if (statusToken === "completed" || statusToken === "done") {
    return "completed";
  }
  if (statusToken === "cancelled" || statusToken === "canceled") {
    return "cancelled";
  }
  if (statusToken === "archived") {
    return "archived";
  }

  if (resolveTaskOverdue(task, options)) {
    return "overdue";
  }

  const dueYMD = resolveTaskDueYMD(task);
  if (!dueYMD) {
    return "none";
  }

  const todayIST = options?.todayISTOverride ?? getTodayISTYMD();
  if (dueYMD === todayIST) {
    return "due_today";
  }
  if (dueYMD > todayIST) {
    return "upcoming";
  }

  // When backend explicitly sets `is_overdue: false` on a past-due task,
  // it remains non-overdue rather than being promoted to overdue client-side.
  return "none";
}

/**
 * Resolves the UI status key (`todo` | `in-progress` | `overdue` | `completed` |
 * `cancelled`) consistently across Task cards, tables, Kanban columns, and filters.
 */
export function resolveEffectiveTaskStatus(
  task?: OverdueTaskLike | null,
  options?: ResolveTaskOverdueOptions,
): EffectiveTaskStatus {
  if (!task || typeof task !== "object") {
    return "todo";
  }

  const rawToken = normalizeStatusToken(task.rawStatus ?? task.status);
  if (rawToken === "completed" || rawToken === "done") {
    return "completed";
  }
  if (rawToken === "cancelled" || rawToken === "canceled") {
    return "cancelled";
  }

  if (resolveTaskOverdue(task, options)) {
    return "overdue";
  }

  if (
    rawToken === "in-progress" ||
    rawToken === "in progress" ||
    rawToken === "in_progress"
  ) {
    return "in-progress";
  }

  return "todo";
}

/**
 * Strips server-derived overdue fields before dispatching create/update payloads.
 */
export function stripServerDerivedTaskFields<
  T extends Record<string, unknown>,
>(payload: T): Omit<T, "is_overdue" | "isOverdue"> {
  const { is_overdue: _snake, isOverdue: _camel, ...rest } = payload;
  return rest;
}

/**
 * Counts overdue tasks using unified backend-first overdue resolution.
 */
export function countOverdueTasks(
  tasks: ReadonlyArray<OverdueTaskLike>,
  options?: ResolveTaskOverdueOptions,
): number {
  let count = 0;
  for (const task of tasks) {
    if (resolveTaskOverdue(task, options)) {
      count += 1;
    }
  }
  return count;
}

/**
 * Filters tasks matching the requested effective status filter (`all`, `overdue`,
 * `todo`, `in-progress`, `completed`, `cancelled`).
 */
export function matchesTaskStatusFilter(
  task: OverdueTaskLike,
  statusFilter: string,
  options?: ResolveTaskOverdueOptions,
): boolean {
  const normalizedFilter = normalizeStatusToken(statusFilter);
  if (!normalizedFilter || normalizedFilter === "all") {
    return true;
  }
  if (normalizedFilter === "overdue") {
    return resolveTaskOverdue(task, options);
  }
  return resolveEffectiveTaskStatus(task, options) === normalizedFilter;
}
