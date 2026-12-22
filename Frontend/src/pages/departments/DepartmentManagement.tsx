import React, { useEffect, useMemo, useState, useCallback } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
  DialogTrigger,
  DialogFooter,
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
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/use-toast";
import {
  Plus,
  Edit,
  Building2,
  Users,
  Search,
  Eye,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Filter,
  Activity,
  ToggleLeft,
  ToggleRight,
  Trash2,
} from "lucide-react";
import { Branch, BranchData } from "@/lib/api";
import { useLanguage } from "@/contexts/LanguageContext";
import SummaryCard from "@/components/ui/SummaryCard";

import { apiService } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { formatDateIST } from "@/utils/timezone";
// Removed missing Employee import

interface ExtendedBranch extends Omit<Branch, "manager_id"> {
  status: "active" | "inactive";
  employeeCount?: number;
  location?: string;
  created_at: string;
  updated_at: string;
  manager_id?: string;
}

interface ManagerOption {
  id: string;
  name: string;
  email?: string;
  department?: string | null;
  role?: string;
}

export default function BranchManagement() {
  const { t } = useLanguage();
  const [departments, setBranchs] = useState<ExtendedBranch[]>([]);
  const [managers, setManagers] = useState<ManagerOption[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isManagersLoading, setIsManagersLoading] = useState(false);
  const [managerLoadError, setManagerLoadError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [selectedStatus, setSelectedStatus] = useState("all");
  const [isViewDialogOpen, setIsViewDialogOpen] = useState(false);
  const [viewBranch, setViewBranch] = useState<ExtendedBranch | null>(null);
  const [isCreateDialogOpen, setIsCreateDialogOpen] = useState(false);
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
  const [selectedBranch, setSelectedBranch] = useState<ExtendedBranch | null>(
    null,
  );
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [departmentToDelete, setDepartmentToDelete] =
    useState<ExtendedBranch | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [updatingStatusId, setUpdatingStatusId] = useState<number | null>(null);
  const [formData, setFormData] = useState<Partial<ExtendedBranch>>({
    name: "",
    code: "",
    manager_id: "none",
    description: "",
    status: "active",
    employeeCount: undefined,
    location: "",
  });
  const [allEmployees, setAllEmployees] = useState<any[]>([]);

  // Pagination states
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(5);

  const managerName = (managerId?: string) => {
    if (!managerId) return undefined;
    const found = allEmployees.find(
      (emp) =>
        String(
          emp.id ||
          emp.user_id ||
          emp.userId ||
          emp.employee_id ||
          emp.employeeId,
        ) === String(managerId),
    );
    return found?.name || found?.full_name;
  };

  const filteredBranchs = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    let result = departments.filter((dept) => {
      const matchesSearch =
        dept.name.toLowerCase().includes(query) ||
        dept.code.toLowerCase().includes(query) ||
        (dept.description || "").toLowerCase().includes(query) ||
        (dept.location || "").toLowerCase().includes(query);

      const matchesStatus =
        selectedStatus === "all" || dept.status === selectedStatus;
      return matchesSearch && matchesStatus;
    });

    result = [...result].sort((a, b) => a.name.localeCompare(b.name));

    return result;
  }, [departments, searchQuery, selectedStatus]);

  const paginatedBranchs = useMemo(() => {
    const startIndex = (currentPage - 1) * itemsPerPage;
    const endIndex = startIndex + itemsPerPage;
    return filteredBranchs.slice(startIndex, endIndex);
  }, [filteredBranchs, currentPage, itemsPerPage]);

  const totalPages = Math.ceil(filteredBranchs.length / itemsPerPage);
  const startItem =
    filteredBranchs.length === 0 ? 0 : (currentPage - 1) * itemsPerPage + 1;
  const endItem = Math.min(currentPage * itemsPerPage, filteredBranchs.length);

  // Reset to first page when filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, selectedStatus]);

  // Reset to first page when items per page changes
  useEffect(() => {
    setCurrentPage(1);
  }, [itemsPerPage]);

  useEffect(() => {
    if (totalPages > 0 && currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [totalPages, currentPage]);

  const handleCreateBranch = () => {
    if (!formData.name || !formData.code) {
      toast({
        title: "Error",
        description: "Please fill in department name and code",
        variant: "destructive",
      });
      return;
    }

    setIsSaving(true);
    apiService
      .createBranch({
        name: formData.name!,
        code: formData.code!,
        manager_id:
          formData.manager_id && formData.manager_id !== "none"
            ? Number(formData.manager_id)
            : undefined,
        description: formData.description || "",
        status: formData.status || "active",
        employee_count: formData.employeeCount ?? 0,
        location: formData.location || "",
      })
      .then((created: Branch) => {
        const mapped: ExtendedBranch = {
          id: created.id,
          name: created.name,
          code: created.code,
          manager_id: created.manager_id?.toString() ?? "none",
          description: created.description ?? "",
          status: (created.status as "active" | "inactive") || "active",
          employeeCount: created.employee_count ?? 0,
          location: created.location ?? "",
          created_at: created.created_at,
          updated_at: created.updated_at,
        };
        setBranchs((prev) => [...prev, mapped]);
        setIsCreateDialogOpen(false);
        resetForm();
        toast({
          title: "Success",
          description: "Branch created successfully",
        });
      })
      .catch((error) => {
        console.error("Failed to create department:", error);
        toast({
          title: "Error",
          description:
            error instanceof Error
              ? error.message
              : "Failed to create department",
          variant: "destructive",
        });
      })
      .finally(() => {
        setIsSaving(false);
      });
  };

  const handleUpdateBranch = () => {
    if (!selectedBranch) return;

    const oldManagerId = selectedBranch.manager_id;
    const newManagerId = formData.manager_id;
    const managerChanged = oldManagerId !== newManagerId;

    setIsSaving(true);
    apiService
      .updateBranch(Number(selectedBranch.id), {
        name: formData.name,
        code: formData.code,
        manager_id:
          formData.manager_id && formData.manager_id !== "none"
            ? Number(formData.manager_id)
            : undefined,
        description: formData.description,
        status: formData.status,
        employee_count: formData.employeeCount,
        location: formData.location,
      })
      .then((updated: Branch) => {
        setBranchs((prev) =>
          prev.map((dept) =>
            dept.id === selectedBranch.id
              ? {
                ...dept,
                name: updated.name,
                code: updated.code,
                manager_id: updated.manager_id?.toString() ?? "none",
                description: updated.description ?? "",
                status: updated.status as "active" | "inactive",
                employeeCount: updated.employee_count ?? dept.employeeCount,
                location: updated.location ?? "",
                updatedAt: updated.updated_at,
                updated_at: updated.updated_at,
                created_at: dept.created_at,
              }
              : dept,
          ),
        );
        setIsEditDialogOpen(false);
        resetForm();

        // Reload managers to reflect any role changes
        loadManagers();

        let successMessage = "Branch updated successfully";
        if (managerChanged) {
          const newManager = managers.find((m) => m.id === newManagerId);
          const oldManager = managers.find((m) => m.id === oldManagerId);

          if (newManager && oldManager) {
            successMessage += `. Manager changed from ${oldManager.name} to ${newManager.name}. User roles have been updated automatically.`;
          } else if (newManager) {
            successMessage += `. ${newManager.name} has been assigned as manager and promoted to Manager role.`;
          } else if (oldManager) {
            successMessage += `. ${oldManager.name} has been removed as manager. Their role may have been updated.`;
          }
        }

        toast({
          title: "Success",
          description: successMessage,
        });
      })
      .catch((error) => {
        console.error("Failed to update department:", error);
        toast({
          title: "Error",
          description:
            error instanceof Error
              ? error.message
              : "Failed to update department",
          variant: "destructive",
        });
      })
      .finally(() => setIsSaving(false));
  };

  const resetForm = useCallback(() => {
    setFormData({
      name: "",
      code: "",
      manager_id: "none",
      description: "",
      status: "active",
      employeeCount: undefined,
      location: "",
    });
    setSelectedBranch(null);
  }, []);

  const handleCreateCancel = useCallback(() => {
    setIsCreateDialogOpen(false);
    resetForm();
  }, [resetForm]);

  const handleEditCancel = useCallback(() => {
    setIsEditDialogOpen(false);
    resetForm();
  }, [resetForm]);

  const openEditDialog = (department: ExtendedBranch) => {
    setSelectedBranch(department);
    setFormData({
      ...department,
      manager_id: department.manager_id
        ? String(department.manager_id)
        : "none",
    });
    setIsEditDialogOpen(true);
  };

  const openViewDialog = (department: ExtendedBranch) => {
    setViewBranch(department);
    setIsViewDialogOpen(true);
  };

  const openDeleteDialog = (department: ExtendedBranch) => {
    setDepartmentToDelete(department);
    setIsDeleteDialogOpen(true);
  };

  const handleDeleteCancel = () => {
    if (isDeleting) return;
    setIsDeleteDialogOpen(false);
    setDepartmentToDelete(null);
  };

  const handleDeleteDepartment = async () => {
    if (!departmentToDelete || isDeleting) return;

    setIsDeleting(true);
    try {
      await apiService.deleteDepartment(Number(departmentToDelete.id));
      setIsDeleteDialogOpen(false);
      setDepartmentToDelete(null);
      await loadBranchs();
      loadManagers();
      toast({
        title: "Success",
        description: "Department deleted successfully",
      });
    } catch (error) {
      console.error("Failed to delete department:", error);
      toast({
        title: "Error",
        description:
          error instanceof Error
            ? error.message
            : "Failed to delete department",
        variant: "destructive",
      });
    } finally {
      setIsDeleting(false);
    }
  };

  // Compute real employee count from actual employee records
  const totalEmployees = useMemo(() => {
    return allEmployees.length;
  }, [allEmployees]);

  // Per-department live count: match employees whose department list includes this dept name
  const getEmployeeCountForDept = (deptName: string) => {
    const target = (deptName || "").toLowerCase().trim();
    if (!target) return 0;

    return allEmployees.filter((emp: any) => {
      // Check if department matches (strict or in comma-separated list)
      const deptField = String(emp.department || "").toLowerCase();
      if (!deptField) return false;

      const depts = deptField.split(",").map((d) => d.trim());
      return depts.includes(target);
    }).length;
  };

  const activeBranchs = departments.filter(
    (dept) => dept.status === "active",
  ).length;
  const inactiveBranchs = departments.filter(
    (dept) => dept.status === "inactive",
  ).length;

  // Stable handlers to prevent input focus loss
  const handleNameChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      setFormData((prev) => ({
        ...prev,
        name: e.target.value.replace(/[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu, ""),
      }));
    },
    [],
  );

  const handleCodeChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      // Sanitize and convert to uppercase
      setFormData((prev) => ({
        ...prev,
        code: e.target.value
          .toUpperCase()
          .replace(/[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu, ""),
      }));
    },
    [],
  );

  const handleManagerChange = useCallback((value: string) => {
    setFormData((prev) => ({ ...prev, manager_id: value }));
  }, []);

  const handleStatusChange = useCallback((value: string) => {
    setFormData((prev) => ({
      ...prev,
      status: value as "active" | "inactive",
    }));
  }, []);

  const handleEmployeeCountChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const { value } = e.target;
      setFormData((prev) => ({
        ...prev,
        employeeCount: value === "" ? undefined : Number(value),
      }));
    },
    [],
  );

  const handleLocationChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      setFormData((prev) => ({
        ...prev,
        location: e.target.value.replace(/[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu, ""),
      }));
    },
    [],
  );

  const handleDescriptionChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      setFormData((prev) => ({
        ...prev,
        description: e.target.value.replace(
          /[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu,
          "",
        ),
      }));
    },
    [],
  );

  const loadEmployees = useCallback(async () => {
    try {
      const employees = await apiService.getEmployees();
      setAllEmployees(employees || []);
    } catch (error) {
      console.error("Failed to load employees:", error);
    }
  }, []);

  const loadBranchs = useCallback(async () => {
    setIsLoading(true);
    try {
      // Refresh employees first for accurate counts
      await loadEmployees();
      const data = await apiService.getBranchs();
      const mapped: ExtendedBranch[] = (data || []).map((dept: Branch) => ({
        id: dept.id,
        name: dept.name,
        code: dept.code,
        manager_id: dept.manager_id?.toString() ?? "none",
        description: dept.description ?? "",
        status:
          String(dept.status || "active").toLowerCase() === "inactive"
            ? "inactive"
            : "active",
        employeeCount: dept.employee_count ?? 0,
        location: dept.location ?? "",
        created_at: dept.created_at,
        updated_at: dept.updated_at,
      }));
      setBranchs(mapped);
    } catch (error) {
      console.error("Failed to load departments:", error);
      toast({
        title: "Error",
        description:
          error instanceof Error ? error.message : "Failed to load departments",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  }, []);

  const handleSyncBranchs = useCallback(async () => {
    setIsLoading(true);
    try {
      const result = await apiService.syncBranchsFromUsers();

      // Reload departments after sync
      await loadBranchs();

      toast({
        variant: "success",
        title: "Sync Completed",
        description: `Created ${result.created} new departments, updated ${result.updated} existing departments.`,
      });
    } catch (error) {
      console.error("Failed to sync departments:", error);
      toast({
        title: "Error",
        description:
          error instanceof Error ? error.message : "Failed to sync departments",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  }, [loadBranchs]);

  useEffect(() => {
    // Auto-sync departments from users on mount, then load
    const initializeBranchs = async () => {
      try {
        await apiService.syncBranchsFromUsers();
      } catch (error) {
        // Silently fail sync, still load existing departments
        console.warn("Auto-sync failed:", error);
      }
      await loadBranchs();
    };

    initializeBranchs();
  }, [loadBranchs]);

  const loadManagers = useCallback(async () => {
    setIsManagersLoading(true);
    try {
      setManagerLoadError(null);

      let managerSource: any[] | null = null;

      try {
        managerSource = await apiService.getBranchManagers();
      } catch (fallbackError) {
        if (import.meta.env.DEV) {
          console.warn(
            "Falling back to employees endpoint for managers:",
            fallbackError,
          );
        }
      }

      if (!Array.isArray(managerSource) || managerSource.length === 0) {
        managerSource = await apiService.getEmployees();
      }

      const normalizedManagers: ManagerOption[] = (managerSource || [])
        .map((entry: any) => {
          const idCandidate =
            entry.id ??
            entry.user_id ??
            entry.userId ??
            entry.employee_id ??
            entry.employeeId;

          return {
            id: idCandidate ? String(idCandidate) : "",
            name: entry.name || entry.full_name || "",
            email: entry.email || entry.work_email,
            department: entry.department ?? null,
            role: entry.role,
          };
        })
        .filter((mgr: ManagerOption) => mgr.id && mgr.name)
        .sort((a, b) => a.name.localeCompare(b.name));

      if (normalizedManagers.length === 0) {
        setManagerLoadError(
          "No active managers available. Please add a manager first.",
        );
      }

      setManagers(normalizedManagers);
    } catch (error) {
      console.error("Failed to load managers:", error);
      const message =
        error instanceof Error ? error.message : "Failed to load managers list";
      setManagerLoadError(message);
      toast({
        title: "Error",
        description: message,
        variant: "destructive",
      });
    } finally {
      setIsManagersLoading(false);
    }
  }, []);

  useEffect(() => {
    loadManagers();
  }, [loadManagers]);

  // Auto-calculate employee count when department name changes
  useEffect(() => {
    if (formData.name && allEmployees.length > 0) {
      const count = allEmployees.filter((emp: any) => {
        const empDept = (emp.department || "").toLowerCase().trim();
        const formDept = (formData.name || "").toLowerCase().trim();
        return empDept === formDept;
      }).length;

      // Only update if different to avoid infinite loops
      if (count !== formData.employeeCount) {
        setFormData((prev) => ({ ...prev, employeeCount: count }));
      }
    }
  }, [formData.name, allEmployees]);

  return (
    <div className="w-full space-y-6 pb-24">
      {/* Header */}
      <div className="bg-white dark:bg-slate-900 rounded-lg p-6 shadow-md border-2 border-[#000000]">
        <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6">
          <div className="flex items-center gap-4">
            <div className="h-12 w-12 rounded-lg bg-blue-600 dark:bg-blue-500 flex items-center justify-center">
              <Building2 className="h-6 w-6 text-white" />
            </div>
            <div>
              <h1
                style={{
                  fontFamily: "Inter, system-ui, -apple-system, sans-serif",
                  color: "#000000",
                  fontSize: "30px",
                  fontWeight: "bold",
                }}
              >
                Department Management
              </h1>
              <p
                style={{
                  fontFamily: "Inter, system-ui, -apple-system, sans-serif",
                  color: "#000000",
                  fontSize: "14px",
                }}
                className="mt-1"
              >
                Organize teams, assign managers, and maintain your company
                structure.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-3">
            <Button
              variant="outline"
              onClick={handleSyncBranchs}
              disabled={isLoading}
              className="gap-2 border-transparent text-white bg-blue-600 hover:bg-blue-700 shadow-md"
              style={{
                fontFamily: "Inter, system-ui, -apple-system, sans-serif",
                fontSize: "14px",
              }}
            >
              {isLoading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Users className="h-4 w-4" />
              )}
              Sync from Users
            </Button>
            <Dialog
              open={isCreateDialogOpen}
              onOpenChange={setIsCreateDialogOpen}
            >
              <DialogTrigger asChild>
                <Button className="gap-2 bg-blue-600 hover:bg-blue-700 text-white">
                  <Plus className="h-4 w-4" />
                  New Department
                </Button>
              </DialogTrigger>
              <DialogContent className="w-[95vw] max-w-2xl max-h-[85vh] p-0 border-2 border-[#000000] shadow-2xl flex flex-col">
                <div className="dialog-header w-full">
                  <DialogHeader>
                    <div className="flex items-center gap-3">
                      <div className="h-11 w-12 rounded-xl bg-white flex items-center justify-center shadow-sm">
                        <Building2 className="h-6 w-6 text-[#2563EB]" />
                      </div>

                      <div>
                        <DialogTitle className="text-xl font-semibold text-[#000000]">
                          Create New Department
                        </DialogTitle>

                        <p className="mt-1 text-sm text-[#334155]">
                          Create a dedicated department to organize teams,
                          roles, and responsibilities.
                        </p>
                      </div>
                    </div>
                  </DialogHeader>
                </div>
                <div className="overflow-y-auto px-6 pb-6 flex-1">
                  <BranchForm
                    mode="create"
                    formData={formData}
                    managers={managers}
                    managerLoadError={managerLoadError}
                    isManagersLoading={isManagersLoading}
                    isSaving={isSaving}
                    selectedBranch={selectedBranch}
                    onNameChange={handleNameChange}
                    onCodeChange={handleCodeChange}
                    onManagerChange={handleManagerChange}
                    onStatusChange={handleStatusChange}
                    onEmployeeCountChange={handleEmployeeCountChange}
                    onLocationChange={handleLocationChange}
                    onDescriptionChange={handleDescriptionChange}
                    onCancel={handleCreateCancel}
                    onSubmit={handleCreateBranch}
                  />
                </div>
              </DialogContent>
            </Dialog>
          </div>
        </div>
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <SummaryCard
          title="Total Departments"
          value={departments.length}
          icon={Building2}
          iconColor="text-blue-600"
          iconBg="bg-blue-100"
        />

        <SummaryCard
          title="Active Departments"
          value={activeBranchs}
          icon={CheckCircle2}
          iconColor="text-emerald-600"
          iconBg="bg-emerald-100"
        />

        <SummaryCard
          title="Total Employees"
          value={totalEmployees}
          icon={Users}
          iconColor="text-blue-600"
          iconBg="bg-blue-100"
        />

        <SummaryCard
          title="Inactive Departments"
          value={inactiveBranchs}
          icon={AlertCircle}
          iconColor="text-rose-600"
          iconBg="bg-rose-100"
        />
      </div>

      {/* Main Management Card */}
      <Card className="border-2 border-[#000000] shadow-lg rounded-[2rem] overflow-hidden bg-white dark:bg-slate-900">
        <CardHeader className="border-b border-slate-200 dark:border-slate-700 px-6 py-4">
          <div className="flex flex-col xl:flex-row items-start xl:items-center justify-between gap-4">
            <div>
              <CardTitle
                style={{
                  fontFamily: "Inter, system-ui, -apple-system, sans-serif",
                  color: "#000000",
                  fontSize: "16px",
                  fontWeight: "bold",
                }}
              >
                Departments
              </CardTitle>
              <p
                style={{
                  fontFamily: "Inter, system-ui, -apple-system, sans-serif",
                  color: "#000000",
                  fontSize: "14px",
                }}
                className="mt-1"
              >
                Search, filter, and manage departments across your organization.
              </p>
            </div>
            <div className="flex flex-wrap gap-4 w-full xl:w-auto">
              <div className="flex flex-col gap-2 flex-1 min-w-[200px]">
                <Label
                  style={{
                    fontFamily: "Inter, system-ui, -apple-system, sans-serif",
                    color: "#000000",
                    fontSize: "14px",
                    fontWeight: "bold",
                  }}
                >
                  Search
                </Label>
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <Input
                    placeholder="Search departments..."
                    value={searchQuery}
                    onChange={(e) =>
                      setSearchQuery(
                        e.target.value.replace(
                          /[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu,
                          "",
                        ),
                      )
                    }
                    style={{
                      fontFamily: "Inter, system-ui, -apple-system, sans-serif",
                      color: "#000000",
                      fontSize: "14px",
                    }}
                    className="pl-10 border-2 border-[#000000] dark:border-slate-600 h-10"
                  />
                </div>
              </div>
              <div className="flex flex-col gap-2">
                <Label
                  style={{
                    fontFamily: "Inter, system-ui, -apple-system, sans-serif",
                    color: "#000000",
                    fontSize: "14px",
                    fontWeight: "bold",
                  }}
                >
                  Status
                </Label>
                <Select
                  value={selectedStatus}
                  onValueChange={setSelectedStatus}
                >
                  <SelectTrigger
                    style={{
                      fontFamily: "Inter, system-ui, -apple-system, sans-serif",
                      color: "#000000",
                      fontSize: "14px",
                    }}
                    className="w-[140px] border-2 border-[#000000] dark:border-slate-600 h-10"
                  >
                    <SelectValue placeholder="Status" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Status</SelectItem>
                    <SelectItem value="active">Active</SelectItem>
                    <SelectItem value="inactive">Inactive</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader className="bg-slate-50 dark:bg-slate-800">
                <TableRow>
                  <TableHead
                    className="w-[100px] px-6 py-3 uppercase"
                    style={{
                      fontFamily: "Inter, system-ui, -apple-system, sans-serif",
                      color: "#000000",
                      fontSize: "14px",
                      fontWeight: "bold",
                    }}
                  >
                    CODE
                  </TableHead>
                  <TableHead
                    className="px-6 py-3 uppercase"
                    style={{
                      fontFamily: "Inter, system-ui, -apple-system, sans-serif",
                      color: "#000000",
                      fontSize: "14px",
                      fontWeight: "bold",
                    }}
                  >
                    DEPARTMENT
                  </TableHead>
                  <TableHead
                    className="px-6 py-3 uppercase"
                    style={{
                      fontFamily: "Inter, system-ui, -apple-system, sans-serif",
                      color: "#000000",
                      fontSize: "14px",
                      fontWeight: "bold",
                    }}
                  >
                    EMPLOYEES
                  </TableHead>
                  <TableHead
                    className="px-6 py-3 uppercase"
                    style={{
                      fontFamily: "Inter, system-ui, -apple-system, sans-serif",
                      color: "#000000",
                      fontSize: "14px",
                      fontWeight: "bold",
                    }}
                  >
                    LOCATION
                  </TableHead>
                  <TableHead
                    className="px-6 py-3 uppercase"
                    style={{
                      fontFamily: "Inter, system-ui, -apple-system, sans-serif",
                      color: "#000000",
                      fontSize: "14px",
                      fontWeight: "bold",
                    }}
                  >
                    STATUS
                  </TableHead>
                  <TableHead
                    className="px-6 py-3 text-center uppercase"
                    style={{
                      fontFamily: "Inter, system-ui, -apple-system, sans-serif",
                      color: "#000000",
                      fontSize: "14px",
                      fontWeight: "bold",
                    }}
                  >
                    ACTIONS
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading ? (
                  <TableRow>
                    <TableCell colSpan={7} className="py-16 text-center">
                      <div className="flex flex-col items-center gap-3">
                        <Loader2 className="h-8 w-8 animate-spin text-blue-500" />
                        <p className="text-sm text-slate-500 dark:text-slate-400">
                          Loading departments...
                        </p>
                      </div>
                    </TableCell>
                  </TableRow>
                ) : filteredBranchs.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="py-16 text-center">
                      <div className="flex flex-col items-center gap-3">
                        <Building2 className="h-12 w-12 text-slate-300 dark:text-slate-600" />
                        <p className="text-sm text-slate-500 dark:text-slate-400">
                          No departments match your filters.
                        </p>
                      </div>
                    </TableCell>
                  </TableRow>
                ) : (
                  paginatedBranchs.map((department) => {
                    const manager = allEmployees.find(
                      (emp) =>
                        String(
                          emp.id ||
                          emp.user_id ||
                          emp.userId ||
                          emp.employee_id ||
                          emp.employeeId,
                        ) === String(department.manager_id ?? ""),
                    );
                    const managerNameStr = manager
                      ? manager.name || manager.full_name || ""
                      : "";
                    const isActive = department.status === "active";
                    return (
                      <TableRow
                        key={department.id}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/50"
                      >
                        <TableCell className="px-6 py-4">
                          <span
                            style={{
                              fontFamily:
                                "Inter, system-ui, -apple-system, sans-serif",
                              color: "#000000",
                              fontSize: "14px",
                            }}
                          >
                            {department.code}
                          </span>
                        </TableCell>
                        <TableCell className="px-6 py-4">
                          <div className="space-y-1">
                            <p
                              style={{
                                fontFamily:
                                  "Inter, system-ui, -apple-system, sans-serif",
                                color: "#000000",
                                fontSize: "14px",
                              }}
                            >
                              {department.name}
                            </p>
                            {department.description && (
                              <p
                                style={{
                                  fontFamily:
                                    "Inter, system-ui, -apple-system, sans-serif",
                                  color: "#000000",
                                  fontSize: "12px",
                                }}
                                className="line-clamp-2 max-w-xs"
                              >
                                {department.description}
                              </p>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="px-6 py-4">
                          <span
                            style={{
                              fontFamily:
                                "Inter, system-ui, -apple-system, sans-serif",
                              color: "#000000",
                              fontSize: "14px",
                            }}
                          >
                            {getEmployeeCountForDept(department.name)}
                          </span>
                        </TableCell>
                        <TableCell className="px-6 py-4">
                          <span
                            style={{
                              fontFamily:
                                "Inter, system-ui, -apple-system, sans-serif",
                              color: "#000000",
                              fontSize: "14px",
                            }}
                          >
                            {department.location || "Not specified"}
                          </span>
                        </TableCell>
                        <TableCell className="px-6 py-4">
                          <span
                            style={{
                              fontFamily:
                                "Inter, system-ui, -apple-system, sans-serif",
                              color: isActive ? "#16A34A" : "#EF4444",
                              fontSize: "14px",
                              fontWeight: "bold",
                            }}
                          >
                            {department.status.charAt(0).toUpperCase() +
                              department.status.slice(1)}
                          </span>
                        </TableCell>
                        <TableCell className="px-6 py-4">
                          <div className="flex justify-center gap-2">
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => openViewDialog(department)}
                              className="h-8 w-8 p-0 hover:bg-blue-100 dark:hover:bg-blue-900"
                              title="View details"
                            >
                              <Eye className="h-4 w-4" />
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => openEditDialog(department)}
                              className="h-8 w-8 p-0 hover:bg-amber-100 dark:hover:bg-amber-900"
                              title="Edit department"
                            >
                              <Edit className="h-4 w-4" />
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={updatingStatusId === Number(department.id)}
                              onClick={() => {
                                const deptId = Number(department.id);
                                const nextStatus =
                                  department.status === "active"
                                    ? "inactive"
                                    : "active";
                                setUpdatingStatusId(deptId);
                                apiService
                                  .updateDepartmentStatus(deptId, nextStatus)
                                  .then((updated: Branch) => {
                                    const persistedStatus: "active" | "inactive" =
                                      String(
                                        updated?.status || nextStatus,
                                      ).toLowerCase() === "inactive"
                                        ? "inactive"
                                        : "active";
                                    setBranchs((prev) =>
                                      prev.map((dept) =>
                                        dept.id === department.id
                                          ? {
                                            ...dept,
                                            status: persistedStatus,
                                            updated_at:
                                              updated?.updated_at ??
                                              dept.updated_at,
                                          }
                                          : dept,
                                      ),
                                    );
                                    toast({
                                      title: "Success",
                                      description: `Department marked as ${persistedStatus === "active" ? "Active" : "Inactive"}`,
                                    });
                                  })
                                  .catch((error) => {
                                    console.error(
                                      "Failed to update department status:",
                                      error,
                                    );
                                    toast({
                                      title: "Error",
                                      description:
                                        error instanceof Error
                                          ? error.message
                                          : "Failed to update status",
                                      variant: "destructive",
                                    });
                                  })
                                  .finally(() => {
                                    setUpdatingStatusId(null);
                                  });
                              }}
                              className={
                                isActive
                                  ? "h-8 w-8 p-0 hover:bg-green-100 dark:hover:bg-green-900"
                                  : "h-8 w-8 p-0 hover:bg-slate-100 dark:hover:bg-slate-800"
                              }
                              title={isActive ? "Deactivate" : "Activate"}
                            >
                              {isActive ? (
                                <ToggleRight className="h-5 w-5 text-green-600 dark:text-green-400" />
                              ) : (
                                <ToggleLeft className="h-5 w-5 text-slate-400 dark:text-slate-500" />
                              )}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => openDeleteDialog(department)}
                              className="h-8 w-8 p-0 text-red-600 hover:bg-red-100 hover:text-red-700 dark:text-red-400 dark:hover:bg-red-900/40"
                              title="Delete department"
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>

          <div className="px-6 py-5 border-t border-slate-200 dark:border-slate-800">
            <div
              className="flex flex-col sm:flex-row items-center justify-end gap-4 w-full text-sm font-bold text-black dark:text-white"
              style={{
                fontFamily: "Inter, system-ui, -apple-system, sans-serif",
              }}
            >
              <span>
                Showing {startItem}–{endItem} of {filteredBranchs.length}{" "}
                entries
              </span>

              <div className="flex items-center gap-2">
                <span>Show:</span>
                <Select
                  value={itemsPerPage.toString()}
                  onValueChange={(value) => setItemsPerPage(parseInt(value, 10))}
                >
                  <SelectTrigger className="w-20 h-8">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="5">5</SelectItem>
                    <SelectItem value="10">10</SelectItem>
                    <SelectItem value="20">20</SelectItem>
                    <SelectItem value="50">50</SelectItem>
                    <SelectItem value="100">100</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Edit Dialog */}
      <Dialog open={isEditDialogOpen} onOpenChange={setIsEditDialogOpen}>
        <DialogContent className="w-[95vw] max-w-2xl max-h-[85vh] p-0 flex flex-col border-2 border-[#000000]">
          <div className="dialog-header w-full">
            <DialogHeader>
              <DialogTitle className="text-xl font-semibold">
                Edit Department
              </DialogTitle>
            </DialogHeader>
          </div>
          <div className="overflow-y-auto px-6 pb-6 flex-1">
            <BranchForm
              mode="edit"
              formData={formData}
              managers={managers}
              managerLoadError={managerLoadError}
              isManagersLoading={isManagersLoading}
              isSaving={isSaving}
              selectedBranch={selectedBranch}
              onNameChange={handleNameChange}
              onCodeChange={handleCodeChange}
              onManagerChange={handleManagerChange}
              onStatusChange={handleStatusChange}
              onEmployeeCountChange={handleEmployeeCountChange}
              onLocationChange={handleLocationChange}
              onDescriptionChange={handleDescriptionChange}
              onCancel={handleEditCancel}
              onSubmit={handleUpdateBranch}
            />
          </div>
        </DialogContent>
      </Dialog>

      {/* View Dialog */}
      <Dialog open={isViewDialogOpen} onOpenChange={setIsViewDialogOpen}>
        <DialogContent className="w-[95vw] max-w-2xl max-h-[85vh] flex flex-col overflow-hidden border-2 border-[#000000]">
          <DialogHeader className="shrink-0 min-w-0">
            <DialogTitle className="flex items-center gap-3 min-w-0">
              <div className="h-10 w-10 shrink-0 rounded-lg bg-blue-600 dark:bg-blue-500 flex items-center justify-center">
                <Building2 className="h-5 w-5 text-white" />
              </div>
              <div className="min-w-0 flex-1">
                <span>Department Details</span>
                <p className="text-sm text-slate-500 dark:text-slate-400 font-normal mt-1">
                  Complete information about this department
                </p>
              </div>
            </DialogTitle>
          </DialogHeader>
          {viewBranch && (
            <div className="flex-1 min-h-0 min-w-0 max-w-full overflow-y-auto overflow-x-hidden space-y-6 py-4 pr-1">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 min-w-0 max-w-full">
                <div className="space-y-4 min-w-0 max-w-full">
                  <div className="min-w-0 max-w-full">
                    <Label className="text-sm font-medium text-slate-600 dark:text-slate-400">
                      Department Name
                    </Label>
                    <p className="w-full min-w-0 max-w-full text-base font-semibold text-slate-900 dark:text-white mt-1 bg-slate-50 dark:bg-slate-800 px-3 py-2 rounded border border-slate-200 dark:border-slate-700 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                      {viewBranch.name}
                    </p>
                  </div>
                  <div className="min-w-0 max-w-full">
                    <Label className="text-sm font-medium text-slate-600 dark:text-slate-400">
                      Department Code
                    </Label>
                    <div className="mt-1 min-w-0 max-w-full">
                      <Badge
                        variant="outline"
                        className="font-mono font-bold max-w-full min-w-0 whitespace-normal break-words [overflow-wrap:anywhere]"
                      >
                        {viewBranch.code}
                      </Badge>
                    </div>
                  </div>
                  <div className="min-w-0 max-w-full">
                    <Label className="text-sm font-medium text-slate-600 dark:text-slate-400">
                      Status
                    </Label>
                    <div className="mt-1">
                      <Badge
                        className={
                          viewBranch.status === "active"
                            ? "bg-green-600 text-white"
                            : "bg-slate-500 text-white"
                        }
                      >
                        {viewBranch.status.charAt(0).toUpperCase() +
                          viewBranch.status.slice(1)}
                      </Badge>
                    </div>
                  </div>
                </div>
                <div className="space-y-4 min-w-0 max-w-full">
                  <div className="min-w-0 max-w-full">
                    <Label className="text-sm font-medium text-slate-600 dark:text-slate-400">
                      Employee Count
                    </Label>
                    <div className="flex items-center gap-2 mt-1 min-w-0 max-w-full">
                      <Users className="h-4 w-4 shrink-0 text-slate-500" />
                      <span className="min-w-0 text-base font-medium text-slate-900 dark:text-white break-words [overflow-wrap:anywhere]">
                        {viewBranch.employeeCount || 0} employees
                      </span>
                    </div>
                  </div>
                  <div className="min-w-0 max-w-full">
                    <Label className="text-sm font-medium text-slate-600 dark:text-slate-400">
                      Location
                    </Label>
                    <p className="w-full min-w-0 max-w-full text-base text-slate-700 dark:text-slate-300 mt-1 bg-slate-50 dark:bg-slate-800 px-3 py-2 rounded border border-slate-200 dark:border-slate-700 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                      {viewBranch.location || "Not specified"}
                    </p>
                  </div>
                </div>
              </div>
              {viewBranch.description && (
                <div className="min-w-0 max-w-full">
                  <Label className="text-sm font-medium text-slate-600 dark:text-slate-400">
                    Description
                  </Label>
                  <div className="w-full min-w-0 max-w-full text-sm text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-800 p-3 rounded border border-slate-200 dark:border-slate-700 mt-1 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                    {viewBranch.description}
                  </div>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-slate-200 dark:border-slate-700 min-w-0 max-w-full">
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Created:{" "}
                  {viewBranch.created_at
                    ? formatDateIST(viewBranch.created_at, "MMM dd, yyyy")
                    : "Unknown"}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Updated:{" "}
                  {viewBranch.updated_at
                    ? formatDateIST(viewBranch.updated_at, "MMM dd, yyyy")
                    : "Unknown"}
                </div>
              </div>
            </div>
          )}
          <DialogFooter className="shrink-0 gap-2">
            <Button
              variant="outline"
              onClick={() => setIsViewDialogOpen(false)}
            >
              Close
            </Button>
            <Button
              onClick={() => {
                setIsViewDialogOpen(false);
                if (viewBranch) {
                  openEditDialog(viewBranch);
                }
              }}
              className="bg-blue-600 hover:bg-blue-700 text-white"
            >
              Edit Department
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog
        open={isDeleteDialogOpen}
        onOpenChange={(open) => {
          if (!isDeleting) {
            setIsDeleteDialogOpen(open);
            if (!open) {
              setDepartmentToDelete(null);
            }
          }
        }}
      >
                <DialogContent className="w-[95vw] max-w-md max-h-[85vh] flex flex-col overflow-hidden border-2 border-[#000000]">
                  <DialogHeader className="shrink-0">
                    <DialogTitle className="flex items-center gap-3 text-slate-900 dark:text-white pr-8">
                      <div className="h-10 w-10 shrink-0 rounded-lg bg-red-100 dark:bg-red-900/40 flex items-center justify-center">
                        <Trash2 className="h-5 w-5 text-red-600 dark:text-red-400" />
                      </div>
                      <span>Delete Department</span>
                    </DialogTitle>
                  </DialogHeader>
                    <div className="flex-1 min-h-0 min-w-0 overflow-y-auto space-y-3">
                      <p className="text-sm text-slate-700 dark:text-slate-300">
                        Are you sure you want to delete this department?
                      </p>
                      {departmentToDelete && (
              <p className="w-full min-w-0 whitespace-normal break-all [overflow-wrap:anywhere] text-sm font-medium text-slate-900 dark:text-white bg-slate-50 dark:bg-slate-800 px-3 py-2 rounded border border-slate-200 dark:border-slate-700">
                {departmentToDelete.name} ({departmentToDelete.code})
              </p>
            )}
          </div>
          <DialogFooter className="flex flex-row justify-end items-center gap-3 w-full shrink-0 border-t border-slate-200 dark:border-slate-700 !pt-4">
            <Button
              type="button"
              variant="outline"
              onClick={handleDeleteCancel}
              disabled={isDeleting}
              className="shrink-0"
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={handleDeleteDepartment}
              disabled={isDeleting}
              className="bg-red-600 hover:bg-red-700 text-white shrink-0"
            >
              {isDeleting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin mr-2" />
                  Deleting...
                </>
              ) : (
                "Delete"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
                  </div>
                  );
}

                  interface BranchFormProps {
                    mode: "create" | "edit";
                  formData: Partial<ExtendedBranch>;
                    managers: ManagerOption[];
                    managerLoadError: string | null;
                    isManagersLoading: boolean;
                    isSaving: boolean;
                    selectedBranch: ExtendedBranch | null;
                    onNameChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
                      onCodeChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onManagerChange: (value: string) => void;
  onStatusChange: (value: string) => void;
                        onEmployeeCountChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
                          onLocationChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
                            onDescriptionChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => void;
  onCancel: () => void;
  onSubmit: () => void;
}

                              function BranchForm({
                                mode,
                                formData,
                                managers,
                                managerLoadError,
                                isManagersLoading,
                                isSaving,
                                selectedBranch,
                                onNameChange,
                                onCodeChange,
                                onManagerChange,
                                onStatusChange,
                                onEmployeeCountChange,
                                onLocationChange,
                                onDescriptionChange,
                                onCancel,
                                onSubmit,
}: BranchFormProps) {
  const isCreateMode = mode === "create";
                              const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
                                event.preventDefault();
                                if (!isSaving) {
                                  onSubmit();
    }
  };

                                return (
                                <form className="space-y-6" onSubmit={handleSubmit}>
                                  {/* General Details Section */}
                                  <div className="border-2 border-[#000000] dark:border-slate-700 rounded-lg p-5 space-y-4">
                                    <div className="flex items-center gap-3 pb-3 border-b border-slate-200 dark:border-slate-700">
                                      <Building2 className="h-5 w-5 text-blue-600 dark:text-blue-400" />
                                      <div>
                                        <p className="text-base font-semibold text-slate-900 dark:text-white">
                                          General Details
                                        </p>
                                        <p className="text-xs text-slate-500 dark:text-slate-400">
                                          Give this department a distinctive name and code
                                        </p>
                                      </div>
                                    </div>
                                    <div className="grid sm:grid-cols-2 gap-5">
                                      <div className="space-y-2.5">
                                        <Label
                                          htmlFor="name"
                                          className="text-sm font-medium text-slate-700 dark:text-slate-300"
                                        >
                                          Department Name <span className="text-red-500">*</span>
                                        </Label>
                                        <Input
                                          id="name"
                                          value={formData.name}
                                          onChange={onNameChange}
                                          placeholder="e.g., Engineering"
                                          className="border-2 border-[#000000] dark:border-slate-600"
                                        />
                                      </div>
                                      <div className="space-y-2">
                                        <Label
                                          htmlFor="code"
                                          className="text-sm font-medium text-slate-700 dark:text-slate-300"
                                        >
                                          Department Code <span className="text-red-500">*</span>
                                        </Label>
                                        <Input
                                          id="code"
                                          value={formData.code}
                                          onChange={onCodeChange}
                                          placeholder="ENG"
                                          maxLength={5}
                                          className="uppercase tracking-wide border-2 border-[#000000] dark:border-slate-600"
                                        />
                                      </div>
                                    </div>
                                  </div>

                                  {/* Leadership & Status Section */}
                                  <div className="border-2 border-[#000000] dark:border-slate-700 rounded-lg p-5 space-y-4">
                                    <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-700">
                                      <div className="flex items-center gap-3">
                                        <Activity className="h-5 w-5 text-green-600 dark:text-green-400" />
                                        <div>
                                          <p className="text-base font-semibold text-slate-900 dark:text-white">
                                            Operational Status
                                          </p>
                                          <p className="text-xs text-slate-500 dark:text-slate-400">
                                            Define the current operational status of this department
                                          </p>
                                        </div>
                                      </div>
                                      {!isCreateMode && selectedBranch?.updated_at && (
                                        <p className="text-xs text-slate-500 dark:text-slate-400">
                                          Updated {formatDateIST(selectedBranch.updated_at, "MMM dd, yyyy")}
                                        </p>
                                      )}
                                    </div>
                                    <div className="grid sm:grid-cols-1 gap-5">
                                      <div className="space-y-2.5">
                                        <Label
                                          htmlFor="status"
                                          className="text-sm font-medium text-slate-700 dark:text-slate-300"
                                        >
                                          Status
                                        </Label>
                                        <Select value={formData.status} onValueChange={onStatusChange}>
                                          <SelectTrigger className="border-2 border-[#000000] dark:border-slate-600">
                                            <SelectValue placeholder="Select status" />
                                          </SelectTrigger>
                                          <SelectContent>
                                            <SelectItem value="active">Active</SelectItem>
                                            <SelectItem value="inactive">Inactive</SelectItem>
                                          </SelectContent>
                                        </Select>
                                      </div>
                                    </div>
                                  </div>

                                  {/* Branch Size Section */}
                                  <div className="border-2 border-[#000000] dark:border-slate-700 rounded-lg p-5 space-y-4">
                                    <div className="flex items-center gap-3 pb-3 border-b border-slate-200 dark:border-slate-700">
                                      <Users className="h-5 w-5 text-purple-600 dark:text-purple-400" />
                                      <div>
                                        <p className="text-base font-semibold text-slate-900 dark:text-white">
                                          Department Size
                                        </p>
                                        <p className="text-xs text-slate-500 dark:text-slate-400">
                                          Track headcount for this department
                                        </p>
                                      </div>
                                    </div>
                                    <div className="space-y-2.5">
                                      <Label
                                        htmlFor="employeeCount"
                                        className="flex items-center gap-2 text-sm font-medium text-slate-700 dark:text-slate-300"
                                      >
                                        Number of Employees
                                        <Badge
                                          variant="secondary"
                                          className="text-xs bg-purple-100 dark:bg-purple-900/50 text-purple-700 dark:text-purple-300 px-2 py-0.5"
                                        >
                                          Auto-calculated
                                        </Badge>
                                      </Label>
                                      <Input
                                        id="employeeCount"
                                        type="number"
                                        min="0"
                                        value={formData.employeeCount ?? 0}
                                        onChange={onEmployeeCountChange}
                                        className="bg-slate-50 dark:bg-slate-800 border-2 border-[#000000] dark:border-slate-600"
                                        readOnly
                                        disabled
                                      />
                                      <p className="text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-800 p-2 rounded-lg">
                                        Automatically counted from employees in this department
                                      </p>
                                    </div>
                                  </div>

                                  {/* Location & Description Section */}
                                  <div className="border-2 border-[#000000] dark:border-slate-700 rounded-lg p-5 space-y-4">
                                    <div className="flex items-center gap-3 pb-3 border-b border-slate-200 dark:border-slate-700">
                                      <Building2 className="h-5 w-5 text-amber-600 dark:text-amber-400" />
                                      <div>
                                        <p className="text-base font-semibold text-slate-900 dark:text-white">
                                          Location & Description
                                        </p>
                                        <p className="text-xs text-slate-500 dark:text-slate-400">
                                          Help employees know where this department operates from
                                        </p>
                                      </div>
                                    </div>
                                    <div className="space-y-4">
                                      <div className="space-y-2.5">
                                        <Label
                                          htmlFor="location"
                                          className="text-sm font-medium text-slate-700 dark:text-slate-300"
                                        >
                                          Location
                                        </Label>
                                        <Input
                                          id="location"
                                          value={formData.location}
                                          onChange={onLocationChange}
                                          placeholder="Building A, Floor 3"
                                          className="border-2 border-[#000000] dark:border-slate-600"
                                        />
                                      </div>
                                      <div className="space-y-2">
                                        <Label
                                          htmlFor="description"
                                          className="text-sm font-medium text-slate-700 dark:text-slate-300"
                                        >
                                          Description
                                        </Label>
                                        <Textarea
                                          id="description"
                                          value={formData.description}
                                          onChange={onDescriptionChange}
                                          placeholder="Brief description of the department's responsibilities..."
                                          rows={4}
                                          className="resize-none border-2 border-[#000000] dark:border-slate-600"
                                        />
                                      </div>
                                    </div>
                                  </div>

                                  <DialogFooter className="gap-3 pt-4 border-t border-slate-200 dark:border-slate-700">
                                    <Button type="button" variant="outline" onClick={onCancel}>
                                      Cancel
                                    </Button>
                                    <Button
                                      type="submit"
                                      disabled={isSaving}
                                      className="bg-blue-600 hover:bg-blue-700 text-white"
                                    >
                                      {isSaving ? (
                                        <>
                                          <Loader2 className="h-4 w-4 animate-spin mr-2" />
                                          Saving...
                                        </>
                                      ) : (
                                        <>{isCreateMode ? "Create Department" : "Save Changes"}</>
                                      )}
                                    </Button>
                                  </DialogFooter>
                                </form>
                                );
}
