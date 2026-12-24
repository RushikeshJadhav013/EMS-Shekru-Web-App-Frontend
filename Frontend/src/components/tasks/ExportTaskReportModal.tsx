import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AlertCircle,
  Calendar,
  Check,
  ChevronsUpDown,
  Download,
  FileSpreadsheet,
  FileText,
  Filter,
  FolderKanban,
  Info,
  Loader2,
  RotateCcw,
  Search,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { apiService } from "@/lib/api";
import { formatDateIST } from "@/utils/timezone";
import {
  buildTaskReportFilename,
  mapTaskExportPriority,
  mapTaskExportRole,
  mapTaskExportStatus,
  normalizeTaskExportError,
  normalizeTaskExportFormat,
  parsePositiveIntegerId,
  validateTaskExportDateRange,
  type ExportEmployeeOption,
  type ExportProjectOption,
  type TaskReportExportFormat,
  type TaskReportExportParams,
} from "@/utils/taskReportExport";

export type { ExportEmployeeOption, ExportProjectOption };
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export interface ExportTaskReportModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isAdmin: boolean;
  employees: ExportEmployeeOption[];
  projects: ExportProjectOption[];
  isEmployeesLoading?: boolean;
  isProjectsLoading?: boolean;
  employeeLoadError?: string | null;
  projectLoadError?: string | null;
  companyContextKey: string;
  onExportSuccess?: () => void;
}

function readLiveAuthCompanySignature(propContextKey: string): string {
  const slug =
    (typeof localStorage !== "undefined"
      ? localStorage.getItem("company_slug")
      : "") || "";
  const companyId =
    (typeof localStorage !== "undefined"
      ? localStorage.getItem("companyId")
      : "") || "";
  const branchId =
    (typeof localStorage !== "undefined"
      ? localStorage.getItem("branchId")
      : "") || "";
  const token =
    (typeof localStorage !== "undefined"
      ? localStorage.getItem("token")
      : "") || "";
  return `${propContextKey}|${slug}|${companyId}|${branchId}|${token}`;
}

const PRIORITY_OPTIONS = [
  {
    value: "Low",
    label: "Low",
    dotClass: "bg-emerald-500 dark:bg-emerald-400",
  },
  {
    value: "Medium",
    label: "Medium",
    dotClass: "bg-amber-500 dark:bg-amber-400",
  },
  {
    value: "High",
    label: "High",
    dotClass: "bg-orange-500 dark:bg-orange-400",
  },
  {
    value: "Urgent",
    label: "Urgent",
    dotClass: "bg-red-600 dark:bg-red-400",
  },
] as const;

const STATUS_OPTIONS = [
  { value: "Pending", label: "Pending" },
  { value: "In Progress", label: "In Progress" },
  { value: "Overdue", label: "Overdue" },
  { value: "Completed", label: "Completed" },
  { value: "Cancelled", label: "Cancelled" },
] as const;

const ROLE_OPTIONS = [
  { value: "Admin", label: "Admin" },
  { value: "HR", label: "HR" },
  { value: "Manager", label: "Manager" },
  { value: "TeamLead", label: "Team Lead" },
  { value: "Employee", label: "Employee" },
] as const;

export const ExportTaskReportModal: React.FC<ExportTaskReportModalProps> = ({
  open,
  onOpenChange,
  isAdmin,
  employees,
  projects,
  isEmployeesLoading = false,
  isProjectsLoading = false,
  employeeLoadError = null,
  projectLoadError = null,
  companyContextKey,
  onExportSuccess,
}) => {
  const { toast } = useToast();

  // Isolated filter state (completely separate from main TaskManagement filters)
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [priorityFilter, setPriorityFilter] = useState<string>("all");
  const [assigneeRoleFilter, setAssigneeRoleFilter] = useState<string>("all");
  const [assignedToId, setAssignedToId] = useState<number | null>(null);
  const [assignedById, setAssignedById] = useState<number | null>(null);
  const [projectId, setProjectId] = useState<number | null>(null);
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [exportFormat, setExportFormat] =
    useState<TaskReportExportFormat>("pdf");

  // Combobox popover states
  const [assignedToOpen, setAssignedToOpen] = useState(false);
  const [assignedByOpen, setAssignedByOpen] = useState(false);
  const [projectOpen, setProjectOpen] = useState(false);

  // Export request lifecycle state & synchronous refs
  const [isDownloading, setIsDownloading] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const isMountedRef = useRef(true);
  const isRequestInFlightRef = useRef(false);
  const activeRequestIdRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const previousContextKeyRef = useRef(companyContextKey);
  const pendingRevokeTimersRef = useRef<number[]>([]);
  const activeObjectUrlsRef = useRef<string[]>([]);

  const revokeObjectUrlLater = useCallback((objectUrl: string) => {
    activeObjectUrlsRef.current.push(objectUrl);
    const timerId = window.setTimeout(() => {
      URL.revokeObjectURL(objectUrl);
      activeObjectUrlsRef.current = activeObjectUrlsRef.current.filter(
        (u) => u !== objectUrl,
      );
      pendingRevokeTimersRef.current = pendingRevokeTimersRef.current.filter(
        (id) => id !== timerId,
      );
    }, 1000);
    pendingRevokeTimersRef.current.push(timerId);
  }, []);

  const abortActiveRequest = useCallback(() => {
    activeRequestIdRef.current += 1;
    isRequestInFlightRef.current = false;
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    if (isMountedRef.current) {
      setIsDownloading(false);
    }
  }, []);

  const resetAllFilters = useCallback(() => {
    setSearchQuery("");
    setStatusFilter("all");
    setPriorityFilter("all");
    setAssigneeRoleFilter("all");
    setAssignedToId(null);
    setAssignedById(null);
    setProjectId(null);
    setStartDate("");
    setEndDate("");
    setExportFormat("pdf");
    setSubmitError(null);
    setAssignedToOpen(false);
    setAssignedByOpen(false);
    setProjectOpen(false);
  }, []);

  // Unmount cleanup
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      activeRequestIdRef.current += 1;
      isRequestInFlightRef.current = false;
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
      pendingRevokeTimersRef.current.forEach((timerId) =>
        window.clearTimeout(timerId),
      );
      pendingRevokeTimersRef.current = [];
      activeObjectUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      activeObjectUrlsRef.current = [];
    };
  }, []);

  // Enforce Admin-only guard if role changes while modal is open
  useEffect(() => {
    if (open && !isAdmin) {
      abortActiveRequest();
      resetAllFilters();
      onOpenChange(false);
    }
  }, [open, isAdmin, abortActiveRequest, resetAllFilters, onOpenChange]);

  // Cancel active requests, reset filters, and close modal on user/role/company/branch change
  useEffect(() => {
    if (previousContextKeyRef.current !== companyContextKey) {
      previousContextKeyRef.current = companyContextKey;
      abortActiveRequest();
      resetAllFilters();
      if (open) {
        onOpenChange(false);
      }
    }
  }, [
    companyContextKey,
    open,
    abortActiveRequest,
    resetAllFilters,
    onOpenChange,
  ]);

  // Clean up when modal closes so reopening starts in a clean default state
  useEffect(() => {
    if (!open) {
      abortActiveRequest();
      resetAllFilters();
    }
  }, [open, abortActiveRequest, resetAllFilters]);

  const handleCloseModal = useCallback(() => {
    abortActiveRequest();
    resetAllFilters();
    onOpenChange(false);
  }, [abortActiveRequest, resetAllFilters, onOpenChange]);

  const handleDialogOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (!nextOpen) {
        handleCloseModal();
        return;
      }
      if (!isAdmin) {
        return;
      }
      onOpenChange(true);
    },
    [handleCloseModal, isAdmin, onOpenChange],
  );

  // Date range validation using Phase 1 helper
  const dateValidation = useMemo(() => {
    if (!startDate && !endDate) {
      return { valid: true as const, error: null as string | null };
    }
    try {
      validateTaskExportDateRange(
        startDate || undefined,
        endDate || undefined,
      );
      return { valid: true as const, error: null as string | null };
    } catch (err) {
      return {
        valid: false as const,
        error:
          err instanceof Error
            ? err.message
            : "Please enter a valid start and end date.",
      };
    }
  }, [startDate, endDate]);

  // Selected option lookup
  const selectedAssignedTo = useMemo(
    () =>
      assignedToId !== null
        ? employees.find((emp) => emp.userId === assignedToId) ?? null
        : null,
    [employees, assignedToId],
  );

  const selectedAssignedBy = useMemo(
    () =>
      assignedById !== null
        ? employees.find((emp) => emp.userId === assignedById) ?? null
        : null,
    [employees, assignedById],
  );

  const selectedProject = useMemo(
    () =>
      projectId !== null
        ? projects.find((proj) => proj.projectId === projectId) ?? null
        : null,
    [projects, projectId],
  );

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (searchQuery.trim()) count += 1;
    if (statusFilter !== "all") count += 1;
    if (priorityFilter !== "all") count += 1;
    if (assigneeRoleFilter !== "all") count += 1;
    if (assignedToId !== null) count += 1;
    if (assignedById !== null) count += 1;
    if (projectId !== null) count += 1;
    if (startDate.trim()) count += 1;
    if (endDate.trim()) count += 1;
    return count;
  }, [
    searchQuery,
    statusFilter,
    priorityFilter,
    assigneeRoleFilter,
    assignedToId,
    assignedById,
    projectId,
    startDate,
    endDate,
  ]);

  const handleDownload = useCallback(async () => {
    if (!isAdmin) {
      toast({
        title: "Access Denied",
        description: "Only Admin users are authorized to export task reports.",
        variant: "destructive",
      });
      handleCloseModal();
      return;
    }

    if (isRequestInFlightRef.current) {
      return;
    }

    setSubmitError(null);

    let validatedParams: TaskReportExportParams;
    let validatedFormat: TaskReportExportFormat;
    try {
      const mappedStatus = mapTaskExportStatus(statusFilter);
      const mappedPriority = mapTaskExportPriority(priorityFilter);
      const mappedRole = mapTaskExportRole(assigneeRoleFilter);
      const validatedAssignedTo = parsePositiveIntegerId(
        assignedToId,
        "Assigned To",
      );
      const validatedAssignedBy = parsePositiveIntegerId(
        assignedById,
        "Assigned By",
      );
      const validatedProjectId = parsePositiveIntegerId(projectId, "Project");
      const { start_date, end_date } = validateTaskExportDateRange(
        startDate || undefined,
        endDate || undefined,
      );
      validatedFormat = normalizeTaskExportFormat(exportFormat);

      const trimmedSearch = searchQuery.trim();
      validatedParams = {
        ...(mappedStatus !== undefined ? { status_filter: mappedStatus } : {}),
        ...(mappedPriority !== undefined ? { priority: mappedPriority } : {}),
        ...(validatedAssignedTo !== undefined
          ? { assigned_to: validatedAssignedTo }
          : {}),
        ...(validatedAssignedBy !== undefined
          ? { assigned_by: validatedAssignedBy }
          : {}),
        ...(mappedRole !== undefined ? { assignee_role: mappedRole } : {}),
        ...(start_date !== undefined ? { start_date } : {}),
        ...(end_date !== undefined ? { end_date } : {}),
        ...(validatedProjectId !== undefined
          ? { project_id: validatedProjectId }
          : {}),
        ...(trimmedSearch ? { search: trimmedSearch } : {}),
        format: validatedFormat,
      };
    } catch (validationError) {
      const normalized = normalizeTaskExportError(validationError);
      setSubmitError(normalized.message);
      toast({
        title: "Invalid Export Filters",
        description: normalized.message,
        variant: "destructive",
      });
      return;
    }

    const requestContextSignature =
      readLiveAuthCompanySignature(companyContextKey);
    const currentRequestId = activeRequestIdRef.current + 1;
    activeRequestIdRef.current = currentRequestId;
    isRequestInFlightRef.current = true;

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsDownloading(true);
    setAssignedToOpen(false);
    setAssignedByOpen(false);
    setProjectOpen(false);

    let objectUrl: string | null = null;

    try {
      const blob = await apiService.exportTaskReport(
        validatedParams,
        controller.signal,
      );

      // Guard against cancelled, superseded, unmounted, or switched-context responses
      if (
        !isMountedRef.current ||
        controller.signal.aborted ||
        activeRequestIdRef.current !== currentRequestId
      ) {
        return;
      }

      if (readLiveAuthCompanySignature(companyContextKey) !== requestContextSignature) {
        return;
      }

      objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = buildTaskReportFilename(
        validatedFormat,
        formatDateIST(new Date(), "yyyy-MM-dd"),
      );
      anchor.rel = "noopener noreferrer";
      anchor.style.display = "none";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      revokeObjectUrlLater(objectUrl);
      objectUrl = null;

      toast({
        title: "Export Successful",
        description: "Task report download started successfully.",
      });

      onExportSuccess?.();
      resetAllFilters();
      onOpenChange(false);
    } catch (error) {
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
        objectUrl = null;
      }

      if (error instanceof Error && error.name === "AbortError") {
        return;
      }

      if (
        !isMountedRef.current ||
        activeRequestIdRef.current !== currentRequestId
      ) {
        return;
      }

      if (readLiveAuthCompanySignature(companyContextKey) !== requestContextSignature) {
        return;
      }

      const normalized = normalizeTaskExportError(error);
      setSubmitError(normalized.message);
      toast({
        title: "Export Failed",
        description: normalized.message,
        variant: "destructive",
      });
    } finally {
      if (activeRequestIdRef.current === currentRequestId) {
        isRequestInFlightRef.current = false;
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        if (isMountedRef.current) {
          setIsDownloading(false);
        }
      }
    }
  }, [
    isAdmin,
    toast,
    handleCloseModal,
    statusFilter,
    priorityFilter,
    assigneeRoleFilter,
    assignedToId,
    assignedById,
    projectId,
    startDate,
    endDate,
    exportFormat,
    searchQuery,
    companyContextKey,
    revokeObjectUrlLater,
    onExportSuccess,
    resetAllFilters,
    onOpenChange,
  ]);

  if (!isAdmin) {
    return null;
  }

  return (
    <Dialog open={open} onOpenChange={handleDialogOpenChange}>
      <DialogContent
        className="w-[95vw] sm:max-w-[820px] max-h-[90vh] flex flex-col p-0 overflow-hidden bg-white dark:bg-slate-950 dark:!border-slate-800"
        onEscapeKeyDown={(event) => {
          event.preventDefault();
          handleCloseModal();
        }}
        onPointerDownOutside={(event) => {
          if (isDownloading) {
            event.preventDefault();
          }
        }}
      >
        <DialogHeader className="shrink-0 dark:!bg-slate-900 dark:!text-slate-100 dark:!border-slate-800">
          <div className="flex items-center gap-3 pr-8">
            <div className="h-10 w-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shadow-sm shrink-0">
              <FileSpreadsheet className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <DialogTitle className="dark:text-white">
                Export Task Report
              </DialogTitle>
              <DialogDescription className="dark:text-slate-400">
                Select filters to customize your task report.
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        {/* Scrollable Modal Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6 bg-slate-50/70 dark:bg-slate-950">
          {/* SECTION 1: REPORT FILTERS */}
          <section className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 flex items-center gap-2">
                <Filter className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                Report Filters
              </h3>
              {activeFilterCount > 0 && (
                <Badge
                  variant="secondary"
                  className="text-xs font-semibold bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300"
                >
                  {activeFilterCount} active
                </Badge>
              )}
            </div>

            {/* Row 1: Full-width search input */}
            <div className="space-y-1.5">
              <Label
                htmlFor="task-report-search"
                className="text-sm font-semibold text-slate-800 dark:text-slate-200"
              >
                Search Tasks
              </Label>
              <div className="relative">
                <Search
                  className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <Input
                  id="task-report-search"
                  type="text"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    if (submitError) setSubmitError(null);
                  }}
                  disabled={isDownloading}
                  placeholder="Search by task title, description or employee name..."
                  className="pl-9 pr-9 h-10 bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700"
                />
                {searchQuery && !isDownloading && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    aria-label="Clear search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Row 2: Status, Priority, Assignee Role */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              <div className="space-y-1.5 min-w-0">
                <Label
                  htmlFor="task-report-status"
                  className="text-sm font-semibold text-slate-800 dark:text-slate-200"
                >
                  Status
                </Label>
                <Select
                  value={statusFilter}
                  onValueChange={(value) => {
                    setStatusFilter(value);
                    if (submitError) setSubmitError(null);
                  }}
                  disabled={isDownloading}
                >
                  <SelectTrigger
                    id="task-report-status"
                    className="h-10 bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700"
                  >
                    <SelectValue placeholder="All Statuses" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Statuses</SelectItem>
                    {STATUS_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5 min-w-0">
                <Label
                  htmlFor="task-report-priority"
                  className="text-sm font-semibold text-slate-800 dark:text-slate-200"
                >
                  Priority
                </Label>
                <Select
                  value={priorityFilter}
                  onValueChange={(value) => {
                    setPriorityFilter(value);
                    if (submitError) setSubmitError(null);
                  }}
                  disabled={isDownloading}
                >
                  <SelectTrigger
                    id="task-report-priority"
                    className="h-10 bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700"
                  >
                    <SelectValue placeholder="All Priorities" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Priorities</SelectItem>
                    {PRIORITY_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        <span className="inline-flex items-center gap-2">
                          <span
                            className={cn(
                              "h-2 w-2 rounded-full shrink-0",
                              opt.dotClass,
                            )}
                          />
                          <span>{opt.label}</span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5 min-w-0 md:col-span-2 lg:col-span-1">
                <Label
                  htmlFor="task-report-role"
                  className="text-sm font-semibold text-slate-800 dark:text-slate-200"
                >
                  Assignee Role
                </Label>
                <Select
                  value={assigneeRoleFilter}
                  onValueChange={(value) => {
                    setAssigneeRoleFilter(value);
                    if (submitError) setSubmitError(null);
                  }}
                  disabled={isDownloading}
                >
                  <SelectTrigger
                    id="task-report-role"
                    className="h-10 bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700"
                  >
                    <SelectValue placeholder="All Roles" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Roles</SelectItem>
                    {ROLE_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Row 3: Assigned To, Assigned By, Project */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {/* Assigned To Combobox */}
              <div className="space-y-1.5 min-w-0">
                <Label
                  htmlFor="task-report-assigned-to"
                  className="text-sm font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5"
                >
                  <Users className="h-3.5 w-3.5 text-slate-500" />
                  Assigned To
                </Label>
                <Popover
                  modal={true}
                  open={assignedToOpen}
                  onOpenChange={setAssignedToOpen}
                >
                  <PopoverTrigger asChild>
                    <Button
                      id="task-report-assigned-to"
                      type="button"
                      variant="outline"
                      role="combobox"
                      aria-expanded={assignedToOpen}
                      disabled={isDownloading}
                      className="w-full h-10 justify-between px-3 font-normal bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-left"
                    >
                      <span className="truncate flex-1 min-w-0">
                        {selectedAssignedTo
                          ? `${selectedAssignedTo.name}${
                              selectedAssignedTo.employeeCode
                                ? ` (${selectedAssignedTo.employeeCode})`
                                : ""
                            }`
                          : isEmployeesLoading
                            ? "Loading employees..."
                            : "All Employees"}
                      </span>
                      <span className="flex items-center gap-1 shrink-0 ml-2">
                        {assignedToId !== null && !isDownloading && (
                          <span
                            role="button"
                            tabIndex={0}
                            aria-label="Clear Assigned To"
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setAssignedToId(null);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                e.stopPropagation();
                                setAssignedToId(null);
                              }
                            }}
                            className="rounded p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <X className="h-3.5 w-3.5" />
                          </span>
                        )}
                        <ChevronsUpDown className="h-4 w-4 opacity-50" />
                      </span>
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent
                    align="start"
                    className="w-[var(--radix-popover-trigger-width)] min-w-[260px] p-0"
                    onWheelCapture={(e) => e.stopPropagation()}
                  >
                    <Command>
                      <CommandInput placeholder="Search employee name or code..." />
                      <CommandList
                        className="max-h-56 overflow-y-auto"
                        onWheelCapture={(e) => e.stopPropagation()}
                      >
                        <CommandEmpty>
                          {isEmployeesLoading
                            ? "Loading employees..."
                            : employeeLoadError
                              ? employeeLoadError
                              : "No matching employees found."}
                        </CommandEmpty>
                        <CommandGroup>
                          <CommandItem
                            value="All Employees"
                            onSelect={() => {
                              setAssignedToId(null);
                              setAssignedToOpen(false);
                            }}
                          >
                            <Check
                              className={cn(
                                "mr-2 h-4 w-4 shrink-0",
                                assignedToId === null
                                  ? "opacity-100"
                                  : "opacity-0",
                              )}
                            />
                            <span className="font-medium">All Employees</span>
                          </CommandItem>
                          {employees.map((emp) => (
                            <CommandItem
                              key={emp.userId}
                              value={`${emp.name} ${emp.employeeCode ?? ""} ${emp.roleLabel ?? ""} #${emp.userId}`}
                              onSelect={() => {
                                setAssignedToId(emp.userId);
                                setAssignedToOpen(false);
                                if (submitError) setSubmitError(null);
                              }}
                            >
                              <Check
                                className={cn(
                                  "mr-2 h-4 w-4 shrink-0",
                                  assignedToId === emp.userId
                                    ? "opacity-100"
                                    : "opacity-0",
                                )}
                              />
                              <div className="flex flex-col min-w-0 flex-1">
                                <span className="truncate font-medium">
                                  {emp.name}
                                </span>
                                {(emp.employeeCode || emp.roleLabel) && (
                                  <span className="truncate text-xs text-muted-foreground">
                                    {[emp.employeeCode, emp.roleLabel]
                                      .filter(Boolean)
                                      .join(" · ")}
                                  </span>
                                )}
                              </div>
                            </CommandItem>
                          ))}
                        </CommandGroup>
                      </CommandList>
                    </Command>
                  </PopoverContent>
                </Popover>
              </div>

              {/* Assigned By Combobox */}
              <div className="space-y-1.5 min-w-0">
                <Label
                  htmlFor="task-report-assigned-by"
                  className="text-sm font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5"
                >
                  <UserCheck className="h-3.5 w-3.5 text-slate-500" />
                  Assigned By
                </Label>
                <Popover
                  modal={true}
                  open={assignedByOpen}
                  onOpenChange={setAssignedByOpen}
                >
                  <PopoverTrigger asChild>
                    <Button
                      id="task-report-assigned-by"
                      type="button"
                      variant="outline"
                      role="combobox"
                      aria-expanded={assignedByOpen}
                      disabled={isDownloading}
                      className="w-full h-10 justify-between px-3 font-normal bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-left"
                    >
                      <span className="truncate flex-1 min-w-0">
                        {selectedAssignedBy
                          ? `${selectedAssignedBy.name}${
                              selectedAssignedBy.employeeCode
                                ? ` (${selectedAssignedBy.employeeCode})`
                                : ""
                            }`
                          : isEmployeesLoading
                            ? "Loading creators..."
                            : "All Creators"}
                      </span>
                      <span className="flex items-center gap-1 shrink-0 ml-2">
                        {assignedById !== null && !isDownloading && (
                          <span
                            role="button"
                            tabIndex={0}
                            aria-label="Clear Assigned By"
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setAssignedById(null);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                e.stopPropagation();
                                setAssignedById(null);
                              }
                            }}
                            className="rounded p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <X className="h-3.5 w-3.5" />
                          </span>
                        )}
                        <ChevronsUpDown className="h-4 w-4 opacity-50" />
                      </span>
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent
                    align="start"
                    className="w-[var(--radix-popover-trigger-width)] min-w-[260px] p-0"
                    onWheelCapture={(e) => e.stopPropagation()}
                  >
                    <Command>
                      <CommandInput placeholder="Search creator name or code..." />
                      <CommandList
                        className="max-h-56 overflow-y-auto"
                        onWheelCapture={(e) => e.stopPropagation()}
                      >
                        <CommandEmpty>
                          {isEmployeesLoading
                            ? "Loading creators..."
                            : employeeLoadError
                              ? employeeLoadError
                              : "No matching creators found."}
                        </CommandEmpty>
                        <CommandGroup>
                          <CommandItem
                            value="All Creators"
                            onSelect={() => {
                              setAssignedById(null);
                              setAssignedByOpen(false);
                            }}
                          >
                            <Check
                              className={cn(
                                "mr-2 h-4 w-4 shrink-0",
                                assignedById === null
                                  ? "opacity-100"
                                  : "opacity-0",
                              )}
                            />
                            <span className="font-medium">All Creators</span>
                          </CommandItem>
                          {employees.map((emp) => (
                            <CommandItem
                              key={emp.userId}
                              value={`${emp.name} ${emp.employeeCode ?? ""} ${emp.roleLabel ?? ""} #${emp.userId}`}
                              onSelect={() => {
                                setAssignedById(emp.userId);
                                setAssignedByOpen(false);
                                if (submitError) setSubmitError(null);
                              }}
                            >
                              <Check
                                className={cn(
                                  "mr-2 h-4 w-4 shrink-0",
                                  assignedById === emp.userId
                                    ? "opacity-100"
                                    : "opacity-0",
                                )}
                              />
                              <div className="flex flex-col min-w-0 flex-1">
                                <span className="truncate font-medium">
                                  {emp.name}
                                </span>
                                {(emp.employeeCode || emp.roleLabel) && (
                                  <span className="truncate text-xs text-muted-foreground">
                                    {[emp.employeeCode, emp.roleLabel]
                                      .filter(Boolean)
                                      .join(" · ")}
                                  </span>
                                )}
                              </div>
                            </CommandItem>
                          ))}
                        </CommandGroup>
                      </CommandList>
                    </Command>
                  </PopoverContent>
                </Popover>
              </div>

              {/* Project Combobox */}
              <div className="space-y-1.5 min-w-0 md:col-span-2 lg:col-span-1">
                <Label
                  htmlFor="task-report-project"
                  className="text-sm font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5"
                >
                  <FolderKanban className="h-3.5 w-3.5 text-slate-500" />
                  Project
                </Label>
                <Popover
                  modal={true}
                  open={projectOpen}
                  onOpenChange={setProjectOpen}
                >
                  <PopoverTrigger asChild>
                    <Button
                      id="task-report-project"
                      type="button"
                      variant="outline"
                      role="combobox"
                      aria-expanded={projectOpen}
                      disabled={isDownloading}
                      className="w-full h-10 justify-between px-3 font-normal bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-left"
                    >
                      <span className="truncate flex-1 min-w-0">
                        {selectedProject
                          ? selectedProject.name
                          : isProjectsLoading
                            ? "Loading projects..."
                            : "All Projects"}
                      </span>
                      <span className="flex items-center gap-1 shrink-0 ml-2">
                        {projectId !== null && !isDownloading && (
                          <span
                            role="button"
                            tabIndex={0}
                            aria-label="Clear Project"
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setProjectId(null);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                e.stopPropagation();
                                setProjectId(null);
                              }
                            }}
                            className="rounded p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <X className="h-3.5 w-3.5" />
                          </span>
                        )}
                        <ChevronsUpDown className="h-4 w-4 opacity-50" />
                      </span>
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent
                    align="start"
                    className="w-[var(--radix-popover-trigger-width)] min-w-[260px] p-0"
                    onWheelCapture={(e) => e.stopPropagation()}
                  >
                    <Command>
                      <CommandInput placeholder="Search project name or ID..." />
                      <CommandList
                        className="max-h-56 overflow-y-auto"
                        onWheelCapture={(e) => e.stopPropagation()}
                      >
                        <CommandEmpty>
                          {isProjectsLoading
                            ? "Loading projects..."
                            : projectLoadError
                              ? projectLoadError
                              : "No matching projects found."}
                        </CommandEmpty>
                        <CommandGroup>
                          <CommandItem
                            value="All Projects"
                            onSelect={() => {
                              setProjectId(null);
                              setProjectOpen(false);
                            }}
                          >
                            <Check
                              className={cn(
                                "mr-2 h-4 w-4 shrink-0",
                                projectId === null
                                  ? "opacity-100"
                                  : "opacity-0",
                              )}
                            />
                            <span className="font-medium">All Projects</span>
                          </CommandItem>
                          {projects.map((proj) => (
                            <CommandItem
                              key={proj.projectId}
                              value={`${proj.name} #${proj.projectId}`}
                              onSelect={() => {
                                setProjectId(proj.projectId);
                                setProjectOpen(false);
                                if (submitError) setSubmitError(null);
                              }}
                            >
                              <Check
                                className={cn(
                                  "mr-2 h-4 w-4 shrink-0",
                                  projectId === proj.projectId
                                    ? "opacity-100"
                                    : "opacity-0",
                                )}
                              />
                              <div className="flex flex-col min-w-0 flex-1">
                                <span className="truncate font-medium">
                                  {proj.name}
                                </span>
                                <span className="truncate text-xs text-muted-foreground">
                                  ID #{proj.projectId}
                                </span>
                              </div>
                            </CommandItem>
                          ))}
                        </CommandGroup>
                      </CommandList>
                    </Command>
                  </PopoverContent>
                </Popover>
              </div>
            </div>

            {(employeeLoadError || projectLoadError) && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-800 dark:text-amber-300"
              >
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>
                  {[employeeLoadError, projectLoadError]
                    .filter(Boolean)
                    .join(" ")}
                </span>
              </div>
            )}

            {/* Row 4: Date Range */}
            <div className="space-y-2">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5 min-w-0">
                  <Label
                    htmlFor="task-report-start-date"
                    className="text-sm font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5"
                  >
                    <Calendar className="h-3.5 w-3.5 text-slate-500" />
                    Start Date
                  </Label>
                  <div className="relative flex items-center gap-2">
                    <Input
                      id="task-report-start-date"
                      type="date"
                      value={startDate}
                      onChange={(e) => {
                        setStartDate(e.target.value);
                        if (submitError) setSubmitError(null);
                      }}
                      disabled={isDownloading}
                      aria-invalid={!dateValidation.valid}
                      className={cn(
                        "h-10 bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700",
                        !dateValidation.valid &&
                          "border-red-500 focus-visible:ring-red-500 dark:border-red-500",
                      )}
                    />
                    {startDate && !isDownloading && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => setStartDate("")}
                        aria-label="Clear Start Date"
                        className="h-9 w-9 shrink-0 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                </div>

                <div className="space-y-1.5 min-w-0">
                  <Label
                    htmlFor="task-report-end-date"
                    className="text-sm font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5"
                  >
                    <Calendar className="h-3.5 w-3.5 text-slate-500" />
                    End Date
                  </Label>
                  <div className="relative flex items-center gap-2">
                    <Input
                      id="task-report-end-date"
                      type="date"
                      value={endDate}
                      onChange={(e) => {
                        setEndDate(e.target.value);
                        if (submitError) setSubmitError(null);
                      }}
                      disabled={isDownloading}
                      aria-invalid={!dateValidation.valid}
                      className={cn(
                        "h-10 bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700",
                        !dateValidation.valid &&
                          "border-red-500 focus-visible:ring-red-500 dark:border-red-500",
                      )}
                    />
                    {endDate && !isDownloading && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => setEndDate("")}
                        aria-label="Clear End Date"
                        className="h-9 w-9 shrink-0 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                </div>
              </div>

              {!dateValidation.valid && dateValidation.error && (
                <p
                  role="alert"
                  className="text-xs font-medium text-red-600 dark:text-red-400 flex items-center gap-1.5"
                >
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  <span>{dateValidation.error}</span>
                </p>
              )}
            </div>
          </section>

          {/* SECTION 2: EXPORT FORMAT */}
          <section className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
              Export Format
            </h3>
            <RadioGroup
              value={exportFormat}
              onValueChange={(value) => {
                if (!isDownloading && (value === "pdf" || value === "csv")) {
                  setExportFormat(value);
                }
              }}
              className="grid grid-cols-1 sm:grid-cols-2 gap-4"
            >
              <label
                htmlFor="task-report-format-pdf"
                className={cn(
                  "flex items-start gap-3 rounded-xl border-2 p-4 cursor-pointer transition-all select-none",
                  isDownloading && "opacity-60 cursor-not-allowed",
                  exportFormat === "pdf"
                    ? "border-blue-600 bg-blue-50/80 dark:bg-blue-950/35 dark:border-blue-500 shadow-sm"
                    : "border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700",
                )}
              >
                <RadioGroupItem
                  id="task-report-format-pdf"
                  value="pdf"
                  disabled={isDownloading}
                  className="mt-0.5 shrink-0"
                />
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  <div
                    className={cn(
                      "h-9 w-9 rounded-lg flex items-center justify-center shrink-0",
                      exportFormat === "pdf"
                        ? "bg-blue-600 text-white"
                        : "bg-red-50 text-red-600 dark:bg-red-950/40 dark:text-red-400",
                    )}
                  >
                    <FileText className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      PDF Document
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                      Formatted report for viewing and printing.
                    </p>
                  </div>
                </div>
              </label>

              <label
                htmlFor="task-report-format-csv"
                className={cn(
                  "flex items-start gap-3 rounded-xl border-2 p-4 cursor-pointer transition-all select-none",
                  isDownloading && "opacity-60 cursor-not-allowed",
                  exportFormat === "csv"
                    ? "border-blue-600 bg-blue-50/80 dark:bg-blue-950/35 dark:border-blue-500 shadow-sm"
                    : "border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700",
                )}
              >
                <RadioGroupItem
                  id="task-report-format-csv"
                  value="csv"
                  disabled={isDownloading}
                  className="mt-0.5 shrink-0"
                />
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  <div
                    className={cn(
                      "h-9 w-9 rounded-lg flex items-center justify-center shrink-0",
                      exportFormat === "csv"
                        ? "bg-blue-600 text-white"
                        : "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-400",
                    )}
                  >
                    <FileSpreadsheet className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      CSV File
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                      Spreadsheet-compatible data.
                    </p>
                  </div>
                </div>
              </label>
            </RadioGroup>
          </section>

          {/* SECTION 3: EXPORT SUMMARY */}
          <section
            aria-live="polite"
            className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 text-xs text-slate-600 dark:text-slate-300"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Info className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <span>
                {activeFilterCount === 0
                  ? "No filters selected. All available tasks will be exported."
                  : "Only tasks matching the selected filters will be exported."}
              </span>
            </div>
            {activeFilterCount > 0 && (
              <Badge variant="outline" className="shrink-0 font-semibold">
                {activeFilterCount}{" "}
                {activeFilterCount === 1 ? "filter" : "filters"}
              </Badge>
            )}
          </section>

          {submitError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-xs text-red-700 dark:text-red-300"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span className="break-words">{submitError}</span>
            </div>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="dialog-footer shrink-0 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3 px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <Button
            type="button"
            variant="ghost"
            onClick={resetAllFilters}
            disabled={isDownloading}
            className="justify-center sm:justify-start gap-2 text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
          >
            <RotateCcw className="h-4 w-4" />
            Reset Filters
          </Button>

          <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center gap-2.5">
            <Button
              type="button"
              variant="outline"
              onClick={handleCloseModal}
              className="border-slate-300 dark:border-slate-700"
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={handleDownload}
              disabled={isDownloading || !dateValidation.valid}
              className="gap-2 bg-blue-600 hover:bg-blue-700 text-white min-w-[168px]"
            >
              {isDownloading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Generating Report...
                </>
              ) : (
                <>
                  <Download className="h-4 w-4" />
                  {exportFormat === "csv" ? "Download CSV" : "Download PDF"}
                </>
              )}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default ExportTaskReportModal;
