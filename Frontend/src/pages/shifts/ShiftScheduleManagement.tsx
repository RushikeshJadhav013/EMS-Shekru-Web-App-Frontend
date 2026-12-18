import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { apiService } from '@/lib/api';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from '@/hooks/use-toast';
import {
  Calendar,
  CalendarDays,
  Clock,
  Users,
  Plus,
  Edit,
  Trash2,
  UserPlus,
  ArrowRight,
  AlertCircle,
  RefreshCw,
  Search,
  UserMinus,
  ChevronLeft,
  ChevronRight,
  Loader2,
} from 'lucide-react';
import { format, addDays, subDays } from 'date-fns';
import { formatDateIST } from '@/utils/timezone';
import SummaryCard from '@/components/ui/SummaryCard';

interface Shift {
  shift_id: number;
  name: string;
  start_time: string;
  end_time: string;
  department: string | null;
  description: string | null;
  is_active: boolean;
}

interface User {
  user_id: number;
  name: string;
  email: string;
  employee_id: string | null;
  department: string | null;
  designation: string | null;
}

interface ShiftAssignment {
  assignment_id: number;
  user_id: number;
  shift_id: number;
  assignment_date: string;
  assigned_by: number | null;
  notes: string | null;
  is_reassigned: boolean;
  user?: User;
  shift?: Shift;
}

interface DepartmentSchedule {
  department: string;
  date: string;
  shifts: Array<{
    shift: Shift;
    assignments: ShiftAssignment[];
    total_assigned: number;
  }>;
  users_on_leave: User[];
  unassigned_users: User[];
}

interface DepartmentScheduleRange {
  department: string;
  start_date: string;
  end_date: string;
  days: DepartmentSchedule[];
}

interface DepartmentRecord {
  name?: string;
}

const getErrorMessage = (error: unknown, fallback: string): string => {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'object' && error !== null && 'message' in error) {
    const msg = (error as { message?: unknown }).message;
    if (typeof msg === 'string' && msg) return msg;
  }
  return fallback;
};

const RequiredMark = () => (
  <span className="text-red-600 font-bold ml-0.5" aria-hidden="true">
    *
  </span>
);

const shiftTabsListClass =
  'inline-flex flex-wrap items-center justify-center gap-1 h-auto min-h-11 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700';

const shiftTabsTriggerClass =
  'h-9 px-4 rounded-lg text-sm font-semibold whitespace-nowrap transition-all text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white data-[state=active]:bg-blue-600 data-[state=active]:text-white data-[state=active]:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500';

const tableHeadClass =
  'h-12 px-4 text-center align-middle text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200 whitespace-nowrap bg-slate-50/90 dark:bg-slate-900/70';

const tableCellClass =
  'px-4 py-3 text-center align-middle text-sm text-slate-800 dark:text-slate-200 break-words [overflow-wrap:anywhere]';

const filterLabelClass = 'text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300';

export default function ShiftScheduleManagement() {
  const { user } = useAuth();
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [schedule, setSchedule] = useState<DepartmentSchedule | null>(null);
  // Separate schedule used by the Assign dialog (tracks the chosen assignment date, not the view date)
  const [assignSchedule, setAssignSchedule] = useState<DepartmentSchedule | null>(null);
  const [isLoadingAssignSchedule, setIsLoadingAssignSchedule] = useState(false);
  const [selectedDate, setSelectedDate] = useState<string>(formatDateIST(new Date(), 'yyyy-MM-dd'));
  const [viewMode, setViewMode] = useState<'daily' | 'weekly'>('daily');
  const [weekStartDate, setWeekStartDate] = useState<string>(formatDateIST(new Date(), 'yyyy-MM-dd'));
  const [weekEndDate, setWeekEndDate] = useState<string>(formatDateIST(addDays(new Date(), 6), 'yyyy-MM-dd'));
  const [weeklySchedule, setWeeklySchedule] = useState<DepartmentScheduleRange | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [isDeleting, setIsDeleting] = useState<number | null>(null);
  const [isDeletingAssignment, setIsDeletingAssignment] = useState<number | null>(null);
  const [isWeeklyLoading, setIsWeeklyLoading] = useState(false);

  // Dialogs
  const [isShiftDialogOpen, setIsShiftDialogOpen] = useState(false);
  const [isEditShiftDialogOpen, setIsEditShiftDialogOpen] = useState(false);
  const [isAssignDialogOpen, setIsAssignDialogOpen] = useState(false);
  const [isReassignDialogOpen, setIsReassignDialogOpen] = useState(false);
  const [confirmDeleteShift, setConfirmDeleteShift] = useState<Shift | null>(null);
  const [confirmDeleteAssignment, setConfirmDeleteAssignment] = useState<ShiftAssignment | null>(null);
  const [selectedShift, setSelectedShift] = useState<Shift | null>(null);
  const [selectedAssignment, setSelectedAssignment] = useState<ShiftAssignment | null>(null);
  const [selectedUsers, setSelectedUsers] = useState<number[]>([]);

  // Form data & validation
  const [shiftFormData, setShiftFormData] = useState({
    name: '',
    start_time: '09:00',
    end_time: '18:00',
    description: '',
    is_active: true,
    department: '',
  });
  const [shiftFormErrors, setShiftFormErrors] = useState<{
    department?: string;
    name?: string;
    start_time?: string;
    end_time?: string;
  }>({});

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedDepartmentFilter, setSelectedDepartmentFilter] = useState('all');
  const [departmentsList, setDepartmentsList] = useState<string[]>([]);
  const [assignFormData, setAssignFormData] = useState({
    shift_id: 0,
    assignment_date: selectedDate,
    notes: '',
    department: '',
  });

  const [shiftsPage, setShiftsPage] = useState(1);
  const [leavesPage, setLeavesPage] = useState(1);
  const [unassignedPage, setUnassignedPage] = useState(1);
  const ITEMS_PER_PAGE = 5;

  const canManageDepartments = Boolean(
    user?.role === 'admin' ||
      user?.role === 'hr' ||
      user?.role === 'manager' ||
      user?.role === 'team_lead' ||
      user?.role === 'teamlead',
  );

  const loadDepartments = useCallback(async () => {
    try {
      const data = await apiService.getDepartmentNames();
      const validDepartmentNames = Array.from(
        new Set(
          (Array.isArray(data) ? (data as DepartmentRecord[]) : [])
            .map((d) => (typeof d?.name === 'string' ? d.name.trim() : ''))
            .filter((name) => name.length > 0),
        ),
      );
      setDepartmentsList(validDepartmentNames);
    } catch (error) {
      console.error('Failed to load departments:', error);
    }
  }, []);

  const loadShifts = useCallback(async () => {
    if (!user) return;
    try {
      setIsLoading(true);
      const dept = selectedDepartmentFilter === 'all' ? undefined : selectedDepartmentFilter;
      const data = await apiService.getShifts(dept);
      setShifts((data || []).filter((s: Shift) => s.is_active));
    } catch (error: unknown) {
      const message = getErrorMessage(error, 'Failed to load shifts');
      if (
        message &&
        !message.includes('Cannot connect to backend') &&
        !message.includes('Not authenticated')
      ) {
        toast({
          title: 'Error',
          description: message,
          variant: 'destructive',
        });
      }
      setShifts([]);
    } finally {
      setIsLoading(false);
    }
  }, [selectedDepartmentFilter, user]);

  const loadSchedule = useCallback(async () => {
    if (!user) return;
    try {
      setIsLoading(true);
      const dept = selectedDepartmentFilter === 'all' ? undefined : selectedDepartmentFilter;
      const data = await apiService.getDepartmentSchedule(selectedDate, dept);
      setSchedule(data);
    } catch (error: unknown) {
      const message = getErrorMessage(error, 'Failed to load schedule');
      if (
        message &&
        !message.includes('Cannot connect to backend') &&
        !message.includes('Not authenticated')
      ) {
        toast({
          title: 'Error',
          description: message,
          variant: 'destructive',
        });
      }
      setSchedule(null);
    } finally {
      setIsLoading(false);
    }
  }, [selectedDate, selectedDepartmentFilter, user]);

  useEffect(() => {
    if (canManageDepartments) {
      void loadDepartments();
    }
  }, [canManageDepartments, loadDepartments]);

  useEffect(() => {
    if (!user) return;
    void loadShifts();
    void loadSchedule();
    setShiftsPage(1);
    setLeavesPage(1);
    setUnassignedPage(1);
  }, [loadSchedule, loadShifts, user]);

  const filteredDailySchedule = useMemo(() => {
    if (!schedule) return null;

    const query = searchTerm.trim().toLowerCase();

    const filteredShifts = schedule.shifts.map((shiftData) => {
      const filteredAssignments = shiftData.assignments.filter((assignment) => {
        const userName = assignment.user?.name?.toLowerCase() || '';
        const empId = assignment.user?.employee_id?.toLowerCase() || '';
        const matchesSearch = !query || userName.includes(query) || empId.includes(query);
        const matchesDept =
          selectedDepartmentFilter === 'all' || assignment.user?.department === selectedDepartmentFilter;
        return matchesSearch && matchesDept;
      });

      return {
        ...shiftData,
        assignments: filteredAssignments,
        total_assigned: filteredAssignments.length,
      };
    });

    const filteredUnassigned = schedule.unassigned_users.filter((u) => {
      const userName = u.name.toLowerCase();
      const empId = u.employee_id?.toLowerCase() || '';
      const matchesSearch = !query || userName.includes(query) || empId.includes(query);
      const matchesDept = selectedDepartmentFilter === 'all' || u.department === selectedDepartmentFilter;
      return matchesSearch && matchesDept;
    });

    const filteredLeaves = schedule.users_on_leave.filter((u) => {
      const userName = u.name.toLowerCase();
      const empId = u.employee_id?.toLowerCase() || '';
      const matchesSearch = !query || userName.includes(query) || empId.includes(query);
      const matchesDept = selectedDepartmentFilter === 'all' || u.department === selectedDepartmentFilter;
      return matchesSearch && matchesDept;
    });

    return {
      ...schedule,
      shifts: filteredShifts,
      unassigned_users: filteredUnassigned,
      users_on_leave: filteredLeaves,
    };
  }, [schedule, searchTerm, selectedDepartmentFilter]);

  const loadWeeklySchedule = async (overrideStart?: string, overrideEnd?: string) => {
    const startToLoad = overrideStart ?? weekStartDate;
    const endToLoad = overrideEnd ?? weekEndDate;

    if (!startToLoad) {
      toast({
        title: 'Validation Error',
        description: 'Please select a start date for the week',
        variant: 'destructive',
      });
      return;
    }

    try {
      setIsWeeklyLoading(true);
      const dept = selectedDepartmentFilter === 'all' ? undefined : selectedDepartmentFilter;
      const data = await apiService.getDepartmentScheduleWeek(startToLoad, endToLoad, dept);
      setWeeklySchedule(data);
    } catch (error: unknown) {
      const message = getErrorMessage(error, 'Failed to load weekly schedule');
      if (message && !message.includes('Cannot connect to backend')) {
        toast({
          title: 'Error',
          description: message,
          variant: 'destructive',
        });
      }
      setWeeklySchedule(null);
    } finally {
      setIsWeeklyLoading(false);
    }
  };

  const shiftWeekRange = (daysDelta: number) => {
    const parsedStart = new Date(`${weekStartDate}T00:00:00`);
    const baseStart = Number.isNaN(parsedStart.getTime()) ? new Date() : parsedStart;
    const nextStartDate = daysDelta >= 0 ? addDays(baseStart, daysDelta) : subDays(baseStart, Math.abs(daysDelta));
    const nextEndDate = addDays(nextStartDate, 6);
    const formattedStart = format(nextStartDate, 'yyyy-MM-dd');
    const formattedEnd = format(nextEndDate, 'yyyy-MM-dd');
    setWeekStartDate(formattedStart);
    setWeekEndDate(formattedEnd);
    void loadWeeklySchedule(formattedStart, formattedEnd);
  };

  const validateShiftData = () => {
    const nextErrors: {
      department?: string;
      name?: string;
      start_time?: string;
      end_time?: string;
    } = {};
    const timeRegex = /^([01]?[0-9]|2[0-3]):[0-5][0-9]$/;

    if (!shiftFormData.department.trim()) {
      nextErrors.department = 'Department is required';
    }
    if (!shiftFormData.name.trim()) {
      nextErrors.name = 'Shift name is required';
    }
    if (!shiftFormData.start_time) {
      nextErrors.start_time = 'Start time is required';
    } else if (!timeRegex.test(shiftFormData.start_time)) {
      nextErrors.start_time = 'Enter valid time (HH:MM)';
    }
    if (!shiftFormData.end_time) {
      nextErrors.end_time = 'End time is required';
    } else if (!timeRegex.test(shiftFormData.end_time)) {
      nextErrors.end_time = 'Enter valid time (HH:MM)';
    }

    if (!nextErrors.start_time && !nextErrors.end_time) {
      const [startHour, startMin] = shiftFormData.start_time.split(':').map(Number);
      const [endHour, endMin] = shiftFormData.end_time.split(':').map(Number);
      const startMinutes = startHour * 60 + startMin;
      const endMinutes = endHour * 60 + endMin;
      if (startMinutes === endMinutes) {
        nextErrors.end_time = 'End time cannot be the same as start time';
      }
    }

    setShiftFormErrors(nextErrors);

    if (Object.keys(nextErrors).length > 0) {
      const firstError = Object.values(nextErrors)[0] || 'Please fill in all required fields';
      toast({
        title: 'Validation Error',
        description: firstError,
        variant: 'destructive',
      });
      return false;
    }

    return true;
  };

  const resetShiftForm = () => {
    setShiftFormData({
      name: '',
      start_time: '09:00',
      end_time: '18:00',
      description: '',
      is_active: true,
      department: selectedDepartmentFilter !== 'all' ? selectedDepartmentFilter : '',
    });
    setShiftFormErrors({});
    setSelectedShift(null);
  };

  const openEditDialog = (shift: Shift) => {
    setSelectedShift(shift);
    setShiftFormErrors({});
    setShiftFormData({
      name: shift.name,
      start_time: shift.start_time,
      end_time: shift.end_time,
      description: shift.description || '',
      is_active: shift.is_active,
      department: shift.department || '',
    });
    setIsEditShiftDialogOpen(true);
  };

  const handleCreateShift = async () => {
    if (!validateShiftData()) return;

    try {
      setIsCreating(true);
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('Request timeout: Backend server may not be responding')), 10000),
      );

      const createPromise = apiService.createShift({
        ...shiftFormData,
        name: shiftFormData.name.trim(),
        description: shiftFormData.description.trim(),
      });
      await Promise.race([createPromise, timeoutPromise]);

      toast({
        title: 'Success',
        description: 'Shift created successfully',
      });
      setIsShiftDialogOpen(false);
      resetShiftForm();
      void loadShifts();
      void loadSchedule();
    } catch (error: unknown) {
      console.error('Error creating shift:', error);
      toast({
        title: 'Error',
        description: getErrorMessage(error, 'Failed to create shift'),
        variant: 'destructive',
      });
    } finally {
      setIsCreating(false);
    }
  };

  const handleUpdateShift = async () => {
    if (!selectedShift || !validateShiftData()) return;

    try {
      setIsUpdating(true);
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('Request timeout: Backend server may not be responding')), 10000),
      );

      const updatePromise = apiService.updateShift(selectedShift.shift_id, {
        ...shiftFormData,
        name: shiftFormData.name.trim(),
        description: shiftFormData.description.trim(),
      });
      await Promise.race([updatePromise, timeoutPromise]);

      toast({
        title: 'Success',
        description: 'Shift updated successfully',
      });
      setIsEditShiftDialogOpen(false);
      resetShiftForm();
      void loadShifts();
      void loadSchedule();
    } catch (error: unknown) {
      console.error('Error updating shift:', error);
      toast({
        title: 'Error',
        description: getErrorMessage(error, 'Failed to update shift'),
        variant: 'destructive',
      });
    } finally {
      setIsUpdating(false);
    }
  };

  const handleConfirmDeleteShift = async () => {
    if (!confirmDeleteShift) return;
    const shiftId = confirmDeleteShift.shift_id;
    try {
      setIsDeleting(shiftId);
      await apiService.deleteShift(shiftId);
      toast({
        title: 'Success',
        description: 'Shift deleted successfully',
      });
      setConfirmDeleteShift(null);
      void loadShifts();
      void loadSchedule();
    } catch (error: unknown) {
      console.error('Error deleting shift:', error);
      toast({
        title: 'Error',
        description: getErrorMessage(error, 'Failed to delete shift'),
        variant: 'destructive',
      });
    } finally {
      setIsDeleting(null);
    }
  };

  const handleAssignShift = async () => {
    if (!assignFormData.shift_id || !selectedUsers.length) {
      toast({
        title: 'Validation Error',
        description: 'Please select a shift and at least one user',
        variant: 'destructive',
      });
      return;
    }

    try {
      setIsCreating(true);
      if (selectedUsers.length === 1) {
        await apiService.assignShift({
          user_id: selectedUsers[0],
          shift_id: assignFormData.shift_id,
          assignment_date: assignFormData.assignment_date,
          notes: assignFormData.notes || undefined,
        });
      } else {
        await apiService.bulkAssignShift({
          user_ids: selectedUsers,
          shift_id: assignFormData.shift_id,
          assignment_date: assignFormData.assignment_date,
          notes: assignFormData.notes || undefined,
        });
      }
      toast({
        title: 'Success',
        description: 'Shift assigned successfully',
      });
      setIsAssignDialogOpen(false);
      setSelectedUsers([]);
      setAssignFormData({
        shift_id: 0,
        assignment_date: selectedDate,
        notes: '',
        department: '',
      });
      void loadSchedule();
    } catch (error: unknown) {
      toast({
        title: 'Error',
        description: getErrorMessage(error, 'Failed to assign shift'),
        variant: 'destructive',
      });
    } finally {
      setIsCreating(false);
    }
  };

  const handleReassignShift = async (assignmentId: number, newShiftId: number) => {
    try {
      await apiService.updateShiftAssignment(assignmentId, {
        shift_id: newShiftId,
      });
      toast({
        title: 'Success',
        description: 'Shift reassigned successfully',
      });
      setIsReassignDialogOpen(false);
      void loadSchedule();
    } catch (error: unknown) {
      toast({
        title: 'Error',
        description: getErrorMessage(error, 'Failed to reassign shift'),
        variant: 'destructive',
      });
    }
  };

  const handleConfirmDeleteAssignment = async () => {
    if (!confirmDeleteAssignment) return;
    const assignmentId = confirmDeleteAssignment.assignment_id;
    if (!assignmentId || assignmentId <= 0) {
      toast({
        title: 'Error',
        description: 'Invalid assignment ID',
        variant: 'destructive',
      });
      setConfirmDeleteAssignment(null);
      return;
    }

    try {
      setIsDeletingAssignment(assignmentId);
      await apiService.deleteShiftAssignment(assignmentId);
      toast({
        title: 'Success',
        description: 'Assignment removed successfully',
      });
      setConfirmDeleteAssignment(null);
      void loadSchedule();
    } catch (error: unknown) {
      console.error('Error deleting assignment:', error);
      toast({
        title: 'Error',
        description: getErrorMessage(error, 'Failed to remove assignment'),
        variant: 'destructive',
      });
    } finally {
      setIsDeletingAssignment(null);
    }
  };

  const loadAssignSchedule = async (date: string) => {
    if (!date) return;
    try {
      setIsLoadingAssignSchedule(true);
      setAssignSchedule(null);
      const dept = selectedDepartmentFilter === 'all' ? undefined : selectedDepartmentFilter;
      const data = await apiService.getDepartmentSchedule(date, dept);
      setAssignSchedule(data);
    } catch (error: unknown) {
      console.error('Failed to load schedule for assignment date:', error);
      setAssignSchedule(null);
    } finally {
      setIsLoadingAssignSchedule(false);
    }
  };

  const openAssignDialog = (shiftId?: number, preselectedUserId?: number) => {
    const dateToLoad = assignFormData.assignment_date || selectedDate;
    setAssignFormData((prev) => ({
      ...prev,
      shift_id: shiftId ?? prev.shift_id,
      assignment_date: dateToLoad,
    }));
    if (preselectedUserId !== undefined) {
      setSelectedUsers([preselectedUserId]);
    }
    if (shifts.length === 0) {
      void loadShifts();
    }
    void loadAssignSchedule(dateToLoad);
    setIsAssignDialogOpen(true);
  };

  const openReassignDialog = (assignment: ShiftAssignment) => {
    setSelectedAssignment(assignment);
    setIsReassignDialogOpen(true);
  };

  const getAvailableUsers = () => {
    const targetDate = assignFormData.assignment_date;
    let src = assignSchedule;
    if (src && src.date !== targetDate) {
      src = null;
    }
    if (!src) return [];

    const assignedUserIds = new Set(src.shifts.flatMap((s) => s.assignments.map((a) => a.user_id)));
    const allUsers = [
      ...src.unassigned_users,
      ...src.users_on_leave,
      ...src.shifts.flatMap((s) => s.assignments.map((a) => a.user).filter((u): u is User => !!u)),
    ];
    const seen = new Set<number>();
    const uniqueUsers = allUsers.filter((u) => {
      if (seen.has(u.user_id)) return false;
      seen.add(u.user_id);
      return true;
    });
    return uniqueUsers.filter((u) => !assignedUserIds.has(u.user_id));
  };

  const totalAssignedCount =
    schedule?.shifts.reduce((acc, s) => acc + s.total_assigned, 0) || 0;

  return (
    <div className="space-y-6 min-w-0 max-w-full">
      {/* Header */}
      <div className="bg-white dark:bg-gray-900 rounded-2xl p-5 sm:p-6 border-2 border-[#000000] dark:border-slate-700 shadow-sm">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 min-w-0">
          <div className="min-w-0 flex-1">
            <h1 className="flex items-center gap-3 text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white tracking-tight">
              <Clock className="h-7 w-7 sm:h-8 sm:w-8 text-blue-600 shrink-0" />
              <span className="break-words [overflow-wrap:anywhere]">Shift Schedule Management</span>
            </h1>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Manage shift schedules and assignments for your department
            </p>
          </div>
          <Dialog
            open={isShiftDialogOpen}
            onOpenChange={(open) => {
              setIsShiftDialogOpen(open);
              if (!open) resetShiftForm();
            }}
          >
            <DialogTrigger asChild>
              <Button className="h-11 px-5 gap-2 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white shadow-md shrink-0 whitespace-nowrap">
                <Plus className="h-4 w-4 shrink-0" />
                Create Shift
              </Button>
            </DialogTrigger>
            <DialogContent className="w-[calc(100vw-2rem)] max-w-2xl max-h-[90vh] !flex flex-col overflow-hidden p-0 gap-0">
              <DialogHeader className="shrink-0 !pr-14">
                <DialogTitle>Create New Shift</DialogTitle>
                <DialogDescription>
                  Define a new shift for your department
                </DialogDescription>
              </DialogHeader>
              <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-6 space-y-4">
                <div className="space-y-1.5 min-w-0">
                  <Label htmlFor="department" className="text-sm font-semibold">
                    Department <RequiredMark />
                  </Label>
                  <Select
                    value={shiftFormData.department}
                    onValueChange={(value) => {
                      setShiftFormData({ ...shiftFormData, department: value });
                      setShiftFormErrors((prev) => ({ ...prev, department: undefined }));
                    }}
                  >
                    <SelectTrigger
                      id="department"
                      className={`h-11 w-full bg-white dark:bg-slate-900 ${shiftFormErrors.department ? 'border-red-500' : ''}`}
                    >
                      <SelectValue placeholder="Select Department" />
                    </SelectTrigger>
                    <SelectContent>
                      {departmentsList
                        .filter((dept) => typeof dept === 'string' && dept.trim().length > 0)
                        .map((dept) => (
                          <SelectItem key={dept} value={dept}>
                            {dept}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                  {shiftFormErrors.department && (
                    <p className="text-xs font-medium text-red-600">{shiftFormErrors.department}</p>
                  )}
                </div>

                <div className="space-y-1.5 min-w-0">
                  <Label htmlFor="name" className="text-sm font-semibold">
                    Shift Name <RequiredMark />
                  </Label>
                  <Input
                    id="name"
                    value={shiftFormData.name}
                    onChange={(e) => {
                      const val = e.target.value.replace(/[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu, '');
                      setShiftFormData({ ...shiftFormData, name: val });
                      setShiftFormErrors((prev) => ({ ...prev, name: val.trim() ? undefined : 'Shift name is required' }));
                    }}
                    placeholder="e.g., Morning Shift, Evening Shift"
                    className={`h-11 w-full ${shiftFormErrors.name ? 'border-red-500' : ''}`}
                  />
                  {shiftFormErrors.name && (
                    <p className="text-xs font-medium text-red-600">{shiftFormErrors.name}</p>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5 min-w-0">
                    <Label htmlFor="start_time" className="text-sm font-semibold">
                      Start Time <RequiredMark />
                    </Label>
                    <Input
                      id="start_time"
                      type="time"
                      value={shiftFormData.start_time}
                      onChange={(e) => {
                        setShiftFormData({ ...shiftFormData, start_time: e.target.value });
                        setShiftFormErrors((prev) => ({ ...prev, start_time: undefined, end_time: undefined }));
                      }}
                      className={`h-11 w-full ${shiftFormErrors.start_time ? 'border-red-500' : ''}`}
                    />
                    {shiftFormErrors.start_time && (
                      <p className="text-xs font-medium text-red-600">{shiftFormErrors.start_time}</p>
                    )}
                  </div>
                  <div className="space-y-1.5 min-w-0">
                    <Label htmlFor="end_time" className="text-sm font-semibold">
                      End Time <RequiredMark />
                    </Label>
                    <Input
                      id="end_time"
                      type="time"
                      value={shiftFormData.end_time}
                      onChange={(e) => {
                        setShiftFormData({ ...shiftFormData, end_time: e.target.value });
                        setShiftFormErrors((prev) => ({ ...prev, end_time: undefined }));
                      }}
                      className={`h-11 w-full ${shiftFormErrors.end_time ? 'border-red-500' : ''}`}
                    />
                    {shiftFormErrors.end_time && (
                      <p className="text-xs font-medium text-red-600">{shiftFormErrors.end_time}</p>
                    )}
                  </div>
                </div>

                <div className="space-y-1.5 min-w-0">
                  <Label htmlFor="description" className="text-sm font-semibold">
                    Description <span className="text-xs font-normal text-muted-foreground">(Optional)</span>
                  </Label>
                  <Textarea
                    id="description"
                    rows={3}
                    value={shiftFormData.description}
                    onChange={(e) =>
                      setShiftFormData({
                        ...shiftFormData,
                        description: e.target.value.replace(/[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu, ''),
                      })
                    }
                    placeholder="Optional description"
                    className="w-full min-w-0 resize-none break-words [overflow-wrap:anywhere]"
                  />
                </div>
              </div>
              <DialogFooter className="dialog-footer shrink-0">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setIsShiftDialogOpen(false);
                    resetShiftForm();
                  }}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  onClick={handleCreateShift}
                  disabled={isCreating}
                  className="bg-blue-600 hover:bg-blue-700 text-white gap-2"
                >
                  {isCreating && <Loader2 className="h-4 w-4 animate-spin" />}
                  {isCreating ? 'Creating...' : 'Create Shift'}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {/* Edit Shift Dialog */}
          <Dialog
            open={isEditShiftDialogOpen}
            onOpenChange={(open) => {
              setIsEditShiftDialogOpen(open);
              if (!open) resetShiftForm();
            }}
          >
            <DialogContent className="w-[calc(100vw-2rem)] max-w-2xl max-h-[90vh] !flex flex-col overflow-hidden p-0 gap-0">
              <DialogHeader className="shrink-0 !pr-14">
                <DialogTitle>Edit Shift</DialogTitle>
                <DialogDescription>
                  Update shift details for your department
                </DialogDescription>
              </DialogHeader>
              <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-6 space-y-4">
                <div className="space-y-1.5 min-w-0">
                  <Label htmlFor="edit_department" className="text-sm font-semibold">
                    Department <RequiredMark />
                  </Label>
                  <Select
                    value={shiftFormData.department}
                    onValueChange={(value) => {
                      setShiftFormData({ ...shiftFormData, department: value });
                      setShiftFormErrors((prev) => ({ ...prev, department: undefined }));
                    }}
                  >
                    <SelectTrigger
                      id="edit_department"
                      className={`h-11 w-full bg-white dark:bg-slate-900 ${shiftFormErrors.department ? 'border-red-500' : ''}`}
                    >
                      <SelectValue placeholder="Select Department" />
                    </SelectTrigger>
                    <SelectContent>
                      {departmentsList
                        .filter((dept) => typeof dept === 'string' && dept.trim().length > 0)
                        .map((dept) => (
                          <SelectItem key={dept} value={dept}>
                            {dept}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                  {shiftFormErrors.department && (
                    <p className="text-xs font-medium text-red-600">{shiftFormErrors.department}</p>
                  )}
                </div>

                <div className="space-y-1.5 min-w-0">
                  <Label htmlFor="edit_name" className="text-sm font-semibold">
                    Shift Name <RequiredMark />
                  </Label>
                  <Input
                    id="edit_name"
                    value={shiftFormData.name}
                    onChange={(e) => {
                      const val = e.target.value.replace(/[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu, '');
                      setShiftFormData({ ...shiftFormData, name: val });
                      setShiftFormErrors((prev) => ({ ...prev, name: val.trim() ? undefined : 'Shift name is required' }));
                    }}
                    placeholder="e.g., Morning Shift, Evening Shift"
                    className={`h-11 w-full ${shiftFormErrors.name ? 'border-red-500' : ''}`}
                  />
                  {shiftFormErrors.name && (
                    <p className="text-xs font-medium text-red-600">{shiftFormErrors.name}</p>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5 min-w-0">
                    <Label htmlFor="edit_start_time" className="text-sm font-semibold">
                      Start Time <RequiredMark />
                    </Label>
                    <Input
                      id="edit_start_time"
                      type="time"
                      value={shiftFormData.start_time}
                      onChange={(e) => {
                        setShiftFormData({ ...shiftFormData, start_time: e.target.value });
                        setShiftFormErrors((prev) => ({ ...prev, start_time: undefined, end_time: undefined }));
                      }}
                      className={`h-11 w-full ${shiftFormErrors.start_time ? 'border-red-500' : ''}`}
                    />
                    {shiftFormErrors.start_time && (
                      <p className="text-xs font-medium text-red-600">{shiftFormErrors.start_time}</p>
                    )}
                  </div>
                  <div className="space-y-1.5 min-w-0">
                    <Label htmlFor="edit_end_time" className="text-sm font-semibold">
                      End Time <RequiredMark />
                    </Label>
                    <Input
                      id="edit_end_time"
                      type="time"
                      value={shiftFormData.end_time}
                      onChange={(e) => {
                        setShiftFormData({ ...shiftFormData, end_time: e.target.value });
                        setShiftFormErrors((prev) => ({ ...prev, end_time: undefined }));
                      }}
                      className={`h-11 w-full ${shiftFormErrors.end_time ? 'border-red-500' : ''}`}
                    />
                    {shiftFormErrors.end_time && (
                      <p className="text-xs font-medium text-red-600">{shiftFormErrors.end_time}</p>
                    )}
                  </div>
                </div>

                <div className="space-y-1.5 min-w-0">
                  <Label htmlFor="edit_description" className="text-sm font-semibold">
                    Description <span className="text-xs font-normal text-muted-foreground">(Optional)</span>
                  </Label>
                  <Textarea
                    id="edit_description"
                    rows={3}
                    value={shiftFormData.description}
                    onChange={(e) =>
                      setShiftFormData({
                        ...shiftFormData,
                        description: e.target.value.replace(/[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu, ''),
                      })
                    }
                    placeholder="Optional description"
                    className="w-full min-w-0 resize-none break-words [overflow-wrap:anywhere]"
                  />
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="checkbox"
                    id="edit_is_active"
                    checked={shiftFormData.is_active}
                    onChange={(e) => setShiftFormData({ ...shiftFormData, is_active: e.target.checked })}
                    className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  <Label htmlFor="edit_is_active" className="cursor-pointer text-sm font-medium">
                    Active Shift
                  </Label>
                </div>
              </div>
              <DialogFooter className="dialog-footer shrink-0">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setIsEditShiftDialogOpen(false);
                    resetShiftForm();
                  }}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  onClick={handleUpdateShift}
                  disabled={isUpdating}
                  className="bg-blue-600 hover:bg-blue-700 text-white gap-2"
                >
                  {isUpdating && <Loader2 className="h-4 w-4 animate-spin" />}
                  {isUpdating ? 'Updating...' : 'Update Shift'}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-stretch">
        <SummaryCard
          title="Total Shifts"
          value={shifts.length}
          icon={Clock}
          iconColor="text-blue-600"
          iconBg="bg-blue-50"
        />
        <SummaryCard
          title="Assigned Users"
          value={totalAssignedCount}
          icon={UserPlus}
          iconColor="text-green-600"
          iconBg="bg-green-50"
        />
        <SummaryCard
          title="Unassigned Users"
          value={schedule?.unassigned_users.length || 0}
          icon={UserMinus}
          iconColor="text-amber-600"
          iconBg="bg-amber-50"
        />
        <SummaryCard
          title="Users on Leave"
          value={schedule?.users_on_leave.length || 0}
          icon={CalendarDays}
          iconColor="text-red-600"
          iconBg="bg-red-50"
        />
      </div>

      {/* View Mode Tabs (Daily / Weekly) */}
      <Tabs
        value={viewMode}
        onValueChange={(value) => setViewMode(value as 'daily' | 'weekly')}
        className="space-y-6 min-w-0"
      >
        <div className="flex justify-center">
          <TabsList className={shiftTabsListClass}>
            <TabsTrigger value="daily" className={shiftTabsTriggerClass}>
              Daily View
            </TabsTrigger>
            <TabsTrigger value="weekly" className={shiftTabsTriggerClass}>
              Weekly View
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="daily" className="space-y-6 min-w-0">
          {/* Date Selector & Filters */}
          <Card className="rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
            <CardHeader className="pb-4">
              <CardTitle className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white">
                <Calendar className="h-5 w-5 text-blue-600 shrink-0" />
                Select Date &amp; Filters
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-4 items-end">
                <div className="flex flex-col gap-2 lg:col-span-3 min-w-0">
                  <Label htmlFor="daily_date" className={filterLabelClass}>
                    Select Date
                  </Label>
                  <Input
                    id="daily_date"
                    type="date"
                    value={selectedDate}
                    onChange={(e) =>
                      setSelectedDate(e.target.value.replace(/[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu, ''))
                    }
                    className="w-full h-11 text-sm"
                  />
                </div>

                {canManageDepartments && (
                  <div className="flex flex-col gap-2 lg:col-span-3 min-w-0">
                    <Label htmlFor="daily_dept_filter" className={filterLabelClass}>
                      Department
                    </Label>
                    <Select value={selectedDepartmentFilter} onValueChange={setSelectedDepartmentFilter}>
                      <SelectTrigger id="daily_dept_filter" className="w-full h-11">
                        <SelectValue placeholder="All Departments" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All Departments</SelectItem>
                        {departmentsList
                          .filter((dept) => typeof dept === 'string' && dept.trim().length > 0)
                          .map((dept) => (
                            <SelectItem key={dept} value={dept}>
                              {dept}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}

                <div
                  className={`flex flex-col gap-2 min-w-0 ${
                    canManageDepartments ? 'lg:col-span-4' : 'lg:col-span-7'
                  }`}
                >
                  <Label htmlFor="daily_search_user" className={filterLabelClass}>
                    Search User
                  </Label>
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
                    <Input
                      id="daily_search_user"
                      placeholder="Search by name, ID..."
                      value={searchTerm}
                      onChange={(e) =>
                        setSearchTerm(e.target.value.replace(/[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu, ''))
                      }
                      className="pl-10 h-11 w-full text-sm"
                    />
                  </div>
                </div>

                <div className="lg:col-span-2 min-w-0">
                  <Button
                    onClick={() => void loadSchedule()}
                    disabled={isLoading}
                    className="w-full h-11 shadow-sm bg-blue-600 hover:bg-blue-700 text-white font-semibold gap-2 whitespace-nowrap"
                  >
                    {isLoading && <Loader2 className="h-4 w-4 animate-spin shrink-0" />}
                    Load Schedule
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Loading State */}
          {isLoading && !schedule && (
            <Card className="rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm">
              <CardContent className="py-12 flex flex-col items-center justify-center text-center text-muted-foreground gap-3">
                <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
                <p className="text-sm font-medium">Loading shift schedule...</p>
              </CardContent>
            </Card>
          )}

          {/* Empty State - No Schedule Data */}
          {!schedule && !isLoading && (
            <Card className="rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm">
              <CardContent className="py-12 text-center">
                <AlertCircle className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
                <h3 className="text-lg font-semibold mb-2">No Schedule Data</h3>
                <p className="text-muted-foreground mb-4 text-sm max-w-md mx-auto">
                  Unable to load shift schedule. Please check your connection and try again.
                </p>
                <Button
                  onClick={() => {
                    void loadShifts();
                    void loadSchedule();
                  }}
                  variant="outline"
                >
                  Retry
                </Button>
              </CardContent>
            </Card>
          )}

          {/* Schedule View */}
          {filteredDailySchedule && (
            <Tabs defaultValue="schedule" className="space-y-4 min-w-0">
              <div className="flex justify-center">
                <TabsList className={shiftTabsListClass}>
                  <TabsTrigger value="schedule" className={shiftTabsTriggerClass}>
                    Shift Schedule
                  </TabsTrigger>
                  <TabsTrigger value="leaves" className={shiftTabsTriggerClass}>
                    On Leave
                  </TabsTrigger>
                  <TabsTrigger value="unassigned" className={shiftTabsTriggerClass}>
                    Unassigned Users
                  </TabsTrigger>
                </TabsList>
              </div>

              <TabsContent value="schedule" className="space-y-4 min-w-0">
                {filteredDailySchedule.shifts.length === 0 ? (
                  <Card className="rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm">
                    <CardContent className="py-12 flex flex-col items-center justify-center text-center text-muted-foreground gap-2">
                      <Clock className="h-10 w-10 text-slate-400" />
                      <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                        No shifts found for the selected filters
                      </p>
                    </CardContent>
                  </Card>
                ) : (
                  filteredDailySchedule.shifts
                    .slice((shiftsPage - 1) * ITEMS_PER_PAGE, shiftsPage * ITEMS_PER_PAGE)
                    .map((shiftData) => (
                      <Card
                        key={shiftData.shift.shift_id}
                        className="rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden"
                      >
                        <CardHeader className="pb-4">
                          <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4 min-w-0">
                            <div className="flex-1 min-w-0 space-y-1.5">
                              <CardTitle className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white min-w-0">
                                <Clock className="h-5 w-5 text-blue-600 shrink-0" />
                                <span className="break-words [overflow-wrap:anywhere]">
                                  {shiftData.shift.name}
                                </span>
                              </CardTitle>
                              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                                <span className="inline-flex items-center rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 font-semibold text-slate-800 dark:text-slate-200">
                                  {shiftData.shift.start_time} - {shiftData.shift.end_time}
                                </span>
                                {shiftData.shift.department && (
                                  <Badge variant="outline" className="text-[11px] font-medium">
                                    {shiftData.shift.department}
                                  </Badge>
                                )}
                              </div>
                              {shiftData.shift.description && (
                                <CardDescription className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed break-words [overflow-wrap:anywhere] pt-0.5">
                                  {shiftData.shift.description}
                                </CardDescription>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-2 shrink-0 lg:justify-end">
                              <Badge
                                variant="secondary"
                                className="h-9 px-3 rounded-lg inline-flex items-center whitespace-nowrap text-xs font-bold bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700"
                              >
                                {shiftData.total_assigned} assigned
                              </Badge>
                              <Button
                                size="sm"
                                className="h-9 px-3.5 bg-blue-600 hover:bg-blue-700 text-white shadow-sm whitespace-nowrap shrink-0"
                                onClick={() => openAssignDialog(shiftData.shift.shift_id)}
                              >
                                <UserPlus className="h-4 w-4 mr-1.5 shrink-0" />
                                Assign Users
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-9 w-9 p-0 hover:bg-blue-50 dark:hover:bg-blue-950 border-blue-200 dark:border-blue-800 shrink-0"
                                onClick={() => openEditDialog(shiftData.shift)}
                                title="Edit Shift"
                                aria-label={`Edit ${shiftData.shift.name}`}
                              >
                                <Edit className="h-4 w-4 text-blue-600" />
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-9 w-9 p-0 hover:bg-red-50 dark:hover:bg-red-950 border-red-200 dark:border-red-800 shrink-0"
                                onClick={() => setConfirmDeleteShift(shiftData.shift)}
                                disabled={isDeleting === shiftData.shift.shift_id}
                                title="Delete Shift"
                                aria-label={`Delete ${shiftData.shift.name}`}
                              >
                                {isDeleting === shiftData.shift.shift_id ? (
                                  <Loader2 className="h-4 w-4 animate-spin text-red-600" />
                                ) : (
                                  <Trash2 className="h-4 w-4 text-red-600" />
                                )}
                              </Button>
                            </div>
                          </div>
                        </CardHeader>

                        <CardContent>
                          {shiftData.assignments.length > 0 ? (
                            <div className="w-full overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                              <Table>
                                <TableHeader>
                                  <TableRow>
                                    <TableHead className={`${tableHeadClass} min-w-[160px]`}>Employee</TableHead>
                                    <TableHead className={`${tableHeadClass} min-w-[120px]`}>Employee ID</TableHead>
                                    <TableHead className={`${tableHeadClass} min-w-[140px]`}>Designation</TableHead>
                                    <TableHead className={`${tableHeadClass} min-w-[160px]`}>Notes</TableHead>
                                    <TableHead className={`${tableHeadClass} min-w-[120px]`}>Actions</TableHead>
                                  </TableRow>
                                </TableHeader>
                                <TableBody>
                                  {shiftData.assignments.map((assignment) => (
                                    <TableRow key={assignment.assignment_id}>
                                      <TableCell className={`${tableCellClass} font-medium`}>
                                        {assignment.user?.name || 'Unknown'}
                                      </TableCell>
                                      <TableCell className={tableCellClass}>
                                        {assignment.user?.employee_id || 'N/A'}
                                      </TableCell>
                                      <TableCell className={tableCellClass}>
                                        {assignment.user?.designation || 'N/A'}
                                      </TableCell>
                                      <TableCell className={tableCellClass}>
                                        {assignment.notes || '-'}
                                      </TableCell>
                                      <TableCell className={tableCellClass}>
                                        <div className="flex items-center justify-center gap-2">
                                          <Button
                                            size="sm"
                                            variant="ghost"
                                            className="h-8 w-8 p-0 hover:bg-blue-100 dark:hover:bg-blue-950"
                                            onClick={() => openReassignDialog(assignment)}
                                            title="Reassign"
                                            aria-label={`Reassign ${assignment.user?.name || 'employee'}`}
                                          >
                                            <ArrowRight className="h-4 w-4 text-blue-600" />
                                          </Button>
                                          <Button
                                            size="sm"
                                            variant="destructive"
                                            className="h-8 w-8 p-0"
                                            disabled={isDeletingAssignment === assignment.assignment_id}
                                            onClick={() => setConfirmDeleteAssignment(assignment)}
                                            title="Remove assignment"
                                            aria-label={`Remove assignment for ${assignment.user?.name || 'employee'}`}
                                          >
                                            {isDeletingAssignment === assignment.assignment_id ? (
                                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                            ) : (
                                              <Trash2 className="h-3.5 w-3.5" />
                                            )}
                                          </Button>
                                        </div>
                                      </TableCell>
                                    </TableRow>
                                  ))}
                                </TableBody>
                              </Table>
                            </div>
                          ) : (
                            <div className="flex items-center justify-center py-8 text-center text-sm text-muted-foreground rounded-xl bg-slate-50/60 dark:bg-slate-900/40 border border-dashed border-slate-200 dark:border-slate-800">
                              No assignments for this shift
                            </div>
                          )}
                        </CardContent>
                      </Card>
                    ))
                )}

                {filteredDailySchedule.shifts.length > ITEMS_PER_PAGE && (
                  <div className="flex items-center justify-center gap-2 mt-4 py-4">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setShiftsPage((p) => Math.max(1, p - 1))}
                      disabled={shiftsPage === 1}
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </Button>
                    <span className="text-sm font-medium">
                      Page {shiftsPage} of {Math.ceil(filteredDailySchedule.shifts.length / ITEMS_PER_PAGE)}
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        setShiftsPage((p) =>
                          Math.min(Math.ceil(filteredDailySchedule.shifts.length / ITEMS_PER_PAGE), p + 1),
                        )
                      }
                      disabled={shiftsPage === Math.ceil(filteredDailySchedule.shifts.length / ITEMS_PER_PAGE)}
                    >
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                )}
              </TabsContent>

              <TabsContent value="leaves" className="min-w-0">
                <Card className="rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base font-bold">
                      <AlertCircle className="h-5 w-5 text-orange-500 shrink-0" />
                      Users on Leave
                    </CardTitle>
                    <CardDescription>
                      Users who are on approved leave for {formatDateIST(selectedDate, 'MMM dd, yyyy')}
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    {filteredDailySchedule.users_on_leave.length > 0 ? (
                      <div className="w-full overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead className={`${tableHeadClass} min-w-[160px]`}>Name</TableHead>
                              <TableHead className={`${tableHeadClass} min-w-[120px]`}>Employee ID</TableHead>
                              <TableHead className={`${tableHeadClass} min-w-[140px]`}>Designation</TableHead>
                              <TableHead className={`${tableHeadClass} min-w-[120px]`}>Status</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {filteredDailySchedule.users_on_leave
                              .slice((leavesPage - 1) * ITEMS_PER_PAGE, leavesPage * ITEMS_PER_PAGE)
                              .map((leaveUser) => (
                                <TableRow key={leaveUser.user_id}>
                                  <TableCell className={`${tableCellClass} font-medium`}>
                                    {leaveUser.name}
                                  </TableCell>
                                  <TableCell className={tableCellClass}>
                                    {leaveUser.employee_id || 'N/A'}
                                  </TableCell>
                                  <TableCell className={tableCellClass}>
                                    {leaveUser.designation || 'N/A'}
                                  </TableCell>
                                  <TableCell className={tableCellClass}>
                                    <Badge variant="outline" className="text-orange-600 border-orange-300 bg-orange-50/60">
                                      On Leave
                                    </Badge>
                                  </TableCell>
                                </TableRow>
                              ))}
                          </TableBody>
                        </Table>
                      </div>
                    ) : (
                      <div className="flex items-center justify-center py-8 text-center text-sm text-muted-foreground rounded-xl bg-slate-50/60 dark:bg-slate-900/40 border border-dashed border-slate-200 dark:border-slate-800">
                        No users on leave for this date
                      </div>
                    )}
                    {filteredDailySchedule.users_on_leave.length > ITEMS_PER_PAGE && (
                      <div className="flex items-center justify-center gap-2 mt-4 py-4 border-t">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setLeavesPage((p) => Math.max(1, p - 1))}
                          disabled={leavesPage === 1}
                        >
                          <ChevronLeft className="h-4 w-4" />
                        </Button>
                        <span className="text-sm font-medium">
                          Page {leavesPage} of {Math.ceil(filteredDailySchedule.users_on_leave.length / ITEMS_PER_PAGE)}
                        </span>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            setLeavesPage((p) =>
                              Math.min(
                                Math.ceil(filteredDailySchedule.users_on_leave.length / ITEMS_PER_PAGE),
                                p + 1,
                              ),
                            )
                          }
                          disabled={
                            leavesPage === Math.ceil(filteredDailySchedule.users_on_leave.length / ITEMS_PER_PAGE)
                          }
                        >
                          <ChevronRight className="h-4 w-4" />
                        </Button>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </TabsContent>

              <TabsContent value="unassigned" className="min-w-0">
                <Card className="rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white">
                      <Users className="h-5 w-5 text-blue-500 shrink-0" />
                      Unassigned Users
                    </CardTitle>
                    <CardDescription>
                      Users who are not assigned to any shift for {formatDateIST(selectedDate, 'MMM dd, yyyy')}
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    {filteredDailySchedule.unassigned_users.length > 0 ? (
                      <div className="w-full overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead className={`${tableHeadClass} min-w-[160px]`}>Name</TableHead>
                              <TableHead className={`${tableHeadClass} min-w-[120px]`}>Employee ID</TableHead>
                              <TableHead className={`${tableHeadClass} min-w-[140px]`}>Designation</TableHead>
                              <TableHead className={`${tableHeadClass} min-w-[100px]`}>Actions</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {filteredDailySchedule.unassigned_users
                              .slice((unassignedPage - 1) * ITEMS_PER_PAGE, unassignedPage * ITEMS_PER_PAGE)
                              .map((unassignedUser) => (
                                <TableRow key={unassignedUser.user_id}>
                                  <TableCell className={`${tableCellClass} font-medium`}>
                                    {unassignedUser.name}
                                  </TableCell>
                                  <TableCell className={tableCellClass}>
                                    {unassignedUser.employee_id || 'N/A'}
                                  </TableCell>
                                  <TableCell className={tableCellClass}>
                                    {unassignedUser.designation || 'N/A'}
                                  </TableCell>
                                  <TableCell className={tableCellClass}>
                                    <div className="flex items-center justify-center">
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        className="h-8 w-8 p-0 hover:bg-blue-100 dark:hover:bg-blue-950"
                                        onClick={() => openAssignDialog(undefined, unassignedUser.user_id)}
                                        title="Assign"
                                        aria-label={`Assign ${unassignedUser.name}`}
                                      >
                                        <UserPlus className="h-4 w-4 text-blue-600" />
                                      </Button>
                                    </div>
                                  </TableCell>
                                </TableRow>
                              ))}
                          </TableBody>
                        </Table>
                      </div>
                    ) : (
                      <div className="flex items-center justify-center py-8 text-center text-sm text-muted-foreground rounded-xl bg-slate-50/60 dark:bg-slate-900/40 border border-dashed border-slate-200 dark:border-slate-800">
                        All users are assigned to shifts
                      </div>
                    )}
                    {filteredDailySchedule.unassigned_users.length > ITEMS_PER_PAGE && (
                      <div className="flex items-center justify-center gap-2 mt-4 py-4 border-t">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setUnassignedPage((p) => Math.max(1, p - 1))}
                          disabled={unassignedPage === 1}
                        >
                          <ChevronLeft className="h-4 w-4" />
                        </Button>
                        <span className="text-sm font-medium">
                          Page {unassignedPage} of {Math.ceil(filteredDailySchedule.unassigned_users.length / ITEMS_PER_PAGE)}
                        </span>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            setUnassignedPage((p) =>
                              Math.min(
                                Math.ceil(filteredDailySchedule.unassigned_users.length / ITEMS_PER_PAGE),
                                p + 1,
                              ),
                            )
                          }
                          disabled={
                            unassignedPage === Math.ceil(filteredDailySchedule.unassigned_users.length / ITEMS_PER_PAGE)
                          }
                        >
                          <ChevronRight className="h-4 w-4" />
                        </Button>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </TabsContent>
            </Tabs>
          )}
        </TabsContent>

        <TabsContent value="weekly" className="space-y-6 min-w-0">
          <Card className="rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
            <CardHeader className="pb-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <CardTitle className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white">
                    <CalendarDays className="h-5 w-5 text-blue-600 shrink-0" />
                    Select Week Range
                  </CardTitle>
                  <CardDescription className="mt-1">
                    Choose the start and end dates to generate a weekly calendar of shifts.
                  </CardDescription>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isWeeklyLoading}
                    onClick={() => shiftWeekRange(-7)}
                    className="h-9 px-3 gap-1"
                  >
                    <ChevronLeft className="h-4 w-4" />
                    Prev Week
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isWeeklyLoading}
                    onClick={() => shiftWeekRange(7)}
                    className="h-9 px-3 gap-1"
                  >
                    Next Week
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-4 items-end">
                <div className="flex flex-col gap-2 lg:col-span-3 min-w-0">
                  <Label htmlFor="week_start" className={filterLabelClass}>
                    Week Start <RequiredMark />
                  </Label>
                  <Input
                    id="week_start"
                    type="date"
                    value={weekStartDate}
                    onChange={(e) => {
                      const nextStart = e.target.value;
                      setWeekStartDate(nextStart);
                      if (!weekEndDate && nextStart) {
                        const parsed = new Date(`${nextStart}T00:00:00`);
                        if (!Number.isNaN(parsed.getTime())) {
                          setWeekEndDate(format(addDays(parsed, 6), 'yyyy-MM-dd'));
                        }
                      }
                    }}
                    className="w-full h-11 text-sm"
                  />
                </div>
                <div className="flex flex-col gap-2 lg:col-span-3 min-w-0">
                  <Label htmlFor="week_end" className={filterLabelClass}>
                    Week End
                  </Label>
                  <Input
                    id="week_end"
                    type="date"
                    value={weekEndDate}
                    min={weekStartDate}
                    onChange={(e) => setWeekEndDate(e.target.value)}
                    className="w-full h-11 text-sm"
                  />
                </div>
                {canManageDepartments && (
                  <div className="flex flex-col gap-2 lg:col-span-3 min-w-0">
                    <Label htmlFor="weekly_dept_filter" className={filterLabelClass}>
                      Department
                    </Label>
                    <Select value={selectedDepartmentFilter} onValueChange={setSelectedDepartmentFilter}>
                      <SelectTrigger id="weekly_dept_filter" className="w-full h-11">
                        <SelectValue placeholder="All Departments" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All Departments</SelectItem>
                        {departmentsList
                          .filter((dept) => typeof dept === 'string' && dept.trim().length > 0)
                          .map((dept) => (
                            <SelectItem key={dept} value={dept}>
                              {dept}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
                <div className={canManageDepartments ? 'lg:col-span-3 min-w-0' : 'lg:col-span-6 min-w-0'}>
                  <Button
                    onClick={() => void loadWeeklySchedule()}
                    disabled={isWeeklyLoading}
                    className="w-full h-11 shadow-sm bg-blue-600 hover:bg-blue-700 text-white font-semibold gap-2 whitespace-nowrap"
                  >
                    {isWeeklyLoading && <Loader2 className="h-4 w-4 animate-spin shrink-0" />}
                    {isWeeklyLoading ? 'Loading...' : 'Load Weekly Schedule'}
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>

          {isWeeklyLoading && (
            <Card className="rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm">
              <CardContent className="py-12 text-center text-muted-foreground">
                <RefreshCw className="h-8 w-8 mx-auto mb-3 animate-spin opacity-50" />
                Generating weekly schedule...
              </CardContent>
            </Card>
          )}

          {!isWeeklyLoading && weeklySchedule && (
            <div className="space-y-4">
              <Card className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 shadow-sm">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white">
                    <CalendarDays className="h-5 w-5 text-blue-600 shrink-0" />
                    <span>
                      {formatDateIST(weeklySchedule.start_date, 'MMM dd, yyyy')} -{' '}
                      {formatDateIST(weeklySchedule.end_date, 'MMM dd, yyyy')}
                    </span>
                  </CardTitle>
                  <CardDescription>
                    {weeklySchedule.days.length} days of coverage • {weeklySchedule.department} department
                  </CardDescription>
                </CardHeader>
              </Card>

              {weeklySchedule.days.map((day) => (
                <Card
                  key={day.date}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden"
                >
                  <CardHeader>
                    <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                      <div className="min-w-0">
                        <CardTitle className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white">
                          <Calendar className="h-5 w-5 text-blue-600 shrink-0" />
                          <span>{formatDateIST(day.date, 'EEEE, MMM dd')}</span>
                        </CardTitle>
                        <CardDescription className="mt-1">
                          {day.shifts.length} shifts • {day.users_on_leave.length} on leave
                        </CardDescription>
                      </div>
                      <Badge variant="secondary" className="text-xs font-bold whitespace-nowrap shrink-0">
                        {day.unassigned_users.length} unassigned
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {day.shifts.map((shiftData) => (
                      <div
                        key={`${day.date}-${shiftData.shift.shift_id}`}
                        className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 min-w-0 overflow-hidden"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 min-w-0">
                          <div className="flex-1 min-w-0 space-y-1">
                            <p className="text-sm font-bold text-slate-900 dark:text-white break-words [overflow-wrap:anywhere]">
                              {shiftData.shift.name}
                            </p>
                            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                              <span className="inline-flex items-center rounded bg-slate-100 dark:bg-slate-800 px-2 py-0.5 font-semibold text-slate-800 dark:text-slate-200">
                                {shiftData.shift.start_time} - {shiftData.shift.end_time}
                              </span>
                            </div>
                            {shiftData.shift.description && (
                              <p className="text-sm text-slate-600 dark:text-slate-300 break-words [overflow-wrap:anywhere]">
                                {shiftData.shift.description}
                              </p>
                            )}
                          </div>
                          <Badge variant="outline" className="text-xs font-bold whitespace-nowrap shrink-0 self-start">
                            {shiftData.total_assigned} assigned
                          </Badge>
                        </div>

                        {shiftData.assignments.length > 0 ? (
                          <div className="space-y-2">
                            {shiftData.assignments.map((assignment) => (
                              <div
                                key={assignment.assignment_id}
                                className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted/50 px-3 py-2 text-sm min-w-0"
                              >
                                <div className="min-w-0 flex-1">
                                  <p className="font-medium text-slate-900 dark:text-white break-words [overflow-wrap:anywhere]">
                                    {assignment.user?.name || 'Unknown'}
                                  </p>
                                  <p className="text-xs text-slate-600 dark:text-slate-400 break-words [overflow-wrap:anywhere]">
                                    {assignment.user?.designation || 'N/A'}
                                  </p>
                                </div>
                                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap shrink-0">
                                  {assignment.user?.employee_id || 'N/A'}
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="text-sm text-muted-foreground text-center py-2">
                            No assignments for this shift
                          </p>
                        )}
                      </div>
                    ))}
                  </CardContent>
                </Card>
              ))}
            </div>
          )}

          {!isWeeklyLoading && !weeklySchedule && (
            <Card className="rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm">
              <CardContent className="py-12 text-center text-muted-foreground text-sm">
                Select a start date and generate a weekly schedule to see coverage.
              </CardContent>
            </Card>
          )}
        </TabsContent>
      </Tabs>

      {/* Assign Users Dialog */}
      <Dialog
        open={isAssignDialogOpen}
        onOpenChange={(open) => {
          setIsAssignDialogOpen(open);
          if (!open) {
            setSelectedUsers([]);
          }
        }}
      >
        <DialogContent className="w-[calc(100vw-2rem)] max-w-2xl max-h-[90vh] !flex flex-col overflow-hidden p-0 gap-0">
          <DialogHeader className="shrink-0 !pr-14">
            <DialogTitle>Assign Users to Shift</DialogTitle>
            <DialogDescription>
              Select users to assign to a shift
            </DialogDescription>
          </DialogHeader>
          <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-6 space-y-4">
            <div className="space-y-1.5 min-w-0">
              <Label htmlFor="shift_select" className="text-sm font-semibold">
                Shift <RequiredMark />
              </Label>
              {shifts.length === 0 ? (
                <div className="p-3 rounded-lg border border-yellow-200 bg-yellow-50 dark:bg-yellow-950/20 dark:border-yellow-800">
                  <p className="text-sm text-yellow-800 dark:text-yellow-200">
                    No shifts available. Please create a shift first.
                  </p>
                  <Button size="sm" variant="outline" onClick={() => void loadShifts()} className="mt-2">
                    Reload Shifts
                  </Button>
                </div>
              ) : (
                <Select
                  value={assignFormData.shift_id > 0 ? assignFormData.shift_id.toString() : ''}
                  onValueChange={(value) => setAssignFormData({ ...assignFormData, shift_id: parseInt(value, 10) })}
                >
                  <SelectTrigger id="shift_select" className="h-11 w-full bg-white dark:bg-slate-900">
                    <SelectValue placeholder="Select a shift" />
                  </SelectTrigger>
                  <SelectContent>
                    {shifts
                      .filter(
                        (shift) =>
                          shift.shift_id !== undefined &&
                          shift.shift_id !== null &&
                          String(shift.shift_id).trim() !== '',
                      )
                      .map((shift) => (
                        <SelectItem key={shift.shift_id} value={shift.shift_id.toString()}>
                          {shift.name} ({shift.start_time} - {shift.end_time})
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              )}
            </div>

            <div className="space-y-1.5 min-w-0">
              <Label htmlFor="assignment_date" className="text-sm font-semibold">
                Date <RequiredMark />
              </Label>
              <Input
                id="assignment_date"
                type="date"
                value={assignFormData.assignment_date}
                onChange={(e) => {
                  const newDate = e.target.value;
                  setAssignFormData({ ...assignFormData, assignment_date: newDate });
                  void loadAssignSchedule(newDate);
                }}
                className="h-11 w-full"
              />
            </div>

            <div className="space-y-1.5 min-w-0">
              <Label className="text-sm font-semibold">Available Users</Label>
              <div className="border rounded-xl p-3 sm:p-4 max-h-60 overflow-y-auto bg-white dark:bg-slate-900">
                {isLoadingAssignSchedule ? (
                  <div className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
                    <span>Loading employees for selected date...</span>
                  </div>
                ) : (
                  <>
                    {getAvailableUsers().map((availUser) => {
                      const isSelected = selectedUsers.includes(availUser.user_id);
                      return (
                        <div
                          key={availUser.user_id}
                          className="flex items-center justify-between gap-3 py-2.5 border-b last:border-b-0 min-w-0"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="font-medium text-sm text-slate-900 dark:text-white break-words [overflow-wrap:anywhere]">
                              {availUser.name}
                            </div>
                            <div className="text-xs text-muted-foreground break-words [overflow-wrap:anywhere]">
                              {availUser.employee_id || 'N/A'} • {availUser.designation || 'N/A'}
                            </div>
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            variant={isSelected ? 'default' : 'outline'}
                            className={`shrink-0 ${isSelected ? 'bg-blue-600 hover:bg-blue-700 text-white' : ''}`}
                            onClick={() => {
                              if (isSelected) {
                                setSelectedUsers(selectedUsers.filter((id) => id !== availUser.user_id));
                              } else {
                                setSelectedUsers([...selectedUsers, availUser.user_id]);
                              }
                            }}
                          >
                            {isSelected ? 'Selected' : 'Select'}
                          </Button>
                        </div>
                      );
                    })}
                    {getAvailableUsers().length === 0 && (
                      <div className="text-center py-4 text-sm text-muted-foreground">
                        All employees are already assigned for this date
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>

            <div className="space-y-1.5 min-w-0">
              <Label htmlFor="notes" className="text-sm font-semibold">
                Notes <span className="text-xs font-normal text-muted-foreground">(Optional)</span>
              </Label>
              <Input
                id="notes"
                value={assignFormData.notes}
                onChange={(e) =>
                  setAssignFormData({
                    ...assignFormData,
                    notes: e.target.value.replace(/[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu, ''),
                  })
                }
                placeholder="Optional notes about this assignment"
                className="h-11 w-full"
              />
            </div>
          </div>
          <DialogFooter className="dialog-footer shrink-0">
            <Button
              type="button"
              variant="outline"
              onClick={() => setIsAssignDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={handleAssignShift}
              disabled={isCreating || !selectedUsers.length}
              className="bg-blue-600 hover:bg-blue-700 text-white gap-2"
            >
              {isCreating && <Loader2 className="h-4 w-4 animate-spin" />}
              {isCreating ? 'Assigning...' : `Assign ${selectedUsers.length} User(s)`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reassign Dialog */}
      <Dialog open={isReassignDialogOpen} onOpenChange={setIsReassignDialogOpen}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-lg max-h-[90vh] !flex flex-col overflow-hidden p-0 gap-0">
          <DialogHeader className="shrink-0 !pr-14">
            <DialogTitle>Reassign Shift</DialogTitle>
            <DialogDescription>
              Move this user to a different shift
            </DialogDescription>
          </DialogHeader>
          <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-6 space-y-4">
            {selectedAssignment && (
              <>
                <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-1 min-w-0">
                  <div className="font-semibold text-sm text-slate-900 dark:text-white break-words [overflow-wrap:anywhere]">
                    {selectedAssignment.user?.name}
                  </div>
                  <div className="text-xs text-muted-foreground break-words [overflow-wrap:anywhere]">
                    Currently assigned to: {selectedAssignment.shift?.name}
                  </div>
                </div>
                <div className="space-y-1.5 min-w-0">
                  <Label className="text-sm font-semibold">
                    New Shift <RequiredMark />
                  </Label>
                  <Select
                    onValueChange={(value) => {
                      if (selectedAssignment) {
                        void handleReassignShift(selectedAssignment.assignment_id, parseInt(value, 10));
                      }
                    }}
                  >
                    <SelectTrigger className="h-11 w-full bg-white dark:bg-slate-900">
                      <SelectValue placeholder="Select a new shift" />
                    </SelectTrigger>
                    <SelectContent>
                      {shifts
                        .filter(
                          (s) =>
                            s.shift_id !== selectedAssignment.shift_id &&
                            s.shift_id !== undefined &&
                            s.shift_id !== null &&
                            String(s.shift_id).trim() !== '',
                        )
                        .map((shift) => (
                          <SelectItem key={shift.shift_id} value={shift.shift_id.toString()}>
                            {shift.name} ({shift.start_time} - {shift.end_time})
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </div>
              </>
            )}
          </div>
          <DialogFooter className="dialog-footer shrink-0">
            <Button
              type="button"
              variant="outline"
              onClick={() => setIsReassignDialogOpen(false)}
            >
              Cancel
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Shift Confirmation Dialog */}
      <Dialog
        open={Boolean(confirmDeleteShift)}
        onOpenChange={(open) => {
          if (!open && isDeleting === null) setConfirmDeleteShift(null);
        }}
      >
        <DialogContent className="w-[calc(100vw-2rem)] max-w-md overflow-hidden p-0 gap-0">
          <DialogHeader className="!pr-14">
            <DialogTitle className="flex items-center gap-2 text-base">
              <Trash2 className="h-5 w-5 text-red-600 shrink-0" />
              Delete Shift?
            </DialogTitle>
            <DialogDescription className="break-words [overflow-wrap:anywhere]">
              Are you sure you want to delete &ldquo;{confirmDeleteShift?.name}&rdquo;? This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="dialog-footer shrink-0">
            <Button
              type="button"
              variant="outline"
              disabled={isDeleting !== null}
              onClick={() => setConfirmDeleteShift(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={isDeleting !== null}
              onClick={handleConfirmDeleteShift}
              className="gap-2"
            >
              {isDeleting !== null && <Loader2 className="h-4 w-4 animate-spin" />}
              {isDeleting !== null ? 'Deleting...' : 'Delete Shift'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Assignment Confirmation Dialog */}
      <Dialog
        open={Boolean(confirmDeleteAssignment)}
        onOpenChange={(open) => {
          if (!open && isDeletingAssignment === null) setConfirmDeleteAssignment(null);
        }}
      >
        <DialogContent className="w-[calc(100vw-2rem)] max-w-md overflow-hidden p-0 gap-0">
          <DialogHeader className="!pr-14">
            <DialogTitle className="flex items-center gap-2 text-base">
              <Trash2 className="h-5 w-5 text-red-600 shrink-0" />
              Remove Shift Assignment?
            </DialogTitle>
            <DialogDescription className="break-words [overflow-wrap:anywhere]">
              Are you sure you want to remove the shift assignment for{' '}
              <span className="font-semibold text-slate-900">
                {confirmDeleteAssignment?.user?.name || 'this employee'}
              </span>
              ?
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="dialog-footer shrink-0">
            <Button
              type="button"
              variant="outline"
              disabled={isDeletingAssignment !== null}
              onClick={() => setConfirmDeleteAssignment(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={isDeletingAssignment !== null}
              onClick={handleConfirmDeleteAssignment}
              className="gap-2"
            >
              {isDeletingAssignment !== null && <Loader2 className="h-4 w-4 animate-spin" />}
              {isDeletingAssignment !== null ? 'Removing...' : 'Remove Assignment'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
