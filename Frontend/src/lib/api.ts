import axios from "axios";
import {
  getAttendanceRestrictionStatus,
  HolidayLike,
  isISTWeekend,
  WEEKEND_RESTRICTION_MESSAGE,
} from "@/utils/attendanceDateRestriction";
import {
  getEmployeeLookupScopeKey,
  normalizeValidEmployeeId,
} from "@/utils/employeeLookup";
import type { CallStartRequest, CallTokenResponse } from "@/types/calling";
import {
  buildTaskExportEndpoint,
  normalizeTaskExportFormat,
  validateTaskReportBlobResponse,
  type TaskReportExportParams,
} from "@/utils/taskReportExport";
import { validateCalendarYear } from "@/utils/leaveBalance";
import {
  buildMeetingWritePayload,
  normalizeMeetingListResponse,
  normalizeSingleMeetingResponse,
  type CompanyMeetingCreatePayload,
  type CompanyMeetingUpdatePayload,
  type MeetingResponseRecord,
  type ProjectMeetingCreatePayload,
  type ProjectMeetingUpdatePayload,
} from "@/utils/meetingReminders";

export type {
  CompanyMeetingCreatePayload,
  CompanyMeetingUpdatePayload,
  MeetingResponseRecord,
  ProjectMeetingCreatePayload,
  ProjectMeetingUpdatePayload,
} from "@/utils/meetingReminders";

export type {
  TaskReportExportFormat,
  BackendTaskReportRole,
  BackendTaskReportStatus,
  BackendTaskReportPriority,
  TaskReportExportParams,
  TaskReportFilterInput,
} from "@/utils/taskReportExport";

export type ExpenseDocumentFileMode = "view" | "download";

export interface ExpenseDocumentFileResult {
  blob: Blob;
  filename?: string;
  contentType: string;
}

export interface ApiRequestOptions extends RequestInit {
  timeoutMs?: number;
}

export const STAFFLY_SCOPE_CHANGED_EVENT = "staffly-scope-changed";

const RESERVED_NON_COMPANY_ROUTE_SEGMENTS = new Set([
  "admin",
  "hr",
  "manager",
  "team_lead",
  "teamlead",
  "employee",
  "staff",
  "login",
  "register",
  "forgot-password",
  "reset-pin",
]);

export function extractRouteCompanySlug(pathname: string): string | null {
  const firstSegment = pathname.split("/").filter(Boolean)[0] || "";
  if (!firstSegment || RESERVED_NON_COMPANY_ROUTE_SEGMENTS.has(firstSegment.toLowerCase())) {
    return null;
  }
  return firstSegment;
}

/**
 * Notifies same-tab listeners (e.g., ChatContext, CallContext) that auth or tenant
 * scope values changed. Never passes raw credentials inside event payloads.
 */
export function notifyStafflyScopeChanged(): void {
  if (typeof window === "undefined" || typeof window.dispatchEvent !== "function") {
    return;
  }
  try {
    window.dispatchEvent(new CustomEvent(STAFFLY_SCOPE_CHANGED_EVENT));
  } catch {
    // Ignore event dispatch failures in non-DOM test runtimes
  }
}

const CALL_START_TIMEOUT_MS = 15_000;
const CALL_ACTION_TIMEOUT_MS = 12_000;
const CALL_HISTORY_TIMEOUT_MS = 15_000;

export const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "https://api-testing.staffly.space";

/**
 * Normalizes a profile photo path or URL against `apiBaseUrl` without double-prefixing
 * absolute URLs (`http://`, `https://`, `blob:`, `data:image/`, protocol-relative `//`),
 * double slashes, or `/api` prefixes, and rejects blank/invalid values cleanly.
 */
export function resolveSafeProfilePhotoUrl(
  rawUrl?: string | null,
  apiBaseUrl: string = API_BASE_URL,
): string | undefined {
  if (typeof rawUrl !== "string") return undefined;
  const trimmed = rawUrl.trim();
  const lower = trimmed.toLowerCase();
  if (
    !trimmed ||
    lower === "null" ||
    lower === "undefined" ||
    lower === "[object object]" ||
    lower === "nan"
  ) {
    return undefined;
  }
  if (/^(javascript|vbscript):/i.test(trimmed)) {
    return undefined;
  }
  if (/^(https?:|blob:|data:image\/)/i.test(trimmed) || trimmed.startsWith("//")) {
    return trimmed;
  }
  if (/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(trimmed)) {
    return undefined;
  }
  const normalizedBase = (apiBaseUrl || "").trim().replace(/\/+$/, "");
  const normalizedPath = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  if (
    normalizedBase.endsWith("/api") &&
    (normalizedPath === "/api" || normalizedPath.startsWith("/api/"))
  ) {
    return normalizedPath;
  }
  return normalizedBase ? `${normalizedBase}${normalizedPath}` : normalizedPath;
}

interface EmployeeData {
  name: string;
  email: string;
  employee_id: string;
  branch?: string;
  designation?: string;
  phone?: string;
  alternate_phone?: string;
  address?: string;
  role?: string;
  gender?: string;
  resignation_date?: string;
  pan_card?: string;
  aadhar_card?: string;
  shift_type?: string;
  employee_type?: string;
  manager_id?: number; // ✅ Added for reporting manager
  profile_photo?: File | string;
  is_verified?: boolean;
  created_at?: string;
  user_id?: number;
  is_active?: boolean;
  status?: string;
  company?: string;
  branches?: string;
  company_id?: number;
  branch_id?: number;
  department?: string;
  joining_date?: string;
}

interface Employee {
  id: string;
  user_id?: string | number;
  employee_id: string;
  name: string;
  email: string;
  branch?: string;
  designation?: string;
  role: string;
  phone?: string;
  alternate_phone?: string;
  address?: string;
  status: string;
  created_at: string;
  updated_at: string;
  photo_url?: string;
  resignation_date?: string;
  gender?: string;
  employee_type?: string;
  pan_card?: string;
  aadhar_card?: string;
  shift_type?: string;
  managerId?: number; // ✅ Added for reporting manager
  company?: string;
  branches?: string;
  company_id?: number;
  branch_id?: number;
  department?: string;
}

interface LeaveRequestData {
  user_id: string;
  start_date: string;
  end_date: string;
  reason: string;
  leave_type: string;
  duration_days?: number;
  leave_session?: string | null;
}

interface LeaveRequestResponse {
  leave_id: number;
  user_id: number;
  start_date: string;
  end_date: string;
  reason: string;
  status: string;
  leave_type: string;
  duration_days?: number;
  leave_session?: string | null;
  company_id?: number;
}

interface LeaveUpdateData {
  start_date?: string;
  end_date?: string;
  reason?: string;
  leave_type?: string;
  duration_days?: number;
  leave_session?: string | null;
}

export interface LeaveBalanceItem {
  leave_type: string;
  allocated: number;
  used: number;
  remaining: number;
  year?: number;
}

export interface LeaveBalanceResponse {
  balances: LeaveBalanceItem[];
  year?: number;
}

export interface GetLeaveBalanceOptions {
  year?: number | null;
  signal?: AbortSignal;
}

export interface LeaveAllocationConfig {
  id?: number;
  total_annual_leave: number;
  sick_leave_allocation: number;
  casual_leave_allocation: number;
  other_leave_allocation: number;
  is_configured?: boolean;
  is_active?: boolean;
  created_at?: string;
  updated_at?: string | null;
  updated_by?: number;
}

export interface LeaveAllocationConfig {
  id?: number;
  total_annual_leave: number;
  sick_leave_allocation: number;
  casual_leave_allocation: number;
  other_leave_allocation: number;
  is_configured?: boolean;
  is_active?: boolean;
  created_at?: string;
  updated_at?: string | null;
  updated_by?: number;
}

export interface BranchData {
  name: string;
  code: string;
  manager_id?: number | null;
  description?: string | null;
  status?: string;
  employee_count?: number | null;
  location?: string | null;
}

export interface Branch {
  id: number;
  name: string;
  code: string;
  manager_id?: number | null;
  description?: string | null;
  status: string;
  employee_count?: number | null;
  location?: string | null;
  created_at: string;
  updated_at: string;
}

export interface WorkingHoursDaySummary {
  date: string;
  working_hours: number;
  working_seconds: number;
  offline_hours: number;
  offline_seconds: number;
}

export interface WorkingHoursAttendanceSummary {
  attendance_id: number;
  date: string;
  check_in: string;
  check_out: string | null;
  working_hours: number;
  working_seconds: number;
  offline_hours: number;
  offline_seconds: number;
  is_currently_online: boolean;
}

export interface WorkingHoursSummaryResponse {
  user_id: number;
  period: string;
  range_start: string;
  range_end: string;
  total_working_hours: number;
  total_working_seconds: number;
  total_offline_hours: number;
  total_offline_seconds: number;
  days: WorkingHoursDaySummary[];
  attendances: WorkingHoursAttendanceSummary[];
}

export interface TaskCommentOut {
  id: number;
  task_id: number;
  user_id: number;
  user_name: string;
  user_role: string;
  comment?: string | null;
  file_url?: string | null;
  file_name?: string | null;
  file_type?: string | null;
  file_size?: number | null;
  created_at: string;
  updated_at?: string | null;
}

export interface TaskAttachmentOut {
  id: number;
  task_id?: number;
  file_name: string;
  file_type?: string | null;
  file_size?: number | null;
  file_url?: string | null;
  created_at?: string | null;
  uploaded_at?: string | null;
  uploaded_by?: number | string | null;
  uploaded_by_name?: string | null;
  user_id?: number | string | null;
  user_name?: string | null;
}

export const MAX_TASK_ATTACHMENTS_PER_REQUEST = 15;

class ApiService {
  private baseURL: string;
  private employeeLookupCache = new Map<string, unknown>();
  private employeeLookupInFlight = new Map<string, Promise<unknown>>();
  private employeeLookupFailed = new Map<string, { status: number; message: string }>();

  constructor(baseURL: string) {
    this.baseURL = baseURL;
  }

  public clearEmployeeLookupCache(): void {
    this.employeeLookupCache.clear();
    this.employeeLookupFailed.clear();
  }

  public getBaseURL(): string {
    return this.baseURL;
  }

  private getAuthHeader() {
    let token = localStorage.getItem("token");
    if (token && !token.startsWith("Bearer ")) {
      token = `Bearer ${token}`;
    }

    const headers: Record<string, string> = {};
    if (token) {
      headers["Authorization"] = token;
    }

    // Ensure branchId/companyId are synced from user object or token if available
    let branchId = localStorage.getItem("branchId");
    let companyId = localStorage.getItem("companyId");

    try {
      const storedUser = localStorage.getItem("user");
      const token = localStorage.getItem("token");

      let uBranchId = "";
      let uCompanyId = "";

      if (storedUser) {
        const user = JSON.parse(storedUser);
        uBranchId = String(user.branch_id || user.branchId || "");
        uCompanyId = String(user.company_id || user.companyId || "");
      }

      // If still missing, try decoding token
      if ((!uBranchId || !uCompanyId) && token) {
        try {
          const payloadPart = token.split('.')[1];
          if (payloadPart) {
            const decoded = JSON.parse(atob(payloadPart.replace(/-/g, '+').replace(/_/g, '/')));
            if (!uBranchId) uBranchId = String(decoded.branch_id || decoded.branchId || "");
            if (!uCompanyId) uCompanyId = String(decoded.company_id || decoded.companyId || "");
          }
        } catch (e) {
          // Ignore decode errors
        }
      }

      if (!branchId && uBranchId) {
        branchId = uBranchId;
        localStorage.setItem("branchId", uBranchId);
      }
      if (!companyId && uCompanyId) {
        companyId = uCompanyId;
        localStorage.setItem("companyId", uCompanyId);
      }
    } catch (e) {
      // Ignore
    }

    if (branchId && branchId !== "null" && branchId !== "undefined") {
      headers["X-Branch-Id"] = branchId;
    }
    if (companyId && companyId !== "null" && companyId !== "undefined") {
      headers["X-Company-Id"] = companyId;
    }

    if (headers["X-Branch-Id"] || headers["X-Company-Id"]) {
      console.debug("Scope Headers Sent:", { branchId: headers["X-Branch-Id"], companyId: headers["X-Company-Id"] });
    }

    return headers;
  }

  private formatApiErrorMessage(
    errorData: unknown,
    fallbackMessage: string,
  ): string {
    if (!errorData || typeof errorData !== "object") {
      return typeof errorData === "string" && errorData.trim()
        ? errorData
        : fallbackMessage;
    }

    const payload = errorData as {
      detail?: unknown;
      message?: unknown;
      error?: unknown;
    };

    const formatDetailItem = (item: unknown): string => {
      if (typeof item === "string") return item;
      if (!item || typeof item !== "object") return String(item ?? "");

      const obj = item as { loc?: unknown; msg?: unknown; message?: unknown };
      const rawMsg = String(
        obj.msg ?? obj.message ?? JSON.stringify(item),
      ).replace(/^Value error,\s*/i, "");

      if (Array.isArray(obj.loc) && obj.loc.length > 0) {
        const fieldKey = String(obj.loc[obj.loc.length - 1]);
        if (fieldKey && !["body", "query", "path"].includes(fieldKey)) {
          const fieldLabel = fieldKey
            .replace(/_/g, " ")
            .replace(/\b\w/g, (ch) => ch.toUpperCase());
          return `${fieldLabel}: ${rawMsg}`;
        }
      }
      return rawMsg;
    };

    if (payload.detail !== undefined && payload.detail !== null) {
      if (Array.isArray(payload.detail)) {
        const messages = payload.detail
          .map(formatDetailItem)
          .filter((msg) => msg.trim().length > 0);
        if (messages.length > 0) {
          return Array.from(new Set(messages)).join("; ");
        }
      } else if (typeof payload.detail === "string") {
        if (payload.detail.trim()) return payload.detail;
      } else if (typeof payload.detail === "object") {
        const detailObj = payload.detail as { message?: unknown; error?: unknown };
        if (typeof detailObj.message === "string" && detailObj.message.trim()) {
          return detailObj.message;
        }
        if (typeof detailObj.error === "string" && detailObj.error.trim()) {
          return detailObj.error;
        }
        return JSON.stringify(payload.detail);
      }
    }

    if (typeof payload.message === "string" && payload.message.trim()) {
      return payload.message;
    }
    if (payload.message && typeof payload.message === "object") {
      return JSON.stringify(payload.message);
    }
    if (typeof payload.error === "string" && payload.error.trim()) {
      return payload.error;
    }
    if (payload.error && typeof payload.error === "object") {
      return JSON.stringify(payload.error);
    }

    return fallbackMessage;
  }

  private isScopeConflictError(status?: number, message?: string): boolean {
    return (
      status === 409 ||
      status === 403 ||
      Boolean(message?.includes("409")) ||
      Boolean(message?.includes("403")) ||
      Boolean(message?.includes("Scope conflict")) ||
      Boolean(message?.includes("Multiple company"))
    );
  }

  private resolveScopeFallbackHeaders(): Record<string, string> | null {
    try {
      const storedUser = localStorage.getItem("user");
      if (!storedUser) return null;
      const user = JSON.parse(storedUser);
      const fallbackBranchId = user.branch_id || user.branchId;
      const fallbackCompanyId = user.company_id || user.companyId;
      if (!fallbackBranchId) return null;

      console.log(
        `Setting automatic scope fallback -> Branch: ${fallbackBranchId}, Company: ${fallbackCompanyId}`,
      );
      localStorage.setItem("branchId", String(fallbackBranchId));
      if (fallbackCompanyId) {
        localStorage.setItem("companyId", String(fallbackCompanyId));
      }

      return {
        "X-Branch-Id": String(fallbackBranchId),
        "X-Company-Id": fallbackCompanyId ? String(fallbackCompanyId) : "",
      };
    } catch {
      return null;
    }
  }

  public getValidCompanySlug(): string | null {
    const raw = localStorage.getItem("company_slug")?.trim();
    if (!raw || raw === "null" || raw === "undefined") {
      return null;
    }
    return raw;
  }

  /**
   * Computes effective multi-tenant isolation scope (company slug, company ID, branch ID).
   * Combines explicit route slug, authoritative stored user profile fields, and storage fallbacks.
   * Legitimate branchless/company-wide sessions normalize `branchId` to `""` (`"b-none"` in key).
   */
  public getEffectiveScope(routeCompanySlug?: string | null): {
    companySlug: string;
    companyId: string;
    branchId: string;
    scopeKey: string;
  } {
    const normalizeVal = (val: unknown): string => {
      if (val === undefined || val === null) return "";
      const str = String(val).trim();
      if (!str || str === "null" || str === "undefined") return "";
      return str;
    };

    const routeSlug = normalizeVal(routeCompanySlug);
    const companySlug = routeSlug || this.getValidCompanySlug() || "";

    let userCompanyId = "";
    let userBranchId = "";
    try {
      const storedUser = localStorage.getItem("user");
      if (storedUser) {
        const parsed = JSON.parse(storedUser) as {
          company_id?: unknown;
          companyId?: unknown;
          branch_id?: unknown;
          branchId?: unknown;
        };
        userCompanyId = normalizeVal(parsed.company_id ?? parsed.companyId);
        userBranchId = normalizeVal(parsed.branch_id ?? parsed.branchId);
      }
    } catch {
      // Ignore parse errors
    }

    const companyId = userCompanyId || normalizeVal(localStorage.getItem("companyId"));
    const branchId = normalizeVal(localStorage.getItem("branchId")) || userBranchId;

    return {
      companySlug,
      companyId,
      branchId,
      scopeKey: `${companySlug}:${companyId || "c-none"}:${branchId || "b-none"}`,
    };
  }

  private requireCompanySlug(): string {
    const slug = this.getValidCompanySlug();
    if (!slug) {
      throw new Error("Company context is missing. Please log in or select a company again.");
    }
    return slug;
  }

  private buildNetworkFailureError(
    error: unknown,
    method: string,
    targetUrl: string,
    isMultipart: boolean,
  ): Error {
    const rawMsg = error instanceof Error && error.message ? error.message : "Failed to fetch";
    const isLocal8000 =
      /^https?:\/\/(localhost|127\.0\.0\.1):8000(\/|$)/i.test(this.baseURL);

    let friendlyMessage: string;
    if (isLocal8000) {
      friendlyMessage = `Cannot connect to local backend server at ${this.baseURL} during ${method} ${targetUrl} (${rawMsg}). Ensure the backend is running on port 8000.`;
    } else if (isMultipart) {
      friendlyMessage = `Network or proxy error during multipart upload (${method} ${targetUrl}: ${rawMsg}). Verify the upload route is deployed on the backend and not reset by proxy/nginx size or route limits.`;
    } else {
      friendlyMessage = `Network or proxy error for ${method} ${targetUrl} via ${this.baseURL} (${rawMsg}).`;
    }

    const networkError = new Error(friendlyMessage) as Error & {
      cause?: unknown;
      requestMethod?: string;
      requestUrl?: string;
      isNetworkError?: boolean;
      isOffline?: boolean;
    };
    networkError.name = "NetworkError";
    networkError.cause = error;
    networkError.requestMethod = method;
    networkError.requestUrl = targetUrl;
    networkError.isNetworkError = true;
    networkError.isOffline = typeof navigator !== "undefined" && navigator.onLine === false;
    return networkError;
  }

  public async request(endpoint: string, options: ApiRequestOptions = {}) {
    const { timeoutMs, signal: callerSignal, ...fetchOptions } = options;
    let url = `${this.baseURL}${endpoint}`;

    // If company_slug is available and the endpoint doesn't already start with it,
    // inject it into the path (except for auth endpoints)
    const companySlug = this.getValidCompanySlug();
    if (companySlug &&
      !endpoint.startsWith("/auth/") &&
      !endpoint.startsWith(`/${companySlug}/`) &&
      endpoint !== "/auth/me" &&
      endpoint !== "/auth/me/companies" &&
      !endpoint.startsWith("/auth/me/switch-company/")) {
      url = `${this.baseURL}/${companySlug}${endpoint}`;
      console.debug(`Tenant URL path adjusted: ${url}`);
    }

    const headers: Record<string, string> = {
      ...this.getAuthHeader(),
      ...(fetchOptions.headers as Record<string, string>),
    };

    // Only set Content-Type to application/json if it's not already set
    // and the body is NOT FormData
    if (!(fetchOptions.body instanceof FormData) && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }

    const method = (fetchOptions.method || "GET").toUpperCase();
    const isMultipart = fetchOptions.body instanceof FormData;
    const isTaskAttachmentRoute = endpoint.includes("/attachments");

    const hasOptInTimeout =
      typeof timeoutMs === "number" && Number.isFinite(timeoutMs) && timeoutMs > 0;
    let timeoutController: AbortController | null = null;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    let didTimeout = false;
    let onCallerAbort: (() => void) | undefined;

    if (hasOptInTimeout) {
      timeoutController = new AbortController();
      if (callerSignal) {
        if (callerSignal.aborted) {
          timeoutController.abort(callerSignal.reason);
        } else {
          onCallerAbort = () => timeoutController?.abort(callerSignal.reason);
          callerSignal.addEventListener("abort", onCallerAbort, { once: true });
        }
      }
      timeoutId = setTimeout(() => {
        didTimeout = true;
        timeoutController?.abort();
      }, timeoutMs);
    }

    const config: RequestInit = {
      ...fetchOptions,
      headers,
      signal: timeoutController ? timeoutController.signal : callerSignal,
    };

    if (import.meta.env.DEV && isTaskAttachmentRoute) {
      console.debug("[TaskAttachments API] Request", {
        method,
        url,
        isMultipart,
        fileFieldCount: isMultipart
          ? (fetchOptions.body as FormData).getAll("files").length
          : 0,
      });
    }

    try {
      const response = await fetch(url, config);

      if (!response.ok) {
        // Try to extract error details from response
        let errorMessage = `HTTP error! status: ${response.status}`;
        let errorCode: string | undefined;
        try {
          const errorData = await response.json();
          errorMessage = this.formatApiErrorMessage(errorData, errorMessage);
          if (errorData && typeof errorData === "object") {
            const codeCandidate =
              (errorData as { code?: unknown; error_code?: unknown }).code ??
              (errorData as { error_code?: unknown }).error_code;
            if (typeof codeCandidate === "string" && codeCandidate.trim()) {
              errorCode = codeCandidate.trim();
            }
          }
        } catch (parseError) {
          // If JSON parsing fails, use status text
          errorMessage =
            response.statusText || `HTTP error! status: ${response.status}`;
        }

        if (import.meta.env.DEV && isTaskAttachmentRoute) {
          console.warn("[TaskAttachments API] HTTP Error", {
            method,
            url,
            status: response.status,
            errorMessage,
          });
        }

        const error = new Error(errorMessage || `HTTP error! status: ${response.status}`) as Error & {
          status?: number;
          code?: string;
        };
        error.status = response.status;
        if (errorCode) {
          error.code = errorCode;
        }

        // Handle common scope conflict error (without confusing call conflicts for tenant scope errors)
        if (
          !endpoint.startsWith("/calls/") &&
          (response.status === 409 ||
            errorMessage.includes("Scope conflict") ||
            errorMessage.includes("Multiple company"))
        ) {
          window.dispatchEvent(new CustomEvent('scope-conflict'));
        }

        throw error;
      }

      // Handle 204 No Content responses (common for DELETE operations)
      if (response.status === 204) {
        return null; // Return null for empty responses
      }

      // Check if response has content before trying to parse JSON
      const contentType = response.headers.get("content-type");
      const text = await response.text();

      // If response is empty, return null
      if (!text || text.trim().length === 0) {
        return null;
      }

      // Try to parse JSON if content-type indicates JSON or if text looks like JSON
      if (contentType && contentType.includes("application/json")) {
        try {
          return JSON.parse(text);
        } catch (parseError) {
          if (import.meta.env.DEV) {
            console.warn("Failed to parse JSON response:", parseError);
          }
          return null;
        }
      }

      // If not JSON, return the text as-is
      return text || null;
    } catch (error: any) {
      if (didTimeout) {
        const timeoutError = new Error(`Request timed out after ${timeoutMs}ms`) as Error & {
          isTimeout?: boolean;
          isNetworkError?: boolean;
          requestMethod?: string;
          requestUrl?: string;
        };
        timeoutError.name = "TimeoutError";
        timeoutError.isTimeout = true;
        timeoutError.isNetworkError = true;
        timeoutError.requestMethod = method;
        timeoutError.requestUrl = url;
        throw timeoutError;
      }

      if (callerSignal?.aborted || error?.name === "AbortError") {
        if (error && typeof error === "object") {
          (error as { isAborted?: boolean }).isAborted = true;
        }
        throw error;
      }

      // Handle network/proxy connection drops cleanly while preserving root error & request target
      if (
        error instanceof TypeError &&
        (error.message.includes("fetch") ||
          error.message.includes("NetworkError"))
      ) {
        const networkError = this.buildNetworkFailureError(
          error,
          method,
          url,
          isMultipart,
        );
        if (import.meta.env.DEV) {
          console.warn("[ApiService] Network/proxy failure:", {
            method,
            url,
            isMultipart,
            originalMessage: error.message,
            formattedMessage: networkError.message,
          });
        }
        throw networkError;
      }

      // Log unexpected errors only — suppress expected 401/403/404/409 and AbortError noise
      const errStatus =
        error && typeof error === "object" && "status" in error
          ? Number((error as { status?: unknown }).status)
          : undefined;
      if (
        import.meta.env.DEV &&
        error?.name !== "AbortError" &&
        errStatus !== 401 &&
        errStatus !== 403 &&
        errStatus !== 404 &&
        errStatus !== 409 &&
        error.message !== "Access denied" &&
        !error.message.includes("403") &&
        !error.message.includes("409") &&
        !error.message.includes("Scope conflict") &&
        !error.message.includes("Multiple company")
      ) {
        console.error("API request failed:", error);
      }

      // Re-throw other errors as-is
      throw error;
    } finally {
      if (timeoutId !== undefined) {
        clearTimeout(timeoutId);
      }
      if (callerSignal && onCallerAbort) {
        callerSignal.removeEventListener("abort", onCallerAbort);
      }
    }
  }

  private async download(
    endpoint: string,
    options: RequestInit = {},
  ): Promise<Blob> {
    let url = `${this.baseURL}${endpoint}`;

    // If company_slug is available, inject it into the path
    const companySlug = this.getValidCompanySlug();
    if (companySlug && !endpoint.startsWith(`/${companySlug}/`)) {
      url = `${this.baseURL}/${companySlug}${endpoint}`;
      console.debug(`Tenant download path adjusted: ${url}`);
    }

    const config: RequestInit = {
      ...options,
      headers: {
        ...this.getAuthHeader(),
        ...options.headers,
      },
    };

    try {
      const response = await fetch(url, config);

      if (!response.ok) {
        let errorMessage = `HTTP error! status: ${response.status}`;
        const rawText = await response.text().catch(() => "");
        if (rawText.trim()) {
          try {
            const errorData = JSON.parse(rawText);
            errorMessage = this.formatApiErrorMessage(errorData, errorMessage);
          } catch {
            errorMessage = rawText.trim();
          }
        } else if (response.statusText) {
          errorMessage = response.statusText;
        }

        const error = new Error(errorMessage) as Error & { status?: number };
        error.status = response.status;

        if (
          response.status === 409 ||
          errorMessage.includes("Scope conflict") ||
          errorMessage.includes("Multiple company")
        ) {
          window.dispatchEvent(new CustomEvent("scope-conflict"));
        }

        throw error;
      }

      const contentType = (response.headers.get("content-type") || "").toLowerCase();
      if (contentType.includes("application/json")) {
        const rawText = await response.text().catch(() => "");
        if (rawText.trim()) {
          try {
            const jsonPayload = JSON.parse(rawText);
            throw new Error(
              this.formatApiErrorMessage(
                jsonPayload,
                "Unexpected JSON response while downloading file",
              ),
            );
          } catch (parsedOrThrown) {
            if (parsedOrThrown instanceof Error && !(parsedOrThrown instanceof SyntaxError)) {
              throw parsedOrThrown;
            }
          }
        }
      }

      if (contentType.includes("text/html")) {
        throw new Error("Server returned an unexpected HTML response instead of the requested file.");
      }

      const blob = await response.blob();
      if (!blob || blob.size === 0) {
        throw new Error("Downloaded file is empty.");
      }
      return blob;
    } catch (error: any) {
      if (
        error instanceof TypeError &&
        (error.message.includes("fetch") ||
          error.message.includes("NetworkError"))
      ) {
        throw this.buildNetworkFailureError(error, "GET", url, false);
      }
      throw error;
    }
  }

  async getEmployees(params?: string | {
    branch?: string;
    search?: string;
    department?: string;
    role?: string;
    is_active?: boolean | string;
    branch_id?: number;
    company_id?: number;
  }) {
    const queryParams = new URLSearchParams();

    // Legacy support: if a string is passed, it acts as a department filter
    if (typeof params === 'string') {
      if (params && params !== "all") queryParams.append("department", params);
    } else if (params) {
      // New object-based parameters
      if (params.branch && params.branch !== "all") queryParams.append("department", params.branch);
      if (params.department && params.department !== "all") queryParams.append("department", params.department);
      if (params.search) queryParams.append("search", params.search);
      if (params.role) queryParams.append("role", params.role);
      if (params.is_active !== undefined) queryParams.append("is_active", String(params.is_active));
    }

    const queryString = queryParams.toString() ? `?${queryParams.toString()}` : "";

    try {
      // Prepare extra headers if explicit IDs are provided
      const extraHeaders: Record<string, string> = {};
      if (typeof params === 'object') {
        if (params.branch_id) extraHeaders['X-Branch-Id'] = String(params.branch_id);
        if (params.company_id) extraHeaders['X-Company-Id'] = String(params.company_id);
      }

      const data = await this.request(queryString ? `/employees/${queryString}` : `/employees/`, {
        headers: extraHeaders
      });
      return Array.isArray(data) ? data : data?.employees || [];
    } catch (error: any) {
      if (this.isScopeConflictError(error.status, error.message)) {
        console.warn("Scope conflict/forbidden detected. Attempting to sync branch/company assignment from user profile...");
        try {
          const fallbackHeaders = this.resolveScopeFallbackHeaders();
          if (fallbackHeaders) {
            // Retry the request ONCE with the new stored IDs
            const retryData = await this.request(queryString ? `/employees/${queryString}` : `/employees/`, {
              headers: fallbackHeaders,
            });
            return Array.isArray(retryData) ? retryData : retryData?.employees || [];
          }
        } catch (retryError) {
          console.error("Automatic scope resolution failed:", retryError);
        }

        console.error("Employee Fetch Error: Scope/Branch Conflict detected. Status:", error.status);
        // Important: throw an error that explicitly mentions the need for a scope selector
        const conflictError = new Error("Scope conflict: Multiple company/branch assignments found. Please select a branch.");
        (conflictError as any).status = 409;
        (conflictError as any).type = 'SCOPE_CONFLICT';

        // Dispatch global event for the UI to show the scope selector
        window.dispatchEvent(new CustomEvent('scope-conflict'));

        throw conflictError;
      }

      throw error;
    }
  }


  private async downloadEmployeeExport(
    format: "pdf" | "csv",
    params?: {
      department?: string;
      role?: string;
      designation?: string;
      status?: boolean | string;
      is_active?: boolean | string;
      branch_id?: number | string;
      company_id?: number | string;
    },
  ): Promise<Blob> {
    const queryParams = new URLSearchParams();
    const extraHeaders: Record<string, string> = {};

    if (params) {
      if (params.department && params.department !== "all") {
        queryParams.append("department", params.department);
      }
      if (params.role && params.role !== "all") {
        queryParams.append("role", params.role);
      }
      if (params.designation && params.designation !== "all") {
        queryParams.append("designation", params.designation);
      }

      const activeStatus = params.is_active !== undefined ? params.is_active : params.status;
      if (activeStatus !== undefined && activeStatus !== "all") {
        queryParams.append(
          "is_active",
          String(
            activeStatus === "active"
              ? "true"
              : activeStatus === "inactive"
                ? "false"
                : activeStatus,
          ),
        );
      }

      if (params.branch_id) extraHeaders["X-Branch-Id"] = String(params.branch_id);
      if (params.company_id) extraHeaders["X-Company-Id"] = String(params.company_id);
    }

    const queryString = queryParams.toString() ? `?${queryParams.toString()}` : "";
    const endpoint = `/employees/export/${format}${queryString}`;

    try {
      return await this.download(endpoint, { headers: extraHeaders });
    } catch (error: unknown) {
      const errorStatus =
        error && typeof error === "object" && "status" in error
          ? Number((error as { status?: unknown }).status)
          : undefined;
      const errorMessage = error instanceof Error ? error.message : undefined;
      if (this.isScopeConflictError(errorStatus, errorMessage)) {
        const fallbackHeaders = this.resolveScopeFallbackHeaders();
        if (fallbackHeaders) {
          return await this.download(endpoint, {
            headers: {
              ...extraHeaders,
              ...fallbackHeaders,
            },
          });
        }
      }
      throw error;
    }
  }

  // Export all employees to PDF
  async exportEmployeesPDF(params?: {
    department?: string;
    role?: string;
    designation?: string;
    status?: boolean | string;
    is_active?: boolean | string;
    branch_id?: number | string;
    company_id?: number | string;
  }): Promise<Blob> {
    return this.downloadEmployeeExport("pdf", params);
  }

  // Export all employees to CSV
  async exportEmployeesCSV(params?: {
    department?: string;
    role?: string;
    designation?: string;
    status?: boolean | string;
    is_active?: boolean | string;
    branch_id?: number | string;
    company_id?: number | string;
  }): Promise<Blob> {
    return this.downloadEmployeeExport("csv", params);
  }

  // Alias for getEmployees to satisfy various component imports
  async getAllEmployees() {
    return this.getEmployees();
  }

  // Backwards compatibility for exact branch filter
  async getEmployeesByBranch(branch: string) {
    return this.getEmployees(branch);
  }

  // Get employee by ID with strict numeric validation, company/user cache isolation, and in-flight deduplication
  async getEmployeeById(
    userId: string | number,
    options?: { forceRefresh?: boolean; signal?: AbortSignal },
  ) {
    const normalizedId = normalizeValidEmployeeId(userId);
    if (!normalizedId) {
      const validationError = new Error(
        `Invalid employee identifier "${String(userId)}". Expected a positive numeric user ID.`,
      ) as Error & { status?: number };
      validationError.status = 422;
      throw validationError;
    }

    const scopeKey = getEmployeeLookupScopeKey(
      this.getValidCompanySlug(),
      localStorage.getItem("userId"),
    );
    const cacheKey = `${scopeKey}:${normalizedId}`;

    if (!options?.forceRefresh) {
      if (this.employeeLookupCache.has(cacheKey)) {
        return this.employeeLookupCache.get(cacheKey);
      }
      const prevFailure = this.employeeLookupFailed.get(cacheKey);
      if (prevFailure) {
        const cachedErr = new Error(prevFailure.message) as Error & {
          status?: number;
        };
        cachedErr.status = prevFailure.status;
        throw cachedErr;
      }
      const existingInFlight = this.employeeLookupInFlight.get(cacheKey);
      if (existingInFlight) {
        return existingInFlight;
      }
    }

    const lookupPromise = this.request(`/employees/${normalizedId}`, {
      signal: options?.signal,
    })
      .then((result) => {
        this.employeeLookupFailed.delete(cacheKey);
        this.employeeLookupCache.set(cacheKey, result);
        return result;
      })
      .catch((err: unknown) => {
        const status =
          err && typeof err === "object" && "status" in err
            ? Number((err as { status?: unknown }).status)
            : undefined;
        if (status === 403 || status === 404 || status === 422) {
          this.employeeLookupFailed.set(cacheKey, {
            status,
            message:
              err instanceof Error && err.message
                ? err.message
                : `Employee lookup failed (${status})`,
          });
        }
        throw err;
      })
      .finally(() => {
        this.employeeLookupInFlight.delete(cacheKey);
      });

    this.employeeLookupInFlight.set(cacheKey, lookupPromise);
    return lookupPromise;
  }

  // Get employee with PAN details (enhanced version)
  async getEmployeeWithPAN(userId: string | number) {
    try {
      const employeeData = await this.request(`/employees/${userId}`);
      // Ensure PAN card is properly mapped
      if (employeeData) {
        return {
          ...employeeData,
          pan_card: employeeData.pan_card || employeeData.panNumber || null,
          // Map other potential field variations
          aadhar_card:
            employeeData.aadhar_card || employeeData.aadharNumber || null,
          phone: employeeData.phone || employeeData.phoneNumber || null,
        };
      }
      return employeeData;
    } catch (error) {
      console.error("Failed to fetch employee with PAN details:", error);
      throw error;
    }
  }

  async getBranchManagers() {
    return this.request("/departments/managers");
  }

  // Branch APIs
  async getBranchs(): Promise<Branch[]> {
    return this.request("/departments");
  }

  async getBranchNames(): Promise<{ name: string; code: string }[]> {
    return this.request("/departments/names");
  }

  async createBranch(data: BranchData): Promise<Branch> {
    return this.request("/departments", {
      method: "POST",
      body: JSON.stringify(data),
      headers: {
        "Content-Type": "application/json",
      },
    });
  }

  async updateBranch(id: number, data: Partial<BranchData>): Promise<Branch> {
    return this.request(`/departments/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
      headers: {
        "Content-Type": "application/json",
      },
    });
  }

  async updateBranchStatus(
    id: number,
    status: "active" | "inactive",
  ): Promise<Branch> {
    return this.request(`/departments/${id}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
      headers: {
        "Content-Type": "application/json",
      },
    });
  }

  async deleteBranch(id: number): Promise<void> {
    await this.request(`/departments/${id}`, {
      method: "DELETE",
    });
  }

  async syncBranchsFromUsers(): Promise<{
    message: string;
    created: number;
    updated: number;
    departments_created: string[];
    total_departments: number;
  }> {
    return this.request("/departments/sync-from-users", {
      method: "POST",
    });
  }

  // --- Department Aliases for backward compatibility ---
  async getDepartments() {
    return this.getBranchs();
  }

  async getDepartmentNames() {
    return this.getBranchNames();
  }

  async createDepartment(data: BranchData) {
    return this.createBranch(data);
  }

  async updateDepartment(id: number, data: Partial<BranchData>) {
    return this.updateBranch(id, data);
  }

  async updateDepartmentStatus(id: number, status: "active" | "inactive") {
    return this.updateBranchStatus(id, status);
  }

  async deleteDepartment(id: number) {
    return this.deleteBranch(id);
  }

  async syncDepartmentsFromUsers() {
    return this.syncBranchsFromUsers();
  }
  // ------------------------------------------------------

  // Dashboard endpoints
  async getAdminDashboard() {
    return this.request("/dashboard/admin");
  }

  async getHRDashboard() {
    return this.request("/dashboard/hr");
  }

  async getManagerDashboard() {
    return this.request("/dashboard/manager");
  }

  async getTeamLeadDashboard() {
    return this.request("/dashboard/team-lead");
  }

  async getEmployeeDashboard() {
    return this.request("/dashboard/employee");
  }

  // User tasks
  async getMyTasks() {
    return this.request("/tasks/");
  }

  async getTaskHistory(taskId: string | number) {
    return this.request(`/tasks/${taskId}/history`);
  }

  async getTaskDeadlineWarnings(userId: string | number) {
    return this.request(`/tasks/deadline-warnings/${userId}`);
  }


  // Legacy/Compatibility Bulk create tasks (PUT /tasks/bulk)
  async createTasksBulk(
    tasks: {
      title: string;
      description?: string;
      priority?: string;
      due_date?: string | null;
      assigned_to: number;
      assigned_by: number;
    }[],
  ) {
    return this.request("/tasks/bulk", {
      method: "PUT",
      body: JSON.stringify(tasks),
    });
  }

  // Create a new employee
  async createEmployee(employeeData: EmployeeData): Promise<Employee> {
    const formData = new FormData();
    const optionalBlankKeys = new Set([
      "alternate_phone",
      "resignation_date",
      "manager_id",
      "designation",
    ]);

    // Add all valid fields to FormData; omit empty optional fields and invalid sentinel values
    Object.entries(employeeData).forEach(([key, value]) => {
      if (value === undefined || value === null) return;

      if (key === "profile_photo") {
        if (value instanceof File) {
          formData.append(key, value);
        }
        return;
      }

      if (typeof value === "number") {
        if (!Number.isFinite(value)) return;
        formData.append(key, String(value));
        return;
      }

      const strVal = String(value);
      const trimmed = strVal.trim();
      if (trimmed === "undefined" || trimmed === "null") return;
      if (optionalBlankKeys.has(key) && trimmed === "") return;

      formData.append(key, strVal);
    });

    const response = await this.request("/employees/register", {
      method: "POST",
      body: formData,
      // No standard 'Content-Type' header here, FormData handles it
    });

    return response;
  }

  // Update an employee - Updated to use user_id instead of employee_id
  async updateEmployee(
    userId: string,
    employeeData: Partial<EmployeeData>,
  ): Promise<Employee> {
    // Backend expects FormData, so always use FormData
    const formData = new FormData();

    // Add all fields to FormData
    Object.entries(employeeData).forEach(([key, value]) => {
      if (value !== undefined && value !== null) {
        if (key === "profile_photo") {
          if (value instanceof File) {
            formData.append(key, value);
          } else if (value === "") {
            // Signal photo removal by sending an empty blob as a file
            formData.append(
              key,
              new Blob([], { type: "application/octet-stream" }),
              "",
            );
          }
          // Skip if it's an existing photo URL string or undefined
        } else {
          formData.append(key, String(value));
        }
      }
    });

    const response = await this.request(`/employees/${userId}`, {
      method: "PUT",
      body: formData,
    });

    return response;
  }

  // Delete an employee
  async deleteEmployee(userId: string): Promise<void> {
    await this.request(`/employees/${userId}`, {
      method: "DELETE",
    });
  }

  // Update employee status (activate/deactivate)
  async updateEmployeeStatus(
    userId: string,
    isActive: boolean,
  ): Promise<Employee> {
    return this.request(`/employees/${userId}/status`, {
      method: "PUT",
      body: JSON.stringify({ is_active: isActive }),
    });
  }

  // Bulk update employees status (activate/deactivate multiple)
  async updateEmployeesBulkStatus(
    userIds: number[],
    isActive: boolean,
  ): Promise<Employee[]> {
    return this.request(`/employees/status`, {
      method: "PUT",
      body: JSON.stringify({ user_ids: userIds, is_active: isActive }),
    });
  }

  // Update employee role
  async updateEmployeeRole(userId: string, role: string): Promise<Employee> {
    return this.request(`/employees/${userId}/role`, {
      method: "PUT",
      body: JSON.stringify({ role }),
    });
  }

  // Submit a leave request (Matches SR.NO 4)
  async submitLeaveRequest(
    leaveData: LeaveRequestData,
  ): Promise<LeaveRequestResponse> {
    return this.request("/leave/", {
      method: "POST",
      body: JSON.stringify(leaveData),
    });
  }

  // Get all leave requests with optional period filter
  async getLeaveRequests(
    period: string = "",
    startDate?: string,
    endDate?: string,
  ): Promise<LeaveRequestResponse[]> {
    const query = new URLSearchParams();
    if (period && period !== "all") query.append("period", period);
    if (startDate) query.append("from_date", startDate);
    if (endDate) query.append("to_date", endDate);

    const queryString = query.toString() ? `?${query.toString()}` : "";
    return this.request(`/leave/${queryString}`);
  }

  async getLeaveBalance(
    yearOrOptions?: number | null | GetLeaveBalanceOptions,
    maybeOptions?: { signal?: AbortSignal } | AbortSignal,
  ): Promise<LeaveBalanceResponse> {
    let rawYear: unknown;
    let signal: AbortSignal | undefined;

    if (
      yearOrOptions !== null &&
      typeof yearOrOptions === "object" &&
      !("aborted" in yearOrOptions)
    ) {
      rawYear = yearOrOptions.year;
      signal = yearOrOptions.signal;
    } else {
      rawYear = yearOrOptions;
    }

    if (maybeOptions) {
      if (typeof AbortSignal !== "undefined" && maybeOptions instanceof AbortSignal) {
        signal = maybeOptions;
      } else if (typeof maybeOptions === "object" && "aborted" in maybeOptions) {
        signal = maybeOptions as AbortSignal;
      } else if (typeof maybeOptions === "object" && "signal" in maybeOptions) {
        signal = (maybeOptions as { signal?: AbortSignal }).signal;
      }
    }

    const validation = validateCalendarYear(rawYear);
    if (!validation.valid) {
      throw new Error(validation.error || "Invalid calendar year");
    }

    const query = new URLSearchParams();
    if (validation.provided && validation.year !== undefined) {
      query.set("year", String(validation.year));
    }
    const queryString = query.toString();
    const endpoint = queryString ? `/leaves/balance?${queryString}` : "/leaves/balance";
    return this.request(endpoint, signal ? { signal } : {});
  }

  // Leave Allocation Configuration (Admin only)
  async getLeaveAllocationConfig(): Promise<LeaveAllocationConfig[]> {
    return this.request("/leave/config/allocation");
  }

  async getCurrentLeaveAllocation(): Promise<LeaveAllocationConfig> {
    return this.request("/leave/config/allocation");
  }

  async getCurrentLeaveAllocationConfig(): Promise<LeaveAllocationConfig> {
    return this.request("/leave/config/allocation/current");
  }

  async createLeaveAllocationConfig(data: {
    total_annual_leave?: number;
    sick_leave_allocation: number;
    casual_leave_allocation: number;
    other_leave_allocation: number;
  }): Promise<LeaveAllocationConfig> {
    return this.request("/leave/config/allocation", {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  async updateLeaveAllocationConfig(
    configId: number,
    data: {
      total_annual_leave?: number;
      sick_leave_allocation?: number;
      casual_leave_allocation?: number;
      other_leave_allocation?: number;
    },
  ): Promise<LeaveAllocationConfig> {
    return this.request(`/leave/config/allocation/${configId}`, {
      method: "PUT",
      body: JSON.stringify({
        config_id: configId,
        ...data,
      }),
    });
  }

  // Update a leave request (Matches SR.NO 5)
  async updateLeaveRequest(
    leaveId: string,
    data: LeaveUpdateData,
  ): Promise<LeaveRequestResponse> {
    return this.request(`/leave/${leaveId}`, {
      method: "PUT",
      body: JSON.stringify({
        leave_id: Number(leaveId),
        ...data,
      }),
    });
  }

  // Delete a leave request (Matches SR.NO 6)
  async deleteLeaveRequest(leaveId: string): Promise<void> {
    return this.request(`/leave/${leaveId}`, {
      method: "DELETE",
      body: JSON.stringify({ leave_id: Number(leaveId) }),
    });
  }

  // Get approvals inbox for current approver
  async getLeaveApprovals(): Promise<
    (LeaveRequestResponse & {
      employee_id: string;
      name: string;
      department?: string;
      role?: string;
    })[]
  > {
    return this.request("/leave/approvals");
  }

  // Get approvals decision history for current approver (Matches SR.NO 7)
  async getLeaveApprovalsHistory(params?: {
    period?: string;
    start_date?: string;
    end_date?: string;
  }): Promise<
    (LeaveRequestResponse & {
      employee_id: string;
      name: string;
      department?: string;
      role?: string;
    })[]
  > {
    const query = new URLSearchParams();
    if (params?.period && params.period !== "all") query.append("date_range", params.period);
    if (params?.start_date) query.append("start_date", params.start_date);
    if (params?.end_date) query.append("end_date", params.end_date);
    const queryString = query.toString() ? `?${query.toString()}` : "";

    return this.request(`/leave/approvals/history${queryString}`);
  }

  // Get leave requests by employee
  async getLeaveRequestsByEmployee(
    employeeId: string,
  ): Promise<LeaveRequestResponse[]> {
    return this.request(`/leave/employee/${employeeId}`);
  }

  // Approve or reject a leave request (Matches SR.NO 9)
  async approveLeaveRequest(
    leaveId: string,
    approved: boolean,
  ): Promise<LeaveRequestResponse> {
    return this.request(`/leave/${leaveId}/approve`, {
      method: "PUT",
      body: JSON.stringify({
        leave_id: parseInt(leaveId),
        approved
      }),
    });
  }

  // Mark Leave Notification As Read (Matches SR.NO 12)
  async markLeaveNotificationAsRead(notificationId: number) {
    return this.request(`/leave/notifications/${notificationId}/read`, {
      method: "PUT",
      body: JSON.stringify({ notification_id: notificationId }),
    });
  }


  // Hiring Management APIs (Matches SR.NO 1-6)
  async getVacancies(department?: string, status?: string) {
    const params = new URLSearchParams();
    if (department) params.append("department", department);
    if (status) params.append("status_filter", status);
    const query = params.toString();
    return this.request(`/hiring/vacancies${query ? `?${query}` : ""}`);
  }

  async getVacancy(vacancyId: number) {
    return this.request(`/hiring/vacancies/${vacancyId}`);
  }

  async createVacancy(vacancyData: any) {
    return this.request("/hiring/vacancies", {
      method: "POST",
      body: JSON.stringify(vacancyData),
    });
  }

  async updateVacancy(vacancyId: number, vacancyData: any) {
    return this.request(`/hiring/vacancies/${vacancyId}`, {
      method: "PUT",
      body: JSON.stringify({
        vacancy_id: vacancyId,
        ...vacancyData,
      }),
    });
  }

  async deleteVacancy(vacancyId: number) {
    return this.request(`/hiring/vacancies/${vacancyId}`, {
      method: "DELETE",
      body: JSON.stringify({ vacancy_id: vacancyId }),
    });
  }

  async postVacancyToSocialMedia(
    vacancyId: number,
    platforms: string[],
    links?: Record<string, string>,
  ) {
    return this.request(`/hiring/vacancies/${vacancyId}/post-social`, {
      method: "POST",
      body: JSON.stringify({ vacancy_id: vacancyId, platforms, links }),
    });
  }

  // Candidate Management APIs (Matches SR.NO 7-13)
  async getCandidates(vacancyId?: number, status?: string) {
    const params = new URLSearchParams();
    if (vacancyId) params.append("vacancy_id", vacancyId.toString());
    if (status) params.append("status_filter", status);
    const query = params.toString();
    return this.request(`/hiring/candidates${query ? `?${query}` : ""}`);
  }

  async getCandidate(candidateId: number) {
    return this.request(`/hiring/candidates/${candidateId}`);
  }

  async createCandidate(candidateData: any, resumeFile?: File) {
    const formData = new FormData();

    Object.entries(candidateData).forEach(([key, value]) => {
      if (value !== undefined && value !== null) {
        formData.append(key, String(value));
      }
    });

    if (resumeFile) {
      formData.append("resume", resumeFile);
    }

    const response = await this.request("/hiring/candidates", {
      method: "POST",
      body: formData,
    });

    return response;
  }

  async updateCandidate(candidateId: number, candidateData: any) {
    return this.request(`/hiring/candidates/${candidateId}`, {
      method: "PUT",
      body: JSON.stringify(candidateData),
    });
  }

  async updateCandidateStatus(candidateId: number, status: string) {
    return this.request(`/hiring/candidates/${candidateId}/status`, {
      method: "PUT",
      body: JSON.stringify({
        status: status,
      }),
    });
  }

  async shortlistCandidate(
    candidateId: number,
    interviewData: {
      interview_date: string;
      interview_time?: string;
      interview_mode: string;
      location_or_link: string;
      interviewer_name: string;
      panel_members?: number[];
      round_type?: string;
    },
  ) {
    return this.request(`/hiring/candidates/${candidateId}/shortlist`, {
      method: "PUT",
      body: JSON.stringify({
        candidate_id: candidateId,
        ...interviewData,
      }),
    });
  }

  async deleteCandidate(candidateId: number) {
    return this.request(`/hiring/candidates/${candidateId}`, {
      method: "DELETE",
      body: JSON.stringify({ candidate_id: candidateId }),
    });
  }

  async updateCandidateResume(
    candidateId: number,
    resumeFile?: File,
    resumeUrl?: string,
  ) {
    const formData = new FormData();

    formData.append("candidate_id", String(candidateId));
    if (resumeFile) {
      formData.append("resume", resumeFile);
    }
    if (resumeUrl !== undefined) {
      formData.append("resume_external_url", resumeUrl);
    }

    const response = await this.request(
      `/hiring/candidates/${candidateId}/resume`,
      {
        method: "PUT",
        body: formData,
      },
    );

    return response;
  }

  async getCandidateResume(candidateId: number) {
    // Returns { resume_url: "..." } if it's an external link
    return this.request(`/hiring/candidates/${candidateId}/resume`);
  }

  async downloadCandidateResume(candidateId: number): Promise<Blob> {
    // Returns the file blob if it's a stored file
    return this.download(`/hiring/candidates/${candidateId}/resume`);
  }

  /**
   * GET /{company_slug}/expenses/{expense_id}/documents/{document_id}/file?mode=view|download
   * Fetches an expense document binary file as a validated Blob with responseType: "blob".
   */
  async fetchExpenseDocumentFile(
    expenseId: number,
    documentId?: number,
    mode: ExpenseDocumentFileMode = "view",
    options?: { expectedType?: string | null; expectedName?: string | null; companySlug?: string | null }
  ): Promise<ExpenseDocumentFileResult> {
    const authHeaders = this.getAuthHeader();

    const resolveCompanySlug = (): string => {
      if (options?.companySlug && String(options.companySlug).trim()) {
        return String(options.companySlug).trim();
      }
      const storedSlug = localStorage.getItem("company_slug");
      if (storedSlug && storedSlug.trim()) {
        return storedSlug.trim();
      }
      try {
        const authUserRaw = localStorage.getItem("auth_user");
        if (authUserRaw) {
          const parsed = JSON.parse(authUserRaw);
          if (parsed?.company_slug) return String(parsed.company_slug).trim();
        }
      } catch {
        // ignore JSON parse issues
      }
      return "";
    };

    const companySlug = resolveCompanySlug().replace(/^\/+|\/+$/g, "");
    const cleanBaseUrl = String(this.baseURL || "").replace(/\/+$/, "");

    const buildFullUrl = (endpoint: string): string => {
      if (companySlug && !endpoint.startsWith(`/${companySlug}/`)) {
        return `${cleanBaseUrl}/${companySlug}${endpoint}`;
      }
      return `${cleanBaseUrl}${endpoint}`;
    };

    const inferMimeFromName = (name?: string | null): string | null => {
      if (!name) return null;
      const lower = name.toLowerCase();
      if (lower.endsWith(".pdf")) return "application/pdf";
      if (lower.endsWith(".png")) return "image/png";
      if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
      if (lower.endsWith(".webp")) return "image/webp";
      return null;
    };

    const readHeader = (headers: any, key: string): string => {
      if (!headers) return "";
      if (typeof headers.get === "function") {
        return String(headers.get(key) || headers.get(key.toLowerCase()) || "");
      }
      const foundKey = Object.keys(headers).find((k) => k.toLowerCase() === key.toLowerCase());
      return foundKey ? String(headers[foundKey] || "") : "";
    };

    const extractFilenameFromDisposition = (disposition?: string): string | undefined => {
      if (!disposition) return undefined;
      const utf8Match = disposition.match(/filename\*\s*=\s*(?:UTF-8''|utf-8'')?([^;\r\n]+)/i);
      if (utf8Match?.[1]) {
        const raw = utf8Match[1].trim().replace(/^["']|["']$/g, "");
        try {
          return decodeURIComponent(raw);
        } catch {
          return raw;
        }
      }
      const asciiMatch = disposition.match(/filename\s*=\s*(?:"([^"]+)"|'([^']+)'|([^;\r\n]+))/i);
      const rawName = asciiMatch?.[1] || asciiMatch?.[2] || asciiMatch?.[3];
      return rawName ? rawName.trim().replace(/^["']|["']$/g, "") : undefined;
    };

    const createHttpError = (message: string, status?: number): Error => {
      const err: any = new Error(message);
      if (typeof status === "number" && status > 0) {
        err.status = status;
      }
      return err;
    };

    /**
     * Inspects magic bytes and leading content of a Blob to verify whether it is
     * genuine PDF/image binary data vs JSON text or an HTML error page.
     */
    const classifyAndValidateBlob = async (
      rawBlob: Blob,
      headerContentType: string,
      hintType?: string | null,
      hintName?: string | null
    ): Promise<{ blob?: Blob; json?: any; error?: string }> => {
      if (!rawBlob || rawBlob.size === 0) {
        return { error: "Received an empty document response from the server." };
      }

      const headerSlice = rawBlob.slice(0, 64);
      const buffer = await headerSlice.arrayBuffer();
      const bytes = new Uint8Array(buffer);

      const isPdfMagic =
        bytes.length >= 5 &&
        bytes[0] === 0x25 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x44 &&
        bytes[3] === 0x46 &&
        bytes[4] === 0x2d;

      const isPngMagic =
        bytes.length >= 4 &&
        bytes[0] === 0x89 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x4e &&
        bytes[3] === 0x47;

      const isJpegMagic =
        bytes.length >= 3 &&
        bytes[0] === 0xff &&
        bytes[1] === 0xd8 &&
        bytes[2] === 0xff;

      const isWebpMagic =
        bytes.length >= 12 &&
        bytes[0] === 0x52 &&
        bytes[1] === 0x49 &&
        bytes[2] === 0x46 &&
        bytes[3] === 0x46 &&
        bytes[8] === 0x57 &&
        bytes[9] === 0x45 &&
        bytes[10] === 0x42 &&
        bytes[11] === 0x50;

      if (isPdfMagic) {
        return { blob: new Blob([rawBlob], { type: "application/pdf" }) };
      }
      if (isPngMagic) {
        return { blob: new Blob([rawBlob], { type: "image/png" }) };
      }
      if (isJpegMagic) {
        return { blob: new Blob([rawBlob], { type: "image/jpeg" }) };
      }
      if (isWebpMagic) {
        return { blob: new Blob([rawBlob], { type: "image/webp" }) };
      }

      const prefixText = new TextDecoder("utf-8", { fatal: false }).decode(bytes).trim();
      if (prefixText.startsWith("{") || prefixText.startsWith("[")) {
        try {
          const fullText = await rawBlob.text();
          return { json: JSON.parse(fullText) };
        } catch {
          return { error: "Server returned malformed JSON instead of a valid document file." };
        }
      }

      if (prefixText.toLowerCase().startsWith("<!doctype") || prefixText.toLowerCase().startsWith("<html")) {
        return { error: "Server returned an HTML page instead of the document file." };
      }

      const cleanHeaderType = headerContentType.split(";")[0].trim().toLowerCase();
      if (cleanHeaderType === "application/pdf" || cleanHeaderType.startsWith("image/")) {
        return { blob: new Blob([rawBlob], { type: cleanHeaderType }) };
      }

      const blobType = (rawBlob.type || "").split(";")[0].trim().toLowerCase();
      if (blobType === "application/pdf" || blobType.startsWith("image/")) {
        return { blob: new Blob([rawBlob], { type: blobType }) };
      }

      const inferred =
        (hintType && (hintType === "application/pdf" || hintType.startsWith("image/")) ? hintType : null) ||
        inferMimeFromName(hintName);

      if (inferred) {
        return { blob: new Blob([rawBlob], { type: inferred }) };
      }

      if (cleanHeaderType === "application/octet-stream" || cleanHeaderType === "binary/octet-stream") {
        return { blob: new Blob([rawBlob], { type: "application/octet-stream" }) };
      }

      return { error: `Unsupported or invalid document response type (${cleanHeaderType || blobType || "unknown"}).` };
    };

    const parseErrorBlobDetail = async (rawBlob: Blob, fallback: string): Promise<string> => {
      try {
        const text = await rawBlob.text();
        if (!text) return fallback;
        try {
          const parsed = JSON.parse(text);
          return String(parsed?.detail || parsed?.message || parsed?.error || fallback);
        } catch {
          return text.trim().slice(0, 300) || fallback;
        }
      } catch {
        return fallback;
      }
    };

    // Resolve documentId and metadata dynamically if caller did not supply documentId
    let targetDocId = documentId && Number(documentId) > 0 ? Number(documentId) : undefined;
    let resolvedHintName = options?.expectedName || undefined;
    let resolvedHintType = options?.expectedType || undefined;

    if (!targetDocId) {
      const listUrl = buildFullUrl(`/expenses/${Number(expenseId)}/documents/`);
      try {
        const listRes = await axios.get(listUrl, {
          headers: {
            ...authHeaders,
            Accept: "application/json",
          },
          validateStatus: () => true,
        });

        if (listRes.status === 401 || listRes.status === 403) {
          const msg =
            listRes.data?.detail ||
            listRes.data?.message ||
            "You are not authorized to view or download documents for this expense.";
          throw createHttpError(`Access denied (HTTP ${listRes.status}): ${msg}`, listRes.status);
        }

        if (listRes.status === 404) {
          throw createHttpError(
            `Document not found (HTTP 404): No documents found for expense #${expenseId}.`,
            404
          );
        }

        if (listRes.status < 200 || listRes.status >= 300) {
          const msg = listRes.data?.detail || listRes.data?.message || `HTTP ${listRes.status}`;
          throw createHttpError(`Failed to locate expense document (HTTP ${listRes.status}): ${msg}`, listRes.status);
        }

        const payload = listRes.data;
        const docs: any[] = Array.isArray(payload)
          ? payload
          : Array.isArray(payload?.documents)
            ? payload.documents
            : Array.isArray(payload?.data)
              ? payload.data
              : payload?.document_id || payload?.id
                ? [payload]
                : [];

        const firstDoc = docs.find((d) => d && (d.document_id || d.id));
        if (!firstDoc) {
          throw createHttpError(`Document not found (HTTP 404): No uploaded document exists for expense #${expenseId}.`, 404);
        }

        targetDocId = Number(firstDoc.document_id || firstDoc.id);
        resolvedHintName = firstDoc.document_name || resolvedHintName;
        resolvedHintType = firstDoc.document_type || resolvedHintType;
      } catch (err: any) {
        if (err?.status) throw err;
        throw createHttpError(err?.message || "Failed to fetch expense document metadata.");
      }
    }

    const encodedMode = encodeURIComponent(mode === "download" ? "download" : "view");
    const fileEndpoint = `/expenses/${Number(expenseId)}/documents/${Number(targetDocId)}/file?mode=${encodedMode}`;
    const fullUrl = buildFullUrl(fileEndpoint);

    let response;
    try {
      response = await axios.get<Blob>(fullUrl, {
        headers: {
          ...authHeaders,
          Accept: "application/pdf, image/*, application/octet-stream, */*",
        },
        responseType: "blob",
        validateStatus: () => true,
      });
    } catch (networkErr: any) {
      throw createHttpError(networkErr?.message || "Network error while fetching expense document.");
    }

    const status = response.status;
    const contentType = readHeader(response.headers, "content-type").toLowerCase();
    const contentDisposition = readHeader(response.headers, "content-disposition");
    const dispositionFilename = extractFilenameFromDisposition(contentDisposition);
    const effectiveFilename = dispositionFilename || resolvedHintName;

    const rawBlob =
      response.data instanceof Blob
        ? response.data
        : new Blob([response.data ?? ""], { type: contentType || "application/octet-stream" });

    if (status === 401 || status === 403) {
      const detail = await parseErrorBlobDetail(
        rawBlob,
        "You are not authorized to access this expense document."
      );
      throw createHttpError(`Access denied (HTTP ${status}): ${detail}`, status);
    }

    if (status === 404) {
      const detail = await parseErrorBlobDetail(
        rawBlob,
        "The requested expense document endpoint or file was not found on the server."
      );
      throw createHttpError(`Document not found (HTTP 404) at ${fileEndpoint}: ${detail}`, 404);
    }

    if (status < 200 || status >= 300) {
      const detail = await parseErrorBlobDetail(
        rawBlob,
        response.statusText || `Request failed with status ${status}`
      );
      throw createHttpError(`Failed to load document (HTTP ${status}): ${detail}`, status);
    }

    const classified = await classifyAndValidateBlob(
      rawBlob,
      contentType,
      resolvedHintType,
      effectiveFilename
    );

    if (classified.json) {
      const jsonErrMsg =
        classified.json?.detail ||
        classified.json?.message ||
        "Server returned JSON metadata instead of binary file data.";
      throw createHttpError(`Invalid document response: ${jsonErrMsg}`, 422);
    }

    if (!classified.blob) {
      throw createHttpError(classified.error || "Server returned an invalid or empty document file.", 422);
    }

    return {
      blob: classified.blob,
      filename: effectiveFilename,
      contentType: classified.blob.type || contentType || "application/octet-stream",
    };
  }

  async downloadExpenseDocument(
    expenseId: number,
    documentId?: number,
    options?: { mode?: ExpenseDocumentFileMode; expectedType?: string | null; expectedName?: string | null; companySlug?: string | null }
  ): Promise<Blob> {
    const result = await this.fetchExpenseDocumentFile(
      expenseId,
      documentId,
      options?.mode ?? "download",
      options
    );
    return result.blob;
  }

  // Interview Management APIs
  async getInterviews(params?: {
    candidate_id?: number;
    vacancy_id?: number;
    panel_member_id?: number;
    status_filter?: string;
    from_date?: string;
    to_date?: string;
  }) {
    const query = new URLSearchParams();
    if (params?.candidate_id)
      query.append("candidate_id", params.candidate_id.toString());
    if (params?.vacancy_id)
      query.append("vacancy_id", params.vacancy_id.toString());
    if (params?.panel_member_id)
      query.append("panel_member_id", params.panel_member_id.toString());
    if (params?.status_filter)
      query.append("status_filter", params.status_filter);
    if (params?.from_date) query.append("from_date", params.from_date);
    if (params?.to_date) query.append("to_date", params.to_date);

    const queryString = query.toString();
    return this.request(`/interviews/${queryString ? `?${queryString}` : ""}`);
  }

  async getCandidateInterviews(candidateId: number, statusFilter?: string) {
    const query = new URLSearchParams();
    if (statusFilter) query.append("status_filter", statusFilter);
    const queryString = query.toString();
    return this.request(
      `/interviews/candidates/${candidateId}/interviews${queryString ? `?${queryString}` : ""}`,
    );
  }

  async getVacancyInterviews(vacancyId: number, statusFilter?: string) {
    const query = new URLSearchParams();
    if (statusFilter) query.append("status_filter", statusFilter);
    const queryString = query.toString();
    return this.request(
      `/interviews/vacancies/${vacancyId}/interviews${queryString ? `?${queryString}` : ""}`,
    );
  }

  async getInterview(interviewId: number) {
    return this.request(`/interviews/${interviewId}`);
  }

  async createInterview(interviewData: any) {
    return this.request("/interviews/", {
      method: "POST",
      body: JSON.stringify(interviewData),
    });
  }

  async updateInterview(interviewId: number, interviewData: any) {
    return this.request(`/interviews/${interviewId}`, {
      method: "PUT",
      body: JSON.stringify({
        interview_id: interviewId,
        ...interviewData,
      }),
    });
  }

  async deleteInterview(interviewId: number) {
    return this.request(`/interviews/${interviewId}`, {
      method: "DELETE",
      body: JSON.stringify({ interview_id: interviewId }),
    });
  }

  async updateInterviewStatus(interviewId: number, status: string) {
    return this.request(`/interviews/${interviewId}/status`, {
      method: "PUT",
      body: JSON.stringify({
        interview_id: interviewId,
        status: status,
      }),
    });
  }

  // Interview Feedback APIs
  async getInterviewFeedback(interviewId: number) {
    return this.request(`/interviews/${interviewId}/feedback`);
  }

  async getSingleInterviewFeedback(interviewId: number, feedbackId: number) {
    return this.request(`/interviews/${interviewId}/feedback/${feedbackId}`);
  }

  async createInterviewFeedback(interviewId: number, feedbackData: any) {
    return this.request(`/interviews/${interviewId}/feedback`, {
      method: "POST",
      body: JSON.stringify({
        interview_id: interviewId,
        ...feedbackData,
      }),
    });
  }

  async updateInterviewFeedback(
    interviewId: number,
    feedbackId: number,
    feedbackData: any,
  ) {
    return this.request(`/interviews/${interviewId}/feedback/${feedbackId}`, {
      method: "PUT",
      body: JSON.stringify({
        interview_id: interviewId,
        feedback_id: feedbackId,
        ...feedbackData,
      }),
    });
  }

  async deleteInterviewFeedback(interviewId: number, feedbackId: number) {
    return this.request(`/interviews/${interviewId}/feedback/${feedbackId}`, {
      method: "DELETE",
      body: JSON.stringify({
        interview_id: interviewId,
        feedback_id: feedbackId,
      }),
    });
  }

  // Shift Management APIs
  async getShifts(department?: string) {
    const params = new URLSearchParams();
    if (department) params.append("department", department);
    const query = params.toString();
    return this.request(`/shift${query ? `?${query}` : ""}`);
  }

  async getShift(shiftId: number) {
    return this.request(`/shift/${shiftId}`);
  }

  async createShift(shiftData: any) {
    return this.request("/shift", {
      method: "POST",
      body: JSON.stringify(shiftData),
    });
  }

  async updateShift(shiftId: number, shiftData: any) {
    return this.request(`/shift/${shiftId}`, {
      method: "PUT",
      body: JSON.stringify(shiftData),
    });
  }

  async deleteShift(shiftId: number) {
    return this.request(`/shift/${shiftId}`, {
      method: "DELETE",
    });
  }

  async assignShift(assignmentData: any) {
    return this.request("/shift/assignment", {
      method: "POST",
      body: JSON.stringify(assignmentData),
    });
  }

  async bulkAssignShift(assignmentData: any) {
    return this.request("/shift/assignment/bulk", {
      method: "POST",
      body: JSON.stringify(assignmentData),
    });
  }

  async getDepartmentSchedule(scheduleDate: string, department?: string) {
    const params = new URLSearchParams();
    params.append("schedule_date", scheduleDate);
    if (department) params.append("department", department);
    return this.request(`/shift/schedule/department?${params.toString()}`);
  }

  async getMyShiftSchedule(startDate?: string, endDate?: string) {
    const params = new URLSearchParams();
    if (startDate) params.append("start_date", startDate);
    if (endDate) params.append("end_date", endDate);
    const query = params.toString();

    return this.request(`/shift/schedule/my${query ? `?${query}` : ""}`);
  }

  async updateShiftAssignment(assignmentId: number, assignmentData: any) {
    return this.request(`/shift/assignment/${assignmentId}`, {
      method: "PUT",
      body: JSON.stringify(assignmentData),
    });
  }

  async deleteShiftAssignment(assignmentId: number) {
    return this.request(`/shift/assignment/${assignmentId}`, {
      method: "DELETE",
    });
  }

  async getDepartmentScheduleWeek(startDate: string, endDate?: string, department?: string) {
    const params = new URLSearchParams({ start_date: startDate });
    if (endDate) {
      params.append("end_date", endDate);
    }
    if (department) {
      params.append("department", department);
    }
    return this.request(`/shift/schedule/department/week?${params.toString()}`);
  }

  async markShiftNotificationAsRead(notificationId: number) {
    return this.request(`/shift/notifications/${notificationId}/read`, {
      method: "PUT",
    });
  }

  // Reports API
  async getEmployeePerformance(params: {
    month: number;
    year: number;
    department?: string;
    employeeId?: string;
  }) {
    const query = new URLSearchParams({
      month: params.month.toString(),
      year: params.year.toString(),
      ...(params.department &&
        params.department !== "all" && { department: params.department }),
      ...(params.employeeId && { employee_id: params.employeeId }),
    });

    return this.request(`/reports/employee-performance?${query}`);
  }

  async getDepartmentMetrics(params: { month: number; year: number }) {
    const query = new URLSearchParams({
      month: params.month.toString(),
      year: params.year.toString(),
    });

    return this.request(`/reports/department-metrics?${query}`);
  }

  async getExecutiveSummary(params: { month: number; year: number }) {
    const query = new URLSearchParams({
      month: params.month.toString(),
      year: params.year.toString(),
    });

    return this.request(`/reports/executive-summary?${query}`);
  }

  async getReportDepartments() {
    return this.request("/reports/departments");
  }

  async exportPerformanceReport(params: {
    format: "pdf" | "csv";
    start_date: string;
    end_date: string;
    employee_id?: string;
    department?: string;
  }) {
    const query = new URLSearchParams({
      format: params.format,
      start_date: params.start_date,
      end_date: params.end_date,
      ...(params.employee_id && { employee_id: params.employee_id }),
      ...(params.department &&
        params.department !== "all" && { department: params.department }),
    });

    return this.download(`/reports/export?${query.toString()}`);
  }

  async updateBulkEmployeeStatus(userIds: number[], isActive: boolean) {
    return this.request("/employees/status", {
      method: "PUT",
      body: JSON.stringify({
        user_ids: userIds,
        is_active: isActive,
      }),
    });
  }

  async exportLeaveReport(params: {
    format: "pdf" | "csv";
    start_date?: string;
    end_date?: string;
    department?: string;
  }) {
    const query = new URLSearchParams({
      format: params.format,
      ...(params.start_date && { start_date: params.start_date }),
      ...(params.end_date && { end_date: params.end_date }),
      ...(params.department &&
        params.department !== "all" && { department: params.department }),
    });

    return this.download(`/reports/leave?${query.toString()}`);
  }

  async exportTaskManagementReport(params: {
    department?: string;
    period_type?: string;
    month?: number;
    quarter?: number;
    year?: number;
    start_date?: string;
    end_date?: string;
    status?: string;
  }): Promise<Blob> {
    const query = new URLSearchParams();
    if (params.department && params.department !== "all")
      query.append("department", params.department);
    if (params.period_type) query.append("period_type", params.period_type);
    if (params.month) query.append("month", params.month.toString());
    if (params.quarter) query.append("quarter", params.quarter.toString());
    if (params.year) query.append("year", params.year.toString());
    if (params.start_date) query.append("start_date", params.start_date);
    if (params.end_date) query.append("end_date", params.end_date);
    if (params.status) query.append("status", params.status);

    return this.download(`/reports/task-management?${query.toString()}`);
  }

  private validateTaskCommentUploadFiles(files: File[]): void {
    const allowedExtensions = [".jpg", ".jpeg", ".png", ".webp"];
    const allowedMimeTypes = ["image/jpeg", "image/jpg", "image/png", "image/webp"];
    const maxBytes = 5 * 1024 * 1024;

    for (const file of files) {
      const lowerName = (file.name || "").toLowerCase();
      const mime = (file.type || "").toLowerCase();
      const hasAllowedExt = allowedExtensions.some((ext) => lowerName.endsWith(ext));
      const hasAllowedMime = !mime || allowedMimeTypes.includes(mime);

      if (!hasAllowedExt || !hasAllowedMime) {
        throw new Error(`"${file.name}" is not a supported format (allowed: JPG, JPEG, PNG, WEBP).`);
      }
      if (file.size <= 0) {
        throw new Error(`"${file.name}" is empty and cannot be uploaded.`);
      }
      if (file.size > maxBytes) {
        throw new Error(`"${file.name}" exceeds the 5 MB per-image limit.`);
      }
    }
  }

  // Task Comments
  async getTaskComments(taskId: number, signal?: AbortSignal): Promise<TaskCommentOut[]> {
    this.requireCompanySlug();
    if (!Number.isInteger(taskId) || taskId <= 0) {
      return [];
    }
    const response = await this.request(`/tasks/${taskId}/comments`, {
      signal,
    });
    if (Array.isArray(response)) {
      return response as TaskCommentOut[];
    }
    if (response && typeof response === "object") {
      const payload = response as { comments?: unknown; data?: unknown };
      if (Array.isArray(payload.comments)) return payload.comments as TaskCommentOut[];
      if (Array.isArray(payload.data)) return payload.data as TaskCommentOut[];
    }
    return [];
  }

  async addTaskComment(
    taskId: number,
    comment?: string,
    fileOrFiles?: File | File[],
  ): Promise<TaskCommentOut[]> {
    this.requireCompanySlug();
    const formData = new FormData();
    const hasComment = typeof comment === "string" && comment.trim().length > 0;
    const filesList = Array.isArray(fileOrFiles)
      ? fileOrFiles.filter((f): f is File => f instanceof File)
      : fileOrFiles instanceof File
        ? [fileOrFiles]
        : [];

    if (!hasComment && filesList.length === 0) {
      throw new Error("Please enter a comment or attach at least one image.");
    }

    if (filesList.length > 0) {
      this.validateTaskCommentUploadFiles(filesList);
    }

    if (hasComment) {
      formData.append("comment", comment.trim());
    }

    if (Array.isArray(fileOrFiles)) {
      filesList.forEach((f) => {
        formData.append("files", f);
      });
    } else if (fileOrFiles instanceof File) {
      formData.append("file", fileOrFiles);
    }

    const response = await this.request(`/tasks/${taskId}/comments`, {
      method: "POST",
      body: formData,
    });

    if (Array.isArray(response)) {
      return response as TaskCommentOut[];
    }
    if (response && typeof response === "object") {
      return [response as TaskCommentOut];
    }
    return [];
  }

  async updateTaskComment(
    taskId: number,
    commentId: number,
    comment?: string | null,
    file?: File | null,
  ): Promise<TaskCommentOut> {
    this.requireCompanySlug();
    const formData = new FormData();
    const hasComment = typeof comment === "string" && comment.trim().length > 0;
    const hasFile = file instanceof File;

    if (!hasComment && !hasFile) {
      throw new Error("Please enter comment text or select a replacement image.");
    }

    if (hasFile) {
      this.validateTaskCommentUploadFiles([file]);
    }

    if (hasComment) {
      formData.append("comment", comment.trim());
    }
    if (hasFile) {
      formData.append("file", file);
    }

    return (await this.request(`/tasks/${taskId}/comments/${commentId}`, {
      method: "PUT",
      body: formData,
    })) as TaskCommentOut;
  }

  async deleteTaskComment(taskId: number, commentId: number): Promise<void> {
    this.requireCompanySlug();
    await this.request(`/tasks/${taskId}/comments/${commentId}`, {
      method: "DELETE",
    });
  }

  async getTaskCommentFile(
    taskId: number,
    commentId: number,
    signal?: AbortSignal,
  ): Promise<Blob> {
    this.requireCompanySlug();
    return this.download(`/tasks/${taskId}/comments/${commentId}/file`, {
      signal,
    });
  }

  private normalizeTaskAttachmentsResponse(rawResponse: unknown): TaskAttachmentOut[] {
    let rawList: unknown[] = [];
    if (Array.isArray(rawResponse)) {
      rawList = rawResponse;
    } else if (rawResponse && typeof rawResponse === "object") {
      const payload = rawResponse as {
        attachments?: unknown;
        data?: unknown;
        items?: unknown;
      };
      if (Array.isArray(payload.attachments)) rawList = payload.attachments;
      else if (Array.isArray(payload.data)) rawList = payload.data;
      else if (Array.isArray(payload.items)) rawList = payload.items;
    }

    return rawList.reduce<TaskAttachmentOut[]>((acc, item) => {
      if (!item || typeof item !== "object") return acc;
      const obj = item as Record<string, unknown>;
      const rawId = obj.id ?? obj.attachment_id;
      const numericId = typeof rawId === "number" ? rawId : Number(rawId);
      if (!Number.isInteger(numericId) || numericId <= 0) {
        return acc;
      }

      const rawTaskId = obj.task_id;
      const numericTaskId =
        typeof rawTaskId === "number"
          ? rawTaskId
          : rawTaskId !== undefined && rawTaskId !== null
            ? Number(rawTaskId)
            : undefined;

      const rawFileName =
        typeof obj.file_name === "string" && obj.file_name.trim()
          ? obj.file_name.trim()
          : typeof obj.name === "string" && obj.name.trim()
            ? obj.name.trim()
            : `attachment-${numericId}`;

      const rawFileUrl =
        typeof obj.file_url === "string" && obj.file_url.trim()
          ? obj.file_url.trim()
          : typeof obj.url === "string" && obj.url.trim()
            ? obj.url.trim()
            : null;

      const rawSize = obj.file_size ?? obj.size;
      const parsedSize =
        typeof rawSize === "number" && Number.isFinite(rawSize)
          ? rawSize
          : null;

      acc.push({
        id: numericId,
        task_id:
          numericTaskId !== undefined && Number.isInteger(numericTaskId) && numericTaskId > 0
            ? numericTaskId
            : undefined,
        file_name: rawFileName,
        file_type:
          typeof obj.file_type === "string"
            ? obj.file_type
            : typeof obj.mime_type === "string"
              ? obj.mime_type
              : null,
        file_size: parsedSize,
        file_url: rawFileUrl,
        created_at: typeof obj.created_at === "string" ? obj.created_at : null,
        uploaded_at:
          typeof obj.uploaded_at === "string"
            ? obj.uploaded_at
            : typeof obj.created_at === "string"
              ? obj.created_at
              : null,
        uploaded_by:
          typeof obj.uploaded_by === "number" || typeof obj.uploaded_by === "string"
            ? obj.uploaded_by
            : null,
        uploaded_by_name:
          typeof obj.uploaded_by_name === "string"
            ? obj.uploaded_by_name
            : typeof obj.user_name === "string"
              ? obj.user_name
              : null,
        user_id:
          typeof obj.user_id === "number" || typeof obj.user_id === "string"
            ? obj.user_id
            : null,
        user_name: typeof obj.user_name === "string" ? obj.user_name : null,
      });
      return acc;
    }, []);
  }

  private validateDedicatedAttachmentFiles(files: File[]): void {
    if (files.length > MAX_TASK_ATTACHMENTS_PER_REQUEST) {
      throw new Error(
        `Maximum ${MAX_TASK_ATTACHMENTS_PER_REQUEST} files can be uploaded per request.`,
      );
    }
    this.validateTaskCommentUploadFiles(files);
  }

  // Dedicated Task Attachments APIs
  async uploadTaskAttachments(taskId: number, files: File[]): Promise<TaskAttachmentOut[]> {
    this.requireCompanySlug();
    if (!Number.isInteger(taskId) || taskId <= 0) {
      throw new Error("Valid task ID is required to upload task attachments.");
    }
    const validFiles = files.filter((f): f is File => f instanceof File);
    if (validFiles.length === 0) {
      throw new Error("Please select at least one valid attachment file.");
    }
    this.validateDedicatedAttachmentFiles(validFiles);

    const formData = new FormData();
    validFiles.forEach((file) => {
      formData.append("files", file);
    });

    const response = await this.request(`/tasks/${taskId}/attachments`, {
      method: "POST",
      body: formData,
    });
    return this.normalizeTaskAttachmentsResponse(response);
  }

  async getTaskAttachments(
    taskId: number,
    signal?: AbortSignal,
  ): Promise<TaskAttachmentOut[]> {
    this.requireCompanySlug();
    if (!Number.isInteger(taskId) || taskId <= 0) {
      return [];
    }
    const response = await this.request(`/tasks/${taskId}/attachments`, {
      signal,
    });
    return this.normalizeTaskAttachmentsResponse(response);
  }

  async updateTaskAttachments(
    taskId: number,
    keepAttachmentIds: number[],
    newFiles: File[] = [],
  ): Promise<TaskAttachmentOut[]> {
    this.requireCompanySlug();
    if (!Number.isInteger(taskId) || taskId <= 0) {
      throw new Error("Valid task ID is required to update task attachments.");
    }

    const sanitizedKeepIds = Array.from(
      new Set(
        keepAttachmentIds.map((id) => {
          if (typeof id !== "number" || !Number.isInteger(id) || id <= 0) {
            throw new Error("Invalid attachment ID in keep_attachment_ids.");
          }
          return id;
        }),
      ),
    );

    const validNewFiles = newFiles.filter((f): f is File => f instanceof File);
    if (validNewFiles.length > 0) {
      this.validateDedicatedAttachmentFiles(validNewFiles);
    }

    const formData = new FormData();
    // Always append keep_attachment_ids (empty string "" intentionally clears all existing attachments)
    formData.append("keep_attachment_ids", sanitizedKeepIds.join(","));
    validNewFiles.forEach((file) => {
      formData.append("files", file);
    });

    const response = await this.request(`/tasks/${taskId}/attachments`, {
      method: "PUT",
      body: formData,
    });
    return this.normalizeTaskAttachmentsResponse(response);
  }

  async getTaskAttachmentFile(
    taskId: number,
    attachmentId: number,
    fileUrl?: string | null,
    signal?: AbortSignal,
  ): Promise<Blob> {
    const companySlug = this.requireCompanySlug();
    if (!Number.isInteger(taskId) || taskId <= 0) {
      throw new Error("Valid task ID is required to access task attachment.");
    }
    if (!Number.isInteger(attachmentId) || attachmentId <= 0) {
      throw new Error("Valid attachment ID is required to access task attachment.");
    }

    const canonicalEndpoint = `/tasks/${taskId}/attachments/${attachmentId}/file`;
    const trimmedUrl = (fileUrl || "").trim();

    if (trimmedUrl) {
      const resolvedUrl = this.resolveFileUrl(trimmedUrl);
      if (this.isTrustedBackendUrl(trimmedUrl, resolvedUrl)) {
        try {
          const originBase =
            typeof window !== "undefined" ? window.location.origin : "http://localhost";
          const parsedResolved = new URL(resolvedUrl, originBase);
          const expectedSuffix = `/tasks/${taskId}/attachments/${attachmentId}/file`;
          const expectedTenantPath = `/${companySlug}${expectedSuffix}`;
          if (
            parsedResolved.pathname.endsWith(expectedTenantPath) ||
            parsedResolved.pathname.endsWith(expectedSuffix)
          ) {
            const normalizedBasePath = new URL(
              this.baseURL.replace(/\/+$/, "") || "/",
              originBase,
            ).pathname.replace(/\/+$/, "");
            let relativeEndpoint = parsedResolved.pathname;
            if (normalizedBasePath && relativeEndpoint.startsWith(normalizedBasePath)) {
              relativeEndpoint = relativeEndpoint.slice(normalizedBasePath.length) || "/";
            }
            if (!relativeEndpoint.startsWith("/")) {
              relativeEndpoint = `/${relativeEndpoint}`;
            }
            return this.download(`${relativeEndpoint}${parsedResolved.search}`, { signal });
          }
        } catch {
          // Fallback safely to canonical endpoint
        }
      }
    }

    return this.download(canonicalEndpoint, { signal });
  }

  async deleteTaskAttachment(taskId: number, attachmentId: number): Promise<void> {
    this.requireCompanySlug();
    if (!Number.isInteger(taskId) || taskId <= 0) {
      throw new Error("Valid task ID is required to delete task attachment.");
    }
    if (!Number.isInteger(attachmentId) || attachmentId <= 0) {
      throw new Error("Valid attachment ID is required to delete task attachment.");
    }
    await this.request(`/tasks/${taskId}/attachments/${attachmentId}`, {
      method: "DELETE",
    });
  }

  /**
   * Resolves a backend-returned file path (e.g. `/uploads/...`, `uploads/...`, or `https://...`)
   * without double-prefixing `/api` or `/{company_slug}`.
   */
  resolveFileUrl(rawUrl: string): string {
    const trimmed = (rawUrl || "").trim();
    if (!trimmed) return "";
    if (/^(https?:|blob:|data:)/i.test(trimmed) || trimmed.startsWith("//")) {
      return trimmed;
    }
    const base = this.baseURL.replace(/\/+$/, "");
    let normalizedPath = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
    const companySlug = this.getValidCompanySlug();
    if (
      companySlug &&
      normalizedPath.startsWith("/tasks/") &&
      !normalizedPath.startsWith(`/${companySlug}/`)
    ) {
      normalizedPath = `/${companySlug}${normalizedPath}`;
    }
    if (base.endsWith("/api") && (normalizedPath === "/api" || normalizedPath.startsWith("/api/"))) {
      return normalizedPath;
    }
    return `${base}${normalizedPath}`;
  }

  private isTrustedBackendUrl(rawUrl: string, resolvedUrl: string): boolean {
    const trimmed = rawUrl.trim();
    if (!trimmed || trimmed.startsWith("//") || /^(blob:|data:)/i.test(trimmed)) {
      return false;
    }
    try {
      const originBase = typeof window !== "undefined" ? window.location.origin : "http://localhost";
      const parsedResolved = new URL(resolvedUrl, originBase);
      if (parsedResolved.protocol !== "http:" && parsedResolved.protocol !== "https:") {
        return false;
      }
      const normalizedBase = this.baseURL.replace(/\/+$/, "");
      const parsedBase = new URL(normalizedBase || "/", originBase);
      if (parsedResolved.origin !== parsedBase.origin) {
        return false;
      }
      if (normalizedBase.startsWith("/")) {
        return (
          parsedResolved.pathname === normalizedBase ||
          parsedResolved.pathname.startsWith(`${normalizedBase}/`)
        );
      }
      const basePath = parsedBase.pathname.replace(/\/+$/, "");
      if (basePath && basePath !== "/") {
        return (
          parsedResolved.pathname === basePath ||
          parsedResolved.pathname.startsWith(`${basePath}/`)
        );
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Fetches a persisted task attachment binary via the backend/storage URL,
   * attaching auth & tenant headers only for verified Staffly backend URLs and rejecting
   * missing/unauthorized/HTML/JSON error payloads cleanly.
   */
  async fetchTaskAttachmentBlob(rawUrl: string, signal?: AbortSignal): Promise<Blob> {
    const resolvedUrl = this.resolveFileUrl(rawUrl);
    if (!resolvedUrl || resolvedUrl.startsWith("blob:")) {
      throw new Error("This attachment has no persisted server URL. Please ask the task creator to re-upload the image.");
    }

    const isInternalBackend = this.isTrustedBackendUrl(rawUrl, resolvedUrl);
    const headers: Record<string, string> = isInternalBackend ? this.getAuthHeader() : {};
    const response = await fetch(resolvedUrl, { headers, signal });

    if (response.status === 401 || response.status === 403) {
      throw new Error("You are not authorized to access this task attachment.");
    }
    if (response.status === 404) {
      throw new Error("Attachment file is no longer available on the server. Ask the task creator to re-upload it.");
    }
    if (!response.ok) {
      throw new Error(`Failed to load attachment (HTTP ${response.status}).`);
    }

    const contentType = (response.headers.get("content-type") || "").toLowerCase();
    if (contentType.includes("application/json") || contentType.includes("text/html")) {
      throw new Error("Server returned an unexpected response instead of an image file.");
    }

    const blob = await response.blob();
    if (!blob || blob.size === 0) {
      throw new Error("Attachment file is empty.");
    }
    return blob;
  }

  // Work From Home (WFH) APIs
  async submitWFHRequest(wfhData: {
    start_date: string;
    end_date: string;
    wfh_type: "Full Day" | "Half Day";
    reason: string;
  }) {
    return this.request("/wfh/request", {
      method: "POST",
      body: JSON.stringify(wfhData),
    });
  }

  async getWFHRequests(period?: string) {
    // Fetch all WFH requests for admin/hr/manager approval
    // This endpoint returns all WFH requests that need approval
    try {
      const response = await this.request("/wfh/requests");
      return Array.isArray(response)
        ? response
        : response?.data || response?.requests || [];
    } catch (error: any) {
      // If the endpoint returns 500 or is not available, silently return empty array
      // The backend may not have this endpoint fully implemented yet
      if (import.meta.env.DEV) {
        console.warn(
          "WFH Requests endpoint not available:",
          error?.message || error,
        );
      }
      return [];
    }
  }

  async getAllWFHRequests() {
    // Fetch all WFH requests for admin/hr/manager approval
    // This is an alias for getWFHRequests with better naming
    return this.getWFHRequests();
  }

  async getMyWFHRequests() {
    return this.request("/wfh/my-requests");
  }

  async getWFHRequestById(wfhId: number) {
    return this.request(`/wfh/request/${wfhId}`);
  }

  async updateWFHRequest(
    wfhId: number,
    wfhData: Partial<{
      start_date: string;
      end_date: string;
      wfh_type: "Full Day" | "Half Day";
      reason: string;
    }>,
  ) {
    return this.request(`/wfh/my-requests/${wfhId}`, {
      method: "PUT",
      body: JSON.stringify(wfhData),
    });
  }

  async deleteWFHRequest(wfhId: number) {
    return this.request(`/wfh/my-requests/${wfhId}`, {
      method: "DELETE",
    });
  }

  async getWFHApprovals() {
    return this.request("/wfh/requests");
  }

  async approveWFHRequest(
    wfhId: number,
    approved: boolean,
    rejectionReason?: string,
  ) {
    return this.request(`/wfh/requests/${wfhId}/approve`, {
      method: "PUT",
      body: JSON.stringify({
        approved,
        ...(rejectionReason && { rejection_reason: rejectionReason }),
      }),
    });
  }

  // Attendance APIs
  async getAttendanceRecords(params?: {
    date?: string;
    department?: string;
    manager_id?: string | number;
    team_lead_id?: string | number;
    employee_id?: string | number;
  }) {
    const queryParams = new URLSearchParams();
    if (params?.date) queryParams.append("date", params.date);
    if (params?.department) queryParams.append("department", params.department);
    if (params?.manager_id)
      queryParams.append("manager_id", String(params.manager_id));
    if (params?.team_lead_id)
      queryParams.append("team_lead_id", String(params.team_lead_id));
    if (params?.employee_id)
      queryParams.append("employee_id", String(params.employee_id));
    const queryString = queryParams.toString()
      ? `?${queryParams.toString()}`
      : "";
    return this.request(`/attendance/all${queryString}`);
  }

  async getMyAttendance(userId: string | number) {
    return this.request(`/attendance/my-attendance/${userId}`);
  }

  async getWorkingHours(attendanceId: number) {
    return this.request(`/attendance/working-hours/${attendanceId}`);
  }

  async getWorkingHoursSummary(params: {
    user_id: number;
    period?: "week" | "current_month" | "last_month" | "last_3_months" | "custom";
    start_date?: string; // yyyy-MM-dd, required when period = "custom"
    end_date?: string;   // yyyy-MM-dd, required when period = "custom"
  }): Promise<WorkingHoursSummaryResponse> {
    const query = new URLSearchParams();
    query.append("user_id", String(params.user_id));
    if (params.period) query.append("period", params.period);
    if (params.start_date) query.append("start_date", params.start_date);
    if (params.end_date) query.append("end_date", params.end_date);
    return this.request(`/attendance/working-hours/summary?${query.toString()}`);
  }

  async getAttendanceStatus() {
    return this.request("/attendance/status");
  }

  async getTodayAttendance() {
    return this.request("/attendance/today");
  }

  async getAttendanceSummary() {
    return this.request("/attendance/summary");
  }

  private async assertAttendanceDateAllowed(): Promise<void> {
    const now = new Date();
    if (isISTWeekend(now)) {
      throw new Error(WEEKEND_RESTRICTION_MESSAGE);
    }

    let holidays: HolidayLike[] = [];
    try {
      holidays = await this.getHolidays();
    } catch {
      holidays = [];
    }

    const restriction = getAttendanceRestrictionStatus(
      Array.isArray(holidays) ? holidays : [],
      now,
    );
    if (restriction.isRestricted) {
      throw new Error(restriction.message);
    }
  }

  async checkIn(data: any) {
    await this.assertAttendanceDateAllowed();
    if (data instanceof FormData) {
      return this.request("/attendance/check-in", {
        method: "POST",
        body: data,
      });
    }
    return this.request("/attendance/check-in/json", {
      method: "POST",
      body: JSON.stringify(data || {}),
    });
  }

  async checkOut(data: any) {
    await this.assertAttendanceDateAllowed();
    if (data instanceof FormData) {
      return this.request("/attendance/check-out", {
        method: "POST",
        body: data,
      });
    }
    return this.request("/attendance/check-out/json", {
      method: "POST",
      body: JSON.stringify(data || {}),
    });
  }

  async getCurrentOnlineStatus() {
    return this.request("/attendance/current-online-status");
  }

  async getOnlineStatusHistory(attendanceId: number) {
    return this.request(`/attendance/online-status/${attendanceId}`);
  }

  async recordAttendanceLogin(userId: number, timestamp: string) {
    return this.request("/attendance/login-resume", {
      method: "POST",
      body: JSON.stringify({ user_id: userId, login_timestamp: timestamp }),
    });
  }

  async recordAttendanceLogout(userId: number, timestamp: string) {
    return this.request("/attendance/logout", {
      method: "POST",
      body: JSON.stringify({ user_id: userId, logout_timestamp: timestamp }),
    });
  }

  async updateOnlineStatus(isOnline: boolean, attendanceId?: number, reason?: string | null) {
    const body: any = { is_online: isOnline };
    if (attendanceId) body.attendance_id = attendanceId;
    if (reason) body.reason = reason;

    return this.request("/attendance/online-status", {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  async getUserOnlineStatus(userId: string | number) {
    return this.request(`/attendance/user-online-status/${userId}`);
  }

  // Export attendance as CSV
  async exportAttendanceCSV(params: {
    employee_id?: string;
    department?: string;
    start_date?: string;
    end_date?: string;
  }): Promise<Blob> {
    const queryParams = new URLSearchParams();
    if (params.employee_id)
      queryParams.append("employee_id", params.employee_id);
    if (params.department) queryParams.append("department", params.department);
    if (params.start_date) queryParams.append("start_date", params.start_date);
    if (params.end_date) queryParams.append("end_date", params.end_date);

    return this.download(`/attendance/download/csv?${queryParams.toString()}`);
  }

  // Export attendance as PDF
  async exportAttendancePDF(params: {
    employee_id?: string;
    department?: string;
    start_date?: string;
    end_date?: string;
  }): Promise<Blob> {
    const queryParams = new URLSearchParams();
    if (params.employee_id)
      queryParams.append("employee_id", params.employee_id);
    if (params.department) queryParams.append("department", params.department);
    if (params.start_date) queryParams.append("start_date", params.start_date);
    if (params.end_date) queryParams.append("end_date", params.end_date);

    return this.download(`/attendance/download/pdf?${queryParams.toString()}`);
  }

  // Export Monthly Attendance Grid as PDF
  async exportMonthlyGridPDF(params: {
    month: string;
    year: string;
    department?: string;
    employee_id?: string;
  }): Promise<Blob> {
    const queryParams = new URLSearchParams();
    queryParams.append("month", params.month);
    queryParams.append("year", params.year);
    if (params.department && params.department !== "all") {
      queryParams.append("department", params.department);
    }
    if (params.employee_id) {
      queryParams.append("employee_id", params.employee_id);
    }

    return this.download(
      `/attendance/report/monthly-grid/download/pdf?${queryParams.toString()}`,
    );
  }

  // Export Monthly Attendance Grid as CSV
  async exportMonthlyGridCSV(params: {
    month: string;
    year: string;
    department?: string;
    employee_id?: string;
  }): Promise<Blob> {
    const queryParams = new URLSearchParams();
    queryParams.append("month", params.month);
    queryParams.append("year", params.year);
    if (params.department && params.department !== "all") {
      queryParams.append("department", params.department);
    }
    if (params.employee_id) {
      queryParams.append("employee_id", params.employee_id);
    }

    return this.download(
      `/attendance/report/monthly-grid/download/csv?${queryParams.toString()}`,
    );
  }

  // Export Monthly Attendance Detailed Grid as PDF (New Endpoint)
  async downloadMonthlyDetailedAttendanceGridPDF(params: {
    month: string;
    year: string;
    department?: string;
    employee_id?: string;
  }): Promise<Blob> {
    const queryParams = new URLSearchParams();
    queryParams.append("month", params.month);
    queryParams.append("year", params.year);
    if (params.department && params.department !== "all") {
      queryParams.append("department", params.department);
    }
    if (params.employee_id) {
      queryParams.append("employee_id", params.employee_id);
    }

    return this.download(
      `/attendance/report/monthly-detailed-grid/download/pdf?${queryParams.toString()}`,
    );
  }

  // Export Monthly Attendance Detailed Grid as CSV
  async exportMonthlyGridDetailedCSV(params: {
    month: string;
    year: string;
    department?: string;
    employee_id?: string;
  }): Promise<Blob> {
    const queryParams = new URLSearchParams();
    queryParams.append("month", params.month);
    queryParams.append("year", params.year);
    if (params.department && params.department !== "all") {
      queryParams.append("department", params.department);
    }
    if (params.employee_id) {
      queryParams.append("employee_id", params.employee_id);
    }

    return this.download(
      `/attendance/report/monthly-grid-detailed/download/csv?${queryParams.toString()}`,
    );
  }

  // Office timings
  async getOfficeTimings() {
    return this.request("/attendance/office-hours");
  }

  async getEffectiveOfficeTiming(department?: string) {
    const params = new URLSearchParams();
    if (department) params.append("department", department);
    const query = params.toString();
    return this.request(`/attendance/office-hours/effective${query ? `?${query}` : ""}`);
  }

  async createOfficeTiming(data: any) {
    return this.request("/attendance/office-hours", {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  async updateOfficeTiming(data: any) {
    return this.request("/attendance/office-hours", {
      method: "PUT",
      body: JSON.stringify(data),
    });
  }

  async deleteOfficeTiming(timingId: number) {
    return this.request(`/attendance/office-hours/${timingId}`, {
      method: "DELETE",
    });
  }

  // Holiday Management APIs
  async getHolidays(params?: {
    start_date?: string;
    end_date?: string;
  }): Promise<
    Array<{
      id: number;
      date: string;
      name: string;
      description?: string;
      is_recurring?: boolean;
      created_at: string;
      updated_at?: string;
    }>
  > {
    const queryParams = new URLSearchParams();
    if (params?.start_date) {
      queryParams.append("start_date", params.start_date);
    }
    if (params?.end_date) {
      queryParams.append("end_date", params.end_date);
    }
    const queryString = queryParams.toString();
    return this.request(
      `/calendar/holidays${queryString ? `?${queryString}` : ""}`,
    );
  }

  async createHoliday(data: {
    date: string;
    name: string;
    description?: string;
    is_recurring?: boolean;
  }): Promise<{
    id: number;
    date: string;
    name: string;
    description?: string;
    is_recurring?: boolean;
    created_at: string;
    updated_at?: string;
  }> {
    // Ensure is_recurring is always sent (default to false if not provided)
    const requestData = {
      date: data.date,
      name: data.name,
      description: data.description || "",
      is_recurring: data.is_recurring ?? false,
    };

    return this.request("/calendar/holidays", {
      method: "POST",
      body: JSON.stringify(requestData),
      headers: {
        "Content-Type": "application/json",
      },
    });
  }

  async updateHoliday(
    id: number,
    data: {
      date?: string;
      name?: string;
      description?: string;
      is_recurring?: boolean;
    },
  ): Promise<{
    id: number;
    date: string;
    name: string;
    description?: string;
    is_recurring?: boolean;
    created_at: string;
    updated_at?: string;
  }> {
    return this.request(`/calendar/holidays/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
      headers: {
        "Content-Type": "application/json",
      },
    });
  }

  async deleteHoliday(id: number): Promise<void> {
    await this.request(`/calendar/holidays/${id}`, {
      method: "DELETE",
    });
  }

  // Weekoff Management APIs
  async getWeekoffs(): Promise<
    Array<{
      id: number;
      department: string;
      days: string[];
      is_active: boolean;
      created_at: string;
    }>
  > {
    return this.request("/calendar/weekoffs");
  }

  async createWeekoff(data: { department: string; days: string[] }): Promise<{
    id: number;
    department: string;
    days: string[];
    is_active: boolean;
    created_at: string;
  }> {
    return this.request("/calendar/weekoffs", {
      method: "POST",
      body: JSON.stringify(data),
      headers: {
        "Content-Type": "application/json",
      },
    });
  }

  async deleteWeekoff(ruleId: number): Promise<void> {
    await this.request(`/calendar/weekoffs/${ruleId}`, {
      method: "DELETE",
    });
  }

  // Salary Management APIs
  // 1. List all employee salaries
  async getAllEmployeeSalaries(params?: {
    departments?: string | null;
    skip?: number;
    limit?: number;
  }): Promise<any[]> {
    const query = new URLSearchParams();
    if (params?.departments) query.append("departments", params.departments);
    if (params?.skip !== undefined)
      query.append("skip", params.skip.toString());
    if (params?.limit !== undefined)
      query.append("limit", params.limit.toString());

    return this.request(
      `/salary/employees${query.toString() ? `?${query.toString()}` : ""}`,
    );
  }

  // 2. Create Salary
  async createSalary(data: any): Promise<any> {
    // Map camelCase to snake_case if needed, or assume caller sends correct format.
    // Spec: user_id, package_ctc_annual, etc.
    return this.request("/salary/employee/from-ctc", {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  // 2.1 Create Save Salary (Admin Only)
  async createManualSalary(data: any): Promise<any> {
    return this.request("/salary/employee", {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  // 2. Salary Preview
  async calculateSalaryPreview(
    annualCtc: number,
    variablePayType: string,
    variablePayValue: number,
    pfType?: string,
    pfValue?: number,
  ): Promise<any> {
    const params = new URLSearchParams();
    params.append("package_ctc_annual", annualCtc.toString());
    params.append("variable_pay_type", variablePayType);
    params.append("variable_pay_value", variablePayValue.toString());
    if (pfType && pfType !== 'none') {
      params.append("pf_type", pfType);
      params.append("pf_value", (pfValue ?? 0).toString());
    }

    return this.request(`/salary/calculate-preview?${params.toString()}`);
  }

  // 3. View Salary Details
  async getSalaryDetails(userId: string, month?: number, year?: number): Promise<any> {
    try {
      let endpoint = `/salary/employee/${userId}`;
      if (month && year) {
        endpoint += `?month=${month}&year=${year}`;
      }
      const response = await this.request(endpoint);

      // Pure pass-through — NO frontend calculations.
      // All values come directly from the backend as-is.
      if (response && typeof response === "object") {
        return {
          // Spread every raw API field so callers have full access
          ...response,

          // Rename snake_case → camelCase for TypeScript consumers
          userId: String(response.user_id || userId),

          // ── Annual CTC ── display_ctc_annual is authoritative
          annualCtc: response.display_ctc_annual ?? response.package_ctc_annual ?? response.ctc_annual ?? 0,

          // ── Monthly Gross ── display_monthly_ctc is authoritative
          monthlyGross: response.display_monthly_ctc ?? response.monthly_ctc ?? 0,

          // ── Monthly In-Hand ── three backend variants, all passed through
          monthlyInHand: response.monthly_in_hand ?? 0,
          febMonthlyInHand: response.feb_monthly_in_hand ?? null,
          otherMonthlyInHand: response.other_monthly_in_hand ?? null,

          // ── Earnings (divide annual by 12 only for breakdown display) ──
          monthlyBasic: (response.basic_annual ?? 0) / 12,
          hra: (response.hra_annual ?? 0) / 12,
          specialAllowance: (response.special_allowance_annual ?? 0) / 12,
          medicalAllowance: (response.medical_allowance_annual ?? 0) / 12,
          conveyanceAllowance: (response.conveyance_annual ?? 0) / 12,
          otherAllowance: (response.other_allowance_annual ?? 0) / 12,

          // ── Deductions ── use backend's monthly_professional_tax directly
          professionalTax: response.monthly_professional_tax ?? 0,
          pfEmployee: (response.pf_annual ?? 0) / 12,
          pfEmployer: (response.pf_annual ?? 0) / 12,
          otherDeduction: (response.other_deduction_annual ?? 0) / 12,
          monthlyDeductions: response.total_deductions_annual != null
            ? response.total_deductions_annual / 12
            : 0,

          // ── Other fields ──
          variablePay: response.variable_pay ?? 0,
          monthly_ctc: response.display_monthly_ctc ?? response.monthly_ctc ?? 0,
          workingDays: response.working_days_per_month ?? 26,
          paymentMode: response.payment_mode ?? "Bank Transfer",
          bankName: response.bank_name ?? "",
          accountNumber: response.bank_account ?? "",
          ifscCode: response.ifsc_code ?? "",
          panNumber: response.pan_number ?? "",
          uanNumber: response.uan_number ?? "",
          pfNumber: response.pf_no ?? "",
          is_active: response.is_active ?? true,
          effectiveDate: response.created_at ?? "",
          createdAt: response.created_at ?? "",
          updatedAt: response.updated_at ?? "",
        };
      }

      return response;
    } catch (error: any) {
      console.error(
        `Failed to fetch salary details for user ${userId}:`,
        error,
      );
      throw error;
    }
  }

  // 4. Update Salary CTC
  async updateSalaryCtc(
    userId: string,
    data: {
      annualCtc: number;
      variablePayType: string;
      variablePayValue: number;
      employer_pf_percentage?: number;
      pf_annual?: number;
    },
  ): Promise<any> {
    return this.request(`/salary/employee/${userId}/update-ctc`, {
      method: "PUT",
      body: JSON.stringify({
        user_id: Number(userId),
        package_ctc_annual: data.annualCtc,
        variable_pay_type: data.variablePayType,
        variable_pay_value: data.variablePayValue,
        employer_pf_percentage: data.employer_pf_percentage,
        pf_annual: data.pf_annual,
      }),
    });
  }

  // Update Non-CTC Fields (Bank Details, PF Details, Variable Pay)
  async updateSalaryDetails(userId: string, data: any): Promise<any> {
    return this.request(`/salary/employee/${userId}`, {
      method: "PUT",
      body: JSON.stringify({
        user_id: Number(userId),
        ...data,
      }),
    });
  }

  // Update Salary Record Manual (Full-edit without triggering automatic recomputation)
  async updateSalaryManualFullEdit(userId: string, data: any): Promise<any> {
    return this.request(`/salary/employee/${userId}/manual-full-edit`, {
      method: "PUT",
      body: JSON.stringify({
        user_id: Number(userId),
        ...data,
      }),
    });
  }

  // Toggle salary active/inactive
  async toggleSalaryStatus(userId: string, activate: boolean): Promise<any> {
    const payload = {
      user_id: Number(userId),
      is_active: activate,
    };

    return this.request(`/salary/employee/${userId}/status`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
  }

  // Update Bank Details Only (Admin Only)
  async updateBankDetails(
    userId: string,
    data: {
      user_id: number;
      uan_number?: string;
      bank_name: string;
      bank_account: string;
      ifsc_code: string;
      working_days_per_month?: number;
      payment_mode?: string;
      pf_no?: string;
      variable_pay_type?: string;
      variable_pay_value?: number;
      other_deduction_annual?: number;
      pf_annual?: number;
    },
  ): Promise<any> {
    return this.request(`/salary/employee/${userId}`, {
      method: "PUT",
      body: JSON.stringify(data),
    });
  }

  // 5. Delete Salary
  async deleteSalary(userId: string): Promise<any> {
    return this.request(`/salary/employee/${userId}`, {
      method: "DELETE",
    });
  }

  // 6. Salary Slips
  async downloadSalarySlip(
    userId: string,
    month: number,
    year: number,
    options?: {
      optional_deduction_1_label?: string;
      optional_deduction_1_amount?: number;
      optional_deduction_2_label?: string;
      optional_deduction_2_amount?: number;
      optional_deduction_3_label?: string;
      optional_deduction_3_amount?: number;
      optional_deduction_4_label?: string;
      optional_deduction_4_amount?: number;
      manual_leave_days?: number;
      inline?: boolean;
      preview?: boolean;
    },
    signal?: AbortSignal
  ): Promise<Blob> {
    const query = new URLSearchParams({
      month: String(month),
      year: String(year)
    });
    if (options) {
      Object.entries(options).forEach(([key, value]) => {
        if (value !== undefined && value !== null && value !== "") {
          query.append(key, String(value));
        }
      });
    }
    return this.download(
      `/salary/slip/download/${userId}?${query.toString()}`,
      signal ? { signal } : undefined
    );
  }

  async sendSalarySlip(
    userId: string,
    month: number,
    year: number,
    options?: {
      optional_deduction_1_label?: string;
      optional_deduction_1_amount?: number;
      optional_deduction_2_label?: string;
      optional_deduction_2_amount?: number;
      optional_deduction_3_label?: string;
      optional_deduction_3_amount?: number;
      manual_leave_days?: number;
    }
  ): Promise<any> {
    const query = new URLSearchParams({
      month: String(month),
      year: String(year)
    });
    if (options) {
      Object.entries(options).forEach(([key, value]) => {
        if (value !== undefined && value !== null && value !== "") {
          query.append(key, String(value));
        }
      });
    }
    return this.request(`/salary/slip/send/${userId}?${query.toString()}`, {
      method: "POST",
    });
  }

  // Salary Slip History
  async getSalarySlipHistory(userId: string, year?: number): Promise<any> {
    const params = new URLSearchParams();
    if (year) params.append("year", year.toString());
    const query = params.toString();
    try {
      return await this.request(
        `/salary/slip/history/${userId}${query ? `?${query}` : ""}`,
      );
    } catch (error: any) {
      // Gracefully return empty history for 404 (no salary record / employee not found)
      // These are expected when a user has no salary structure yet.
      const msg = error?.message || "";
      if (
        msg.includes("404") ||
        msg.includes("not found") ||
        msg.includes("Not Found") ||
        msg.includes("Employee not found")
      ) {
        return { history: [] };
      }
      throw error;
    }
  }

  // 7. Annexure & Offer Letter
  async downloadAnnexure(userId: string): Promise<Blob> {
    return this.download(`/salary/annexure/download/${userId}`);
  }

  async sendAnnexureEmail(userId: string): Promise<any> {
    return this.request(`/salary/annexure/send/${userId}`, {
      method: "POST",
      body: JSON.stringify({ user_id: parseInt(userId) }),
    });
  }

  async downloadOfferLetter(
    userId: string,
    params?: { letter_date?: string; joining_date?: string },
  ): Promise<Blob> {
    const queryParams = new URLSearchParams();
    if (params?.letter_date) {
      queryParams.append("letter_date", params.letter_date);
    }
    if (params?.joining_date) {
      queryParams.append("joining_date", params.joining_date);
    }
    const queryString = queryParams.toString();
    return this.download(
      `/salary/offer-letter/download/${userId}${queryString ? `?${queryString}` : ""}`,
    );
  }

  // 8. Increment (Create salary increment record admin and hr only)
  async createIncrement(data: {
    userId: string;
    incrementAmount: number;
    incrementPercentage: number;
    effectiveDate: string;
    reason: string;
    newSalary: number;
    previousSalary: number;
  }): Promise<any> {
    return this.request("/salary/increment", {
      method: "POST",
      body: JSON.stringify({
        user_id: data.userId,
        previous_salary: data.previousSalary,
        increment_amount: data.incrementAmount,
        increment_percentage: data.incrementPercentage,
        new_salary: data.newSalary,
        effective_date: data.effectiveDate,
        reason: data.reason,
      }),
    });
  }

  async getIncrements(userId: string): Promise<any[]> {
    try {
      return await this.request(`/salary/increments/${userId}`);
    } catch (error: any) {
      // Gracefully return empty list for 404/500 (no salary record / no increments yet)
      const msg = error?.message || "";
      if (
        msg.includes("404") ||
        msg.includes("not found") ||
        msg.includes("Not Found") ||
        msg.includes("500") ||
        msg.includes("Internal Server Error")
      ) {
        return [];
      }
      throw error;
    }
  }

  async getIncrementById(incrementId: string): Promise<any> {
    return this.request(`/salary/increment/${incrementId}`);
  }

  async downloadIncrementLetter(incrementId: string): Promise<Blob> {
    return this.download(`/salary/increment-letter/download/${incrementId}`);
  }

  async sendIncrementLetter(incrementId: string): Promise<any> {
    return this.request(`/salary/increment-letter/send/${incrementId}`, {
      method: "POST",
      body: JSON.stringify({ increment_id: parseInt(incrementId) }),
    });
  }

  // ─────────────────────────────────────────────
  // Project Management APIs
  // ─────────────────────────────────────────────

  async getProjects(status?: string): Promise<any> {
    const params = new URLSearchParams();
    if (status) params.append("status_filter", status);
    const query = params.toString();
    return this.request(`/projects/${query ? `?${query}` : ""}`);
  }

  async getProject(projectId: number): Promise<any> {
    return this.request(`/projects/${projectId}`);
  }

  async getProjectById(projectId: number): Promise<any> {
    return this.getProject(projectId);
  }

  async createProject(projectData: any): Promise<any> {
    return this.request("/projects/", {
      method: "POST",
      body: JSON.stringify(projectData),
    });
  }

  async updateProject(projectId: number, projectData: any): Promise<any> {
    const branchId = localStorage.getItem("branchId");
    const companyId = localStorage.getItem("companyId");
    const companySlug = localStorage.getItem("company_slug");
    return this.request(`/projects/${projectId}`, {
      method: "PUT",
      body: JSON.stringify({
        project_id: projectId,
        "X-Branch-Id": branchId,
        "X-Company-Id": companyId,
        company_slug: companySlug || undefined,
        ...projectData
      }),
    });
  }

  async updateProjectStatus(
    projectId: number,
    isActive: boolean,
  ): Promise<any> {
    const branchId = localStorage.getItem("branchId");
    const companyId = localStorage.getItem("companyId");
    const companySlug = localStorage.getItem("company_slug");
    return this.request(`/projects/${projectId}/status`, {
      method: "PUT",
      body: JSON.stringify({
        project_id: projectId,
        is_active: isActive,
        "X-Branch-Id": branchId,
        "X-Company-Id": companyId,
        company_slug: companySlug || undefined
      }),
    });
  }

  // Patch only the status field of a project (avoids 'field required' errors)
  async patchProjectStatus(
    projectId: number,
    status: string,
  ): Promise<any> {
    const branchId = localStorage.getItem("branchId");
    const companyId = localStorage.getItem("companyId");
    const companySlug = localStorage.getItem("company_slug");
    return this.request(`/projects/${projectId}/status`, {
      method: "PATCH",
      body: JSON.stringify({
        project_id: projectId,
        status,
        "X-Branch-Id": branchId,
        "X-Company-Id": companyId,
        company_slug: companySlug || undefined
      }),
    });
  }

  async deleteProject(projectId: number): Promise<any> {
    return this.request(`/projects/${projectId}`, {
      method: "DELETE",
      body: JSON.stringify({ project_id: projectId }),
    });
  }

  async addProjectMember(
    projectId: number,
    userId: number,
    role: string = "member",
  ): Promise<any> {
    return this.request(`/projects/${projectId}/members`, {
      method: "POST",
      body: JSON.stringify({ project_id: projectId, user_id: userId, role }),
    });
  }

  async addProjectMembersBulk(
    projectId: number,
    userIds: number[],
    role: string = "member",
  ): Promise<any> {
    return this.request(`/projects/${projectId}/members/bulk`, {
      method: "POST",
      body: JSON.stringify({ project_id: projectId, user_ids: userIds, role }),
    });
  }

  async getProjectMembers(projectId: number): Promise<any> {
    return this.request(`/projects/${projectId}/members`);
  }

  async removeProjectMember(projectId: number, userId: number): Promise<any> {
    return this.request(`/projects/${projectId}/members/${userId}`, {
      method: "DELETE",
      body: JSON.stringify({ project_id: projectId, user_id: userId }),
    });
  }

  async createProjectTask(projectId: number, taskData: any): Promise<any> {
    return this.request(`/projects/${projectId}/tasks`, {
      method: "POST",
      body: JSON.stringify({ project_id: projectId, ...taskData }),
    });
  }

  async assignBulkTasks(payload: {
    title: string;
    description?: string;
    status?: string;
    due_date?: string | null;
    start_date?: string | null;
    priority?: string;
    assigned_to_ids: number[];
    project_id: number;
  }): Promise<any> {
    const cleanPayload = { ...(payload as Record<string, unknown>) };
    delete cleanPayload.is_overdue;
    delete cleanPayload.isOverdue;
    return this.request("/tasks/bulk", {
      method: "POST",
      body: JSON.stringify(cleanPayload),
    });
  }

  async getProjectTasks(projectId: number): Promise<any> {
    return this.request(`/tasks/projects/${projectId}`);
  }

  async updateTaskStatus(
    taskId: number | string,
    status: string,
    extraFields?: {
      title?: string;
      assigned_to?: string | number;
      priority?: string;
      description?: string;
    }
  ): Promise<any> {
    const branchId = localStorage.getItem("branchId");
    const companyId = localStorage.getItem("companyId");
    const companySlug = localStorage.getItem("company_slug");

    const params = new URLSearchParams();
    params.append("status", status);
    if (companySlug) params.append("company_slug", companySlug);

    const body: Record<string, any> = {
      task_id: Number(taskId),
      status: status, // Keep it in body too as fallback
      "X-Branch-Id": branchId,
      "X-Company-Id": companyId,
      company_slug: companySlug || undefined
    };

    if (extraFields) {
      if (extraFields.title) body.title = extraFields.title;
      if (extraFields.priority) body.priority = extraFields.priority;
      if (extraFields.description !== undefined) body.description = extraFields.description;
      if (extraFields.assigned_to !== undefined) {
        body.assigned_to = extraFields.assigned_to === null || extraFields.assigned_to === ""
          ? null
          : Number(extraFields.assigned_to);
      }
    }

    const endpoint = companySlug
      ? `/${companySlug}/tasks/${taskId}/status?${params.toString()}`
      : `/tasks/${taskId}/status?${params.toString()}`;

    return this.request(endpoint, {
      method: "PUT",
      body: JSON.stringify(body),
    });
  }

  async updateProjectTaskStatus(
    projectId: number,
    taskId: number | string,
    status: string,
    additionalData?: any
  ): Promise<any> {
    const branchId = localStorage.getItem("branchId");
    const companyId = localStorage.getItem("companyId");
    const companySlug = localStorage.getItem("company_slug");

    const params = new URLSearchParams();
    params.append("status", status);
    if (companySlug) params.append("company_slug", companySlug);

    const endpoint = companySlug
      ? `/${companySlug}/tasks/${taskId}/status?${params.toString()}`
      : `/tasks/${taskId}/status?${params.toString()}`;

    return this.request(endpoint, {
      method: "PUT",
      body: JSON.stringify({
        status,
        task_id: Number(taskId),
        "X-Branch-Id": branchId,
        "X-Company-Id": companyId,
        company_slug: companySlug || undefined,
        ...additionalData
      }),
    });
  }

  async updateTask(taskId: number | string, taskData: any): Promise<any> {
    const branchId = localStorage.getItem("branchId");
    const companyId = localStorage.getItem("companyId");
    const companySlug = localStorage.getItem("company_slug");

    // Build the body exactly as the API spec requires:
    // PUT /{company_slug}/tasks/{task_id}
    const body: Record<string, any> = {
      task_id: Number(taskId),
      company_slug: companySlug || undefined,
      "X-Branch-Id": branchId || undefined,
      "X-Company-Id": companyId || undefined,
    };

    // Spread provided task fields (title, description, assigned_to, start_date, due_date, priority, project_id, etc.)
    // Never forward server-derived overdue fields back to backend write APIs.
    Object.entries(taskData).forEach(([key, val]) => {
      // Skip internal duplicate or server-derived fields
      if (
        ![
          "task_id",
          "company_slug",
          "X-Branch-Id",
          "X-Company-Id",
          "is_overdue",
          "isOverdue",
        ].includes(key)
      ) {
        body[key] = val;
      }
    });

    // Ensure company_slug is injected into the URL path segment as well
    // (the base request() already does this automatically, but we set it explicitly for clarity)
    const endpoint = companySlug
      ? `/${companySlug}/tasks/${taskId}`
      : `/tasks/${taskId}`;

    return this.request(endpoint, {
      method: "PUT",
      body: JSON.stringify(body),
    });
  }

  async deleteTask(taskId: number | string): Promise<any> {
    return this.request(`/tasks/${taskId}`, {
      method: "DELETE",
    });
  }

  async passTask(taskId: number | string, payload: { new_assignee_id: number, note?: string }): Promise<any> {
    return this.request(`/tasks/${taskId}/pass`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  // Meeting Management APIs
  async getMeetings(params?: {
    type?: string;
    team_id?: number;
    project_id?: number;
    as_creator?: "all" | "true" | "false";
  }): Promise<MeetingResponseRecord[] | Record<string, unknown>> {
    const query = new URLSearchParams();
    if (params?.type) query.append("type", params.type);
    if (params?.team_id) query.append("team_id", params.team_id.toString());
    if (params?.project_id)
      query.append("project_id", params.project_id.toString());
    if (params?.as_creator) query.append("as_creator", params.as_creator);
    const queryString = query.toString() ? `?${query.toString()}` : "";

    const res = await this.request(`/meetings/${queryString}`);
    return normalizeMeetingListResponse(
      res,
      params?.project_id ? { projectId: params.project_id } : undefined,
    );
  }

  async getMeeting(meetingId: number): Promise<MeetingResponseRecord> {
    const res = await this.request(`/meetings/${meetingId}`);
    return normalizeSingleMeetingResponse(res);
  }

  async createMeeting(
    meetingData: CompanyMeetingCreatePayload,
  ): Promise<MeetingResponseRecord> {
    const payload = buildMeetingWritePayload(
      meetingData as unknown as Record<string, unknown>,
      { scope: "company", operation: "create" },
    );
    const res = await this.request("/meetings/", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    return normalizeSingleMeetingResponse(res);
  }

  async createProjectMeeting(
    projectId: number,
    meetingData: ProjectMeetingCreatePayload,
  ): Promise<MeetingResponseRecord> {
    const payload = buildMeetingWritePayload(
      {
        project_id: projectId,
        ...(meetingData as unknown as Record<string, unknown>),
      },
      { scope: "project", operation: "create" },
    );
    const res = await this.request(`/projects/${projectId}/meetings/`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    return normalizeSingleMeetingResponse(res, { projectId });
  }

  async getProjectMeetings(projectId: number): Promise<MeetingResponseRecord[]> {
    const res = await this.request(`/projects/${projectId}/meetings/`);
    return normalizeMeetingListResponse(res, { projectId });
  }

  async getProjectInvitedMeetings(projectId: number): Promise<MeetingResponseRecord[]> {
    const res = await this.request(`/projects/${projectId}/meetings/invited`);
    return normalizeMeetingListResponse(res, { projectId });
  }

  async getProjectMeeting(
    projectId: number,
    meetingId: number,
  ): Promise<MeetingResponseRecord> {
    const res = await this.request(`/projects/${projectId}/meetings/${meetingId}`);
    return normalizeSingleMeetingResponse(res, { projectId });
  }

  async updateProjectMeeting(
    projectId: number,
    meetingId: number,
    meetingData: ProjectMeetingUpdatePayload,
  ): Promise<MeetingResponseRecord> {
    const payload = buildMeetingWritePayload(
      {
        project_id: projectId,
        meeting_id: meetingId,
        ...(meetingData as unknown as Record<string, unknown>),
      },
      { scope: "project", operation: "update" },
    );
    const res = await this.request(`/projects/${projectId}/meetings/${meetingId}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
    return normalizeSingleMeetingResponse(res, { projectId });
  }

  async getProjectMeetingParticipants(
    projectId: number,
    meetingId: number,
  ): Promise<any[]> {
    return this.request(
      `/projects/${projectId}/meetings/${meetingId}/participants`,
    );
  }

  async deleteProjectMeeting(
    projectId: number,
    meetingId: number,
  ): Promise<any> {
    return this.request(`/projects/${projectId}/meetings/${meetingId}`, {
      method: "DELETE",
      body: JSON.stringify({ project_id: projectId, meeting_id: meetingId }),
    });
  }

  async updateMeeting(
    meetingId: number,
    meetingData: CompanyMeetingUpdatePayload,
  ): Promise<MeetingResponseRecord> {
    const payload = buildMeetingWritePayload(
      {
        meeting_id: meetingId,
        ...(meetingData as unknown as Record<string, unknown>),
      },
      { scope: "company", operation: "update" },
    );
    const res = await this.request(`/meetings/${meetingId}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
    return normalizeSingleMeetingResponse(res);
  }

  async deleteMeeting(meetingId: number): Promise<any> {
    return this.request(`/meetings/${meetingId}`, {
      method: "DELETE",
    });
  }

  async addMeetingParticipants(
    meetingId: number,
    userIds: number[],
  ): Promise<any[]> {
    return this.request(`/meetings/${meetingId}/participants`, {
      method: "POST",
      body: JSON.stringify({ user_ids: userIds }),
    });
  }

  async removeMeetingParticipant(
    meetingId: number,
    userId: number,
  ): Promise<any> {
    return this.request(`/meetings/${meetingId}/participants/${userId}`, {
      method: "DELETE",
    });
  }
  async getTaskManagementReport(params: {
    department?: string;
    period_type?: string;
    month?: number;
    quarter?: number;
    year?: number;
    start_date?: string;
    end_date?: string;
    status?: string;
  }): Promise<Blob> {
    const queryParams = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== "") {
        queryParams.append(key, String(value));
      }
    });

    const queryString = queryParams.toString();
    const endpoint = `/reports/task-management${queryString ? `?${queryString}` : ""}`;
    return this.download(endpoint);
  }

  async exportTaskReport(
    params: TaskReportExportParams = {},
    signal?: AbortSignal,
  ): Promise<Blob> {
    this.requireCompanySlug();
    const expectedFormat = normalizeTaskExportFormat(params.format);
    const endpoint = buildTaskExportEndpoint({
      ...params,
      format: expectedFormat,
    });
    const blob = await this.download(endpoint, signal ? { signal } : {});
    validateTaskReportBlobResponse(blob, expectedFormat);
    return blob;
  }

  async getAccessibleCompanies(): Promise<any[]> {
    return this.request("/auth/me/companies");
  }

  async getCurrentUser(): Promise<any> {
    return this.request("/auth/me");
  }

  async getTaskNotifications(slug?: string, signal?: AbortSignal) {
    const endpoint = "/tasks/notifications";
    return this.request(slug ? `/${slug}${endpoint}` : endpoint, { signal });
  }

  async getLeaveNotifications(slug?: string, signal?: AbortSignal) {
    const endpoint = "/leave/notifications";
    return this.request(slug ? `/${slug}${endpoint}` : endpoint, { signal });
  }

  async getShiftNotifications(slug?: string, signal?: AbortSignal) {
    const endpoint = "/shift/notifications";
    return this.request(slug ? `/${slug}${endpoint}` : endpoint, { signal });
  }

  async getWFHNotifications(slug?: string, signal?: AbortSignal) {
    const endpoint = "/wfh/notifications";
    return this.request(slug ? `/${slug}${endpoint}` : endpoint, { signal });
  }

  async getMeetingNotifications(slug?: string, signal?: AbortSignal) {
    const endpoint = "/meetings/notifications";
    return this.request(slug ? `/${slug}${endpoint}` : endpoint, { signal });
  }

  async getSalaryNotifications(slug?: string, signal?: AbortSignal) {
    const endpoint = "/salary/notifications";
    return this.request(slug ? `/${slug}${endpoint}` : endpoint, { signal });
  }

  async getSalaryUnreadCount(
    slug?: string,
    signal?: AbortSignal,
  ): Promise<{ unread_count: number }> {
    const endpoint = "/salary/notifications/unread/count";
    return this.request(slug ? `/${slug}${endpoint}` : endpoint, { signal });
  }

  async getProjectNotifications(slug?: string, signal?: AbortSignal) {
    const endpoint = "/projects/notifications";
    return this.request(slug ? `/${slug}${endpoint}` : endpoint, { signal });
  }

  async getChatNotifications(slug?: string, signal?: AbortSignal) {
    const endpoint = "/chats/notifications";
    return this.request(slug ? `/${slug}${endpoint}` : endpoint, { signal });
  }

  async getAttendanceNotifications(slug?: string, signal?: AbortSignal) {
    const endpoint = "/attendance/notifications";
    return this.request(slug ? `/${slug}${endpoint}` : endpoint, { signal });
  }

  async getHiringNotifications(slug?: string, signal?: AbortSignal) {
    const endpoint = "/hiring/notifications";
    return this.request(slug ? `/${slug}${endpoint}` : endpoint, { signal });
  }

  async getExpenseNotifications(slug?: string, signal?: AbortSignal) {
    const endpoint = "/expenses/notifications";
    return this.request(slug ? `/${slug}${endpoint}` : endpoint, { signal });
  }

  async markNotificationAsRead(type: string, notificationId: number | string) {
    let module = type;
    // Map internal types to backend module path prefixes (must match GET endpoints exactly)
    if (type === 'meeting') module = 'meetings';
    if (type === 'chat') module = 'chats';
    if (type === 'project') module = 'projects';
    if (type === 'task') module = 'tasks';
    if (type === 'leave') module = 'leave';       // GET: /leave/notifications  → PUT: /leave/notifications/{id}/read
    if (type === 'shift') module = 'shift';       // GET: /shift/notifications  → PUT: /shift/notifications/{id}/read
    if (type === 'wfh') module = 'wfh';
    if (type === 'salary') module = 'salary';
    if (type === 'attendance') module = 'attendance';
    if (type === 'hiring') module = 'hiring';
    if (type === 'expenses' || type === 'expense') module = 'expenses';

    const encodedId = encodeURIComponent(String(notificationId));
    return this.request(`/${module}/notifications/${encodedId}/read`, {
      method: "PUT",
      body: JSON.stringify({ notification_id: notificationId }),
    });
  }

  async switchCompany(companySlug: string): Promise<any> {
    return this.request(`/auth/me/switch-company/${companySlug}`, {
      method: "POST"
    });
  }

  async changePin(data: { current_pin: string; new_pin: string; confirm_pin: string }): Promise<any> {
    return this.request("/auth/change-pin", {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  async sendPinResetOtp(email: string): Promise<any> {
    return this.request(`/auth/send-otp?email=${encodeURIComponent(email)}`, {
      method: "POST",
    });
  }

  async resetPin(data: { email: string; otp: number; new_pin: string; confirm_pin: string }): Promise<any> {
    return this.request("/auth/reset-pin", {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  // Calls Module APIs
  async startCall(payload: CallStartRequest, signal?: AbortSignal): Promise<CallTokenResponse> {
    this.requireCompanySlug();
    return (await this.request("/calls/start", {
      method: "POST",
      body: JSON.stringify(payload),
      timeoutMs: CALL_START_TIMEOUT_MS,
      signal,
    })) as CallTokenResponse;
  }

  async acceptCall(callId: number, signal?: AbortSignal): Promise<unknown> {
    this.requireCompanySlug();
    return this.request(`/calls/${callId}/accept`, {
      method: "PUT",
      timeoutMs: CALL_ACTION_TIMEOUT_MS,
      signal,
    });
  }

  async rejectCall(callId: number, signal?: AbortSignal): Promise<unknown> {
    this.requireCompanySlug();
    return this.request(`/calls/${callId}/reject`, {
      method: "PUT",
      timeoutMs: CALL_ACTION_TIMEOUT_MS,
      signal,
    });
  }

  async joinCall(callId: number, signal?: AbortSignal): Promise<CallTokenResponse> {
    this.requireCompanySlug();
    return (await this.request(`/calls/${callId}/join`, {
      method: "POST",
      timeoutMs: CALL_ACTION_TIMEOUT_MS,
      signal,
    })) as CallTokenResponse;
  }

  async leaveCall(callId: number, signal?: AbortSignal): Promise<unknown> {
    this.requireCompanySlug();
    return this.request(`/calls/${callId}/leave`, {
      method: "PUT",
      timeoutMs: CALL_ACTION_TIMEOUT_MS,
      signal,
    });
  }

  async endCall(callId: number, signal?: AbortSignal): Promise<unknown> {
    this.requireCompanySlug();
    return this.request(`/calls/${callId}/end`, {
      method: "PUT",
      timeoutMs: CALL_ACTION_TIMEOUT_MS,
      signal,
    });
  }

  async markCallMissed(callId: number, signal?: AbortSignal): Promise<unknown> {
    this.requireCompanySlug();
    return this.request(`/calls/${callId}/missed`, {
      method: "PUT",
      timeoutMs: CALL_ACTION_TIMEOUT_MS,
      signal,
    });
  }

  async getCallHistory(signal?: AbortSignal): Promise<unknown> {
    this.requireCompanySlug();
    return this.request("/calls/history", {
      timeoutMs: CALL_HISTORY_TIMEOUT_MS,
      signal,
    });
  }

  async deleteCallHistoryItem(callId: number, signal?: AbortSignal): Promise<unknown> {
    this.requireCompanySlug();
    if (typeof callId !== "number" || !Number.isInteger(callId) || callId <= 0 || !Number.isSafeInteger(callId)) {
      throw new Error("Invalid call ID for deleting call history item.");
    }
    return this.request(`/calls/history/${callId}`, {
      method: "DELETE",
      timeoutMs: CALL_ACTION_TIMEOUT_MS,
      signal,
    });
  }

  async deleteSelectedCallHistory(callIds: number[], signal?: AbortSignal): Promise<unknown> {
    this.requireCompanySlug();
    if (!Array.isArray(callIds) || callIds.length === 0) {
      throw new Error("At least one valid call ID is required to delete selected call history.");
    }
    const sanitizedIds: number[] = [];
    const seen = new Set<number>();
    for (const id of callIds) {
      if (typeof id !== "number" || !Number.isInteger(id) || id <= 0 || !Number.isSafeInteger(id)) {
        throw new Error("Invalid call ID present in selected call history deletion request.");
      }
      if (!seen.has(id)) {
        seen.add(id);
        sanitizedIds.push(id);
      }
    }
    return this.request("/calls/history", {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ call_ids: sanitizedIds }),
      timeoutMs: CALL_ACTION_TIMEOUT_MS,
      signal,
    });
  }

  async clearAllCallHistory(signal?: AbortSignal): Promise<unknown> {
    this.requireCompanySlug();
    return this.request("/calls/history", {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
      timeoutMs: CALL_HISTORY_TIMEOUT_MS,
      signal,
    });
  }

  async getActiveCall(signal?: AbortSignal): Promise<unknown> {
    this.requireCompanySlug();
    return this.request('/calls/active', {
      method: 'GET',
      timeoutMs: CALL_HISTORY_TIMEOUT_MS,
      signal,
    });
  }

  async startScreenShare(callId: number, signal?: AbortSignal): Promise<unknown> {
    this.requireCompanySlug();
    return this.request(`/calls/${callId}/screen-share/start`, {
      method: "POST",
      timeoutMs: CALL_ACTION_TIMEOUT_MS,
      signal,
    });
  }

  async stopScreenShare(
    callId: number,
    signal?: AbortSignal,
    lockGeneration?: number,
  ): Promise<unknown> {
    this.requireCompanySlug();
    const query =
      typeof lockGeneration === 'number' &&
      Number.isSafeInteger(lockGeneration) &&
      lockGeneration >= 1
        ? `?lock_generation=${lockGeneration}`
        : '';
    return this.request(`/calls/${callId}/screen-share/stop${query}`, {
      method: "POST",
      timeoutMs: CALL_ACTION_TIMEOUT_MS,
      signal,
    });
  }
}

export const apiService = new ApiService(API_BASE_URL);
export type { Employee, EmployeeData, LeaveRequestData, LeaveRequestResponse };
