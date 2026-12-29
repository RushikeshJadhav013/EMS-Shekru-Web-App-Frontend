import React, { useState, useEffect, useMemo, useCallback } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import SummaryCard from "@/components/ui/SummaryCard";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { toast } from "@/hooks/use-toast";
import {
  Plus,
  Edit,
  Trash2,
  Search,
  Eye,
  Loader2,
  FolderKanban,
  Users,
  User,
  CheckCircle2,
  Clock,
  XCircle,
  UserPlus,
  UserMinus,
  ClipboardList,
  ChevronDown,
  ChevronUp,
  CalendarDays,
  LayoutGrid,
  ListIcon,
  AlertCircle,
  Briefcase,
  X,
  ArchiveIcon,
  Video,
  RefreshCcw,
  ArrowRight,
  BellRing,
} from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { apiService, API_BASE_URL } from "@/lib/api";
import {
  formatCalendarYMD,
  formatInstantInIST,
} from "@/utils/istCalendar";
import { useISTTodayYMD } from "@/hooks/useServerTime";
import {
  extractTaskBackendOverdue,
  resolveEffectiveTaskStatus,
  resolveTaskOverdue,
} from "@/utils/taskOverdue";
import {
  normalizeMeetingListResponse,
  normalizeMeetingReminderMinutes,
  normalizeMeetingReminderSentAt,
} from "@/utils/meetingReminders";
import { formatReminderDurationLabel } from "@/utils/meetingReminderUI";

const TASK_STATUSES = [
  "Pending",
  "In Progress",
  "Overdue",
  "Completed",
  "Cancelled",
  "todo",
] as const;
type TaskStatus = (typeof TASK_STATUSES)[number];

const PRIORITY_OPTIONS = ["Low", "Medium", "High", "Urgent"] as const;
type Priority = (typeof PRIORITY_OPTIONS)[number];

const ROLE_ORDER = ["admin", "hr", "manager", "team_lead", "employee"] as const;
type UserRole = (typeof ROLE_ORDER)[number];

// Form-only type: supports multiple assignees per task row
interface TaskFormRow {
  task_name: string;
  description: string;
  assigned_to_ids: number[];
  start_date: string;
  due_date: string;
  status: TaskStatus;
  priority: Priority;
}

const emptyTask = (): TaskFormRow => ({
  task_name: "",
  description: "",
  assigned_to_ids: [],
  start_date: "",
  due_date: "",
  status: "Pending",
  priority: "Medium",
});

interface Employee {
  user_id: number;
  name: string;
  email?: string;
  role?: string;
  department?: string;
  designation?: string;
}

// ─────────────────────────────────────────
// Task form component — Multi-assignee
// ─────────────────────────────────────────
interface TaskFormError {
  task_name?: string;
  start_date?: string;
  due_date?: string;
  assigned_to_ids?: string;
}

interface CreateFormErrors {
  name?: string;
  start_date?: string;
  end_date?: string;
  tasks?: Record<number, TaskFormError>;
}

interface TaskFormSectionProps {
  taskList: TaskFormRow[];
  assignableEmployees: Employee[];
  updateTaskRow: (index: number, field: keyof TaskFormRow, value: any) => void;
  toggleTaskAssignee: (index: number, userId: number) => void;
  removeTaskRow: (index: number) => void;
  addTaskRow: () => void;
  taskErrors?: Record<number, TaskFormError>;
}

const TaskFormSection = ({
  taskList,
  assignableEmployees,
  updateTaskRow,
  toggleTaskAssignee,
  removeTaskRow,
  addTaskRow,
  taskErrors,
}: TaskFormSectionProps) => {
  return (
    <div className="space-y-4">
      <div className="space-y-3.5">
        {taskList.map((task, index) => {
          const rowError = taskErrors?.[index];
          return (
          <div
            key={index}
            className="p-4 bg-slate-50/70 dark:bg-slate-900/60 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3.5 shadow-sm transition-all hover:border-slate-300 dark:hover:border-slate-700"
          >
            {/* Task Card Header */}
            <div className="flex items-center justify-between pb-2 border-b border-slate-200/60 dark:border-slate-800/60">
              <div className="flex items-center gap-2">
                <span className="flex h-5 w-5 rounded-full bg-violet-100 dark:bg-violet-900/50 text-violet-600 dark:text-violet-400 text-xs items-center justify-center font-bold">
                  {index + 1}
                </span>
                <span className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wide">
                  Task #{index + 1}
                </span>
              </div>
              {taskList.length > 1 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg flex items-center gap-1"
                  onClick={() => removeTaskRow(index)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Remove</span>
                </Button>
              )}
            </div>

            {/* Main Form Fields */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 min-w-0">
              {/* Task Name */}
              <div className="sm:col-span-8 space-y-1.5 min-w-0">
                <Label htmlFor={`task-name-${index}`} className="text-xs font-semibold text-slate-700 dark:text-slate-300 inline-flex items-center gap-1">
                  Task Name <span className="text-red-500 font-bold">*</span>
                </Label>
                <Input
                  id={`task-name-${index}`}
                  placeholder="e.g. Design Landing Page UI"
                  value={task.task_name}
                  onChange={(e) =>
                    updateTaskRow(index, "task_name", e.target.value)
                  }
                  aria-invalid={Boolean(rowError?.task_name)}
                  className={`w-full h-10 text-sm bg-white dark:bg-slate-950 rounded-lg ${
                    rowError?.task_name
                      ? "border-red-500 ring-1 ring-red-500 focus-visible:ring-red-500 bg-red-50/30 dark:bg-red-950/20"
                      : "border-slate-200 dark:border-slate-800 focus-visible:ring-violet-500"
                  }`}
                />
                {rowError?.task_name && (
                  <p className="text-xs font-medium text-red-600 dark:text-red-400">
                    {rowError.task_name}
                  </p>
                )}
              </div>

              {/* Priority */}
              <div className="sm:col-span-4 space-y-1.5 min-w-0">
                <Label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Priority
                </Label>
                <Select
                  value={task.priority}
                  onValueChange={(v) => updateTaskRow(index, "priority", v)}
                >
                  <SelectTrigger className="w-full h-10 text-sm bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 rounded-lg focus-visible:ring-violet-500">
                    <SelectValue placeholder="Priority" />
                  </SelectTrigger>
                  <SelectContent>
                    {PRIORITY_OPTIONS.map((opt) => (
                      <SelectItem key={opt} value={opt}>
                        {opt}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Start Date */}
              <div className="sm:col-span-6 space-y-1.5 min-w-0">
                <Label htmlFor={`task-start-${index}`} className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <CalendarDays className="h-3.5 w-3.5 shrink-0 text-violet-500" />
                  <span>Start Date</span>
                  <span className="text-red-500 font-bold">*</span>
                </Label>
                <Input
                  id={`task-start-${index}`}
                  type="date"
                  value={task.start_date || ""}
                  onChange={(e) =>
                    updateTaskRow(index, "start_date", e.target.value)
                  }
                  aria-invalid={Boolean(rowError?.start_date)}
                  className={`w-full h-10 text-sm bg-white dark:bg-slate-950 rounded-lg ${
                    rowError?.start_date
                      ? "border-red-500 ring-1 ring-red-500 focus-visible:ring-red-500 bg-red-50/30 dark:bg-red-950/20"
                      : "border-slate-200 dark:border-slate-800 focus-visible:ring-violet-500"
                  }`}
                />
                {rowError?.start_date && (
                  <p className="text-xs font-medium text-red-600 dark:text-red-400">
                    {rowError.start_date}
                  </p>
                )}
              </div>

              {/* Due Date */}
              <div className="sm:col-span-6 space-y-1.5 min-w-0">
                <Label htmlFor={`task-due-${index}`} className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <CalendarDays className="h-3.5 w-3.5 shrink-0 text-violet-500" />
                  <span>Due Date</span>
                  <span className="text-red-500 font-bold">*</span>
                </Label>
                <Input
                  id={`task-due-${index}`}
                  type="date"
                  value={task.due_date || ""}
                  onChange={(e) =>
                    updateTaskRow(index, "due_date", e.target.value)
                  }
                  aria-invalid={Boolean(rowError?.due_date)}
                  className={`w-full h-10 text-sm bg-white dark:bg-slate-950 rounded-lg ${
                    rowError?.due_date
                      ? "border-red-500 ring-1 ring-red-500 focus-visible:ring-red-500 bg-red-50/30 dark:bg-red-950/20"
                      : "border-slate-200 dark:border-slate-800 focus-visible:ring-violet-500"
                  }`}
                />
                {rowError?.due_date && (
                  <p className="text-xs font-medium text-red-600 dark:text-red-400">
                    {rowError.due_date}
                  </p>
                )}
              </div>

              {/* Description */}
              <div className="sm:col-span-12 space-y-1.5 min-w-0">
                <Label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Description <span className="text-slate-400 font-normal">(optional)</span>
                </Label>
                <Input
                  placeholder="Brief description of task requirements and deliverables..."
                  value={task.description || ""}
                  onChange={(e) =>
                    updateTaskRow(index, "description", e.target.value)
                  }
                  className="w-full h-10 text-sm bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 rounded-lg focus-visible:ring-violet-500"
                />
              </div>

              {/* Assign to Employees */}
              <div className="sm:col-span-12 space-y-1.5 min-w-0">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <Label className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                    <Users className="h-3.5 w-3.5 shrink-0 text-violet-500" /> Assign To Team Member(s) <span className="text-red-500 font-bold">*</span>
                  </Label>
                  {task.assigned_to_ids.length > 0 && (
                    <Badge className="text-[11px] bg-violet-100 dark:bg-violet-900/50 text-violet-700 dark:text-violet-300 border-0 px-2 py-0.5 font-medium">
                      {task.assigned_to_ids.length} selected
                    </Badge>
                  )}
                </div>

                <div
                  id={`task-assignees-${index}`}
                  tabIndex={-1}
                  className={`max-h-36 overflow-y-auto border rounded-xl divide-y divide-slate-100 dark:divide-slate-800/60 bg-white dark:bg-slate-950 shadow-inner focus:outline-none ${
                    rowError?.assigned_to_ids
                      ? "border-red-500 ring-1 ring-red-500"
                      : "border-slate-200 dark:border-slate-800"
                  }`}
                >
                  {assignableEmployees.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-5 text-slate-400 gap-1">
                      <User className="h-5 w-5 opacity-20" />
                      <p className="text-xs">No team members available. Add team members in Step 2.</p>
                    </div>
                  ) : (
                    assignableEmployees.map((emp) => {
                      const isChecked = task.assigned_to_ids.includes(emp.user_id);
                      return (
                        <label
                          key={emp.user_id}
                          className={`flex items-center gap-2.5 px-3 py-2 cursor-pointer transition-colors ${isChecked
                            ? "bg-violet-50/60 dark:bg-violet-950/30"
                            : "hover:bg-slate-50 dark:hover:bg-slate-900"
                            }`}
                        >
                          <Checkbox
                            checked={isChecked}
                            onCheckedChange={() =>
                              toggleTaskAssignee(index, emp.user_id)
                            }
                            className="h-4 w-4 data-[state=checked]:bg-violet-600 data-[state=checked]:border-violet-600 rounded"
                          />
                          <div className="h-6 w-6 rounded-full bg-gradient-to-br from-violet-500 to-indigo-600 flex items-center justify-center text-[10px] font-bold text-white flex-shrink-0 shadow-sm">
                            {emp.name?.[0]?.toUpperCase()}
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                              {emp.name}
                            </p>
                            {(emp.role || emp.department) && (
                              <p className="text-[10px] text-slate-400 capitalize truncate">
                                {[emp.role, emp.department].filter(Boolean).join(" · ")}
                              </p>
                            )}
                          </div>
                        </label>
                      );
                    })
                  )}
                </div>
                {rowError?.assigned_to_ids && (
                  <p className="text-xs font-medium text-red-600 dark:text-red-400">
                    {rowError.assigned_to_ids}
                  </p>
                )}
              </div>
            </div>
          </div>
          );
        })}
      </div>

      <Button
        type="button"
        variant="outline"
        onClick={addTaskRow}
        className="w-full py-5 border-2 border-dashed border-violet-200 dark:border-violet-900/50 text-violet-600 dark:text-violet-400 hover:bg-violet-50 dark:hover:bg-violet-950/30 hover:border-violet-400 transition-all rounded-xl font-medium flex items-center justify-center gap-2"
      >
        <Plus className="h-4 w-4" /> Add Another Task Row
      </Button>
    </div>
  );
};

// ─────────────────────────────────────────
// Interfaces
// ─────────────────────────────────────────
interface ProjectMember {
  user_id: number;
  name: string;
  email?: string;
  role?: string;
  designation?: string;
}

interface ProjectTask {
  task_id?: number;
  id?: number;
  task_name: string;
  description?: string;
  assigned_to?: number;
  user_id?: number | string;
  assigned_to_name?: string;
  start_date?: string;
  due_date?: string;
  assigned_by?: number | string;
  assigned_by_name?: string;
  priority?: "Low" | "Medium" | "High" | "Urgent";
  rawStatus?: string;
  isOverdue?: boolean | null;
  is_overdue?: boolean | null;
  status:
  | "Pending"
  | "In Progress"
  | "Overdue"
  | "Completed"
  | "Cancelled"
  | "todo";
}

interface ProjectMeeting {
  meeting_id: number;
  title: string;
  description?: string;
  start_time: string;
  end_time: string;
  meeting_url: string;
  reminder_minutes?: number | null;
  reminder_sent_at?: string | null;
  reminderMinutes?: number | null;
  reminderSentAt?: string | null;
}

interface Project {
  project_id: number;
  name: string;
  description?: string;
  start_date?: string;
  end_date?: string;
  status?: string;
  is_active?: boolean;
  pic_name?: string;
  person_in_charge_name?: string;
  pic_id?: number | string;
  person_in_charge_id?: number | string;
  member_count?: number;
  task_count?: number;
  members?: ProjectMember[];
  tasks?: ProjectTask[];
  meetings?: ProjectMeeting[];
}

const normalizeStatus = (s?: string): string => {
  if (!s) return "Pending";
  const low = s.toLowerCase();

  if (low === "pending" || low === "todo" || low === "planned" || low === "on-hold")
    return "Pending";

  if (
    low === "inprogress" ||
    low === "in-progress" ||
    low === "in_progress" ||
    low === "active" ||
    low === "in progress"
  )
    return "In Progress";

  if (low === "completed" || low === "complete" || low === "achieved")
    return "Completed";

  if (low === "cancelled") return "Cancelled";
  if (low === "overdue") return "Overdue";
  if (low === "archived") return "Archived";
  return low;
};

// ─────────────────────────────────────────
// Status helpers
// ─────────────────────────────────────────
function TaskStatusBadge({ status }: { status: string }) {
  const norm = normalizeStatus(status);

  if (norm === "Pending")
    return (
      <Badge className="bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-400 border-0 gap-1 text-[11px]">
        <Clock className="h-3 w-3" />
        Pending
      </Badge>
    );

  if (norm === "In Progress")
    return (
      <Badge className="bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400 border-0 gap-1 text-[11px]">
        <Clock className="h-3 w-3" />
        In Progress
      </Badge>
    );

  if (norm === "Overdue")
    return (
      <Badge className="bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400 border-0 gap-1 text-[11px]">
        <AlertCircle className="h-3 w-3" />
        Overdue
      </Badge>
    );

  if (norm === "Completed")
    return (
      <Badge className="bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400 border-0 gap-1 text-[11px]">
        <CheckCircle2 className="h-3 w-3" />
        Completed
      </Badge>
    );

  if (norm === "Archived")
    return (
      <Badge className="bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400 border-0 gap-1 text-[11px]">
        <FolderKanban className="h-3 w-3" />
        Archived
      </Badge>
    );

  if (norm === "Cancelled")
    return (
      <Badge className="bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400 border-0 gap-1 text-[11px]">
        <XCircle className="h-3 w-3" />
        Canceled
      </Badge>
    );

  return (
    <Badge className="bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-400 border-0 gap-1 text-[11px]">
      <Clock className="h-3 w-3" />
      {norm}
    </Badge>
  );
}

function statusColor(s?: string) {
  const status = normalizeStatus(s);
  if (status === "Pending")
    return "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400";
  if (status === "Completed")
    return "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400";
  if (status === "Overdue")
    return "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400";
  if (status === "Cancelled" || status === "Archived")
    return "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400";
  return "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400";
}

const normalizeRole = (role: string | null | undefined): string => {
  const normalized = role?.trim().toLowerCase().replace(/[\s-]+/g, "_") || "";
  if (normalized === "admin") return "admin";
  if (normalized === "hr") return "hr";
  if (normalized === "manager") return "manager";
  if (normalized === "teamlead" || normalized === "team_lead" || normalized.includes("lead")) {
    return "team_lead";
  }
  return "employee";
};

function formatSafeDate(date?: string | null, pattern = "MMM dd, yyyy"): string {
  return formatCalendarYMD(date, pattern, "—");
}

function normalizeProjectTask(
  t: any,
  membersList: Array<{ user_id?: number | string; name?: string }> = [],
  employeesList: Employee[] = [],
): ProjectTask {
  const rawStatus = t.status || "Pending";
  const normStatus = normalizeStatus(rawStatus);
  const backendIsOverdue = extractTaskBackendOverdue(t);
  let effectiveStatus = rawStatus;

  if (normStatus !== "Archived") {
    const resolvedStatusKey = resolveEffectiveTaskStatus({
      is_overdue: backendIsOverdue,
      status: rawStatus,
      due_date: t.due_date,
    });
    if (resolvedStatusKey === "overdue") {
      effectiveStatus = "Overdue";
    } else if (resolvedStatusKey === "in-progress") {
      effectiveStatus = "In Progress";
    } else if (resolvedStatusKey === "completed") {
      effectiveStatus = "Completed";
    } else if (resolvedStatusKey === "cancelled") {
      effectiveStatus = "Cancelled";
    } else {
      effectiveStatus = "Pending";
    }
  }

  const assigneeId = t.assigned_to ?? t.user_id;
  const matchedAssignee =
    assigneeId !== undefined && assigneeId !== null
      ? membersList.find((m) => String(m.user_id) === String(assigneeId)) ||
        employeesList.find((e) => String(e.user_id) === String(assigneeId))
      : undefined;

  const matchedAssigner =
    t.assigned_by !== undefined && t.assigned_by !== null
      ? membersList.find((m) => String(m.user_id) === String(t.assigned_by)) ||
        employeesList.find((e) => String(e.user_id) === String(t.assigned_by))
      : undefined;

  const resolvedAssignedToName =
    t.assigned_to_name ||
    t.assignee_name ||
    t.assigned_name ||
    t.employee_name ||
    t.user_name ||
    (t.assigned_to_first_name
      ? `${t.assigned_to_first_name} ${t.assigned_to_last_name || ""}`.trim()
      : null) ||
    matchedAssignee?.name ||
    undefined;

  const resolvedAssignedByName =
    (t.assigned_by_name && isNaN(Number(t.assigned_by_name))
      ? t.assigned_by_name
      : null) ||
    matchedAssigner?.name ||
    t.assigned_by_name ||
    undefined;

  return {
    ...t,
    task_id: t.task_id ?? t.id,
    task_name: t.task_name || t.title || t.name || "Untitled Task",
    assigned_to_name: resolvedAssignedToName,
    assigned_by_name: resolvedAssignedByName,
    rawStatus,
    isOverdue: backendIsOverdue,
    is_overdue: backendIsOverdue,
    status: effectiveStatus,
  };
}

function statusLabel(s?: string) {
  const status = normalizeStatus(s);
  if (status === "Pending") return "Pending";
  if (status === "In Progress") return "In Progress";
  if (status === "Completed") return "Completed";
  if (status === "Archived") return "Archived";
  if (status === "Cancelled") return "Cancelled";
  return status;
}

function TaskRow({
  task,
  project,
  canManageProjects,
  onStatusChange,
  onReassign,
  onView,
  onEdit,
  onDelete,
  onPass,
}: {
  task: ProjectTask;
  project?: Project;
  canManageProjects: boolean;
  onStatusChange: (taskId: number, status: string) => void;
  onReassign?: (task: ProjectTask) => void;
  onView?: (task: ProjectTask) => void;
  onEdit?: (task: ProjectTask) => void;
  onDelete?: (task: ProjectTask) => void;
  onPass?: (task: ProjectTask) => void;
}) {
  const { user } = useAuth();
  const syncedTodayYMD = useISTTodayYMD();
  const id = task.task_id ?? task.id ?? 0;

  // Detect overdue using backend `is_overdue` first with Asia/Kolkata calendar fallback
  const isOverdue = useMemo(() => {
    return resolveTaskOverdue(task, { todayISTOverride: syncedTodayYMD });
  }, [task, syncedTodayYMD]);

  const effectiveStatus = isOverdue
    ? "Overdue"
    : (() => {
        const s = normalizeStatus(task.rawStatus ?? task.status);
        if (s === "todo" || s === "Overdue") return "Pending";
        return s;
      })();

  // Buttons Need to Appear For Person Who Assigned Tasks or has management role
  const normalizedUserRole = useMemo(
    () => normalizeRole(user?.role),
    [user?.role],
  );
  const isTeamLead = normalizedUserRole === "team_lead";

  // isAssigner: user is admin/hr/manager OR the person who assigned the task
  const isAssigner = Boolean(
    user?.id &&
    (String(task.assigned_by) === String(user.id) ||
      ["admin", "hr", "manager"].includes(normalizedUserRole))
  );
  // Hide Edit, Reassign/Refresh, and Delete action icons from Team Lead profile only
  const canEditOrManageTaskRow = !isTeamLead && isAssigner;
  // isAssignee: the task is directly assigned to the logged-in user
  const isAssignedToMe = String(task.user_id || task.assigned_to) === String(user?.id);

  return (
    <TableRow className="hover:bg-slate-50/60 dark:hover:bg-slate-900/30 transition-colors">
      <TableCell className="pl-4">
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center gap-2">
            <span className="text-[10px] bg-slate-100 dark:bg-slate-800 text-slate-500 px-1.5 py-0.5 rounded font-mono font-medium border border-slate-200 dark:border-slate-700">
              #{id}
            </span>
            <p className="text-sm font-semibold text-slate-800 dark:text-slate-100 truncate flex-1" title={task.task_name}>
              {task.task_name}
            </p>
          </div>
          {task.description && (
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate line-clamp-1 max-w-[300px]" title={task.description}>
              {task.description}
            </p>
          )}
        </div>
      </TableCell>
      <TableCell className="text-sm text-slate-600 dark:text-slate-300">
        <div className="flex items-center gap-1.5 min-w-[120px]">
          <div className="h-6 w-6 rounded-full bg-blue-100 dark:bg-blue-900/40 flex items-center justify-center text-[10px] font-bold text-blue-700 dark:text-blue-400 flex-shrink-0">
            {task.assigned_to_name?.[0]?.toUpperCase() || "?"}
          </div>
          <span className="truncate">{task.assigned_to_name || "Unassigned"}</span>
        </div>
      </TableCell>
      <TableCell>
        <div className="flex items-center gap-1.5 min-w-[120px]">
          <div className="h-6 w-6 rounded-full bg-indigo-50 dark:bg-indigo-900/40 flex items-center justify-center text-[10px] font-bold text-indigo-600 dark:text-indigo-400 border border-indigo-100/50 flex-shrink-0">
            {(() => {
              if (task.assigned_by_name) return task.assigned_by_name[0].toUpperCase();
              return "A";
            })()}
          </div>
          <span className="truncate">
            {(() => {
              if (task.assigned_by_name && isNaN(Number(task.assigned_by_name))) {
                return task.assigned_by_name;
              }
              const assigner = (project?.members || []).find(m => String(m.user_id) === String(task.assigned_by));
              if (assigner) return assigner.name;
              return task.assigned_by_name || "Admin";
            })()}
          </span>
        </div>
      </TableCell>
      <TableCell className="text-xs font-bold text-slate-600 dark:text-slate-400 tabular-nums">
        {formatSafeDate(task.start_date)}
      </TableCell>
      <TableCell className={`text-xs font-bold tabular-nums ${isOverdue ? 'text-red-600' : 'text-slate-600 dark:text-slate-400'}`}>
        {formatSafeDate(task.due_date)}
      </TableCell>
      <TableCell>
        {(canManageProjects || isAssignedToMe || isAssigner) ? (
          <Select
            value={effectiveStatus}
            onValueChange={(v) => onStatusChange(id, v)}
            disabled={effectiveStatus === "Overdue"}
          >
            <SelectTrigger className="h-7 w-32 text-xs border-slate-200 dark:border-slate-700">
              <SelectValue />
            </SelectTrigger>
            <SelectContent side="bottom" className="shadow-md">
              <SelectItem value="Pending">
                <span className="flex items-center gap-1.5 text-amber-600 font-medium">
                  <Clock className="h-3 w-3" />
                  Pending
                </span>
              </SelectItem>
              <SelectItem value="In Progress">
                <span className="flex items-center gap-1.5 text-blue-600 font-medium">
                  <Clock className="h-3 w-3" />
                  In Progress
                </span>
              </SelectItem>

              <SelectItem value="Completed">
                <span className="flex items-center gap-1.5 text-emerald-600 font-medium">
                  <CheckCircle2 className="h-3 w-3" />
                  Completed
                </span>
              </SelectItem>
              <SelectItem value="Cancelled">
                <span className="flex items-center gap-1.5 text-slate-600 font-medium">
                  <XCircle className="h-3 w-3" />
                  Cancelled
                </span>
              </SelectItem>
            </SelectContent>
          </Select>
        ) : (
          <TaskStatusBadge status={effectiveStatus} />
        )}
      </TableCell>
      <TableCell className="text-right pr-4">
        <div className="flex items-center justify-end gap-1">
          {onView && (
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-slate-400 hover:text-blue-500 hover:bg-blue-50 dark:hover:bg-blue-900/20 rounded-lg transition-colors"
              onClick={() => onView(task)}
              title="View Task"
            >
              <Eye className="h-4 w-4" />
            </Button>
          )}
          {(isAssigner || isAssignedToMe) && onPass && (
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-slate-400 hover:text-emerald-500 hover:bg-emerald-50 dark:hover:bg-emerald-900/20 rounded-lg transition-colors"
              onClick={() => onPass(task)}
              title="Pass Task"
            >
              <ArrowRight className="h-4 w-4" />
            </Button>
          )}
          {canEditOrManageTaskRow && (
            <>
              {onEdit && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 text-slate-400 hover:text-indigo-500 hover:bg-indigo-50 dark:hover:bg-indigo-900/20 rounded-lg transition-colors"
                  onClick={() => onEdit(task)}
                  title="Edit Task"
                >
                  <Edit className="h-4 w-4" />
                </Button>
              )}
              {onReassign && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 text-slate-400 hover:text-amber-500 hover:bg-amber-50 dark:hover:bg-amber-900/20 rounded-lg transition-colors"
                  onClick={() => onReassign(task)}
                  title="Reassign & Update"
                >
                  <RefreshCcw className="h-4 w-4" />
                </Button>
              )}
              {onDelete && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg transition-colors"
                  onClick={() => onDelete(task)}
                  title="Delete Task"
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              )}
            </>
          )}
        </div>
      </TableCell>
    </TableRow>
  );
}

// ─────────────────────────────────────────
// Project Card component (expandable)
// ─────────────────────────────────────────
function ProjectCard({
  project,
  canManageProjects,
  isDeleting,
  onEdit,
  onDelete,
  onManageMembers,
  onRemoveMembers,
  onRemoveMember,
  onAssignTasks,
  onTaskStatusChange,
  onProjectStatusChange,
  onToggleActive,
  onView,
  onReassignTask,
  onViewTask,
  onEditTask,
  onDeleteTask,
  onPassTask,
}: {
  project: Project;
  canManageProjects: boolean;
  isDeleting: number | null;
  onEdit: () => void;
  onDelete: () => void;
  onManageMembers: () => void;
  onRemoveMembers: () => void;
  onRemoveMember: (userId: number) => void;
  onAssignTasks: () => void;
  onTaskStatusChange: (
    projectId: number,
    taskId: number,
    status: string,
  ) => void;
  onProjectStatusChange: (projectId: number, status: string) => void;
  onToggleActive: (projectId: number, isActive: boolean) => void;
  onView: () => void;
  onReassignTask?: (task: ProjectTask, projectId: number) => void;
  onViewTask?: (task: ProjectTask) => void;
  onEditTask?: (task: ProjectTask) => void;
  onDeleteTask?: (task: ProjectTask, projectId: number) => void;
  onPassTask?: (task: ProjectTask) => void;
}) {
  const { user } = useAuth();
  const syncedTodayYMD = useISTTodayYMD();
  const [expanded, setExpanded] = useState(false);
  const tasks = project.tasks || [];
  const members = project.members || [];
  const todoCount = tasks.filter((t) => {
    const s = normalizeStatus(t.rawStatus ?? t.status);
    return (
      s === "Pending" ||
      s === "todo" ||
      resolveTaskOverdue(t, { todayISTOverride: syncedTodayYMD })
    );
  }).length;
  const overdueCount = tasks.filter((t) =>
    resolveTaskOverdue(t, { todayISTOverride: syncedTodayYMD }),
  ).length;
  const completedCount = tasks.filter((t) => normalizeStatus(t.status) === "Completed").length;
  const cancelledCount = tasks.filter((t) => normalizeStatus(t.status) === "Cancelled").length;

  return (
    <Card className="border-2 border-[#000000] rounded-2xl shadow-sm hover:shadow-md transition-shadow overflow-hidden">
      <CardContent className="p-0">
        {/* ── Card Header ── */}
        <div className="p-5">
          <div className="flex flex-col lg:grid lg:grid-cols-[minmax(0,1.35fr)_175px_minmax(0,1fr)] lg:items-center gap-4 lg:gap-6 min-w-0">
            <div className="min-w-0 w-full">
              <div className="flex items-center gap-2 flex-wrap min-w-0">
                <h3
                  style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}
                  className="min-w-0 max-w-full break-words [overflow-wrap:anywhere]"
                >
                  {project.name}
                </h3>
                <Badge
                  className={`shrink-0 capitalize border-0 text-[12px] px-2 py-0.5 ${statusColor(project.status)}`}
                >
                  {statusLabel(project.status)}
                </Badge>
              </div>
              {project.description && (
                <p
                  style={{ color: "#000000", fontSize: "12px" }}
                  className="mt-1 line-clamp-2 break-words [overflow-wrap:anywhere] overflow-hidden leading-relaxed"
                >
                  {project.description}
                </p>
              )}
              {/* Dates */}
              {(project.start_date || project.end_date) && (
                <div
                  className="flex flex-wrap items-center gap-3 mt-2 min-w-0"
                  style={{ color: "#000000", fontSize: "12px" }}
                >
                  <span className="flex items-center gap-1">
                    <CalendarDays className="h-3 w-3 shrink-0" />
                    {formatSafeDate(project.start_date, "MMM dd, yyyy")}
                    {" → "}
                    {formatSafeDate(project.end_date, "MMM dd, yyyy")}
                  </span>
                </div>
              )}
              {/* Person in Charge */}
              {(project.person_in_charge_name || project.pic_name) && (
                <div className="flex items-center gap-1.5 mt-2 bg-indigo-50 dark:bg-indigo-900/20 px-2 py-0.5 rounded-md w-fit max-w-full border border-indigo-100 dark:border-indigo-800">
                  <User className="h-3 w-3 shrink-0 text-indigo-500" />
                  <span
                    style={{ color: "#000000", fontSize: "12px", fontWeight: "bold" }}
                    className="uppercase tracking-tighter truncate"
                  >
                    PIC: {project.person_in_charge_name || project.pic_name}
                  </span>
                </div>
              )}
            </div>
            <div className="flex lg:justify-center shrink-0">
              {(() => {
                const role = normalizeRole(user?.role);
                const isPIC = String(user?.id) === String(project.person_in_charge_id || project.pic_id);
                if (role === 'manager') return isPIC;
                return canManageProjects;
              })() && (
                  <Select
                    value={normalizeStatus(project.status)}
                    onValueChange={(v) => onProjectStatusChange(project.project_id, v)}
                  >
                    <SelectTrigger className="h-8 w-auto min-w-[140px] max-w-full border border-black bg-slate-50 dark:bg-slate-900/40 rounded-full px-3 py-1 text-xs font-extrabold uppercase tracking-wide whitespace-nowrap focus:ring-0 shadow-sm [&>span]:!flex [&>span]:items-center [&>span]:gap-1.5 [&>span]:whitespace-nowrap">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="rounded-xl shadow-xl border-slate-100 dark:border-slate-800">
                      <SelectItem value="Pending" className="cursor-pointer py-1.5">
                        <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-amber-600 text-xs font-extrabold uppercase">
                          <Clock className="h-3.5 w-3.5 shrink-0" /> Pending
                        </span>
                      </SelectItem>
                      <SelectItem value="In Progress" className="cursor-pointer py-1.5">
                        <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-blue-600 text-xs font-extrabold uppercase">
                          <Clock className="h-3.5 w-3.5 shrink-0" /> In Progress
                        </span>
                      </SelectItem>
                      <SelectItem value="Completed" className="cursor-pointer py-1.5">
                        <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-emerald-600 text-xs font-extrabold uppercase">
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> Completed
                        </span>
                      </SelectItem>
                      <SelectItem value="Archived" className="cursor-pointer py-1.5">
                        <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-slate-600 text-xs font-extrabold uppercase">
                          <ArchiveIcon className="h-3.5 w-3.5 shrink-0" /> Archived
                        </span>
                      </SelectItem>
                      <SelectItem value="Cancelled" className="cursor-pointer py-1.5">
                        <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-red-600 text-xs font-extrabold uppercase">
                          <XCircle className="h-3.5 w-3.5 shrink-0" /> Cancelled
                        </span>
                      </SelectItem>
                    </SelectContent>
                  </Select>
                )}
            </div>

            {/* Actions */}
            <div className="flex flex-wrap items-center justify-start lg:justify-end gap-1 shrink-0">
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 hover:bg-violet-50 hover:text-violet-600 dark:hover:bg-violet-950"
                title="View project details"
                onClick={onView}
              >
                <Eye className="h-5 w-5" />
              </Button>

              {(() => {
                const role = normalizeRole(user?.role);
                const isPIC = String(user?.id) === String(project.person_in_charge_id || project.pic_id);
                const isMember = members.some(m => String(m.user_id) === String(user?.id));

                if (role === 'manager') {
                  return (
                    <>
                      {/* Managers can always view (covered above) and assign tasks if they are PIC or Member */}
                      {(isPIC || isMember) && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 hover:bg-amber-50 hover:text-amber-600"
                          title="Assign Tasks"
                          onClick={onAssignTasks}
                        >
                          <ClipboardList className="h-5 w-5" />
                        </Button>
                      )}

                      {/* If PIC, they also get Member Management and Edit */}
                      {isPIC && (
                        <>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 hover:bg-blue-50 hover:text-blue-600"
                            title="Manage Team Members"
                            onClick={onManageMembers}
                          >
                            <UserPlus className="h-5 w-5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 hover:bg-red-50 hover:text-red-600"
                            title="Remove Employee"
                            onClick={onRemoveMembers}
                          >
                            <UserMinus className="h-5 w-5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 hover:bg-green-50 hover:text-green-600"
                            title="Edit Project"
                            onClick={onEdit}
                          >
                            <Edit className="h-5 w-5" />
                          </Button>
                        </>
                      )}

                      {/* Managers can't Delete, Activate, or Deactivate - buttons completely omitted */}
                    </>
                  );
                }

                if (role === 'team_lead') {
                  return (
                    <>
                      {/* Team leads can add members to projects they are part of */}
                      {(isPIC || isMember) && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 hover:bg-blue-50 hover:text-blue-600"
                          title="Add Team Members"
                          onClick={onManageMembers}
                        >
                          <UserPlus className="h-5 w-5" />
                        </Button>
                      )}
                    </>
                  );
                }

                // Default behavior for Admin/HR/others using canManageProjects
                if (canManageProjects) {
                  return (
                    <>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 hover:bg-blue-50 hover:text-blue-600"
                        title="Manage Team Members"
                        onClick={onManageMembers}
                      >
                        <UserPlus className="h-5 w-5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 hover:bg-red-50 hover:text-red-600"
                        title="Remove Employee"
                        onClick={onRemoveMembers}
                      >
                        <UserMinus className="h-5 w-5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 hover:bg-amber-50 hover:text-amber-600"
                        title="Assign Tasks"
                        onClick={onAssignTasks}
                      >
                        <ClipboardList className="h-5 w-5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 hover:bg-green-50 hover:text-green-600"
                        title="Edit Project"
                        onClick={onEdit}
                      >
                        <Edit className="h-5 w-5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 hover:bg-red-50 hover:text-red-600"
                        title="Delete Project"
                        disabled={isDeleting === project.project_id}
                        onClick={onDelete}
                      >
                        {isDeleting === project.project_id ? (
                          <Loader2 className="h-5 w-5 animate-spin" />
                        ) : (
                          <Trash2 className="h-5 w-5" />
                        )}
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className={`h-8 w-8 ${project.is_active === false ? "hover:bg-green-50 hover:text-green-600 text-slate-400" : "hover:bg-orange-50 hover:text-orange-600"}`}
                        title={
                          project.is_active === false
                            ? "Activate Project"
                            : "Deactivate Project"
                        }
                        onClick={() =>
                          onToggleActive(
                            project.project_id,
                            project.is_active === false,
                          )
                        }
                      >
                        {project.is_active === false ? (
                          <CheckCircle2 className="h-5 w-5" />
                        ) : (
                          <XCircle className="h-5 w-5" />
                        )}
                      </Button>
                    </>
                  );
                }

                return null;
              })()}
            </div>
          </div>

          {/* ── Summary pills ── */}
          <div className="flex items-center gap-3 mt-3 flex-wrap">
            {/* Members */}
            <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-800 px-2.5 py-1 rounded-full">
              <Users className="h-5 w-5 text-slate-500" />
              <span style={{ color: "#000000", fontSize: "12px", fontWeight: "bold" }}>
                {project.member_count ?? members.length ?? 0} Member
                {(project.member_count ?? members.length ?? 0) !== 1 ? "s" : ""}
              </span>
            </div>

            <div className="ml-auto flex items-center gap-4">
              {/* Add Member Link (Shown for authorized users) */}
              {(() => {
                const role = normalizeRole(user?.role);
                const isPIC = String(user?.id) === String(project.person_in_charge_id || project.pic_id);
                // Team Lead, Admin, HR, or Manager (if PIC) can see the button on projects.
                const canAddMember =
                  canManageProjects || // Admin/HR
                  role === "team_lead" || // Team Lead (on every project)
                  (role === "manager" && isPIC); // Manager PIC

                return null;
              })()}
            
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

// ─────────────────────────────────────────
// Main Page
// ─────────────────────────────────────────
export default function ProjectManagement() {
  const { user } = useAuth();

  const [projects, setProjects] = useState<Project[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [isLoading, setIsLoading] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [isDeleting, setIsDeleting] = useState<number | null>(null);

  // Dialogs
  const [selectedProject, setSelectedProject] = useState<Project | null>(null);
  const [isCreateDialogOpen, setIsCreateDialogOpen] = useState(false);
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
  const [isMemberDialogOpen, setIsMemberDialogOpen] = useState(false);
  const [isRemoveMemberDialogOpen, setIsRemoveMemberDialogOpen] =
    useState(false);
  const [isTaskDialogOpen, setIsTaskDialogOpen] = useState(false);
  const [isViewDialogOpen, setIsViewDialogOpen] = useState(false);
  const [isLoadingDetails, setIsLoadingDetails] = useState(false);
  const [isReassignDialogOpen, setIsReassignDialogOpen] = useState(false);
  const [taskToReassign, setTaskToReassign] = useState<{
    projectId: number;
    task: ProjectTask;
  } | null>(null);
  const [reassignForm, setReassignForm] = useState({
    assigned_to: "",
    status: "",
  });

  // Create/Edit form
  const [formData, setFormData] = useState({
    name: "",
    description: "",
    start_date: "",
    end_date: "",
    status: "In Progress",
    person_in_charge_id: String(user?.id || ""),
  });
  // Multi-select members (for create)
  const [selectedMemberIds, setSelectedMemberIds] = useState<number[]>([]);
  const [memberSearch, setMemberSearch] = useState("");
  // Task list (for create + assign dialog)
  const [taskList, setTaskList] = useState<TaskFormRow[]>([emptyTask()]);
  const [createErrors, setCreateErrors] = useState<CreateFormErrors>({});
  const [assignTaskErrors, setAssignTaskErrors] = useState<Record<number, TaskFormError>>({});
  // Manage members dialog
  const [addMemberId, setAddMemberId] = useState("");

  // ── Fetch ──
  const [isViewTaskDialogOpen, setIsViewTaskDialogOpen] = useState(false);
  const [viewingTask, setViewingTask] = useState<ProjectTask | null>(null);
  const [isEditTaskDialogOpen, setIsEditTaskDialogOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<ProjectTask | null>(null);
  const [isPassTaskDialogOpen, setIsPassTaskDialogOpen] = useState(false);
  const [passingTask, setPassingTask] = useState<ProjectTask | null>(null);
  const [passForm, setPassForm] = useState({
    new_assignee_id: "",
    note: "",
  });

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 8;
  const syncedTodayYMD = useISTTodayYMD();
  const lastISTDateRef = React.useRef<string>(syncedTodayYMD);

  const fetchProjects = async () => {
    setIsLoading(true);
    try {
      const data = await apiService.getProjects();
      const projectList = Array.isArray(data)
        ? data
        : Array.isArray(data?.projects)
          ? data.projects
          : Array.isArray(data?.data)
            ? data.data
            : [];
      const normalizedProjects = projectList.map((p: any) => {
        const pId = p.project_id ?? p.id;
        const normalizedMembers = (p.members || []).map((m: any) => ({
          ...m,
          role: m.role || m.user_role || m.project_role || "member",
          name:
            m.name ||
            m.employee_name ||
            m.full_name ||
            m.user_name ||
            (m.first_name
              ? `${m.first_name} ${m.last_name || ""}`.trim()
              : null) ||
            "Unknown Member",
          designation:
            m.designation ||
            m.job_title ||
            m.position ||
            m.title ||
            null,
        }));

        const normalizedTasks = (p.tasks || [])
          .filter((t: any) => {
            const tPid =
              t.project_id ??
              t.projectId ??
              t.project?.id ??
              t.project?.project_id;
            // If task has no project ID info, we assume it belongs if it was returned in the project's payload
            if (tPid === undefined || tPid === null) return true;
            return String(tPid) === String(pId);
          })
          .map((t: any) => normalizeProjectTask(t, normalizedMembers, employees));

        return {
          ...p,
          project_id: pId,
          members: normalizedMembers,
          tasks: normalizedTasks,
        };
      });
      setProjects(normalizedProjects);
    } catch (err: any) {
      toast({
        title: "Error",
        description: err.message || "Failed to load projects",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  const fetchEmployees = async () => {
    try {
      const data = await apiService.getEmployees();
      setEmployees(
        (Array.isArray(data) ? data : []).map((e: any) => {
          const empName =
            e.name ||
            e.employee_name ||
            e.full_name ||
            e.user_name ||
            (e.first_name
              ? `${e.first_name} ${e.last_name || ""}`.trim()
              : null) ||
            "Unknown Member";
          return {
            user_id: e.user_id || e.id,
            name: empName,
            email: e.email,
            role: e.role,
            department: e.department,
            designation: e.designation || e.job_title || e.position || e.title || null,
          };
        }),
      );
    } catch (error) {
      console.error("Failed to fetch project employees:", error);
    }
  };

  useEffect(() => {
    fetchProjects();
    fetchEmployees();
  }, []);

  useEffect(() => {
    if (!syncedTodayYMD || syncedTodayYMD === lastISTDateRef.current) {
      return;
    }
    lastISTDateRef.current = syncedTodayYMD;
    void fetchProjects();
  }, [syncedTodayYMD]);

  const filteredProjects = useMemo(
    () =>
      projects.filter((p) => {
        const matchesSearch =
          p.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
          p.description?.toLowerCase().includes(searchQuery.toLowerCase());
        const matchesStatus =
          statusFilter === "all" || normalizeStatus(p.status) === statusFilter;
        return matchesSearch && matchesStatus;
      }),
    [projects, searchQuery, statusFilter],
  );

  const totalPages = Math.ceil(filteredProjects.length / itemsPerPage);
  const paginatedProjects = useMemo(() => {
    const startIndex = (currentPage - 1) * itemsPerPage;
    return filteredProjects.slice(startIndex, startIndex + itemsPerPage);
  }, [filteredProjects, currentPage, itemsPerPage]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, statusFilter]);

  // ── Helpers ──
  const resetForm = () => {
    setFormData({
      name: "",
      description: "",
      start_date: "",
      end_date: "",
      status: "In Progress",
      person_in_charge_id: String(user?.id || ""),
    });
    setSelectedMemberIds([]);
    setMemberSearch("");
    setTaskList([emptyTask()]);
    setCreateErrors({});
    setAddMemberId("");
  };

  const focusErrorField = (elementId: string) => {
    requestAnimationFrame(() => {
      const target = document.getElementById(elementId);
      if (!target) return;
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      if (typeof target.focus === "function") {
        target.focus({ preventScroll: true });
      }
    });
  };

  const toggleMember = (id: number) =>
    setSelectedMemberIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );

  const addTaskRow = () => setTaskList((prev) => [...prev, emptyTask()]);
  const updateTaskRow = (index: number, field: keyof TaskFormRow, value: any) => {
    setTaskList((prev) =>
      prev.map((t, i) => (i === index ? { ...t, [field]: value } : t)),
    );
    const clearRowErrors = (row: TaskFormError): TaskFormError => {
      const nextRow = { ...row };
      if (field === "task_name") {
        delete nextRow.task_name;
      } else if (field === "start_date") {
        delete nextRow.start_date;
        if (nextRow.due_date === "Due date cannot be earlier than start date.") {
          delete nextRow.due_date;
        }
      } else if (field === "due_date") {
        delete nextRow.due_date;
      }
      return nextRow;
    };

    if (field === "task_name" || field === "start_date" || field === "due_date") {
      setCreateErrors((prev) => {
        const current = prev.tasks?.[index];
        if (!current) return prev;
        const nextRow = clearRowErrors(current);
        const nextTasks = { ...prev.tasks, [index]: nextRow };
        if (Object.keys(nextRow).length === 0) delete nextTasks[index];
        return {
          ...prev,
          tasks: Object.keys(nextTasks).length > 0 ? nextTasks : undefined,
        };
      });
      setAssignTaskErrors((prev) => {
        const current = prev[index];
        if (!current) return prev;
        const nextRow = clearRowErrors(current);
        const next = { ...prev, [index]: nextRow };
        if (Object.keys(nextRow).length === 0) delete next[index];
        return next;
      });
    }
  };
  const toggleTaskAssignee = (index: number, userId: number) => {
    setTaskList((prev) =>
      prev.map((t, i) => {
        if (i !== index) return t;
        const ids = t.assigned_to_ids.includes(userId)
          ? t.assigned_to_ids.filter((id) => id !== userId)
          : [...t.assigned_to_ids, userId];
        return { ...t, assigned_to_ids: ids };
      }),
    );
    setCreateErrors((prev) => {
      if (!prev.tasks?.[index]?.assigned_to_ids) return prev;
      const nextRow = { ...prev.tasks[index] };
      delete nextRow.assigned_to_ids;
      const nextTasks = { ...prev.tasks, [index]: nextRow };
      if (Object.keys(nextRow).length === 0) delete nextTasks[index];
      return {
        ...prev,
        tasks: Object.keys(nextTasks).length > 0 ? nextTasks : undefined,
      };
    });
    setAssignTaskErrors((prev) => {
      if (!prev[index]?.assigned_to_ids) return prev;
      const nextRow = { ...prev[index] };
      delete nextRow.assigned_to_ids;
      const next = { ...prev, [index]: nextRow };
      if (Object.keys(nextRow).length === 0) delete next[index];
      return next;
    });
  };
  const removeTaskRow = (index: number) => {
    if (taskList.length === 1) return;
    setTaskList((prev) => prev.filter((_, i) => i !== index));
    setCreateErrors((prev) => ({ ...prev, tasks: undefined }));
    setAssignTaskErrors({});
  };

  const assignableEmployees = useMemo(() => {
    if (!user) return [];
    const userRole = normalizeRole(user.role);
    const userDepts = (user.department || '').split(',').map(d => d.trim().toLowerCase()).filter(Boolean);

    return employees.filter((e) => {
      const empRole = normalizeRole(e.role);
      const empDepts = (e.department || '').split(',').map(d => d.trim().toLowerCase()).filter(Boolean);
      const uId = String(e.user_id);

      // 1. Can always assign to self
      if (uId === String(user.id)) return true;

      // 2. Admin and HR can assign to everyone
      if (userRole === "admin" || userRole === "hr") return true;

      // 3. Managers can assign to anyone in their department(s) or any role below them
      if (userRole === "manager") {
        const sameDept = userDepts.length === 0 || empDepts.some(d => userDepts.includes(d));
        const lowerRole = ["team_lead", "employee"].includes(empRole);
        return sameDept || lowerRole;
      }

      // 4. Team leads can assign to employees in their department or any employee
      if (userRole === "team_lead") {
        const sameDept = userDepts.length === 0 || empDepts.some(d => userDepts.includes(d));
        return empRole === "employee" || sameDept;
      }

      // 5. Employees can assign to self (handled by rule 1)
      return false;
    });
  }, [employees, user]);

  const filteredMemberOptions = useMemo(
    () =>
      assignableEmployees.filter((e) =>
        e.name.toLowerCase().includes(memberSearch.toLowerCase()),
      ),
    [assignableEmployees, memberSearch],
  );

  // ── Handlers ──
  const handleCreate = async () => {
    const errors: CreateFormErrors = {};
    let firstErrorElementId: string | null = null;

    if (!formData.name.trim()) {
      errors.name = "Project name is required.";
      firstErrorElementId = "cp_name";
    }

    if (!formData.start_date) {
      errors.start_date = "Start date is required.";
      if (!firstErrorElementId) firstErrorElementId = "cp_start";
    }

    if (!formData.end_date) {
      errors.end_date = "End date is required.";
      if (!firstErrorElementId) firstErrorElementId = "cp_end";
    } else if (
      formData.start_date &&
      formData.end_date < formData.start_date
    ) {
      errors.end_date = "End date cannot be earlier than start date.";
      if (!firstErrorElementId) firstErrorElementId = "cp_end";
    }

    const taskErrs: Record<number, TaskFormError> = {};
    taskList.forEach((t, index) => {
      const hasTaskInput =
        Boolean(t.task_name.trim()) ||
        Boolean(t.description.trim()) ||
        Boolean(t.start_date) ||
        Boolean(t.due_date) ||
        t.assigned_to_ids.length > 0;

      if (!hasTaskInput && taskList.length === 1) {
        return;
      }

      const rowErr: TaskFormError = {};
      if (!t.task_name.trim()) {
        rowErr.task_name = "Task name is required.";
        if (!firstErrorElementId) firstErrorElementId = `task-name-${index}`;
      }
      if (!t.start_date) {
        rowErr.start_date = "Start date is required.";
        if (!firstErrorElementId) firstErrorElementId = `task-start-${index}`;
      }
      if (!t.due_date) {
        rowErr.due_date = "Due date is required.";
        if (!firstErrorElementId) firstErrorElementId = `task-due-${index}`;
      } else if (t.start_date && t.due_date < t.start_date) {
        rowErr.due_date = "Due date cannot be earlier than start date.";
        if (!firstErrorElementId) firstErrorElementId = `task-due-${index}`;
      }
      if (t.assigned_to_ids.length === 0) {
        rowErr.assigned_to_ids = "Please select at least one team member.";
        if (!firstErrorElementId) firstErrorElementId = `task-assignees-${index}`;
      }
      if (Object.keys(rowErr).length > 0) {
        taskErrs[index] = rowErr;
      }
    });

    if (Object.keys(taskErrs).length > 0) {
      errors.tasks = taskErrs;
    }

    if (errors.name || errors.start_date || errors.end_date || errors.tasks) {
      setCreateErrors(errors);
      toast({
        title: "Missing Required Fields",
        description: "Please fill in the highlighted required fields.",
        variant: "destructive",
      });
      if (firstErrorElementId) {
        focusErrorField(firstErrorElementId);
      }
      return;
    }

    if (!formData.person_in_charge_id) {
      toast({
        title: "Error",
        description: "Person in Charge is required",
        variant: "destructive",
      });
      return;
    }

    setCreateErrors({});
    setIsCreating(true);
    try {
      // status mapping for creation
      const lowStatus = formData.status.toLowerCase().replace(/-/g, " ").replace(/_/g, " ").trim();
      let backendStatus = "planned"; // default
      if (lowStatus === "in progress" || lowStatus === "inprogress" || lowStatus === "active" || lowStatus === "in_progress") {
        backendStatus = "in_progress";
      } else if (lowStatus === "completed" || lowStatus === "complete") {
        backendStatus = "completed";
      } else if (lowStatus === "cancelled") {
        backendStatus = "cancelled";
      } else if (lowStatus === "archived") {
        backendStatus = "archived";
      }

      const { person_in_charge_id, ...baseData } = formData;
      const payload = {
        ...baseData,
        status: backendStatus,
        person_in_charge_id: person_in_charge_id ? Number(person_in_charge_id) : undefined,
      };

      const newProject = await apiService.createProject(payload);
      const projectId = newProject?.project_id || newProject?.id || newProject?.data?.project_id || newProject?.data?.id;

      if (projectId) {
        // 1. Add members first
        if (selectedMemberIds.length > 0) {
          try {
            await apiService.addProjectMembersBulk(
              projectId,
              selectedMemberIds,
            );
          } catch (memberErr) {
            console.error("Failed to add members:", memberErr);
            toast({
              title: "Warning",
              description: "Project created, but failed to add some members.",
              variant: "destructive",
            });
          }
        }

        // 2. Assign tasks using Bulk API
        for (const t of taskList) {
          if (!t.task_name.trim() || !t.start_date || !t.due_date || t.assigned_to_ids.length === 0) continue;

          try {
            await apiService.assignBulkTasks({
              title: t.task_name,
              description: t.description,
              status: t.status,
              start_date: t.start_date || null,
              due_date: t.due_date || null,
              priority: t.priority,
              assigned_to_ids: t.assigned_to_ids,
              project_id: Number(projectId),
            });
          } catch (taskErr) {
            console.error("Failed to assign project task:", taskErr);
          }
        }

        // 3. Re-fetch full details to sync state
        try {
          await loadFullProjectDetails(projectId);
        } catch (fetchErr) {
          console.error("Failed to refetch project details:", fetchErr);
        }
      }

      toast({ title: "Success", description: "Project created successfully" });
      setIsCreateDialogOpen(false);
      resetForm();
      fetchProjects();
    } catch (err: any) {
      toast({
        title: "Error",
        description: err.message || "Failed to create project",
        variant: "destructive",
      });
    } finally {
      setIsCreating(false);
    }
  };

  const handleUpdate = async () => {
    if (!selectedProject || !formData.name.trim()) {
      toast({
        title: "Error",
        description: "Project name is required",
        variant: "destructive",
      });
      return;
    }
    setIsUpdating(true);
    try {
      // Map UI status back to backend-friendly status
      const lowStatus = formData.status.toLowerCase().replace(/-/g, " ").replace(/_/g, " ").trim();
      let backendStatus = "planned"; // default
      if (lowStatus === "in progress" || lowStatus === "inprogress" || lowStatus === "active" || lowStatus === "in_progress") {
        backendStatus = "in_progress";
      } else if (lowStatus === "completed" || lowStatus === "complete") {
        backendStatus = "completed";
      } else if (lowStatus === "cancelled") {
        backendStatus = "cancelled";
      } else if (lowStatus === "archived") {
        backendStatus = "archived";
      }

      const { person_in_charge_id, ...baseData } = formData;
      const payload = {
        ...baseData,
        status: backendStatus,
        person_in_charge_id: person_in_charge_id ? Number(person_in_charge_id) : undefined
      };
      await apiService.updateProject(selectedProject.project_id, payload);
      toast({ title: "Success", description: "Project updated" });
      setIsEditDialogOpen(false);
      resetForm();
      fetchProjects();
    } catch (err: any) {
      toast({
        title: "Error",
        description: err.message || "Failed to update project",
        variant: "destructive",
      });
    } finally {
      setIsUpdating(false);
    }
  };

  const handleDelete = async (projectId: number) => {
    if (!confirm("Delete this project? This cannot be undone.")) return;
    setIsDeleting(projectId);
    try {
      await apiService.deleteProject(projectId);
      toast({ title: "Success", description: "Project deleted" });
      fetchProjects();
    } catch (err: any) {
      toast({
        title: "Error",
        description: err.message || "Failed to delete project",
        variant: "destructive",
      });
    } finally {
      setIsDeleting(null);
    }
  };

  // ── Helper to fetch and normalize full project details ──
  const loadFullProjectDetails = async (projectId: number) => {
    try {
      const [projectRes, membersRes, tasksRes, meetingsRes] =
        await Promise.allSettled([
          apiService.getProjectById(projectId),
          apiService.getProjectMembers(projectId),
          apiService.getProjectTasks(projectId),
          apiService.getProjectMeetings(projectId),
        ]);

      // Normalise Project Data
      const projectRaw =
        projectRes.status === "fulfilled" ? projectRes.value : null;
      let projectData: any = projectRaw;
      if (projectRaw?.project && typeof projectRaw.project === "object") {
        projectData = projectRaw.project;
      } else if (projectRaw?.data && typeof projectRaw.data === "object") {
        projectData = projectRaw.data;
      }

      // Normalise Members
      const membersRaw =
        membersRes.status === "fulfilled" ? membersRes.value : null;
      const members = Array.isArray(membersRaw)
        ? membersRaw
        : Array.isArray(membersRaw?.data)
          ? membersRaw.data
          : Array.isArray(membersRaw?.members)
            ? membersRaw.members
            : [];

      // Normalise Tasks
      const tasksRaw = tasksRes.status === "fulfilled" ? tasksRes.value : null;
      const tasksArrRaw = Array.isArray(tasksRaw)
        ? tasksRaw
        : Array.isArray(tasksRaw?.data)
          ? tasksRaw.data
          : Array.isArray(tasksRaw?.tasks)
            ? tasksRaw.tasks
            : [];

      // ✅ Filter logic: explicitly ensure only this project's tasks are included
      const tasksArr = tasksArrRaw.filter((t: any) => {
        const pId = t.project_id ?? t.projectId ?? t.project?.id ?? t.project?.project_id;
        // Since this was fetched from a project-specific query, if pId is missing, 
        // we trust the endpoint returned relevant tasks.
        if (pId === undefined || pId === null) return true;
        return String(pId) === String(projectId);
      });

      // Normalise Meetings — getProjectMeetings returns any[] directly
      const meetingsRaw =
        meetingsRes.status === "fulfilled" ? meetingsRes.value : null;
      const meetings: ProjectMeeting[] = Array.isArray(meetingsRaw)
        ? (normalizeMeetingListResponse(meetingsRaw, {
            projectId,
          }) as ProjectMeeting[])
        : [];

      const localProject = projects.find((p) => p.project_id === projectId);

      const normalizedMembers = members.map((m: any) => ({
        ...m,
        role: m.role || m.user_role || m.project_role || "member",
        name:
          m.name ||
          m.employee_name ||
          m.full_name ||
          m.user_name ||
          (m.first_name
            ? `${m.first_name} ${m.last_name || ""}`.trim()
            : null) ||
          "Unknown Member",
        designation:
          m.designation ||
          m.job_title ||
          m.position ||
          m.title ||
          employees.find((e) => String(e.user_id) === String(m.user_id))?.designation ||
          m.user_role ||
          m.role ||
          "Member",
      }));

      const effectiveMembers =
        membersRes.status === "fulfilled"
          ? normalizedMembers
          : localProject?.members || [];

      if (tasksRes.status === "rejected") {
        console.warn("Failed to fetch project tasks:", tasksRes.reason);
      }

      const tasks = tasksArr.map((t: any) =>
        normalizeProjectTask(t, effectiveMembers, employees),
      );

      const fallbackTasks = (
        Array.isArray(projectData?.tasks)
          ? projectData.tasks
          : localProject?.tasks || []
      ).map((t: any) => normalizeProjectTask(t, effectiveMembers, employees));

      const resolvedTasks =
        tasksRes.status === "fulfilled" ? tasks : fallbackTasks;

      const normalized: Project = {
        ...(localProject || {}),
        ...projectData,
        project_id: projectId,
        members: effectiveMembers,
        tasks: resolvedTasks,
        meetings:
          meetingsRes.status === "fulfilled"
            ? meetings
            : localProject?.meetings || [],
        member_count:
          projectData?.member_count ??
          effectiveMembers.length ??
          localProject?.member_count ??
          0,
        task_count:
          projectData?.task_count ??
          resolvedTasks.length ??
          localProject?.task_count ??
          0,
        person_in_charge_name:
          projectData?.person_in_charge_name ||
          projectData?.pic_name ||
          localProject?.person_in_charge_name ||
          localProject?.pic_name,
        person_in_charge_id:
          projectData?.person_in_charge_id ||
          projectData?.person_in_charge ||
          projectData?.pic_id ||
          localProject?.person_in_charge_id ||
          localProject?.pic_id,
      };

      return normalized;
    } catch (err: any) {
      console.error("Failed to load full project details:", err);
      throw err;
    }
  };

  const handleAddMember = async () => {
    if (!selectedProject || selectedMemberIds.length === 0) {
      toast({
        title: "Error",
        description: "Please select at least one employee",
        variant: "destructive",
      });
      return;
    }
    try {
      await apiService.addProjectMembersBulk(
        selectedProject.project_id,
        selectedMemberIds,
      );
      toast({ title: "Success", description: "Members added successfully" });
      setSelectedMemberIds([]);

      // Refresh details
      const updated = await loadFullProjectDetails(selectedProject.project_id);
      setSelectedProject(updated);
      setProjects((prev) =>
        prev.map((p) => (p.project_id === selectedProject.project_id ? updated : p)),
      );
    } catch (err: any) {
      toast({
        title: "Error",
        description: err.message || "Failed to add members",
        variant: "destructive",
      });
    }
  };

  const handleRemoveMember = async (
    userId: number,
    projectIdOverride?: number,
  ) => {
    const projectId = projectIdOverride ?? selectedProject?.project_id;
    if (!projectId) return;
    try {
      await apiService.removeProjectMember(projectId, userId);
      toast({ title: "Success", description: "Member removed" });

      // Refresh details
      const updated = await loadFullProjectDetails(projectId);
      setSelectedProject(updated);
      setProjects((prev) =>
        prev.map((p) => (p.project_id === projectId ? updated : p)),
      );
    } catch (err: any) {
      toast({
        title: "Error",
        description: err.message || "Failed to remove member",
        variant: "destructive",
      });
    }
  };

  const handleAssignTasks = async () => {
    if (!selectedProject) return;
    const taskErrs: Record<number, TaskFormError> = {};
    let firstErrorElementId: string | null = null;

    taskList.forEach((t, index) => {
      const rowErr: TaskFormError = {};
      if (!t.task_name.trim()) {
        rowErr.task_name = "Task name is required.";
        if (!firstErrorElementId) firstErrorElementId = `task-name-${index}`;
      }
      if (!t.start_date) {
        rowErr.start_date = "Start date is required.";
        if (!firstErrorElementId) firstErrorElementId = `task-start-${index}`;
      }
      if (!t.due_date) {
        rowErr.due_date = "Due date is required.";
        if (!firstErrorElementId) firstErrorElementId = `task-due-${index}`;
      } else if (t.start_date && t.due_date < t.start_date) {
        rowErr.due_date = "Due date cannot be earlier than start date.";
        if (!firstErrorElementId) firstErrorElementId = `task-due-${index}`;
      }
      if (t.assigned_to_ids.length === 0) {
        rowErr.assigned_to_ids = "Please select at least one team member.";
        if (!firstErrorElementId) firstErrorElementId = `task-assignees-${index}`;
      }
      if (Object.keys(rowErr).length > 0) {
        taskErrs[index] = rowErr;
      }
    });

    const validTasks = taskList.filter(
      (t) => t.task_name.trim() && t.start_date && t.due_date && t.assigned_to_ids.length > 0,
    );
    if (Object.keys(taskErrs).length > 0 || !validTasks.length) {
      setAssignTaskErrors(taskErrs);
      toast({
        title: "Missing Required Fields",
        description:
          "Please fill in the highlighted task name, start date, due date, and team member fields.",
        variant: "destructive",
      });
      if (firstErrorElementId) {
        focusErrorField(firstErrorElementId);
      }
      return;
    }
    setAssignTaskErrors({});
    setIsUpdating(true);
    try {
      // Use Bulk API: one API call per task row (which can have multiple assignees)
      for (const task of validTasks) {
        await apiService.assignBulkTasks({
          title: task.task_name,
          description: task.description,
          status: task.status,
          start_date: task.start_date || null,
          due_date: task.due_date || null,
          priority: task.priority,
          assigned_to_ids: task.assigned_to_ids,
          project_id: Number(selectedProject.project_id || (selectedProject as any).id),
        });
      }
      toast({ title: "Success", description: "Tasks assigned successfully" });
      setIsTaskDialogOpen(false);
      setTaskList([emptyTask()]);

      // Refresh details
      const updated = await loadFullProjectDetails(selectedProject.project_id);
      setSelectedProject(updated);
      setProjects((prev) =>
        prev.map((p) => (p.project_id === selectedProject.project_id ? updated : p)),
      );
    } catch (err: any) {
      toast({
        title: "Error",
        description: err.message || "Failed to assign tasks",
        variant: "destructive",
      });
    } finally {
      setIsUpdating(false);
    }
  };

  const handleOpenAssignTasks = async (project: Project) => {
    setSelectedProject(project);
    setTaskList([emptyTask()]);
    setAssignTaskErrors({});
    setIsTaskDialogOpen(true);
    try {
      const normalized = await loadFullProjectDetails(project.project_id);
      setSelectedProject(normalized);
    } catch (err: any) {
      toast({
        title: "Warning",
        description: "Failed to refresh member list, using local data.",
        variant: "destructive",
      });
    }
  };

  const handleView = async (projectId: number) => {
    // Immediately show whatever we already have locally so the dialog isn't blank
    const localProject =
      projects.find((p) => p.project_id === projectId) || null;
    setSelectedProject(localProject);
    setIsLoadingDetails(true);
    setIsViewDialogOpen(true);
    try {
      const normalized = await loadFullProjectDetails(projectId);
      setSelectedProject(normalized);
      // ✅ Update the main projects list so the card counts are also refreshed
      setProjects((prev) =>
        prev.map((p) => (p.project_id === projectId ? normalized : p)),
      );
    } catch (err: any) {
      // Keep showing the local data on error instead of closing the dialog
      if (!localProject) {
        setIsViewDialogOpen(false);
      }
      toast({
        title: "Error",
        description: err.message || "Failed to load project details",
        variant: "destructive",
      });
    } finally {
      setIsLoadingDetails(false);
    }
  };

  const handleTaskStatusChange = async (
    projectId: number,
    taskId: number,
    status: string,
  ) => {
    try {
      // Find the project and task from the CURRENT list or selectedProject to get metadata
      const project = projects.find(p => p.project_id === projectId) || (selectedProject?.project_id === projectId ? selectedProject : null);
      if (!project) throw new Error("Project context not found");

      const taskObj: any = project.tasks?.find(t => (t.task_id === taskId || t.id === taskId));

      // ── LOCK OVERDUE STATUS (backend `is_overdue` + IST fallback) ──
      // If task is currently overdue, don't allow status change from Project row dropdown
      const isCurrentlyOverdue = resolveTaskOverdue(taskObj, {
        todayISTOverride: syncedTodayYMD,
      });

      if (isCurrentlyOverdue) {
        toast({
          title: "Status Locked",
          description: "Overdue tasks cannot be changed to any other status.",
          variant: "destructive",
        });
        return;
      }

      // Map UI status back to backend-friendly status
      const lowStatus = status.toLowerCase().replace(/-/g, " ").replace(/_/g, " ").trim();
      let backendStatus = status;

      if (lowStatus === "todo" || lowStatus === "pending") {
        backendStatus = "Pending";
      } else if (lowStatus === "in progress" || lowStatus === "inprogress") {
        backendStatus = "In Progress";
      } else if (lowStatus === "completed" || lowStatus === "complete") {
        backendStatus = "Completed";
      } else if (lowStatus === "cancelled" || lowStatus === "canceled") {
        backendStatus = "Cancelled";
      } else if (lowStatus === "overdue") {
        backendStatus = "Overdue";
      }

      await apiService.updateProjectTaskStatus(projectId, taskId, backendStatus, {
        title: taskObj?.task_name || taskObj?.title || "Project Task",
        assigned_to: taskObj?.assigned_to || taskObj?.user_id || null,
        description: taskObj?.description || "",
        priority: taskObj?.priority || "Medium"
      });
      toast({ title: "Success", description: "Task status updated" });
      fetchProjects();

      // Also update selected project if open
      if (selectedProject && selectedProject.project_id === projectId) {
        const updated = await loadFullProjectDetails(projectId);
        setSelectedProject(updated);
      }
    } catch (err: any) {
      toast({
        title: "Error",
        description: err.message || "Failed to update task status",
        variant: "destructive",
      });
    }
  };

  const handleOpenReassign = (task: ProjectTask, projectId: number) => {
    // Ensure we have the project members for the select
    const proj = projects.find((p) => p.project_id === projectId);
    if (proj) setSelectedProject(proj);

    setTaskToReassign({ task, projectId });
    setReassignForm({
      assigned_to: String(task.assigned_to || ""),
      status: task.status || "pending",
    });
    setIsReassignDialogOpen(true);
  };

  const handleReassignTask = async () => {
    if (!taskToReassign) return;
    const { task, projectId } = taskToReassign;
    const taskId = task.task_id ?? task.id ?? 0;

    setIsUpdating(true);
    try {
      // Create a complete payload for the generic task update to satisfy backend requirements
      const payload = {
        title: task.task_name || "Task",
        description: task.description || "",
        status: reassignForm.status,
        assigned_to: Number(reassignForm.assigned_to),
        project_id: projectId,
        start_date: task.start_date || null,
        due_date: task.due_date || null,
        priority: task.priority || "Medium"
      };

      // Use apiService which handles company_slug and auth headers correctly
      await apiService.updateTask(taskId, payload);

      // 2. Also call the specific project task status endpoint to ensure project-level sync 
      if (reassignForm.status !== task.status) {
        try {
          await apiService.updateProjectTaskStatus(
            projectId,
            taskId,
            reassignForm.status,
          );
        } catch (_) {
          // Swallow status-specific errors if the main update succeeded
        }
      }

      toast({ title: "Success", description: "Task updated successfully" });
      setIsReassignDialogOpen(false);
      fetchProjects();

      if (selectedProject && selectedProject.project_id === projectId) {
        const updated = await loadFullProjectDetails(projectId);
        setSelectedProject(updated);
      }
    } catch (err: any) {
      toast({
        title: "Error",
        description: err.message || "Failed to update task",
        variant: "destructive",
      });
    } finally {
      setIsUpdating(false);
    }
  };

  const handleProjectStatusChange = async (
    projectId: number,
    status: string,
  ) => {
    try {
      const project = projects.find((p) => p.project_id === projectId);
      if (!project) throw new Error("Project not found");

      const rawProject = project as any;

      const lowStatus = status.toLowerCase().replace(/-/g, " ").replace(/_/g, " ").trim();
      let backendStatus = status;

      if (lowStatus === "todo" || lowStatus === "pending" || lowStatus === "planned") {
        backendStatus = "planned";
      } else if (lowStatus === "in progress" || lowStatus === "inprogress" || lowStatus === "active") {
        backendStatus = "in_progress";
      } else if (lowStatus === "completed" || lowStatus === "complete") {
        backendStatus = "completed";
      } else if (lowStatus === "cancelled" || lowStatus === "canceled") {
        backendStatus = "cancelled";
      } else if (lowStatus === "archived") {
        backendStatus = "archived";
      }

      // Try PATCH first (status-only, no field requirements)
      // If backend doesn't support PATCH, fall back to full PUT
      try {
        await apiService.patchProjectStatus(projectId, backendStatus);
      } catch (patchErr: any) {
        // If PATCH not supported (405) or any other error, try full PUT
        // Resolve person_in_charge from every possible field the API may return
        const picId =
          rawProject.person_in_charge_id ??
          rawProject.person_in_charge ??
          rawProject.pic_id ??
          rawProject.created_by ??
          null;

        // Spread all raw fields so no backend-required field is lost,
        // then override the ones we control. Remove nested objects the API doesn't expect.
        const payload = {
          ...rawProject,
          project_id: projectId,
          name: project.name,
          description: project.description || "",
          start_date: project.start_date ? project.start_date.split("T")[0] : null,
          end_date: project.end_date ? project.end_date.split("T")[0] : null,
          status: backendStatus,
          person_in_charge: picId,
          members: undefined,
          tasks: undefined,
          meetings: undefined,
        };

        await apiService.updateProject(projectId, payload);
      }

      toast({
        title: "Success",
        description: `Project status updated to ${statusLabel(status)}`,
      });
      fetchProjects();
    } catch (err: any) {
      console.error("Project status update error:", err);
      toast({
        title: "Error",
        description: err.message || "Failed to update project status",
        variant: "destructive",
      });
    }
  };

  const handleToggleProjectActive = async (
    projectId: number,
    isActive: boolean,
  ) => {
    try {
      await apiService.updateProjectStatus(projectId, isActive);
      toast({
        title: "Success",
        description: isActive ? "Project activated" : "Project deactivated",
      });
      fetchProjects();
    } catch (err: any) {
      toast({
        title: "Error",
        description: err.message || "Failed to update project status",
        variant: "destructive",
      });
    }
  };

  const handleViewTask = (task: ProjectTask) => {
    setViewingTask(task);
    setIsViewTaskDialogOpen(true);
  };

  const handleDeleteTask = async (task: ProjectTask, projectId: number) => {
    if (!confirm(`Are you sure you want to delete task "${task.task_name}"?`))
      return;
    try {
      await apiService.deleteTask(task.task_id ?? task.id ?? 0);
      toast({ title: "Success", description: "Task deleted successfully" });
      fetchProjects();
      if (selectedProject?.project_id === projectId) {
        loadFullProjectDetails(projectId);
      }
    } catch (err: any) {
      toast({
        title: "Error",
        description: err.message || "Failed to delete task",
        variant: "destructive",
      });
    }
  };

  const handlePassTask = async () => {
    if (!passingTask || !passForm.new_assignee_id) return;
    setIsUpdating(true);
    try {
      await apiService.passTask(passingTask.task_id ?? passingTask.id ?? 0, {
        new_assignee_id: parseInt(passForm.new_assignee_id),
        note: passForm.note,
      });
      toast({ title: "Success", description: "Task passed successfully" });
      setIsPassTaskDialogOpen(false);
      fetchProjects();
      if (selectedProject) loadFullProjectDetails(selectedProject.project_id);
    } catch (err: any) {
      toast({
        title: "Error",
        description: err.message || "Failed to pass task",
        variant: "destructive",
      });
    } finally {
      setIsUpdating(false);
    }
  };

  const handleUpdateTask = async () => {
    if (!editingTask) return;
    setIsUpdating(true);
    try {
      await apiService.updateTask(editingTask.task_id ?? editingTask.id ?? 0, {
        task_name: editingTask.task_name,
        description: editingTask.description,
        start_date: editingTask.start_date,
        due_date: editingTask.due_date,
        status: editingTask.status,
        assigned_to: editingTask.assigned_to,
      });
      toast({ title: "Success", description: "Task updated successfully" });
      setIsEditTaskDialogOpen(false);
      fetchProjects();
      if (selectedProject) loadFullProjectDetails(selectedProject.project_id);
    } catch (err: any) {
      toast({
        title: "Error",
        description: err.message || "Failed to update task",
        variant: "destructive",
      });
    } finally {
      setIsUpdating(false);
    }
  };



  const canManageProjects =
    ["admin", "hr", "manager"].includes(normalizeRole(user?.role));

  // ─────────────────────────────────────────
  // Render
  // ─────────────────────────────────────────
  return (
    <div className="w-full space-y-6">
      {/* ── Header Card ── */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 shadow-md border-2 border-[#000000]">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="flex items-center gap-4">
            <div className="h-12 w-12 rounded-2xl bg-violet-600 flex items-center justify-center flex-shrink-0 shadow-md shadow-violet-200 dark:shadow-violet-900">
              <FolderKanban className="h-6 w-6 text-white" />
            </div>
            <div>
              <h1 style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "30px", fontWeight: "bold" }}>
                Project Management
              </h1>
              <p style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }} className="mt-0.5">
                Build teams, assign tasks, and track progress.
              </p>
            </div>
          </div>
          {canManageProjects && (
            <Button
              className="gap-2 rounded-full bg-violet-600 hover:bg-violet-700 text-white shadow-md shadow-violet-200 dark:shadow-violet-900"
              onClick={() => {
                resetForm();
                setIsCreateDialogOpen(true);
              }}
            >
              <Plus className="h-5 w-5" />
              <span className="hidden sm:inline">New Project</span>
              <span className="sm:hidden">New</span>
            </Button>
          )}
        </div>
        <div className="flex flex-col sm:flex-row gap-3 mt-4">
          <div className="relative max-w-sm flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search projects..."
              className="pl-9 rounded-xl"
              style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-[160px] rounded-xl h-10" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>
              <SelectValue placeholder="Filter by status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Projects</SelectItem>
              <SelectItem value="Pending">Pending</SelectItem>
              <SelectItem value="In Progress">In Progress</SelectItem>
              <SelectItem value="Completed">Completed</SelectItem>
              <SelectItem value="Cancelled">Cancelled</SelectItem>
              <SelectItem value="Archived">Archived</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* ── Stats ── */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4 w-full items-stretch auto-rows-fr">
        {[
          {
            label: "Total Projects",
            value: filteredProjects.length,
            icon: FolderKanban,
            iconColor: "text-violet-600",
            iconBg: "bg-violet-100",
          },
          {
            label: "Planned",
            value: filteredProjects.filter(
              (p) => normalizeStatus(p.status) === "Pending"
            ).length,
            icon: Briefcase,
            iconColor: "text-amber-600",
            iconBg: "bg-amber-100",
          },
          {
            label: "In Progress",
            value: filteredProjects.filter(
              (p) => normalizeStatus(p.status) === "In Progress",
            ).length,
            icon: Clock,
            iconColor: "text-blue-600",
            iconBg: "bg-blue-100",
          },

          {
            label: "Complete",
            value: filteredProjects.filter(
              (p) => normalizeStatus(p.status) === "Completed",
            ).length,
            icon: CheckCircle2,
            iconColor: "text-emerald-600",
            iconBg: "bg-emerald-100",
          },
          {
            label: "Cancelled",
            value: filteredProjects.filter(
              (p) => normalizeStatus(p.status) === "Cancelled",
            ).length,
            icon: XCircle,
            iconColor: "text-slate-600",
            iconBg: "bg-slate-100",
          },
          {
            label: "Archived",
            value: filteredProjects.filter(
              (p) => normalizeStatus(p.status) === "Archived",
            ).length,
            icon: ArchiveIcon,
            iconColor: "text-yellow-600",
            iconBg: "bg-yellow-100",
          },
        ].map((s, i) => (
          <SummaryCard
            key={i}
            title={s.label}
            value={s.value}
            icon={s.icon}
            iconColor={s.iconColor}
            iconBg={s.iconBg}
            className="h-full [&>div]:p-4 xl:[&>div]:p-5 [&_h3]:text-[13px] xl:[&_h3]:text-[14px]"
          />
        ))}
      </div>

      {/* ── Projects Grid ── */}
      {isLoading ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 className="h-8 w-8 animate-spin text-violet-500" />
        </div>
      ) : filteredProjects.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 text-slate-400">
          <FolderKanban className="h-14 w-14 mb-3 opacity-20" />
          <p className="text-sm font-medium">No projects found</p>
          {canManageProjects && (
            <Button
              variant="outline"
              className="mt-4 gap-1"
              onClick={() => {
                resetForm();
                setIsCreateDialogOpen(true);
              }}
            >
              <Plus className="h-5 w-5" /> Create your first project
            </Button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4">
          {paginatedProjects.map((project) => (
            <ProjectCard
              key={project.project_id}
              project={project}
              canManageProjects={canManageProjects}
              isDeleting={isDeleting}
              onEdit={() => {
                setSelectedProject(project);
                setFormData({
                  name: project.name,
                  description: project.description || "",
                  start_date: project.start_date?.split("T")[0] || "",
                  end_date: project.end_date?.split("T")[0] || "",
                  status: normalizeStatus(project.status),
                  person_in_charge_id: String(project.person_in_charge_id || project.pic_id || ""),
                });
                setIsEditDialogOpen(true);
              }}
              onDelete={() => handleDelete(project.project_id)}
              onManageMembers={async () => {
                setSelectedProject(project);
                setSelectedMemberIds([]);
                setMemberSearch("");
                setIsMemberDialogOpen(true);
                // Load full project details to get the members list
                try {
                  const full = await loadFullProjectDetails(project.project_id);
                  setSelectedProject(full);
                } catch (error) {
                  console.error("Failed to load project members:", error);
                }
              }}
              onRemoveMembers={async () => {
                setSelectedProject(project);
                setIsRemoveMemberDialogOpen(true);
                // Load full project details to get the members list
                try {
                  const full = await loadFullProjectDetails(project.project_id);
                  setSelectedProject(full);
                } catch (error) {
                  console.error("Failed to load project members:", error);
                }
              }}
              onRemoveMember={(userId) => {
                setSelectedProject(project);
                // Pass the project_id directly to avoid race condition with async setState
                handleRemoveMember(userId, project.project_id);
              }}
              onAssignTasks={() => handleOpenAssignTasks(project)}
              onTaskStatusChange={handleTaskStatusChange}
              onProjectStatusChange={handleProjectStatusChange}
              onToggleActive={(pid, isActive) =>
                handleToggleProjectActive(pid, isActive)
              }
              onView={() => handleView(project.project_id)}
              onReassignTask={handleOpenReassign}
              onViewTask={handleViewTask}
              onEditTask={(t) => {
                setEditingTask(t);
                setIsEditTaskDialogOpen(true);
              }}
              onDeleteTask={handleDeleteTask}
              onPassTask={(t) => {
                setPassingTask(t);
                setPassForm({ new_assignee_id: "", note: "" });
                setIsPassTaskDialogOpen(true);
              }}
            />
          ))}
        </div>
      )}

      {/* ── Pagination ── */}
      {filteredProjects.length > itemsPerPage && (
        <div className="flex items-center justify-between bg-white dark:bg-slate-900 px-6 py-4 rounded-2xl border-2 border-[#000000] shadow-sm mt-4">
          <div className="flex items-center gap-2">
            <p className="text-sm font-medium text-slate-500">
              Showing <span className="text-slate-900 dark:text-white">{(currentPage - 1) * itemsPerPage + 1}</span> to{" "}
              <span className="text-slate-900 dark:text-white">
                {Math.min(currentPage * itemsPerPage, filteredProjects.length)}
              </span>{" "}
              of <span className="text-slate-900 dark:text-white">{filteredProjects.length}</span> projects
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              disabled={currentPage === 1}
              className="rounded-xl border-2 border-[#000000] font-bold h-9 hover:bg-slate-50 disabled:opacity-50"
            >
              Previous
            </Button>
            <div className="flex items-center gap-1 mx-2">
              {Array.from({ length: totalPages }, (_, i) => i + 1).map((page) => {
                // Show first page, last page, and pages around current page
                if (
                  page === 1 ||
                  page === totalPages ||
                  (page >= currentPage - 1 && page <= currentPage + 1)
                ) {
                  return (
                    <Button
                      key={page}
                      variant={currentPage === page ? "default" : "outline"}
                      size="sm"
                      onClick={() => setCurrentPage(page)}
                      className={`h-9 w-9 rounded-xl border-2 border-[#000000] font-bold ${currentPage === page
                        ? "bg-slate-900 text-white hover:bg-slate-800"
                        : "bg-white text-slate-900 hover:bg-slate-50"
                        }`}
                    >
                      {page}
                    </Button>
                  );
                } else if (
                  (page === currentPage - 2 && page > 1) ||
                  (page === currentPage + 2 && page < totalPages)
                ) {
                  return (
                    <span key={page} className="text-slate-400 font-bold px-1">
                      ...
                    </span>
                  );
                }
                return null;
              })}
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages}
              className="rounded-xl border-2 border-[#000000] font-bold h-9 hover:bg-slate-50 disabled:opacity-50"
            >
              Next
            </Button>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════
          PROJECT DETAILS DIALOG
         ══════════════════════════════════════ */}
      <Dialog open={isViewDialogOpen} onOpenChange={setIsViewDialogOpen}>
        <DialogContent className="max-w-7xl max-h-[95vh] overflow-y-auto rounded-3xl border-0 shadow-2xl p-0 min-w-0">
          <div className="bg-gradient-to-br from-violet-600 to-indigo-700 p-8 text-white relative">
            <div className="flex items-center gap-4 mb-4">
              <div className="h-14 w-14 rounded-2xl bg-white/20 backdrop-blur-md flex items-center justify-center shadow-lg">
                <FolderKanban className="h-8 w-8 text-white" />
              </div>
              <div>
                <h2 className="text-3xl font-bold tracking-tight">
                  {selectedProject?.name}
                </h2>
                <div className="flex items-center gap-2 mt-1">
                  <Badge
                    className={`${statusColor(selectedProject?.status || "")} border-0 shadow-sm px-3 py-0.5 rounded-full text-xs font-bold uppercase tracking-wider`}
                  >
                    {statusLabel(selectedProject?.status || "")}
                  </Badge>
                  <span className="text-white/60 text-xs flex items-center gap-1">
                    <CalendarDays className="h-5 w-5" />
                    {selectedProject?.start_date
                      ? formatCalendarYMD(
                        selectedProject.start_date,
                        "MMM dd, yyyy",
                        "N/A",
                      )
                      : "N/A"}{" "}
                    -{" "}
                    {selectedProject?.end_date
                      ? formatCalendarYMD(
                        selectedProject.end_date,
                        "MMM dd, yyyy",
                        "N/A",
                      )
                      : "N/A"}
                  </span>
                </div>
              </div>
            </div>
            <p className="text-white/80 leading-relaxed text-sm max-w-2xl">
              {selectedProject?.description || "No description provided."}
            </p>
          </div>

          <div className="p-8 space-y-8 bg-slate-50 dark:bg-slate-950">
            {isLoadingDetails ? (
              <div className="flex flex-col items-center justify-center py-20 gap-4">
                <div className="relative">
                  <div className="h-16 w-16 rounded-full border-4 border-violet-100 dark:border-violet-900 animate-pulse"></div>
                  <Loader2 className="h-16 w-16 animate-spin text-violet-600 absolute top-0 left-0" />
                </div>
                <p className="text-slate-500 font-medium animate-pulse">
                  Fetching project details...
                </p>
              </div>
            ) : (
              <>
                {/* Project Overview Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border-2 border-[#000000] shadow-sm flex items-center gap-3">
                    <div className="h-10 w-10 rounded-xl bg-amber-100 dark:bg-amber-900/30 flex items-center justify-center text-amber-600">
                      <User className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[10px] text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider">
                        In Charge
                      </p>
                      <p className="text-sm font-bold text-slate-800 dark:text-slate-200 truncate">
                        {selectedProject?.person_in_charge_name ||
                          selectedProject?.pic_name ||
                          "Not assigned"}
                      </p>
                    </div>
                  </div>
                  <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border-2 border-[#000000] shadow-sm flex items-center gap-3">
                    <div className="h-10 w-10 rounded-xl bg-blue-100 dark:bg-blue-900/30 flex items-center justify-center text-blue-600">
                      <Users className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[10px] text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider">
                        Members
                      </p>
                      <p className="text-sm font-bold text-slate-800 dark:text-slate-200 truncate">
                        {selectedProject?.member_count ??
                          selectedProject?.members?.length ??
                          0}
                      </p>
                    </div>
                  </div>
                  <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border-2 border-[#000000] shadow-sm flex items-center gap-3">
                    <div className="h-10 w-10 rounded-xl bg-violet-100 dark:bg-violet-900/30 flex items-center justify-center text-violet-600">
                      <ClipboardList className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[10px] text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider">
                        Tasks
                      </p>
                      <p className="text-sm font-bold text-slate-800 dark:text-slate-200 truncate">
                        {selectedProject?.task_count ??
                          selectedProject?.tasks?.length ??
                          0}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Team Section */}
                <section>
                  <div className="flex items-center justify-between mb-4">
                    <h3 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <Users className="h-5 w-5 text-blue-500" />
                      Team Members
                      <span className="bg-blue-100 dark:bg-blue-900/30 text-blue-600 text-[10px] px-2 py-0.5 rounded-full ml-1">
                        {selectedProject?.members?.length || 0}
                      </span>
                    </h3>
                    {/* Team Lead: Add member button in the view dialog */}
                    {(() => {
                      const role = normalizeRole(user?.role);
                      const isPIC = String(user?.id) === String(selectedProject?.person_in_charge_id || selectedProject?.pic_id);
                      const isMember = selectedProject?.members?.some(m => String(m.user_id) === String(user?.id));
                      if (role === 'team_lead' && (isPIC || isMember)) {
                        return (
                          <Button
                            size="sm"
                            className="rounded-full bg-blue-600 hover:bg-blue-700 text-white gap-1.5 h-8 px-3 text-xs shadow-md"
                            onClick={() => {
                              setIsViewDialogOpen(false);
                              if (selectedProject) {
                                setSelectedMemberIds([]);
                                setMemberSearch("");
                                setIsMemberDialogOpen(true);
                                loadFullProjectDetails(selectedProject.project_id)
                                  .then(full => setSelectedProject(full))
                                  .catch(() => { });
                              }
                            }}
                          >
                            <UserPlus className="h-3.5 w-3.5" /> Add Member
                          </Button>
                        );
                      }
                      return null;
                    })()}
                  </div>
                  {!selectedProject?.members?.length ? (
                    <div className="bg-white dark:bg-slate-900 rounded-2xl p-8 text-center border border-slate-100 dark:border-slate-800 border-dashed">
                      <Users className="h-10 w-10 text-slate-200 mx-auto mb-2" />
                      <p className="text-sm text-slate-400">
                        No members assigned to this project yet.
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                      {selectedProject.members.map((m) => (
                        <div
                          key={m.user_id}
                          className="bg-white dark:bg-slate-900 p-3 rounded-2xl border-2 border-[#000000] shadow-sm flex items-center gap-3 group hover:shadow-md transition-all"
                        >
                          <div className="h-10 w-10 rounded-full bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center text-white font-bold text-sm shadow-sm">
                            {m.name?.[0]?.toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-slate-800 dark:text-slate-200 truncate">
                              {m.name}
                            </p>
                            <p className="text-[10px] text-slate-400 capitalize bg-slate-50 dark:bg-slate-800 px-1.5 py-0.5 rounded-md w-fit mt-0.5 group-hover:bg-blue-50 dark:group-hover:bg-blue-900/20 group-hover:text-blue-600 transition-colors">
                              {m.designation || (m.role && m.role !== "member" ? m.role : "Team Member")}
                            </p>
                          </div>

                          {(() => {
                            const role = normalizeRole(user?.role);
                            const isPIC = String(user?.id) === String(selectedProject?.person_in_charge_id || selectedProject?.pic_id);
                            if (role === 'manager') {
                              return isPIC;
                            }
                            return canManageProjects;
                          })() && (
                              <Button
                                variant="ghost"
                                size="icon"
                                className="ml-auto h-8 w-8 text-slate-300 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-xl transition-all opacity-0 group-hover:opacity-100"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (
                                    confirm(`Remove ${m.name} from this project?`)
                                  ) {
                                    handleRemoveMember(m.user_id);
                                  }
                                }}
                                title="Remove member"
                              >
                                <Trash2 className="h-5 w-5" />
                              </Button>
                            )}
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* Tasks Section */}
                <div className="bg-white dark:bg-slate-900 rounded-3xl border-2 border-[#000000] p-6 shadow-md mx-auto w-full max-w-6xl">
                  <div className="flex items-center justify-between gap-4 mb-6">
                    <div className="flex items-center gap-3">
                      <div className="h-10 w-10 rounded-xl bg-amber-100 flex items-center justify-center">
                        <ClipboardList className="h-6 w-6 text-amber-600" />
                      </div>
                      <h3 className="text-xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
                        Project Tasks
                        <span className="bg-amber-100 dark:bg-amber-900/30 text-amber-600 text-[10px] px-2 py-0.5 rounded-full ml-1">
                          {selectedProject?.tasks?.length || 0}
                        </span>
                      </h3>
                    </div>
                    {(() => {
                      const role = normalizeRole(user?.role);
                      const isPIC = String(user?.id) === String(selectedProject?.person_in_charge_id || selectedProject?.pic_id);
                      const isMember = selectedProject?.members?.some(m => String(m.user_id) === String(user?.id));
                      if (role === 'manager') {
                        return isPIC || isMember;
                      }
                      return canManageProjects;
                    })() && (
                        <Button
                          size="sm"
                          className="rounded-full bg-amber-500 hover:bg-amber-600 text-white gap-1.5 h-8 px-3 text-xs shadow-md shadow-amber-100 dark:shadow-none"
                          onClick={() => {
                            setIsViewDialogOpen(false);
                            if (selectedProject) handleOpenAssignTasks(selectedProject);
                          }}
                        >
                          <Plus className="h-3.5 w-3.5" /> Assign New Task
                        </Button>
                      )}
                  </div>

                  {!selectedProject?.tasks?.length ? (
                    <div className="bg-white dark:bg-slate-900 rounded-2xl p-8 text-center border border-slate-100 dark:border-slate-800 border-dashed">
                      <ClipboardList className="h-10 w-10 text-slate-200 mx-auto mb-2" />
                      <p className="text-sm text-slate-400">
                        No tasks have been created for this project.
                      </p>
                    </div>
                  ) : (
                    <div className="w-full overflow-x-auto scrollbar-visible rounded-2xl border-2 border-[#000000] shadow-sm">
                      <Table
                        wrapperClassName="w-full max-h-[500px] overflow-auto"
                        className="w-[1100px] table-fixed"
                      >
                        <colgroup>
                          <col className="w-[200px]" />
                          <col className="w-[150px]" />
                          <col className="w-[150px]" />
                          <col className="w-[150px]" />
                          <col className="w-[150px]" />
                          <col className="w-[150px]" />
                          <col className="w-[150px]" />
                        </colgroup>
                        <TableHeader>
                          <TableRow className="bg-slate-50/50 dark:bg-slate-900/50 border-0">
                            <TableHead className="text-[11px] font-bold uppercase tracking-wider text-slate-600 pl-6">
                              Task Details
                            </TableHead>
                            <TableHead className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                              Assignee
                            </TableHead>
                            <TableHead className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                              Assigned By
                            </TableHead>
                            <TableHead className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                              Start Date
                            </TableHead>
                            <TableHead className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                              End Date
                            </TableHead>
                            <TableHead className="text-[11px] font-bold uppercase tracking-wider text-slate-600 text-center">
                              Status
                            </TableHead>
                            <TableHead className="text-[11px] font-bold uppercase tracking-wider text-slate-600 pr-6 text-right">
                              Actions
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {selectedProject.tasks.map((task: any, idx: number) => (
                            <TaskRow
                              key={task.task_id ?? task.id ?? idx}
                              task={task}
                              project={selectedProject}
                              canManageProjects={canManageProjects}
                              onStatusChange={(taskId, status) =>
                                handleTaskStatusChange(
                                  selectedProject.project_id,
                                  taskId,
                                  status,
                                )
                              }
                              onReassign={(t) =>
                                handleOpenReassign(
                                  t,
                                  selectedProject.project_id,
                                )
                              }
                              onView={handleViewTask}
                              onEdit={(t) => {
                                setEditingTask(t);
                                setIsEditTaskDialogOpen(true);
                              }}
                              onPass={(t) => {
                                setPassingTask(t);
                                setPassForm({ new_assignee_id: "", note: "" });
                                setIsPassTaskDialogOpen(true);
                              }}
                              onDelete={(t) => handleDeleteTask(t, selectedProject.project_id)}
                            />
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </div>

                {/* Meetings Section */}
                <section>
                  <div className="flex items-center justify-between mb-4">
                    <h3 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <Video className="h-5 w-5 text-rose-500" />
                      Project Meetings
                      <span className="bg-rose-100 dark:bg-rose-900/30 text-rose-600 text-[10px] px-2 py-0.5 rounded-full ml-1">
                        {selectedProject?.meetings?.length || 0}
                      </span>
                    </h3>
                  </div>

                  {!selectedProject?.meetings?.length ? (
                    <div className="bg-white dark:bg-slate-900 rounded-2xl p-8 text-center border border-slate-100 dark:border-slate-800 border-dashed">
                      <Video className="h-10 w-10 text-slate-200 mx-auto mb-2" />
                      <p className="text-sm text-slate-400">
                        No meetings scheduled for this project.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {selectedProject.meetings.map((meeting) => (
                        <div
                          key={meeting.meeting_id}
                          className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm hover:shadow-md transition-all"
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 mb-1">
                                <p className="text-sm font-bold text-slate-800 dark:text-slate-200 truncate">
                                  {meeting.title}
                                </p>
                                <Badge
                                  variant="outline"
                                  className="text-[10px] uppercase font-bold text-rose-500 border-rose-200 bg-rose-50 dark:bg-rose-900/10"
                                >
                                  Meeting
                                </Badge>
                              </div>
                              {meeting.description && (
                                <p className="text-xs text-slate-400 line-clamp-1 mb-2">
                                  "{meeting.description}"
                                </p>
                              )}
                              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-500">
                                <span className="flex items-center gap-1.5 font-medium">
                                  <CalendarDays className="h-5 w-5" />
                                  {formatInstantInIST(
                                    meeting.start_time,
                                    "dd/MM/yyyy",
                                    "TBD",
                                    { assumeNaiveIST: true },
                                  )}
                                </span>
                                <span className="flex items-center gap-1.5 font-medium">
                                  <Clock className="h-5 w-5" />
                                  {formatInstantInIST(
                                    meeting.start_time,
                                    "hh:mm a",
                                    "--:--",
                                    { assumeNaiveIST: true },
                                  )}
                                </span>
                                {(() => {
                                  const hasReminderField =
                                    (Object.prototype.hasOwnProperty.call(
                                      meeting,
                                      "reminder_minutes",
                                    ) &&
                                      meeting.reminder_minutes !== undefined) ||
                                    (Object.prototype.hasOwnProperty.call(
                                      meeting,
                                      "reminderMinutes",
                                    ) &&
                                      meeting.reminderMinutes !== undefined);
                                  if (!hasReminderField) return null;
                                  const normalizedMinutes =
                                    normalizeMeetingReminderMinutes(
                                      meeting.reminder_minutes ??
                                        meeting.reminderMinutes,
                                    );
                                  const normalizedSentAt =
                                    normalizeMeetingReminderSentAt(
                                      meeting.reminder_sent_at ??
                                        meeting.reminderSentAt,
                                    );
                                  return (
                                    <span className="flex flex-wrap items-center gap-1.5 font-medium text-slate-600 dark:text-slate-300">
                                      <BellRing
                                        className={`h-4 w-4 shrink-0 ${
                                          normalizedMinutes !== null
                                            ? "text-blue-600 dark:text-blue-400"
                                            : "text-slate-400"
                                        }`}
                                      />
                                      <span>
                                        {normalizedMinutes !== null
                                          ? formatReminderDurationLabel(
                                              normalizedMinutes,
                                            )
                                          : "No Reminder"}
                                      </span>
                                      {normalizedSentAt && (
                                        <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                                          (Sent{" "}
                                          {formatInstantInIST(
                                            normalizedSentAt,
                                            "dd MMM, hh:mm a",
                                            "",
                                            { assumeNaiveIST: true },
                                          )}{" "}
                                          IST)
                                        </span>
                                      )}
                                    </span>
                                  );
                                })()}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 flex-shrink-0">
                              {meeting.meeting_url && (
                                <Button
                                  variant="outline"

                                  className="h-8 rounded-full text-xs font-bold border-rose-200 text-rose-600 hover:bg-rose-50 gap-1.5"
                                  onClick={() =>
                                    window.open(meeting.meeting_url, "_blank")
                                  }
                                >
                                  <Video className="h-5 w-5" /> Join Meeting
                                </Button>
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </>
            )}

            <div className="pt-4 flex justify-end">
              <Button
                onClick={() => setIsViewDialogOpen(false)}
                className="rounded-full px-8 bg-slate-900 hover:bg-slate-800 text-white font-bold tracking-tight shadow-lg transition-transform hover:scale-105 active:scale-95"
              >
                Done
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* ══════════════════════════════════════
          CREATE PROJECT DIALOG
         ══════════════════════════════════════ */}
      <Dialog
        open={isCreateDialogOpen}
        onOpenChange={(open) => {
          setIsCreateDialogOpen(open);
          if (!open) setCreateErrors({});
        }}
      >
        <DialogContent className="!flex flex-col w-[calc(100vw-2rem)] max-w-4xl max-h-[90vh] overflow-hidden p-0 gap-0 !rounded-[1.5rem] !border-2 !border-[#858282] shadow-2xl !bg-white dark:!bg-slate-950">
          {/* Dialog Top Header */}
          <DialogHeader className="!p-6 !pr-14 !bg-[#bae6fd] dark:!bg-sky-950/60 !text-slate-900 dark:!text-white !border-b-2 !border-[#858282] w-full min-w-0 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <div className="h-12 w-12 rounded-xl bg-gradient-to-br from-violet-500 to-purple-600 flex items-center justify-center shadow-lg text-white flex-shrink-0">
                <FolderKanban className="h-6 w-6 text-white" />
              </div>
              <div className="min-w-0">
                <DialogTitle className="text-2xl font-bold text-slate-900 dark:text-white">
                  Create New Project
                </DialogTitle>
                <DialogDescription className="text-sm text-slate-700 dark:text-slate-300 mt-1">
                  Set up project details, build your team, and assign initial tasks in one place.
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          <div className="flex-1 min-w-0 w-full overflow-y-auto overflow-x-hidden p-6 space-y-6 bg-white dark:bg-slate-950">
            {/* ── Project Details ── */}
            <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-5 bg-slate-50/50 dark:bg-slate-900/30 space-y-4 min-w-0">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-800 dark:text-slate-200">
                <div className="h-2 w-2 rounded-full bg-gradient-to-r from-violet-500 to-purple-600 shrink-0"></div>
                Project Details
              </div>

              <div className="space-y-4 min-w-0">
                {/* Project Name */}
                <div className="space-y-1.5 min-w-0">
                  <Label htmlFor="cp_name" className="text-xs font-semibold text-slate-700 dark:text-slate-300 inline-flex items-center gap-1">
                    Project Name <span className="text-red-500 font-bold">*</span>
                  </Label>
                  <Input
                    id="cp_name"
                    placeholder="e.g., Website Redesign, Marketing Campaign"
                    value={formData.name}
                    onChange={(e) => {
                      setFormData({ ...formData, name: e.target.value });
                      if (createErrors.name) {
                        setCreateErrors((prev) => ({ ...prev, name: undefined }));
                      }
                    }}
                    aria-invalid={Boolean(createErrors.name)}
                    className={`w-full h-10 text-sm bg-white dark:bg-slate-950 rounded-lg ${
                      createErrors.name
                        ? "border-red-500 ring-1 ring-red-500 focus-visible:ring-red-500 bg-red-50/30 dark:bg-red-950/20"
                        : "border-slate-200 dark:border-slate-800 focus-visible:ring-violet-500"
                    }`}
                  />
                  {createErrors.name && (
                    <p className="text-xs font-medium text-red-600 dark:text-red-400">
                      {createErrors.name}
                    </p>
                  )}
                </div>

                {/* Dates */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 min-w-0">
                  <div className="space-y-1.5 min-w-0">
                    <Label htmlFor="cp_start" className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                      <CalendarDays className="h-3.5 w-3.5 shrink-0 text-violet-500" />
                      <span>Start Date</span>
                      <span className="text-red-500 font-bold">*</span>
                    </Label>
                    <Input
                      id="cp_start"
                      type="date"
                      value={formData.start_date}
                      onChange={(e) => {
                        setFormData({ ...formData, start_date: e.target.value });
                        if (createErrors.start_date || createErrors.end_date) {
                          setCreateErrors((prev) => ({
                            ...prev,
                            start_date: undefined,
                            end_date:
                              prev.end_date === "End date cannot be earlier than start date."
                                ? undefined
                                : prev.end_date,
                          }));
                        }
                      }}
                      aria-invalid={Boolean(createErrors.start_date)}
                      className={`w-full h-10 text-sm bg-white dark:bg-slate-950 rounded-lg ${
                        createErrors.start_date
                          ? "border-red-500 ring-1 ring-red-500 focus-visible:ring-red-500 bg-red-50/30 dark:bg-red-950/20"
                          : "border-slate-200 dark:border-slate-800 focus-visible:ring-violet-500"
                      }`}
                    />
                    {createErrors.start_date && (
                      <p className="text-xs font-medium text-red-600 dark:text-red-400">
                        {createErrors.start_date}
                      </p>
                    )}
                  </div>
                  <div className="space-y-1.5 min-w-0">
                    <Label htmlFor="cp_end" className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                      <CalendarDays className="h-3.5 w-3.5 shrink-0 text-violet-500" />
                      <span>End Date</span>
                      <span className="text-red-500 font-bold">*</span>
                    </Label>
                    <Input
                      id="cp_end"
                      type="date"
                      value={formData.end_date}
                      onChange={(e) => {
                        setFormData({ ...formData, end_date: e.target.value });
                        if (createErrors.end_date) {
                          setCreateErrors((prev) => ({ ...prev, end_date: undefined }));
                        }
                      }}
                      aria-invalid={Boolean(createErrors.end_date)}
                      className={`w-full h-10 text-sm bg-white dark:bg-slate-950 rounded-lg ${
                        createErrors.end_date
                          ? "border-red-500 ring-1 ring-red-500 focus-visible:ring-red-500 bg-red-50/30 dark:bg-red-950/20"
                          : "border-slate-200 dark:border-slate-800 focus-visible:ring-violet-500"
                      }`}
                    />
                    {createErrors.end_date && (
                      <p className="text-xs font-medium text-red-600 dark:text-red-400">
                        {createErrors.end_date}
                      </p>
                    )}
                  </div>
                </div>

                {/* Description */}
                <div className="space-y-1.5 min-w-0">
                  <Label htmlFor="cp_desc" className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Description <span className="text-slate-400 font-normal">(optional)</span>
                  </Label>
                  <Textarea
                    id="cp_desc"
                    placeholder="Describe project objectives, key milestones, and deliverables..."
                    rows={3}
                    value={formData.description}
                    onChange={(e) =>
                      setFormData({ ...formData, description: e.target.value })
                    }
                    className="w-full min-w-0 text-sm bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 rounded-lg resize-none focus-visible:ring-violet-500"
                  />
                </div>
              </div>
            </div>

            {/* ── Build Your Team ── */}
            <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-5 bg-slate-50/50 dark:bg-slate-900/30 space-y-3.5 min-w-0">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-800 dark:text-slate-200">
                  <div className="h-2 w-2 rounded-full bg-gradient-to-r from-violet-500 to-purple-600"></div>
                  Build Your Team
                  {selectedMemberIds.length > 0 && (
                    <Badge className="bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300 border-0 text-xs font-medium">
                      {selectedMemberIds.length} selected
                    </Badge>
                  )}
                </div>
                {filteredMemberOptions.length > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 text-xs text-blue-600 dark:text-blue-400 hover:text-blue-700 hover:bg-blue-50 dark:hover:bg-blue-950/30 px-2 font-medium"
                    onClick={() => {
                      const allIds = filteredMemberOptions.map((m) => m.user_id);
                      const allSelected = allIds.every((id) => selectedMemberIds.includes(id));
                      if (allSelected) {
                        setSelectedMemberIds((prev) => prev.filter((id) => !allIds.includes(id)));
                      } else {
                        setSelectedMemberIds((prev) => Array.from(new Set([...prev, ...allIds])));
                      }
                    }}
                  >
                    {filteredMemberOptions.every((m) => selectedMemberIds.includes(m.user_id))
                      ? "Deselect All Filtered"
                      : "Select All Filtered"}
                  </Button>
                )}
              </div>

              {/* Search Bar */}
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <Input
                  placeholder="Search team members by name or role..."
                  className="pl-9 pr-8 h-9 text-sm bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800 rounded-lg focus-visible:ring-blue-500"
                  value={memberSearch}
                  onChange={(e) => setMemberSearch(e.target.value)}
                />
                {memberSearch && (
                  <button
                    type="button"
                    onClick={() => setMemberSearch("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {/* Selected Members Badges Preview */}
              {selectedMemberIds.length > 0 && (
                <div className="flex flex-wrap gap-1.5 p-2.5 bg-white dark:bg-slate-950 rounded-lg border border-slate-200 dark:border-slate-800 max-h-24 overflow-y-auto">
                  {assignableEmployees
                    .filter((emp) => selectedMemberIds.includes(emp.user_id))
                    .map((emp) => (
                      <span
                        key={emp.user_id}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 max-w-full"
                      >
                        <span className="h-4 w-4 shrink-0 rounded-full bg-blue-500 text-white text-[9px] flex items-center justify-center font-bold">
                          {emp.name?.[0]?.toUpperCase()}
                        </span>
                        <span className="truncate">{emp.name}</span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleMember(emp.user_id);
                          }}
                          className="shrink-0 text-blue-400 hover:text-blue-700 dark:hover:text-blue-200 ml-0.5"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                </div>
              )}

              {/* Scrollable Employee Grid List */}
              <div className="max-h-48 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-slate-950 p-1.5 shadow-inner">
                {filteredMemberOptions.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-6 text-slate-400 gap-1.5">
                    <Users className="h-6 w-6 opacity-30" />
                    <p className="text-xs">No team members match "{memberSearch}"</p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {filteredMemberOptions.map((emp) => {
                      const isChecked = selectedMemberIds.includes(emp.user_id);
                      return (
                        <label
                          key={emp.user_id}
                          className={`flex items-center gap-2.5 p-2 rounded-lg cursor-pointer transition-all border ${isChecked
                            ? "bg-blue-50/70 dark:bg-blue-950/30 border-blue-200 dark:border-blue-800/60"
                            : "bg-white dark:bg-slate-950 border-transparent hover:bg-slate-50 dark:hover:bg-slate-900"
                            }`}
                        >
                          <Checkbox
                            checked={isChecked}
                            onCheckedChange={() => toggleMember(emp.user_id)}
                            className="data-[state=checked]:bg-blue-600 data-[state=checked]:border-blue-600 rounded"
                          />
                          <div className="h-7 w-7 rounded-full bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center text-xs font-bold text-white flex-shrink-0 shadow-sm">
                            {emp.name?.[0]?.toUpperCase()}
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                              {emp.name}
                            </p>
                            {(emp.role || emp.department) && (
                              <p className="text-[10px] text-slate-400 truncate capitalize">
                                {[emp.role, emp.department].filter(Boolean).join(" · ")}
                              </p>
                            )}
                          </div>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* ── Assign Initial Tasks ── */}
            <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-5 bg-slate-50/50 dark:bg-slate-900/30 space-y-4 min-w-0">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-800 dark:text-slate-200">
                  <div className="h-2 w-2 rounded-full bg-gradient-to-r from-violet-500 to-purple-600 shrink-0"></div>
                  Assign Initial Tasks{" "}
                  <span className="text-slate-400 font-normal text-xs">
                    (Optional)
                  </span>
                </div>
                {taskList.length > 0 && (
                  <Badge className="bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300 border-0 text-xs font-medium">
                    {taskList.filter((t) => t.task_name.trim()).length} of {taskList.length} configured
                  </Badge>
                )}
              </div>

              <TaskFormSection
                taskList={taskList}
                assignableEmployees={assignableEmployees.filter(
                  (emp) =>
                    selectedMemberIds.includes(emp.user_id) ||
                    String(emp.user_id) === String(user?.id)
                )}
                updateTaskRow={updateTaskRow}
                toggleTaskAssignee={toggleTaskAssignee}
                removeTaskRow={removeTaskRow}
                addTaskRow={addTaskRow}
                taskErrors={createErrors.tasks}
              />
            </div>
          </div>

          {/* Dialog Footer */}
          <DialogFooter className="dialog-footer !px-6 !py-4 bg-slate-50/80 dark:bg-slate-900/80 border-t-2 border-[#858282]/30 dark:border-slate-800 flex items-center justify-end gap-3 shrink-0">
            <Button
              type="button"
              variant="outline"
              onClick={() => setIsCreateDialogOpen(false)}
              className="rounded-xl px-5 h-10 text-sm font-medium"
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={handleCreate}
              disabled={isCreating}
              className="rounded-xl px-6 h-10 text-sm font-medium bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-700 hover:to-indigo-700 text-white shadow-md shadow-violet-500/20"
            >
              {isCreating ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Creating Project...
                </>
              ) : (
                <>
                  <Plus className="mr-1.5 h-4 w-4" /> Create Project
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ══════════════════════════════════════
          EDIT PROJECT DIALOG
          ...
          (lines 1060-1218 omitted for brevity, but I should be careful)
          Actually, I need to update the TaskFormSection call in the ASSIGN TASKS DIALOG as well.

            {/* ══════════════════════════════════════
          EDIT PROJECT DIALOG
         ══════════════════════════════════════ */}
      <Dialog open={isEditDialogOpen} onOpenChange={setIsEditDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Edit className="h-5 w-5 text-blue-500" /> Edit Project
            </DialogTitle>
            <DialogDescription>
              Update details for: {selectedProject?.name}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            <div className="space-y-1.5">
              <Label className="inline-flex items-center gap-1">
                Project Name <span className="text-red-500 font-bold">*</span>
              </Label>
              <Input
                value={formData.name}
                onChange={(e) =>
                  setFormData({ ...formData, name: e.target.value })
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label>Description</Label>
              <Textarea
                rows={3}
                value={formData.description}
                onChange={(e) =>
                  setFormData({ ...formData, description: e.target.value })
                }
              />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label className="text-[11px] font-bold text-slate-500 uppercase tracking-tight pl-1">Start Date</Label>
                <Input
                  type="date"
                  className="h-12 rounded-xl text-sm shadow-inner"
                  value={formData.start_date}
                  onChange={(e) =>
                    setFormData({ ...formData, start_date: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-[11px] font-bold text-slate-500 uppercase tracking-tight pl-1">End Date</Label>
                <Input
                  type="date"
                  className="h-12 rounded-xl text-sm shadow-inner"
                  value={formData.end_date}
                  onChange={(e) =>
                    setFormData({ ...formData, end_date: e.target.value })
                  }
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>Update Status</Label>
              <Select
                value={formData.status}
                onValueChange={(v) =>
                  setFormData({ ...formData, status: v })
                }
              >
                <SelectTrigger className="h-10 rounded-xl">
                  <SelectValue placeholder="Update Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Pending">
                    <span className="flex items-center gap-2 text-amber-600">
                      <Clock className="h-4 w-4" /> Pending
                    </span>
                  </SelectItem>
                  <SelectItem value="In Progress">
                    <span className="flex items-center gap-2 text-blue-600">
                      <Clock className="h-4 w-4" /> In Progress
                    </span>
                  </SelectItem>
                  <SelectItem value="Completed">
                    <span className="flex items-center gap-2 text-emerald-600">
                      <CheckCircle2 className="h-4 w-4" /> Completed
                    </span>
                  </SelectItem>
                  <SelectItem value="Archived">
                    <span className="flex items-center gap-2 text-slate-600">
                      <FolderKanban className="h-4 w-4" /> Archived
                    </span>
                  </SelectItem>
                  <SelectItem value="Cancelled">
                    <span className="flex items-center gap-2 text-red-600 font-bold uppercase text-[10px]">
                      <XCircle className="h-4 w-4" /> Cancelled
                    </span>
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setIsEditDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button onClick={handleUpdate} disabled={isUpdating}>
              {isUpdating && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Update Project
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ══════════════════════════════════════
          MANAGE MEMBERS DIALOG
         ══════════════════════════════════════ */}
      <Dialog open={isMemberDialogOpen} onOpenChange={setIsMemberDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Users className="h-5 w-5 text-blue-500" /> Manage Team Members
            </DialogTitle>
            <DialogDescription>
              Add or remove members from: {selectedProject?.name}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  placeholder="Search employees to add..."
                  className="pl-8 h-9 text-sm"
                  value={memberSearch}
                  onChange={(e) => setMemberSearch(e.target.value)}
                />
              </div>
              <div className="max-h-44 overflow-y-auto border border-slate-200 dark:border-slate-700 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
                {filteredMemberOptions.filter(
                  (e) =>
                    !selectedProject?.members?.some(
                      (m) => m.user_id === e.user_id,
                    ),
                ).length === 0 ? (
                  <p className="text-xs text-center text-slate-400 py-4">
                    No employees found to add
                  </p>
                ) : (
                  filteredMemberOptions
                    .filter(
                      (e) =>
                        !selectedProject?.members?.some(
                          (m) => m.user_id === e.user_id,
                        ),
                    )
                    .map((emp) => (
                      <label
                        key={emp.user_id}
                        className="flex items-center gap-3 px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-900 cursor-pointer transition-colors"
                      >
                        <Checkbox
                          checked={selectedMemberIds.includes(emp.user_id)}
                          onCheckedChange={() => toggleMember(emp.user_id)}
                          className="data-[state=checked]:bg-blue-600 data-[state=checked]:border-blue-600"
                        />
                        <div className="h-6 w-6 rounded-full bg-gradient-to-br from-blue-400 to-indigo-500 flex items-center justify-center text-[10px] font-bold text-white flex-shrink-0">
                          {emp.name?.[0]?.toUpperCase()}
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium text-slate-800 dark:text-slate-200 truncate">
                            {emp.name}
                          </p>
                          {emp.role && (
                            <p className="text-xs text-slate-400 truncate capitalize">
                              {emp.role}
                            </p>
                          )}
                        </div>
                      </label>
                    ))
                )}
              </div>
              <div className="pt-2">
                <Button
                  onClick={handleAddMember}
                  disabled={selectedMemberIds.length === 0}
                  className="w-full gap-2 bg-blue-600 hover:bg-blue-700"
                >
                  <UserPlus className="h-5 w-5" /> Add Selected Members (
                  {selectedMemberIds.length})
                </Button>
              </div>
            </div>
            <div>
              <p className="text-xs text-muted-foreground uppercase font-semibold tracking-wider mb-2">
                Current Members ({selectedProject?.members?.length || 0})
              </p>
              {!selectedProject?.members?.length ? (
                <p className="text-sm text-slate-400 text-center py-4">
                  No members yet.
                </p>
              ) : (
                <div className="space-y-2 max-h-56 overflow-y-auto">
                  {selectedProject.members.map((m) => (
                    <div
                      key={m.user_id}
                      className="flex items-center justify-between bg-slate-50 dark:bg-slate-900 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700"
                    >
                      <div className="flex items-center gap-2.5">
                        <div className="h-8 w-8 rounded-full bg-gradient-to-br from-blue-400 to-indigo-500 flex items-center justify-center text-xs font-bold text-white">
                          {m.name?.[0]?.toUpperCase()}
                        </div>
                        <div>
                          <p className="text-sm font-medium">{m.name}</p>
                          {(m.designation || m.role) && (
                            <p className="text-xs text-slate-400 capitalize">
                              {m.designation || (m.role && m.role !== "member" ? m.role : "Team Member")}
                            </p>
                          )}
                        </div>
                      </div>
                      <Button
                        variant="ghost"
                        className="h-8 w-8 p-0 hover:bg-red-50 hover:text-red-600 rounded-lg text-slate-400"
                        onClick={() => handleRemoveMember(m.user_id)}
                        title="Remove from project"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setIsMemberDialogOpen(false)}
            >
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ══════════════════════════════════════
          REMOVE MEMBERS DIALOG
         ══════════════════════════════════════ */}
      <Dialog
        open={isRemoveMemberDialogOpen}
        onOpenChange={setIsRemoveMemberDialogOpen}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <UserMinus className="h-5 w-5 text-red-500" /> Remove Team Members
            </DialogTitle>
            <DialogDescription>
              Directly remove members from: {selectedProject?.name}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div>
              <p className="text-xs text-muted-foreground uppercase font-semibold tracking-wider mb-3">
                Current Members ({selectedProject?.members?.length || 0})
              </p>
              {!selectedProject?.members?.length ? (
                <p className="text-sm text-slate-400 text-center py-8 bg-slate-50 dark:bg-slate-900/50 rounded-2xl border border-dashed">
                  No members yet.
                </p>
              ) : (
                <div className="space-y-2 max-h-[50vh] overflow-y-auto pr-1 custom-scrollbar">
                  {selectedProject.members.map((m) => (
                    <div
                      key={m.user_id}
                      className="flex items-center justify-between bg-white dark:bg-slate-900 px-4 py-3 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm hover:shadow-md transition-all group"
                    >
                      <div className="flex items-center gap-3">
                        <div className="h-9 w-9 rounded-full bg-gradient-to-br from-red-400 to-rose-500 flex items-center justify-center text-xs font-bold text-white shadow-sm">
                          {m.name?.[0]?.toUpperCase()}
                        </div>
                        <div>
                          <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                            {m.name}
                          </p>
                          {m.role && (
                            <p className="text-[11px] text-slate-400 capitalize bg-slate-100 dark:bg-slate-800 w-fit px-1.5 py-0.5 rounded-md mt-0.5">
                              {m.role}
                            </p>
                          )}
                        </div>
                      </div>
                      <Button
                        variant="ghost"
                        className="h-10 w-10 p-0 text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-xl"
                        onClick={() => handleRemoveMember(m.user_id)}
                        title="Remove from project"
                      >
                        <Trash2 className="h-5 w-5" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setIsRemoveMemberDialogOpen(false)}
              className="rounded-xl"
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ══════════════════════════════════════
          ASSIGN TASKS DIALOG
         ══════════════════════════════════════ */}
      <Dialog
        open={isTaskDialogOpen}
        onOpenChange={(open) => {
          setIsTaskDialogOpen(open);
          if (!open) setAssignTaskErrors({});
        }}
      >
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ClipboardList className="h-5 w-5 text-amber-500" /> Assign Tasks
            </DialogTitle>
            <DialogDescription>
              Assign tasks to team members of: {selectedProject?.name}
            </DialogDescription>
          </DialogHeader>

          {/* Team members list removed from header per user request */}

          <TaskFormSection
            taskList={taskList}
            assignableEmployees={assignableEmployees.filter((emp) =>
              selectedProject?.members?.some(
                (m) => String(m.user_id) === String(emp.user_id)
              )
            )}
            updateTaskRow={updateTaskRow}
            toggleTaskAssignee={toggleTaskAssignee}
            removeTaskRow={removeTaskRow}
            addTaskRow={addTaskRow}
            taskErrors={assignTaskErrors}
          />

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setIsTaskDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              onClick={handleAssignTasks}
              disabled={isUpdating}
              className="bg-amber-600 hover:bg-amber-700"
            >
              {isUpdating && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Assign Tasks
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ══════════════════════════════════════
          REASSIGN TASK DIALOG
         ══════════════════════════════════════ */}
      <Dialog
        open={isReassignDialogOpen}
        onOpenChange={setIsReassignDialogOpen}
      >
        <DialogContent className="max-w-md rounded-3xl border-0 shadow-2xl overflow-hidden p-0">
          <div className="bg-gradient-to-br from-violet-600 to-indigo-700 p-6 text-white">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-xl font-bold flex items-center gap-2">
                  <RefreshCcw className="h-5 w-5" />
                  Reassign & Update Task
                </h3>
                <p className="text-white/70 text-xs mt-1">
                  Modify task ownership and status
                </p>
              </div>
            </div>
          </div>
          <div className="p-6 space-y-5 bg-white dark:bg-slate-950">
            <div className="space-y-2">
              <Label className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                Task Name
              </Label>
              <div className="p-3 bg-slate-50 dark:bg-slate-900 rounded-xl border border-slate-100 dark:border-slate-800 text-sm font-medium text-slate-600">
                {taskToReassign?.task.task_name}
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                Assigned To
              </Label>
              <Select
                value={reassignForm.assigned_to}
                onValueChange={(v) =>
                  setReassignForm((f) => ({ ...f, assigned_to: v }))
                }
              >
                <SelectTrigger className="rounded-xl border-slate-200 h-11 bg-white dark:bg-slate-900">
                  <SelectValue placeholder="Select member" />
                </SelectTrigger>
                <SelectContent className="max-h-[250px] rounded-xl shadow-xl">
                  {selectedProject?.members?.map((m) => (
                    <SelectItem key={m.user_id} value={String(m.user_id)}>
                      <div className="flex items-center gap-2">
                        <div className="h-6 w-6 rounded-full bg-blue-100 dark:bg-blue-900/40 flex items-center justify-center text-[10px] font-bold text-blue-700">
                          {m.name?.[0]?.toUpperCase()}
                        </div>
                        <span className="text-sm font-medium">{m.name}</span>
                        {(m.designation || m.role) && <span className="text-[10px] text-slate-400 capitalize">({m.designation || m.role})</span>}
                      </div>
                    </SelectItem>
                  ))}
                  {(!selectedProject?.members ||
                    selectedProject.members.length === 0) && (
                      <p className="text-xs p-3 text-slate-400 text-center">
                        No members in this project.
                      </p>
                    )}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                Update Status
              </Label>
              <Select
                value={reassignForm.status}
                onValueChange={(v) =>
                  setReassignForm((f) => ({ ...f, status: v }))
                }
              >
                <SelectTrigger className="rounded-xl border-slate-200 h-11 bg-white dark:bg-slate-900">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="rounded-xl shadow-xl">
                  <SelectItem value="Pending">
                    <span className="flex items-center gap-2 text-amber-600 font-medium">
                      <Clock className="h-5 w-5" /> Pending
                    </span>
                  </SelectItem>
                  <SelectItem value="In Progress">
                    <span className="flex items-center gap-2 text-blue-600 font-medium">
                      <Clock className="h-5 w-5" /> In Progress
                    </span>
                  </SelectItem>
                  <SelectItem value="Completed">
                    <span className="flex items-center gap-2 text-emerald-600 font-medium">
                      <CheckCircle2 className="h-5 w-5" /> Completed
                    </span>
                  </SelectItem>
                  <SelectItem value="Archived">
                    <span className="flex items-center gap-2 text-slate-600 font-medium">
                      <FolderKanban className="h-5 w-5" /> Archived
                    </span>
                  </SelectItem>
                  <SelectItem value="Cancelled">
                    <span className="flex items-center gap-2 text-red-500 font-medium">
                      <XCircle className="h-5 w-5" /> Cancelled
                    </span>
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <DialogFooter className="pt-4 gap-2">
              <Button
                variant="outline"
                onClick={() => setIsReassignDialogOpen(false)}
                className="rounded-xl h-11 font-semibold flex-1"
              >
                Cancel
              </Button>
              <Button
                onClick={handleReassignTask}
                disabled={isUpdating}
                className="rounded-xl h-11 bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-700 hover:to-indigo-700 text-white px-8 font-bold shadow-lg flex-1"
              >
                {isUpdating ? (
                  <Loader2 className="h-5 w-5 animate-spin mr-2" />
                ) : null}
                Update Task
              </Button>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>

      {/* ══════════════════════════════════════
          VIEW TASK DIALOG
         ══════════════════════════════════════ */}
      <Dialog open={isViewTaskDialogOpen} onOpenChange={setIsViewTaskDialogOpen}>
        <DialogContent className="w-[95vw] max-w-md max-h-[85vh] flex flex-col rounded-3xl border-0 shadow-2xl overflow-hidden p-0 [&>button]:text-white [&>button]:hover:bg-white/20">
          <div className="bg-gradient-to-br from-blue-600 to-indigo-700 p-6 pr-12 text-white shrink-0">
            <h3 className="text-xl font-bold flex items-center gap-2">
              <Eye className="h-5 w-5" /> Task Details
            </h3>
          </div>
          <div className="p-6 space-y-4 bg-white dark:bg-slate-950 flex-1 min-h-0 overflow-y-auto">
            <div>
              <Label className="text-[10px] uppercase font-bold text-slate-400">Task Name</Label>
              <p className="text-base font-semibold text-slate-800 dark:text-slate-100 break-words [overflow-wrap:anywhere]">{viewingTask?.task_name}</p>
            </div>
            {viewingTask?.description && (
              <div>
                <Label className="text-[10px] uppercase font-bold text-slate-400">Description</Label>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed break-words [overflow-wrap:anywhere]">{viewingTask.description}</p>
              </div>
            )}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label className="text-[10px] uppercase font-bold text-slate-400">Start Date</Label>
                <p className="text-sm font-medium">{formatSafeDate(viewingTask?.start_date)}</p>
              </div>
              <div>
                <Label className="text-[10px] uppercase font-bold text-slate-400">Due Date</Label>
                <p className="text-sm font-medium">{formatSafeDate(viewingTask?.due_date)}</p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label className="text-[10px] uppercase font-bold text-slate-400">Assigned To</Label>
                <p className="text-sm font-medium break-words [overflow-wrap:anywhere]">{viewingTask?.assigned_to_name || "Unassigned"}</p>
              </div>
              <div>
                <Label className="text-[10px] uppercase font-bold text-slate-400">Assigned By</Label>
                <p className="text-sm font-medium break-words [overflow-wrap:anywhere]">{viewingTask?.assigned_by_name || "Admin"}</p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label className="text-[10px] uppercase font-bold text-slate-400">Status</Label>
                <div className="mt-1">
                  <TaskStatusBadge status={viewingTask ? (normalizeStatus(viewingTask.status)) : ""} />
                </div>
              </div>
              {viewingTask?.priority && (
                <div>
                  <Label className="text-[10px] uppercase font-bold text-slate-400">Priority</Label>
                  <p className="text-sm font-medium mt-1">{viewingTask.priority}</p>
                </div>
              )}
            </div>
          </div>
          <DialogFooter className="p-4 bg-slate-50 dark:bg-slate-900/50 shrink-0 border-t border-slate-200 dark:border-slate-800">
            <Button onClick={() => setIsViewTaskDialogOpen(false)} className="w-full rounded-xl">Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ══════════════════════════════════════
          EDIT TASK DIALOG
         ══════════════════════════════════════ */}
      <Dialog open={isEditTaskDialogOpen} onOpenChange={setIsEditTaskDialogOpen}>
        <DialogContent className="max-w-md rounded-3xl border-0 shadow-2xl overflow-hidden p-0">
          <div className="bg-gradient-to-br from-indigo-600 to-violet-700 p-6 text-white">
            <h3 className="text-xl font-bold flex items-center gap-2">
              <Edit className="h-5 w-5" /> Edit Task
            </h3>
          </div>
          <div className="p-6 space-y-4 bg-white dark:bg-slate-950">
            <div className="space-y-2">
              <Label>Task Name</Label>
              <Input
                value={editingTask?.task_name || ""}
                onChange={(e) => setEditingTask(t => t ? ({ ...t, task_name: e.target.value }) : null)}
                className="rounded-xl"
              />
            </div>
            <div className="space-y-2">
              <Label>Description</Label>
              <Textarea
                value={editingTask?.description || ""}
                onChange={(e) => setEditingTask(t => t ? ({ ...t, description: e.target.value }) : null)}
                className="rounded-xl min-h-[100px]"
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label className="text-[11px] font-bold text-slate-500 uppercase tracking-tight pl-1">Start Date</Label>
                <Input
                  type="date"
                  value={editingTask?.start_date ? editingTask.start_date.split('T')[0] : ""}
                  onChange={(e) => setEditingTask(t => t ? ({ ...t, start_date: e.target.value }) : null)}
                  className="h-12 rounded-xl text-sm shadow-inner"
                />
              </div>
              <div className="space-y-2">
                <Label className="text-[11px] font-bold text-slate-500 uppercase tracking-tight pl-1">Due Date</Label>
                <Input
                  type="date"
                  value={editingTask?.due_date ? editingTask.due_date.split('T')[0] : ""}
                  onChange={(e) => setEditingTask(t => t ? ({ ...t, due_date: e.target.value }) : null)}
                  className="h-12 rounded-xl text-sm shadow-inner"
                />
              </div>
            </div>
          </div>
          <DialogFooter className="p-4 gap-2">
            <Button variant="outline" onClick={() => setIsEditTaskDialogOpen(false)} className="flex-1 rounded-xl">Cancel</Button>
            <Button onClick={handleUpdateTask} disabled={isUpdating} className="flex-1 rounded-xl bg-violet-600 hover:bg-violet-700 text-white">
              {isUpdating && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Save Changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ══════════════════════════════════════
          PASS TASK DIALOG
         ══════════════════════════════════════ */}
      <Dialog open={isPassTaskDialogOpen} onOpenChange={setIsPassTaskDialogOpen}>
        <DialogContent className="max-w-md rounded-3xl border-0 shadow-2xl overflow-hidden p-0">
          <div className="bg-gradient-to-br from-emerald-600 to-teal-700 p-6 text-white">
            <h3 className="text-xl font-bold flex items-center gap-2">
              <ArrowRight className="h-5 w-5" /> Pass Task
            </h3>
            <p className="text-white/70 text-xs mt-1">Hand over this task to another team member</p>
          </div>
          <div className="p-6 space-y-4 bg-white dark:bg-slate-950">
            <div className="space-y-2">
              <Label>Select New Assignee</Label>
              <Select
                value={passForm.new_assignee_id}
                onValueChange={(v) => setPassForm(f => ({ ...f, new_assignee_id: v }))}
              >
                <SelectTrigger className="rounded-xl">
                  <SelectValue placeholder="Choose a member" />
                </SelectTrigger>
                <SelectContent className="rounded-xl">
                  {(() => {
                    const myRole = normalizeRole(user?.role) as UserRole;
                    const myIndex = ROLE_ORDER.indexOf(myRole);

                    return selectedProject?.members?.filter(m => {
                      // Don't show myself
                      if (String(m.user_id) === String(user?.id)) return false;

                      // If admin, show everyone else
                      if (myRole === "admin") return true;

                      // Otherwise, only show those with lower hierarchy (higher index)
                      const theirRole = normalizeRole(m.role) as UserRole;
                      const theirIndex = ROLE_ORDER.indexOf(theirRole);
                      return theirIndex > myIndex;
                    }).map((m) => (
                      <SelectItem key={m.user_id} value={String(m.user_id)}>
                        {m.name}
                      </SelectItem>
                    ));
                  })()}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Note (Optional)</Label>
              <Textarea
                value={passForm.note}
                onChange={(e) => setPassForm(f => ({ ...f, note: e.target.value }))}
                placeholder="Reason for passing the task..."
                className="rounded-xl"
              />
            </div>
          </div>
          <DialogFooter className="p-4 gap-2">
            <Button variant="outline" onClick={() => setIsPassTaskDialogOpen(false)} className="flex-1 rounded-xl">Cancel</Button>
            <Button onClick={handlePassTask} disabled={isUpdating} className="flex-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white">
              {isUpdating && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Pass Task
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </div>
  );
}
