import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import SummaryCard from "@/components/ui/SummaryCard";
import { LeavePagination } from "@/components/leaves/LeavePagination";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { apiService, LeaveAllocationConfig, LeaveRequestResponse } from "@/lib/api";
import {
  formatCalendarYMD,
  getInclusiveCalendarDays,
  getISTYearMonthDay,
} from "@/utils/istCalendar";
import { useISTTodayYMD } from "@/hooks/useServerTime";
import {
  filterLeaveTransactionsByYear,
  getAvailableLeaveBalanceYears,
  getLeaveDaysWithinCalendarYear,
  roundLeaveDays,
} from "@/utils/leaveBalance";
import {
  AlertCircle,
  Building2,
  Calendar,
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  Clock,
  Eye,
  Filter,
  Info,
  RefreshCw,
  Search,
  ShieldAlert,
  Users,
  XCircle,
} from "lucide-react";

type EmployeeStatusCategory = "active" | "inactive" | "ex_employee";
type EmployeeStatusFilter = "all_status" | "active" | "inactive" | "ex_employee";
type ApprovalStatusType = "approved" | "pending" | "rejected" | "cancelled";

interface RawEmployeeRecord {
  user_id?: number | string;
  id?: number | string;
  employee_id?: string;
  employeeId?: string;
  name?: string;
  full_name?: string;
  email?: string;
  department?: string;
  department_name?: string;
  designation?: string;
  job_title?: string;
  role?: string;
  status?: string;
  employment_status?: string;
  is_active?: boolean | string | number;
  is_ex_employee?: boolean;
  resignation_date?: string | null;
}

interface RawLeaveRecord extends LeaveRequestResponse {
  id?: number | string;
  employee_id?: string;
  name?: string;
  department?: string;
  department_name?: string;
  role?: string;
  approved_by?: string | number | null;
  approved_by_name?: string | null;
  approver_name?: string | null;
  reviewed_by?: string | null;
  reviewer_name?: string | null;
  updated_at?: string;
  created_at?: string;
}

interface NormalizedEmployee {
  userId: string;
  employeeId: string;
  name: string;
  email: string;
  department: string;
  designation: string;
  role: string;
  statusCategory: EmployeeStatusCategory;
}

interface NormalizedLeaveTransaction {
  id: string;
  userId: string;
  employeeCode: string;
  leaveTypeKey: string;
  leaveTypeLabel: string;
  fromDate: string;
  toDate: string;
  days: number;
  reason: string;
  status: ApprovalStatusType;
  approvedBy: string;
  createdAt: string;
}

interface LeaveTypeBreakdownRow {
  key: string;
  label: string;
  allocated: number | null;
  used: number;
  remaining: number | null;
  isUnpaid: boolean;
  hasExplicitAllocation: boolean;
}

interface EmployeeBalanceRow extends NormalizedEmployee {
  totalAllocated: number;
  totalUsed: number;
  totalRemaining: number;
  unpaidUsed: number;
  breakdowns: LeaveTypeBreakdownRow[];
  transactions: NormalizedLeaveTransaction[];
}

export interface LeaveBalanceHistoryTabProps {
  availableDepartments?: string[];
  allocationConfigFallback?: LeaveAllocationConfig | null;
}

const LEAVE_TYPE_METADATA: Record<
  string,
  { label: string; shortCode?: string; isUnpaid?: boolean }
> = {
  casual: { label: "Casual Leave (CL)", shortCode: "CL" },
  sick: { label: "Sick Leave (SL)", shortCode: "SL" },
  earned: { label: "Earned Leave (EL)", shortCode: "EL" },
  privilege: { label: "Privilege Leave (PL)", shortCode: "PL" },
  annual: { label: "Annual Leave", shortCode: "AL" },
  other: { label: "Other Leave" },
  unpaid: { label: "Unpaid Leave (LOP)", shortCode: "LOP", isUnpaid: true },
};

const STANDARD_LEAVE_TYPE_ORDER = [
  "casual",
  "sick",
  "earned",
  "privilege",
  "annual",
  "other",
  "unpaid",
];

function normalizeRole(role?: string | null): string {
  return (role || "").trim().toLowerCase().replace(/[\s_-]+/g, "");
}

function normalizeLeaveTypeKey(rawType?: string | null): string {
  const cleaned = (rawType || "").trim().toLowerCase().replace(/[\s_-]+/g, " ");
  if (!cleaned) return "annual";
  if (cleaned === "cl" || cleaned.includes("casual")) return "casual";
  if (cleaned === "sl" || cleaned.includes("sick") || cleaned.includes("medical")) return "sick";
  if (cleaned === "el" || cleaned.includes("earned")) return "earned";
  if (cleaned === "pl" || cleaned.includes("privilege")) return "privilege";
  if (cleaned === "annual") return "annual";
  if (cleaned === "other") return "other";
  if (
    cleaned === "lop" ||
    cleaned === "lwp" ||
    cleaned.includes("unpaid") ||
    cleaned.includes("loss of pay")
  ) {
    return "unpaid";
  }
  return cleaned.replace(/\s+/g, "_");
}

function getLeaveTypeLabel(key: string): string {
  if (LEAVE_TYPE_METADATA[key]) {
    return LEAVE_TYPE_METADATA[key].label;
  }
  return key
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function normalizeApprovalStatus(rawStatus?: string | null): ApprovalStatusType {
  const val = (rawStatus || "").trim().toLowerCase();
  if (val === "approved" || val === "accept" || val === "accepted") return "approved";
  if (val === "rejected" || val === "declined" || val === "denied") return "rejected";
  if (val === "cancelled" || val === "canceled" || val === "revoked") return "cancelled";
  return "pending";
}

function classifyEmployeeStatus(emp: RawEmployeeRecord): EmployeeStatusCategory {
  const rawStatus = (emp.employment_status || emp.status || "")
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-");

  const hasResignationDate = Boolean(
    emp.resignation_date && String(emp.resignation_date).trim() !== "",
  );

  if (
    emp.is_ex_employee === true ||
    rawStatus === "ex-employee" ||
    rawStatus === "ex" ||
    rawStatus === "resigned" ||
    rawStatus === "terminated" ||
    hasResignationDate
  ) {
    return "ex_employee";
  }

  if (
    emp.is_active === false ||
    emp.is_active === "false" ||
    emp.is_active === 0 ||
    rawStatus === "inactive" ||
    rawStatus === "disabled"
  ) {
    return "inactive";
  }

  return "active";
}

function computeLeaveDays(req: RawLeaveRecord): number {
  const session = (req.leave_session || "").trim().toLowerCase();
  if (session === "before_lunch" || session === "after_lunch" || session.includes("half")) {
    return 0.5;
  }

  let calendarDays = 1;
  if (req.start_date && req.end_date) {
    calendarDays = getInclusiveCalendarDays(req.start_date, req.end_date);
  }

  const numericDuration = Number(req.duration_days);
  if (!Number.isNaN(numericDuration) && numericDuration > 0) {
    // Backend duration_days stores per-day unit (1 or 0.5); use inclusive calendar span for multi-day UI display.
    if (calendarDays > 1 && numericDuration === 1) {
      return calendarDays;
    }
    return Number(numericDuration.toFixed(2));
  }

  return calendarDays;
}

function formatLeaveCount(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

function formatDisplayDate(dateStr?: string | null): string {
  if (!dateStr) return "-";
  return formatCalendarYMD(dateStr, "dd MMM yyyy", dateStr);
}

function normalizeTransaction(raw: RawLeaveRecord): NormalizedLeaveTransaction {
  const key = normalizeLeaveTypeKey(raw.leave_type);
  const status = normalizeApprovalStatus(raw.status);
  const approverCandidate =
    raw.approver_name ||
    raw.approved_by_name ||
    raw.reviewer_name ||
    raw.reviewed_by ||
    (raw.approved_by !== null && raw.approved_by !== undefined && String(raw.approved_by).trim() !== ""
      ? String(raw.approved_by)
      : "");

  return {
    id: String(raw.leave_id ?? raw.id ?? `${raw.user_id}-${raw.start_date}-${raw.end_date}-${raw.leave_type}`),
    userId: String(raw.user_id ?? ""),
    employeeCode: String(raw.employee_id ?? ""),
    leaveTypeKey: key,
    leaveTypeLabel: getLeaveTypeLabel(key),
    fromDate: raw.start_date || "",
    toDate: raw.end_date || raw.start_date || "",
    days: computeLeaveDays(raw),
    reason: (raw.reason || "").trim() || "-",
    status,
    approvedBy:
      approverCandidate ||
      (status === "pending" ? "Pending" : "-"),
    createdAt: raw.created_at || raw.start_date || "",
  };
}

interface LeaveAllocationConfigRecord extends LeaveAllocationConfig {
  totalAnnualLeave?: number;
  sickLeaveAllocation?: number;
  casualLeaveAllocation?: number;
  otherLeaveAllocation?: number;
}

function parseAllocationConfig(raw?: LeaveAllocationConfigRecord | null): {
  annualPool: number;
  sick: number;
  casual: number;
  other: number;
} {
  if (!raw) {
    return { annualPool: 0, sick: 0, casual: 0, other: 0 };
  }
  const sick = Math.max(0, Number(raw.sick_leave_allocation ?? raw.sickLeaveAllocation ?? 0) || 0);
  const casual = Math.max(0, Number(raw.casual_leave_allocation ?? raw.casualLeaveAllocation ?? 0) || 0);
  const other = Math.max(0, Number(raw.other_leave_allocation ?? raw.otherLeaveAllocation ?? 0) || 0);
  const rawAnnual = Math.max(0, Number(raw.total_annual_leave ?? raw.totalAnnualLeave ?? 0) || 0);
  const annualPool = rawAnnual > 0 ? rawAnnual : sick + casual;
  return { annualPool, sick, casual, other };
}

export const LeaveBalanceHistoryTab: React.FC<LeaveBalanceHistoryTabProps> = ({
  availableDepartments = [],
  allocationConfigFallback = null,
}) => {
  const { user } = useAuth();
  const { toast } = useToast();

  const normalizedRole = normalizeRole(user?.role);
  const isAuthorized = normalizedRole === "admin" || normalizedRole === "hr";

  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [employees, setEmployees] = useState<NormalizedEmployee[]>([]);
  const [leaveRecords, setLeaveRecords] = useState<RawLeaveRecord[]>([]);
  const [allocationConfig, setAllocationConfig] = useState<LeaveAllocationConfig | null>(
    allocationConfigFallback,
  );
  const [dataWarning, setDataWarning] = useState<string | null>(null);

  // Filters & Search
  const syncedTodayYMD = useISTTodayYMD();
  const currentISTYear = useMemo(
    () => Number(syncedTodayYMD.slice(0, 4)) || getISTYearMonthDay().year,
    [syncedTodayYMD],
  );
  const yearOptions = useMemo(
    () => getAvailableLeaveBalanceYears(currentISTYear, 5),
    [currentISTYear],
  );
  const [selectedYearFilter, setSelectedYearFilter] = useState<string>(() =>
    String(getISTYearMonthDay().year),
  );
  const hasUserSelectedYearRef = React.useRef<boolean>(false);

  useEffect(() => {
    if (!hasUserSelectedYearRef.current) {
      setSelectedYearFilter(String(currentISTYear));
    }
  }, [currentISTYear]);

  const [searchQuery, setSearchQuery] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState("all");
  const [leaveTypeFilter, setLeaveTypeFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<EmployeeStatusFilter>("all_status");

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(5);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyItemsPerPage, setHistoryItemsPerPage] = useState(5);

  // Details Modal
  const [selectedEmployee, setSelectedEmployee] = useState<EmployeeBalanceRow | null>(null);
  const [isDetailsModalOpen, setIsDetailsModalOpen] = useState(false);
  const [isLoadingEmployeeHistory, setIsLoadingEmployeeHistory] = useState(false);
  const [employeeSpecificLeaves, setEmployeeSpecificLeaves] = useState<
    Record<string, RawLeaveRecord[]>
  >({});

  const fetchData = useCallback(
    async (showToastOnRefresh = false) => {
      if (!isAuthorized) return;

      if (showToastOnRefresh) {
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
      }
      setDataWarning(null);

      try {
        const [
          activeEmployeesRes,
          exEmployeesRes,
          allocCurrentRes,
          allocLegacyRes,
          approvalsRes,
          approvalsHistoryRes,
          allLeavesRes,
        ] = await Promise.allSettled([
          apiService.getEmployees({ is_active: "all" }),
          apiService.getEmployees({ is_active: "ex-employee" }),
          apiService.getCurrentLeaveAllocationConfig(),
          apiService.getCurrentLeaveAllocation(),
          apiService.getLeaveApprovals(),
          apiService.getLeaveApprovalsHistory({ period: "all" }),
          apiService.getLeaveRequests("all"),
        ]);

        // 1. Merge Employees cleanly
        const mergedEmployeesMap = new Map<string, NormalizedEmployee>();
        const collectEmployees = (list: unknown) => {
          if (!Array.isArray(list)) return;
          list.forEach((rawItem) => {
            const emp = rawItem as RawEmployeeRecord;
            const userId = String(emp.user_id ?? emp.id ?? "").trim();
            const employeeId = String(emp.employee_id ?? emp.employeeId ?? userId).trim();
            if (!userId && !employeeId) return;
            const dedupeKey = userId || employeeId;
            const existing = mergedEmployeesMap.get(dedupeKey);
            const classifiedStatus = classifyEmployeeStatus(emp);

            const normalized: NormalizedEmployee = {
              userId: userId || employeeId,
              employeeId: employeeId || userId,
              name: (emp.name || emp.full_name || "Unknown Employee").trim(),
              email: (emp.email || "").trim(),
              department: (emp.department || emp.department_name || "Unassigned").trim() || "Unassigned",
              designation: (emp.designation || emp.job_title || emp.role || "-").trim() || "-",
              role: (emp.role || "employee").trim(),
              statusCategory:
                existing?.statusCategory === "ex_employee"
                  ? "ex_employee"
                  : classifiedStatus,
            };
            mergedEmployeesMap.set(dedupeKey, normalized);
          });
        };

        if (activeEmployeesRes.status === "fulfilled") {
          collectEmployees(activeEmployeesRes.value);
        }
        if (exEmployeesRes.status === "fulfilled") {
          collectEmployees(exEmployeesRes.value);
        }

        if (
          activeEmployeesRes.status === "rejected" &&
          exEmployeesRes.status === "rejected"
        ) {
          setDataWarning("Unable to load employee list from the server.");
        }

        setEmployees(Array.from(mergedEmployeesMap.values()));

        // 2. Resolve Leave Allocation Config
        let resolvedConfig: LeaveAllocationConfig | null = allocationConfigFallback;
        if (allocCurrentRes.status === "fulfilled" && allocCurrentRes.value) {
          resolvedConfig = allocCurrentRes.value;
        } else if (allocLegacyRes.status === "fulfilled" && allocLegacyRes.value) {
          resolvedConfig = allocLegacyRes.value;
        }
        setAllocationConfig(resolvedConfig);

        // 3. Merge Leave Records across available leave endpoints, deduplicating by leave_id
        const leavesById = new Map<string, RawLeaveRecord>();
        const ingestLeaves = (list: unknown) => {
          if (!Array.isArray(list)) return;
          list.forEach((item) => {
            const record = item as RawLeaveRecord;
            if (!record) return;
            if ((record.leave_type || "").trim().toLowerCase() === "wfh") return;
            const key = String(
              record.leave_id ??
                record.id ??
                `${record.user_id}-${record.start_date}-${record.end_date}-${record.leave_type}`,
            );
            const existing = leavesById.get(key);
            if (!existing) {
              leavesById.set(key, record);
            } else {
              // Merge to preserve approver/name metadata from approvals endpoints
              leavesById.set(key, {
                ...existing,
                ...record,
                approver_name: record.approver_name || existing.approver_name,
                approved_by_name: record.approved_by_name || existing.approved_by_name,
                approved_by: record.approved_by ?? existing.approved_by,
              });
            }
          });
        };

        if (allLeavesRes.status === "fulfilled") ingestLeaves(allLeavesRes.value);
        if (approvalsRes.status === "fulfilled") ingestLeaves(approvalsRes.value);
        if (approvalsHistoryRes.status === "fulfilled") ingestLeaves(approvalsHistoryRes.value);

        setLeaveRecords(Array.from(leavesById.values()));

        if (showToastOnRefresh) {
          toast({
            title: "Refreshed",
            description: "Employee leave balances and history updated.",
          });
        }
      } catch (error) {
        console.error("Failed to fetch leave balance & history data:", error);
        setDataWarning("Some leave records could not be loaded. Please try refreshing.");
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [allocationConfigFallback, isAuthorized, toast],
  );

  useEffect(() => {
    fetchData(false);
  }, [fetchData]);

  // Keep fallback config synced if LeaveManagement fetches it after mount
  useEffect(() => {
    if (!allocationConfig && allocationConfigFallback) {
      setAllocationConfig(allocationConfigFallback);
    }
  }, [allocationConfig, allocationConfigFallback]);

  const parsedConfig = useMemo(
    () => parseAllocationConfig(allocationConfig),
    [allocationConfig],
  );

  // Build normalized transactions grouped by userId and by employeeCode
  const transactionsByUser = useMemo(() => {
    const combinedByKey = new Map<string, RawLeaveRecord>();
    leaveRecords.forEach((rec) => {
      const key = String(
        rec.leave_id ??
          rec.id ??
          `${rec.user_id}-${rec.start_date}-${rec.end_date}-${rec.leave_type}`,
      );
      combinedByKey.set(key, rec);
    });

    Object.values(employeeSpecificLeaves).forEach((list) => {
      list.forEach((rec) => {
        if ((rec.leave_type || "").trim().toLowerCase() === "wfh") return;
        const key = String(
          rec.leave_id ??
            rec.id ??
            `${rec.user_id}-${rec.start_date}-${rec.end_date}-${rec.leave_type}`,
        );
        const existing = combinedByKey.get(key);
        combinedByKey.set(key, existing ? { ...existing, ...rec } : rec);
      });
    });

    const mapByUserId = new Map<string, NormalizedLeaveTransaction[]>();
    combinedByKey.forEach((rec) => {
      const tx = normalizeTransaction(rec);
      if (!tx.userId) return;
      const list = mapByUserId.get(tx.userId) || [];
      list.push(tx);
      mapByUserId.set(tx.userId, list);
    });

    mapByUserId.forEach((list, userId) => {
      list.sort((a, b) => {
        const timeA = new Date(a.fromDate || a.createdAt).getTime() || 0;
        const timeB = new Date(b.fromDate || b.createdAt).getTime() || 0;
        return timeB - timeA;
      });
      mapByUserId.set(userId, list);
    });

    return mapByUserId;
  }, [leaveRecords, employeeSpecificLeaves]);

  // Dynamically discover all leave types present in system/history for filter & breakdown
  const discoveredLeaveTypeKeys = useMemo(() => {
    const keys = new Set<string>(["casual", "sick"]);
    if (parsedConfig.other > 0) keys.add("other");

    leaveRecords.forEach((rec) => {
      if ((rec.leave_type || "").trim().toLowerCase() === "wfh") return;
      keys.add(normalizeLeaveTypeKey(rec.leave_type));
    });

    Object.values(employeeSpecificLeaves).forEach((list) => {
      list.forEach((rec) => {
        if ((rec.leave_type || "").trim().toLowerCase() === "wfh") return;
        keys.add(normalizeLeaveTypeKey(rec.leave_type));
      });
    });

    return Array.from(keys).sort((a, b) => {
      const idxA = STANDARD_LEAVE_TYPE_ORDER.indexOf(a);
      const idxB = STANDARD_LEAVE_TYPE_ORDER.indexOf(b);
      if (idxA !== -1 && idxB !== -1) return idxA - idxB;
      if (idxA !== -1) return -1;
      if (idxB !== -1) return 1;
      return a.localeCompare(b);
    });
  }, [leaveRecords, employeeSpecificLeaves, parsedConfig.other]);

  // Compute full employee balance rows scoped to the selected calendar year
  const isHistoricalOrAllYearsView = selectedYearFilter !== String(currentISTYear);
  const employeeBalanceRows = useMemo<EmployeeBalanceRow[]>(() => {
    const selectedYearNum =
      selectedYearFilter === "all" ? null : Number(selectedYearFilter);

    return employees.map((emp) => {
      const allTransactions = transactionsByUser.get(emp.userId) || [];
      const transactions = filterLeaveTransactionsByYear(
        allTransactions,
        selectedYearFilter,
      );

      // Only APPROVED leaves overlapping the scoped year are deducted; rejected/cancelled/pending are NEVER counted as used.
      const usedByType = new Map<string, number>();
      transactions.forEach((tx) => {
        if (tx.status !== "approved") return;
        const effectiveDays =
          selectedYearNum !== null && Number.isInteger(selectedYearNum)
            ? getLeaveDaysWithinCalendarYear(tx.fromDate, tx.toDate, tx.days, selectedYearNum)
            : tx.days;
        if (effectiveDays <= 0) return;
        usedByType.set(
          tx.leaveTypeKey,
          roundLeaveDays((usedByType.get(tx.leaveTypeKey) || 0) + effectiveDays),
        );
      });

      const paidAnnualAllocated = parsedConfig.annualPool;
      const otherAllocated = parsedConfig.other;
      const totalAllocated = paidAnnualAllocated + otherAllocated;

      let totalPaidDeducted = 0;
      usedByType.forEach((days, key) => {
        if (key === "unpaid") return; // Unpaid/LOP does not deduct from paid leave balance
        totalPaidDeducted = roundLeaveDays(totalPaidDeducted + days);
      });

      const unpaidUsed = usedByType.get("unpaid") || 0;
      const totalRemaining = Math.max(0, roundLeaveDays(totalAllocated - totalPaidDeducted));

      // Build per-leave-type breakdown covering both configured & employee-specific types
      const employeeTypeKeys = new Set<string>(["casual", "sick"]);
      if (otherAllocated > 0) employeeTypeKeys.add("other");
      transactions.forEach((tx) => employeeTypeKeys.add(tx.leaveTypeKey));

      const sortedKeys = Array.from(employeeTypeKeys).sort((a, b) => {
        const idxA = STANDARD_LEAVE_TYPE_ORDER.indexOf(a);
        const idxB = STANDARD_LEAVE_TYPE_ORDER.indexOf(b);
        if (idxA !== -1 && idxB !== -1) return idxA - idxB;
        if (idxA !== -1) return -1;
        if (idxB !== -1) return 1;
        return a.localeCompare(b);
      });

      const breakdowns: LeaveTypeBreakdownRow[] = sortedKeys.map((key) => {
        const used = usedByType.get(key) || 0;
        const isUnpaid = key === "unpaid";

        let allocated: number | null = null;
        if (key === "casual") allocated = parsedConfig.casual;
        else if (key === "sick") allocated = parsedConfig.sick;
        else if (key === "other") allocated = parsedConfig.other;
        else if (key === "annual") allocated = paidAnnualAllocated;

        const hasExplicitAllocation = allocated !== null;
        const remaining = isUnpaid
          ? null
          : hasExplicitAllocation && allocated !== null
            ? Math.max(0, allocated - used)
            : null;

        return {
          key,
          label: getLeaveTypeLabel(key),
          allocated,
          used,
          remaining,
          isUnpaid,
          hasExplicitAllocation,
        };
      });

      return {
        ...emp,
        totalAllocated,
        totalUsed: totalPaidDeducted,
        totalRemaining,
        unpaidUsed,
        breakdowns,
        transactions,
      };
    });
  }, [employees, parsedConfig, transactionsByUser, selectedYearFilter]);

  // Department options merged from directory + employee records
  const departmentOptions = useMemo(() => {
    const depts = new Set<string>();
    availableDepartments.forEach((d) => {
      if (d && d.trim()) depts.add(d.trim());
    });
    employees.forEach((emp) => {
      if (emp.department && emp.department !== "Unassigned") {
        depts.add(emp.department);
      }
    });
    return Array.from(depts).sort((a, b) => a.localeCompare(b));
  }, [availableDepartments, employees]);

  // Apply Search, Department, Leave Type, and Status Filters
  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return employeeBalanceRows
      .filter((row) => {
        // Status filter:
        // "all_status" mirrors Employee Directory: shows Active + Inactive and hides Ex Employees unless specifically selected.
        if (statusFilter === "all_status") {
          if (row.statusCategory === "ex_employee") return false;
        } else if (row.statusCategory !== statusFilter) {
          return false;
        }

        // Department filter
        if (departmentFilter !== "all") {
          if (row.department.toLowerCase() !== departmentFilter.toLowerCase()) {
            return false;
          }
        }

        // Search filter (Employee Name or Employee ID)
        if (q) {
          const matchesName = row.name.toLowerCase().includes(q);
          const matchesEmpId = row.employeeId.toLowerCase().includes(q);
          const matchesDept = row.department.toLowerCase().includes(q);
          if (!matchesName && !matchesEmpId && !matchesDept) {
            return false;
          }
        }

        // Leave Type filter: if specific type selected, ensure relevant allocation or request history exists
        if (leaveTypeFilter !== "all") {
          const matchingBreakdown = row.breakdowns.find((b) => b.key === leaveTypeFilter);
          const hasRequestsOfType = row.transactions.some(
            (tx) => tx.leaveTypeKey === leaveTypeFilter,
          );
          const hasAllocationOfType =
            matchingBreakdown !== undefined &&
            matchingBreakdown.allocated !== null &&
            matchingBreakdown.allocated > 0;
          if (!hasRequestsOfType && !hasAllocationOfType) {
            return false;
          }
        }

        return true;
      })
      .map((row) => {
        // When a specific Leave Type is filtered, reflect that type's allocated/used/remaining in table & cards
        if (leaveTypeFilter === "all") {
          return {
            row,
            displayAllocated: row.totalAllocated,
            displayUsed: row.totalUsed,
            displayRemaining: row.totalRemaining,
          };
        }

        const breakdown = row.breakdowns.find((b) => b.key === leaveTypeFilter);
        const alloc = breakdown?.allocated ?? 0;
        const used = breakdown?.used ?? 0;
        const remaining =
          breakdown?.isUnpaid || breakdown?.remaining === null
            ? 0
            : breakdown.remaining;

        return {
          row,
          displayAllocated: alloc,
          displayUsed: used,
          displayRemaining: remaining,
        };
      });
  }, [
    employeeBalanceRows,
    searchQuery,
    departmentFilter,
    leaveTypeFilter,
    statusFilter,
  ]);

  // Reset pagination whenever filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, departmentFilter, leaveTypeFilter, statusFilter, selectedYearFilter, itemsPerPage]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / itemsPerPage));
  const paginatedRows = useMemo(() => {
    const startIndex = (currentPage - 1) * itemsPerPage;
    return filteredRows.slice(startIndex, startIndex + itemsPerPage);
  }, [filteredRows, currentPage, itemsPerPage]);

  // Dynamic Summary Cards totals across filtered dataset
  const summaryMetrics = useMemo(() => {
    const totalEmployees = filteredRows.length;
    let totalAllocatedLeaves = 0;
    let totalUsedLeaves = 0;
    let totalRemainingLeaves = 0;

    filteredRows.forEach((item) => {
      totalAllocatedLeaves += item.displayAllocated;
      totalUsedLeaves += item.displayUsed;
      totalRemainingLeaves += item.displayRemaining;
    });

    return {
      totalEmployees,
      totalAllocatedLeaves,
      totalUsedLeaves,
      totalRemainingLeaves,
    };
  }, [filteredRows]);

  // Keep selectedEmployee updated if employeeSpecificLeaves arrives
  const activeSelectedEmployee = useMemo(() => {
    if (!selectedEmployee) return null;
    return (
      employeeBalanceRows.find((r) => r.userId === selectedEmployee.userId) ||
      selectedEmployee
    );
  }, [selectedEmployee, employeeBalanceRows]);

  const historyTransactions = useMemo(
    () => activeSelectedEmployee?.transactions ?? [],
    [activeSelectedEmployee?.transactions],
  );
  const historyTotalPages = Math.max(1, Math.ceil(historyTransactions.length / historyItemsPerPage));
  const safeHistoryPage = Math.min(historyPage, historyTotalPages);
  const paginatedHistoryTransactions = useMemo(() => {
    const start = (safeHistoryPage - 1) * historyItemsPerPage;
    return historyTransactions.slice(start, start + historyItemsPerPage);
  }, [historyTransactions, safeHistoryPage, historyItemsPerPage]);

  const handleViewDetails = async (row: EmployeeBalanceRow) => {
    setSelectedEmployee(row);
    setHistoryPage(1);
    setIsDetailsModalOpen(true);
    setIsLoadingEmployeeHistory(true);

    try {
      const response = await apiService.getLeaveRequestsByEmployee(row.userId);
      if (Array.isArray(response)) {
        setEmployeeSpecificLeaves((prev) => ({
          ...prev,
          [row.userId]: response as RawLeaveRecord[],
        }));
      }
    } catch (error) {
      // Fall back gracefully to already-loaded approvals/history dataset
      console.warn(
        `Could not hydrate /leave/employee/${row.userId}, using organization leave cache:`,
        error,
      );
    } finally {
      setIsLoadingEmployeeHistory(false);
    }
  };

  const renderApprovalStatusBadge = (status: ApprovalStatusType) => {
    switch (status) {
      case "approved":
        return (
          <Badge className="bg-emerald-100 text-emerald-800 border border-emerald-300 hover:bg-emerald-100 font-semibold gap-1">
            <CheckCircle2 className="h-3 w-3" />
            Approved
          </Badge>
        );
      case "rejected":
        return (
          <Badge className="bg-rose-100 text-rose-800 border border-rose-300 hover:bg-rose-100 font-semibold gap-1">
            <XCircle className="h-3 w-3" />
            Rejected
          </Badge>
        );
      case "cancelled":
        return (
          <Badge className="bg-slate-100 text-slate-700 border border-slate-300 hover:bg-slate-100 font-semibold gap-1">
            <AlertCircle className="h-3 w-3" />
            Cancelled
          </Badge>
        );
      case "pending":
      default:
        return (
          <Badge className="bg-amber-100 text-amber-800 border border-amber-300 hover:bg-amber-100 font-semibold gap-1">
            <Clock className="h-3 w-3" />
            Pending
          </Badge>
        );
    }
  };

  const renderEmployeeStatusBadge = (statusCategory: EmployeeStatusCategory) => {
    switch (statusCategory) {
      case "active":
        return (
          <Badge className="bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-50 font-semibold">
            Active
          </Badge>
        );
      case "inactive":
        return (
          <Badge className="bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-50 font-semibold">
            Inactive
          </Badge>
        );
      case "ex_employee":
        return (
          <Badge className="bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-50 font-semibold">
            Ex Employee
          </Badge>
        );
    }
  };

  if (!isAuthorized) {
    return (
      <Card className="border-2 border-black rounded-2xl shadow-lg">
        <CardContent className="p-8 flex flex-col items-center justify-center text-center space-y-3">
          <div className="h-12 w-12 rounded-2xl bg-rose-100 flex items-center justify-center">
            <ShieldAlert className="h-6 w-6 text-rose-600" />
          </div>
          <h3 className="text-lg font-black text-black dark:text-white">
            Access Restricted
          </h3>
          <p className="text-sm text-muted-foreground max-w-md">
            Leave Balance &amp; History is accessible only to Admin and HR roles.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {/* 4 Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-stretch">
        <SummaryCard
          title="Total Employees"
          value={summaryMetrics.totalEmployees}
          icon={Users}
          iconColor="text-indigo-600"
          iconBg="bg-indigo-50"
        />
        <SummaryCard
          title="Total Allocated Leaves"
          value={
            isHistoricalOrAllYearsView
              ? "N/A"
              : formatLeaveCount(summaryMetrics.totalAllocatedLeaves)
          }
          icon={CalendarDays}
          iconColor="text-blue-600"
          iconBg="bg-blue-50"
        />
        <SummaryCard
          title="Total Used Leaves"
          value={formatLeaveCount(summaryMetrics.totalUsedLeaves)}
          icon={CalendarClock}
          iconColor="text-amber-600"
          iconBg="bg-amber-50"
        />
        <SummaryCard
          title="Total Remaining Leaves"
          value={
            isHistoricalOrAllYearsView
              ? "N/A"
              : formatLeaveCount(summaryMetrics.totalRemainingLeaves)
          }
          icon={CalendarCheck}
          iconColor="text-emerald-600"
          iconBg="bg-emerald-50"
        />
      </div>

      {/* Main Directory & Leave Balance Card */}
      <Card className="border-2 border-black dark:border-gray-700 rounded-2xl shadow-lg bg-white dark:bg-gray-900 overflow-hidden">
        <CardHeader className="border-b-2 border-black dark:border-gray-700 bg-[#bae6fd] dark:bg-sky-950/60 text-slate-900 dark:text-white p-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="min-w-0">
              <CardTitle className="text-xl font-black text-slate-900 dark:text-white flex items-center gap-2">
                <Calendar className="h-5 w-5 text-indigo-700 dark:text-indigo-400 shrink-0" />
                <span>Leave Balance &amp; History</span>
              </CardTitle>
              <CardDescription className="text-sm font-semibold text-slate-700 dark:text-slate-300 mt-1">
                Employee-wise leave allocation, approved usage, remaining balance, and detailed leave history.
              </CardDescription>
            </div>

            <div className="flex items-center shrink-0">
              <Button
                variant="outline"
                size="sm"
                onClick={() => fetchData(true)}
                disabled={isLoading || isRefreshing}
                className="border-2 border-black rounded-xl font-bold h-10 px-4 bg-white hover:bg-slate-100 text-black dark:bg-gray-900 dark:text-white dark:hover:bg-gray-800"
              >
                <RefreshCw
                  className={`h-4 w-4 mr-1.5 ${isRefreshing ? "animate-spin" : ""}`}
                />
                Refresh
              </Button>
            </div>
          </div>

          {dataWarning && (
            <div className="mt-4 flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-800">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{dataWarning}</span>
            </div>
          )}

          {isHistoricalOrAllYearsView && (
            <div className="mt-4 flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-semibold text-amber-900 dark:bg-amber-950/40 dark:border-amber-800 dark:text-amber-200">
              <Info className="h-4 w-4 shrink-0 mt-0.5" />
              <span>
                Historical employee allocation snapshots are unavailable for{" "}
                {selectedYearFilter === "all" ? "all years" : `calendar year ${selectedYearFilter}`}.
                Displayed totals reflect year-scoped approved leave usage and transaction history only; historical allocated and remaining balances are shown as N/A.
              </span>
            </div>
          )}

          {/* Search & Filters */}
          <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-center">
            <div className="relative lg:col-span-4">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search by Employee Name or ID..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-9 h-10 border-2 border-gray-300 dark:border-gray-700 rounded-xl bg-white dark:bg-gray-950"
              />
            </div>

            <div className="lg:col-span-2">
              <Select
                value={selectedYearFilter}
                onValueChange={(val) => {
                  hasUserSelectedYearRef.current = val !== String(currentISTYear);
                  setSelectedYearFilter(val);
                }}
              >
                <SelectTrigger
                  aria-label="Filter Leave Balance Calendar Year"
                  className="h-10 border-2 border-gray-300 dark:border-gray-700 rounded-xl bg-white dark:bg-gray-950"
                >
                  <div className="flex items-center gap-2 truncate">
                    <CalendarDays className="h-4 w-4 text-muted-foreground shrink-0" />
                    <SelectValue placeholder="Calendar Year" />
                  </div>
                </SelectTrigger>
                <SelectContent>
                  {yearOptions.map((yr) => (
                    <SelectItem key={yr} value={String(yr)}>
                      {yr}{yr === currentISTYear ? " (Current)" : ""}
                    </SelectItem>
                  ))}
                  <SelectItem value="all">All Years</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="lg:col-span-2">
              <Select value={departmentFilter} onValueChange={setDepartmentFilter}>
                <SelectTrigger className="h-10 border-2 border-gray-300 dark:border-gray-700 rounded-xl bg-white dark:bg-gray-950">
                  <div className="flex items-center gap-2 truncate">
                    <Building2 className="h-4 w-4 text-muted-foreground shrink-0" />
                    <SelectValue placeholder="All Departments" />
                  </div>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Departments</SelectItem>
                  {departmentOptions.map((dept) => (
                    <SelectItem key={dept} value={dept}>
                      {dept}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="lg:col-span-2">
              <Select value={leaveTypeFilter} onValueChange={setLeaveTypeFilter}>
                <SelectTrigger className="h-10 border-2 border-gray-300 dark:border-gray-700 rounded-xl bg-white dark:bg-gray-950">
                  <div className="flex items-center gap-2 truncate">
                    <Filter className="h-4 w-4 text-muted-foreground shrink-0" />
                    <SelectValue placeholder="All Leave Types" />
                  </div>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Leave Types (Paid Total)</SelectItem>
                  {discoveredLeaveTypeKeys.map((key) => (
                    <SelectItem key={key} value={key}>
                      {getLeaveTypeLabel(key)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="lg:col-span-2">
              <Select
                value={statusFilter}
                onValueChange={(val) => setStatusFilter(val as EmployeeStatusFilter)}
              >
                <SelectTrigger className="h-10 border-2 border-gray-300 dark:border-gray-700 rounded-xl bg-white dark:bg-gray-950">
                  <SelectValue placeholder="All Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all_status">All Status</SelectItem>
                  <SelectItem value="active">Active</SelectItem>
                  <SelectItem value="inactive">Inactive</SelectItem>
                  <SelectItem value="ex_employee">Ex Employee</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {isLoading ? (
            <div className="p-6 space-y-3">
              {Array.from({ length: 6 }).map((_, idx) => (
                <Skeleton key={idx} className="h-12 w-full rounded-xl" />
              ))}
            </div>
          ) : paginatedRows.length === 0 ? (
            <div className="p-12 text-center space-y-2">
              <Users className="h-10 w-10 text-muted-foreground mx-auto opacity-60" />
              <p className="text-base font-bold text-black dark:text-white">
                No matching employee leave records found
              </p>
              <p className="text-sm text-muted-foreground">
                Try adjusting your search query, department, leave type, or employee status filter.
              </p>
            </div>
          ) : (
            <div className="w-full overflow-x-auto">
              <Table className="w-full min-w-[760px] lg:min-w-0 table-fixed">
                <TableHeader>
                  <TableRow className="bg-gray-50 dark:bg-gray-800/60 border-b border-gray-200 dark:border-gray-700">
                    <TableHead className="w-[10%] px-2 py-3 font-extrabold text-black dark:text-white text-center text-xs sm:text-sm leading-tight">
                      Employee ID
                    </TableHead>
                    <TableHead className="w-[19%] px-2 py-3 font-extrabold text-black dark:text-white text-center text-xs sm:text-sm leading-tight">
                      Employee Name
                    </TableHead>
                    <TableHead className="w-[13%] px-2 py-3 font-extrabold text-black dark:text-white text-center text-xs sm:text-sm leading-tight">
                      Department
                    </TableHead>
                    <TableHead className="w-[14%] px-2 py-3 font-extrabold text-black dark:text-white text-center text-xs sm:text-sm leading-tight">
                      Designation
                    </TableHead>
                    <TableHead className="w-[11%] px-2 py-3 font-extrabold text-black dark:text-white text-center text-xs sm:text-sm leading-tight">
                      Total Allocated Leaves
                    </TableHead>
                    <TableHead className="w-[9%] px-2 py-3 font-extrabold text-black dark:text-white text-center text-xs sm:text-sm leading-tight">
                      Used Leaves
                    </TableHead>
                    <TableHead className="w-[10%] px-2 py-3 font-extrabold text-black dark:text-white text-center text-xs sm:text-sm leading-tight">
                      Remaining Leaves
                    </TableHead>
                    <TableHead className="w-[14%] px-2 py-3 font-extrabold text-black dark:text-white text-center text-xs sm:text-sm leading-tight">
                      Action
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {paginatedRows.map(({ row, displayAllocated, displayUsed, displayRemaining }) => (
                    <TableRow
                      key={row.userId}
                      className="hover:bg-indigo-50/40 dark:hover:bg-gray-800/40 transition-colors"
                    >
                      <TableCell className="w-[10%] px-2 py-3 text-center font-bold text-xs sm:text-sm text-indigo-700 dark:text-indigo-300 [overflow-wrap:anywhere]">
                        {row.employeeId}
                      </TableCell>
                      <TableCell className="w-[19%] px-2 py-3 text-center">
                        <div className="flex flex-col items-center justify-center gap-1 text-center w-full min-w-0">
                          <span className="w-full min-w-0 font-bold text-black dark:text-white break-words [overflow-wrap:anywhere] leading-snug">
                            {row.name}
                          </span>
                          <div className="flex items-center justify-center gap-1.5 flex-wrap">
                            {renderEmployeeStatusBadge(row.statusCategory)}
                            {row.unpaidUsed > 0 && leaveTypeFilter === "all" && (
                              <span className="text-[11px] font-medium text-muted-foreground">
                                LOP: {formatLeaveCount(row.unpaidUsed)}d
                              </span>
                            )}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="w-[13%] px-2 py-3 text-center text-sm font-medium text-gray-700 dark:text-gray-300 break-words [overflow-wrap:anywhere]">
                        {row.department}
                      </TableCell>
                      <TableCell className="w-[14%] px-2 py-3 text-center text-sm text-gray-600 dark:text-gray-400 break-words [overflow-wrap:anywhere]">
                        {row.designation}
                      </TableCell>
                      <TableCell className="w-[11%] px-2 py-3 text-center font-bold text-blue-700 dark:text-blue-400 whitespace-nowrap">
                        {isHistoricalOrAllYearsView || leaveTypeFilter === "unpaid"
                          ? "N/A"
                          : formatLeaveCount(displayAllocated)}
                      </TableCell>
                      <TableCell className="w-[9%] px-2 py-3 text-center font-bold text-amber-700 dark:text-amber-400 whitespace-nowrap">
                        {formatLeaveCount(displayUsed)}
                      </TableCell>
                      <TableCell className="w-[10%] px-2 py-3 text-center whitespace-nowrap">
                        {isHistoricalOrAllYearsView || leaveTypeFilter === "unpaid" ? (
                          <span className="text-xs font-semibold text-muted-foreground">
                            N/A
                          </span>
                        ) : (
                          <span
                            className={`inline-flex items-center justify-center px-2.5 py-0.5 rounded-lg text-sm font-extrabold ${
                              displayRemaining === 0
                                ? "bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"
                                : "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                            }`}
                          >
                            {formatLeaveCount(displayRemaining)}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="w-[14%] px-2 py-3 text-center whitespace-nowrap">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleViewDetails(row)}
                          className="h-8 px-2.5 text-xs border-2 border-black rounded-xl font-bold hover:bg-indigo-600 hover:text-white transition-colors whitespace-nowrap"
                        >
                          <Eye className="h-3.5 w-3.5 mr-1 shrink-0" />
                          View Details
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}

          {/* Pagination */}
          {!isLoading && filteredRows.length > 0 && (
            <div className="p-4 border-t border-gray-200 dark:border-gray-800">
              <LeavePagination
                currentPage={currentPage}
                totalItems={filteredRows.length}
                itemsPerPage={itemsPerPage}
                onItemsPerPageChange={setItemsPerPage}
                entriesLabel="employees"
              />
            </div>
          )}
        </CardContent>
      </Card>

      {/* Employee Leave Details Modal */}
      <Dialog open={isDetailsModalOpen} onOpenChange={setIsDetailsModalOpen}>
        <DialogContent className="!flex flex-col w-[calc(100vw-2rem)] max-w-4xl max-h-[90vh] overflow-hidden border-2 border-black rounded-2xl p-0 bg-white dark:bg-gray-900">
          {activeSelectedEmployee && (
            <>
              <DialogHeader className="p-6 !pr-14 !bg-[#bae6fd] dark:!bg-sky-950/60 !text-slate-900 dark:!text-white !border-b-2 !border-[#858282] w-full min-w-0 shrink-0">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 w-full min-w-0">
                  <div className="min-w-0 flex-1">
                    <DialogTitle className="text-xl font-black text-slate-900 dark:text-white flex items-center gap-2 flex-wrap">
                      <span className="break-words [overflow-wrap:anywhere] min-w-0">
                        {activeSelectedEmployee.name}
                      </span>
                      <Badge variant="outline" className="border-black bg-white/80 text-black font-bold shrink-0">
                        {activeSelectedEmployee.employeeId}
                      </Badge>
                      {renderEmployeeStatusBadge(activeSelectedEmployee.statusCategory)}
                    </DialogTitle>
                    <DialogDescription className="text-sm font-semibold text-slate-700 dark:text-slate-300 mt-1 break-words [overflow-wrap:anywhere]">
                      {activeSelectedEmployee.department} &bull; {activeSelectedEmployee.designation}
                    </DialogDescription>
                  </div>

                  <div className="flex items-center gap-2 text-xs font-bold flex-wrap shrink-0">
                    <div className="px-2.5 py-1.5 rounded-xl bg-blue-50 border border-blue-200 text-blue-800 whitespace-nowrap">
                      Allocated:{" "}
                      {isHistoricalOrAllYearsView
                        ? "N/A"
                        : formatLeaveCount(activeSelectedEmployee.totalAllocated)}
                    </div>
                    <div className="px-2.5 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 whitespace-nowrap">
                      Used: {formatLeaveCount(activeSelectedEmployee.totalUsed)}
                    </div>
                    <div className="px-2.5 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 whitespace-nowrap">
                      Remaining:{" "}
                      {isHistoricalOrAllYearsView
                        ? "N/A"
                        : formatLeaveCount(activeSelectedEmployee.totalRemaining)}
                    </div>
                  </div>
                </div>
              </DialogHeader>

              <div className="flex-1 min-w-0 w-full overflow-y-auto overflow-x-hidden p-6 space-y-6">
                {/* Rule & Allocation Transparency Banner */}
                <div className="flex items-start gap-2.5 rounded-xl border border-indigo-200 bg-indigo-50/70 dark:bg-indigo-950/30 dark:border-indigo-800 p-3.5 text-xs text-indigo-900 dark:text-indigo-200 w-full min-w-0">
                  <Info className="h-4 w-4 shrink-0 mt-0.5 text-indigo-600" />
                  <div className="space-y-1 min-w-0 flex-1 break-words [overflow-wrap:anywhere]">
                    <p className="font-semibold leading-relaxed">
                      Only <strong>Approved</strong> paid leaves deduct from Allocated Balances. Pending, Rejected, Cancelled, and Unpaid (LOP) requests do not deduct from paid balances.
                    </p>
                    <p className="text-[11px] opacity-85 leading-relaxed">
                      Allocations follow company Leave Allocation Configuration (Sick Leave + Casual Leave
                      {parsedConfig.other > 0 ? " + Other Leave" : ""}). Leave types without separate backend quota configuration (such as Earned Leave / Privilege Leave if requested) show configured quota as N/A.
                    </p>
                  </div>
                </div>

                {/* Section 1: Leave Type Breakdown */}
                <div className="space-y-3 min-w-0 w-full">
                  <h3 className="text-base font-black text-black dark:text-white flex items-center gap-2">
                    <CalendarDays className="h-4 w-4 text-indigo-600 shrink-0" />
                    <span>Leave Type Breakdown</span>
                  </h3>
                  <div className="border-2 border-gray-200 dark:border-gray-700 rounded-xl overflow-hidden w-full">
                    <Table className="w-full table-fixed">
                      <TableHeader>
                        <TableRow className="bg-gray-50 dark:bg-gray-800/70">
                          <TableHead className="w-[34%] px-3 py-3 font-extrabold text-black dark:text-white text-center text-xs sm:text-sm leading-tight">
                            Leave Type
                          </TableHead>
                          <TableHead className="w-[22%] px-3 py-3 font-extrabold text-black dark:text-white text-center text-xs sm:text-sm leading-tight">
                            Total Allocated
                          </TableHead>
                          <TableHead className="w-[22%] px-3 py-3 font-extrabold text-black dark:text-white text-center text-xs sm:text-sm leading-tight">
                            Total Used
                          </TableHead>
                          <TableHead className="w-[22%] px-3 py-3 font-extrabold text-black dark:text-white text-center text-xs sm:text-sm leading-tight">
                            Remaining Balance
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {activeSelectedEmployee.breakdowns.map((item) => (
                          <TableRow key={item.key}>
                            <TableCell className="w-[34%] px-3 py-3 text-center font-semibold text-black dark:text-white break-words [overflow-wrap:anywhere]">
                              {item.label}
                            </TableCell>
                            <TableCell className="w-[22%] px-3 py-3 text-center font-semibold text-blue-700 dark:text-blue-400">
                              {item.isUnpaid
                                ? "0 (Non-deductible)"
                                : isHistoricalOrAllYearsView
                                  ? "N/A"
                                  : item.hasExplicitAllocation && item.allocated !== null
                                    ? formatLeaveCount(item.allocated)
                                    : "N/A"}
                            </TableCell>
                            <TableCell className="w-[22%] px-3 py-3 text-center font-semibold text-amber-700 dark:text-amber-400">
                              {formatLeaveCount(item.used)}
                            </TableCell>
                            <TableCell className="w-[22%] px-3 py-3 text-center font-bold text-emerald-700 dark:text-emerald-400">
                              {item.isUnpaid || isHistoricalOrAllYearsView
                                ? "N/A"
                                : item.remaining !== null
                                  ? formatLeaveCount(item.remaining)
                                  : "N/A"}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </div>

                {/* Section 2: Leave Usage History */}
                <div className="space-y-3 min-w-0 w-full">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-base font-black text-black dark:text-white flex items-center gap-2">
                      <Clock className="h-4 w-4 text-indigo-600 shrink-0" />
                      <span>Leave Usage History</span>
                    </h3>
                    {isLoadingEmployeeHistory && (
                      <span className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                        Syncing employee history...
                      </span>
                    )}
                  </div>

                  {activeSelectedEmployee.transactions.length === 0 ? (
                    <div className="border-2 border-dashed border-gray-200 dark:border-gray-700 rounded-xl p-8 text-center text-sm text-muted-foreground">
                      No leave requests found for this employee.
                    </div>
                  ) : (
                    <div className="border-2 border-gray-200 dark:border-gray-700 rounded-xl overflow-x-auto w-full">
                      <Table className="w-full min-w-[680px] md:min-w-0 table-fixed">
                        <TableHeader>
                          <TableRow className="bg-gray-50 dark:bg-gray-800/70">
                            <TableHead className="w-[15%] px-2 py-3 font-extrabold text-black dark:text-white text-center text-xs sm:text-sm leading-tight">
                              Leave Type
                            </TableHead>
                            <TableHead className="w-[12%] px-2 py-3 font-extrabold text-black dark:text-white text-center text-xs sm:text-sm leading-tight">
                              From Date
                            </TableHead>
                            <TableHead className="w-[12%] px-2 py-3 font-extrabold text-black dark:text-white text-center text-xs sm:text-sm leading-tight">
                              To Date
                            </TableHead>
                            <TableHead className="w-[11%] px-2 py-3 font-extrabold text-black dark:text-white text-center text-xs sm:text-sm leading-tight">
                              Number of Days
                            </TableHead>
                            <TableHead className="w-[24%] px-2 py-3 font-extrabold text-black dark:text-white text-center text-xs sm:text-sm leading-tight">
                              Reason
                            </TableHead>
                            <TableHead className="w-[14%] px-2 py-3 font-extrabold text-black dark:text-white text-center text-xs sm:text-sm leading-tight">
                              Approval Status
                            </TableHead>
                            <TableHead className="w-[12%] px-2 py-3 font-extrabold text-black dark:text-white text-center text-xs sm:text-sm leading-tight">
                              Approved By
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {paginatedHistoryTransactions.map((tx) => (
                            <TableRow key={tx.id}>
                              <TableCell className="w-[15%] px-2 py-3 text-center font-semibold text-xs sm:text-sm text-black dark:text-white break-words [overflow-wrap:anywhere]">
                                {tx.leaveTypeLabel}
                              </TableCell>
                              <TableCell className="w-[12%] px-2 py-3 text-center text-xs sm:text-sm whitespace-nowrap">
                                {formatDisplayDate(tx.fromDate)}
                              </TableCell>
                              <TableCell className="w-[12%] px-2 py-3 text-center text-xs sm:text-sm whitespace-nowrap">
                                {formatDisplayDate(tx.toDate)}
                              </TableCell>
                              <TableCell className="w-[11%] px-2 py-3 text-center font-bold text-xs sm:text-sm whitespace-nowrap">
                                {formatLeaveCount(tx.days)}
                              </TableCell>
                              <TableCell className="w-[24%] px-2 py-3 text-center text-xs sm:text-sm text-gray-700 dark:text-gray-300 break-words [overflow-wrap:anywhere]">
                                {tx.reason}
                              </TableCell>
                              <TableCell className="w-[14%] px-2 py-3 text-center">
                                <div className="flex items-center justify-center">
                                  {renderApprovalStatusBadge(tx.status)}
                                </div>
                              </TableCell>
                              <TableCell className="w-[12%] px-2 py-3 text-center text-xs sm:text-sm font-medium text-gray-700 dark:text-gray-300 break-words [overflow-wrap:anywhere]">
                                {tx.approvedBy}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}

                  {activeSelectedEmployee.transactions.length > 0 && (
                    <div className="pt-2">
                      <LeavePagination
                        currentPage={safeHistoryPage}
                        totalItems={activeSelectedEmployee.transactions.length}
                        itemsPerPage={historyItemsPerPage}
                        onItemsPerPageChange={(nextSize) => {
                          setHistoryItemsPerPage(nextSize);
                          setHistoryPage(1);
                        }}
                        entriesLabel="records"
                      />
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default LeaveBalanceHistoryTab;
