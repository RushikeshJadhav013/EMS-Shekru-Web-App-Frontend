/**
 * Task Report Export utilities, strict filter validation, and OpenAPI-aligned mappings
 * for `GET /{company_slug}/tasks/export`.
 */

export type TaskReportExportFormat = "pdf" | "csv";

export type BackendTaskReportRole =
  | "Admin"
  | "HR"
  | "Manager"
  | "TeamLead"
  | "Employee";

export type BackendTaskReportStatus =
  | "Pending"
  | "In Progress"
  | "Overdue"
  | "Completed"
  | "Cancelled";

export type BackendTaskReportPriority =
  | "Low"
  | "Medium"
  | "High"
  | "Urgent";

export interface TaskReportExportParams {
  status_filter?: BackendTaskReportStatus;
  priority?: BackendTaskReportPriority;
  assigned_to?: number;
  assigned_by?: number;
  assignee_role?: BackendTaskReportRole;
  start_date?: string;
  end_date?: string;
  project_id?: number;
  search?: string;
  format?: TaskReportExportFormat;
}

export interface TaskReportFilterInput {
  status_filter?: BackendTaskReportStatus | string | null;
  priority?: BackendTaskReportPriority | string | null;
  assigned_to?: number | string | null;
  assigned_by?: number | string | null;
  assignee_role?: BackendTaskReportRole | string | null;
  start_date?: string | null;
  end_date?: string | null;
  project_id?: number | string | null;
  search?: string | null;
  format?: TaskReportExportFormat | string | null;
}

export const TASK_REPORT_ROLE_MAP: Readonly<Record<string, BackendTaskReportRole>> = {
  admin: "Admin",
  hr: "HR",
  manager: "Manager",
  team_lead: "TeamLead",
  teamlead: "TeamLead",
  "team-lead": "TeamLead",
  employee: "Employee",
};

export const TASK_REPORT_STATUS_MAP: Readonly<Record<string, BackendTaskReportStatus>> = {
  todo: "Pending",
  "to-do": "Pending",
  pending: "Pending",
  "in-progress": "In Progress",
  in_progress: "In Progress",
  "in progress": "In Progress",
  overdue: "Overdue",
  completed: "Completed",
  cancelled: "Cancelled",
  canceled: "Cancelled",
};

export const TASK_REPORT_PRIORITY_MAP: Readonly<Record<string, BackendTaskReportPriority>> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  urgent: "Urgent",
};

const ISO_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const POSITIVE_DIGITS_REGEX = /^\d+$/;

function isUnselectedValue(value: string | null | undefined): boolean {
  if (value === undefined || value === null) {
    return true;
  }
  const normalized = value.trim().toLowerCase();
  return normalized === "" || normalized === "all";
}

export function mapTaskExportRole(
  role?: string | null,
): BackendTaskReportRole | undefined {
  if (isUnselectedValue(role)) {
    return undefined;
  }

  const raw = (role ?? "").trim();
  const mapped = TASK_REPORT_ROLE_MAP[raw.toLowerCase()];
  if (!mapped) {
    throw new Error(`Unsupported assignee role filter: "${raw}".`);
  }
  return mapped;
}

export function mapTaskExportStatus(
  status?: string | null,
): BackendTaskReportStatus | undefined {
  if (isUnselectedValue(status)) {
    return undefined;
  }

  const raw = (status ?? "").trim();
  const mapped = TASK_REPORT_STATUS_MAP[raw.toLowerCase()];
  if (!mapped) {
    throw new Error(`Unsupported task status filter: "${raw}".`);
  }
  return mapped;
}

export function mapTaskExportPriority(
  priority?: string | null,
): BackendTaskReportPriority | undefined {
  if (isUnselectedValue(priority)) {
    return undefined;
  }

  const raw = (priority ?? "").trim();
  const mapped = TASK_REPORT_PRIORITY_MAP[raw.toLowerCase()];
  if (!mapped) {
    throw new Error(`Unsupported task priority filter: "${raw}".`);
  }
  return mapped;
}

export function parsePositiveIntegerId(
  value: unknown,
  fieldLabel: string,
): number | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }

  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed || trimmed.toLowerCase() === "all") {
      return undefined;
    }
    if (!POSITIVE_DIGITS_REGEX.test(trimmed)) {
      throw new Error(`${fieldLabel} must be a positive integer ID.`);
    }
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
      throw new Error(`${fieldLabel} must be a positive integer ID.`);
    }
    return parsed;
  }

  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new Error(`${fieldLabel} must be a positive integer ID.`);
    }
    return value;
  }

  throw new Error(`${fieldLabel} must be a positive integer ID.`);
}

export function validateIsoDateString(
  value?: string | null,
  fieldLabel = "Date",
): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new Error(`${fieldLabel} must be a string in YYYY-MM-DD format.`);
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return undefined;
  }

  const match = ISO_DATE_REGEX.exec(trimmed);
  if (!match) {
    throw new Error(`${fieldLabel} must use YYYY-MM-DD format.`);
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    throw new Error(`${fieldLabel} is not a valid calendar date.`);
  }

  const utcDate = new Date(Date.UTC(year, month - 1, day));
  if (
    utcDate.getUTCFullYear() !== year ||
    utcDate.getUTCMonth() !== month - 1 ||
    utcDate.getUTCDate() !== day
  ) {
    throw new Error(`${fieldLabel} is not a valid calendar date.`);
  }

  return trimmed;
}

export function validateTaskExportDateRange(
  startDate?: string | null,
  endDate?: string | null,
): { start_date?: string; end_date?: string } {
  const normalizedStart = validateIsoDateString(startDate, "Start date");
  const normalizedEnd = validateIsoDateString(endDate, "End date");

  if (normalizedStart && normalizedEnd && normalizedStart > normalizedEnd) {
    throw new Error("Start date cannot be later than end date.");
  }

  return {
    ...(normalizedStart ? { start_date: normalizedStart } : {}),
    ...(normalizedEnd ? { end_date: normalizedEnd } : {}),
  };
}

export function normalizeTaskExportFormat(
  format?: string | null,
): TaskReportExportFormat {
  if (format === undefined || format === null) {
    return "pdf";
  }
  if (typeof format !== "string") {
    throw new Error('Export format must be "pdf" or "csv".');
  }

  const trimmed = format.trim().toLowerCase();
  if (!trimmed) {
    return "pdf";
  }
  if (trimmed === "pdf" || trimmed === "csv") {
    return trimmed;
  }

  throw new Error(`Unsupported export format "${format}". Allowed formats: pdf, csv.`);
}

export function normalizeTaskReportExportParams(
  input: TaskReportFilterInput = {},
): TaskReportExportParams {
  const statusFilter = mapTaskExportStatus(input.status_filter);
  const priority = mapTaskExportPriority(input.priority);
  const assignedTo = parsePositiveIntegerId(input.assigned_to, "Assigned To");
  const assignedBy = parsePositiveIntegerId(input.assigned_by, "Assigned By");
  const assigneeRole = mapTaskExportRole(input.assignee_role);
  const { start_date, end_date } = validateTaskExportDateRange(
    input.start_date,
    input.end_date,
  );
  const projectId = parsePositiveIntegerId(input.project_id, "Project ID");

  let normalizedSearch: string | undefined;
  if (input.search !== undefined && input.search !== null) {
    if (typeof input.search !== "string") {
      throw new Error("Search query must be a string.");
    }
    const trimmedSearch = input.search.trim();
    if (trimmedSearch) {
      normalizedSearch = trimmedSearch;
    }
  }

  const format = normalizeTaskExportFormat(input.format);

  return {
    ...(statusFilter !== undefined ? { status_filter: statusFilter } : {}),
    ...(priority !== undefined ? { priority } : {}),
    ...(assignedTo !== undefined ? { assigned_to: assignedTo } : {}),
    ...(assignedBy !== undefined ? { assigned_by: assignedBy } : {}),
    ...(assigneeRole !== undefined ? { assignee_role: assigneeRole } : {}),
    ...(start_date !== undefined ? { start_date } : {}),
    ...(end_date !== undefined ? { end_date } : {}),
    ...(projectId !== undefined ? { project_id: projectId } : {}),
    ...(normalizedSearch !== undefined ? { search: normalizedSearch } : {}),
    format,
  };
}

export function buildTaskExportQueryParams(
  input: TaskReportFilterInput = {},
): URLSearchParams {
  const normalized = normalizeTaskReportExportParams(input);
  const query = new URLSearchParams();

  if (normalized.status_filter !== undefined) {
    query.append("status_filter", normalized.status_filter);
  }
  if (normalized.priority !== undefined) {
    query.append("priority", normalized.priority);
  }
  if (normalized.assigned_to !== undefined) {
    query.append("assigned_to", String(normalized.assigned_to));
  }
  if (normalized.assigned_by !== undefined) {
    query.append("assigned_by", String(normalized.assigned_by));
  }
  if (normalized.assignee_role !== undefined) {
    query.append("assignee_role", normalized.assignee_role);
  }
  if (normalized.start_date !== undefined) {
    query.append("start_date", normalized.start_date);
  }
  if (normalized.end_date !== undefined) {
    query.append("end_date", normalized.end_date);
  }
  if (normalized.project_id !== undefined) {
    query.append("project_id", String(normalized.project_id));
  }
  if (normalized.search !== undefined) {
    query.append("search", normalized.search);
  }
  query.append("format", normalized.format ?? "pdf");

  return query;
}

export function buildTaskExportEndpoint(
  input: TaskReportFilterInput = {},
): string {
  const queryString = buildTaskExportQueryParams(input).toString();
  return queryString ? `/tasks/export?${queryString}` : "/tasks/export";
}

export function validateTaskReportBlobResponse(
  blob: Blob,
  expectedFormat: TaskReportExportFormat = "pdf",
): void {
  if (!blob || blob.size === 0) {
    throw new Error("Downloaded task report file is empty.");
  }

  const mime = (blob.type || "").split(";")[0].trim().toLowerCase();
  if (!mime) {
    return;
  }

  if (mime.includes("application/json") || mime.includes("text/html")) {
    throw new Error(
      "Server returned an invalid response instead of the requested report file.",
    );
  }

  if (mime === "application/octet-stream") {
    return;
  }

  if (expectedFormat === "pdf") {
    const allowedPdfTypes = ["application/pdf"];
    if (!allowedPdfTypes.includes(mime)) {
      throw new Error(
        `Unexpected file type "${blob.type}" received for PDF task report export.`,
      );
    }
    return;
  }

  const allowedCsvTypes = [
    "text/csv",
    "application/csv",
    "application/vnd.ms-excel",
    "text/plain",
  ];
  if (!allowedCsvTypes.includes(mime)) {
    throw new Error(
      `Unexpected file type "${blob.type}" received for CSV task report export.`,
    );
  }
}

export interface RawTaskReportEmployeeSource {
  userId?: number | string | null;
  user_id?: number | string | null;
  id?: number | string | null;
  employeeId?: string | null;
  employee_id?: string | null;
  name?: string | null;
  email?: string | null;
  role?: string | null;
  department?: string | null;
}

export interface ExportEmployeeOption {
  userId: number;
  name: string;
  employeeCode?: string;
  email?: string;
  roleLabel?: string;
  department?: string;
}

export interface RawTaskReportProjectSource {
  project_id?: number | string | null;
  id?: number | string | null;
  name?: string | null;
}

export interface ExportProjectOption {
  projectId: number;
  name: string;
}

const EXPORT_ROLE_DISPLAY_LABELS: Readonly<Record<string, string>> = {
  admin: "Admin",
  hr: "HR",
  manager: "Manager",
  team_lead: "Team Lead",
  teamlead: "Team Lead",
  "team-lead": "Team Lead",
  employee: "Employee",
};

function formatExportRoleLabel(role?: string | null): string | undefined {
  if (!role) return undefined;
  const trimmed = role.trim();
  if (!trimmed) return undefined;
  return EXPORT_ROLE_DISPLAY_LABELS[trimmed.toLowerCase()] ?? trimmed;
}

export function buildExportEmployeeOptions(
  sources: RawTaskReportEmployeeSource[],
): ExportEmployeeOption[] {
  const byUserId = new Map<number, ExportEmployeeOption>();

  for (const src of sources) {
    const rawUserId = src.userId ?? src.user_id ?? src.id;
    let validUserId: number | undefined;
    try {
      validUserId = parsePositiveIntegerId(rawUserId, "User ID");
    } catch {
      continue;
    }
    if (validUserId === undefined) {
      continue;
    }

    const cleanedName = (src.name ?? "").trim();
    if (!cleanedName) {
      continue;
    }

    const employeeCode =
      (src.employeeId ?? src.employee_id ?? "").trim() || undefined;
    const email = (src.email ?? "").trim() || undefined;
    const roleLabel = formatExportRoleLabel(src.role);
    const department = (src.department ?? "").trim() || undefined;

    const existing = byUserId.get(validUserId);
    if (!existing) {
      byUserId.set(validUserId, {
        userId: validUserId,
        name: cleanedName,
        employeeCode,
        email,
        roleLabel,
        department,
      });
      continue;
    }

    const existingIsPlaceholder = existing.name.startsWith("Member #");
    const candidateIsPlaceholder = cleanedName.startsWith("Member #");

    byUserId.set(validUserId, {
      userId: validUserId,
      name:
        existingIsPlaceholder && !candidateIsPlaceholder
          ? cleanedName
          : existing.name,
      employeeCode: existing.employeeCode || employeeCode,
      email: existing.email || email,
      roleLabel: existing.roleLabel || roleLabel,
      department: existing.department || department,
    });
  }

  return Array.from(byUserId.values()).sort((a, b) => {
    const byName = a.name.localeCompare(b.name, undefined, {
      sensitivity: "base",
    });
    return byName !== 0 ? byName : a.userId - b.userId;
  });
}

export function buildExportProjectOptions(
  sources: RawTaskReportProjectSource[],
): ExportProjectOption[] {
  const byProjectId = new Map<number, ExportProjectOption>();

  for (const src of sources) {
    const rawProjectId = src.project_id ?? src.id;
    let validProjectId: number | undefined;
    try {
      validProjectId = parsePositiveIntegerId(rawProjectId, "Project ID");
    } catch {
      continue;
    }
    if (validProjectId === undefined) {
      continue;
    }

    const cleanedName = (src.name ?? "").trim() || `Project #${validProjectId}`;
    const existing = byProjectId.get(validProjectId);
    if (!existing || existing.name.startsWith("Project #")) {
      byProjectId.set(validProjectId, {
        projectId: validProjectId,
        name: cleanedName,
      });
    }
  }

  return Array.from(byProjectId.values()).sort((a, b) => {
    const byName = a.name.localeCompare(b.name, undefined, {
      sensitivity: "base",
    });
    return byName !== 0 ? byName : a.projectId - b.projectId;
  });
}

export function buildTaskReportFilename(
  format: TaskReportExportFormat,
  datePart: string,
): string {
  return `task_report_${datePart}.${format}`;
}

export function normalizeTaskExportError(error: unknown): {
  status?: number;
  message: string;
} {
  let status: number | undefined;
  let rawMessage = "";

  if (error && typeof error === "object") {
    if ("status" in error) {
      const candidate = Number((error as { status?: unknown }).status);
      if (Number.isFinite(candidate)) {
        status = candidate;
      }
    }
    if ("message" in error && typeof (error as { message?: unknown }).message === "string") {
      rawMessage = ((error as { message: string }).message || "").trim();
    }
  } else if (typeof error === "string") {
    rawMessage = error.trim();
  }

  if (rawMessage === "[object Object]") {
    rawMessage = "";
  }

  if (status === 401) {
    return {
      status,
      message: rawMessage || "Your session has expired. Please log in again.",
    };
  }
  if (status === 403) {
    return {
      status,
      message:
        rawMessage || "Only Admin users are authorized to export task reports.",
    };
  }
  if (status === 404) {
    return {
      status,
      message:
        rawMessage ||
        "Task report export resource or endpoint was not found on the server.",
    };
  }
  if (status === 400 || status === 422) {
    return {
      status,
      message:
        rawMessage || "Invalid export filter parameters. Please review your selections.",
    };
  }
  if (status !== undefined && status >= 500) {
    return {
      status,
      message:
        rawMessage || "Server error while generating the task report. Please try again.",
    };
  }

  return {
    ...(status !== undefined ? { status } : {}),
    message: rawMessage || "Failed to export task report.",
  };
}
