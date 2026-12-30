import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { cn } from "../../lib/utils";
import { useAuth } from "@/contexts/AuthContext";
import { useLocation } from "react-router-dom";
import { useLanguage } from "@/contexts/LanguageContext";
import { useNotifications } from "@/contexts/NotificationContext";
import { Task as BaseTask, UserRole } from "@/types";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import SummaryCard from '@/components/ui/SummaryCard';
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Pagination } from "@/components/ui/pagination";
import { useToast } from "@/hooks/use-toast";
import TruncatedText from "@/components/ui/TruncatedText";
import {
  Plus,
  Clock,
  CheckCircle2,
  AlertCircle,
  Pause,
  PlayCircle,
  Calendar,
  CalendarDays,
  User,
  Filter,
  Search,
  MessageSquare,
  Paperclip,
  ChevronRight,
  ListTodo,
  Grid3x3,
  FileText,
  XCircle,
  UserCheck,
  Pencil,
  Trash2,
  Share2,
  Loader2,
  RefreshCcw,
  Download,
  FileSpreadsheet,
  FileDown,
  Send,
  Image as ImageIcon,
  File as FileIcon,
  Building2,
  FolderKanban,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  LayoutGrid,
  Eye,
  Users,
  Check,
  X,
  Sparkles,
  Layers,
} from "lucide-react";
import { format } from "date-fns";
import { jsPDF } from "jspdf";
import {
  addCalendarDaysYMD,
  extractCalendarYMD,
  formatCalendarYMD,
  formatInstantInIST,
  getISTDateGroupLabel,
  getISTTodayAsLocalPickerDate,
  getISTYearMonthDay,
  getTodayISTYMD,
} from "@/utils/istCalendar";
import { useISTTodayYMD } from "@/hooks/useServerTime";
import {
  extractTaskBackendOverdue,
  resolveEffectiveTaskStatus,
  resolveTaskOverdue,
} from "@/utils/taskOverdue";
import { getSyncedNowDate } from "@/services/serverTime";
import { apiService, TaskAttachmentOut, TaskCommentOut } from "@/lib/api";
import { ExportTaskReportModal } from "@/components/tasks/ExportTaskReportModal";
import {
  buildExportEmployeeOptions,
  buildExportProjectOptions,
} from "@/utils/taskReportExport";
import { TaskCommentAttachment } from "@/components/tasks/TaskCommentAttachment";
import {
  getEmployeeLookupScopeKey,
  isValidNumericEmployeeId,
  shouldResolveHistoryUserField,
} from "@/utils/employeeLookup";
import {
  buildEditAttachmentSavePlan,
  classifyAttachmentHttpError,
  computeMissingFilesForRetry,
  extractUniqueValidTaskIds,
  mapDedicatedAttachmentToItem,
  mergeDedicatedAndLegacyAttachments,
  runWithConcurrency,
} from "@/utils/taskAttachments";
import {
  ALLOWED_TASK_IMAGE_ACCEPT,
  downloadTaskAttachment,
  formatFileSize,
  getTaskImageValidationError,
  MAX_TASK_ATTACHMENTS_PER_REQUEST,
  revokeTaskImages,
  TaskAttachmentItem,
  TaskDetailsImagesSection,
  TaskImagePreviewDialog,
  TaskImageUploadSection,
  TemporaryTaskImage,
  toTaskAttachmentItem,
  validateTaskImageFiles,
} from "@/components/tasks/TaskImageAttachments";

const TASK_ATTACHMENT_MARKER = "[Task Attachment]";

const isImageAttachmentRecord = (
  comment: TaskCommentOut | Record<string, unknown> | null | undefined,
): boolean => {
  if (!comment) return false;
  const rec = comment as Record<string, unknown>;
  if (!rec.file_url && !rec.file_name) return false;
  const mime = String(rec.file_type || "").toLowerCase();
  if (["image/jpeg", "image/jpg", "image/png", "image/webp"].includes(mime)) return true;
  const target = String(rec.file_name || rec.file_url || "").toLowerCase();
  return [".jpg", ".jpeg", ".png", ".webp"].some((ext) =>
    target.endsWith(ext),
  );
};

const areTaskCommentsEqual = (a: TaskCommentOut, b: TaskCommentOut): boolean =>
  a.id === b.id &&
  (a.comment ?? null) === (b.comment ?? null) &&
  (a.file_url ?? null) === (b.file_url ?? null) &&
  (a.file_name ?? null) === (b.file_name ?? null) &&
  (a.file_type ?? null) === (b.file_type ?? null) &&
  (a.file_size ?? null) === (b.file_size ?? null) &&
  (a.updated_at ?? null) === (b.updated_at ?? null) &&
  a.created_at === b.created_at;

const mergeCreatedComments = (
  prev: TaskCommentOut[],
  created: TaskCommentOut[],
): TaskCommentOut[] => {
  if (!Array.isArray(created) || created.length === 0) return prev;
  const existingIds = new Set(prev.map((c) => c.id));
  const additions = created.filter((c) => !existingIds.has(c.id));
  return additions.length > 0 ? [...prev, ...additions] : prev;
};

const isCommentEdited = (comment: TaskCommentOut): boolean => {
  if (!comment.updated_at || !comment.created_at) return false;
  if (comment.updated_at === comment.created_at) return false;
  const createdMs = new Date(comment.created_at).getTime();
  const updatedMs = new Date(comment.updated_at).getTime();
  if (Number.isNaN(createdMs) || Number.isNaN(updatedMs)) {
    return comment.updated_at !== comment.created_at;
  }
  return Math.abs(updatedMs - createdMs) > 1000;
};

const validateTaskImageSelection = (
  incomingFiles: FileList | File[],
  existingPending: TemporaryTaskImage[],
): { accepted: TemporaryTaskImage[]; errors: string[] } => {
  const { validFiles, errors } = validateTaskImageFiles(
    incomingFiles,
    existingPending.map((existing) => existing.file),
  );

  const accepted: TemporaryTaskImage[] = validFiles.map((file) => ({
    id: `temp-img-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    file,
    previewUrl: URL.createObjectURL(file),
    name: file.name,
    size: file.size,
  }));

  return { accepted, errors };
};

const buildTaskAttachmentsFromRecords = (
  task: Pick<TaskWithPassMeta, "id" | "attachments">,
  commentRecords: Array<TaskCommentOut | Record<string, unknown>>,
  currentUserId?: string | number | null,
): TaskAttachmentItem[] => {
  const numericTaskId = Number(task.id);
  const validTaskId = Number.isFinite(numericTaskId) && numericTaskId > 0 ? numericTaskId : undefined;
  const items: TaskAttachmentItem[] = [];

  commentRecords.forEach((rawComment) => {
    const comment = rawComment as Record<string, unknown>;
    if (comment.comment !== TASK_ATTACHMENT_MARKER || !isImageAttachmentRecord(comment)) {
      return;
    }
    const rawUrl = String(comment.file_url || "").trim();
    const isDeadBlob = rawUrl.startsWith("blob:");
    const hasFileName = typeof comment.file_name === "string" && comment.file_name.trim().length > 0;
    items.push({
      id: `comment-att-${String(comment.id)}`,
      taskId: validTaskId,
      commentId: Number(comment.id),
      name: hasFileName
        ? String(comment.file_name)
        : `attachment-${String(comment.id)}.png`,
      size: typeof comment.file_size === "number" ? comment.file_size : null,
      mimeType: typeof comment.file_type === "string" ? comment.file_type : null,
      previewUrl: rawUrl,
      source: "backend",
      storageType: "comment",
      uploadedBy: typeof comment.user_name === "string" ? comment.user_name : undefined,
      uploadedAt: typeof comment.created_at === "string" ? comment.created_at : undefined,
      cacheVersion:
        typeof comment.updated_at === "string"
          ? comment.updated_at
          : typeof comment.created_at === "string"
            ? comment.created_at
            : undefined,
      canDelete:
        Boolean(currentUserId) &&
        String(comment.user_id) === String(currentUserId),
      isUnavailable: isDeadBlob || (!rawUrl && !hasFileName),
      unavailableReason: isDeadBlob
        ? "Original image was stored only in the creator's browser. Ask the task creator to re-upload it."
        : !rawUrl && !hasFileName
          ? "Attachment file path is missing on the server."
          : undefined,
    });
  });

  if (Array.isArray(task.attachments)) {
    task.attachments.forEach((rawAtt, idx) => {
      if (typeof rawAtt === "string") {
        const url = rawAtt.trim();
        if (!url) return;
        const isDeadBlob = url.startsWith("blob:");
        const derivedName = url.split("/").pop()?.split("?")[0] || `Attachment ${idx + 1}`;
        items.push({
          id: `task-att-${task.id}-${idx}`,
          name: derivedName,
          previewUrl: url,
          source: "backend",
          storageType: "legacy",
          isUnavailable: isDeadBlob,
          unavailableReason: isDeadBlob
            ? "Original image was stored only in the creator's browser. Ask the task creator to re-upload it."
            : undefined,
        });
      } else if (rawAtt && typeof rawAtt === "object") {
        const obj = rawAtt as Record<string, unknown>;
        const url = String(obj.file_url || obj.url || obj.previewUrl || "").trim();
        const name = String(obj.file_name || obj.name || `Attachment ${idx + 1}`);
        const isDeadBlob = !url || url.startsWith("blob:");
        items.push({
          id: `task-att-${task.id}-${String(obj.id ?? idx)}`,
          name,
          size: typeof obj.file_size === "number" ? obj.file_size : typeof obj.size === "number" ? obj.size : null,
          mimeType:
            typeof obj.file_type === "string"
              ? obj.file_type
              : typeof obj.mimeType === "string"
                ? obj.mimeType
                : null,
          previewUrl: url,
          source: "backend",
          storageType: "legacy",
          isUnavailable: isDeadBlob,
          unavailableReason: isDeadBlob
            ? "Original image was stored only in the creator's browser and is no longer accessible. Ask the task creator to re-upload it."
            : undefined,
        });
      }
    });
  }

  return items;
};

const ROLE_ORDER: UserRole[] = [
  "admin",
  "hr",
  "manager",
  "team_lead",
  "employee",
];

type BackendTask = {
  task_id: number;
  title: string;
  description?: string | null;
  status?: string | null;
  start_date?: string | null;
  due_date?: string | null;
  priority?: string | null;
  assigned_to: number | string;
  assigned_by: number | string;
  created_at?: string | null;
  updated_at?: string | null;
  last_passed_by?: number | null;
  last_passed_to?: number | null;
  last_pass_note?: string | null;
  last_passed_at?: string | null;
  assigned_to_name?: string | null;
  assigned_by_name?: string | null;
  assigned_to_role?: string | null;
  assigned_by_role?: string | null;
  project_id?: number | null;
  is_overdue?: boolean | null;
  isOverdue?: boolean | null;
};

type TaskWithPassMeta = Omit<BaseTask, "projectId"> & {
  rawStatus?: BaseTask["status"];
  lastPassedBy?: string;
  lastPassedTo?: string;
  lastPassNote?: string;
  lastPassedAt?: string;
  assignedToName?: string;
  assignedByName?: string;
  assignedToRole?: UserRole;
  assignedByRole?: UserRole;
  projectId?: number | null;
  attachments?: unknown[];
};

type BackendEmployee = {
  user_id: number | string;
  employee_id?: string | null;
  name: string;
  email: string;
  role: string;
  department?: string;
  photo_url?: string | null;
};

type EmployeeSummary = {
  userId: string;
  employeeId: string;
  name: string;
  email: string;
  role: UserRole;
  department?: string;
  photo_url?: string;
};

type TaskHistoryEntry = {
  id: number;
  task_id: number;
  user_id: number;
  action: string;
  details?: Record<string, unknown> | null;
  created_at: string;
};

const normalizeRole = (role: string | null | undefined): UserRole => {
  const normalized = role?.trim().toLowerCase();
  switch (normalized) {
    case "admin":
      return "admin";
    case "hr":
      return "hr";
    case "manager":
      return "manager";
    case "teamlead":
    case "team_lead":
    case "teamlead ": // handle accidental spacing
      return "team_lead";
    case "employee":
    default:
      return "employee";
  }
};

const backendToFrontendPriority: Record<string, BaseTask["priority"]> = {
  low: "low",
  Low: "low",
  medium: "medium",
  Medium: "medium",
  high: "high",
  High: "high",
  urgent: "urgent",
  Urgent: "urgent",
};

const frontendToBackendPriority: Record<BaseTask["priority"], string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  urgent: "Urgent",
};

const backendToFrontendStatus: Record<string, BaseTask["status"]> = {
  pending: "todo",
  Pending: "todo",
  "in progress": "in-progress",
  "In Progress": "in-progress",
  overdue: "overdue",
  Overdue: "overdue",
  completed: "completed",
  Completed: "completed",
  cancelled: "cancelled",
  Cancelled: "cancelled",
};

const frontendToBackendStatus: Record<BaseTask["status"], string> = {
  todo: "Pending",
  "in-progress": "In Progress",
  overdue: "Overdue",
  completed: "Completed",
  cancelled: "Cancelled",
};

const mapBackendTaskToFrontend = (task: BackendTask): TaskWithPassMeta => {
  const nowIso = getSyncedNowDate().toISOString();
  const createdAt = task.created_at ?? nowIso;
  const updatedAt = task.updated_at ?? createdAt;
  const deadlineYmd = extractCalendarYMD(task.due_date) ?? "";
  const startYmd = extractCalendarYMD(task.start_date) ?? createdAt;
  const priority =
    backendToFrontendPriority[task.priority ?? "Medium"] ?? "medium";
  const statusRaw = backendToFrontendStatus[task.status ?? "Pending"] ?? "todo";
  const backendIsOverdue = extractTaskBackendOverdue(task);

  // Respect backend `is_overdue` as authoritative truth, falling back to Asia/Kolkata calendar date when null/missing.
  const status = resolveEffectiveTaskStatus({
    is_overdue: backendIsOverdue,
    status: task.status ?? "Pending",
    rawStatus: statusRaw,
    due_date: deadlineYmd,
  });

  const assignedTo =
    task.assigned_to !== undefined && task.assigned_to !== null
      ? [String(task.assigned_to)]
      : [];
  const assignedBy =
    task.assigned_by !== undefined && task.assigned_by !== null
      ? String(task.assigned_by)
      : "";
  const lastPassedBy =
    task.last_passed_by !== undefined && task.last_passed_by !== null
      ? String(task.last_passed_by)
      : undefined;
  const lastPassedTo =
    task.last_passed_to !== undefined && task.last_passed_to !== null
      ? String(task.last_passed_to)
      : undefined;
  const lastPassedAt = task.last_passed_at
    ? new Date(task.last_passed_at).toISOString()
    : undefined;

  return {
    id: String(task.task_id),
    title: task.title,
    description: task.description ?? "",
    assignedTo,
    assignedBy,
    priority,
    rawStatus: statusRaw,
    status,
    deadline: deadlineYmd,
    startDate: startYmd,
    completedDate: status === "completed" ? updatedAt : undefined,
    isOverdue: backendIsOverdue,
    is_overdue: backendIsOverdue,
    tags: [],
    progress: 0,
    createdAt,
    updatedAt,
    lastPassedBy,
    lastPassedTo,
    lastPassNote: task.last_pass_note ?? undefined,
    lastPassedAt,
    assignedToName: task.assigned_to_name ?? undefined,
    assignedByName: task.assigned_by_name ?? undefined,
    assignedToRole: task.assigned_to_role
      ? normalizeRole(task.assigned_to_role)
      : undefined,
    assignedByRole: task.assigned_by_role
      ? normalizeRole(task.assigned_by_role)
      : undefined,
    projectId: task.project_id ?? (task as any).projectId ?? (task as any).project?.project_id ?? (task as any).project?._id ?? null,
    attachments: Array.isArray((task as any).attachments) ? (task as any).attachments : undefined,
  };
};

export const normalizeProjectIdValue = (value: unknown): string => {
  if (value === undefined || value === null || value === "") return "";
  const trimmed = String(value).trim();
  if (!trimmed || trimmed === "undefined" || trimmed === "null" || trimmed === "none") {
    return "";
  }
  return trimmed;
};

/**
 * Strictly checks whether a task belongs to the selected project by projectId
 * (never matching by project name or unrelated fields).
 */
export const matchesSelectedProjectId = (
  task: Pick<TaskWithPassMeta, "projectId"> & Record<string, any>,
  projectId: string | number | null | undefined,
): boolean => {
  const targetPid = normalizeProjectIdValue(projectId);
  if (!targetPid) return false;
  const taskPid = normalizeProjectIdValue(
    task?.projectId ?? task?.project_id ?? task?.project?.project_id ?? task?.project?._id,
  );
  return Boolean(taskPid && taskPid === targetPid);
};

/**
 * Normalizes and strictly filters project tasks returned by GET /tasks/projects/{projectId}
 * so tasks explicitly belonging to other projects are excluded and missing project_id fields
 * are backfilled with the requested projectId.
 */
export const normalizeTasksForProject = (
  rawTasks: BackendTask[],
  projectId: string | number,
): TaskWithPassMeta[] => {
  if (!Array.isArray(rawTasks)) return [];
  const targetPid = normalizeProjectIdValue(projectId);
  const seen = new Set<string>();
  const result: TaskWithPassMeta[] = [];

  for (const raw of rawTasks) {
    if (!raw || typeof raw !== "object") continue;
    const mapped = mapBackendTaskToFrontend(raw);
    const mappedPid = normalizeProjectIdValue(mapped.projectId);
    if (mappedPid && targetPid && mappedPid !== targetPid) {
      continue;
    }
    const taskKey = String(mapped.id);
    if (seen.has(taskKey)) continue;
    seen.add(taskKey);
    const resolvedPid =
      mapped.projectId !== null && mapped.projectId !== undefined
        ? mapped.projectId
        : !Number.isNaN(Number(projectId))
          ? Number(projectId)
          : null;
    result.push({ ...mapped, projectId: resolvedPid });
  }

  return result;
};

/**
 * Deduplicates and merges task arrays by task ID while preserving resolved projectId metadata.
 */
export const mergeTasksPreservingProject = (
  primaryTasks: TaskWithPassMeta[],
  supplementaryTasks: TaskWithPassMeta[],
): TaskWithPassMeta[] => {
  const byId = new Map<string, TaskWithPassMeta>();
  for (const t of supplementaryTasks) {
    if (!t) continue;
    byId.set(String(t.id), t);
  }
  for (const t of primaryTasks) {
    if (!t) continue;
    const key = String(t.id);
    const existing = byId.get(key);
    byId.set(key, {
      ...(existing || {}),
      ...t,
      projectId: t.projectId ?? existing?.projectId ?? null,
    });
  }
  return Array.from(byId.values()).sort((a: any, b: any) => {
    const dateA = new Date(a.created_at || a.createdAt || 0).getTime();
    const dateB = new Date(b.created_at || b.createdAt || 0).getTime();
    return dateB - dateA;
  });
};

const formatDisplayDate = (date?: string | null) => {
  if (!date) return "No deadline";
  return formatCalendarYMD(date, "MMM dd, yyyy", "No deadline");
};

const getStatusBadge = (status: BaseTask["status"] | string) => {
  const s = typeof status === "string" ? status.toLowerCase().trim().replace(/[-_\s]+/g, "") : status;

  const getStatusInfo = (type: string) => {
    switch (type) {
      case "completed":
      case "done":
        return { label: "Completed", color: "bg-emerald-500", text: "text-black dark:text-white" };
      case "inprogress":
      case "active":
      case "in-progress":
        return { label: "In Progress", color: "bg-blue-500", text: "text-black dark:text-white" };
      case "todo":
      case "pending":
        return { label: "To Do", color: "bg-slate-400", text: "text-black dark:text-white" };
      case "overdue":
        return { label: "Overdue", color: "bg-rose-500", text: "text-black dark:text-white" };
      case "cancelled":
      case "canceled":
        return { label: "Cancelled", color: "bg-red-500", text: "text-black dark:text-white" };
      default:
        return { label: String(status), color: "bg-slate-400", text: "text-black dark:text-white" };
    }
  };

  const info = getStatusInfo(s || "");

  return (
    <Badge
      variant="outline"
      className={cn(
        "gap-2 border-0 bg-transparent px-0 py-1 flex items-center w-fit shadow-none transition-all duration-200",
        info.text
      )}
      style={{}}
    >
      <div className={cn("h-2.5 w-2.5 rounded-full shrink-0 shadow-[0_0_8px_rgba(0,0,0,0.1)]", info.color)} />
      <span className="text-[14px] font-bold capitalize whitespace-nowrap">{info.label}</span>
    </Badge>
  );
};

const formatDateForInput = (date?: string | null) => {
  if (!date) return "";
  return extractCalendarYMD(date) || "";
};

const formatRoleLabel = (role?: UserRole) => {
  switch (role) {
    case "admin":
      return "Admin";
    case "hr":
      return "HR";
    case "manager":
      return "Manager";
    case "team_lead":
      return "Team Lead";
    case "employee":
      return "Employee";
    default:
      return undefined;
  }
};

// WhatsApp-style time formatting for comments
const getCommentTimeDisplay = (createdAt?: string): string => {
  if (!createdAt) return "";

  const commentYmd = formatInstantInIST(createdAt, "yyyy-MM-dd", "", { assumeNaiveIST: true });
  if (!commentYmd) return "";

  const todayYmd = getTodayISTYMD();
  const yesterdayYmd = addCalendarDaysYMD(todayYmd, -1);

  // If today, show time only
  if (commentYmd === todayYmd) {
    return formatInstantInIST(createdAt, "hh:mm a", "", { assumeNaiveIST: true });
  }

  // If yesterday, show "Yesterday"
  if (yesterdayYmd && commentYmd === yesterdayYmd) {
    return "Yesterday";
  }

  // If within last 7 days, show day name
  const weekCutoffYmd = addCalendarDaysYMD(todayYmd, -6);
  if (weekCutoffYmd && commentYmd > weekCutoffYmd && commentYmd <= todayYmd) {
    return formatInstantInIST(createdAt, "EEEE", "", { assumeNaiveIST: true });
  }

  // Otherwise show date
  return formatInstantInIST(createdAt, "MMM dd, yyyy", "", { assumeNaiveIST: true });
};

// Get date separator for WhatsApp-style grouping
const getDateSeparator = (createdAt?: string): string | null => {
  return getISTDateGroupLabel(createdAt, { olderPattern: "MMM dd, yyyy", assumeNaiveIST: true });
};

const TaskManagement: React.FC = () => {
  const { user } = useAuth();
  const { t } = useLanguage();
  const { toast } = useToast();
  const location = useLocation();
  const { addNotification } = useNotifications();
  const syncedTodayYMD = useISTTodayYMD();
  const lastISTDateRef = useRef<string>(syncedTodayYMD);
  const [tasks, setTasks] = useState<TaskWithPassMeta[]>([]);
  const [projects, setProjects] = useState<any[]>([]);
  const [isOverdueFilterActive, setIsOverdueFilterActive] = useState(false);

  const [isCreateDialogOpen, setIsCreateDialogOpen] = useState(false);
  const [createTaskImages, setCreateTaskImages] = useState<TemporaryTaskImage[]>([]);
  const [createTaskImageError, setCreateTaskImageError] = useState<string | null>(null);
  const [createUploadProgress, setCreateUploadProgress] = useState<{
    completed: number;
    total: number;
    phaseLabel?: string;
  } | null>(null);
  const [pendingCreateRetryState, setPendingCreateRetryState] = useState<{
    failedTaskIds: number[];
    files: File[];
    errorMessage: string;
  } | null>(null);
  const [isRetryingCreateUploads, setIsRetryingCreateUploads] = useState(false);
  const [failedTaskAttachmentRetries, setFailedTaskAttachmentRetries] = useState<
    Record<string, { files: File[]; message: string; isRetrying?: boolean }>
  >({});
  const [selectedTaskDedicatedAttachments, setSelectedTaskDedicatedAttachments] =
    useState<TaskAttachmentOut[]>([]);
  const [isLoadingDedicatedAttachments, setIsLoadingDedicatedAttachments] =
    useState(false);
  const [taskAttachmentsError, setTaskAttachmentsError] = useState<string | null>(null);
  const [isUploadingTaskImages, setIsUploadingTaskImages] = useState(false);
  const [deletingAttachmentId, setDeletingAttachmentId] = useState<string | null>(null);
  const [downloadingAttachmentId, setDownloadingAttachmentId] = useState<string | null>(null);
  const [previewTaskImage, setPreviewTaskImage] = useState<TaskAttachmentItem | null>(null);
  const createTaskImagesRef = useRef<TemporaryTaskImage[]>([]);
  const taskAttachmentAbortRef = useRef<AbortController | null>(null);
  const taskAttachmentReqRef = useRef(0);
  const attachmentBlockedScopesRef = useRef<Map<string, 401 | 403 | 404>>(new Map());
  const [selectedTask, setSelectedTask] = useState<TaskWithPassMeta | null>(
    null,
  );
  const [filterStatus, setFilterStatus] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [viewMode, setViewMode] = useState<"list" | "grid">("list");
  const [projectViewMode, setProjectViewMode] = useState<"list" | "grid">("list");

  const [taskOwnershipFilter, setTaskOwnershipFilter] = useState<
    "all" | "received" | "created"
  >("received");
  const [selectedDepartmentFilter, setSelectedDepartmentFilter] =
    useState<string>("all");
  const [selectedProjectFilter, setSelectedProjectFilter] =
    useState<string>("all");
  const [isLoadingSelectedProjectTasks, setIsLoadingSelectedProjectTasks] =
    useState<boolean>(false);
  const [activeViewTab, setActiveViewTab] = useState<"all" | "project">("all");
  const [newTask, setNewTask] = useState({
    title: "",
    description: "",
    assignedTo: [] as string[],
    priority: "medium" as BaseTask["priority"],
    startDate: "",
    deadline: "",
    department: "",
    employeeId: "",
    projectId: "",
  });
  const [assigneeSearchQuery, setAssigneeSearchQuery] = useState("");

  // Handle auto-opening task creation dialog from navigation state
  useEffect(() => {
    if (location.state?.createFor) {
      const targetUserId = String(location.state.createFor);
      setNewTask((prev) => ({
        ...prev,
        assignedTo: [targetUserId],
      }));
      setIsCreateDialogOpen(true);

      // Clear location state to prevent dialog reopening on refresh
      window.history.replaceState({}, document.title);
    }
  }, [location.state]);

  const [assignRoleFilter, setAssignRoleFilter] = useState<"all" | UserRole>(
    "all",
  );
  const [departments, setDepartments] = useState<string[]>([]);
  const [showAllDepartments, setShowAllDepartments] = useState(true);
  const [employees, setEmployees] = useState<EmployeeSummary[]>([]);
  // Ref to read latest employees inside callbacks without causing re-creation
  const employeesRef = React.useRef<EmployeeSummary[]>([]);
  const [userCache, setUserCache] = useState<Map<string, EmployeeSummary>>(
    new Map(),
  );
  // Ref to always hold the latest userCache without causing useCallback dependency issues
  const userCacheRef = React.useRef<Map<string, EmployeeSummary>>(new Map());
  const [isLoadingTasks, setIsLoadingTasks] = useState(false);
  const [isProjectsLoading, setIsProjectsLoading] = useState(false);
  const projectsRef = React.useRef<any[]>([]);
  const selectedProjectRequestRef = React.useRef<number>(0);

  useEffect(() => {
    projectsRef.current = projects;
  }, [projects]);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const createTaskInFlightRef = React.useRef(false);
  const [updatingTaskId, setUpdatingTaskId] = useState<string | null>(null);
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<TaskWithPassMeta | null>(null);
  const [editTaskForm, setEditTaskForm] = useState({
    title: "",
    description: "",
    assignedTo: "",
    startDate: "",
    deadline: "",
    priority: "medium" as BaseTask["priority"],
    projectId: "",
  });
  const [isUpdatingTask, setIsUpdatingTask] = useState(false);
  const updateTaskInFlightRef = useRef(false);
  const [editExistingAttachments, setEditExistingAttachments] = useState<TaskAttachmentItem[]>([]);
  const [editOriginalDedicatedIds, setEditOriginalDedicatedIds] = useState<number[]>([]);
  const [editAttachmentsLoadSucceeded, setEditAttachmentsLoadSucceeded] = useState(false);
  const [isLoadingEditAttachments, setIsLoadingEditAttachments] = useState(false);
  const [editNewImages, setEditNewImages] = useState<TemporaryTaskImage[]>([]);
  const editNewImagesRef = useRef<TemporaryTaskImage[]>([]);
  const [editPendingDeleteIds, setEditPendingDeleteIds] = useState<string[]>([]);
  const [editAttachmentError, setEditAttachmentError] = useState<string | null>(null);
  const [editUploadProgress, setEditUploadProgress] = useState<{
    completed: number;
    total: number;
    phaseLabel?: string;
  } | null>(null);
  const [confirmDeleteEditAttachment, setConfirmDeleteEditAttachment] =
    useState<TaskAttachmentItem | null>(null);
  const [confirmRemoveAllEditAttachmentsOpen, setConfirmRemoveAllEditAttachmentsOpen] =
    useState(false);
  const editAttachmentRequestRef = useRef(0);
  const [deletingTaskId, setDeletingTaskId] = useState<string | null>(null);
  const [isPassDialogOpen, setIsPassDialogOpen] = useState(false);
  const [passTaskTarget, setPassTaskTarget] = useState<TaskWithPassMeta | null>(
    null,
  );
  const [passAssignee, setPassAssignee] = useState("");
  const [passNote, setPassNote] = useState("");
  const [isPassingTask, setIsPassingTask] = useState(false);
  const [taskHistory, setTaskHistory] = useState<
    Record<string, TaskHistoryEntry[]>
  >({});
  const [isFetchingHistory, setIsFetchingHistory] = useState<string | null>(
    null,
  );

  // Pass History Dialog State
  const [isPassHistoryDialogOpen, setIsPassHistoryDialogOpen] = useState(false);
  const [passHistoryTask, setPassHistoryTask] =
    useState<TaskWithPassMeta | null>(null);

  // Reassign Dialog State
  const [isReassignDialogOpen, setIsReassignDialogOpen] = useState(false);
  const [reassignTask, setReassignTask] = useState<TaskWithPassMeta | null>(
    null,
  );
  const [reassignForm, setReassignForm] = useState({
    title: "",
    description: "",
    assignedTo: "",
    startDate: "",
    deadline: "",
    priority: "medium" as BaseTask["priority"],
    projectId: "",
  });

  const [isReassigning, setIsReassigning] = useState(false);

  // Task Comments State
  const [taskComments, setTaskComments] = useState<TaskCommentOut[]>([]);
  const [newComment, setNewComment] = useState("");
  const [isLoadingComments, setIsLoadingComments] = useState(false);
  const [isPostingComment, setIsPostingComment] = useState(false);
  const postingCommentInFlightRef = React.useRef(false);
  const uploadingTaskImagesInFlightRef = React.useRef(false);
  const [editingCommentId, setEditingCommentId] = useState<number | null>(null);
  const [editingCommentText, setEditingCommentText] = useState("");
  const [editingCommentFile, setEditingCommentFile] = useState<File | null>(null);
  const [isSavingCommentEdit, setIsSavingCommentEdit] = useState(false);
  const editingCommentIdRef = React.useRef<number | null>(null);
  const commentMutationSeqRef = React.useRef(0);
  const activeTaskCommentsIdRef = React.useRef<number | null>(null);
  const commentSyncInFlightRef = React.useRef(false);
  const commentPollAbortRef = React.useRef<AbortController | null>(null);
  const commentPollTimerRef = React.useRef<number | null>(null);
  const commentBlockedScopesRef = React.useRef<Map<string, 403 | 404>>(new Map());
  const commentConsecutiveFailuresRef = React.useRef(0);
  const editAttachmentAbortRef = React.useRef<AbortController | null>(null);
  const editCommentFileInputRef = React.useRef<HTMLInputElement>(null);

  useEffect(() => {
    editingCommentIdRef.current = editingCommentId;
  }, [editingCommentId]);

  const [attachedFiles, setAttachedFiles] = useState<File[]>([]);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const commentsEndRef = React.useRef<HTMLDivElement>(null);

  // Export states
  const [isExportDialogOpen, setIsExportDialogOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState<"pdf">("pdf");
  const [exportPeriodType, setExportPeriodType] = useState<
    "all" | "monthly" | "quarterly" | "custom"
  >("all");
  const [exportMonth, setExportMonth] = useState<string>(
    String(getISTYearMonthDay().month),
  );
  const [exportQuarter, setExportQuarter] = useState<string>("1");
  const [exportYear, setExportYear] = useState<string>(
    String(getISTYearMonthDay().year),
  );
  const [exportStartDate, setExportStartDate] = useState("");
  const [exportEndDate, setExportEndDate] = useState("");
  const [exportStatusFilter, setExportStatusFilter] = useState<string>("all");
  const [exportDepartmentFilter, setExportDepartmentFilter] =
    useState<string>("all");
  const [isExporting, setIsExporting] = useState(false);
  const [isProjectExporting, setIsProjectExporting] = useState(false);
  const [isExportMenuOpen, setIsExportMenuOpen] = useState(false);
  const [isTaskReportExportOpen, setIsTaskReportExportOpen] = useState(false);
  const [isEmployeesLoading, setIsEmployeesLoading] = useState(false);
  const [employeeLoadError, setEmployeeLoadError] = useState<string | null>(null);
  const [projectLoadError, setProjectLoadError] = useState<string | null>(null);

  // Pagination states
  const [taskCurrentPage, setTaskCurrentPage] = useState(1);
  const [taskItemsPerPage, setTaskItemsPerPage] = useState(10);
  const [projectCurrentPage, setProjectCurrentPage] = useState(1);
  const [projectItemsPerPage, setProjectItemsPerPage] = useState(10);
  const [projectTaskPages, setProjectTaskPages] = useState<Record<string, number>>({});
  const [activeScopeError, setActiveScopeError] = useState(false);
  const [debugBranchId, setDebugBranchId] = useState(localStorage.getItem('branchId') || '');
  const [debugCompanyId, setDebugCompanyId] = useState(localStorage.getItem('companyId') || '');

  const toggleProject = useCallback((projectId: string | number) => {
    const targetPid = String(projectId);
    setProjects((prevProjects) =>
      prevProjects.map((p) =>
        String(p.project_id ?? p.id) === targetPid
          ? { ...p, isExpanded: !p.isExpanded }
          : p
      )
    );
    setProjectTaskPages((pages) => ({ ...pages, [targetPid]: 1 }));
  }, []);

  const handleProjectFilterChange = useCallback(async (projectIdValue: string) => {
    const normalized = projectIdValue && projectIdValue !== "all" ? String(projectIdValue) : "all";
    setSelectedProjectFilter(normalized);
    setTaskCurrentPage(1);
    setProjectCurrentPage(1);
    setProjectTaskPages(normalized !== "all" ? { [normalized]: 1 } : {});

    if (normalized === "all") {
      setIsLoadingSelectedProjectTasks(false);
      return;
    }

    // Automatically expand the selected project card in Project Tasks view
    setProjects((prev) =>
      prev.map((p) =>
        String(p.project_id ?? p.id) === normalized
          ? { ...p, isExpanded: true }
          : p
      )
    );

    const numericPid = Number(normalized);
    if (!Number.isFinite(numericPid) || numericPid <= 0) return;

    const reqId = ++selectedProjectRequestRef.current;
    setIsLoadingSelectedProjectTasks(true);
    try {
      const tasksData = await apiService.getProjectTasks(numericPid);
      if (selectedProjectRequestRef.current !== reqId) return;

      const rawList = Array.isArray(tasksData)
        ? tasksData
        : (tasksData as any)?.tasks || (tasksData as any)?.data || [];
      const projectTasks = normalizeTasksForProject(rawList, numericPid);

      setProjects((prev) =>
        prev.map((p) =>
          String(p.project_id ?? p.id) === normalized
            ? { ...p, tasks: projectTasks, task_count: projectTasks.length, isExpanded: true }
            : p
        )
      );

      setTasks((prev) => mergeTasksPreservingProject(projectTasks, prev));
    } catch (err) {
      console.error(`Failed to fetch tasks for project ${normalized}`, err);
    } finally {
      if (selectedProjectRequestRef.current === reqId) {
        setIsLoadingSelectedProjectTasks(false);
      }
    }
  }, []);

  useEffect(() => {
    createTaskImagesRef.current = createTaskImages;
  }, [createTaskImages]);

  useEffect(() => {
    editNewImagesRef.current = editNewImages;
  }, [editNewImages]);

  useEffect(() => {
    return () => {
      revokeTaskImages(createTaskImagesRef.current);
      revokeTaskImages(editNewImagesRef.current);
    };
  }, []);

  const clearCreateTaskImages = useCallback(() => {
    const toRevoke = createTaskImagesRef.current;
    createTaskImagesRef.current = [];
    setCreateTaskImages([]);
    revokeTaskImages(toRevoke);
    setCreateTaskImageError(null);
    setPreviewTaskImage((prevPreview) => {
      if (!prevPreview) return null;
      const isCreatePreview = toRevoke.some(
        (img) => img.id === prevPreview.id,
      );
      return isCreatePreview ? null : prevPreview;
    });
  }, []);

  const handleCreateDialogOpenChange = useCallback(
    (open: boolean) => {
      setIsCreateDialogOpen(open);
      if (!open) {
        clearCreateTaskImages();
        setCreateUploadProgress(null);
        setPendingCreateRetryState(null);
        setIsRetryingCreateUploads(false);
      }
    },
    [clearCreateTaskImages],
  );

  const handleAddCreateTaskImages = useCallback(
    (incomingFiles: FileList | File[]) => {
      const { accepted, errors } = validateTaskImageSelection(
        incomingFiles,
        createTaskImagesRef.current,
      );

      if (accepted.length > 0) {
        setCreateTaskImages((prev) => [...prev, ...accepted]);
      }

      if (errors.length > 0) {
        const errorText = errors.join(" ");
        setCreateTaskImageError(errorText);
        toast({
          title: "Image Upload Validation",
          description: errorText,
          variant: "destructive",
        });
      } else {
        setCreateTaskImageError(null);
      }
    },
    [toast],
  );

  const handleAddEditTaskNewImages = useCallback(
    (incomingFiles: FileList | File[]) => {
      const { accepted, errors } = validateTaskImageSelection(
        incomingFiles,
        editNewImagesRef.current,
      );

      if (accepted.length > 0) {
        setEditNewImages((prev) => [...prev, ...accepted]);
      }

      if (errors.length > 0) {
        const errorText = errors.join(" ");
        setEditAttachmentError(errorText);
        toast({
          title: "Image Upload Validation",
          description: errorText,
          variant: "destructive",
        });
      } else {
        setEditAttachmentError(null);
      }
    },
    [toast],
  );

  const handleRemoveEditTaskNewImage = useCallback((imageId: string) => {
    const target = editNewImagesRef.current.find((img) => img.id === imageId);
    setEditNewImages((prev) => prev.filter((img) => img.id !== imageId));
    if (target?.previewUrl) {
      URL.revokeObjectURL(target.previewUrl);
    }
    setPreviewTaskImage((prevPreview) =>
      prevPreview?.id === imageId ? null : prevPreview,
    );
    setEditAttachmentError(null);
  }, []);

  const handleRemoveCreateTaskImage = useCallback((imageId: string) => {
    const target = createTaskImagesRef.current.find((img) => img.id === imageId);
    setCreateTaskImages((prev) => prev.filter((img) => img.id !== imageId));
    if (target?.previewUrl) {
      URL.revokeObjectURL(target.previewUrl);
    }
    setPreviewTaskImage((prevPreview) =>
      prevPreview?.id === imageId ? null : prevPreview,
    );
    setCreateTaskImageError(null);
  }, []);

  const isCreateDisabled =
    !newTask.title.trim() ||
    !newTask.description.trim() ||
    !newTask.deadline ||
    newTask.assignedTo.length === 0 ||
    isSubmitting;

  const userId = useMemo(() => {
    if (user?.id === undefined || user?.id === null) return null;
    return String(user.id);
  }, [user?.id]);



  const normalizedUserRole = useMemo(
    () => normalizeRole(user?.role),
    [user?.role],
  );

  const canSeeAdminFilters = useMemo(() => {
    return ["admin", "hr", "manager", "team_lead"].includes(normalizedUserRole || "");
  }, [normalizedUserRole]);

  const [authToken, setAuthToken] = useState<string>(() => {
    const storedToken = localStorage.getItem("token") || "";
    if (!storedToken) return "";
    return storedToken.startsWith("Bearer ")
      ? storedToken
      : `Bearer ${storedToken}`;
  });

  useEffect(() => {
    if (
      normalizedUserRole === "admin" ||
      normalizedUserRole === "hr" ||
      normalizedUserRole === "manager" ||
      normalizedUserRole === "team_lead"
    ) {
      // Admin, HR, Manager, Team Lead default to "all" and can see other sections
      setTaskOwnershipFilter("all");
    } else {
      // Employee defaults to "received" section
      setTaskOwnershipFilter("received");
    }
  }, [normalizedUserRole]);

  useEffect(() => {
    const storedToken = localStorage.getItem("token") || "";
    if (!storedToken) {
      setAuthToken("");
      return;
    }
    setAuthToken(
      storedToken.startsWith("Bearer ") ? storedToken : `Bearer ${storedToken}`,
    );
  }, [user?.id]);

  const authorizedHeaders = useMemo(() => {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };

    if (authToken) {
      headers.Authorization = authToken;
    }

    return headers;
  }, [authToken]);

  // Keep userCacheRef in sync with userCache state
  useEffect(() => {
    userCacheRef.current = userCache;
  }, [userCache]);

  // Keep employeesRef in sync with employees state
  useEffect(() => {
    employeesRef.current = employees;
  }, [employees]);

  const fetchAndStoreHistory = useCallback(
    async (taskId: string) => {
      try {
        const data = await apiService.getTaskHistory(taskId);
        setTaskHistory((prev) => ({ ...prev, [taskId]: data }));

        // Update user cache with any potential names found in history details
        setUserCache((prev) => {
          const next = new Map(prev);
          let changed = false;

          data.forEach((entry: any) => {
            const d = entry.details;
            if (!d) return;

            const candidates: Array<{
              id: unknown;
              name: unknown;
              role: unknown;
              allowed: boolean;
            }> = [
              {
                id: entry.user_id,
                name: d.actor_name || d.user_name,
                role: d.actor_role,
                allowed: shouldResolveHistoryUserField(entry.action, "actor", entry.user_id),
              },
              {
                id: d.from,
                name: d.from_name,
                role: d.from_role,
                allowed: shouldResolveHistoryUserField(entry.action, "from", d.from),
              },
              {
                id: d.to,
                name: d.to_name,
                role: d.to_role,
                allowed: shouldResolveHistoryUserField(entry.action, "to", d.to),
              },
            ];

            candidates.forEach(({ id, name, role, allowed }) => {
              if (allowed && id && name && isNaN(Number(name))) {
                const sid = String(id).trim();
                const existing = next.get(sid);
                if (!existing || (existing.name !== name && (existing.name.includes('#') || existing.name === sid))) {
                  next.set(sid, {
                    userId: sid,
                    employeeId: existing?.employeeId || "",
                    name: String(name),
                    email: existing?.email || "",
                    role:
                      typeof role === "string" && role.trim().length > 0
                        ? normalizeRole(role)
                        : (existing?.role || "employee")
                  });
                  changed = true;
                }
              }
            });
          });
          return changed ? next : prev;
        });

        // Also fetch details only for genuinely unresolved numeric employee IDs in history
        const unresolvedIds = new Set<string>();
        data.forEach((entry: any) => {
          const checkFields: Array<{ field: 'actor' | 'from' | 'to'; val: unknown }> = [
            { field: 'actor', val: entry.user_id },
            { field: 'from', val: entry.details?.from },
            { field: 'to', val: entry.details?.to },
          ];
          checkFields.forEach(({ field, val }) => {
            if (!shouldResolveHistoryUserField(entry.action, field, val)) {
              return;
            }
            const sid = String(val).trim();
            const knownInEmployees = employeesRef.current.some((e) => e.userId === sid);
            if (!knownInEmployees && !userCacheRef.current.has(sid)) {
              unresolvedIds.add(sid);
            }
          });
        });

        if (unresolvedIds.size > 0) {
          unresolvedIds.forEach(async (id) => {
            try {
              const userData = await apiService.getEmployeeById(id);
              if (userData && userData.name) {
                setUserCache(prev => {
                  const next = new Map(prev);
                  next.set(String(id), {
                    userId: String(id),
                    employeeId: userData.employee_id || "",
                    name: userData.name,
                    email: userData.email || "",
                    role: normalizeRole(userData.role) || "employee"
                  });
                  return next;
                });
              }
            } catch {
              // Permanently unavailable or unauthorized IDs are cached in apiService to prevent retry loops
            }
          });
        }
      } catch (error) {
        console.error("Failed to fetch task history", error);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  useEffect(() => {
    if (!selectedTask) return;
    const alreadyLoaded = taskHistory[selectedTask.id];
    if (!alreadyLoaded && authToken) {
      setIsFetchingHistory(selectedTask.id);
      fetchAndStoreHistory(selectedTask.id).finally(() =>
        setIsFetchingHistory(null),
      );
    }
  }, [authToken, fetchAndStoreHistory, selectedTask, taskHistory]);

  const fetchEmployees = useCallback(async () => {
    if (!authToken) {
      toast({
        title: "Authentication required",
        description: "Please log in again to load employees.",
        variant: "destructive",
      });
      return;
    }

    setIsEmployeesLoading(true);
    setEmployeeLoadError(null);
    try {
      // Now all roles including employee can fetch (at least their own list or filtered list if required)
      // Removed role check to allow employee role to load necessary data for task creation

      const data = await apiService.getEmployees();
      const formatted = data.map((emp: any) => ({
        userId: String(emp.user_id),
        employeeId: emp.employee_id ? String(emp.employee_id) : "",
        name: emp.name,
        email: emp.email,
        department: emp.department ?? undefined,
        role: normalizeRole(emp.role),
        photo_url: emp.photo_url ?? undefined,
      }));
      setEmployees(formatted);

      const uniqueDepartments = new Set<string>();
      formatted.forEach((emp) => {
        if (emp.department) {
          emp.department.split(",").forEach((d) => {
            const trimmed = d.trim();
            if (trimmed) uniqueDepartments.add(trimmed);
          });
        }
      });
      if (user?.department) {
        user.department.split(",").forEach((d) => {
          const trimmed = d.trim();
          if (trimmed) uniqueDepartments.add(trimmed);
        });
      }
      setDepartments(Array.from(uniqueDepartments));
    } catch (error: any) {
      console.error("Failed to fetch employees", error);

      const errorMessage = error.message || "";
      setEmployeeLoadError(errorMessage || "Unable to load employees from server.");
      if (error.status === 409 || errorMessage.includes("409") || errorMessage.includes("Scope conflict") || errorMessage.includes("Multiple company")) {
        setActiveScopeError(true);
      }

      if (normalizedUserRole && normalizedUserRole !== "employee") {
        toast({
          title: "Employee fetch failed",
          description: error.message || "Unable to load employees from server.",
          variant: "destructive",
        });
      }
    } finally {
      setIsEmployeesLoading(false);
    }
  }, [
    authToken,
    authorizedHeaders,
    toast,
    user?.department,
    normalizedUserRole,
  ]);

  const fetchTasks = useCallback(async () => {
    if (!userId) return;
    if (!authToken) {
      setTasks([]);
      toast({
        title: "Authentication required",
        description: "Please log in again to load your tasks.",
        variant: "destructive",
      });
      return;
    }
    setIsLoadingTasks(true);
    try {
      const data: BackendTask[] = await apiService.getMyTasks();

      // Update user cache with names and roles provided in task data
      setUserCache((prev) => {
        const next = new Map(prev);
        let changed = false;
        data.forEach((t) => {
          if (t.assigned_to && t.assigned_to_name) {
            const tid = String(t.assigned_to);
            // Find employee in list for role lookup
            const employeeFromList = employeesRef.current.find(
              (emp) => emp.userId === tid,
            );

            // Prioritize: backend role (from API) > employees list role > existing cache role
            // Only default to 'employee' if we truly have no role information
            let assignedToRole: UserRole | undefined;
            if (t.assigned_to_role) {
              // Backend provided role - use it (most reliable)
              assignedToRole = normalizeRole(t.assigned_to_role);
            } else if (employeeFromList?.role) {
              // Use role from employees list
              assignedToRole = employeeFromList.role;
            } else if (prev.get(tid)?.role) {
              // Use existing cached role
              assignedToRole = prev.get(tid)!.role;
            }
            // Don't default to 'employee' - let it be undefined if we don't know

            // Always update if role changed or user doesn't exist
            const existing = next.get(tid);
            if (
              !existing ||
              (assignedToRole && existing.role !== assignedToRole) ||
              (!existing.role && assignedToRole)
            ) {
              next.set(tid, {
                userId: tid,
                employeeId:
                  existing?.employeeId || employeeFromList?.employeeId || "",
                name: t.assigned_to_name,
                email: existing?.email || employeeFromList?.email || "",
                role: assignedToRole || existing?.role || "employee", // Only use employee as last resort
              });
              changed = true;
            }
          }
          if (t.assigned_by && t.assigned_by_name) {
            const bid = String(t.assigned_by);
            // Find employee in list for role lookup
            const employeeFromList = employeesRef.current.find(
              (emp) => emp.userId === bid,
            );

            // Prioritize: backend role (from API) > employees list role > existing cache role
            // Only default to 'employee' if we truly have no role information
            let assignedByRole: UserRole | undefined;
            if (t.assigned_by_role) {
              // Backend provided role - use it (most reliable)
              assignedByRole = normalizeRole(t.assigned_by_role);
            } else if (employeeFromList?.role) {
              // Use role from employees list
              assignedByRole = employeeFromList.role;
            } else if (prev.get(bid)?.role) {
              // Use existing cached role
              assignedByRole = prev.get(bid)!.role;
            }
            // Don't default to 'employee' - let it be undefined if we don't know

            // Always update if role changed or user doesn't exist
            const existing = next.get(bid);
            if (
              !existing ||
              (assignedByRole && existing.role !== assignedByRole) ||
              (!existing.role && assignedByRole)
            ) {
              next.set(bid, {
                userId: bid,
                employeeId:
                  existing?.employeeId || employeeFromList?.employeeId || "",
                name: t.assigned_by_name,
                email: existing?.email || employeeFromList?.email || "",
                role: assignedByRole || existing?.role || "employee", // Only use employee as last resort
              });
              changed = true;
            }
          }
        });
        return changed ? next : prev;
      });

      const converted = data.map(mapBackendTaskToFrontend);

      const sortedTasks = [...converted].sort((a: any, b: any) => {
        const dateA = new Date(a.created_at || a.createdAt || 0).getTime();
        const dateB = new Date(b.created_at || b.createdAt || 0).getTime();
        return dateB - dateA;
      });

      const existingProjectTasks = projectsRef.current.flatMap((p) =>
        Array.isArray(p?.tasks) ? p.tasks : [],
      );
      setTasks((prev) =>
        mergeTasksPreservingProject(sortedTasks, [
          ...prev.filter((t) => t.projectId !== null && t.projectId !== undefined),
          ...existingProjectTasks,
        ]),
      );

      setTaskHistory({});
      await Promise.all(
        sortedTasks.map((task) => fetchAndStoreHistory(task.id)),
      );
    } catch (error) {
      console.error("Failed to fetch tasks", error);
      toast({
        title: "Task fetch failed",
        description: "Unable to load tasks from server.",
        variant: "destructive",
      });
    } finally {
      setIsLoadingTasks(false);
    }
  }, [
    authToken,
    authorizedHeaders,
    fetchAndStoreHistory,
    toast,
    userId,
  ]);

  useEffect(() => {
    fetchEmployees();
    setIsProjectsLoading(true);
    setProjectLoadError(null);
    apiService.getProjects().then(async data => {
      const projectList = Array.isArray(data) ? data : (data as any)?.projects || (data as any)?.data || [];
      const normalizedProjects = await Promise.all(projectList.map(async (p: any) => {
        let members = p.members || [];
        let projectTasks: any[] = [];
        const pid = p.project_id || p.id;

        if (pid) {
          try {
            // Fetch members if not present
            if (!members.length) {
              members = await apiService.getProjectMembers(pid);
            }
            // Fetch tasks specifically linked to this project
            const tasksData = await apiService.getProjectTasks(pid);
            const rawProjectTasks = Array.isArray(tasksData)
              ? tasksData
              : (tasksData as any)?.tasks || (tasksData as any)?.data || [];
            projectTasks = normalizeTasksForProject(rawProjectTasks, pid);
          } catch (e) {
            console.error(`Failed to fetch supplementary data for project ${pid}`, e);
          }
        }

        return {
          ...p,
          project_id: pid,
          name: p.name || "Untitled Project",
          task_count: projectTasks.length || p.task_count || 0,
          members: Array.isArray(members) ? members : [],
          tasks: projectTasks,
          isExpanded: false,
        };
      }));

      setProjects(normalizedProjects);

      // Immediately populate userCache with whatever name/role data the project member
      // API already returned. This avoids "Member #X" placeholders in the Assign To list.
      // Tries multiple common field name variants since different APIs shape member objects differently.
      const memberEntries: Array<[string, EmployeeSummary]> = [];
      normalizedProjects.forEach((p) => {
        (p.members || []).forEach((m: any) => {
          const id = String(m.user_id || m.userId || m.id || "");
          if (!id || id === "undefined") return;
          // Try every common field name variant for the member's full name
          const name =
            m.name ||
            m.user_name ||
            m.full_name ||
            m.employee_name ||
            m.display_name ||
            (m.first_name
              ? `${m.first_name}${m.last_name ? ` ${m.last_name}` : ""}`.trim()
              : "");
          if (name) {
            memberEntries.push([id, {
              userId: id,
              employeeId: m.employee_id || m.employeeId || "",
              name,
              email: m.email || m.user_email || "",
              role: normalizeRole(m.role || m.user_role || m.member_role) || "employee",
              department: m.department || undefined,
              photo_url: m.photo_url || m.avatar || m.profile_photo || undefined,
            }]);
          }
        });
      });
      if (memberEntries.length > 0) {
        setUserCache((prev) => {
          const next = new Map(prev);
          memberEntries.forEach(([id, emp]) => {
            const existing = next.get(id);
            if (!existing || existing.name?.startsWith("Member #")) {
              next.set(id, emp);
            }
          });
          return next;
        });
      }

      // Also merge all project tasks into the main tasks state preserving projectId attribution
      const allProjectTasks = normalizedProjects.flatMap((p) => p.tasks || []);
      if (allProjectTasks.length > 0) {
        setTasks((prev) => mergeTasksPreservingProject(prev, allProjectTasks));
      }
    }).catch((err: unknown) => {
      console.error("Failed to fetch projects", err);
      setProjectLoadError(err instanceof Error ? err.message : "Unable to load projects from server.");
    })
      .finally(() => setIsProjectsLoading(false));
  }, [fetchEmployees]);

  useEffect(() => {
    fetchTasks();
  }, [fetchTasks]);

  useEffect(() => {
    if (!syncedTodayYMD || syncedTodayYMD === lastISTDateRef.current) {
      return;
    }
    lastISTDateRef.current = syncedTodayYMD;
    if (!userId || !authToken) return;
    void fetchTasks();
  }, [syncedTodayYMD, userId, authToken, fetchTasks]);

  // Check if user can assign tasks to others
  const canAssignTasks = () => {
    if (!normalizedUserRole) return false;
    // All roles including 'employee' should be able to create tasks (perhaps for self)
    // following the latest feedback that even employees should be able to create tasks
    return ["admin", "hr", "manager", "team_lead", "employee"].includes(
      normalizedUserRole,
    );
  };

  const extendedEmployees = useMemo(() => {
    if (!userId || !user) return employees;
    const exists = employees.some((emp) => emp.userId === userId);
    if (exists) return employees;
    return [
      ...employees,
      {
        userId,
        employeeId: "",
        name: user.name,
        email: user.email,
        department: user.department || undefined,
        role: normalizedUserRole,
      },
    ];
  }, [employees, user, userId, normalizedUserRole]);

  const employeeProjectMates = useMemo(() => {
    const mates = new Set<string>();
    if (!userId || normalizedUserRole !== "employee") return mates;
    projects.forEach(p => {
      const isMember = p.members?.some((m: any) => String(m.user_id || m.userId || m.id) === String(userId));
      if (isMember) {
        p.members?.forEach((m: any) => {
          const id = String(m.user_id || m.userId || m.id);
          if (id && id !== "undefined") mates.add(id);
        });
      }
    });
    return mates;
  }, [projects, userId, normalizedUserRole]);

  const assignableEmployees = useMemo(() => {
    if (!user || !userId) return [];

    const currentIndex = ROLE_ORDER.indexOf(normalizedUserRole);

    return extendedEmployees.filter((emp) => {
      // Always allow self
      if (emp.userId === userId) return true;

      // 1. Role Hierarchy Check
      const targetIndex = ROLE_ORDER.indexOf(emp.role);

      const isProjectMateEmployee =
        normalizedUserRole === "employee" &&
        employeeProjectMates.has(String(emp.userId));

      // Only allow assigning to lower hierarchy (higher index in ROLE_ORDER index)
      // Exception: Employees can assign to their project peers
      if (
        currentIndex !== -1 &&
        targetIndex !== -1 &&
        targetIndex <= currentIndex &&
        !isProjectMateEmployee
      ) {
        return false;
      }

      // 2. Department Check (for Manager/Team Lead if applicable)
      if (
        (normalizedUserRole === "manager" ||
          normalizedUserRole === "team_lead") &&
        !showAllDepartments
      ) {
        const managerDepts = (user.department || "")
          .split(",")
          .map((d) => d.trim().toLowerCase())
          .filter(Boolean);
        const empDepts = (emp.department || "")
          .split(",")
          .map((d) => d.trim().toLowerCase())
          .filter(Boolean);

        const sameDepartment =
          managerDepts.length === 0 ||
          empDepts.length === 0 ||
          empDepts.some((ed) => managerDepts.includes(ed));

        if (!sameDepartment) return false;
      }

      return true;
    });
  }, [extendedEmployees, user, userId, normalizedUserRole, showAllDepartments, employeeProjectMates]);

  const passEligibleEmployees = useMemo(() => {
    if (!user || !userId) return [] as EmployeeSummary[];
    const currentIndex = ROLE_ORDER.indexOf(normalizedUserRole);
    let eligible = extendedEmployees.filter((emp) => {
      // Filter out current user (self)
      if (emp.userId === userId || String(emp.userId) === String(userId))
        return false;

      const targetIndex = ROLE_ORDER.indexOf(emp.role);
      if (targetIndex === -1) return false;

      const isProjectMateEmployee =
        normalizedUserRole === "employee" &&
        employeeProjectMates.has(String(emp.userId));

      // Can only pass to lower hierarchy (higher index in ROLE_ORDER)
      if (targetIndex <= currentIndex && !isProjectMateEmployee) return false;

      // Non-admin users can only pass within their department
      if (normalizedUserRole !== "admin") {
        const managerDepts = (user.department || "")
          .split(",")
          .map((d) => d.trim().toLowerCase())
          .filter(Boolean);
        const empDepts = (emp.department || "")
          .split(",")
          .map((d) => d.trim().toLowerCase())
          .filter(Boolean);

        const hasOverlap =
          managerDepts.length === 0 ||
          empDepts.length === 0 ||
          empDepts.some((ed) => managerDepts.includes(ed));

        if (!hasOverlap && !isProjectMateEmployee) return false;
      }
      return true;
    });

    if (passTaskTarget?.projectId) {
      const selectedProject = projects.find(p => String(p.project_id || p.id) === String(passTaskTarget.projectId));
      if (selectedProject?.members) {
        const memberIds = selectedProject.members.map((m: any) => String(m.user_id || m.userId || m.id || ''));
        eligible = eligible.filter(emp => memberIds.includes(String(emp.userId)));
      }
    }

    return eligible;
  }, [extendedEmployees, user, userId, normalizedUserRole, employeeProjectMates, passTaskTarget?.projectId, projects]);

  // Group pass eligible employees by department with role hierarchy
  const passEligibleByDepartment = useMemo(() => {
    const grouped = new Map<string, EmployeeSummary[]>();

    passEligibleEmployees.forEach((emp) => {
      const dept = emp.department || "No Department";
      if (!grouped.has(dept)) {
        grouped.set(dept, []);
      }
      grouped.get(dept)!.push(emp);
    });

    // Sort employees within each department by role hierarchy
    // Include 'admin' in the role order for proper sorting
    const roleOrder: UserRole[] = [
      "admin",
      "hr",
      "manager",
      "team_lead",
      "employee",
    ];
    grouped.forEach((employees, dept) => {
      employees.sort((a, b) => {
        const aIndex = roleOrder.indexOf(a.role);
        const bIndex = roleOrder.indexOf(b.role);
        // Handle roles not in the list (put them at the end)
        const aPos = aIndex === -1 ? roleOrder.length : aIndex;
        const bPos = bIndex === -1 ? roleOrder.length : bIndex;

        if (aPos !== bPos) {
          return aPos - bPos;
        }
        // If same role, sort alphabetically by name
        return a.name.localeCompare(b.name);
      });
    });

    // Sort departments alphabetically
    return new Map(
      [...grouped.entries()].sort((a, b) => a[0].localeCompare(b[0])),
    );
  }, [passEligibleEmployees]);

  const assignableDepartments = useMemo(() => {
    if (!user || !userId) return departments;
    // Admin and HR can select any department
    if (normalizedUserRole === "admin" || normalizedUserRole === "hr")
      return departments;
    if (!user.department) return departments;
    const userDepts = user.department.split(",").map((d) => d.trim());
    return departments.filter((dept) => userDepts.includes(dept));
  }, [departments, user, userId, normalizedUserRole]);


  const employeesById = useMemo(() => {
    const map = new Map<string, EmployeeSummary>();
    employees.forEach((emp) => {
      map.set(emp.userId, emp);
    });
    // Add cached users (including admin)
    userCache.forEach((user, userId) => {
      if (!map.has(userId)) {
        map.set(userId, user);
      }
    });
    if (user && userId && !map.has(userId)) {
      map.set(userId, {
        userId,
        employeeId: "",
        name: user.name,
        email: user.email,
        department: user.department || undefined,
        role: normalizedUserRole,
      });
    }
    return map;
  }, [employees, user, userId, userCache, normalizedUserRole]);

  const isAdminUser = normalizedUserRole === "admin";

  const taskReportCompanyContextKey = useMemo(() => {
    const companySlug = localStorage.getItem("company_slug") || "";
    const companyId = String(
      user?.company_id ?? localStorage.getItem("companyId") ?? debugCompanyId ?? "",
    );
    const branchId = String(
      user?.branch_id ?? localStorage.getItem("branchId") ?? debugBranchId ?? "",
    );
    return `${userId ?? "anon"}|${normalizedUserRole ?? "none"}|${companySlug}|${companyId}|${branchId}`;
  }, [
    userId,
    normalizedUserRole,
    user?.company_id,
    user?.branch_id,
    debugCompanyId,
    debugBranchId,
  ]);

  const exportEmployeeOptions = useMemo(() => {
    if (!isAdminUser) return [];
    const mergedSources = [
      ...extendedEmployees,
      ...Array.from(userCache.values()),
      ...(user && userId
        ? [
            {
              userId,
              name: user.name,
              email: user.email,
              role: normalizedUserRole,
              department: user.department,
            },
          ]
        : []),
    ];
    return buildExportEmployeeOptions(mergedSources);
  }, [
    isAdminUser,
    extendedEmployees,
    userCache,
    user,
    userId,
    normalizedUserRole,
  ]);

  const exportProjectOptions = useMemo(() => {
    if (!isAdminUser) return [];
    return buildExportProjectOptions(projects);
  }, [isAdminUser, projects]);

  useEffect(() => {
    if (!isAdminUser && isTaskReportExportOpen) {
      setIsTaskReportExportOpen(false);
    }
  }, [isAdminUser, isTaskReportExportOpen]);

  const handleOpenTaskReportModal = useCallback(() => {
    if (!isAdminUser) {
      toast({
        title: "Access Denied",
        description: "Only Admin users are authorized to export task reports.",
        variant: "destructive",
      });
      return;
    }
    setIsExportMenuOpen(false);
    if (employees.length === 0 && !isEmployeesLoading) {
      fetchEmployees();
    }
    window.setTimeout(() => {
      setIsTaskReportExportOpen(true);
    }, 0);
  }, [
    isAdminUser,
    toast,
    employees.length,
    isEmployeesLoading,
    fetchEmployees,
  ]);

  const handleOpenLegacyExportDialog = useCallback(() => {
    setIsExportMenuOpen(false);
    window.setTimeout(() => {
      setIsExportDialogOpen(true);
    }, 0);
  }, []);

  const getAssigneeLabel = useCallback(
    (assigneeId: string) => {
      if (!assigneeId) return "Self";
      if (userId && assigneeId === userId) {
        return user?.name || "Self";
      }
      const assignee = employeesById.get(assigneeId);
      if (assignee) {
        const identifier = assignee.employeeId || assignee.email;
        return `${assignee.name}${identifier ? ` (${identifier})` : ""}`;
      }
      return assigneeId;
    },
    [employeesById, user, userId],
  );

  const getAssignedByInfo = useCallback(
    (assignedById: string, role?: UserRole, directName?: string) => {
      if (!assignedById) {
        return { name: "Unknown", roleLabel: undefined };
      }

      // Priority 0: Direct name from backend task payload (assigned_by_name) - most reliable
      // But only if it's not just a numeric ID
      if (directName && isNaN(Number(directName))) {
        const assigner = employeesById.get(assignedById);
        const cachedUser = userCache.get(assignedById);
        const resolvedRole = role || assigner?.role || cachedUser?.role;
        return {
          name: directName,
          roleLabel: resolvedRole ? formatRoleLabel(resolvedRole) : undefined,
        };
      }

      // Priority 1: Backend-provided role from task (most reliable)
      if (role) {
        const assigner = employeesById.get(assignedById);
        const cachedUser = userCache.get(assignedById);
        const name =
          assigner?.name ||
          cachedUser?.name ||
          (userId && assignedById === userId ? user?.name : undefined) ||
          `User #${assignedById}`;
        const finalName =
          name === `User #${assignedById}` && userId && assignedById === userId
            ? user?.name || "Self"
            : name;
        return {
          name: finalName,
          roleLabel: formatRoleLabel(role),
        };
      }

      // Priority 2: Check employees list (authoritative source)
      const assigner = employeesById.get(assignedById);
      if (assigner) {
        return {
          name: assigner.name,
          roleLabel: formatRoleLabel(assigner.role),
        };
      }

      // Priority 3: Current user (if self)
      if (userId && assignedById === userId) {
        return {
          name: user?.name || "Self",
          roleLabel: formatRoleLabel(normalizedUserRole),
        };
      }

      // Priority 4: Check user cache (populated from backend task data)
      const cachedUser = userCache.get(assignedById);
      if (cachedUser && cachedUser.role) {
        return {
          name: cachedUser.name,
          roleLabel: formatRoleLabel(cachedUser.role),
        };
      }

      // If we can't determine role, don't show a default - show undefined
      // This prevents showing incorrect "Employee" for users who might be Managers, etc.
      return {
        name: cachedUser?.name || `User #${assignedById}`,
        roleLabel: undefined,
      };
    },
    [employeesById, user?.name, userId, userCache, normalizedUserRole],
  );

  const getAssignedToInfo = useCallback(
    (assignedToId: string, role?: UserRole, directName?: string) => {
      if (!assignedToId) {
        return { name: "Unassigned", roleLabel: undefined };
      }

      // Priority 0: Direct name from backend task payload (assigned_to_name) - most reliable
      // But only if it's not just a numeric ID
      if (directName && isNaN(Number(directName))) {
        const assignee = employeesById.get(assignedToId);
        const cachedUser = userCache.get(assignedToId);
        const resolvedRole = role || assignee?.role || cachedUser?.role;
        return {
          name: directName,
          roleLabel: resolvedRole ? formatRoleLabel(resolvedRole) : undefined,
        };
      }

      // Priority 1: Backend-provided role from task (most reliable)
      if (role) {
        const assignee = employeesById.get(assignedToId);
        const cachedUser = userCache.get(assignedToId);
        const name =
          assignee?.name ||
          cachedUser?.name ||
          (userId && assignedToId === userId ? user?.name : undefined) ||
          `User #${assignedToId}`;
        const finalName =
          name === `User #${assignedToId}` && userId && assignedToId === userId
            ? user?.name || "Self"
            : name;
        return {
          name: finalName,
          roleLabel: formatRoleLabel(role),
        };
      }

      // Priority 2: Check employees list (authoritative source)
      const assignee = employeesById.get(assignedToId);
      if (assignee) {
        return {
          name: assignee.name,
          roleLabel: formatRoleLabel(assignee.role),
        };
      }

      // Priority 3: Current user (if self)
      if (userId && assignedToId === userId) {
        return {
          name: user?.name || "Self",
          roleLabel: formatRoleLabel(normalizedUserRole),
        };
      }

      // Priority 4: Check user cache (populated from backend task data)
      const cachedUser = userCache.get(assignedToId);
      if (cachedUser && cachedUser.role) {
        return {
          name: cachedUser.name,
          roleLabel: formatRoleLabel(cachedUser.role),
        };
      }

      // If we can't determine role, don't show a default - show undefined
      // This prevents showing incorrect "Employee" for users who might be Managers, etc.
      return {
        name: cachedUser?.name || `User #${assignedToId}`,
        roleLabel: undefined,
      };
    },
    [employeesById, user?.name, userId, userCache, normalizedUserRole],
  );

  // Add current user to cache if they're an admin or not in employees list
  useEffect(() => {
    if (user && userId && !userCache.has(userId)) {
      setUserCache((prev) =>
        new Map(prev).set(userId, {
          userId,
          employeeId: "",
          name: user.name,
          email: user.email,
          department: user.department || undefined,
          role: normalizedUserRole,
        }),
      );
    }
  }, [user, userId, userCache, normalizedUserRole]);

  // Update user cache with correct roles from employees list when employees are loaded
  useEffect(() => {
    if (employees.length === 0) return;

    setUserCache((prev) => {
      const next = new Map(prev);
      let changed = false;

      // Update cached users with correct roles from employees list
      prev.forEach((cachedUser, cachedUserId) => {
        const employee = employees.find((emp) => emp.userId === cachedUserId);
        if (employee) {
          // Always update role from employees list if it exists (employees list is authoritative)
          if (cachedUser.role !== employee.role) {
            next.set(cachedUserId, {
              ...cachedUser,
              role: employee.role,
              name: employee.name, // Also update name in case it changed
              email: employee.email || cachedUser.email, // Update email if available
              employeeId: employee.employeeId || cachedUser.employeeId,
              department: employee.department || cachedUser.department,
            });
            changed = true;
          }
        }
      });

      // Add any employees that aren't in cache yet
      employees.forEach((emp) => {
        if (!next.has(emp.userId)) {
          next.set(emp.userId, {
            userId: emp.userId,
            employeeId: emp.employeeId,
            name: emp.name,
            email: emp.email,
            department: emp.department,
            role: emp.role,
            photo_url: emp.photo_url,
          });
          changed = true;
        }
      });

      return changed ? next : prev;
    });
  }, [employees]);

  // Fetch real names for project members that aren't yet in the employee list or cache
  // This resolves the "Member #X" placeholder names shown in the Assign To dropdown
  useEffect(() => {
    if (!projects.length || !authToken) return;
    const unresolvedIds = new Set<string>();
    projects.forEach((p) => {
      (p.members || []).forEach((m: any) => {
        const rawMemberId = m.user_id ?? m.userId ?? m.id;
        if (!isValidNumericEmployeeId(rawMemberId)) return;
        const id = String(rawMemberId).trim();
        const fromEmp = employeesRef.current.find((e) => e.userId === id);
        const fromCache = userCacheRef.current.get(id);
        // Only fetch if we have no name or have a placeholder fallback name
        if (!fromEmp && (!fromCache?.name || fromCache.name.startsWith("Member #"))) {
          unresolvedIds.add(id);
        }
      });
    });
    if (unresolvedIds.size === 0) return;
    unresolvedIds.forEach(async (id) => {
      try {
        const userData = await apiService.getEmployeeById(id);
        if (userData?.name) {
          setUserCache((prev) => {
            const next = new Map(prev);
            next.set(id, {
              userId: id,
              employeeId: userData.employee_id || "",
              name: userData.name,
              email: userData.email || "",
              role: normalizeRole(userData.role) || "employee",
              department: userData.department || undefined,
              photo_url: userData.photo_url || undefined,
            });
            return next;
          });
        }
      } catch {
        // Silently ignore fetch errors for individual members
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projects, authToken]); // Uses refs (userCacheRef, employeesRef) to avoid stale closure loops
  useEffect(() => {
    if (!user || !userId || !isCreateDialogOpen) return;
    if (!newTask.assignedTo.length) {
      setNewTask((prev) => ({
        ...prev,
        assignedTo: [userId],
        department: "", // Default to "All Departments" as requested
      }));
    }
  }, [isCreateDialogOpen, newTask.assignedTo.length, user, userId]);

  useEffect(() => {
    if (!user || !userId) return;
    const currentAssigneeId = newTask.assignedTo[0];
    const assignee = currentAssigneeId
      ? employeesById.get(currentAssigneeId)
      : null;

    // Auto-update department only if it's currently empty and an assignee is chosen.
    // If the user has manually selected a department, we respect that choice.
    let nextDepartment = newTask.department;
    if (!newTask.department && assignee && assignee.userId !== userId) {
      nextDepartment = assignee.department || user.department || "";
    }

    const nextEmployeeId = assignee?.employeeId || "";

    if (
      newTask.department !== nextDepartment ||
      newTask.employeeId !== nextEmployeeId
    ) {
      setNewTask((prev) => ({
        ...prev,
        department: nextDepartment,
        employeeId: nextEmployeeId,
      }));
    }
  }, [employeesById, newTask.assignedTo, user, userId]); // Removed department from dependency to avoid infinite loops and fight with user choice

  // Visibility helper for consistent role-based access
  const isTaskVisible = useCallback((task: TaskWithPassMeta) => {
    if (!userId || !user) return false;
    if (normalizedUserRole === "admin") return true;

    // Direct involvement
    if (String(task.assignedBy) === String(userId) ||
      task.assignedTo.some(id => String(id) === String(userId))) {
      return true;
    }

    // Project-based visibility: If user is a member of the project, they should see the task
    if (task.projectId && projects.length > 0) {
      const project = projects.find(p => String(p.project_id || p.id) === String(task.projectId));
      if (project && project.members?.some((m: any) => String(m.user_id || m.userId || m.id) === String(userId))) {
        return true;
      }
    }

    // Role-based organizational access
    if (normalizedUserRole === "manager" && user.department) {
      const userDepts = user.department.split(",").map(d => d.trim().toLowerCase());

      const creator = employees.find(emp => String(emp.userId) === String(task.assignedBy));
      const assignees = task.assignedTo.map(id => employees.find(emp => String(emp.userId) === String(id)));

      const creatorInDept = creator?.department?.split(",").some(d => userDepts.includes(d.trim().toLowerCase()));
      const anyAssigneeInDept = assignees.some(assignee =>
        assignee?.department?.split(",").some(d => userDepts.includes(d.trim().toLowerCase()))
      );

      if (creatorInDept || anyAssigneeInDept) return true;
    }

    if (normalizedUserRole === "team_lead" && user.department) {
      // Team leads see tasks within their department
      const userDepts = user.department.split(",").map(d => d.trim().toLowerCase());
      const creator = employees.find(emp => String(emp.userId) === String(task.assignedBy));
      const assignees = task.assignedTo.map(id => employees.find(emp => String(emp.userId) === String(id)));

      const creatorInDept = creator?.department?.split(",").some(d => userDepts.includes(d.trim().toLowerCase()));
      const anyAssigneeInDept = assignees.some(assignee =>
        assignee?.department?.split(",").some(d => userDepts.includes(d.trim().toLowerCase()))
      );

      if (creatorInDept || anyAssigneeInDept) return true;
    }

    if (normalizedUserRole === "hr") {
      return true;
    }

    return false;
  }, [userId, user, normalizedUserRole, employees, projects]);

  // Helper to check if task matches search query (title, description, assigner, or assignee)
  const checkTaskMatchesSearch = useCallback(
    (task: any, query: string) => {
      if (!query) return true;
      const q = query.toLowerCase().trim();
      if (!q) return true;

      // 1. Task ID (e.g. "#12" or "12")
      const rawIdQuery = q.startsWith("#") ? q.slice(1).trim() : q;
      if (rawIdQuery && String(task.id).toLowerCase() === rawIdQuery) {
        return true;
      }

      // 2. Title & Description
      if ((task.title || "").toLowerCase().includes(q)) return true;
      if ((task.description || "").toLowerCase().includes(q)) return true;

      // 3. Assigned By (Creator / Assigner name & details)
      if ((task.assignedByName || "").toLowerCase().includes(q)) return true;
      const assignedByInfo = getAssignedByInfo(
        task.assignedBy,
        task.assignedByRole,
        task.assignedByName,
      );
      if (assignedByInfo?.name && assignedByInfo.name.toLowerCase().includes(q)) {
        return true;
      }
      const assigner = employeesById.get(String(task.assignedBy));
      if (assigner) {
        if (assigner.name && assigner.name.toLowerCase().includes(q)) return true;
        if (assigner.email && assigner.email.toLowerCase().includes(q)) return true;
        if (assigner.employeeId && assigner.employeeId.toLowerCase().includes(q)) return true;
      }

      // 4. Assigned To (Assignee name & details)
      if ((task.assignedToName || "").toLowerCase().includes(q)) return true;

      const assignedToIds: any[] = Array.isArray(task.assignedTo)
        ? task.assignedTo
        : task.assignedTo !== undefined && task.assignedTo !== null
          ? [task.assignedTo]
          : [];

      for (const toId of assignedToIds) {
        const toIdStr = String(toId);
        const assignedToInfo = getAssignedToInfo(
          toIdStr,
          task.assignedToRole,
          task.assignedToName,
        );
        if (assignedToInfo?.name && assignedToInfo.name.toLowerCase().includes(q)) {
          return true;
        }

        const assignee = employeesById.get(toIdStr);
        if (assignee) {
          if (assignee.name && assignee.name.toLowerCase().includes(q)) return true;
          if (assignee.email && assignee.email.toLowerCase().includes(q)) return true;
          if (assignee.employeeId && assignee.employeeId.toLowerCase().includes(q)) return true;
        }
      }

      return false;
    },
    [getAssignedByInfo, getAssignedToInfo, employeesById],
  );

  // Re-evaluate overdue status reactively against syncedTodayYMD (while strictly honoring backend boolean `is_overdue`)
  const resolvedTasks = useMemo(() => {
    return tasks.map((task) => {
      const effectiveStatus = resolveEffectiveTaskStatus(task, {
        todayISTOverride: syncedTodayYMD,
      });
      if (effectiveStatus === task.status) {
        return task;
      }
      return {
        ...task,
        status: effectiveStatus,
      };
    });
  }, [tasks, syncedTodayYMD]);

  useEffect(() => {
    setSelectedTask((prev) => {
      if (!prev) return null;
      const matched = resolvedTasks.find((t) => t.id === prev.id);
      if (matched) {
        if (
          matched.status === prev.status &&
          matched.is_overdue === prev.is_overdue &&
          matched.isOverdue === prev.isOverdue &&
          matched.deadline === prev.deadline &&
          matched.updatedAt === prev.updatedAt
        ) {
          return prev;
        }
        return matched;
      }
      const nextStatus = resolveEffectiveTaskStatus(prev, {
        todayISTOverride: syncedTodayYMD,
      });
      return nextStatus === prev.status ? prev : { ...prev, status: nextStatus };
    });
  }, [resolvedTasks, syncedTodayYMD]);

  // 1. Base Visibility & Search Filter (Status-independent)
  const baseVisibleTasks = useMemo(() => {
    return resolvedTasks.filter((task) => {
      const matchesSearch = checkTaskMatchesSearch(task, searchQuery);

      return matchesSearch && isTaskVisible(task);
    });
  }, [searchQuery, resolvedTasks, isTaskVisible, checkTaskMatchesSearch]);

  // 2. Ownership & Department Scoped Filter (Status-independent)
  const scopedTasks = useMemo(() => {
    let base = [...baseVisibleTasks];

    // Ownership filter
    if (taskOwnershipFilter === "created") {
      base = base.filter((task) => String(task.assignedBy) === String(userId));
    } else if (taskOwnershipFilter === "received") {
      base = base.filter((task) => task.assignedTo.some(id => String(id) === String(userId)));
    }

    // Project filter (strictly by projectId)
    if (selectedProjectFilter !== "all") {
      base = base.filter((task) => matchesSelectedProjectId(task, selectedProjectFilter));
    }

    // Department filter
    if (
      taskOwnershipFilter === "all" &&
      selectedDepartmentFilter !== "all" &&
      (normalizedUserRole === "admin" ||
        normalizedUserRole === "manager" ||
        normalizedUserRole === "hr" ||
        normalizedUserRole === "team_lead")
    ) {
      base = base.filter((task) => {
        const creator = employees.find((emp) => String(emp.userId) === String(task.assignedBy));
        const assignees = task.assignedTo.map((id) =>
          employees.find((emp) => String(emp.userId) === String(id)),
        );

        const creatorDepts =
          creator?.department?.split(",").map((d) => d.trim().toLowerCase()) || [];
        const anyAssigneeMatch = assignees.some((assignee) =>
          assignee?.department
            ?.split(",")
            .map((d) => d.trim().toLowerCase())
            .includes(selectedDepartmentFilter.toLowerCase()),
        );

        return (
          creatorDepts.includes(selectedDepartmentFilter.toLowerCase()) || anyAssigneeMatch
        );
      });
    }

    return base;
  }, [baseVisibleTasks, taskOwnershipFilter, selectedProjectFilter, selectedDepartmentFilter, userId, normalizedUserRole, employees]);

  // 3. Stats derived from scoped tasks
  const taskCountsByStatus = useMemo(() => {
    return {
      total: scopedTasks.length,
      todo: scopedTasks.filter((t: any) => t.status === "todo").length,
      inProgress: scopedTasks.filter((t: any) => t.status === "in-progress" || t.status === "Pending").length,
      completed: scopedTasks.filter((t: any) => t.status === "completed").length,
      overdue: scopedTasks.filter((t: any) => t.status === "overdue").length,
      cancelled: scopedTasks.filter((t: any) => t.status === "cancelled").length,
    };
  }, [scopedTasks]);

  // 4. Final Visible Tasks (Status + Sorting)
  const visibleTasks = useMemo(() => {
    let base = [...scopedTasks];

    // Status filter
    if (filterStatus !== "all") {
      base = base.filter((t) => t.status === filterStatus);
    }

    // Explicit Overdue filter
    if (isOverdueFilterActive) {
      base = base.filter((t) =>
        resolveTaskOverdue(t, { todayISTOverride: syncedTodayYMD }),
      );
    }

    // Sort tasks
    return base.sort((a, b) => {
      const statusOrder = {
        todo: 0,
        "in-progress": 1,
        overdue: 2,
        completed: 3,
        cancelled: 4,
      };
      const aStatusPriority = statusOrder[a.status] ?? 999;
      const bStatusPriority = statusOrder[b.status] ?? 999;

      if (aStatusPriority !== bStatusPriority) {
        return aStatusPriority - bStatusPriority;
      }

      // Within same status, sort by deadline
      return Number(b.id) - Number(a.id);
    });
  }, [scopedTasks, filterStatus, isOverdueFilterActive, syncedTodayYMD]);

  // Paginated tasks
  const paginatedTasks = useMemo(() => {
    const startIndex = (taskCurrentPage - 1) * taskItemsPerPage;
    const endIndex = startIndex + taskItemsPerPage;
    return visibleTasks.slice(startIndex, endIndex);
  }, [visibleTasks, taskCurrentPage, taskItemsPerPage]);

  const taskTotalPages = Math.ceil(visibleTasks.length / taskItemsPerPage);

  // Reset pagination when filters change
  useEffect(() => {
    setTaskCurrentPage(1);
  }, [
    taskOwnershipFilter,
    filterStatus,
    isOverdueFilterActive,
    searchQuery,
    selectedDepartmentFilter,
    selectedProjectFilter,
  ]);

  // Keep page within valid range when visible task count shrinks
  useEffect(() => {
    const safeMaxPage = Math.max(1, taskTotalPages);
    if (taskCurrentPage > safeMaxPage) {
      setTaskCurrentPage(safeMaxPage);
    }
  }, [taskCurrentPage, taskTotalPages]);

  // 6. Selected Task Info Helpers
  const selectedTaskAssignerInfo = useMemo(() => {
    if (!selectedTask) return null;
    return getAssignedByInfo(
      selectedTask.assignedBy,
      selectedTask.assignedByRole,
      selectedTask.assignedByName,
    );
  }, [getAssignedByInfo, selectedTask]);

  const selectedTaskAssigneeInfo = useMemo(() => {
    if (!selectedTask) return null;
    return getAssignedToInfo(
      selectedTask.assignedTo[0] || "",
      selectedTask.assignedToRole,
      selectedTask.assignedToName,
    );
  }, [getAssignedToInfo, selectedTask]);

  const filteredProjects = useMemo(() => {
    const query = searchQuery.toLowerCase();
    const targetProjectId =
      selectedProjectFilter !== "all" ? normalizeProjectIdValue(selectedProjectFilter) : "";

    const scopedProjects = targetProjectId
      ? projects.filter(
        (p) => normalizeProjectIdValue(p.project_id ?? p.id) === targetProjectId,
      )
      : projects;

    return scopedProjects
      .map((p) => {
        const pid = p.project_id ?? p.id;
        const projectMatchesSearch =
          (p.name || "").toLowerCase().includes(query) ||
          (p.description || "").toLowerCase().includes(query);

        // Combine tasks from main state and project-scoped cache, strictly filtered by projectId
        const rawProjectTasks = Array.isArray(p.tasks) ? p.tasks : [];
        const combinedProjectTasksMap = new Map<string, any>();
        rawProjectTasks.forEach((t: any) => {
          if (t && matchesSelectedProjectId(t, pid)) {
            const effectiveStatus = resolveEffectiveTaskStatus(t, {
              todayISTOverride: syncedTodayYMD,
            });
            combinedProjectTasksMap.set(
              String(t.id),
              effectiveStatus === t.status ? t : { ...t, status: effectiveStatus },
            );
          }
        });
        resolvedTasks.forEach((t) => {
          if (t && matchesSelectedProjectId(t, pid)) {
            const existing = combinedProjectTasksMap.get(String(t.id));
            combinedProjectTasksMap.set(String(t.id), existing ? { ...existing, ...t } : t);
          }
        });
        const projectTasksFromMain = Array.from(combinedProjectTasksMap.values());

        const filteredProjectTasks = projectTasksFromMain.filter((task: any) => {
          // 1. Visibility Check
          if (!isTaskVisible(task)) return false;

          // 2. Ownership Filter - For project view, we might want to be more inclusive if "all" is selected
          if (taskOwnershipFilter === "created") {
            if (String(task.assignedBy) !== String(userId)) return false;
          } else if (taskOwnershipFilter === "received") {
            if (!task.assignedTo.some((id: any) => String(id) === String(userId))) return false;
          }

          // 3. Status filter
          if (filterStatus !== "all" && task.status !== filterStatus) return false;

          // 4. Overdue filter
          if (
            isOverdueFilterActive &&
            !resolveTaskOverdue(task, { todayISTOverride: syncedTodayYMD })
          ) {
            return false;
          }

          // 5. Search filter
          if (query && !checkTaskMatchesSearch(task, query)) {
            return false;
          }

          return true;
        });

        const sortedProjectTasks = [...filteredProjectTasks].sort((a: any, b: any) => {
          const dateA = new Date(a.created_at || a.createdAt || 0).getTime();
          const dateB = new Date(b.created_at || b.createdAt || 0).getTime();
          return dateB - dateA;
        });

        return {
          ...p,
          filteredTasks: sortedProjectTasks,
          projectMatchesSearch,
        };
      })
      .filter((p) => {
        if (targetProjectId) return true;
        return p.projectMatchesSearch || p.filteredTasks.length > 0;
      });
  }, [projects, resolvedTasks, selectedProjectFilter, searchQuery, filterStatus, isOverdueFilterActive, isTaskVisible, taskOwnershipFilter, userId, checkTaskMatchesSearch, syncedTodayYMD]);

  // Paginated projects
  const paginatedProjects = useMemo(() => {
    const startIndex = (projectCurrentPage - 1) * projectItemsPerPage;
    const endIndex = startIndex + projectItemsPerPage;
    return filteredProjects.slice(startIndex, endIndex);
  }, [filteredProjects, projectCurrentPage, projectItemsPerPage]);

  const projectsWithPaginatedTasks = useMemo(
    () =>
      paginatedProjects.map((project) => {
        const projectId = String(project.project_id ?? project.id);
        const taskCount = project.filteredTasks.length;
        const totalPages = Math.ceil(taskCount / 10);
        const currentPage = Math.min(
          projectTaskPages[projectId] || 1,
          Math.max(totalPages, 1),
        );
        const startIndex = (currentPage - 1) * 10;

        return {
          ...project,
          taskPagination: {
            currentPage,
            totalPages,
            startIndex,
            endIndex: Math.min(startIndex + 10, taskCount),
            paginatedTasks: project.filteredTasks.slice(startIndex, startIndex + 10),
          },
        };
      }),
    [paginatedProjects, projectTaskPages],
  );

  useEffect(() => {
    setProjectTaskPages((currentPages) => {
      let hasInvalidPage = false;
      const nextPages = { ...currentPages };

      filteredProjects.forEach((project) => {
        const projectId = String(project.project_id ?? project.id);
        const totalPages = Math.ceil(project.filteredTasks.length / 10);
        const lastPage = Math.max(totalPages, 1);
        if ((nextPages[projectId] || 1) > lastPage) {
          nextPages[projectId] = lastPage;
          hasInvalidPage = true;
        }
      });

      return hasInvalidPage ? nextPages : currentPages;
    });
  }, [filteredProjects]);

  const projectTotalPages = Math.ceil(filteredProjects.length / projectItemsPerPage);
  const expandedProjectsForExport = filteredProjects.filter(
    (project) => project.isExpanded,
  );

  // Reset project pagination when filters change
  useEffect(() => {
    setProjectCurrentPage(1);
    setProjectTaskPages({});
  }, [searchQuery, filterStatus, isOverdueFilterActive, taskOwnershipFilter, selectedProjectFilter]);

  // Counts for the Project View stat cards
  const projectCounts = useMemo(() => {
    const allProjectTasks = filteredProjects.flatMap((p) => p.filteredTasks);
    return {
      total: allProjectTasks.length,
      todo: allProjectTasks.filter((t: any) => t.status === "todo").length,
      inProgress: allProjectTasks.filter((t: any) => t.status === "in-progress").length,
      completed: allProjectTasks.filter((t: any) => t.status === "completed").length,
      overdue: allProjectTasks.filter((t: any) => t.status === "overdue").length,
      cancelled: allProjectTasks.filter((t: any) => t.status === "cancelled").length,
    };
  }, [filteredProjects]);

  const selectedTaskHistory = useMemo(() => {
    if (!selectedTask) return [];
    return taskHistory[selectedTask.id] ?? [];
  }, [selectedTask, taskHistory]);

  // Get pass history entries for a specific task
  const getPassHistoryEntries = useCallback(
    (taskId: string) => {
      const history = taskHistory[taskId] ?? [];
      return history.filter((entry) => entry.action === "passed").reverse(); // Most recent first
    },
    [taskHistory],
  );

  // Open pass history dialog
  const openPassHistoryDialog = useCallback(
    (task: TaskWithPassMeta) => {
      setPassHistoryTask(task);
      setIsPassHistoryDialogOpen(true);
      // Ensure history is loaded
      if (!taskHistory[task.id]) {
        fetchAndStoreHistory(task.id);
      }
    },
    [fetchAndStoreHistory, taskHistory],
  );

  // Create new task
  const canAssignToEdit = useMemo(() => {
    let base = assignableEmployees;
    if (editTaskForm.projectId) {
      const selectedProject = projects.find(p => String(p.project_id || p.id) === String(editTaskForm.projectId));
      if (selectedProject?.members) {
        const memberIds = selectedProject.members.map((m: any) => String(m.user_id || m.userId || m.id || ''));
        base = base.filter(emp => memberIds.includes(String(emp.userId)));
      }
    }
    return base;
  }, [assignableEmployees, editTaskForm.projectId, projects]);

  const canAssignToReassign = useMemo(() => {
    // Use the full employee list so any employee can be selected when reassigning
    let base = extendedEmployees;
    if (reassignForm.projectId) {
      const selectedProject = projects.find(p => String(p.project_id || p.id) === String(reassignForm.projectId));
      if (selectedProject?.members) {
        const memberIds = selectedProject.members.map((m: any) => String(m.user_id || m.userId || m.id || ''));
        base = base.filter(emp => memberIds.includes(String(emp.userId)));
      }
    }
    return base;
  }, [extendedEmployees, reassignForm.projectId, projects]);

  const canAssignToSelection = useMemo(() => {
    if (!user || !userId) return [];

    if (newTask.projectId) {
      const selectedProject = projects.find(
        (p) => String(p.project_id || p.id) === String(newTask.projectId)
      );
      if (selectedProject?.members && selectedProject.members.length > 0) {
        const seen = new Set<string>();
        const result: EmployeeSummary[] = [];

        selectedProject.members.forEach((m: any) => {
          const memberId = String(m.user_id || m.userId || m.id || "");
          if (!memberId || memberId === "undefined" || seen.has(memberId)) return;
          seen.add(memberId);

          const fromList = employeesById.get(memberId);
          const fromCache = userCache.get(memberId);
          const isSelf = memberId === String(userId);

          result.push({
            userId: memberId,
            employeeId: fromList?.employeeId || fromCache?.employeeId || m.employee_id || "",
            name: fromList?.name || fromCache?.name || m.name || (isSelf ? user.name : `Member #${memberId}`),
            email: fromList?.email || fromCache?.email || m.email || "",
            role: fromList?.role || fromCache?.role || normalizeRole(m.role) || "employee",
            department: fromList?.department || fromCache?.department || m.department || undefined,
            photo_url: fromList?.photo_url || fromCache?.photo_url || m.photo_url || undefined,
          });
        });

        // For employee role: only show employees, exclude team leads and above
        if (normalizedUserRole === "employee") {
          return result.filter(
            (emp) => emp.role === "employee" || emp.userId === String(userId)
          );
        }

        return result;
      }
    }

    return assignableEmployees;
  }, [assignableEmployees, employeesById, userCache, user, userId, normalizedUserRole, newTask.projectId, projects]);

  const departmentOptions = useMemo(() => {
    const sanitized = assignableDepartments.filter(
      (dept) => dept && dept.trim().length > 0,
    );
    if (sanitized.length) return sanitized;
    if (user?.department) return [user.department];
    return [];
  }, [assignableDepartments, user?.department]);

  const filteredCreateAssignees = useMemo(() => {
    return canAssignToSelection
      .filter((emp) => assignRoleFilter === "all" || emp.role === assignRoleFilter)
      .filter((emp) => {
        if (newTask.projectId || !newTask.department || newTask.department === "all") return true;
        return (
          emp.department &&
          emp.department
            .split(",")
            .map((d) => d.trim().toLowerCase())
            .includes(newTask.department.trim().toLowerCase())
        );
      })
      .filter((emp) => {
        if (!assigneeSearchQuery.trim()) return true;
        const search = assigneeSearchQuery.toLowerCase();
        return (
          emp.name.toLowerCase().includes(search) ||
          emp.email.toLowerCase().includes(search) ||
          (emp.employeeId && emp.employeeId.toLowerCase().includes(search))
        );
      });
  }, [canAssignToSelection, assignRoleFilter, newTask.projectId, newTask.department, assigneeSearchQuery]);

  const resetCreateFormAndClose = useCallback(() => {
    setNewTask({
      title: "",
      description: "",
      assignedTo: [],
      priority: "medium",
      startDate: "",
      deadline: "",
      department: "",
      employeeId: "",
      projectId: "",
    });
    setAssigneeSearchQuery("");
    handleCreateDialogOpenChange(false);
  }, [handleCreateDialogOpenChange]);

  const uploadCreateAttachmentsForTasks = useCallback(
    async (
      targetTaskIds: number[],
      filesToUpload: File[],
      options?: { reconcileBeforeUpload?: boolean },
    ) => {
      if (targetTaskIds.length === 0 || filesToUpload.length === 0) {
        return { failedTaskIds: [] as number[], firstError: "" };
      }

      const failedTaskIds: number[] = [];
      let firstError = "";
      let completedCount = 0;

      setCreateUploadProgress({
        completed: 0,
        total: targetTaskIds.length,
        phaseLabel: `Uploading attachments (0/${targetTaskIds.length} tasks)...`,
      });

      await runWithConcurrency(targetTaskIds, 2, async (taskIdNum) => {
        try {
          let filesForThisTask = filesToUpload;
          if (options?.reconcileBeforeUpload) {
            try {
              const serverExisting = await apiService.getTaskAttachments(taskIdNum);
              filesForThisTask = computeMissingFilesForRetry(
                filesToUpload,
                serverExisting,
              );
            } catch (getErr: unknown) {
              const classifiedGet = classifyAttachmentHttpError(getErr);
              if (classifiedGet.isPermanent) {
                throw getErr;
              }
              // Only continue to POST retry if GET reconciliation failed with a transient error
            }
          }

          if (filesForThisTask.length > 0) {
            await apiService.uploadTaskAttachments(taskIdNum, filesForThisTask);
          }

          setFailedTaskAttachmentRetries((prev) => {
            if (!prev[String(taskIdNum)]) return prev;
            const next = { ...prev };
            delete next[String(taskIdNum)];
            return next;
          });
        } catch (uploadErr: unknown) {
          const classified = classifyAttachmentHttpError(uploadErr);
          failedTaskIds.push(taskIdNum);
          if (!firstError) {
            firstError = classified.message;
          }
          setFailedTaskAttachmentRetries((prev) => ({
            ...prev,
            [String(taskIdNum)]: {
              files: filesToUpload,
              message: `Attachment upload failed (${classified.message}). Click Retry Upload to upload missing files.`,
            },
          }));
        } finally {
          completedCount += 1;
          setCreateUploadProgress({
            completed: completedCount,
            total: targetTaskIds.length,
            phaseLabel: `Uploading attachments (${completedCount}/${targetTaskIds.length} tasks)...`,
          });
        }
      });

      return { failedTaskIds, firstError };
    },
    [],
  );

  const handleRetryPendingCreateUploads = useCallback(async () => {
    if (!pendingCreateRetryState || isRetryingCreateUploads) return;
    setIsRetryingCreateUploads(true);
    try {
      const { failedTaskIds, firstError } = await uploadCreateAttachmentsForTasks(
        pendingCreateRetryState.failedTaskIds,
        pendingCreateRetryState.files,
        { reconcileBeforeUpload: true },
      );

      if (failedTaskIds.length === 0) {
        if (selectedTask && pendingCreateRetryState.failedTaskIds.includes(Number(selectedTask.id))) {
          const refreshed = await apiService.getTaskAttachments(Number(selectedTask.id)).catch(() => null);
          if (refreshed) setSelectedTaskDedicatedAttachments(refreshed);
        }
        toast({
          title: "Attachments Uploaded",
          description: "All pending task attachments were uploaded successfully.",
        });
        resetCreateFormAndClose();
      } else {
        const msg = `Attachments still failed for ${failedTaskIds.length} task(s): ${firstError}`;
        setPendingCreateRetryState((prev) =>
          prev
            ? {
                ...prev,
                failedTaskIds,
                errorMessage: msg,
              }
            : null,
        );
        toast({
          title: "Retry Partially Failed",
          description: msg,
          variant: "destructive",
        });
      }
    } finally {
      setIsRetryingCreateUploads(false);
      setCreateUploadProgress(null);
    }
  }, [
    isRetryingCreateUploads,
    pendingCreateRetryState,
    resetCreateFormAndClose,
    selectedTask,
    toast,
    uploadCreateAttachmentsForTasks,
  ]);

  const handleCreateTask = async () => {
    if (!user || !userId) return;
    if (pendingCreateRetryState) {
      await handleRetryPendingCreateUploads();
      return;
    }

    // Validate deadline is required
    if (!newTask.deadline) {
      toast({
        title: "Deadline required",
        description: "Please set a deadline for the task.",
        variant: "destructive",
      });
      return;
    }

    // One assignee is required (can default to self but let's be explicit from UI selection if any)
    const assignees =
      newTask.assignedTo.length > 0 ? newTask.assignedTo : [userId];
    const assigneeIdsNormalized = assignees
      .map((id) => Number(id))
      .filter((id) => !isNaN(id));

    if (assigneeIdsNormalized.length === 0) {
      toast({
        title: "No valid assignees",
        description: "Please select valid employees to assign tasks to.",
        variant: "destructive",
      });
      return;
    }

    const filesToUpload = createTaskImages.map((img) => img.file);
    if (filesToUpload.length > MAX_TASK_ATTACHMENTS_PER_REQUEST) {
      toast({
        title: "Too Many Attachments",
        description: `Maximum ${MAX_TASK_ATTACHMENTS_PER_REQUEST} files can be uploaded per request.`,
        variant: "destructive",
      });
      return;
    }

    if (createTaskInFlightRef.current) return;
    createTaskInFlightRef.current = true;
    setIsSubmitting(true);

    try {
      // Build the POST /tasks/bulk payload as per user's latest requirement
      const payload: any = {
        title: newTask.title,
        description: newTask.description,
        status: "Pending",
        due_date: newTask.deadline || null,
        start_date: newTask.startDate || null,
        priority: frontendToBackendPriority[newTask.priority],
        assigned_to_ids: assigneeIdsNormalized,
        project_id: newTask.projectId ? Number(newTask.projectId) : null,
      };

      // Call POST /tasks/bulk with the new data structure
      const createdTasks: BackendTask[] =
        await apiService.assignBulkTasks(payload);

      const convertedTasks = (
        Array.isArray(createdTasks) ? createdTasks : []
      ).map(mapBackendTaskToFrontend);

      // Extract all unique positive numeric created task IDs cleanly
      const createdTaskIds = extractUniqueValidTaskIds(createdTasks);

      // Add all newly created tasks to local state
      setTasks((prev) => [...convertedTasks, ...prev]);

      // Also update project tasks if they belong to a project and that project is already loaded/expanded
      convertedTasks.forEach(task => {
        if (task.projectId) {
          setProjects(prev => prev.map(p => {
            const pid = p.project_id || p.id;
            if (String(pid) === String(task.projectId)) {
              const existingTasks = p.tasks || [];
              const taskExists = existingTasks.some(et => String(et.id) === String(task.id));
              if (taskExists) return p;
              return {
                ...p,
                tasks: [task, ...existingTasks],
                task_count: (p.task_count || 0) + 1
              };
            }
            return p;
          }));
        }
      });

      // Send notifications for each created task
      convertedTasks.forEach((convertedTask) => {
        if (convertedTask.assignedTo[0] && userId) {
          if (convertedTask.assignedTo[0] !== userId) {
            addNotification({
              title: "New Task Assigned",
              message: `${user.name} assigned you a new task: "${convertedTask.title}"`,
              type: "task",
              metadata: {
                taskId: convertedTask.id,
                requesterId: user.id,
                requesterName: user.name,
              },
            });
          } else {
            addNotification({
              title: "Task Created",
              message: `You created a new task: "${convertedTask.title}" - Due: ${convertedTask.deadline || "No deadline"}`,
              type: "task",
              metadata: {
                taskId: convertedTask.id,
                requesterId: user.id,
                requesterName: user.name,
              },
            });
          }
        }
      });

      // Upload attachments via dedicated POST /{company_slug}/tasks/{task_id}/attachments
      if (filesToUpload.length > 0 && createdTaskIds.length > 0) {
        const { failedTaskIds, firstError } = await uploadCreateAttachmentsForTasks(
          createdTaskIds,
          filesToUpload,
        );

        if (failedTaskIds.length > 0) {
          const partialMsg = `Created ${convertedTasks.length} task(s), but attachment upload failed for ${failedTaskIds.length} task(s) (${firstError}).`;
          setPendingCreateRetryState({
            failedTaskIds,
            files: filesToUpload,
            errorMessage: partialMsg,
          });
          setCreateTaskImageError(partialMsg);
          toast({
            title: "Task Created — Attachment Retry Needed",
            description: `${partialMsg} Click "Retry Failed Uploads" to retry only the failed task(s).`,
            variant: "destructive",
          });
          return;
        }
      }

      toast({
        title: "Tasks Created",
        description:
          filesToUpload.length > 0
            ? `Successfully created ${convertedTasks.length} task(s) with ${filesToUpload.length} attachment(s).`
            : `Successfully created ${convertedTasks.length} task(s).`,
      });

      resetCreateFormAndClose();
    } catch (err: unknown) {
      console.error("Failed to create tasks via POST bulk endpoint", err);
      const message =
        err instanceof Error
          ? err.message
          : "Unable to create tasks. Please try again.";
      toast({
        title: "Task creation failed",
        description: message,
        variant: "destructive",
      });
    } finally {
      createTaskInFlightRef.current = false;
      setCreateUploadProgress(null);
      setIsSubmitting(false);
    }
  };

  const openPassDialog = useCallback(
    (task: TaskWithPassMeta) => {
      setPassTaskTarget(task);
      const eligible = passEligibleEmployees;
      const fallbackAssignee = eligible.find(
        (emp) => emp.userId === task.assignedTo[0],
      );
      if (fallbackAssignee) {
        setPassAssignee(fallbackAssignee.userId);
      } else if (eligible.length > 0) {
        setPassAssignee(eligible[0].userId);
      } else {
        setPassAssignee("");
      }
      setPassNote("");
      setIsPassDialogOpen(true);
    },
    [passEligibleEmployees],
  );

  const closePassDialog = useCallback(() => {
    setIsPassDialogOpen(false);
    setPassTaskTarget(null);
    setPassAssignee("");
    setPassNote("");
    setIsPassingTask(false);
  }, []);

  const handlePassTask = useCallback(async () => {
    if (!passTaskTarget || !authToken) {
      toast({
        title: "Unable to pass task",
        description: "Authentication missing or task not selected.",
        variant: "destructive",
      });
      return;
    }

    if (!passAssignee) {
      toast({
        title: "Select assignee",
        description: "Please choose a team member to pass the task to.",
        variant: "destructive",
      });
      return;
    }

    setIsPassingTask(true);
    try {
      const payload = {
        new_assignee_id: Number(passAssignee),
        note: passNote.trim() || undefined,
      };

      const updatedTask: BackendTask = await apiService.passTask(passTaskTarget.id, payload);
      const converted = mapBackendTaskToFrontend(updatedTask);
      setTasks((prev) =>
        prev.map((task) => (task.id === converted.id ? converted : task)),
      );
      setSelectedTask((prev) =>
        prev && prev.id === converted.id ? converted : prev,
      );

      setProjects(prev => prev.map(p => {
        const pid = String(p.project_id || p.id);
        if (converted.projectId && String(pid) === String(converted.projectId)) {
          return {
            ...p,
            tasks: (p.tasks || []).map(t => String(t.id) === String(converted.id) ? converted : t)
          };
        }
        return p;
      }));

      await fetchAndStoreHistory(converted.id);

      // ✅ Trigger notification for the new assignee
      if (
        converted.assignedTo[0] &&
        user &&
        converted.assignedTo[0] !== user.id
      ) {
        addNotification({
          title: "Task Passed to You",
          message: `${user.name} passed you the task: "${converted.title}"${passNote ? ` - Note: ${passNote}` : ""}`,
          type: "task",
          metadata: {
            taskId: converted.id,
            requesterId: user.id,
            requesterName: user.name,
          },
        });
      }

      toast({
        title: "Task passed successfully",
        description: `Task is now assigned to ${getAssigneeLabel(converted.assignedTo[0] || "")}.`,
      });

      closePassDialog();
    } catch (error) {
      console.error("Failed to pass task", error);
      const message =
        error instanceof Error
          ? error.message
          : "Unable to pass the task. Please try again.";
      toast({
        title: "Task pass failed",
        description: message,
        variant: "destructive",
      });
    } finally {
      setIsPassingTask(false);
    }
  }, [
    authToken,
    authorizedHeaders,
    closePassDialog,
    fetchAndStoreHistory,
    getAssigneeLabel,
    passAssignee,
    passNote,
    passTaskTarget,
    toast,
    user,
    addNotification,
  ]);

  const getTaskCommentScopeKey = useCallback(
    (task: Pick<TaskWithPassMeta, "id" | "updatedAt" | "assignedBy" | "assignedTo"> | number) => {
      const slug = localStorage.getItem("company_slug");
      const baseScope = getEmployeeLookupScopeKey(slug, user?.id);
      if (typeof task === "number") {
        return `${baseScope}:task:${task}`;
      }
      return `${baseScope}:task:${task.id}:${task.assignedBy || ""}:${(task.assignedTo || []).join(",")}:${task.updatedAt || ""}`;
    },
    [user?.id],
  );

  // Task Comments Functions
  const loadTaskComments = useCallback(
    async (
      taskId: number,
      options?: { scopeKey?: string; forceRetry?: boolean; signal?: AbortSignal },
    ): Promise<'ok' | 'blocked' | 'aborted' | 'error'> => {
      const scopeKey = options?.scopeKey || getTaskCommentScopeKey(taskId);
      if (options?.forceRetry) {
        commentBlockedScopesRef.current.delete(scopeKey);
        commentConsecutiveFailuresRef.current = 0;
      }

      const blockedStatus = commentBlockedScopesRef.current.get(scopeKey);
      if (blockedStatus === 403 || blockedStatus === 404) {
        activeTaskCommentsIdRef.current = taskId;
        setTaskComments([]);
        setIsLoadingComments(false);
        return "blocked";
      }

      const mutationSeqAtStart = commentMutationSeqRef.current;
      activeTaskCommentsIdRef.current = taskId;
      setIsLoadingComments(true);
      try {
        const data = await apiService.getTaskComments(taskId, options?.signal);
        if (
          options?.signal?.aborted ||
          activeTaskCommentsIdRef.current !== taskId ||
          mutationSeqAtStart !== commentMutationSeqRef.current
        ) {
          return "aborted";
        }
        commentConsecutiveFailuresRef.current = 0;
        setTaskComments(Array.isArray(data) ? data : []);
        return "ok";
      } catch (error: unknown) {
        if (
          options?.signal?.aborted ||
          (error instanceof Error && error.name === "AbortError") ||
          activeTaskCommentsIdRef.current !== taskId
        ) {
          return "aborted";
        }
        const status =
          error && typeof error === "object" && "status" in error
            ? Number((error as { status?: unknown }).status)
            : undefined;
        const errMsg = error instanceof Error ? error.message : "";
        const isForbidden =
          status === 403 || /403|unauthorized|forbidden|access/i.test(errMsg);
        const isNotFound = status === 404;

        if (isForbidden || isNotFound) {
          commentBlockedScopesRef.current.set(scopeKey, isForbidden ? 403 : 404);
          setTaskComments([]);
          return "blocked";
        }

        commentConsecutiveFailuresRef.current += 1;
        setTaskComments([]);
        return "error";
      } finally {
        if (activeTaskCommentsIdRef.current === taskId) {
          setIsLoadingComments(false);
        }
      }
    },
    [getTaskCommentScopeKey],
  );

  // Sync comments without blinking — handles creations, edits, deletions, and replaced attachments
  const syncTaskComments = useCallback(
    async (
      taskId: number,
      options?: { scopeKey?: string; signal?: AbortSignal },
    ): Promise<'ok' | 'blocked' | 'aborted' | 'error'> => {
      const scopeKey = options?.scopeKey || getTaskCommentScopeKey(taskId);
      const blockedStatus = commentBlockedScopesRef.current.get(scopeKey);
      if (blockedStatus === 403 || blockedStatus === 404) {
        return "blocked";
      }
      if (commentSyncInFlightRef.current) {
        return "aborted";
      }

      commentSyncInFlightRef.current = true;
      const mutationSeqAtStart = commentMutationSeqRef.current;
      try {
        const data = await apiService.getTaskComments(taskId, options?.signal);
        if (!Array.isArray(data)) return "ok";
        if (
          options?.signal?.aborted ||
          activeTaskCommentsIdRef.current !== taskId ||
          mutationSeqAtStart !== commentMutationSeqRef.current
        ) {
          return "aborted";
        }

        commentConsecutiveFailuresRef.current = 0;
        setTaskComments((prevComments) => {
          const prevById = new Map(prevComments.map((c) => [c.id, c]));
          const seenIds = new Set<number>();
          const activeEditId = editingCommentIdRef.current;
          const nextComments: TaskCommentOut[] = [];

          data.forEach((serverComment) => {
            if (seenIds.has(serverComment.id)) return;
            seenIds.add(serverComment.id);

            const prevComment = prevById.get(serverComment.id);
            if (activeEditId !== null && serverComment.id === activeEditId && prevComment) {
              // Protect in-progress inline edit from being overwritten by background polling
              nextComments.push(prevComment);
              return;
            }

            if (prevComment && areTaskCommentsEqual(prevComment, serverComment)) {
              nextComments.push(prevComment);
            } else {
              nextComments.push(serverComment);
            }
          });

          if (
            nextComments.length === prevComments.length &&
            nextComments.every((item, idx) => item === prevComments[idx])
          ) {
            return prevComments;
          }
          return nextComments;
        });
        return "ok";
      } catch (error: unknown) {
        if (
          options?.signal?.aborted ||
          (error instanceof Error && error.name === "AbortError")
        ) {
          return "aborted";
        }
        const status =
          error && typeof error === "object" && "status" in error
            ? Number((error as { status?: unknown }).status)
            : undefined;
        const errMsg = error instanceof Error ? error.message : "";
        const isForbidden =
          status === 403 || /403|unauthorized|forbidden|access/i.test(errMsg);
        if (isForbidden || status === 404) {
          commentBlockedScopesRef.current.set(scopeKey, isForbidden ? 403 : 404);
          return "blocked";
        }
        commentConsecutiveFailuresRef.current += 1;
        return "error";
      } finally {
        commentSyncInFlightRef.current = false;
      }
    },
    [getTaskCommentScopeKey],
  );

  const loadTaskDedicatedAttachments = useCallback(
    async (
      task: Pick<TaskWithPassMeta, "id" | "updatedAt" | "assignedBy" | "assignedTo">,
      options?: { forceRetry?: boolean },
    ) => {
      const taskIdNum = Number(task.id);
      if (!Number.isInteger(taskIdNum) || taskIdNum <= 0) return;

      const scopeKey = `${getTaskCommentScopeKey(task)}:dedicated-attachments`;
      if (options?.forceRetry) {
        attachmentBlockedScopesRef.current.delete(scopeKey);
      }

      const blockedStatus = attachmentBlockedScopesRef.current.get(scopeKey);
      if (blockedStatus === 401 || blockedStatus === 403 || blockedStatus === 404) {
        setSelectedTaskDedicatedAttachments([]);
        setIsLoadingDedicatedAttachments(false);
        setTaskAttachmentsError(
          blockedStatus === 401
            ? "Session expired. Please log in again to load task attachments."
            : blockedStatus === 403
              ? "You do not have permission to view attachments for this task."
              : "Task attachments endpoint is unavailable on this server.",
        );
        return;
      }

      const reqId = ++taskAttachmentReqRef.current;
      taskAttachmentAbortRef.current?.abort();
      const controller = new AbortController();
      taskAttachmentAbortRef.current = controller;

      setIsLoadingDedicatedAttachments(true);
      setTaskAttachmentsError(null);

      try {
        const list = await apiService.getTaskAttachments(taskIdNum, controller.signal);
        if (controller.signal.aborted || taskAttachmentReqRef.current !== reqId) {
          return;
        }
        setSelectedTaskDedicatedAttachments(list);
      } catch (err: unknown) {
        if (
          controller.signal.aborted ||
          (err instanceof Error && err.name === "AbortError") ||
          taskAttachmentReqRef.current !== reqId
        ) {
          return;
        }
        const classified = classifyAttachmentHttpError(err);
        if (
          classified.isPermanent &&
          (classified.status === 401 || classified.status === 403 || classified.status === 404)
        ) {
          attachmentBlockedScopesRef.current.set(scopeKey, classified.status);
        }
        setSelectedTaskDedicatedAttachments([]);
        setTaskAttachmentsError(classified.message);
      } finally {
        if (taskAttachmentReqRef.current === reqId) {
          setIsLoadingDedicatedAttachments(false);
        }
      }
    },
    [getTaskCommentScopeKey],
  );

  // Load dedicated task attachments independently of task comments whenever Task Details opens or switches task
  useEffect(() => {
    taskAttachmentAbortRef.current?.abort();
    if (!selectedTask || isEditDialogOpen) {
      if (!selectedTask) {
        taskAttachmentReqRef.current += 1;
        setSelectedTaskDedicatedAttachments([]);
        setTaskAttachmentsError(null);
        setIsLoadingDedicatedAttachments(false);
      }
      return;
    }

    setSelectedTaskDedicatedAttachments([]);
    setTaskAttachmentsError(null);
    void loadTaskDedicatedAttachments(selectedTask);

    return () => {
      taskAttachmentAbortRef.current?.abort();
    };
  }, [selectedTask, isEditDialogOpen, loadTaskDedicatedAttachments]);

  const discussionComments = useMemo(
    () => taskComments.filter((c) => c.comment !== TASK_ATTACHMENT_MARKER),
    [taskComments],
  );

  const canManageTaskAttachments = useMemo(() => {
    if (!selectedTask || !user?.id) return false;
    const role = normalizeRole(user.role);
    if (role === "admin" || role === "hr" || role === "manager") return true;
    const uid = String(user.id);
    if (String(selectedTask.assignedBy) === uid) return true;
    return (selectedTask.assignedTo || []).some((id) => String(id) === uid);
  }, [selectedTask, user?.id, user?.role]);

  const selectedTaskAttachments = useMemo<TaskAttachmentItem[]>(() => {
    if (!selectedTask) return [];
    const taskIdNum = Number(selectedTask.id);
    const dedicatedItems = Number.isInteger(taskIdNum) && taskIdNum > 0
      ? selectedTaskDedicatedAttachments.map((att) =>
          mapDedicatedAttachmentToItem(att, taskIdNum, {
            canDelete:
              canManageTaskAttachments ||
              (Boolean(user?.id) &&
                String(att.uploaded_by ?? att.user_id ?? "") === String(user?.id)),
          }),
        )
      : [];
    const legacyItems = buildTaskAttachmentsFromRecords(
      selectedTask,
      taskComments,
      user?.id,
    );
    return mergeDedicatedAndLegacyAttachments(dedicatedItems, legacyItems);
  }, [
    canManageTaskAttachments,
    selectedTask,
    selectedTaskDedicatedAttachments,
    taskComments,
    user?.id,
  ]);

  const canUploadSelectedTaskImages = canManageTaskAttachments;

  const handleUploadSelectedTaskImages = useCallback(
    async (incomingFiles: FileList | File[]) => {
      if (!selectedTask) return;
      const { validFiles, errors: validationErrors } = validateTaskImageFiles(
        incomingFiles,
        [],
        { maxBatchCount: MAX_TASK_ATTACHMENTS_PER_REQUEST },
      );

      if (validationErrors.length > 0) {
        toast({
          title: "Attachment Validation",
          description: validationErrors.join(" "),
          variant: "destructive",
        });
      }

      if (validFiles.length === 0) return;
      if (uploadingTaskImagesInFlightRef.current) return;

      uploadingTaskImagesInFlightRef.current = true;
      setIsUploadingTaskImages(true);
      const taskIdNum = Number(selectedTask.id);

      try {
        const uploaded = await apiService.uploadTaskAttachments(taskIdNum, validFiles);
        const uploadedCount = uploaded.length > 0 ? uploaded.length : validFiles.length;
        const refreshed = await apiService.getTaskAttachments(taskIdNum).catch(() => null);
        if (refreshed) {
          setSelectedTaskDedicatedAttachments(refreshed);
        } else if (uploaded.length > 0) {
          setSelectedTaskDedicatedAttachments((prev) => {
            const seen = new Set(prev.map((a) => a.id));
            return [...prev, ...uploaded.filter((u) => !seen.has(u.id))];
          });
        }
        setTaskAttachmentsError(null);
        setFailedTaskAttachmentRetries((prev) => {
          if (!prev[selectedTask.id]) return prev;
          const next = { ...prev };
          delete next[selectedTask.id];
          return next;
        });
        toast({
          title: "Attachments Uploaded",
          description: `Uploaded ${uploadedCount} file${uploadedCount === 1 ? "" : "s"} successfully.`,
        });
      } catch (err: unknown) {
        const classified = classifyAttachmentHttpError(err);
        setFailedTaskAttachmentRetries((prev) => ({
          ...prev,
          [selectedTask.id]: {
            files: validFiles,
            message: `${classified.message} Click Retry Upload to try missing files again.`,
          },
        }));
        toast({
          title: "Upload Failed",
          description: classified.message,
          variant: "destructive",
        });
      } finally {
        uploadingTaskImagesInFlightRef.current = false;
        setIsUploadingTaskImages(false);
      }
    },
    [selectedTask, toast],
  );

  const handleRetryFailedTaskAttachment = useCallback(
    async (taskIdStr: string) => {
      const retryEntry = failedTaskAttachmentRetries[taskIdStr];
      const taskIdNum = Number(taskIdStr);
      if (!retryEntry || !Number.isInteger(taskIdNum) || taskIdNum <= 0) return;

      setFailedTaskAttachmentRetries((prev) => ({
        ...prev,
        [taskIdStr]: { ...retryEntry, isRetrying: true },
      }));

      try {
        let serverExisting: TaskAttachmentOut[] = [];
        try {
          serverExisting = await apiService.getTaskAttachments(taskIdNum);
        } catch (getErr: unknown) {
          const classifiedGet = classifyAttachmentHttpError(getErr);
          if (classifiedGet.isPermanent) {
            throw getErr;
          }
        }
        const missingFiles = computeMissingFilesForRetry(
          retryEntry.files,
          serverExisting,
        );

        if (missingFiles.length > 0) {
          await apiService.uploadTaskAttachments(taskIdNum, missingFiles);
        }

        const refreshed = await apiService.getTaskAttachments(taskIdNum).catch(() => null);
        if (refreshed && selectedTask?.id === taskIdStr) {
          setSelectedTaskDedicatedAttachments(refreshed);
        }

        setFailedTaskAttachmentRetries((prev) => {
          const next = { ...prev };
          delete next[taskIdStr];
          return next;
        });

        toast({
          title: "Upload Succeeded",
          description:
            missingFiles.length > 0
              ? `Uploaded ${missingFiles.length} remaining attachment(s) successfully.`
              : "All files were already present on the server.",
        });
      } catch (err: unknown) {
        const classified = classifyAttachmentHttpError(err);
        setFailedTaskAttachmentRetries((prev) => ({
          ...prev,
          [taskIdStr]: {
            ...retryEntry,
            isRetrying: false,
            message: `Retry failed (${classified.message}). Click Retry Upload to try again.`,
          },
        }));
        toast({
          title: "Retry Failed",
          description: classified.message,
          variant: "destructive",
        });
      }
    },
    [failedTaskAttachmentRetries, selectedTask?.id, toast],
  );

  const handleDownloadTaskAttachment = useCallback(
    async (image: TaskAttachmentItem) => {
      setDownloadingAttachmentId(image.id);
      try {
        await downloadTaskAttachment(image);
      } catch (err: unknown) {
        const classified = classifyAttachmentHttpError(err);
        toast({
          title: "Download Failed",
          description: classified.message,
          variant: "destructive",
        });
      } finally {
        setDownloadingAttachmentId((prev) => (prev === image.id ? null : prev));
      }
    },
    [toast],
  );

  const handleDeleteTaskAttachment = useCallback(
    async (image: TaskAttachmentItem) => {
      if (!selectedTask) return;
      const taskIdNum = Number(selectedTask.id);
      if (!Number.isInteger(taskIdNum) || taskIdNum <= 0) return;

      if (image.storageType === "dedicated" && image.attachmentId) {
        setDeletingAttachmentId(image.id);
        try {
          await apiService.deleteTaskAttachment(taskIdNum, image.attachmentId);
          setSelectedTaskDedicatedAttachments((prev) =>
            prev.filter((att) => att.id !== image.attachmentId),
          );
          setPreviewTaskImage((prev) => (prev?.id === image.id ? null : prev));
          toast({
            title: "Attachment Removed",
            description: `"${image.name}" was deleted.`,
          });
        } catch (err: unknown) {
          const classified = classifyAttachmentHttpError(err);
          toast({
            title: classified.status === 403 ? "Permission Denied" : "Delete Failed",
            description: classified.message,
            variant: "destructive",
          });
        } finally {
          setDeletingAttachmentId((prev) => (prev === image.id ? null : prev));
        }
        return;
      }

      if (!image.commentId) return;
      setDeletingAttachmentId(image.id);
      commentMutationSeqRef.current += 1;
      try {
        await apiService.deleteTaskComment(taskIdNum, image.commentId);
        commentMutationSeqRef.current += 1;
        setTaskComments((prev) => prev.filter((c) => c.id !== image.commentId));
        setPreviewTaskImage((prev) => (prev?.id === image.id ? null : prev));
        toast({
          title: "Attachment Removed",
          description: `"${image.name}" was deleted.`,
        });
      } catch (err: unknown) {
        const status =
          err && typeof err === "object" && "status" in err
            ? Number((err as { status?: unknown }).status)
            : undefined;
        toast({
          title: status === 403 ? "Permission Denied" : "Delete Failed",
          description:
            status === 403
              ? "Only the original author can delete this legacy attachment."
              : err instanceof Error && err.message
                ? err.message
                : "You do not have permission to delete this attachment.",
          variant: "destructive",
        });
      } finally {
        setDeletingAttachmentId((prev) => (prev === image.id ? null : prev));
      }
    },
    [selectedTask, toast],
  );

  const handlePostComment = useCallback(async () => {
    if (
      (!newComment.trim() && attachedFiles.length === 0) ||
      !selectedTask ||
      postingCommentInFlightRef.current
    ) {
      return;
    }

    postingCommentInFlightRef.current = true;
    setIsPostingComment(true);
    const taskIdNum = Number(selectedTask.id);
    const trimmedText = newComment.trim();
    const filesToSend = attachedFiles.length > 0 ? [...attachedFiles] : undefined;
    commentMutationSeqRef.current += 1;

    try {
      const created = await apiService.addTaskComment(
        taskIdNum,
        trimmedText || undefined,
        filesToSend,
      );

      commentMutationSeqRef.current += 1;
      setTaskComments((prev) => mergeCreatedComments(prev, created));
      setNewComment("");
      setAttachedFiles([]);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }

      // Sync with server cleanly after updating local list
      await syncTaskComments(taskIdNum);

      toast({
        title: "Success",
        description: "Comment posted successfully",
      });
      setTimeout(() => {
        commentsEndRef.current?.scrollIntoView({ behavior: "smooth" });
      }, 100);
    } catch (error: unknown) {
      console.error("Failed to post comment:", error);
      toast({
        title: "Error",
        description:
          error instanceof Error && error.message
            ? error.message
            : "Failed to post comment",
        variant: "destructive",
      });
    } finally {
      postingCommentInFlightRef.current = false;
      setIsPostingComment(false);
    }
  }, [newComment, attachedFiles, selectedTask, toast, syncTaskComments]);

  const handleStartEditComment = useCallback((comment: TaskCommentOut) => {
    setEditingCommentId(comment.id);
    setEditingCommentText(comment.comment || "");
    setEditingCommentFile(null);
    if (editCommentFileInputRef.current) {
      editCommentFileInputRef.current.value = "";
    }
  }, []);

  const handleCancelEditComment = useCallback(() => {
    setEditingCommentId(null);
    setEditingCommentText("");
    setEditingCommentFile(null);
    if (editCommentFileInputRef.current) {
      editCommentFileInputRef.current.value = "";
    }
  }, []);

  const handleSaveEditComment = useCallback(
    async (originalComment: TaskCommentOut) => {
      if (
        !selectedTask ||
        editingCommentId !== originalComment.id ||
        isSavingCommentEdit
      ) {
        return;
      }

      const trimmedText = editingCommentText.trim();
      const originalText = (originalComment.comment || "").trim();
      const hasExistingAttachment = Boolean(
        originalComment.file_url || originalComment.file_name,
      );

      if (!trimmedText && !editingCommentFile && !hasExistingAttachment) {
        toast({
          title: "Comment Required",
          description: "Please enter a comment or attach a replacement image.",
          variant: "destructive",
        });
        return;
      }

      if (editingCommentFile) {
        const fileValidationError = getTaskImageValidationError(editingCommentFile);
        if (fileValidationError) {
          toast({
            title: "Invalid Replacement Image",
            description: fileValidationError,
            variant: "destructive",
          });
          return;
        }
      }

      if (trimmedText === originalText && !editingCommentFile) {
        handleCancelEditComment();
        return;
      }

      setIsSavingCommentEdit(true);
      commentMutationSeqRef.current += 1;
      try {
        const updated = await apiService.updateTaskComment(
          Number(selectedTask.id),
          originalComment.id,
          trimmedText || undefined,
          editingCommentFile,
        );

        const nextUpdated: TaskCommentOut = editingCommentFile
          ? {
              ...updated,
              updated_at:
                updated.updated_at &&
                updated.updated_at !== (originalComment.updated_at || originalComment.created_at)
                  ? updated.updated_at
                  : getSyncedNowDate().toISOString(),
            }
          : {
              ...originalComment,
              ...updated,
              file_url: updated.file_url ?? originalComment.file_url,
              file_name: updated.file_name ?? originalComment.file_name,
              file_type: updated.file_type ?? originalComment.file_type,
              file_size: updated.file_size ?? originalComment.file_size,
            };

        commentMutationSeqRef.current += 1;
        setTaskComments((prev) =>
          prev.map((c) => (c.id === nextUpdated.id ? nextUpdated : c)),
        );
        setPreviewTaskImage((prev) => {
          if (!prev || prev.commentId !== nextUpdated.id) return prev;
          return {
            ...prev,
            name: nextUpdated.file_name?.trim() || prev.name,
            size: nextUpdated.file_size ?? prev.size,
            mimeType: nextUpdated.file_type ?? prev.mimeType,
            previewUrl: (nextUpdated.file_url || prev.previewUrl || '').trim(),
            cacheVersion: nextUpdated.updated_at || nextUpdated.created_at,
          };
        });
        handleCancelEditComment();
        toast({
          title: "Success",
          description: "Comment updated successfully",
        });
      } catch (error: unknown) {
        console.error("Failed to update comment:", error);
        const status =
          error && typeof error === "object" && "status" in error
            ? Number((error as { status?: unknown }).status)
            : undefined;
        toast({
          title: status === 403 ? "Permission Denied" : "Update Failed",
          description:
            status === 403
              ? "Only the original comment author can edit this comment."
              : error instanceof Error && error.message
                ? error.message
                : "Failed to update comment",
          variant: "destructive",
        });
      } finally {
        setIsSavingCommentEdit(false);
      }
    },
    [
      editingCommentFile,
      editingCommentId,
      editingCommentText,
      handleCancelEditComment,
      isSavingCommentEdit,
      selectedTask,
      toast,
    ],
  );

  const addValidatedDiscussionFiles = useCallback(
    (incomingFiles: FileList | File[]) => {
      const { validFiles, errors } = validateTaskImageFiles(incomingFiles, attachedFiles);
      if (errors.length > 0) {
        toast({
          title: "Unsupported Attachment",
          description: errors.join(" "),
          variant: "destructive",
        });
      }
      if (validFiles.length > 0) {
        setAttachedFiles((prev) => [...prev, ...validFiles]);
      }
    },
    [attachedFiles, toast],
  );

  const handleSelectEditCommentFile = useCallback(
    (incomingFile: File | null) => {
      if (!incomingFile) return;
      const err = getTaskImageValidationError(incomingFile);
      if (err) {
        toast({
          title: "Unsupported Attachment",
          description: err,
          variant: "destructive",
        });
        return;
      }
      setEditingCommentFile(incomingFile);
    },
    [toast],
  );

  const handleFileSelect = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files;
      if (files && files.length > 0) {
        addValidatedDiscussionFiles(files);
      }
      e.target.value = "";
    },
    [addValidatedDiscussionFiles],
  );

  const removeAttachedFile = useCallback((index: number) => {
    setAttachedFiles((prev) => prev.filter((_, i) => i !== index));
  }, []);

  const handleDeleteComment = useCallback(
    async (commentId: number) => {
      if (!selectedTask) return;
      commentMutationSeqRef.current += 1;

      try {
        await apiService.deleteTaskComment(Number(selectedTask.id), commentId);
        commentMutationSeqRef.current += 1;
        setTaskComments((prev) => prev.filter((c) => c.id !== commentId));
        if (editingCommentIdRef.current === commentId) {
          handleCancelEditComment();
        }
        toast({
          title: "Success",
          description: "Comment deleted successfully",
        });
      } catch (error: unknown) {
        console.error("Failed to delete comment:", error);
        const status =
          error && typeof error === "object" && "status" in error
            ? Number((error as { status?: unknown }).status)
            : undefined;
        toast({
          title: status === 403 ? "Permission Denied" : "Error",
          description:
            status === 403
              ? "Only the original comment author can delete this comment."
              : error instanceof Error && error.message
                ? error.message
                : "Failed to delete comment",
          variant: "destructive",
        });
      }
    },
    [handleCancelEditComment, selectedTask, toast],
  );

  // Load & poll comments safely while Task Details is active (stop on 403/404, backoff on transient errors, abort on close/switch)
  useEffect(() => {
    if (commentPollTimerRef.current !== null) {
      window.clearTimeout(commentPollTimerRef.current);
      commentPollTimerRef.current = null;
    }
    if (commentPollAbortRef.current) {
      commentPollAbortRef.current.abort();
      commentPollAbortRef.current = null;
    }

    if (!selectedTask || isEditDialogOpen) {
      if (!selectedTask) {
        activeTaskCommentsIdRef.current = null;
        setTaskComments([]);
        setTaskAttachmentsError(null);
        setNewComment("");
        setAttachedFiles([]);
        handleCancelEditComment();
      }
      return;
    }

    const taskIdNum = Number(selectedTask.id);
    if (!Number.isInteger(taskIdNum) || taskIdNum <= 0) return;

    const scopeKey = getTaskCommentScopeKey(selectedTask);
    const controller = new AbortController();
    commentPollAbortRef.current = controller;
    activeTaskCommentsIdRef.current = taskIdNum;
    commentConsecutiveFailuresRef.current = 0;

    let cancelled = false;

    const scheduleNextSync = () => {
      if (cancelled || controller.signal.aborted) return;
      const blocked = commentBlockedScopesRef.current.get(scopeKey);
      if (blocked === 403 || blocked === 404) return;

      const failCount = commentConsecutiveFailuresRef.current;
      const delayMs =
        failCount > 0
          ? Math.min(30_000, 3_000 * Math.pow(2, Math.min(failCount - 1, 3)))
          : 2_500;

      commentPollTimerRef.current = window.setTimeout(async () => {
        if (cancelled || controller.signal.aborted) return;
        const result = await syncTaskComments(taskIdNum, {
          scopeKey,
          signal: controller.signal,
        });
        if (!cancelled && result !== "blocked") {
          scheduleNextSync();
        }
      }, delayMs);
    };

    void (async () => {
      const initialResult = await loadTaskComments(taskIdNum, {
        scopeKey,
        signal: controller.signal,
      });
      if (!cancelled && initialResult !== "blocked") {
        scheduleNextSync();
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
      if (commentPollTimerRef.current !== null) {
        window.clearTimeout(commentPollTimerRef.current);
        commentPollTimerRef.current = null;
      }
      if (commentPollAbortRef.current === controller) {
        commentPollAbortRef.current = null;
      }
      activeTaskCommentsIdRef.current = null;
    };
  }, [
    selectedTask,
    isEditDialogOpen,
    getTaskCommentScopeKey,
    loadTaskComments,
    syncTaskComments,
    handleCancelEditComment,
  ]);

  // Auto-scroll to bottom when discussion comments change
  useEffect(() => {
    if (discussionComments.length > 0) {
      setTimeout(() => {
        commentsEndRef.current?.scrollIntoView({ behavior: "smooth" });
      }, 100);
    }
  }, [discussionComments.length]);

  const resetEditState = useCallback(() => {
    editAttachmentRequestRef.current += 1;
    if (editAttachmentAbortRef.current) {
      editAttachmentAbortRef.current.abort();
      editAttachmentAbortRef.current = null;
    }
    const toRevoke = editNewImagesRef.current;
    editNewImagesRef.current = [];
    setIsEditDialogOpen(false);
    setEditingTask(null);
    setEditTaskForm({
      title: "",
      description: "",
      assignedTo: "",
      startDate: "",
      deadline: "",
      priority: "medium",
      projectId: "",
    });
    setEditNewImages([]);
    revokeTaskImages(toRevoke);
    setEditExistingAttachments([]);
    setEditOriginalDedicatedIds([]);
    setEditAttachmentsLoadSucceeded(false);
    setEditPendingDeleteIds([]);
    setEditAttachmentError(null);
    setEditUploadProgress(null);
    setIsLoadingEditAttachments(false);
    setConfirmDeleteEditAttachment(null);
    setConfirmRemoveAllEditAttachmentsOpen(false);
    setPreviewTaskImage((prevPreview) => {
      if (!prevPreview) return null;
      const isEditPreview = toRevoke.some(
        (img) => img.id === prevPreview.id,
      );
      return isEditPreview ? null : prevPreview;
    });
    setIsUpdatingTask(false);
    updateTaskInFlightRef.current = false;
  }, []);

  const loadEditTaskAttachments = useCallback(
    async (task: TaskWithPassMeta) => {
      const taskIdNum = Number(task.id);
      if (!Number.isInteger(taskIdNum) || taskIdNum <= 0) return;

      const reqId = ++editAttachmentRequestRef.current;
      if (editAttachmentAbortRef.current) {
        editAttachmentAbortRef.current.abort();
      }
      const controller = new AbortController();
      editAttachmentAbortRef.current = controller;

      setIsLoadingEditAttachments(true);
      setEditAttachmentsLoadSucceeded(false);
      setEditAttachmentError(null);
      try {
        const list = await apiService.getTaskAttachments(taskIdNum, controller.signal);
        if (controller.signal.aborted || editAttachmentRequestRef.current !== reqId) return;
        const originalIds = list.map((att) => att.id);
        setEditOriginalDedicatedIds(originalIds);
        setEditAttachmentsLoadSucceeded(true);
        setEditExistingAttachments(
          list.map((att) =>
            mapDedicatedAttachmentToItem(att, taskIdNum, {
              canDelete: true,
            }),
          ),
        );
      } catch (err: unknown) {
        if (
          controller.signal.aborted ||
          (err instanceof Error && err.name === "AbortError") ||
          editAttachmentRequestRef.current !== reqId
        ) {
          return;
        }
        const classified = classifyAttachmentHttpError(err);
        setEditAttachmentsLoadSucceeded(false);
        setEditOriginalDedicatedIds([]);
        setEditExistingAttachments([]);
        setEditAttachmentError(classified.message);
      } finally {
        if (editAttachmentRequestRef.current === reqId) {
          setIsLoadingEditAttachments(false);
        }
      }
    },
    [],
  );

  const handleEditClick = useCallback(
    (task: TaskWithPassMeta) => {
      const toRevoke = editNewImagesRef.current;
      editNewImagesRef.current = [];
      setEditNewImages([]);
      revokeTaskImages(toRevoke);

      setEditingTask(task);
      setEditTaskForm({
        title: task.title,
        description: task.description,
        assignedTo: task.assignedTo[0] || "",
        startDate: formatDateForInput(task.startDate),
        deadline: formatDateForInput(task.deadline),
        priority: task.priority || "medium",
        projectId: task.projectId ? String(task.projectId) : "",
      });
      setEditExistingAttachments([]);
      setEditOriginalDedicatedIds([]);
      setEditAttachmentsLoadSucceeded(false);
      setEditPendingDeleteIds([]);
      setEditAttachmentError(null);
      setEditUploadProgress(null);
      setConfirmDeleteEditAttachment(null);
      setConfirmRemoveAllEditAttachmentsOpen(false);
      setIsEditDialogOpen(true);
      void loadEditTaskAttachments(task);
    },
    [loadEditTaskAttachments],
  );

  const handleReassignClick = useCallback((task: TaskWithPassMeta) => {
    setReassignTask(task);
    // Set default deadline and start date using IST calendar date
    const todayString = getTodayISTYMD();
    const existingDeadline = formatDateForInput(task.deadline);
    const existingStartDate = formatDateForInput(task.startDate);

    const defaultDeadline =
      existingDeadline && existingDeadline >= todayString
        ? existingDeadline
        : todayString;

    setReassignForm({
      title: task.title,
      description: task.description,
      assignedTo: task.assignedTo[0] || "",
      startDate: existingStartDate || todayString,
      deadline: defaultDeadline,
      priority: task.priority,
      projectId: task.projectId ? String(task.projectId) : "",
    });
    setIsReassignDialogOpen(true);
  }, []);

  const resetReassignState = useCallback(() => {
    setIsReassignDialogOpen(false);
    setReassignTask(null);
    setReassignForm({
      title: "",
      description: "",
      assignedTo: "",
      startDate: getTodayISTYMD(),
      deadline: getTodayISTYMD(),
      priority: "medium",
      projectId: "",
    });
    setIsReassigning(false);
  }, []);

  const handleReassignTask = useCallback(async () => {
    if (!reassignTask) return;
    if (!authToken) {
      toast({
        title: "Authentication required",
        description: "Please log in again to reassign tasks.",
        variant: "destructive",
      });
      return;
    }

    // Validate deadline is not in the past (IST YYYY-MM-DD comparison)
    if (reassignForm.deadline) {
      const todayString = getTodayISTYMD();

      if (reassignForm.deadline < todayString) {
        toast({
          title: "Invalid deadline",
          description:
            "Task deadline cannot be in the past. Please select today or a future date.",
          variant: "destructive",
        });
        return;
      }

      if (reassignForm.startDate && reassignForm.deadline < reassignForm.startDate) {
        toast({
          title: "Invalid deadline",
          description: "Task deadline cannot be earlier than the start date.",
          variant: "destructive",
        });
        return;
      }
    }

    const trimmedTitle = reassignForm.title.trim();
    const trimmedDescription = reassignForm.description.trim();
    if (!trimmedTitle) {
      toast({
        title: "Title required",
        description: "Task title cannot be empty.",
        variant: "destructive",
      });
      return;
    }
    if (!trimmedDescription) {
      toast({
        title: "Description required",
        description: "Task description cannot be empty.",
        variant: "destructive",
      });
      return;
    }

    if (!reassignForm.assignedTo) {
      toast({
        title: "Assignee required",
        description: "Please choose who the task should be assigned to.",
        variant: "destructive",
      });
      return;
    }

    const assignedToNumber = Number(reassignForm.assignedTo);
    if (!Number.isFinite(assignedToNumber)) {
      toast({
        title: "Invalid assignee",
        description: "Unable to determine the selected assignee.",
        variant: "destructive",
      });
      return;
    }

    const payload = {
      title: trimmedTitle,
      description: trimmedDescription,
      assigned_to: assignedToNumber,
      start_date: reassignForm.startDate || null,
      due_date: reassignForm.deadline || null,
      priority: frontendToBackendPriority[reassignForm.priority || "medium"],
      status: "Pending", // Reset status to Pending when reassigning
      project_id: reassignForm.projectId
        ? Number(reassignForm.projectId)
        : null,
    };

    setIsReassigning(true);
    try {
      const updatedTask: BackendTask = await apiService.updateTask(reassignTask.id, payload);

      // Explicitly update status to 'Pending' (todo) via the dedicated status endpoint
      // This is necessary because the general update endpoint might not process status changes for overdue tasks
      let statusResponse: BackendTask | null = null;
      let statusResetSucceeded = false;
      try {
        const res = await apiService.updateTaskStatus(reassignTask.id, "Pending", {
          title: trimmedTitle,
          assigned_to: assignedToNumber
        });
        statusResetSucceeded = true;
        if (res && typeof res === "object" && "task_id" in res) {
          statusResponse = res as BackendTask;
        }
      } catch (statusError) {
        console.warn(
          "Failed to explicitly reset status during reassignment:",
          statusError,
        );
        // We continue anyway as the main update might have worked or we'll optimistic update locally
      }

      let converted = mapBackendTaskToFrontend(statusResponse ?? updatedTask);

      // Force status to 'todo' (Pending) in local state without retaining stale `is_overdue: true`
      if (statusResetSucceeded && !statusResponse) {
        const resetBackendOverdue =
          converted.is_overdue === false ? false : undefined;
        converted = {
          ...converted,
          rawStatus: "todo",
          status: "todo",
          is_overdue: resetBackendOverdue,
          isOverdue: resetBackendOverdue,
        };
      } else {
        converted = {
          ...converted,
          rawStatus: "todo",
          status:
            converted.is_overdue === true ? "overdue" : "todo",
        };
      }

      setTasks((prev) =>
        prev.map((task) => (task.id === converted.id ? converted : task)),
      );
      setSelectedTask((prev) =>
        prev && prev.id === converted.id ? converted : prev,
      );

      await fetchAndStoreHistory(converted.id);

      // Send notification to the new assignee
      if (
        converted.assignedTo[0] &&
        userId &&
        converted.assignedTo[0] !== userId
      ) {
        addNotification({
          title: "Task Reassigned",
          message: `${user?.name} reassigned you a task: "${converted.title}"`,
          type: "task",
          metadata: {
            taskId: converted.id,
            requesterId: user?.id,
            requesterName: user?.name,
          },
        });
      }

      toast({
        title: "Task reassigned successfully",
        description: `Task "${converted.title}" has been reassigned to ${getAssigneeLabel(converted.assignedTo[0] || "")} and reset to To Do.`,
      });

      resetReassignState();
    } catch (error) {
      console.error("Failed to reassign task", error);
      const message =
        error instanceof Error
          ? error.message
          : "Unable to reassign the task. Please try again.";
      toast({
        title: "Task reassignment failed",
        description: message,
        variant: "destructive",
      });
    } finally {
      setIsReassigning(false);
    }
  }, [
    authToken,
    authorizedHeaders,
    fetchAndStoreHistory,
    getAssigneeLabel,
    reassignForm,
    reassignTask,
    resetReassignState,
    toast,
    user,
    userId,
    addNotification,
  ]);

  const handleUpdateTask = useCallback(async (confirmedRemoveAll = false) => {
    if (!editingTask) return;
    if (!authToken) {
      toast({
        title: "Authentication required",
        description: "Please log in again to update tasks.",
        variant: "destructive",
      });
      return;
    }

    // Validate deadline is required
    if (!editTaskForm.deadline) {
      toast({
        title: "Deadline required",
        description: "Please set a deadline for the task.",
        variant: "destructive",
      });
      return;
    }

    // Validate deadline is not in the past (IST YYYY-MM-DD comparison)
    if (extractCalendarYMD(editTaskForm.deadline) && (extractCalendarYMD(editTaskForm.deadline) as string) < getTodayISTYMD()) {
      toast({
        title: "Invalid deadline",
        description:
          "Task deadline cannot be in the past. Please select today or a future date.",
        variant: "destructive",
      });
      return;
    }

    const trimmedTitle = editTaskForm.title.trim();
    const trimmedDescription = editTaskForm.description.trim();
    if (!trimmedTitle) {
      toast({
        title: "Title required",
        description: "Task title cannot be empty.",
        variant: "destructive",
      });
      return;
    }
    if (!trimmedDescription) {
      toast({
        title: "Description required",
        description: "Task description cannot be empty.",
        variant: "destructive",
      });
      return;
    }

    const currentAssignee = editingTask.assignedTo[0] || "";
    const nextAssignee = editTaskForm.assignedTo || currentAssignee;
    if (!nextAssignee) {
      toast({
        title: "Assignee required",
        description: "Please choose who the task should be assigned to.",
        variant: "destructive",
      });
      return;
    }

    const assignedToNumber = Number(nextAssignee);
    if (!Number.isFinite(assignedToNumber)) {
      toast({
        title: "Invalid assignee",
        description: "Unable to determine the selected assignee.",
        variant: "destructive",
      });
      return;
    }

    const payload: Record<string, unknown> = {
      task_id: Number(editingTask.id),
      title: trimmedTitle,
      description: trimmedDescription,
      assigned_to: assignedToNumber,
      priority: frontendToBackendPriority[editTaskForm.priority || editingTask.priority || "medium"],
      due_date: editTaskForm.deadline || null,
      start_date: editTaskForm.startDate || null,
      // Always send project_id — null when task has no project (API spec requires the field)
      project_id: editTaskForm.projectId
        ? Number(editTaskForm.projectId)
        : (editingTask.projectId ? Number(editingTask.projectId) : null),
    };

    const pendingUploads = [...editNewImagesRef.current];
    const hasAttachmentChanges =
      editPendingDeleteIds.length > 0 || pendingUploads.length > 0;
    const preCheckPlan = buildEditAttachmentSavePlan({
      attachmentsLoadSucceeded: editAttachmentsLoadSucceeded,
      originalDedicatedIds: editOriginalDedicatedIds,
      existingItems: editExistingAttachments,
      pendingDeleteItemIds: editPendingDeleteIds,
      newFiles: pendingUploads.map((img) => img.file),
    });

    if (preCheckPlan.action === "blocked") {
      setEditAttachmentError(preCheckPlan.reason);
      toast({
        title: "Cannot Save Attachment Changes",
        description: preCheckPlan.reason,
        variant: "destructive",
      });
      return;
    }

    if (preCheckPlan.action === "put" && preCheckPlan.requiresConfirmRemoveAll && !confirmedRemoveAll) {
      setConfirmRemoveAllEditAttachmentsOpen(true);
      return;
    }

    if (updateTaskInFlightRef.current) return;
    updateTaskInFlightRef.current = true;
    setIsUpdatingTask(true);
    setEditAttachmentError(null);

    let converted: TaskWithPassMeta = editingTask;
    let taskFieldsUpdated = false;
    try {
      const normalizedOrigDeadline = formatDateForInput(editingTask.deadline);
      const normalizedOrigStart = formatDateForInput(editingTask.startDate);
      const normalizedOrigPriority = editingTask.priority || "medium";
      const normalizedOrigProject = editingTask.projectId ? String(editingTask.projectId) : "";
      const hasTaskFieldChanges =
        trimmedTitle !== editingTask.title.trim() ||
        trimmedDescription !== (editingTask.description || "").trim() ||
        String(assignedToNumber) !== String(currentAssignee) ||
        (editTaskForm.deadline || "") !== normalizedOrigDeadline ||
        (editTaskForm.startDate || "") !== normalizedOrigStart ||
        (editTaskForm.priority || "medium") !== normalizedOrigPriority ||
        (editTaskForm.projectId || "") !== normalizedOrigProject;

      // Save task field changes when modified (or when saving without attachment edits)
      if (hasTaskFieldChanges || !hasAttachmentChanges) {
        const updatedTask: BackendTask = await apiService.updateTask(editingTask.id, payload);
        converted = mapBackendTaskToFrontend(updatedTask);
        taskFieldsUpdated = true;
        setEditingTask(converted);
        setTasks((prev) =>
          prev.map((task) => (task.id === converted.id ? converted : task)),
        );
        setSelectedTask((prev) =>
          prev && prev.id === converted.id ? converted : prev,
        );

        setProjects(prev => prev.map(p => {
          const pid = String(p.project_id || p.id);
          const currentTasks = p.tasks || [];
          const taskExistsInThisProject = currentTasks.some(t => String(t.id) === String(converted.id));
          const belongsInThisProject = converted.projectId !== null &&
            converted.projectId !== undefined &&
            String(pid) === String(converted.projectId);

          if (taskExistsInThisProject && !belongsInThisProject) {
            return {
              ...p,
              tasks: currentTasks.filter(t => String(t.id) !== String(converted.id)),
              task_count: Math.max(0, (p.task_count || 0) - 1)
            };
          } else if (!taskExistsInThisProject && belongsInThisProject) {
            return {
              ...p,
              tasks: [converted, ...currentTasks],
              task_count: (p.task_count || 0) + 1
            };
          } else if (taskExistsInThisProject && belongsInThisProject) {
            return {
              ...p,
              tasks: currentTasks.map(t => String(t.id) === String(converted.id) ? converted : t)
            };
          }
          return p;
        }));
      }

      const taskIdNum = Number(converted.id);
      let uploadedCount = 0;
      let removedCount = 0;

      // Execute PUT /{company_slug}/tasks/{task_id}/attachments ONLY when attachments changed
      if (preCheckPlan.action === "put") {
        // Reconcile against latest server attachments to prevent overwriting concurrent uploads
        let latestServerList: TaskAttachmentOut[] | null = null;
        try {
          latestServerList = await apiService.getTaskAttachments(taskIdNum);
        } catch {
          latestServerList = null;
        }

        const checkedPlan = buildEditAttachmentSavePlan({
          attachmentsLoadSucceeded: editAttachmentsLoadSucceeded,
          originalDedicatedIds: editOriginalDedicatedIds,
          existingItems: editExistingAttachments,
          pendingDeleteItemIds: editPendingDeleteIds,
          newFiles: pendingUploads.map((img) => img.file),
          latestServerDedicatedIds: latestServerList
            ? latestServerList.map((a) => a.id)
            : undefined,
        });

        if (checkedPlan.action === "conflict" && latestServerList) {
          setEditOriginalDedicatedIds(latestServerList.map((a) => a.id));
          setEditExistingAttachments(
            latestServerList.map((att) =>
              mapDedicatedAttachmentToItem(att, taskIdNum, { canDelete: true }),
            ),
          );
          const msg =
            "Attachments on this task changed on the server while you were editing. The list has been refreshed so nothing is overwritten — review and click Save Changes again.";
          setEditAttachmentError(msg);
          toast({
            title: "Attachment List Updated on Server",
            description: msg,
            variant: "destructive",
          });
          return;
        }

        if (checkedPlan.action === "put") {
          setEditUploadProgress({
            completed: 1,
            total: 2,
            phaseLabel: "Updating task attachments...",
          });

          try {
            const updatedAttachmentList = await apiService.updateTaskAttachments(
              taskIdNum,
              checkedPlan.keepAttachmentIds,
              checkedPlan.newFiles,
            );
            uploadedCount = checkedPlan.newFiles.length;
            removedCount = editPendingDeleteIds.length;

            const uploadedIds = new Set(pendingUploads.map((img) => img.id));
            pendingUploads.forEach((img) => {
              if (img.previewUrl) URL.revokeObjectURL(img.previewUrl);
            });
            editNewImagesRef.current = [];
            setEditNewImages([]);
            setEditPendingDeleteIds([]);
            setPreviewTaskImage((prevPreview) =>
              prevPreview &&
              (uploadedIds.has(prevPreview.id) ||
                editPendingDeleteIds.includes(prevPreview.id))
                ? null
                : prevPreview,
            );

            const refreshedDedicated =
              updatedAttachmentList.length > 0 || checkedPlan.keepAttachmentIds.length === 0
                ? updatedAttachmentList
                : await apiService.getTaskAttachments(taskIdNum).catch(() => updatedAttachmentList);

            setEditOriginalDedicatedIds(refreshedDedicated.map((a) => a.id));
            setEditAttachmentsLoadSucceeded(true);
            setEditExistingAttachments(
              refreshedDedicated.map((att) =>
                mapDedicatedAttachmentToItem(att, taskIdNum, { canDelete: true }),
              ),
            );
            if (selectedTask && selectedTask.id === converted.id) {
              setSelectedTaskDedicatedAttachments(refreshedDedicated);
            }
            setEditUploadProgress({
              completed: 2,
              total: 2,
              phaseLabel: "Attachments updated",
            });
          } catch (attErr: unknown) {
            const classified = classifyAttachmentHttpError(attErr);
            const partialMsg = taskFieldsUpdated
              ? `Task details saved, but attachment update failed: ${classified.message}. Your pending changes are preserved — click Save Changes to retry.`
              : `Failed to update task attachments: ${classified.message}.`;
            setEditAttachmentError(partialMsg);
            toast({
              title: taskFieldsUpdated
                ? "Task Saved With Attachment Warning"
                : "Attachment Update Failed",
              description: partialMsg,
              variant: "destructive",
            });
            return;
          }
        }
      }

      if (taskFieldsUpdated) {
        await fetchAndStoreHistory(converted.id);
      }

      const attachmentSummaryParts: string[] = [];
      if (uploadedCount > 0) attachmentSummaryParts.push(`${uploadedCount} file(s) uploaded`);
      if (removedCount > 0) attachmentSummaryParts.push(`${removedCount} removed`);

      toast({
        title: "Task updated",
        description:
          attachmentSummaryParts.length > 0
            ? `Task "${converted.title}" updated (${attachmentSummaryParts.join(", ")}).`
            : `Task "${converted.title}" has been updated successfully.`,
      });

      resetEditState();
    } catch (error) {
      console.error("Failed to update task", error);
      const message =
        error instanceof Error
          ? error.message
          : "Unable to update the task. Please try again.";
      toast({
        title: "Task update failed",
        description: message,
        variant: "destructive",
      });
    } finally {
      setEditUploadProgress(null);
      setIsUpdatingTask(false);
      updateTaskInFlightRef.current = false;
    }
  }, [
    authToken,
    editAttachmentsLoadSucceeded,
    editExistingAttachments,
    editOriginalDedicatedIds,
    editPendingDeleteIds,
    editTaskForm.assignedTo,
    editTaskForm.deadline,
    editTaskForm.description,
    editTaskForm.priority,
    editTaskForm.projectId,
    editTaskForm.startDate,
    editTaskForm.title,
    editingTask,
    fetchAndStoreHistory,
    resetEditState,
    selectedTask,
    toast,
  ]);

  const handleDeleteTask = useCallback(
    async (taskId: string) => {
      if (!authToken) {
        toast({
          title: "Authentication required",
          description: "Please log in again to delete tasks.",
          variant: "destructive",
        });
        return;
      }

      const confirmDelete = window.confirm(
        "Are you sure you want to delete this task?",
      );
      if (!confirmDelete) return;

      setDeletingTaskId(taskId);
      try {
        await apiService.deleteTask(taskId);

        setTasks((prev) => prev.filter((task) => task.id !== taskId));
        // Also remove from project tasks if present
        setProjects((prev) =>
          prev.map(p => {
            const pid = String(p.project_id || p.id);
            const currentProjectTasks = p.tasks || [];
            const taskExistsInProject = currentProjectTasks.some((t: any) => String(t.id || t.task_id) === taskId);

            if (taskExistsInProject) {
              return {
                ...p,
                tasks: currentProjectTasks.filter((t: any) => String(t.id || t.task_id) !== taskId),
                task_count: Math.max(0, (p.task_count || 0) - 1)
              };
            }
            return p;
          })
        );
        setSelectedTask((prev) => (prev && prev.id === taskId ? null : prev));
        setTaskHistory((prev) => {
          if (!(taskId in prev)) return prev;
          const next = { ...prev };
          delete next[taskId];
          return next;
        });

        toast({
          title: "Task deleted",
          description: "The task has been removed successfully.",
        });
      } catch (error) {
        console.error("Failed to delete task", error);
        const message =
          error instanceof Error
            ? error.message
            : "Unable to delete the task. Please try again.";
        toast({
          title: "Task deletion failed",
          description: message,
          variant: "destructive",
        });
      } finally {
        setDeletingTaskId(null);
      }
    },
    [authToken, authorizedHeaders, toast],
  );

  // Helper function to check if task is overdue (backend `is_overdue` authoritative with IST fallback)
  const isTaskOverdue = useCallback(
    (task: TaskWithPassMeta): boolean => {
      return resolveTaskOverdue(task, { todayISTOverride: syncedTodayYMD });
    },
    [syncedTodayYMD],
  );

  // Helper function to check if a status transition is allowed
  const isStatusTransitionAllowed = useCallback(
    (
      currentStatus: BaseTask["status"],
      newStatus: BaseTask["status"],
    ): boolean => {
      // 1. If task is overdue, it cannot be changed anymore
      if (currentStatus === "overdue") {
        return false;
      }

      // 2. All other transitions allowed
      return true;

      // Define status hierarchy
      const statusHierarchy: BaseTask["status"][] = [
        "todo",
        "in-progress",
        "overdue",
        "completed",
        "cancelled",
      ];
      const currentIndex = statusHierarchy.indexOf(currentStatus);
      const newIndex = statusHierarchy.indexOf(newStatus);

      // 2. Can always stay at current status
      if (currentStatus === newStatus) return true;

      // 3. Can move from 'todo' to 'in-progress' and back
      if (
        (currentStatus === "todo" && newStatus === "in-progress") ||
        (currentStatus === "in-progress" && newStatus === "todo")
      ) {
        return true;
      }

      // 4. Allow moving from 'overdue' to 'in-progress' or 'completed'
      if (currentStatus === "overdue") {
        return ["in-progress", "completed", "cancelled"].includes(newStatus);
      }

      // 5. Once completed or cancelled, can go back to 'in-progress' or 'todo' (reopening)
      if (currentStatus === "completed" || currentStatus === "cancelled") {
        return ["todo", "in-progress"].includes(newStatus);
      }

      // 6. Can move forward in hierarchy
      if (newIndex > currentIndex) {
        return true;
      }

      return false;
    },
    [normalizedUserRole],
  );

  // Check if task can be deleted/cancelled
  // Task can only be deleted by creator if status is 'todo' (not started)
  // Once assignee changes status to 'in-progress' or beyond, creator cannot delete
  const canDeleteTask = useCallback(
    (task: TaskWithPassMeta): boolean => {
      if (!userId) return false;

      // Creator and Admin/HR can delete
      const isCreator = task.assignedBy === userId;
      const isAdminOrHR = ["admin", "hr"].includes(normalizedUserRole);

      return isCreator || isAdminOrHR;
    },
    [userId, normalizedUserRole],
  );

  // Check if task can be reassigned
  // Task can be reassigned by creator if status is 'completed' or 'cancelled'
  const canReassignTask = useCallback(
    (task: TaskWithPassMeta): boolean => {
      if (!userId) return false;

      // Creator and Admin/HR can reassign
      const isCreator = task.assignedBy === userId;
      const isAdminOrHR = ["admin", "hr"].includes(normalizedUserRole);

      return isCreator || isAdminOrHR;
    },
    [userId, normalizedUserRole],
  );

  // Update task status
  const updateTaskStatus = async (
    taskId: string,
    newStatus: BaseTask["status"],
  ) => {
    setUpdatingTaskId(taskId);
    try {
      const backendStatus = frontendToBackendStatus[newStatus];

      const foundTask = tasks.find(t => t.id === taskId);
      // Guard: If task is overdue, block ANY change
      if (
        foundTask &&
        resolveTaskOverdue(foundTask, { todayISTOverride: syncedTodayYMD })
      ) {
        toast({
          title: "Status Locked",
          description: "Overdue tasks cannot be changed to any other status.",
          variant: "destructive"
        });
        setUpdatingTaskId(null);
        return;
      }

      // Find the task to get required backend fields (title + assigned_to)
      let taskTitle: string | undefined;
      let taskAssignedTo: string | undefined;
      if (foundTask) {
        taskTitle = foundTask.title;
        taskAssignedTo = foundTask.assignedTo?.[0] || String(foundTask.assignedBy || "");
      } else {
        // Search in projects as fallback
        for (const project of projects) {
          const ptask = (project.tasks || []).find((t: any) => String(t.id || t.task_id) === taskId);
          if (ptask) {
            taskTitle = ptask.title || ptask.task_name || ptask.taskTitle || "Task";
            taskAssignedTo = ptask.assignedTo?.[0] ?? String(ptask.assigned_to ?? ptask.user_id ?? "");
            break;
          }
        }
      }

      // Final fallback if still not found
      if (!taskTitle) taskTitle = "Task";
      if (taskAssignedTo === undefined) taskAssignedTo = "";

      const updatedTask: BackendTask = await apiService.updateTaskStatus(
        taskId,
        backendStatus,
        {
          title: taskTitle,
          assigned_to: taskAssignedTo,
          priority: foundTask?.priority || "Medium",
          description: foundTask?.description || ""
        }
      );
      const convertedTask = mapBackendTaskToFrontend(updatedTask);

      // Update tasks list immediately
      setTasks((prev) =>
        prev.map((task) => (task.id === taskId ? convertedTask : task)),
      );

      // Update selected task if it's the one being updated
      setSelectedTask((prev) =>
        prev && prev.id === taskId ? convertedTask : prev,
      );

      // Also update project tasks if they belong to a project and are loaded
      setProjects(prev => prev.map(p => {
        const pid = String(p.project_id || p.id);
        if (convertedTask.projectId && String(pid) === String(convertedTask.projectId)) {
          return {
            ...p,
            tasks: (p.tasks || []).map(t => String(t.id) === String(convertedTask.id) ? convertedTask : t)
          };
        }
        return p;
      }));

      await fetchAndStoreHistory(convertedTask.id);

      toast({
        title: "Status updated successfully",
        description: `Task marked as ${newStatus.replace("-", " ")}`,
      });
    } catch (err: unknown) {
      console.error("Failed to update task status", err);
      const message =
        err instanceof Error
          ? err.message
          : "Unable to update task status. Please try again.";
      toast({
        title: "Status update failed",
        description: message,
        variant: "destructive",
      });
    } finally {
      setUpdatingTaskId(null);
    }
  };

  // Get status color
  const getStatusColor = (status: BaseTask["status"]) => {
    switch (status) {
      case "todo":
        return "bg-slate-500";
      case "in-progress":
        return "bg-blue-500";
      case "overdue":
        return "bg-orange-500";
      case "completed":
        return "bg-green-500";
      case "cancelled":
        return "bg-red-500";
      default:
        return "bg-gray-500";
    }
  };

  // Get priority color
  const getPriorityColor = (priority: BaseTask["priority"]) => {
    switch (priority) {
      case "low":
        return "bg-emerald-500 text-white";
      case "medium":
        return "bg-blue-500 text-white";
      case "high":
        return "bg-yellow-500 text-black";
      case "urgent":
        return "bg-red-500 text-white";
      default:
        return "bg-slate-400 text-white";
    }
  };

  // Capitalize priority text
  const capitalizePriority = (priority: BaseTask["priority"]) => {
    return priority.charAt(0).toUpperCase() + priority.slice(1);
  };

  // Export function — calls backend API
  const handleExport = useCallback(async () => {
    setIsExporting(true);
    try {
      const params: Parameters<typeof apiService.getTaskManagementReport>[0] =
        {};

      if (exportPeriodType !== "all") {
        params.period_type = exportPeriodType;
        if (exportPeriodType === "monthly") {
          params.month = Number(exportMonth);
          params.year = Number(exportYear);
        } else if (exportPeriodType === "quarterly") {
          params.quarter = Number(exportQuarter);
          params.year = Number(exportYear);
        } else if (exportPeriodType === "custom") {
          if (exportStartDate) params.start_date = exportStartDate;
          if (exportEndDate) params.end_date = exportEndDate;
        }
      }

      if (exportStatusFilter !== "all") {
        params.status = exportStatusFilter;
      }

      if (exportDepartmentFilter !== "all") {
        params.department = exportDepartmentFilter;
      }

      const blob = await apiService.getTaskManagementReport(params);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `task_management_report_${getTodayISTYMD()}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      toast({
        title: "Export Successful",
        description: "Task Management Report downloaded as PDF.",
      });
      setIsExportDialogOpen(false);
    } catch (error) {
      console.error("Export failed:", error);
      const message =
        error instanceof Error
          ? error.message
          : "Failed to export report. Please try again.";
      toast({
        title: "Export Failed",
        description: message,
        variant: "destructive",
      });
    } finally {
      setIsExporting(false);
    }
  }, [
    exportPeriodType,
    exportMonth,
    exportQuarter,
    exportYear,
    exportStartDate,
    exportEndDate,
    exportStatusFilter,
    exportDepartmentFilter,
    toast,
  ]);

  const handleProjectExport = useCallback(() => {
    // If no projects are loaded or filtered
    if (filteredProjects.length === 0) {
      toast({
        title: "No projects to export",
        description: "There are no projects available to export.",
        variant: "destructive",
      });
      return;
    }

    // Determine target projects:
    // 1. If user expanded specific project(s), export those expanded project(s).
    // 2. If no project is expanded, export all currently filtered projects.
    const targetProjects = expandedProjectsForExport.length > 0
      ? expandedProjectsForExport
      : filteredProjects;

    const totalTasksCount = targetProjects.reduce(
      (sum, p) => sum + (Array.isArray(p.filteredTasks) ? p.filteredTasks.length : 0),
      0,
    );

    if (totalTasksCount === 0) {
      toast({
        title: "No tasks to export",
        description: "The selected project(s) do not contain any tasks to export.",
      });
      return;
    }

    setIsProjectExporting(true);

    const statusLabels: Record<BaseTask["status"], string> = {
      todo: "To Do",
      "in-progress": "In Progress",
      overdue: "Overdue",
      completed: "Completed",
      cancelled: "Cancelled",
    };

    try {
      const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
      const margin = 36;
      const pageWidth = doc.internal.pageSize.getWidth();
      const pageHeight = doc.internal.pageSize.getHeight();
      const tableWidth = pageWidth - margin * 2;
      const columns = [
        { title: "Task / Description", width: tableWidth * 0.28 },
        { title: "Assigned To", width: tableWidth * 0.17 },
        { title: "Assigned By", width: tableWidth * 0.17 },
        { title: "Priority", width: tableWidth * 0.1 },
        { title: "Deadline", width: tableWidth * 0.14 },
        { title: "Status", width: tableWidth * 0.14 },
      ];
      const headerHeight = 24;
      let y = 112;

      const isSingleProject = targetProjects.length === 1;
      const singleProject = targetProjects[0];

      // Draw Main Header
      const drawMainHeader = (projectName?: string) => {
        doc.setFont("helvetica", "bold");
        doc.setFontSize(18);
        doc.setTextColor(15, 23, 42);
        doc.text("Project Task Report", margin, 48);

        doc.setFontSize(11);
        if (isSingleProject) {
          doc.text(`Project: ${singleProject.name}`, margin, 72);
          doc.setFont("helvetica", "normal");
          doc.text(`Total Tasks: ${singleProject.filteredTasks?.length || 0}`, pageWidth - margin, 72, {
            align: "right",
          });
        } else {
          doc.text(
            projectName ? `Project: ${projectName}` : `All Filtered Projects (${targetProjects.length} Projects)`,
            margin,
            72,
          );
          doc.setFont("helvetica", "normal");
          doc.text(`Total Tasks: ${totalTasksCount}`, pageWidth - margin, 72, {
            align: "right",
          });
        }

        doc.setFontSize(9);
        doc.setTextColor(100, 116, 139);
        doc.text(`Generated: ${formatCalendarYMD(getTodayISTYMD(), "MMM dd, yyyy")}`, margin, 90);
      };

      const drawTableHeader = () => {
        doc.setFillColor(79, 70, 229);
        doc.rect(margin, y, tableWidth, headerHeight, "F");
        doc.setFont("helvetica", "bold");
        doc.setFontSize(9);
        doc.setTextColor(255, 255, 255);

        let x = margin;
        columns.forEach((column) => {
          doc.text(column.title, x + 6, y + 16);
          x += column.width;
        });
        y += headerHeight;
      };

      drawMainHeader();
      drawTableHeader();

      targetProjects.forEach((proj, projIndex) => {
        const tasksToExport = Array.isArray(proj.filteredTasks) ? proj.filteredTasks : [];

        // If multiple projects, print a project subheader bar if not single project
        if (!isSingleProject) {
          if (y + 36 > pageHeight - margin) {
            doc.addPage();
            y = 112;
            drawMainHeader(proj.name);
            drawTableHeader();
          }

          // Project separator section
          doc.setFillColor(241, 245, 249);
          doc.rect(margin, y, tableWidth, 24, "F");
          doc.setFont("helvetica", "bold");
          doc.setFontSize(10);
          doc.setTextColor(30, 41, 59);
          doc.text(`📁 Project: ${proj.name} (${tasksToExport.length} task${tasksToExport.length === 1 ? "" : "s"})`, margin + 8, y + 16);
          y += 24;
        }

        if (tasksToExport.length === 0) {
          if (y + 24 > pageHeight - margin) {
            doc.addPage();
            y = 112;
            drawMainHeader(proj.name);
            drawTableHeader();
          }
          doc.setFont("helvetica", "italic");
          doc.setFontSize(8);
          doc.setTextColor(100, 116, 139);
          doc.text("No tasks found for this project.", margin + 12, y + 16);
          y += 24;
          return;
        }

        doc.setFont("helvetica", "normal");
        doc.setFontSize(8);
        doc.setTextColor(15, 23, 42);

        tasksToExport.forEach((task, index) => {
          const assignedTo = getAssignedToInfo(
            task.assignedTo?.[0] || "",
            task.assignedToRole,
            task.assignedToName,
          ).name;
          const assignedBy = getAssignedByInfo(
            task.assignedBy,
            task.assignedByRole,
            task.assignedByName,
          ).name;
          const taskDetails = [
            `#${task.id || "—"} ${task.title || "Untitled task"}`,
            task.description ? `Description: ${task.description}` : "",
          ].filter(Boolean).join("\n");
          const values = [
            taskDetails,
            assignedTo,
            assignedBy,
            capitalizePriority(task.priority || "medium"),
            formatDisplayDate(task.deadline),
            statusLabels[task.status] || String(task.status || "Unknown"),
          ];
          const cellLines = values.map((value, cellIndex) => {
            const lines = doc.splitTextToSize(String(value || "-"), columns[cellIndex].width - 12);
            if (lines.length <= 5) return lines;
            const truncatedLines = lines.slice(0, 5);
            truncatedLines[4] = `${truncatedLines[4].slice(0, -3)}...`;
            return truncatedLines;
          });
          const rowHeight = Math.max(
            28,
            Math.max(...cellLines.map((lines) => lines.length)) * 11 + 12,
          );

          if (y + rowHeight > pageHeight - margin) {
            doc.addPage();
            y = 112;
            drawMainHeader(!isSingleProject ? proj.name : undefined);
            drawTableHeader();
            doc.setFont("helvetica", "normal");
            doc.setFontSize(8);
            doc.setTextColor(15, 23, 42);
          }

          doc.setFillColor(index % 2 === 0 ? 248 : 255, index % 2 === 0 ? 250 : 255, 252);
          doc.setDrawColor(226, 232, 240);
          doc.rect(margin, y, tableWidth, rowHeight, "FD");

          let x = margin;
          columns.forEach((column, cellIndex) => {
            cellLines[cellIndex].forEach((line, lineIndex) => {
              doc.text(line, x + 6, y + 14 + lineIndex * 11);
            });
            x += column.width;
            if (cellIndex < columns.length - 1) {
              doc.line(x, y, x, y + rowHeight);
            }
          });
          y += rowHeight;
        });

        // Add small spacing between projects if multi-project
        if (!isSingleProject && projIndex < targetProjects.length - 1) {
          y += 12;
        }
      });

      const fileName = isSingleProject
        ? `${String(singleProject.name || "project").replace(/[^a-z0-9]+/gi, "_").replace(/^_+|_+$/g, "").toLowerCase() || "project"}_task_report_${getTodayISTYMD()}.pdf`
        : `projects_task_report_${getTodayISTYMD()}.pdf`;

      doc.save(fileName);
      toast({
        title: "Export Successful",
        description: isSingleProject
          ? `${singleProject.name} task report downloaded as PDF.`
          : `${targetProjects.length} project(s) task report downloaded as PDF.`,
      });
    } catch (error) {
      console.error("Project task export failed:", error);
      toast({
        title: "Export Failed",
        description: error instanceof Error ? error.message : "Failed to export project report.",
        variant: "destructive",
      });
    } finally {
      setIsProjectExporting(false);
    }
  }, [
    filteredProjects,
    expandedProjectsForExport,
    getAssignedByInfo,
    getAssignedToInfo,
    toast,
  ]);

  return (
    <div className="w-full space-y-6">
      {/* Modern Header */}
      <div className="bg-gradient-to-r from-slate-50 to-gray-100 dark:from-slate-900 dark:to-gray-800 rounded-2xl p-6 shadow-sm border-2 border-[#000000]">
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
          <div>
            <h1 className="text-[30px] font-black text-black dark:text-white tracking-tight">
              Task Management
            </h1>
            <p className="text-[14px] text-black dark:text-white font-medium mt-1">
              Efficiently organize, track, and manage all your tasks in one place
            </p>
          </div>
          <div className="flex items-center gap-3">


            {canAssignTasks() && (
              <Dialog
                open={isCreateDialogOpen}
                onOpenChange={handleCreateDialogOpenChange}
              >
                <DialogTrigger asChild>
                  <Button className="h-9 px-6 rounded-full font-bold gap-2 bg-gradient-to-r from-violet-600 to-purple-600 hover:from-violet-700 hover:to-purple-700 shadow-md text-white transition-all" style={{ fontSize: "14px" }}>
                    <Plus className="h-4 w-4" />
                    Create Task
                  </Button>
                </DialogTrigger>
                <DialogContent className="max-w-3xl max-h-[92vh] overflow-y-auto overflow-x-hidden p-0 gap-0 rounded-2xl border-2 shadow-2xl bg-white dark:bg-slate-950">
                  {/* Dialog Top Header */}
                  <div className="p-6 pb-0 bg-[#F8F4FF] dark:bg-slate-900 relative rounded-t-2xl">
                    <div className="flex items-center gap-3">
                      <div className="h-12 w-12 rounded-xl bg-gradient-to-br from-violet-500 to-purple-600 flex items-center justify-center shadow-lg text-white flex-shrink-0">
                        <Plus className="h-6 w-6 text-white" />
                      </div>
                      <div>
                        <DialogTitle className="text-2xl font-bold text-slate-900 dark:text-white">
                          Create New Task
                        </DialogTitle>
                        <DialogDescription className="text-sm text-slate-500 dark:text-slate-400 mt-1">
                          Assign a new task to team members
                        </DialogDescription>
                      </div>
                    </div>
                    {/* Horizontal Divider Line */}
                    <div className="mt-[28px] mx-1 h-[1.5px] bg-[#7a7a7a] dark:bg-[#7a7a7a]" />
                  </div>

                  <div className="p-6 space-y-5 bg-white dark:bg-slate-950">
                    {/* Task Title */}
                    <div className="space-y-2">
                      <Label
                        htmlFor="title"
                        className="text-sm font-semibold flex items-center gap-2"
                      >
                        <div className="h-2 w-2 rounded-full bg-gradient-to-r from-violet-500 to-purple-600"></div>
                        Task Title <span className="text-red-500">*</span>
                      </Label>
                      <Input
                        id="title"
                        value={newTask.title}
                        onChange={(e) =>
                          setNewTask({
                            ...newTask,
                            title: e.target.value.replace(
                              /[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu,
                              "",
                            ),
                          })
                        }
                        placeholder="Enter task title"
                        className="h-11 border-2 rounded-xl placeholder:italic focus:ring-2 focus:ring-violet-500 transition-all bg-white dark:bg-gray-950"
                      />
                    </div>

                    {/* Description */}
                    <div className="space-y-2">
                      <Label
                        htmlFor="description"
                        className="text-sm font-semibold flex items-center gap-2"
                      >
                        <div className="h-2 w-2 rounded-full bg-gradient-to-r from-violet-500 to-purple-600"></div>
                        Description <span className="text-red-500">*</span>
                      </Label>
                      <Textarea
                        id="description"
                        value={newTask.description}
                        onChange={(e) =>
                          setNewTask({
                            ...newTask,
                            description: e.target.value.replace(
                              /[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu,
                              "",
                            ),
                          })
                        }
                        placeholder="Enter task description"
                        rows={4}
                        className="resize-none border-2 rounded-xl placeholder:italic focus:ring-2 focus:ring-violet-500 transition-all bg-white dark:bg-gray-950"
                      />
                    </div>

                    {/* Priority & Start Date Grid */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <Label
                          htmlFor="priority"
                          className="text-sm font-semibold flex items-center gap-2"
                        >
                          <AlertCircle className="h-4 w-4 text-violet-600" />
                          Priority
                        </Label>
                        <Select
                          value={newTask.priority}
                          onValueChange={(value: BaseTask["priority"]) =>
                            setNewTask({ ...newTask, priority: value })
                          }
                        >
                          <SelectTrigger className="h-11 border-2 rounded-xl bg-white dark:bg-gray-950">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent
                            className="border-2 shadow-xl"
                            side="bottom"
                          >
                            <SelectItem value="low" className="cursor-pointer">
                              <div className="flex items-center gap-2">
                                <div className="h-2 w-2 rounded-full bg-green-500"></div>
                                Low
                              </div>
                            </SelectItem>
                            <SelectItem value="medium" className="cursor-pointer">
                              <div className="flex items-center gap-2">
                                <div className="h-2 w-2 rounded-full bg-yellow-500"></div>
                                Medium
                              </div>
                            </SelectItem>
                            <SelectItem value="high" className="cursor-pointer">
                              <div className="flex items-center gap-2">
                                <div className="h-2 w-2 rounded-full bg-orange-500"></div>
                                High
                              </div>
                            </SelectItem>
                            <SelectItem value="urgent" className="cursor-pointer">
                              <div className="flex items-center gap-2">
                                <div className="h-2 w-2 rounded-full bg-red-500"></div>
                                Urgent
                              </div>
                            </SelectItem>
                          </SelectContent>
                        </Select>
                      </div>

                      <div className="space-y-2">
                        <Label
                          htmlFor="startDate"
                          className="text-sm font-semibold flex items-center gap-2"
                        >
                          <Calendar className="h-4 w-4 text-violet-600" />
                          Start Date
                        </Label>
                        <Input
                          id="startDate"
                          type="date"
                          value={newTask.startDate}
                          onChange={(e) =>
                            setNewTask({ ...newTask, startDate: e.target.value })
                          }
                          className="h-11 border-2 rounded-xl focus:ring-2 focus:ring-violet-500 transition-all bg-white dark:bg-gray-950"
                        />
                      </div>

                      <div className="space-y-2">
                        <Label
                          htmlFor="deadline"
                          className="text-sm font-semibold flex items-center gap-2"
                        >
                          <Calendar className="h-4 w-4 text-violet-600" />
                          Deadline <span className="text-red-500">*</span>
                        </Label>
                        <Input
                          id="deadline"
                          type="date"
                          value={newTask.deadline}
                          onChange={(e) =>
                            setNewTask({ ...newTask, deadline: e.target.value })
                          }
                          className="h-11 border-2 rounded-xl focus:ring-2 focus:ring-violet-500 transition-all bg-white dark:bg-gray-950"
                        />
                      </div>
                      {(() => {
                        const visibleProjects =
                          normalizedUserRole === "employee"
                            ? projects.filter((p: any) =>
                              p.members?.some(
                                (m: any) =>
                                  String(m.user_id || m.userId || m.id) ===
                                  String(userId),
                              ),
                            )
                            : projects;

                        if (visibleProjects.length === 0) return null;
                        return (
                          <div className="space-y-2">
                            <Label
                              htmlFor="projectId"
                              className="text-sm font-semibold flex items-center gap-2"
                            >
                              <FolderKanban className="h-4 w-4 text-violet-600" />
                              Project (Optional)
                            </Label>
                            <Select
                              value={newTask.projectId || "none"}
                              onValueChange={(value) =>
                                setNewTask({
                                  ...newTask,
                                  projectId: value === "none" ? "" : value,
                                  assignedTo: [],
                                })
                              }
                            >
                              <SelectTrigger className="h-11 border-2 rounded-xl bg-white dark:bg-gray-950">
                                <SelectValue placeholder="Select Project" />
                              </SelectTrigger>
                              <SelectContent
                                className="border-2 shadow-xl"
                                side="bottom"
                              >
                                <SelectItem value="none">None</SelectItem>
                                {visibleProjects.map((p: any) => (
                                  <SelectItem
                                    key={p.project_id || p.id}
                                    value={(p.project_id || p.id)?.toString()}
                                  >
                                    {p.name}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            {newTask.projectId && (
                              <p className="text-xs text-violet-600 dark:text-violet-400 font-medium">
                                ✓ Assignee list is filtered to project members
                              </p>
                            )}
                          </div>
                        );
                      })()}
                    </div>

                    {/* Admin Filters (Role & Department) */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      {canSeeAdminFilters && normalizedUserRole !== "team_lead" && (
                        <>
                          <div className="space-y-2">
                            <Label
                              htmlFor="assignRoleFilter"
                              className="text-sm font-semibold flex items-center gap-2"
                            >
                              <Filter className="h-4 w-4 text-violet-600" />
                              Filter Role
                            </Label>
                            <Select
                              value={assignRoleFilter}
                              onValueChange={(value: "all" | UserRole) =>
                                setAssignRoleFilter(value)
                              }
                            >
                              <SelectTrigger className="h-11 border-2 rounded-xl bg-white dark:bg-gray-950">
                                <SelectValue placeholder="All Roles" />
                              </SelectTrigger>
                              <SelectContent
                                className="border-2 shadow-xl"
                                side="bottom"
                              >
                                <SelectItem value="all">All Roles</SelectItem>
                                {normalizedUserRole === "admin" && (
                                  <SelectItem value="hr">HR</SelectItem>
                                )}
                                {(normalizedUserRole === "admin" ||
                                  normalizedUserRole === "hr") && (
                                    <SelectItem value="manager">Manager</SelectItem>
                                  )}
                                <SelectItem value="team_lead">Team Lead</SelectItem>
                                <SelectItem value="employee">Employee</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>

                          <div className="space-y-2">
                            <Label
                              htmlFor="assignDepartmentFilter"
                              className="text-sm font-semibold flex items-center gap-2"
                            >
                              <Building2 className="h-4 w-4 text-violet-600" />
                              Filter Department
                            </Label>
                            <Select
                              value={newTask.department || "all"}
                              onValueChange={(value) =>
                                setNewTask({
                                  ...newTask,
                                  department: value === "all" ? "" : value,
                                })
                              }
                            >
                              <SelectTrigger className="h-11 border-2 rounded-xl bg-white dark:bg-gray-950">
                                <SelectValue placeholder="All Departments" />
                              </SelectTrigger>
                              <SelectContent
                                className="border-2 shadow-xl"
                                side="bottom"
                              >
                                <SelectItem value="all">
                                  All Departments
                                </SelectItem>
                                {departmentOptions.map((dept) => (
                                  <SelectItem key={dept} value={dept}>
                                    {dept}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        </>
                      )}
                    </div>

                    {/* Assign To Section */}
                    <div className="space-y-3">
                      <div className="flex items-center justify-between mb-1">
                        <Label
                          htmlFor="assignTo"
                          className="text-sm font-semibold flex items-center gap-2"
                        >
                          <User className="h-4 w-4 text-violet-600" />
                          Assign To <span className="text-red-500">*</span>
                        </Label>
                      </div>

                      {/* Search Bar */}
                      <div className="relative mb-2">
                        <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                        <Input
                          placeholder="Search employees by name, ID or email..."
                          className="pl-9 pr-8 h-10 border-2 rounded-xl border-violet-100 focus:border-violet-500 transition-all text-sm bg-white dark:bg-gray-950"
                          value={assigneeSearchQuery}
                          onChange={(e) => setAssigneeSearchQuery(e.target.value)}
                        />
                        {assigneeSearchQuery && (
                          <button
                            type="button"
                            onClick={() => setAssigneeSearchQuery("")}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>

                      {/* Selected Assignees Chips */}
                      {newTask.assignedTo.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 p-2 bg-slate-50 dark:bg-gray-900 rounded-xl border border-slate-200 dark:border-slate-800 max-h-24 overflow-y-auto custom-scrollbar">
                          {newTask.assignedTo.map((id) => {
                            const emp =
                              canAssignToSelection.find((e) => String(e.userId) === String(id)) ||
                              employeesById.get(String(id));
                            const isSelf = String(id) === String(userId);
                            const name = isSelf ? `${user?.name || "User"} (Self)` : (emp?.name || `Member #${id}`);
                            return (
                              <span
                                key={id}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-violet-100 dark:bg-violet-900/60 text-violet-700 dark:text-violet-300 border border-violet-200 dark:border-violet-800 shadow-sm"
                              >
                                <span className="h-4 w-4 rounded-full bg-violet-600 text-white text-[9px] flex items-center justify-center font-bold">
                                  {emp?.name?.[0]?.toUpperCase() || user?.name?.[0]?.toUpperCase() || "U"}
                                </span>
                                {name}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setNewTask((prev) => ({
                                      ...prev,
                                      assignedTo: prev.assignedTo.filter((empId) => empId !== id),
                                    }));
                                  }}
                                  className="text-violet-400 hover:text-violet-700 dark:hover:text-violet-200 ml-0.5"
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              </span>
                            );
                          })}
                        </div>
                      )}

                      {/* Employees List Container */}
                      <div className="border-2 rounded-xl max-h-[280px] overflow-y-auto bg-white dark:bg-gray-950 shadow-inner custom-scrollbar border-violet-50 relative">
                        {/* Select All Option Header */}
                        <div className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-slate-100 bg-white px-4 py-3 shadow-sm dark:border-slate-800 dark:bg-gray-950">
                          <div className="flex min-w-0 flex-1 items-center gap-3">
                            <Checkbox
                              id="select-all-employees"
                              checked={
                                filteredCreateAssignees.length > 0 &&
                                filteredCreateAssignees.every((emp) =>
                                  newTask.assignedTo.includes(emp.userId),
                                )
                              }
                              onCheckedChange={(checked) => {
                                if (checked) {
                                  const newIds = Array.from(
                                    new Set([
                                      ...newTask.assignedTo,
                                      ...filteredCreateAssignees.map((e) => e.userId),
                                    ]),
                                  );
                                  setNewTask((prev) => ({
                                    ...prev,
                                    assignedTo: newIds,
                                  }));
                                } else {
                                  const idsToRemove = filteredCreateAssignees.map(
                                    (e) => e.userId,
                                  );
                                  setNewTask((prev) => ({
                                    ...prev,
                                    assignedTo: prev.assignedTo.filter(
                                      (id) => !idsToRemove.includes(id),
                                    ),
                                  }));
                                }
                              }}
                            />
                            <Label
                              htmlFor="select-all-employees"
                              className="text-sm cursor-pointer font-bold text-violet-600 dark:text-violet-400"
                            >
                              Select All Visible
                            </Label>
                          </div>
                          <span className="shrink-0 rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-bold text-violet-600 dark:bg-violet-900 dark:text-violet-300">
                            {newTask.assignedTo.length} Selected
                          </span>
                        </div>

                        {/* Filtered Employees List */}
                        {filteredCreateAssignees.length === 0 ? (
                          <div className="flex flex-col items-center justify-center py-6 text-slate-400 gap-1.5">
                            <Users className="h-6 w-6 opacity-30" />
                            <p className="text-xs">No team members match your filter</p>
                          </div>
                        ) : (
                          filteredCreateAssignees.map((emp) => {
                            const isSelf = String(emp.userId) === String(userId);
                            return (
                              <div
                                key={emp.userId}
                                className="flex items-center space-x-3 py-2 px-4 hover:bg-slate-50 dark:hover:bg-slate-900/50 rounded-lg transition-colors border border-transparent hover:border-slate-100 dark:hover:border-slate-800"
                              >
                                <Checkbox
                                  id={`emp-${emp.userId}`}
                                  checked={newTask.assignedTo.includes(emp.userId)}
                                  onCheckedChange={(checked) => {
                                    if (checked) {
                                      setNewTask((prev) => ({
                                        ...prev,
                                        assignedTo:
                                          emp.userId !== userId &&
                                            prev.assignedTo.length === 1 &&
                                            prev.assignedTo[0] === userId
                                            ? [emp.userId]
                                            : Array.from(
                                              new Set([
                                                ...prev.assignedTo,
                                                emp.userId,
                                              ]),
                                            ),
                                      }));
                                    } else {
                                      setNewTask((prev) => ({
                                        ...prev,
                                        assignedTo: prev.assignedTo.filter(
                                          (id) => id !== emp.userId,
                                        ),
                                      }));
                                    }
                                  }}
                                />
                                <Label
                                  htmlFor={`emp-${emp.userId}`}
                                  className="text-sm cursor-pointer flex-1"
                                >
                                  <div className="flex items-center justify-between">
                                    <span className="font-medium text-slate-800 dark:text-slate-200">
                                      {emp.name}{" "}
                                      {isSelf && (
                                        <span className="text-violet-500 font-bold ml-1">
                                          (Self)
                                        </span>
                                      )}
                                    </span>
                                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-muted-foreground uppercase tracking-widest font-semibold">
                                      {formatRoleLabel(emp.role)}
                                    </span>
                                  </div>
                                  <div className="text-[10px] text-muted-foreground flex items-center gap-2 mt-0.5">
                                    {emp.department && (
                                      <span className="flex items-center gap-1">
                                        <Building2 className="h-2.5 w-2.5 text-violet-400" />
                                        {emp.department}
                                      </span>
                                    )}
                                    {emp.employeeId && (
                                      <span className="bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded italic border border-slate-200 dark:border-slate-700">
                                        ID: {emp.employeeId}
                                      </span>
                                    )}
                                  </div>
                                </Label>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>

                    {/* Attachments / Upload Images */}
                    <TaskImageUploadSection
                      images={createTaskImages}
                      disabled={isSubmitting || isRetryingCreateUploads || Boolean(pendingCreateRetryState)}
                      uploadProgress={createUploadProgress}
                      onAddFiles={handleAddCreateTaskImages}
                      onRemoveImage={handleRemoveCreateTaskImage}
                      onPreviewImage={(img) => setPreviewTaskImage(toTaskAttachmentItem(img))}
                      errorMessage={createTaskImageError}
                    />

                    {/* Footer Buttons */}
                    <div className="flex justify-end gap-3 pt-6 border-t mt-6">
                      {pendingCreateRetryState ? (
                        <>
                          <Button
                            type="button"
                            variant="outline"
                            disabled={isRetryingCreateUploads}
                            onClick={resetCreateFormAndClose}
                            className="h-11 px-6 border-2 rounded-xl hover:shadow-lg hover:border-slate-400 dark:hover:border-slate-600 transition-all font-semibold"
                          >
                            Close &amp; Upload Later
                          </Button>
                          <Button
                            type="button"
                            onClick={() => void handleRetryPendingCreateUploads()}
                            disabled={isRetryingCreateUploads}
                            className="h-11 px-6 gap-2 rounded-xl bg-amber-600 hover:bg-amber-700 shadow-lg hover:shadow-xl transition-all disabled:opacity-50 font-semibold text-white"
                          >
                            {isRetryingCreateUploads ? (
                              <>
                                <Loader2 className="h-5 w-5 animate-spin" />
                                Retrying Uploads...
                              </>
                            ) : (
                              `Retry Failed Uploads (${pendingCreateRetryState.failedTaskIds.length})`
                            )}
                          </Button>
                        </>
                      ) : (
                        <>
                          <Button
                            type="button"
                            variant="outline"
                            disabled={isSubmitting}
                            onClick={() => handleCreateDialogOpenChange(false)}
                            className="h-11 px-6 border-2 rounded-xl hover:shadow-lg hover:border-slate-400 dark:hover:border-slate-600 transition-all font-semibold"
                          >
                            Cancel
                          </Button>
                          <Button
                            type="button"
                            onClick={handleCreateTask}
                            disabled={isCreateDisabled}
                            className="h-11 px-6 gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-purple-600 hover:from-violet-700 hover:to-purple-700 shadow-lg hover:shadow-xl transition-all disabled:opacity-50 disabled:cursor-not-allowed font-semibold text-white"
                          >
                            {isSubmitting ? (
                              <>
                                <Loader2 className="h-5 w-5 animate-spin" />
                                Creating...
                              </>
                            ) : (
                              <>
                                <Plus className="h-5 w-5" />
                                Create Task
                              </>
                            )}
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                </DialogContent>
              </Dialog>
            )}
          </div>
        </div>
      </div>

      <Tabs value={activeViewTab} onValueChange={(value) => setActiveViewTab(value as "all" | "project")} className="w-full">
        <TabsList
          className="grid w-full grid-cols-2 h-14 bg-gradient-to-r from-slate-100 to-gray-100 dark:from-slate-800 dark:to-gray-800 border-2 border-slate-200 dark:border-slate-700 rounded-lg p-1 gap-1 shadow-sm"
        >
          <TabsTrigger
            value="all"
            className="data-[state=active]:bg-gradient-to-r data-[state=active]:from-violet-600 data-[state=active]:to-purple-600 data-[state=active]:text-white data-[state=active]:shadow-lg data-[state=active]:font-semibold text-black dark:text-white data-[state=inactive]:font-bold text-[14px] transition-all duration-300 rounded-md"
          >
            All Tasks
          </TabsTrigger>
          <TabsTrigger
            value="project"
            className="data-[state=active]:bg-gradient-to-r data-[state=active]:from-indigo-600 data-[state=active]:to-blue-600 data-[state=active]:text-white data-[state=active]:shadow-lg data-[state=active]:font-semibold text-black dark:text-white data-[state=inactive]:font-bold text-[14px] transition-all duration-300 rounded-md"
          >
            Project Tasks
          </TabsTrigger>

        </TabsList>



        <TabsContent value="all" className="space-y-6 mt-6">
          {/* Stats Cards - Clickable Filters */}
          <div className="grid gap-3 grid-cols-2 md:grid-cols-3 lg:grid-cols-6">
            {[
              {
                title: "Total Tasks",
                value: taskCountsByStatus.total,
                icon: ListTodo,
                iconColor: "text-slate-600",
                iconBg: "bg-slate-100",
                statusKey: "all",
              },
              {
                title: "To Do",
                value: taskCountsByStatus.todo,
                icon: ClipboardList,
                iconColor: "text-orange-600",
                iconBg: "bg-orange-100",
                statusKey: "todo",
              },
              {
                title: "In Progress",
                value: taskCountsByStatus.inProgress,
                icon: Clock,
                iconColor: "text-blue-600",
                iconBg: "bg-blue-100",
                statusKey: "in-progress",
              },
              {
                title: "Completed",
                value: taskCountsByStatus.completed,
                icon: CheckCircle2,
                iconColor: "text-green-600",
                iconBg: "bg-green-100",
                statusKey: "completed",
              },
              {
                title: "Overdue",
                value: taskCountsByStatus.overdue,
                icon: AlertCircle,
                iconColor: "text-rose-600",
                iconBg: "bg-rose-100",
                statusKey: "overdue",
              },
              {
                title: "Cancelled",
                value: taskCountsByStatus.cancelled,
                icon: XCircle,
                iconColor: "text-slate-600",
                iconBg: "bg-slate-100",
                statusKey: "cancelled",
              },
            ].map((stat, i) => (
              <SummaryCard
                key={i}
                title={stat.title}
                value={stat.value}
                icon={stat.icon}
                iconColor={stat.iconColor}
                iconBg={stat.iconBg}
                onClick={() => {
                  setFilterStatus(stat.statusKey as any);
                  if (stat.statusKey === "overdue") setIsOverdueFilterActive(true);
                  else setIsOverdueFilterActive(false);
                }}
              />
            ))}
          </div>


          {/* Filters and Search */}
          <Card className="border-2 border-[#000000] shadow-lg rounded-xl overflow-hidden">
            <CardHeader className="border-b-2 border-[#000000] bg-gradient-to-r from-slate-50 to-gray-50 dark:from-slate-900 dark:to-gray-900 pb-6">
              <div className="flex flex-col gap-6">
                <div className="flex items-center gap-2 border-b border-black/5 dark:border-white/5 pb-4">
                  <div className="h-10 w-10 rounded-lg bg-blue-600 dark:bg-blue-600 flex items-center justify-center">
                    <Filter className="h-5 w-5 text-white dark:text-black" />
                  </div>
                  <CardTitle className="text-[20px] font-black text-black dark:text-white uppercase tracking-wider" style={{}}>
                    All Tasks Filters
                  </CardTitle>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex flex-wrap items-center gap-4">
                    <div className="flex flex-col gap-2">
                      <Label className="text-[14px] font-black text-black dark:text-white" style={{}}>
                        Search
                      </Label>
                      <div className="relative">
                        <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-black dark:text-white" />
                        <Input
                          className="pl-9 w-full sm:w-[260px] h-11 bg-white dark:bg-gray-950 border-2 border-black/20 dark:border-white/20 text-[14px] text-black dark:text-white font-medium focus:ring-1 focus:ring-black rounded-lg shadow-sm"
                          placeholder="Search tasks, assigner, assignee..."
                          style={{}}
                          value={searchQuery}
                          onChange={(e) =>
                            setSearchQuery(
                              e.target.value.replace(
                                /[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu,
                                "",
                              ),
                            )
                          }
                        />
                      </div>
                    </div>

                    <div className="flex flex-col gap-2">
                      <Label className="text-[14px] font-black text-black dark:text-white" style={{}}>
                        Status
                      </Label>
                      <Select value={filterStatus} onValueChange={(val) => {
                        setFilterStatus(val);
                        setIsOverdueFilterActive(val === "overdue");
                      }}>
                        <SelectTrigger className="w-full sm:w-[150px] h-11 bg-white dark:bg-gray-950 border-2 border-black/20 dark:border-white/20 rounded-lg shadow-sm" style={{ color: '#000000', fontSize: '14px' }}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All Status</SelectItem>
                          <SelectItem value="todo">To Do</SelectItem>
                          <SelectItem value="in-progress">In Progress</SelectItem>
                          <SelectItem value="overdue">Overdue</SelectItem>
                          <SelectItem value="completed">Completed</SelectItem>
                          <SelectItem value="cancelled">Cancelled</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="flex flex-col gap-2">
                      <Label className="text-[14px] font-black text-black dark:text-white" style={{}}>
                        Task Filter
                      </Label>
                      <Select
                        value={taskOwnershipFilter}
                        onValueChange={(val: any) => {
                          setTaskOwnershipFilter(val);
                          if (val === "all") setSelectedDepartmentFilter("all");
                          setIsOverdueFilterActive(false);
                        }}
                      >
                        <SelectTrigger className="w-full sm:w-[150px] h-11 bg-white dark:bg-gray-950 border-2 border-black/20 dark:border-white/20 rounded-lg shadow-sm" style={{ color: '#000000', fontSize: '14px' }}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {(normalizedUserRole === "admin" ||
                            normalizedUserRole === "hr" ||
                            normalizedUserRole === "manager" ||
                            normalizedUserRole === "team_lead") && (
                              <SelectItem value="all">All Tasks</SelectItem>
                            )}
                          {(normalizedUserRole === "admin" ||
                            normalizedUserRole === "hr" ||
                            normalizedUserRole === "manager" ||
                            normalizedUserRole === "team_lead" ||
                            normalizedUserRole === "employee") && (
                              <SelectItem value="created">Created Tasks</SelectItem>
                            )}
                          {(normalizedUserRole === "hr" ||
                            normalizedUserRole === "manager" ||
                            normalizedUserRole === "team_lead" ||
                            normalizedUserRole === "employee") && (
                              <SelectItem value="received">Received Tasks</SelectItem>
                            )}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="flex flex-col gap-2">
                      <Label className="text-[14px] font-black text-black dark:text-white" style={{}}>
                        Project
                      </Label>
                      <Select
                        value={selectedProjectFilter}
                        onValueChange={handleProjectFilterChange}
                      >
                        <SelectTrigger className="w-full sm:w-[190px] h-11 bg-white dark:bg-gray-950 border-2 border-black/20 dark:border-white/20 rounded-lg shadow-sm" style={{ color: '#000000', fontSize: '14px' }}>
                          <SelectValue placeholder="All Projects" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All Projects</SelectItem>
                          {projects.map((p: any) => {
                            const pid = String(p.project_id ?? p.id);
                            return (
                              <SelectItem key={pid} value={pid}>
                                {p.name || `Project #${pid}`}
                              </SelectItem>
                            );
                          })}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <div className="flex items-end gap-3">
                    <div className="flex flex-col gap-2">
                      <Label className="text-[14px] font-black text-black dark:text-white" style={{}}>View Mode</Label>
                      <div className="flex bg-slate-100 dark:bg-slate-800 p-1 rounded-xl border-2 border-black/10 dark:border-white/10 shadow-inner h-11">
                        <Button
                          variant={viewMode === "list" ? "default" : "ghost"}
                          size="sm"
                          onClick={() => setViewMode("list")}
                          className={cn(
                            "rounded-lg h-full px-4 transition-all duration-200",
                            viewMode === "list"
                              ? "bg-blue-600 text-white shadow-md font-black border border-blue-600"
                              : "text-slate-500 hover:bg-blue-600 hover:text-white hover:border-blue-600 dark:text-slate-400 dark:hover:bg-blue-600 dark:hover:text-white"
                          )}
                        >
                          <ListTodo className="h-4 w-4 mr-2" />
                          List
                        </Button>
                        <Button
                          variant={viewMode === "grid" ? "default" : "ghost"}
                          size="sm"
                          onClick={() => setViewMode("grid")}
                          className={cn(
                            "rounded-lg h-full px-4 transition-all duration-200",
                            viewMode === "grid"
                              ? "bg-blue-600 text-white shadow-md font-black border border-blue-600"
                              : "text-slate-500 hover:bg-blue-600 hover:text-white hover:border-blue-600 dark:text-slate-400 dark:hover:bg-blue-600 dark:hover:text-white"
                          )}
                        >
                          <Grid3x3 className="h-4 w-4 mr-2" />
                          Grid
                        </Button>
                      </div>
                    </div>

                    {/* Export Buttons */}
                    {user && (
                      <div className="flex flex-col gap-2">
                        <Label className="text-[14px] font-black text-black dark:text-white" style={{}}>Actions</Label>
                        {isAdminUser ? (
                          <DropdownMenu
                            open={isExportMenuOpen}
                            onOpenChange={setIsExportMenuOpen}
                          >
                            <DropdownMenuTrigger asChild>
                              <Button
                                variant="outline"
                                size="sm"
                                className="gap-2 h-11 bg-white dark:bg-gray-950 border-2 border-black/20 dark:border-white/20 text-black dark:text-white text-[14px] font-black hover:bg-blue-600 hover:text-white hover:border-blue-600 dark:hover:bg-blue-600 dark:hover:text-white dark:hover:border-blue-600 transition-all duration-200 rounded-lg shadow-sm px-5"
                              >
                                <Download className="h-4 w-4" />
                                Export
                                <ChevronDown className="h-4 w-4 opacity-75" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent
                              align="end"
                              className="w-72 p-1.5 border border-slate-200 dark:border-slate-800 shadow-lg"
                            >
                              <DropdownMenuItem
                                onSelect={handleOpenTaskReportModal}
                                className="flex items-start gap-3 p-2.5 cursor-pointer rounded-md"
                              >
                                <div className="h-8 w-8 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0 mt-0.5">
                                  <FileSpreadsheet className="h-4 w-4" />
                                </div>
                                <div className="flex flex-col min-w-0">
                                  <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                                    Task Report
                                  </span>
                                  <span className="text-xs text-slate-500 dark:text-slate-400">
                                    Advanced filters · PDF / CSV
                                  </span>
                                </div>
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onSelect={handleOpenLegacyExportDialog}
                                className="flex items-start gap-3 p-2.5 cursor-pointer rounded-md"
                              >
                                <div className="h-8 w-8 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0 mt-0.5">
                                  <FileText className="h-4 w-4" />
                                </div>
                                <div className="flex flex-col min-w-0">
                                  <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                                    Task Management Report
                                  </span>
                                  <span className="text-xs text-slate-500 dark:text-slate-400">
                                    Period-based PDF report
                                  </span>
                                </div>
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        ) : (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setIsExportDialogOpen(true)}
                            className="gap-2 h-11 bg-white dark:bg-gray-950 border-2 border-black/20 dark:border-white/20 text-black dark:text-white text-[14px] font-black hover:bg-blue-600 hover:text-white hover:border-blue-600
                            dark:hover:bg-blue-600 dark:hover:text-white dark:hover:border-blue-600 transition-all duration-200 rounded-lg shadow-sm px-6"
                            style={{}}
                          >
                            <Download className="h-4 w-4" />
                            Export
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </CardHeader>
            <CardContent className="pt-6">
              {viewMode === "list" ? (
                <div className="space-y-6">
                  <div className="rounded-xl border-2 border-[#000000] shadow-lg overflow-hidden bg-white dark:bg-gray-950">
                    <div className="w-full overflow-x-auto pb-4 [&>div]:border-0 [&>div]:shadow-none [&>div]:rounded-none">
                      <Table>
                        <TableHeader className="bg-gradient-to-r from-slate-50 to-gray-50 dark:from-slate-900 dark:to-gray-900 border-b-2 border-black/10">
                          <TableRow className="hover:bg-transparent">
                            <TableHead className="text-[14px] font-black text-black dark:text-white uppercase tracking-wider" style={{}}>TASK</TableHead>
                            <TableHead className="text-[14px] font-black text-black dark:text-white uppercase tracking-wider" style={{}}>ASSIGNED BY</TableHead>
                            <TableHead className="text-[14px] font-black text-black dark:text-white uppercase tracking-wider" style={{}}>ASSIGNED TO</TableHead>
                            <TableHead className="text-[14px] font-black text-black dark:text-white uppercase tracking-wider" style={{}}>PRIORITY</TableHead>
                            <TableHead className="text-[14px] font-black text-black dark:text-white uppercase tracking-wider" style={{}}>DEADLINE</TableHead>
                            <TableHead className="text-[14px] font-black text-black dark:text-white uppercase tracking-wider" style={{}}>STATUS</TableHead>
                            <TableHead className="text-[14px] font-black text-black dark:text-white uppercase tracking-wider" style={{}}>PASS</TableHead>
                            <TableHead className="text-[14px] font-black text-black dark:text-white uppercase tracking-wider" style={{}}>ACTIONS</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {isLoadingTasks || isLoadingSelectedProjectTasks ? (
                            <TableRow>
                              <TableCell
                                colSpan={8}
                                className="text-center py-8 text-muted-foreground"
                              >
                                Loading tasks...
                              </TableCell>
                            </TableRow>
                          ) : visibleTasks.length === 0 ? (
                            <TableRow>
                              <TableCell
                                colSpan={8}
                                className="text-center py-8 text-muted-foreground"
                              >
                                {selectedProjectFilter !== "all"
                                  ? "No matching tasks found for the selected project."
                                  : taskOwnershipFilter === "all"
                                    ? "No tasks found in the system"
                                    : taskOwnershipFilter === "created"
                                      ? normalizedUserRole === "admin"
                                        ? "No tasks created yet. Create your first task to get started."
                                        : "No tasks created by you yet"
                                      : "No tasks assigned to you yet"}
                              </TableCell>
                            </TableRow>
                          ) : (
                            paginatedTasks.map((task) => {
                              const assignedByInfo = getAssignedByInfo(
                                task.assignedBy,
                                task.assignedByRole,
                                task.assignedByName,
                              );
                              const assignedToInfo = getAssignedToInfo(
                                task.assignedTo[0] || "",
                                task.assignedToRole,
                              );
                              const isCreator = task.assignedBy === userId;
                              const canManageTask = Boolean(
                                userId && (isCreator || ["admin", "hr", "manager", "team_lead"].includes(normalizedUserRole)),
                              );
                              const isReceivedTask = Boolean(
                                userId && task.assignedTo.includes(userId),
                              );
                              // Creators can pass tasks too
                              const canPassTask =
                                (isReceivedTask || isCreator) &&
                                passEligibleEmployees.length > 0 &&
                                task.status !== "completed" &&
                                task.status !== "cancelled" &&
                                task.status !== "overdue";
                              const lastPassByLabel = task.lastPassedBy
                                ? getAssigneeLabel(task.lastPassedBy)
                                : null;
                              const lastPassToLabel = task.lastPassedTo
                                ? getAssigneeLabel(task.lastPassedTo)
                                : null;
                              const lastPassTimestamp = task.lastPassedAt
                                ? formatInstantInIST(
                                  task.lastPassedAt,
                                  "MMM dd, yyyy HH:mm",
                                  "—",
                                  { assumeNaiveIST: true },
                                )
                                : null;
                              return (
                                <TableRow
                                  key={task.id}
                                  className="hover:bg-slate-50 dark:hover:bg-slate-900 transition-colors"
                                >
                                  <TableCell
                                    className="cursor-pointer group hover:bg-slate-50 dark:hover:bg-slate-900 transition-colors"
                                    onClick={() => setSelectedTask(task)}
                                  >
                                    <div className="max-w-[320px] py-1">
                                      <div className="mb-1 flex items-start gap-2">
                                        <span className="text-[12px] font-black text-violet-600 bg-violet-100 dark:bg-violet-900/50 dark:text-violet-400 px-1.5 py-0.5 rounded shrink-0 mt-0.5">#{task.id}</span>
                                        <span
                                          className="text-[14px] font-bold text-black dark:text-white group-hover:underline transition-colors line-clamp-2 break-words [overflow-wrap:anywhere] min-w-0"
                                          style={{ overflowWrap: "anywhere", wordBreak: "break-word" }}
                                          title={task.title}
                                        >
                                          {task.title}
                                        </span>
                                      </div>
                                      {task.description && (
                                        <p
                                          className="text-[12px] text-black dark:text-slate-400 font-medium leading-relaxed line-clamp-2 break-words [overflow-wrap:anywhere] min-w-0"
                                          style={{ overflowWrap: "anywhere", wordBreak: "break-word" }}
                                          title={task.description}
                                        >
                                          {task.description}
                                        </p>
                                      )}
                                    </div>
                                  </TableCell>
                                  <TableCell>
                                    <div className="flex items-center gap-2">
                                      <UserCheck className="h-4 w-4 text-black dark:text-white" />
                                      <div className="flex flex-col">
                                        <span className="text-[14px] font-bold text-black dark:text-white" style={{}}>
                                          {assignedByInfo.name}
                                        </span>
                                        {assignedByInfo.roleLabel ? (
                                          <span className="text-[12px] text-black dark:text-slate-400 font-medium mt-0.5" style={{}}>
                                            {assignedByInfo.roleLabel}
                                          </span>
                                        ) : null}
                                      </div>
                                    </div>
                                  </TableCell>
                                  <TableCell>
                                    <div className="flex items-center gap-2">
                                      <User className="h-4 w-4 text-black dark:text-white" />
                                      <div className="flex flex-col">
                                        <span className="text-[14px] font-bold text-black dark:text-white" style={{}}>
                                          {assignedToInfo.name}
                                        </span>
                                        {assignedToInfo.roleLabel ? (
                                          <span className="text-[12px] text-black dark:text-slate-400 font-medium mt-0.5" style={{}}>
                                            {assignedToInfo.roleLabel}
                                          </span>
                                        ) : null}
                                      </div>
                                    </div>
                                  </TableCell>
                                  <TableCell>
                                    <Badge
                                      className={cn(getPriorityColor(task.priority), "text-[12px] font-bold uppercase tracking-wider border-0 shadow-sm")}
                                      style={{}}
                                    >
                                      {capitalizePriority(task.priority)}
                                    </Badge>
                                  </TableCell>
                                  <TableCell>
                                    <div className="flex items-center gap-2 text-black dark:text-white">
                                      <Calendar className="h-4 w-4" />
                                      <span className="text-[14px] font-bold" style={{}}>
                                        {formatDisplayDate(task.deadline)}
                                      </span>
                                    </div>
                                  </TableCell>
                                  <TableCell>
                                    <Select
                                      value={task.status}
                                      onValueChange={(value: BaseTask["status"]) =>
                                        updateTaskStatus(task.id, value)
                                      }
                                      disabled={updatingTaskId === task.id || (task.status as string) === "overdue"}
                                    >
                                      <SelectTrigger
                                        className={`w-[170px] h-10 border-2 bg-white dark:bg-gray-950 px-3 transition-all text-[14px] font-bold text-black dark:text-white border-black/10 dark:border-white/10 shadow-sm`}
                                        style={{}}
                                      >
                                        <div className="flex items-center gap-2">
                                          <div className={`h-2.5 w-2.5 rounded-full ${getStatusColor(task.status)} shadow-sm`} />
                                          <SelectValue />
                                        </div>
                                      </SelectTrigger>
                                      <SelectContent className="border-2 shadow-xl">
                                        <SelectItem value="todo" disabled={!isStatusTransitionAllowed(task.status, "todo")}>To Do</SelectItem>
                                        <SelectItem value="in-progress" disabled={!isStatusTransitionAllowed(task.status, "in-progress")}>In Progress</SelectItem>
                                        <SelectItem value="overdue" disabled>Overdue</SelectItem>
                                        <SelectItem value="completed" disabled={!isStatusTransitionAllowed(task.status, "completed")}>Completed</SelectItem>
                                        <SelectItem value="cancelled" disabled={!isStatusTransitionAllowed(task.status, "cancelled")}>Cancel Task</SelectItem>
                                      </SelectContent>
                                    </Select>
                                  </TableCell>
                                  <TableCell>
                                    {task.lastPassedBy && task.lastPassedTo ? (
                                      <Button
                                        variant="outline"
                                        size="sm"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          openPassHistoryDialog(task);
                                        }}
                                        className="h-8 px-3 gap-2 text-[14px] font-bold text-black dark:text-white border-black/10 dark:border-white/10 hover:bg-slate-50 dark:hover:bg-slate-900 transition-all"
                                        style={{}}
                                      >
                                        <Share2 className="h-3.5 w-3.5" />
                                        View History
                                      </Button>
                                    ) : (
                                      <span className="text-xs text-muted-foreground">
                                        —
                                      </span>
                                    )}
                                  </TableCell>
                                  <TableCell>
                                    <div className="flex flex-row items-center justify-start gap-1 flex-nowrap shrink-0">
                                      {/* View Button - for everyone involved */}
                                      <Button
                                        variant="ghost"
                                        size="icon"
                                        onClick={() => setSelectedTask(task)}
                                        className="h-8 w-8 shrink-0 text-black dark:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
                                        title="View task details"
                                      >
                                        <Eye className="h-4 w-4" />
                                      </Button>

                                      {/* Pass Button - for Assignor and Assignee */}
                                      {canPassTask && (
                                        <Button
                                          variant="ghost"
                                          size="icon"
                                          onClick={() => openPassDialog(task)}
                                          className="h-8 w-8 shrink-0 text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-900/20"
                                          title="Pass task"
                                        >
                                          <Share2 className="h-4 w-4" />
                                        </Button>
                                      )}

                                      {/* Edit Button - for Assignor (and Admin/HR as per logic) */}
                                      {((task.status !== "completed" &&
                                        (task.status as string) !== "cancelled") || isCreator) &&
                                        canManageTask && (task.status as string) !== "overdue" && (
                                          <Button
                                            variant="ghost"
                                            size="icon"
                                            onClick={() => handleEditClick(task)}
                                            className="h-8 w-8 shrink-0 text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-900/20"
                                            title="Edit task"
                                          >
                                            <Pencil className="h-4 w-4" />
                                          </Button>
                                        )}

                                      {/* Reassign Button - for Assignor (and Admin/HR as per logic) */}
                                      {canReassignTask(task) && (
                                        <Button
                                          variant="ghost"
                                          size="icon"
                                          onClick={() => handleReassignClick(task)}
                                          className="h-8 w-8 shrink-0 text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-900/20"
                                          title="Reassign task"
                                        >
                                          <RefreshCcw className="h-4 w-4" />
                                        </Button>
                                      )}

                                      {/* Delete Button - for Assignor (and Admin/HR as per logic) */}
                                      {canDeleteTask(task) && (
                                        <Button
                                          variant="ghost"
                                          size="icon"
                                          onClick={() => handleDeleteTask(task.id)}
                                          disabled={deletingTaskId === task.id}
                                          className="h-8 w-8 shrink-0 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-900/20 disabled:opacity-50"
                                          title="Delete task"
                                        >
                                          {deletingTaskId === task.id ? (
                                            <Loader2 className="h-4 w-4 animate-spin" />
                                          ) : (
                                            <Trash2 className="h-4 w-4" />
                                          )}
                                        </Button>
                                      )}
                                    </div>
                                  </TableCell>
                                </TableRow>
                              );
                            })
                          )}
                        </TableBody>
                      </Table>
                    </div>
                    {visibleTasks.length > 0 && (
                      <div className="border-t-2 border-[#000000] px-6 py-4 w-full overflow-x-auto bg-slate-50 dark:bg-slate-900">
                        <Pagination
                          currentPage={taskCurrentPage}
                          totalPages={taskTotalPages}
                          totalItems={visibleTasks.length}
                          itemsPerPage={taskItemsPerPage}
                          onPageChange={setTaskCurrentPage}
                          onItemsPerPageChange={setTaskItemsPerPage}
                          showItemsPerPage={true}
                          showEntriesInfo={true}
                          entriesLabel="tasks"
                        />
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-6">
                  {isLoadingTasks || isLoadingSelectedProjectTasks ? (
                    <div className="py-12 text-center text-muted-foreground font-medium">
                      Loading tasks...
                    </div>
                  ) : visibleTasks.length === 0 ? (
                    <div className="py-12 text-center text-muted-foreground font-medium rounded-xl border-2 border-dashed border-black/15">
                      {selectedProjectFilter !== "all"
                        ? "No matching tasks found for the selected project."
                        : "No matching tasks found."}
                    </div>
                  ) : null}
                  <div className="grid gap-4 grid-cols-1 md:grid-cols-2 lg:grid-cols-3">
                    {paginatedTasks.map((task) => {
                      const assignedByInfo = getAssignedByInfo(
                        task.assignedBy,
                        task.assignedByRole,
                        task.assignedByName,
                      );
                      const assignedToInfo = getAssignedToInfo(
                        task.assignedTo[0] || "",
                        task.assignedToRole,
                        task.assignedToName,
                      );
                      const isCreator = task.assignedBy === userId;
                      const canManageTask = Boolean(
                        userId && (isCreator || ["admin", "hr", "manager", "team_lead"].includes(normalizedUserRole)),
                      );
                      const isReceivedTask = Boolean(
                        userId && task.assignedTo.includes(userId),
                      );
                      // Creators can pass tasks too
                      const canPassTask =
                        (isReceivedTask || isCreator) &&
                        passEligibleEmployees.length > 0 &&
                        task.status !== "completed" &&
                        task.status !== "cancelled" &&
                        task.status !== "overdue";
                      const lastPassByLabel = task.lastPassedBy
                        ? getAssigneeLabel(task.lastPassedBy)
                        : null;
                      const lastPassToLabel = task.lastPassedTo
                        ? getAssigneeLabel(task.lastPassedTo)
                        : null;
                      return (
                        <Card
                          key={task.id}
                          className={`border-2 border-[#000000] transition-all duration-300 cursor-pointer transform hover:scale-[1.01] shadow-sm hover:shadow-xl group relative overflow-hidden ${isTaskOverdue(task)
                            ? "bg-rose-50/10 dark:bg-rose-900/10"
                            : "bg-white dark:bg-gray-950/50"
                            }`}
                          onClick={() => setSelectedTask(task)}
                        >
                          {/* Status Indicator Strip */}
                          <div
                            className={`absolute top-0 left-0 w-1 h-full ${task.status === "completed"
                              ? "bg-green-500"
                              : task.status === "cancelled"
                                ? "bg-red-500"
                                : task.status === "overdue"
                                  ? "bg-orange-500"
                                  : task.status === "in-progress"
                                    ? "bg-blue-500"
                                    : "bg-slate-400"
                              }`}
                          />

                          <CardHeader className="p-4 pb-0">
                            <div className="flex justify-between items-start gap-3">
                              <div className="space-y-1.5 flex-1 min-w-0">
                                <div className="flex items-center gap-2">
                                  <Badge
                                    variant="outline"
                                    className={cn(getPriorityColor(task.priority), "text-[12px] px-1.5 h-5 border-0 font-bold uppercase tracking-wider")}
                                  >
                                    {task.priority}
                                  </Badge>
                                  {isTaskOverdue(task) && (
                                    <Badge className="bg-rose-500 text-white text-[12px] px-1.5 h-5 border-0 font-bold uppercase tracking-wider">
                                      Overdue
                                    </Badge>
                                  )}
                                </div>
                                <div className="text-[14px] font-black leading-tight pr-1 text-black dark:text-white flex items-start gap-1.5 min-w-0" style={{}}>
                                  <span className="text-[12px] font-black text-violet-600 bg-violet-100 dark:bg-violet-900/50 dark:text-violet-400 px-1.5 py-0.5 rounded shrink-0 mt-0.5">#{task.id}</span>
                                  <span
                                    className="line-clamp-2 break-words [overflow-wrap:anywhere] min-w-0 flex-1 hover:underline transition-colors text-black dark:text-white"
                                    style={{ overflowWrap: "anywhere", wordBreak: "break-word" }}
                                    title={task.title}
                                  >
                                    {task.title}
                                  </span>
                                </div>
                              </div>
                              {/* Interactive Status Select */}
                              <div className="flex-shrink-0" onClick={(e) => e.stopPropagation()}>
                                <Select
                                  value={task.status}
                                  onValueChange={(value: BaseTask["status"]) =>
                                    updateTaskStatus(task.id, value)
                                  }
                                  disabled={updatingTaskId === task.id || (task.status as string) === "overdue"}
                                >
                                  <SelectTrigger
                                    className="h-8 border-2 bg-white dark:bg-gray-950 px-2 transition-all text-[11px] font-bold text-black dark:text-white border-black/10 dark:border-white/10 shadow-sm w-auto min-w-[100px]"
                                  >
                                    <div className="flex items-center gap-1.5">
                                      <div className={`h-2 w-2 rounded-full ${getStatusColor(task.status)} shadow-sm`} />
                                      <SelectValue />
                                    </div>
                                  </SelectTrigger>
                                  <SelectContent className="border-2 shadow-xl">
                                    <SelectItem value="todo" disabled={!isStatusTransitionAllowed(task.status, "todo")}>To Do</SelectItem>
                                    <SelectItem value="in-progress" disabled={!isStatusTransitionAllowed(task.status, "in-progress")}>In Progress</SelectItem>
                                    <SelectItem value="overdue" disabled>Overdue</SelectItem>
                                    <SelectItem value="completed" disabled={!isStatusTransitionAllowed(task.status, "completed")}>Completed</SelectItem>
                                    <SelectItem value="cancelled" disabled={!isStatusTransitionAllowed(task.status, "cancelled")}>Cancel Task</SelectItem>
                                  </SelectContent>
                                </Select>
                              </div>
                            </div>
                          </CardHeader>

                          <CardContent className="p-4 pt-3 space-y-4">
                            <div className="text-[12px] text-black dark:text-slate-400 font-medium leading-relaxed" style={{}}>
                              <TruncatedText
                                text={
                                  task.description || "No description provided."
                                }
                                maxLength={70}
                                showToggle={false}
                              />
                            </div>

                            {/* Compact Metadata Grid */}
                            <div className="grid grid-cols-1 gap-2 bg-slate-50 dark:bg-slate-900/50 rounded-lg p-2.5 border border-slate-100 dark:border-slate-800/50">
                              {/* Assignee Row */}
                              <div className="flex items-center justify-between">
                                <div className="flex items-center gap-1.5 text-black dark:text-white font-medium text-[14px]" style={{}}>
                                  <User className="h-3.5 w-3.5" />
                                  <span>To:</span>
                                </div>
                                <div className="flex flex-col items-end">
                                  <span
                                    className="text-[14px] font-black text-black dark:text-white truncate max-w-[120px]"
                                    style={{}}
                                    title={assignedToInfo.name}
                                  >
                                    {assignedToInfo.name}
                                  </span>
                                  {assignedToInfo.roleLabel && (
                                    <span className="text-[12px] text-black dark:text-slate-400 font-medium" style={{}}>
                                      {assignedToInfo.roleLabel}
                                    </span>
                                  )}
                                </div>
                              </div>

                              {/* Assigner Row */}
                              <div className="flex items-center justify-between">
                                <div className="flex items-center gap-1.5 text-black dark:text-white font-medium text-[14px]" style={{}}>
                                  <UserCheck className="h-3.5 w-3.5" />
                                  <span>By:</span>
                                </div>
                                <div className="flex flex-col items-end">
                                  <span className="text-[14px] font-black text-black dark:text-white truncate max-w-[120px]" style={{}}>
                                    {assignedByInfo.name}
                                  </span>
                                  {assignedByInfo.roleLabel && (
                                    <span className="text-[12px] text-black dark:text-slate-400 font-medium" style={{}}>
                                      {assignedByInfo.roleLabel}
                                    </span>
                                  )}
                                </div>
                              </div>

                              {/* Deadline Row */}
                              <div className="flex items-center justify-between border-t border-black/10 dark:border-white/10 pt-2 mt-0.5">
                                <div className="flex items-center gap-1.5 text-black dark:text-white font-medium text-[14px]" style={{}}>
                                  <Calendar className="h-3.5 w-3.5" />
                                  <span>Due:</span>
                                </div>
                                <span
                                  className={`text-[14px] font-black ${isTaskOverdue(task) ? "text-rose-600" : "text-black dark:text-white"}`}
                                  style={{}}
                                >
                                  {formatDisplayDate(task.deadline)}
                                </span>
                              </div>
                            </div>

                            {/* Footer Actions */}
                            <div className="flex items-center justify-between pt-1 gap-2">
                              {/* Left Side: Pass History Info */}
                              <div className="flex items-center">
                                {task.lastPassedBy ? (
                                  <div
                                    className="flex items-center gap-1.5 px-2 py-1 rounded-md text-blue-600 text-[12px] font-black cursor-pointer hover:underline transition-all"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openPassHistoryDialog(task);
                                    }}
                                    style={{}}
                                  >
                                    <Share2 className="h-3.5 w-3.5" />
                                    View History
                                  </div>
                                ) : (
                                  <span className="text-[12px] text-black/40 font-medium">—</span>
                                )}
                              </div>

                              {/* Right Side: Action Buttons */}
                              <div className="flex flex-row items-center gap-1 flex-nowrap shrink-0">
                                {/* View Details Button */}
                                <div className="flex flex-row items-center gap-1 flex-nowrap">
                                  {/* View Button */}
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelectedTask(task);
                                    }}
                                    className=" h-8 w-8 shrink-0 text-black dark:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
                                    title="View task details"
                                  >
                                    <Eye className="h-4 w-4" />
                                  </Button>

                                  {/* Pass Button */}
                                  {canPassTask && (
                                    <Button
                                      variant="ghost"
                                      size="icon"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        openPassDialog(task);
                                      }}
                                      className="h-8 w-8 shrink-0 text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-900/20"
                                      title="Pass task"
                                    >
                                      <Share2 className="h-4 w-4" />
                                    </Button>
                                  )}

                                  {/* Edit Button */}
                                  {((task.status !== "completed" &&
                                    (task.status as string) !== "cancelled") || isCreator) &&
                                    canManageTask &&
                                    ((task.status as string) !== "overdue" || isCreator) && (
                                      <Button
                                        variant="ghost"
                                        size="icon"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleEditClick(task);
                                        }}
                                        className="h-8 w-8 shrink-0 text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-900/20"
                                        title="Edit Task"
                                      >
                                        <Pencil className="h-4 w-4" />
                                      </Button>
                                    )}

                                  {/* Reassign Button */}
                                  {canReassignTask(task) && (
                                    <Button
                                      variant="ghost"
                                      size="icon"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleReassignClick(task);
                                      }}
                                      className="h-8 w-8 shrink-0 text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-900/20"
                                      title="Reassign Task"
                                    >
                                      <RefreshCcw className="h-4 w-4" />
                                    </Button>
                                  )}

                                  {/* Delete Button */}
                                  {canDeleteTask(task) && (
                                    <Button
                                      variant="ghost"
                                      size="icon"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleDeleteTask(task.id);
                                      }}
                                      disabled={deletingTaskId === task.id}
                                      className="h-8 w-8 shrink-0 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-900/20 disabled:opacity-30"
                                      title="Delete Task"
                                    >
                                      {deletingTaskId === task.id ? (
                                        <Loader2 className="h-4 w-4 animate-spin" />
                                      ) : (
                                        <Trash2 className="h-4 w-4" />
                                      )}
                                    </Button>
                                  )}
                                </div>
                              </div>
                            </div>
                          </CardContent>
                        </Card>
                      );
                    })}
                  </div>
                  {visibleTasks.length > 0 && (
                    <div className="mt-6 px-2 w-full overflow-x-auto pb-2">
                      <Pagination
                        currentPage={taskCurrentPage}
                        totalPages={taskTotalPages}
                        totalItems={visibleTasks.length}
                        itemsPerPage={taskItemsPerPage}
                        onPageChange={setTaskCurrentPage}
                        onItemsPerPageChange={setTaskItemsPerPage}
                        showItemsPerPage={true}
                        showEntriesInfo={true}
                        entriesLabel="tasks"
                      />
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="project" className="space-y-6 mt-6">
          <div className="space-y-6">
            {/* Project View Stats */}
            <div className="grid gap-3 grid-cols-2 lg:grid-cols-6">
              <Card onClick={() => { setFilterStatus("all"); setIsOverdueFilterActive(false); }} className={`border-2 transition-all duration-300 cursor-pointer shadow-sm hover:shadow-md ${filterStatus === "all" && !isOverdueFilterActive ? "border-slate-950 dark:border-slate-50 bg-slate-50 dark:bg-slate-800" : "border-2 border-[#000000] bg-white dark:bg-gray-950 hover:border-slate-400"}`}>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="uppercase tracking-wider font-bold" style={{ color: '#000000', fontSize: '12px' }}>Total Tasks</CardTitle>
                  <div className="h-8 w-8 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center">
                    <ListTodo className="h-4 w-4 text-black dark:text-white" />
                  </div>
                </CardHeader>
                <CardContent><div className="font-bold" style={{ color: '#000000', fontSize: '24px', fontWeight: 'bold' }}>{projectCounts.total}</div></CardContent>
              </Card>
              <Card onClick={() => { setFilterStatus("todo"); setIsOverdueFilterActive(false); }} className={`border-2 border-[#000000] transition-all duration-300 cursor-pointer shadow-sm hover:shadow-md ${filterStatus === "todo" ? "bg-slate-100 dark:bg-slate-800" : "bg-white dark:bg-gray-950 hover:bg-slate-50"}`}>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="uppercase tracking-wider font-bold" style={{ color: '#000000', fontSize: '12px' }}>To Do</CardTitle>
                  <div className="h-8 w-8 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center">
                    <ClipboardList className="h-4 w-4 text-black dark:text-white" />
                  </div>
                </CardHeader>
                <CardContent><div className="font-bold" style={{ color: '#000000', fontSize: '24px', fontWeight: 'bold' }}>{projectCounts.todo}</div></CardContent>
              </Card>
              <Card onClick={() => { setFilterStatus("in-progress"); setIsOverdueFilterActive(false); }} className={`border-2 border-[#000000] transition-all duration-300 cursor-pointer shadow-sm hover:shadow-md ${filterStatus === "in-progress" ? "bg-blue-50 dark:bg-blue-900/40" : "bg-white dark:bg-gray-950 hover:bg-slate-50"}`}>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="uppercase tracking-wider font-bold" style={{ color: '#000000', fontSize: '12px' }}>In Progress</CardTitle>
                  <div className="h-8 w-8 rounded-lg bg-blue-100 dark:bg-blue-900/50 flex items-center justify-center">
                    <Clock className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                  </div>
                </CardHeader>
                <CardContent><div className="font-bold" style={{ color: '#000000', fontSize: '24px', fontWeight: 'bold' }}>{projectCounts.inProgress}</div></CardContent>
              </Card>
              <Card onClick={() => { setFilterStatus("completed"); setIsOverdueFilterActive(false); }} className={`border-2 border-[#000000] transition-all duration-300 cursor-pointer shadow-sm hover:shadow-md ${filterStatus === "completed" ? "bg-green-50 dark:bg-green-900/40" : "bg-white dark:bg-gray-950 hover:bg-slate-50"}`}>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="uppercase tracking-wider font-bold" style={{ color: '#000000', fontSize: '12px' }}>Completed</CardTitle>
                  <div className="h-8 w-8 rounded-lg bg-green-100 dark:bg-green-900/50 flex items-center justify-center">
                    <CheckCircle2 className="h-4 w-4 text-green-600 dark:text-green-400" />
                  </div>
                </CardHeader>
                <CardContent><div className="font-bold" style={{ color: '#000000', fontSize: '24px', fontWeight: 'bold' }}>{projectCounts.completed}</div></CardContent>
              </Card>
              <Card onClick={() => { setFilterStatus("overdue"); setIsOverdueFilterActive(true); }} className={`border-2 border-[#000000] transition-all duration-300 cursor-pointer shadow-sm hover:shadow-md ${isOverdueFilterActive ? "bg-rose-50 dark:bg-rose-900/40" : "bg-white dark:bg-gray-950 hover:bg-slate-50"}`}>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="uppercase tracking-wider font-bold" style={{ color: '#000000', fontSize: '12px' }}>Overdue</CardTitle>
                  <div className="h-8 w-8 rounded-lg bg-rose-100 dark:bg-rose-900/50 flex items-center justify-center">
                    <AlertCircle className="h-4 w-4 text-rose-600 dark:text-rose-400" />
                  </div>
                </CardHeader>
                <CardContent><div className="font-bold" style={{ color: '#000000', fontSize: '24px', fontWeight: 'bold' }}>{projectCounts.overdue}</div></CardContent>
              </Card>
              <Card onClick={() => { setFilterStatus("cancelled"); setIsOverdueFilterActive(false); }} className={`border-2 border-[#000000] transition-all duration-300 cursor-pointer shadow-sm hover:shadow-md ${filterStatus === "cancelled" ? "bg-slate-100 dark:bg-slate-800" : "bg-white dark:bg-gray-950 hover:bg-slate-50"}`}>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="uppercase tracking-wider font-bold" style={{ color: '#000000', fontSize: '12px' }}>Cancelled</CardTitle>
                  <div className="h-8 w-8 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center">
                    <XCircle className="h-4 w-4 text-black dark:text-white" />
                  </div>
                </CardHeader>
                <CardContent><div className="font-bold" style={{ color: '#000000', fontSize: '24px', fontWeight: 'bold' }}>{projectCounts.cancelled}</div></CardContent>
              </Card>
            </div>

            <Card className="border-2 border-[#000000] shadow-lg rounded-xl overflow-hidden">
              <CardHeader className="border-b-2 border-[#000000] bg-gradient-to-r from-slate-50 to-gray-50 dark:from-slate-900 dark:to-gray-900 pb-6">
                <div className="flex flex-col gap-6 min-w-0">
                  <div className="flex items-center gap-2 border-b border-black/5 dark:border-white/5 pb-4">
                    <div className="h-10 w-10 rounded-lg bg-blue-600 dark:bg-blue-600 flex items-center justify-center shrink-0">
                      <Filter className="h-5 w-5 text-white" />
                    </div>
                    <CardTitle className="text-[20px] font-black text-black dark:text-white uppercase tracking-wider" style={{}}>Filter Projects</CardTitle>
                  </div>

                  <div className="flex flex-wrap xl:flex-nowrap items-end justify-between gap-3 2xl:gap-4 w-full min-w-0">
                    <div className="flex flex-wrap xl:flex-nowrap items-end gap-3 2xl:gap-4 min-w-0 flex-1">
                      <div className="flex flex-col gap-2 w-full sm:w-[220px] xl:flex-1 xl:min-w-[130px] xl:max-w-[260px]">
                        <Label className="text-[14px] font-black text-black dark:text-white" style={{}}>Search</Label>
                        <div className="relative w-full min-w-0">
                          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-black dark:text-white" />
                          <Input
                            className="pl-9 w-full h-11 bg-white dark:bg-gray-950 border-2 border-black/20 dark:border-white/20 text-[14px] text-black dark:text-white font-medium focus:ring-1 focus:ring-black rounded-lg shadow-sm"
                            placeholder="Search projects, tasks, assignees..."
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                          />
                        </div>
                      </div>

                      <div className="flex flex-col gap-2 w-full sm:w-[145px] xl:w-[130px] 2xl:w-[150px] shrink-0 min-w-0">
                        <Label className="text-[14px] font-black text-black dark:text-white" style={{}}>Status</Label>
                        <Select value={filterStatus} onValueChange={(val) => { setFilterStatus(val); setIsOverdueFilterActive(val === "overdue"); }}>
                          <SelectTrigger className="w-full h-11 bg-white dark:bg-gray-950 border-2 border-black/20 dark:border-white/20 text-[14px] text-black dark:text-white font-medium rounded-lg shadow-sm min-w-0 [&>span]:truncate" style={{}}><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">All Status</SelectItem>
                            <SelectItem value="todo">To Do</SelectItem>
                            <SelectItem value="in-progress">In Progress</SelectItem>
                            <SelectItem value="overdue">Overdue</SelectItem>
                            <SelectItem value="completed">Completed</SelectItem>
                            <SelectItem value="cancelled">Cancelled</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>

                      <div className="flex flex-col gap-2 w-full sm:w-[150px] xl:w-[135px] 2xl:w-[150px] shrink-0 min-w-0">
                        <Label className="text-[14px] font-black text-black dark:text-white" style={{}}>Ownership</Label>
                        <Select
                          value={taskOwnershipFilter}
                          onValueChange={(value: "all" | "received" | "created") =>
                            setTaskOwnershipFilter(value)
                          }
                        >
                          <SelectTrigger className="w-full h-11 bg-white dark:bg-gray-950 border-2 border-black/20 dark:border-white/20 text-[14px] text-black dark:text-white font-medium rounded-lg shadow-sm min-w-0 [&>span]:truncate" style={{}}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="received">Assigned to Me</SelectItem>
                            <SelectItem value="created">Created by Me</SelectItem>
                            <SelectItem value="all">Entire View</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>

                      <div className="flex flex-col gap-2 w-full sm:w-[170px] xl:w-[155px] 2xl:w-[190px] shrink-0 min-w-0">
                        <Label className="text-[14px] font-black text-black dark:text-white" style={{}}>Project</Label>
                        <Select
                          value={selectedProjectFilter}
                          onValueChange={handleProjectFilterChange}
                        >
                          <SelectTrigger className="w-full h-11 bg-white dark:bg-gray-950 border-2 border-black/20 dark:border-white/20 text-[14px] text-black dark:text-white font-medium rounded-lg shadow-sm min-w-0 [&>span]:truncate" style={{}}>
                            <SelectValue placeholder="All Projects" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="all">All Projects</SelectItem>
                            {projects.map((p: any) => {
                              const pid = String(p.project_id ?? p.id);
                              return (
                                <SelectItem key={pid} value={pid}>
                                  {p.name || `Project #${pid}`}
                                </SelectItem>
                              );
                            })}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>

                    <div className="flex flex-wrap sm:flex-nowrap items-end gap-3 shrink-0 min-w-0">
                      <div className="flex flex-col gap-2 shrink-0">
                        <Label className="text-[14px] font-black text-black dark:text-white" style={{}}>View Mode</Label>
                        <div className="flex bg-slate-100 dark:bg-slate-800 p-1 rounded-xl border-2 border-black/10 dark:border-white/10 shadow-inner h-11">
                          <Button
                            variant={projectViewMode === "list" ? "default" : "ghost"}
                            size="sm"
                            onClick={() => setProjectViewMode("list")}
                            className={cn(
                              "rounded-lg h-full px-3 2xl:px-4 whitespace-nowrap transition-all duration-200",
                              projectViewMode === "list"
                                ? "bg-blue-600 text-white shadow-md font-black border border-blue-600"
                                : "text-slate-500 hover:bg-blue-600 hover:text-white hover:border-blue-600 dark:text-slate-400 dark:hover:bg-blue-600 dark:hover:text-white"
                            )}
                          >
                            <ListTodo className="h-4 w-4 mr-2" />
                            List
                          </Button>
                          <Button
                            variant={projectViewMode === "grid" ? "default" : "ghost"}
                            size="sm"
                            onClick={() => setProjectViewMode("grid")}
                            className={cn(
                              "rounded-lg h-full px-3 2xl:px-4 whitespace-nowrap transition-all duration-200",
                              projectViewMode === "grid"
                                ? "bg-blue-600 text-white shadow-md font-black border border-blue-600"
                                : "text-slate-500 hover:bg-blue-600 hover:text-white hover:border-blue-600 dark:text-slate-400 dark:hover:bg-blue-600 dark:hover:text-white"
                            )}
                          >
                            <Grid3x3 className="h-4 w-4 mr-2" />
                            Grid
                          </Button>
                        </div>
                      </div>

                      <div className="flex flex-col gap-2 shrink-0">
                        <Label className="text-[14px] font-black text-black dark:text-white" style={{}}>Actions</Label>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={handleProjectExport}
                          disabled={isProjectExporting || filteredProjects.length === 0}
                          title={
                            filteredProjects.length === 0
                              ? "No projects available to export"
                              : expandedProjectsForExport.length === 1
                                ? `Export PDF report for ${expandedProjectsForExport[0].name}`
                                : expandedProjectsForExport.length > 1
                                  ? `Export PDF report for ${expandedProjectsForExport.length} expanded projects`
                                  : "Export PDF report for all projects"
                          }
                          className="gap-2 h-11 bg-white dark:bg-gray-950 border-2 border-black/20 dark:border-white/20 text-black dark:text-white text-[14px] font-black hover:bg-blue-600 hover:text-white hover:border-blue-600 dark:hover:bg-blue-600 dark:hover:text-white dark:hover:border-blue-600 transition-all duration-200 rounded-lg shadow-sm px-4 2xl:px-6 whitespace-nowrap disabled:opacity-50"
                        >
                          {isProjectExporting ? (
                            <>
                              <Loader2 className="h-4 w-4 animate-spin" />
                              Exporting...
                            </>
                          ) : (
                            <>
                              <Download className="h-4 w-4" />
                              Export PDF
                            </>
                          )}
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="pt-6">
                {isProjectsLoading || isLoadingSelectedProjectTasks ? (
                  <div className="p-8 space-y-4">
                    {[1, 2, 3].map((i) => (<div key={i} className="h-24 w-full rounded-2xl bg-slate-50 dark:bg-slate-900 animate-pulse" />))}
                  </div>
                ) : filteredProjects.length === 0 ? (
                  <div className="p-20 text-center bg-slate-50/50 rounded-3xl border-2 border-dashed">
                    <FolderKanban className="h-10 w-10 text-slate-300 mx-auto mb-4" />
                    <h3 className="text-2xl font-bold">No projects found</h3>
                    <p className="text-slate-500 mt-2">Adjust your filters or search query.</p>
                  </div>
                ) : (
                  <>
                    <div className={projectViewMode === "grid"
                      ? "grid grid-cols-1 items-stretch gap-4 md:grid-cols-2 xl:grid-cols-3"
                      : "space-y-4"}
                    >
                      {projectsWithPaginatedTasks.map((project) => (
                        <div
                          key={project.project_id}
                          className={cn(
                            "group transition-all",
                            projectViewMode === "grid" && project.isExpanded && "col-span-full"
                          )}
                        >
                          <div
                            className={cn(
                              "p-5 cursor-pointer rounded-2xl transition-all border-2 border-[#000000]",
                              projectViewMode === "grid" && !project.isExpanded && "h-full",
                              project.isExpanded ? "bg-violet-50/50" : "bg-white hover:bg-slate-50"
                            )}
                            onClick={() => toggleProject(project.project_id)}
                          >
                            <div className="flex items-center justify-between gap-6">
                              <div className="flex items-center gap-5 flex-1 min-w-0">
                                <div className={`h-14 w-14 rounded-xl flex items-center justify-center transition-all shadow-md ${project.isExpanded ? "bg-gradient-to-br from-violet-500 to-purple-600 text-white" : "bg-slate-100 text-slate-400 group-hover:text-violet-500"}`}>
                                  <FolderKanban className="h-7 w-7" />
                                </div>
                                <div className="min-w-0 flex-1">
                                  <h4 className="text-[14px] font-black text-black dark:text-white uppercase tracking-wider">{project.name}</h4>
                                  <div className="flex flex-wrap items-center gap-4 mt-2">
                                    <div className="flex items-center gap-1.5 bg-slate-50 dark:bg-slate-900 px-3 py-1 rounded-full border-2 border-black/5" style={{ color: '#000000', fontSize: '12px' }}>
                                      <ClipboardList className="h-3.5 w-3.5" />
                                      {project.filteredTasks.length} {project.filteredTasks.length === 1 ? "Task" : "Tasks"}
                                    </div>
                                    <div className={`flex items-center gap-1.5 uppercase tracking-widest px-3 py-1 rounded-full border-2 ${(project.status || '').toLowerCase().includes('progress') ? 'bg-blue-50 border-blue-100' : 'bg-slate-50 border-black/5'}`} style={{ fontSize: '12px', color: (project.status || '').toLowerCase().includes('progress') ? '#2563EB' : (project.status || '').toLowerCase().includes('completed') ? '#16A34A' : (project.status || '').toLowerCase().includes('cancelled') ? '#DC2626' : (project.status || '').toLowerCase().includes('archived') ? '#EAB308' : '#000000' }}>
                                      {project.status || 'Active'}
                                    </div>
                                  </div>
                                </div>
                              </div>
                              {project.isExpanded ? <ChevronUp className="h-6 w-6 text-violet-600" /> : <ChevronDown className="h-6 w-6 text-slate-400" />}
                            </div>
                          </div>
                          {project.isExpanded && (
                            <div className="px-3 pb-8 pt-2 animate-in slide-in-from-top-4 duration-500">
                              <div className="bg-white dark:bg-gray-950 rounded-2xl border-2 border-[#000000] overflow-hidden shadow-xl">
                                <div className="w-full overflow-x-auto [&>div]:border-0 [&>div]:shadow-none [&>div]:rounded-none">
                                          <Table className="w-full min-w-[820px] lg:min-w-0 table-fixed">
                                            <TableHeader className="bg-slate-50 dark:bg-slate-900 border-b-2 border-black/10">
                                              <TableRow>
                                                <TableHead className="w-[19%] px-2.5 py-3 text-center text-[13px] font-black text-black dark:text-white uppercase tracking-wider leading-tight">TASK</TableHead>
                                                <TableHead className="w-[12%] px-2 py-3 text-center text-[13px] font-black text-black dark:text-white uppercase tracking-wider leading-tight">ASSIGNED BY</TableHead>
                                                <TableHead className="w-[12%] px-2 py-3 text-center text-[13px] font-black text-black dark:text-white uppercase tracking-wider leading-tight">ASSIGNED TO</TableHead>
                                                <TableHead className="w-[9%] px-1.5 py-3 text-center text-[13px] font-black text-black dark:text-white uppercase tracking-wider leading-tight">PRIORITY</TableHead>
                                                <TableHead className="w-[11%] px-2 py-3 text-center text-[13px] font-black text-black dark:text-white uppercase tracking-wider leading-tight">DEADLINE</TableHead>
                                                <TableHead className="w-[13%] px-2 py-3 text-center text-[13px] font-black text-black dark:text-white uppercase tracking-wider leading-tight">STATUS</TableHead>
                                                <TableHead className="w-[10%] px-1.5 py-3 text-center text-[13px] font-black text-black dark:text-white uppercase tracking-wider leading-tight">PASS</TableHead>
                                                <TableHead className="w-[14%] px-1.5 py-3 text-center text-[13px] font-black text-black dark:text-white uppercase tracking-wider leading-tight">ACTIONS</TableHead>
                                              </TableRow>
                                            </TableHeader>
                                            <TableBody>
                                              {project.filteredTasks && project.filteredTasks.length > 0 ? (
                                                project.taskPagination.paginatedTasks.map((task: any) => {
                                                  const assignedByInfo = getAssignedByInfo(task.assignedBy, task.assignedByRole, task.assignedByName);
                                                  const assignedToInfo = getAssignedToInfo(task.assignedTo[0] || "", task.assignedToRole, task.assignedToName);
                                                  const isCreator = task.assignedBy === userId;
                                                  const canManageTask = Boolean(userId && (isCreator || ["admin", "hr", "manager", "team_lead"].includes(normalizedUserRole)));
                                                  const isReceivedTask = Boolean(userId && task.assignedTo.includes(userId));
                                                  const canPassTask = (isReceivedTask || isCreator) && passEligibleEmployees.length > 0 &&
                                                    task.status !== "completed" && task.status !== "cancelled" && task.status !== "overdue";

                                                          return (
                                                          <TableRow key={task.id} className="hover:bg-violet-50/30 cursor-pointer" onClick={() => setSelectedTask(task)}>
                                                            <TableCell className="w-[19%] px-2.5 py-3 text-center">
                                                              <div className="flex flex-col items-center justify-center text-center w-full min-w-0 gap-1">
                                                                <span className="text-[12px] font-black text-violet-600 bg-violet-100 dark:bg-violet-900/50 dark:text-violet-400 px-1.5 py-0.5 rounded shrink-0">#{task.id}</span>
                                                                <span
                                                                  className="w-full min-w-0 text-[13px] font-bold text-black dark:text-white group-hover:underline transition-colors line-clamp-2 break-words [overflow-wrap:anywhere] text-center"
                                                                  style={{ overflowWrap: "anywhere", wordBreak: "break-word" }}
                                                                  title={task.title}
                                                                >
                                                                  {task.title}
                                                                </span>
                                                                {task.description && (
                                                                  <span
                                                                    className="w-full min-w-0 text-[12px] text-black dark:text-slate-400 font-medium line-clamp-2 break-words [overflow-wrap:anywhere] text-center"
                                                                    style={{ overflowWrap: "anywhere", wordBreak: "break-word" }}
                                                                    title={task.description}
                                                                  >
                                                                    {task.description}
                                                                  </span>
                                                                )}
                                                              </div>
                                                            </TableCell>
                                                            <TableCell className="w-[12%] px-2 py-3 text-center">
                                                              <div className="flex flex-col items-center justify-center text-center w-full min-w-0 gap-0.5">
                                                                <div className="inline-flex items-center justify-center gap-1 min-w-0 max-w-full">
                                                                  <UserCheck className="h-3.5 w-3.5 shrink-0 text-black/40" />
                                                                  <span className="text-[13px] font-bold text-black dark:text-white break-words [overflow-wrap:anywhere]">{assignedByInfo.name}</span>
                                                                </div>
                                                                <span className="text-[10px] uppercase font-black text-black/40 tracking-widest">{assignedByInfo.roleLabel}</span>
                                                              </div>
                                                            </TableCell>
                                                            <TableCell className="w-[12%] px-2 py-3 text-center">
                                                              <div className="flex flex-col items-center justify-center text-center w-full min-w-0 gap-0.5">
                                                                <div className="inline-flex items-center justify-center gap-1 min-w-0 max-w-full">
                                                                  <User className="h-3.5 w-3.5 shrink-0 text-black/40" />
                                                                  <span className="text-[13px] font-bold text-black dark:text-white break-words [overflow-wrap:anywhere]">{assignedToInfo.name}</span>
                                                                </div>
                                                                <span className="text-[10px] uppercase font-black text-black/40 tracking-widest">{assignedToInfo.roleLabel}</span>
                                                              </div>
                                                            </TableCell>
                                                            <TableCell className="w-[9%] px-1.5 py-3 text-center">
                                                              <div className="flex justify-center">
                                                                <Badge variant="outline" className={cn(getPriorityColor(task.priority), "text-[11px] font-black uppercase tracking-widest border-0 shadow-sm")}>
                                                                  {task.priority || 'Medium'}
                                                                </Badge>
                                                            </div>
                                                          </TableCell>
                                                          <TableCell className="w-[11%] px-2 py-3 text-center">
                                                            <div className="flex flex-col items-center justify-center gap-0.5 text-center text-black dark:text-white">
                                                              <Calendar className="h-3.5 w-3.5 shrink-0 text-black/40" />
                                                              <span className="text-[12px] sm:text-[13px] font-bold leading-tight">{task.deadline ? formatDisplayDate(task.deadline) : "No deadline"}</span>
                                                            </div>
                                                          </TableCell>
                                                          <TableCell className="w-[13%] px-2 py-3 text-center" onClick={(e) => e.stopPropagation()}>
                                                            <div className="flex justify-center w-full min-w-0">
                                                              <Select
                                                                value={task.status}
                                                                onValueChange={(value: BaseTask["status"]) =>
                                                                  updateTaskStatus(task.id, value)
                                                                }
                                                                disabled={updatingTaskId === task.id || (task.status as string) === "overdue"}
                                                              >
                                                                <SelectTrigger
                                                                  className={`w-full max-w-[140px] h-9 border-2 bg-white dark:bg-gray-950 px-2.5 transition-all text-[12px] sm:text-[13px] font-bold text-black dark:text-white border-black/10 dark:border-white/10 shadow-sm`}
                                                                >
                                                                    <div className="flex items-center gap-1.5 min-w-0 truncate">
                                                                      <div className={`h-2 w-2 rounded-full shrink-0 ${getStatusColor(task.status)} shadow-sm`} />
                                                                      <SelectValue />
                                                                    </div>
                                                                </SelectTrigger>
                                                                <SelectContent className="border-2 shadow-xl">
                                                                  <SelectItem value="todo" disabled={!isStatusTransitionAllowed(task.status, "todo")}>To Do</SelectItem>
                                                                  <SelectItem value="in-progress" disabled={!isStatusTransitionAllowed(task.status, "in-progress")}>In Progress</SelectItem>
                                                                  <SelectItem value="overdue" disabled>Overdue</SelectItem>
                                                                  <SelectItem value="completed" disabled={!isStatusTransitionAllowed(task.status, "completed")}>Completed</SelectItem>
                                                                  <SelectItem value="cancelled" disabled={!isStatusTransitionAllowed(task.status, "cancelled")}>Cancel Task</SelectItem>
                                                                </SelectContent>
                                                              </Select>
                                                        </div>
                                                      </TableCell>
                                                      <TableCell className="w-[10%] px-1.5 py-3 text-center">
                                                        <div className="flex justify-center">
                                                          {task.lastPassedBy ? (
                                                  <Button variant="outline" size="sm" onClick={(e) => { e.stopPropagation(); openPassHistoryDialog(task); }} className="h-8 px-2 gap-1 text-[11px] font-black text-blue-600 border-blue-100 hover:bg-blue-50 transition-all uppercase tracking-wider shadow-sm whitespace-nowrap">
                                                    <Share2 className="h-3 w-3 shrink-0" />
                                                    <span>History</span>
                                                  </Button>
                                                ) : <span className="text-[12px] text-black/20">—</span>}
                                              </div>
                                            </TableCell>
                                            <TableCell className="w-[14%] px-1.5 py-3 text-center" onClick={(e) => e.stopPropagation()}>
                                              <div className="flex flex-row items-center justify-center gap-0.5 flex-nowrap">
                                                {/* View Button - for everyone involved */}
                                                <Button
                                                  variant="ghost"
                                                  size="icon"
                                                  onClick={() => setSelectedTask(task)}
                                                  className="h-7 w-7 shrink-0 text-black dark:text-white hover:bg-slate-100"
                                                  title="View details"
                                                >
                                                  <Eye className="h-4 w-4" />
                                                </Button>

                                                {/* Pass Button - for Assignor and Assignee */}
                                                {canPassTask && (
                                                  <Button
                                                    variant="ghost"
                                                    size="icon"
                                                    onClick={() => openPassDialog(task)}
                                                    className="h-7 w-7 shrink-0 text-blue-600 hover:bg-blue-50"
                                                    title="Pass task"
                                                  >
                                                    <Share2 className="h-4 w-4" />
                                                  </Button>
                                                )}

                                                {/* Edit Button - for Assignor (and Admin/HR as per logic) */}
                                                {((task.status !== "completed" && task.status !== "cancelled") || isCreator) &&
                                                  canManageTask && (
                                                    <Button
                                                      variant="ghost"
                                                      size="icon"
                                                      onClick={() => handleEditClick(task)}
                                                      className="h-7 w-7 shrink-0 text-amber-600 hover:bg-amber-50"
                                                      title="Edit task"
                                                    >
                                                      <Pencil className="h-4 w-4" />
                                                    </Button>
                                                  )}

                                                {/* Reassign Button - for Assignor (and Admin/HR as per logic) */}
                                                {canReassignTask(task) && (
                                                  <Button
                                                    variant="ghost"
                                                    size="icon"
                                                    onClick={() => handleReassignClick(task)}
                                                    className="h-7 w-7 shrink-0 text-emerald-600 hover:bg-emerald-50"
                                                    title="Reassign task"
                                                  >
                                                    <RefreshCcw className="h-4 w-4" />
                                                  </Button>
                                                )}

                                                {/* Delete Button - for Assignor (and Admin/HR as per logic) */}
                                                {canDeleteTask(task) && (
                                                  <Button
                                                    variant="ghost"
                                                    size="icon"
                                                    onClick={() => handleDeleteTask(task.id)}
                                                    disabled={deletingTaskId === task.id}
                                                    className="h-7 w-7 shrink-0 text-rose-600 hover:bg-rose-50"
                                                    title="Delete task"
                                                  >
                                                    {deletingTaskId === task.id ? (
                                                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                                    ) : (
                                                      <Trash2 className="h-4 w-4" />
                                                    )}
                                                  </Button>
                                                )}
                                                      </div>
                                                    </TableCell>
                                            </TableRow>
                                            );
                                        })
                                            ) : (
                                            <TableRow>
                                              <TableCell colSpan={8} className="h-40 text-center text-[14px] font-black text-black/40 uppercase tracking-widest">No matching tasks found in this project.</TableCell>
                                            </TableRow>
                                      )}
                                          </TableBody>
                                  </Table>
                                </div>
                                {project.filteredTasks.length > 0 && (
                                  <div className="flex flex-col gap-3 border-t border-black/10 px-4 py-3 dark:border-white/10 sm:flex-row sm:items-center sm:justify-between">
                                    <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
                                      Showing {project.taskPagination.startIndex + 1}–{project.taskPagination.endIndex} of {project.filteredTasks.length} tasks
                                    </p>
                                    {project.taskPagination.totalPages > 1 && (
                                      <nav
                                        aria-label={`Pagination for ${project.name} tasks`}
                                        className="flex flex-wrap items-center justify-center gap-1"
                                      >
                                        <Button
                                          type="button"
                                          variant="outline"
                                          size="sm"
                                          className="border-violet-200 text-violet-700 hover:bg-violet-50 dark:border-violet-800 dark:text-violet-300 dark:hover:bg-violet-950"
                                          disabled={project.taskPagination.currentPage === 1}
                                          onClick={() =>
                                            setProjectTaskPages((pages) => ({
                                              ...pages,
                                              [String(project.project_id ?? project.id)]: project.taskPagination.currentPage - 1,
                                            }))
                                          }
                                        >
                                          Previous
                                        </Button>
                                        {Array.from(
                                          { length: project.taskPagination.totalPages },
                                          (_, index) => index + 1,
                                        ).map((page) => (
                                          <Button
                                            key={page}
                                            type="button"
                                            variant={project.taskPagination.currentPage === page ? "default" : "outline"}
                                            size="sm"
                                            aria-current={project.taskPagination.currentPage === page ? "page" : undefined}
                                            aria-label={`Page ${page}`}
                                            className={project.taskPagination.currentPage === page
                                              ? "bg-violet-600 text-white hover:bg-violet-700 dark:bg-violet-500 dark:hover:bg-violet-600"
                                              : "border-violet-200 text-violet-700 hover:bg-violet-50 dark:border-violet-800 dark:text-violet-300 dark:hover:bg-violet-950"}
                                            onClick={() =>
                                              setProjectTaskPages((pages) => ({
                                                ...pages,
                                                [String(project.project_id ?? project.id)]: page,
                                              }))
                                            }
                                          >
                                            {page}
                                          </Button>
                                        ))}
                                        <Button
                                          type="button"
                                          variant="outline"
                                          size="sm"
                                          className="border-violet-200 text-violet-700 hover:bg-violet-50 dark:border-violet-800 dark:text-violet-300 dark:hover:bg-violet-950"
                                          disabled={project.taskPagination.currentPage === project.taskPagination.totalPages}
                                          onClick={() =>
                                            setProjectTaskPages((pages) => ({
                                              ...pages,
                                              [String(project.project_id ?? project.id)]: project.taskPagination.currentPage + 1,
                                            }))
                                          }
                                        >
                                          Next
                                        </Button>
                                      </nav>
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                    {filteredProjects.length > 0 && (
                      <div className="mt-8 border-t-2 border-black/5 pt-6 font-bold">
                        <Pagination
                          currentPage={projectCurrentPage}
                          totalPages={projectTotalPages}
                          totalItems={filteredProjects.length}
                          itemsPerPage={projectItemsPerPage}
                          onPageChange={setProjectCurrentPage}
                          onItemsPerPageChange={setProjectItemsPerPage}
                          showItemsPerPage={true}
                          showEntriesInfo={true}
                        />
                      </div>
                    )}
                  </>
                )}
              </CardContent>
            </Card>
            <Dialog
        open={Boolean(confirmDeleteEditAttachment)}
        onOpenChange={(open) => {
          if (!open) setConfirmDeleteEditAttachment(null);
        }}
      >
        <DialogContent className="w-[95vw] max-w-md overflow-hidden p-0 gap-0">
          <DialogHeader className="!pr-12">
            <DialogTitle className="flex items-center gap-2 text-base">
              <Trash2 className="h-5 w-5 text-red-600 shrink-0" />
              Mark Image for Deletion?
            </DialogTitle>
            <DialogDescription>
              &ldquo;{confirmDeleteEditAttachment?.name}&rdquo; will be deleted from this task when you click Save Changes. You can undo this change before saving.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="dialog-footer">
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirmDeleteEditAttachment(null)}
            >
              Keep Image
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                if (confirmDeleteEditAttachment) {
                  const targetId = confirmDeleteEditAttachment.id;
                  setEditPendingDeleteIds((prev) =>
                    prev.includes(targetId) ? prev : [...prev, targetId],
                  );
                }
                setConfirmDeleteEditAttachment(null);
              }}
            >
              Mark for Deletion
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={confirmRemoveAllEditAttachmentsOpen}
        onOpenChange={setConfirmRemoveAllEditAttachmentsOpen}
      >
        <DialogContent className="w-[95vw] max-w-md overflow-hidden p-0 gap-0">
          <DialogHeader className="!pr-12">
            <DialogTitle className="flex items-center gap-2 text-base">
              <Trash2 className="h-5 w-5 text-red-600 shrink-0" />
              Remove All Existing Attachments?
            </DialogTitle>
            <DialogDescription>
              You have marked all {editOriginalDedicatedIds.length} existing attachment(s) for removal. Saving changes will permanently remove them from this task.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="dialog-footer">
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirmRemoveAllEditAttachmentsOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                setConfirmRemoveAllEditAttachmentsOpen(false);
                void handleUpdateTask(true);
              }}
            >
              Confirm Remove All
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <TaskImagePreviewDialog
        image={previewTaskImage}
        isDownloading={Boolean(
          previewTaskImage && downloadingAttachmentId === previewTaskImage.id,
        )}
        onDownload={handleDownloadTaskAttachment}
        onClose={() => setPreviewTaskImage(null)}
      />
    </div >
        </TabsContent >
      </Tabs >

      {/* Pass Task Dialog */}
      <Dialog
        open={isPassDialogOpen}
        onOpenChange={(open) => {
          if (!open) {
            closePassDialog();
          } else {
            setIsPassDialogOpen(true);
          }
        }}
      >
        <DialogContent className="w-[95vw] max-w-xl max-h-[90vh] flex flex-col overflow-hidden p-0 gap-0 shadow-2xl">
          <DialogHeader className="flex-shrink-0 !pr-14 !bg-gradient-to-r from-violet-50 to-purple-50 dark:from-violet-950 dark:to-purple-950">
            <div className="flex items-center gap-3">
              <div className="h-12 w-12 rounded-xl bg-gradient-to-br from-violet-500 to-purple-600 flex items-center justify-center shadow-lg shrink-0">
                <Share2 className="h-6 w-6 text-white" />
              </div>
              <div className="min-w-0">
                <DialogTitle className="text-2xl font-bold">
                  Pass Task
                </DialogTitle>
                <DialogDescription className="mt-1">
                  Reassign this task to a lower hierarchy member
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden !px-6 !py-5 space-y-5">
            <div className="space-y-2">
              <Label className="text-sm font-semibold flex items-center gap-2">
                <User className="h-4 w-4 text-violet-600" />
                Select Assignee
              </Label>
              <Select value={passAssignee} onValueChange={setPassAssignee}>
                <SelectTrigger className="w-full min-w-0 h-11 border-2 bg-white dark:bg-gray-950 text-left [&>span]:flex-1 [&>span]:text-left [&>span]:truncate">
                  <SelectValue placeholder="Choose team member" />
                </SelectTrigger>
                <SelectContent className="border-2 shadow-xl max-h-96 overflow-auto">
                  {passEligibleEmployees.length === 0 && (
                    <div className="py-3 px-4 text-sm text-muted-foreground">
                      No eligible team members found.
                    </div>
                  )}
                  {Array.from(passEligibleByDepartment.entries()).map(
                    ([department, employees]) => (
                      <div key={department}>
                        <div className="px-2 py-2 text-xs font-semibold text-violet-600 dark:text-violet-400 bg-violet-50 dark:bg-violet-950/30 sticky top-0 z-10 border-b">
                          {department}
                        </div>
                        {employees.map((emp) => (
                          <SelectItem
                            key={emp.userId}
                            value={emp.userId}
                            className="cursor-pointer pl-6"
                          >
                            <div className="flex items-center justify-between w-full gap-2">
                              <span className="font-medium">{emp.name}</span>
                              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                                <span className="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 font-medium">
                                  {formatRoleLabel(emp.role)}
                                </span>
                                {emp.employeeId && (
                                  <span className="text-muted-foreground">
                                    {emp.employeeId}
                                  </span>
                                )}
                              </div>
                            </div>
                          </SelectItem>
                        ))}
                      </div>
                    ),
                  )}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label className="text-sm font-semibold flex items-center gap-2">
                <FileText className="h-4 w-4 text-violet-600" />
                Reason / Notes
              </Label>
              <Textarea
                value={passNote}
                onChange={(e) =>
                  setPassNote(
                    e.target.value.replace(
                      /[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu,
                      "",
                    ),
                  )
                }
                placeholder="Add context about why you're passing the task or partial progress made"
                rows={4}
                className="resize-none border-2 focus:ring-2 focus:ring-violet-500 transition-all"
              />
            </div>
          </div>

          <div className="dialog-footer flex-shrink-0 flex flex-col-reverse sm:flex-row sm:justify-end gap-3 px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-950/80">
            <Button
              variant="outline"
              onClick={closePassDialog}
              className="h-10 px-6 border-2 hover:shadow-md hover:border-slate-400 dark:hover:border-slate-600 transition-all"
            >
              Cancel
            </Button>
            <Button
              onClick={handlePassTask}
              disabled={isPassingTask || !passAssignee}
              className="h-10 px-6 gap-2 bg-gradient-to-r from-violet-600 to-purple-600 hover:from-violet-700 hover:to-purple-700 text-white shadow-md hover:shadow-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isPassingTask ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Passing...
                </>
              ) : (
                "Pass Task"
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={isEditDialogOpen}
        onOpenChange={(open) => {
          if (!open) {
            if (!isUpdatingTask) {
              resetEditState();
            }
          } else {
            setIsEditDialogOpen(true);
          }
        }}
      >
        <DialogContent className="w-[95vw] max-w-2xl max-h-[90vh] flex flex-col overflow-hidden p-0 gap-0 shadow-2xl">
          <DialogHeader className="flex-shrink-0 !pr-14 !bg-gradient-to-r from-blue-50 to-slate-50 dark:from-blue-950 dark:to-slate-950">
            <div className="flex items-center gap-3">
              <div className="h-12 w-12 rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center shadow-lg shrink-0">
                <Pencil className="h-6 w-6 text-white" />
              </div>
              <div className="min-w-0">
                <DialogTitle className="text-2xl font-bold">
                  Edit Task
                </DialogTitle>
                <DialogDescription className="mt-1">
                  Update task details and assignment
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden !px-6 !py-5 space-y-5">
            <div className="space-y-2">
              <Label
                htmlFor="edit-title"
                className="text-sm font-semibold flex items-center gap-2"
              >
                <div className="h-2 w-2 rounded-full bg-gradient-to-r from-blue-500 to-indigo-600"></div>
                Task Title <span className="text-red-500">*</span>
              </Label>
              <Input
                id="edit-title"
                value={editTaskForm.title}
                onChange={(e) =>
                  setEditTaskForm((prev) => ({
                    ...prev,
                    title: e.target.value.replace(
                      /[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu,
                      "",
                    ),
                  }))
                }
                placeholder="Enter task title"
                className="h-11 border-2 focus:ring-2 focus:ring-blue-500 transition-all"
              />
            </div>

            <div className="space-y-2">
              <Label
                htmlFor="edit-description"
                className="text-sm font-semibold flex items-center gap-2"
              >
                <div className="h-2 w-2 rounded-full bg-gradient-to-r from-blue-500 to-indigo-600"></div>
                Description <span className="text-red-500">*</span>
              </Label>
              <Textarea
                id="edit-description"
                value={editTaskForm.description}
                onChange={(e) =>
                  setEditTaskForm((prev) => ({
                    ...prev,
                    description: e.target.value.replace(
                      /[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu,
                      "",
                    ),
                  }))
                }
                placeholder="Enter task description"
                rows={4}
                className="resize-none border-2 focus:ring-2 focus:ring-blue-500 transition-all"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
              <div className="min-w-0 space-y-2">
                <Label
                  htmlFor="edit-assignTo"
                  className="text-sm font-semibold flex items-center gap-2"
                >
                  <User className="h-4 w-4 text-blue-600" />
                  Assign To
                </Label>
                <Select
                  value={editTaskForm.assignedTo || ""}
                  onValueChange={(value) =>
                    setEditTaskForm((prev) => ({ ...prev, assignedTo: value }))
                  }
                >
                  <SelectTrigger className="w-full min-w-0 h-11 border-2 bg-white dark:bg-gray-950 text-left [&>span]:flex-1 [&>span]:text-left [&>span]:truncate">
                    <SelectValue placeholder="Select assignee" />
                  </SelectTrigger>
                  <SelectContent className="border-2 shadow-xl">
                    {userId && user && canAssignToEdit.some(e => e.userId === userId) && (
                      <SelectItem value={userId} className="cursor-pointer">
                        {user.name} (Self)
                      </SelectItem>
                    )}
                    {canAssignToEdit
                      .filter((emp) => emp.userId !== userId)
                      .map((emp) => (
                        <SelectItem
                          key={emp.userId}
                          value={emp.userId}
                          className="cursor-pointer"
                        >
                          {emp.name}
                          {emp.department ? ` • ${emp.department}` : ""}
                          {emp.employeeId ? ` (${emp.employeeId})` : ""}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label
                  htmlFor="edit-startDate"
                  className="text-sm font-semibold flex items-center gap-2"
                >
                  <Calendar className="h-4 w-4 text-blue-600" />
                  Start Date
                </Label>
                <Input
                  id="edit-startDate"
                  type="date"
                  value={editTaskForm.startDate}
                  onChange={(e) =>
                    setEditTaskForm((prev) => ({
                      ...prev,
                      startDate: e.target.value,
                    }))
                  }
                  className="h-11 border-2 focus:ring-2 focus:ring-blue-500 transition-all"
                />
              </div>

              <div className="space-y-2">
                <Label
                  htmlFor="edit-deadline"
                  className="text-sm font-semibold flex items-center gap-2"
                >
                  <Calendar className="h-4 w-4 text-blue-600" />
                  Deadline <span className="text-red-500">*</span>
                </Label>
                <Input
                  id="edit-deadline"
                  type="date"
                  min={getTodayISTYMD()}
                  value={editTaskForm.deadline}
                  onChange={(e) =>
                    setEditTaskForm((prev) => ({
                      ...prev,
                      deadline: e.target.value,
                    }))
                  }
                  className="h-11 border-2 focus:ring-2 focus:ring-blue-500 transition-all"
                />
              </div>

              <div className="space-y-2">
                <Label
                  htmlFor="edit-priority"
                  className="text-sm font-semibold flex items-center gap-2"
                >
                  <AlertCircle className="h-4 w-4 text-blue-600" />
                  Priority
                </Label>
                <Select
                  value={editTaskForm.priority || "medium"}
                  onValueChange={(value: BaseTask["priority"]) =>
                    setEditTaskForm((prev) => ({ ...prev, priority: value }))
                  }
                >
                  <SelectTrigger className="h-11 border-2 bg-white dark:bg-gray-950 uppercase font-bold text-xs tracking-widest">
                    <SelectValue placeholder="Select Priority" />
                  </SelectTrigger>
                  <SelectContent className="border-2 shadow-xl">
                    <SelectItem value="low" className="text-blue-600 font-bold uppercase tracking-widest text-[10px]">Low</SelectItem>
                    <SelectItem value="medium" className="text-yellow-600 font-bold uppercase tracking-widest text-[10px]">Medium</SelectItem>
                    <SelectItem value="high" className="text-orange-600 font-bold uppercase tracking-widest text-[10px]">High</SelectItem>
                    <SelectItem value="urgent" className="text-red-600 font-bold uppercase tracking-widest text-[10px]">Urgent</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {canSeeAdminFilters && (
                <div className="min-w-0 space-y-2 sm:col-span-2">
                  <Label
                    htmlFor="edit-projectId"
                    className="text-sm font-semibold flex items-center gap-2"
                  >
                    <FileText className="h-4 w-4 text-blue-600" />
                    Project (Optional)
                  </Label>
                  <Select
                    value={editTaskForm.projectId || "none"}
                    onValueChange={(value) =>
                      setEditTaskForm((prev) => ({
                        ...prev,
                        projectId: value === "none" ? "" : value,
                      }))
                    }
                  >
                    <SelectTrigger className="w-full min-w-0 h-11 border-2 bg-white dark:bg-gray-950 text-left [&>span]:flex-1 [&>span]:text-left [&>span]:truncate">
                      <SelectValue placeholder="Select Project" />
                    </SelectTrigger>
                    <SelectContent className="border-2 shadow-xl" side="bottom">
                      <SelectItem value="none">None</SelectItem>
                      {projects.map((p: any) => (
                        <SelectItem key={p.project_id || p.id} value={(p.project_id || p.id)?.toString()}>
                          {p.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              <div className="min-w-0 sm:col-span-2 pt-1">
                <TaskImageUploadSection
                  inputId="edit-task-image-upload"
                  title="Task Attachments"
                  hintText="Supports JPG, JPEG, PNG, WEBP (max 15 files per request · 5 MB per file · applied on Save Changes)"
                  showUploadButton
                  disabled={isUpdatingTask}
                  images={editNewImages}
                  existingImages={editExistingAttachments}
                  isLoadingExisting={isLoadingEditAttachments}
                  pendingDeleteIds={editPendingDeleteIds}
                  downloadingImageId={downloadingAttachmentId}
                  uploadProgress={editUploadProgress}
                  errorMessage={editAttachmentError}
                  reloadAction={
                    !editAttachmentsLoadSucceeded && editAttachmentError && editingTask
                      ? {
                          label: "Reload",
                          isLoading: isLoadingEditAttachments,
                          onClick: () => void loadEditTaskAttachments(editingTask),
                        }
                      : null
                  }
                  onAddFiles={handleAddEditTaskNewImages}
                  onRemoveImage={handleRemoveEditTaskNewImage}
                  onPreviewImage={(img) => setPreviewTaskImage(toTaskAttachmentItem(img))}
                  onPreviewExisting={setPreviewTaskImage}
                  onDownloadExisting={handleDownloadTaskAttachment}
                  onRequestDeleteExisting={(img) => setConfirmDeleteEditAttachment(img)}
                  onUndoDeleteExisting={(imgId) =>
                    setEditPendingDeleteIds((prev) => prev.filter((id) => id !== imgId))
                  }
                />
              </div>
            </div>
          </div>

          <div className="dialog-footer flex-shrink-0 flex flex-col-reverse sm:flex-row sm:justify-end gap-3 px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-950/80">
            <Button
              variant="outline"
              disabled={isUpdatingTask}
              onClick={resetEditState}
              className="h-10 px-6 border-2 hover:shadow-md hover:border-slate-400 dark:hover:border-slate-600 transition-all"
            >
              Cancel
            </Button>
            <Button
              onClick={() => void handleUpdateTask(false)}
              disabled={isUpdatingTask}
              className="h-10 px-6 gap-2 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white shadow-md hover:shadow-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isUpdatingTask ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Saving Changes...
                </>
              ) : (
                "Save Changes"
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Reassign Task Dialog */}
      <Dialog
        open={isReassignDialogOpen}
        onOpenChange={(open) => {
          if (!open) {
            resetReassignState();
          } else {
            setIsReassignDialogOpen(true);
          }
        }}
      >
        <DialogContent className="w-[95vw] max-w-2xl max-h-[90vh] flex flex-col overflow-hidden p-0 gap-0 shadow-2xl">
          <DialogHeader className="flex-shrink-0 !pr-14 !bg-gradient-to-r from-green-50 to-emerald-50 dark:from-green-950 dark:to-emerald-950">
            <div className="flex items-center gap-3">
              <div className="h-12 w-12 rounded-xl bg-gradient-to-br from-green-500 to-emerald-600 flex items-center justify-center shadow-lg shrink-0">
                <RefreshCcw className="h-6 w-6 text-white" />
              </div>
              <div className="min-w-0">
                <DialogTitle className="text-2xl font-bold">
                  Reassign Task
                </DialogTitle>
                <DialogDescription className="mt-1">
                  Update task details and reassign ownership to another team member
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden !px-6 !py-5 space-y-5">
            <div className="space-y-4">
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="reassign-title" className="text-sm font-semibold">
                  Task Title <span className="text-red-500">*</span>
                </Label>
                <Input
                  id="reassign-title"
                  value={reassignForm.title}
                  onChange={(e) =>
                    setReassignForm((prev) => ({
                      ...prev,
                      title: e.target.value.replace(
                        /[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu,
                        "",
                      ),
                    }))
                  }
                  placeholder="Enter task title"
                  className="w-full h-11 bg-white dark:bg-gray-950 border-2 focus:border-green-500 dark:focus:border-green-400"
                />
              </div>

              <div className="min-w-0 space-y-1.5">
                <Label
                  htmlFor="reassign-description"
                  className="text-sm font-semibold"
                >
                  Description <span className="text-red-500">*</span>
                </Label>
                <Textarea
                  id="reassign-description"
                  value={reassignForm.description}
                  onChange={(e) =>
                    setReassignForm((prev) => ({
                      ...prev,
                      description: e.target.value.replace(
                        /[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu,
                        "",
                      ),
                    }))
                  }
                  placeholder="Describe the task requirements"
                  className="w-full min-h-[100px] bg-white dark:bg-gray-950 border-2 focus:border-green-500 dark:focus:border-green-400 resize-none"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
                <div className="min-w-0 space-y-1.5">
                  <Label
                    htmlFor="reassign-assignee"
                    className="text-sm font-semibold"
                  >
                    Assign To <span className="text-red-500">*</span>
                  </Label>
                  <Select
                    value={reassignForm.assignedTo}
                    onValueChange={(value) =>
                      setReassignForm((prev) => ({
                        ...prev,
                        assignedTo: value,
                      }))
                    }
                  >
                    <SelectTrigger
                      id="reassign-assignee"
                      className="w-full min-w-0 h-11 bg-white dark:bg-gray-950 border-2 focus:border-green-500 dark:focus:border-green-400 text-left [&>span]:flex-1 [&>span]:text-left [&>span]:truncate"
                    >
                      <SelectValue placeholder="Select assignee" />
                    </SelectTrigger>
                    <SelectContent>
                      {canAssignToReassign.map((employee) => (
                        <SelectItem
                          key={employee.userId}
                          value={employee.userId}
                        >
                          {employee.name} ({employee.role})
                          {employee.department && ` - ${employee.department}`}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="min-w-0 space-y-1.5">
                  <Label
                    htmlFor="reassign-priority"
                    className="text-sm font-semibold"
                  >
                    Priority
                  </Label>
                  <Select
                    value={reassignForm.priority}
                    onValueChange={(value: BaseTask["priority"]) =>
                      setReassignForm((prev) => ({ ...prev, priority: value }))
                    }
                  >
                    <SelectTrigger
                      id="reassign-priority"
                      className="w-full min-w-0 h-11 bg-white dark:bg-gray-950 border-2 focus:border-green-500 dark:focus:border-green-400 text-left [&>span]:flex-1 [&>span]:text-left [&>span]:truncate"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="low">Low</SelectItem>
                      <SelectItem value="medium">Medium</SelectItem>
                      <SelectItem value="high">High</SelectItem>
                      <SelectItem value="urgent">Urgent</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
                <div className="min-w-0 space-y-1.5">
                  <Label
                    htmlFor="reassign-startDate"
                    className="text-sm font-semibold"
                  >
                    Start Date
                  </Label>
                  <Input
                    id="reassign-startDate"
                    type="date"
                    value={reassignForm.startDate}
                    onChange={(e) =>
                      setReassignForm((prev) => ({
                        ...prev,
                        startDate: e.target.value,
                      }))
                    }
                    className="w-full h-11 bg-white dark:bg-gray-950 border-2 focus:border-green-500 dark:focus:border-green-400"
                  />
                </div>

                <div className="min-w-0 space-y-1.5">
                  <Label
                    htmlFor="reassign-deadline"
                    className="text-sm font-semibold"
                  >
                    Deadline
                  </Label>
                  <Input
                    id="reassign-deadline"
                    type="date"
                    value={reassignForm.deadline}
                    min={reassignForm.startDate || getTodayISTYMD()}
                    onChange={(e) =>
                      setReassignForm((prev) => ({
                        ...prev,
                        deadline: e.target.value,
                      }))
                    }
                    className="w-full h-11 bg-white dark:bg-gray-950 border-2 focus:border-green-500 dark:focus:border-green-400"
                  />
                </div>
              </div>

              {canSeeAdminFilters && (
                <div className="min-w-0 space-y-1.5">
                  <Label
                    htmlFor="reassign-projectId"
                    className="text-sm font-semibold flex items-center gap-2"
                  >
                    <FileText className="h-4 w-4 text-green-600" />
                    Project (Optional)
                  </Label>
                  <Select
                    value={reassignForm.projectId || "none"}
                    onValueChange={(value) =>
                      setReassignForm((prev) => ({
                        ...prev,
                        projectId: value === "none" ? "" : value,
                      }))
                    }
                  >
                    <SelectTrigger
                      id="reassign-projectId"
                      className="w-full min-w-0 h-11 bg-white dark:bg-gray-950 border-2 focus:border-green-500 dark:focus:border-green-400 text-left [&>span]:flex-1 [&>span]:text-left [&>span]:truncate"
                    >
                      <SelectValue placeholder="Select Project" />
                    </SelectTrigger>
                    <SelectContent className="border-2 shadow-xl" side="bottom">
                      <SelectItem value="none">None</SelectItem>
                      {projects.map((p: any) => (
                        <SelectItem key={p.project_id || p.id} value={(p.project_id || p.id)?.toString()}>
                          {p.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
          </div>

          <div className="dialog-footer flex-shrink-0 flex flex-col-reverse sm:flex-row sm:justify-end gap-3 px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-950/80">
            <Button
              variant="outline"
              onClick={resetReassignState}
              className="h-10 px-6 border-2 hover:shadow-md hover:border-slate-400 dark:hover:border-slate-600 transition-all"
            >
              Cancel
            </Button>
            <Button
              onClick={handleReassignTask}
              disabled={isReassigning}
              className="h-10 px-6 gap-2 bg-gradient-to-r from-green-600 to-emerald-600 hover:from-green-700 hover:to-emerald-700 text-white shadow-md hover:shadow-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isReassigning ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Reassigning...
                </>
              ) : (
                <>
                  <RefreshCcw className="h-4 w-4" />
                  Reassign Task
                </>
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Task Detail Dialog */}
      {
        selectedTask && (
          <Dialog
            open={Boolean(selectedTask)}
            onOpenChange={() => setSelectedTask(null)}
          >
            <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto overflow-x-hidden">
              <DialogHeader className="flex-shrink-0 pr-12">
                <DialogTitle className="text-xl sm:text-2xl font-bold flex items-start gap-2 min-w-0 pr-4">
                  <span className="text-[14px] font-black text-violet-600 bg-violet-100 dark:bg-violet-900/50 dark:text-violet-400 px-2 py-0.5 rounded shrink-0 mt-1">#{selectedTask.id}</span>
                  <span
                    className="min-w-0 flex-1 whitespace-pre-wrap break-words [overflow-wrap:anywhere] [word-break:break-word]"
                    style={{ overflowWrap: "anywhere", wordBreak: "break-word" }}
                  >
                    {selectedTask.title}
                  </span>
                </DialogTitle>
                <DialogDescription className="min-w-0 break-words [overflow-wrap:anywhere] [word-break:break-word] pr-4">
                  Detailed view of task assignments and progress
                </DialogDescription>
              </DialogHeader>

              <Tabs
                defaultValue="details"
                className="mt-4 flex-1 flex flex-col overflow-hidden min-w-0 w-full"
              >
                <TabsList className="grid grid-cols-3 gap-2 bg-muted/50 flex-shrink-0 w-full min-w-0">
                  <TabsTrigger value="details" className="min-w-0 truncate">Details</TabsTrigger>
                  <TabsTrigger value="activity" className="min-w-0 truncate">Activity</TabsTrigger>
                  <TabsTrigger value="comments" className="min-w-0 truncate">Comments</TabsTrigger>
                </TabsList>

                <TabsContent
                  value="details"
                  className="mt-4 overflow-y-auto overflow-x-hidden flex-1 min-w-0 w-full"
                >
                  <div className="space-y-4 min-w-0 w-full">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 min-w-0 w-full">
                      <div className="p-4 rounded-lg bg-gradient-to-r from-slate-50 to-gray-50 dark:from-slate-900 dark:to-gray-900 border-2 border-[#000000] min-w-0 overflow-hidden">
                        <h4 className="font-semibold mb-3 flex items-center gap-2">
                          <div className="h-8 w-8 rounded-lg bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center shrink-0">
                            <FileText className="h-4 w-4 text-white" />
                          </div>
                          Description
                        </h4>
                        <p
                          className="text-muted-foreground leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere] [word-break:break-word] min-w-0 max-w-full"
                          style={{ overflowWrap: "anywhere", wordBreak: "break-word" }}
                        >
                          {selectedTask.description}
                        </p>
                      </div>

                      <div className="p-4 rounded-lg border-2 border-[#000000] bg-white dark:bg-gray-950 hover:shadow-md transition-shadow min-w-0 overflow-hidden">
                        <h4 className="font-semibold mb-2 flex items-center gap-2 text-sm">
                          <UserCheck className="h-4 w-4 text-violet-600 shrink-0" />
                          Assigned By
                        </h4>
                        <p className="text-muted-foreground font-medium truncate">
                          {selectedTaskAssignerInfo?.name || "Unknown"}
                          {selectedTaskAssignerInfo?.roleLabel && (
                            <span className="block text-xs text-muted-foreground truncate">
                              {selectedTaskAssignerInfo.roleLabel}
                            </span>
                          )}
                        </p>
                      </div>

                      <div className="p-4 rounded-lg border-2 border-[#000000] bg-white dark:bg-gray-950 hover:shadow-md transition-shadow min-w-0 overflow-hidden">
                        <h4 className="font-semibold mb-2 flex items-center gap-2 text-sm">
                          <User className="h-4 w-4 text-violet-600 shrink-0" />
                          Assigned To
                        </h4>
                        <p className="text-muted-foreground font-medium truncate">
                          {selectedTaskAssigneeInfo?.name || "Unassigned"}
                          {selectedTaskAssigneeInfo?.roleLabel && (
                            <span className="block text-xs text-muted-foreground truncate">
                              {selectedTaskAssigneeInfo.roleLabel}
                            </span>
                          )}
                        </p>
                      </div>

                      <div className="p-4 rounded-lg border-2 border-[#000000] bg-white dark:bg-gray-950 hover:shadow-md transition-shadow min-w-0 overflow-hidden">
                        <h4 className="font-semibold mb-2 flex items-center gap-2 text-sm">
                          <AlertCircle className="h-4 w-4 text-violet-600 shrink-0" />
                          Priority
                        </h4>
                        <Badge
                          className={getPriorityColor(selectedTask.priority)}
                        >
                          {capitalizePriority(selectedTask.priority)}
                        </Badge>
                      </div>

                      <div className="p-4 rounded-lg border-2 border-[#000000] bg-white dark:bg-gray-950 hover:shadow-md transition-shadow min-w-0 overflow-hidden">
                        <h4 className="font-semibold mb-2 flex items-center gap-2 text-sm">
                          <Calendar className="h-4 w-4 text-violet-600 shrink-0" />
                          Start Date
                        </h4>
                        <p className="text-muted-foreground font-medium">
                          {selectedTask.startDate
                            ? formatCalendarYMD(selectedTask.startDate, "MMM dd, yyyy", "N/A")
                            : "N/A"}
                        </p>
                      </div>

                      <div className="p-4 rounded-lg border-2 border-[#000000] bg-white dark:bg-gray-950 hover:shadow-md transition-shadow min-w-0 overflow-hidden">
                        <h4 className="font-semibold mb-2 flex items-center gap-2 text-sm">
                          <Calendar className="h-4 w-4 text-violet-600 shrink-0" />
                          Deadline
                        </h4>
                        <div className="flex items-center gap-2 flex-wrap">
                          <p
                            className={`font-medium ${isTaskOverdue(selectedTask) ? "text-rose-600 font-bold" : "text-muted-foreground"}`}
                          >
                            {formatDisplayDate(selectedTask.deadline)}
                          </p>
                          {isTaskOverdue(selectedTask) && (
                            <Badge className="bg-rose-500 text-white text-[10px] px-1.5 h-5 border-0 font-bold uppercase tracking-wider">
                              Overdue
                            </Badge>
                          )}
                        </div>
                      </div>

                      <div className="p-4 rounded-lg border-2 border-[#000000] bg-white dark:bg-gray-950 hover:shadow-md transition-shadow min-w-0 overflow-hidden">
                        <h4 className="font-semibold mb-2 flex items-center gap-2 text-sm">
                          <Clock className="h-4 w-4 text-violet-600 shrink-0" />
                          Assigned Date
                        </h4>
                        <p className="text-muted-foreground font-medium">
                          {selectedTask.createdAt
                            ? formatCalendarYMD(selectedTask.createdAt, "MMM dd, yyyy", "N/A")
                            : "N/A"}
                        </p>
                      </div>

                      <div className="p-4 rounded-lg border-2 border-[#000000] bg-white dark:bg-gray-950 hover:shadow-md transition-shadow min-w-0 overflow-hidden">
                        <h4 className="font-semibold mb-2 flex items-center gap-2 text-sm">
                          <Clock className="h-4 w-4 text-violet-600 shrink-0" />
                          Status
                        </h4>
                        <div className="flex items-center gap-2">
                          <div
                            className={`h-3 w-3 rounded-full ${getStatusColor(selectedTask.status)} shadow-md shrink-0`}
                          />
                          <span className="capitalize font-medium">
                            {selectedTask.status.replace("-", " ")}
                          </span>
                        </div>
                      </div>

                      {selectedTask.projectId && (
                        <div className="p-4 rounded-lg border-2 border-[#000000] bg-white dark:bg-gray-950 hover:shadow-md transition-shadow min-w-0 overflow-hidden">
                          <h4 className="font-semibold mb-2 flex items-center gap-2 text-sm">
                            <FolderKanban className="h-4 w-4 text-violet-600 shrink-0" />
                            Project
                          </h4>
                          <Badge
                            variant="secondary"
                            className="font-medium bg-violet-50 text-violet-700 dark:bg-violet-900/30 dark:text-violet-400 border-violet-100"
                          >
                            {projects.find(p => (p.project_id || p.id) === selectedTask.projectId)?.name || "Project Task"}
                          </Badge>
                        </div>
                      )}
                    </div>

                    <TaskDetailsImagesSection
                      images={selectedTaskAttachments}
                      isLoading={isLoadingDedicatedAttachments}
                      isUploading={isUploadingTaskImages}
                      errorMessage={taskAttachmentsError}
                      retryNotice={
                        failedTaskAttachmentRetries[selectedTask.id]
                          ? {
                              message:
                                failedTaskAttachmentRetries[selectedTask.id].message,
                              isRetrying:
                                failedTaskAttachmentRetries[selectedTask.id].isRetrying,
                              onRetry: () =>
                                void handleRetryFailedTaskAttachment(selectedTask.id),
                            }
                          : null
                      }
                      canUpload={canUploadSelectedTaskImages}
                      deletingImageId={deletingAttachmentId}
                      downloadingImageId={downloadingAttachmentId}
                      onAddFiles={handleUploadSelectedTaskImages}
                      onPreviewImage={setPreviewTaskImage}
                      onDownloadImage={handleDownloadTaskAttachment}
                      onDeleteImage={handleDeleteTaskAttachment}
                    />

                    {selectedTask.tags && selectedTask.tags.length > 0 && (
                      <div className="p-4 rounded-lg bg-gradient-to-r from-violet-50 to-purple-50 dark:from-violet-950 dark:to-purple-950 border-2 border-[#000000] min-w-0 overflow-hidden">
                        <h4 className="font-semibold mb-3 flex items-center gap-2">
                          <div className="h-8 w-8 rounded-lg bg-gradient-to-br from-violet-500 to-purple-600 flex items-center justify-center shrink-0">
                            <Paperclip className="h-4 w-4 text-white" />
                          </div>
                          Tags
                        </h4>
                        <div className="flex flex-wrap gap-2">
                          {selectedTask.tags.map((tag) => (
                            <Badge
                              key={tag}
                              className="bg-white dark:bg-gray-900 border-violet-200 dark:border-violet-800 hover:bg-violet-50 dark:hover:bg-violet-950 transition-colors"
                            >
                              {tag}
                            </Badge>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </TabsContent>

                <TabsContent
                  value="activity"
                  className="mt-6 overflow-y-auto overflow-x-hidden flex-1 min-w-0 w-full"
                >
                  <div className="space-y-4">
                    {isFetchingHistory &&
                      selectedTask &&
                      isFetchingHistory === selectedTask.id ? (
                      <div className="flex justify-center py-8 text-muted-foreground">
                        <Loader2 className="h-5 w-5 animate-spin" />
                      </div>
                    ) : selectedTaskHistory.length === 0 ? (
                      <div className="text-center py-8">
                        <div className="h-16 w-16 rounded-full bg-gradient-to-br from-slate-100 to-gray-200 dark:from-slate-800 dark:to-gray-900 flex items-center justify-center mx-auto mb-3">
                          <Clock className="h-8 w-8 text-muted-foreground" />
                        </div>
                        <p className="text-sm text-muted-foreground">
                          No history entries yet
                        </p>
                      </div>
                    ) : (
                      selectedTaskHistory.map((entry) => {
                        const actor = employeesById.get(String(entry.user_id));
                        const actorName =
                          actor?.name ??
                          (entry.user_id ? `User #${entry.user_id}` : "Unknown");
                        const actorRole = actor?.role;
                        const actorInfo = getAssignedByInfo(
                          String(entry.user_id),
                          actorRole,
                        );
                        const entryTime = formatInstantInIST(
                          entry.created_at,
                          "MMM dd, yyyy HH:mm",
                          "—",
                          { assumeNaiveIST: true },
                        );
                        const details = entry.details || {};

                        const renderDetails = () => {
                          if (!details) return null;
                          if (entry.action === "passed") {
                            const fromId = details.from
                              ? String(details.from)
                              : "";
                            const toId = details.to ? String(details.to) : "";
                            const fromInfo = fromId
                              ? getAssignedToInfo(fromId)
                              : { name: "Unknown", roleLabel: undefined };
                            const toInfo = toId
                              ? getAssignedToInfo(toId)
                              : { name: "Unknown", roleLabel: undefined };
                            const toName =
                              typeof details.to_name === "string"
                                ? details.to_name
                                : null;
                            const note =
                              typeof details.note === "string" &&
                                details.note.trim().length > 0
                                ? details.note
                                : null;
                            return (
                              <div className="text-sm text-muted-foreground space-y-1">
                                <div>
                                  From:{" "}
                                  <span className="font-medium text-foreground">
                                    {fromInfo.name}
                                  </span>
                                  {fromInfo.roleLabel && (
                                    <span className="text-xs ml-1">
                                      ({fromInfo.roleLabel})
                                    </span>
                                  )}
                                </div>
                                <div>
                                  To:{" "}
                                  <span className="font-medium text-foreground">
                                    {toName || toInfo.name}
                                  </span>
                                  {toInfo.roleLabel && (
                                    <span className="text-xs ml-1">
                                      ({toInfo.roleLabel})
                                    </span>
                                  )}
                                </div>
                                {note && (
                                  <div
                                    className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] [word-break:break-word] min-w-0 max-w-full"
                                    style={{ overflowWrap: "anywhere", wordBreak: "break-word" }}
                                  >
                                    "{note}"
                                  </div>
                                )}
                              </div>
                            );
                          }

                          if (entry.action === "status_changed") {
                            const from =
                              typeof details.from === "string"
                                ? details.from
                                : "Unknown";
                            const to =
                              typeof details.to === "string"
                                ? details.to
                                : "Unknown";
                            return (
                              <div className="text-sm text-muted-foreground space-y-1">
                                <div>
                                  Status changed from{" "}
                                  <span className="font-medium text-foreground">
                                    {from}
                                  </span>{" "}
                                  to{" "}
                                  <span className="font-medium text-foreground">
                                    {to}
                                  </span>
                                </div>
                              </div>
                            );
                          }

                          if (entry.action === "updated") {
                            const changes = details.changes as
                              | Record<string, { from: unknown; to: unknown }>
                              | undefined;
                            if (!changes) return null;
                            return (
                              <div className="text-sm text-muted-foreground space-y-1">
                                {Object.entries(changes).map(
                                  ([field, change]) => (
                                    <div key={field}>
                                      <span className="font-medium text-foreground capitalize">
                                        {field.replace("_", " ")}:
                                      </span>{" "}
                                      {String(change.from)} → {String(change.to)}
                                    </div>
                                  ),
                                )}
                              </div>
                            );
                          }

                          if (entry.action === "created") {
                            const assignedToId = String(
                              details.assigned_to ?? "",
                            );
                            const assignedToInfo = assignedToId
                              ? getAssignedToInfo(assignedToId)
                              : { name: "Unassigned", roleLabel: undefined };
                            return (
                              <div className="text-sm text-muted-foreground">
                                Task assigned to{" "}
                                <span className="font-medium text-foreground">
                                  {assignedToInfo.name}
                                </span>
                                {assignedToInfo.roleLabel && (
                                  <span className="text-xs ml-1">
                                    ({assignedToInfo.roleLabel})
                                  </span>
                                )}
                              </div>
                            );
                          }

                          return null;
                        };

                        const actionLabelMap: Record<string, string> = {
                          created: "Task Created",
                          passed: "Task Passed",
                          status_changed: "Status Changed",
                          updated: "Task Updated",
                        };

                        const actionLabel =
                          actionLabelMap[entry.action] ?? entry.action;
                        const actionIcon = (() => {
                          switch (entry.action) {
                            case "created":
                              return (
                                <PlayCircle className="h-6 w-6 text-white" />
                              );
                            case "passed":
                              return <Share2 className="h-6 w-6 text-white" />;
                            case "status_changed":
                              return (
                                <RefreshCcw className="h-6 w-6 text-white" />
                              );
                            case "updated":
                              return <Pencil className="h-6 w-6 text-white" />;
                            default:
                              return <Clock className="h-6 w-6 text-white" />;
                          }
                        })();

                        const gradientClass = (() => {
                          switch (entry.action) {
                            case "created":
                              return "from-blue-500 to-indigo-600";
                            case "passed":
                              return "from-violet-500 to-purple-600";
                            case "status_changed":
                              return "from-amber-500 to-orange-600";
                            case "updated":
                              return "from-emerald-500 to-teal-600";
                            default:
                              return "from-slate-500 to-gray-600";
                          }
                        })();

                        return (
                          <div
                            key={entry.id}
                            className="flex items-start gap-4 p-4 rounded-lg border-2 border-[#000000] bg-white dark:bg-gray-950 hover:shadow-md transition-all"
                          >
                            <div
                              className={`h-12 w-12 rounded-xl bg-gradient-to-br ${gradientClass} flex items-center justify-center shadow-lg flex-shrink-0`}
                            >
                              {actionIcon}
                            </div>
                            <div className="flex-1 min-w-0 space-y-2">
                              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                                <p className="font-semibold text-lg">
                                  {actionLabel}
                                </p>
                                <div className="flex flex-col items-end min-w-0 shrink-0">
                                  <p className="text-sm text-muted-foreground flex items-center gap-2">
                                    <User className="h-3.5 w-3.5" />
                                    {actorInfo.name}
                                  </p>
                                  {actorInfo.roleLabel && (
                                    <p className="text-xs text-muted-foreground">
                                      {actorInfo.roleLabel}
                                    </p>
                                  )}
                                </div>
                              </div>
                              <p className="text-sm text-muted-foreground flex items-center gap-2">
                                <Clock className="h-3 w-3" />
                                {entryTime}
                              </p>
                              {renderDetails()}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </TabsContent>

                <TabsContent
                  value="comments"
                  className="mt-4 flex flex-col h-[calc(100vh-280px)] min-h-[500px] min-w-0 w-full overflow-hidden"
                >
                  {/* Comments Header */}
                  <div className="p-3 rounded-lg border-2 border-[#000000] bg-gradient-to-r from-violet-50 to-purple-50 dark:from-violet-950 dark:to-purple-950 flex-shrink-0 flex items-center justify-between gap-2">
                    <div>
                      <h3 className="font-semibold text-base flex items-center gap-2">
                        <MessageSquare className="h-4 w-4 text-violet-600" />
                        Task Discussion
                      </h3>
                      <p className="text-xs text-muted-foreground mt-1">
                        Chat with team members about this task
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={isLoadingComments}
                      onClick={() => {
                        if (selectedTask) {
                          void loadTaskComments(Number(selectedTask.id), {
                            scopeKey: getTaskCommentScopeKey(selectedTask),
                            forceRetry: true,
                          });
                        }
                      }}
                      className="h-7 px-2 text-xs gap-1 shrink-0"
                      title="Refresh comments"
                    >
                      <RefreshCcw className={`h-3.5 w-3.5 ${isLoadingComments ? "animate-spin" : ""}`} />
                      Refresh
                    </Button>
                  </div>

                  {/* Comments List with Scrolling - WhatsApp Style */}
                  <div
                    className="flex-1 overflow-y-auto overflow-x-hidden min-w-0 w-full space-y-3 p-4 bg-[#efeae2] dark:bg-slate-900 rounded-lg my-3"
                    style={{
                      scrollbarWidth: "thin",
                      scrollbarColor: "#a78bfa #e2e8f0",
                      backgroundImage:
                        "url(\"data:image/svg+xml,%3Csvg width='100' height='100' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M0 0h100v100H0z' fill='%23efeae2' fill-opacity='0.4'/%3E%3Cpath d='M50 0L0 50M100 0L50 50M100 50L50 100M50 50L0 100' stroke='%23d1ccc0' stroke-width='0.5' opacity='0.3'/%3E%3C/svg%3E\")",
                    }}
                  >
                    {isLoadingComments ? (
                      <div className="text-center py-12">
                        <Loader2 className="h-10 w-10 animate-spin mx-auto text-violet-600" />
                        <p className="text-base text-muted-foreground mt-3">
                          Loading comments...
                        </p>
                      </div>
                    ) : discussionComments.length === 0 ? (
                      <div className="text-center py-16">
                        <div className="h-20 w-20 rounded-full bg-gradient-to-br from-violet-100 to-purple-100 dark:from-violet-900 dark:to-purple-900 flex items-center justify-center mx-auto mb-4">
                          <MessageSquare className="h-10 w-10 text-violet-600 dark:text-violet-400" />
                        </div>
                        <p className="text-base text-muted-foreground font-medium">
                          No comments yet
                        </p>
                        <p className="text-sm text-muted-foreground mt-2">
                          Start the conversation!
                        </p>
                      </div>
                    ) : (
                      <>
                        {discussionComments.map((comment, index) => {
                          const isOwnComment = String(comment.user_id) === String(user?.id);
                          const isEditingThisComment = editingCommentId === comment.id;
                          const commentEdited = isCommentEdited(comment);
                          const commentUser = employeesById.get(
                            String(comment.user_id),
                          );
                          const userPhotoUrl = commentUser?.photo_url;
                          const userInitials =
                            comment.user_name
                              ?.split(" ")
                              .map((n) => n[0])
                              .join("")
                              .toUpperCase()
                              .slice(0, 2) || "?";

                          // Use WhatsApp-style time formatting
                          const formattedTime = getCommentTimeDisplay(
                            comment.created_at,
                          );
                          const dateSeparator = getDateSeparator(
                            comment.created_at,
                          );

                          // Check if we need to show date separator (different from previous comment's date)
                          const previousComment =
                            index > 0 ? discussionComments[index - 1] : null;
                          const previousDateSeparator = previousComment
                            ? getDateSeparator(previousComment.created_at)
                            : null;
                          const showDateSeparator =
                            dateSeparator &&
                            dateSeparator !== previousDateSeparator;

                          return (
                            <div key={comment.id} className="w-full min-w-0">
                              {/* Date Separator */}
                              {showDateSeparator && (
                                <div className="flex items-center gap-3 my-4">
                                  <div className="flex-1 h-px bg-slate-200 dark:bg-slate-700"></div>
                                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400 px-2 py-1 bg-slate-100 dark:bg-slate-800 rounded-full">
                                    {dateSeparator}
                                  </span>
                                  <div className="flex-1 h-px bg-slate-200 dark:bg-slate-700"></div>
                                </div>
                              )}

                              {/* Comment */}
                              <div
                                className={`flex gap-2 w-full min-w-0 ${isOwnComment ? "flex-row-reverse" : "flex-row"} animate-in slide-in-from-bottom-2`}
                              >
                                {/* Profile Photo */}
                                <div className="flex-shrink-0">
                                  {userPhotoUrl ? (
                                    <img
                                      src={userPhotoUrl}
                                      alt={comment.user_name}
                                      className="w-8 h-8 rounded-full object-cover border-2 border-white dark:border-slate-700 shadow-sm"
                                    />
                                  ) : (
                                    <div className="w-8 h-8 rounded-full bg-gradient-to-br from-violet-500 to-purple-600 flex items-center justify-center text-white text-xs font-bold shadow-sm border-2 border-white dark:border-slate-700">
                                      {userInitials}
                                    </div>
                                  )}
                                </div>

                                {/* Message Bubble */}
                                <div
                                  className={`max-w-[85%] sm:max-w-[75%] min-w-0 ${isOwnComment ? "items-end" : "items-start"} flex flex-col`}
                                >
                                  {/* Name & Role (only for others' messages) */}
                                  {!isOwnComment && (
                                    <div className="flex items-center gap-2 mb-1 px-2">
                                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                                        {comment.user_name}
                                      </span>
                                      <span className="text-xs px-1.5 py-0.5 rounded bg-violet-100 dark:bg-violet-900 text-violet-700 dark:text-violet-300 font-medium">
                                        {comment.user_role}
                                      </span>
                                    </div>
                                  )}

                                  {/* Message Content */}
                                  <div
                                    className={`group rounded-lg px-3 py-2 shadow-sm min-w-0 max-w-full break-words [overflow-wrap:anywhere] [word-break:break-word] ${isOwnComment
                                      ? "bg-gradient-to-r from-violet-500 to-purple-600 text-white rounded-tr-none"
                                      : "bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-tl-none"
                                      }`}
                                    style={{ overflowWrap: "anywhere", wordBreak: "break-word" }}
                                  >
                                    {/* Role badge for own messages (inside bubble) */}
                                    {isOwnComment && (
                                      <div className="flex items-center gap-1.5 mb-1">
                                        <span className="text-xs font-semibold text-white/90">
                                          You
                                        </span>
                                        <span className="text-xs px-1.5 py-0.5 rounded bg-white/20 text-white font-medium">
                                          {comment.user_role}
                                        </span>
                                      </div>
                                    )}

                                    {/* File Attachment */}
                                    {(comment.file_url || comment.file_name) && (
                                      <TaskCommentAttachment
                                        taskId={Number(selectedTask.id)}
                                        comment={comment}
                                        isOwnComment={isOwnComment}
                                        onPreviewImage={setPreviewTaskImage}
                                      />
                                    )}

                                    {/* Inline Comment Editor or Text Comment */}
                                    {isEditingThisComment ? (
                                      <div className="space-y-2 mt-1 min-w-0 max-w-full">
                                        <Textarea
                                          value={editingCommentText}
                                          onChange={(e) =>
                                            setEditingCommentText(
                                              e.target.value.replace(
                                                /[^\p{L}\p{N}\p{P}\p{Z}\p{M}\n]/gu,
                                                "",
                                              ),
                                            )
                                          }
                                          onPaste={(e) => {
                                            if (e.clipboardData?.files && e.clipboardData.files.length > 0) {
                                              e.preventDefault();
                                              handleSelectEditCommentFile(e.clipboardData.files[0]);
                                            }
                                          }}
                                          rows={2}
                                          placeholder="Edit your comment..."
                                          disabled={isSavingCommentEdit}
                                          className="w-full min-w-[200px] text-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-600 focus-visible:ring-violet-400"
                                        />
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                          <div className="flex items-center gap-1.5 min-w-0">
                                            <input
                                              ref={editCommentFileInputRef}
                                              type="file"
                                              className="hidden"
                                              accept={ALLOWED_TASK_IMAGE_ACCEPT}
                                              onChange={(e) => {
                                                const nextFile = e.target.files?.[0] || null;
                                                handleSelectEditCommentFile(nextFile);
                                                e.target.value = "";
                                              }}
                                            />
                                            <button
                                              type="button"
                                              disabled={isSavingCommentEdit}
                                              onClick={() => editCommentFileInputRef.current?.click()}
                                              className={`inline-flex items-center gap-1 text-xs px-2 py-1 rounded border transition-colors ${
                                                isOwnComment
                                                  ? "border-white/30 bg-white/10 hover:bg-white/20 text-white"
                                                  : "border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700"
                                              }`}
                                              title="Attach or replace image (JPG, JPEG, PNG, WEBP, max 5 MB)"
                                            >
                                              <Paperclip className="h-3 w-3 shrink-0" />
                                              <span>{editingCommentFile ? "Change Image" : "Replace Image"}</span>
                                            </button>
                                            {editingCommentFile && (
                                              <span
                                                className={`inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded max-w-[140px] ${
                                                  isOwnComment ? "bg-white/15 text-white" : "bg-slate-200 dark:bg-slate-700"
                                                }`}
                                              >
                                                <span className="truncate">{editingCommentFile.name}</span>
                                                <button
                                                  type="button"
                                                  onClick={() => setEditingCommentFile(null)}
                                                  className="shrink-0 hover:opacity-75"
                                                  title="Remove selected file"
                                                >
                                                  <X className="h-3 w-3" />
                                                </button>
                                              </span>
                                            )}
                                          </div>
                                          <div className="flex items-center gap-1.5 shrink-0">
                                            <button
                                              type="button"
                                              disabled={isSavingCommentEdit}
                                              onClick={handleCancelEditComment}
                                              className={`inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded transition-colors ${
                                                isOwnComment
                                                  ? "bg-white/15 hover:bg-white/25 text-white"
                                                  : "bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600"
                                              }`}
                                            >
                                              <X className="h-3 w-3" />
                                              Cancel
                                            </button>
                                            <button
                                              type="button"
                                              disabled={isSavingCommentEdit}
                                              onClick={() => handleSaveEditComment(comment)}
                                              className="inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded bg-emerald-500 hover:bg-emerald-600 text-white transition-colors disabled:opacity-60"
                                            >
                                              {isSavingCommentEdit ? (
                                                <Loader2 className="h-3 w-3 animate-spin" />
                                              ) : (
                                                <Check className="h-3 w-3" />
                                              )}
                                              {isSavingCommentEdit ? "Saving..." : "Save"}
                                            </button>
                                          </div>
                                        </div>
                                      </div>
                                    ) : (
                                      comment.comment && (
                                        <p
                                          className={`text-sm leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere] [word-break:break-word] min-w-0 max-w-full ${isOwnComment ? "text-white" : "text-slate-800 dark:text-slate-200"}`}
                                          style={{ overflowWrap: "anywhere", wordBreak: "break-word" }}
                                        >
                                          {comment.comment}
                                        </p>
                                      )
                                    )}
                                    <div className="flex items-center justify-end gap-2 mt-1">
                                      <span
                                        className={`text-xs shrink-0 ${isOwnComment ? "text-white/80" : "text-slate-500 dark:text-slate-400"}`}
                                      >
                                        {formattedTime}
                                        {commentEdited && (
                                          <span className="ml-1 italic opacity-80">(edited)</span>
                                        )}
                                      </span>
                                      {isOwnComment && !isEditingThisComment && (
                                        <div className="flex items-center gap-1 shrink-0">
                                          <button
                                            type="button"
                                            onClick={() => handleStartEditComment(comment)}
                                            className="opacity-0 group-hover:opacity-100 focus:opacity-100 hover:bg-white/20 rounded p-0.5 transition-all shrink-0"
                                            title="Edit comment"
                                          >
                                            <Pencil className="h-3 w-3" />
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              handleDeleteComment(comment.id)
                                            }
                                            className="opacity-0 group-hover:opacity-100 focus:opacity-100 hover:bg-white/20 rounded p-0.5 transition-all shrink-0"
                                            title="Delete comment"
                                          >
                                            <Trash2 className="h-3 w-3" />
                                          </button>
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                        <div ref={commentsEndRef} />
                      </>
                    )}
                  </div>

                  {/* WhatsApp-style Comment Input */}
                  <div
                    className="p-2 bg-slate-50 dark:bg-slate-900 flex-shrink-0 min-w-0 w-full rounded-b-lg"
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
                        addValidatedDiscussionFiles(e.dataTransfer.files);
                      }
                    }}
                  >
                    {/* Attached Files Preview */}
                    {attachedFiles.length > 0 && (
                      <div className="mb-2 flex flex-wrap gap-2 px-2 max-w-full min-w-0">
                        {attachedFiles.map((file, index) => (
                          <div
                            key={`${file.name}-${file.size}-${index}`}
                            className="flex items-center gap-1.5 bg-white dark:bg-slate-800 px-2 py-1 rounded-lg border text-xs shadow-sm max-w-full min-w-0"
                          >
                            <ImageIcon className="h-3.5 w-3.5 text-violet-600 shrink-0" />
                            <span className="font-medium truncate max-w-[120px]" title={file.name}>
                              {file.name}
                            </span>
                            <span className="text-[11px] text-slate-400 shrink-0">
                              {formatFileSize(file.size)}
                            </span>
                            <button
                              type="button"
                              onClick={() => removeAttachedFile(index)}
                              className="hover:bg-red-100 dark:hover:bg-red-900 rounded-full p-0.5 shrink-0"
                            >
                              <XCircle className="h-3 w-3 text-red-500" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* WhatsApp-style Input Row */}
                    <div className="flex items-center gap-2 min-w-0 w-full">
                      {/* File Upload Button */}
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="p-2 hover:bg-slate-200 dark:hover:bg-slate-800 rounded-full transition-colors shrink-0"
                        title="Attach images (JPG, JPEG, PNG, WEBP, max 5 MB)"
                      >
                        <Paperclip className="h-5 w-5 text-slate-600 dark:text-slate-400" />
                      </button>
                      <input
                        ref={fileInputRef}
                        type="file"
                        multiple
                        onChange={handleFileSelect}
                        className="hidden"
                        accept={ALLOWED_TASK_IMAGE_ACCEPT}
                      />

                      {/* Input Field */}
                      <div className="flex-1 min-w-0 bg-white dark:bg-slate-800 rounded-full px-4 py-2 border border-slate-300 dark:border-slate-700 focus-within:border-violet-500 transition-colors">
                        <input
                          type="text"
                          placeholder="Type a message"
                          value={newComment}
                          onChange={(e) =>
                            setNewComment(
                              e.target.value.replace(
                                /[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu,
                                "",
                              ),
                            )
                          }
                          onPaste={(e) => {
                            if (e.clipboardData?.files && e.clipboardData.files.length > 0) {
                              e.preventDefault();
                              addValidatedDiscussionFiles(e.clipboardData.files);
                            }
                          }}
                          onKeyPress={(e) => {
                            if (e.key === "Enter" && !e.shiftKey) {
                              e.preventDefault();
                              handlePostComment();
                            }
                          }}
                          className="w-full min-w-0 bg-transparent outline-none text-sm placeholder:text-slate-400 dark:placeholder:text-slate-500"
                        />
                      </div>

                      {/* Send Button */}
                      <button
                        onClick={handlePostComment}
                        disabled={
                          (!newComment.trim() && attachedFiles.length === 0) ||
                          isPostingComment
                        }
                        className="p-2.5 shrink-0 bg-gradient-to-r from-violet-600 to-purple-600 hover:from-violet-700 hover:to-purple-700 rounded-full transition-all disabled:opacity-50 disabled:cursor-not-allowed shadow-lg"
                        title="Send message"
                      >
                        {isPostingComment ? (
                          <Loader2 className="h-5 w-5 text-white animate-spin" />
                        ) : (
                          <Send className="h-5 w-5 text-white" />
                        )}
                      </button>
                    </div>
                  </div>
                </TabsContent>
              </Tabs>
            </DialogContent>
          </Dialog>
        )
      }

      {/* Export Dialog */}
      <Dialog open={isExportDialogOpen} onOpenChange={setIsExportDialogOpen}>
        <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto border-2 shadow-2xl p-0">
          <DialogHeader className="pb-3 border-b bg-gradient-to-r from-emerald-50 to-teal-50 dark:from-emerald-950 dark:to-teal-950 p-4 rounded-t-lg">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center shadow-lg">
                <Download className="h-5 w-5 text-white" />
              </div>
              <div>
                <DialogTitle className="text-xl font-bold">
                  Export Task Report
                </DialogTitle>
                <DialogDescription className="mt-0.5 text-xs">
                  Generate and download task reports
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          <div className="space-y-3 p-4">
            {/* Period Type */}
            <div className="space-y-2">
              <Label className="text-xs font-semibold flex items-center gap-2">
                <Calendar className="h-3.5 w-3.5 text-emerald-600" />
                Period Type
              </Label>
              <Select
                value={exportPeriodType}
                onValueChange={(value: any) => setExportPeriodType(value)}
              >
                <SelectTrigger className="h-8 border-2 bg-white dark:bg-gray-950 text-[11px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="border-2 shadow-xl">
                  <SelectItem value="all">All Time</SelectItem>
                  <SelectItem value="monthly">Monthly</SelectItem>
                  <SelectItem value="quarterly">Quarterly</SelectItem>
                  <SelectItem value="custom">Custom Range</SelectItem>
                </SelectContent>
              </Select>

              {/* Monthly sub-options */}
              {exportPeriodType === "monthly" && (
                <div className="grid grid-cols-2 gap-3 mt-2">
                  <div>
                    <Label className="text-[10px] font-medium">Month</Label>
                    <Select value={exportMonth} onValueChange={setExportMonth}>
                      <SelectTrigger className="h-8 border-2 mt-1 text-[11px]">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {[
                          "January",
                          "February",
                          "March",
                          "April",
                          "May",
                          "June",
                          "July",
                          "August",
                          "September",
                          "October",
                          "November",
                          "December",
                        ].map((m, i) => (
                          <SelectItem key={i + 1} value={String(i + 1)}>
                            {m}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label className="text-[10px] font-medium">Year</Label>
                    <Select value={exportYear} onValueChange={setExportYear}>
                      <SelectTrigger className="h-8 border-2 mt-1 text-[11px]">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {[2023, 2024, 2025, 2026].map((y) => (
                          <SelectItem key={y} value={String(y)}>
                            {y}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              )}

              {/* Quarterly sub-options */}
              {exportPeriodType === "quarterly" && (
                <div className="grid grid-cols-2 gap-3 mt-2">
                  <div>
                    <Label className="text-[10px] font-medium">Quarter</Label>
                    <Select
                      value={exportQuarter}
                      onValueChange={setExportQuarter}
                    >
                      <SelectTrigger className="h-9 border-2 mt-1 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="1">Q1 (Jan–Mar)</SelectItem>
                        <SelectItem value="2">Q2 (Apr–Jun)</SelectItem>
                        <SelectItem value="3">Q3 (Jul–Sep)</SelectItem>
                        <SelectItem value="4">Q4 (Oct–Dec)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label className="text-[10px] font-medium">Year</Label>
                    <Select value={exportYear} onValueChange={setExportYear}>
                      <SelectTrigger className="h-9 border-2 mt-1 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {[2023, 2024, 2025, 2026].map((y) => (
                          <SelectItem key={y} value={String(y)}>
                            {y}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              )}

              {/* Custom date range */}
              {exportPeriodType === "custom" && (
                <div className="grid grid-cols-2 gap-3 mt-2">
                  <div>
                    <Label
                      htmlFor="export-start-date"
                      className="text-[10px] font-medium"
                    >
                      Start Date
                    </Label>
                    <Input
                      id="export-start-date"
                      type="date"
                      value={exportStartDate}
                      onChange={(e) => setExportStartDate(e.target.value)}
                      className="h-9 border-2 mt-1 text-xs"
                    />
                  </div>
                  <div>
                    <Label
                      htmlFor="export-end-date"
                      className="text-[10px] font-medium"
                    >
                      End Date
                    </Label>
                    <Input
                      id="export-end-date"
                      type="date"
                      value={exportEndDate}
                      onChange={(e) => setExportEndDate(e.target.value)}
                      className="h-9 border-2 mt-1 text-xs"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Status Filter */}
            <div className="space-y-2">
              <Label className="text-xs font-semibold flex items-center gap-2">
                <Filter className="h-3.5 w-3.5 text-emerald-600" />
                Status Filter
              </Label>
              <Select
                value={exportStatusFilter}
                onValueChange={setExportStatusFilter}
              >
                <SelectTrigger className="h-9 border-2 bg-white dark:bg-gray-950 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="border-2 shadow-xl">
                  <SelectItem value="all">All Statuses</SelectItem>
                  <SelectItem value="Pending">Pending</SelectItem>
                  <SelectItem value="In Progress">In Progress</SelectItem>
                  <SelectItem value="Overdue">Overdue</SelectItem>
                  <SelectItem value="Completed">Completed</SelectItem>
                  <SelectItem value="Cancelled">Cancelled</SelectItem>
                </SelectContent>
              </Select>
            </div>



            {/* Export Summary */}
            <div className="p-3 rounded-lg bg-gradient-to-r from-emerald-50 to-teal-50 dark:from-emerald-950 dark:to-teal-950 border-2 border-[#000000]">
              <h4 className="text-xs font-bold mb-2">Summary</h4>
              <div className="text-[10px] text-muted-foreground space-y-1">
                <p>
                  • Format: <span className="font-bold text-foreground">PDF</span>
                </p>
                <p>
                  • Period:{" "}
                  <span className="font-bold text-foreground">
                    {exportPeriodType === "all"
                      ? "All Time"
                      : exportPeriodType === "monthly"
                        ? `Month ${exportMonth}, ${exportYear}`
                        : exportPeriodType === "quarterly"
                          ? `Q${exportQuarter} ${exportYear}`
                          : `${exportStartDate || "—"} → ${exportEndDate || "—"}`}
                  </span>
                </p>
                <p>
                  • Status:{" "}
                  <span className="font-bold text-foreground">
                    {exportStatusFilter === "all"
                      ? "All Statuses"
                      : exportStatusFilter}
                  </span>
                </p>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex justify-end gap-3 pt-3 border-t">
              <Button
                variant="outline"
                onClick={() => setIsExportDialogOpen(false)}
                className="h-9 px-4 border-2 text-[11px] font-bold hover:shadow-lg transition-all"
              >
                Cancel
              </Button>
              <Button
                onClick={handleExport}
                disabled={isExporting}
                className="h-9 px-4 gap-2 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 shadow-lg text-[11px] font-bold transition-all disabled:opacity-50"
              >
                {isExporting ? (
                  <>
                    <Loader2 className="h-3 w-3 animate-spin" />
                    Exporting
                  </>
                ) : (
                  <>
                    <Download className="h-3 w-3" />
                    Export PDF
                  </>
                )}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {isAdminUser && (
        <ExportTaskReportModal
          open={isTaskReportExportOpen}
          onOpenChange={setIsTaskReportExportOpen}
          isAdmin={isAdminUser}
          employees={exportEmployeeOptions}
          projects={exportProjectOptions}
          isEmployeesLoading={isEmployeesLoading}
          isProjectsLoading={isProjectsLoading}
          employeeLoadError={employeeLoadError}
          projectLoadError={projectLoadError}
          companyContextKey={taskReportCompanyContextKey}
        />
      )}

      {/* Pass History Dialog */}
      <Dialog
        open={isPassHistoryDialogOpen}
        onOpenChange={(open) => {
          // Only allow closing via the Close button, not the X button
          if (!open) {
            setIsPassHistoryDialogOpen(false);
          }
        }}
      >
        <DialogContent className="max-w-3xl h-[85vh] flex flex-col border-2 shadow-2xl [&>button]:hidden p-0 overflow-hidden">
          <DialogHeader className="pb-4 border-b bg-gradient-to-r from-violet-50 to-purple-50 dark:from-violet-950 dark:to-purple-950 p-6 rounded-t-lg">
            <div className="flex items-center gap-3">
              <div className="h-12 w-12 rounded-xl bg-gradient-to-br from-violet-500 to-purple-600 flex items-center justify-center shadow-lg">
                <Share2 className="h-6 w-6 text-white" />
              </div>
              <div>
                <DialogTitle className="text-2xl font-bold">
                  Pass History
                </DialogTitle>
                <DialogDescription className="mt-1">
                  Complete history of task reassignments
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto p-6 scrollbar-thin">
            {passHistoryTask &&
              (() => {
                const passEntries = getPassHistoryEntries(passHistoryTask.id);

                if (passEntries.length === 0) {
                  return (
                    <div className="text-center py-12">
                      <div className="h-20 w-20 rounded-full bg-gradient-to-br from-slate-100 to-gray-200 dark:from-slate-800 dark:to-gray-900 flex items-center justify-center mx-auto mb-4">
                        <Share2 className="h-10 w-10 text-muted-foreground" />
                      </div>
                      <p className="text-muted-foreground text-lg">
                        No pass history available
                      </p>
                      <p className="text-sm text-muted-foreground mt-2">
                        This task has not been passed yet
                      </p>
                    </div>
                  );
                }

                return (
                  <div className="space-y-4">
                    {passEntries.map((entry, index) => {
                      const details = entry.details as
                        | Record<string, unknown>
                        | undefined;
                      const fromId = details?.from ? String(details.from) : "";
                      const toId = details?.to ? String(details.to) : "";
                      const fromInfo = fromId
                        ? getAssignedToInfo(fromId)
                        : { name: "Unknown", roleLabel: undefined };
                      const toInfo = toId
                        ? getAssignedToInfo(toId)
                        : { name: "Unknown", roleLabel: undefined };

                      // Prioritize names from backend details if available
                      const fromName =
                        typeof details?.from_name === "string"
                          ? details.from_name
                          : fromInfo.name;

                      const toName =
                        typeof details?.to_name === "string"
                          ? details.to_name
                          : toInfo.name;

                      const actorNameFromBackend =
                        typeof details?.actor_name === "string"
                          ? details.actor_name
                          : typeof details?.user_name === "string"
                            ? details.user_name
                            : null;
                      const note =
                        typeof details?.note === "string" &&
                          details.note.trim().length > 0
                          ? details.note
                          : null;
                      const actor = employeesById.get(String(entry.user_id));
                      const actorRole = actor?.role;
                      const actorInfo = getAssignedByInfo(
                        String(entry.user_id),
                        actorRole,
                      );

                      const displayActorName = actorNameFromBackend || actorInfo.name;

                      const timestamp = formatInstantInIST(
                        entry.created_at,
                        "MMM dd, yyyy HH:mm",
                        "—",
                        { assumeNaiveIST: true },
                      );

                      return (
                        <div
                          key={entry.id}
                          className="p-4 rounded-lg border-2 border-[#000000] bg-gradient-to-r from-violet-50 to-purple-50 dark:from-violet-950/40 dark:to-purple-950/40 hover:shadow-md transition-shadow"
                        >
                          <div className="flex items-start justify-between gap-4 mb-3">
                            <div className="flex items-center gap-2">
                              <div className="h-8 w-8 rounded-full bg-gradient-to-br from-violet-500 to-purple-600 flex items-center justify-center text-white font-bold text-sm shadow-md">
                                {index + 1}
                              </div>
                              <div>
                                <div className="font-semibold text-foreground">
                                  Pass #{index + 1}
                                </div>
                                <div className="text-xs text-muted-foreground">
                                  by {displayActorName}
                                  {actorInfo.roleLabel && (
                                    <span className="ml-1">
                                      ({actorInfo.roleLabel})
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                            <div className="text-xs text-muted-foreground flex items-center gap-1">
                              <Clock className="h-3 w-3" />
                              {timestamp}
                            </div>
                          </div>

                          <div className="flex items-center gap-3 mb-2">
                            <div className="flex-1 p-3 rounded-md bg-white dark:bg-gray-900 border-2 border-[#000000]">
                              <div className="text-xs text-muted-foreground mb-1">
                                From
                              </div>
                              <div className="font-medium text-sm">
                                {fromName}
                              </div>
                              {fromInfo.roleLabel && (
                                <div className="text-xs text-muted-foreground mt-0.5">
                                  {fromInfo.roleLabel}
                                </div>
                              )}
                            </div>
                            <div className="flex-shrink-0">
                              <ChevronRight className="h-5 w-5 text-violet-600" />
                            </div>
                            <div className="flex-1 p-3 rounded-md bg-white dark:bg-gray-900 border-2 border-[#000000]">
                              <div className="text-xs text-muted-foreground mb-1">
                                To
                              </div>
                              <div className="font-medium text-sm">
                                {toName}
                              </div>
                              {toInfo.roleLabel && (
                                <div className="text-xs text-muted-foreground mt-0.5">
                                  {toInfo.roleLabel}
                                </div>
                              )}
                            </div>
                          </div>

                          {note && (
                            <div className="mt-3 p-3 rounded-md bg-white dark:bg-gray-900 border-2 border-[#000000]">
                              <div className="text-xs text-muted-foreground mb-1 flex items-center gap-1">
                                <MessageSquare className="h-3 w-3" />
                                Note
                              </div>
                              <div className="text-sm text-foreground whitespace-pre-wrap break-words">
                                "{note}"
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
          </div>

          <div className="flex-shrink-0 flex justify-end gap-3 p-6 border-t bg-slate-50 dark:bg-slate-950/50">
            <Button
              variant="outline"
              onClick={() => setIsPassHistoryDialogOpen(false)}
              className="h-11 px-6 border-2 hover:shadow-lg hover:border-slate-400 dark:hover:border-slate-600 transition-all bg-white dark:bg-slate-900"
            >
              Close
            </Button>
          </div>
        </DialogContent>
      </Dialog>



      <Dialog
        open={Boolean(confirmDeleteEditAttachment)}
        onOpenChange={(open) => {
          if (!open) setConfirmDeleteEditAttachment(null);
        }}
      >
        <DialogContent className="w-[95vw] max-w-md overflow-hidden p-0 gap-0">
          <DialogHeader className="!pr-12">
            <DialogTitle className="flex items-center gap-2 text-base">
              <Trash2 className="h-5 w-5 text-red-600 shrink-0" />
              Mark Image for Deletion?
            </DialogTitle>
            <DialogDescription>
              &ldquo;{confirmDeleteEditAttachment?.name}&rdquo; will be deleted from this task when you click Save Changes. You can undo this change before saving.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="dialog-footer">
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirmDeleteEditAttachment(null)}
            >
              Keep Image
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                if (confirmDeleteEditAttachment) {
                  const targetId = confirmDeleteEditAttachment.id;
                  setEditPendingDeleteIds((prev) =>
                    prev.includes(targetId) ? prev : [...prev, targetId],
                  );
                }
                setConfirmDeleteEditAttachment(null);
              }}
            >
              Mark for Deletion
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={confirmRemoveAllEditAttachmentsOpen}
        onOpenChange={setConfirmRemoveAllEditAttachmentsOpen}
      >
        <DialogContent className="w-[95vw] max-w-md overflow-hidden p-0 gap-0">
          <DialogHeader className="!pr-12">
            <DialogTitle className="flex items-center gap-2 text-base">
              <Trash2 className="h-5 w-5 text-red-600 shrink-0" />
              Remove All Existing Attachments?
            </DialogTitle>
            <DialogDescription>
              You have marked all {editOriginalDedicatedIds.length} existing attachment(s) for removal. Saving changes will permanently remove them from this task.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="dialog-footer">
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirmRemoveAllEditAttachmentsOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                setConfirmRemoveAllEditAttachmentsOpen(false);
                void handleUpdateTask(true);
              }}
            >
              Confirm Remove All
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <TaskImagePreviewDialog
        image={previewTaskImage}
        isDownloading={Boolean(
          previewTaskImage && downloadingAttachmentId === previewTaskImage.id,
        )}
        onDownload={handleDownloadTaskAttachment}
        onClose={() => setPreviewTaskImage(null)}
      />
    </div >
  );
};

export default TaskManagement;
